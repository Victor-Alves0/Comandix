package main

import (
	"cmp"
	"database/sql"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"
	"runtime"
	"runtime/debug"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// Debug: mede cada chamada da API, as ações e telas no aparelho, as impressões e os erros.
// Fica num banco à parte (comandix-debug.db): medir nunca disputa a conexão única dos pedidos,
// e perder esse arquivo não perde nada do restaurante. Corpo de requisição não é gravado (tem senha).

const (
	debugKeep  = 300_000 // eventos guardados; os mais antigos saem
	debugQueue = 5_000   // fila até o gravador; cheia, o evento é descartado e contado
)

type debugEvent struct {
	ID       int64    `json:"id"`
	At       int64    `json:"at"` // unix em ms
	Kind     string   `json:"kind"`
	ReqID    string   `json:"req_id,omitempty"`
	Method   string   `json:"method,omitempty"`
	Name     string   `json:"name"`
	Path     string   `json:"path,omitempty"`
	Status   int      `json:"status"`
	Ms       float64  `json:"ms"`
	ClientMs *float64 `json:"client_ms,omitempty"`
	User     string   `json:"user,omitempty"`
	Page     string   `json:"page,omitempty"`
	Detail   string   `json:"detail,omitempty"`
}

type clientTiming struct {
	reqID, page string
	ms          float64
}

type debugLog struct {
	db      *sql.DB
	path    string
	started time.Time
	events  chan debugEvent
	timings chan clientTiming
	dropped atomic.Int64
	cacheMu sync.Mutex
	cache   map[int]cachedSummary // por período
}

type cachedSummary struct {
	body  map[string]any
	until time.Time
}

func newDebugLog(dbPath string) *debugLog {
	path := strings.TrimSuffix(dbPath, ".db") + "-debug.db"
	d := &debugLog{path: path, started: time.Now(), cache: map[int]cachedSummary{}, events: make(chan debugEvent, debugQueue), timings: make(chan clientTiming, debugQueue)}
	db, err := sql.Open("sqlite", path+"?_pragma=journal_mode(WAL)&_pragma=synchronous(OFF)&_pragma=busy_timeout(5000)")
	if err == nil {
		_, err = db.Exec(`CREATE TABLE IF NOT EXISTS debug_events (
			id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, kind TEXT NOT NULL, req_id TEXT NOT NULL DEFAULT '',
			method TEXT NOT NULL DEFAULT '', name TEXT NOT NULL, path TEXT NOT NULL DEFAULT '', status INTEGER NOT NULL DEFAULT 0,
			ms REAL NOT NULL DEFAULT 0, client_ms REAL, user TEXT NOT NULL DEFAULT '', page TEXT NOT NULL DEFAULT '', detail TEXT NOT NULL DEFAULT '');
			CREATE INDEX IF NOT EXISTS debug_at ON debug_events(at);
			CREATE INDEX IF NOT EXISTS debug_req ON debug_events(req_id) WHERE req_id != '';`)
	}
	if err != nil {
		log.Println("debug desligado:", err) // o sistema segue funcionando sem medição
		return d
	}
	d.db = db
	go d.writer()
	return d
}

func (d *debugLog) record(e debugEvent) {
	if e.At == 0 {
		e.At = time.Now().UnixMilli()
	}
	select {
	case d.events <- e:
	default:
		d.dropped.Add(1)
	}
}

// writer grava em lotes, uma vez por segundo, e apara o histórico de tempos em tempos.
func (d *debugLog) writer() {
	tick := time.NewTicker(time.Second)
	trim := time.NewTicker(10 * time.Minute)
	var events []debugEvent
	var timings []clientTiming
	for {
		select {
		case e := <-d.events:
			events = append(events, e)
		case t := <-d.timings:
			timings = append(timings, t)
		case <-trim.C:
			d.db.Exec(`DELETE FROM debug_events WHERE id <= (SELECT MAX(id) FROM debug_events) - ?`, debugKeep)
		case <-tick.C:
			if len(events) > 0 || len(timings) > 0 {
				d.flush(events, timings)
				events, timings = nil, nil
			}
		}
	}
}

func (d *debugLog) flush(events []debugEvent, timings []clientTiming) {
	tx, err := d.db.Begin()
	if err != nil {
		log.Println("debug:", err)
		return
	}
	defer tx.Rollback()
	for _, e := range events {
		tx.Exec(`INSERT INTO debug_events (at, kind, req_id, method, name, path, status, ms, client_ms, user, page, detail) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
			e.At, e.Kind, e.ReqID, e.Method, e.Name, e.Path, e.Status, e.Ms, e.ClientMs, e.User, e.Page, e.Detail)
	}
	for _, t := range timings {
		tx.Exec(`UPDATE debug_events SET client_ms = ?, page = ? WHERE req_id = ? AND kind = 'api'`, t.ms, t.page, t.reqID)
	}
	if err := tx.Commit(); err != nil {
		log.Println("debug:", err)
	}
}

// traced guarda o que a resposta foi: situação, mensagem de erro e quem pediu.
type traced struct {
	http.ResponseWriter
	status   int
	body     []byte
	internal string
	user     string
}

func (t *traced) WriteHeader(code int) {
	if t.status == 0 {
		t.status = code
	}
	t.ResponseWriter.WriteHeader(code)
}

func (t *traced) Write(b []byte) (int, error) {
	if t.status == 0 {
		t.status = http.StatusOK
	}
	if t.status >= 400 && len(t.body) < 500 {
		t.body = append(t.body, b...)
	}
	return t.ResponseWriter.Write(b)
}

func (t *traced) Unwrap() http.ResponseWriter { return t.ResponseWriter }

func (t *traced) errorText() string {
	if t.internal != "" {
		return t.internal // o erro de verdade, que o usuário vê só como "erro interno"
	}
	var out struct {
		Error string `json:"error"`
	}
	if json.Unmarshal(t.body, &out) == nil {
		return out.Error
	}
	return ""
}

// trace mede cada chamada da API. As próprias telas do debug ficam de fora para não medirem a si mesmas.
func (d *debugLog) trace(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.URL.Path, "/api/") || strings.HasPrefix(r.URL.Path, "/api/debug/") {
			next.ServeHTTP(w, r)
			return
		}
		t := &traced{ResponseWriter: w}
		start := time.Now()
		defer func() {
			e := debugEvent{Kind: "api", ReqID: cleanText(r.Header.Get("X-Req-Id"), 40), Method: r.Method, Path: r.URL.Path,
				Ms: time.Since(start).Seconds() * 1000, User: t.user, Name: strings.TrimPrefix(r.Pattern, r.Method+" ")}
			if p := recover(); p != nil {
				// Um defeito numa rota vira erro 500 registrado com o caminho até ele, sem derrubar nada.
				if t.status == 0 {
					writeErr(t, http.StatusInternalServerError, "erro interno")
				}
				e.Kind, e.Detail = "panic", fmt.Sprintf("%v\n%s", p, debug.Stack())
				log.Printf("panic em %s %s: %v", r.Method, r.URL.Path, p)
			} else if t.status >= 400 {
				e.Detail = t.errorText()
			}
			if e.Name == "" || e.Name == "/" {
				e.Name = r.URL.Path
			}
			e.Status = t.status
			if e.Status == 0 {
				e.Status = http.StatusOK
			}
			d.record(e)
		}()
		next.ServeHTTP(t, r)
	})
}

// ---- O que os aparelhos medem ----

func (s *Server) debugClient(w http.ResponseWriter, r *http.Request) {
	var in []struct {
		Kind   string  `json:"kind"`
		ReqID  string  `json:"req_id"`
		Name   string  `json:"name"`
		Ms     float64 `json:"ms"`
		Status int     `json:"status"`
		Page   string  `json:"page"`
		Detail string  `json:"detail"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	user := userFrom(r).Name
	for _, e := range in[:min(len(in), 500)] {
		ms := max(0, min(e.Ms, 3_600_000))
		page := cleanText(e.Page, 120)
		switch e.Kind {
		case "api":
			if e.Status != 0 {
				select {
				case s.debug.timings <- clientTiming{cleanText(e.ReqID, 40), page, ms}:
				default:
					s.debug.dropped.Add(1)
				}
				continue
			}
			// Nem chegou ao servidor: só o aparelho sabe que aconteceu.
			s.debug.record(debugEvent{Kind: "net", Name: cleanText(e.Name, 120), ClientMs: &ms, User: user, Page: page, Detail: "sem conexão com o servidor"})
		case "action", "page", "load", "js":
			s.debug.record(debugEvent{Kind: e.Kind, Name: cleanText(e.Name, 120), Status: e.Status, ClientMs: &ms, User: user, Page: page, Detail: cleanText(e.Detail, 1000)})
		}
	}
	w.WriteHeader(http.StatusNoContent)
}

// ---- Telas do debug ----

type endpointStat struct {
	Name      string  `json:"name"`
	Kind      string  `json:"kind"`
	Count     int     `json:"count"`
	Refused   int     `json:"refused"` // 4xx: o sistema recusou (senha errada, caixa fechado…)
	Failed    int     `json:"failed"`  // 5xx: defeito
	Avg       float64 `json:"avg"`
	P50       float64 `json:"p50"`
	P95       float64 `json:"p95"`
	Max       float64 `json:"max"`
	ClientAvg float64 `json:"client_avg"`
	ClientP95 float64 `json:"client_p95"`
	LastAt    int64   `json:"last_at"`
}

func percentile(sorted []float64, p float64) float64 {
	if len(sorted) == 0 {
		return 0
	}
	return sorted[min(len(sorted)-1, int(float64(len(sorted))*p))]
}

func average(list []float64) float64 {
	if len(list) == 0 {
		return 0
	}
	var sum float64
	for _, v := range list {
		sum += v
	}
	return sum / float64(len(list))
}

func fileSize(path string) int64 {
	var total int64
	for _, suffix := range []string{"", "-wal"} {
		if st, err := os.Stat(path + suffix); err == nil {
			total += st.Size()
		}
	}
	return total
}

// debugSummary guarda o resumo por 30 vezes o tempo que ele levou para sair: com muitos eventos
// o cálculo custa segundos, e a tela de Debug aberta não pode pesar para quem está trabalhando.
func (s *Server) debugSummary(w http.ResponseWriter, r *http.Request) {
	if s.debug.db == nil {
		writeErr(w, http.StatusServiceUnavailable, "o debug não conseguiu abrir o arquivo dele")
		return
	}
	hours, _ := strconv.Atoi(r.URL.Query().Get("hours"))
	if hours < 1 || hours > 24*30 {
		hours = 24
	}
	s.debug.cacheMu.Lock()
	defer s.debug.cacheMu.Unlock() // só um cálculo por vez
	if c, ok := s.debug.cache[hours]; ok && time.Now().Before(c.until) {
		writeJSON(w, http.StatusOK, c.body)
		return
	}
	start := time.Now()
	body, err := s.buildSummary(hours)
	if err != nil {
		serverErr(w, err)
		return
	}
	s.debug.cache[hours] = cachedSummary{body: body, until: time.Now().Add(30 * time.Since(start))}
	writeJSON(w, http.StatusOK, body)
}

func (s *Server) buildSummary(hours int) (map[string]any, error) {
	since := time.Now().Add(-time.Duration(hours) * time.Hour).UnixMilli()
	rows, err := s.debug.db.Query(`SELECT CASE WHEN method != '' THEN method || ' ' || name ELSE name END, kind, status, ms, client_ms, at
		FROM debug_events WHERE at >= ? AND kind IN ('api', 'panic', 'print', 'action', 'page', 'load')`, since)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	type bucket struct {
		stat           endpointStat
		server, client []float64
	}
	buckets := map[string]*bucket{}
	var all []float64
	total := endpointStat{}
	for rows.Next() {
		var name, kind string
		var status int
		var ms float64
		var client sql.NullFloat64
		var at int64
		rows.Scan(&name, &kind, &status, &ms, &client, &at)
		if kind == "panic" {
			kind = "api"
		}
		key := kind + "|" + name
		b := buckets[key]
		if b == nil {
			b = &bucket{stat: endpointStat{Name: name, Kind: kind}}
			buckets[key] = b
		}
		b.stat.Count++
		b.stat.LastAt = max(b.stat.LastAt, at)
		if status >= 500 {
			b.stat.Failed++
		} else if status >= 400 {
			b.stat.Refused++
		}
		if kind == "api" || kind == "print" {
			b.server = append(b.server, ms)
		}
		if client.Valid {
			b.client = append(b.client, client.Float64)
		}
		if kind == "api" {
			all = append(all, ms)
			total.Count++
			total.Failed += b2i(status >= 500)
			total.Refused += b2i(status >= 400 && status < 500)
		}
	}
	list := []endpointStat{}
	for _, b := range buckets {
		slices.Sort(b.server)
		slices.Sort(b.client)
		st := b.stat
		st.Avg, st.P50, st.P95 = average(b.server), percentile(b.server, .5), percentile(b.server, .95)
		if len(b.server) > 0 {
			st.Max = b.server[len(b.server)-1]
		}
		st.ClientAvg, st.ClientP95 = average(b.client), percentile(b.client, .95)
		list = append(list, st)
	}
	slices.SortFunc(list, func(a, b endpointStat) int { return cmp.Compare(max(b.P95, b.ClientP95), max(a.P95, a.ClientP95)) })
	slices.Sort(all)
	slow := 0
	for _, v := range all {
		if v >= 1000 {
			slow++
		}
	}
	var mem runtime.MemStats
	runtime.ReadMemStats(&mem)
	stats := s.db.Stats()
	var stored int64
	s.debug.db.QueryRow(`SELECT COUNT(*) FROM debug_events`).Scan(&stored)
	var problems int
	s.debug.db.QueryRow(`SELECT COUNT(*) FROM debug_events WHERE at >= ? AND (status >= 500 OR kind IN ('panic', 'js', 'net'))`, since).Scan(&problems)
	var listed int // o mesmo critério da aba Erros
	s.debug.db.QueryRow(`SELECT COUNT(*) FROM debug_events WHERE at >= ? AND (status >= 400 OR kind IN ('panic', 'js', 'net'))`, since).Scan(&listed)
	return map[string]any{
		"hours":     hours,
		"endpoints": list,
		"total": map[string]any{"count": total.Count, "refused": total.Refused, "failed": total.Failed, "slow": slow, "problems": problems, "listed": listed,
			"avg": average(all), "p50": percentile(all, .5), "p95": percentile(all, .95)},
		"system": map[string]any{
			"uptime_seconds": int64(time.Since(s.debug.started).Seconds()), "goroutines": runtime.NumGoroutine(), "go": runtime.Version(),
			"memory_bytes": mem.Alloc, "memory_system_bytes": mem.Sys, "gc_runs": mem.NumGC, "gc_pause_ms": float64(mem.PauseTotalNs) / 1e6,
			"db_bytes": fileSize(s.dbPath), "debug_bytes": fileSize(s.debug.path), "db_in_use": stats.InUse,
			"db_wait_count": stats.WaitCount, "db_wait_ms": stats.WaitDuration.Milliseconds(),
			"stored": stored, "keep": debugKeep, "dropped": s.debug.dropped.Load(),
		},
	}, nil
}

func b2i(v bool) int {
	if v {
		return 1
	}
	return 0
}

// debugEvents é o histórico, com filtros; os mais recentes (ou os mais lentos) primeiro.
func (s *Server) debugEvents(w http.ResponseWriter, r *http.Request) {
	if s.debug.db == nil {
		writeJSON(w, http.StatusOK, []debugEvent{})
		return
	}
	q := r.URL.Query()
	where, args := []string{"1 = 1"}, []any{}
	if v := q.Get("kind"); v != "" {
		where, args = append(where, "kind = ?"), append(args, v)
	}
	if v := strings.TrimSpace(q.Get("q")); v != "" {
		like := "%" + v + "%"
		where, args = append(where, "(name LIKE ? OR path LIKE ? OR user LIKE ? OR page LIKE ? OR detail LIKE ? OR method = ?)"), append(args, like, like, like, like, like, strings.ToUpper(v))
	}
	if q.Get("errors") == "1" {
		where = append(where, "(status >= 400 OR kind IN ('panic', 'js', 'net'))")
	}
	if v, err := strconv.ParseFloat(q.Get("min_ms"), 64); err == nil && v > 0 {
		where, args = append(where, "MAX(ms, COALESCE(client_ms, 0)) >= ?"), append(args, v)
	}
	order := "id DESC"
	if q.Get("order") == "slow" {
		order = "MAX(ms, COALESCE(client_ms, 0)) DESC"
	}
	limit, _ := strconv.Atoi(q.Get("limit"))
	if limit < 1 || limit > 5000 {
		limit = 200
	}
	rows, err := s.debug.db.Query(`SELECT id, at, kind, req_id, method, name, path, status, ms, client_ms, user, page, detail FROM debug_events WHERE `+
		strings.Join(where, " AND ")+` ORDER BY `+order+` LIMIT ?`, append(args, limit)...)
	if err != nil {
		serverErr(w, err)
		return
	}
	defer rows.Close()
	list := []debugEvent{}
	for rows.Next() {
		var e debugEvent
		var client sql.NullFloat64
		rows.Scan(&e.ID, &e.At, &e.Kind, &e.ReqID, &e.Method, &e.Name, &e.Path, &e.Status, &e.Ms, &client, &e.User, &e.Page, &e.Detail)
		if client.Valid {
			e.ClientMs = &client.Float64
		}
		list = append(list, e)
	}
	writeJSON(w, http.StatusOK, list)
}

func (s *Server) debugClear(w http.ResponseWriter, r *http.Request) {
	if s.debug.db != nil {
		if _, err := s.debug.db.Exec(`DELETE FROM debug_events`); err != nil {
			serverErr(w, err)
			return
		}
		s.debug.cacheMu.Lock()
		clear(s.debug.cache)
		s.debug.cacheMu.Unlock()
	}
	w.WriteHeader(http.StatusNoContent)
}
