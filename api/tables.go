package main

import (
	"database/sql"
	"errors"
	"net/http"
	"strconv"
	"strings"
)

// ---- Salão ----

const maxTables = 9999

type Settings struct {
	TableCount int `json:"table_count"`
}

func (s *Server) getSettings(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, Settings{TableCount: s.tableCount()})
}

func (s *Server) updateSettings(w http.ResponseWriter, r *http.Request) {
	var in Settings
	if !readJSON(w, r, &in) {
		return
	}
	if in.TableCount < 1 || in.TableCount > maxTables {
		writeErr(w, http.StatusBadRequest, "a quantidade de mesas vai de 1 a 9999")
		return
	}
	var highest int
	s.db.QueryRow(`SELECT COALESCE(MAX(table_number), 0) FROM orders WHERE status = 'open'`).Scan(&highest)
	if in.TableCount < highest {
		writeErr(w, http.StatusConflict, "a mesa "+strconv.Itoa(highest)+" está aberta; feche-a antes de reduzir o salão")
		return
	}
	if err := s.setSetting("table_count", in.TableCount); err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, in)
}

// ---- Mesas ----

// OpenTable resume uma mesa em atendimento; mesas livres não aparecem, só a contagem total.
type OpenTable struct {
	Number     int    `json:"number"`
	OrderID    int64  `json:"order_id"`
	WaiterID   int64  `json:"waiter_id"`
	WaiterName string `json:"waiter_name"`
	OpenedAt   string `json:"opened_at"`
	TotalCents *int64 `json:"total_cents,omitempty"` // só para gerente e caixa
	ItemCount  int    `json:"item_count"`
	ReadyCount int    `json:"ready_count"`
}

func (s *Server) listTables(w http.ResponseWriter, r *http.Request) {
	rows, err := s.db.Query(`
		SELECT o.table_number, o.id, o.waiter_id, e.name, o.opened_at,
		       COALESCE(SUM(CASE WHEN i.status != 'cancelado' THEN i.quantity * i.unit_price_cents END), 0),
		       COALESCE(SUM(CASE WHEN i.status != 'cancelado' THEN i.quantity END), 0),
		       COUNT(CASE WHEN i.status = 'pronto' THEN 1 END)
		FROM orders o
		JOIN employees e ON e.id = o.waiter_id
		LEFT JOIN order_items i ON i.order_id = o.id
		WHERE o.status = 'open'
		GROUP BY o.id ORDER BY o.table_number`)
	if err != nil {
		serverErr(w, err)
		return
	}
	defer rows.Close()
	open := []OpenTable{}
	showMoney := financial(userFrom(r))
	for rows.Next() {
		var t OpenTable
		var total int64
		rows.Scan(&t.Number, &t.OrderID, &t.WaiterID, &t.WaiterName, &t.OpenedAt, &total, &t.ItemCount, &t.ReadyCount)
		if showMoney {
			t.TotalCents = &total
		}
		open = append(open, t)
	}
	writeJSON(w, http.StatusOK, map[string]any{"count": s.tableCount(), "open": open})
}

func (s *Server) tableNumber(w http.ResponseWriter, r *http.Request) (int, bool) {
	n, err := strconv.Atoi(r.PathValue("number"))
	if err != nil || n < 1 || n > s.tableCount() {
		writeErr(w, http.StatusNotFound, "mesa não existe neste salão")
		return 0, false
	}
	return n, true
}

// getTable devolve a mesa com a comanda aberta, se houver.
func (s *Server) getTable(w http.ResponseWriter, r *http.Request) {
	n, ok := s.tableNumber(w, r)
	if !ok {
		return
	}
	resp := map[string]any{"number": n, "order": nil}
	var id int64
	if err := s.db.QueryRow(`SELECT id FROM orders WHERE table_number = ? AND status = 'open'`, n).Scan(&id); err == nil {
		o, err := s.loadOrder(id)
		if err != nil {
			serverErr(w, err)
			return
		}
		resp["order"] = redact(o, userFrom(r))
	}
	writeJSON(w, http.StatusOK, resp)
}

// ---- Comandas ----

type OrderItem struct {
	ID             int64  `json:"id"`
	ProductID      int64  `json:"product_id"`
	ProductName    string `json:"product_name"`
	Quantity       int    `json:"quantity"`
	UnitPriceCents *int64 `json:"unit_price_cents,omitempty"`
	Notes          string `json:"notes"`
	Status         string `json:"status"`
	CreatedBy      string `json:"created_by"`
	CreatedAt      string `json:"created_at"`
}

