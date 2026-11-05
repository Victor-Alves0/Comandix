package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"
)

// Cupom personalizado: o gerente monta o cupom de pedido arrastando blocos. Os outros cupons
// (conta, cancelamento...) usam o Destaque nessa impressora.
// Compatível com os cupons já salvos: campo que falta mantém o que o cupom sempre mostrou.

type layoutBlock struct {
	Type   string `json:"type"`
	Size   int    `json:"size"` // 0 normal, 1 alta, 2 dupla, 3 tripla
	Font   int    `json:"font"` // 0 normal, 1 pequena (fonte B)
	Bold   bool   `json:"bold"`
	Under  bool   `json:"underline"`
	Align  int    `json:"align"`            // 0 esquerda, 1 centro, 2 direita
	Center bool   `json:"center,omitempty"` // formato antigo de Align
	Invert bool   `json:"invert"`           // faixa preta
	Text   string `json:"text,omitempty"`

	// Na mesma linha do bloco anterior: dois blocos ficam um na esquerda e outro na direita;
	// três, esquerda, centro e direita.
	Join bool `json:"join,omitempty"`
	// Texto antes do dado ("MESA", "Sequência #", "Garçom:"). Sem ele (nil), vale o padrão;
	// vazio mostra só o dado.
	Label *string `json:"label,omitempty"`
	// Como mostrar o dado. Mesa: 0 "07", 1 "7". Data: 0 data e hora, 1 só a hora, 2 só a data.
	Show int `json:"show,omitempty"`

	// Itens. Quantidade: 0 "2 NOME", 1 "2x NOME", 2 "NOME x2".
	Qty        int     `json:"qty,omitempty"`
	Lower      bool    `json:"lower,omitempty"`       // como foi cadastrado, sem caixa-alta
	NoOptions  bool    `json:"no_options,omitempty"`  // esconde os complementos
	NoNotes    bool    `json:"no_notes,omitempty"`    // esconde a observação
	Desc       bool    `json:"desc,omitempty"`        // mostra a descrição do produto
	NoSep      bool    `json:"no_sep,omitempty"`      // sem linha entre os itens
	NotesLabel *string `json:"notes_label,omitempty"` // texto antes da observação (padrão "OBS:")

	// Só no cupom desenhado (design.go): fonte do catálogo e altura da letra em pontos (8 = 1 mm).
	Family string `json:"family,omitempty"`
	Px     int    `json:"px,omitempty"`
}

// Blocos com dado ou texto: podem dividir a linha. Os outros ocupam a linha inteira.
var layoutInline = []string{"area", "mesa", "data", "garcom", "sequencia", "texto"}
var layoutTypes = append([]string{"itens", "linha", "dupla", "espaco"}, layoutInline...)

const maxLayoutBlocks = 40
const maxPerLine = 3
const maxLabel = 30

// Texto padrão antes de cada dado: é o que os cupons salvos antes desta opção sempre mostraram.
var defaultLabel = map[string]string{"mesa": "MESA", "sequencia": "Sequência #"}

// checkLayout limpa os blocos e diz o que está errado; o cupom sempre precisa dos itens.
// Qualquer bloco pode se repetir (a mesa no começo e no fim, os itens duas vezes...).
func checkLayout(blocks []layoutBlock) string {
	if len(blocks) > maxLayoutBlocks {
		return "o cupom tem blocos demais"
	}
	items := false
	inLine := 0 // blocos na linha atual
	for i := range blocks {
		b := &blocks[i]
		if !contains(layoutTypes, b.Type) {
			return "bloco desconhecido no cupom"
		}
		items = items || b.Type == "itens"
		b.clean()
		// Só divide a linha bloco de texto ao lado de outro de texto, e até três por linha.
		inline := contains(layoutInline, b.Type)
		if b.Join && (!inline || inLine == 0 || inLine >= maxPerLine) {
			b.Join = false
		}
		switch {
		case !inline:
			inLine = 0
		case b.Join:
			inLine++
		default:
			inLine = 1
		}
	}
	if !items {
		return "o cupom precisa ter os itens"
	}
	return ""
}

// clean põe cada opção do bloco dentro do que existe (o que vem da tela não é confiável).
func (b *layoutBlock) clean() {
	b.Size = min(3, max(0, b.Size))
	b.Font = min(1, max(0, b.Font))
	if b.Center && b.Align == 0 {
		b.Align = 1
	}
	b.Center = false
	b.Align = min(2, max(0, b.Align))
	b.Text = cleanText(b.Text, maxName)
	b.Show = min(2, max(0, b.Show))
	b.Qty = min(2, max(0, b.Qty))
	b.Label = cleanLabel(b.Label)
	b.NotesLabel = cleanLabel(b.NotesLabel)
}

