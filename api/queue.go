package main

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net"
	"net/http"
	"sync"
	"time"
)

// Fila de impressão.
//
// Cada impressora tem um trabalhador próprio que imprime os cupons na ordem em que entraram (pelo id).
// Os cupons ficam gravados no banco como "fila" antes de qualquer tentativa, então nada se perde se a
// impressora estiver desligada, sem papel ou se o Comandix for reiniciado: o trabalhador continua de onde parou.
// Se o primeiro da fila falha, os de trás esperam (a cozinha nunca recebe pedidos fora de ordem) e o
// trabalhador tenta de novo sozinho, com intervalos crescentes, até imprimir ou alguém descartar/mover o cupom.

const (
	dialTimeout   = 3 * time.Second
	writeTimeout  = 6 * time.Second
	statusTimeout = 600 * time.Millisecond
	// Quanto a requisição espera pelo resultado antes de responder "na fila" (o cupom continua tentando).
	waitResult = 3500 * time.Millisecond

	// Térmica em economia de energia desliga a rede e leva alguns segundos para voltar a aceitar conexão.
	// Nesse começo ela está "acordando", não fora do ar: tenta de novo logo e não acende o vermelho.
	wakeGrace = 12 * time.Second
	wakeRetry = 2 * time.Second
	// Recém-acordada, ela pode demorar para responder o status. Só imprime sem conferir papel e tampa
	// depois de algumas faltas seguidas, e volta a perguntar de tempos em tempos.
	statusMisses  = 3
	statusRecheck = 10 * time.Minute

	msgWaking = "acordando a impressora, o cupom sai em instantes"
)

// unreachable: a conexão nem abriu (dormindo, desligada ou fora da rede).
type unreachable struct{ addr string }

func (e unreachable) Error() string { return fmt.Sprintf("desligada ou fora da rede (%s)", e.addr) }

type PrintResult struct {
	JobID   int64  `json:"job_id"`
	Printer string `json:"printer"`
	OK      bool   `json:"ok"`
	Queued  bool   `json:"queued,omitempty"` // não imprimiu ainda, mas segue na fila e sai sozinho
	Waking  bool   `json:"waking,omitempty"` // na fila porque a impressora está acordando: não é erro
	Error   string `json:"error,omitempty"`
	Warning string `json:"warning,omitempty"` // imprimiu, mas a impressora avisou algo (papel acabando)
}

type job struct {
	printer Printer
	kind    string
	orderID *int64
	table   *int
	summary string
	payload []byte
}

// printerHealth é o último estado conhecido de cada impressora, mostrado no aviso do topo da tela.
type printerHealth struct {
	State    string    `json:"state"` // ok | aviso | erro
	Message  string    `json:"message"`
	Since    time.Time `json:"since"`
	noStatus bool      // não responde ao pedido de status: imprime sem conferir papel e tampa
	noSince  time.Time // quando parou de conferir (volta a perguntar depois de statusRecheck)
	misses   int       // pedidos de status seguidos sem resposta
	failing  time.Time // desde quando a conexão não abre (zero: abriu na última tentativa)
}

type spooler struct {
	s       *Server
	mu      sync.Mutex
	wake    map[int64]chan struct{}
	waiters map[int64][]chan PrintResult
	health  map[int64]*printerHealth
	// Tempos de acordar e de reconferir o status; os testes encurtam antes do primeiro cupom.
	wakeGrace, wakeRetry, statusRecheck time.Duration
	dial                                func(addr string) (net.Conn, error) // os testes simulam a impressora dormindo
}

