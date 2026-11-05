package main

import (
	"cmp"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"log"
	"mime"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
)

type Server struct {
	db       *sql.DB // conexão única: toda gravação passa por aqui
	rdb      *sql.DB // só leitura, várias ao mesmo tempo
	dbPath   string
	secret   atomic.Pointer[[]byte] // trocado ao restaurar um backup (todo mundo entra de novo)
	spool    *spooler
	guard    *loginGuard   // segura tentativas de senha em sequência
	backups  string        // pasta dos backups automáticos, ao lado do banco
	backupMu sync.Mutex    // uma cópia por vez (nomes únicos)
	swapMu   sync.Mutex    // restaurar ou apagar: um por vez
	debug    *debugLog     // medições de tempo e erros, em arquivo à parte
	quit     chan struct{} // fechado quando o gerente desliga o sistema
	quitOne  sync.Once
}

func (s *Server) key() []byte { return *s.secret.Load() }

// newServer abre o banco e prepara o que o servidor precisa; as rotinas de fundo ficam com o main.
func newServer(dbPath string) *Server {
	db := openDB(dbPath)
	s := &Server{db: db, rdb: openReader(dbPath), dbPath: dbPath, backups: filepath.Join(filepath.Dir(dbPath), "backups"), quit: make(chan struct{})}
	secret := loadSecret(db)
	s.secret.Store(&secret)
	s.debug = newDebugLog(dbPath)
	s.spool = newSpooler(s)
	s.guard = newLoginGuard()
	return s
}

