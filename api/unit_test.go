package main

import (
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"testing"
	"time"
)

func TestCleanText(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name, in string
		max      int
		want     string
	}{
		{"mantém acentos", "  Pão de açúcar ", 80, "Pão de açúcar"},
		{"junta espaços", "a \t b\n\nc", 80, "a b c"},
		{"ESC vira espaço: não comanda a impressora", "sem\x1bcebola", 80, "sem cebola"},
		{"DLE e GS", "a\x10\x04b\x1dc", 80, "a b c"},
		{"caracteres invisíveis somem", "ab​cd‮", 80, "abcd"},
		{"UTF-8 inválido some", "a\xffb", 80, "ab"},
		{"corta por caractere, não por byte", "ééééé", 3, "ééé"},
		{"corte sem espaço no fim", "abc def", 4, "abc"},
		{"vazio", " \n\t ", 80, ""},
	}
	for _, c := range cases {
		if got := cleanText(c.in, c.max); got != c.want {
			t.Errorf("%s: cleanText(%q) = %q, esperado %q", c.name, c.in, got, c.want)
		}
	}
}

func TestValidCents(t *testing.T) {
	t.Parallel()
	for v, want := range map[int64]bool{-1: false, 0: true, maxCents: true, maxCents + 1: false} {
		eq(t, "validCents", validCents(v), want)
	}
}

func TestLocalHostAndPort(t *testing.T) {
	t.Parallel()
	for host, want := range map[string]bool{
		"192.168.1.50": true, "10.0.0.2": true, "172.16.3.4": true, "127.0.0.1": true, "169.254.1.1": true, "::1": true,
		"8.8.8.8": false, "1.1.1.1": false, "impressora": true, "cozinha.local": true, "bar.lan": true, "evil.com": false,
	} {
		if localHost(host) != want {
			t.Errorf("localHost(%q) deveria ser %v", host, want)
		}
	}
	for port, want := range map[string]bool{"1": true, "9100": true, "65535": true, "0": false, "65536": false, "abc": false, "": false} {
		if validPort(port) != want {
			t.Errorf("validPort(%q) deveria ser %v", port, want)
		}
	}
}

func TestLoginGuardEscalates(t *testing.T) {
	t.Parallel()
	g := newLoginGuard()
	for i := 0; i < freeFails-1; i++ {
		g.fail("user:a")
		eq(t, "ainda sem espera", g.wait("user:a"), time.Duration(0))
	}
	g.fail("user:a")
	first := g.wait("user:a")
	if first <= 0 || first > firstWait {
		t.Fatalf("primeira espera: %v", first)
	}
	g.fail("user:a")
	if second := g.wait("user:a"); second <= first {
		t.Fatalf("a espera deveria dobrar: %v depois de %v", second, first)
	}
	for i := 0; i < 30; i++ {
		g.fail("user:a")
	}
	if w := g.wait("user:a"); w > maxWait {
		t.Fatalf("espera acima do teto: %v", w)
	}
	g.ok("user:a")
	eq(t, "acertou: libera", g.wait("user:a"), time.Duration(0))
	eq(t, "outro usuário não é afetado", g.wait("user:b"), time.Duration(0))
}

func TestLoginGuardDeviceHasMoreRoom(t *testing.T) {
	t.Parallel()
	g := newLoginGuard()
	for i := 0; i < freeFailsIP-1; i++ {
		g.fail("ip:1.2.3.4")
	}
	eq(t, "aparelho ainda livre", g.wait("ip:1.2.3.4"), time.Duration(0))
	g.fail("ip:1.2.3.4")
	if g.wait("ip:1.2.3.4") <= 0 {
		t.Fatal("o aparelho deveria esperar depois de 20 erros")
	}
}

