package main

import (
	"fmt"
	"net/http"
	"strings"
	"testing"
)

// setup: caixa aberto com R$ 100 de fundo e mesa 1 com R$ 100 em itens.
func billSetup(t *testing.T) (*app, Order, int64) {
	a := newApp(t)
	a.openCash(10000)
	p := a.product("Prato", 5000)
	return a, a.launch(a.admin, 1, item(p, 2)), p
}

func closePath(id int64) string { return fmt.Sprintf("/api/orders/%d/close", id) }

func TestCloseExactCash(t *testing.T) {
	a, o, _ := billSetup(t)
	out := a.closeOrder(o.ID, line{"payments": []line{a.pay(a.cash, 10000)}})
	eq(t, "status", out.Order.Status, "closed")
	eq(t, "sem troco", out.Change, 0)
	c := a.cashNow()
	eq(t, "vendas", c.SalesCents, 10000)
	eq(t, "gaveta", c.ExpectedCents, 20000)
	eq(t, "contas", c.Orders, 1)
	var floor Floor0
	a.ok("GET", "/api/tables", a.admin, nil, &floor)
	eq(t, "a mesa volta a ficar livre", len(floor.Open), 0)
	again := a.launch(a.admin, 1, item(a.product("Água", 100), 1))
	if again.ID == o.ID {
		t.Fatal("mesa reaberta precisa de outra comanda")
	}
}

func TestCloseValidation(t *testing.T) {
	a, o, _ := billSetup(t)
	path := closePath(o.ID)
	cases := []struct {
		name string
		body line
		msg  string
	}{
		{"sem pagar", line{}, "faltam R$ 100,00"},
		{"pago a menos", line{"payments": []line{a.pay(a.cash, 9999)}}, "faltam R$ 0,01"},
		{"desconto negativo", line{"discount_cents": -1, "payments": []line{a.pay(a.cash, 10000)}}, "desconto"},
		{"desconto maior que a conta", line{"discount_cents": 10001}, "desconto"},
		{"serviço negativo", line{"service_cents": -1, "payments": []line{a.pay(a.cash, 10000)}}, "taxa"},
		{"serviço acima de 30%", line{"service_cents": 3001, "payments": []line{a.pay(a.cash, 20000)}}, "30%"},
		{"gorjeta negativa", line{"tip_cents": -1, "payments": []line{a.pay(a.cash, 10000)}}, "gorjeta"},
		{"forma inexistente", line{"payments": []line{{"method_id": 9999, "amount_cents": 10000}}}, "forma de pagamento"},
		{"valor zero", line{"payments": []line{a.pay(a.cash, 0), a.pay(a.cash, 10000)}}, "forma de pagamento"},
		{"valor negativo", line{"payments": []line{a.pay(a.cash, -5), a.pay(a.cash, 10005)}}, "forma de pagamento"},
		{"valor absurdo", line{"payments": []line{a.pay(a.cash, maxCents+1)}}, "forma de pagamento"},
	}
	for _, c := range cases {
		got, body := a.do("POST", path, a.admin, c.body)
		if got != http.StatusBadRequest || !strings.Contains(string(body), c.msg) {
			t.Errorf("%s: %d %s (esperado %q)", c.name, got, body, c.msg)
		}
	}
	eq(t, "a conta continua aberta", a.order(o.ID).Status, "open")
	eq(t, "nenhum pagamento gravado", a.count(`SELECT COUNT(*) FROM order_payments`), 0)
}

func TestDoubleCloseIsRefused(t *testing.T) {
	a, o, _ := billSetup(t)
	a.closeOrder(o.ID, line{"payments": []line{a.pay(a.cash, 10000)}})
	a.fails(http.StatusConflict, "já está fechada", "POST", closePath(o.ID), a.admin, line{"payments": []line{a.pay(a.cash, 10000)}})
	eq(t, "um pagamento só", a.count(`SELECT COUNT(*) FROM order_payments`), 1)
	eq(t, "gaveta não dobra", a.cashNow().ExpectedCents, 20000)
	a.fails(http.StatusNotFound, "não encontrada", "POST", closePath(9999), a.admin, line{})
}

