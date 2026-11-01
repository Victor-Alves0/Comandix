package main

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"log"
	"net/http"
	"strconv"
	"strings"
	"time"

	"golang.org/x/crypto/bcrypt"
)

const tokenTTL = 12 * time.Hour // um turno

type User struct {
	ID        int64    `json:"id"`
	Name      string   `json:"name"`
	Role      string   `json:"role"`
	Perms     []string `json:"perms"`   // o que pode fazer na mesa; gerente e caixa podem tudo
	AreaID    int64    `json:"area_id"` // área de produção onde trabalha; 0 é todas
	AreaName  string   `json:"area_name"`
	ViewAreas []int64  `json:"view_areas,omitempty"` // garçom: áreas de produção que pode acompanhar
}

// Permissões de mesa. Gerente e caixa têm todas; cada garçom tem as suas (Gestão → Funcionários).
var allPerms = []string{"lancar", "transferir", "cancelar", "reimprimir", "conta", "ver_total", "producao", "historico", "som"}

// defaultWaiterPerms: o que um garçom novo já pode fazer.
const defaultWaiterPerms = "lancar,transferir,reimprimir,conta"

var permLabel = map[string]string{
	"lancar": "lançar itens", "transferir": "transferir itens", "cancelar": "cancelar itens",
	"reimprimir": "reimprimir itens", "conta": "tirar a conta", "ver_total": "ver o valor da conta", "producao": "alterar a produção", "som": "controlar o som", "historico": "consultar o histórico temporal",
}

func (u User) can(p string) bool { return contains(u.Perms, p) }

// withPerms preenche as permissões a partir da função e do que foi marcado para o garçom.
func (u *User) withPerms(saved string) {
	switch u.Role {
	case "admin", "caixa":
		u.Perms = allPerms
	case "garcom":
		u.Perms = []string{}
		for _, p := range strings.Split(saved, ",") {
			if contains(allPerms, p) {
				u.Perms = append(u.Perms, p)
			}
		}
	default:
		u.Perms = []string{}
	}
}

// perm libera a rota para quem tem a permissão (gerente e caixa sempre têm).
func (s *Server) perm(p string, next http.HandlerFunc) http.HandlerFunc {
	return s.auth(func(w http.ResponseWriter, r *http.Request) {
		if !userFrom(r).can(p) {
			writeErr(w, http.StatusForbidden, "você não tem permissão para "+permLabel[p]+"; peça ao gerente")
			return
		}
		next(w, r)
	})
}

type ctxKey struct{}

func userFrom(r *http.Request) User { return r.Context().Value(ctxKey{}).(User) }

// Token: base64(id:geração:exp).base64(hmac). A geração (employees.session_gen) sobe quando a senha,
// a função ou o acesso do funcionário mudam: os aparelhos já logados saem na hora.
func (s *Server) signToken(u User, gen int64) string {
	payload := fmt.Sprintf("%d:%d:%d", u.ID, gen, time.Now().Add(tokenTTL).Unix())
	mac := hmac.New(sha256.New, s.key())
	mac.Write([]byte(payload))
	enc := base64.RawURLEncoding
	return enc.EncodeToString([]byte(payload)) + "." + enc.EncodeToString(mac.Sum(nil))
}

func (s *Server) parseToken(tok string) (id, gen int64, ok bool) {
	p, sig, ok := strings.Cut(tok, ".")
	if !ok {
		return 0, 0, false
	}
	enc := base64.RawURLEncoding
	payload, err1 := enc.DecodeString(p)
	got, err2 := enc.DecodeString(sig)
	if err1 != nil || err2 != nil {
		return 0, 0, false
	}
	mac := hmac.New(sha256.New, s.key())
	mac.Write(payload)
	if !hmac.Equal(got, mac.Sum(nil)) {
		return 0, 0, false
	}
	parts := strings.Split(string(payload), ":")
	if len(parts) != 3 {
		return 0, 0, false
	}
	exp, errExp := strconv.ParseInt(parts[2], 10, 64)
	id, errID := strconv.ParseInt(parts[0], 10, 64)
	gen, errGen := strconv.ParseInt(parts[1], 10, 64)
	if errExp != nil || errID != nil || errGen != nil || time.Now().Unix() > exp {
		return 0, 0, false
	}
	return id, gen, true
}