type Order struct {
	ID          int64       `json:"id"`
	TableNumber int         `json:"table_number"`
	WaiterName  string      `json:"waiter_name"`
	Status      string      `json:"status"`
	OpenedAt    string      `json:"opened_at"`
	ClosedAt    *string     `json:"closed_at"`
	Payment     *string     `json:"payment_method"`
	TotalCents  *int64      `json:"total_cents,omitempty"`
	Items       []OrderItem `json:"items"`
}

// redact tira os valores da comanda para quem não lida com dinheiro (garçom e cozinha).
func redact(o *Order, u User) *Order {
	if o == nil || financial(u) {
		return o
	}
	o.TotalCents = nil
	for i := range o.Items {
		o.Items[i].UnitPriceCents = nil
	}
	return o
}

// sendOrder recarrega a comanda e responde já com os valores filtrados pela função de quem pediu.
func (s *Server) sendOrder(w http.ResponseWriter, r *http.Request, status int, id int64) {
	o, err := s.loadOrder(id)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, status, redact(o, userFrom(r)))
}

// openOrder abre uma comanda na mesa; se já houver uma aberta, devolve a existente.
func (s *Server) openOrder(w http.ResponseWriter, r *http.Request) {
	n, ok := s.tableNumber(w, r)
	if !ok {
		return
	}
	var existing int64
	if err := s.db.QueryRow(`SELECT id FROM orders WHERE table_number = ? AND status = 'open'`, n).Scan(&existing); err == nil {
		s.sendOrder(w, r, http.StatusOK, existing)
		return
	}
	res, err := s.db.Exec(`INSERT INTO orders (table_number, waiter_id) VALUES (?, ?)`, n, userFrom(r).ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	id, _ := res.LastInsertId()
	s.sendOrder(w, r, http.StatusCreated, id)
}

func (s *Server) loadOrder(id int64) (*Order, error) {
	var total int64
	o := &Order{Items: []OrderItem{}, TotalCents: &total}
	err := s.db.QueryRow(`
		SELECT o.id, o.table_number, e.name, o.status, o.opened_at, o.closed_at, o.payment_method
		FROM orders o JOIN employees e ON e.id = o.waiter_id
		WHERE o.id = ?`, id).Scan(&o.ID, &o.TableNumber, &o.WaiterName, &o.Status, &o.OpenedAt, &o.ClosedAt, &o.Payment)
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
		var price int64
		rows.Scan(&it.ID, &it.ProductID, &it.ProductName, &it.Quantity, &price, &it.Notes, &it.Status, &it.CreatedBy, &it.CreatedAt)
		it.UnitPriceCents = &price
		if it.Status != "cancelado" {
			total += int64(it.Quantity) * price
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
	writeJSON(w, http.StatusOK, redact(o, userFrom(r)))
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
	var itemIDs []int64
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
		res, err := tx.Exec(`INSERT INTO order_items (order_id, product_id, product_name, quantity, unit_price_cents, notes, created_by)
			VALUES (?, ?, ?, ?, ?, ?, ?)`, id, it.ProductID, name, it.Quantity, price, strings.TrimSpace(it.Notes), userFrom(r).ID)
		if err != nil {
			serverErr(w, err)
			return
		}
		itemID, _ := res.LastInsertId()
		itemIDs = append(itemIDs, itemID)
	}
	if err := tx.Commit(); err != nil {
		serverErr(w, err)
		return
	}
	// O pedido já está salvo; a impressão vem depois e uma impressora fora do ar não desfaz o lançamento.
	prints := s.printOrderItems(id, itemIDs, userFrom(r))
	o, err := s.loadOrder(id)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"order": redact(o, userFrom(r)), "prints": prints})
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
	s.sendOrder(w, r, http.StatusOK, id)
}

var paymentMethods = []string{"dinheiro", "pix", "credito", "debito"}

func (s *Server) closeOrder(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	var in struct {
		PaymentMethod string `json:"payment_method"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	if !contains(paymentMethods, in.PaymentMethod) {
		writeErr(w, http.StatusBadRequest, "escolha a forma de pagamento")
		return
	}
	res, err := s.db.Exec(`UPDATE orders SET status = 'closed', closed_at = CURRENT_TIMESTAMP, closed_by = ?, payment_method = ?
		WHERE id = ? AND status = 'open'`, userFrom(r).ID, in.PaymentMethod, id)
	if err != nil {
		serverErr(w, err)
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeErr(w, http.StatusConflict, "comanda já está fechada")
		return
	}
	prints := s.printBill(id, in.PaymentMethod, userFrom(r))
	o, err := s.loadOrder(id)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"order": o, "prints": prints})
}
