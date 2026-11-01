package main

import (
	"encoding/base64"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestLogin(t *testing.T) {
	a := newApp(t)
	var out struct {
		Token string `json:"token"`
		User  User   `json:"user"`
	}
	a.ok("POST", "/api/auth/login", "", line{"username": "  ADMIN ", "password": "admin123"}, &out)
	eq(t, "função", out.User.Role, "admin")
	var me User
	a.ok("GET", "/api/auth/me", out.Token, nil, &me)
	eq(t, "me", me.ID, out.User.ID)

	a.fails(http.StatusUnauthorized, "inválidos", "POST", "/api/auth/login", "", line{"username": "admin", "password": "errada"})
	a.fails(http.StatusUnauthorized, "inválidos", "POST", "/api/auth/login", "", line{"username": "ninguem", "password": "x"})
	a.fails(http.StatusUnauthorized, "inválidos", "POST", "/api/auth/login", "", line{"username": "' OR 1=1 --", "password": "' OR 1=1 --"})
}

func TestLoginErrorDoesNotRevealUser(t *testing.T) {
	a := newApp(t)
	_, wrongPass := a.do("POST", "/api/auth/login", "", line{"username": "admin", "password": "x"})
	_, noUser := a.do("POST", "/api/auth/login", "", line{"username": "fantasma", "password": "x"})
	eq(t, "mensagem igual", string(wrongPass), string(noUser))
}

func TestLoginLockout(t *testing.T) {
	a := newApp(t)
	for i := 0; i < freeFails; i++ {
		a.fails(http.StatusUnauthorized, "", "POST", "/api/auth/login", "", line{"username": "admin", "password": "x"})
	}
	a.fails(http.StatusTooManyRequests, "muitas tentativas", "POST", "/api/auth/login", "", line{"username": "admin", "password": "admin123"})
	a.fails(http.StatusTooManyRequests, "", "POST", "/api/auth/login", "", line{"username": " Admin ", "password": "admin123"})
	// Quem já estava dentro continua trabalhando.
	a.ok("GET", "/api/auth/me", a.admin, nil, nil)
}

func TestLoginSuccessClearsFailures(t *testing.T) {
	a := newApp(t)
	for round := 0; round < 3; round++ {
		for i := 0; i < freeFails-1; i++ {
			a.fails(http.StatusUnauthorized, "", "POST", "/api/auth/login", "", line{"username": "admin", "password": "x"})
		}
		a.login("admin", "admin123")
	}
}

func TestTokenTamperingAndExpiry(t *testing.T) {
	a := newApp(t)
	enc := base64.RawURLEncoding
	p, sig, _ := strings.Cut(a.admin, ".")
	raw, _ := enc.DecodeString(p)
	parts := strings.Split(string(raw), ":")
	forged := enc.EncodeToString([]byte("999:" + parts[1] + ":" + parts[2]))
	a.fails(http.StatusUnauthorized, "", "GET", "/api/auth/me", forged+"."+sig, nil)

	expired := fmt.Sprintf("%s:%s:%d", parts[0], parts[1], time.Now().Add(-time.Minute).Unix())
	if _, _, ok := a.s.parseToken(enc.EncodeToString([]byte(expired)) + "." + sig); ok {
		t.Fatal("token alterado passou")
	}
	var u User
	u.ID = 1
	old := tokenWith(a.s, u, 0, -time.Minute)
	a.fails(http.StatusUnauthorized, "", "GET", "/api/auth/me", old, nil)
}

func TestChangePassword(t *testing.T) {
	a := newApp(t)
	var id int64
	username := fmt.Sprintf("troca%d", next())
	var created struct {
		ID int64 `json:"id"`
	}
	a.want(http.StatusCreated, "POST", "/api/employees", a.admin, line{"name": "Troca", "username": username, "password": "antiga1", "role": "garcom"}, &created)
	id = created.ID
	tok := a.login(username, "antiga1")
	other := a.login(username, "antiga1")

	a.fails(http.StatusForbidden, "senha atual", "POST", "/api/auth/password", tok, line{"current": "errada", "password": "nova123"})
	a.ok("GET", "/api/auth/me", tok, nil, nil) // senha errada não derruba o login
	a.fails(http.StatusBadRequest, "3 caracteres", "POST", "/api/auth/password", tok, line{"current": "antiga1", "password": "ab"})
	a.fails(http.StatusBadRequest, "longa", "POST", "/api/auth/password", tok, line{"current": "antiga1", "password": strings.Repeat("x", 73)})

	var out struct {
		Token string `json:"token"`
	}
	a.ok("POST", "/api/auth/password", tok, line{"current": "antiga1", "password": "nova123"}, &out)
	a.ok("GET", "/api/auth/me", out.Token, nil, nil)
	a.fails(http.StatusUnauthorized, "", "GET", "/api/auth/me", other, nil)
	a.fails(http.StatusUnauthorized, "", "GET", "/api/auth/me", tok, nil)
	a.fails(http.StatusUnauthorized, "", "POST", "/api/auth/login", "", line{"username": username, "password": "antiga1"})
	a.login(username, "nova123")
	_ = id
}

func TestAdminChangesOwnPasswordWithoutCurrent(t *testing.T) {
	a := newApp(t)
	var out struct {
		Token string `json:"token"`
	}
	a.ok("POST", "/api/auth/password", a.admin, line{"password": "outra-senha"}, &out)
	a.login("admin", "outra-senha")
	a.ok("GET", "/api/auth/me", out.Token, nil, nil)
}

func TestSessionEndsOnAccessChange(t *testing.T) {
	a := newApp(t)
	base := func(id int64, username string, extra line) line {
		in := line{"name": "X", "username": username, "role": "garcom", "active": true}
		for k, v := range extra {
			in[k] = v
		}
		return in
	}
	cases := map[string]line{
		"desativado":   {"active": false},
		"outra função": {"role": "caixa"},
		"senha nova":   {"password": "trocada"},
	}
	for name, change := range cases {
		username := fmt.Sprintf("s%d", next())
		var created struct {
			ID int64 `json:"id"`
		}
		a.want(http.StatusCreated, "POST", "/api/employees", a.admin, line{"name": "X", "username": username, "password": testPassword, "role": "garcom"}, &created)
		tok := a.login(username, testPassword)
		a.want(http.StatusNoContent, "PUT", fmt.Sprintf("/api/employees/%d", created.ID), a.admin, base(created.ID, username, change), nil)
		if got, _ := a.do("GET", "/api/auth/me", tok, nil); got != http.StatusUnauthorized {
			t.Errorf("%s: sessão continuou (%d)", name, got)
		}
	}
	// Só mudar o nome não derruba ninguém.
	username := fmt.Sprintf("s%d", next())
	var created struct {
		ID int64 `json:"id"`
	}
	a.want(http.StatusCreated, "POST", "/api/employees", a.admin, line{"name": "X", "username": username, "password": testPassword, "role": "garcom"}, &created)
	tok := a.login(username, testPassword)
	a.want(http.StatusNoContent, "PUT", fmt.Sprintf("/api/employees/%d", created.ID), a.admin, base(created.ID, username, line{"name": "Novo nome"}), nil)
	a.ok("GET", "/api/auth/me", tok, nil, nil)
}

func TestInactiveCannotLogin(t *testing.T) {
	a := newApp(t)
	username := fmt.Sprintf("i%d", next())
	var created struct {
		ID int64 `json:"id"`
	}
	a.want(http.StatusCreated, "POST", "/api/employees", a.admin, line{"name": "X", "username": username, "password": testPassword, "role": "garcom"}, &created)
	a.want(http.StatusNoContent, "PUT", fmt.Sprintf("/api/employees/%d", created.ID), a.admin, line{"name": "X", "username": username, "role": "garcom", "active": false}, nil)
	a.fails(http.StatusUnauthorized, "", "POST", "/api/auth/login", "", line{"username": username, "password": testPassword})
}
