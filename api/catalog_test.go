package main

import (
	"fmt"
	"net/http"
	"strings"
	"testing"
)

func listProducts(t *testing.T, a *app, query string) map[string]Product {
	t.Helper()
	var list []Product
	a.ok("GET", "/api/products"+query, a.admin, nil, &list)
	out := map[string]Product{}
	for _, p := range list {
		out[p.Name] = p
	}
	return out
}

func TestProductValidation(t *testing.T) {
	a := newApp(t)
	for _, c := range []struct {
		body line
		msg  string
	}{
		{line{"name": "  ", "price_cents": 100}, "nome"},
		{line{"name": "x", "price_cents": -1}, "preço"},
		{line{"name": "x", "price_cents": maxCents + 1}, "preço"},
		{line{"name": "x", "groups": []line{{"name": "", "options": []line{{"name": "a"}}}}}, "nome ao grupo"},
		{line{"name": "x", "area_ids": []int64{9999}}, ""},
	} {
		a.fails(http.StatusBadRequest, c.msg, "POST", "/api/products", a.admin, c.body)
	}
}

func TestProductLifecycle(t *testing.T) {
	a := newApp(t)
	id := a.product("Novo", 1000)
	p := listProducts(t, a, "")["Novo"]
	eq(t, "ativo", p.Active, true)
	eq(t, "categoria nova criada", a.count(`SELECT COUNT(*) FROM categories WHERE name = 'Teste'`), 1)
	path := fmt.Sprintf("/api/products/%d", id)
	a.want(http.StatusNoContent, "PUT", path, a.admin, line{"name": "Novo", "price_cents": 1500, "active": false, "category": "Teste"}, nil)
	if _, visible := listProducts(t, a, "")["Novo"]; visible {
		t.Fatal("inativo sai do cardápio")
	}
	eq(t, "lista completa mostra", listProducts(t, a, "?all=1")["Novo"].PriceCents, 1500)
	var out map[string]bool
	a.ok("DELETE", path, a.admin, nil, &out)
	eq(t, "sem uso: apaga", out["archived"], false)
	a.fails(http.StatusNotFound, "", "DELETE", path, a.admin, nil)
}

func TestUsedProductIsArchivedKeepingHistory(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	id := a.product("Usado", 1000)
	o := a.launch(a.admin, 1, item(id, 1))
	var out map[string]bool
	a.ok("DELETE", fmt.Sprintf("/api/products/%d", id), a.admin, nil, &out)
	eq(t, "com venda: só esconde", out["archived"], true)
	if _, visible := listProducts(t, a, "?all=1")["Usado"]; visible {
		t.Fatal("arquivado some das listas")
	}
	eq(t, "histórico mantém o nome", a.order(o.ID).Items[0].ProductName, "Usado")
	a.fails(http.StatusBadRequest, "indisponível", "POST", "/api/tables/2/items", a.admin, line{"items": []line{item(id, 1)}})
}

func TestProductKeepsLinksWhenOmittedOnUpdate(t *testing.T) {
	a := newApp(t)
	area := a.firstArea()
	var p Product
	a.want(http.StatusCreated, "POST", "/api/products", a.admin, line{"name": "Ligado", "price_cents": 1, "area_ids": []int64{area}, "note_chips": []string{"sem gelo", "SEM GELO", " "},
		"groups": []line{{"name": "G", "options": []line{{"name": "a"}}}}}, &p)
	a.want(http.StatusNoContent, "PUT", fmt.Sprintf("/api/products/%d", p.ID), a.admin, line{"name": "Ligado", "price_cents": 2, "active": true}, nil)
	now := listProducts(t, a, "")["Ligado"]
	eq(t, "áreas mantidas", len(now.AreaIDs), 1)
	eq(t, "complementos mantidos", len(now.Groups), 1)
	eq(t, "atalhos sem repetir", fmt.Sprint(now.NoteChips), "[sem gelo]")
}

func TestOptionIDsSurviveEditing(t *testing.T) {
	a := newApp(t)
	a.want(http.StatusCreated, "POST", "/api/products", a.admin, line{"name": "Suco", "price_cents": 100, "groups": []line{{"name": "Sabor", "options": []line{{"name": "a"}, {"name": "b"}}}}}, nil)
	p := listProducts(t, a, "")["Suco"]
	g := p.Groups[0]
	keep := g.Options[0]
	a.want(http.StatusNoContent, "PUT", fmt.Sprintf("/api/products/%d", p.ID), a.admin, line{"name": "Suco", "price_cents": 100, "active": true, "groups": []line{
		{"id": g.ID, "name": "Sabor", "options": []line{{"id": keep.ID, "name": "a2"}, {"name": "c"}}},
	}}, nil)
	now := listProducts(t, a, "")["Suco"].Groups[0]
	eq(t, "mesmo grupo", now.ID, g.ID)
	eq(t, "mesma opção", now.Options[0].ID, keep.ID)
	eq(t, "renomeada", now.Options[0].Name, "a2")
	eq(t, "b saiu, c entrou", now.Options[1].Name, "c")
	eq(t, "duas opções", len(now.Options), 2)
}

