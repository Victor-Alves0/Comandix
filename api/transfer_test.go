package main

import (
	"fmt"
	"net/http"
	"testing"
)

func transferPath(id int64) string { return fmt.Sprintf("/api/orders/%d/transfer", id) }

type moved struct {
	TableNumber int   `json:"table_number"`
	OrderID     int64 `json:"order_id"`
}

func TestTransferValidation(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	p := a.product("Prato", 1000)
	o := a.launch(a.admin, 1, item(p, 2))
	other := a.launch(a.admin, 2, item(p, 1))
	var s Settings
	a.ok("GET", "/api/settings", a.admin, nil, &s)
	it := o.Items[0].ID
	cases := []struct {
		name string
		body line
		msg  string
	}{
		{"mesa zero", line{"table_number": 0}, "o salão tem"},
		{"mesa além do salão", line{"table_number": s.TableCount + 1}, "o salão tem"},
		{"mesma mesa", line{"table_number": 1}, "outra mesa"},
		{"item de outra mesa", line{"table_number": 3, "items": []line{{"id": other.Items[0].ID, "quantity": 1}}}, "não está nesta mesa"},
		{"quantidade demais", line{"table_number": 3, "items": []line{{"id": it, "quantity": 3}}}, "de 1 a 2"},
		{"quantidade zero", line{"table_number": 3, "items": []line{{"id": it, "quantity": 0}}}, "de 1 a 2"},
		{"item repetido", line{"table_number": 3, "items": []line{{"id": it, "quantity": 1}, {"id": it, "quantity": 1}}}, "não está nesta mesa"},
	}
	for _, c := range cases {
		a.fails(http.StatusBadRequest, c.msg, "POST", transferPath(o.ID), a.admin, c.body)
	}
	eq(t, "nada mudou", a.count(`SELECT COUNT(*) FROM transfers`), 0)
	eq(t, "mesa 3 livre", a.count(`SELECT COUNT(*) FROM orders WHERE table_number = 3`), 0)
}

func TestWholeTransferToFreeTableKeepsOrder(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	p := a.product("Prato", 1000)
	o := a.launch(a.admin, 1, item(p, 2))
	var out moved
	a.ok("POST", transferPath(o.ID), a.admin, line{"table_number": 9}, &out)
	eq(t, "mesma comanda", out.OrderID, o.ID)
	now := a.order(o.ID)
	eq(t, "nova mesa", now.TableNumber, 9)
	eq(t, "registro", len(now.Transfers), 1)
	eq(t, "inteira", now.Transfers[0].Whole, true)
	eq(t, "origem no item", now.Items[0].TransferredFrom, 1)
}

func TestWholeTransferMergesTablesWithAdvances(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	p := a.product("Prato", 1000)
	from := a.launch(a.admin, 1, item(p, 2))
	to := a.launch(a.admin, 2, item(p, 1))
	a.want(http.StatusCreated, "POST", fmt.Sprintf("/api/orders/%d/advances", from.ID), a.admin, line{"method_id": a.cash.ID, "amount_cents": 500}, nil)
	a.ok("POST", fmt.Sprintf("/api/orders/%d/request-bill", to.ID), a.admin, nil, nil)
	var out moved
	a.ok("POST", transferPath(from.ID), a.admin, line{"table_number": 2}, &out)
	eq(t, "destino", out.OrderID, to.ID)
	now := a.order(to.ID)
	eq(t, "total somado", *now.TotalCents, 3000)
	eq(t, "adiantamento acompanha", *now.PaidCents, 500)
	if now.BillRequestedAt != nil {
		t.Fatal("juntar mesas apaga o pedido de conta")
	}
	a.fails(http.StatusNotFound, "", "GET", fmt.Sprintf("/api/orders/%d", from.ID), a.admin, nil)
	eq(t, "só uma comanda aberta", a.count(`SELECT COUNT(*) FROM orders WHERE status = 'open'`), 1)
}

