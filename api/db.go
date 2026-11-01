package main

import (
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"fmt"
	"log"
	"strings"
	"time"

	"golang.org/x/crypto/bcrypt"
	_ "modernc.org/sqlite"
)

// Fila de impressão: cada cupom entra como "fila" e o trabalhador da impressora o imprime em ordem.
// "erro" só existe em bancos antigos; hoje um cupom que falha continua na fila até imprimir ou ser descartado.
const printJobsSchema = `CREATE TABLE IF NOT EXISTS print_jobs (
	id           INTEGER PRIMARY KEY AUTOINCREMENT,
	printer_id   INTEGER NOT NULL REFERENCES printers(id),
	kind         TEXT NOT NULL CHECK (kind IN ('pedido','conta','teste')),
	order_id     INTEGER REFERENCES orders(id),
	table_number INTEGER,
	summary      TEXT NOT NULL DEFAULT '',
	payload      BLOB NOT NULL,
	status       TEXT NOT NULL CHECK (status IN ('fila','ok','erro','descartado')),
	error        TEXT NOT NULL DEFAULT '',
	attempts     INTEGER NOT NULL DEFAULT 0,
	printed_at   DATETIME,
	created_by   INTEGER REFERENCES employees(id),
	created_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);`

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
	payment_method TEXT,                 -- resumo das formas usadas (ex.: "Pix + Dinheiro")
	bill_requested_at DATETIME,          -- garçom pediu a conta: mesa fica com status "Conta"
	discount_cents INTEGER NOT NULL DEFAULT 0,
	service_cents  INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS one_open_order_per_table ON orders(table_number) WHERE status = 'open';

-- Impressoras térmicas de rede (ESC/POS, porta 9100: Elgin, Bematech, Epson, Tanca...).
CREATE TABLE IF NOT EXISTS printers (
	id           INTEGER PRIMARY KEY AUTOINCREMENT,
	name         TEXT NOT NULL,
	address      TEXT NOT NULL,                -- IP ou IP:porta
	paper        INTEGER NOT NULL DEFAULT 80 CHECK (paper IN (58, 80)),
	print_orders INTEGER NOT NULL DEFAULT 1,   -- via de produção dos pedidos
	print_bills  INTEGER NOT NULL DEFAULT 0,   -- pré-conta e fechamento
	active       INTEGER NOT NULL DEFAULT 1
);

-- Em quais impressoras cada produto sai (pode ser mais de uma: duas cozinhas, cozinha + bar...).
CREATE TABLE IF NOT EXISTS product_printers (
	product_id INTEGER NOT NULL REFERENCES products(id),
	printer_id INTEGER NOT NULL REFERENCES printers(id),
	PRIMARY KEY (product_id, printer_id)
);

` + printJobsSchema + `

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
	created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
	-- Cancelamento total ou parcial (ex.: 1 de 3). Vale para a conta: quantity - canceled_qty.
	canceled_qty     INTEGER NOT NULL DEFAULT 0,
	cancel_reason    TEXT NOT NULL DEFAULT '',
	canceled_by      INTEGER REFERENCES employees(id),
	canceled_at      DATETIME
);

-- Turno de caixa: abre com o fundo de troco, fecha com a contagem da gaveta. Cada conta recebida pertence a um turno.
CREATE TABLE IF NOT EXISTS cash_sessions (
	id             INTEGER PRIMARY KEY AUTOINCREMENT,
	opened_by      INTEGER NOT NULL REFERENCES employees(id),
	opened_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
	opening_cents  INTEGER NOT NULL DEFAULT 0,
	closed_by      INTEGER REFERENCES employees(id),
	closed_at      DATETIME,
	expected_cents INTEGER,
	counted_cents  INTEGER,
	note           TEXT NOT NULL DEFAULT ''
);

