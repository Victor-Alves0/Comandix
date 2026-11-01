package main

import (
	"fmt"
	"net/http"
	"strings"
	"testing"
)

func cashClosed(t *testing.T, a *app) bool {
	t.Helper()
	var out map[string]bool
	a.ok("GET", "/api/cash/state", a.admin, nil, &out)
	return out["closed"]
}

func TestCashOpenRules(t *testing.T) {
	a := newApp(t)
	eq(t, "começa fechado", cashClosed(t, a), true)
	a.fails(http.StatusBadRequest, "fundo", "POST", "/api/cash/open", a.admin, line{"opening_cents": -1})
	a.fails(http.StatusBadRequest, "fundo", "POST", "/api/cash/open", a.admin, line{"opening_cents": maxCents + 1})
	a.openCash(5000)
	eq(t, "aberto", cashClosed(t, a), false)
	a.fails(http.StatusConflict, "já existe", "POST", "/api/cash/open", a.admin, line{"opening_cents": 0})
	eq(t, "gaveta com o fundo", a.cashNow().ExpectedCents, 5000)
}

func TestCashStateIsVisibleToEveryRole(t *testing.T) {
	a := newApp(t)
	for _, role := range []string{"garcom", "cozinha", "caixa"} {
		tok, _ := a.employee(role, nil)
		var out map[string]bool
		a.ok("GET", "/api/cash/state", tok, nil, &out)
		eq(t, role, out["closed"], true)
	}
}

// Com o caixa fechado nada se move no salão, seja quem for.
func TestClosedCashBlocksFloorAndProduction(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	dish := a.product("Prato", 1000, a.firstArea())
	o := a.launch(a.admin, 1, item(dish, 1))
	it := o.Items[0].ID
	path := fmt.Sprintf("/api/orders/%d", o.ID)
	g, _ := a.employee("garcom", line{"perms": []string{"lancar", "conta", "transferir"}})
	cozinha, _ := a.employee("cozinha", nil)
	if _, err := a.s.db.Exec(`UPDATE cash_sessions SET closed_at = CURRENT_TIMESTAMP`); err != nil {
		t.Fatal(err)
	}
	const msg = "caixa está fechado"
	for name, c := range map[string]struct {
		method, path, tok string
		body              any
	}{
		"mesa nova":       {"POST", "/api/tables/2/items", g, line{"items": []line{item(dish, 1)}}},
		"item na mesa":    {"POST", "/api/tables/1/items", a.admin, line{"items": []line{item(dish, 1)}}},
		"item na comanda": {"POST", path + "/items", g, line{"items": []line{item(dish, 1)}}},
		"pedir conta":     {"POST", path + "/request-bill", g, nil},
		"transferir":      {"POST", path + "/transfer", g, line{"table_number": 2}},
		"produção":        {"PATCH", fmt.Sprintf("%s/items/%d", path, it), cozinha, line{"status": "pronto"}},
		"receber":         {"POST", path + "/close", a.admin, line{"payments": []line{a.pay(a.cash, 1000)}}},
		"adiantamento":    {"POST", path + "/advances", a.admin, line{"method_id": a.cash.ID, "amount_cents": 100}},
	} {
		got, body := a.do(c.method, c.path, c.tok, c.body)
		if got != http.StatusConflict || !strings.Contains(string(body), msg) {
			t.Errorf("%s: %d %s", name, got, body)
		}
	}
	eq(t, "nada entrou", a.count(`SELECT COUNT(*) FROM order_items`), 1)
	eq(t, "item continua pendente", a.order(o.ID).Items[0].Status, "pendente")
	a.fails(http.StatusConflict, "abra o caixa", "POST", "/api/cash/moves", a.admin, line{"kind": "suprimento", "amount_cents": 100})
	a.fails(http.StatusConflict, "não há caixa", "POST", "/api/cash/close", a.admin, line{})
	a.fails(http.StatusConflict, "não há caixa", "POST", "/api/cash/print", a.admin, nil)
}

func TestRequireCashCanBeTurnedOff(t *testing.T) {
	a := newApp(t)
	p := a.product("Chopp", 1000)
	a.fails(http.StatusConflict, "caixa está fechado", "POST", "/api/tables/1/items", a.admin, line{"items": []line{item(p, 1)}})
	var s Settings
	a.ok("GET", "/api/settings", a.admin, nil, &s)
	eq(t, "ligada por padrão", s.RequireCash, true)
	s.RequireCash = false
	a.ok("PUT", "/api/settings", a.admin, s, nil)
	eq(t, "estado acompanha", cashClosed(t, a), false)
	o := a.launch(a.admin, 1, item(p, 1))
	// Receber continua exigindo caixa: dinheiro sempre tem turno.
	a.fails(http.StatusConflict, "abra o caixa", "POST", closePath(o.ID), a.admin, line{"payments": []line{a.pay(a.cash, 1000)}})
}

