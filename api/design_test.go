package main

import (
	"bytes"
	"encoding/base64"
	"fmt"
	"image"
	"image/png"
	"net/http"
	"strings"
	"testing"
	"time"
)

var sampleData = ticketData{area: "Cozinha", table: 7, orderID: 12, waiter: "Ana", at: time.Date(2026, 11, 4, 21, 5, 0, 0, time.Local)}

func one(blocks ...layoutBlock) designRow {
	return designRow{Cols: []designCol{{Width: 100, Blocks: blocks}}}
}

func design(rows ...designRow) ticketDesign { return ticketDesign{V: 2, Rows: rows} }

// inkBox é o retângulo onde há tinta (o que a impressora vai queimar).
func inkBox(img *ink) image.Rectangle {
	box := image.Rectangle{}
	r := img.Bounds()
	for y := r.Min.Y; y < r.Max.Y; y++ {
		for x := r.Min.X; x < r.Max.X; x++ {
			if img.AlphaAt(x, y).A >= 128 {
				box = box.Union(image.Rect(x, y, x+1, y+1))
			}
		}
	}
	return box
}

func TestEveryFontLoadsWithPortugueseAccents(t *testing.T) {
	for _, f := range fontCatalog {
		for _, bold := range []bool{false, true} {
			fc, _ := face(f.ID, bold, 24)
			for _, r := range "ÁÉÍÓÚÂÊÔÃÕÇáéíóúâêôãõç#º" {
				if _, ok := fc.GlyphAdvance(r); !ok {
					t.Errorf("%s sem a letra %q", f.Name, r)
				}
			}
		}
		if _, err := fontFiles.ReadFile("fonts/" + f.ID + ".LICENSE.txt"); err != nil {
			t.Errorf("%s sem a licença junto", f.Name)
		}
	}
}

func TestCheckDesign(t *testing.T) {
	d := design(
		designRow{Gap: 500, Cols: []designCol{{Width: 30, Blocks: []layoutBlock{{Type: "mesa", Family: "nao-existe", Px: 999, Join: true}}}, {Width: 30, VAlign: 9}}},
		one(layoutBlock{Type: "itens"}),
	)
	if msg := checkDesign(&d); msg != "" {
		t.Fatal(msg)
	}
	row := d.Rows[0]
	eq(t, "larguras somam 100", row.Cols[0].Width+row.Cols[1].Width, 100)
	eq(t, "espaço entre colunas limitado", row.Gap, maxGap)
	eq(t, "alinhamento vertical limitado", row.Cols[1].VAlign, 2)
	b := row.Cols[0].Blocks[0]
	eq(t, "fonte desconhecida vira a padrão", b.Family, defaultFamily)
	eq(t, "letra limitada", b.Px, maxPx)
	eq(t, "quem divide a linha são as colunas", b.Join, false)
	eq(t, "sem tamanho vale o normal", d.Rows[1].Cols[0].Blocks[0].Px, defaultPx)

	for name, c := range map[string]struct {
		d    ticketDesign
		want string
	}{
		"sem itens":        {design(one(layoutBlock{Type: "mesa"})), "itens"},
		"vazio":            {design(), "itens"},
		"colunas demais":   {design(designRow{Cols: make([]designCol, 5)}, one(layoutBlock{Type: "itens"})), "colunas"},
		"bloco estranho":   {design(one(layoutBlock{Type: "script"}, layoutBlock{Type: "itens"})), "desconhecido"},
		"linhas demais":    {design(make([]designRow, maxDesignRows+1)...), "linhas"},
		"linha sem coluna": {design(designRow{}, one(layoutBlock{Type: "itens"})), "colunas"},
	} {
		if msg := checkDesign(&c.d); !strings.Contains(msg, c.want) {
			t.Errorf("%s: %q", name, msg)
		}
	}
}

// O motivo de desenhar o cupom: letra grande cresce por inteiro, não só na altura.
func TestBigLetterGrowsInWidthToo(t *testing.T) {
	size := func(px int) image.Rectangle {
		return inkBox(renderDesign(design(one(layoutBlock{Type: "mesa", Px: px})), 80, sampleData, nil))
	}
	small, big := size(24), size(72)
	if big.Dx() < small.Dx()*5/2 || big.Dy() < small.Dy()*5/2 {
		t.Fatalf("triplicar a letra triplica largura e altura: %v -> %v", small.Size(), big.Size())
	}
}

