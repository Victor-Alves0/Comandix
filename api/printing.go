package main

import (
	"bytes"
	"database/sql"
	"fmt"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"golang.org/x/text/encoding"
	"golang.org/x/text/encoding/charmap"
)

// ---- ESC/POS ----
//
// Comandos aceitos pelas térmicas de rede comuns (Elgin i7/i9, Bematech MP-4200, Epson TM-T20, Tanca…).
// Texto em página de código 850 (latin-1 com acentos do português), selecionada com ESC t 2.

const printTimeout = 4 * time.Second

type ticket struct {
	buf  bytes.Buffer
	cols int
	enc  *encoding.Encoder
}

func newTicket(paper int) *ticket {
	t := &ticket{cols: 48, enc: encoding.ReplaceUnsupported(charmap.CodePage850.NewEncoder())}
	if paper == 58 {
		t.cols = 32
	}
	t.raw(0x1b, '@')    // reinicia a impressora
	t.raw(0x1b, 't', 2) // página de código 850
	return t
}

func (t *ticket) raw(b ...byte) *ticket { t.buf.Write(b); return t }

func (t *ticket) text(s string) *ticket {
	out, err := t.enc.Bytes([]byte(s))
	if err != nil {
		out = []byte(s)
	}
	t.buf.Write(out)
	return t
}

func (t *ticket) line(s string) *ticket { return t.text(s).raw('\n') }

func (t *ticket) align(center bool) *ticket {
	if center {
		return t.raw(0x1b, 'a', 1)
	}
	return t.raw(0x1b, 'a', 0)
}

func (t *ticket) bold(on bool) *ticket {
	if on {
		return t.raw(0x1b, 'E', 1)
	}
	return t.raw(0x1b, 'E', 0)
}

// size: 0 normal, 1 altura dupla, 2 largura e altura duplas, 3 triplo.
func (t *ticket) size(n int) *ticket {
	switch n {
	case 1:
		return t.raw(0x1d, '!', 0x01)
	case 2:
		return t.raw(0x1d, '!', 0x11)
	case 3:
		return t.raw(0x1d, '!', 0x22)
	}
	return t.raw(0x1d, '!', 0x00)
}

// reverse imprime branco sobre preto (faixa do cabeçalho).
func (t *ticket) reverse(on bool) *ticket {
	if on {
		return t.raw(0x1d, 'B', 1)
	}
	return t.raw(0x1d, 'B', 0)
}

func (t *ticket) rule() *ticket { return t.ruleOf('-') }

func (t *ticket) ruleOf(ch rune) *ticket { return t.line(strings.Repeat(string(ch), t.cols)) }

// pair escreve esquerda e direita na mesma linha, completando com espaços.
func (t *ticket) pair(left, right string) *ticket {
	gap := t.cols - utf8.RuneCountInString(left) - utf8.RuneCountInString(right)
	if gap < 1 {
		return t.line(left).line(fmt.Sprintf("%*s", t.cols, right))
	}
	return t.line(left + strings.Repeat(" ", gap) + right)
}

// wrap quebra o texto em linhas de até width colunas, com recuo nas linhas seguintes.
func wrap(s string, width int, indent string) []string {
	var lines []string
	cur := ""
	for _, w := range strings.Fields(s) {
		next := w
		if cur != "" {
			next = cur + " " + w
		}
		if utf8.RuneCountInString(next) > width && cur != "" {
			lines = append(lines, cur)
			cur = indent + w
			continue
		}
		cur = next
	}
	if cur != "" {
		lines = append(lines, cur)
	}
	return lines
}

func (t *ticket) cut() []byte {
	t.raw('\n', '\n', '\n')
	t.raw(0x1d, 'V', 66, 0) // avança o papel e corta (corte parcial)
	return t.buf.Bytes()
}

func printerAddr(address string) string {
	if _, _, err := net.SplitHostPort(address); err == nil {
		return address
	}
	return net.JoinHostPort(address, "9100")
}

