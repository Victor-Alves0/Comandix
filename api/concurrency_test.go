package main

import (
	"fmt"
	"net/http"
	"sync"
	"testing"
	"time"
)

// parallel roda n chamadas ao mesmo tempo e falha se o servidor travar (o banco tem uma conexão de escrita só).
func parallel(t *testing.T, n int, f func(i int)) {
	t.Helper()
	var wg sync.WaitGroup
	for i := range n {
		wg.Add(1)
		go func() {
			defer wg.Done()
			f(i)
		}()
	}
	done := make(chan struct{})
	go func() {
		wg.Wait()
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(30 * time.Second):
		t.Fatal("travou: as chamadas não terminaram em 30 s")
	}
}

func TestConcurrentFirstOrdersOpenOneOrder(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	p := a.product("Chopp", 100)
	parallel(t, 25, func(int) {
		if got, body := a.do("POST", "/api/tables/1/items", a.admin, line{"items": []line{item(p, 1)}}); got != http.StatusCreated {
			t.Errorf("%d %s", got, body)
		}
	})
	eq(t, "uma comanda", a.count(`SELECT COUNT(*) FROM orders WHERE table_number = 1 AND status = 'open'`), 1)
	eq(t, "nenhum item perdido", a.count(`SELECT COUNT(*) FROM order_items`), 25)
}

func TestConcurrentCloseChargesOnce(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	p := a.product("Prato", 1000)
	o := a.launch(a.admin, 1, item(p, 1))
	var mu sync.Mutex
	ok := 0
	parallel(t, 10, func(int) {
		got, body := a.do("POST", closePath(o.ID), a.admin, line{"payments": []line{a.pay(a.cash, 1000)}})
		mu.Lock()
		defer mu.Unlock()
		switch got {
		case http.StatusOK:
			ok++
		case http.StatusConflict:
		default:
			t.Errorf("%d %s", got, body)
		}
	})
	eq(t, "uma recebe", ok, 1)
	eq(t, "um pagamento", a.count(`SELECT COUNT(*) FROM order_payments`), 1)
	eq(t, "gaveta certa", a.cashNow().ExpectedCents, 1000)
}

func TestConcurrentCancelNeverExceedsQuantity(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	p := a.product("Prato", 1000)
	o := a.launch(a.admin, 1, item(p, 5))
	parallel(t, 12, func(int) {
		a.do("POST", fmt.Sprintf("/api/orders/%d/items/%d/cancel", o.ID, o.Items[0].ID), a.admin, line{"quantity": 1})
	})
	now := a.order(o.ID)
	eq(t, "cancelados", now.Items[0].CanceledQty, 5)
	eq(t, "total", *now.TotalCents, 0)
}

func TestConcurrentAdvancesNeverExceedBill(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	p := a.product("Prato", 1000)
	o := a.launch(a.admin, 1, item(p, 1))
	parallel(t, 12, func(int) {
		a.do("POST", fmt.Sprintf("/api/orders/%d/advances", o.ID), a.admin, line{"method_id": a.cash.ID, "amount_cents": 300})
	})
	now := a.order(o.ID)
	if *now.PaidCents > 1000 {
		t.Fatalf("pago %d em conta de 1000", *now.PaidCents)
	}
	eq(t, "três cabem", *now.PaidCents, 900)
}

func TestConcurrentCashOpenKeepsOneSession(t *testing.T) {
	a := newApp(t)
	parallel(t, 10, func(int) {
		a.do("POST", "/api/cash/open", a.admin, line{"opening_cents": 100})
	})
	eq(t, "um caixa aberto", a.count(`SELECT COUNT(*) FROM cash_sessions WHERE closed_at IS NULL`), 1)
}

// O dia a dia misturado: 4 garçons, produção e caixa em 45 mesas, sem travar e com a conta batendo.
func TestRushHourMixedTraffic(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	p := a.product("Prato", 1000)
	dish := a.product("Cozinha", 500, a.firstArea())
	waiters := []string{a.waiter(), a.waiter(), a.waiter(), a.waiter()}
	cozinha, _ := a.employee("cozinha", nil)
	parallel(t, 4, func(w int) {
		tok := waiters[w]
		for round := range 10 {
			table := w*10 + round + 1
			if got, body := a.do("POST", fmt.Sprintf("/api/tables/%d/items", table), tok, line{"items": []line{item(p, 1), item(dish, 1)}}); got != http.StatusCreated {
				t.Errorf("mesa %d: %d %s", table, got, body)
			}
			a.do("GET", "/api/tables", tok, nil)
			a.do("GET", "/api/items?kitchen=1", cozinha, nil)
			a.do("GET", "/api/notices?after=0", tok, nil)
			a.do("GET", "/api/cash/state", tok, nil)
		}
	})
	eq(t, "40 mesas", a.count(`SELECT COUNT(*) FROM orders WHERE status = 'open'`), 40)
	var floor Floor0
	a.ok("GET", "/api/tables", a.admin, nil, &floor)
	parallel(t, 8, func(w int) {
		for i := w; i < len(floor.Open); i += 8 {
			a.do("POST", closePath(floor.Open[i].OrderID), a.admin, line{"payments": []line{a.pay(a.cash, 1500)}})
		}
	})
	c := a.cashNow()
	eq(t, "todas recebidas", c.Orders, 40)
	eq(t, "gaveta", c.ExpectedCents, 60000)
}
