package main

import (
	"database/sql"
	"net/http"
	"strconv"
)

// Áreas de produção: cada uma é uma linha de preparo (Cozinha, Churrasqueira...). O produto diz em qual é feito
// e o funcionário de produção diz em qual trabalha; area_id 0 no funcionário quer dizer todas.

const areasSchema = `CREATE TABLE IF NOT EXISTS production_areas (
	id       INTEGER PRIMARY KEY AUTOINCREMENT,
	name     TEXT NOT NULL UNIQUE COLLATE NOCASE,
	position INTEGER NOT NULL DEFAULT 0
)`

// ensureAreas roda a cada início: sempre existe uma área e todo produto de produção está em alguma.
func ensureAreas(db *sql.DB) {
	db.Exec(areasSchema)
	addColumn(db, "products", "area_id", "INTEGER NOT NULL DEFAULT 0")
	addColumn(db, "employees", "area_id", "INTEGER NOT NULL DEFAULT 0")
	addColumn(db, "notices", "source", "TEXT NOT NULL DEFAULT ''")
	db.Exec(`INSERT INTO production_areas (name) SELECT 'Cozinha' WHERE NOT EXISTS (SELECT 1 FROM production_areas)`)
	db.Exec(`UPDATE products SET area_id = (SELECT id FROM production_areas ORDER BY position, id LIMIT 1) WHERE kitchen = 1 AND area_id = 0`)
}

type Area struct {
	ID        int64  `json:"id"`
	Name      string `json:"name"`
	Products  int    `json:"products"`
	Employees int    `json:"employees"`
}

func (s *Server) listAreas(w http.ResponseWriter, r *http.Request) {
	rows, err := s.db.Query(`SELECT a.id, a.name,
		(SELECT COUNT(*) FROM products p WHERE p.area_id = a.id AND p.deleted = 0),
		(SELECT COUNT(*) FROM employees e WHERE e.area_id = a.id AND e.deleted = 0)
		FROM production_areas a ORDER BY a.position, a.id`)
	if err != nil {
		serverErr(w, err)
		return
	}
	defer rows.Close()
	list := []Area{}
	for rows.Next() {
		var a Area
		rows.Scan(&a.ID, &a.Name, &a.Products, &a.Employees)
		list = append(list, a)
	}
	writeJSON(w, http.StatusOK, list)
}

func (s *Server) createArea(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Name string `json:"name"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	name := cleanText(in.Name, 40)
	if name == "" {
		writeErr(w, http.StatusBadRequest, "informe o nome da área")
		return
	}
	_, err := s.db.Exec(`INSERT INTO production_areas (name, position) SELECT ?, COALESCE(MAX(position), 0) + 1 FROM production_areas`, name)
	if isUnique(err) {
		writeErr(w, http.StatusConflict, "já existe uma área com esse nome")
		return
	} else if err != nil {
		serverErr(w, err)
		return
	}
	s.listAreas(w, r)
}

func (s *Server) updateArea(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	var in struct {
		Name string `json:"name"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	name := cleanText(in.Name, 40)
	if name == "" {
		writeErr(w, http.StatusBadRequest, "informe o nome da área")
		return
	}
	res, err := s.db.Exec(`UPDATE production_areas SET name = ? WHERE id = ?`, name, id)
	if isUnique(err) {
		writeErr(w, http.StatusConflict, "já existe uma área com esse nome")
		return
	} else if err != nil {
		serverErr(w, err)
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeErr(w, http.StatusNotFound, "área não encontrada")
		return
	}
	s.listAreas(w, r)
}

// orderAreas guarda a ordem da lista (a mesma do seletor).
func (s *Server) orderAreas(w http.ResponseWriter, r *http.Request) {
	var in struct {
		IDs []int64 `json:"ids"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	for i, id := range in.IDs {
		s.db.Exec(`UPDATE production_areas SET position = ? WHERE id = ?`, i+1, id)
	}
	s.listAreas(w, r)
}

// deleteArea: área em uso passa produtos e funcionários para outra (?para=id) antes de sair.
func (s *Server) deleteArea(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	var total, products, employees int
	s.db.QueryRow(`SELECT (SELECT COUNT(*) FROM production_areas),
		(SELECT COUNT(*) FROM products WHERE area_id = ?1 AND deleted = 0),
		(SELECT COUNT(*) FROM employees WHERE area_id = ?1 AND deleted = 0)`, id).Scan(&total, &products, &employees)
	switch {
	case total <= 1:
		writeErr(w, http.StatusConflict, "precisa existir pelo menos uma área")
		return
	case products > 0 || employees > 0:
		to, _ := strconv.ParseInt(r.URL.Query().Get("para"), 10, 64)
		if to == id || !s.areaExists(to) {
			writeErr(w, http.StatusConflict, "escolha para qual área vão os produtos e funcionários")
			return
		}
		s.db.Exec(`UPDATE products SET area_id = ? WHERE area_id = ?`, to, id)
		s.db.Exec(`UPDATE employees SET area_id = ? WHERE area_id = ?`, to, id)
	}
	s.db.Exec(`DELETE FROM production_areas WHERE id = ?`, id)
	s.listAreas(w, r)
}

func (s *Server) areaExists(id int64) bool {
	var n int
	s.db.QueryRow(`SELECT COUNT(*) FROM production_areas WHERE id = ?`, id).Scan(&n)
	return n > 0
}

func (s *Server) firstArea() (id int64) {
	s.db.QueryRow(`SELECT id FROM production_areas ORDER BY position, id LIMIT 1`).Scan(&id)
	return id
}

// productArea decide a área do produto: sem produção (bar) não tem; sem área informada, vai para a primeira.
func (s *Server) productArea(p *Product) string {
	switch {
	case !p.Kitchen:
		p.AreaID = 0
	case p.AreaID == 0:
		p.AreaID = s.firstArea()
	case !s.areaExists(p.AreaID):
		return "área de produção inválida"
	}
	return ""
}

// itemInMyArea: quem é de uma área só mexe nos itens dela.
func (s *Server) itemInMyArea(u User, itemID int64) bool {
	if u.Role != "cozinha" || u.AreaID == 0 {
		return true
	}
	var area int64
	s.db.QueryRow(`SELECT p.area_id FROM order_items i JOIN products p ON p.id = i.product_id WHERE i.id = ?`, itemID).Scan(&area)
	return area == u.AreaID
}

type Waiter struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
	Role string `json:"role"`
}

// listWaiters: quem do salão a produção pode chamar (só nome e função).
func (s *Server) listWaiters(w http.ResponseWriter, r *http.Request) {
	rows, err := s.db.Query(`SELECT id, name, role FROM employees WHERE active = 1 AND deleted = 0 AND role <> 'cozinha' AND id <> ?
		ORDER BY role = 'garcom' DESC, name`, userFrom(r).ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	defer rows.Close()
	list := []Waiter{}
	for rows.Next() {
		var e Waiter
		rows.Scan(&e.ID, &e.Name, &e.Role)
		list = append(list, e)
	}
	writeJSON(w, http.StatusOK, list)
}