func TestDiscountServiceAndTip(t *testing.T) {
	a, o, _ := billSetup(t)
	out := a.closeOrder(o.ID, line{"discount_cents": 1000, "service_cents": 1000, "tip_cents": 500, "payments": []line{a.pay(a.card, 10000)}})
	eq(t, "total: subtotal − desconto + serviço", *out.Order.TotalCents, 10000)
	eq(t, "gorjeta anotada", *out.Order.TipCents, 500)
	c := a.cashNow()
	eq(t, "vendas sem gorjeta", c.SalesCents, 10000)
	eq(t, "gorjeta do turno", c.TipsCents, 500)
	eq(t, "desconto do turno", c.DiscountCents, 1000)
	eq(t, "serviço do turno", c.ServiceCents, 1000)
	eq(t, "cartão não entra na gaveta", c.ExpectedCents, 10000)
}

func TestServiceLimitIs30PercentOfSubtotal(t *testing.T) {
	a, o, _ := billSetup(t)
	out := a.closeOrder(o.ID, line{"service_cents": 3000, "payments": []line{a.pay(a.card, 13000)}})
	eq(t, "30% exatos passam", *out.Order.ServiceCents, 3000)
}

func TestFullDiscountClosesWithoutPayment(t *testing.T) {
	a, o, _ := billSetup(t)
	out := a.closeOrder(o.ID, line{"discount_cents": 10000})
	eq(t, "total", *out.Order.TotalCents, 0)
	eq(t, "fechada", out.Order.Status, "closed")
}

func TestCashChangeLeavesOnlyTheBillInDrawer(t *testing.T) {
	a, o, _ := billSetup(t)
	out := a.closeOrder(o.ID, line{"payments": []line{a.pay(a.cash, 15000)}})
	eq(t, "troco", out.Change, 5000)
	eq(t, "pagamento gravado sem o troco", a.count(`SELECT amount_cents FROM order_payments`), 10000)
	eq(t, "gaveta", a.cashNow().ExpectedCents, 20000)
	eq(t, "sem sangria automática", a.count(`SELECT COUNT(*) FROM cash_moves`), 0)
}

func TestOverpaidOnCardBecomesAutomaticWithdrawal(t *testing.T) {
	a, o, _ := billSetup(t)
	out := a.closeOrder(o.ID, line{"payments": []line{a.pay(a.card, 12000)}})
	eq(t, "troco", out.Change, 2000)
	c := a.cashNow()
	eq(t, "sai da gaveta", c.ExpectedCents, 8000)
	eq(t, "sangria", c.WithdrawCents, 2000)
	eq(t, "movimentos", len(c.Moves), 1)
	if !strings.Contains(c.Moves[0].Reason, "mesa 01") {
		t.Errorf("motivo: %s", c.Moves[0].Reason)
	}
	eq(t, "vendas pelo total da conta", c.SalesCents, 10000)
}

func TestSplitPaymentWithChange(t *testing.T) {
	a, o, _ := billSetup(t)
	out := a.closeOrder(o.ID, line{"payments": []line{a.pay(a.card, 7000), a.pay(a.cash, 5000)}})
	eq(t, "troco", out.Change, 2000)
	eq(t, "nome das formas", *out.Order.Payment, a.card.Name+" + "+a.cash.Name)
	c := a.cashNow()
	eq(t, "dinheiro fica sem o troco", c.CashSalesCents, 3000)
	eq(t, "gaveta", c.ExpectedCents, 13000)
	eq(t, "sem sangria: o troco saiu do dinheiro", c.WithdrawCents, 0)
}

