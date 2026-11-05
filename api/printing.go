package main

import (
	"bytes"
	"database/sql"
	"fmt"
	"net"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"golang.org/x/text/encoding"
	"golang.org/x/text/encoding/charmap"
)

// ---- ESC/POS ----
//
// Comandos aceitos pelas térmicas de rede comuns (Elgin i7/i9, Bematech MP-4200, Epson TM-T20, Tanca…).
// Texto em página de código 850 (latin-1 com acentos do português), selecionada com ESC t 2.

type ticket struct {
	buf   bytes.Buffer
	cols  int
	enc   *encoding.Encoder
	style string // destaque, compacto ou grande
}

// Estilos que o gerente escolhe por impressora; valem para todos os cupons dela.
// "personalizado" monta só o cupom de pedido (layout.go); os outros cupons usam o def.
var printStyles = []string{"destaque", "compacto", "grande", "personalizado"}

// styled abre o cupom no estilo da impressora.
func styled(p Printer, def string) *ticket {
	t := newTicket(p.Paper)
	t.style = p.Style
	if t.style == "" || t.style == "personalizado" {
		t.style = def
	}
	return t
}

// header: título, mesa e linhas de apoio, conforme o estilo.
func (t *ticket) header(title string, table int, sub ...string) *ticket {
	mesa := fmt.Sprintf("MESA %02d", table)
	switch t.style {
	case "compacto":
		t.align(false).size(1).bold(true).pair(mesa, title).bold(false).size(0)
		for _, l := range sub {
			t.line(l)
		}
		return t.rule()
	case "grande":
		t.align(true).size(1).bold(true).line(title).size(3).line(mesa).size(0).bold(false)
		t.size(1)
		for _, l := range sub {
			t.line(l)
		}
		return t.size(0).align(false).ruleOf('=')
	}
	t.align(false).reverse(true).bold(true).line(padRight(" "+title, t.cols)).reverse(false)
	t.align(true).size(3).line(mesa).size(0).bold(false)
	for i, l := range sub {
		if i == 0 {
			t.size(1).bold(true).line(l).bold(false).size(0) // data e hora para ler de longe
		} else {
			t.line(l)
		}
	}
	return t.align(false).ruleOf('=')
}

// emphasis escreve o texto principal de um item no tamanho do estilo (grande ocupa o dobro da largura).
func (t *ticket) emphasis(s, indent string) *ticket {
	size, width, bold := 1, t.cols, false
	switch t.style {
	case "compacto":
		size, bold = 0, true
	case "grande":
		size, width = 2, t.cols/2
	}
	t.size(size).bold(bold)
	for _, l := range wrap(s, width, indent) {
		t.line(l)
	}
	return t.bold(false).size(0)
}

