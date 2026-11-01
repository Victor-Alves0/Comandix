package main

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"
)

// Transferências: itens que passam de uma mesa para outra. Cada uma fica registrada (quem, quando, o quê),
// e transferir só parte de um item divide a linha em duas, uma em cada mesa.

const transfersSchema = `CREATE TABLE IF NOT EXISTS transfers (
	id         INTEGER PRIMARY KEY AUTOINCREMENT,
	from_order INTEGER NOT NULL,
	to_order   INTEGER NOT NULL,
	from_table INTEGER NOT NULL,
	to_table   INTEGER NOT NULL,
	whole      INTEGER NOT NULL DEFAULT 0,
	items      TEXT NOT NULL,
	created_by INTEGER NOT NULL REFERENCES employees(id),
	created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
)`

type TransferLine struct {
	Quantity int    `json:"quantity"`
	Name     string `json:"name"`
	Options  string `json:"options,omitempty"`
	Notes    string `json:"notes,omitempty"`
}

type Transfer struct {
	ID        int64           `json:"id"`
	FromTable int             `json:"from_table"`
	ToTable   int             `json:"to_table"`
	Whole     bool            `json:"whole"`
	Items     json.RawMessage `json:"items"`
	CreatedBy string          `json:"created_by"`
	CreatedAt string          `json:"created_at"`
}

const transferSelect = `SELECT t.id, t.from_table, t.to_table, t.whole, t.items, e.name, t.created_at FROM transfers t JOIN employees e ON e.id = t.created_by `

func (s *Server) queryTransfers(where string, args ...any) ([]Transfer, error) {
	rows, err := s.rdb.Query(transferSelect+where, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []Transfer{}
	for rows.Next() {
		var t Transfer
		var items string
		rows.Scan(&t.ID, &t.FromTable, &t.ToTable, &t.Whole, &items, &t.CreatedBy, &t.CreatedAt)
		t.Items = json.RawMessage(items)
		list = append(list, t)
	}
	return list, rows.Err()
}

// listTransfers: todas as transferências do período, para o gerente.
func (s *Server) listTransfers(w http.ResponseWriter, r *http.Request) {
	from, to, ok := period(r)
	if !ok {
		writeErr(w, http.StatusBadRequest, "período inválido")
		return
	}
	list, err := s.queryTransfers(`WHERE t.created_at >= datetime(?, 'utc') AND t.created_at < datetime(?, '+1 day', 'utc') ORDER BY t.id DESC LIMIT 2000`, from, to)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, list)
}

// movedItem é o que uma transferência levou; o id é o da linha na mesa de destino.
type movedItem struct {
	ticketItem
	id        int64
	productID int64
	status    string
	left      int
	tracked   bool
}

