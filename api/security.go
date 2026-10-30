package main

import (
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"
)

// ---- Entradas ----

// maxCents é o teto de qualquer valor digitado (R$ 10 milhões): barra números absurdos que estourariam somas.
const maxCents = 1_000_000_000

// Limites de tamanho dos textos (em caracteres).
const (
	maxName  = 80  // nomes de produto, funcionário, impressora, categoria, opção
	maxShort = 200 // observação, motivo, descrição
)

// cleanText tira caracteres de controle (um ESC na observação viraria comando na impressora),
// junta espaços repetidos e corta no tamanho máximo.
func cleanText(s string, max int) string {
	s = strings.Map(func(r rune) rune {
		if r == utf8.RuneError || unicode.Is(unicode.Cf, r) {
			return -1
		}
		if unicode.IsControl(r) || unicode.IsSpace(r) {
			return ' '
		}
		return r
	}, s)
	s = strings.Join(strings.Fields(s), " ")
	if utf8.RuneCountInString(s) > max {
		s = strings.TrimSpace(string([]rune(s)[:max]))
	}
	return s
}

func validCents(v int64) bool { return v >= 0 && v <= maxCents }

// localHost aceita impressora só na rede do restaurante: IP privado, da própria máquina ou nome local.
func localHost(host string) bool {
	ip := net.ParseIP(host)
	if ip == nil {
		// Nome (ex.: impressora-cozinha.local): sem ponto ou terminado em .local/.lan.
		return !strings.Contains(host, ".") || strings.HasSuffix(host, ".local") || strings.HasSuffix(host, ".lan")
	}
	return ip.IsPrivate() || ip.IsLoopback() || ip.IsLinkLocalUnicast()
}

func validPort(p string) bool {
	n, err := strconv.Atoi(p)
	return err == nil && n >= 1 && n <= 65535
}

// ---- Tentativas de login ----

// loginGuard segura quem erra a senha várias vezes: depois de 5 erros seguidos o usuário espera 30 s,
// e a espera dobra a cada novo erro até 15 min. O aparelho tem folga maior (20 erros), porque no
// caixa todos entram pelo mesmo computador; ele só segura quem sai testando vários usuários.
type loginGuard struct {
	mu   sync.Mutex
	hits map[string]*attempts
}

type attempts struct {
	fails int
	until time.Time
	last  time.Time
}

const (
	freeFails   = 5
	freeFailsIP = 20
	firstWait   = 30 * time.Second
	maxWait     = 15 * time.Minute
)

func newLoginGuard() *loginGuard {
	g := &loginGuard{hits: map[string]*attempts{}}
	go func() {
		for range time.Tick(10 * time.Minute) {
			g.mu.Lock()
			for k, a := range g.hits {
				if time.Since(a.last) > time.Hour {
					delete(g.hits, k)
				}
			}
			g.mu.Unlock()
		}
	}()
	return g
}

// wait diz quanto falta para poder tentar de novo (zero: pode).
func (g *loginGuard) wait(keys ...string) time.Duration {
	g.mu.Lock()
	defer g.mu.Unlock()
	var longest time.Duration
	for _, k := range keys {
		if a := g.hits[k]; a != nil {
			longest = max(longest, time.Until(a.until))
		}
	}
	return longest
}

func (g *loginGuard) fail(keys ...string) {
	g.mu.Lock()
	defer g.mu.Unlock()
	for _, k := range keys {
		a := g.hits[k]
		if a == nil {
			a = &attempts{}
			g.hits[k] = a
		}
		a.fails++
		a.last = time.Now()
		free := freeFails
		if strings.HasPrefix(k, "ip:") {
			free = freeFailsIP
		}
		if a.fails >= free {
			wait := firstWait << min(a.fails-free, 10)
			a.until = time.Now().Add(min(wait, maxWait))
		}
	}
}

func (g *loginGuard) ok(keys ...string) {
	g.mu.Lock()
	defer g.mu.Unlock()
	for _, k := range keys {
		delete(g.hits, k)
	}
}

// clientIP: o endereço de quem conectou (o Comandix fica direto na rede, sem proxy na frente).
func clientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

// ---- Navegador ----

// secure põe os cabeçalhos que impedem a página de ser embutida em outro site, de carregar
// scripts de fora e de vazar o endereço; o token nunca vai em cookie, então não há CSRF.
func secure(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
		h.Set("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
		if strings.HasPrefix(r.URL.Path, "/api/") {
			h.Set("Cache-Control", "no-store") // dados de conta não ficam no cache do aparelho
		}
		next.ServeHTTP(w, r)
	})
}