func TestColumnsSitSideBySide(t *testing.T) {
	cols := designRow{Gap: 8, Cols: []designCol{
		{Width: 50, Blocks: []layoutBlock{{Type: "mesa"}}},
		{Width: 50, Blocks: []layoutBlock{{Type: "garcom", Align: 2}}},
	}}
	img := renderDesign(design(cols), 80, sampleData, nil)
	left := inkBox(img.SubImage(image.Rect(0, 0, 288, img.Bounds().Dy())).(*ink))
	right := inkBox(img.SubImage(image.Rect(288, 0, 576, img.Bounds().Dy())).(*ink))
	if left.Empty() || right.Empty() {
		t.Fatalf("cada coluna tem o seu bloco: %v %v", left, right)
	}
	if right.Max.X < 560 {
		t.Errorf("a da direita encosta na borda: %v", right)
	}
	full := inkBox(renderDesign(design(one(layoutBlock{Type: "mesa"}), one(layoutBlock{Type: "garcom"})), 80, sampleData, nil))
	if img.Bounds().Dy() >= full.Dy() {
		t.Errorf("lado a lado ocupa uma linha só: %d >= %d", img.Bounds().Dy(), full.Dy())
	}

	// Coluna mais baixa no meio: o bloco desce até o meio da mais alta.
	tall := designRow{Cols: []designCol{
		{Width: 70, Blocks: []layoutBlock{{Type: "mesa", Px: 120}}},
		{Width: 30, VAlign: 1, Blocks: []layoutBlock{{Type: "garcom"}}},
	}}
	img = renderDesign(design(tall), 80, sampleData, nil)
	g := inkBox(img.SubImage(image.Rect(420, 0, 576, img.Bounds().Dy())).(*ink))
	if mid := img.Bounds().Dy() / 2; g.Min.Y > mid || g.Max.Y < mid {
		t.Errorf("no meio da linha (%d): %v", mid, g)
	}
}

func TestLongTextWrapsInsideItsColumn(t *testing.T) {
	row := designRow{Cols: []designCol{
		{Width: 40, Blocks: []layoutBlock{{Type: "texto", Text: "um recado bem comprido que não cabe numa linha só da coluna", Px: 28}}},
		{Width: 60},
	}}
	img := renderDesign(design(row), 80, sampleData, nil)
	if box := inkBox(img); box.Max.X > 576*40/100 {
		t.Fatalf("o texto não invade a outra coluna: %v", box)
	}
	if img.Bounds().Dy() < 3*28 {
		t.Errorf("quebrou em várias linhas: altura %d", img.Bounds().Dy())
	}
}

func TestInvertIsBlackBandWithHollowLetters(t *testing.T) {
	img := renderDesign(design(one(layoutBlock{Type: "area", Invert: true, Px: 30})), 80, sampleData, nil)
	box := inkBox(img)
	if box.Dx() < 570 {
		t.Fatalf("faixa preta de ponta a ponta: %v", box)
	}
	blank := 0
	for _, a := range img.Pix {
		if a < 128 {
			blank++
		}
	}
	if blank == 0 {
		t.Error("as letras ficam vazadas na faixa")
	}
}

// decodeRaster lê de volta as faixas GS v 0: largura em bytes e altura total.
func decodeRaster(t *testing.T, out []byte) (rowBytes, height int) {
	t.Helper()
	for i := 0; i+8 <= len(out); {
		if out[i] == 0x1d && out[i+1] == 'v' && out[i+2] == '0' {
			w := int(out[i+4]) | int(out[i+5])<<8
			h := int(out[i+6]) | int(out[i+7])<<8
			if rowBytes != 0 && w != rowBytes {
				t.Fatalf("faixas com larguras diferentes: %d e %d", rowBytes, w)
			}
			rowBytes, height = w, height+h
			i += 8 + w*h
			continue
		}
		i++
	}
	return
}

func TestDesignedTicketGoesAsImage(t *testing.T) {
	for paper, bytesPerRow := range map[int]int{80: 72, 58: 48} {
		d := design(one(layoutBlock{Type: "mesa", Px: 80}), one(layoutBlock{Type: "itens", Px: 30}))
		p := Printer{Paper: paper, Style: "personalizado", Design: &d}
		out := orderTicket(p, "Bar", 7, 1, "Ana", []ticketItem{{Quantity: 2, Name: "Chopp"}})
		w, h := decodeRaster(t, out)
		eq(t, fmt.Sprintf("papel %d: largura em bytes", paper), w, bytesPerRow)
		img := renderDesign(d, paper, ticketData{area: "Bar", table: 7, orderID: 1, waiter: "Ana", at: time.Now()}, []ticketItem{{Quantity: 2, Name: "Chopp"}})
		eq(t, fmt.Sprintf("papel %d: altura", paper), h, img.Bounds().Dy())
		if !bytes.HasSuffix(out, []byte{0x1d, 'V', 66, 0}) {
			t.Errorf("papel %d: corta no fim", paper)
		}
	}
}