// cleanLabel tira caracteres de controle e espaços das pontas e limita o tamanho; nil continua nil (padrão).
func cleanLabel(l *string) *string {
	if l == nil {
		return nil
	}
	v := cleanText(*l, maxLabel)
	return &v
}

// withLabel junta o texto antes e o dado: "MESA 07", "Sequência #12", "Garçom: Ana".
func withLabel(b layoutBlock, value string) string {
	label, ok := defaultLabel[b.Type]
	if b.Label != nil {
		label, ok = *b.Label, true
	}
	if !ok || label == "" {
		return value
	}
	if strings.HasSuffix(label, "#") || strings.HasSuffix(label, "º") || strings.HasSuffix(label, "°") {
		return label + value
	}
	return label + " " + value
}

// readLayout lê o que está gravado: uma lista de blocos é o cupom antigo (texto da impressora);
// um objeto é o cupom desenhado, com linhas e colunas.
func (p *Printer) readLayout(text string) {
	text = strings.TrimSpace(text)
	switch {
	case strings.HasPrefix(text, "{"):
		var d ticketDesign
		if json.Unmarshal([]byte(text), &d) == nil {
			p.Design = &d
		}
	case text != "":
		json.Unmarshal([]byte(text), &p.Layout)
	}
}

func (p *Printer) layoutText() string {
	var out []byte
	switch {
	case p.Design != nil:
		out, _ = json.Marshal(p.Design)
	case len(p.Layout) > 0:
		out, _ = json.Marshal(p.Layout)
	}
	return string(out)
}

// custom: o estilo personalizado tem cupom montado (antigo ou desenhado).
func (p Printer) custom() bool {
	return p.Style == "personalizado" && (p.Design != nil || len(p.Layout) > 0)
}

// ticketData é o que o cupom de pedido mostra nos blocos de dado.
type ticketData struct {
	area    string
	table   int
	orderID int64
	waiter  string
	at      time.Time
}

// blockText é o texto de um bloco de dado ou de texto livre.
func blockText(b layoutBlock, d ticketData) string {
	switch b.Type {
	case "area":
		return withLabel(b, strings.ToUpper(d.area))
	case "mesa":
		if b.Show == 1 {
			return withLabel(b, fmt.Sprintf("%d", d.table))
		}
		return withLabel(b, fmt.Sprintf("%02d", d.table))
	case "data":
		switch b.Show {
		case 1:
			return withLabel(b, d.at.Format("15:04"))
		case 2:
			return withLabel(b, d.at.Format("02/01/2006"))
		}
		return withLabel(b, d.at.Format("02/01/2006  15:04"))
	case "garcom":
		return withLabel(b, d.waiter)
	case "sequencia":
		return withLabel(b, fmt.Sprintf("%d", d.orderID))
	case "texto":
		return b.Text
	}
	return ""
}

func customTicket(p Printer, area string, table int, orderID int64, waiter string, items []ticketItem) []byte {
	t := newTicket(p.Paper)
	d := ticketData{area: area, table: table, orderID: orderID, waiter: waiter, at: time.Now()}
	if p.Design != nil {
		t.image(renderDesign(*p.Design, p.Paper, d, items))
		return t.cut()
	}
	blocks := p.Layout
	for i := 0; i < len(blocks); i++ {
		b := blocks[i]
		switch b.Type {
		case "linha":
			t.rule()
			continue
		case "dupla":
			t.ruleOf('=')
			continue
		case "espaco":
			t.line("")
			continue
		case "itens":
			t.customItems(b, items)
			continue
		}
		// Os próximos blocos marcados "na mesma linha" dividem esta linha com ele.
		group := []layoutBlock{b}
		for i+1 < len(blocks) && blocks[i+1].Join && contains(layoutInline, blocks[i+1].Type) && len(group) < maxPerLine {
			i++
			group = append(group, blocks[i])
		}
		if len(group) > 1 {
			t.splitLine(group, d)
			continue
		}
		width := t.blockWidth(b)
		t.raw(0x1b, 'a', byte(b.Align)).format(b).reverse(b.Invert)
		for _, l := range wrap(blockText(b, d), width, "") {
			if b.Invert {
				l = padRight(l, width)
			}
			t.line(l)
		}
		t.reverse(false).unformat().align(false)
	}
	return t.cut()
}

// charDots: largura de uma letra do bloco em pontos (papel de 80 mm tem 576 pontos, 48 letras normais).
func charDots(b layoutBlock) int {
	dots := 12
	if b.Font == 1 {
		dots = 9 // fonte B
	}
	return dots * sizeFactor(b.Size)
}

