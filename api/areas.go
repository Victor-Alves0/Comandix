package main

import (
	"database/sql"
	"log"
	"net/http"
	"slices"
	"strconv"
)

// Áreas de produção: cada uma é uma linha de preparo (Cozinha, Churrasqueira...). O produto diz em qual é feito
// e o funcionário de produção diz em qual trabalha; area_id 0 no funcionário quer dizer todas.

const areasSchema = `CREATE TABLE IF NOT EXISTS production_areas (
	id       INTEGER PRIMARY KEY AUTOINCREMENT,
	name     TEXT NOT NULL UNIQUE COLLATE NOCASE,
	position INTEGER NOT NULL DEFAULT 0
)`

// product_areas diz onde o produto é feito (um, vários ou nenhum). item_areas é o andamento de cada item em cada
// área: o item só fica pronto quando todas terminam. Item de produto sem local não tem estados: já nasce entregue.
const productionSchema = `
CREATE TABLE IF NOT EXISTS product_areas (
	product_id INTEGER NOT NULL REFERENCES products(id),
	area_id    INTEGER NOT NULL REFERENCES production_areas(id),
	PRIMARY KEY (product_id, area_id)
);
CREATE TABLE IF NOT EXISTS employee_areas (
	employee_id INTEGER NOT NULL REFERENCES employees(id),
	area_id     INTEGER NOT NULL REFERENCES production_areas(id),
	PRIMARY KEY (employee_id, area_id)
);
CREATE TABLE IF NOT EXISTS item_areas (
	item_id  INTEGER NOT NULL REFERENCES order_items(id),
	area_id  INTEGER NOT NULL,
	status   TEXT NOT NULL DEFAULT 'pendente',
	ready_at DATETIME,
	PRIMARY KEY (item_id, area_id)
);
CREATE INDEX IF NOT EXISTS item_areas_area ON item_areas(area_id, status);`

// ensureAreas roda a cada início: sempre existe uma área. Na primeira vez, passa os produtos e itens para o modelo novo.
func ensureAreas(db *sql.DB) {
	db.Exec(areasSchema)
	addColumn(db, "products", "area_id", "INTEGER NOT NULL DEFAULT 0") // antigo; só lido nesta migração
	addColumn(db, "employees", "area_id", "INTEGER NOT NULL DEFAULT 0")
	addColumn(db, "notices", "source", "TEXT NOT NULL DEFAULT ''")
	db.Exec(`INSERT INTO production_areas (name) SELECT 'Cozinha' WHERE NOT EXISTS (SELECT 1 FROM production_areas)`)
	var migrated int
	db.QueryRow(`SELECT COUNT(*) FROM sqlite_master WHERE name = 'product_areas'`).Scan(&migrated)
	if _, err := db.Exec(productionSchema); err != nil {
		log.Fatal("áreas de produção: ", err)
	}
	if migrated == 0 {
		for _, q := range []string{
			`UPDATE products SET area_id = (SELECT id FROM production_areas ORDER BY position, id LIMIT 1) WHERE kitchen = 1 AND area_id = 0`,
			`INSERT INTO product_areas (product_id, area_id) SELECT id, area_id FROM products WHERE kitchen = 1 AND area_id > 0`,
			`INSERT INTO item_areas (item_id, area_id, status, ready_at)
				SELECT i.id, p.area_id, CASE WHEN i.status = 'entregue' THEN 'pronto' ELSE i.status END, i.ready_at
				FROM order_items i JOIN products p ON p.id = i.product_id AND p.kitchen = 1 AND p.area_id > 0`,
			`UPDATE order_items SET status = 'entregue', delivered_at = COALESCE(delivered_at, CURRENT_TIMESTAMP)
				WHERE status IN ('pendente', 'preparando', 'pronto') AND id NOT IN (SELECT item_id FROM item_areas)`,
		} {
			if _, err := db.Exec(q); err != nil {
				log.Fatal("áreas de produção: ", err)
			}
		}
	}
	db.Exec(`UPDATE products SET kitchen = id IN (SELECT product_id FROM product_areas)`)
}

type Area struct {
	ID        int64  `json:"id"`
	Name      string `json:"name"`
	Products  int    `json:"products"`
	Employees int    `json:"employees"`
}