// Quem já tem o cupom personalizado antigo continua imprimindo do mesmo jeito, até salvar no editor novo.
func TestOldLayoutStillPrintsAsText(t *testing.T) {
	p := Printer{Paper: 80, Style: "personalizado", Layout: []layoutBlock{{Type: "mesa"}, {Type: "itens"}}}
	p.readLayout(p.layoutText())
	if p.Design != nil {
		t.Fatal("o antigo não vira desenhado sozinho")
	}
	out := orderTicket(p, "Bar", 7, 1, "Ana", []ticketItem{{Quantity: 1, Name: "Chopp"}})
	if w, _ := decodeRaster(t, out); w != 0 {
		t.Fatal("o antigo sai em texto, sem imagem")
	}
	if !strings.Contains(string(out), "CHOPP") {
		t.Error("com os itens em texto")
	}

	d := design(one(layoutBlock{Type: "itens", Family: "oswald", Px: 40}))
	saved := Printer{Design: &d}
	var back Printer
	back.readLayout(saved.layoutText())
	if back.Design == nil || back.Design.Rows[0].Cols[0].Blocks[0].Family != "oswald" || len(back.Layout) != 0 {
		t.Fatalf("o desenhado volta igual do banco: %+v", back)
	}
}

func TestDesignedPrinterAPI(t *testing.T) {
	a := newApp(t)
	pr := startPrinter(t)
	d := line{"v": 2, "rows": []line{
		{"cols": []line{{"width": 60, "blocks": []line{{"type": "mesa", "family": "anton", "px": 90}}}, {"width": 40, "valign": 1, "blocks": []line{{"type": "garcom", "align": 2}}}}},
		{"cols": []line{{"width": 100, "blocks": []line{{"type": "itens", "family": "montserrat", "px": 32, "bold": true}}}}},
	}}
	var p Printer
	a.want(http.StatusCreated, "POST", "/api/printers", a.admin, line{"name": "Cozinha", "address": pr.addr, "style": "personalizado", "design": d, "print_orders": true}, &p)
	var list []Printer
	a.ok("GET", "/api/printers", a.admin, nil, &list)
	if list[0].Design == nil || list[0].Design.Rows[0].Cols[0].Blocks[0].Family != "anton" {
		t.Fatalf("salvou o desenhado: %+v", list[0])
	}
	a.ok("POST", fmt.Sprintf("/api/printers/%d/test", p.ID), a.admin, nil, nil)
	if w, h := decodeRaster(t, []byte(pr.next(t))); w != 72 || h == 0 {
		t.Fatalf("o teste sai como imagem: %d x %d", w, h)
	}

	var prev struct {
		Image  string `json:"image"`
		Width  int    `json:"width"`
		Height int    `json:"height"`
	}
	a.ok("POST", "/api/printers/preview", a.admin, line{"paper": 58, "design": d}, &prev)
	eq(t, "prévia na largura do papel", prev.Width, 384)
	raw, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(prev.Image, "data:image/png;base64,"))
	if err != nil {
		t.Fatal(err)
	}
	img, err := png.Decode(bytes.NewReader(raw))
	if err != nil || img.Bounds().Dy() != prev.Height {
		t.Fatalf("prévia é um PNG do cupom: %v", err)
	}
	a.fails(http.StatusBadRequest, "itens", "POST", "/api/printers/preview", a.admin, line{"paper": 80, "design": line{"rows": []line{{"cols": []line{{"width": 100}}}}}})
	a.fails(http.StatusForbidden, "", "POST", "/api/printers/preview", a.waiter(), line{"paper": 80, "design": d})

	var cat []fontFamily
	a.ok("GET", "/api/fonts", a.admin, nil, &cat)
	eq(t, "catálogo de fontes", len(cat), len(fontCatalog))
	// O navegador busca a fonte sem login; só as fontes, nada além da pasta.
	code, body := a.do("GET", "/api/fonts/oswald-700.ttf", "", nil)
	eq(t, "fonte sem login", code, http.StatusOK)
	if len(body) < 1000 {
		t.Error("veio o arquivo da fonte")
	}
	for _, bad := range []string{"..%2Fdesign.go", "oswald-700.go", "nada.ttf"} {
		if code, _ := a.do("GET", "/api/fonts/"+bad, "", nil); code != http.StatusNotFound {
			t.Errorf("%s: %d", bad, code)
		}
	}
}
