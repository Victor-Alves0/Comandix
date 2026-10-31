package main

import (
	"net/http"
	"time"
)

// Início do gerente e do caixa: o dia em números, comparado com o mesmo dia da semana passada.

// Delivery é um prato pronto esperando ser levado à mesa (ou buscado, se for para viagem).
type Delivery struct {
	Table    int    `json:"table"`
	Product  string `json:"product"`
	Qty      int    `json:"qty"`
	Waiter   string `json:"waiter"`
	ReadyAt  string `json:"ready_at"`
	Takeaway bool   `json:"takeaway"`
}

type Dashboard struct {
	Today struct {
		RevenueCents int64 `json:"revenue_cents"`
		Orders       int   `json:"orders"`
		Items        int   `json:"items"`
		AvgStayMin   int   `json:"avg_stay_min"`
	} `json:"today"`
	// Mesmo dia da semana passada, só até a hora de agora: compara manhã com manhã.
	LastWeek struct {
		RevenueCents int64 `json:"revenue_cents"`
		Orders       int   `json:"orders"`
	} `json:"last_week"`
	Open struct {
		Tables        int   `json:"tables"`
		TableCount    int   `json:"table_count"`
		TotalCents    int64 `json:"total_cents"`
		BillRequested int   `json:"bill_requested"`
		Idle          int   `json:"idle"`
	} `json:"open"`
	ByHour      []Bucket `json:"by_hour"` // key = hora (0–23) em que a conta fechou
	TopProducts []Bucket `json:"top_products"`
	TopWaiters  []Bucket `json:"top_waiters"`
	Payments    []Bucket `json:"payments"`
	Kitchen     struct {
		Pending   int `json:"pending"`
		Preparing int `json:"preparing"`
		Ready     int `json:"ready"`
		Done      int `json:"done"` // pratos entregues hoje
		// Prontos esperando o garçom levar (ou o cliente buscar, quando é para viagem).
		ToDeliver  []Delivery `json:"to_deliver"`
		AvgWaitMin int        `json:"avg_wait_min"`
		OldestMin  int        `json:"oldest_min"`
	} `json:"kitchen"`
	Canceled struct {
		Units int   `json:"units"`
		Cents int64 `json:"cents"`
	} `json:"canceled"`
	CashSession *int64 `json:"cash_session"` // turno de caixa aberto (nil = caixa fechado)
	Goals       struct {
		DailyCents   int64 `json:"daily_cents"`
		MonthlyCents int64 `json:"monthly_cents"`
		MonthCents   int64 `json:"month_cents"`
	} `json:"goals"`
}