// transferOrder leva a comanda inteira (ou só alguns itens, na quantidade escolhida) para outra mesa.
// Se a mesa de destino já estiver aberta, os itens entram na comanda dela (juntar mesas).
func (s *Server) transferOrder(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	var in struct {
		Key         string `json:"key"`
		TableNumber int    `json:"table_number"`
		Items       []struct {
			ID       int64 `json:"id"`
			Quantity int   `json:"quantity"`
		} `json:"items"`
	}
	if !readJSON(w, r, &in) || !validKey(w, in.Key) {
		return
	}
	print := actionPrint("transferencia", id, in.TableNumber, in.Items)
	const changed = "a transferência anterior já foi feita: confira as mesas antes de transferir de novo"
	replay := func(ref int64) {
		orderID := id
		s.rdb.QueryRow(`SELECT to_order FROM transfers WHERE id = ?`, ref).Scan(&orderID)
		writeJSON(w, http.StatusOK, map[string]any{"table_number": in.TableNumber, "order_id": orderID, "prints": nil, "replayed": true})
	}
	// Antes das outras validações: transferir a mesa inteira pode ter apagado a comanda de origem.
	if keyAnswered(w, s.db, in.Key, print, changed, replay) || !s.cashAllowsOrders(w) || !s.openOrderOrFail(w, id) {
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
	printing := s.settingInt("transfer_ticket", 0) == 1 // antes da transação: com uma conexão só, consulta fora dela trava
	u := userFrom(r)

	tx, err := s.db.Begin()
	if err != nil {
		serverErr(w, err)
		return
	}
	defer tx.Rollback()
	if keyAnswered(w, tx, in.Key, print, changed, func(ref int64) { tx.Rollback(); replay(ref) }) {
		return
	}

	rows, err := tx.Query(`SELECT id, product_id, product_name, options, notes, quantity - canceled_qty, status, id IN (SELECT item_id FROM item_areas) FROM order_items WHERE order_id = ? AND quantity > canceled_qty ORDER BY id`, id)
	if err != nil {
		serverErr(w, err)
		return
	}
	live := map[int64]movedItem{}
	var order []int64
	for rows.Next() {
		var m movedItem
		rows.Scan(&m.id, &m.productID, &m.Name, &m.Options, &m.Notes, &m.left, &m.status, &m.tracked)
		m.Quantity = m.left
		live[m.id] = m
		order = append(order, m.id)
	}
	rows.Close()

	// O que vai: tudo, ou os itens escolhidos. Escolher tudo é o mesmo que transferir a mesa.
	whole := len(in.Items) == 0
	moved := []movedItem{}
	if whole {
		for _, itemID := range order {
			moved = append(moved, live[itemID])
		}
	} else {
		units, total := 0, 0
		seen := map[int64]bool{}
		for _, p := range in.Items {
			m, found := live[p.ID]
			if !found || seen[p.ID] {
				writeErr(w, http.StatusBadRequest, "item não está nesta mesa")
				return
			}
			if p.Quantity < 1 || p.Quantity > m.left {
				writeErr(w, http.StatusBadRequest, fmt.Sprintf("%s: dá para transferir de 1 a %d", m.Name, m.left))
				return
			}
			seen[p.ID] = true
			m.Quantity = p.Quantity
			moved = append(moved, m)
			units += p.Quantity
		}
		for _, m := range live {
			total += m.left
		}
		whole = units == total
	}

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
		if whole {
			if _, err := tx.Exec(`UPDATE order_items SET order_id = ? WHERE order_id = ?`, target, id); err != nil {
				serverErr(w, err)
				return
			}
		} else {
			for i, m := range moved {
				// Só parte do item: a mesa de origem fica com o resto e o destino ganha uma linha igual.
				if m.Quantity < m.left {
					res, err := tx.Exec(`INSERT INTO order_items (order_id, product_id, product_name, options, quantity, unit_price_cents, notes, status, created_by, created_at, launch, ready_at, delivered_at)
						SELECT ?, product_id, product_name, options, ?, unit_price_cents, notes, status, created_by, created_at, launch, ready_at, delivered_at FROM order_items WHERE id = ?`, target, m.Quantity, m.id)
					if err != nil {
						serverErr(w, err)
						return
					}
					if _, err := tx.Exec(`UPDATE order_items SET quantity = quantity - ? WHERE id = ?`, m.Quantity, m.id); err != nil {
						serverErr(w, err)
						return
					}
					moved[i].id, _ = res.LastInsertId()
					if _, err := tx.Exec(`INSERT INTO item_areas (item_id, area_id, status, ready_at) SELECT ?, area_id, status, ready_at FROM item_areas WHERE item_id = ?`, moved[i].id, m.id); err != nil {
						serverErr(w, err)
						return
					}
				} else if _, err := tx.Exec(`UPDATE order_items SET order_id = ? WHERE id = ?`, target, m.id); err != nil {
					serverErr(w, err)
					return
				}
			}
		}
		tx.Exec(`UPDATE orders SET bill_requested_at = NULL WHERE id = ?`, target)
		if whole {
			// Comanda de origem ficou vazia: impressões e adiantamentos passam para a de destino e ela some.
			tx.Exec(`UPDATE print_jobs SET order_id = ? WHERE order_id = ?`, target, id)
			if _, err := tx.Exec(`UPDATE order_payments SET order_id = ? WHERE order_id = ?`, target, id); err != nil {
				serverErr(w, err)
				return
			}
			if _, err := tx.Exec(`DELETE FROM orders WHERE id = ?`, id); err != nil {
				serverErr(w, err)
				return
			}
		}
	}

	var transferID int64
	if len(moved) > 0 {
		lines := make([]TransferLine, len(moved))
		for i, m := range moved {
			lines[i] = TransferLine{Quantity: m.Quantity, Name: m.Name, Options: m.Options, Notes: m.Notes}
			if _, err := tx.Exec(`UPDATE order_items SET transferred_from = ? WHERE id = ?`, from, m.id); err != nil {
				serverErr(w, err)
				return
			}
		}
		items, _ := json.Marshal(lines)
		res, err := tx.Exec(`INSERT INTO transfers (from_order, to_order, from_table, to_table, whole, items, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)`,
			id, target, from, in.TableNumber, b2i(whole), string(items), u.ID)
		if err != nil {
			serverErr(w, err)
			return
		}
		transferID, _ = res.LastInsertId()
	}
	if err := saveKey(tx, in.Key, print, transferID); err != nil {
		serverErr(w, err)
		return
	}
	// A comanda entra na fila junto com a transferência: não existe mesa trocada sem aviso à cozinha.
	var jobs []job
	if printing {
		if jobs, err = transferJobs(tx, target, int(from), in.TableNumber, moved, u); err != nil {
			serverErr(w, err)
			return
		}
	}
	queued, err := s.enqueue(tx, jobs, u.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	if err := tx.Commit(); err != nil {
		s.spool.forget(queued)
		serverErr(w, err)
		return
	}
	var prints []PrintResult
	if printing {
		prints = s.release(queued)
	}
	writeJSON(w, http.StatusOK, map[string]any{"table_number": in.TableNumber, "order_id": target, "prints": prints})
}

// transferJobs avisa cada impressora do que ainda está em produção nela e mudou de mesa.
func transferJobs(q queryer, orderID int64, from, to int, moved []movedItem, u User) ([]job, error) {
	var printers []Printer
	byPrinter := map[int64][]ticketItem{}
	for _, m := range moved {
		if m.tracked && m.status != "pendente" && m.status != "preparando" && m.status != "pronto" {
			continue
		}
		rows, err := q.Query(`SELECT p.id, p.name, p.address, p.paper, p.style FROM product_printers pp
			JOIN printers p ON p.id = pp.printer_id AND p.active = 1 AND p.print_orders = 1 WHERE pp.product_id = ?`, m.productID)
		if err != nil {
			return nil, err
		}
		for rows.Next() {
			var p Printer
			rows.Scan(&p.ID, &p.Name, &p.Address, &p.Paper, &p.Style)
			if _, known := byPrinter[p.ID]; !known {
				printers = append(printers, p)
			}
			byPrinter[p.ID] = append(byPrinter[p.ID], m.ticketItem)
		}
		rows.Close()
	}
	var jobs []job
	for _, p := range printers {
		table := to
		jobs = append(jobs, job{printer: p, kind: "pedido", orderID: &orderID, table: &table,
			summary: fmt.Sprintf("Transferência: mesa %d para %d", from, to), payload: transferTicket(p, from, to, u.Name, byPrinter[p.ID])})
	}
	return jobs, nil
}

// transferTicket: a mesa gigante é a nova; os itens são os que mudaram.
func transferTicket(p Printer, from, to int, by string, items []ticketItem) []byte {
	t := styled(p, "destaque")
	t.header("TRANSFERÊNCIA · "+strings.ToUpper(p.Name), to, time.Now().Format("02/01/2006  15:04"), "Transferido por "+by)
	t.emphasis(fmt.Sprintf("VEIO DA MESA %d", from), "  ")
	t.rule()
	t.items(items)
	return t.cut()
}
