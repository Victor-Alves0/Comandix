package main

import (
	"context"
	"database/sql"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"

	"golang.org/x/crypto/bcrypt"
	"modernc.org/sqlite"
)

// Backups: o banco inteiro (produtos, histórico, equipe, caixa, configurações) num arquivo só.
// Todo dia sai uma cópia automática na pasta backups/ (guarda as 30 últimas); o gerente também
// baixa uma cópia na hora e pode restaurar qualquer uma, inclusive de outro computador.

const keepBackups = 30

// Restaurar e apagar trocam o banco inteiro: um de cada vez. O segundo pedido (outro aparelho,
// clique duplo) recebe aviso em vez de trocar o banco no meio do primeiro.
const busySwap = "já tem uma restauração ou limpeza dos dados em andamento; aguarde e confira"

var backupName = regexp.MustCompile(`^comandix-[\w-]+\.db$`)

type BackupFile struct {
	Name      string `json:"name"`
	Size      int64  `json:"size"`
	CreatedAt string `json:"created_at"`
	Auto      bool   `json:"auto"`
}

// snapshot grava uma cópia consistente do banco (VACUUM INTO não trava o uso normal por muito tempo).
func (s *Server) snapshot(path string) error {
	os.Remove(path)
	// Conexão própria, sem ser a de gravação: copiar não segura quem está fazendo pedido.
	db, err := sql.Open("sqlite", s.dbPath+"?_pragma=busy_timeout(5000)")
	if err != nil {
		return err
	}
	defer db.Close()
	_, err = db.Exec(`VACUUM INTO ?`, path)
	return err
}

func (s *Server) saveBackup(kind string) (string, error) {
	if err := os.MkdirAll(s.backups, 0o755); err != nil {
		return "", err
	}
	// Nome único: duas cópias no mesmo minuto (dois resets, dois restaurar) não podem se sobrescrever,
	// senão a cópia com os dados de verdade some.
	s.backupMu.Lock()
	defer s.backupMu.Unlock()
	base := fmt.Sprintf("comandix-%s-%s", kind, time.Now().Format("2006-01-02-150405"))
	name := base + ".db"
	for i := 2; ; i++ {
		if _, err := os.Stat(filepath.Join(s.backups, name)); os.IsNotExist(err) {
			break
		}
		name = fmt.Sprintf("%s-%d.db", base, i)
	}
	if err := s.snapshot(filepath.Join(s.backups, name)); err != nil {
		return "", err
	}
	s.pruneBackups()
	return name, nil
}

// pruneBackups apaga os automáticos mais antigos; os feitos à mão e os de antes de restaurar ficam.
func (s *Server) pruneBackups() {
	list := s.listBackupFiles()
	n := 0
	for _, b := range list {
		if b.Auto {
			if n++; n > keepBackups {
				os.Remove(filepath.Join(s.backups, b.Name))
			}
		}
	}
}

func (s *Server) listBackupFiles() []BackupFile {
	entries, _ := os.ReadDir(s.backups)
	out := []BackupFile{}
	for _, e := range entries {
		info, err := e.Info()
		if err != nil || e.IsDir() || !backupName.MatchString(e.Name()) {
			continue
		}
		out = append(out, BackupFile{Name: e.Name(), Size: info.Size(), CreatedAt: info.ModTime().UTC().Format("2006-01-02 15:04:05"),
			Auto: strings.HasPrefix(e.Name(), "comandix-auto-")})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].CreatedAt > out[j].CreatedAt })
	return out
}

// autoBackup faz a cópia do dia (uma por dia, na primeira hora em que o sistema estiver ligado).
func (s *Server) autoBackup() {
	for {
		today := "comandix-auto-" + time.Now().Format("2006-01-02")
		done := false
		for _, b := range s.listBackupFiles() {
			if strings.HasPrefix(b.Name, today) {
				done = true
				break
			}
		}
		if !done {
			if _, err := s.saveBackup("auto"); err != nil {
				log.Println("backup automático:", err)
			}
		}
		time.Sleep(time.Hour)
	}
}

func (s *Server) listBackups(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"folder": s.backups, "files": s.listBackupFiles()})
}

func (s *Server) createBackup(w http.ResponseWriter, r *http.Request) {
	name, err := s.saveBackup("manual")
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]string{"name": name})
}

// exportBackup baixa o banco atual (ou um backup guardado, com ?file=).
func (s *Server) exportBackup(w http.ResponseWriter, r *http.Request) {
	path := ""
	name := fmt.Sprintf("comandix-backup-%s.db", time.Now().Format("2006-01-02-1504"))
	if f := r.URL.Query().Get("file"); f != "" {
		if !backupName.MatchString(f) {
			writeErr(w, http.StatusBadRequest, "arquivo inválido")
			return
		}
		path, name = filepath.Join(s.backups, f), f
	} else {
		tmp, err := os.CreateTemp("", "comandix-export-*.db")
		if err != nil {
			serverErr(w, err)
			return
		}
		tmp.Close()
		path = tmp.Name()
		defer os.Remove(path)
		if err := s.snapshot(path); err != nil {
			serverErr(w, err)
			return
		}
	}
	f, err := os.Open(path)
	if err != nil {
		writeErr(w, http.StatusNotFound, "backup não encontrado")
		return
	}
	defer f.Close()
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Disposition", `attachment; filename="`+name+`"`)
	io.Copy(w, f)
}

