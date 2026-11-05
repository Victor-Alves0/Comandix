package main

import (
	"fmt"
	"net/http"
	"os"
	"regexp"
	"strings"
	"testing"
)

// Lê as rotas do próprio código: rota nova entra nesta verificação sem ninguém lembrar.
var routeRE = regexp.MustCompile(`mux\.HandleFunc\("(\w+) (/api/[^"]+)", (.+)\)`)

type route struct{ method, path, handler string }

func allRoutes(t *testing.T) []route {
	t.Helper()
	src, err := os.ReadFile("main.go")
	if err != nil {
		t.Fatal(err)
	}
	var out []route
	for _, m := range routeRE.FindAllStringSubmatch(string(src), -1) {
		out = append(out, route{m[1], m[2], m[3]})
	}
	if len(out) < 80 {
		t.Fatalf("só %d rotas encontradas: a leitura do main.go quebrou", len(out))
	}
	return out
}

func fill(path string) string {
	return regexp.MustCompile(`\{[^}]+\}`).ReplaceAllString(path, "1")
}

// GET /api/fonts/{file}: o navegador pede a fonte (@font-face) sem o token; só entrega as fontes
// livres embutidas (TestDesignedPrinterAPI confere que nada além delas sai por ali).
var public = map[string]bool{"GET /api/health": true, "POST /api/auth/login": true, "GET /api/fonts/{file}": true}

func TestEveryRouteRequiresLogin(t *testing.T) {
	a := newApp(t)
	for _, r := range allRoutes(t) {
		if public[r.method+" "+r.path] {
			continue
		}
		for _, tok := range []string{"", "lixo", "a.b", a.admin + "x"} {
			if got, body := a.do(r.method, fill(r.path), tok, "{}"); got != http.StatusUnauthorized {
				t.Errorf("%s %s com token %q: %d %s", r.method, r.path, tok, got, body)
			}
		}
	}
}

// As rotas de gerente, lidas do código, não abrem para os outros perfis.
func TestAdminRoutesForbidOtherRoles(t *testing.T) {
	a := newApp(t)
	tokens := map[string]string{}
	for _, role := range []string{"garcom", "caixa", "cozinha"} {
		tokens[role], _ = a.employee(role, nil)
	}
	checked := 0
	for _, r := range allRoutes(t) {
		if !strings.HasSuffix(r.handler, `, "admin")`) {
			continue
		}
		checked++
		for role, tok := range tokens {
			if got, body := a.do(r.method, fill(r.path), tok, "{}"); got != http.StatusForbidden {
				t.Errorf("%s %s como %s: %d %s", r.method, r.path, role, got, body)
			}
		}
	}
	if checked < 30 {
		t.Fatalf("só %d rotas de gerente conferidas", checked)
	}
}

func TestRoleMatrix(t *testing.T) {
	a := newApp(t)
	garcom, _ := a.employee("garcom", map[string]any{"perms": []string{}})
	caixa, _ := a.employee("caixa", nil)
	cozinha, _ := a.employee("cozinha", nil)
	cases := []struct {
		method, path string
		denied       []string
	}{
		{"GET", "/api/cash", []string{garcom, cozinha}},
		{"POST", "/api/cash/open", []string{garcom, cozinha}},
		{"POST", "/api/cash/moves", []string{garcom, cozinha}},
		{"POST", "/api/cash/close", []string{garcom, cozinha}},
		{"GET", "/api/cash/sessions", []string{garcom, cozinha}},
		{"GET", "/api/dashboard", []string{garcom, cozinha}},
		{"GET", "/api/orders", []string{garcom, cozinha}},
		{"POST", "/api/orders/1/close", []string{garcom, cozinha}},
		{"POST", "/api/orders/1/advances", []string{garcom, cozinha}},
		{"POST", "/api/orders/1/advances/1/cancel", []string{garcom, cozinha}},
		{"GET", "/api/payment-methods", []string{garcom, cozinha}},
		{"POST", "/api/print-jobs/1/discard", []string{garcom, cozinha}},
		{"GET", "/api/reports/sales", []string{garcom, cozinha, caixa}},
		{"POST", "/api/kitchen/call", []string{garcom, caixa}},
		{"GET", "/api/kitchen/waiters", []string{garcom, caixa}},
		{"POST", "/api/orders/1/items/1/refuse", []string{caixa}},
		{"POST", "/api/orders/1/release", []string{cozinha}},
		// Permissões de mesa: garçom sem nenhuma e produção não fazem.
		{"POST", "/api/tables/1/items", []string{garcom, cozinha}},
		{"POST", "/api/orders/1/items", []string{garcom, cozinha}},
		{"POST", "/api/orders/1/transfer", []string{garcom, cozinha}},
		{"POST", "/api/orders/1/items/1/cancel", []string{garcom, cozinha}},
		{"POST", "/api/orders/1/cancel", []string{garcom, cozinha}},
		{"POST", "/api/orders/1/request-bill", []string{garcom, cozinha}},
		{"POST", "/api/orders/1/reprint", []string{garcom, cozinha}},
	}
	for _, c := range cases {
		for i, tok := range c.denied {
			if got, body := a.do(c.method, c.path, tok, "{}"); got != http.StatusForbidden {
				t.Errorf("%s %s (perfil %d da lista): %d %s", c.method, c.path, i, got, body)
			}
		}
	}
}

func TestWaiterDefaultPerms(t *testing.T) {
	a := newApp(t)
	a.openCash(0)
	g := a.waiter()
	p := a.product("Água", 500)
	o := a.launch(g, 1, item(p, 1))
	path := fmt.Sprintf("/api/orders/%d", o.ID)
	a.want(http.StatusOK, "POST", path+"/request-bill", g, nil, nil)
	a.fails(http.StatusForbidden, "cancelar", "POST", fmt.Sprintf("%s/items/%d/cancel", path, o.Items[0].ID), g, line{"quantity": 1})
	a.fails(http.StatusForbidden, "", "POST", path+"/cancel", g, line{})
}

func TestUnknownAPIRouteIs404JSON(t *testing.T) {
	a := newApp(t)
	got, body := a.do("GET", "/api/nao-existe", "", nil)
	eq(t, "status", got, http.StatusNotFound)
	if !strings.Contains(string(body), "rota não encontrada") {
		t.Fatalf("corpo: %s", body)
	}
}

func TestSecurityHeaders(t *testing.T) {
	a := newApp(t)
	req, _ := http.NewRequest("GET", a.url+"/api/health", nil)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	for k, want := range map[string]string{
		"X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer", "Cache-Control": "no-store",
	} {
		eq(t, k, res.Header.Get(k), want)
	}
	if csp := res.Header.Get("Content-Security-Policy"); !strings.Contains(csp, "script-src 'self'") || !strings.Contains(csp, "frame-ancestors 'none'") {
		t.Fatalf("CSP: %s", csp)
	}
}

func TestHealthIsPublic(t *testing.T) {
	a := newApp(t)
	var out map[string]string
	a.ok("GET", "/api/health", "", nil, &out)
	eq(t, "app", out["app"], "comandix")
}

func TestInvalidJSONAnd1MBLimit(t *testing.T) {
	a := newApp(t)
	a.fails(http.StatusBadRequest, "JSON inválido", "POST", "/api/auth/login", "", "{nao")
	huge := `{"username":"` + strings.Repeat("x", 2<<20) + `"}`
	a.fails(http.StatusBadRequest, "JSON inválido", "POST", "/api/auth/login", "", huge)
	a.fails(http.StatusBadRequest, "", "GET", "/api/orders/abc", a.admin, nil)
}