func newSpooler(s *Server) *spooler {
	sp := &spooler{s: s, wake: map[int64]chan struct{}{}, waiters: map[int64][]chan PrintResult{}, health: map[int64]*printerHealth{},
		wakeGrace: wakeGrace, wakeRetry: wakeRetry, statusRecheck: statusRecheck,
		dial: func(addr string) (net.Conn, error) { return net.DialTimeout("tcp", addr, dialTimeout) }}
	// Cupons já impressos não precisam ficar guardados para sempre (a fila cresceria alguns MB por dia).
	go func() {
		for {
			s.db.Exec(`DELETE FROM print_jobs WHERE status IN ('ok', 'descartado') AND created_at < datetime('now', '-30 days')`)
			time.Sleep(24 * time.Hour)
		}
	}()
	// Retoma o que ficou na fila antes de o Comandix ser fechado.
	rows, err := s.db.Query(`SELECT DISTINCT printer_id FROM print_jobs WHERE status = 'fila'`)
	if err == nil {
		var ids []int64
		for rows.Next() {
			var id int64
			rows.Scan(&id)
			ids = append(ids, id)
		}
		rows.Close()
		for _, id := range ids {
			sp.poke(id)
		}
	}
	return sp
}

// poke acorda o trabalhador da impressora (e o cria na primeira vez).
func (sp *spooler) poke(printerID int64) {
	sp.mu.Lock()
	ch, ok := sp.wake[printerID]
	if !ok {
		ch = make(chan struct{}, 1)
		sp.wake[printerID] = ch
		go sp.worker(printerID, ch)
	}
	sp.mu.Unlock()
	select {
	case ch <- struct{}{}:
	default:
	}
}

// healthOf devolve o estado da impressora, criando como "ok" na primeira vez. Chamar com sp.mu travado.
func (sp *spooler) healthOf(printerID int64) *printerHealth {
	h := sp.health[printerID]
	if h == nil {
		h = &printerHealth{State: "ok", Since: time.Now()}
		sp.health[printerID] = h
	}
	return h
}

// unreachableSince marca o começo da falta de conexão (se ainda não marcado) e devolve desde quando.
func (sp *spooler) unreachableSince(printerID int64) time.Time {
	sp.mu.Lock()
	defer sp.mu.Unlock()
	h := sp.healthOf(printerID)
	if h.failing.IsZero() {
		h.failing = time.Now()
	}
	return h.failing
}

// reached: a conexão abriu, então a próxima falta de conexão começa um novo período de acordar.
func (sp *spooler) reached(printerID int64) {
	sp.mu.Lock()
	defer sp.mu.Unlock()
	sp.healthOf(printerID).failing = time.Time{}
}

func (sp *spooler) setHealth(printerID int64, state, msg string) {
	sp.mu.Lock()
	defer sp.mu.Unlock()
	h := sp.healthOf(printerID)
	if h.State != state || h.Message != msg {
		h.Since = time.Now()
	}
	h.State, h.Message = state, msg
}

func (sp *spooler) notify(jobID int64, r PrintResult) {
	sp.mu.Lock()
	ws := sp.waiters[jobID]
	delete(sp.waiters, jobID)
	sp.mu.Unlock()
	for _, w := range ws {
		w <- r // canal com espaço para 1: nunca trava o trabalhador
	}
}

func (sp *spooler) wait(jobID int64) chan PrintResult {
	ch := make(chan PrintResult, 1)
	sp.mu.Lock()
	sp.waiters[jobID] = append(sp.waiters[jobID], ch)
	sp.mu.Unlock()
	return ch
}

