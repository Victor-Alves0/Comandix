package main

import (
	"net/http"
	"regexp"
	"strings"
	"time"
)

// ---- Pedidos em andamento (cozinha e salão) ----

type ActiveItem struct {
	ID          int64  `json:"id"`
	OrderID     int64  `json:"order_id"`
	TableNumber int    `json:"table_number"`
	ProductName string `json:"product_name"`
	Quantity    int    `json:"quantity"`
	Notes       string `json:"notes"`
	Status      string `json:"status"`
	Kitchen     bool   `json:"kitchen"`
	CreatedBy   string `json:"created_by"`
	CreatedAt   string `json:"created_at"`
}

// listActiveItems devolve os itens ainda não entregues das comandas abertas, do mais antigo para o mais novo.
// Com ?kitchen=1, só o que é preparado na cozinha (a tela da cozinha não mostra chopp e refrigerante).
func (s *Server) listActiveItems(w http.ResponseWriter, r *http.Request) {
	q := `
		SELECT i.id, i.order_id, o.table_number, i.product_name, i.quantity, i.notes, i.status, p.kitchen, e.name, i.created_at
		FROM order_items i
		JOIN orders o ON o.id = i.order_id AND o.status = 'open'
		JOIN products p ON p.id = i.product_id
		JOIN employees e ON e.id = i.created_by
		WHERE i.status IN ('pendente', 'preparando', 'pronto')`
	if r.URL.Query().Get("kitchen") == "1" {
		q += ` AND p.kitchen = 1`
	}
	rows, err := s.db.Query(q + ` ORDER BY i.created_at, i.id`)
	if err != nil {
		serverErr(w, err)
		return
	}
	defer rows.Close()
	list := []ActiveItem{}
	for rows.Next() {
		var it ActiveItem
		rows.Scan(&it.ID, &it.OrderID, &it.TableNumber, &it.ProductName, &it.Quantity, &it.Notes, &it.Status, &it.Kitchen, &it.CreatedBy, &it.CreatedAt)
		list = append(list, it)
	}
	writeJSON(w, http.StatusOK, list)
}

// ---- Período dos relatórios ----

var isoDate = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)

// period lê ?from=AAAA-MM-DD&to=AAAA-MM-DD (datas locais do restaurante); sem parâmetros, é o dia de hoje.
func period(r *http.Request) (string, string, bool) {
	today := time.Now().Format("2006-01-02")
	from, to := r.URL.Query().Get("from"), r.URL.Query().Get("to")
	if from == "" {
		from = today
	}
	if to == "" {
		to = today
	}
	return from, to, isoDate.MatchString(from) && isoDate.MatchString(to) && from <= to
}

// closedTotals: uma linha por conta fechada no período, com o total já descontando itens cancelados.
const closedTotals = `
	WITH t AS (
		SELECT o.id, o.table_number, o.waiter_id, o.payment_method, o.opened_at, o.closed_at,
		       date(o.closed_at, 'localtime') AS day,
		       COALESCE(SUM(CASE WHEN i.status != 'cancelado' THEN i.quantity * i.unit_price_cents END), 0) AS total,
		       COALESCE(SUM(CASE WHEN i.status != 'cancelado' THEN i.quantity END), 0) AS items
		FROM orders o LEFT JOIN order_items i ON i.order_id = o.id
		WHERE o.status = 'closed' AND date(o.closed_at, 'localtime') BETWEEN ? AND ?
		GROUP BY o.id
	)`

// ---- Histórico ----

type ClosedOrder struct {
	ID          int64   `json:"id"`
	TableNumber int     `json:"table_number"`
	WaiterName  string  `json:"waiter_name"`
	Payment     *string `json:"payment_method"`
	OpenedAt    string  `json:"opened_at"`
	ClosedAt    string  `json:"closed_at"`
	TotalCents  int64   `json:"total_cents"`
	ItemCount   int     `json:"item_count"`
}