func send(address string, payload []byte) error {
	conn, err := net.DialTimeout("tcp", printerAddr(address), printTimeout)
	if err != nil {
		return fmt.Errorf("impressora não respondeu em %s", printerAddr(address))
	}
	defer conn.Close()
	conn.SetDeadline(time.Now().Add(printTimeout))
	if _, err := conn.Write(payload); err != nil {
		return fmt.Errorf("falha ao enviar para a impressora: %v", err)
	}
	return nil
}

// ---- Cupons ----

type ticketItem struct {
	Quantity  int
	Name      string
	Notes     string
	UnitCents int64
}

func now() string { return time.Now().Format("02/01/2006 15:04") }

// orderTicket é a via de produção, no estilo "Destaque" escolhido pelo bar: faixa preta com a área,
// mesa gigante, data e hora para ler de longe, itens em caixa-alta e a OBS em negrito logo abaixo.
// Sem linha de total: o bar preferiu o cupom terminando no último item.
func orderTicket(paper int, area string, table int, orderID int64, waiter string, items []ticketItem) []byte {
	t := newTicket(paper)
	t.align(false).reverse(true).bold(true)
	t.line(padRight(" "+strings.ToUpper(area), t.cols))
	t.reverse(false)
	t.align(true).size(3).line(fmt.Sprintf("MESA %02d", table)).size(0).bold(false)
	t.size(1).bold(true).line(time.Now().Format("02/01/2006  15:04")).bold(false).size(0)
	t.line(fmt.Sprintf("%s  ·  Comanda #%d", waiter, orderID))
	t.align(false).ruleOf('=')
	for _, it := range items {
		// Item em altura dupla, sem negrito: a OBS (em negrito) é o que mais salta aos olhos.
		t.size(1)
		for _, l := range wrap(fmt.Sprintf("%d %s", it.Quantity, strings.ToUpper(it.Name)), t.cols, "  ") {
			t.line(l)
		}
		t.size(0)
		if it.Notes != "" {
			t.size(1).bold(true)
			for _, l := range wrap("OBS: "+strings.ToUpper(it.Notes), t.cols-2, "     ") {
				t.line("  " + l)
			}
			t.bold(false).size(0)
		}
		t.rule()
	}
	return t.cut()
}

func padRight(s string, width int) string {
	if n := utf8.RuneCountInString(s); n < width {
		return s + strings.Repeat(" ", width-n)
	}
	return s
}

// billTicket é a pré-conta (closed=false) ou o comprovante de fechamento, com pagamentos e troco.
func billTicket(paper int, o *Order, closed bool, change int64, cashLast int) []byte {
	t := newTicket(paper)
	title := "PRÉ-CONTA"
	if closed {
		title = "CONTA FECHADA"
	}
	t.align(false).reverse(true).bold(true).line(padRight(" "+title, t.cols)).reverse(false)
	t.align(true).size(3).line(fmt.Sprintf("MESA %02d", o.TableNumber)).size(0).bold(false)
	t.line(time.Now().Format("02/01/2006  15:04")).line(fmt.Sprintf("%s  ·  Comanda #%d", o.WaiterName, o.ID))
	t.align(false).ruleOf('=')
	for _, it := range o.Items {
		q := it.Quantity - it.CanceledQty
		if q <= 0 || it.UnitPriceCents == nil {
			continue
		}
		sub := int64(q) * *it.UnitPriceCents
		// Nome e valor na mesma linha; o preço unitário só aparece quando há mais de uma unidade.
		name := wrap(fmt.Sprintf("%dx %s", q, it.ProductName), t.cols-13, "   ")
		for _, l := range name[:len(name)-1] {
			t.line(l)
		}
		t.pair(name[len(name)-1], brl(sub))
		if q > 1 {
			t.line(fmt.Sprintf("   (%s cada)", brl(*it.UnitPriceCents)))
		}
	}
	t.rule()
	if *o.DiscountCents > 0 || *o.ServiceCents > 0 {
		t.pair("Subtotal", brl(*o.SubtotalCents))
		if *o.DiscountCents > 0 {
			t.pair("Desconto", "- "+brl(*o.DiscountCents))
		}
		if *o.ServiceCents > 0 {
			t.pair("Serviço", brl(*o.ServiceCents))
		}
	}
	t.size(1).bold(true).pair("TOTAL", brl(*o.TotalCents)).bold(false).size(0)
	if closed {
		t.rule()
		// O troco saiu do dinheiro: no cupom mostra o que o cliente entregou, não só a parte que ficou na conta.
		for i, p := range o.Payments {
			v := p.AmountCents
			if i == cashLast {
				v += change
			}
			t.pair(p.MethodName, brl(v))
		}
		if change > 0 {
			t.bold(true).pair("Troco", brl(change)).bold(false)
		}
	}
	t.rule()
	t.align(true).line("Obrigado pela preferência!").line("Não é documento fiscal")
	return t.cut()
}