func (sp *spooler) worker(printerID int64, wake chan struct{}) {
	backoff := time.Duration(0)
	for {
		var id int64
		var name, address string
		var payload []byte
		err := sp.s.rdb.QueryRow(`SELECT j.id, j.payload, p.name, p.address FROM print_jobs j JOIN printers p ON p.id = j.printer_id
			WHERE j.printer_id = ? AND j.status = 'fila' ORDER BY j.id LIMIT 1`, printerID).Scan(&id, &payload, &name, &address)
		if err != nil {
			backoff = 0
			<-wake
			continue
		}
		warn, err := sp.print(printerID, address, payload)
		var off unreachable
		if errors.As(err, &off) {
			if time.Since(sp.unreachableSince(printerID)) < sp.wakeGrace {
				// Provavelmente dormindo: quem espera continua esperando, e a tela diz que está acordando.
				sp.s.db.Exec(`UPDATE print_jobs SET error = ?, attempts = attempts + 1 WHERE id = ?`, msgWaking, id)
				sp.setHealth(printerID, "aviso", msgWaking)
				select {
				case <-wake:
				case <-time.After(sp.wakeRetry):
				}
				continue
			}
		} else {
			sp.reached(printerID)
		}
		if err == nil {
			sp.s.db.Exec(`UPDATE print_jobs SET status = 'ok', error = '', attempts = attempts + 1, printed_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'fila'`, id)
			if warn != "" {
				sp.setHealth(printerID, "aviso", warn)
			} else {
				sp.setHealth(printerID, "ok", "")
			}
			sp.notify(id, PrintResult{JobID: id, Printer: name, OK: true, Warning: warn})
			backoff = 0
			continue
		}
		sp.s.db.Exec(`UPDATE print_jobs SET error = ?, attempts = attempts + 1 WHERE id = ?`, err.Error(), id)
		sp.setHealth(printerID, "erro", err.Error())
		sp.notify(id, PrintResult{JobID: id, Printer: name, Queued: true, Error: err.Error()})
		backoff = min(max(backoff*2, 3*time.Second), 30*time.Second)
		select {
		case <-wake: // "tentar agora", cupom descartado ou movido
		case <-time.After(backoff):
		}
	}
}

// print envia o cupom; antes pergunta à impressora se tem papel e se a tampa está fechada.
// Sem essa conferência, uma impressora sem papel aceita os dados e o cupom some sem ninguém perceber.
func (sp *spooler) print(printerID int64, address string, payload []byte) (string, error) {
	start := time.Now()
	warn, err := sp.send(printerID, address, payload)
	e := debugEvent{Kind: "print", Name: address, Status: 200, Ms: time.Since(start).Seconds() * 1000, Detail: warn}
	if err != nil {
		e.Status, e.Detail = 500, err.Error()
	}
	sp.s.debug.record(e)
	return warn, err
}

func (sp *spooler) send(printerID int64, address string, payload []byte) (string, error) {
	sp.mu.Lock()
	dial := sp.dial
	sp.mu.Unlock()
	conn, err := dial(printerAddr(address))
	if err != nil {
		return "", unreachable{printerAddr(address)}
	}
	defer conn.Close()

	sp.mu.Lock()
	h := sp.healthOf(printerID)
	skip := h.noStatus && time.Since(h.noSince) < sp.statusRecheck
	sp.mu.Unlock()
	warn := ""
	if !skip {
		problem, w, answered := queryStatus(conn)
		sp.mu.Lock()
		if answered {
			h.misses, h.noStatus = 0, false
		} else if h.misses++; h.misses >= statusMisses {
			// Nunca responde (modelo sem status): para de perguntar, mas reconfere depois.
			h.noStatus, h.noSince = true, time.Now()
		}
		sp.mu.Unlock()
		if problem != "" {
			return "", errors.New(problem)
		}
		warn = w
	}
	conn.SetWriteDeadline(time.Now().Add(writeTimeout))
	if _, err := conn.Write(payload); err != nil {
		return "", fmt.Errorf("a conexão caiu no meio do envio: %v", err)
	}
	return warn, nil
}

// queryStatus usa os comandos de status em tempo real do ESC/POS (DLE EOT), que a Elgin, a Epson,
// a Bematech e a maioria das térmicas de rede respondem mesmo paradas por falta de papel.
func queryStatus(conn net.Conn) (problem, warning string, answered bool) {
	ask := func(n byte) (byte, bool) {
		conn.SetDeadline(time.Now().Add(statusTimeout))
		if _, err := conn.Write([]byte{0x10, 0x04, n}); err != nil {
			return 0, false
		}
		b := make([]byte, 1)
		if _, err := conn.Read(b); err != nil {
			return 0, false
		}
		// Byte de status válido: bits 1 e 4 ligados, 0 e 7 desligados.
		return b[0], b[0]&0x93 == 0x12
	}
	offline, ok := ask(2)
	if !ok {
		return "", "", false
	}
	switch {
	case offline&0x04 != 0:
		return "tampa aberta", "", true
	case offline&0x20 != 0:
		return "sem papel", "", true
	}
	if errs, ok := ask(3); ok {
		switch {
		case errs&0x08 != 0:
			return "guilhotina travada (papel enroscado?)", "", true
		case errs&0x60 != 0:
			return "erro na impressora: desligue e ligue de novo", "", true
		}
	}
	if paper, ok := ask(4); ok {
		if paper&0x60 != 0 {
			return "sem papel", "", true
		}
		if paper&0x0C != 0 {
			warning = "papel acabando"
		}
	}
	if offline&0x40 != 0 {
		return "impressora com erro", "", true
	}
	return "", warning, true
}

