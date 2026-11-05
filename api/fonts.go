package main

import (
	"embed"
	"net/http"
	"strings"
	"sync"

	"golang.org/x/image/font"
	"golang.org/x/image/font/opentype"
)

// Fontes do cupom personalizado. A térmica só conhece as duas letras dela (por isso o "grande" da
// impressora só estica a altura); com estas, o Comandix desenha o cupom como imagem e manda pronto.
// Todas de licença livre (SIL OFL), a licença de cada uma acompanha o arquivo em fonts/.
// Vêm do Google Fonts, em TTF estático: regular (400) e negrito (700) quando a família tem.

//go:embed fonts/*.ttf fonts/*.LICENSE.txt
var fontFiles embed.FS

type fontFamily struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Kind    string `json:"kind"` // como aparece na busca: leitura, condensada, monoespaçada, destaque, serifa, manuscrita
	HasBold bool   `json:"has_bold"`
	Note    string `json:"note,omitempty"`
}

// defaultFamily é a fonte de quem não escolheu nenhuma.
const defaultFamily = "roboto"

var fontCatalog = []fontFamily{
	{ID: "roboto", Name: "Roboto", Kind: "leitura", HasBold: true, Note: "padrão, lê bem em qualquer tamanho"},
	{ID: "inter", Name: "Inter", Kind: "leitura", HasBold: true},
	{ID: "open-sans", Name: "Open Sans", Kind: "leitura", HasBold: true},
	{ID: "lato", Name: "Lato", Kind: "leitura", HasBold: true},
	{ID: "montserrat", Name: "Montserrat", Kind: "leitura", HasBold: true, Note: "a mesma da tela do Comandix"},
	{ID: "poppins", Name: "Poppins", Kind: "leitura", HasBold: true},
	{ID: "nunito", Name: "Nunito", Kind: "leitura", HasBold: true, Note: "arredondada"},
	{ID: "rubik", Name: "Rubik", Kind: "leitura", HasBold: true, Note: "arredondada"},
	{ID: "roboto-condensed", Name: "Roboto Condensed", Kind: "condensada", HasBold: true, Note: "cabe mais texto na linha"},
	{ID: "barlow-condensed", Name: "Barlow Condensed", Kind: "condensada", HasBold: true, Note: "cabe mais texto na linha"},
	{ID: "oswald", Name: "Oswald", Kind: "condensada", HasBold: true, Note: "ótima para a mesa em letra grande"},
	{ID: "bebas-neue", Name: "Bebas Neue", Kind: "destaque", Note: "só maiúsculas, para títulos e mesa"},
	{ID: "anton", Name: "Anton", Kind: "destaque", Note: "bem grossa, para a mesa"},
	{ID: "archivo-black", Name: "Archivo Black", Kind: "destaque", Note: "bem grossa"},
	{ID: "roboto-mono", Name: "Roboto Mono", Kind: "monoespaçada", HasBold: true, Note: "letras da mesma largura, como a da impressora"},
	{ID: "space-mono", Name: "Space Mono", Kind: "monoespaçada", HasBold: true},
	{ID: "merriweather", Name: "Merriweather", Kind: "serifa", HasBold: true},
	{ID: "playfair-display", Name: "Playfair Display", Kind: "serifa", HasBold: true, Note: "elegante"},
	{ID: "pacifico", Name: "Pacifico", Kind: "manuscrita", Note: "para recados, não para os itens"},
	{ID: "lobster", Name: "Lobster", Kind: "manuscrita", Note: "para recados, não para os itens"},
	{ID: "permanent-marker", Name: "Permanent Marker", Kind: "manuscrita", Note: "parece caneta"},
}

func findFamily(id string) (fontFamily, bool) {
	for _, f := range fontCatalog {
		if f.ID == id {
			return f, true
		}
	}
	return fontFamily{}, false
}

var fonts = struct {
	sync.Mutex
	parsed map[string]*opentype.Font
	faces  map[faceKey]font.Face
}{parsed: map[string]*opentype.Font{}, faces: map[faceKey]font.Face{}}

type faceKey struct {
	file string
	px   int
}

// fontFile: o arquivo da família no peso pedido; sem negrito próprio, volta o regular (o negrito é desenhado).
func fontFile(family string, bold bool) (file string, realBold bool) {
	f, ok := findFamily(family)
	if !ok {
		f, _ = findFamily(defaultFamily)
	}
	if bold && f.HasBold {
		return f.ID + "-700.ttf", true
	}
	return f.ID + "-400.ttf", false
}

// face devolve a letra pronta para desenhar, com altura de px pontos da impressora (8 pontos = 1 mm).
// As faces ficam guardadas: o mesmo cupom sai muitas vezes por noite.
func face(family string, bold bool, px int) (font.Face, bool) {
	file, realBold := fontFile(family, bold)
	fonts.Lock()
	defer fonts.Unlock()
	key := faceKey{file, px}
	if f, ok := fonts.faces[key]; ok {
		return f, realBold
	}
	parsed := fonts.parsed[file]
	if parsed == nil {
		data, err := fontFiles.ReadFile("fonts/" + file)
		if err == nil {
			parsed, err = opentype.Parse(data)
		}
		if err != nil {
			panic("fonte embutida com defeito: " + file) // os testes abrem todas
		}
		fonts.parsed[file] = parsed
	}
	f, err := opentype.NewFace(parsed, &opentype.FaceOptions{Size: float64(px), DPI: 72, Hinting: font.HintingFull})
	if err != nil {
		panic("fonte embutida com defeito: " + file)
	}
	fonts.faces[key] = f
	return f, realBold
}

// listFonts é o catálogo para o seletor do editor.
func (s *Server) listFonts(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, fontCatalog)
}

// serveFont entrega o arquivo para o editor mostrar a fonte de verdade. Fica sem login: o navegador
// busca fonte (@font-face) sem o token, e são fontes livres.
func (s *Server) serveFont(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("file")
	if strings.ContainsAny(name, "/\\") || !(strings.HasSuffix(name, ".ttf") || strings.HasSuffix(name, ".LICENSE.txt")) {
		http.NotFound(w, r)
		return
	}
	data, err := fontFiles.ReadFile("fonts/" + name)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	if strings.HasSuffix(name, ".ttf") {
		w.Header().Set("Content-Type", "font/ttf")
	} else {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	}
	w.Header().Set("Cache-Control", "public, max-age=86400")
	w.Write(data)
}
