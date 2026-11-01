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
	Bold   bool   `json:"bold"`
	Center bool   `json:"center"`
	Invert bool   `json:"invert"` // faixa preta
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
		width := t.cols / sizeFactor(b.Size)
		t.align(b.Center).size(b.Size).bold(b.Bold).reverse(b.Invert)
		for _, l := range wrap(text, width, "") {
			if b.Invert {
				l = padRight(l, width)
			}
			t.line(l)
		}
		t.reverse(false).bold(false).size(0).align(false)
	}
	return t.cut()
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
	width := t.cols / sizeFactor(b.Size)
	t.style = "destaque"
	if b.Size == 0 {
		t.style = "compacto" // detalhes em letra normal
	}
	for _, it := range items {
		t.size(b.Size).bold(b.Bold)
		for _, l := range wrap(fmt.Sprintf("%d %s", it.Quantity, strings.ToUpper(it.Name)), width, "  ") {
			t.line(l)
		}
		t.bold(false).size(0)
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
