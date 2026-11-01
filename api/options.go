package main

import (
	"database/sql"
	"fmt"
	"sort"
	"strings"
)

// Complementos: um produto ("Suco") pode ter grupos de opções ("Sabor", "Adicionais").
// Em cada grupo o valor da opção soma ao produto ("adicional") ou é o preço do item ("real":
// Suco a R$ 0 e cada sabor com o seu preço; com mais de uma escolha, vale a mais cara).
// "Mesmo valor" usa um preço só para todas as opções do grupo. O item lançado guarda o texto
// das opções e o preço final, como faz com o nome: mudar o cardápio depois não altera contas já lançadas.

const optionsSchema = `
CREATE TABLE IF NOT EXISTS option_groups (
	id          INTEGER PRIMARY KEY AUTOINCREMENT,
	product_id  INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
	name        TEXT NOT NULL,
	min_choices INTEGER NOT NULL DEFAULT 0, -- 1 ou mais: obrigatório
	max_choices INTEGER NOT NULL DEFAULT 1, -- 0: sem limite
	price_mode  TEXT NOT NULL DEFAULT 'soma' CHECK (price_mode IN ('soma','real')),
	same_price  INTEGER NOT NULL DEFAULT 0, -- 1: todas as opções valem price_cents
	price_cents INTEGER NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
	position    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS option_groups_product ON option_groups(product_id);
CREATE TABLE IF NOT EXISTS product_options (
	id          INTEGER PRIMARY KEY AUTOINCREMENT,
	group_id    INTEGER NOT NULL REFERENCES option_groups(id) ON DELETE CASCADE,
	name        TEXT NOT NULL,
	price_cents INTEGER NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
	position    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS product_options_group ON product_options(group_id);`

type ProductOption struct {
	ID         int64  `json:"id"`
	Name       string `json:"name"`
	PriceCents int64  `json:"price_cents"`
}

type OptionGroup struct {
	ID         int64           `json:"id"`
	Name       string          `json:"name"`
	Min        int             `json:"min"`
	Max        int             `json:"max"`        // 0: sem limite
	PriceMode  string          `json:"price_mode"` // "soma": adicional ao produto; "real": é o preço do item
	SamePrice  bool            `json:"same_price"` // todas as opções valem PriceCents
	PriceCents int64           `json:"price_cents"`
	Options    []ProductOption `json:"options"`
}

func validateGroups(groups []OptionGroup) string {
	if len(groups) > 10 {
		return "no máximo 10 grupos de complementos"
	}
	for i := range groups {
		g := &groups[i]
		g.Name = cleanText(g.Name, maxName)
		if len(g.Options) > 60 {
			return "no máximo 60 opções por grupo"
		}
		var opts []ProductOption
		for _, o := range g.Options {
			o.Name = cleanText(o.Name, maxName)
			if o.Name != "" {
				opts = append(opts, o)
			}
		}
		g.Options = opts
		if g.PriceMode != "real" {
			g.PriceMode = "soma"
		}
		switch {
		case g.Name == "":
			return "dê um nome ao grupo de complementos (ex.: Sabor)"
		case len(g.Options) == 0:
			return "o grupo " + g.Name + " precisa de pelo menos uma opção"
		case g.Min < 0 || g.Max < 0 || (g.Max > 0 && g.Min > g.Max):
			return "mínimo e máximo do grupo " + g.Name + " não batem"
		case g.Min > len(g.Options):
			return "o grupo " + g.Name + " pede mais escolhas do que tem opções"
		case !validCents(g.PriceCents) || g.Max > 60 || g.Min > 60:
			return "valor inválido em " + g.Name
		}
		for _, o := range g.Options {
			if !validCents(o.PriceCents) {
				return "valor inválido em " + o.Name
			}
		}
	}
	return ""
}

// loadGroups devolve os complementos de cada produto (só os que têm).
func loadGroups(q interface {
	Query(string, ...any) (*sql.Rows, error)
}, productID int64) (map[int64][]OptionGroup, error) {
	where, args := "", []any{}
	if productID > 0 {
		where, args = "WHERE g.product_id = ?", []any{productID}
	}
	rows, err := q.Query(`SELECT g.product_id, g.id, g.name, g.min_choices, g.max_choices, g.price_mode, g.same_price, g.price_cents, o.id, o.name, o.price_cents
		FROM option_groups g JOIN product_options o ON o.group_id = g.id `+where+`
		ORDER BY g.product_id, g.position, g.id, o.position, o.id`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int64][]OptionGroup{}
	for rows.Next() {
		var pid int64
		var g OptionGroup
		var o ProductOption
		rows.Scan(&pid, &g.ID, &g.Name, &g.Min, &g.Max, &g.PriceMode, &g.SamePrice, &g.PriceCents, &o.ID, &o.Name, &o.PriceCents)
		list := out[pid]
		if n := len(list); n == 0 || list[n-1].ID != g.ID {
			list = append(list, g)
		}
		list[len(list)-1].Options = append(list[len(list)-1].Options, o)
		out[pid] = list
	}
	return out, rows.Err()
}

// setProductGroups grava os complementos mantendo os ids que já existem (rascunhos de pedido apontam para eles).
func (s *Server) setProductGroups(productID int64, groups []OptionGroup) {
	saveGroups(s.db, productID, groups)
}

// execer: o banco ou uma transação (a importação do cardápio grava tudo de uma vez).
type execer interface {
	Exec(string, ...any) (sql.Result, error)
}

