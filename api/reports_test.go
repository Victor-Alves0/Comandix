package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"
)

// shift: duas contas fechadas, uma cancelada e uma mesa aberta.
func shift(t *testing.T) *app {
	a := newApp(t)
	a.openCash(0)
	p := a.product("Prato", 2000)
	q := a.product("Doce", 500)
	one := a.launch(a.admin, 1, item(p, 2), item(q, 1)) // 4500
	a.closeOrder(one.ID, line{"discount_cents": 500, "tip_cents": 300, "payments": []line{a.pay(a.cash, 4000)}})
	two := a.launch(a.admin, 2, item(p, 1)) // 2000 + 200 de serviço
	a.closeOrder(two.ID, line{"service_cents": 200, "payments": []line{a.pay(a.card, 2200)}})
	three := a.launch(a.admin, 3, item(p, 5))
	a.ok("POST", fmt.Sprintf("/api/orders/%d/cancel", three.ID), a.admin, line{"reason": "teste"}, nil)
	a.launch(a.admin, 4, item(q, 1))
	return a
}

func TestDashboardNumbers(t *testing.T) {
	a := shift(t)
	var d Dashboard
	a.ok("GET", "/api/dashboard", a.admin, nil, &d)
	eq(t, "faturamento sem a cancelada", d.Today.RevenueCents, 6200)
	eq(t, "contas", d.Today.Orders, 2)
	eq(t, "mesas abertas", d.Open.Tables, 1)
	eq(t, "em aberto", d.Open.TotalCents, 500)
	if d.CashSession == nil {
		t.Fatal("o caixa está aberto")
	}
}

func TestSalesReport(t *testing.T) {
	a := shift(t)
	today := time.Now().Format("2006-01-02")
	var out map[string]json.RawMessage
	a.ok("GET", "/api/reports/sales?from="+today+"&to="+today, a.admin, nil, &out)
	var revenue int64
	if err := json.Unmarshal(out["total_cents"], &revenue); err != nil {
		t.Fatalf("relatório: %v: %v", err, keys(out))
	}
	eq(t, "faturamento", revenue, 6200)
	var orders int
	json.Unmarshal(out["orders"], &orders)
	eq(t, "contas", orders, 2)
	var tips int64
	json.Unmarshal(out["tips_cents"], &tips)
	eq(t, "gorjetas", tips, 300)
	body, _ := json.Marshal(out)
	if strings.Contains(string(body), "Mesa cancelada") {
		t.Errorf("cancelada não é venda: %s", body)
	}

	a.fails(http.StatusBadRequest, "", "GET", "/api/reports/sales?from=abc&to=def", a.admin, nil)
	a.fails(http.StatusBadRequest, "", "GET", "/api/reports/sales?from=2026-02-02&to=2026-02-01", a.admin, nil)
	a.ok("GET", "/api/reports/sales?from=2000-01-01&to=2000-01-02", a.admin, nil, &out)
	json.Unmarshal(out["total_cents"], &revenue)
	eq(t, "período sem vendas", revenue, 0)
}

func keys(m map[string]json.RawMessage) []string {
	out := []string{}
	for k := range m {
		out = append(out, k)
	}
	return out
}

func TestAnalysisReport(t *testing.T) {
	a := shift(t)
	var out struct {
		Waiters []WaiterStats `json:"waiters"`
	}
	a.ok("GET", "/api/reports/analysis", a.admin, nil, &out)
	eq(t, "um garçom", len(out.Waiters), 1)
	eq(t, "contas do garçom", out.Waiters[0].Tables, 2)
	eq(t, "desconto", out.Waiters[0].DiscountCents, 500)
	eq(t, "serviço", out.Waiters[0].ServiceCents, 200)
}

func TestClosedOrdersList(t *testing.T) {
	a := shift(t)
	var list []ClosedOrder
	a.ok("GET", "/api/orders", a.admin, nil, &list)
	var total int64
	for _, o := range list {
		total += o.TotalCents
	}
	eq(t, "soma das contas", total, 6200)
}

func TestGoals(t *testing.T) {
	a := newApp(t)
	in := line{"daily_goal_cents": 100000, "monthly_goal_cents": 2000000}
	a.ok("PUT", "/api/goals", a.admin, in, nil)
	var out map[string]any
	a.ok("GET", "/api/goals", a.admin, nil, &out)
	eq(t, "meta do dia", out["daily_goal_cents"], any(float64(100000)))
	if got, _ := a.do("PUT", "/api/goals", a.admin, line{"daily_goal_cents": -1}); got != http.StatusBadRequest {
		t.Errorf("meta negativa: %d", got)
	}
}
