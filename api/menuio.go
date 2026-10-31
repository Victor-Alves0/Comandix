package main

import (
	"database/sql"
	"net/http"
	"strings"
	"time"
)

// Cardápio em arquivo: exporta categorias e produtos (com complementos) para levar a outro computador
// e importa de volta. Impressoras ficam de fora: cada lugar tem as suas.

type menuFile struct {
	Format     string        `json:"format"` // "comandix-cardapio"
	Version    int           `json:"version"`
	Exported   string        `json:"exported,omitempty"`
	Categories []string      `json:"categories"` // na ordem das abas
	Products   []menuProduct `json:"products"`
}

type menuProduct struct {
	Name        string        `json:"name"`
	Description string        `json:"description,omitempty"`
	Category    string        `json:"category"`
	PriceCents  int64         `json:"price_cents"`
	Kitchen     bool          `json:"kitchen"`
	Areas       []string      `json:"areas,omitempty"` // locais de produção, pelo nome
	Area        string        `json:"area,omitempty"`  // arquivos antigos: um local só
	Active      bool          `json:"active"`
	Groups      []OptionGroup `json:"groups,omitempty"`
	NoteChips   []string      `json:"note_chips,omitempty"`
}

const menuFormat = "comandix-cardapio"

func (s *Server) exportMenu(w http.ResponseWriter, r *http.Request) {
	out := menuFile{Format: menuFormat, Version: 1, Exported: time.Now().Format(time.RFC3339), Categories: []string{}, Products: []menuProduct{}}
	rows, err := s.rdb.Query(`SELECT name FROM categories ORDER BY position, name`)
	if err != nil {
		serverErr(w, err)
		return
	}
	for rows.Next() {
		var c string
		rows.Scan(&c)
		out.Categories = append(out.Categories, c)
	}
	rows.Close()
	groups, err := loadGroups(s.db, 0)
	if err != nil {
		serverErr(w, err)
		return
	}
	_, areaNames := s.productAreaLinks()
	rows, err = s.rdb.Query(`SELECT id, name, description, category, price_cents, kitchen, active, note_chips FROM products WHERE deleted = 0
		ORDER BY COALESCE((SELECT position FROM categories c WHERE c.name = products.category), 1e9), category, name`)
	if err != nil {
		serverErr(w, err)
		return
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		var p menuProduct
		var chips string
		rows.Scan(&id, &p.Name, &p.Description, &p.Category, &p.PriceCents, &p.Kitchen, &p.Active, &chips)
		p.Areas = areaNames[id]
		p.NoteChips = parseChips(chips)
		p.Groups = groups[id]
		for gi := range p.Groups { // ids são deste banco; no outro computador viram novos
			p.Groups[gi].ID = 0
			for oi := range p.Groups[gi].Options {
				p.Groups[gi].Options[oi].ID = 0
			}
		}
		out.Products = append(out.Products, p)
	}
	writeJSON(w, http.StatusOK, out)
}