// routes liga cada endereço da API ao que o atende.
func (s *Server) routes() *http.ServeMux {
	mux := http.NewServeMux()
	// Sem login: é como o instalador e o atalho descobrem que quem está na porta é o Comandix.
	mux.HandleFunc("GET /api/health", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"app": "comandix"})
	})
	mux.HandleFunc("POST /api/auth/login", s.login)
	mux.HandleFunc("GET /api/auth/me", s.auth(s.me))
	mux.HandleFunc("POST /api/auth/password", s.auth(s.changePassword))
	mux.HandleFunc("POST /api/system/shutdown", s.auth(s.shutdown, "admin"))

	mux.HandleFunc("GET /api/employees", s.auth(s.listEmployees, "admin"))
	mux.HandleFunc("POST /api/employees", s.auth(s.createEmployee, "admin"))
	mux.HandleFunc("PUT /api/employees/{id}", s.auth(s.updateEmployee, "admin"))
	mux.HandleFunc("DELETE /api/employees/{id}", s.auth(s.deleteEmployee, "admin"))

	mux.HandleFunc("GET /api/products", s.auth(s.listProducts))
	mux.HandleFunc("POST /api/products", s.auth(s.createProduct, "admin"))
	mux.HandleFunc("PUT /api/products/{id}", s.auth(s.updateProduct, "admin"))
	mux.HandleFunc("DELETE /api/products/{id}", s.auth(s.deleteProduct, "admin"))
	mux.HandleFunc("GET /api/menu/export", s.auth(s.exportMenu, "admin"))
	mux.HandleFunc("POST /api/menu/import", s.auth(s.importMenu, "admin"))
	mux.HandleFunc("GET /api/categories", s.auth(s.listCategories))
	mux.HandleFunc("POST /api/categories", s.auth(s.createCategory, "admin"))
	mux.HandleFunc("PUT /api/categories/order", s.auth(s.orderCategories, "admin"))
	mux.HandleFunc("PUT /api/categories/{id}", s.auth(s.renameCategory, "admin"))
	mux.HandleFunc("PUT /api/categories/{id}/apply", s.auth(s.applyCategory, "admin"))
	mux.HandleFunc("DELETE /api/categories/{id}", s.auth(s.deleteCategory, "admin"))

	mux.HandleFunc("GET /api/settings", s.auth(s.getSettings))
	mux.HandleFunc("PUT /api/settings", s.auth(s.updateSettings, "admin"))

	mux.HandleFunc("GET /api/tables", s.auth(s.listTables))
	mux.HandleFunc("GET /api/tables/{number}", s.auth(s.getTable))
	mux.HandleFunc("POST /api/tables/{number}/items", s.perm("lancar", s.addItemsToTable))

	mux.HandleFunc("GET /api/orders", s.auth(s.listClosedOrders, "caixa"))
	mux.HandleFunc("GET /api/orders/{id}", s.auth(s.getOrder))
	mux.HandleFunc("POST /api/orders/{id}/items", s.perm("lancar", s.addItems))
	mux.HandleFunc("PATCH /api/orders/{id}/items/{itemId}", s.auth(s.updateItemStatus))
	// Fechar conta mexe com dinheiro: só caixa e gerente.
	mux.HandleFunc("POST /api/orders/{id}/close", s.auth(s.closeOrder, "caixa"))
	mux.HandleFunc("GET /api/items", s.auth(s.listActiveItems))
	mux.HandleFunc("POST /api/orders/{id}/request-bill", s.perm("conta", s.requestBill))
	mux.HandleFunc("POST /api/orders/{id}/transfer", s.perm("transferir", s.transferOrder))
	mux.HandleFunc("POST /api/orders/{id}/release", s.auth(s.releaseTable, "garcom", "caixa"))
	// Cancelar item lançado mexe na conta: só caixa e gerente (fica registrado quem e por quê).
	mux.HandleFunc("POST /api/orders/{id}/items/{itemId}/cancel", s.perm("cancelar", s.cancelItem))

	mux.HandleFunc("POST /api/orders/{id}/items/{itemId}/refuse", s.auth(s.refuseItem, "cozinha", "garcom"))
	mux.HandleFunc("GET /api/kitchen/history", s.auth(s.kitchenHistory, "cozinha", "garcom"))
	mux.HandleFunc("POST /api/kitchen/call", s.auth(s.callWaiter, "cozinha"))
	mux.HandleFunc("GET /api/kitchen/waiters", s.auth(s.listWaiters, "cozinha"))
	mux.HandleFunc("GET /api/areas", s.auth(s.listAreas))
	mux.HandleFunc("POST /api/areas", s.auth(s.createArea, "admin"))
	mux.HandleFunc("PUT /api/areas/order", s.auth(s.orderAreas, "admin"))
	mux.HandleFunc("PUT /api/areas/{id}", s.auth(s.updateArea, "admin"))
	mux.HandleFunc("DELETE /api/areas/{id}", s.auth(s.deleteArea, "admin"))
	mux.HandleFunc("GET /api/notices", s.auth(s.listNotices))
	mux.HandleFunc("POST /api/orders/{id}/advances", s.auth(s.addAdvance, "caixa"))
	mux.HandleFunc("POST /api/orders/{id}/advances/{advId}/cancel", s.auth(s.cancelAdvance, "caixa"))
	mux.HandleFunc("POST /api/orders/{id}/cancel", s.perm("cancelar", s.cancelTable))

	mux.HandleFunc("GET /api/payment-methods", s.auth(s.listPaymentMethods, "caixa"))
	mux.HandleFunc("POST /api/payment-methods", s.auth(s.savePaymentMethod, "admin"))
	mux.HandleFunc("PUT /api/payment-methods/{id}", s.auth(s.savePaymentMethod, "admin"))
	mux.HandleFunc("DELETE /api/payment-methods/{id}", s.auth(s.deletePaymentMethod, "admin"))

	mux.HandleFunc("GET /api/transfers", s.auth(s.listTransfers, "admin"))
	mux.HandleFunc("GET /api/reports/sales", s.auth(s.salesReport, "admin"))
	mux.HandleFunc("GET /api/reports/analysis", s.auth(s.analysisReport, "admin"))
	mux.HandleFunc("GET /api/goals", s.auth(s.getGoals, "admin"))
	mux.HandleFunc("PUT /api/goals", s.auth(s.updateGoals, "admin"))

	mux.HandleFunc("GET /api/printers", s.auth(s.listPrinters, "admin"))
	mux.HandleFunc("POST /api/printers", s.auth(s.savePrinter, "admin"))
	mux.HandleFunc("PUT /api/printers/{id}", s.auth(s.savePrinter, "admin"))
	mux.HandleFunc("DELETE /api/printers/{id}", s.auth(s.deletePrinter, "admin"))
	mux.HandleFunc("POST /api/printers/test", s.auth(s.testPrinterForm, "admin"))
	mux.HandleFunc("POST /api/printers/preview", s.auth(s.previewDesign, "admin"))
	mux.HandleFunc("GET /api/fonts", s.auth(s.listFonts, "admin"))
	mux.HandleFunc("GET /api/fonts/{file}", s.serveFont) // sem login: o navegador pede a fonte sem o token
	mux.HandleFunc("POST /api/printers/{id}/test", s.auth(s.testPrinter, "admin"))
	mux.HandleFunc("GET /api/print-jobs", s.auth(s.listPrintJobs, "caixa"))
	mux.HandleFunc("POST /api/print-jobs/{id}/retry", s.perm("reimprimir", s.retryPrintJob))
	mux.HandleFunc("POST /api/print-jobs/{id}/discard", s.auth(s.discardPrintJob, "caixa"))
	mux.HandleFunc("POST /api/print-jobs/{id}/move", s.auth(s.movePrintJob, "caixa"))
	// Situação das impressoras para o aviso do topo: todo mundo vê, inclusive garçom e cozinha.
	mux.HandleFunc("GET /api/print-queue", s.auth(s.queueStatus))
	mux.HandleFunc("GET /api/dashboard", s.auth(s.dashboard, "caixa"))

	mux.HandleFunc("GET /api/cash", s.auth(s.currentCash, "caixa"))
	mux.HandleFunc("GET /api/cash/state", s.auth(s.cashState))
	mux.HandleFunc("POST /api/cash/open", s.auth(s.openCash, "caixa"))
	mux.HandleFunc("POST /api/cash/moves", s.auth(s.addCashMove, "caixa"))
	mux.HandleFunc("POST /api/cash/close", s.auth(s.closeCash, "caixa"))
	mux.HandleFunc("POST /api/cash/print", s.auth(s.printCashReport, "caixa"))
	mux.HandleFunc("GET /api/cash/sessions", s.auth(s.listCashSessions, "caixa"))
	mux.HandleFunc("GET /api/cash/sessions/{id}", s.auth(s.getCashSession, "caixa"))
	mux.HandleFunc("POST /api/cash/sessions/{id}/print", s.auth(s.printCashReport, "caixa"))
	mux.HandleFunc("POST /api/orders/{id}/reprint", s.perm("reimprimir", s.reprintItems))
	mux.HandleFunc("POST /api/orders/{id}/print-bill", s.perm("conta", s.printBillHandler))
	mux.HandleFunc("GET /api/bill-printers", s.auth(s.billPrinters))
	mux.HandleFunc("GET /api/backups", s.auth(s.listBackups, "admin"))
	mux.HandleFunc("POST /api/backups", s.auth(s.createBackup, "admin"))
	mux.HandleFunc("GET /api/backups/export", s.auth(s.exportBackup, "admin"))
	mux.HandleFunc("POST /api/backups/restore", s.auth(s.restoreBackup, "admin"))
	mux.HandleFunc("POST /api/system/reset", s.auth(s.resetData, "admin"))

	mux.HandleFunc("POST /api/debug/client", s.auth(s.debugClient))
	mux.HandleFunc("GET /api/debug/summary", s.auth(s.debugSummary, "admin"))
	mux.HandleFunc("GET /api/debug/events", s.auth(s.debugEvents, "admin"))
	mux.HandleFunc("DELETE /api/debug/events", s.auth(s.debugClear, "admin"))

	// O Go não conhece esta extensão e entregaria o manifest como texto.
	mime.AddExtensionType(".webmanifest", "application/manifest+json")
	mux.Handle("/", spaHandler())
	return mux
}

