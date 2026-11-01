package main

import (
	"fmt"
	"net/http"
	"strings"
	"testing"
)

func TestLaunchOpensTableAndReusesOrder(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	g := a.waiter()
	p := a.product("Chopp", 1200)

	var free struct {
		Order *Order `json:"order"`
	}
	a.ok("GET", "/api/tables/5", g, nil, &free)
	if free.Order != nil {
		t.Fatal("a mesa deveria estar livre")
	}
	first := a.launch(g, 5, item(p, 2))
	eq(t, "mesa", first.TableNumber, 5)
	eq(t, "total", *first.TotalCents, 2400)
	second := a.launch(a.admin, 5, item(p, 1))
	eq(t, "mesma comanda", second.ID, first.ID)
	eq(t, "itens", len(second.Items), 2)
	eq(t, "total acumulado", *second.TotalCents, 3600)
	eq(t, "só uma comanda aberta", a.count(`SELECT COUNT(*) FROM orders WHERE table_number = 5 AND status = 'open'`), 1)

	var floor Floor0
	a.ok("GET", "/api/tables", a.admin, nil, &floor)
	eq(t, "uma mesa no mapa", len(floor.Open), 1)
	eq(t, "itens no mapa", floor.Open[0].ItemCount, 3)
	eq(t, "total no mapa", *floor.Open[0].TotalCents, 3600)
}

type Floor0 struct {
	Count int         `json:"count"`
	Open  []OpenTable `json:"open"`
}

func TestLaunchValidation(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	p := a.product("Chopp", 1200)
	path := "/api/tables/1/items"
	many := make([]line, 201)
	for i := range many {
		many[i] = item(p, 1)
	}
	cases := []struct {
		name string
		body any
		msg  string
	}{
		{"vazio", line{"items": []line{}}, "pedido vazio"},
		{"grande demais", line{"items": many}, "grande demais"},
		{"quantidade zero", line{"items": []line{item(p, 0)}}, "quantidade inválida"},
		{"quantidade negativa", line{"items": []line{item(p, -3)}}, "quantidade inválida"},
		{"quantidade absurda", line{"items": []line{item(p, 1000)}}, "quantidade inválida"},
		{"produto inexistente", line{"items": []line{item(9999, 1)}}, "indisponível"},
	}
	for _, c := range cases {
		a.fails(http.StatusBadRequest, c.msg, "POST", path, a.admin, c.body)
		eq(t, c.name+": a mesa continua livre", a.count(`SELECT COUNT(*) FROM orders`), 0)
	}
	// Um item ruim no meio desfaz o envio inteiro.
	a.fails(http.StatusBadRequest, "indisponível", "POST", path, a.admin, line{"items": []line{item(p, 1), item(9999, 1)}})
	eq(t, "nada gravado", a.count(`SELECT COUNT(*) FROM order_items`), 0)
	eq(t, "mesa continua livre", a.count(`SELECT COUNT(*) FROM orders`), 0)
}

func TestTableBounds(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	p := a.product("Chopp", 1200)
	var s Settings
	a.ok("GET", "/api/settings", a.admin, nil, &s)
	for _, n := range []string{"0", "-1", "abc", fmt.Sprint(s.TableCount + 1)} {
		a.fails(http.StatusNotFound, "não existe", "POST", "/api/tables/"+n+"/items", a.admin, line{"items": []line{item(p, 1)}})
		a.fails(http.StatusNotFound, "não existe", "GET", "/api/tables/"+n, a.admin, nil)
	}
	a.launch(a.admin, s.TableCount, item(p, 1))
}

func TestLaunchToClosedOrder(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	p := a.product("Chopp", 1000)
	o := a.launch(a.admin, 1, item(p, 1))
	a.closeOrder(o.ID, line{"payments": []line{a.pay(a.cash, 1000)}})
	a.fails(http.StatusConflict, "não está aberta", "POST", fmt.Sprintf("/api/orders/%d/items", o.ID), a.admin, line{"items": []line{item(p, 1)}})
	a.fails(http.StatusConflict, "não está aberta", "POST", "/api/orders/9999/items", a.admin, line{"items": []line{item(p, 1)}})
}

func TestPriceAndNameAreSnapshots(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	p := a.product("Chopp", 1000)
	o := a.launch(a.admin, 1, item(p, 2))
	a.want(http.StatusNoContent, "PUT", fmt.Sprintf("/api/products/%d", p), a.admin, line{"name": "Chopp Novo", "price_cents": 9999, "active": true, "category": "Teste"}, nil)
	now := a.order(o.ID)
	eq(t, "total não muda", *now.TotalCents, 2000)
	eq(t, "nome não muda", now.Items[0].ProductName, "Chopp")
	after := a.launch(a.admin, 1, item(p, 1))
	eq(t, "item novo usa o preço novo", *after.Items[1].UnitPriceCents, 9999)
}

