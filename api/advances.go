package main

import (
	"cmp"
	"net/http"
	"strings"
)

// Adiantamentos: parte da conta paga com a mesa ainda aberta (um cliente vai embora, os outros continuam).
// Ficam em order_payments com advance = 1: entram no caixa na hora (pela sessão em que foram recebidos)
// e abatem do total quando a conta fecha. Cancelar devolve o valor: a linha fica no histórico, fora das somas.

type Advance struct {
	ID           int64   `json:"id"`
	MethodName   string  `json:"method_name"`
	PayerName    string  `json:"payer_name,omitempty"`
	AmountCents  int64   `json:"amount_cents"`
	CreatedBy    string  `json:"created_by"`
	CreatedAt    string  `json:"created_at"`
	CanceledBy   *string `json:"canceled_by,omitempty"`
	CanceledAt   *string `json:"canceled_at,omitempty"`
	CancelReason string  `json:"cancel_reason,omitempty"`
}

// loadAdvances traz todos os adiantamentos da comanda, inclusive os cancelados (para o histórico da mesa).
func (s *Server) loadAdvances(orderID int64) ([]Advance, error) {
	rows, err := s.rdb.Query(`
		SELECT p.id, p.method_name, p.payer_name, p.amount_cents, COALESCE(e.name, ''), p.created_at, c.name, p.canceled_at, p.cancel_reason
		FROM order_payments p LEFT JOIN employees e ON e.id = p.created_by LEFT JOIN employees c ON c.id = p.canceled_by
		WHERE p.order_id = ? AND p.advance = 1 ORDER BY p.id`, orderID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []Advance{}
	for rows.Next() {
		var a Advance
		rows.Scan(&a.ID, &a.MethodName, &a.PayerName, &a.AmountCents, &a.CreatedBy, &a.CreatedAt, &a.CanceledBy, &a.CanceledAt, &a.CancelReason)
		list = append(list, a)
	}
	return list, nil
}

// addAdvance recebe parte da conta. Vai até o que ainda falta dos itens lançados.
func (s *Server) addAdvance(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	var in struct {
		Key         string `json:"key"`
		MethodID    int64  `json:"method_id"`
		AmountCents int64  `json:"amount_cents"`
		PayerName   string `json:"payer_name"`
	}
	if !readJSON(w, r, &in) || !validKey(w, in.Key) {
		return
	}
	in.PayerName = strings.TrimSpace(in.PayerName)
	print := actionPrint("adiantamento", id, in.MethodID, in.AmountCents, in.PayerName)
	const changed = "o adiantamento anterior já foi registrado: confira antes de receber de novo"
	if keyAnswered(w, s.db, in.Key, print, changed, func(ref int64) { s.replayAdvance(w, ref) }) || !s.openOrderOrFail(w, id) {
		return
	}
	if len([]rune(in.PayerName)) > 60 {
		writeErr(w, http.StatusBadRequest, "nome longo demais (máximo 60 caracteres)")
		return
	}
	session, err := s.openSession()
	if err != nil {
		writeErr(w, http.StatusConflict, err.Error())
		return
	}
	var name string
	if s.db.QueryRow(`SELECT name FROM payment_methods WHERE id = ? AND active = 1`, in.MethodID).Scan(&name) != nil {
		writeErr(w, http.StatusBadRequest, "forma de pagamento inválida")
		return
	}
	// Confere e grava na mesma transação: a conta não muda nem fecha no meio do caminho.
	tx, err := s.db.Begin()
	if err != nil {
		serverErr(w, err)
		return
	}
	defer tx.Rollback()
	// De novo aqui dentro: duas repetições ao mesmo tempo passam pela conferência de cima, mas só uma grava por vez.
	if keyAnswered(w, tx, in.Key, print, changed, func(ref int64) { tx.Rollback(); s.replayAdvance(w, ref) }) {
		return
	}
	var orderStatus string
	var due int64
	err = tx.QueryRow(`SELECT o.status,
		COALESCE((SELECT SUM((quantity - canceled_qty) * unit_price_cents) FROM order_items WHERE order_id = o.id), 0)
		- COALESCE((SELECT SUM(amount_cents) FROM order_payments WHERE order_id = o.id AND canceled_at IS NULL), 0)
		FROM orders o WHERE o.id = ?`, id).Scan(&orderStatus, &due)
	if err != nil || orderStatus != "open" {
		writeErr(w, http.StatusConflict, "a conta não está aberta")
		return
	}
	if due <= 0 {
		writeErr(w, http.StatusBadRequest, "a conta já está toda paga: receba a conta para fechar")
		return
	}
	if in.AmountCents <= 0 || in.AmountCents > due {
		writeErr(w, http.StatusBadRequest, "o adiantamento vai até "+brl(due))
		return
	}
	res, err := tx.Exec(`INSERT INTO order_payments (order_id, method_id, method_name, payer_name, amount_cents, advance, created_by, session_id)
		VALUES (?, ?, ?, ?, ?, 1, ?, ?)`, id, in.MethodID, name, in.PayerName, in.AmountCents, userFrom(r).ID, session)
	if err != nil {
		serverErr(w, err)
		return
	}
	payment, _ := res.LastInsertId()
	if err := saveKey(tx, in.Key, print, payment); err != nil {
		serverErr(w, err)
		return
	}
	if err := tx.Commit(); err != nil {
		serverErr(w, err)
		return
	}
	o, err := s.loadOrder(id)
	if err != nil {
		serverErr(w, err)
		return
	}
	var prints []PrintResult
	if s.settingInt("advance_receipt", 0) == 1 {
		prints = s.printAdvance(o, name, in.AmountCents, userFrom(r))
	}
	writeJSON(w, http.StatusCreated, map[string]any{"order": o, "prints": prints})
}

// replayAdvance responde um adiantamento repetido com a comanda onde ele está hoje (pode ter sido transferido).
func (s *Server) replayAdvance(w http.ResponseWriter, payment int64) {
	var orderID int64
	if err := s.rdb.QueryRow(`SELECT order_id FROM order_payments WHERE id = ?`, payment).Scan(&orderID); err != nil {
		serverErr(w, err)
		return
	}
	o, err := s.loadOrder(orderID)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"order": o, "prints": nil, "replayed": true})
}

