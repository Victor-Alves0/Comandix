package main

import (
	"bytes"
	"encoding/base64"
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"net/http"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"golang.org/x/image/font"
	"golang.org/x/image/math/fixed"
)

// Cupom desenhado: o gerente monta como no Elementor, em linhas divididas em colunas (larguras em %),
// e põe os blocos em qualquer coluna. Cada bloco escolhe a fonte e a altura da letra.
// O Comandix desenha tudo numa imagem do tamanho do papel e manda pronta (ESC/POS GS v 0): assim a
// letra grande cresce por inteiro, e não só na altura como nas letras da impressora.

type ticketDesign struct {
	V    int         `json:"v"` // 2
	Rows []designRow `json:"rows"`
}

type designRow struct {
	Cols []designCol `json:"cols"`
	Gap  int         `json:"gap"` // pontos entre as colunas
}

type designCol struct {
	Width  int           `json:"width"`  // % da linha; as colunas somam 100
	VAlign int           `json:"valign"` // 0 em cima, 1 no meio, 2 embaixo
	Blocks []layoutBlock `json:"blocks"`
}

const (
	maxDesignRows   = 40
	maxDesignCols   = 4
	maxDesignBlocks = 80
	minColWidth     = 10 // %
	minPx, maxPx    = 14, 200
	defaultPx       = 24 // a altura da letra normal da impressora
	maxGap          = 48
	maxSpace        = 200
)

// checkDesign arruma o que veio da tela e diz o que está errado; o cupom precisa dos itens.
func checkDesign(d *ticketDesign) string {
	d.V = 2
	if len(d.Rows) == 0 {
		return "o cupom precisa ter os itens"
	}
	if len(d.Rows) > maxDesignRows {
		return "o cupom tem linhas demais"
	}
	total, items := 0, false
	for r := range d.Rows {
		row := &d.Rows[r]
		if len(row.Cols) == 0 || len(row.Cols) > maxDesignCols {
			return "cada linha tem de 1 a 4 colunas"
		}
		row.Gap = min(maxGap, max(0, row.Gap))
		sum := 0
		for c := range row.Cols {
			col := &row.Cols[c]
			col.Width = max(minColWidth, col.Width)
			col.VAlign = min(2, max(0, col.VAlign))
			sum += col.Width
			for i := range col.Blocks {
				b := &col.Blocks[i]
				if !contains(layoutTypes, b.Type) {
					return "bloco desconhecido no cupom"
				}
				items = items || b.Type == "itens"
				b.clean()
				b.Join = false // no desenhado, quem divide a linha são as colunas
				if _, ok := findFamily(b.Family); !ok {
					b.Family = defaultFamily
				}
				if b.Px == 0 {
					b.Px = defaultPx
				}
				limit := maxPx
				if b.Type == "espaco" {
					limit = maxSpace
				}
				b.Px = min(limit, max(minPx, b.Px))
				total++
			}
		}
		// Larguras sempre somando 100: a diferença fica na última coluna.
		if sum != 100 {
			acc := 0
			for c := range row.Cols {
				row.Cols[c].Width = max(minColWidth, row.Cols[c].Width*100/sum)
				acc += row.Cols[c].Width
			}
			row.Cols[len(row.Cols)-1].Width += 100 - acc
			if row.Cols[len(row.Cols)-1].Width < minColWidth {
				return "coluna estreita demais"
			}
		}
	}
	if total > maxDesignBlocks {
		return "o cupom tem blocos demais"
	}
	if !items {
		return "o cupom precisa ter os itens"
	}
	return ""
}

// paperDots: largura que a cabeça da térmica imprime (8 pontos por mm): 72 mm no papel de 80, 48 no de 58.
func paperDots(paper int) int {
	if paper == 58 {
		return 384
	}
	return 576
}

// ---- Desenho ----

// ink é a imagem do cupom: 0 é papel, 255 é tinta (com meio-tom nas bordas das letras, até virar 1 bit).
type ink = image.Alpha

func newInk(w, h int) *ink { return image.NewAlpha(image.Rect(0, 0, w, max(0, h))) }

// renderMu: as letras (font.Face) guardam rascunho por dentro e não podem desenhar dois cupons de uma vez.
// Um cupom leva poucos milissegundos, então um de cada vez não atrasa ninguém.
var renderMu sync.Mutex

// renderDesign desenha o cupom inteiro na largura do papel.
func renderDesign(d ticketDesign, paper int, data ticketData, items []ticketItem) *ink {
	renderMu.Lock()
	defer renderMu.Unlock()
	width := paperDots(paper)
	var parts []*ink
	for _, row := range d.Rows {
		parts = append(parts, renderRow(row, width, data, items))
	}
	return stack(parts, width, 0)
}

