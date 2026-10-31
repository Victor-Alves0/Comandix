package main

import (
	"encoding/json"
	"net/http"
	"regexp"
	"strings"

	"golang.org/x/crypto/bcrypt"
)

// ---- Funcionários ----

type Employee struct {
	ID        int64    `json:"id"`
	Name      string   `json:"name"`
	Username  string   `json:"username"`
	Role      string   `json:"role"`
	Active    bool     `json:"active"`
	Perms     []string `json:"perms"`
	CreatedAt string   `json:"created_at"`
	AreaID    int64    `json:"area_id"`
	AreaName  string   `json:"area_name"`
	ViewAreas []int64  `json:"view_areas"`
}

type employeeInput struct {
	Name      string    `json:"name"`
	Username  string    `json:"username"`
	Password  string    `json:"password"`
	Role      string    `json:"role"`
	Active    *bool     `json:"active"`
	Perms     *[]string `json:"perms"`      // só vale para garçom; ausente = padrão (novo) ou mantém (edição)
	AreaID    int64     `json:"area_id"`    // só vale para produção; 0 é todas as áreas
	ViewAreas []int64   `json:"view_areas"` // só vale para garçom: áreas que acompanha; ausente mantém
}

// permsText guarda só permissões conhecidas, na ordem de allPerms.
func permsText(list []string) string {
	var out []string
	for _, p := range allPerms {
		if contains(list, p) {
			out = append(out, p)
		}
	}
	return strings.Join(out, ",")
}

var validRoles = []string{"admin", "garcom", "cozinha", "caixa"}

// Usuário: letras minúsculas, números, ponto, hífen e sublinhado (é o que se digita no login).
var validUsername = regexp.MustCompile(`^[a-z0-9._-]{2,30}$`)

func (in *employeeInput) validate(creating bool) string {
	in.Name = cleanText(in.Name, maxName)
	in.Username = strings.ToLower(strings.TrimSpace(in.Username))
	switch {
	case in.Name == "":
		return "informe o nome"
	case in.Username == "":
		return "informe o usuário"
	case !validUsername.MatchString(in.Username):
		return "usuário só com letras sem acento, números, ponto ou hífen (2 a 30)"
	case len(in.Password) > 72:
		return "senha longa demais (máximo 72 caracteres)"
	case !contains(validRoles, in.Role):
		return "função inválida"
	case creating && len([]rune(in.Password)) < 3:
		return "a senha precisa de pelo menos 3 caracteres"
	case !creating && in.Password != "" && len([]rune(in.Password)) < 3:
		return "a senha precisa de pelo menos 3 caracteres"
	}
	return ""
}

// saveViewAreas troca as áreas que o garçom acompanha; quem deixa de ser garçom perde a lista.
func (s *Server) saveViewAreas(id int64, role string, areas []int64) {
	if role != "garcom" {
		s.db.Exec(`DELETE FROM employee_areas WHERE employee_id = ?`, id)
		return
	}
	if areas == nil {
		return
	}
	s.db.Exec(`DELETE FROM employee_areas WHERE employee_id = ?`, id)
	for _, area := range areas {
		s.db.Exec(`INSERT OR IGNORE INTO employee_areas (employee_id, area_id) VALUES (?, ?)`, id, area)
	}
}

func (s *Server) listEmployees(w http.ResponseWriter, r *http.Request) {
	views := map[int64][]int64{} // antes da lista: com uma conexão só, consulta dentro dela trava
	if links, err := s.rdb.Query(`SELECT employee_id, area_id FROM employee_areas`); err == nil {
		for links.Next() {
			var id, area int64
			links.Scan(&id, &area)
			views[id] = append(views[id], area)
		}
		links.Close()
	}
	rows, err := s.rdb.Query(`SELECT id, name, username, role, active, created_at, perms, area_id, COALESCE((SELECT a.name FROM production_areas a WHERE a.id = employees.area_id), '') FROM employees WHERE deleted = 0 ORDER BY active DESC, name`)
	if err != nil {
		serverErr(w, err)
		return
	}
	defer rows.Close()
	list := []Employee{}
	for rows.Next() {
		var e Employee
		var perms string
		rows.Scan(&e.ID, &e.Name, &e.Username, &e.Role, &e.Active, &e.CreatedAt, &perms, &e.AreaID, &e.AreaName)
		u := User{Role: e.Role}
		u.withPerms(perms)
		e.Perms = u.Perms
		e.ViewAreas = views[e.ID]
		if e.ViewAreas == nil {
			e.ViewAreas = []int64{}
		}
		list = append(list, e)
	}
	writeJSON(w, http.StatusOK, list)
}