func TestChangeBiggerThanCashReceived(t *testing.T) {
	a, o, _ := billSetup(t)
	out := a.closeOrder(o.ID, line{"payments": []line{a.pay(a.card, 11000), a.pay(a.cash, 500)}})
	eq(t, "troco", out.Change, 1500)
	c := a.cashNow()
	eq(t, "todo o dinheiro volta como troco", c.CashSalesCents, 0)
	eq(t, "o resto é sangria", c.WithdrawCents, 1000)
	eq(t, "gaveta", c.ExpectedCents, 9000)
}

func TestCloseIgnoresCanceledItems(t *testing.T) {
	a, o, _ := billSetup(t)
	a.ok("POST", fmt.Sprintf("/api/orders/%d/items/%d/cancel", o.ID, o.Items[0].ID), a.admin, line{"quantity": 1, "reason": "erro"}, nil)
	a.fails(http.StatusBadRequest, "", "POST", closePath(o.ID), a.admin, line{"payments": []line{a.pay(a.cash, 4999)}})
	out := a.closeOrder(o.ID, line{"payments": []line{a.pay(a.cash, 5000)}})
	eq(t, "total", *out.Order.TotalCents, 5000)
}

func TestCancelItem(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	dish := a.product("Prato", 2000, a.firstArea())
	o := a.launch(a.admin, 1, item(dish, 3))
	path := fmt.Sprintf("/api/orders/%d/items/%d/cancel", o.ID, o.Items[0].ID)
	a.fails(http.StatusBadRequest, "de 1 a 3", "POST", path, a.admin, line{"quantity": 4})
	a.fails(http.StatusBadRequest, "de 1 a 3", "POST", path, a.admin, line{"quantity": 0})
	a.ok("POST", path, a.admin, line{"quantity": 1, "reason": "erro"}, nil)
	now := a.order(o.ID)
	eq(t, "cancelou 1", now.Items[0].CanceledQty, 1)
	eq(t, "continua pendente", now.Items[0].Status, "pendente")
	eq(t, "total", *now.TotalCents, 4000)
	a.fails(http.StatusBadRequest, "de 1 a 2", "POST", path, a.admin, line{"quantity": 3})
	a.ok("POST", path, a.admin, line{"quantity": 1}, nil)
	eq(t, "sem motivo não suja o texto", a.order(o.ID).Items[0].CancelReason, "erro")
	a.ok("POST", path, a.admin, line{"quantity": 1, "reason": "outro"}, nil)
	now = a.order(o.ID)
	eq(t, "tudo cancelado", now.Items[0].Status, "cancelado")
	eq(t, "motivos acumulam", now.Items[0].CancelReason, "erro; outro")
	eq(t, "total zerado", *now.TotalCents, 0)
	a.fails(http.StatusBadRequest, "de 1 a 0", "POST", path, a.admin, line{"quantity": 1})
	a.fails(http.StatusNotFound, "não encontrado", "POST", fmt.Sprintf("/api/orders/%d/items/9999/cancel", o.ID), a.admin, line{"quantity": 1})
	var active []ActiveItem
	a.ok("GET", "/api/items", a.admin, nil, &active)
	eq(t, "sai da produção", len(active), 0)
}

func TestCancelItemFromAnotherOrderIsRefused(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	p := a.product("Prato", 2000)
	one := a.launch(a.admin, 1, item(p, 1))
	two := a.launch(a.admin, 2, item(p, 1))
	a.fails(http.StatusNotFound, "", "POST", fmt.Sprintf("/api/orders/%d/items/%d/cancel", one.ID, two.Items[0].ID), a.admin, line{"quantity": 1})
	eq(t, "o outro item fica intacto", a.order(two.ID).Items[0].CanceledQty, 0)
}

