package main

import (
	"fmt"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"
)

const keyA = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
const keyB = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

type launchOut struct {
	Order    Order         `json:"order"`
	Prints   []PrintResult `json:"prints"`
	Replayed bool          `json:"replayed"`
}

func send(a *app, table int, key string, items ...line) (int, launchOut) {
	a.t.Helper()
	var out launchOut
	status, body := a.do("POST", fmt.Sprintf("/api/tables/%d/items", table), a.admin, line{"key": key, "items": items})
	if status == http.StatusCreated {
		decode(a.t, body, &out)
	}
	return status, out
}

// O caso real: o pedido entrou, a resposta se perdeu no Wi-Fi e o garçom enviou de novo.
func TestRepeatedSendDoesNotLaunchTwiceNorPrintTwice(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	pr := startPrinter(t)
	p := a.product("Prato", 1000)
	a.printer(pr.addr, true, false, p)

	status, first := send(a, 1, keyA, item(p, 2))
	eq(t, "primeiro envio", status, http.StatusCreated)
	eq(t, "não é repetição", first.Replayed, false)
	pr.next(t)

	status, again := send(a, 1, keyA, item(p, 2))
	eq(t, "repetição responde como sucesso", status, http.StatusCreated)
	eq(t, "avisa que é repetição", again.Replayed, true)
	eq(t, "mesma comanda", again.Order.ID, first.Order.ID)
	now := a.order(first.Order.ID)
	eq(t, "um item só", len(now.Items), 1)
	eq(t, "conta certa", *now.TotalCents, 2000)
	eq(t, "um cupom só", a.count(`SELECT COUNT(*) FROM print_jobs`), 1)
	pr.silent(t, 200*time.Millisecond)
}

func TestRepeatedSendThroughOrderRouteAfterTableOpened(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	p := a.product("Prato", 1000)
	_, first := send(a, 1, keyA, item(p, 1))
	var out launchOut
	a.want(http.StatusCreated, "POST", fmt.Sprintf("/api/orders/%d/items", first.Order.ID), a.admin, line{"key": keyA, "items": []line{item(p, 1)}}, &out)
	eq(t, "a tela já via a mesa aberta: ainda é repetição", out.Replayed, true)
	eq(t, "um item", len(a.order(first.Order.ID).Items), 1)
}

// Mesmo código em outro pedido: não pode somar, nem responder como se tivesse lançado.
func TestSameKeyWithOtherContentIsRefused(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	p, q := a.product("Prato", 1000), a.product("Doce", 300)
	_, first := send(a, 1, keyA, item(p, 1))
	for name, c := range map[string]struct {
		table int
		items []line
	}{
		"outra mesa":       {2, []line{item(p, 1)}},
		"outro produto":    {1, []line{item(q, 1)}},
		"outra quantidade": {1, []line{item(p, 2)}},
		"item a mais":      {1, []line{item(p, 1), item(q, 1)}},
		"outra observação": {1, []line{{"product_id": p, "quantity": 1, "notes": "sem sal"}}},
	} {
		status, _ := send(a, c.table, keyA, c.items...)
		if status != http.StatusUnprocessableEntity {
			t.Errorf("%s: status %d", name, status)
		}
	}
	eq(t, "nada entrou na mesa", len(a.order(first.Order.ID).Items), 1)
	eq(t, "nenhuma mesa nova", a.count(`SELECT COUNT(*) FROM orders`), 1)
	a.fails(http.StatusUnprocessableEntity, "confira antes", "POST", "/api/tables/1/items", a.admin, line{"key": keyA, "items": []line{item(q, 1)}})
}

func TestDifferentKeysAreDifferentOrders(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	p := a.product("Prato", 1000)
	_, first := send(a, 1, keyA, item(p, 1))
	_, second := send(a, 1, keyB, item(p, 1))
	eq(t, "o garçom pediu de novo mesmo", second.Replayed, false)
	eq(t, "dois itens", len(a.order(first.Order.ID).Items), 2)
}

