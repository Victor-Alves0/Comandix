package main

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestListEmployeesAndWaiters(t *testing.T) {
	a := newApp(t)
	_, gid := a.employee("garcom", line{"perms": []string{"lancar"}, "view_areas": []int64{a.firstArea()}})
	cozinha, cid := a.employee("cozinha", nil)
	var list []Employee
	a.ok("GET", "/api/employees", a.admin, nil, &list)
	eq(t, "três", len(list), 3)
	for _, e := range list {
		if e.ID == gid {
			eq(t, "permissões", fmt.Sprint(e.Perms), "[lancar]")
			eq(t, "áreas", len(e.ViewAreas), 1)
		}
	}
	var waiters []Waiter
	a.ok("GET", "/api/kitchen/waiters", cozinha, nil, &waiters)
	for _, w := range waiters {
		if w.ID == cid || w.Role == "cozinha" {
			t.Errorf("produção não chama produção: %+v", w)
		}
	}
	eq(t, "gerente e garçom", len(waiters), 2)
	eq(t, "garçom primeiro", waiters[0].ID, gid)
}

func TestAreaOrderAndCategoryApply(t *testing.T) {
	a := newApp(t)
	first, bar := a.firstArea(), a.area("Bar")
	got, body := a.do("PUT", "/api/areas/order", a.admin, line{"ids": []int64{bar, first}})
	if got >= 300 {
		t.Fatalf("%d %s", got, body)
	}
	eq(t, "a primeira agora é o bar", a.s.firstArea(), bar)

	var c Category
	a.want(http.StatusCreated, "POST", "/api/categories", a.admin, line{"name": "Lote"}, &c)
	a.want(http.StatusCreated, "POST", "/api/products", a.admin, line{"name": "L1", "price_cents": 100, "category": "Lote"}, nil)
	a.want(http.StatusCreated, "POST", "/api/products", a.admin, line{"name": "L2", "price_cents": 100, "category": "Lote"}, nil)
	var res map[string]int
	a.ok("PUT", fmt.Sprintf("/api/categories/%d/apply", c.ID), a.admin, line{"active": false, "area_ids": []int64{bar}}, &res)
	eq(t, "dois produtos", res["products"], 2)
	all := listProducts(t, a, "?all=1")
	eq(t, "L1 inativo", all["L1"].Active, false)
	eq(t, "L2 no bar", fmt.Sprint(all["L2"].AreaIDs), fmt.Sprintf("[%d]", bar))
	a.fails(http.StatusNotFound, "não encontrada", "PUT", "/api/categories/9999/apply", a.admin, line{})

	a.fails(http.StatusBadRequest, "para qual categoria", "DELETE", fmt.Sprintf("/api/categories/%d", c.ID), a.admin, nil)
	var dest Category
	a.want(http.StatusCreated, "POST", "/api/categories", a.admin, line{"name": "Destino"}, &dest)
	a.fails(http.StatusBadRequest, "para qual categoria", "DELETE", fmt.Sprintf("/api/categories/%d?para=%d", c.ID, c.ID), a.admin, nil)
	a.want(http.StatusNoContent, "DELETE", fmt.Sprintf("/api/categories/%d?para=%d", c.ID, dest.ID), a.admin, nil, nil)
	eq(t, "os produtos vão junto", listProducts(t, a, "?all=1")["L1"].Category, "Destino")
	a.fails(http.StatusNotFound, "não encontrada", "DELETE", fmt.Sprintf("/api/categories/%d", c.ID), a.admin, nil)
}

func TestAdvanceReceiptSetting(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	pr := startPrinter(t)
	a.printer(pr.addr, false, true)
	o := a.launch(a.admin, 1, item(a.product("Prato", 5000), 1))
	path := fmt.Sprintf("/api/orders/%d/advances", o.ID)
	a.want(http.StatusCreated, "POST", path, a.admin, line{"method_id": a.cash.ID, "amount_cents": 100}, nil)
	pr.silent(t, 100*time.Millisecond)
	var s Settings
	a.ok("GET", "/api/settings", a.admin, nil, &s)
	s.AdvanceReceipt = true
	a.ok("PUT", "/api/settings", a.admin, s, nil)
	a.want(http.StatusCreated, "POST", path, a.admin, line{"method_id": a.cash.ID, "amount_cents": 200, "payer_name": "Ana"}, nil)
	if recibo := pr.next(t); !strings.Contains(recibo, "2,00") {
		t.Errorf("recibo: %q", recibo)
	}
}

func TestPrintBillAndBillPrinters(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	one, two := startPrinter(t), startPrinter(t)
	a.printer(one.addr, false, true)
	second := a.printer(two.addr, false, true)
	a.printer(startPrinter(t).addr, true, false)
	var list []Printer
	a.ok("GET", "/api/bill-printers", a.waiter(), nil, &list)
	eq(t, "só as de conta", len(list), 2)
	o := a.launch(a.admin, 1, item(a.product("Prato", 1000), 1))
	a.ok("POST", fmt.Sprintf("/api/orders/%d/print-bill?printer=%d", o.ID, second), a.admin, nil, nil)
	if !strings.Contains(two.next(t), "10,00") {
		t.Error("sai na impressora escolhida")
	}
	one.silent(t, 100*time.Millisecond)
}

func TestPrintJobsList(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	pr := startPrinter(t)
	p := a.product("Prato", 100)
	a.printer(pr.addr, true, false, p)
	a.launch(a.admin, 12, item(p, 1))
	pr.next(t)
	waitFor(t, "cupom impresso", func() bool { return a.count(`SELECT COUNT(*) FROM print_jobs WHERE status = 'ok'`) == 1 })
	_, body := a.do("GET", "/api/print-jobs", a.admin, nil)
	if !strings.Contains(string(body), `"status":"ok"`) {
		t.Fatalf("lista: %s", body)
	}
	if strings.Contains(string(body), "payload") {
		t.Errorf("a lista não precisa carregar o cupom inteiro: %s", body)
	}
}

