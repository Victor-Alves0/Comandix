package main

import "net/http"

// Análise do período (Relatórios → Vendas): garçons no formato do relatório de comissão,
// categorias, todos os produtos (inclusive os que não venderam), dia × hora, cancelamentos e descontos.

type WaiterStats struct {
	Name          string `json:"name"`
	Tables        int    `json:"tables"`         // contas fechadas em que ele era o garçom da mesa
	Items         int    `json:"items"`          // unidades vendidas nessas contas
	GrossCents    int64  `json:"gross_cents"`    // itens, antes do desconto
	DiscountCents int64  `json:"discount_cents"` // descontos dados nessas contas
	ServiceCents  int64  `json:"service_cents"`  // taxa de serviço cobrada: base da comissão
	NetCents      int64  `json:"net_cents"`      // bruto − desconto
	StayMin       int    `json:"stay_min"`       // permanência média das mesas
}

type ProductStats struct {
	Name       string   `json:"name"`
	Category   string   `json:"category"`
	Qty        int      `json:"qty"`
	TotalCents int64    `json:"total_cents"`
	Orders     int      `json:"orders"` // em quantas contas apareceu
	Active     bool     `json:"active"`
	Variants   []Bucket `json:"variants,omitempty"` // vendas por complemento escolhido
}

type CancelStats struct {
	Reason string `json:"reason"`
	Units  int    `json:"units"`
	Cents  int64  `json:"cents"`
}

type Analysis struct {
	Waiters    []WaiterStats  `json:"waiters"`
	Categories []Bucket       `json:"categories"`
	Products   []ProductStats `json:"products"` // vendidos primeiro; os sem venda vêm no fim com qty 0
	// Heat[dia da semana 0=domingo][hora] = faturamento das contas fechadas naquele horário.
	Heat      [7][24]int64  `json:"heat"`
	HeatCount [7][24]int    `json:"heat_count"`
	Canceled  []CancelStats `json:"canceled"`
	Discounts struct {
		Orders int   `json:"orders"`
		Cents  int64 `json:"cents"`
	} `json:"discounts"`
}