// queryer: o banco ou uma transação, para leituras que acontecem dentro de uma gravação.
type queryer interface {
	Query(string, ...any) (*sql.Rows, error)
	QueryRow(string, ...any) *sql.Row
}

func saveGroups(db execer, productID int64, groups []OptionGroup) {
	if groups == nil {
		return
	}
	keepGroups := []any{productID}
	for gi, g := range groups {
		if !updated(db.Exec(`UPDATE option_groups SET name = ?, min_choices = ?, max_choices = ?, price_mode = ?, same_price = ?, price_cents = ?, position = ?
			WHERE id = ? AND product_id = ?`, g.Name, g.Min, g.Max, g.PriceMode, g.SamePrice, g.PriceCents, gi, g.ID, productID)) {
			res, err := db.Exec(`INSERT INTO option_groups (product_id, name, min_choices, max_choices, price_mode, same_price, price_cents, position)
				VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, productID, g.Name, g.Min, g.Max, g.PriceMode, g.SamePrice, g.PriceCents, gi)
			if err != nil {
				continue
			}
			g.ID, _ = res.LastInsertId()
		}
		keepGroups = append(keepGroups, g.ID)
		keepOpts := []any{g.ID}
		for oi, o := range g.Options {
			if !updated(db.Exec(`UPDATE product_options SET name = ?, price_cents = ?, position = ? WHERE id = ? AND group_id = ?`,
				o.Name, o.PriceCents, oi, o.ID, g.ID)) {
				res, err := db.Exec(`INSERT INTO product_options (group_id, name, price_cents, position) VALUES (?, ?, ?, ?)`, g.ID, o.Name, o.PriceCents, oi)
				if err != nil {
					continue
				}
				o.ID, _ = res.LastInsertId()
			}
			keepOpts = append(keepOpts, o.ID)
		}
		db.Exec(`DELETE FROM product_options WHERE group_id = ? AND id NOT IN (`+marks(len(keepOpts)-1)+`)`, keepOpts...)
	}
	db.Exec(`DELETE FROM option_groups WHERE product_id = ? AND id NOT IN (`+marks(len(keepGroups)-1)+`)`, keepGroups...)
}

func updated(res sql.Result, err error) bool {
	if err != nil {
		return false
	}
	n, _ := res.RowsAffected()
	return n > 0
}

// marks devolve "?,?,?" (n ≥ 1) ou "NULL" para listas vazias em NOT IN.
func marks(n int) string {
	if n == 0 {
		return "NULL"
	}
	return strings.TrimSuffix(strings.Repeat("?,", n), ",")
}

// chooseOptions confere as escolhas contra os grupos do produto e devolve o texto e o preço final do item.
func chooseOptions(groups []OptionGroup, ids []int64, base int64) (string, int64, error) {
	picked := map[int64]bool{}
	for _, id := range ids {
		picked[id] = true
	}
	var names []string
	var extra, real int64
	hasReal := false
	used := 0
	for _, g := range groups {
		n := 0
		for _, o := range g.Options {
			if !picked[o.ID] {
				continue
			}
			n++
			used++
			names = append(names, o.Name)
			price := o.PriceCents
			if g.SamePrice {
				price = g.PriceCents
			}
			if g.PriceMode == "real" {
				hasReal = true
				real = max(real, price)
			} else {
				extra += price
			}
		}
		if n < g.Min {
			if g.Min == 1 {
				return "", 0, fmt.Errorf("escolha %s", strings.ToLower(g.Name))
			}
			return "", 0, fmt.Errorf("escolha pelo menos %d em %s", g.Min, strings.ToLower(g.Name))
		}
		if g.Max > 0 && n > g.Max {
			return "", 0, fmt.Errorf("no máximo %d em %s", g.Max, strings.ToLower(g.Name))
		}
	}
	if used != len(picked) {
		return "", 0, fmt.Errorf("complemento indisponível; abra o produto de novo")
	}
	if hasReal {
		base = real
	}
	return strings.Join(names, ", "), base + extra, nil
}

// variants agrupa as vendas de cada produto pelas opções escolhidas ("Suco" → Laranja, Morango…).
// Só ficam produtos com alguma venda com complemento; a chave do mapa vem de keyCol.
func (s *Server) variants(keyCol, from, to string) map[string][]Bucket {
	rows, err := s.db.Query(`
		SELECT `+keyCol+`, i.options, SUM((i.quantity - i.canceled_qty) * i.unit_price_cents), SUM(i.quantity - i.canceled_qty)
		FROM order_items i JOIN orders o ON o.id = i.order_id
		WHERE o.status = 'closed' AND i.quantity > i.canceled_qty AND o.closed_at >= datetime(?, 'utc') AND o.closed_at < datetime(?, '+1 day', 'utc')
		GROUP BY 1, 2`, from, to)
	out := map[string][]Bucket{}
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var key string
		var b Bucket
		rows.Scan(&key, &b.Key, &b.TotalCents, &b.Count)
		if b.Key == "" {
			b.Key = "Sem complemento"
		}
		out[key] = append(out[key], b)
	}
	for k, list := range out {
		if len(list) == 1 && list[0].Key == "Sem complemento" {
			delete(out, k)
			continue
		}
		sort.Slice(out[k], func(a, b int) bool {
			x, y := out[k][a], out[k][b]
			return x.Count > y.Count || (x.Count == y.Count && x.TotalCents > y.TotalCents)
		})
	}
	return out
}