func TestChooseOptions(t *testing.T) {
	t.Parallel()
	sabor := OptionGroup{Name: "Sabor", Min: 1, Max: 1, PriceMode: "real", Options: []ProductOption{{ID: 1, Name: "Laranja", PriceCents: 800}, {ID: 2, Name: "Morango", PriceCents: 1200}}}
	extras := OptionGroup{Name: "Extras", Min: 0, Max: 2, PriceMode: "soma", Options: []ProductOption{{ID: 3, Name: "Leite", PriceCents: 200}, {ID: 4, Name: "Mel", PriceCents: 300}, {ID: 5, Name: "Gelo", PriceCents: 0}}}
	mesmo := OptionGroup{Name: "Molho", Max: 0, PriceMode: "soma", SamePrice: true, PriceCents: 150, Options: []ProductOption{{ID: 6, Name: "A", PriceCents: 999}, {ID: 7, Name: "B", PriceCents: 999}}}
	groups := []OptionGroup{sabor, extras, mesmo}

	cases := []struct {
		name string
		ids  []int64
		base int64
		text string
		unit int64
		err  string
	}{
		{"real substitui o preço base", []int64{2}, 500, "Morango", 1200, ""},
		{"soma adiciona", []int64{1, 3, 4}, 500, "Laranja, Leite, Mel", 1300, ""},
		{"mesmo valor ignora o preço da opção", []int64{1, 6, 7}, 500, "Laranja, A, B", 1100, ""},
		{"obrigatório faltando", []int64{3}, 500, "", 0, "escolha sabor"},
		{"acima do máximo", []int64{1, 3, 4, 5}, 500, "", 0, "no máximo 2"},
		{"opção de outro produto", []int64{1, 99}, 500, "", 0, "indisponível"},
		{"repetir o id conta uma vez", []int64{1, 1}, 500, "Laranja", 800, ""},
	}
	for _, c := range cases {
		text, unit, err := chooseOptions(groups, c.ids, c.base)
		if c.err != "" {
			if err == nil || !strings.Contains(err.Error(), c.err) {
				t.Errorf("%s: erro %v, esperado %q", c.name, err, c.err)
			}
			continue
		}
		if err != nil || text != c.text || unit != c.unit {
			t.Errorf("%s: (%q, %d, %v), esperado (%q, %d)", c.name, text, unit, err, c.text, c.unit)
		}
	}
	real2 := OptionGroup{Name: "Dois", Max: 0, PriceMode: "real", Options: []ProductOption{{ID: 1, Name: "x", PriceCents: 500}, {ID: 2, Name: "y", PriceCents: 900}}}
	_, unit, err := chooseOptions([]OptionGroup{real2}, []int64{1, 2}, 100)
	if err != nil || unit != 900 {
		t.Errorf("com duas escolhas 'real' vale a mais cara: %d, %v", unit, err)
	}
	_, unit, err = chooseOptions(nil, nil, 700)
	if err != nil || unit != 700 {
		t.Errorf("sem complementos fica o preço base: %d, %v", unit, err)
	}
	min2 := OptionGroup{Name: "Dois", Min: 2, Options: []ProductOption{{ID: 1, Name: "x"}, {ID: 2, Name: "y"}}}
	if _, _, err := chooseOptions([]OptionGroup{min2}, []int64{1}, 0); err == nil || !strings.Contains(err.Error(), "pelo menos 2") {
		t.Errorf("mínimo 2: %v", err)
	}
}

func TestValidateGroups(t *testing.T) {
	t.Parallel()
	opt := []ProductOption{{Name: "x"}}
	many := make([]ProductOption, 61)
	cases := []struct {
		name   string
		groups []OptionGroup
		want   string
	}{
		{"válido", []OptionGroup{{Name: "G", Options: opt, Max: 1}}, ""},
		{"sem nome", []OptionGroup{{Name: " ", Options: opt}}, "nome"},
		{"sem opção", []OptionGroup{{Name: "G"}}, "pelo menos uma opção"},
		{"opções só em branco", []OptionGroup{{Name: "G", Options: []ProductOption{{Name: "  "}}}}, "pelo menos uma opção"},
		{"mínimo maior que máximo", []OptionGroup{{Name: "G", Options: []ProductOption{{Name: "a"}, {Name: "b"}}, Min: 2, Max: 1}}, "não batem"},
		{"mínimo negativo", []OptionGroup{{Name: "G", Options: opt, Min: -1}}, "não batem"},
		{"pede mais que tem", []OptionGroup{{Name: "G", Options: opt, Min: 2}}, "mais escolhas"},
		{"preço negativo no grupo", []OptionGroup{{Name: "G", Options: opt, PriceCents: -1}}, "valor inválido"},
		{"preço negativo na opção", []OptionGroup{{Name: "G", Options: []ProductOption{{Name: "x", PriceCents: -5}}}}, "valor inválido"},
		{"opções demais", []OptionGroup{{Name: "G", Options: many}}, "60 opções"},
		{"grupos demais", make([]OptionGroup, 11), "10 grupos"},
	}
	for _, c := range cases {
		got := validateGroups(c.groups)
		if (c.want == "") != (got == "") || !strings.Contains(got, c.want) {
			t.Errorf("%s: %q, esperado %q", c.name, got, c.want)
		}
	}
	g := []OptionGroup{{Name: "G", Options: opt, PriceMode: "invenção"}}
	validateGroups(g)
	eq(t, "modo desconhecido vira soma", g[0].PriceMode, "soma")
}