func TestInactiveProductCannotBeOrdered(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	p := a.product("Chopp", 1000)
	a.want(http.StatusNoContent, "PUT", fmt.Sprintf("/api/products/%d", p), a.admin, line{"name": "Chopp", "price_cents": 1000, "active": false, "category": "Teste"}, nil)
	a.fails(http.StatusBadRequest, "indisponível", "POST", "/api/tables/1/items", a.admin, line{"items": []line{item(p, 1)}})
}

func TestNotesCannotCarryPrinterCommands(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	p := a.product("Chopp", 1000)
	o := a.launch(a.admin, 1, line{"product_id": p, "quantity": 1, "notes": "sem\x1b@gelo\x1dV" + strings.Repeat("x", 500)})
	n := o.Items[0].Notes
	if strings.ContainsAny(n, "\x1b\x1d") {
		t.Fatalf("observação com comando: %q", n)
	}
	eq(t, "cortada no limite", len([]rune(n)), maxShort)
}

func TestProductWithOptionsPricing(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	var p Product
	a.want(http.StatusCreated, "POST", "/api/products", a.admin, line{"name": "Suco", "price_cents": 0, "category": "Bebidas", "groups": []line{
		{"name": "Sabor", "min": 1, "max": 1, "price_mode": "real", "options": []line{{"name": "Laranja", "price_cents": 800}, {"name": "Morango", "price_cents": 1200}}},
		{"name": "Extras", "min": 0, "max": 0, "price_mode": "soma", "options": []line{{"name": "Leite", "price_cents": 300}}},
	}}, nil)
	var list []Product
	a.ok("GET", "/api/products", a.admin, nil, &list)
	for _, x := range list {
		if x.Name == "Suco" {
			p = x
		}
	}
	eq(t, "dois grupos", len(p.Groups), 2)
	morango, leite := p.Groups[0].Options[1].ID, p.Groups[1].Options[0].ID

	a.fails(http.StatusBadRequest, "escolha sabor", "POST", "/api/tables/1/items", a.admin, line{"items": []line{item(p.ID, 1)}})
	o := a.launch(a.admin, 1, line{"product_id": p.ID, "quantity": 2, "option_ids": []int64{morango, leite}})
	it := o.Items[0]
	eq(t, "texto", it.Options, "Morango, Leite")
	eq(t, "preço unitário", *it.UnitPriceCents, 1500)
	eq(t, "total", *o.TotalCents, 3000)
	a.fails(http.StatusBadRequest, "indisponível", "POST", "/api/tables/1/items", a.admin, line{"items": []line{{"product_id": p.ID, "quantity": 1, "option_ids": []int64{morango, 424242}}}})
}

func TestItemWithoutAreaIsBornDelivered(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	area := a.firstArea()
	drink := a.product("Água", 500)
	dish := a.product("Prato", 2000, area)
	o := a.launch(a.admin, 1, item(drink, 1), item(dish, 1))
	eq(t, "sem local já entregue", o.Items[0].Status, "entregue")
	eq(t, "sem local não tem estados", o.Items[0].Tracked, false)
	eq(t, "com local pendente", o.Items[1].Status, "pendente")
	eq(t, "com local tem estados", o.Items[1].Tracked, true)
	eq(t, "mesmo lançamento", o.Items[0].Launch, o.Items[1].Launch)
	again := a.launch(a.admin, 1, item(drink, 1))
	if again.Items[2].Launch == o.Items[0].Launch {
		t.Fatal("envio novo é outro lançamento")
	}
}

