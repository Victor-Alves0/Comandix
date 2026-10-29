package main

import (
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"fmt"
	"log"

	"golang.org/x/crypto/bcrypt"
	_ "modernc.org/sqlite"
)

const schema = `
CREATE TABLE IF NOT EXISTS settings (
	key   TEXT PRIMARY KEY,
	value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS employees (
	id            INTEGER PRIMARY KEY AUTOINCREMENT,
	name          TEXT NOT NULL,
	username      TEXT NOT NULL UNIQUE,
	password_hash TEXT NOT NULL,
	role          TEXT NOT NULL CHECK (role IN ('admin','garcom','cozinha','caixa')),
	active        INTEGER NOT NULL DEFAULT 1,
	created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS products (
	id          INTEGER PRIMARY KEY AUTOINCREMENT,
	name        TEXT NOT NULL,
	description TEXT NOT NULL DEFAULT '',
	category    TEXT NOT NULL DEFAULT 'Geral',
	price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
	kitchen     INTEGER NOT NULL DEFAULT 1, -- 1: aparece na tela da cozinha; 0: sai pronto do bar (chopp, refrigerante)
	active      INTEGER NOT NULL DEFAULT 1,
	created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- As mesas não são cadastradas uma a uma: o salão tem N mesas (settings.table_count), numeradas de 1 a N.
CREATE TABLE IF NOT EXISTS orders (
	id           INTEGER PRIMARY KEY AUTOINCREMENT,
	table_number INTEGER NOT NULL CHECK (table_number > 0),
	waiter_id    INTEGER NOT NULL REFERENCES employees(id),
	status       TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
	opened_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
	closed_at    DATETIME,
	closed_by    INTEGER REFERENCES employees(id),
	payment_method TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS one_open_order_per_table ON orders(table_number) WHERE status = 'open';

CREATE TABLE IF NOT EXISTS printers (
	id      INTEGER PRIMARY KEY AUTOINCREMENT,
	name    TEXT NOT NULL,
	address TEXT NOT NULL, -- IP:porta da impressora térmica na rede (ESC/POS, normalmente porta 9100)
	sector  TEXT NOT NULL CHECK (sector IN ('cozinha','bar','caixa')),
	active  INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS order_items (
	id               INTEGER PRIMARY KEY AUTOINCREMENT,
	order_id         INTEGER NOT NULL REFERENCES orders(id),
	product_id       INTEGER NOT NULL REFERENCES products(id),
	product_name     TEXT NOT NULL,
	quantity         INTEGER NOT NULL CHECK (quantity > 0),
	unit_price_cents INTEGER NOT NULL,
	notes            TEXT NOT NULL DEFAULT '',
	status           TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','preparando','pronto','entregue','cancelado')),
	created_by       INTEGER NOT NULL REFERENCES employees(id),
	created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
`

func openDB(path string) *sql.DB {
	db, err := sql.Open("sqlite", path+"?_pragma=foreign_keys(1)&_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)")
	if err != nil {
		log.Fatal(err)
	}
	// SQLite só aceita um escritor por vez; uma conexão evita "database is locked".
	db.SetMaxOpenConns(1)
	migrate(db)
	if _, err := db.Exec(schema); err != nil {
		log.Fatal("schema: ", err)
	}
	upgrade(db)
	seed(db)
	return db
}