func TestCategories(t *testing.T) {
	a := newApp(t)
	var c Category
	a.want(http.StatusCreated, "POST", "/api/categories", a.admin, line{"name": "Doces"}, &c)
	a.fails(http.StatusConflict, "já existe", "POST", "/api/categories", a.admin, line{"name": "Doces"})
	a.fails(http.StatusBadRequest, "", "POST", "/api/categories", a.admin, line{"name": "  "})
	a.want(http.StatusCreated, "POST", "/api/products", a.admin, line{"name": "Bolo", "price_cents": 100, "category": "Doces"}, nil)
	a.want(http.StatusNoContent, "PUT", fmt.Sprintf("/api/categories/%d", c.ID), a.admin, line{"name": "Sobremesas 2"}, nil)
	eq(t, "renomear leva os produtos", listProducts(t, a, "")["Bolo"].Category, "Sobremesas 2")

	var list []Category
	a.ok("GET", "/api/categories", a.admin, nil, &list)
	ids := []int64{c.ID}
	for _, x := range list {
		if x.ID != c.ID {
			ids = append(ids, x.ID)
		}
	}
	a.want(http.StatusNoContent, "PUT", "/api/categories/order", a.admin, line{"ids": ids}, nil)
	a.ok("GET", "/api/categories", a.admin, nil, &list)
	eq(t, "ordem", list[0].ID, c.ID)
}

func TestEmployeesRules(t *testing.T) {
	a := newApp(t)
	_, id := a.employee("garcom", line{"username": "repetido"})
	a.fails(http.StatusConflict, "já existe", "POST", "/api/employees", a.admin, line{"name": "B", "username": "repetido", "password": "abc", "role": "garcom"})
	a.fails(http.StatusConflict, "já existe", "POST", "/api/employees", a.admin, line{"name": "B", "username": " REPETIDO ", "password": "abc", "role": "garcom"})
	a.fails(http.StatusBadRequest, "função", "POST", "/api/employees", a.admin, line{"name": "B", "username": "bb", "password": "abc", "role": "dono"})
	a.fails(http.StatusBadRequest, "área", "POST", "/api/employees", a.admin, line{"name": "B", "username": "bb", "password": "abc", "role": "cozinha", "area_id": 9999})
	a.fails(http.StatusNotFound, "não encontrado", "PUT", "/api/employees/9999", a.admin, line{"name": "B", "username": "cc", "role": "garcom"})

	var me User
	a.ok("GET", "/api/auth/me", a.admin, nil, &me)
	self := fmt.Sprintf("/api/employees/%d", me.ID)
	a.fails(http.StatusBadRequest, "a si mesmo", "PUT", self, a.admin, line{"name": "Adm", "username": "admin", "role": "caixa"})
	a.fails(http.StatusBadRequest, "a si mesmo", "PUT", self, a.admin, line{"name": "Adm", "username": "admin", "role": "admin", "active": false})
	a.fails(http.StatusBadRequest, "a si mesmo", "DELETE", self, a.admin, nil)

	var hidden []Employee
	a.ok("GET", "/api/employees", a.admin, nil, &hidden)
	if _, body := a.do("GET", "/api/employees", a.admin, nil); strings.Contains(string(body), "password") || strings.Contains(string(body), "$2a$") {
		t.Fatalf("a lista expõe senha: %s", body)
	}
	var out map[string]bool
	a.ok("DELETE", fmt.Sprintf("/api/employees/%d", id), a.admin, nil, &out)
}

func TestDeleteEmployeeWithHistoryIsArchived(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	tok, id := a.employee("garcom", nil)
	o := a.launch(tok, 1, item(a.product("Água", 100), 1))
	var out map[string]bool
	a.ok("DELETE", fmt.Sprintf("/api/employees/%d", id), a.admin, nil, &out)
	eq(t, "arquivado", out["archived"], true)
	a.fails(http.StatusUnauthorized, "", "GET", "/api/auth/me", tok, nil)
	if a.order(o.ID).WaiterName == "" {
		t.Fatal("o histórico mantém o nome")
	}
}

func TestSecondAdminCanBeRemovedButNotTheLast(t *testing.T) {
	a := newApp(t)
	second, id := a.employee("admin", nil)
	var me User
	a.ok("GET", "/api/auth/me", a.admin, nil, &me)
	var out map[string]bool
	a.ok("DELETE", fmt.Sprintf("/api/employees/%d", me.ID), second, nil, &out)
	a.fails(http.StatusBadRequest, "", "DELETE", fmt.Sprintf("/api/employees/%d", id), second, nil)
	a.ok("GET", "/api/auth/me", second, nil, nil)
}

