package main

import (
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"
)

// Caixa: um turno por vez. Abre com o fundo de troco, recebe as contas, registra sangrias e suprimentos
// e fecha com a contagem da gaveta. O fechamento só sai com todas as mesas fechadas: é o "fechamento do dia".

type CashSession struct {
	ID            int64   `json:"id"`
	OpenedBy      string  `json:"opened_by"`
	OpenedAt      string  `json:"opened_at"`
	OpeningCents  int64   `json:"opening_cents"`
	ClosedBy      *string `json:"closed_by"`
	ClosedAt      *string `json:"closed_at"`
	ExpectedCents *int64  `json:"expected_cents"`
	CountedCents  *int64  `json:"counted_cents"`
	Note          string  `json:"note"`
}

type CashMove struct {
	ID          int64  `json:"id"`
	Kind        string `json:"kind"`
	AmountCents int64  `json:"amount_cents"`
	Reason      string `json:"reason"`
	CreatedBy   string `json:"created_by"`
	CreatedAt   string `json:"created_at"`
}

type MethodTotal struct {
	Name   string `json:"name"`
	Cash   bool   `json:"cash"`
	Cents  int64  `json:"cents"`
	Orders int    `json:"orders"`
}

// CashSummary é o que aparece na tela e no relatório impresso (leitura parcial ou fechamento).
type CashSummary struct {
	Session         CashSession   `json:"session"`
	Orders          int           `json:"orders"`
	SalesCents      int64         `json:"sales_cents"`
	DiscountCents   int64         `json:"discount_cents"`
	ServiceCents    int64         `json:"service_cents"`
	CanceledUnits   int           `json:"canceled_units"`
	CanceledCents   int64         `json:"canceled_cents"`
	ByMethod        []MethodTotal `json:"by_method"`
	CashSalesCents  int64         `json:"cash_sales_cents"`
	SupplyCents     int64         `json:"supply_cents"`
	WithdrawCents   int64         `json:"withdraw_cents"`
	ExpectedCents   int64         `json:"expected_cents"` // fundo + vendas em dinheiro + suprimentos − sangrias
	TipsCents       int64         `json:"tips_cents"`     // gorjetas anotadas nas contas do turno (fora das vendas)
	Moves           []CashMove    `json:"moves"`
	OpenTables      []int         `json:"open_tables"`             // mesas que ainda impedem o fechamento
	OpenCashAdvance int64         `json:"open_cash_advance_cents"` // adiantamento em dinheiro dessas mesas: volta ao cliente se o caixa fechar assim
}

var errNoCash = errors.New("o caixa está fechado: abra o caixa para receber contas")

// openSession devolve o turno aberto (só existe um por vez).
func (s *Server) openSession() (int64, error) {
	var id int64
	err := s.rdb.QueryRow(`SELECT id FROM cash_sessions WHERE closed_at IS NULL ORDER BY id DESC LIMIT 1`).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, errNoCash
	}
	return id, err
}