func TestMoneyIsHiddenFromFloorAndKitchen(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	p := a.product("Chopp", 1234)
	g := a.waiter()
	verTotal, _ := a.employee("garcom", line{"perms": []string{"lancar", "ver_total"}})
	cozinha, _ := a.employee("cozinha", nil)
	var launched struct {
		Order map[string]any `json:"order"`
	}
	a.want(http.StatusCreated, "POST", "/api/tables/1/items", g, line{"items": []line{item(p, 1)}}, &launched)
	if _, leak := launched.Order["total_cents"]; leak {
		t.Fatalf("resposta do lançamento expõe valor: %v", launched.Order)
	}
	id := int64(launched.Order["id"].(float64))
	for name, tok := range map[string]string{"garçom": g, "produção": cozinha} {
		_, body := a.do("GET", fmt.Sprintf("/api/orders/%d", id), tok, nil)
		if strings.Contains(string(body), "1234") || strings.Contains(string(body), "total_cents") {
			t.Errorf("%s vê valor: %s", name, body)
		}
		_, body = a.do("GET", "/api/tables", tok, nil)
		if strings.Contains(string(body), "total_cents") {
			t.Errorf("%s vê total no mapa: %s", name, body)
		}
		_, body = a.do("GET", "/api/tables/1", tok, nil)
		if strings.Contains(string(body), "1234") {
			t.Errorf("%s vê valor na mesa: %s", name, body)
		}
	}
	var o Order
	a.ok("GET", fmt.Sprintf("/api/orders/%d", id), verTotal, nil, &o)
	if o.TotalCents == nil || o.Items[0].UnitPriceCents != nil || o.Payments != nil {
		t.Errorf("ver_total mostra só o total: %+v", o)
	}
}

func TestItemStatusFlow(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	dish := a.product("Prato", 2000, a.firstArea())
	g := a.waiter()
	o := a.launch(g, 1, item(dish, 1))
	it := o.Items[0]
	path := fmt.Sprintf("/api/orders/%d/items/%d", o.ID, it.ID)
	cozinha, _ := a.employee("cozinha", nil)

	var out Order
	a.ok("PATCH", path, cozinha, line{"status": "preparando"}, &out)
	eq(t, "preparando", out.Items[0].Status, "preparando")
	a.fails(http.StatusBadRequest, "status inválido", "PATCH", path, cozinha, line{"status": "cancelado"})
	a.fails(http.StatusBadRequest, "status inválido", "PATCH", path, cozinha, line{"status": "voando"})
	a.ok("PATCH", path, cozinha, line{"status": "pronto"}, &out)
	eq(t, "pronto", out.Items[0].Status, "pronto")

	var floor Floor0
	a.ok("GET", "/api/tables", g, nil, &floor)
	eq(t, "contagem de prontos", floor.Open[0].ReadyCount, 1)

	// O garçom da mesa recebe o aviso; os outros não.
	var notices struct {
		Notices []Notice `json:"notices"`
	}
	a.ok("GET", "/api/notices?after=0", g, nil, &notices)
	eq(t, "aviso de pronto", len(notices.Notices), 1)
	eq(t, "tipo", notices.Notices[0].Kind, "pronto")
	outro := a.waiter()
	a.ok("GET", "/api/notices?after=0", outro, nil, &notices)
	eq(t, "outro garçom não vê", len(notices.Notices), 0)
	a.ok("GET", "/api/notices?after=0", cozinha, nil, &notices)
	eq(t, "produção não recebe avisos", len(notices.Notices), 0)

	a.ok("PATCH", path, g, line{"status": "entregue"}, &out)
	eq(t, "entregue", out.Items[0].Status, "entregue")
	var active []ActiveItem
	a.ok("GET", "/api/items", a.admin, nil, &active)
	eq(t, "entregue sai da lista", len(active), 0)
}

func TestMultiAreaItemIsReadyOnlyWhenAllFinish(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	k, b := a.firstArea(), a.area("Bar")
	combo := a.product("Combo", 3000, k, b)
	cozK, _ := a.employee("cozinha", line{"area_id": k})
	cozB, _ := a.employee("cozinha", line{"area_id": b})
	o := a.launch(a.admin, 1, item(combo, 1))
	path := fmt.Sprintf("/api/orders/%d/items/%d", o.ID, o.Items[0].ID)

	var out Order
	a.ok("PATCH", path, cozK, line{"status": "pronto"}, &out)
	eq(t, "falta o bar", out.Items[0].Status, "preparando")
	a.ok("PATCH", path, cozB, line{"status": "preparando"}, &out)
	eq(t, "ainda preparando", out.Items[0].Status, "preparando")
	eq(t, "sem aviso antes da hora", a.count(`SELECT COUNT(*) FROM notices WHERE kind = 'pronto'`), 0)
	a.ok("PATCH", path, cozB, line{"status": "pronto"}, &out)
	eq(t, "tudo pronto", out.Items[0].Status, "pronto")
	eq(t, "um aviso", a.count(`SELECT COUNT(*) FROM notices WHERE kind = 'pronto'`), 1)

	var list []ActiveItem
	a.ok("GET", "/api/items?kitchen=1", cozK, nil, &list)
	eq(t, "cozinha só vê a sua linha", len(list), 1)
	eq(t, "área", list[0].AreaID, k)
	if list[0].Also != "Bar" {
		t.Errorf("a linha diz quem mais faz: %q", list[0].Also)
	}
	a.ok("GET", "/api/items?kitchen=1", a.admin, nil, &list)
	eq(t, "gerente vê as duas", len(list), 2)
}