func TestSettingsBounds(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	var s Settings
	a.ok("GET", "/api/settings", a.admin, nil, &s)
	bad := []func(*Settings){
		func(x *Settings) { x.ServicePercent = 31 },
		func(x *Settings) { x.ServicePercent = -1 },
		func(x *Settings) { x.IdleMinutes = 4 },
		func(x *Settings) { x.IdleMinutes = 601 },
		func(x *Settings) { x.TableCount = 0 },
		func(x *Settings) { x.TableCount = maxTables + 1 },
	}
	for i, mod := range bad {
		x := s
		mod(&x)
		if got, body := a.do("PUT", "/api/settings", a.admin, x); got != http.StatusBadRequest {
			t.Errorf("caso %d: %d %s", i, got, body)
		}
	}
	a.launch(a.admin, 30, item(a.product("Água", 100), 1))
	x := s
	x.TableCount = 29
	a.fails(http.StatusConflict, "mesa 30", "PUT", "/api/settings", a.admin, x)
	x.TableCount = 30
	a.ok("PUT", "/api/settings", a.admin, x, nil)
	a.fails(http.StatusNotFound, "", "GET", "/api/tables/31", a.admin, nil)
}

func TestPaymentMethods(t *testing.T) {
	a := newApp(t)
	a.fails(http.StatusBadRequest, "nome", "POST", "/api/payment-methods", a.admin, line{"name": " "})
	var m PaymentMethod
	a.want(http.StatusCreated, "POST", "/api/payment-methods", a.admin, line{"name": "Vale", "kind": "invenção"}, &m)
	eq(t, "tipo desconhecido não vira dinheiro", m.Kind, "outro")
	var out map[string]bool
	a.ok("DELETE", fmt.Sprintf("/api/payment-methods/%d", m.ID), a.admin, nil, &out)
	eq(t, "sem uso apaga", out["archived"], false)
}

func TestUsedPaymentMethodIsArchived(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	o := a.launch(a.admin, 1, item(a.product("Água", 100), 1))
	a.closeOrder(o.ID, line{"payments": []line{a.pay(a.card, 100)}})
	var out map[string]bool
	a.ok("DELETE", fmt.Sprintf("/api/payment-methods/%d", a.card.ID), a.admin, nil, &out)
	eq(t, "usada: só esconde", out["archived"], true)
	other := a.launch(a.admin, 2, item(a.product("Café", 100), 1))
	a.fails(http.StatusBadRequest, "forma de pagamento", "POST", closePath(other.ID), a.admin, line{"payments": []line{a.pay(a.card, 100)}})
}

func TestMenuExportImportRoundTrip(t *testing.T) {
	a := newApp(t)
	area := a.area("Bar")
	a.want(http.StatusCreated, "POST", "/api/products", a.admin, line{"name": "Suco Especial", "price_cents": 900, "category": "Sucos", "area_ids": []int64{area},
		"note_chips": []string{"sem açúcar"},
		"groups":     []line{{"name": "Sabor", "min": 1, "max": 1, "price_mode": "real", "options": []line{{"name": "Uva", "price_cents": 1100}}}}}, nil)
	var file menuFile
	a.ok("GET", "/api/menu/export", a.admin, nil, &file)
	eq(t, "formato", file.Format, menuFormat)

	b := startApp(t)
	b.fails(http.StatusBadRequest, "cardápio", "POST", "/api/menu/import", b.admin, line{"format": "outra-coisa"})
	b.want(http.StatusOK, "POST", "/api/menu/import", b.admin, file, nil)
	got := listProducts(t, b, "")["Suco Especial"]
	eq(t, "preço", got.PriceCents, 900)
	eq(t, "categoria", got.Category, "Sucos")
	eq(t, "complemento", got.Groups[0].Options[0].Name, "Uva")
	eq(t, "atalhos", fmt.Sprint(got.NoteChips), "[sem açúcar]")
	eq(t, "área criada pelo nome", fmt.Sprint(got.AreaNames), "[Bar]")
}

func TestAreas(t *testing.T) {
	a := newApp(t)
	a.fails(http.StatusBadRequest, "nome", "POST", "/api/areas", a.admin, line{"name": " "})
	bar := a.area("Bar")
	a.fails(http.StatusConflict, "", "POST", "/api/areas", a.admin, line{"name": "Bar"})
	path := fmt.Sprintf("/api/areas/%d", bar)
	a.do("PUT", path, a.admin, line{"name": "Bar 2"})
	eq(t, "renomeada", a.count(`SELECT COUNT(*) FROM production_areas WHERE name = 'Bar 2'`), 1)
	a.product("Drink", 100, bar)
	first := a.firstArea()
	// Apagar a área não pode deixar o sistema sem nenhuma.
	a.do("DELETE", path, a.admin, nil)
	a.do("DELETE", fmt.Sprintf("/api/areas/%d", first), a.admin, nil)
	if a.count(`SELECT COUNT(*) FROM production_areas`) == 0 {
		t.Fatal("sempre existe uma área")
	}
}
