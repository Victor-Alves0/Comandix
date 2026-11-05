package main

import (
	"bytes"
	"crypto/hmac"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

// Cada teste sobe um Comandix de verdade (rotas, middlewares e SQLite em arquivo) numa pasta temporária.

func TestMain(m *testing.M) {
	log.SetOutput(io.Discard)
	os.Exit(m.Run())
}

type app struct {
	t     *testing.T
	s     *Server
	url   string
	admin string
	cash  PaymentMethod // dinheiro
	card  PaymentMethod // outra forma
}

func newApp(t *testing.T) *app {
	t.Helper()
	t.Parallel()
	return startApp(t)
}

// startApp sobe mais um servidor no mesmo teste (ex.: "outro computador" na importação).
func startApp(t *testing.T) *app {
	t.Helper()
	dir := t.TempDir()
	s := newServer(filepath.Join(dir, "comandix.db"))
	ts := httptest.NewServer(secure(s.debug.trace(logRequests(s.routes()))))
	t.Cleanup(func() {
		ts.Close()
		s.rdb.Close()
		s.db.Close()
	})
	a := &app{t: t, s: s, url: ts.URL}
	a.admin = a.login("admin", "admin123")
	var methods []PaymentMethod
	a.ok("GET", "/api/payment-methods", a.admin, nil, &methods)
	for _, m := range methods {
		if m.Kind == "dinheiro" && a.cash.ID == 0 {
			a.cash = m
		} else if m.Kind != "dinheiro" && a.card.ID == 0 {
			a.card = m
		}
	}
	if a.cash.ID == 0 || a.card.ID == 0 {
		t.Fatalf("formas de pagamento padrão ausentes: %+v", methods)
	}
	return a
}

// do faz a chamada e devolve status e corpo; não falha sozinho.
func (a *app) do(method, path, token string, body any) (int, []byte) {
	a.t.Helper()
	var rd io.Reader
	switch b := body.(type) {
	case nil:
	case []byte:
		rd = bytes.NewReader(b)
	case string:
		rd = strings.NewReader(b)
	default:
		data, err := json.Marshal(b)
		if err != nil {
			a.t.Fatal(err)
		}
		rd = bytes.NewReader(data)
	}
	req, err := http.NewRequest(method, a.url+path, rd)
	if err != nil {
		a.t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		a.t.Fatalf("%s %s: %v", method, path, err)
	}
	defer res.Body.Close()
	data, _ := io.ReadAll(res.Body)
	return res.StatusCode, data
}

// want exige o status e, com out, decodifica a resposta.
func (a *app) want(status int, method, path, token string, body, out any) {
	a.t.Helper()
	got, data := a.do(method, path, token, body)
	if got != status {
		a.t.Fatalf("%s %s: status %d, esperado %d: %s", method, path, got, status, data)
	}
	if out != nil {
		if err := json.Unmarshal(data, out); err != nil {
			a.t.Fatalf("%s %s: resposta inválida: %v: %s", method, path, err, data)
		}
	}
}

func (a *app) ok(method, path, token string, body, out any) {
	a.t.Helper()
	a.want(http.StatusOK, method, path, token, body, out)
}

// fails exige o status e um trecho da mensagem de erro.
func (a *app) fails(status int, msg, method, path, token string, body any) {
	a.t.Helper()
	got, data := a.do(method, path, token, body)
	if got != status {
		a.t.Fatalf("%s %s: status %d, esperado %d: %s", method, path, got, status, data)
	}
	if msg != "" && !strings.Contains(string(data), msg) {
		a.t.Fatalf("%s %s: erro %q não contém %q", method, path, data, msg)
	}
}

func (a *app) login(user, pass string) string {
	a.t.Helper()
	var out struct {
		Token string `json:"token"`
	}
	a.ok("POST", "/api/auth/login", "", map[string]string{"username": user, "password": pass}, &out)
	return out.Token
}

var seqMu sync.Mutex
var seq int

func next() int {
	seqMu.Lock()
	defer seqMu.Unlock()
	seq++
	return seq
}

const testPassword = "senha-teste"

// employee cria um funcionário e devolve token e id. body acrescenta campos (perms, area_id, view_areas...).
func (a *app) employee(role string, body map[string]any) (string, int64) {
	a.t.Helper()
	username := fmt.Sprintf("u%d", next())
	in := map[string]any{"name": "Pessoa " + username, "username": username, "password": testPassword, "role": role}
	for k, v := range body {
		in[k] = v
	}
	var out struct {
		ID int64 `json:"id"`
	}
	a.want(http.StatusCreated, "POST", "/api/employees", a.admin, in, &out)
	return a.login(in["username"].(string), testPassword), out.ID
}

func (a *app) waiter() string {
	a.t.Helper()
	tok, _ := a.employee("garcom", nil)
	return tok
}

func (a *app) product(name string, cents int64, areas ...int64) int64 {
	a.t.Helper()
	if areas == nil {
		areas = []int64{}
	}
	var p Product
	a.want(http.StatusCreated, "POST", "/api/products", a.admin, map[string]any{"name": name, "category": "Teste", "price_cents": cents, "area_ids": areas}, &p)
	return p.ID
}

func (a *app) firstArea() int64 {
	a.t.Helper()
	return a.s.firstArea()
}

func (a *app) area(name string) int64 {
	a.t.Helper()
	var out []struct {
		ID   int64  `json:"id"`
		Name string `json:"name"`
	}
	a.ok("POST", "/api/areas", a.admin, map[string]any{"name": name}, &out)
	for _, x := range out {
		if x.Name == name {
			return x.ID
		}
	}
	a.t.Fatalf("área %q não criada: %+v", name, out)
	return 0
}

func (a *app) openCash(cents int64) {
	a.t.Helper()
	a.want(http.StatusCreated, "POST", "/api/cash/open", a.admin, map[string]any{"opening_cents": cents}, nil)
}

type line = map[string]any

func item(product int64, qty int) line {
	return line{"product_id": product, "quantity": qty}
}

type launched struct {
	Order  Order         `json:"order"`
	Prints []PrintResult `json:"prints"`
}

// launch lança na mesa com o token dado e devolve a comanda (como o gerente a enxerga).
func (a *app) launch(token string, table int, items ...line) Order {
	a.t.Helper()
	var out launched
	a.want(http.StatusCreated, "POST", fmt.Sprintf("/api/tables/%d/items", table), token, map[string]any{"items": items}, &out)
	return a.order(out.Order.ID)
}

func (a *app) order(id int64) Order {
	a.t.Helper()
	var o Order
	a.ok("GET", fmt.Sprintf("/api/orders/%d", id), a.admin, nil, &o)
	return o
}

func (a *app) closeOrder(id int64, body map[string]any) launchedClose {
	a.t.Helper()
	var out launchedClose
	a.ok("POST", fmt.Sprintf("/api/orders/%d/close", id), a.admin, body, &out)
	return out
}

type launchedClose struct {
	Order  Order         `json:"order"`
	Change int64         `json:"change_cents"`
	Prints []PrintResult `json:"prints"`
}

func (a *app) pay(m PaymentMethod, cents int64) line {
	return line{"method_id": m.ID, "amount_cents": cents}
}

func (a *app) cashNow() CashSummary {
	a.t.Helper()
	var out struct {
		Open *CashSummary `json:"open"`
	}
	a.ok("GET", "/api/cash", a.admin, nil, &out)
	if out.Open == nil {
		a.t.Fatal("o caixa deveria estar aberto")
	}
	return *out.Open
}

func (a *app) count(query string, args ...any) int {
	a.t.Helper()
	var n int
	if err := a.s.rdb.QueryRow(query, args...).Scan(&n); err != nil {
		a.t.Fatalf("%s: %v", query, err)
	}
	return n
}

func eq[T comparable](t *testing.T, what string, got, want T) {
	t.Helper()
	if got != want {
		t.Fatalf("%s: obtido %v, esperado %v", what, got, want)
	}
}

// ---- Impressora falsa ----

// fakePrinter fala TCP como uma térmica de rede: responde ao DLE EOT e guarda o que recebe em cada conexão.
type fakePrinter struct {
	ln      net.Listener
	addr    string
	mu      sync.Mutex
	status  byte
	mute    int       // próximas conexões que não respondem ao status (recém-acordada, lenta)
	awakeAt time.Time // até quando está dormindo (sleep)
	got     chan []byte
}

const statusOK = 0x12

func startPrinter(t *testing.T) *fakePrinter {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	p := &fakePrinter{ln: ln, addr: ln.Addr().String(), status: statusOK, got: make(chan []byte, 64)}
	t.Cleanup(p.stop)
	go p.serve()
	return p
}

func (p *fakePrinter) stop() { p.ln.Close() }

// sleep imita a economia de energia: por d, a conexão não abre (o spooler do app recusa como a rede
// recusaria). A porta continua ocupada, então nenhum outro teste a pega nesse meio-tempo.
func (p *fakePrinter) sleep(a *app, d time.Duration) {
	p.mu.Lock()
	p.awakeAt = time.Now().Add(d)
	p.mu.Unlock()
	a.s.spool.mu.Lock()
	defer a.s.spool.mu.Unlock()
	a.s.spool.dial = func(addr string) (net.Conn, error) {
		p.mu.Lock()
		asleep := addr == p.addr && time.Now().Before(p.awakeAt)
		p.mu.Unlock()
		if asleep {
			return nil, errors.New("connection refused")
		}
		return net.DialTimeout("tcp", addr, dialTimeout)
	}
}

// wake acorda a impressora antes da hora marcada no sleep.
func (p *fakePrinter) wake() {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.awakeAt = time.Time{}
}

func (p *fakePrinter) muteStatus(n int) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.mute = n
}

