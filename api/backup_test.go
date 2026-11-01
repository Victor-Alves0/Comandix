package main

import (
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestBackupCreateListRestoreByFile(t *testing.T) {
	a := newApp(t)
	a.product("Antes", 100)
	var made struct {
		Name string `json:"name"`
	}
	got, body := a.do("POST", "/api/backups", a.admin, nil)
	if got != http.StatusOK && got != http.StatusCreated {
		t.Fatalf("%d %s", got, body)
	}
	a.want(got, "POST", "/api/backups", a.admin, nil, &made)
	if !backupName.MatchString(made.Name) {
		t.Fatalf("nome: %q", made.Name)
	}
	var list struct {
		Files []BackupFile `json:"files"`
	}
	a.ok("GET", "/api/backups", a.admin, nil, &list)
	found := false
	for _, b := range list.Files {
		found = found || b.Name == made.Name
	}
	eq(t, "listado", found, true)

	a.product("Depois", 100)
	a.ok("POST", "/api/backups/restore?file="+made.Name, a.admin, nil, nil)
	token := a.login("admin", "admin123")
	names := listProducts(t, &app{t: t, s: a.s, url: a.url, admin: token}, "")
	if _, ok := names["Antes"]; !ok {
		t.Fatal("o backup tinha o produto Antes")
	}
	if _, ok := names["Depois"]; ok {
		t.Fatal("restaurar volta ao que era")
	}
	// Antes de restaurar guarda uma cópia.
	a.ok("GET", "/api/backups", token, nil, &list)
	safety := false
	for _, b := range list.Files {
		safety = safety || strings.Contains(b.Name, "antes-de-restaurar")
	}
	eq(t, "cópia de segurança", safety, true)
}

func TestBackupExportImport(t *testing.T) {
	a := newApp(t)
	a.product("Exportado", 100)
	got, data := a.do("GET", "/api/backups/export", a.admin, nil)
	eq(t, "export", got, http.StatusOK)
	if !strings.HasPrefix(string(data), "SQLite format 3") {
		t.Fatalf("export não é um banco: %q", data[:min(len(data), 20)])
	}
	b := startApp(t)
	b.ok("POST", "/api/backups/restore", b.admin, data, nil)
	token := b.login("admin", "admin123")
	if _, ok := listProducts(t, &app{t: t, s: b.s, url: b.url, admin: token}, "")["Exportado"]; !ok {
		t.Fatal("importou de outro computador")
	}
}

func TestBackupRejectsBadInput(t *testing.T) {
	a := newApp(t)
	a.product("Fica", 100)
	for _, f := range []string{"../../etc/passwd", "..%2F..%2Fsegredo.db", "qualquer.txt", "comandix-a/b.db"} {
		a.fails(http.StatusBadRequest, "arquivo inválido", "POST", "/api/backups/restore?file="+f, a.admin, nil)
		a.fails(http.StatusBadRequest, "arquivo inválido", "GET", "/api/backups/export?file="+f, a.admin, nil)
	}
	a.fails(http.StatusBadRequest, "", "POST", "/api/backups/restore", a.admin, "isto não é um banco de dados")
	// Um SQLite que não é do Comandix também não entra.
	other := filepath.Join(t.TempDir(), "outro.db")
	db := openReaderWriter(t, other)
	db.Exec(`CREATE TABLE x (a)`)
	db.Close()
	data, _ := os.ReadFile(other)
	a.fails(http.StatusBadRequest, "não é um backup", "POST", "/api/backups/restore", a.admin, data)
	if _, ok := listProducts(t, a, "")["Fica"]; !ok {
		t.Fatal("o banco continua igual")
	}
}

func TestDatabaseSurvivesReopen(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "c.db")
	s := newServer(path)
	s.db.Exec(`INSERT INTO settings (key, value) VALUES ('marca', 7)`)
	firstKey := string(s.key())
	var admins int
	s.db.QueryRow(`SELECT COUNT(*) FROM employees`).Scan(&admins)
	s.rdb.Close()
	s.db.Close()

	s = newServer(path)
	defer s.db.Close()
	defer s.rdb.Close()
	var again int
	s.db.QueryRow(`SELECT COUNT(*) FROM employees`).Scan(&again)
	eq(t, "não semeia duas vezes", again, admins)
	eq(t, "os logins continuam valendo", string(s.key()), firstKey)
	eq(t, "dados ficam", s.settingInt("marca", 0), 7)
}

func TestEmptyOpenOrderIsRemovedOnStart(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "c.db")
	s := newServer(path)
	s.db.Exec(`INSERT INTO orders (table_number, waiter_id) VALUES (9, 1)`)
	s.rdb.Close()
	s.db.Close()
	s = newServer(path)
	defer s.db.Close()
	defer s.rdb.Close()
	var n int
	s.db.QueryRow(`SELECT COUNT(*) FROM orders`).Scan(&n)
	eq(t, "sobra sem nada dentro some", n, 0)
}

func TestQueuedJobsResumeAfterRestart(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "c.db")
	s := newServer(path)
	pr := startPrinter(t)
	res, err := s.db.Exec(`INSERT INTO printers (name, address) VALUES ('X', ?)`, pr.addr)
	if err != nil {
		t.Fatal(err)
	}
	id, _ := res.LastInsertId()
	if _, err := s.db.Exec(`INSERT INTO print_jobs (printer_id, kind, summary, payload, status) VALUES (?, 'pedido', 'x', ?, 'fila')`, id, []byte("cupom-guardado")); err != nil {
		t.Fatal(fmt.Errorf("fila: %w", err))
	}
	s.rdb.Close()
	s.db.Close()
	s = newServer(path)
	defer s.db.Close()
	defer s.rdb.Close()
	eq(t, "cupom retomado", pr.next(t), "cupom-guardado")
}