func (s *Server) listClosedOrders(w http.ResponseWriter, r *http.Request) {
	from, to, ok := period(r)
	if !ok {
		writeErr(w, http.StatusBadRequest, "período inválido")
		return
	}
	rows, err := s.db.Query(closedTotals+`
		SELECT t.id, t.table_number, e.name, t.payment_method, t.opened_at, t.closed_at, t.total, t.items
		FROM t JOIN employees e ON e.id = t.waiter_id
		ORDER BY t.closed_at DESC LIMIT 1000`, from, to)
	if err != nil {
		serverErr(w, err)
		return
	}
	defer rows.Close()
	list := []ClosedOrder{}
	for rows.Next() {
		var o ClosedOrder
		rows.Scan(&o.ID, &o.TableNumber, &o.WaiterName, &o.Payment, &o.OpenedAt, &o.ClosedAt, &o.TotalCents, &o.ItemCount)
		list = append(list, o)
	}
	writeJSON(w, http.StatusOK, list)
}

// ---- Vendas ----

type Bucket struct {
	Key        string `json:"key"`
	TotalCents int64  `json:"total_cents"`
	Count      int    `json:"count"`
}

func (s *Server) salesReport(w http.ResponseWriter, r *http.Request) {
	from, to, ok := period(r)
	if !ok {
		writeErr(w, http.StatusBadRequest, "período inválido")
		return
	}
	buckets := func(query string) ([]Bucket, error) {
		rows, err := s.db.Query(query, from, to)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		out := []Bucket{}
		for rows.Next() {
			var b Bucket
			rows.Scan(&b.Key, &b.TotalCents, &b.Count)
			out = append(out, b)
		}
		return out, rows.Err()
	}

	var resp struct {
		From       string   `json:"from"`
		To         string   `json:"to"`
		TotalCents int64    `json:"total_cents"`
		Orders     int      `json:"orders"`
		Items      int      `json:"items"`
		ByDay      []Bucket `json:"by_day"`
		ByProduct  []Bucket `json:"by_product"`
		ByWaiter   []Bucket `json:"by_waiter"`
		ByPayment  []Bucket `json:"by_payment"`
	}
	resp.From, resp.To = from, to
	if err := s.db.QueryRow(closedTotals+`SELECT COALESCE(SUM(total), 0), COUNT(*), COALESCE(SUM(items), 0) FROM t`, from, to).
		Scan(&resp.TotalCents, &resp.Orders, &resp.Items); err != nil {
		serverErr(w, err)
		return
	}
	var err error
	if resp.ByDay, err = buckets(closedTotals + `SELECT day, SUM(total), COUNT(*) FROM t GROUP BY day ORDER BY day`); err != nil {
		serverErr(w, err)
		return
	}
	if resp.ByWaiter, err = buckets(closedTotals + `SELECT e.name, SUM(t.total), COUNT(*) FROM t JOIN employees e ON e.id = t.waiter_id GROUP BY t.waiter_id ORDER BY 2 DESC`); err != nil {
		serverErr(w, err)
		return
	}
	if resp.ByPayment, err = buckets(closedTotals + `SELECT COALESCE(payment_method, 'outro'), SUM(total), COUNT(*) FROM t GROUP BY 1 ORDER BY 2 DESC`); err != nil {
		serverErr(w, err)
		return
	}
	if resp.ByProduct, err = buckets(`
		SELECT i.product_name, SUM(i.quantity * i.unit_price_cents), SUM(i.quantity)
		FROM order_items i JOIN orders o ON o.id = i.order_id
		WHERE o.status = 'closed' AND i.status != 'cancelado' AND date(o.closed_at, 'localtime') BETWEEN ? AND ?
		GROUP BY i.product_name ORDER BY 2 DESC LIMIT 15`); err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, resp)
}

// ---- Metas ----

type Goals struct {
	DailyGoalCents   int `json:"daily_goal_cents"`
	MonthlyGoalCents int `json:"monthly_goal_cents"`
}

