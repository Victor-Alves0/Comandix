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
}

var layoutOnce = []string{"area", "mesa", "data", "garcom", "sequencia", "itens"}
var layoutMany = []string{"linha", "dupla", "espaco", "texto"}

const maxLayoutBlocks = 40

// checkLayout limpa os blocos e diz o que está errado; o cupom sempre precisa dos itens.
func checkLayout(blocks []layoutBlock) string {
	if len(blocks) > maxLayoutBlocks {
		return "o cupom tem blocos demais"
	}
	seen := map[string]bool{}
	for i := range blocks {
		b := &blocks[i]
		if !contains(layoutOnce, b.Type) && !contains(layoutMany, b.Type) {
			return "bloco desconhecido no cupom"
		}
		if contains(layoutOnce, b.Type) && seen[b.Type] {
			return "bloco repetido no cupom"
		}
		seen[b.Type] = true
		b.Size = min(3, max(0, b.Size))
		b.Font = min(1, max(0, b.Font))
		if b.Center && b.Align == 0 {
			b.Align = 1
		}
		b.Center = false
		b.Align = min(2, max(0, b.Align))
		b.Text = cleanText(b.Text, maxName)
	}
	if !seen["itens"] {
		return "o cupom precisa ter os itens"
	}
	return ""
}

func (p *Printer) readLayout(text string) {
	if text != "" {
		json.Unmarshal([]byte(text), &p.Layout)
	}
}

func (p *Printer) layoutText() string {
	if len(p.Layout) == 0 {
		return ""
	}
	out, _ := json.Marshal(p.Layout)
	return string(out)
}

func customTicket(p Printer, area string, table int, orderID int64, waiter string, items []ticketItem) []byte {
	t := newTicket(p.Paper)
	for _, b := range p.Layout {
		text := ""
		switch b.Type {
		case "area":
			text = strings.ToUpper(area)
		case "mesa":
			text = fmt.Sprintf("MESA %02d", table)
		case "data":
			text = time.Now().Format("02/01/2006  15:04")
		case "garcom":
			text = waiter
		case "sequencia":
			text = fmt.Sprintf("Sequência #%d", orderID)
		case "texto":
			text = b.Text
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
		align := b.Align
		if b.Center && align == 0 {
			align = 1
		}
		width := t.blockWidth(b)
		t.raw(0x1b, 'a', byte(align)).format(b).reverse(b.Invert)
		for _, l := range wrap(text, width, "") {
			if b.Invert {
				l = padRight(l, width)
			}
			t.line(l)
		}
		t.reverse(false).unformat().align(false)
	}
	return t.cut()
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

func (t *ticket) customItems(b layoutBlock, items []ticketItem) {
	width := t.blockWidth(b)
	t.style = "destaque"
	if b.Size == 0 {
		t.style = "compacto" // detalhes em letra normal
	}
	for _, it := range items {
		t.format(b)
		for _, l := range wrap(fmt.Sprintf("%d %s", it.Quantity, strings.ToUpper(it.Name)), width, "  ") {
			t.line(l)
		}
		t.unformat()
		if it.Options != "" {
			t.detail("> "+strings.ToUpper(it.Options), false)
		}
		if it.Notes != "" {
			t.detail("OBS: "+strings.ToUpper(it.Notes), true)
		}
		t.rule()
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