func TestCancelTableWithoutReason(t *testing.T) {
	a, o, _ := billSetup(t)
	var out map[string]any
	a.ok("POST", fmt.Sprintf("/api/orders/%d/cancel", o.ID), a.admin, line{}, &out)
	now := a.order(o.ID)
	eq(t, "fechada", now.Status, "closed")
	eq(t, "marcada", *now.Payment, "Mesa cancelada")
	eq(t, "itens cancelados", now.Items[0].Status, "cancelado")
	eq(t, "sem motivo escrito", now.Items[0].CancelReason, "")
	c := a.cashNow()
	eq(t, "fora das vendas", c.SalesCents, 0)
	eq(t, "conta como cancelamento", c.CanceledUnits, 2)
	eq(t, "valor cancelado", c.CanceledCents, 10000)
	a.fails(http.StatusConflict, "já está fechada", "POST", fmt.Sprintf("/api/orders/%d/cancel", o.ID), a.admin, line{})
}

func TestCancelTableKeepsReason(t *testing.T) {
	a, o, _ := billSetup(t)
	a.ok("POST", fmt.Sprintf("/api/orders/%d/cancel", o.ID), a.admin, line{"reason": "cliente foi embora"}, nil)
	eq(t, "motivo", a.order(o.ID).Items[0].CancelReason, "cliente foi embora")
}

func TestCancelTableWithAdvances(t *testing.T) {
	a, o, _ := billSetup(t)
	a.want(http.StatusCreated, "POST", fmt.Sprintf("/api/orders/%d/advances", o.ID), a.admin, line{"method_id": a.cash.ID, "amount_cents": 3000}, nil)
	eq(t, "gaveta com o adiantamento", a.cashNow().ExpectedCents, 13000)
	path := fmt.Sprintf("/api/orders/%d/cancel", o.ID)
	garcom, _ := a.employee("garcom", line{"perms": []string{"cancelar"}})
	a.fails(http.StatusForbidden, "só o caixa", "POST", path, garcom, line{"cancel_advances": true})
	a.fails(http.StatusConflict, "confirme", "POST", path, a.admin, line{})
	eq(t, "continua aberta", a.order(o.ID).Status, "open")
	a.ok("POST", path, a.admin, line{"cancel_advances": true}, nil)
	eq(t, "dinheiro volta ao cliente", a.cashNow().ExpectedCents, 10000)
}

func TestReleaseEmptyTable(t *testing.T) {
	a, o, _ := billSetup(t)
	path := fmt.Sprintf("/api/orders/%d", o.ID)
	a.fails(http.StatusConflict, "itens na conta", "POST", path+"/release", a.admin, nil)
	a.ok("POST", fmt.Sprintf("%s/items/%d/cancel", path, o.Items[0].ID), a.admin, line{"quantity": 2}, nil)
	a.want(http.StatusNoContent, "POST", path+"/release", a.admin, nil, nil)
	eq(t, "com histórico, fica guardada", a.order(o.ID).Status, "closed")
}

func TestRequestBillClearsOnNewOrder(t *testing.T) {
	a, o, p := billSetup(t)
	var out struct {
		Order Order `json:"order"`
	}
	a.ok("POST", fmt.Sprintf("/api/orders/%d/request-bill", o.ID), a.admin, nil, &out)
	if out.Order.BillRequestedAt == nil {
		t.Fatal("a conta foi pedida")
	}
	again := a.launch(a.admin, 1, item(p, 1))
	if again.BillRequestedAt != nil {
		t.Fatal("pedido novo apaga o pedido de conta")
	}
}

