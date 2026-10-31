package main

import (
	"database/sql"
	"fmt"
	"net/http"
	"strconv"
	"time"
)

// Avisos entre a cozinha e o salão: item recusado (todos do salão veem), chamado (todos ou só o escolhido) e item pronto (só o garçom da mesa).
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
	Source      string `json:"source"` // área de produção que avisou
	CreatedBy   string `json:"created_by"`
	CreatedAt   string `json:"created_at"`
}

// listNotices: sem ?after (aparelho novo), só diz onde a lista está, para não tocar avisos antigos.
func (s *Server) listNotices(w http.ResponseWriter, r *http.Request) {
	u := userFrom(r)
	var last int64
	s.rdb.QueryRow(`SELECT COALESCE(MAX(id), 0) FROM notices`).Scan(&last)
	out := []Notice{}
	after, err := strconv.ParseInt(r.URL.Query().Get("after"), 10, 64)
	if err == nil && u.Role != "cozinha" {
		rows, err := s.rdb.Query(`SELECT id, kind, table_number, text, source, created_by, created_at FROM notices
			WHERE id > ? AND created_at >= datetime('now', '-12 hours') AND (kind = 'recusado' OR (kind = 'chamado' AND waiter_id IS NULL) OR waiter_id = ?) ORDER BY id LIMIT 50`, after, u.ID)
		if err != nil {
			serverErr(w, err)
			return
		}
		defer rows.Close()
		for rows.Next() {
			var n Notice
			rows.Scan(&n.ID, &n.Kind, &n.TableNumber, &n.Text, &n.Source, &n.CreatedBy, &n.CreatedAt)
			out = append(out, n)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"last": last, "notices": out})
}