func (s *Server) listAreas(w http.ResponseWriter, r *http.Request) {
	rows, err := s.rdb.Query(`SELECT a.id, a.name,
		(SELECT COUNT(*) FROM product_areas l JOIN products p ON p.id = l.product_id WHERE l.area_id = a.id AND p.deleted = 0),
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
		(SELECT COUNT(*) FROM product_areas l JOIN products p ON p.id = l.product_id WHERE l.area_id = ?1 AND p.deleted = 0),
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
		s.db.Exec(`INSERT OR IGNORE INTO product_areas (product_id, area_id) SELECT product_id, ? FROM product_areas WHERE area_id = ?`, to, id)
		s.db.Exec(`INSERT OR IGNORE INTO employee_areas (employee_id, area_id) SELECT employee_id, ? FROM employee_areas WHERE area_id = ?`, to, id)
		s.db.Exec(`UPDATE OR IGNORE item_areas SET area_id = ? WHERE area_id = ?`, to, id)
		s.db.Exec(`UPDATE employees SET area_id = ? WHERE area_id = ?`, to, id)
	}
	s.db.Exec(`DELETE FROM product_areas WHERE area_id = ?`, id)
	s.db.Exec(`DELETE FROM employee_areas WHERE area_id = ?`, id)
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

// cleanAreas tira repetidos e confere se as áreas existem; nil continua nil (mantém as atuais).
func (s *Server) cleanAreas(ids []int64) ([]int64, string) {
	if ids == nil {
		return nil, ""
	}
	out := []int64{}
	for _, id := range ids {
		if !s.areaExists(id) {
			return nil, "local de produção inválido"
		}
		if !slices.Contains(out, id) {
			out = append(out, id)
		}
	}
	return out, ""
}

// saveProductAreas troca os locais de produção do produto; nil mantém.
func saveProductAreas(db execer, productID int64, ids []int64) {
	if ids == nil {
		return
	}
	db.Exec(`DELETE FROM product_areas WHERE product_id = ?`, productID)
	for _, id := range ids {
		db.Exec(`INSERT OR IGNORE INTO product_areas (product_id, area_id) VALUES (?, ?)`, productID, id)
	}
	db.Exec(`UPDATE products SET kitchen = id IN (SELECT product_id FROM product_areas) WHERE id = ?`, productID)
}

// productAreaLinks: de cada produto, os ids e nomes dos locais de produção, na ordem das áreas.
func (s *Server) productAreaLinks() (map[int64][]int64, map[int64][]string) {
	ids, names := map[int64][]int64{}, map[int64][]string{}
	rows, err := s.db.Query(`SELECT l.product_id, a.id, a.name FROM product_areas l JOIN production_areas a ON a.id = l.area_id ORDER BY a.position, a.id`)
	if err != nil {
		return ids, names
	}
	defer rows.Close()
	for rows.Next() {
		var pid, id int64
		var name string
		rows.Scan(&pid, &id, &name)
		ids[pid] = append(ids[pid], id)
		names[pid] = append(names[pid], name)
	}
	return ids, names
}

// viewAreas: as áreas que o garçom pode acompanhar (só a função garçom tem essa lista).
func (s *Server) viewAreas(u User) []int64 {
	if u.Role != "garcom" {
		return nil
	}
	out := []int64{}
	rows, err := s.rdb.Query(`SELECT area_id FROM employee_areas WHERE employee_id = ?`, u.ID)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		rows.Scan(&id)
		out = append(out, id)
	}
	return out
}

// areaFilter limita a produção ao que a pessoa pode ver: uma área, as acompanhadas pelo garçom, ou tudo.
func areaFilter(u User) (string, []any) {
	switch {
	case u.Role == "garcom" && len(u.ViewAreas) == 0:
		return ` AND 0`, nil
	case u.Role == "garcom":
		args := []any{}
		for _, id := range u.ViewAreas {
			args = append(args, id)
		}
		return ` AND ia.area_id IN (` + marks(len(args)) + `)`, args
	case u.AreaID > 0:
		return ` AND ia.area_id = ?`, []any{u.AreaID}
	}
	return "", nil
}

// waiterMayChange: garçom só altera a produção com a permissão e nas áreas que acompanha.
func waiterMayChange(u User, area int64) bool {
	return u.Role != "garcom" || (u.can("producao") && slices.Contains(u.ViewAreas, area))
}

// itemInMyArea: quem é de uma área só mexe nos itens que passam por ela.
func (s *Server) itemInMyArea(u User, itemID int64) bool {
	if u.Role != "cozinha" || u.AreaID == 0 {
		return true
	}
	var n int
	s.rdb.QueryRow(`SELECT COUNT(*) FROM item_areas WHERE item_id = ? AND area_id = ?`, itemID, u.AreaID).Scan(&n)
	return n > 0
}

// tracked diz se o item tem estados (passa por algum local de produção).
func (s *Server) tracked(itemID int64) bool {
	var n int
	s.db.QueryRow(`SELECT COUNT(*) FROM item_areas WHERE item_id = ?`, itemID).Scan(&n)
	return n > 0
}

// warnsCancel: o papel de cancelado só importa se ainda dá tempo. Item sem estados pode estar sendo feito pelo cupom;
// item com estados só enquanto não ficou pronto. A impressão só sai nas impressoras do produto: sem nenhuma, nada sai.
func (s *Server) warnsCancel(itemID int64, status string) bool {
	return !s.tracked(itemID) || status == "pendente" || status == "preparando"
}

type Waiter struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
	Role string `json:"role"`
}

// listWaiters: quem do salão a produção pode chamar (só nome e função).
func (s *Server) listWaiters(w http.ResponseWriter, r *http.Request) {
	rows, err := s.rdb.Query(`SELECT id, name, role FROM employees WHERE active = 1 AND deleted = 0 AND role <> 'cozinha' AND id <> ?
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
