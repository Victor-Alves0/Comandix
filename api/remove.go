package main

import (
	"net/http"
	"strings"
)

// Exclusão de cadastros. Se o registro nunca foi usado, apaga de vez; se já aparece em vendas,
// pedidos ou impressões (chave estrangeira), fica marcado como excluído: some das listas e do
// cardápio, mas o histórico continua mostrando o nome.

func isForeignKey(err error) bool { return err != nil && strings.Contains(err.Error(), "FOREIGN KEY") }

// remove responde 200 com {"archived": true} quando só deu para esconder.
func (s *Server) remove(w http.ResponseWriter, table string, id int64, extraSoft string) {
	res, err := s.db.Exec(`DELETE FROM `+table+` WHERE id = ?`, id)
	if err == nil {
		if n, _ := res.RowsAffected(); n == 0 {
			writeErr(w, http.StatusNotFound, "não encontrado")
			return
		}
		writeJSON(w, http.StatusOK, map[string]bool{"archived": false})
		return
	}
	if !isForeignKey(err) {
		serverErr(w, err)
		return
	}
	if _, err := s.db.Exec(`UPDATE `+table+` SET deleted = 1, active = 0`+extraSoft+` WHERE id = ?`, id); err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"archived": true})
}

func (s *Server) deleteEmployee(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	if id == userFrom(r).ID {
		writeErr(w, http.StatusBadRequest, "você não pode excluir a si mesmo")
		return
	}
	var role string
	s.db.QueryRow(`SELECT role FROM employees WHERE id = ?`, id).Scan(&role)
	var admins int
	s.db.QueryRow(`SELECT COUNT(*) FROM employees WHERE role = 'admin' AND active = 1 AND deleted = 0 AND id != ?`, id).Scan(&admins)
	if role == "admin" && admins == 0 {
		writeErr(w, http.StatusBadRequest, "precisa ficar pelo menos um gerente ativo")
		return
	}
	s.endSessions(id)
	// Excluído mas com histórico: libera o usuário para ser usado de novo.
	s.remove(w, "employees", id, ", username = username || '#excluido-' || id")
}

func (s *Server) deleteProduct(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	s.db.Exec(`DELETE FROM product_printers WHERE product_id = ?`, id)
	s.remove(w, "products", id, "")
}

func (s *Server) deletePaymentMethod(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	var left int
	s.db.QueryRow(`SELECT COUNT(*) FROM payment_methods WHERE active = 1 AND deleted = 0 AND id != ?`, id).Scan(&left)
	if left == 0 {
		writeErr(w, http.StatusBadRequest, "precisa ficar pelo menos uma forma de pagamento ativa")
		return
	}
	s.remove(w, "payment_methods", id, "")
}

func (s *Server) deletePrinter(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	// O que estava esperando nessa impressora não vai mais sair.
	s.db.Exec(`UPDATE print_jobs SET status = 'descartado', error = 'impressora excluída' WHERE printer_id = ? AND status = 'fila'`, id)
	s.db.Exec(`DELETE FROM product_printers WHERE printer_id = ?`, id)
	s.remove(w, "printers", id, "")
}

// ---- Categorias ----

type Category struct {
	ID       int64  `json:"id"`
	Name     string `json:"name"`
	Position int    `json:"position"`
	Products int    `json:"products"`
}

func (s *Server) ensureCategory(name string) {
	s.db.Exec(`INSERT OR IGNORE INTO categories (name, position) VALUES (?, (SELECT COALESCE(MAX(position), 0) + 1 FROM categories))`, name)
}

func (s *Server) listCategories(w http.ResponseWriter, r *http.Request) {
	rows, err := s.rdb.Query(`SELECT c.id, c.name, c.position, (SELECT COUNT(*) FROM products p WHERE p.category = c.name AND p.deleted = 0)
		FROM categories c ORDER BY c.position, c.name`)
	if err != nil {
		serverErr(w, err)
		return
	}
	defer rows.Close()
	list := []Category{}
	for rows.Next() {
		var c Category
		rows.Scan(&c.ID, &c.Name, &c.Position, &c.Products)
		list = append(list, c)
	}
	writeJSON(w, http.StatusOK, list)
}

func categoryName(w http.ResponseWriter, r *http.Request) (string, bool) {
	var in struct {
		Name string `json:"name"`
	}
	if !readJSON(w, r, &in) {
		return "", false
	}
	in.Name = cleanText(in.Name, 41)
	if in.Name == "" || len([]rune(in.Name)) > 40 {
		writeErr(w, http.StatusBadRequest, "informe o nome da categoria (até 40 letras)")
		return "", false
	}
	return in.Name, true
}