func (s *Server) createEmployee(w http.ResponseWriter, r *http.Request) {
	var in employeeInput
	if !readJSON(w, r, &in) {
		return
	}
	if msg := in.validate(true); msg != "" {
		writeErr(w, http.StatusBadRequest, msg)
		return
	}
	var badArea string
	if in.ViewAreas, badArea = s.cleanAreas(in.ViewAreas); badArea != "" {
		writeErr(w, http.StatusBadRequest, badArea)
		return
	}
	if in.Role != "cozinha" {
		in.AreaID = 0
	} else if in.AreaID != 0 && !s.areaExists(in.AreaID) {
		writeErr(w, http.StatusBadRequest, "área de produção inválida")
		return
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(in.Password), bcrypt.DefaultCost)
	if err != nil {
		serverErr(w, err)
		return
	}
	perms := defaultWaiterPerms
	if in.Perms != nil {
		perms = permsText(*in.Perms)
	}
	res, err := s.db.Exec(`INSERT INTO employees (name, username, password_hash, role, perms, area_id) VALUES (?, ?, ?, ?, ?, ?)`,
		in.Name, in.Username, string(hash), in.Role, perms, in.AreaID)
	if isUnique(err) {
		writeErr(w, http.StatusConflict, "esse usuário já existe")
		return
	} else if err != nil {
		serverErr(w, err)
		return
	}
	id, _ := res.LastInsertId()
	s.saveViewAreas(id, in.Role, in.ViewAreas)
	writeJSON(w, http.StatusCreated, map[string]int64{"id": id})
}

func (s *Server) updateEmployee(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	var in employeeInput
	if !readJSON(w, r, &in) {
		return
	}
	if msg := in.validate(false); msg != "" {
		writeErr(w, http.StatusBadRequest, msg)
		return
	}
	var badArea string
	if in.ViewAreas, badArea = s.cleanAreas(in.ViewAreas); badArea != "" {
		writeErr(w, http.StatusBadRequest, badArea)
		return
	}
	if in.Role != "cozinha" {
		in.AreaID = 0
	} else if in.AreaID != 0 && !s.areaExists(in.AreaID) {
		writeErr(w, http.StatusBadRequest, "área de produção inválida")
		return
	}
	active := in.Active == nil || *in.Active
	if id == userFrom(r).ID && (!active || in.Role != "admin") {
		writeErr(w, http.StatusBadRequest, "você não pode desativar nem rebaixar a si mesmo")
		return
	}
	var oldRole string
	var wasActive bool
	if s.db.QueryRow(`SELECT role, active FROM employees WHERE id = ? AND deleted = 0`, id).Scan(&oldRole, &wasActive) != nil {
		writeErr(w, http.StatusNotFound, "funcionário não encontrado")
		return
	}
	_, err := s.db.Exec(`UPDATE employees SET name = ?, username = ?, role = ?, active = ?, area_id = ? WHERE id = ?`,
		in.Name, in.Username, in.Role, active, in.AreaID, id)
	if isUnique(err) {
		writeErr(w, http.StatusConflict, "esse usuário já existe")
		return
	} else if err != nil {
		serverErr(w, err)
		return
	}
	if in.Perms != nil {
		s.db.Exec(`UPDATE employees SET perms = ? WHERE id = ?`, permsText(*in.Perms), id)
	}
	s.saveViewAreas(id, in.Role, in.ViewAreas)
	if in.Password != "" {
		hash, err := bcrypt.GenerateFromPassword([]byte(in.Password), bcrypt.DefaultCost)
		if err != nil {
			serverErr(w, err)
			return
		}
		s.db.Exec(`UPDATE employees SET password_hash = ? WHERE id = ?`, string(hash), id)
	}
	// Senha nova, outra função ou desativado: quem estava logado com esse usuário precisa entrar de novo
	// (menos o próprio gerente trocando a senha dele, que continua no aparelho em que está).
	if (in.Password != "" && id != userFrom(r).ID) || in.Role != oldRole || active != wasActive {
		s.endSessions(id)
	}
	w.WriteHeader(http.StatusNoContent)
}