// seed cria o admin inicial e alguns dados de exemplo na primeira execução.
func seed(db *sql.DB) {
	var n int
	db.QueryRow(`SELECT COUNT(*) FROM employees`).Scan(&n)
	if n > 0 {
		return
	}
	hash, _ := bcrypt.GenerateFromPassword([]byte("admin123"), bcrypt.DefaultCost)
	db.Exec(`INSERT INTO employees (name, username, password_hash, role) VALUES ('Administrador', 'admin', ?, 'admin')`, string(hash))

	products := []struct {
		name, desc, cat string
		price           int
	}{
		{"Chopp Pilsen 300ml", "Gelado na medida", "Bebidas", 1200},
		{"Caipirinha de Limão", "Cachaça artesanal", "Drinks", 2200},
		{"Refrigerante Lata", "350ml", "Bebidas", 700},
		{"Água com Gás", "500ml", "Bebidas", 600},
		{"Porção de Fritas", "500g com cheddar e bacon", "Porções", 3900},
		{"Bolinho de Bacalhau", "10 unidades", "Porções", 4900},
		{"Hambúrguer da Casa", "180g, queijo, salada e fritas", "Pratos", 4500},
		{"Filé à Parmegiana", "Arroz e fritas", "Pratos", 6900},
		{"Petit Gâteau", "Com sorvete de creme", "Sobremesas", 2800},
	}
	for _, p := range products {
		db.Exec(`INSERT INTO products (name, description, category, price_cents, kitchen) VALUES (?, ?, ?, ?, ?)`,
			p.name, p.desc, p.cat, p.price, p.cat != "Bebidas" && p.cat != "Drinks")
	}
	log.Println("banco inicializado — login: admin / admin123")
}

const defaultTableCount = 100

// migrate converte bancos da primeira versão, que tinham a tabela "tables" com uma linha por mesa.
// Funcionários e produtos ficam; as comandas antigas eram só de teste e são descartadas.
func migrate(db *sql.DB) {
	var n int
	db.QueryRow(`SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'tables'`).Scan(&n)
	if n == 0 {
		return
	}
	for _, stmt := range []string{`DROP TABLE IF EXISTS order_items`, `DROP TABLE IF EXISTS orders`, `DROP TABLE tables`} {
		if _, err := db.Exec(stmt); err != nil {
			log.Fatal("migração: ", err)
		}
	}
	log.Println("banco migrado: mesas agora são uma quantidade configurável")
}

// upgrade adiciona colunas criadas depois da primeira versão em bancos que já existiam.
func upgrade(db *sql.DB) {
	if addColumn(db, "products", "kitchen", "INTEGER NOT NULL DEFAULT 1") {
		// Bebidas saem prontas do bar: não precisam passar pela tela da cozinha.
		db.Exec(`UPDATE products SET kitchen = 0 WHERE category IN ('Bebidas', 'Drinks')`)
	}
	addColumn(db, "orders", "closed_by", "INTEGER REFERENCES employees(id)")
	addColumn(db, "orders", "payment_method", "TEXT")
}

func addColumn(db *sql.DB, table, column, def string) bool {
	var n int
	db.QueryRow(`SELECT COUNT(*) FROM pragma_table_info(?) WHERE name = ?`, table, column).Scan(&n)
	if n > 0 {
		return false
	}
	if _, err := db.Exec(fmt.Sprintf("ALTER TABLE %s ADD COLUMN %s %s", table, column, def)); err != nil {
		log.Fatal("migração: ", err)
	}
	return true
}

func (s *Server) settingInt(key string, def int) int {
	n := def
	var v string
	if s.db.QueryRow(`SELECT value FROM settings WHERE key = ?`, key).Scan(&v) == nil {
		fmt.Sscan(v, &n)
	}
	return n
}

func (s *Server) setSetting(key string, v int) error {
	_, err := s.db.Exec(`INSERT INTO settings (key, value) VALUES (?, ?)
		ON CONFLICT(key) DO UPDATE SET value = excluded.value`, key, fmt.Sprint(v))
	return err
}

func (s *Server) tableCount() int { return s.settingInt("table_count", defaultTableCount) }

// loadSecret devolve a chave de assinatura dos tokens, gerando e persistindo uma na primeira vez.
func loadSecret(db *sql.DB) []byte {
	var v string
	if err := db.QueryRow(`SELECT value FROM settings WHERE key = 'token_secret'`).Scan(&v); err == nil {
		b, _ := hex.DecodeString(v)
		return b
	}
	b := make([]byte, 32)
	rand.Read(b)
	db.Exec(`INSERT INTO settings (key, value) VALUES ('token_secret', ?)`, hex.EncodeToString(b))
	return b
}