func TestSendWithoutKeyStillWorks(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	p := a.product("Prato", 1000)
	send(a, 1, "", item(p, 1))
	_, out := send(a, 1, "", item(p, 1))
	eq(t, "tela antiga no aparelho continua lançando", len(out.Order.Items), 2)
	eq(t, "nada guardado", a.count(`SELECT COUNT(*) FROM launch_keys`), 0)
}

func TestInvalidKeyIsRefused(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	p := a.product("Prato", 1000)
	for _, k := range []string{"curto", strings.Repeat("x", 65), "tem espaço aqui no meio 123", "' OR 1=1 --aaaaaaaaaaaa"} {
		a.fails(http.StatusBadRequest, "código de envio", "POST", "/api/tables/1/items", a.admin, line{"key": k, "items": []line{item(p, 1)}})
	}
	eq(t, "nada entrou", a.count(`SELECT COUNT(*) FROM orders`), 0)
}

// Envio recusado não gasta o código: resolver o problema e reenviar tem que lançar.
func TestRefusedSendDoesNotBurnTheKey(t *testing.T) {
	a := newApp(t)
	p := a.product("Prato", 1000)
	status, _ := send(a, 1, keyA, item(p, 1))
	eq(t, "caixa fechado", status, http.StatusConflict)
	a.openCash(0)
	status, _ = send(a, 1, keyA, line{"product_id": 9999, "quantity": 1})
	eq(t, "produto ruim", status, http.StatusBadRequest)
	eq(t, "nada guardado", a.count(`SELECT COUNT(*) FROM launch_keys`), 0)
	status, out := send(a, 1, keyA, item(p, 1))
	eq(t, "agora vai", status, http.StatusCreated)
	eq(t, "é o primeiro de verdade", out.Replayed, false)
}

func TestReplayWinsOverClosedCash(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	p := a.product("Prato", 1000)
	send(a, 1, keyA, item(p, 1))
	a.s.db.Exec(`UPDATE cash_sessions SET closed_at = CURRENT_TIMESTAMP`)
	status, out := send(a, 1, keyA, item(p, 1))
	eq(t, "o pedido já tinha entrado", status, http.StatusCreated)
	eq(t, "repetição", out.Replayed, true)
}

func TestReplayFollowsTransfer(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	p := a.product("Prato", 1000)
	_, first := send(a, 1, keyA, item(p, 1))
	other := a.launch(a.admin, 2, item(p, 1))
	a.ok("POST", transferPath(first.Order.ID), a.admin, line{"table_number": 2}, nil) // juntou: a comanda 1 sumiu
	status, out := send(a, 1, keyA, item(p, 1))
	eq(t, "repetição não falha", status, http.StatusCreated)
	eq(t, "aponta para onde o item está", out.Order.ID, other.ID)
	eq(t, "nada a mais", len(a.order(other.ID).Items), 2)
	eq(t, "a mesa 1 continua livre", a.count(`SELECT COUNT(*) FROM orders WHERE table_number = 1 AND status = 'open'`), 0)
}

func TestConcurrentRepeatsLaunchOnce(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	pr := startPrinter(t)
	p := a.product("Prato", 1000)
	a.printer(pr.addr, true, false, p)
	parallel(t, 20, func(int) {
		if status, _ := send(a, 1, keyA, item(p, 3)); status != http.StatusCreated {
			t.Errorf("status %d", status)
		}
	})
	eq(t, "uma comanda", a.count(`SELECT COUNT(*) FROM orders`), 1)
	eq(t, "um item", a.count(`SELECT COUNT(*) FROM order_items`), 1)
	eq(t, "um cupom", a.count(`SELECT COUNT(*) FROM print_jobs`), 1)
}

