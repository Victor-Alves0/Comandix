package main

import (
	"fmt"
	"net/http"
	"strconv"
)

// Avisos entre a cozinha e o salão: item recusado e chamado da cozinha (todos do salão veem) e item pronto (só o garçom da mesa).
// Os aparelhos perguntam de tempos em tempos o que chegou depois do último aviso que viram.

const noticesSchema = `CREATE TABLE IF NOT EXISTS notices (
	id           INTEGER PRIMARY KEY AUTOINCREMENT,
	kind         TEXT NOT NULL CHECK (kind IN ('recusado', 'pronto', 'chamado')),
	table_number INTEGER NOT NULL,
	waiter_id    INTEGER,
	text         TEXT NOT NULL,
	created_by   TEXT NOT NULL DEFAULT '',
	created_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
)`

type Notice struct {
	ID          int64  `json:"id"`
	Kind        string `json:"kind"`
	TableNumber int    `json:"table_number"`
	Text        string `json:"text"`
	CreatedBy   string `json:"created_by"`
	CreatedAt   string `json:"created_at"`
}

// listNotices: sem ?after (aparelho novo), só diz onde a lista está, para não tocar avisos antigos.
func (s *Server) listNotices(w http.ResponseWriter, r *http.Request) {
	u := userFrom(r)
	var last int64
	s.db.QueryRow(`SELECT COALESCE(MAX(id), 0) FROM notices`).Scan(&last)
	out := []Notice{}
	after, err := strconv.ParseInt(r.URL.Query().Get("after"), 10, 64)
	if err == nil && u.Role != "cozinha" {
		rows, err := s.db.Query(`SELECT id, kind, table_number, text, created_by, created_at FROM notices
			WHERE id > ? AND created_at >= datetime('now', '-12 hours') AND (kind <> 'pronto' OR waiter_id = ?) ORDER BY id LIMIT 50`, after, u.ID)
		if err != nil {
			serverErr(w, err)
			return
		}
		defer rows.Close()
		for rows.Next() {
			var n Notice
			rows.Scan(&n.ID, &n.Kind, &n.TableNumber, &n.Text, &n.CreatedBy, &n.CreatedAt)
			out = append(out, n)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"last": last, "notices": out})
}