func TestCheckLayout(t *testing.T) {
	t.Parallel()
	itens := layoutBlock{Type: "itens"}
	for name, c := range map[string]struct {
		blocks []layoutBlock
		want   string
	}{
		"mínimo":           {[]layoutBlock{itens}, ""},
		"sem itens":        {[]layoutBlock{{Type: "mesa"}}, "precisa ter os itens"},
		"desconhecido":     {[]layoutBlock{itens, {Type: "foguete"}}, "desconhecido"},
		"mesa repetida":    {[]layoutBlock{itens, {Type: "mesa"}, {Type: "mesa"}}, ""},
		"itens repetidos":  {[]layoutBlock{itens, {Type: "linha"}, itens}, ""},
		"linhas à vontade": {[]layoutBlock{itens, {Type: "linha"}, {Type: "linha"}, {Type: "texto"}, {Type: "texto"}}, ""},
		"blocos demais":    {append(make([]layoutBlock, maxLayoutBlocks), itens), "demais"},
	} {
		got := checkLayout(c.blocks)
		if (c.want == "") != (got == "") || !strings.Contains(got, c.want) {
			t.Errorf("%s: %q, esperado %q", name, got, c.want)
		}
	}
	b := []layoutBlock{itens, {Type: "texto", Size: 9, Font: 9, Align: 9, Text: "a\x1bb"}, {Type: "mesa", Size: -3, Center: true}}
	if msg := checkLayout(b); msg != "" {
		t.Fatal(msg)
	}
	eq(t, "tamanho limitado", b[1].Size, 3)
	eq(t, "fonte limitada", b[1].Font, 1)
	eq(t, "alinhamento limitado", b[1].Align, 2)
	eq(t, "texto sem comando", b[1].Text, "a b")
	eq(t, "tamanho negativo", b[2].Size, 0)
	eq(t, "formato antigo centralizado", b[2].Align, 1)
}

func TestEmployeeValidate(t *testing.T) {
	t.Parallel()
	ok := func(mod func(*employeeInput)) *employeeInput {
		e := &employeeInput{Name: "Ana", Username: "ana", Password: "abc", Role: "garcom"}
		mod(e)
		return e
	}
	for name, c := range map[string]struct {
		in       *employeeInput
		creating bool
		want     string
	}{
		"válido":             {ok(func(e *employeeInput) {}), true, ""},
		"sem nome":           {ok(func(e *employeeInput) { e.Name = " " }), true, "nome"},
		"sem usuário":        {ok(func(e *employeeInput) { e.Username = "" }), true, "usuário"},
		"usuário com espaço": {ok(func(e *employeeInput) { e.Username = "a b" }), true, "sem acento"},
		"usuário acentuado":  {ok(func(e *employeeInput) { e.Username = "joão" }), true, "sem acento"},
		"função inválida":    {ok(func(e *employeeInput) { e.Role = "dono" }), true, "função"},
		"senha curta":        {ok(func(e *employeeInput) { e.Password = "ab" }), true, "3 caracteres"},
		"senha longa":        {ok(func(e *employeeInput) { e.Password = strings.Repeat("x", 73) }), true, "longa"},
		"edição sem senha":   {ok(func(e *employeeInput) { e.Password = "" }), false, ""},
		"edição senha curta": {ok(func(e *employeeInput) { e.Password = "a" }), false, "3 caracteres"},
	} {
		got := c.in.validate(c.creating)
		if (c.want == "") != (got == "") || !strings.Contains(got, c.want) {
			t.Errorf("%s: %q, esperado %q", name, got, c.want)
		}
	}
	e := ok(func(e *employeeInput) { e.Username = "  ANA " })
	e.validate(true)
	eq(t, "usuário em minúsculas", e.Username, "ana")
}