// O cupom faz parte da gravação do pedido: ou entram os dois, ou nenhum.
func TestOrderAndTicketAreSavedTogether(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	pr := startPrinter(t)
	p := a.product("Prato", 1000)
	a.printer(pr.addr, true, false, p)
	if _, err := a.s.db.Exec(`CREATE TRIGGER falha BEFORE INSERT ON print_jobs BEGIN SELECT RAISE(ABORT, 'disco cheio'); END`); err != nil {
		t.Fatal(err)
	}
	status, _ := send(a, 1, keyA, item(p, 1))
	eq(t, "o garçom vê o erro", status, http.StatusInternalServerError)
	eq(t, "sem comanda", a.count(`SELECT COUNT(*) FROM orders`), 0)
	eq(t, "sem item", a.count(`SELECT COUNT(*) FROM order_items`), 0)
	eq(t, "código livre", a.count(`SELECT COUNT(*) FROM launch_keys`), 0)

	a.s.db.Exec(`DROP TRIGGER falha`)
	status, out := send(a, 1, keyA, item(p, 1))
	eq(t, "reenviar funciona", status, http.StatusCreated)
	eq(t, "lançou de verdade", out.Replayed, false)
	eq(t, "um item", len(out.Order.Items), 1)
	pr.next(t)
}

// Se o programa cair logo depois de gravar, o cupom já está na fila e sai ao voltar.
func TestTicketIsQueuedInTheSameWriteAsTheOrder(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	pr := startPrinter(t)
	pr.setStatus(statusOK | 0x20)
	p, semImpressora := a.product("Prato", 1000), a.product("Palito", 10)
	a.printer(pr.addr, true, false, p)
	send(a, 1, keyA, item(p, 1), item(semImpressora, 1))
	eq(t, "dois itens", a.count(`SELECT COUNT(*) FROM order_items`), 2)
	eq(t, "um cupom gravado", a.count(`SELECT COUNT(*) FROM print_jobs WHERE status = 'fila' AND order_id IS NOT NULL`), 1)
}

func TestLaunchKeysDoNotBreakOldDatabases(t *testing.T) {
	a := newApp(t)
	a.s.db.Exec(`DROP TABLE launch_keys`)
	if err := prepare(a.s.db); err != nil {
		t.Fatal(err)
	}
	eq(t, "tabela recriada", a.count(`SELECT COUNT(*) FROM sqlite_master WHERE name = 'launch_keys'`), 1)
}

// Adiantamento e transferência

type actionOut struct {
	Order    Order `json:"order"`
	OrderID  int64 `json:"order_id"`
	Replayed bool  `json:"replayed"`
}

func advance(a *app, orderID int64, key string, cents int64) (int, actionOut) {
	a.t.Helper()
	var out actionOut
	status, body := a.do("POST", fmt.Sprintf("/api/orders/%d/advances", orderID), a.admin, line{"key": key, "method_id": 1, "amount_cents": cents})
	if status == http.StatusCreated {
		decode(a.t, body, &out)
	}
	return status, out
}

func transfer(a *app, orderID int64, key string, table int, items ...line) (int, actionOut) {
	a.t.Helper()
	var out actionOut
	status, body := a.do("POST", transferPath(orderID), a.admin, line{"key": key, "table_number": table, "items": items})
	if status == http.StatusOK {
		decode(a.t, body, &out)
	}
	return status, out
}

const advanceRows = `SELECT COUNT(*) FROM order_payments WHERE advance = 1`

// O caixa recebeu, a resposta se perdeu e apertou de novo: o dinheiro entra uma vez só.
func TestRepeatedAdvanceReceivesOnce(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	pr := startPrinter(t)
	a.printer(pr.addr, false, true)
	a.s.setSetting("advance_receipt", 1)
	_, o := send(a, 1, "", item(a.product("Prato", 1000), 2))

	status, first := advance(a, o.Order.ID, keyA, 500)
	eq(t, "recebeu", status, http.StatusCreated)
	eq(t, "não é repetição", first.Replayed, false)
	pr.next(t)
	status, again := advance(a, o.Order.ID, keyA, 500)
	eq(t, "repetição responde como sucesso", status, http.StatusCreated)
	eq(t, "avisa que é repetição", again.Replayed, true)
	eq(t, "pago só uma vez", *again.Order.PaidCents, 500)
	eq(t, "uma linha", a.count(advanceRows), 1)
	eq(t, "um recibo", a.count(`SELECT COUNT(*) FROM print_jobs`), 1)
}

