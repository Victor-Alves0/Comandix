package main

import (
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"strings"
)

// openOrderOrFail confere que a comanda existe e está aberta.
func (s *Server) openOrderOrFail(w http.ResponseWriter, id int64) bool {
	var status string
	if err := s.db.QueryRow(`SELECT status FROM orders WHERE id = ?`, id).Scan(&status); err != nil {
		writeErr(w, http.StatusNotFound, "comanda não encontrada")
		return false
	}
	if status != "open" {
		writeErr(w, http.StatusConflict, "comanda já está fechada")
		return false
	}
	return true
}

// ---- Pedir conta ----

// requestBill marca a mesa como "Conta" (o cliente pediu para fechar) e imprime a pré-conta.
func (s *Server) requestBill(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok || !s.openOrderOrFail(w, id) {
		return
	}
	if _, err := s.db.Exec(`UPDATE orders SET bill_requested_at = COALESCE(bill_requested_at, CURRENT_TIMESTAMP) WHERE id = ?`, id); err != nil {
		serverErr(w, err)
		return
	}
	prints := s.printBill(id, billOpts{printer: queryID(r, "printer")}, userFrom(r))
	o, err := s.loadOrder(id)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"order": redact(o, userFrom(r)), "prints": prints})
}

// ---- Cancelar item ----

// cancelItem cancela toda a quantidade ou parte dela (ex.: 1 de 3) e avisa a cozinha se o prato ainda não saiu.
func (s *Server) cancelItem(w http.ResponseWriter, r *http.Request) {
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
	var qty, canceled int
	var status string
	err := s.db.QueryRow(`SELECT quantity, canceled_qty, status FROM order_items WHERE id = ? AND order_id = ?`, itemID, id).Scan(&qty, &canceled, &status)
	if err != nil {
		writeErr(w, http.StatusNotFound, "item não encontrado")
		return
	}
	left := qty - canceled
	if in.Quantity < 1 || in.Quantity > left {
		writeErr(w, http.StatusBadRequest, fmt.Sprintf("dá para cancelar de 1 a %d", left))
		return
	}
	newStatus := status
	if in.Quantity == left {
		newStatus = "cancelado"
	}
	reason := cleanText(in.Reason, maxShort)
	_, err = s.db.Exec(`UPDATE order_items SET canceled_qty = canceled_qty + ?, status = ?, canceled_by = ?, canceled_at = CURRENT_TIMESTAMP,
		cancel_reason = CASE WHEN ? = '' THEN cancel_reason WHEN cancel_reason = '' THEN ? ELSE cancel_reason || '; ' || ? END
		WHERE id = ?`, in.Quantity, newStatus, userFrom(r).ID, reason, reason, reason, itemID)
	if err != nil {
		serverErr(w, err)
		return
	}
	var prints []PrintResult
	if status == "pendente" || status == "preparando" {
		prints = s.printCancel(id, itemID, in.Quantity, reason, userFrom(r))
	}
	o, err := s.loadOrder(id)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"order": redact(o, userFrom(r)), "prints": prints})
}

// ---- Transferir / juntar ----