// restoreBackup troca todos os dados pelos do arquivo enviado (ou de um backup guardado, com ?file=).
// Antes guarda uma cópia do estado atual, para poder desfazer.
func (s *Server) restoreBackup(w http.ResponseWriter, r *http.Request) {
	src := ""
	if f := r.URL.Query().Get("file"); f != "" {
		if !backupName.MatchString(f) {
			writeErr(w, http.StatusBadRequest, "arquivo inválido")
			return
		}
		src = filepath.Join(s.backups, f)
	} else {
		tmp, err := os.CreateTemp("", "comandix-import-*.db")
		if err != nil {
			serverErr(w, err)
			return
		}
		defer os.Remove(tmp.Name())
		_, err = io.Copy(tmp, http.MaxBytesReader(w, r.Body, 512<<20))
		tmp.Close()
		if err != nil {
			writeErr(w, http.StatusBadRequest, "não deu para receber o arquivo")
			return
		}
		src = tmp.Name()
	}
	if err := checkBackup(src); err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	if !s.swapMu.TryLock() {
		writeErr(w, http.StatusConflict, busySwap)
		return
	}
	defer s.swapMu.Unlock()
	before, err := s.saveBackup("antes-de-restaurar")
	if err != nil {
		serverErr(w, err)
		return
	}

	if err := s.restoreFrom(src); err != nil {
		writeErr(w, http.StatusInternalServerError, "falha ao restaurar: "+err.Error()+" (os dados anteriores estão em "+before+")")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"before": before})
}

// checkBackup confere se o arquivo é mesmo um banco do Comandix e está íntegro.
func checkBackup(path string) error {
	db, err := sql.Open("sqlite", "file:"+path+"?mode=ro")
	if err != nil {
		return fmt.Errorf("arquivo inválido")
	}
	defer db.Close()
	var ok string
	if db.QueryRow(`PRAGMA quick_check`).Scan(&ok) != nil || ok != "ok" {
		return fmt.Errorf("o arquivo não é um backup do Comandix ou está corrompido")
	}
	var n int
	db.QueryRow(`SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name IN ('orders', 'order_items', 'products', 'employees', 'settings')`).Scan(&n)
	if n < 5 {
		return fmt.Errorf("o arquivo não é um backup do Comandix")
	}
	db.QueryRow(`SELECT COUNT(*) FROM employees WHERE role = 'admin' AND active = 1`).Scan(&n)
	if n == 0 {
		return fmt.Errorf("o backup não tem nenhum gerente ativo: ninguém conseguiria entrar")
	}
	return nil
}

// restoreFrom copia o banco src por cima da conexão aberta (o resto do sistema espera alguns instantes),
// atualiza tabelas e índices se ele for de uma versão antiga e passa a valer a chave das sessões dele.
func (s *Server) restoreFrom(src string) error {
	conn, err := s.db.Conn(context.Background())
	if err != nil {
		return err
	}
	err = conn.Raw(func(dc any) error {
		c, ok := dc.(interface {
			NewRestore(string) (*sqlite.Backup, error)
		})
		if !ok {
			return fmt.Errorf("driver sem restauração")
		}
		b, err := c.NewRestore(src)
		if err != nil {
			return err
		}
		for {
			more, err := b.Step(-1)
			if err != nil {
				b.Finish()
				return err
			}
			if !more {
				break
			}
		}
		return b.Finish()
	})
	conn.Close()
	if err != nil {
		return err
	}
	if err := prepare(s.db); err != nil {
		return err
	}
	secret := loadSecret(s.db)
	s.secret.Store(&secret)
	return nil
}

// resetData apaga todos os dados e deixa o sistema como na primeira execução (admin / admin123,
// cardápio de exemplo). Antes guarda uma cópia do estado atual: dá para desfazer em Backups.
// Os backups e os certificados do HTTPS ficam.
func (s *Server) resetData(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Confirm  string `json:"confirm"`
		Password string `json:"password"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	if body.Confirm != "APAGAR" {
		writeErr(w, http.StatusBadRequest, "para apagar os dados, confirme digitando APAGAR")
		return
	}
	// A senha do gerente, e não só a sessão: um aparelho esquecido logado não apaga o restaurante.
	u := userFrom(r)
	key := fmt.Sprintf("apagar:%d", u.ID)
	if wait := s.guard.wait(key); wait > 0 {
		writeErr(w, http.StatusTooManyRequests, fmt.Sprintf("muitas tentativas erradas; tente de novo em %s", waitText(wait)))
		return
	}
	var hash string
	if err := s.db.QueryRow(`SELECT password_hash FROM employees WHERE id = ?`, u.ID).Scan(&hash); err != nil {
		serverErr(w, err)
		return
	}
	// 403 e não 401: senha errada aqui não pode derrubar o login.
	if len(body.Password) > 72 || bcrypt.CompareHashAndPassword([]byte(hash), []byte(body.Password)) != nil {
		s.guard.fail(key)
		writeErr(w, http.StatusForbidden, "senha incorreta")
		return
	}
	s.guard.ok(key)
	if !s.swapMu.TryLock() {
		writeErr(w, http.StatusConflict, busySwap)
		return
	}
	defer s.swapMu.Unlock()
	before, err := s.saveBackup("antes-de-apagar")
	if err != nil {
		serverErr(w, err)
		return
	}
	dir, err := os.MkdirTemp("", "comandix-novo-*")
	if err != nil {
		serverErr(w, err)
		return
	}
	defer os.RemoveAll(dir)
	// Banco novo criado pelo mesmo caminho da primeira execução; fechar grava tudo no arquivo.
	fresh := filepath.Join(dir, "comandix.db")
	db := openDB(fresh)
	db.Exec(`PRAGMA wal_checkpoint(TRUNCATE)`)
	db.Close()
	if err := s.restoreFrom(fresh); err != nil {
		writeErr(w, http.StatusInternalServerError, "falha ao apagar: "+err.Error()+" (os dados anteriores estão em "+before+")")
		return
	}
	log.Println("dados apagados pelo gerente; cópia anterior em", before)
	writeJSON(w, http.StatusOK, map[string]string{"before": before})
}