func (p *fakePrinter) setStatus(b byte) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.status = b
}

func (p *fakePrinter) serve() {
	for {
		conn, err := p.ln.Accept()
		if err != nil {
			return
		}
		go p.handle(conn)
	}
}

func (p *fakePrinter) handle(conn net.Conn) {
	defer conn.Close()
	p.mu.Lock()
	mute := p.mute > 0
	if mute {
		p.mute--
	}
	p.mu.Unlock()
	var payload []byte
	buf := make([]byte, 4096)
	for {
		n, err := conn.Read(buf)
		data := buf[:n]
		for len(data) >= 3 && data[0] == 0x10 && data[1] == 0x04 {
			p.mu.Lock()
			st := p.status
			p.mu.Unlock()
			if !mute {
				conn.Write([]byte{st})
			}
			data = data[3:]
		}
		payload = append(payload, data...)
		if err != nil {
			break
		}
	}
	if len(payload) > 0 {
		p.got <- payload
	}
}

// next espera o próximo cupom que chegou à impressora.
func (p *fakePrinter) next(t *testing.T) string {
	t.Helper()
	select {
	case b := <-p.got:
		return string(b)
	case <-time.After(8 * time.Second):
		t.Fatal("a impressora não recebeu nada")
		return ""
	}
}

func (p *fakePrinter) silent(t *testing.T, d time.Duration) {
	t.Helper()
	select {
	case b := <-p.got:
		t.Fatalf("a impressora não deveria ter recebido nada: %q", b)
	case <-time.After(d):
	}
}