func (s *Server) analysisReport(w http.ResponseWriter, r *http.Request) {
	from, to, ok := period(r)
	if !ok {
		writeErr(w, http.StatusBadRequest, "período inválido")
		return
	}
	var a Analysis
	a.Waiters, a.Categories, a.Products, a.Canceled = []WaiterStats{}, []Bucket{}, []ProductStats{}, []CancelStats{}

	// Por conta: bruto, itens, desconto e serviço; depois agrupa pelo garçom da mesa.
	rows, err := s.rdb.Query(`
		WITH o AS (
			SELECT o.id, o.waiter_id, o.discount_cents, o.service_cents,
			       (julianday(o.closed_at) - julianday(o.opened_at)) * 1440 AS stay,
			       COALESCE(SUM((i.quantity - i.canceled_qty) * i.unit_price_cents), 0) AS gross,
			       COALESCE(SUM(i.quantity - i.canceled_qty), 0) AS items
			FROM orders o LEFT JOIN order_items i ON i.order_id = o.id
			WHERE o.status = 'closed' AND o.voided = 0 AND o.closed_at >= datetime(?, 'utc') AND o.closed_at < datetime(?, '+1 day', 'utc')
			GROUP BY o.id)
		SELECT e.name, COUNT(*), SUM(items), SUM(gross), SUM(discount_cents), SUM(service_cents), CAST(AVG(stay) AS INTEGER)
		FROM o JOIN employees e ON e.id = o.waiter_id GROUP BY e.id ORDER BY 4 DESC`, from, to)
	if err != nil {
		serverErr(w, err)
		return
	}
	for rows.Next() {
		var ws WaiterStats
		rows.Scan(&ws.Name, &ws.Tables, &ws.Items, &ws.GrossCents, &ws.DiscountCents, &ws.ServiceCents, &ws.StayMin)
		ws.NetCents = ws.GrossCents - ws.DiscountCents
		a.Waiters = append(a.Waiters, ws)
	}
	rows.Close()

	// Itens vendidos no período (contas fechadas), com a categoria atual do produto.
	const sold = `
		FROM order_items i JOIN orders o ON o.id = i.order_id JOIN products p ON p.id = i.product_id
		WHERE o.status = 'closed' AND i.quantity > i.canceled_qty AND o.closed_at >= datetime(?, 'utc') AND o.closed_at < datetime(?, '+1 day', 'utc')`
	rows, err = s.rdb.Query(`SELECT COALESCE(NULLIF(p.category, ''), 'Sem categoria'), SUM((i.quantity - i.canceled_qty) * i.unit_price_cents), SUM(i.quantity - i.canceled_qty)`+
		sold+` GROUP BY 1 ORDER BY 2 DESC`, from, to)
	if err == nil {
		for rows.Next() {
			var b Bucket
			rows.Scan(&b.Key, &b.TotalCents, &b.Count)
			a.Categories = append(a.Categories, b)
		}
		rows.Close()
	}

	// Todos os produtos do cardápio + os que já saíram dele mas venderam no período.
	// As variações vêm antes: com uma conexão só, consultar com a lista aberta trava.
	parts := s.variants("i.product_id", from, to)
	rows, err = s.rdb.Query(`
		SELECT p.id, p.name, COALESCE(NULLIF(p.category, ''), 'Sem categoria'), p.active,
		       COALESCE(v.qty, 0), COALESCE(v.total, 0), COALESCE(v.orders, 0)
		FROM products p LEFT JOIN (
			SELECT i.product_id, SUM(i.quantity - i.canceled_qty) AS qty, SUM((i.quantity - i.canceled_qty) * i.unit_price_cents) AS total,
			       COUNT(DISTINCT i.order_id) AS orders `+sold+` GROUP BY i.product_id
		) v ON v.product_id = p.id
		WHERE p.active = 1 OR v.qty > 0
		ORDER BY COALESCE(v.qty, 0) DESC, COALESCE(v.total, 0) DESC, p.name`, from, to)
	if err == nil {
		for rows.Next() {
			var p ProductStats
			var id string
			rows.Scan(&id, &p.Name, &p.Category, &p.Active, &p.Qty, &p.TotalCents, &p.Orders)
			p.Variants = parts[id]
			a.Products = append(a.Products, p)
		}
		rows.Close()
	}

	rows, err = s.rdb.Query(closedTotals+`SELECT CAST(strftime('%w', closed_at, 'localtime') AS INTEGER), CAST(strftime('%H', closed_at, 'localtime') AS INTEGER), SUM(total), COUNT(*)
		FROM t GROUP BY 1, 2`, from, to)
	if err == nil {
		for rows.Next() {
			var d, h, n int
			var v int64
			rows.Scan(&d, &h, &v, &n)
			a.Heat[d][h], a.HeatCount[d][h] = v, n
		}
		rows.Close()
	}

	rows, err = s.rdb.Query(`SELECT COALESCE(NULLIF(cancel_reason, ''), 'Sem motivo'), SUM(canceled_qty), SUM(canceled_qty * unit_price_cents)
		FROM order_items WHERE canceled_qty > 0 AND canceled_at >= datetime(?, 'utc') AND canceled_at < datetime(?, '+1 day', 'utc') GROUP BY 1 ORDER BY 3 DESC`, from, to)
	if err == nil {
		for rows.Next() {
			var c CancelStats
			rows.Scan(&c.Reason, &c.Units, &c.Cents)
			a.Canceled = append(a.Canceled, c)
		}
		rows.Close()
	}

	s.rdb.QueryRow(`SELECT COUNT(*), COALESCE(SUM(discount_cents), 0) FROM orders
		WHERE status = 'closed' AND discount_cents > 0 AND closed_at >= datetime(?, 'utc') AND closed_at < datetime(?, '+1 day', 'utc')`, from, to).
		Scan(&a.Discounts.Orders, &a.Discounts.Cents)

	writeJSON(w, http.StatusOK, a)
}