func (s *Server) dashboard(w http.ResponseWriter, r *http.Request) {
	now := time.Now()
	today := now.Format("2006-01-02")
	weekAgo := now.AddDate(0, 0, -7)
	var d Dashboard

	list := func(query string, args ...any) []Bucket {
		out := []Bucket{}
		rows, err := s.rdb.Query(query, args...)
		if err != nil {
			return out
		}
		defer rows.Close()
		for rows.Next() {
			var b Bucket
			rows.Scan(&b.Key, &b.TotalCents, &b.Count)
			out = append(out, b)
		}
		return out
	}

	s.rdb.QueryRow(closedTotals+`SELECT COALESCE(SUM(total), 0), COUNT(*), COALESCE(SUM(items), 0),
		CAST(COALESCE(AVG((julianday(closed_at) - julianday(opened_at)) * 1440), 0) AS INTEGER) FROM t`, today, today).
		Scan(&d.Today.RevenueCents, &d.Today.Orders, &d.Today.Items, &d.Today.AvgStayMin)
	s.rdb.QueryRow(closedTotals+`SELECT COALESCE(SUM(total), 0), COUNT(*) FROM t WHERE closed_at <= ?`,
		weekAgo.Format("2006-01-02"), weekAgo.Format("2006-01-02"), weekAgo.UTC().Format("2006-01-02 15:04:05")).
		Scan(&d.LastWeek.RevenueCents, &d.LastWeek.Orders)

	idle := s.settingInt("idle_minutes", 40)
	d.Open.TableCount = s.tableCount()
	s.rdb.QueryRow(`
		SELECT COUNT(*), COALESCE(SUM(total), 0), COALESCE(SUM(bill), 0), COALESCE(SUM(idle), 0) FROM (
			SELECT COALESCE(SUM((i.quantity - i.canceled_qty) * i.unit_price_cents), 0) AS total,
			       o.bill_requested_at IS NOT NULL AS bill,
			       o.bill_requested_at IS NULL AND (julianday('now') - julianday(COALESCE(MAX(i.created_at), o.opened_at))) * 1440 >= ? AS idle
			FROM orders o LEFT JOIN order_items i ON i.order_id = o.id
			WHERE o.status = 'open' GROUP BY o.id)`, idle).
		Scan(&d.Open.Tables, &d.Open.TotalCents, &d.Open.BillRequested, &d.Open.Idle)

	d.ByHour = list(closedTotals+`SELECT CAST(strftime('%H', closed_at, 'localtime') AS INTEGER), SUM(total), COUNT(*) FROM t GROUP BY 1 ORDER BY 1`, today, today)
	d.TopProducts = list(`
		SELECT i.product_name, SUM((i.quantity - i.canceled_qty) * i.unit_price_cents), SUM(i.quantity - i.canceled_qty)
		FROM order_items i JOIN orders o ON o.id = i.order_id
		WHERE i.quantity > i.canceled_qty AND i.created_at >= datetime(?, 'utc') AND i.created_at < datetime(?, '+1 day', 'utc')
		GROUP BY i.product_name ORDER BY 3 DESC, 2 DESC LIMIT 5`, today, today)
	d.TopWaiters = list(closedTotals+`SELECT e.name, SUM(t.total), COUNT(*) FROM t JOIN employees e ON e.id = t.waiter_id GROUP BY e.id ORDER BY 2 DESC LIMIT 3`, today, today)
	d.Payments = list(`
		SELECT p.method_name, SUM(p.amount_cents), COUNT(DISTINCT p.order_id) FROM order_payments p JOIN orders o ON o.id = p.order_id
		WHERE p.canceled_at IS NULL AND o.closed_at >= datetime(?, 'utc') AND o.closed_at < datetime(?, '+1 day', 'utc') GROUP BY p.method_name ORDER BY 2 DESC`, today, today)

	s.rdb.QueryRow(`
		SELECT COALESCE(SUM(i.status = 'pendente'), 0), COALESCE(SUM(i.status = 'preparando'), 0), COALESCE(SUM(i.status = 'pronto'), 0),
		       CAST(COALESCE(AVG(CASE WHEN i.status != 'pronto' THEN (julianday('now') - julianday(i.created_at)) * 1440 END), 0) AS INTEGER),
		       CAST(COALESCE(MAX(CASE WHEN i.status != 'pronto' THEN (julianday('now') - julianday(i.created_at)) * 1440 END), 0) AS INTEGER)
		FROM order_items i JOIN orders o ON o.id = i.order_id AND o.status = 'open' JOIN products p ON p.id = i.product_id AND p.kitchen = 1
		WHERE i.status IN ('pendente', 'preparando', 'pronto') AND i.quantity > i.canceled_qty`).
		Scan(&d.Kitchen.Pending, &d.Kitchen.Preparing, &d.Kitchen.Ready, &d.Kitchen.AvgWaitMin, &d.Kitchen.OldestMin)

	s.rdb.QueryRow(`SELECT COALESCE(SUM(i.quantity - i.canceled_qty), 0) FROM order_items i JOIN products p ON p.id = i.product_id AND p.kitchen = 1
		WHERE i.status = 'entregue' AND i.created_at >= datetime(?, 'utc') AND i.created_at < datetime(?, '+1 day', 'utc')`, today, today).Scan(&d.Kitchen.Done)
	d.Kitchen.ToDeliver = []Delivery{}
	if rows, err := s.rdb.Query(`
		SELECT o.table_number, i.product_name, i.quantity - i.canceled_qty, e.name, COALESCE(i.ready_at, i.created_at),
		       lower(i.notes) LIKE '%viagem%'
		FROM order_items i JOIN orders o ON o.id = i.order_id AND o.status = 'open' JOIN employees e ON e.id = o.waiter_id
		JOIN products p ON p.id = i.product_id AND p.kitchen = 1
		WHERE i.status = 'pronto' AND i.quantity > i.canceled_qty ORDER BY COALESCE(i.ready_at, i.created_at) LIMIT 30`); err == nil {
		for rows.Next() {
			var t Delivery
			rows.Scan(&t.Table, &t.Product, &t.Qty, &t.Waiter, &t.ReadyAt, &t.Takeaway)
			d.Kitchen.ToDeliver = append(d.Kitchen.ToDeliver, t)
		}
		rows.Close()
	}

	s.rdb.QueryRow(`SELECT COALESCE(SUM(canceled_qty), 0), COALESCE(SUM(canceled_qty * unit_price_cents), 0) FROM order_items
		WHERE canceled_qty > 0 AND canceled_at >= datetime(?, 'utc') AND canceled_at < datetime(?, '+1 day', 'utc')`, today, today).Scan(&d.Canceled.Units, &d.Canceled.Cents)

	d.Goals.DailyCents = int64(s.settingInt("goal_daily_cents", 0))
	d.Goals.MonthlyCents = int64(s.settingInt("goal_monthly_cents", 0))
	s.rdb.QueryRow(closedTotals+`SELECT COALESCE(SUM(total), 0) FROM t`, now.Format("2006-01")+"-01", today).Scan(&d.Goals.MonthCents)

	if id, err := s.openSession(); err == nil {
		d.CashSession = &id
	}
	writeJSON(w, http.StatusOK, d)
}