func TestPerms(t *testing.T) {
	t.Parallel()
	eq(t, "ordem e filtro", permsText([]string{"conta", "inventada", "lancar"}), "lancar,conta")
	u := User{Role: "garcom"}
	u.withPerms("lancar,inventada")
	eq(t, "garçom só com o que é válido", strings.Join(u.Perms, ","), "lancar")
	eq(t, "garçom sem conta", u.can("conta"), false)
	c := User{Role: "caixa"}
	c.withPerms("")
	eq(t, "caixa pode tudo", c.can("cancelar"), true)
	k := User{Role: "cozinha"}
	k.withPerms("lancar")
	eq(t, "produção não lança", k.can("lancar"), false)
}

func TestRedact(t *testing.T) {
	t.Parallel()
	build := func() *Order {
		v := int64(100)
		return &Order{TotalCents: &v, SubtotalCents: &v, TipCents: &v, PaidCents: &v, Payments: []Payment{{}}, Advances: []Advance{{}}, Items: []OrderItem{{UnitPriceCents: &v}}}
	}
	if o := redact(build(), User{Role: "caixa"}); o.TotalCents == nil || o.Items[0].UnitPriceCents == nil {
		t.Error("caixa vê valores")
	}
	o := redact(build(), User{Role: "garcom"})
	if o.TotalCents != nil || o.SubtotalCents != nil || o.TipCents != nil || o.PaidCents != nil || o.Payments != nil || o.Advances != nil || o.Items[0].UnitPriceCents != nil {
		t.Errorf("garçom não vê valores: %+v", o)
	}
	o = redact(build(), User{Role: "garcom", Perms: []string{"ver_total"}})
	if o.TotalCents == nil || o.Items[0].UnitPriceCents != nil || o.Payments != nil {
		t.Errorf("com ver_total só o total: %+v", o)
	}
	if redact(nil, User{Role: "garcom"}) != nil {
		t.Error("comanda nula")
	}
}

func TestMoneyAndText(t *testing.T) {
	t.Parallel()
	eq(t, "brl", brl(123456), "R$ 1.234,56")
	eq(t, "brl pequeno", brl(5), "R$ 0,05")
	eq(t, "brl zero", brl(0), "R$ 0,00")
	eq(t, "plural 1", plural(1, "a mesa", "as mesas"), "a mesa")
	eq(t, "marks", marks(3), "?,?,?")
	eq(t, "marks vazio", marks(0), "NULL")
	eq(t, "espera segundos", waitText(29*time.Second), "30 s")
	eq(t, "espera minutos", waitText(90*time.Second), "2 min")
	eq(t, "porta padrão", printerAddr("192.168.1.5"), "192.168.1.5:9100")
	eq(t, "porta informada", printerAddr("192.168.1.5:9000"), "192.168.1.5:9000")
}

func TestPrinterValidate(t *testing.T) {
	t.Parallel()
	for name, c := range map[string]struct {
		p    Printer
		want string
	}{
		"válida":                  {Printer{Name: "Bar", Address: "192.168.1.5:9100"}, ""},
		"sem nome":                {Printer{Address: "192.168.1.5:9100"}, "nome"},
		"sem porta":               {Printer{Name: "Bar", Address: "192.168.1.5"}, "porta"},
		"porta ruim":              {Printer{Name: "Bar", Address: "192.168.1.5:99999"}, "porta inválida"},
		"fora da rede":            {Printer{Name: "Bar", Address: "8.8.8.8:9100"}, "rede local"},
		"site":                    {Printer{Name: "Bar", Address: "evil.com:9100"}, "rede local"},
		"papel":                   {Printer{Name: "Bar", Address: "192.168.1.5:9100", Paper: 70}, "papel"},
		"personalizado sem itens": {Printer{Name: "Bar", Address: "192.168.1.5:9100", Style: "personalizado"}, "itens"},
	} {
		p := c.p
		got := p.validate()
		if (c.want == "") != (got == "") || !strings.Contains(got, c.want) {
			t.Errorf("%s: %q, esperado %q", name, got, c.want)
		}
	}
	p := Printer{Name: "Bar", Address: "192.168.1.5:9100", Style: "invenção"}
	p.validate()
	eq(t, "estilo desconhecido", p.Style, "destaque")
	eq(t, "papel padrão", p.Paper, 80)
}

