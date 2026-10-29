package main

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"golang.org/x/crypto/bcrypt"
)

const tokenTTL = 12 * time.Hour // um turno

type User struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
	Role string `json:"role"`
}

type ctxKey struct{}

func userFrom(r *http.Request) User { return r.Context().Value(ctxKey{}).(User) }

// Token: base64(id:role:exp).base64(hmac)
func (s *Server) signToken(u User) string {
	payload := fmt.Sprintf("%d:%s:%d", u.ID, u.Role, time.Now().Add(tokenTTL).Unix())
	mac := hmac.New(sha256.New, s.secret)
	mac.Write([]byte(payload))
	enc := base64.RawURLEncoding
	return enc.EncodeToString([]byte(payload)) + "." + enc.EncodeToString(mac.Sum(nil))
}

func (s *Server) parseToken(tok string) (int64, bool) {
	p, sig, ok := strings.Cut(tok, ".")
	if !ok {
		return 0, false
	}
	enc := base64.RawURLEncoding
	payload, err1 := enc.DecodeString(p)
	got, err2 := enc.DecodeString(sig)
	if err1 != nil || err2 != nil {
		return 0, false
	}
	mac := hmac.New(sha256.New, s.secret)
	mac.Write(payload)
	if !hmac.Equal(got, mac.Sum(nil)) {
		return 0, false
	}
	parts := strings.Split(string(payload), ":")
	if len(parts) != 3 {
		return 0, false
	}
	exp, _ := strconv.ParseInt(parts[2], 10, 64)
	if time.Now().Unix() > exp {
		return 0, false
	}
	id, err := strconv.ParseInt(parts[0], 10, 64)
	return id, err == nil
}

// auth valida o token e recarrega o funcionário do banco, assim desativar alguém corta o acesso na hora.
func (s *Server) auth(next http.HandlerFunc, roles ...string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		id, ok := s.parseToken(strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer "))
		if !ok {
			writeErr(w, http.StatusUnauthorized, "sessão expirada, entre novamente")
			return
		}
		var u User
		err := s.db.QueryRow(`SELECT id, name, role FROM employees WHERE id = ? AND active = 1`, id).Scan(&u.ID, &u.Name, &u.Role)
		if err != nil {
			writeErr(w, http.StatusUnauthorized, "usuário inativo")
			return
		}
		if len(roles) > 0 && u.Role != "admin" && !contains(roles, u.Role) {
			writeErr(w, http.StatusForbidden, "sem permissão")
			return
		}
		next(w, r.WithContext(context.WithValue(r.Context(), ctxKey{}, u)))
	}
}

func (s *Server) login(w http.ResponseWriter, r *http.Request) {
	var in struct{ Username, Password string }
	if !readJSON(w, r, &in) {
		return
	}
	var u User
	var hash string
	err := s.db.QueryRow(`SELECT id, name, role, password_hash FROM employees WHERE username = ? AND active = 1`,
		strings.ToLower(strings.TrimSpace(in.Username))).Scan(&u.ID, &u.Name, &u.Role, &hash)
	if err != nil || bcrypt.CompareHashAndPassword([]byte(hash), []byte(in.Password)) != nil {
		writeErr(w, http.StatusUnauthorized, "usuário ou senha inválidos")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"token": s.signToken(u), "user": u})
}

func (s *Server) me(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, userFrom(r))
}

// financial diz se o funcionário pode ver valores (totais de mesa, faturamento). Garçom e cozinha não veem.
func financial(u User) bool { return u.Role == "admin" || u.Role == "caixa" }

func contains(list []string, v string) bool {
	for _, x := range list {
		if x == v {
			return true
		}
	}
	return false
}