func TestKitchenCannotTouchOtherArea(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	k, b := a.firstArea(), a.area("Bar")
	dish := a.product("Prato", 2000, k)
	barra, _ := a.employee("cozinha", line{"area_id": b})
	o := a.launch(a.admin, 1, item(dish, 1))
	path := fmt.Sprintf("/api/orders/%d/items/%d", o.ID, o.Items[0].ID)
	a.fails(http.StatusForbidden, "outra área", "PATCH", path, barra, line{"status": "pronto"})
	a.fails(http.StatusForbidden, "outra área", "POST", path+"/refuse", barra, line{"quantity": 1, "reason": "acabou"})
	var list []ActiveItem
	a.ok("GET", "/api/items?kitchen=1", barra, nil, &list)
	eq(t, "não aparece no bar", len(list), 0)
}

func TestWaiterProductionPermission(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	k, b := a.firstArea(), a.area("Bar")
	dish := a.product("Prato", 2000, k)
	o := a.launch(a.admin, 1, item(dish, 1))
	path := fmt.Sprintf("/api/orders/%d/items/%d", o.ID, o.Items[0].ID)
	sem := a.waiter()
	com, _ := a.employee("garcom", line{"perms": []string{"producao"}, "view_areas": []int64{k}})
	outra, _ := a.employee("garcom", line{"perms": []string{"producao"}, "view_areas": []int64{b}})

	a.fails(http.StatusForbidden, "produção", "PATCH", path, sem, line{"status": "preparando", "area_id": k})
	a.fails(http.StatusForbidden, "produção", "PATCH", path, outra, line{"status": "preparando", "area_id": k})
	a.ok("PATCH", path, com, line{"status": "preparando", "area_id": k}, nil)
	a.fails(http.StatusForbidden, "produção", "POST", path+"/refuse", sem, line{"quantity": 1, "reason": "acabou", "area_id": k})

	var list []ActiveItem
	a.ok("GET", "/api/items?kitchen=1", sem, nil, &list)
	eq(t, "garçom sem área não vê a produção", len(list), 0)
	a.ok("GET", "/api/items?kitchen=1", com, nil, &list)
	eq(t, "garçom da área vê", len(list), 1)
}

func TestSkipDelivery(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	dish := a.product("Prato", 2000, a.firstArea())
	first := a.launch(a.admin, 1, item(dish, 1))
	a.ok("PATCH", fmt.Sprintf("/api/orders/%d/items/%d", first.ID, first.Items[0].ID), a.admin, line{"status": "pronto"}, nil)
	var s Settings
	a.ok("GET", "/api/settings", a.admin, nil, &s)
	s.SkipDelivery = true
	a.ok("PUT", "/api/settings", a.admin, s, nil)
	eq(t, "o que estava pronto foi entregue", a.order(first.ID).Items[0].Status, "entregue")
	o := a.launch(a.admin, 2, item(dish, 1))
	var out Order
	a.ok("PATCH", fmt.Sprintf("/api/orders/%d/items/%d", o.ID, o.Items[0].ID), a.admin, line{"status": "pronto"}, &out)
	eq(t, "pronto já conta como entregue", out.Items[0].Status, "entregue")
	eq(t, "o aviso de pronto continua", a.count(`SELECT COUNT(*) FROM notices WHERE kind = 'pronto' AND table_number = 2`), 1)
}