// refuseItem: a produção não tem como fazer o item (acabou, por exemplo). Sai da comanda com o motivo e o salão é avisado.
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
		AreaID   int64  `json:"area_id"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	if !waiterMayChange(userFrom(r), in.AreaID) {
		writeErr(w, http.StatusForbidden, "sem permissão para alterar a produção")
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
	if !s.itemInMyArea(userFrom(r), itemID) {
		writeErr(w, http.StatusForbidden, "esse item é de outra área de produção")
		return
	}
	left := qty - canceled
	if status != "pendente" && status != "preparando" {
		writeErr(w, http.StatusConflict, "esse item já saiu da produção")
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
	if u.AreaID > 0 {
		in.AreaID = u.AreaID
	}
	var source string
	var others int
	s.db.QueryRow(`SELECT name FROM production_areas WHERE id = ?`, in.AreaID).Scan(&source)
	s.db.QueryRow(`SELECT COUNT(*) FROM item_areas WHERE item_id = ? AND area_id <> ?`, itemID, in.AreaID).Scan(&others)
	note := "Recusado na produção: " + reason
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
	if _, err := tx.Exec(`INSERT INTO notices (kind, table_number, waiter_id, text, source, created_by) VALUES ('recusado', ?, ?, ?, ?, ?)`, table, waiter, text, source, u.Name); err != nil {
		serverErr(w, err)
		return
	}
	if err := tx.Commit(); err != nil {
		serverErr(w, err)
		return
	}
	if others > 0 { // as outras áreas do item precisam parar também
		s.printCancel(id, itemID, in.Quantity, note, u)
	}
	w.WriteHeader(http.StatusNoContent)
}

// callWaiter: a produção chama o salão inteiro ou uma pessoa, com ou sem mesa. O aviso diz de qual área veio.
func (s *Server) callWaiter(w http.ResponseWriter, r *http.Request) {
	var in struct {
		TableNumber int    `json:"table_number"`
		Text        string `json:"text"`
		WaiterID    int64  `json:"waiter_id"` // 0 é todos
		AreaID      int64  `json:"area_id"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	if in.TableNumber < 0 || in.TableNumber > 9999 {
		writeErr(w, http.StatusBadRequest, "mesa inválida")
		return
	}
	var target any
	if in.WaiterID != 0 {
		var n int
		s.db.QueryRow(`SELECT COUNT(*) FROM employees WHERE id = ? AND active = 1 AND deleted = 0 AND role <> 'cozinha'`, in.WaiterID).Scan(&n)
		if n == 0 {
			writeErr(w, http.StatusBadRequest, "essa pessoa não está disponível")
			return
		}
		target = in.WaiterID
	}
	u := userFrom(r)
	if u.AreaID > 0 {
		in.AreaID = u.AreaID
	} else if in.AreaID == 0 {
		in.AreaID = s.firstArea()
	}
	var source string
	s.db.QueryRow(`SELECT name FROM production_areas WHERE id = ?`, in.AreaID).Scan(&source)
	if source == "" {
		writeErr(w, http.StatusBadRequest, "área de produção inválida")
		return
	}
	if _, err := s.db.Exec(`INSERT INTO notices (kind, table_number, waiter_id, text, source, created_by) VALUES ('chamado', ?, ?, ?, ?, ?)`,
		in.TableNumber, target, cleanText(in.Text, maxShort), source, u.Name); err != nil {
		serverErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// noticeReady avisa o garçom da mesa de que o item ficou pronto.
func noticeReady(tx *sql.Tx, orderID, itemID int64, by string) {
	tx.Exec(`INSERT INTO notices (kind, table_number, waiter_id, text, created_by)
		SELECT 'pronto', o.table_number, o.waiter_id, (i.quantity - i.canceled_qty) || '× ' || i.product_name, ?
		FROM order_items i JOIN orders o ON o.id = i.order_id WHERE i.id = ? AND i.order_id = ?`, by, itemID, orderID)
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
	AreaID       int64   `json:"area_id"`
	AreaName     string  `json:"area_name"`
}

// kitchenHistory: tudo o que passou pela produção no período, sem valores (a produção não vê dinheiro).
func (s *Server) kitchenHistory(w http.ResponseWriter, r *http.Request) {
	from, to, ok := period(r)
	if !ok {
		writeErr(w, http.StatusBadRequest, "período inválido")
		return
	}
	// Garçom sem a permissão só vê o dia de hoje, seja qual for o período pedido.
	if u := userFrom(r); u.Role == "garcom" && !u.can("historico") {
		from = time.Now().Format("2006-01-02")
		to = from
	}
	filter, filterArgs := areaFilter(userFrom(r))
	rows, err := s.rdb.Query(`
		SELECT i.id, o.table_number, i.product_name, i.options, i.quantity, i.canceled_qty, i.notes, CASE WHEN i.status = 'entregue' THEN i.status ELSE ia.status END, e.name,
		       i.created_at, ia.ready_at, i.delivered_at, c.name, i.canceled_at, i.cancel_reason, ia.area_id, COALESCE((SELECT a.name FROM production_areas a WHERE a.id = ia.area_id), '')
		FROM order_items i JOIN orders o ON o.id = i.order_id JOIN item_areas ia ON ia.item_id = i.id
		JOIN employees e ON e.id = i.created_by LEFT JOIN employees c ON c.id = i.canceled_by
		WHERE (ia.status = 'pronto' OR i.canceled_qty > 0)
		  AND i.created_at >= datetime(?, 'utc') AND i.created_at < datetime(?, '+1 day', 'utc')
		  `+filter+`
		ORDER BY i.id DESC LIMIT 2000`, append([]any{from, to}, filterArgs...)...)
	if err != nil {
		serverErr(w, err)
		return
	}
	defer rows.Close()
	list := []KitchenRecord{}
	for rows.Next() {
		var k KitchenRecord
		rows.Scan(&k.ID, &k.TableNumber, &k.ProductName, &k.Options, &k.Quantity, &k.CanceledQty, &k.Notes, &k.Status, &k.CreatedBy,
			&k.CreatedAt, &k.ReadyAt, &k.DeliveredAt, &k.CanceledBy, &k.CanceledAt, &k.CancelReason, &k.AreaID, &k.AreaName)
		list = append(list, k)
	}
	writeJSON(w, http.StatusOK, list)
}