// cancelTicket avisa a área de produção que um item lançado foi cancelado.
func cancelTicket(paper int, area string, table int, by string, qty int, name, reason string) []byte {
	t := newTicket(paper)
	t.align(false).reverse(true).bold(true).line(padRight(" CANCELAMENTO · "+strings.ToUpper(area), t.cols)).reverse(false)
	t.align(true).size(3).line(fmt.Sprintf("MESA %02d", table)).size(0).bold(false)
	t.line(time.Now().Format("02/01/2006  15:04")).line("Cancelado por " + by)
	t.align(false).ruleOf('=')
	t.size(1).bold(true)
	for _, l := range wrap(fmt.Sprintf("NÃO FAZER: %d %s", qty, strings.ToUpper(name)), t.cols, "  ") {
		t.line(l)
	}
	t.bold(false).size(0)
	if reason != "" {
		t.line("  Motivo: " + reason)
	}
	t.rule()
	return t.cut()
}

func testTicket(p Printer) []byte {
	t := newTicket(p.Paper)
	t.align(true).bold(true).line("COMANDIX").bold(false)
	t.size(2).line("TESTE").size(0)
	t.line(p.Name).line(printerAddr(p.Address)).line(fmt.Sprintf("Papel %d mm · %d colunas", p.Paper, t.cols))
	t.rule().line("Acentuação: ÁÉÍÓÚ ÂÊÔ ÃÕ Ç àéíóú").line(now())
	return t.cut()
}

var paymentLabel = map[string]string{"dinheiro": "Dinheiro", "pix": "Pix", "credito": "Crédito", "debito": "Débito"}

func brl(cents int64) string {
	s := fmt.Sprintf("%d", cents/100)
	var out []string
	for len(s) > 3 {
		out = append([]string{s[len(s)-3:]}, out...)
		s = s[:len(s)-3]
	}
	out = append([]string{s}, out...)
	return fmt.Sprintf("R$ %s,%02d", strings.Join(out, "."), cents%100)
}

func plural(n int, one, many string) string {
	if n == 1 {
		return one
	}
	return many
}

// ---- Envio e registro ----

type PrintResult struct {
	JobID   int64  `json:"job_id"`
	Printer string `json:"printer"`
	OK      bool   `json:"ok"`
	Error   string `json:"error,omitempty"`
}

type job struct {
	printer Printer
	kind    string
	orderID *int64
	table   *int
	summary string
	payload []byte
}