func (s *Server) createCategory(w http.ResponseWriter, r *http.Request) {
	name, ok := categoryName(w, r)
	if !ok {
		return
	}
	res, err := s.db.Exec(`INSERT INTO categories (name, position) VALUES (?, (SELECT COALESCE(MAX(position), 0) + 1 FROM categories))`, name)
	if isUnique(err) {
		writeErr(w, http.StatusConflict, "essa categoria já existe")
		return
	} else if err != nil {
		serverErr(w, err)
		return
	}
	id, _ := res.LastInsertId()
	writeJSON(w, http.StatusCreated, Category{ID: id, Name: name})
}

// renameCategory troca o nome e leva junto os produtos dela.
func (s *Server) renameCategory(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	name, ok := categoryName(w, r)
	if !ok {
		return
	}
	tx, err := s.db.Begin()
	if err != nil {
		serverErr(w, err)
		return
	}
	defer tx.Rollback()
	var old string
	if tx.QueryRow(`SELECT name FROM categories WHERE id = ?`, id).Scan(&old) != nil {
		writeErr(w, http.StatusNotFound, "categoria não encontrada")
		return
	}
	if _, err := tx.Exec(`UPDATE categories SET name = ? WHERE id = ?`, name, id); isUnique(err) {
		writeErr(w, http.StatusConflict, "já existe uma categoria com esse nome")
		return
	} else if err != nil {
		serverErr(w, err)
		return
	}
	tx.Exec(`UPDATE products SET category = ? WHERE category = ?`, name, old)
	if err := tx.Commit(); err != nil {
		serverErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// deleteCategory apaga a categoria; os produtos dela vão para a categoria ?para= (obrigatória se houver produtos).
func (s *Server) deleteCategory(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	var name string
	var n int
	if s.db.QueryRow(`SELECT name, (SELECT COUNT(*) FROM products WHERE category = c.name AND deleted = 0) FROM categories c WHERE id = ?`, id).Scan(&name, &n) != nil {
		writeErr(w, http.StatusNotFound, "categoria não encontrada")
		return
	}
	if n > 0 {
		var to string
		if s.db.QueryRow(`SELECT name FROM categories WHERE id = ? AND id != ?`, queryID(r, "para"), id).Scan(&to) != nil {
			writeErr(w, http.StatusBadRequest, "escolha para qual categoria vão os produtos dela")
			return
		}
		s.db.Exec(`UPDATE products SET category = ? WHERE category = ?`, to, name)
	}
	s.db.Exec(`DELETE FROM categories WHERE id = ?`, id)
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) orderCategories(w http.ResponseWriter, r *http.Request) {
	var in struct {
		IDs []int64 `json:"ids"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	for i, id := range in.IDs {
		s.db.Exec(`UPDATE categories SET position = ? WHERE id = ?`, i+1, id)
	}
	w.WriteHeader(http.StatusNoContent)
}

// applyCategory muda de uma vez todos os produtos da categoria (só o que vier preenchido):
// ativar/desativar no cardápio, área de produção ou bar e em quais impressoras saem.
func (s *Server) applyCategory(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	var in struct {
		Active     *bool    `json:"active"`
		AreaIDs    *[]int64 `json:"area_ids"` // locais de produção; vazio tira de todos
		PrinterIDs *[]int64 `json:"printer_ids"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	tx, err := s.db.Begin()
	if err != nil {
		serverErr(w, err)
		return
	}
	defer tx.Rollback()
	var name string
	if tx.QueryRow(`SELECT name FROM categories WHERE id = ?`, id).Scan(&name) != nil {
		writeErr(w, http.StatusNotFound, "categoria não encontrada")
		return
	}
	const mine = `SELECT id FROM products WHERE category = ? AND deleted = 0`
	if in.Active != nil {
		tx.Exec(`UPDATE products SET active = ? WHERE category = ? AND deleted = 0`, *in.Active, name)
	}
	if in.AreaIDs != nil {
		tx.Exec(`DELETE FROM product_areas WHERE product_id IN (`+mine+`)`, name)
		for _, area := range *in.AreaIDs {
			if _, err := tx.Exec(`INSERT OR IGNORE INTO product_areas (product_id, area_id) SELECT id, ? FROM products WHERE category = ? AND deleted = 0`, area, name); err != nil {
				writeErr(w, http.StatusBadRequest, "local de produção inválido")
				return
			}
		}
		tx.Exec(`UPDATE products SET kitchen = id IN (SELECT product_id FROM product_areas) WHERE category = ? AND deleted = 0`, name)
	}
	if in.PrinterIDs != nil {
		tx.Exec(`DELETE FROM product_printers WHERE product_id IN (`+mine+`)`, name)
		for _, pr := range *in.PrinterIDs {
			tx.Exec(`INSERT OR IGNORE INTO product_printers (product_id, printer_id) SELECT id, ? FROM products WHERE category = ? AND deleted = 0`, pr, name)
		}
	}
	var n int
	tx.QueryRow(`SELECT COUNT(*) FROM (`+mine+`)`, name).Scan(&n)
	if err := tx.Commit(); err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]int{"products": n})
}