// auth valida o token e recarrega o funcionário do banco, assim desativar alguém corta o acesso na hora.
func (s *Server) auth(next http.HandlerFunc, roles ...string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		id, gen, ok := s.parseToken(strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer "))
		if !ok {
			writeErr(w, http.StatusUnauthorized, "sessão expirada, entre novamente")
			return
		}
		var u User
		var perms string
		err := s.rdb.QueryRow(`SELECT id, name, role, perms, area_id, COALESCE((SELECT a.name FROM production_areas a WHERE a.id = employees.area_id), '') FROM employees WHERE id = ? AND active = 1 AND deleted = 0 AND session_gen = ?`, id, gen).
			Scan(&u.ID, &u.Name, &u.Role, &perms, &u.AreaID, &u.AreaName)
		if err != nil {
			writeErr(w, http.StatusUnauthorized, "sessão encerrada, entre novamente")
			return
		}
		u.withPerms(perms)
		u.ViewAreas = s.viewAreas(u)
		if t, ok := w.(*traced); ok {
			t.user = u.Name
		}
		if len(roles) > 0 && u.Role != "admin" && !contains(roles, u.Role) {
			writeErr(w, http.StatusForbidden, "sem permissão")
			return
		}
		next(w, r.WithContext(context.WithValue(r.Context(), ctxKey{}, u)))
	}
}

// dummyHash é comparado quando o usuário não existe: a resposta demora o mesmo, sem revelar quem existe.
var dummyHash, _ = bcrypt.GenerateFromPassword([]byte("comandix-sem-usuario"), bcrypt.DefaultCost)

func (s *Server) login(w http.ResponseWriter, r *http.Request) {
	var in struct{ Username, Password string }
	if !readJSON(w, r, &in) {
		return
	}
	username := strings.ToLower(strings.TrimSpace(in.Username))
	keys := []string{"ip:" + clientIP(r), "user:" + username}
	if wait := s.guard.wait(keys...); wait > 0 {
		writeErr(w, http.StatusTooManyRequests, fmt.Sprintf("muitas tentativas erradas; tente de novo em %s", waitText(wait)))
		return
	}
	var u User
	var hash, perms string
	var gen int64
	err := s.db.QueryRow(`SELECT id, name, role, password_hash, perms, session_gen, area_id, COALESCE((SELECT a.name FROM production_areas a WHERE a.id = employees.area_id), '') FROM employees WHERE username = ? AND active = 1 AND deleted = 0`,
		username).Scan(&u.ID, &u.Name, &u.Role, &hash, &perms, &gen, &u.AreaID, &u.AreaName)
	if err != nil {
		hash = string(dummyHash)
	}
	if bcrypt.CompareHashAndPassword([]byte(hash), []byte(in.Password)) != nil || err != nil {
		s.guard.fail(keys...)
		log.Printf("login recusado: usuário %q de %s", username, clientIP(r))
		writeErr(w, http.StatusUnauthorized, "usuário ou senha inválidos")
		return
	}
	s.guard.ok(keys...)
	u.withPerms(perms)
	u.ViewAreas = s.viewAreas(u)
	writeJSON(w, http.StatusOK, map[string]any{"token": s.signToken(u, gen), "user": u})
}

func waitText(d time.Duration) string {
	if d < time.Minute {
		return fmt.Sprintf("%d s", int(d.Seconds())+1)
	}
	return fmt.Sprintf("%d min", int(d.Minutes())+1)
}

// changePassword troca a senha de quem está logado. Só o gerente dispensa a senha atual.
// Os outros aparelhos saem do sistema; este recebe um token novo e continua.
func (s *Server) changePassword(w http.ResponseWriter, r *http.Request) {
	var in struct{ Current, Password string }
	if !readJSON(w, r, &in) {
		return
	}
	u := userFrom(r)
	switch {
	case len(in.Password) > 72:
		writeErr(w, http.StatusBadRequest, "senha longa demais (máximo 72 caracteres)")
		return
	case len([]rune(in.Password)) < 3:
		writeErr(w, http.StatusBadRequest, "a senha precisa de pelo menos 3 caracteres")
		return
	}
	if u.Role != "admin" {
		key := fmt.Sprintf("senha:%d", u.ID)
		if wait := s.guard.wait(key); wait > 0 {
			writeErr(w, http.StatusTooManyRequests, fmt.Sprintf("muitas tentativas erradas; tente de novo em %s", waitText(wait)))
			return
		}
		var hash string
		if err := s.db.QueryRow(`SELECT password_hash FROM employees WHERE id = ?`, u.ID).Scan(&hash); err != nil {
			serverErr(w, err)
			return
		}
		// 403 e não 401: senha atual errada não pode derrubar o login.
		if bcrypt.CompareHashAndPassword([]byte(hash), []byte(in.Current)) != nil {
			s.guard.fail(key)
			writeErr(w, http.StatusForbidden, "senha atual incorreta")
			return
		}
		s.guard.ok(key)
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(in.Password), bcrypt.DefaultCost)
	if err != nil {
		serverErr(w, err)
		return
	}
	var gen int64
	if err := s.db.QueryRow(`UPDATE employees SET password_hash = ?, session_gen = session_gen + 1 WHERE id = ? RETURNING session_gen`, string(hash), u.ID).Scan(&gen); err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"token": s.signToken(u, gen)})
}

// endSessions tira do sistema todos os aparelhos logados com esse funcionário.
func (s *Server) endSessions(id int64) {
	s.db.Exec(`UPDATE employees SET session_gen = session_gen + 1 WHERE id = ?`, id)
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