func TestCashMoves(t *testing.T) {
	a := newApp(t)
	a.openCash(5000)
	cases := []struct {
		body line
		msg  string
	}{
		{line{"kind": "roubo", "amount_cents": 100}, "tipo inválido"},
		{line{"kind": "sangria", "amount_cents": 0}, "informe o valor"},
		{line{"kind": "sangria", "amount_cents": -5}, "informe o valor"},
		{line{"kind": "suprimento", "amount_cents": maxCents + 1}, "informe o valor"},
		{line{"kind": "sangria", "amount_cents": 5001}, "só R$ 50,00"},
	}
	for _, c := range cases {
		a.fails(http.StatusBadRequest, c.msg, "POST", "/api/cash/moves", a.admin, c.body)
	}
	eq(t, "nada gravado", a.count(`SELECT COUNT(*) FROM cash_moves`), 0)
	var out struct {
		Summary CashSummary `json:"summary"`
	}
	a.want(http.StatusCreated, "POST", "/api/cash/moves", a.admin, line{"kind": "sangria", "amount_cents": 5000, "reason": "a\x1bb"}, &out)
	eq(t, "sangria até o limite", out.Summary.ExpectedCents, 0)
	eq(t, "motivo limpo", out.Summary.Moves[0].Reason, "a b")
	a.want(http.StatusCreated, "POST", "/api/cash/moves", a.admin, line{"kind": "suprimento", "amount_cents": 700}, &out)
	eq(t, "suprimento", out.Summary.ExpectedCents, 700)
}

func TestCashCloseWithOpenTables(t *testing.T) {
	a := newApp(t)
	a.openCash(1000)
	p := a.product("Chopp", 1000)
	a.launch(a.admin, 7, item(p, 1))
	o12 := a.launch(a.admin, 12, item(p, 1))
	a.want(http.StatusCreated, "POST", fmt.Sprintf("/api/orders/%d/advances", o12.ID), a.admin, line{"method_id": a.cash.ID, "amount_cents": 400}, nil)

	a.fails(http.StatusConflict, "feche as mesas abertas antes de fechar o caixa: 07, 12", "POST", "/api/cash/close", a.admin, line{"counted_cents": 1400})
	eq(t, "continua aberto", cashClosed(t, a), false)
	c := a.cashNow()
	eq(t, "lista", fmt.Sprint(c.OpenTables), "[7 12]")
	eq(t, "dinheiro a devolver", c.OpenCashAdvance, 400)

	var out struct {
		Summary CashSummary `json:"summary"`
	}
	a.ok("POST", "/api/cash/close", a.admin, line{"counted_cents": 1000, "cancel_open_tables": true}, &out)
	eq(t, "fechado", cashClosed(t, a), true)
	eq(t, "sem mesas", a.count(`SELECT COUNT(*) FROM orders WHERE status = 'open'`), 0)
	eq(t, "adiantamento fora da gaveta", *out.Summary.Session.ExpectedCents, 1000)
	eq(t, "motivo", a.order(o12.ID).Items[0].CancelReason, "Caixa fechado")
	eq(t, "vendas zeradas", out.Summary.SalesCents, 0)
}

func TestCashLifecycleAndHistory(t *testing.T) {
	a := newApp(t)
	a.openCash(1000)
	p := a.product("Chopp", 2000)
	o := a.launch(a.admin, 1, item(p, 1))
	a.closeOrder(o.ID, line{"payments": []line{a.pay(a.cash, 2000)}})
	a.fails(http.StatusBadRequest, "contado", "POST", "/api/cash/close", a.admin, line{"counted_cents": -1})
	var out struct {
		Summary CashSummary `json:"summary"`
	}
	a.ok("POST", "/api/cash/close", a.admin, line{"counted_cents": 3100, "note": "sobrou"}, &out)
	s := out.Summary.Session
	eq(t, "esperado", *s.ExpectedCents, 3000)
	eq(t, "contado", *s.CountedCents, 3100)
	eq(t, "nota", s.Note, "sobrou")

	var cur struct {
		Open *CashSummary `json:"open"`
		Last *CashSummary `json:"last"`
	}
	a.ok("GET", "/api/cash", a.admin, nil, &cur)
	if cur.Open != nil || cur.Last == nil || cur.Last.Session.ID != s.ID {
		t.Fatalf("tela depois de fechar: %+v", cur)
	}
	a.openCash(3100)
	var list []CashSummary
	a.ok("GET", "/api/cash/sessions", a.admin, nil, &list)
	eq(t, "dois turnos", len(list), 2)
	eq(t, "mais novo primeiro", list[0].Session.OpeningCents, 3100)
	eq(t, "o turno novo começa sem as vendas do outro", list[0].SalesCents, 0)
	eq(t, "o antigo guarda as dele", list[1].SalesCents, 2000)
	var one CashSummary
	a.ok("GET", fmt.Sprintf("/api/cash/sessions/%d", s.ID), a.admin, nil, &one)
	eq(t, "detalhe", one.SalesCents, 2000)
	a.fails(http.StatusNotFound, "não encontrado", "GET", "/api/cash/sessions/9999", a.admin, nil)
	a.fails(http.StatusNotFound, "não encontrado", "POST", "/api/cash/sessions/9999/print", a.admin, nil)
}

func TestClosedOrdersOfShiftKeepTheirSessionAfterAdvanceInPreviousShift(t *testing.T) {
	a := newApp(t)
	var s Settings
	a.ok("GET", "/api/settings", a.admin, nil, &s)
	a.openCash(0)
	p := a.product("Chopp", 2000)
	o := a.launch(a.admin, 1, item(p, 1))
	a.want(http.StatusCreated, "POST", fmt.Sprintf("/api/orders/%d/advances", o.ID), a.admin, line{"method_id": a.cash.ID, "amount_cents": 500}, nil)
	first := a.cashNow().Session.ID
	eq(t, "primeiro turno recebeu", a.cashNow().CashSalesCents, 500)
	_ = first
	a.closeOrder(o.ID, line{"payments": []line{a.pay(a.card, 1500)}})
	eq(t, "venda no turno", a.cashNow().SalesCents, 2000)
}