// renderRow põe as colunas lado a lado; a linha tem a altura da coluna mais alta.
func renderRow(row designRow, width int, data ticketData, items []ticketItem) *ink {
	n := len(row.Cols)
	free := width - row.Gap*(n-1)
	cols := make([]*ink, n)
	widths := make([]int, n)
	used, height := 0, 0
	for i, c := range row.Cols {
		widths[i] = free * c.Width / 100
		if i == n-1 {
			widths[i] = free - used // o arredondamento fica na última
		}
		used += widths[i]
		var blocks []*ink
		for _, b := range c.Blocks {
			blocks = append(blocks, renderBlock(b, widths[i], data, items))
		}
		cols[i] = stack(blocks, widths[i], 4)
		height = max(height, cols[i].Bounds().Dy())
	}
	out := newInk(width, height)
	x := 0
	for i, c := range row.Cols {
		y := 0
		switch c.VAlign {
		case 1:
			y = (height - cols[i].Bounds().Dy()) / 2
		case 2:
			y = height - cols[i].Bounds().Dy()
		}
		draw.Draw(out, cols[i].Bounds().Add(image.Pt(x, y)), cols[i], image.Point{}, draw.Src)
		x += widths[i] + row.Gap
	}
	return out
}

// stack empilha as partes, com gap pontos entre elas.
func stack(parts []*ink, width, gap int) *ink {
	h := 0
	for i, p := range parts {
		if i > 0 {
			h += gap
		}
		h += p.Bounds().Dy()
	}
	out := newInk(width, h)
	y := 0
	for i, p := range parts {
		if i > 0 {
			y += gap
		}
		draw.Draw(out, p.Bounds().Add(image.Pt(0, y)), p, image.Point{}, draw.Src)
		y += p.Bounds().Dy()
	}
	return out
}

func renderBlock(b layoutBlock, width int, data ticketData, items []ticketItem) *ink {
	if b.Px <= 0 {
		b.Px = defaultPx // gravado sem passar pelo checkDesign
	}
	switch b.Type {
	case "linha":
		img := newInk(width, 14)
		for x := 0; x < width; x++ {
			if x%12 < 7 { // tracejada, como a de traços do cupom de texto
				img.SetAlpha(x, 6, color.Alpha{255})
				img.SetAlpha(x, 7, color.Alpha{255})
			}
		}
		return img
	case "dupla":
		img := newInk(width, 18)
		paint(img, image.Rect(0, 5, width, 7))
		paint(img, image.Rect(0, 11, width, 13))
		return img
	case "espaco":
		return newInk(width, b.Px)
	case "itens":
		return renderItems(b, width, items)
	}
	return renderText(b, blockText(b, data), width, b.Bold)
}

func paint(img *ink, r image.Rectangle) {
	draw.Draw(img, r.Intersect(img.Bounds()), image.Opaque, image.Point{}, draw.Src)
}

// renderText quebra o texto na largura e desenha linha por linha, no alinhamento do bloco.
// Faixa preta: fundo preto e a letra vazada.
func renderText(b layoutBlock, text string, width int, bold bool) *ink {
	f, realBold := face(b.Family, bold, b.Px)
	pad := 0
	if b.Invert {
		pad = max(6, b.Px/4)
	}
	m := f.Metrics()
	ascent, lineH := m.Ascent.Ceil(), (m.Ascent+m.Descent).Ceil()+max(2, b.Px/8)
	extra := 0 // negrito desenhado: a letra engorda alguns pontos para a direita
	if bold && !realBold {
		extra = max(1, b.Px/22)
	}
	lines := wrapPx(f, text, width-2*pad-extra)
	if len(lines) == 0 {
		lines = []string{""}
	}
	img := newInk(width, len(lines)*lineH+pad)
	if b.Invert {
		paint(img, img.Bounds())
	}
	letters := newInk(width, img.Bounds().Dy())
	dr := font.Drawer{Dst: letters, Src: image.Opaque, Face: f}
	for i, l := range lines {
		w := font.MeasureString(f, l).Ceil() + extra
		x := pad
		switch b.Align {
		case 1:
			x = (width - w) / 2
		case 2:
			x = width - pad - w
		}
		base := pad/2 + i*lineH + ascent + max(1, b.Px/16)
		for dx := 0; dx <= extra; dx++ {
			dr.Dot = fixed.P(x+dx, base)
			dr.DrawString(l)
		}
		if b.Under {
			thick := max(2, b.Px/14)
			paint(letters, image.Rect(x, base+max(2, b.Px/10), x+w, base+max(2, b.Px/10)+thick))
		}
	}
	// Junta as letras ao fundo: no papel, tinta; na faixa preta, buraco.
	for i := range img.Pix {
		a := letters.Pix[i]
		if b.Invert {
			img.Pix[i] = 255 - a
		} else {
			img.Pix[i] = a
		}
	}
	return img
}