func (s *Server) getGoals(w http.ResponseWriter, r *http.Request) {
	now := time.Now()
	today := now.Format("2006-01-02")
	monthStart := now.Format("2006-01") + "-01"
	var todayCents, monthCents int64
	s.db.QueryRow(closedTotals+`SELECT COALESCE(SUM(total), 0) FROM t`, today, today).Scan(&todayCents)
	s.db.QueryRow(closedTotals+`SELECT COALESCE(SUM(total), 0) FROM t`, monthStart, today).Scan(&monthCents)
	daysInMonth := time.Date(now.Year(), now.Month()+1, 0, 0, 0, 0, 0, now.Location()).Day()
	writeJSON(w, http.StatusOK, map[string]any{
		"daily_goal_cents":   s.settingInt("goal_daily_cents", 0),
		"monthly_goal_cents": s.settingInt("goal_monthly_cents", 0),
		"today_cents":        todayCents,
		"month_cents":        monthCents,
		"day_of_month":       now.Day(),
		"days_in_month":      daysInMonth,
	})
}

func (s *Server) updateGoals(w http.ResponseWriter, r *http.Request) {
	var in Goals
	if !readJSON(w, r, &in) {
		return
	}
	if in.DailyGoalCents < 0 || in.MonthlyGoalCents < 0 {
		writeErr(w, http.StatusBadRequest, "meta inválida")
		return
	}
	if err := s.setSetting("goal_daily_cents", in.DailyGoalCents); err != nil {
		serverErr(w, err)
		return
	}
	if err := s.setSetting("goal_monthly_cents", in.MonthlyGoalCents); err != nil {
		serverErr(w, err)
		return
	}
	s.getGoals(w, r)
}

// ---- Impressoras ----

type Printer struct {
	ID      int64  `json:"id"`
	Name    string `json:"name"`
	Address string `json:"address"`
	Sector  string `json:"sector"`
	Active  bool   `json:"active"`
}

var printerSectors = []string{"cozinha", "bar", "caixa"}

func (p *Printer) validate() string {
	p.Name = strings.TrimSpace(p.Name)
	p.Address = strings.TrimSpace(p.Address)
	switch {
	case p.Name == "":
		return "informe o nome da impressora"
	case p.Address == "":
		return "informe o endereço (IP:porta)"
	case !contains(printerSectors, p.Sector):
		return "setor inválido"
	}
	return ""
}

func (s *Server) listPrinters(w http.ResponseWriter, r *http.Request) {
	rows, err := s.db.Query(`SELECT id, name, address, sector, active FROM printers ORDER BY sector, name`)
	if err != nil {
		serverErr(w, err)
		return
	}
	defer rows.Close()
	list := []Printer{}
	for rows.Next() {
		var p Printer
		rows.Scan(&p.ID, &p.Name, &p.Address, &p.Sector, &p.Active)
		list = append(list, p)
	}
	writeJSON(w, http.StatusOK, list)
}

func (s *Server) savePrinter(w http.ResponseWriter, r *http.Request) {
	var p Printer
	if !readJSON(w, r, &p) {
		return
	}
	if msg := p.validate(); msg != "" {
		writeErr(w, http.StatusBadRequest, msg)
		return
	}
	if r.Method == http.MethodPost {
		res, err := s.db.Exec(`INSERT INTO printers (name, address, sector) VALUES (?, ?, ?)`, p.Name, p.Address, p.Sector)
		if err != nil {
			serverErr(w, err)
			return
		}
		p.ID, _ = res.LastInsertId()
		p.Active = true
		writeJSON(w, http.StatusCreated, p)
		return
	}
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	if _, err := s.db.Exec(`UPDATE printers SET name = ?, address = ?, sector = ?, active = ? WHERE id = ?`, p.Name, p.Address, p.Sector, p.Active, id); err != nil {
		serverErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
