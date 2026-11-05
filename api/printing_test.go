package main

import (
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestOrderGoesOnlyToItsPrinters(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	barP, cozP := startPrinter(t), startPrinter(t)
	dish := a.product("Bife Acebolado", 3000)
	drink := a.product("Limonada", 800)
	semImpressora := a.product("Palito", 10)
	a.printer(barP.addr, true, false, drink)
	a.printer(cozP.addr, true, false, dish)

	var out launched
	a.want(http.StatusCreated, "POST", "/api/tables/7/items", a.admin, line{"items": []line{item(dish, 2), item(drink, 1), item(semImpressora, 1)}}, &out)
	eq(t, "dois cupons", len(out.Prints), 2)
	for _, r := range out.Prints {
		if !r.OK {
			t.Errorf("impressão: %+v", r)
		}
	}
	coz, bar := cozP.next(t), barP.next(t)
	if !strings.Contains(strings.ToUpper(coz), "BIFE") || strings.Contains(strings.ToUpper(coz), "LIMONADA") {
		t.Errorf("cupom da cozinha: %q", coz)
	}
	if !strings.Contains(strings.ToUpper(bar), "LIMONADA") || strings.Contains(strings.ToUpper(bar), "BIFE") {
		t.Errorf("cupom do bar: %q", bar)
	}
	if !strings.Contains(coz, "07") && !strings.Contains(coz, "7") {
		t.Errorf("o cupom diz a mesa: %q", coz)
	}
	if strings.Contains(coz, "PALITO") {
		t.Errorf("produto sem impressora não sai: %q", coz)
	}
}

func TestPrinterOutOfPaperOrOpenKeepsJobQueued(t *testing.T) {
	for name, c := range map[string]struct {
		status byte
		msg    string
	}{
		"sem papel":    {statusOK | 0x20, "sem papel"},
		"tampa aberta": {statusOK | 0x04, "tampa aberta"},
	} {
		t.Run(name, func(t *testing.T) {
			a := newApp(t)
			a.openCash(0)
			pr := startPrinter(t)
			pr.setStatus(c.status)
			p := a.product("Prato", 1000)
			a.printer(pr.addr, true, false, p)
			var out launched
			a.want(http.StatusCreated, "POST", "/api/tables/1/items", a.admin, line{"items": []line{item(p, 1)}}, &out)
			eq(t, "o pedido foi salvo", len(out.Order.Items), 1)
			eq(t, "na fila", out.Prints[0].Queued, true)
			if !strings.Contains(out.Prints[0].Error, c.msg) {
				t.Errorf("erro: %+v", out.Prints[0])
			}
			pr.silent(t, 100*time.Millisecond)
			pr.setStatus(statusOK)
			a.ok("POST", fmt.Sprintf("/api/print-jobs/%d/retry", out.Prints[0].JobID), a.admin, nil, nil)
			if !strings.Contains(strings.ToUpper(pr.next(t)), "PRATO") {
				t.Error("ao resolver, o cupom sai")
			}
		})
	}
}

func TestQueueKeepsOrderWhenPrinterComesBack(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	pr := startPrinter(t)
	pr.setStatus(statusOK | 0x20) // sem papel: a porta continua ocupada, nenhum outro teste a pega
	first, second := a.product("Primeiro", 100), a.product("Segundo", 100)
	a.printer(pr.addr, true, false, first, second)

	var one launched
	a.want(http.StatusCreated, "POST", "/api/tables/1/items", a.admin, line{"items": []line{item(first, 1)}}, &one)
	eq(t, "pedido salvo com a impressora fora", len(one.Order.Items), 1)
	eq(t, "na fila", one.Prints[0].Queued, true)
	var two launched
	start := time.Now()
	a.want(http.StatusCreated, "POST", "/api/tables/2/items", a.admin, line{"items": []line{item(second, 1)}}, &two)
	if time.Since(start) > 2*time.Second {
		t.Errorf("com cupons na frente o garçom não espera: %v", time.Since(start))
	}
	// O aviso do topo mostra a impressora com problema até para o garçom.
	var status []struct {
		State string `json:"state"`
	}
	a.ok("GET", "/api/print-queue", a.waiter(), nil, &status)
	eq(t, "impressora em erro", status[0].State, "erro")

	pr.setStatus(statusOK)
	a.ok("POST", fmt.Sprintf("/api/print-jobs/%d/retry", one.Prints[0].JobID), a.admin, nil, nil)
	if !strings.Contains(strings.ToUpper(pr.next(t)), "PRIMEIRO") {
		t.Fatal("o primeiro sai primeiro")
	}
	if !strings.Contains(strings.ToUpper(pr.next(t)), "SEGUNDO") {
		t.Fatal("depois o segundo")
	}
	waitFor(t, "fila vazia", func() bool { return a.count(`SELECT COUNT(*) FROM print_jobs WHERE status = 'fila'`) == 0 })
}

func waitFor(t *testing.T, what string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(8 * time.Second)
	for time.Now().Before(deadline) {
		if cond() {
			return
		}
		time.Sleep(30 * time.Millisecond)
	}
	t.Fatalf("esperando %s", what)
}

func TestDiscardAndMoveQueuedJob(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	stuck := startPrinter(t)
	stuck.setStatus(statusOK | 0x04) // tampa aberta
	backup := startPrinter(t)
	p, q := a.product("Mover", 100), a.product("Descartar", 100)
	a.printer(stuck.addr, true, false, p, q)
	spare := a.printer(backup.addr, true, false)

	var one launched
	a.want(http.StatusCreated, "POST", "/api/tables/1/items", a.admin, line{"items": []line{item(p, 1)}}, &one)
	id := one.Prints[0].JobID
	a.ok("POST", fmt.Sprintf("/api/print-jobs/%d/move", id), a.admin, line{"printer_id": spare}, nil)
	if !strings.Contains(strings.ToUpper(backup.next(t)), "MOVER") {
		t.Fatal("o cupom sai na outra impressora")
	}
	var two launched
	a.want(http.StatusCreated, "POST", "/api/tables/2/items", a.admin, line{"items": []line{item(q, 1)}}, &two)
	did := two.Prints[0].JobID
	a.want(http.StatusNoContent, "POST", fmt.Sprintf("/api/print-jobs/%d/discard", did), a.admin, nil, nil)
	eq(t, "descartado", a.count(`SELECT COUNT(*) FROM print_jobs WHERE id = ? AND status = 'descartado'`, did), 1)
	a.fails(http.StatusConflict, "não está mais na fila", "POST", fmt.Sprintf("/api/print-jobs/%d/discard", did), a.admin, nil)
}

func TestBillAndCashReportsGoToBillPrinter(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	pr, kitchen := startPrinter(t), startPrinter(t)
	p := a.product("Prato", 2500)
	a.printer(pr.addr, false, true)
	a.printer(kitchen.addr, true, false)
	o := a.launch(a.admin, 3, item(p, 2))
	a.ok("POST", fmt.Sprintf("/api/orders/%d/request-bill", o.ID), a.admin, nil, nil)
	conta := pr.next(t)
	if !strings.Contains(conta, "50,00") {
		t.Errorf("pré-conta: %q", conta)
	}
	a.closeOrder(o.ID, line{"payments": []line{a.pay(a.cash, 6000)}})
	recibo := pr.next(t)
	if !strings.Contains(recibo, "10,00") {
		t.Errorf("o comprovante mostra o troco: %q", recibo)
	}
	a.want(http.StatusCreated, "POST", "/api/cash/moves", a.admin, line{"kind": "sangria", "amount_cents": 1000, "reason": "banco"}, nil)
	if !strings.Contains(strings.ToUpper(pr.next(t)), "SANGRIA") {
		t.Error("comprovante de sangria")
	}
	a.ok("POST", "/api/cash/print", a.admin, nil, nil)
	if s := pr.next(t); !strings.Contains(s, "40,00") {
		t.Errorf("leitura parcial com a gaveta: %q", s)
	}
	a.ok("POST", "/api/cash/close", a.admin, line{"counted_cents": 4000}, nil)
	fim := pr.next(t)
	if !strings.Contains(strings.ToUpper(fim), "FECHAMENTO") {
		t.Errorf("relatório final: %q", fim)
	}
	kitchen.silent(t, 100*time.Millisecond)
}

func TestCancelTicketOnlyWhileItCanStillBeStopped(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	pr := startPrinter(t)
	dish := a.product("Prato", 1000, a.firstArea())
	a.printer(pr.addr, true, false, dish)
	o := a.launch(a.admin, 1, item(dish, 2))
	pr.next(t)
	path := fmt.Sprintf("/api/orders/%d/items/%d", o.ID, o.Items[0].ID)
	a.ok("POST", path+"/cancel", a.admin, line{"quantity": 1, "reason": "desistiu"}, nil)
	aviso := pr.next(t)
	if !strings.Contains(strings.ToUpper(aviso), "CANCEL") || !strings.Contains(aviso, "desistiu") {
		t.Errorf("aviso: %q", aviso)
	}
	a.ok("PATCH", path, a.admin, line{"status": "pronto"}, nil)
	a.ok("POST", path+"/cancel", a.admin, line{"quantity": 1}, nil)
	pr.silent(t, 150*time.Millisecond)
}

func TestCancelTicketWithoutReasonHasNoMotivoLine(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	pr := startPrinter(t)
	dish := a.product("Prato", 1000, a.firstArea())
	a.printer(pr.addr, true, false, dish)
	o := a.launch(a.admin, 1, item(dish, 1))
	pr.next(t)
	a.ok("POST", fmt.Sprintf("/api/orders/%d/cancel", o.ID), a.admin, line{}, nil)
	if aviso := pr.next(t); strings.Contains(aviso, "Motivo") {
		t.Errorf("sem motivo, sem linha de motivo: %q", aviso)
	}
}

func TestTransferTicketSetting(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	pr := startPrinter(t)
	dish := a.product("Prato", 1000, a.firstArea())
	a.printer(pr.addr, true, false, dish)
	o := a.launch(a.admin, 1, item(dish, 2))
	pr.next(t)
	a.ok("POST", transferPath(o.ID), a.admin, line{"table_number": 2, "items": []line{{"id": o.Items[0].ID, "quantity": 1}}}, nil)
	pr.silent(t, 150*time.Millisecond)
	var s Settings
	a.ok("GET", "/api/settings", a.admin, nil, &s)
	s.TransferTicket = true
	a.ok("PUT", "/api/settings", a.admin, s, nil)
	a.ok("POST", transferPath(o.ID), a.admin, line{"table_number": 3}, nil)
	if aviso := pr.next(t); !strings.Contains(aviso, "VEIO DA MESA 1") {
		t.Errorf("aviso: %q", aviso)
	}
}

func TestPrinterCRUDAndTest(t *testing.T) {
	a := newApp(t)
	pr := startPrinter(t)
	a.fails(http.StatusBadRequest, "rede local", "POST", "/api/printers", a.admin, line{"name": "x", "address": "8.8.8.8:9100"})
	a.fails(http.StatusBadRequest, "itens", "POST", "/api/printers", a.admin, line{"name": "x", "address": pr.addr, "style": "personalizado"})

	layout := []line{{"type": "texto", "text": "Olá", "font": 1, "underline": true, "align": 2}, {"type": "itens"}}
	var res struct {
		OK bool `json:"ok"`
	}
	got, body := a.do("POST", "/api/printers/test", a.admin, line{"name": "x", "address": pr.addr, "style": "personalizado", "layout": layout})
	eq(t, "teste antes de salvar", got, http.StatusOK)
	_ = res
	s := pr.next(t)
	for _, cmd := range []string{"\x1bM\x01", "\x1b-\x01", "\x1ba\x02"} {
		if !strings.Contains(s, cmd) {
			t.Errorf("teste sem o comando %q: %q (%s)", cmd, s, body)
		}
	}
	id := a.printer(pr.addr, true, true)
	var list []Printer
	a.ok("GET", "/api/printers", a.admin, nil, &list)
	eq(t, "lista", len(list), 1)
	a.ok("POST", fmt.Sprintf("/api/printers/%d/test", id), a.admin, nil, nil)
	pr.next(t)
	got, _ = a.do("DELETE", fmt.Sprintf("/api/printers/%d", id), a.admin, nil)
	eq(t, "excluir", got, http.StatusOK)
}

func TestInactivePrinterReceivesNothing(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	pr := startPrinter(t)
	p := a.product("Prato", 100)
	id := a.printer(pr.addr, true, false, p)
	a.ok("PUT", fmt.Sprintf("/api/printers/%d", id), a.admin, line{"name": "Off", "address": pr.addr, "print_orders": true, "active": false}, nil)
	var out launched
	a.want(http.StatusCreated, "POST", "/api/tables/1/items", a.admin, line{"items": []line{item(p, 1)}}, &out)
	eq(t, "nenhum cupom", len(out.Prints), 0)
	pr.silent(t, 100*time.Millisecond)
}

func TestReprintMarksTicket(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	pr := startPrinter(t)
	p := a.product("Prato", 100)
	a.printer(pr.addr, true, false, p)
	o := a.launch(a.admin, 1, item(p, 1))
	pr.next(t)
	a.ok("POST", fmt.Sprintf("/api/orders/%d/reprint", o.ID), a.admin, line{"item_ids": []int64{o.Items[0].ID}}, nil)
	if !strings.Contains(pr.next(t), "REIMPRESS") {
		t.Fatal("reimpressão marcada no papel")
	}
}

// Observação e nome maliciosos nunca chegam à impressora como comando.
func TestTicketCannotBeInjected(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	pr := startPrinter(t)
	p := a.product("Prato\x1bB", 100)
	a.printer(pr.addr, true, false, p)
	a.launch(a.admin, 1, line{"product_id": p, "quantity": 1, "notes": "\x1dV\x00corta\x1b@"})
	got := pr.next(t)
	if strings.Contains(got, "\x1dV\x00corta") || strings.Contains(got, "corta\x1b@") {
		t.Fatalf("comando passou: %q", got)
	}
}

// Impressora em economia de energia: a porta some por alguns segundos. O cupom espera ela acordar,
// a tela diz "acordando" (não erro) e ele sai sozinho, sem precisar de "tentar agora".
func TestSleepingPrinterWakesWithoutError(t *testing.T) {
	a := newApp(t)
	a.s.spool.wakeGrace, a.s.spool.wakeRetry = time.Minute, 200*time.Millisecond
	a.openCash(0)
	pr := startPrinter(t)
	p := a.product("Chopp", 1200)
	a.printer(pr.addr, true, false, p)

	// Acorda rápido: a resposta do lançamento já diz que imprimiu.
	pr.sleep(a, time.Second)
	var quick launched
	a.want(http.StatusCreated, "POST", "/api/tables/3/items", a.admin, line{"items": []line{item(p, 1)}}, &quick)
	eq(t, "imprimiu depois de acordar", quick.Prints[0].OK, true)
	if !strings.Contains(strings.ToUpper(pr.next(t)), "CHOPP") {
		t.Fatal("o cupom saiu")
	}

	// Demora mais que a espera do lançamento: fica na fila como "acordando", sem erro.
	waiter := a.waiter()
	pr.sleep(a, time.Hour)
	var slow launched
	a.want(http.StatusCreated, "POST", "/api/tables/4/items", a.admin, line{"items": []line{item(p, 2)}}, &slow)
	r := slow.Prints[0]
	if r.OK || !r.Queued || !r.Waking || r.Error != "" {
		t.Fatalf("acordando não é erro: %+v", r)
	}
	var status []struct {
		State   string `json:"state"`
		Message string `json:"message"`
	}
	a.ok("GET", "/api/print-queue", waiter, nil, &status)
	eq(t, "aviso, não erro", status[0].State, "aviso")
	eq(t, "mensagem", status[0].Message, msgWaking)
	pr.wake()
	if !strings.Contains(strings.ToUpper(pr.next(t)), "CHOPP") {
		t.Fatal("o cupom saiu sozinho quando ela acordou")
	}
	waitFor(t, "fila vazia", func() bool { return a.count(`SELECT COUNT(*) FROM print_jobs WHERE status = 'fila'`) == 0 })
}

// Desligada de verdade: passado o tempo de acordar, aí sim vira erro.
func TestPrinterOffLongerThanWakeIsError(t *testing.T) {
	a := newApp(t)
	a.s.spool.wakeGrace, a.s.spool.wakeRetry = 500*time.Millisecond, 100*time.Millisecond
	a.openCash(0)
	pr := startPrinter(t)
	p := a.product("Porção", 3000)
	a.printer(pr.addr, true, false, p)
	pr.sleep(a, time.Hour)

	var out launched
	a.want(http.StatusCreated, "POST", "/api/tables/5/items", a.admin, line{"items": []line{item(p, 1)}}, &out)
	if !out.Prints[0].Queued || !strings.Contains(out.Prints[0].Error, "desligada ou fora da rede") {
		t.Fatalf("depois do tempo de acordar é erro: %+v", out.Prints[0])
	}
}

// Recém-acordada e lenta para responder o status: uma falta não pode desligar de vez a conferência
// de papel (antes, o próximo cupom sem papel "imprimia" no vazio).
func TestSlowStatusDoesNotDisablePaperCheck(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	pr := startPrinter(t)
	p := a.product("Caipirinha", 1800)
	a.printer(pr.addr, true, false, p)

	pr.muteStatus(1)
	var first launched
	a.want(http.StatusCreated, "POST", "/api/tables/6/items", a.admin, line{"items": []line{item(p, 1)}}, &first)
	eq(t, "sem resposta de status, imprime assim mesmo", first.Prints[0].OK, true)
	pr.next(t)

	pr.setStatus(statusOK | 0x20) // sem papel
	var second launched
	a.want(http.StatusCreated, "POST", "/api/tables/6/items", a.admin, line{"items": []line{item(p, 1)}}, &second)
	if second.Prints[0].OK || !strings.Contains(second.Prints[0].Error, "sem papel") {
		t.Fatalf("continua conferindo o papel: %+v", second.Prints[0])
	}
	pr.silent(t, 100*time.Millisecond)
}

// Modelo que nunca responde status: depois de algumas faltas para de perguntar (não atrasa cada cupom),
// mas volta a perguntar de tempos em tempos.
func TestPrinterWithoutStatusIsRecheckedLater(t *testing.T) {
	a := newApp(t)
	a.s.spool.statusRecheck = 300 * time.Millisecond
	a.openCash(0)
	pr := startPrinter(t)
	p := a.product("Água", 500)
	id := a.printer(pr.addr, true, false, p)

	pr.muteStatus(statusMisses)
	for i := 0; i < statusMisses; i++ {
		a.want(http.StatusCreated, "POST", "/api/tables/8/items", a.admin, line{"items": []line{item(p, 1)}}, nil)
		pr.next(t)
	}
	a.s.spool.mu.Lock()
	off := a.s.spool.health[id].noStatus
	a.s.spool.mu.Unlock()
	eq(t, "parou de perguntar", off, true)

	time.Sleep(400 * time.Millisecond)
	pr.setStatus(statusOK | 0x20)
	var out launched
	a.want(http.StatusCreated, "POST", "/api/tables/8/items", a.admin, line{"items": []line{item(p, 1)}}, &out)
	if out.Prints[0].OK || !strings.Contains(out.Prints[0].Error, "sem papel") {
		t.Fatalf("voltou a conferir: %+v", out.Prints[0])
	}
}