// wrapPx quebra nas palavras pela largura medida na fonte; palavra maior que a linha é cortada nas letras.
func wrapPx(f font.Face, s string, width int) []string {
	width = max(1, width)
	fits := func(t string) bool { return font.MeasureString(f, t).Ceil() <= width }
	var lines []string
	cur := ""
	for _, w := range strings.Fields(s) {
		next := w
		if cur != "" {
			next = cur + " " + w
		}
		if fits(next) {
			cur = next
			continue
		}
		if cur != "" {
			lines = append(lines, cur)
		}
		cur = w
		for !fits(cur) && utf8.RuneCountInString(cur) > 1 {
			cut := []rune(cur)
			n := len(cut) - 1
			for n > 1 && !fits(string(cut[:n])) {
				n--
			}
			lines = append(lines, string(cut[:n]))
			cur = string(cut[n:])
		}
	}
	if cur != "" {
		lines = append(lines, cur)
	}
	return lines
}

// renderItems: cada item na fonte do bloco; complementos, descrição e observação um pouco menores
// e recuados, e a linha tracejada entre os itens.
func renderItems(b layoutBlock, width int, items []ticketItem) *ink {
	small := b
	small.Px = max(minPx, min(b.Px, max(20, b.Px*3/4)))
	small.Align, small.Under, small.Invert = 0, false, false
	indent := max(12, small.Px/2)
	detail := func(text string, bold bool) *ink {
		in := renderText(small, text, width-indent, bold)
		out := newInk(width, in.Bounds().Dy())
		draw.Draw(out, in.Bounds().Add(image.Pt(indent, 0)), in, image.Point{}, draw.Src)
		return out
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
	var parts []*ink
	for _, it := range items {
		parts = append(parts, renderText(b, itemLine(b, it), width, b.Bold))
		if b.Desc && it.Description != "" {
			parts = append(parts, detail(it.Description, false))
		}
		if !b.NoOptions && it.Options != "" {
			parts = append(parts, detail("> "+upper(it.Options), false))
		}
		if !b.NoNotes && it.Notes != "" {
			parts = append(parts, detail(strings.TrimSpace(notes+" "+upper(it.Notes)), true))
		}
		if !b.NoSep {
			parts = append(parts, renderBlock(layoutBlock{Type: "linha"}, width, ticketData{}, nil))
		}
	}
	return stack(parts, width, 2)
}

// ---- Envio ----

// rasterBand: a imagem vai em faixas, que algumas térmicas não aceitam imagem alta de uma vez.
const rasterBand = 128

// image manda a imagem em 1 bit (GS v 0): meio-tom acima da metade vira tinta.
func (t *ticket) image(img *ink) *ticket {
	w, h := img.Bounds().Dx(), img.Bounds().Dy()
	rowBytes := (w + 7) / 8
	t.align(false)
	for top := 0; top < h; top += rasterBand {
		n := min(rasterBand, h-top)
		t.raw(0x1d, 'v', '0', 0, byte(rowBytes), byte(rowBytes>>8), byte(n), byte(n>>8))
		line := make([]byte, rowBytes)
		for y := top; y < top+n; y++ {
			clear(line)
			for x := 0; x < w; x++ {
				if img.Pix[y*img.Stride+x] >= 128 {
					line[x/8] |= 0x80 >> (x % 8)
				}
			}
			t.buf.Write(line)
		}
	}
	return t
}

// previewPNG é exatamente o que vai para o papel (já em 1 bit), para a prévia não enganar.
func previewPNG(img *ink) []byte {
	b := img.Bounds()
	out := image.NewGray(b)
	for i, a := range img.Pix {
		if a >= 128 {
			out.Pix[i] = 0
		} else {
			out.Pix[i] = 255
		}
	}
	var buf bytes.Buffer
	png.Encode(&buf, out)
	return buf.Bytes()
}

// sampleItems são os itens de exemplo da prévia e do teste.
var sampleItems = []ticketItem{
	{Quantity: 2, Name: "Hambúrguer da Casa", Notes: "sem cebola", Description: "180g, queijo, salada e fritas"},
	{Quantity: 1, Name: "Suco", Options: "Morango, Leite condensado", Description: "500ml"},
}

// previewDesign desenha o cupom do formulário com dados de exemplo, sem imprimir nada.
func (s *Server) previewDesign(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Paper  int           `json:"paper"`
		Design *ticketDesign `json:"design"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	if in.Design == nil {
		writeErr(w, http.StatusBadRequest, "monte o cupom primeiro")
		return
	}
	if msg := checkDesign(in.Design); msg != "" {
		writeErr(w, http.StatusBadRequest, msg)
		return
	}
	img := renderDesign(*in.Design, in.Paper, ticketData{area: "COZINHA", table: 7, orderID: 12, waiter: "Ana", at: time.Now()}, sampleItems)
	writeJSON(w, http.StatusOK, map[string]any{
		"image":  "data:image/png;base64," + base64.StdEncoding.EncodeToString(previewPNG(img)),
		"width":  img.Bounds().Dx(),
		"height": img.Bounds().Dy(),
	})
}