func (s *Server) cashSummary(id int64) (*CashSummary, error) {
	var c CashSummary
	c.ByMethod, c.Moves, c.OpenTables = []MethodTotal{}, []CashMove{}, []int{}
	err := s.db.QueryRow(`SELECT c.id, o.name, c.opened_at, c.opening_cents, x.name, c.closed_at, c.expected_cents, c.counted_cents, c.note
		FROM cash_sessions c JOIN employees o ON o.id = c.opened_by LEFT JOIN employees x ON x.id = c.closed_by WHERE c.id = ?`, id).
		Scan(&c.Session.ID, &c.Session.OpenedBy, &c.Session.OpenedAt, &c.Session.OpeningCents, &c.Session.ClosedBy, &c.Session.ClosedAt,
			&c.Session.ExpectedCents, &c.Session.CountedCents, &c.Session.Note)
	if err != nil {
		return nil, err
	}

	// Vendas do turno: as contas recebidas nele. Adiantamento de mesa aberta só entra nas formas e na gaveta.
	s.db.QueryRow(`
		SELECT COUNT(*), COALESCE(SUM(total), 0), COALESCE(SUM(discount_cents), 0), COALESCE(SUM(service_cents), 0) FROM (
			SELECT o.discount_cents, o.service_cents,
			       COALESCE(SUM((i.quantity - i.canceled_qty) * i.unit_price_cents), 0) - o.discount_cents + o.service_cents AS total
			FROM orders o LEFT JOIN order_items i ON i.order_id = o.id
			WHERE o.session_id = ? GROUP BY o.id)`, id).
		Scan(&c.Orders, &c.SalesCents, &c.DiscountCents, &c.ServiceCents)

	rows, err := s.db.Query(`
		SELECT p.method_name, COALESCE(m.kind = 'dinheiro', 0), SUM(p.amount_cents), COUNT(DISTINCT p.order_id)
		FROM order_payments p JOIN orders o ON o.id = p.order_id LEFT JOIN payment_methods m ON m.id = p.method_id
		WHERE COALESCE(p.session_id, o.session_id) = ? AND p.canceled_at IS NULL GROUP BY p.method_name ORDER BY 3 DESC`, id)
	if err == nil {
		for rows.Next() {
			var m MethodTotal
			rows.Scan(&m.Name, &m.Cash, &m.Cents, &m.Orders)
			if m.Cash {
				c.CashSalesCents += m.Cents // já sem o troco: é o que de fato ficou na gaveta
			}
			c.ByMethod = append(c.ByMethod, m)
		}
		rows.Close()
	}

	rows, err = s.db.Query(`SELECT m.id, m.kind, m.amount_cents, m.reason, e.name, m.created_at FROM cash_moves m JOIN employees e ON e.id = m.created_by
		WHERE m.session_id = ? ORDER BY m.id`, id)
	if err == nil {
		for rows.Next() {
			var m CashMove
			rows.Scan(&m.ID, &m.Kind, &m.AmountCents, &m.Reason, &m.CreatedBy, &m.CreatedAt)
			if m.Kind == "sangria" {
				c.WithdrawCents += m.AmountCents
			} else {
				c.SupplyCents += m.AmountCents
			}
			c.Moves = append(c.Moves, m)
		}
		rows.Close()
	}
	c.ExpectedCents = c.Session.OpeningCents + c.CashSalesCents + c.SupplyCents - c.WithdrawCents
	s.db.QueryRow(`SELECT COALESCE(SUM(tip_cents), 0) FROM orders WHERE session_id = ? AND voided = 0`, id).Scan(&c.TipsCents)

	// Cancelamentos feitos durante o turno. datetime(): o driver devolve as datas com "T", o banco guarda com espaço.
	end := "9999-12-31"
	if c.Session.ClosedAt != nil {
		end = *c.Session.ClosedAt
	}
	s.db.QueryRow(`SELECT COALESCE(SUM(canceled_qty), 0), COALESCE(SUM(canceled_qty * unit_price_cents), 0) FROM order_items
		WHERE canceled_qty > 0 AND canceled_at >= datetime(?) AND canceled_at <= datetime(?)`, c.Session.OpenedAt, end).Scan(&c.CanceledUnits, &c.CanceledCents)

	if c.Session.ClosedAt == nil {
		s.db.QueryRow(`SELECT COALESCE(SUM(p.amount_cents), 0) FROM order_payments p JOIN orders o ON o.id = p.order_id
			JOIN payment_methods m ON m.id = p.method_id
			WHERE o.status = 'open' AND p.session_id = ? AND p.canceled_at IS NULL AND m.kind = 'dinheiro'`, id).Scan(&c.OpenCashAdvance)
		rows, err = s.db.Query(`SELECT table_number FROM orders WHERE status = 'open' ORDER BY table_number`)
		if err == nil {
			for rows.Next() {
				var n int
				rows.Scan(&n)
				c.OpenTables = append(c.OpenTables, n)
			}
			rows.Close()
		}
	}
	return &c, nil
}