// dispatch envia os cupons em paralelo (uma impressora fora do ar não atrasa as outras) e registra cada um.
func (s *Server) dispatch(jobs []job, userID int64) []PrintResult {
	results := make([]PrintResult, len(jobs))
	var wg sync.WaitGroup
	for i, j := range jobs {
		wg.Add(1)
		go func() {
			defer wg.Done()
			err := send(j.printer.Address, j.payload)
			results[i] = PrintResult{Printer: j.printer.Name, OK: err == nil}
			if err != nil {
				results[i].Error = err.Error()
			}
		}()
	}
	wg.Wait()
	for i, j := range jobs {
		status := "ok"
		if !results[i].OK {
			status = "erro"
		}
		res, err := s.db.Exec(`INSERT INTO print_jobs (printer_id, kind, order_id, table_number, summary, payload, status, error, created_by)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, j.printer.ID, j.kind, j.orderID, j.table, j.summary, j.payload, status, results[i].Error, userID)
		if err == nil {
			results[i].JobID, _ = res.LastInsertId()
		}
	}
	return results
}

// printOrderItems manda cada item recém-lançado para as impressoras do produto dele.
func (s *Server) printOrderItems(orderID int64, itemIDs []int64, u User) []PrintResult {
	if len(itemIDs) == 0 {
		return nil
	}
	var table int
	s.db.QueryRow(`SELECT table_number FROM orders WHERE id = ?`, orderID).Scan(&table)
	placeholders := strings.TrimSuffix(strings.Repeat("?,", len(itemIDs)), ",")
	args := make([]any, len(itemIDs))
	for i, id := range itemIDs {
		args[i] = id
	}
	rows, err := s.db.Query(`
		SELECT p.id, p.name, p.address, p.paper, i.quantity, i.product_name, i.notes
		FROM order_items i
		JOIN product_printers pp ON pp.product_id = i.product_id
		JOIN printers p ON p.id = pp.printer_id AND p.active = 1 AND p.print_orders = 1
		WHERE i.id IN (`+placeholders+`) ORDER BY p.id, i.id`, args...)
	if err != nil {
		return []PrintResult{{Printer: "-", Error: err.Error()}}
	}
	type group struct {
		printer Printer
		items   []ticketItem
	}
	var groups []*group
	byPrinter := map[int64]*group{}
	for rows.Next() {
		var p Printer
		var it ticketItem
		rows.Scan(&p.ID, &p.Name, &p.Address, &p.Paper, &it.Quantity, &it.Name, &it.Notes)
		g := byPrinter[p.ID]
		if g == nil {
			g = &group{printer: p}
			byPrinter[p.ID] = g
			groups = append(groups, g)
		}
		g.items = append(g.items, it)
	}
	rows.Close()

	jobs := make([]job, 0, len(groups))
	for _, g := range groups {
		count := 0
		for _, it := range g.items {
			count += it.Quantity
		}
		jobs = append(jobs, job{
			printer: g.printer, kind: "pedido", orderID: &orderID, table: &table,
			summary: fmt.Sprintf("%d %s", count, plural(count, "item", "itens")),
			payload: orderTicket(g.printer.Paper, g.printer.Name, table, orderID, u.Name, g.items),
		})
	}
	return s.dispatch(jobs, u.ID)
}

// printBill imprime a pré-conta ou o comprovante nas impressoras marcadas para contas.
func (s *Server) printBill(orderID int64, closed bool, change int64, u User) []PrintResult {
	o, err := s.loadOrder(orderID)
	if err != nil {
		return nil
	}
	// O troco foi descontado da última linha em dinheiro; é nela que o cupom soma o valor entregue.
	cashLast := -1
	for i, p := range o.Payments {
		var kind string
		if p.MethodID != nil && s.db.QueryRow(`SELECT kind FROM payment_methods WHERE id = ?`, *p.MethodID).Scan(&kind) == nil && kind == "dinheiro" {
			cashLast = i
		}
	}
	printers, _ := s.queryPrinters(`WHERE active = 1 AND print_bills = 1`)
	jobs := make([]job, 0, len(printers))
	kind := "conta"
	for _, p := range printers {
		jobs = append(jobs, job{printer: p, kind: kind, orderID: &orderID, table: &o.TableNumber,
			summary: brl(*o.TotalCents), payload: billTicket(p.Paper, o, closed, change, cashLast)})
	}
	return s.dispatch(jobs, u.ID)
}

func (s *Server) printBillHandler(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	results := s.printBill(id, false, 0, userFrom(r))
	if len(results) == 0 {
		writeErr(w, http.StatusConflict, "nenhuma impressora está marcada para imprimir contas")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"prints": results})
}

// printCancel manda o aviso de cancelamento para as impressoras do produto.
func (s *Server) printCancel(orderID, itemID int64, qty int, reason string, u User) []PrintResult {
	var table int
	var name string
	s.db.QueryRow(`SELECT o.table_number, i.product_name FROM order_items i JOIN orders o ON o.id = i.order_id WHERE i.id = ?`, itemID).Scan(&table, &name)
	rows, err := s.db.Query(`
		SELECT p.id, p.name, p.address, p.paper FROM order_items i
		JOIN product_printers pp ON pp.product_id = i.product_id
		JOIN printers p ON p.id = pp.printer_id AND p.active = 1 AND p.print_orders = 1
		WHERE i.id = ?`, itemID)
	if err != nil {
		return nil
	}
	var jobs []job
	for rows.Next() {
		var p Printer
		rows.Scan(&p.ID, &p.Name, &p.Address, &p.Paper)
		jobs = append(jobs, job{printer: p, kind: "pedido", orderID: &orderID, table: &table,
			summary: fmt.Sprintf("Cancelamento: %d %s", qty, name), payload: cancelTicket(p.Paper, p.Name, table, u.Name, qty, name, reason)})
	}
	rows.Close()
	return s.dispatch(jobs, u.ID)
}

// ---- Cadastro ----

type Printer struct {
	ID          int64   `json:"id"`
	Name        string  `json:"name"`
	Address     string  `json:"address"`
	Paper       int     `json:"paper"`
	PrintOrders bool    `json:"print_orders"`
	PrintBills  bool    `json:"print_bills"`
	Active      bool    `json:"active"`
	ProductIDs  []int64 `json:"product_ids"`
	LastStatus  string  `json:"last_status,omitempty"`
	LastError   string  `json:"last_error,omitempty"`
	LastAt      string  `json:"last_at,omitempty"`
}

func (s *Server) queryPrinters(where string) ([]Printer, error) {
	rows, err := s.db.Query(`SELECT id, name, address, paper, print_orders, print_bills, active FROM printers ` + where + ` ORDER BY name`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []Printer{}
	for rows.Next() {
		var p Printer
		rows.Scan(&p.ID, &p.Name, &p.Address, &p.Paper, &p.PrintOrders, &p.PrintBills, &p.Active)
		p.ProductIDs = []int64{}
		list = append(list, p)
	}
	return list, rows.Err()
}

func (s *Server) listPrinters(w http.ResponseWriter, r *http.Request) {
	list, err := s.queryPrinters("")
	if err != nil {
		serverErr(w, err)
		return
	}
	idx := map[int64]*Printer{}
	for i := range list {
		idx[list[i].ID] = &list[i]
	}
	rows, _ := s.db.Query(`SELECT printer_id, product_id FROM product_printers ORDER BY product_id`)
	for rows.Next() {
		var pr, pd int64
		rows.Scan(&pr, &pd)
		if p := idx[pr]; p != nil {
			p.ProductIDs = append(p.ProductIDs, pd)
		}
	}
	rows.Close()
	// Último cupom de cada impressora: mostra na tela se ela está respondendo.
	rows, _ = s.db.Query(`SELECT printer_id, status, error, created_at FROM print_jobs WHERE id IN (SELECT MAX(id) FROM print_jobs GROUP BY printer_id)`)
	for rows.Next() {
		var id int64
		var st, e, at string
		rows.Scan(&id, &st, &e, &at)
		if p := idx[id]; p != nil {
			p.LastStatus, p.LastError, p.LastAt = st, e, at
		}
	}
	rows.Close()
	writeJSON(w, http.StatusOK, list)
}

func (p *Printer) validate() string {
	p.Name = strings.TrimSpace(p.Name)
	p.Address = strings.TrimSpace(p.Address)
	if p.Paper == 0 {
		p.Paper = 80
	}
	host := p.Address
	if h, _, err := net.SplitHostPort(p.Address); err == nil {
		host = h
	}
	switch {
	case p.Name == "":
		return "informe o nome da impressora"
	case host == "":
		return "informe o IP da impressora"
	case net.ParseIP(host) == nil && strings.ContainsAny(host, " /"):
		return "endereço inválido: use o IP, ex. 192.168.1.50"
	case p.Paper != 58 && p.Paper != 80:
		return "papel deve ser 58 ou 80 mm"
	}
	return ""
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
	tx, err := s.db.Begin()
	if err != nil {
		serverErr(w, err)
		return
	}
	defer tx.Rollback()
	status := http.StatusOK
	if r.Method == http.MethodPost {
		res, err := tx.Exec(`INSERT INTO printers (name, address, paper, print_orders, print_bills) VALUES (?, ?, ?, ?, ?)`,
			p.Name, p.Address, p.Paper, p.PrintOrders, p.PrintBills)
		if err != nil {
			serverErr(w, err)
			return
		}
		p.ID, _ = res.LastInsertId()
		p.Active = true
		status = http.StatusCreated
	} else {
		var ok bool
		if p.ID, ok = pathID(w, r, "id"); !ok {
			return
		}
		if _, err := tx.Exec(`UPDATE printers SET name = ?, address = ?, paper = ?, print_orders = ?, print_bills = ?, active = ? WHERE id = ?`,
			p.Name, p.Address, p.Paper, p.PrintOrders, p.PrintBills, p.Active, p.ID); err != nil {
			serverErr(w, err)
			return
		}
	}
	if p.ProductIDs != nil {
		tx.Exec(`DELETE FROM product_printers WHERE printer_id = ?`, p.ID)
		for _, pid := range p.ProductIDs {
			tx.Exec(`INSERT OR IGNORE INTO product_printers (product_id, printer_id) VALUES (?, ?)`, pid, p.ID)
		}
	}
	if err := tx.Commit(); err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, status, p)
}

func (s *Server) getPrinter(id int64) (Printer, error) {
	var p Printer
	err := s.db.QueryRow(`SELECT id, name, address, paper, print_orders, print_bills, active FROM printers WHERE id = ?`, id).
		Scan(&p.ID, &p.Name, &p.Address, &p.Paper, &p.PrintOrders, &p.PrintBills, &p.Active)
	return p, err
}

func (s *Server) testPrinter(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	p, err := s.getPrinter(id)
	if err == sql.ErrNoRows {
		writeErr(w, http.StatusNotFound, "impressora não encontrada")
		return
	}
	res := s.dispatch([]job{{printer: p, kind: "teste", summary: "Página de teste", payload: testTicket(p)}}, userFrom(r).ID)
	writeJSON(w, http.StatusOK, res[0])
}

// ---- Fila de impressão ----

type PrintJob struct {
	ID          int64  `json:"id"`
	PrinterID   int64  `json:"printer_id"`
	PrinterName string `json:"printer_name"`
	Kind        string `json:"kind"`
	TableNumber *int   `json:"table_number"`
	Summary     string `json:"summary"`
	Status      string `json:"status"`
	Error       string `json:"error"`
	CreatedBy   string `json:"created_by"`
	CreatedAt   string `json:"created_at"`
}

func (s *Server) listPrintJobs(w http.ResponseWriter, r *http.Request) {
	q := `SELECT j.id, j.printer_id, p.name, j.kind, j.table_number, j.summary, j.status, j.error, COALESCE(e.name, ''), j.created_at
		FROM print_jobs j JOIN printers p ON p.id = j.printer_id LEFT JOIN employees e ON e.id = j.created_by`
	if r.URL.Query().Get("status") == "erro" {
		q += ` WHERE j.status = 'erro'`
	}
	rows, err := s.db.Query(q + ` ORDER BY j.id DESC LIMIT 60`)
	if err != nil {
		serverErr(w, err)
		return
	}
	defer rows.Close()
	list := []PrintJob{}
	for rows.Next() {
		var j PrintJob
		rows.Scan(&j.ID, &j.PrinterID, &j.PrinterName, &j.Kind, &j.TableNumber, &j.Summary, &j.Status, &j.Error, &j.CreatedBy, &j.CreatedAt)
		list = append(list, j)
	}
	writeJSON(w, http.StatusOK, list)
}

// retryPrintJob reenvia o mesmo cupom (por exemplo, depois de trocar o papel ou religar a impressora).
func (s *Server) retryPrintJob(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	var j job
	var printerID int64
	err := s.db.QueryRow(`SELECT printer_id, kind, order_id, table_number, summary, payload FROM print_jobs WHERE id = ?`, id).
		Scan(&printerID, &j.kind, &j.orderID, &j.table, &j.summary, &j.payload)
	if err != nil {
		writeErr(w, http.StatusNotFound, "impressão não encontrada")
		return
	}
	if j.printer, err = s.getPrinter(printerID); err != nil {
		writeErr(w, http.StatusNotFound, "impressora não encontrada")
		return
	}
	j.summary = strings.TrimSuffix(j.summary, " (reimpressão)") + " (reimpressão)"
	res := s.dispatch([]job{j}, userFrom(r).ID)
	writeJSON(w, http.StatusOK, res[0])
}