func TestAdvances(t *testing.T) {
	a, o, _ := billSetup(t)
	path := fmt.Sprintf("/api/orders/%d/advances", o.ID)
	a.fails(http.StatusBadRequest, "vai até R$ 100,00", "POST", path, a.admin, line{"method_id": a.cash.ID, "amount_cents": 10001})
	a.fails(http.StatusBadRequest, "vai até", "POST", path, a.admin, line{"method_id": a.cash.ID, "amount_cents": 0})
	a.fails(http.StatusBadRequest, "forma de pagamento", "POST", path, a.admin, line{"method_id": 9999, "amount_cents": 100})
	a.fails(http.StatusBadRequest, "nome longo", "POST", path, a.admin, line{"method_id": a.cash.ID, "amount_cents": 100, "payer_name": strings.Repeat("x", 61)})

	var res struct {
		Order Order `json:"order"`
	}
	a.want(http.StatusCreated, "POST", path, a.admin, line{"method_id": a.cash.ID, "amount_cents": 3000, "payer_name": "João"}, &res)
	eq(t, "pago", *res.Order.PaidCents, 3000)
	eq(t, "nome", res.Order.Advances[0].PayerName, "João")
	c := a.cashNow()
	eq(t, "entra na gaveta na hora", c.ExpectedCents, 13000)
	eq(t, "mas ainda não é venda", c.SalesCents, 0)
	eq(t, "dinheiro de mesa aberta", c.OpenCashAdvance, 3000)
	a.fails(http.StatusBadRequest, "vai até R$ 70,00", "POST", path, a.admin, line{"method_id": a.cash.ID, "amount_cents": 7001})

	a.fails(http.StatusBadRequest, "faltam R$ 70,00", "POST", closePath(o.ID), a.admin, line{})
	out := a.closeOrder(o.ID, line{"payments": []line{a.pay(a.card, 7000)}})
	eq(t, "fechada", out.Order.Status, "closed")
	c = a.cashNow()
	eq(t, "venda completa", c.SalesCents, 10000)
	eq(t, "gaveta só com o adiantamento", c.ExpectedCents, 13000)
}

func TestAdvanceCanPayEverything(t *testing.T) {
	a, o, _ := billSetup(t)
	path := fmt.Sprintf("/api/orders/%d/advances", o.ID)
	a.want(http.StatusCreated, "POST", path, a.admin, line{"method_id": a.card.ID, "amount_cents": 10000}, nil)
	a.fails(http.StatusBadRequest, "toda paga", "POST", path, a.admin, line{"method_id": a.card.ID, "amount_cents": 1})
	a.fails(http.StatusConflict, "itens na conta", "POST", fmt.Sprintf("/api/orders/%d/release", o.ID), a.admin, nil)
	out := a.closeOrder(o.ID, line{})
	eq(t, "fecha sem pagamento novo", out.Order.Status, "closed")
	eq(t, "sem troco", out.Change, 0)
	eq(t, "um pagamento", a.count(`SELECT COUNT(*) FROM order_payments WHERE canceled_at IS NULL`), 1)
}

func TestCancelAdvance(t *testing.T) {
	a, o, _ := billSetup(t)
	path := fmt.Sprintf("/api/orders/%d/advances", o.ID)
	var res struct {
		Order Order `json:"order"`
	}
	a.want(http.StatusCreated, "POST", path, a.admin, line{"method_id": a.cash.ID, "amount_cents": 3000}, &res)
	id := res.Order.Advances[0].ID
	a.ok("POST", fmt.Sprintf("%s/%d/cancel", path, id), a.admin, line{"reason": "errado"}, nil)
	now := a.order(o.ID)
	eq(t, "fora do pago", *now.PaidCents, 0)
	eq(t, "fica no histórico", len(now.Advances), 1)
	eq(t, "motivo", now.Advances[0].CancelReason, "errado")
	eq(t, "gaveta volta", a.cashNow().ExpectedCents, 10000)
	a.fails(http.StatusNotFound, "já cancelado", "POST", fmt.Sprintf("%s/%d/cancel", path, id), a.admin, line{})
}

// A conta diminuiu depois do adiantamento: o que sobra volta como troco, e a gaveta acompanha.
func TestBillShrinksAfterCashAdvance(t *testing.T) {
	a, o, _ := billSetup(t)
	a.want(http.StatusCreated, "POST", fmt.Sprintf("/api/orders/%d/advances", o.ID), a.admin, line{"method_id": a.cash.ID, "amount_cents": 8000}, nil)
	a.ok("POST", fmt.Sprintf("/api/orders/%d/items/%d/cancel", o.ID, o.Items[0].ID), a.admin, line{"quantity": 1}, nil)
	out := a.closeOrder(o.ID, line{})
	eq(t, "total", *out.Order.TotalCents, 5000)
	eq(t, "troco", out.Change, 3000)
	c := a.cashNow()
	eq(t, "só o valor da conta fica", c.CashSalesCents, 5000)
	eq(t, "gaveta", c.ExpectedCents, 15000)
	eq(t, "sem sangria", c.WithdrawCents, 0)
}