func TestCustomTicketCommands(t *testing.T) {
	t.Parallel()
	p := Printer{Paper: 80, Layout: []layoutBlock{
		{Type: "mesa", Size: 2, Bold: true, Align: 1},
		{Type: "texto", Text: "Promoção", Font: 1, Under: true, Align: 2},
		{Type: "itens"},
	}}
	out := string(customTicket(p, "Bar", 7, 1, "Ana", []ticketItem{{Quantity: 2, Name: "Chopp"}}))
	for name, cmd := range map[string]string{"fonte pequena": "\x1bM\x01", "sublinhado": "\x1b-\x01", "alinhado à direita": "\x1ba\x02", "centro": "\x1ba\x01"} {
		if !strings.Contains(out, cmd) {
			t.Errorf("%s: comando %q ausente", name, cmd)
		}
	}
	if !strings.Contains(strings.ToUpper(out), "CHOPP") {
		t.Errorf("itens ausentes: %q", out)
	}
	if !strings.Contains(out, "\x1dV") {
		t.Errorf("o cupom precisa do corte de papel: %q", out)
	}
}

func TestServerErrForeignKeyIsConflict(t *testing.T) {
	rec := httptest.NewRecorder()
	serverErr(rec, errors.New("constraint failed: FOREIGN KEY constraint failed (787)"))
	eq(t, "status", rec.Code, http.StatusConflict)
	rec = httptest.NewRecorder()
	serverErr(rec, errors.New("disco cheio"))
	eq(t, "outros erros seguem 500", rec.Code, http.StatusInternalServerError)
}

func ptr(s string) *string { return &s }

func TestLayoutLabelsAndShow(t *testing.T) {
	t.Parallel()
	d := ticketData{area: "Cozinha", table: 7, orderID: 12, waiter: "Ana", at: time.Date(2026, 11, 4, 9, 5, 0, 0, time.Local)}
	for name, c := range map[string]struct {
		b    layoutBlock
		want string
	}{
		"mesa padrão":          {layoutBlock{Type: "mesa"}, "MESA 07"},
		"mesa só o número":     {layoutBlock{Type: "mesa", Label: ptr("")}, "07"},
		"mesa sem zero":        {layoutBlock{Type: "mesa", Label: ptr(""), Show: 1}, "7"},
		"mesa com outro texto": {layoutBlock{Type: "mesa", Label: ptr("Comanda")}, "Comanda 07"},
		"mesa com nº":          {layoutBlock{Type: "mesa", Label: ptr("Mesa nº")}, "Mesa nº07"},
		"sequência padrão":     {layoutBlock{Type: "sequencia"}, "Sequência #12"},
		"sequência só número":  {layoutBlock{Type: "sequencia", Label: ptr("")}, "12"},
		"garçom com texto":     {layoutBlock{Type: "garcom", Label: ptr("Garçom:")}, "Garçom: Ana"},
		"área padrão":          {layoutBlock{Type: "area"}, "COZINHA"},
		"data e hora (padrão)": {layoutBlock{Type: "data"}, "04/11/2026  09:05"},
		"só a hora":            {layoutBlock{Type: "data", Show: 1}, "09:05"},
		"só a data":            {layoutBlock{Type: "data", Show: 2, Label: ptr("Dia")}, "Dia 04/11/2026"},
	} {
		eq(t, name, blockText(c.b, d), c.want)
	}
}

func TestCheckLayoutJoin(t *testing.T) {
	t.Parallel()
	b := []layoutBlock{
		{Type: "mesa", Join: true},      // primeiro: não tem ao lado de quem ficar
		{Type: "data", Join: true},      // ao lado da mesa
		{Type: "garcom", Join: true},    // terceiro na linha
		{Type: "sequencia", Join: true}, // quarto: passa para a linha de baixo
		{Type: "linha"},
		{Type: "texto", Join: true}, // depois de linha: não junta
		{Type: "itens", Join: true}, // itens nunca dividem a linha
		{Type: "texto", Label: ptr("  a\x1bb  ")},
	}
	if msg := checkLayout(b); msg != "" {
		t.Fatal(msg)
	}
	got := []bool{}
	for _, x := range b {
		got = append(got, x.Join)
	}
	want := []bool{false, true, true, false, false, false, false, false}
	for i := range want {
		eq(t, fmt.Sprintf("join do bloco %d (%s)", i, b[i].Type), got[i], want[i])
	}
	eq(t, "texto antes limpo", *b[7].Label, "a b")
}