func (a *app) printer(addr string, orders, bills bool, products ...int64) int64 {
	a.t.Helper()
	if products == nil {
		products = []int64{}
	}
	var p Printer
	a.want(http.StatusCreated, "POST", "/api/printers", a.admin, map[string]any{
		"name": fmt.Sprintf("Impressora %d", next()), "address": addr, "paper": 80, "style": "destaque",
		"print_orders": orders, "print_bills": bills, "product_ids": products,
	}, &p)
	return p.ID
}

// tokenWith assina um token válido com a validade deslocada.
func tokenWith(s *Server, u User, gen int64, ttl time.Duration) string {
	payload := fmt.Sprintf("%d:%d:%d", u.ID, gen, time.Now().Add(ttl).Unix())
	mac := hmac.New(sha256.New, s.key())
	mac.Write([]byte(payload))
	enc := base64.RawURLEncoding
	return enc.EncodeToString([]byte(payload)) + "." + enc.EncodeToString(mac.Sum(nil))
}

func openReaderWriter(t *testing.T, path string) *sql.DB {
	t.Helper()
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	return db
}

func decode(t *testing.T, data []byte, out any) {
	t.Helper()
	if err := json.Unmarshal(data, out); err != nil {
		t.Fatalf("resposta inválida: %v: %s", err, data)
	}
}