func TestRefuseItem(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	dish := a.product("Prato", 2000, a.firstArea())
	cozinha, _ := a.employee("cozinha", nil)
	g := a.waiter()
	o := a.launch(g, 1, item(dish, 3))
	path := fmt.Sprintf("/api/orders/%d/items/%d", o.ID, o.Items[0].ID)

	a.fails(http.StatusBadRequest, "motivo", "POST", path+"/refuse", cozinha, line{"quantity": 1, "reason": "  "})
	a.fails(http.StatusBadRequest, "de 1 a 3", "POST", path+"/refuse", cozinha, line{"quantity": 4, "reason": "acabou"})
	a.fails(http.StatusBadRequest, "de 1 a 3", "POST", path+"/refuse", cozinha, line{"quantity": 0, "reason": "acabou"})
	a.want(http.StatusNoContent, "POST", path+"/refuse", cozinha, line{"quantity": 1, "reason": "acabou"}, nil)
	now := a.order(o.ID)
	eq(t, "parcial continua pendente", now.Items[0].Status, "pendente")
	eq(t, "total cai", *now.TotalCents, 4000)
	eq(t, "motivo", now.Items[0].CancelReason, "Recusado na produção: acabou")

	var notices struct {
		Notices []Notice `json:"notices"`
	}
	a.ok("GET", "/api/notices?after=0", g, nil, &notices)
	eq(t, "todos veem a recusa", len(notices.Notices), 1)
	if !strings.Contains(notices.Notices[0].Text, "1× Prato recusado: acabou") {
		t.Errorf("texto: %s", notices.Notices[0].Text)
	}
	a.want(http.StatusNoContent, "POST", path+"/refuse", cozinha, line{"quantity": 2, "reason": "acabou"}, nil)
	eq(t, "tudo recusado", a.order(o.ID).Items[0].Status, "cancelado")

	done := a.launch(g, 2, item(dish, 1))
	dpath := fmt.Sprintf("/api/orders/%d/items/%d", done.ID, done.Items[0].ID)
	a.ok("PATCH", dpath, cozinha, line{"status": "pronto"}, nil)
	a.fails(http.StatusConflict, "já saiu", "POST", dpath+"/refuse", cozinha, line{"quantity": 1, "reason": "x"})
}

func TestCallWaiterNotices(t *testing.T) {
	a := newApp(t)
	cozinha, _ := a.employee("cozinha", nil)
	alvo, id := a.employee("garcom", nil)
	outro := a.waiter()
	a.fails(http.StatusBadRequest, "mesa inválida", "POST", "/api/kitchen/call", cozinha, line{"table_number": -1})
	a.fails(http.StatusBadRequest, "não está disponível", "POST", "/api/kitchen/call", cozinha, line{"waiter_id": 9999})
	a.fails(http.StatusBadRequest, "área", "POST", "/api/kitchen/call", cozinha, line{"area_id": 9999})
	a.want(http.StatusNoContent, "POST", "/api/kitchen/call", cozinha, line{"table_number": 3, "text": "prato pronto", "waiter_id": id}, nil)

	var got struct {
		Last    int64    `json:"last"`
		Notices []Notice `json:"notices"`
	}
	a.ok("GET", "/api/notices?after=0", outro, nil, &got)
	eq(t, "só o chamado vê", len(got.Notices), 0)
	a.ok("GET", "/api/notices?after=0", alvo, nil, &got)
	eq(t, "chamado", len(got.Notices), 1)
	eq(t, "origem", got.Notices[0].Source, "Cozinha")

	a.want(http.StatusNoContent, "POST", "/api/kitchen/call", cozinha, line{"text": "alguém"}, nil)
	a.ok("GET", "/api/notices?after=0", outro, nil, &got)
	eq(t, "chamado para todos", len(got.Notices), 1)
	a.ok("GET", "/api/notices", outro, nil, &got)
	eq(t, "aparelho novo não recebe avisos antigos", len(got.Notices), 0)
	if got.Last == 0 {
		t.Fatal("mas sabe onde a lista está")
	}
	a.ok("GET", fmt.Sprintf("/api/notices?after=%d", got.Last), alvo, nil, &got)
	eq(t, "depois do último não vem nada", len(got.Notices), 0)
}

func TestKitchenHistoryHasNoMoney(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	dish := a.product("Prato", 2345, a.firstArea())
	cozinha, _ := a.employee("cozinha", nil)
	o := a.launch(a.admin, 1, item(dish, 1))
	a.ok("PATCH", fmt.Sprintf("/api/orders/%d/items/%d", o.ID, o.Items[0].ID), cozinha, line{"status": "pronto"}, nil)
	var list []KitchenRecord
	a.ok("GET", "/api/kitchen/history", cozinha, nil, &list)
	eq(t, "registro", len(list), 1)
	_, body := a.do("GET", "/api/kitchen/history", cozinha, nil)
	if strings.Contains(string(body), "2345") {
		t.Fatalf("histórico da produção com valor: %s", body)
	}
	a.fails(http.StatusBadRequest, "período", "GET", "/api/kitchen/history?from=2026-13-99&to=ontem", cozinha, nil)
	a.fails(http.StatusBadRequest, "período", "GET", "/api/kitchen/history?from=2026-02-02&to=2026-02-01", cozinha, nil)
}