func main() {
	desktopDB, ln, ready := desktopSetup()
	dbPath := env("COMANDIX_DB", cmp.Or(desktopDB, "comandix.db"))
	addr := env("COMANDIX_ADDR", ":8080")

	s := newServer(dbPath)
	db := s.db
	go s.autoBackup()
	go s.dbMaintenance()
	mux := s.routes()

	certs, certErr := openCertStore(filepath.Join(filepath.Dir(dbPath), "tls"))
	if certErr != nil {
		log.Printf("HTTPS desligado: %v", certErr)
	} else {
		mux.HandleFunc("GET /comandix-ca.crt", certs.caHandler)
	}

	if ln == nil {
		var err error
		if ln, err = net.Listen("tcp", addr); err != nil {
			if errors.Is(err, syscall.EADDRINUSE) {
				log.Fatalf("a porta de %s já está em uso por outro programa; escolha outra com COMANDIX_ADDR=:8081", addr)
			}
			log.Fatal(err)
		}
	}
	log.Printf("Comandix em http://localhost:%d", ln.Addr().(*net.TCPAddr).Port)
	// Tempos limite: um aparelho que abre conexão e não manda nada não prende o servidor.
	srv := &http.Server{
		Handler:           secure(s.debug.trace(logRequests(mux))),
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       5 * time.Minute, // restaurar backup grande
		WriteTimeout:      5 * time.Minute, // baixar backup grande
		IdleTimeout:       2 * time.Minute,
		MaxHeaderBytes:    64 << 10,
	}
	go func() {
		var err error
		if certs != nil {
			err = serveBoth(srv, ln, certs)
		} else {
			err = srv.Serve(ln)
		}
		if !errors.Is(err, http.ErrServerClosed) {
			log.Fatal(err)
		}
	}()

	ready()

	// Desligado pelo gerente: termina o que está em andamento, fecha o banco e sai com 0,
	// para o serviço do sistema (Restart=on-failure) não ligar de novo.
	<-s.quit
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := srv.Shutdown(ctx); err != nil {
		srv.Close() // aparelhos presos em conexão aberta não seguram o desligamento
	}
	s.rdb.Close()
	db.Close() // a última conexão a fechar limpa o WAL
	log.Print("Comandix desligado")
}