// ---- Produtos ----

type Product struct {
	ID          int64         `json:"id"`
	Name        string        `json:"name"`
	Description string        `json:"description"`
	Category    string        `json:"category"`
	PriceCents  int64         `json:"price_cents"`
	Kitchen     bool          `json:"kitchen"`
	AreaIDs     []int64       `json:"area_ids"`   // locais de produção; vazio não tem estados; nil no PUT mantém os atuais
	AreaNames   []string      `json:"area_names"` // preenchido na listagem
	Active      bool          `json:"active"`
	PrinterIDs  []int64       `json:"printer_ids"` // impressoras onde o produto sai; nil no PUT mantém as atuais
	Groups      []OptionGroup `json:"groups"`      // complementos; nil no PUT mantém os atuais
	NoteChips   []string      `json:"note_chips"`  // atalhos de observação; vazio usa os padrões; nil no PUT mantém os atuais
}

// cleanChips limpa os atalhos de observação: sem repetidos, até 20, com até 40 caracteres cada.
func cleanChips(chips []string) []string {
	if chips == nil {
		return nil
	}
	out := []string{}
	for _, c := range chips {
		if c = cleanText(c, 40); c != "" && !containsFold(out, c) && len(out) < 20 {
			out = append(out, c)
		}
	}
	return out
}

func saveNoteChips(db execer, productID int64, chips []string) {
	if chips == nil {
		return
	}
	data, _ := json.Marshal(chips)
	db.Exec(`UPDATE products SET note_chips = ? WHERE id = ?`, string(data), productID)
}

func parseChips(data string) []string {
	out := []string{}
	json.Unmarshal([]byte(data), &out)
	return out
}

func (p *Product) validate() string {
	p.Name = cleanText(p.Name, maxName)
	p.Description = cleanText(p.Description, maxShort)
	p.Category = cleanText(p.Category, 40)
	p.NoteChips = cleanChips(p.NoteChips)
	if p.Category == "" {
		p.Category = "Geral"
	}
	switch {
	case p.Name == "":
		return "informe o nome do produto"
	case len([]rune(p.Category)) > 40:
		return "nome de categoria muito longo"
	case !validCents(p.PriceCents):
		return "preço inválido"
	}
	return validateGroups(p.Groups)
}