func TestAdvanceWithOtherValueIsRefusedAndNewKeyWorks(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	_, o := send(a, 1, "", item(a.product("Prato", 1000), 2))
	advance(a, o.Order.ID, keyA, 500)
	status, _ := advance(a, o.Order.ID, keyA, 600)
	eq(t, "outro valor com o mesmo código", status, http.StatusUnprocessableEntity)
	eq(t, "nada entrou", a.count(advanceRows), 1)
	status, _ = advance(a, o.Order.ID, keyB, 500)
	eq(t, "dois clientes pagando igual", status, http.StatusCreated)
	eq(t, "duas linhas", a.count(advanceRows), 2)
}

func TestAdvanceReplayWorksAfterTheTableChanged(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	p := a.product("Prato", 1000)
	_, from := send(a, 1, "", item(p, 2))
	_, to := send(a, 2, "", item(p, 1))
	advance(a, from.Order.ID, keyA, 500)
	transfer(a, from.Order.ID, "", 2) // funde: a comanda de origem some

	status, again := advance(a, from.Order.ID, keyA, 500)
	eq(t, "repetição depois da fusão", status, http.StatusCreated)
	eq(t, "aponta a comanda de agora", again.Order.ID, to.Order.ID)
	eq(t, "uma linha", a.count(advanceRows), 1)

	a.s.db.Exec(`UPDATE orders SET status = 'closed' WHERE id = ?`, to.Order.ID)
	status, _ = advance(a, from.Order.ID, keyA, 500)
	eq(t, "repetição com a conta fechada", status, http.StatusCreated)
}

func TestRefusedAdvanceFreesTheKey(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	_, o := send(a, 1, "", item(a.product("Prato", 1000), 1))
	status, _ := advance(a, o.Order.ID, keyA, 5000)
	eq(t, "acima do que falta", status, http.StatusBadRequest)
	eq(t, "código livre", a.count(`SELECT COUNT(*) FROM action_keys`), 0)
	status, _ = advance(a, o.Order.ID, keyA, 500)
	eq(t, "corrigido, entra", status, http.StatusCreated)
}

func TestConcurrentAdvanceRepeatsReceiveOnce(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	_, o := send(a, 1, "", item(a.product("Prato", 1000), 2))
	var wg sync.WaitGroup
	statuses := make([]int, 12)
	for i := range statuses {
		wg.Add(1)
		go func() {
			defer wg.Done()
			statuses[i], _ = a.do("POST", fmt.Sprintf("/api/orders/%d/advances", o.Order.ID), a.admin, line{"key": keyA, "method_id": 1, "amount_cents": 500})
		}()
	}
	wg.Wait()
	for _, s := range statuses {
		eq(t, "todas respondem sucesso", s, http.StatusCreated)
	}
	eq(t, "uma linha", a.count(advanceRows), 1)
}

func TestRepeatedPartialTransferMovesOnce(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	pr := startPrinter(t)
	p := a.product("Chope", 1000)
	a.printer(pr.addr, true, false, p)
	a.s.setSetting("transfer_ticket", 1)
	_, o := send(a, 1, "", item(p, 3))
	pr.next(t)
	pick := line{"id": o.Order.Items[0].ID, "quantity": 1}

	status, first := transfer(a, o.Order.ID, keyA, 5, pick)
	eq(t, "transferiu", status, http.StatusOK)
	pr.next(t)
	status, again := transfer(a, o.Order.ID, keyA, 5, pick)
	eq(t, "repetição responde como sucesso", status, http.StatusOK)
	eq(t, "avisa que é repetição", again.Replayed, true)
	eq(t, "mesma comanda de destino", again.OrderID, first.OrderID)
	eq(t, "ficam 2 na origem", a.count(`SELECT quantity FROM order_items WHERE order_id = ?`, o.Order.ID), 2)
	eq(t, "1 no destino", a.count(`SELECT quantity FROM order_items WHERE order_id = ?`, first.OrderID), 1)
	eq(t, "um registro", a.count(`SELECT COUNT(*) FROM transfers`), 1)
	eq(t, "um pedido e um aviso", a.count(`SELECT COUNT(*) FROM print_jobs`), 2)

	status, _ = transfer(a, o.Order.ID, keyA, 6, pick)
	eq(t, "outra mesa com o mesmo código", status, http.StatusUnprocessableEntity)
	status, _ = transfer(a, o.Order.ID, keyB, 5, pick)
	eq(t, "transferir mais um de verdade", status, http.StatusOK)
	eq(t, "ficou 1 na origem", a.count(`SELECT quantity FROM order_items WHERE order_id = ?`, o.Order.ID), 1)
}