// currentCash: o turno aberto ou, se não houver, o último fechado (para a tela mostrar o resumo dele).
func (s *Server) currentCash(w http.ResponseWriter, r *http.Request) {
	resp := map[string]any{"open": nil, "last": nil}
	if id, err := s.openSession(); err == nil {
		c, err := s.cashSummary(id)
		if err != nil {
			serverErr(w, err)
			return
		}
		resp["open"] = c
	} else {
		var last int64
		if s.rdb.QueryRow(`SELECT id FROM cash_sessions ORDER BY id DESC LIMIT 1`).Scan(&last) == nil {
			resp["last"], _ = s.cashSummary(last)
		}
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) openCash(w http.ResponseWriter, r *http.Request) {
	var in struct {
		OpeningCents int64 `json:"opening_cents"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	if !validCents(in.OpeningCents) {
		writeErr(w, http.StatusBadRequest, "fundo de troco inválido")
		return
	}
	// Confere e grava num comando só: dois cliques juntos não abrem dois turnos.
	res, err := s.db.Exec(`INSERT INTO cash_sessions (opened_by, opening_cents)
		SELECT ?, ? WHERE NOT EXISTS (SELECT 1 FROM cash_sessions WHERE closed_at IS NULL)`, userFrom(r).ID, in.OpeningCents)
	if err != nil {
		serverErr(w, err)
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeErr(w, http.StatusConflict, "já existe um caixa aberto")
		return
	}
	id, _ := res.LastInsertId()
	c, _ := s.cashSummary(id)
	writeJSON(w, http.StatusCreated, c)
}

// addCashMove registra sangria ou suprimento e imprime o comprovante para assinar.
func (s *Server) addCashMove(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Kind        string `json:"kind"`
		AmountCents int64  `json:"amount_cents"`
		Reason      string `json:"reason"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	if in.Kind != "sangria" && in.Kind != "suprimento" {
		writeErr(w, http.StatusBadRequest, "tipo inválido")
		return
	}
	if in.AmountCents <= 0 || in.AmountCents > maxCents {
		writeErr(w, http.StatusBadRequest, "informe o valor")
		return
	}
	id, err := s.openSession()
	if err != nil {
		writeErr(w, http.StatusConflict, "abra o caixa primeiro")
		return
	}
	if in.Kind == "sangria" && s.drawerControl() {
		c, _ := s.cashSummary(id)
		if in.AmountCents > c.ExpectedCents {
			writeErr(w, http.StatusBadRequest, "a gaveta deveria ter só "+brl(c.ExpectedCents))
			return
		}
	}
	u := userFrom(r)
	if _, err := s.db.Exec(`INSERT INTO cash_moves (session_id, kind, amount_cents, reason, created_by) VALUES (?, ?, ?, ?, ?)`,
		id, in.Kind, in.AmountCents, cleanText(in.Reason, maxShort), u.ID); err != nil {
		serverErr(w, err)
		return
	}
	prints := s.printCash(func(paper int) []byte {
		return moveTicket(paper, id, in.Kind, in.AmountCents, cleanText(in.Reason, maxShort), u.Name)
	},
		fmt.Sprintf("%s %s", strings.ToUpper(in.Kind[:1])+in.Kind[1:], brl(in.AmountCents)), u)
	c, _ := s.cashSummary(id)
	writeJSON(w, http.StatusCreated, map[string]any{"summary": c, "prints": prints})
}

// closeCash fecha o turno: grava o esperado e o contado e imprime o relatório. Mesa aberta impede,
// a não ser que o caixa confirme que elas serão canceladas (com os adiantamentos, que voltam ao cliente).
func (s *Server) closeCash(w http.ResponseWriter, r *http.Request) {
	var in struct {
		CountedCents int64  `json:"counted_cents"`
		Note         string `json:"note"`
		CancelOpen   bool   `json:"cancel_open_tables"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	if !validCents(in.CountedCents) {
		writeErr(w, http.StatusBadRequest, "valor contado inválido")
		return
	}
	id, err := s.openSession()
	if err != nil {
		writeErr(w, http.StatusConflict, "não há caixa aberto")
		return
	}
	c, err := s.cashSummary(id)
	if err != nil {
		serverErr(w, err)
		return
	}
	u := userFrom(r)
	var canceled []PrintResult
	if in.CancelOpen && len(c.OpenTables) > 0 {
		if canceled, err = s.cancelOpenTables(u, "Caixa fechado"); err != nil {
			serverErr(w, err)
			return
		}
		if c, err = s.cashSummary(id); err != nil {
			serverErr(w, err)
			return
		}
	}
	if n := len(c.OpenTables); n > 0 {
		list := make([]string, 0, n)
		for _, t := range c.OpenTables {
			list = append(list, fmt.Sprintf("%02d", t))
		}
		writeErr(w, http.StatusConflict, fmt.Sprintf("feche %s antes de fechar o caixa: %s", plural(n, "a mesa aberta", "as mesas abertas"), strings.Join(list, ", ")))
		return
	}
	res, err := s.db.Exec(`UPDATE cash_sessions SET closed_by = ?, closed_at = CURRENT_TIMESTAMP, expected_cents = ?, counted_cents = ?, note = ?
		WHERE id = ? AND closed_at IS NULL`, u.ID, c.ExpectedCents, in.CountedCents, cleanText(in.Note, maxShort), id)
	if err != nil {
		serverErr(w, err)
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeErr(w, http.StatusConflict, "o caixa já foi fechado")
		return
	}
	c, _ = s.cashSummary(id)
	prints := s.printCash(func(paper int) []byte { return cashTicket(paper, c, true) }, fmt.Sprintf("Fechamento do caixa #%d", id), u)
	writeJSON(w, http.StatusOK, map[string]any{"summary": c, "prints": append(canceled, prints...)})
}

// printCashReport imprime a leitura parcial do turno aberto ou a 2ª via de um fechamento.
func (s *Server) printCashReport(w http.ResponseWriter, r *http.Request) {
	var id int64
	if r.PathValue("id") == "" {
		var err error
		if id, err = s.openSession(); err != nil {
			writeErr(w, http.StatusConflict, "não há caixa aberto")
			return
		}
	} else {
		var ok bool
		if id, ok = pathID(w, r, "id"); !ok {
			return
		}
	}
	c, err := s.cashSummary(id)
	if err != nil {
		writeErr(w, http.StatusNotFound, "caixa não encontrado")
		return
	}
	final := c.Session.ClosedAt != nil
	what := fmt.Sprintf("Leitura parcial do caixa #%d", id)
	if final {
		what = fmt.Sprintf("Fechamento do caixa #%d (2ª via)", id)
	}
	writeJSON(w, http.StatusOK, map[string]any{"prints": s.printCash(func(paper int) []byte { return cashTicket(paper, c, final) }, what, userFrom(r))})
}

func (s *Server) listCashSessions(w http.ResponseWriter, r *http.Request) {
	rows, err := s.rdb.Query(`SELECT id FROM cash_sessions ORDER BY id DESC LIMIT 60`)
	if err != nil {
		serverErr(w, err)
		return
	}
	var ids []int64
	for rows.Next() {
		var id int64
		rows.Scan(&id)
		ids = append(ids, id)
	}
	rows.Close()
	list := []*CashSummary{}
	for _, id := range ids {
		if c, err := s.cashSummary(id); err == nil {
			c.Moves = nil
			list = append(list, c)
		}
	}
	writeJSON(w, http.StatusOK, list)
}

func (s *Server) getCashSession(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	c, err := s.cashSummary(id)
	if err != nil {
		writeErr(w, http.StatusNotFound, "caixa não encontrado")
		return
	}
	writeJSON(w, http.StatusOK, c)
}

// ---- Impressão ----

func (s *Server) printCash(build func(paper int) []byte, summary string, u User) []PrintResult {
	printers, _ := s.queryPrinters(`WHERE active = 1 AND print_bills = 1`)
	jobs := make([]job, 0, len(printers))
	for _, p := range printers {
		jobs = append(jobs, job{printer: p, kind: "conta", summary: summary, payload: build(p.Paper)})
	}
	return s.dispatch(jobs, u.ID)
}

// cashTicket é a leitura parcial (final=false) ou o fechamento, no mesmo estilo compacto da conferência.
func cashTicket(paper int, c *CashSummary, final bool) []byte {
	t := newTicket(paper)
	title := "LEITURA PARCIAL"
	if final {
		title = "FECHAMENTO"
	}
	t.align(false).size(1).bold(true).pair(fmt.Sprintf("CAIXA #%d", c.Session.ID), title).bold(false).size(0)
	t.line("Aberto:  " + parseDB(c.Session.OpenedAt).Format("02/01/2006 15:04") + " · " + c.Session.OpenedBy)
	if c.Session.ClosedAt != nil {
		by := ""
		if c.Session.ClosedBy != nil {
			by = " · " + *c.Session.ClosedBy
		}
		t.line("Fechado: " + parseDB(*c.Session.ClosedAt).Format("02/01/2006 15:04") + by)
	} else {
		t.line("Emitido: " + time.Now().Format("02/01/2006 15:04"))
	}

	t.rule().bold(true).line("VENDAS").bold(false)
	t.pair("Contas recebidas", fmt.Sprint(c.Orders))
	if c.DiscountCents > 0 {
		t.pair("Descontos", "- "+num(c.DiscountCents))
	}
	if c.ServiceCents > 0 {
		t.pair("Taxa de serviço", num(c.ServiceCents))
	}
	if c.CanceledUnits > 0 {
		t.pair(fmt.Sprintf("Cancelados (%d %s)", c.CanceledUnits, plural(c.CanceledUnits, "item", "itens")), num(c.CanceledCents))
	}
	t.size(1).bold(true).pair("TOTAL VENDIDO", brl(c.SalesCents)).bold(false).size(0)

	t.rule().bold(true).line("POR FORMA DE PAGAMENTO").bold(false)
	if len(c.ByMethod) == 0 {
		t.line("Nenhuma conta recebida")
	}
	for _, m := range c.ByMethod {
		t.pair(fmt.Sprintf("%s (%d)", m.Name, m.Orders), num(m.Cents))
	}

	t.rule().bold(true).line("GAVETA (DINHEIRO)").bold(false)
	t.pair("Fundo de troco", num(c.Session.OpeningCents))
	t.pair("+ Vendas em dinheiro", num(c.CashSalesCents))
	if c.SupplyCents > 0 {
		t.pair("+ Suprimentos", num(c.SupplyCents))
	}
	if c.WithdrawCents > 0 {
		t.pair("- Sangrias", num(c.WithdrawCents))
	}
	t.bold(true).pair("= Esperado na gaveta", num(c.ExpectedCents)).bold(false)
	if final && c.Session.CountedCents != nil {
		diff := *c.Session.CountedCents - c.ExpectedCents
		t.pair("Contado", num(*c.Session.CountedCents))
		label := "Diferença"
		switch {
		case diff > 0:
			label = "SOBRA"
		case diff < 0:
			label = "FALTA"
		}
		t.size(1).bold(true).pair(label, brl(abs(diff))).bold(false).size(0)
	}
	if len(c.Moves) > 0 {
		t.rule().bold(true).line("MOVIMENTAÇÕES").bold(false)
		for _, m := range c.Moves {
			sign := "+"
			if m.Kind == "sangria" {
				sign = "-"
			}
			t.pair(fmt.Sprintf("%s %s %s", parseDB(m.CreatedAt).Format("15:04"), m.Kind, m.CreatedBy), sign+" "+num(m.AmountCents))
			if m.Reason != "" {
				t.line("   " + m.Reason)
			}
		}
	}
	if c.Session.Note != "" {
		t.rule()
		for _, l := range wrap("Obs.: "+c.Session.Note, t.cols, "  ") {
			t.line(l)
		}
	}
	if final {
		t.rule().line("").line("").align(true).line(strings.Repeat("_", t.cols*2/3)).line("Assinatura do responsável")
	}
	t.align(false).rule()
	return t.cut()
}

// moveTicket é o comprovante de sangria/suprimento, com espaço para assinatura.
func moveTicket(paper int, session int64, kind string, cents int64, reason, by string) []byte {
	t := newTicket(paper)
	t.align(false).size(1).bold(true).pair(strings.ToUpper(kind), fmt.Sprintf("CAIXA #%d", session)).bold(false).size(0)
	t.line(time.Now().Format("02/01/2006 15:04") + " · " + by)
	t.rule()
	t.size(1).bold(true).pair("Valor", brl(cents)).bold(false).size(0)
	if reason != "" {
		for _, l := range wrap("Motivo: "+reason, t.cols, "  ") {
			t.line(l)
		}
	}
	t.rule().line("").line("").align(true).line(strings.Repeat("_", t.cols*2/3)).line("Assinatura")
	t.align(false).rule()
	return t.cut()
}

func abs(n int64) int64 {
	if n < 0 {
		return -n
	}
	return n
}