// queuedJobs são cupons gravados numa transação; só depois do commit a impressora é avisada.
type queuedJobs struct {
	jobs    []job
	results []PrintResult
	waits   []chan PrintResult
}

// enqueue grava os cupons na transação de quem chamou. Com cupons na frente, esperar não adianta nada:
// o pedido já está salvo e a fila anda sozinha.
func (s *Server) enqueue(tx *sql.Tx, jobs []job, userID int64) (*queuedJobs, error) {
	q := &queuedJobs{jobs: jobs, results: make([]PrintResult, len(jobs)), waits: make([]chan PrintResult, len(jobs))}
	busy := map[int64]bool{}
	for _, j := range jobs {
		if _, seen := busy[j.printer.ID]; !seen {
			var ahead bool
			tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM print_jobs WHERE status = 'fila' AND printer_id = ?)`, j.printer.ID).Scan(&ahead)
			busy[j.printer.ID] = ahead
		}
	}
	for i, j := range jobs {
		res, err := tx.Exec(`INSERT INTO print_jobs (printer_id, kind, order_id, table_number, summary, payload, status, created_by)
			VALUES (?, ?, ?, ?, ?, ?, 'fila', ?)`, j.printer.ID, j.kind, j.orderID, j.table, j.summary, j.payload, userID)
		if err != nil {
			s.spool.forget(q)
			return nil, err
		}
		id, _ := res.LastInsertId()
		q.results[i] = PrintResult{JobID: id, Printer: j.printer.Name, Queued: true}
		if busy[j.printer.ID] {
			q.results[i].Error = s.spool.problem(j.printer.ID)
			continue
		}
		q.waits[i] = s.spool.wait(id)
	}
	return q, nil
}

// forget desiste de esperar cupons que não chegaram a ser salvos.
func (sp *spooler) forget(q *queuedJobs) {
	sp.mu.Lock()
	defer sp.mu.Unlock()
	for i, w := range q.waits {
		if w != nil {
			delete(sp.waiters, q.results[i].JobID)
		}
	}
}

// release avisa as impressoras (depois do commit) e espera um pouco, para a tela já dizer se imprimiu.
func (s *Server) release(q *queuedJobs) []PrintResult {
	for _, j := range q.jobs {
		s.spool.poke(j.printer.ID)
	}
	ctx, cancel := context.WithTimeout(context.Background(), waitResult)
	defer cancel()
	for i, w := range q.waits {
		if w == nil {
			continue
		}
		select {
		case r := <-w:
			q.results[i] = r
		case <-ctx.Done():
			q.results[i] = s.spool.pending(q.results[i], q.jobs[i].printer.ID)
		}
	}
	return q.results
}

// dispatch põe na fila cupons de algo que já está salvo; os do envio entram juntos, numa gravação só.
func (s *Server) dispatch(jobs []job, userID int64) []PrintResult {
	if len(jobs) == 0 {
		return []PrintResult{}
	}
	failed := func(err error) []PrintResult {
		results := make([]PrintResult, len(jobs))
		for i, j := range jobs {
			results[i] = PrintResult{Printer: j.printer.Name, Error: "não entrou na fila: " + err.Error()}
		}
		return results
	}
	tx, err := s.db.Begin()
	if err != nil {
		return failed(err)
	}
	defer tx.Rollback()
	q, err := s.enqueue(tx, jobs, userID)
	if err != nil {
		return failed(err)
	}
	if err := tx.Commit(); err != nil {
		s.spool.forget(q)
		return failed(err)
	}
	return s.release(q)
}

// problem diz o que há de errado com a impressora ("" se ela só está imprimindo os da frente).
func (sp *spooler) problem(printerID int64) string {
	sp.mu.Lock()
	defer sp.mu.Unlock()
	if h := sp.health[printerID]; h != nil && h.State == "erro" {
		return h.Message
	}
	return ""
}

// pending completa o resultado de um cupom que ainda não saiu: o erro da impressora, ou só que ela
// está acordando (sem erro: o cupom sai em instantes), ou que está esperando a vez.
func (sp *spooler) pending(r PrintResult, printerID int64) PrintResult {
	sp.mu.Lock()
	defer sp.mu.Unlock()
	r.Queued = true
	h := sp.health[printerID]
	switch {
	case h != nil && h.State == "erro":
		r.Error = h.Message
	case h != nil && h.Message == msgWaking:
		r.Error, r.Waking = "", true
	default:
		r.Error = "aguardando a vez na fila"
	}
	return r
}

// ---- Rotas da fila ----

type QueueStatus struct {
	PrinterID int64     `json:"printer_id"`
	Name      string    `json:"name"`
	State     string    `json:"state"`
	Message   string    `json:"message"`
	Since     time.Time `json:"since"`
	Queued    int       `json:"queued"`
	OldestAt  *string   `json:"oldest_at"`
	HeadJobID *int64    `json:"head_job_id"` // primeiro da fila: é ele que "tentar agora" reenvia
}

// queueStatus alimenta o aviso do topo: impressoras com problema ou com cupons esperando.
func (s *Server) queueStatus(w http.ResponseWriter, r *http.Request) {
	rows, err := s.rdb.Query(`SELECT p.id, p.name, COUNT(j.id), MIN(j.created_at), MIN(j.id) FROM printers p
		LEFT JOIN print_jobs j ON j.printer_id = p.id AND j.status = 'fila'
		WHERE p.active = 1 OR j.id IS NOT NULL GROUP BY p.id ORDER BY p.name`)
	if err != nil {
		serverErr(w, err)
		return
	}
	defer rows.Close()
	list := []QueueStatus{}
	for rows.Next() {
		var q QueueStatus
		rows.Scan(&q.PrinterID, &q.Name, &q.Queued, &q.OldestAt, &q.HeadJobID)
		q.State = "ok"
		s.spool.mu.Lock()
		if h := s.spool.health[q.PrinterID]; h != nil {
			q.State, q.Message, q.Since = h.State, h.Message, h.Since
		}
		s.spool.mu.Unlock()
		list = append(list, q)
	}
	writeJSON(w, http.StatusOK, list)
}

type PrintJob struct {
	ID          int64   `json:"id"`
	PrinterID   int64   `json:"printer_id"`
	PrinterName string  `json:"printer_name"`
	Kind        string  `json:"kind"`
	TableNumber *int    `json:"table_number"`
	Summary     string  `json:"summary"`
	Status      string  `json:"status"`
	Error       string  `json:"error"`
	Attempts    int     `json:"attempts"`
	PrintedAt   *string `json:"printed_at"`
	CreatedBy   string  `json:"created_by"`
	CreatedAt   string  `json:"created_at"`
}

func (s *Server) listPrintJobs(w http.ResponseWriter, r *http.Request) {
	q := `SELECT j.id, j.printer_id, p.name, j.kind, j.table_number, j.summary, j.status, j.error, j.attempts, j.printed_at, COALESCE(e.name, ''), j.created_at
		FROM print_jobs j JOIN printers p ON p.id = j.printer_id LEFT JOIN employees e ON e.id = j.created_by`
	var args []any
	if st := r.URL.Query().Get("status"); st != "" {
		q += ` WHERE j.status = ?`
		args = append(args, st)
	}
	if o := r.URL.Query().Get("order"); o != "" {
		q += map[bool]string{true: ` AND`, false: ` WHERE`}[len(args) > 0] + ` j.order_id = ?`
		args = append(args, o)
	}
	rows, err := s.rdb.Query(q+` ORDER BY j.id DESC LIMIT 80`, args...)
	if err != nil {
		serverErr(w, err)
		return
	}
	defer rows.Close()
	list := []PrintJob{}
	for rows.Next() {
		var j PrintJob
		rows.Scan(&j.ID, &j.PrinterID, &j.PrinterName, &j.Kind, &j.TableNumber, &j.Summary, &j.Status, &j.Error, &j.Attempts, &j.PrintedAt, &j.CreatedBy, &j.CreatedAt)
		list = append(list, j)
	}
	writeJSON(w, http.StatusOK, list)
}

// retryPrintJob: se o cupom ainda está na fila, tenta agora; se já saiu (ou foi descartado), imprime de novo, marcado como reimpressão.
func (s *Server) retryPrintJob(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	var j job
	var printerID int64
	var status string
	err := s.db.QueryRow(`SELECT printer_id, kind, order_id, table_number, summary, payload, status FROM print_jobs WHERE id = ?`, id).
		Scan(&printerID, &j.kind, &j.orderID, &j.table, &j.summary, &j.payload, &status)
	if err != nil {
		writeErr(w, http.StatusNotFound, "impressão não encontrada")
		return
	}
	if j.printer, err = s.getPrinter(printerID); err != nil {
		writeErr(w, http.StatusNotFound, "impressora não encontrada")
		return
	}
	if status == "fila" {
		ch := s.spool.wait(id)
		s.spool.poke(printerID)
		select {
		case res := <-ch:
			writeJSON(w, http.StatusOK, res)
		case <-time.After(waitResult):
			writeJSON(w, http.StatusOK, s.spool.pending(PrintResult{JobID: id, Printer: j.printer.Name}, printerID))
		}
		return
	}
	if j.summary == trimCopy(j.summary) { // a que já é reimpressão ou 2ª via já diz isso no papel
		j.payload = append(reprintBanner(j.printer), j.payload...)
	}
	j.summary = trimCopy(j.summary) + " (reimpressão)"
	writeJSON(w, http.StatusOK, s.dispatch([]job{j}, userFrom(r).ID)[0])
}

func trimCopy(s string) string {
	for _, suf := range []string{" (2ª via)", " (reimpressão)"} {
		if len(s) > len(suf) && s[len(s)-len(suf):] == suf {
			return s[:len(s)-len(suf)]
		}
	}
	return s
}

// discardPrintJob tira um cupom da fila (ex.: o pedido já foi feito de cabeça e a impressora segue parada).
func (s *Server) discardPrintJob(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	var printerID int64
	if err := s.db.QueryRow(`SELECT printer_id FROM print_jobs WHERE id = ? AND status = 'fila'`, id).Scan(&printerID); err != nil {
		writeErr(w, http.StatusConflict, "esse cupom não está mais na fila")
		return
	}
	s.db.Exec(`UPDATE print_jobs SET status = 'descartado' WHERE id = ?`, id)
	s.spool.poke(printerID) // o próximo da fila já pode sair
	w.WriteHeader(http.StatusNoContent)
}

// movePrintJob manda um cupom parado para outra impressora (ex.: a da cozinha travou, imprime no caixa).
func (s *Server) movePrintJob(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	var in struct {
		PrinterID int64 `json:"printer_id"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	var from int64
	if err := s.db.QueryRow(`SELECT printer_id FROM print_jobs WHERE id = ? AND status = 'fila'`, id).Scan(&from); err != nil {
		writeErr(w, http.StatusConflict, "esse cupom não está mais na fila")
		return
	}
	to, err := s.getPrinter(in.PrinterID)
	if err != nil || !to.Active {
		writeErr(w, http.StatusBadRequest, "escolha uma impressora ativa")
		return
	}
	s.db.Exec(`UPDATE print_jobs SET printer_id = ?, error = '' WHERE id = ?`, to.ID, id)
	ch := s.spool.wait(id)
	s.spool.poke(from)
	s.spool.poke(to.ID)
	select {
	case res := <-ch:
		writeJSON(w, http.StatusOK, res)
	case <-time.After(waitResult):
		writeJSON(w, http.StatusOK, s.spool.pending(PrintResult{JobID: id, Printer: to.Name}, to.ID))
	}
}