// transferOrder leva a comanda inteira (ou só alguns itens) para outra mesa.
// Se a mesa de destino já estiver aberta, os itens entram na comanda dela (juntar mesas).
func (s *Server) transferOrder(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok || !s.openOrderOrFail(w, id) {
		return
	}
	var in struct {
		TableNumber int     `json:"table_number"`
		ItemIDs     []int64 `json:"item_ids"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	var from, waiter int64
	s.db.QueryRow(`SELECT table_number, waiter_id FROM orders WHERE id = ?`, id).Scan(&from, &waiter)
	if in.TableNumber < 1 || in.TableNumber > s.tableCount() {
		writeErr(w, http.StatusBadRequest, fmt.Sprintf("o salão tem mesas de 1 a %d", s.tableCount()))
		return
	}
	if int64(in.TableNumber) == from {
		writeErr(w, http.StatusBadRequest, "escolha outra mesa")
		return
	}
	whole := len(in.ItemIDs) == 0

	tx, err := s.db.Begin()
	if err != nil {
		serverErr(w, err)
		return
	}
	defer tx.Rollback()

	var target int64
	err = tx.QueryRow(`SELECT id FROM orders WHERE table_number = ? AND status = 'open'`, in.TableNumber).Scan(&target)
	switch {
	case errors.Is(err, sql.ErrNoRows) && whole:
		// Mesa livre e comanda inteira: só troca o número.
		if _, err := tx.Exec(`UPDATE orders SET table_number = ? WHERE id = ?`, in.TableNumber, id); err != nil {
			serverErr(w, err)
			return
		}
		target = id
	case errors.Is(err, sql.ErrNoRows):
		res, err := tx.Exec(`INSERT INTO orders (table_number, waiter_id) VALUES (?, ?)`, in.TableNumber, waiter)
		if err != nil {
			serverErr(w, err)
			return
		}
		target, _ = res.LastInsertId()
	case err != nil:
		serverErr(w, err)
		return
	}

	if target != id {
		q := `UPDATE order_items SET order_id = ? WHERE order_id = ?`
		args := []any{target, id}
		if !whole {
			q += ` AND id IN (` + strings.TrimSuffix(strings.Repeat("?,", len(in.ItemIDs)), ",") + `)`
			for _, it := range in.ItemIDs {
				args = append(args, it)
			}
		}
		if _, err := tx.Exec(q, args...); err != nil {
			serverErr(w, err)
			return
		}
		tx.Exec(`UPDATE orders SET bill_requested_at = NULL WHERE id = ?`, target)
		if whole {
			// Comanda de origem ficou vazia: o histórico de impressão passa para a de destino e ela some.
			tx.Exec(`UPDATE print_jobs SET order_id = ? WHERE order_id = ?`, target, id)
			if _, err := tx.Exec(`DELETE FROM orders WHERE id = ?`, id); err != nil {
				serverErr(w, err)
				return
			}
		}
	}
	if err := tx.Commit(); err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"table_number": in.TableNumber, "order_id": target})
}

// ---- Receber conta ----

type PaymentMethod struct {
	ID       int64  `json:"id"`
	Name     string `json:"name"`
	Kind     string `json:"kind"` // "dinheiro" aceita troco
	Active   bool   `json:"active"`
	Position int    `json:"position"`
}

// closeOrder recebe a conta: desconto, taxa de serviço, gorjeta (só anotada) e uma ou mais formas de pagamento.
// Pagou a mais? O troco sai primeiro do dinheiro recebido (gravado já sem ele); se passar disso
// (ex.: passou R$ 100 no cartão numa conta de R$ 80), a diferença sai da gaveta e vira sangria automática.
func (s *Server) closeOrder(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok || !s.openOrderOrFail(w, id) {
		return
	}
	var in struct {
		DiscountCents int64 `json:"discount_cents"`
		ServiceCents  int64 `json:"service_cents"`
		TipCents      int64 `json:"tip_cents"`
		PrinterID     int64 `json:"printer_id"` // impressora do comprovante (0 = a única de contas)
		Payments      []struct {
			MethodID    int64 `json:"method_id"`
			AmountCents int64 `json:"amount_cents"`
		} `json:"payments"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	session, err := s.openSession()
	if err != nil {
		writeErr(w, http.StatusConflict, err.Error())
		return
	}
	o, err := s.loadOrder(id)
	if err != nil {
		serverErr(w, err)
		return
	}
	subtotal := *o.SubtotalCents
	if in.DiscountCents < 0 || in.DiscountCents > subtotal {
		writeErr(w, http.StatusBadRequest, "desconto maior que a conta")
		return
	}
	if in.ServiceCents < 0 || in.ServiceCents > subtotal*30/100 {
		writeErr(w, http.StatusBadRequest, "taxa de serviço acima de 30%")
		return
	}
	if !validCents(in.TipCents) || len(in.Payments) > 20 {
		writeErr(w, http.StatusBadRequest, "gorjeta inválida")
		return
	}
	total := subtotal - in.DiscountCents + in.ServiceCents

	type line struct {
		methodID int64
		name     string
		cash     bool
		amount   int64
	}
	var lines []line
	var paid, cash int64
	for _, p := range in.Payments {
		var m PaymentMethod
		err := s.db.QueryRow(`SELECT id, name, kind FROM payment_methods WHERE id = ? AND active = 1`, p.MethodID).Scan(&m.ID, &m.Name, &m.Kind)
		if err != nil || p.AmountCents <= 0 || p.AmountCents > maxCents {
			writeErr(w, http.StatusBadRequest, "forma de pagamento inválida")
			return
		}
		lines = append(lines, line{m.ID, m.Name, m.Kind == "dinheiro", p.AmountCents})
		paid += p.AmountCents
		if m.Kind == "dinheiro" {
			cash += p.AmountCents
		}
	}
	if paid < total {
		writeErr(w, http.StatusBadRequest, "faltam "+brl(total-paid)+" para fechar a conta")
		return
	}
	change := paid - total
	fromDrawer := max(0, change-cash) // troco que não veio do dinheiro desta conta

	// Desconta o troco das linhas em dinheiro, da última para a primeira.
	for i := len(lines) - 1; i >= 0 && change > 0; i-- {
		if !lines[i].cash {
			continue
		}
		take := min(change, lines[i].amount)
		lines[i].amount -= take
		change -= take
	}
	changeCents := paid - total

	tx, err := s.db.Begin()
	if err != nil {
		serverErr(w, err)
		return
	}
	defer tx.Rollback()
	var names []string
	for _, l := range lines {
		if l.amount == 0 {
			continue
		}
		if _, err := tx.Exec(`INSERT INTO order_payments (order_id, method_id, method_name, amount_cents) VALUES (?, ?, ?, ?)`, id, l.methodID, l.name, l.amount); err != nil {
			serverErr(w, err)
			return
		}
		if !contains(names, l.name) {
			names = append(names, l.name)
		}
	}
	res, err := tx.Exec(`UPDATE orders SET status = 'closed', closed_at = CURRENT_TIMESTAMP, closed_by = ?, payment_method = ?,
		discount_cents = ?, service_cents = ?, tip_cents = ?, session_id = ? WHERE id = ? AND status = 'open'`,
		userFrom(r).ID, strings.Join(names, " + "), in.DiscountCents, in.ServiceCents, in.TipCents, session, id)
	if err != nil {
		serverErr(w, err)
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeErr(w, http.StatusConflict, "comanda já está fechada")
		return
	}
	if fromDrawer > 0 {
		if _, err := tx.Exec(`INSERT INTO cash_moves (session_id, kind, amount_cents, reason, created_by) VALUES (?, 'sangria', ?, ?, ?)`,
			session, fromDrawer, fmt.Sprintf("Troco da mesa %02d (pago a mais em %s)", o.TableNumber, strings.Join(names, " + ")), userFrom(r).ID); err != nil {
			serverErr(w, err)
			return
		}
	}
	if err := tx.Commit(); err != nil {
		serverErr(w, err)
		return
	}
	prints := s.printBill(id, billOpts{closed: true, change: changeCents, cashChange: changeCents - fromDrawer, printer: in.PrinterID}, userFrom(r))
	o, err = s.loadOrder(id)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"order": o, "change_cents": changeCents, "prints": prints})
}