// refuseItem: a cozinha não tem como fazer o item (acabou, por exemplo). Sai da comanda com o motivo e o salão é avisado.
func (s *Server) refuseItem(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	itemID, ok := pathID(w, r, "itemId")
	if !ok || !s.openOrderOrFail(w, id) {
		return
	}
	var in struct {
		Quantity int    `json:"quantity"`
		Reason   string `json:"reason"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	reason := cleanText(in.Reason, maxShort)
	if reason == "" {
		writeErr(w, http.StatusBadRequest, "informe o motivo da recusa")
		return
	}
	var qty, canceled, table int
	var status, name, options string
	var waiter int64
	err := s.db.QueryRow(`SELECT i.quantity, i.canceled_qty, i.status, i.product_name, i.options, o.table_number, o.waiter_id
		FROM order_items i JOIN orders o ON o.id = i.order_id WHERE i.id = ? AND i.order_id = ?`, itemID, id).
		Scan(&qty, &canceled, &status, &name, &options, &table, &waiter)
	if err != nil {
		writeErr(w, http.StatusNotFound, "item não encontrado")
		return
	}
	left := qty - canceled
	if status != "pendente" && status != "preparando" {
		writeErr(w, http.StatusConflict, "esse item já saiu da cozinha")
		return
	}
	if in.Quantity < 1 || in.Quantity > left {
		writeErr(w, http.StatusBadRequest, fmt.Sprintf("dá para recusar de 1 a %d", left))
		return
	}
	newStatus := status
	if in.Quantity == left {
		newStatus = "cancelado"
	}
	u := userFrom(r)
	note := "Recusado pela cozinha: " + reason
	tx, err := s.db.Begin()
	if err != nil {
		serverErr(w, err)
		return
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`UPDATE order_items SET canceled_qty = canceled_qty + ?, status = ?, canceled_by = ?, canceled_at = CURRENT_TIMESTAMP,
		cancel_reason = CASE WHEN cancel_reason = '' THEN ? ELSE cancel_reason || '; ' || ? END WHERE id = ?`,
		in.Quantity, newStatus, u.ID, note, note, itemID); err != nil {
		serverErr(w, err)
		return
	}
	text := fmt.Sprintf("%d× %s recusado: %s", in.Quantity, itemLabel(name, options), reason)
	if _, err := tx.Exec(`INSERT INTO notices (kind, table_number, waiter_id, text, created_by) VALUES ('recusado', ?, ?, ?, ?)`, table, waiter, text, u.Name); err != nil {
		serverErr(w, err)
		return
	}
	tx.Exec(`DELETE FROM notices WHERE created_at < datetime('now', '-7 days')`)
	if err := tx.Commit(); err != nil {
		serverErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// callWaiter: a cozinha chama um garçom, com ou sem mesa.
func (s *Server) callWaiter(w http.ResponseWriter, r *http.Request) {
	var in struct {
		TableNumber int    `json:"table_number"`
		Text        string `json:"text"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	if in.TableNumber < 0 || in.TableNumber > 9999 {
		writeErr(w, http.StatusBadRequest, "mesa inválida")
		return
	}
	text := cleanText(in.Text, maxShort)
	if text == "" {
		text = "A cozinha está chamando"
	}
	if _, err := s.db.Exec(`INSERT INTO notices (kind, table_number, text, created_by) VALUES ('chamado', ?, ?, ?)`, in.TableNumber, text, userFrom(r).Name); err != nil {
		serverErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// noticeReady avisa o garçom da mesa de que o item ficou pronto.
func (s *Server) noticeReady(orderID, itemID int64, by string) {
	s.db.Exec(`INSERT INTO notices (kind, table_number, waiter_id, text, created_by)
		SELECT 'pronto', o.table_number, o.waiter_id, (i.quantity - i.canceled_qty) || '× ' || i.product_name, ?
		FROM order_items i JOIN orders o ON o.id = i.order_id WHERE i.id = ? AND i.order_id = ?`, by, itemID, orderID)
	s.db.Exec(`DELETE FROM notices WHERE created_at < datetime('now', '-7 days')`)
}

type KitchenRecord struct {
	ID           int64   `json:"id"`
	TableNumber  int     `json:"table_number"`
	ProductName  string  `json:"product_name"`
	Options      string  `json:"options"`
	Quantity     int     `json:"quantity"`
	CanceledQty  int     `json:"canceled_qty"`
	Notes        string  `json:"notes"`
	Status       string  `json:"status"`
	CreatedBy    string  `json:"created_by"`
	CreatedAt    string  `json:"created_at"`
	ReadyAt      *string `json:"ready_at"`
	DeliveredAt  *string `json:"delivered_at"`
	CanceledBy   *string `json:"canceled_by"`
	CanceledAt   *string `json:"canceled_at"`
	CancelReason string  `json:"cancel_reason"`
}

// kitchenHistory: tudo o que passou pela cozinha no período, sem valores (a cozinha não vê dinheiro).
func (s *Server) kitchenHistory(w http.ResponseWriter, r *http.Request) {
	from, to, ok := period(r)
	if !ok {
		writeErr(w, http.StatusBadRequest, "período inválido")
		return
	}
	rows, err := s.db.Query(`
		SELECT i.id, o.table_number, i.product_name, i.options, i.quantity, i.canceled_qty, i.notes, i.status, e.name,
		       i.created_at, i.ready_at, i.delivered_at, c.name, i.canceled_at, i.cancel_reason
		FROM order_items i JOIN orders o ON o.id = i.order_id JOIN products p ON p.id = i.product_id AND p.kitchen = 1
		JOIN employees e ON e.id = i.created_by LEFT JOIN employees c ON c.id = i.canceled_by
		WHERE (i.status IN ('pronto', 'entregue') OR i.canceled_qty > 0)
		  AND i.created_at >= datetime(?, 'utc') AND i.created_at < datetime(?, '+1 day', 'utc')
		ORDER BY i.id DESC LIMIT 2000`, from, to)
	if err != nil {
		serverErr(w, err)
		return
	}
	defer rows.Close()
	list := []KitchenRecord{}
	for rows.Next() {
		var k KitchenRecord
		rows.Scan(&k.ID, &k.TableNumber, &k.ProductName, &k.Options, &k.Quantity, &k.CanceledQty, &k.Notes, &k.Status, &k.CreatedBy,
			&k.CreatedAt, &k.ReadyAt, &k.DeliveredAt, &k.CanceledBy, &k.CanceledAt, &k.CancelReason)
		list = append(list, k)
	}
	writeJSON(w, http.StatusOK, list)
}