// importMenu cria os produtos do arquivo e atualiza os que já existem com o mesmo nome.
// Com ?substituir=1, os produtos que não estão no arquivo saem do cardápio (o histórico continua).
func (s *Server) importMenu(w http.ResponseWriter, r *http.Request) {
	var in menuFile
	if !readJSON(w, r, &in) {
		return
	}
	if in.Format != menuFormat || in.Version != 1 {
		writeErr(w, http.StatusBadRequest, "esse arquivo não é um cardápio do Comandix")
		return
	}
	if len(in.Products) == 0 || len(in.Products) > 2000 || len(in.Categories) > 200 {
		writeErr(w, http.StatusBadRequest, "o arquivo precisa ter de 1 a 2000 produtos")
		return
	}
	products := make([]Product, len(in.Products))
	for i, mp := range in.Products {
		p := Product{Name: mp.Name, Description: mp.Description, Category: mp.Category, PriceCents: mp.PriceCents, Kitchen: mp.Kitchen, Active: mp.Active, Groups: mp.Groups, NoteChips: mp.NoteChips}
		if p.Groups == nil {
			p.Groups = []OptionGroup{}
		}
		for _, name := range append(mp.Areas, mp.Area) {
			if name = cleanText(name, 40); name != "" {
				p.AreaNames = append(p.AreaNames, name)
			}
		}
		if msg := p.validate(); msg != "" {
			writeErr(w, http.StatusBadRequest, "produto "+mp.Name+": "+msg)
			return
		}
		products[i] = p
	}
	replace := r.URL.Query().Get("substituir") == "1"

	tx, err := s.db.Begin()
	if err != nil {
		serverErr(w, err)
		return
	}
	defer tx.Rollback()

	// Categorias na ordem do arquivo, à frente das que já existiam.
	order := []string{}
	for _, c := range in.Categories {
		if c = cleanText(c, 40); c != "" && !containsFold(order, c) {
			order = append(order, c)
		}
	}
	for _, p := range products {
		if !containsFold(order, p.Category) {
			order = append(order, p.Category)
		}
	}
	tx.Exec(`UPDATE categories SET position = position + ?`, len(order))
	for i, c := range order {
		tx.Exec(`INSERT INTO categories (name, position) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET position = excluded.position`, c, i)
	}

	created, updated := 0, 0
	keep := []any{}
	for _, p := range products {
		var id int64
		err := tx.QueryRow(`SELECT id FROM products WHERE name = ? COLLATE NOCASE AND deleted = 0 ORDER BY id LIMIT 1`, p.Name).Scan(&id)
		if err == nil {
			if _, err := tx.Exec(`UPDATE products SET description = ?, category = ?, price_cents = ?, kitchen = ?, active = ? WHERE id = ?`,
				p.Description, p.Category, p.PriceCents, p.Kitchen, p.Active, id); err != nil {
				serverErr(w, err)
				return
			}
			updated++
		} else {
			res, err := tx.Exec(`INSERT INTO products (name, description, category, price_cents, kitchen, active) VALUES (?, ?, ?, ?, ?, ?)`,
				p.Name, p.Description, p.Category, p.PriceCents, p.Kitchen, p.Active)
			if err != nil {
				serverErr(w, err)
				return
			}
			id, _ = res.LastInsertId()
			created++
		}
		if err := importAreas(tx, id, p); err != nil {
			serverErr(w, err)
			return
		}
		saveGroups(tx, id, p.Groups)
		saveNoteChips(tx, id, p.NoteChips)
		keep = append(keep, id)
	}

	removed := 0
	if replace {
		rows, err := tx.Query(`SELECT id FROM products WHERE deleted = 0 AND id NOT IN (`+marks(len(keep))+`)`, keep...)
		if err != nil {
			serverErr(w, err)
			return
		}
		var gone []int64
		for rows.Next() {
			var id int64
			rows.Scan(&id)
			gone = append(gone, id)
		}
		rows.Close()
		for _, id := range gone {
			// Nunca vendido: apaga de vez. Já vendido: some do cardápio, mas o histórico mantém o nome.
			tx.Exec(`DELETE FROM product_printers WHERE product_id = ?`, id)
			if _, err := tx.Exec(`DELETE FROM products WHERE id = ?`, id); isForeignKey(err) {
				tx.Exec(`UPDATE products SET deleted = 1, active = 0 WHERE id = ?`, id)
			}
			removed++
		}
		tx.Exec(`DELETE FROM categories WHERE name NOT IN (SELECT category FROM products WHERE deleted = 0)`)
	}
	if err := tx.Commit(); err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]int{"created": created, "updated": updated, "removed": removed})
}

func containsFold(list []string, v string) bool {
	for _, x := range list {
		if strings.EqualFold(x, v) {
			return true
		}
	}
	return false
}

// importAreas: os locais do arquivo (criados se não existirem). Sem eles, vale o "kitchen" do arquivo:
// fica como está, ou vai para a primeira área se o produto ainda não tiver nenhuma.
func importAreas(tx *sql.Tx, id int64, p Product) error {
	if len(p.AreaNames) > 0 {
		tx.Exec(`DELETE FROM product_areas WHERE product_id = ?`, id)
		for _, name := range p.AreaNames {
			if _, err := tx.Exec(`INSERT OR IGNORE INTO production_areas (name, position) SELECT ?, COALESCE(MAX(position), 0) + 1 FROM production_areas`, name); err != nil {
				return err
			}
			if _, err := tx.Exec(`INSERT OR IGNORE INTO product_areas (product_id, area_id) SELECT ?, id FROM production_areas WHERE name = ?`, id, name); err != nil {
				return err
			}
		}
	} else if !p.Kitchen {
		tx.Exec(`DELETE FROM product_areas WHERE product_id = ?`, id)
	} else {
		var n int
		tx.QueryRow(`SELECT COUNT(*) FROM product_areas WHERE product_id = ?`, id).Scan(&n)
		if n == 0 {
			if _, err := tx.Exec(`INSERT INTO product_areas (product_id, area_id) SELECT ?, id FROM production_areas ORDER BY position, id LIMIT 1`, id); err != nil {
				return err
			}
		}
	}
	_, err := tx.Exec(`UPDATE products SET kitchen = id IN (SELECT product_id FROM product_areas) WHERE id = ?`, id)
	return err
}