// ---- Formas de pagamento ----

func (s *Server) listPaymentMethods(w http.ResponseWriter, r *http.Request) {
	q := `SELECT id, name, kind, active, position FROM payment_methods WHERE deleted = 0`
	if r.URL.Query().Get("all") != "1" {
		q += ` AND active = 1`
	}
	rows, err := s.db.Query(q + ` ORDER BY position, id`)
	if err != nil {
		serverErr(w, err)
		return
	}
	defer rows.Close()
	list := []PaymentMethod{}
	for rows.Next() {
		var m PaymentMethod
		rows.Scan(&m.ID, &m.Name, &m.Kind, &m.Active, &m.Position)
		list = append(list, m)
	}
	writeJSON(w, http.StatusOK, list)
}

func (s *Server) savePaymentMethod(w http.ResponseWriter, r *http.Request) {
	var m PaymentMethod
	if !readJSON(w, r, &m) {
		return
	}
	m.Name = cleanText(m.Name, maxName)
	if m.Name == "" {
		writeErr(w, http.StatusBadRequest, "informe o nome")
		return
	}
	if m.Kind != "dinheiro" {
		m.Kind = "outro"
	}
	if r.Method == http.MethodPost {
		res, err := s.db.Exec(`INSERT INTO payment_methods (name, kind, position) VALUES (?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM payment_methods))`, m.Name, m.Kind)
		if err != nil {
			serverErr(w, err)
			return
		}
		m.ID, _ = res.LastInsertId()
		m.Active = true
		writeJSON(w, http.StatusCreated, m)
		return
	}
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	if _, err := s.db.Exec(`UPDATE payment_methods SET name = ?, kind = ?, active = ?, position = ? WHERE id = ?`, m.Name, m.Kind, m.Active, m.Position, id); err != nil {
		serverErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// reprintItems imprime de novo a via de produção de itens já lançados (a cozinha perdeu o papel, a impressora engoliu…).
func (s *Server) reprintItems(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok || !s.openOrderOrFail(w, id) {
		return
	}
	var in struct {
		ItemIDs []int64 `json:"item_ids"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	if len(in.ItemIDs) > 500 {
		writeErr(w, http.StatusBadRequest, "itens demais")
		return
	}
	var ids []int64
	for _, itemID := range in.ItemIDs {
		var n int
		s.db.QueryRow(`SELECT COUNT(*) FROM order_items WHERE id = ? AND order_id = ? AND quantity > canceled_qty`, itemID, id).Scan(&n)
		if n > 0 {
			ids = append(ids, itemID)
		}
	}
	if len(ids) == 0 {
		writeErr(w, http.StatusBadRequest, "nenhum item para reimprimir")
		return
	}
	prints := s.printOrderItems(id, ids, userFrom(r), true)
	if len(prints) == 0 {
		writeErr(w, http.StatusConflict, "esses itens não têm impressora de produção configurada")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"prints": prints})
}

// releaseTable libera uma mesa aberta por engano ou que desistiu: sem itens, a comanda some;
// com todos os itens cancelados, fecha zerada e marcada como cancelada (fora das vendas, mas no histórico de cancelamentos).
func (s *Server) releaseTable(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok || !s.openOrderOrFail(w, id) {
		return
	}
	var items, active int
	s.db.QueryRow(`SELECT COUNT(*), COALESCE(SUM(quantity > canceled_qty), 0) FROM order_items WHERE order_id = ?`, id).Scan(&items, &active)
	if active > 0 {
		writeErr(w, http.StatusConflict, "a mesa tem itens na conta: receba a conta ou cancele os itens antes")
		return
	}
	var err error
	if items == 0 {
		s.db.Exec(`DELETE FROM print_jobs WHERE order_id = ?`, id)
		_, err = s.db.Exec(`DELETE FROM orders WHERE id = ? AND status = 'open'`, id)
	} else {
		_, err = s.db.Exec(`UPDATE orders SET status = 'closed', voided = 1, closed_at = CURRENT_TIMESTAMP, closed_by = ?, payment_method = 'Mesa cancelada'
			WHERE id = ? AND status = 'open'`, userFrom(r).ID, id)
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