// detail: complementos e observação embaixo do item (compacto em letra normal).
func (t *ticket) detail(s string, bold bool) *ticket {
	if t.style != "compacto" {
		t.size(1)
	}
	t.bold(bold)
	for _, l := range wrap(s, t.cols-2, "    ") {
		t.line("  " + l)
	}
	return t.bold(false).size(0)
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
	// Texto nunca leva caractere de controle: só os comandos de raw() falam com a impressora.
	s = strings.Map(func(r rune) rune {
		if r < 0x20 || r == 0x7f {
			return ' '
		}
		return r
	}, s)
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

// reprintBanner vai antes de um cupom já impresso, para o papel dizer que é reimpressão.
func reprintBanner(p Printer) []byte {
	t := newTicket(p.Paper)
	t.align(true).reverse(true).bold(true).line(" *** REIMPRESSÃO *** ").reverse(false).bold(false).align(false)
	return t.buf.Bytes()
}

func printerAddr(address string) string {
	if _, _, err := net.SplitHostPort(address); err == nil {
		return address
	}
	return net.JoinHostPort(address, "9100")
}

// ---- Cupons ----

type ticketItem struct {
	Quantity    int
	Name        string
	Options     string
	Notes       string
	UnitCents   int64
	Description string // descrição do produto, para o cupom personalizado que pede
}

// itemLabel junta o produto e os complementos: "Suco (Morango, Sem açúcar)".
func itemLabel(name, options string) string {
	if options == "" {
		return name
	}
	return name + " (" + options + ")"
}

func now() string { return time.Now().Format("02/01/2006 15:04") }

// orderTicket é a via de produção. No Destaque (o padrão): faixa preta com a área, mesa gigante,
// data e hora para ler de longe, itens em caixa-alta e a OBS em negrito logo abaixo.
// Sem linha de total: o bar preferiu o cupom terminando no último item.
func orderTicket(p Printer, area string, table int, orderID int64, waiter string, items []ticketItem) []byte {
	if p.custom() {
		return customTicket(p, area, table, orderID, waiter, items)
	}
	t := styled(p, "destaque")
	t.header(strings.ToUpper(area), table, time.Now().Format("02/01/2006  15:04"), fmt.Sprintf("%s  ·  Sequência #%d", waiter, orderID))
	t.items(items)
	return t.cut()
}

func (t *ticket) items(items []ticketItem) {
	for _, it := range items {
		t.emphasis(fmt.Sprintf("%d %s", it.Quantity, strings.ToUpper(it.Name)), "  ")
		if it.Options != "" {
			t.detail("> "+strings.ToUpper(it.Options), false)
		}
		if it.Notes != "" {
			t.detail("OBS: "+strings.ToUpper(it.Notes), true)
		}
		t.rule()
	}
}

func padRight(s string, width int) string {
	if n := utf8.RuneCountInString(s); n < width {
		return s + strings.Repeat(" ", width-n)
	}
	return s
}

// conferenceTicket é a conta pedida que vai à mesa para o cliente conferir itens, quantidades, valores e o total.
// Estilo "Compacto": mesa e título na mesma linha em letra alta, depois a organização da conferência
// do caixa (atendentes, tempo de mesa, item em cima e "qtd x preço = total" alinhado embaixo).
func conferenceTicket(p Printer, o *Order) []byte {
	t := styled(p, "compacto")
	t.header("CONFERÊNCIA", o.TableNumber, fmt.Sprintf("%s  ·  #%d", time.Now().Format("02/01/2006 15:04"), o.ID))
	var names []string
	for _, it := range o.Items {
		if it.Quantity > it.CanceledQty && !contains(names, it.CreatedBy) {
			names = append(names, it.CreatedBy)
		}
	}
	if len(names) == 0 {
		names = []string{o.WaiterName}
	}
	for _, l := range wrap(plural(len(names), "Atendente: ", "Atendentes: ")+strings.Join(names, ", "), t.cols, "  ") {
		t.line(l)
	}
	mins := int(time.Since(parseDB(o.OpenedAt)).Minutes())
	t.line(fmt.Sprintf("Tempo de mesa: %dh%02d", mins/60, mins%60))
	t.rule()
	t.pair("ITEM", "QTD x PREÇO =    TOTAL").rule()
	// O cliente confere produtos, não lançamentos: o mesmo produto pedido em rodadas diferentes vira uma linha.
	type line struct {
		name  string
		price int64
		qty   int
	}
	var lines []*line
	for _, it := range o.Items {
		q := it.Quantity - it.CanceledQty
		if q <= 0 || it.UnitPriceCents == nil {
			continue
		}
		var l *line
		for _, x := range lines {
			if x.name == itemLabel(it.ProductName, it.Options) && x.price == *it.UnitPriceCents {
				l = x
			}
		}
		if l == nil {
			l = &line{name: itemLabel(it.ProductName, it.Options), price: *it.UnitPriceCents}
			lines = append(lines, l)
		}
		l.qty += q
	}
	for _, l := range lines {
		t.bold(true)
		for _, w := range wrap(l.name, t.cols, "  ") {
			t.line(w)
		}
		t.bold(false)
		t.line(fmt.Sprintf("%*s", t.cols, fmt.Sprintf("%d x %s = %8s", l.qty, num(l.price), num(int64(l.qty)*l.price))))
	}
	t.rule()
	if *o.DiscountCents > 0 || *o.ServiceCents > 0 {
		t.pair("Subtotal", num(*o.SubtotalCents))
		if *o.DiscountCents > 0 {
			t.pair("Desconto", "- "+num(*o.DiscountCents))
		}
		if *o.ServiceCents > 0 {
			label := "Serviço"
			if *o.SubtotalCents > 0 {
				label = fmt.Sprintf("Serviço (%d%%)", (*o.ServiceCents*100+*o.SubtotalCents/2) / *o.SubtotalCents)
			}
			t.pair(label, num(*o.ServiceCents))
		}
	}
	if *o.PaidCents > 0 {
		t.pair("Total", num(*o.TotalCents))
		for _, p := range o.Payments {
			t.pair("Adiantado · "+p.MethodName, "- "+num(p.AmountCents))
		}
	}
	t.size(1).bold(true).pair("TOTAL A PAGAR", brl(max(0, *o.TotalCents-*o.PaidCents))).bold(false).size(0)
	t.rule()
	t.align(true).line("Não é documento fiscal")
	return t.cut()
}

// receiptTicket é o comprovante de conta fechada, com as formas de pagamento e o troco.
func receiptTicket(p Printer, o *Order, opt billOpts, cashLast int) []byte {
	t := styled(p, "destaque")
	title, when := "CONTA FECHADA", time.Now()
	if opt.copy {
		title = "CONTA FECHADA · 2ª VIA"
		if o.ClosedAt != nil {
			when = parseDB(*o.ClosedAt)
		}
		// Na 2ª via o troco vem do que ficou gravado: pagamento acima do total (ex.: cartão passado a mais).
		var paid int64
		for _, p := range o.Payments {
			paid += p.AmountCents
		}
		opt.change = max(0, paid-*o.TotalCents)
	}
	t.header(title, o.TableNumber, when.Format("02/01/2006  15:04"), fmt.Sprintf("%s  ·  Sequência #%d", o.WaiterName, o.ID))
	for _, it := range o.Items {
		q := it.Quantity - it.CanceledQty
		if q <= 0 || it.UnitPriceCents == nil {
			continue
		}
		sub := int64(q) * *it.UnitPriceCents
		// Nome e valor na mesma linha; o preço unitário só aparece quando há mais de uma unidade.
		name := wrap(fmt.Sprintf("%dx %s", q, itemLabel(it.ProductName, it.Options)), t.cols-13, "   ")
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
	t.rule()
	// O troco saiu do dinheiro: no cupom mostra o que o cliente entregou, não só a parte que ficou na conta.
	for i, p := range o.Payments {
		v := p.AmountCents
		if i == cashLast {
			v += opt.cashChange
		}
		name := p.MethodName
		if p.Advance {
			name = "Adiantado · " + name
		}
		t.pair(name, brl(v))
	}
	if opt.change > 0 {
		t.bold(true).pair("Troco", brl(opt.change)).bold(false)
	}
	if o.TipCents != nil && *o.TipCents > 0 {
		t.pair("Gorjeta (fora da conta)", brl(*o.TipCents))
	}
	t.rule()
	t.align(true).line("Obrigado pela preferência!").line("Não é documento fiscal")
	return t.cut()
}

// advanceTicket é o comprovante de quem pagou só uma parte da conta.
func advanceTicket(p Printer, o *Order, method string, amount int64, by string) []byte {
	t := styled(p, "destaque")
	t.header("ADIANTAMENTO", o.TableNumber, time.Now().Format("02/01/2006  15:04"), fmt.Sprintf("%s  ·  Sequência #%d", by, o.ID))
	t.size(1).bold(true).pair(method, brl(amount)).bold(false).size(0)
	t.rule()
	t.pair("Conta até agora", brl(*o.TotalCents))
	t.pair("Total adiantado", brl(*o.PaidCents))
	t.bold(true).pair("Falta pagar", brl(max(0, *o.TotalCents-*o.PaidCents))).bold(false)
	t.rule()
	t.align(true).line("Não é documento fiscal")
	return t.cut()
}

// printAdvance sai na primeira impressora de contas: é um papel só, para quem pagou.
func (s *Server) printAdvance(o *Order, method string, amount int64, u User) []PrintResult {
	printers, _ := s.queryPrinters(`WHERE active = 1 AND print_bills = 1`)
	if len(printers) == 0 {
		return nil
	}
	p := printers[0]
	return s.dispatch([]job{{printer: p, kind: "conta", orderID: &o.ID, table: &o.TableNumber, summary: "Adiantamento " + brl(amount), payload: advanceTicket(p, o, method, amount, u.Name)}}, u.ID)
}

// num é o valor sem "R$", como nas colunas da conferência.
func num(cents int64) string { return strings.TrimPrefix(brl(cents), "R$ ") }

// parseDB lê as datas do SQLite (UTC) no fuso local.
func parseDB(s string) time.Time {
	for _, layout := range []string{"2006-01-02 15:04:05", time.RFC3339, "2006-01-02T15:04:05Z"} {
		if tm, err := time.ParseInLocation(layout, s, time.UTC); err == nil {
			return tm.Local()
		}
	}
	return time.Now()
}

// cancelTicket avisa a área de produção que um item lançado foi cancelado.
func cancelTicket(p Printer, table int, by string, qty int, name, reason string) []byte {
	t := styled(p, "destaque")
	t.header("CANCELAMENTO · "+strings.ToUpper(p.Name), table, time.Now().Format("02/01/2006  15:04"), "Cancelado por "+by)
	t.emphasis(fmt.Sprintf("CANCELADO: %d %s MESA %d", qty, strings.ToUpper(name), table), "  ")
	if reason != "" {
		t.line("  Motivo: " + reason)
	}
	t.rule()
	return t.cut()
}

// testTicket imprime um pedido de exemplo no estilo da impressora, para ver como vai sair.
func testTicket(p Printer) []byte {
	if p.custom() {
		return customTicket(p, "TESTE · "+p.Name, 7, 12, "Ana", []ticketItem{
			{Quantity: 2, Name: "Hambúrguer da Casa", Notes: "sem cebola", Description: "180g, queijo, salada e fritas"},
			{Quantity: 1, Name: "Suco", Options: "Morango, Leite condensado", Description: "500ml"},
		})
	}
	t := styled(p, "destaque")
	t.header("TESTE · "+strings.ToUpper(p.Name), 7, now(), fmt.Sprintf("%s · papel %d mm", printerAddr(p.Address), p.Paper))
	t.items([]ticketItem{
		{Quantity: 2, Name: "Hambúrguer da Casa", Notes: "sem cebola"},
		{Quantity: 1, Name: "Suco", Options: "Morango, Leite condensado"},
	})
	t.align(true).line("Acentuação: ÁÉÍÓÚ ÂÊÔ ÃÕ Ç àéíóú")
	return t.cut()
}

var paymentLabel = map[string]string{"dinheiro": "Dinheiro", "pix": "Pix", "credito": "Crédito", "debito": "Débito"}

func brl(cents int64) string {
	if cents < 0 {
		return "-" + brl(-cents)
	}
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

// dispatch envia os cupons em paralelo (uma impressora fora do ar não atrasa as outras) e registra cada um.

// printOrderItems manda cada item recém-lançado para as impressoras do produto dele.
// Com copy, é uma reimpressão pedida no PDV: sai marcada como tal e com quem lançou originalmente.
func (s *Server) printOrderItems(orderID int64, itemIDs []int64, u User, copy bool) []PrintResult {
	if len(itemIDs) == 0 {
		return nil
	}
	jobs, err := orderJobs(s.db, orderID, itemIDs, u, copy)
	if err != nil {
		return []PrintResult{{Printer: "-", Error: err.Error()}}
	}
	return s.dispatch(jobs, u.ID)
}

// orderJobs monta os cupons de cada impressora. Recebe o banco ou uma transação: o lançamento
// grava os cupons junto com o pedido.
func orderJobs(q queryer, orderID int64, itemIDs []int64, u User, copy bool) ([]job, error) {
	var table int
	q.QueryRow(`SELECT table_number FROM orders WHERE id = ?`, orderID).Scan(&table)
	placeholders := strings.TrimSuffix(strings.Repeat("?,", len(itemIDs)), ",")
	args := make([]any, len(itemIDs))
	for i, id := range itemIDs {
		args[i] = id
	}
	rows, err := q.Query(`
		SELECT p.id, p.name, p.address, p.paper, p.style, p.layout, i.quantity - i.canceled_qty, i.product_name, i.options, i.notes, e.name,
			COALESCE((SELECT description FROM products WHERE id = i.product_id), '')
		FROM order_items i
		JOIN employees e ON e.id = i.created_by
		JOIN product_printers pp ON pp.product_id = i.product_id
		JOIN printers p ON p.id = pp.printer_id AND p.active = 1 AND p.print_orders = 1
		WHERE i.id IN (`+placeholders+`) AND i.quantity > i.canceled_qty ORDER BY p.id, i.id`, args...)
	if err != nil {
		return nil, err
	}
	type group struct {
		printer Printer
		items   []ticketItem
		waiter  string
	}
	var groups []*group
	byPrinter := map[int64]*group{}
	for rows.Next() {
		var p Printer
		var it ticketItem
		var waiter, layout string
		rows.Scan(&p.ID, &p.Name, &p.Address, &p.Paper, &p.Style, &layout, &it.Quantity, &it.Name, &it.Options, &it.Notes, &waiter, &it.Description)
		g := byPrinter[p.ID]
		if g == nil {
			p.readLayout(layout)
			if !copy {
				waiter = u.Name
			}
			g = &group{printer: p, waiter: waiter}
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
		area, summary := g.printer.Name, fmt.Sprintf("%d %s", count, plural(count, "item", "itens"))
		if copy {
			area += " · REIMPRESSÃO"
			summary += " (reimpressão)"
		}
		jobs = append(jobs, job{
			printer: g.printer, kind: "pedido", orderID: &orderID, table: &table, summary: summary,
			payload: orderTicket(g.printer, area, table, orderID, g.waiter, g.items),
		})
	}
	return jobs, nil
}

// billOpts: conta pedida (conferência) ou comprovante da conta fechada, e em qual impressora sai.
type billOpts struct {
	closed     bool
	change     int64 // troco total entregue
	cashChange int64 // parte do troco que saiu do dinheiro desta conta (o cupom soma de volta na linha do dinheiro)
	printer    int64 // 0 = todas as impressoras de conta (normalmente só uma)
	copy       bool  // 2ª via, tirada pelo histórico
}

// printBill imprime a conferência ou o comprovante nas impressoras de contas (ou só na escolhida).
func (s *Server) printBill(orderID int64, opt billOpts, u User) []PrintResult {
	o, err := s.loadOrder(orderID)
	if err != nil {
		return nil
	}
	cashLast := -1
	for i, p := range o.Payments {
		var kind string
		if p.MethodID != nil && s.db.QueryRow(`SELECT kind FROM payment_methods WHERE id = ?`, *p.MethodID).Scan(&kind) == nil && kind == "dinheiro" {
			cashLast = i
		}
	}
	where := `WHERE active = 1 AND print_bills = 1`
	if opt.printer > 0 {
		where += fmt.Sprintf(" AND id = %d", opt.printer)
	}
	printers, _ := s.queryPrinters(where)
	jobs := make([]job, 0, len(printers))
	for _, p := range printers {
		var payload []byte
		if opt.closed {
			payload = receiptTicket(p, o, opt, cashLast)
		} else {
			payload = conferenceTicket(p, o)
		}
		jobs = append(jobs, job{printer: p, kind: "conta", orderID: &orderID, table: &o.TableNumber, summary: brl(*o.TotalCents), payload: payload})
	}
	return s.dispatch(jobs, u.ID)
}

// printBillHandler: pré-conta de mesa aberta ou 2ª via do comprovante de uma conta já paga.
func (s *Server) printBillHandler(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	var status string
	if s.db.QueryRow(`SELECT status FROM orders WHERE id = ?`, id).Scan(&status) != nil {
		writeErr(w, http.StatusNotFound, "conta não encontrada")
		return
	}
	closed := status == "closed"
	if closed && !financial(userFrom(r)) {
		writeErr(w, http.StatusForbidden, "a 2ª via de conta paga é com o caixa")
		return
	}
	results := s.printBill(id, billOpts{closed: closed, copy: closed, printer: queryID(r, "printer")}, userFrom(r))
	if len(results) == 0 {
		writeErr(w, http.StatusConflict, "nenhuma impressora está marcada para imprimir contas")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"prints": results})
}

// billPrinters lista as impressoras de contas ativas, para o caixa escolher onde tirar a conta.
func (s *Server) billPrinters(w http.ResponseWriter, r *http.Request) {
	printers, err := s.queryPrinters(`WHERE active = 1 AND print_bills = 1`)
	if err != nil {
		serverErr(w, err)
		return
	}
	out := make([]map[string]any, 0, len(printers))
	for _, p := range printers {
		out = append(out, map[string]any{"id": p.ID, "name": p.Name})
	}
	writeJSON(w, http.StatusOK, out)
}

// printCancel manda o aviso de cancelamento para as impressoras do produto.
func (s *Server) printCancel(orderID, itemID int64, qty int, reason string, u User) []PrintResult {
	var table int
	var name, options string
	s.db.QueryRow(`SELECT o.table_number, i.product_name, i.options FROM order_items i JOIN orders o ON o.id = i.order_id WHERE i.id = ?`, itemID).Scan(&table, &name, &options)
	name = itemLabel(name, options)
	rows, err := s.db.Query(`
		SELECT p.id, p.name, p.address, p.paper, p.style FROM order_items i
		JOIN product_printers pp ON pp.product_id = i.product_id
		JOIN printers p ON p.id = pp.printer_id AND p.active = 1 AND p.print_orders = 1
		WHERE i.id = ?`, itemID)
	if err != nil {
		return nil
	}
	var jobs []job
	for rows.Next() {
		var p Printer
		rows.Scan(&p.ID, &p.Name, &p.Address, &p.Paper, &p.Style)
		jobs = append(jobs, job{printer: p, kind: "pedido", orderID: &orderID, table: &table,
			summary: fmt.Sprintf("Cancelamento: %d %s", qty, name), payload: cancelTicket(p, table, u.Name, qty, name, reason)})
	}
	rows.Close()
	return s.dispatch(jobs, u.ID)
}

// ---- Cadastro ----

type Printer struct {
	ID          int64         `json:"id"`
	Name        string        `json:"name"`
	Address     string        `json:"address"`
	Paper       int           `json:"paper"`
	Style       string        `json:"style"`            // aparência dos cupons (printStyles)
	Layout      []layoutBlock `json:"layout,omitempty"` // cupom de pedido no estilo personalizado (antigo, em texto)
	Design      *ticketDesign `json:"design,omitempty"` // cupom de pedido desenhado: linhas, colunas e fontes
	PrintOrders bool          `json:"print_orders"`
	PrintBills  bool          `json:"print_bills"`
	Active      bool          `json:"active"`
	ProductIDs  []int64       `json:"product_ids"`
	LastStatus  string        `json:"last_status,omitempty"`
	LastError   string        `json:"last_error,omitempty"`
	LastAt      string        `json:"last_at,omitempty"`
}

func (s *Server) queryPrinters(where string) ([]Printer, error) {
	rows, err := s.db.Query(`SELECT id, name, address, paper, style, layout, print_orders, print_bills, active FROM printers ` + where + ` ORDER BY name`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []Printer{}
	for rows.Next() {
		var p Printer
		var layout string
		rows.Scan(&p.ID, &p.Name, &p.Address, &p.Paper, &p.Style, &layout, &p.PrintOrders, &p.PrintBills, &p.Active)
		p.readLayout(layout)
		p.ProductIDs = []int64{}
		list = append(list, p)
	}
	return list, rows.Err()
}

func (s *Server) listPrinters(w http.ResponseWriter, r *http.Request) {
	list, err := s.queryPrinters("WHERE deleted = 0")
	if err != nil {
		serverErr(w, err)
		return
	}
	idx := map[int64]*Printer{}
	for i := range list {
		idx[list[i].ID] = &list[i]
	}
	rows, _ := s.rdb.Query(`SELECT printer_id, product_id FROM product_printers ORDER BY product_id`)
	for rows.Next() {
		var pr, pd int64
		rows.Scan(&pr, &pd)
		if p := idx[pr]; p != nil {
			p.ProductIDs = append(p.ProductIDs, pd)
		}
	}
	rows.Close()
	// Último cupom de cada impressora: mostra na tela se ela está respondendo.
	rows, _ = s.rdb.Query(`SELECT printer_id, status, error, created_at FROM print_jobs WHERE id IN (SELECT MAX(id) FROM print_jobs GROUP BY printer_id)`)
	for rows.Next() {
		var id int64
		var st, e, at string
		rows.Scan(&id, &st, &e, &at)
		if p := idx[id]; p != nil {
			p.LastStatus, p.LastError, p.LastAt = st, e, at
		}
	}
	rows.Close()
	// O que o trabalhador da fila sabe agora vale mais que o último cupom (ex.: ficou sem papel depois).
	s.spool.mu.Lock()
	for id, h := range s.spool.health {
		if p := idx[id]; p != nil && h.State != "" {
			p.LastStatus, p.LastError = h.State, h.Message
		}
	}
	s.spool.mu.Unlock()
	writeJSON(w, http.StatusOK, list)
}

func (p *Printer) validate() string {
	p.Name = cleanText(p.Name, maxName)
	p.Address = strings.TrimSpace(p.Address)
	if !contains(printStyles, p.Style) {
		p.Style = "destaque"
	}
	if p.Paper == 0 {
		p.Paper = 80
	}
	if p.Style == "personalizado" {
		if p.Design != nil {
			p.Layout = nil // o desenhado substitui o antigo
			if msg := checkDesign(p.Design); msg != "" {
				return msg
			}
		} else if msg := checkLayout(p.Layout); msg != "" {
			return msg
		}
	}
	if p.Address == "" {
		if p.Name == "" {
			return "informe o nome da impressora"
		}
		return "informe o IP e a porta da impressora, ex. 192.168.1.50:9100"
	}
	host, port, err := net.SplitHostPort(p.Address)
	if err != nil {
		return "informe também a porta, ex. 192.168.1.50:9100"
	}
	switch {
	case p.Name == "":
		return "informe o nome da impressora"
	case host == "":
		return "informe o IP da impressora"
	case net.ParseIP(host) == nil && strings.ContainsAny(host, " /"):
		return "endereço inválido: use o IP, ex. 192.168.1.50"
	case !validPort(port):
		return "porta inválida (1 a 65535)"
	case !localHost(host):
		return "a impressora precisa estar na rede local (ex.: 192.168.1.50)"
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
		res, err := tx.Exec(`INSERT INTO printers (name, address, paper, style, layout, print_orders, print_bills) VALUES (?, ?, ?, ?, ?, ?, ?)`,
			p.Name, p.Address, p.Paper, p.Style, p.layoutText(), p.PrintOrders, p.PrintBills)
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
		if _, err := tx.Exec(`UPDATE printers SET name = ?, address = ?, paper = ?, style = ?, layout = ?, print_orders = ?, print_bills = ?, active = ? WHERE id = ?`,
			p.Name, p.Address, p.Paper, p.Style, p.layoutText(), p.PrintOrders, p.PrintBills, p.Active, p.ID); err != nil {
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
	var layout string
	err := s.rdb.QueryRow(`SELECT id, name, address, paper, style, layout, print_orders, print_bills, active FROM printers WHERE id = ?`, id).
		Scan(&p.ID, &p.Name, &p.Address, &p.Paper, &p.Style, &layout, &p.PrintOrders, &p.PrintBills, &p.Active)
	p.readLayout(layout)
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