func TestBillEmptiedAfterCashAdvanceReturnsItWhole(t *testing.T) {
	a, o, _ := billSetup(t)
	a.want(http.StatusCreated, "POST", fmt.Sprintf("/api/orders/%d/advances", o.ID), a.admin, line{"method_id": a.cash.ID, "amount_cents": 8000}, nil)
	a.ok("POST", fmt.Sprintf("/api/orders/%d/items/%d/cancel", o.ID, o.Items[0].ID), a.admin, line{"quantity": 2}, nil)
	out := a.closeOrder(o.ID, line{})
	eq(t, "troco", out.Change, 8000)
	eq(t, "adiantamento devolvido", a.count(`SELECT COUNT(*) FROM order_payments WHERE canceled_at IS NOT NULL AND cancel_reason = 'Devolvido como troco'`), 1)
	eq(t, "gaveta sem ele", a.cashNow().ExpectedCents, 10000)
}

func TestBillShrinksAfterCardAdvance(t *testing.T) {
	a, o, _ := billSetup(t)
	a.want(http.StatusCreated, "POST", fmt.Sprintf("/api/orders/%d/advances", o.ID), a.admin, line{"method_id": a.card.ID, "amount_cents": 8000}, nil)
	a.ok("POST", fmt.Sprintf("/api/orders/%d/items/%d/cancel", o.ID, o.Items[0].ID), a.admin, line{"quantity": 1}, nil)
	out := a.closeOrder(o.ID, line{})
	eq(t, "troco", out.Change, 3000)
	c := a.cashNow()
	eq(t, "troco do cartão sai da gaveta", c.WithdrawCents, 3000)
	eq(t, "gaveta", c.ExpectedCents, 7000)
}

// Invariante: a gaveta esperada é sempre fundo + dinheiro recebido − troco + suprimentos − sangrias,
// e o dinheiro por forma de pagamento nunca passa do total das vendas com os adiantamentos.
func TestDrawerBalancesAcrossAFullShift(t *testing.T) {
	a := newApp(t)
	a.openCash(20000)
	p := a.product("Prato", 3000)
	drawer := int64(20000)

	one := a.launch(a.admin, 1, item(p, 2)) // 6000: tudo em dinheiro, com troco
	a.closeOrder(one.ID, line{"payments": []line{a.pay(a.cash, 7000)}})
	drawer += 6000

	two := a.launch(a.admin, 2, item(p, 1)) // 3000: cartão
	a.closeOrder(two.ID, line{"payments": []line{a.pay(a.card, 3000)}})

	three := a.launch(a.admin, 3, item(p, 3)) // 9000: adiantamento em dinheiro + cartão
	a.want(http.StatusCreated, "POST", fmt.Sprintf("/api/orders/%d/advances", three.ID), a.admin, line{"method_id": a.cash.ID, "amount_cents": 2000}, nil)
	drawer += 2000
	a.closeOrder(three.ID, line{"payments": []line{a.pay(a.card, 7000)}})

	a.want(http.StatusCreated, "POST", "/api/cash/moves", a.admin, line{"kind": "sangria", "amount_cents": 5000, "reason": "banco"}, nil)
	drawer -= 5000
	a.want(http.StatusCreated, "POST", "/api/cash/moves", a.admin, line{"kind": "suprimento", "amount_cents": 1000}, nil)
	drawer += 1000

	four := a.launch(a.admin, 4, item(p, 1)) // cancelada: não muda nada
	a.ok("POST", fmt.Sprintf("/api/orders/%d/cancel", four.ID), a.admin, line{}, nil)

	five := a.launch(a.admin, 5, item(p, 1)) // cartão a mais: sangria de 500
	a.closeOrder(five.ID, line{"payments": []line{a.pay(a.card, 3500)}})
	drawer -= 500

	c := a.cashNow()
	eq(t, "gaveta", c.ExpectedCents, drawer)
	eq(t, "contas fechadas", c.Orders, 4)
	eq(t, "vendas", c.SalesCents, 6000+3000+9000+3000)
	var sum int64
	for _, m := range c.ByMethod {
		sum += m.Cents
	}
	eq(t, "formas somam vendas + troco de cartão", sum, c.SalesCents+500)

	var closed struct {
		Summary CashSummary `json:"summary"`
	}
	a.ok("POST", "/api/cash/close", a.admin, line{"counted_cents": drawer - 100, "note": "faltou"}, &closed)
	eq(t, "esperado gravado", *closed.Summary.Session.ExpectedCents, drawer)
	eq(t, "contado gravado", *closed.Summary.Session.CountedCents, drawer-100)
}