func TestDebugEndpoints(t *testing.T) {
	a := newApp(t)
	got, body := a.do("POST", "/api/debug/client", a.admin, []line{{"kind": "api", "req_id": "r1", "ms": 12.5, "status": 200, "page": "/mesas"}, {"kind": "erro", "name": "x", "detail": "falhou", "ms": -5}})
	if got >= 300 {
		t.Fatalf("cliente: %d %s", got, body)
	}
	a.do("GET", "/api/nao-existe", a.admin, nil)
	for _, path := range []string{"/api/debug/summary", "/api/debug/events"} {
		a.ok("GET", path, a.admin, nil, nil)
	}
	if got, body := a.do("DELETE", "/api/debug/events", a.admin, nil); got >= 300 {
		t.Fatalf("limpar: %d %s", got, body)
	}
}

func TestPercentileAndAverage(t *testing.T) {
	t.Parallel()
	list := []float64{1, 2, 3, 4, 100}
	eq(t, "mediana", percentile(list, 0.5), 3)
	eq(t, "máximo", percentile(list, 1), 100)
	eq(t, "média", average(list), 22)
	eq(t, "média vazia", average(nil), 0)
	eq(t, "percentil vazio", percentile(nil, 0.5), 0)
}

func TestSPAFallback(t *testing.T) {
	a := newApp(t)
	for _, path := range []string{"/", "/mesa/12", "/relatorios/historico/caixas"} {
		res, err := http.Get(a.url + path)
		if err != nil {
			t.Fatal(err)
		}
		data, _ := io.ReadAll(res.Body)
		res.Body.Close()
		if res.StatusCode == http.StatusNotFound && strings.Contains(string(data), "frontend não compilado") {
			t.Skip("sem build do frontend em api/static")
		}
		eq(t, path, res.StatusCode, http.StatusOK)
		if !strings.Contains(string(data), `<div id="root"`) {
			t.Errorf("%s não entregou o app", path)
		}
		eq(t, "o index nunca fica em cache", res.Header.Get("Cache-Control"), "no-cache")
	}
}

func TestShutdownSignalsMain(t *testing.T) {
	a := newApp(t)
	a.ok("POST", "/api/system/shutdown", a.admin, nil, nil)
	select {
	case <-a.s.quit:
	case <-time.After(2 * time.Second):
		t.Fatal("o main não foi avisado")
	}
	a.ok("POST", "/api/system/shutdown", a.admin, nil, nil) // de novo não pode dar pânico
}

func TestServerErrHidesDetails(t *testing.T) {
	a := newApp(t)
	a.s.db.Exec(`DROP TABLE cash_moves`)
	a.openCash(0)
	got, body := a.do("POST", "/api/cash/moves", a.admin, line{"kind": "suprimento", "amount_cents": 100})
	eq(t, "status", got, http.StatusInternalServerError)
	if strings.Contains(string(body), "cash_moves") || strings.Contains(string(body), "SQL") {
		t.Fatalf("erro interno vazou: %s", body)
	}
}

// HTTP e HTTPS atendem na mesma porta, e o certificado é da CA própria (a que o celular instala).
func TestHTTPAndHTTPSOnSamePort(t *testing.T) {
	t.Parallel()
	certs, err := openCertStore(filepath.Join(t.TempDir(), "tls"))
	if err != nil {
		t.Fatal(err)
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /oi", func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, "oi") })
	mux.HandleFunc("GET /comandix-ca.crt", certs.caHandler)
	srv := &http.Server{Handler: mux}
	done := make(chan error, 1)
	go func() { done <- serveBoth(srv, ln, certs) }()
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		srv.Shutdown(ctx)
	})
	addr := ln.Addr().String()

	res, err := http.Get("http://" + addr + "/oi")
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	eq(t, "http", res.StatusCode, http.StatusOK)

	pool := x509.NewCertPool()
	if !pool.AppendCertsFromPEM(certs.caPEM()) {
		t.Fatal("CA inválida")
	}
	client := &http.Client{Transport: &http.Transport{TLSClientConfig: &tls.Config{RootCAs: pool, ServerName: "127.0.0.1"}}, Timeout: 5 * time.Second}
	res, err = client.Get("https://" + addr + "/oi")
	if err != nil {
		t.Fatalf("https com a CA própria: %v", err)
	}
	res.Body.Close()
	eq(t, "https", res.StatusCode, http.StatusOK)

	res, err = http.Get("http://" + addr + "/comandix-ca.crt")
	if err != nil {
		t.Fatal(err)
	}
	pem, _ := io.ReadAll(res.Body)
	res.Body.Close()
	if !strings.Contains(string(pem), "BEGIN CERTIFICATE") {
		t.Fatalf("download da CA: %q", pem)
	}

	strict := &http.Client{Timeout: 5 * time.Second}
	_, err = strict.Get("https://" + addr + "/oi")
	var unknown x509.UnknownAuthorityError
	if !errors.As(err, &unknown) {
		t.Fatalf("sem a CA instalada o aparelho não confia: %v", err)
	}
}

func TestCertStoreKeepsTheCA(t *testing.T) {
	t.Parallel()
	dir := filepath.Join(t.TempDir(), "tls")
	one, err := openCertStore(dir)
	if err != nil {
		t.Fatal(err)
	}
	two, err := openCertStore(dir)
	if err != nil {
		t.Fatal(err)
	}
	eq(t, "reiniciar não pede para reinstalar a CA", string(one.caPEM()), string(two.caPEM()))
}