// Transferir a mesa inteira apaga a comanda de origem: sem o código, repetir daria "não encontrada".
func TestRepeatedWholeTransferWorksAfterOriginIsGone(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	p := a.product("Prato", 1000)
	_, from := send(a, 1, "", item(p, 2))
	_, to := send(a, 2, "", item(p, 1))
	status, first := transfer(a, from.Order.ID, keyA, 2)
	eq(t, "fundiu", status, http.StatusOK)
	eq(t, "destino", first.OrderID, to.Order.ID)
	status, again := transfer(a, from.Order.ID, keyA, 2)
	eq(t, "repetição", status, http.StatusOK)
	eq(t, "avisa", again.Replayed, true)
	eq(t, "aponta o destino", again.OrderID, to.Order.ID)
	eq(t, "um registro", a.count(`SELECT COUNT(*) FROM transfers`), 1)
	eq(t, "conta certa", *a.order(to.Order.ID).TotalCents, 3000)
}

func TestConcurrentTransferRepeatsMoveOnce(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	_, o := send(a, 1, "", item(a.product("Chope", 1000), 5))
	pick := []line{{"id": o.Order.Items[0].ID, "quantity": 1}}
	var wg sync.WaitGroup
	statuses := make([]int, 12)
	for i := range statuses {
		wg.Add(1)
		go func() {
			defer wg.Done()
			statuses[i], _ = a.do("POST", transferPath(o.Order.ID), a.admin, line{"key": keyA, "table_number": 5, "items": pick})
		}()
	}
	wg.Wait()
	for _, s := range statuses {
		eq(t, "todas respondem sucesso", s, http.StatusOK)
	}
	eq(t, "um registro", a.count(`SELECT COUNT(*) FROM transfers`), 1)
	eq(t, "ficam 4 na origem", a.count(`SELECT quantity FROM order_items WHERE order_id = ?`, o.Order.ID), 4)
}

// A comanda entra junto: se não der para pôr na fila, a mesa não muda e o código fica livre.
func TestTransferAndTicketSaveTogether(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	pr := startPrinter(t)
	p := a.product("Chope", 1000)
	a.printer(pr.addr, true, false, p)
	_, o := send(a, 1, "", item(p, 3))
	pr.next(t)
	a.s.setSetting("transfer_ticket", 1)
	a.s.db.Exec(`DROP TABLE print_jobs`)

	status, _ := transfer(a, o.Order.ID, keyA, 5)
	eq(t, "falhou", status, http.StatusInternalServerError)
	eq(t, "continua na mesa 1", a.count(`SELECT table_number FROM orders WHERE id = ?`, o.Order.ID), 1)
	eq(t, "sem registro", a.count(`SELECT COUNT(*) FROM transfers`), 0)
	eq(t, "código livre", a.count(`SELECT COUNT(*) FROM action_keys`), 0)
}

func TestMalformedKeyIsRefusedOnActions(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	_, o := send(a, 1, "", item(a.product("Prato", 1000), 2))
	status, _ := advance(a, o.Order.ID, "curto", 500)
	eq(t, "adiantamento", status, http.StatusBadRequest)
	status, _ = transfer(a, o.Order.ID, "curto", 5)
	eq(t, "transferência", status, http.StatusBadRequest)
}