func TestMoneyCannotOverflow(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	a.fails(http.StatusBadRequest, "preço", "POST", "/api/products", a.admin, line{"name": "x", "price_cents": maxCents + 1})
	p := a.product("Caro", maxCents)
	o := a.launch(a.admin, 1, item(p, 999))
	eq(t, "soma sem estourar", *o.TotalCents, int64(maxCents)*999)
}

// Cartão ou Pix pago a mais tira o troco da gaveta: nunca mais do que ela tem (a gaveta não fica negativa).
func TestChangeFromDrawerLimitedToDrawer(t *testing.T) {
	a, o, _ := billSetup(t)
	drawer := a.cashNow().ExpectedCents
	total := *a.order(o.ID).TotalCents
	a.fails(http.StatusBadRequest, "a gaveta só tem "+brl(drawer), "POST", closePath(o.ID), a.admin, line{"payments": []line{a.pay(a.card, total+drawer+1)}})
	eq(t, "a conta continua aberta", a.order(o.ID).Status, "open")
	out := a.closeOrder(o.ID, line{"payments": []line{a.pay(a.card, total+drawer)}})
	eq(t, "troco de toda a gaveta", out.Change, drawer)
	eq(t, "gaveta zerada, não negativa", a.cashNow().ExpectedCents, 0)
}

func TestBrlNegative(t *testing.T) {
	eq(t, "negativo", brl(-85999), "-R$ 859,99")
	eq(t, "centavos negativos", brl(-5), "-R$ 0,05")
	eq(t, "milhar", brl(123456789), "R$ 1.234.567,89")
}

// Sem controle de gaveta (caixa aberto com R$ 0 e gaveta não conferida): troco de cartão e sangria saem sem limite.
func TestDrawerControlOff(t *testing.T) {
	a, o, _ := billSetup(t)
	var s Settings
	a.ok("GET", "/api/settings", a.admin, nil, &s)
	eq(t, "ligado por padrão", s.DrawerControl, true)
	s.DrawerControl = false
	a.ok("PUT", "/api/settings", a.admin, s, nil)
	drawer := a.cashNow().ExpectedCents
	total := *a.order(o.ID).TotalCents
	out := a.closeOrder(o.ID, line{"payments": []line{a.pay(a.card, total+drawer+5000)}})
	eq(t, "troco além da gaveta", out.Change, drawer+5000)
	eq(t, "gaveta negativa", a.cashNow().ExpectedCents, -5000)
	a.want(http.StatusCreated, "POST", "/api/cash/moves", a.admin, line{"kind": "sangria", "amount_cents": 1000, "reason": "x"}, nil)

	// Ligando de novo, volta a barrar.
	s.DrawerControl = true
	a.ok("PUT", "/api/settings", a.admin, s, nil)
	a.fails(http.StatusBadRequest, "a gaveta deveria ter só -R$ 60,00", "POST", "/api/cash/moves", a.admin, line{"kind": "sangria", "amount_cents": 1000, "reason": "x"})
}