// Linha dividida: a mesa à esquerda e a hora encostada na borda direita, na mesma linha.
func TestCustomTicketSplitLine(t *testing.T) {
	t.Parallel()
	p := Printer{Paper: 80, Layout: []layoutBlock{
		{Type: "mesa", Label: ptr("Mesa")},
		{Type: "data", Show: 1, Join: true},
		{Type: "itens"},
	}}
	out := string(customTicket(p, "Bar", 7, 1, "Ana", []ticketItem{{Quantity: 1, Name: "Chopp"}}))
	hour := time.Now().Format("15:04")
	var row string
	for _, l := range strings.Split(out, "\n") {
		if strings.Contains(l, "Mesa 07") {
			row = l
		}
	}
	if !strings.Contains(row, hour) {
		t.Fatalf("mesa e hora na mesma linha: %q", row)
	}
	visible := regexp.MustCompile(`\x1b[M\-Ea].|\x1d[!B].|\x1b@|\x1bt.`).ReplaceAllString(row, "")
	eq(t, "ocupa a linha inteira", len([]rune(visible)), 48)
	if !strings.HasPrefix(visible, "Mesa 07") || !strings.HasSuffix(visible, hour) {
		t.Fatalf("esquerda e direita: %q", visible)
	}

	// Três na linha com letra grande: corta o que não cabe, sem passar da borda.
	p.Layout = []layoutBlock{
		{Type: "mesa", Size: 2},
		{Type: "texto", Text: "UM TEXTO BEM COMPRIDO QUE NÃO CABE", Join: true},
		{Type: "garcom", Size: 2, Join: true},
		{Type: "itens"},
	}
	out = string(customTicket(p, "Bar", 7, 1, "Ana", []ticketItem{{Quantity: 1, Name: "Chopp"}}))
	for _, l := range strings.Split(out, "\n") {
		if strings.Contains(l, "MESA") {
			v := regexp.MustCompile(`\x1b[M\-Ea].|\x1d[!B].|\x1b@|\x1bt.`).ReplaceAllString(l, "")
			cols := 0
			for _, part := range []string{"MESA 07", "Ana"} {
				cols += len([]rune(part)) * 2 // tamanho 2: letra dupla
				v = strings.Replace(v, part, "", 1)
			}
			cols += len([]rune(v))
			if cols > 48 {
				t.Fatalf("passou da borda: %d colunas em %q", cols, l)
			}
		}
	}
}

func TestCustomItemsOptions(t *testing.T) {
	t.Parallel()
	items := []ticketItem{{Quantity: 2, Name: "Hambúrguer", Options: "Bacon", Notes: "sem cebola", Description: "180g e fritas"}}
	run := func(b layoutBlock) string {
		return string(customTicket(Printer{Paper: 80, Layout: []layoutBlock{b}}, "Bar", 7, 1, "Ana", items))
	}
	def := run(layoutBlock{Type: "itens"})
	for _, want := range []string{"2 HAMBÚRGUER", "> BACON", "OBS: SEM CEBOLA", strings.Repeat("-", 48)} {
		if !strings.Contains(def, encode(want)) {
			t.Errorf("padrão sem %q", want)
		}
	}
	if strings.Contains(def, encode("180g")) {
		t.Error("descrição só quando pedir")
	}
	custom := run(layoutBlock{Type: "itens", Qty: 1, Lower: true, NoOptions: true, Desc: true, NoSep: true, NotesLabel: ptr("Atenção:")})
	for _, want := range []string{"2x Hambúrguer", "180g e fritas", "Atenção: sem cebola"} {
		if !strings.Contains(custom, encode(want)) {
			t.Errorf("personalizado sem %q", want)
		}
	}
	for _, not := range []string{"Bacon", "BACON", strings.Repeat("-", 48)} {
		if strings.Contains(custom, encode(not)) {
			t.Errorf("personalizado não devia ter %q", not)
		}
	}
	eq(t, "nome antes", strings.Contains(run(layoutBlock{Type: "itens", Qty: 2}), encode("HAMBÚRGUER x2")), true)
	eq(t, "sem observação", strings.Contains(run(layoutBlock{Type: "itens", NoNotes: true}), encode("CEBOLA")), false)
}

// encode: o texto como sai na impressora (página de código 850).
func encode(s string) string {
	t := newTicket(80)
	t.buf.Reset()
	t.text(s)
	return t.buf.String()
}
