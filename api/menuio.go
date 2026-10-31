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
	Area        string        `json:"area,omitempty"` // área de produção, pelo nome
	Active      bool          `json:"active"`
	Groups      []OptionGroup `json:"groups,omitempty"`
	NoteChips   []string      `json:"note_chips,omitempty"`
}

const menuFormat = "comandix-cardapio"

func (s *Server) exportMenu(w http.ResponseWriter, r *http.Request) {
	out := menuFile{Format: menuFormat, Version: 1, Exported: time.Now().Format(time.RFC3339), Categories: []string{}, Products: []menuProduct{}}
	rows, err := s.db.Query(`SELECT name FROM categories ORDER BY position, name`)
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
	rows, err = s.db.Query(`SELECT id, name, description, category, price_cents, kitchen, COALESCE((SELECT a.name FROM production_areas a WHERE a.id = products.area_id), ''), active, note_chips FROM products WHERE deleted = 0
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
		rows.Scan(&id, &p.Name, &p.Description, &p.Category, &p.PriceCents, &p.Kitchen, &p.Area, &p.Active, &chips)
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
		p := Product{Name: mp.Name, Description: mp.Description, Category: mp.Category, PriceCents: mp.PriceCents, Kitchen: mp.Kitchen, AreaName: cleanText(mp.Area, 40), Active: mp.Active, Groups: mp.Groups, NoteChips: mp.NoteChips}
		if p.Groups == nil {
			p.Groups = []OptionGroup{}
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
		var id, area int64
		err := tx.QueryRow(`SELECT id, area_id FROM products WHERE name = ? COLLATE NOCASE AND deleted = 0 ORDER BY id LIMIT 1`, p.Name).Scan(&id, &area)
		exists := err == nil
		if area, err = importArea(tx, p, area); err != nil {
			serverErr(w, err)
			return
		}
		if exists {
			if _, err := tx.Exec(`UPDATE products SET description = ?, category = ?, price_cents = ?, kitchen = ?, area_id = ?, active = ? WHERE id = ?`,
				p.Description, p.Category, p.PriceCents, p.Kitchen, area, p.Active, id); err != nil {
				serverErr(w, err)
				return
			}
			updated++
		} else {
			res, err := tx.Exec(`INSERT INTO products (name, description, category, price_cents, kitchen, area_id, active) VALUES (?, ?, ?, ?, ?, ?, ?)`,
				p.Name, p.Description, p.Category, p.PriceCents, p.Kitchen, area, p.Active)
			if err != nil {
				serverErr(w, err)
				return
			}
			id, _ = res.LastInsertId()
			created++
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

// importArea: a área do arquivo (criada se não existir); sem ela, fica a atual do produto ou a primeira.
func importArea(tx *sql.Tx, p Product, current int64) (int64, error) {
	if !p.Kitchen {
		return 0, nil
	}
	if p.AreaName != "" {
		if _, err := tx.Exec(`INSERT OR IGNORE INTO production_areas (name, position) SELECT ?, COALESCE(MAX(position), 0) + 1 FROM production_areas`, p.AreaName); err != nil {
			return 0, err
		}
		var id int64
		err := tx.QueryRow(`SELECT id FROM production_areas WHERE name = ?`, p.AreaName).Scan(&id)
		return id, err
	}
	if current > 0 {
		return current, nil
	}
	var id int64
	err := tx.QueryRow(`SELECT id FROM production_areas ORDER BY position, id LIMIT 1`).Scan(&id)
	return id, err
}
