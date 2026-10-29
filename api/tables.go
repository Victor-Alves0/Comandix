package main

import (
	"database/sql"
	"errors"
	"net/http"
	"strings"
)

// ---- Mesas ----

type Table struct {
	ID     int64 `json:"id"`
	Number int   `json:"number"`
	Seats  int   `json:"seats"`
	Active bool  `json:"active"`
	// Preenchidos quando a mesa tem comanda aberta.
	OrderID    *int64  `json:"order_id"`
	WaiterName *string `json:"waiter_name"`
	OpenedAt   *string `json:"opened_at"`
	TotalCents int64   `json:"total_cents"`
	ItemCount  int     `json:"item_count"`
}

func (s *Server) listTables(w http.ResponseWriter, r *http.Request) {
	q := `
		SELECT t.id, t.number, t.seats, t.active, o.id, e.name, o.opened_at,
		       COALESCE(SUM(CASE WHEN i.status != 'cancelado' THEN i.quantity * i.unit_price_cents END), 0),
		       COALESCE(SUM(CASE WHEN i.status != 'cancelado' THEN i.quantity END), 0)
		FROM tables t
		LEFT JOIN orders o ON o.table_id = t.id AND o.status = 'open'
		LEFT JOIN employees e ON e.id = o.waiter_id
		LEFT JOIN order_items i ON i.order_id = o.id`
	if r.URL.Query().Get("all") != "1" {
		q += ` WHERE t.active = 1`
	}
	rows, err := s.db.Query(q + ` GROUP BY t.id ORDER BY t.number`)
	if err != nil {
		serverErr(w, err)
		return
	}
	defer rows.Close()
	list := []Table{}
	for rows.Next() {
		var t Table
		rows.Scan(&t.ID, &t.Number, &t.Seats, &t.Active, &t.OrderID, &t.WaiterName, &t.OpenedAt, &t.TotalCents, &t.ItemCount)
		list = append(list, t)
	}
	writeJSON(w, http.StatusOK, list)
}

func (s *Server) createTable(w http.ResponseWriter, r *http.Request) {
	var t Table
	if !readJSON(w, r, &t) {
		return
	}
	if t.Number <= 0 || t.Seats <= 0 {
		writeErr(w, http.StatusBadRequest, "número e lugares precisam ser maiores que zero")
		return
	}
	res, err := s.db.Exec(`INSERT INTO tables (number, seats) VALUES (?, ?)`, t.Number, t.Seats)
	if isUnique(err) {
		writeErr(w, http.StatusConflict, "já existe uma mesa com esse número")
		return
	} else if err != nil {
		serverErr(w, err)
		return
	}
	id, _ := res.LastInsertId()
	writeJSON(w, http.StatusCreated, map[string]int64{"id": id})
}