// shutdown desliga o servidor. Só o gerente chega aqui; a resposta sai antes de fechar.
func (s *Server) shutdown(w http.ResponseWriter, r *http.Request) {
	log.Printf("sistema desligado por %s", userFrom(r).Name)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
	s.quitOne.Do(func() { close(s.quit) })
}

func env(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func logRequests(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		next.ServeHTTP(w, r)
		log.Printf("%s %s %s", r.Method, r.URL.Path, time.Since(start).Round(time.Microsecond))
	})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

func readJSON(w http.ResponseWriter, r *http.Request, v any) bool {
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(v); err != nil {
		writeErr(w, http.StatusBadRequest, "JSON inválido")
		return false
	}
	return true
}

func pathID(w http.ResponseWriter, r *http.Request, name string) (int64, bool) {
	id, err := strconv.ParseInt(r.PathValue(name), 10, 64)
	if err != nil {
		writeErr(w, http.StatusBadRequest, "id inválido")
		return 0, false
	}
	return id, true
}

// queryID lê um id opcional da query string (?printer=3); 0 quando ausente.
func queryID(r *http.Request, name string) int64 {
	id, _ := strconv.ParseInt(r.URL.Query().Get(name), 10, 64)
	return id
}

func serverErr(w http.ResponseWriter, err error) {
	log.Println("erro:", err)
	if t, ok := w.(*traced); ok {
		t.internal = err.Error()
	}
	// Chave estrangeira: algo citado no pedido sumiu agora há pouco (apagado, dados resetados ou restaurados).
	// Nada foi gravado; quem enviou só precisa recarregar e conferir.
	if strings.Contains(err.Error(), "FOREIGN KEY constraint failed") {
		writeErr(w, http.StatusConflict, "os dados mudaram agora há pouco (algo foi apagado ou restaurado): recarregue a tela e confira")
		return
	}
	writeErr(w, http.StatusInternalServerError, "erro interno")
}