// splitLine imprime dois ou três blocos na mesma linha: o primeiro encostado à esquerda, o último à
// direita e o do meio no centro. Cada um com a sua letra; o que não couber é cortado no fim.
func (t *ticket) splitLine(group []layoutBlock, d ticketData) {
	const space = 12 // os espaços entre os blocos saem na letra normal
	total := t.cols * space
	texts := make([][]rune, len(group))
	for i, b := range group {
		texts[i] = []rune(blockText(b, d))
	}
	width := func(i int) int { return len(texts[i]) * charDots(group[i]) }
	used := func() int {
		sum := (len(group) - 1) * space
		for i := range group {
			sum += width(i)
		}
		return sum
	}
	for used() > total {
		longest := 0
		for i := range group {
			if width(i) > width(longest) {
				longest = i
			}
		}
		if len(texts[longest]) == 0 {
			break
		}
		texts[longest] = texts[longest][:len(texts[longest])-1]
	}
	// Onde cada bloco começa, em pontos.
	starts := make([]int, len(group))
	starts[len(group)-1] = total - width(len(group)-1)
	if len(group) == 3 {
		starts[1] = (total - width(1)) / 2
	}
	t.align(false)
	pos := 0
	for i, b := range group {
		if i > 0 {
			gap := max(1, (starts[i]-pos+space-1)/space)
			if i == len(group)-1 {
				gap = max(1, (starts[i]-pos)/space) // o último não pode passar da borda
			}
			t.text(strings.Repeat(" ", gap))
			pos += gap * space
		}
		t.format(b).reverse(b.Invert)
		t.text(string(texts[i]))
		t.reverse(false).unformat()
		pos += width(i)
	}
	t.raw('\n')
}

// format liga fonte, tamanho e estilo do bloco; unformat volta ao normal.
func (t *ticket) format(b layoutBlock) *ticket {
	t.raw(0x1b, 'M', byte(b.Font))
	underline := byte(0)
	if b.Under {
		underline = 1
	}
	return t.raw(0x1b, '-', underline).size(b.Size).bold(b.Bold)
}

func (t *ticket) unformat() *ticket {
	return t.raw(0x1b, 'M', 0).raw(0x1b, '-', 0).size(0).bold(false)
}

// blockWidth: quantas letras cabem na linha com a fonte e o tamanho do bloco.
func (t *ticket) blockWidth(b layoutBlock) int {
	cols := t.cols
	if b.Font == 1 {
		cols = cols * 4 / 3 // fonte B: 64 colunas no papel de 80 mm, 42 no de 58
	}
	return cols / sizeFactor(b.Size)
}

func sizeFactor(size int) int {
	switch size {
	case 2:
		return 2
	case 3:
		return 3
	}
	return 1
}

// itemLine: "2 HAMBÚRGUER", "2x Hambúrguer" ou "HAMBÚRGUER x2", conforme o bloco.
func itemLine(b layoutBlock, it ticketItem) string {
	name := it.Name
	if !b.Lower {
		name = strings.ToUpper(name)
	}
	switch b.Qty {
	case 1:
		return fmt.Sprintf("%dx %s", it.Quantity, name)
	case 2:
		return fmt.Sprintf("%s x%d", name, it.Quantity)
	}
	return fmt.Sprintf("%d %s", it.Quantity, name)
}

func (t *ticket) customItems(b layoutBlock, items []ticketItem) {
	width := t.blockWidth(b)
	t.style = "destaque"
	if b.Size == 0 {
		t.style = "compacto" // detalhes em letra normal
	}
	upper := func(s string) string {
		if b.Lower {
			return s
		}
		return strings.ToUpper(s)
	}
	notes := "OBS:"
	if b.NotesLabel != nil {
		notes = *b.NotesLabel
	}
	for _, it := range items {
		t.format(b)
		for _, l := range wrap(itemLine(b, it), width, "  ") {
			t.line(l)
		}
		t.unformat()
		if b.Desc && it.Description != "" {
			t.detail(it.Description, false)
		}
		if !b.NoOptions && it.Options != "" {
			t.detail("> "+upper(it.Options), false)
		}
		if !b.NoNotes && it.Notes != "" {
			t.detail(strings.TrimSpace(notes+" "+upper(it.Notes)), true)
		}
		if !b.NoSep {
			t.rule()
		}
	}
}

// testPrinterForm testa o que está no formulário, antes de salvar: vai direto, sem passar pela fila.
func (s *Server) testPrinterForm(w http.ResponseWriter, r *http.Request) {
	var p Printer
	if !readJSON(w, r, &p) {
		return
	}
	if p.Name == "" {
		p.Name = "Impressora"
	}
	if msg := p.validate(); msg != "" {
		writeErr(w, http.StatusBadRequest, msg)
		return
	}
	warn, err := s.spool.print(p.ID, printerAddr(p.Address), testTicket(p))
	res := PrintResult{Printer: p.Name, OK: err == nil, Warning: warn}
	if err != nil {
		res.Error = err.Error()
	}
	writeJSON(w, http.StatusOK, res)
}