-- Sangria (tira dinheiro da gaveta) e suprimento (coloca troco).
CREATE TABLE IF NOT EXISTS cash_moves (
	id           INTEGER PRIMARY KEY AUTOINCREMENT,
	session_id   INTEGER NOT NULL REFERENCES cash_sessions(id),
	kind         TEXT NOT NULL CHECK (kind IN ('sangria','suprimento')),
	amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
	reason       TEXT NOT NULL DEFAULT '',
	created_by   INTEGER NOT NULL REFERENCES employees(id),
	created_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Formas de pagamento definidas pelo gerente ("Crédito PagBank", "Pix"...). "dinheiro" permite troco.
CREATE TABLE IF NOT EXISTS payment_methods (
	id       INTEGER PRIMARY KEY AUTOINCREMENT,
	name     TEXT NOT NULL,
	kind     TEXT NOT NULL DEFAULT 'outro' CHECK (kind IN ('dinheiro','outro')),
	active   INTEGER NOT NULL DEFAULT 1,
	position INTEGER NOT NULL DEFAULT 0
);

-- Pagamentos de cada conta: uma conta pode ser paga com várias formas (R$ 20 no dinheiro + R$ 5 no Pix).
CREATE TABLE IF NOT EXISTS order_payments (
	id           INTEGER PRIMARY KEY AUTOINCREMENT,
	order_id     INTEGER NOT NULL REFERENCES orders(id),
	method_id    INTEGER REFERENCES payment_methods(id),
	method_name  TEXT NOT NULL,
	amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
	created_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Envios de pedido já gravados: repetir o mesmo envio (a resposta se perdeu na rede) não lança de novo.
CREATE TABLE IF NOT EXISTS launch_keys (
	key         TEXT PRIMARY KEY,
	fingerprint TEXT NOT NULL,    -- mesa e itens do envio: mesmo código com outro conteúdo é recusado
	first_item  INTEGER NOT NULL, -- primeiro item do envio: acha a comanda mesmo depois de transferida
	created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS action_keys (
	key         TEXT PRIMARY KEY,
	fingerprint TEXT NOT NULL,    -- ação e conteúdo: mesmo código com outro conteúdo é recusado
	ref         INTEGER NOT NULL, -- o que foi criado (adiantamento ou transferência)
	created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
`

func openDB(path string) *sql.DB {
	db, err := sql.Open("sqlite", path+"?_txlock=immediate&_pragma=foreign_keys(1)&_pragma=journal_mode(WAL)&_pragma=synchronous(FULL)&_pragma=busy_timeout(5000)"+dbTuning)
	if err != nil {
		log.Fatal(err)
	}
	// WAL + synchronous FULL: cada pedido confirmado já está no disco; se faltar luz, nada do que
	// foi salvo se perde (no máximo o que estava sendo enviado naquele instante).
	// SQLite só aceita um escritor por vez; uma conexão evita "database is locked".
	db.SetMaxOpenConns(1)
	if err := prepare(db); err != nil {
		log.Fatal("schema: ", err)
	}
	db.Exec(`PRAGMA optimize=0x10002`) // estatísticas em dia desde o início: é com elas que o SQLite escolhe os índices
	return db
}

// dbTuning: 8 MB de cache por conexão, ordenações em memória e WAL que encolhe depois de um pico.
const dbTuning = "&_pragma=cache_size(-8000)&_pragma=temp_store(2)&_pragma=journal_size_limit(16777216)"

// openReader abre as conexões só de leitura. No WAL, quem lê não espera quem grava (nem o disco):
// olhar as mesas continua rápido enquanto os pedidos são gravados, um por vez, na conexão única.
func openReader(path string) *sql.DB {
	db, err := sql.Open("sqlite", path+"?_pragma=query_only(1)&_pragma=busy_timeout(5000)"+dbTuning)
	if err != nil {
		log.Fatal(err)
	}
	db.SetMaxOpenConns(4)
	db.SetMaxIdleConns(4)
	return db
}

// dbMaintenance mantém as estatísticas e tira os avisos antigos sem pesar em quem está pedindo.
func (s *Server) dbMaintenance() {
	for range time.Tick(time.Hour) {
		s.db.Exec(`DELETE FROM notices WHERE created_at < datetime('now', '-7 days')`)
		s.db.Exec(`DELETE FROM launch_keys WHERE created_at < datetime('now', '-7 days')`)
		s.db.Exec(`DELETE FROM action_keys WHERE created_at < datetime('now', '-7 days')`)
		s.db.Exec(`PRAGMA optimize`)
	}
}

// prepare deixa o banco na versão atual: tabelas novas, colunas e índices. Roda ao abrir e após restaurar um backup antigo.
func prepare(db *sql.DB) error {
	migrate(db)
	if _, err := db.Exec(schema); err != nil {
		return err
	}
	upgrade(db)
	seed(db)
	ensureAreas(db)
	// A mesa só abre com o primeiro pedido; comanda aberta sem nada dentro é sobra de quando abria antes.
	db.Exec(`DELETE FROM orders WHERE status = 'open'
		AND id NOT IN (SELECT order_id FROM order_items)
		AND id NOT IN (SELECT order_id FROM order_payments)
		AND id NOT IN (SELECT order_id FROM print_jobs WHERE order_id IS NOT NULL)
		AND id NOT IN (SELECT from_order FROM transfers) AND id NOT IN (SELECT to_order FROM transfers)`)
	return nil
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
	// A primeira tabela de impressoras tinha "setor" fixo; agora o que sai em cada uma é escolhido por produto.
	var oldPrinters int
	db.QueryRow(`SELECT COUNT(*) FROM pragma_table_info('printers') WHERE name = 'sector'`).Scan(&oldPrinters)
	if oldPrinters > 0 {
		for _, stmt := range []string{
			`ALTER TABLE printers RENAME TO printers_old`,
			`CREATE TABLE printers (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, address TEXT NOT NULL,
				paper INTEGER NOT NULL DEFAULT 80 CHECK (paper IN (58, 80)), print_orders INTEGER NOT NULL DEFAULT 1,
				print_bills INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1)`,
			`INSERT INTO printers (id, name, address, print_orders, print_bills, active)
				SELECT id, name, address, sector != 'caixa', sector = 'caixa', active FROM printers_old`,
			`DROP TABLE printers_old`,
		} {
			if _, err := db.Exec(stmt); err != nil {
				log.Fatal("migração de impressoras: ", err)
			}
		}
	}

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
	addColumn(db, "orders", "bill_requested_at", "DATETIME")
	addColumn(db, "orders", "discount_cents", "INTEGER NOT NULL DEFAULT 0")
	addColumn(db, "orders", "service_cents", "INTEGER NOT NULL DEFAULT 0")
	addColumn(db, "orders", "session_id", "INTEGER REFERENCES cash_sessions(id)")
	// Mesa fechada sem venda (todos os itens cancelados): fica no banco, mas não entra nas vendas.
	addColumn(db, "orders", "voided", "INTEGER NOT NULL DEFAULT 0")
	// Excluir: o que já apareceu em vendas fica marcado como excluído (some das listas, o histórico continua).
	for _, t := range []string{"employees", "products", "payment_methods", "printers"} {
		addColumn(db, t, "deleted", "INTEGER NOT NULL DEFAULT 0")
	}
	// Categorias do cardápio, com ordem. As que só existiam no texto dos produtos viram cadastro.
	db.Exec(`CREATE TABLE IF NOT EXISTS categories (
		id       INTEGER PRIMARY KEY AUTOINCREMENT,
		name     TEXT NOT NULL UNIQUE COLLATE NOCASE,
		position INTEGER NOT NULL DEFAULT 0
	)`)
	db.Exec(`INSERT OR IGNORE INTO categories (name, position)
		SELECT category, (SELECT COALESCE(MAX(position), 0) FROM categories) + ROW_NUMBER() OVER (ORDER BY category)
		FROM (SELECT DISTINCT category FROM products WHERE category != '')`)
	if addColumn(db, "employees", "perms", "TEXT NOT NULL DEFAULT ''") {
		db.Exec(`UPDATE employees SET perms = ? WHERE role = 'garcom'`, defaultWaiterPerms)
	}
	db.Exec(optionsSchema)
	db.Exec(noticesSchema)
	db.Exec(transfersSchema)
	addColumn(db, "order_items", "transferred_from", "INTEGER NOT NULL DEFAULT 0")
	addColumn(db, "employees", "session_gen", "INTEGER NOT NULL DEFAULT 0")  // sobe para derrubar sessões abertas
	addColumn(db, "printers", "style", "TEXT NOT NULL DEFAULT 'destaque'")   // aparência dos cupons
	addColumn(db, "printers", "layout", "TEXT NOT NULL DEFAULT ''")          // cupom personalizado
	db.Exec(`UPDATE printers SET style = 'destaque' WHERE style = 'padrao'`) // o estilo Padrão saiu
	// A porta agora é sempre informada: as antigas usavam a 9100 sem dizer.
	db.Exec(`UPDATE printers SET address = address || ':9100' WHERE address != '' AND address NOT LIKE '%:%'`)
	addColumn(db, "order_items", "options", "TEXT NOT NULL DEFAULT ''") // complementos escolhidos, já com o preço somado no item
	addColumn(db, "orders", "tip_cents", "INTEGER NOT NULL DEFAULT 0")  // gorjeta: anotação, fora do total
	if addColumn(db, "order_items", "canceled_qty", "INTEGER NOT NULL DEFAULT 0") {
		// Itens cancelados antes do cancelamento parcial existir: a quantidade inteira foi cancelada.
		db.Exec(`UPDATE order_items SET canceled_qty = quantity WHERE status = 'cancelado'`)
	}
	// Adiantamentos: pagamento com a mesa aberta, com quem recebeu, o turno do caixa e o cancelamento (devolução).
	addColumn(db, "order_payments", "advance", "INTEGER NOT NULL DEFAULT 0")
	addColumn(db, "order_payments", "created_by", "INTEGER REFERENCES employees(id)")
	addColumn(db, "order_payments", "session_id", "INTEGER")
	addColumn(db, "order_payments", "canceled_at", "DATETIME")
	addColumn(db, "order_payments", "canceled_by", "INTEGER REFERENCES employees(id)")
	addColumn(db, "order_payments", "cancel_reason", "TEXT NOT NULL DEFAULT ''")
	addColumn(db, "products", "note_chips", "TEXT NOT NULL DEFAULT '[]'") // atalhos de observação do produto
	addColumn(db, "order_items", "cancel_reason", "TEXT NOT NULL DEFAULT ''")
	addColumn(db, "order_items", "canceled_by", "INTEGER REFERENCES employees(id)")
	addColumn(db, "order_items", "canceled_at", "DATETIME")
	addColumn(db, "order_items", "ready_at", "DATETIME")                      // cozinha marcou pronto: desde quando espera ser levado
	addColumn(db, "order_items", "delivered_at", "DATETIME")                  // garçom levou à mesa
	addColumn(db, "order_payments", "payer_name", "TEXT NOT NULL DEFAULT ''") // quem deixou o adiantamento
	if addColumn(db, "order_items", "launch", "INTEGER NOT NULL DEFAULT 0") {
		// Antes não havia lançamento: cada item antigo vira o seu próprio.
		db.Exec(`UPDATE order_items SET launch = id`)
	}

	// Fila de impressão: a tabela antiga só conhecia "ok" e "erro". O CHECK não muda com ALTER, então recria.
	var jobsSQL string
	db.QueryRow(`SELECT sql FROM sqlite_master WHERE name = 'print_jobs'`).Scan(&jobsSQL)
	if !strings.Contains(jobsSQL, "'fila'") {
		for _, stmt := range []string{
			`ALTER TABLE print_jobs RENAME TO print_jobs_old`,
			printJobsSchema,
			`INSERT INTO print_jobs (id, printer_id, kind, order_id, table_number, summary, payload, status, error, attempts, printed_at, created_by, created_at)
				SELECT id, printer_id, kind, order_id, table_number, summary, payload, status, error, 1,
				       CASE status WHEN 'ok' THEN created_at END, created_by, created_at FROM print_jobs_old`,
			`DROP TABLE print_jobs_old`,
		} {
			if _, err := db.Exec(stmt); err != nil {
				log.Fatal("migração da fila de impressão: ", err)
			}
		}
	}

	// Índices: com anos de histórico (centenas de milhares de contas) as telas continuam instantâneas.
	for _, ix := range []string{
		`CREATE INDEX IF NOT EXISTS order_items_order ON order_items(order_id)`,
		`CREATE INDEX IF NOT EXISTS order_items_created ON order_items(created_at)`,
		`CREATE INDEX IF NOT EXISTS order_items_canceled ON order_items(canceled_at) WHERE canceled_qty > 0`,
		`CREATE INDEX IF NOT EXISTS orders_closed ON orders(closed_at)`,
		`CREATE INDEX IF NOT EXISTS orders_session ON orders(session_id)`,
		`CREATE INDEX IF NOT EXISTS order_payments_order ON order_payments(order_id)`,
		`CREATE INDEX IF NOT EXISTS cash_moves_session ON cash_moves(session_id)`,
		`CREATE INDEX IF NOT EXISTS print_jobs_queue ON print_jobs(status, printer_id)`,
		`CREATE INDEX IF NOT EXISTS print_jobs_created ON print_jobs(created_at)`,
	} {
		if _, err := db.Exec(ix); err != nil {
			log.Fatal("índice: ", err)
		}
	}
	db.Exec(`ANALYZE`)

	var methods int
	db.QueryRow(`SELECT COUNT(*) FROM payment_methods`).Scan(&methods)
	if methods == 0 {
		for i, m := range []struct{ name, kind string }{{"Dinheiro", "dinheiro"}, {"Pix", "outro"}, {"Crédito", "outro"}, {"Débito", "outro"}} {
			db.Exec(`INSERT INTO payment_methods (name, kind, position) VALUES (?, ?, ?)`, m.name, m.kind, i)
		}
	}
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
	if s.rdb.QueryRow(`SELECT value FROM settings WHERE key = ?`, key).Scan(&v) == nil {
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