func (s *Server) listProducts(w http.ResponseWriter, r *http.Request) {
	q := `SELECT id, name, description, category, price_cents, kitchen, active, note_chips FROM products p WHERE deleted = 0`
	if r.URL.Query().Get("all") != "1" {
		q += ` AND active = 1`
	}
	// Na ordem das categorias (Gestão → Produtos → Categorias), depois pelo nome.
	rows, err := s.rdb.Query(q + ` ORDER BY COALESCE((SELECT position FROM categories c WHERE c.name = p.category), 1e9), category, name`)
	if err != nil {
		serverErr(w, err)
		return
	}
	defer rows.Close()
	list := []Product{}
	idx := map[int64]int{}
	for rows.Next() {
		var p Product
		var chips string
		rows.Scan(&p.ID, &p.Name, &p.Description, &p.Category, &p.PriceCents, &p.Kitchen, &p.Active, &chips)
		p.NoteChips = parseChips(chips)
		p.PrinterIDs = []int64{}
		p.Groups = []OptionGroup{}
		idx[p.ID] = len(list)
		list = append(list, p)
	}
	rows.Close()
	areaIDs, areaNames := s.productAreaLinks()
	for i := range list {
		list[i].AreaIDs, list[i].AreaNames = []int64{}, []string{}
		if ids := areaIDs[list[i].ID]; ids != nil {
			list[i].AreaIDs, list[i].AreaNames = ids, areaNames[list[i].ID]
		}
	}
	links, err := s.rdb.Query(`SELECT product_id, printer_id FROM product_printers ORDER BY printer_id`)
	if err == nil {
		for links.Next() {
			var pd, pr int64
			links.Scan(&pd, &pr)
			if i, ok := idx[pd]; ok {
				list[i].PrinterIDs = append(list[i].PrinterIDs, pr)
			}
		}
		links.Close()
	}
	if groups, err := loadGroups(s.db, 0); err == nil {
		for pid, g := range groups {
			if i, ok := idx[pid]; ok {
				list[i].Groups = g
			}
		}
	}
	writeJSON(w, http.StatusOK, list)
}

func (s *Server) createProduct(w http.ResponseWriter, r *http.Request) {
	var p Product
	if !readJSON(w, r, &p) {
		return
	}
	if msg := p.validate(); msg != "" {
		writeErr(w, http.StatusBadRequest, msg)
		return
	}
	var bad string
	if p.AreaIDs, bad = s.cleanAreas(p.AreaIDs); bad != "" {
		writeErr(w, http.StatusBadRequest, bad)
		return
	}
	s.ensureCategory(p.Category)
	res, err := s.db.Exec(`INSERT INTO products (name, description, category, price_cents, kitchen) VALUES (?, ?, ?, ?, ?)`,
		p.Name, p.Description, p.Category, p.PriceCents, len(p.AreaIDs) > 0)
	if err != nil {
		serverErr(w, err)
		return
	}
	p.ID, _ = res.LastInsertId()
	p.Active = true
	p.Kitchen = len(p.AreaIDs) > 0
	saveProductAreas(s.db, p.ID, p.AreaIDs)
	s.setProductPrinters(p.ID, p.PrinterIDs)
	s.setProductGroups(p.ID, p.Groups)
	saveNoteChips(s.db, p.ID, p.NoteChips)
	writeJSON(w, http.StatusCreated, p)
}

func (s *Server) updateProduct(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	var p Product
	if !readJSON(w, r, &p) {
		return
	}
	if msg := p.validate(); msg != "" {
		writeErr(w, http.StatusBadRequest, msg)
		return
	}
	var bad string
	if p.AreaIDs, bad = s.cleanAreas(p.AreaIDs); bad != "" {
		writeErr(w, http.StatusBadRequest, bad)
		return
	}
	s.ensureCategory(p.Category)
	_, err := s.db.Exec(`UPDATE products SET name = ?, description = ?, category = ?, price_cents = ?, active = ? WHERE id = ?`,
		p.Name, p.Description, p.Category, p.PriceCents, p.Active, id)
	if err != nil {
		serverErr(w, err)
		return
	}
	saveProductAreas(s.db, id, p.AreaIDs)
	s.setProductPrinters(id, p.PrinterIDs)
	s.setProductGroups(id, p.Groups)
	saveNoteChips(s.db, id, p.NoteChips)
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) setProductPrinters(productID int64, printerIDs []int64) {
	if printerIDs == nil {
		return
	}
	s.db.Exec(`DELETE FROM product_printers WHERE product_id = ?`, productID)
	for _, pr := range printerIDs {
		s.db.Exec(`INSERT OR IGNORE INTO product_printers (product_id, printer_id) VALUES (?, ?)`, productID, pr)
	}
}

func isUnique(err error) bool {
	return err != nil && strings.Contains(err.Error(), "UNIQUE")
}