func (s *Server) updateTable(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	var t Table
	if !readJSON(w, r, &t) {
		return
	}
	if t.Number <= 0 || t.Seats <= 0 {
		writeErr(w, http.StatusBadRequest, "número e lugares precisam ser maiores que zero")
		return
	}
	_, err := s.db.Exec(`UPDATE tables SET number = ?, seats = ?, active = ? WHERE id = ?`, t.Number, t.Seats, t.Active, id)
	if isUnique(err) {
		writeErr(w, http.StatusConflict, "já existe uma mesa com esse número")
		return
	} else if err != nil {
		serverErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// ---- Comandas ----

type OrderItem struct {
	ID             int64  `json:"id"`
	ProductID      int64  `json:"product_id"`
	ProductName    string `json:"product_name"`
	Quantity       int    `json:"quantity"`
	UnitPriceCents int64  `json:"unit_price_cents"`
	Notes          string `json:"notes"`
	Status         string `json:"status"`
	CreatedBy      string `json:"created_by"`
	CreatedAt      string `json:"created_at"`
}

type Order struct {
	ID          int64       `json:"id"`
	TableID     int64       `json:"table_id"`
	TableNumber int         `json:"table_number"`
	WaiterName  string      `json:"waiter_name"`
	Status      string      `json:"status"`
	OpenedAt    string      `json:"opened_at"`
	ClosedAt    *string     `json:"closed_at"`
	TotalCents  int64       `json:"total_cents"`
	Items       []OrderItem `json:"items"`
}

// openOrder abre uma comanda na mesa; se já houver uma aberta, devolve a existente.
func (s *Server) openOrder(w http.ResponseWriter, r *http.Request) {
	tableID, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	var existing int64
	err := s.db.QueryRow(`SELECT id FROM orders WHERE table_id = ? AND status = 'open'`, tableID).Scan(&existing)
	if err == nil {
		writeJSON(w, http.StatusOK, map[string]int64{"id": existing})
		return
	}
	var active bool
	if err := s.db.QueryRow(`SELECT active FROM tables WHERE id = ?`, tableID).Scan(&active); err != nil || !active {
		writeErr(w, http.StatusNotFound, "mesa não encontrada")
		return
	}
	res, err := s.db.Exec(`INSERT INTO orders (table_id, waiter_id) VALUES (?, ?)`, tableID, userFrom(r).ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	id, _ := res.LastInsertId()
	writeJSON(w, http.StatusCreated, map[string]int64{"id": id})
}

func (s *Server) loadOrder(id int64) (*Order, error) {
	o := &Order{Items: []OrderItem{}}
	err := s.db.QueryRow(`
		SELECT o.id, o.table_id, t.number, e.name, o.status, o.opened_at, o.closed_at
		FROM orders o JOIN tables t ON t.id = o.table_id JOIN employees e ON e.id = o.waiter_id
		WHERE o.id = ?`, id).Scan(&o.ID, &o.TableID, &o.TableNumber, &o.WaiterName, &o.Status, &o.OpenedAt, &o.ClosedAt)
	if err != nil {
		return nil, err
	}
	rows, err := s.db.Query(`
		SELECT i.id, i.product_id, i.product_name, i.quantity, i.unit_price_cents, i.notes, i.status, e.name, i.created_at
		FROM order_items i JOIN employees e ON e.id = i.created_by
		WHERE i.order_id = ? ORDER BY i.id`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var it OrderItem
		rows.Scan(&it.ID, &it.ProductID, &it.ProductName, &it.Quantity, &it.UnitPriceCents, &it.Notes, &it.Status, &it.CreatedBy, &it.CreatedAt)
		if it.Status != "cancelado" {
			o.TotalCents += int64(it.Quantity) * it.UnitPriceCents
		}
		o.Items = append(o.Items, it)
	}
	return o, nil
}

func (s *Server) getOrder(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	o, err := s.loadOrder(id)
	if errors.Is(err, sql.ErrNoRows) {
		writeErr(w, http.StatusNotFound, "comanda não encontrada")
		return
	} else if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, o)
}

// addItems lança vários itens de uma vez — o garçom monta o pedido no celular e envia junto.
func (s *Server) addItems(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	var in struct {
		Items []struct {
			ProductID int64  `json:"product_id"`
			Quantity  int    `json:"quantity"`
			Notes     string `json:"notes"`
		} `json:"items"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	if len(in.Items) == 0 {
		writeErr(w, http.StatusBadRequest, "pedido vazio")
		return
	}

	tx, err := s.db.Begin()
	if err != nil {
		serverErr(w, err)
		return
	}
	defer tx.Rollback()

	var status string
	if err := tx.QueryRow(`SELECT status FROM orders WHERE id = ?`, id).Scan(&status); err != nil || status != "open" {
		writeErr(w, http.StatusConflict, "comanda não está aberta")
		return
	}
	for _, it := range in.Items {
		if it.Quantity <= 0 {
			writeErr(w, http.StatusBadRequest, "quantidade inválida")
			return
		}
		var name string
		var price int64
		err := tx.QueryRow(`SELECT name, price_cents FROM products WHERE id = ? AND active = 1`, it.ProductID).Scan(&name, &price)
		if err != nil {
			writeErr(w, http.StatusBadRequest, "produto indisponível")
			return
		}
		// Nome e preço são copiados para a comanda: mudar o cardápio depois não altera contas já lançadas.
		_, err = tx.Exec(`INSERT INTO order_items (order_id, product_id, product_name, quantity, unit_price_cents, notes, created_by)
			VALUES (?, ?, ?, ?, ?, ?, ?)`, id, it.ProductID, name, it.Quantity, price, strings.TrimSpace(it.Notes), userFrom(r).ID)
		if err != nil {
			serverErr(w, err)
			return
		}
	}
	if err := tx.Commit(); err != nil {
		serverErr(w, err)
		return
	}
	o, _ := s.loadOrder(id)
	writeJSON(w, http.StatusCreated, o)
}

var itemStatuses = []string{"pendente", "preparando", "pronto", "entregue", "cancelado"}

func (s *Server) updateItemStatus(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	itemID, ok := pathID(w, r, "itemId")
	if !ok {
		return
	}
	var in struct{ Status string }
	if !readJSON(w, r, &in) {
		return
	}
	if !contains(itemStatuses, in.Status) {
		writeErr(w, http.StatusBadRequest, "status inválido")
		return
	}
	res, err := s.db.Exec(`
		UPDATE order_items SET status = ?
		WHERE id = ? AND order_id = ? AND order_id IN (SELECT id FROM orders WHERE status = 'open')`,
		in.Status, itemID, id)
	if err != nil {
		serverErr(w, err)
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeErr(w, http.StatusNotFound, "item não encontrado ou comanda fechada")
		return
	}
	o, _ := s.loadOrder(id)
	writeJSON(w, http.StatusOK, o)
}

func (s *Server) closeOrder(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	res, err := s.db.Exec(`UPDATE orders SET status = 'closed', closed_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'open'`, id)
	if err != nil {
		serverErr(w, err)
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeErr(w, http.StatusConflict, "comanda já está fechada")
		return
	}
	o, _ := s.loadOrder(id)
	writeJSON(w, http.StatusOK, o)
}