func TestPartialTransferSplitsItem(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	dish := a.product("Prato", 1000, a.firstArea())
	drink := a.product("Água", 300)
	o := a.launch(a.admin, 1, item(dish, 3), item(drink, 1))
	a.ok("PATCH", fmt.Sprintf("/api/orders/%d/items/%d", o.ID, o.Items[0].ID), a.admin, line{"status": "preparando"}, nil)
	var out moved
	a.ok("POST", transferPath(o.ID), a.admin, line{"table_number": 5, "items": []line{{"id": o.Items[0].ID, "quantity": 1}}}, &out)
	if out.OrderID == o.ID {
		t.Fatal("mesa livre e parte da conta: comanda nova")
	}
	src, dst := a.order(o.ID), a.order(out.OrderID)
	eq(t, "origem fica com o resto", *src.TotalCents, 2300)
	eq(t, "destino recebe a parte", *dst.TotalCents, 1000)
	eq(t, "unidades da origem", src.Items[0].Quantity, 2)
	eq(t, "estado acompanha", dst.Items[0].Status, "preparando")
	eq(t, "item segue na produção", dst.Items[0].Tracked, true)
	eq(t, "de onde veio", dst.Items[0].TransferredFrom, 1)
	eq(t, "a origem não muda de marcação", src.Items[0].TransferredFrom, 0)
	eq(t, "valor total conservado", *src.TotalCents+*dst.TotalCents, 3300)
}

func TestTransferEverythingByItemsIsWhole(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	p := a.product("Prato", 1000)
	o := a.launch(a.admin, 1, item(p, 2))
	var out moved
	a.ok("POST", transferPath(o.ID), a.admin, line{"table_number": 4, "items": []line{{"id": o.Items[0].ID, "quantity": 2}}}, &out)
	eq(t, "é a mesa inteira", out.OrderID, o.ID)
	eq(t, "só uma comanda", a.count(`SELECT COUNT(*) FROM orders`), 1)
}

func TestCanceledUnitsStayBehindOnPartialTransfer(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	p := a.product("Prato", 1000)
	o := a.launch(a.admin, 1, item(p, 5), item(a.product("Água", 300), 1))
	a.ok("POST", fmt.Sprintf("/api/orders/%d/items/%d/cancel", o.ID, o.Items[0].ID), a.admin, line{"quantity": 2}, nil)
	a.fails(http.StatusBadRequest, "de 1 a 3", "POST", transferPath(o.ID), a.admin, line{"table_number": 2, "items": []line{{"id": o.Items[0].ID, "quantity": 4}}})
	var out moved
	a.ok("POST", transferPath(o.ID), a.admin, line{"table_number": 2, "items": []line{{"id": o.Items[0].ID, "quantity": 1}}}, &out)
	src, dst := a.order(o.ID), a.order(out.OrderID)
	eq(t, "origem", *src.TotalCents, 2300)
	eq(t, "destino", *dst.TotalCents, 1000)
	eq(t, "cancelados ficam na origem", src.Items[0].CanceledQty, 2)
	eq(t, "destino sem cancelados", dst.Items[0].CanceledQty, 0)
}

// Item inteiro com unidades canceladas: a linha toda vai, e a conta tem que continuar certa.
func TestMoveWholeLineWithCanceledUnits(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	p := a.product("Prato", 1000)
	o := a.launch(a.admin, 1, item(p, 5), item(a.product("Água", 300), 1))
	a.ok("POST", fmt.Sprintf("/api/orders/%d/items/%d/cancel", o.ID, o.Items[0].ID), a.admin, line{"quantity": 2}, nil)
	var out moved
	a.ok("POST", transferPath(o.ID), a.admin, line{"table_number": 2, "items": []line{{"id": o.Items[0].ID, "quantity": 3}}}, &out)
	eq(t, "destino", *a.order(out.OrderID).TotalCents, 3000)
	eq(t, "origem", *a.order(o.ID).TotalCents, 300)
}

func TestTransfersReport(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	p := a.product("Prato", 1000)
	o := a.launch(a.admin, 1, item(p, 2))
	a.ok("POST", transferPath(o.ID), a.admin, line{"table_number": 2, "items": []line{{"id": o.Items[0].ID, "quantity": 1}}}, nil)
	var list []Transfer
	a.ok("GET", "/api/transfers", a.admin, nil, &list)
	eq(t, "uma", len(list), 1)
	eq(t, "de", list[0].FromTable, 1)
	eq(t, "para", list[0].ToTable, 2)
	eq(t, "parcial", list[0].Whole, false)
	eq(t, "item", string(list[0].Items), `[{"quantity":1,"name":"Prato"}]`)
}