// cancelAdvance devolve um adiantamento ao cliente: sai das somas (e do dinheiro esperado na gaveta).
func (s *Server) cancelAdvance(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	advID, ok := pathID(w, r, "advId")
	if !ok || !s.openOrderOrFail(w, id) {
		return
	}
	var in struct {
		Reason string `json:"reason"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	if !updated(s.db.Exec(`UPDATE order_payments SET canceled_at = CURRENT_TIMESTAMP, canceled_by = ?, cancel_reason = ?
		WHERE id = ? AND order_id = ? AND advance = 1 AND canceled_at IS NULL`, userFrom(r).ID, cleanText(in.Reason, maxShort), advID, id)) {
		writeErr(w, http.StatusNotFound, "adiantamento não encontrado ou já cancelado")
		return
	}
	s.sendOrder(w, r, http.StatusOK, id)
}

// cancelTable cancela a mesa inteira: todos os itens que estão na conta (com motivo) e a comanda.
// A cozinha recebe o aviso do que ainda não saiu. Adiantamentos pagos são cancelados junto (o dinheiro volta
// ao cliente), só com a confirmação de quem pode mexer no caixa.
func (s *Server) cancelTable(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok || !s.openOrderOrFail(w, id) {
		return
	}
	var in struct {
		Reason         string `json:"reason"`
		CancelAdvances bool   `json:"cancel_advances"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	reason := cleanText(in.Reason, maxShort)
	type live struct {
		id     int64
		qty    int
		status string
	}
	var items []live
	rows, err := s.db.Query(`SELECT id, quantity - canceled_qty, status FROM order_items WHERE order_id = ? AND quantity > canceled_qty`, id)
	if err != nil {
		serverErr(w, err)
		return
	}
	for rows.Next() {
		var it live
		rows.Scan(&it.id, &it.qty, &it.status)
		items = append(items, it)
	}
	rows.Close()
	keep := s.hasHistory(id) // antes da transação: com uma conexão só, consulta fora dela trava
	tx, err := s.db.Begin()
	if err != nil {
		serverErr(w, err)
		return
	}
	defer tx.Rollback()
	// Conta dentro da transação: um adiantamento recebido agora não passa sem confirmação.
	var advances int
	if err := tx.QueryRow(`SELECT COUNT(*) FROM order_payments WHERE order_id = ? AND canceled_at IS NULL`, id).Scan(&advances); err != nil {
		serverErr(w, err)
		return
	}
	if advances > 0 {
		u := userFrom(r)
		if u.Role != "admin" && u.Role != "caixa" {
			writeErr(w, http.StatusForbidden, "a mesa tem adiantamentos: só o caixa ou o gerente pode cancelar")
			return
		}
		if !in.CancelAdvances {
			writeErr(w, http.StatusConflict, "a mesa tem adiantamentos: confirme que eles também serão cancelados")
			return
		}
		if _, err := tx.Exec(`UPDATE order_payments SET canceled_at = CURRENT_TIMESTAMP, canceled_by = ?, cancel_reason = ?
			WHERE order_id = ? AND canceled_at IS NULL`, u.ID, cmp.Or(reason, "Mesa cancelada"), id); err != nil {
			serverErr(w, err)
			return
		}
		keep = true
	}
	for _, it := range items {
		if _, err := tx.Exec(`UPDATE order_items SET canceled_qty = quantity, status = 'cancelado', canceled_by = ?, canceled_at = CURRENT_TIMESTAMP,
			cancel_reason = CASE WHEN ? = '' THEN cancel_reason WHEN cancel_reason = '' THEN ? ELSE cancel_reason || '; ' || ? END WHERE id = ?`,
			userFrom(r).ID, reason, reason, reason, it.id); err != nil {
			serverErr(w, err)
			return
		}
	}
	if err := voidOrder(tx, id, userFrom(r).ID, keep); err != nil {
		serverErr(w, err)
		return
	}
	if err := tx.Commit(); err != nil {
		serverErr(w, err)
		return
	}
	var prints []PrintResult
	for _, it := range items {
		if s.warnsCancel(it.id, it.status) {
			prints = append(prints, s.printCancel(id, it.id, it.qty, reason, userFrom(r))...)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"prints": prints})
}

// cancelOpenTables cancela todas as mesas abertas de uma vez, com itens e adiantamentos.
// Avisa a produção do que ainda não saiu.
func (s *Server) cancelOpenTables(u User, reason string) ([]PrintResult, error) {
	type live struct {
		order, id int64
		qty       int
		status    string
	}
	var items []live
	rows, err := s.db.Query(`SELECT i.order_id, i.id, i.quantity - i.canceled_qty, i.status FROM order_items i JOIN orders o ON o.id = i.order_id
		WHERE o.status = 'open' AND i.quantity > i.canceled_qty`)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var it live
		rows.Scan(&it.order, &it.id, &it.qty, &it.status)
		items = append(items, it)
	}
	rows.Close()
	// Antes de cancelar: depois, tudo já saiu da produção.
	warn := make([]live, 0, len(items))
	for _, it := range items {
		if s.warnsCancel(it.id, it.status) {
			warn = append(warn, it)
		}
	}

	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	var orders []int64
	list, err := tx.Query(`SELECT id FROM orders WHERE status = 'open'`)
	if err != nil {
		return nil, err
	}
	for list.Next() {
		var id int64
		list.Scan(&id)
		orders = append(orders, id)
	}
	list.Close()
	for _, id := range orders {
		if _, err := tx.Exec(`UPDATE order_items SET status = 'cancelado', canceled_by = ?, canceled_at = CURRENT_TIMESTAMP,
			cancel_reason = CASE WHEN cancel_reason = '' THEN ? ELSE cancel_reason || '; ' || ? END, canceled_qty = quantity
			WHERE order_id = ? AND quantity > canceled_qty`, u.ID, reason, reason, id); err != nil {
			return nil, err
		}
		if _, err := tx.Exec(`UPDATE order_payments SET canceled_at = CURRENT_TIMESTAMP, canceled_by = ?, cancel_reason = ?
			WHERE order_id = ? AND canceled_at IS NULL`, u.ID, reason, id); err != nil {
			return nil, err
		}
		var n int
		if err := tx.QueryRow(`SELECT (SELECT COUNT(*) FROM order_items WHERE order_id = ?) + (SELECT COUNT(*) FROM order_payments WHERE order_id = ?)`, id, id).Scan(&n); err != nil {
			return nil, err
		}
		if err := voidOrder(tx, id, u.ID, n > 0); err != nil {
			return nil, err
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	var prints []PrintResult
	for _, it := range warn {
		prints = append(prints, s.printCancel(it.order, it.id, it.qty, reason, u)...)
	}
	return prints, nil
}

func (s *Server) activeAdvances(orderID int64) int {
	var n int
	s.db.QueryRow(`SELECT COUNT(*) FROM order_payments WHERE order_id = ? AND canceled_at IS NULL`, orderID).Scan(&n)
	return n
}

// hasHistory diz se a comanda já teve algo lançado ou pago (mesmo que cancelado depois).
func (s *Server) hasHistory(id int64) bool {
	var n int
	s.db.QueryRow(`SELECT (SELECT COUNT(*) FROM order_items WHERE order_id = ?) + (SELECT COUNT(*) FROM order_payments WHERE order_id = ?)`, id, id).Scan(&n)
	return n > 0
}

// voidOrder tira a mesa do salão sem cobrar: comanda sem histórico some; com histórico, fecha zerada e
// marcada como cancelada (fora das vendas, mas no histórico de cancelamentos).
func voidOrder(db execer, id, userID int64, keep bool) error {
	if !keep {
		db.Exec(`DELETE FROM print_jobs WHERE order_id = ?`, id)
		_, err := db.Exec(`DELETE FROM orders WHERE id = ? AND status = 'open'`, id)
		return err
	}
	_, err := db.Exec(`UPDATE orders SET status = 'closed', voided = 1, closed_at = CURRENT_TIMESTAMP, closed_by = ?, payment_method = 'Mesa cancelada'
		WHERE id = ? AND status = 'open'`, userID, id)
	return err
}
