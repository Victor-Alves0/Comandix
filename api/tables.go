package main

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"strconv"
)

// validLaunchKey: o código de envio que os aparelhos geram (32 caracteres); aceita de 16 a 64.
var validLaunchKey = regexp.MustCompile(`^[A-Za-z0-9_-]{16,64}$`)

// ---- Salão ----

const maxTables = 9999

type Settings struct {
	TableCount     int  `json:"table_count"`
	ServicePercent int  `json:"service_percent"` // taxa de serviço sugerida no fechamento (0 desliga)
	IdleMinutes    int  `json:"idle_minutes"`    // mesa sem pedido novo há esse tempo fica "Ociosa"
	ServiceAuto    bool `json:"service_auto"`    // a taxa já vem marcada ao receber a conta
	AdvanceReceipt bool `json:"advance_receipt"` // imprime comprovante ao receber adiantamento
	RequireCash    bool `json:"require_cash"`    // mesa e pedido só com o caixa aberto
	TransferTicket bool `json:"transfer_ticket"` // imprime aviso de transferência nas impressoras dos itens
	SkipDelivery   bool `json:"skip_delivery"`   // garçom não marca entrega: pronto já conta como entregue
	DrawerControl  bool `json:"drawer_control"`  // troco de cartão/Pix e sangria só até o que a gaveta tem
}

func (s *Server) settings() Settings {
	return Settings{TableCount: s.tableCount(), ServicePercent: s.settingInt("service_percent", 10), IdleMinutes: s.settingInt("idle_minutes", 40),
		ServiceAuto: s.settingInt("service_auto", 0) == 1, AdvanceReceipt: s.settingInt("advance_receipt", 0) == 1, RequireCash: s.settingInt("require_cash", 1) == 1,
		TransferTicket: s.settingInt("transfer_ticket", 0) == 1, SkipDelivery: s.settingInt("skip_delivery", 0) == 1,
		DrawerControl: s.drawerControl()}
}

// drawerControl: ligado (padrão), a gaveta nunca fica negativa. Desligado, para quem abre o caixa com
// R$ 0 e não confere a gaveta: troco e sangria saem sem limite.
func (s *Server) drawerControl() bool { return s.settingInt("drawer_control", 1) == 1 }

func (s *Server) getSettings(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.settings())
}

func (s *Server) updateSettings(w http.ResponseWriter, r *http.Request) {
	var in Settings
	if !readJSON(w, r, &in) {
		return
	}
	if in.ServicePercent < 0 || in.ServicePercent > 30 || in.IdleMinutes < 5 || in.IdleMinutes > 600 {
		writeErr(w, http.StatusBadRequest, "taxa de serviço vai de 0 a 30% e o tempo de mesa ociosa de 5 a 600 minutos")
		return
	}
	if in.TableCount < 1 || in.TableCount > maxTables {
		writeErr(w, http.StatusBadRequest, "a quantidade de mesas vai de 1 a 9999")
		return
	}
	var highest int
	s.db.QueryRow(`SELECT COALESCE(MAX(table_number), 0) FROM orders WHERE status = 'open'`).Scan(&highest)
	if in.TableCount < highest {
		writeErr(w, http.StatusConflict, "a mesa "+strconv.Itoa(highest)+" está aberta; feche-a antes de reduzir o salão")
		return
	}
	for key, v := range map[string]int{"table_count": in.TableCount, "service_percent": in.ServicePercent, "idle_minutes": in.IdleMinutes,
		"service_auto": b2i(in.ServiceAuto), "advance_receipt": b2i(in.AdvanceReceipt), "require_cash": b2i(in.RequireCash), "transfer_ticket": b2i(in.TransferTicket), "skip_delivery": b2i(in.SkipDelivery), "drawer_control": b2i(in.DrawerControl)} {
		if err := s.setSetting(key, v); err != nil {
			serverErr(w, err)
			return
		}
	}
	if in.SkipDelivery { // ao ligar, o que ficou esperando a marcação não pode ficar pendurado
		s.db.Exec(`UPDATE order_items SET status = 'entregue', delivered_at = CURRENT_TIMESTAMP
			WHERE status = 'pronto' AND order_id IN (SELECT id FROM orders WHERE status = 'open')`)
	}
	writeJSON(w, http.StatusOK, s.settings())
}

// ---- Mesas ----

// OpenTable resume uma mesa em atendimento; mesas livres não aparecem, só a contagem total.
type OpenTable struct {
	Number          int     `json:"number"`
	OrderID         int64   `json:"order_id"`
	WaiterID        int64   `json:"waiter_id"`
	WaiterName      string  `json:"waiter_name"`
	OpenedAt        string  `json:"opened_at"`
	BillRequestedAt *string `json:"bill_requested_at"`
	LastItemAt      string  `json:"last_item_at"`
	TotalCents      *int64  `json:"total_cents,omitempty"` // só para gerente e caixa
	ItemCount       int     `json:"item_count"`
	ReadyCount      int     `json:"ready_count"`
}

func (s *Server) listTables(w http.ResponseWriter, r *http.Request) {
	rows, err := s.rdb.Query(`
		SELECT o.table_number, o.id, o.waiter_id, e.name, o.opened_at, o.bill_requested_at,
		       COALESCE(SUM((i.quantity - i.canceled_qty) * i.unit_price_cents), 0),
		       COALESCE(SUM(i.quantity - i.canceled_qty), 0),
		       COUNT(CASE WHEN i.status = 'pronto' THEN 1 END),
		       COALESCE(MAX(i.created_at), o.opened_at)
		FROM orders o
		JOIN employees e ON e.id = o.waiter_id
		LEFT JOIN order_items i ON i.order_id = o.id
		WHERE o.status = 'open'
		GROUP BY o.id ORDER BY o.table_number`)
	if err != nil {
		serverErr(w, err)
		return
	}
	defer rows.Close()
	open := []OpenTable{}
	showMoney := financial(userFrom(r))
	for rows.Next() {
		var t OpenTable
		var total int64
		rows.Scan(&t.Number, &t.OrderID, &t.WaiterID, &t.WaiterName, &t.OpenedAt, &t.BillRequestedAt, &total, &t.ItemCount, &t.ReadyCount, &t.LastItemAt)
		if showMoney {
			t.TotalCents = &total
		}
		open = append(open, t)
	}
	writeJSON(w, http.StatusOK, map[string]any{"count": s.tableCount(), "idle_minutes": s.settingInt("idle_minutes", 40), "open": open})
}

func (s *Server) tableNumber(w http.ResponseWriter, r *http.Request) (int, bool) {
	n, err := strconv.Atoi(r.PathValue("number"))
	if err != nil || n < 1 || n > s.tableCount() {
		writeErr(w, http.StatusNotFound, "mesa não existe neste salão")
		return 0, false
	}
	return n, true
}

// getTable devolve a mesa com a comanda aberta, se houver.
func (s *Server) getTable(w http.ResponseWriter, r *http.Request) {
	n, ok := s.tableNumber(w, r)
	if !ok {
		return
	}
	resp := map[string]any{"number": n, "order": nil}
	var id int64
	if err := s.rdb.QueryRow(`SELECT id FROM orders WHERE table_number = ? AND status = 'open'`, n).Scan(&id); err == nil {
		o, err := s.loadOrder(id)
		if err != nil {
			serverErr(w, err)
			return
		}
		resp["order"] = redact(o, userFrom(r))
	}
	writeJSON(w, http.StatusOK, resp)
}

// ---- Comandas ----

type OrderItem struct {
	ID              int64   `json:"id"`
	ProductID       int64   `json:"product_id"`
	ProductName     string  `json:"product_name"`
	Options         string  `json:"options"`      // complementos escolhidos ("Morango, Leite condensado")
	Quantity        int     `json:"quantity"`     // quantidade lançada
	CanceledQty     int     `json:"canceled_qty"` // quanto disso foi cancelado
	UnitPriceCents  *int64  `json:"unit_price_cents,omitempty"`
	Notes           string  `json:"notes"`
	Status          string  `json:"status"`
	CreatedBy       string  `json:"created_by"`
	CreatedAt       string  `json:"created_at"`
	CancelReason    string  `json:"cancel_reason,omitempty"`
	CanceledBy      *string `json:"canceled_by,omitempty"`
	CanceledAt      *string `json:"canceled_at,omitempty"`
	Launch          int64   `json:"launch"`                     // itens enviados juntos (mesmo cupom) têm o mesmo número
	TransferredFrom int     `json:"transferred_from,omitempty"` // mesa de onde o item veio
	Tracked         bool    `json:"tracked"`                    // passa por local de produção: só esses têm estados
}

type Payment struct {
	MethodID    *int64 `json:"method_id"`
	MethodName  string `json:"method_name"`
	AmountCents int64  `json:"amount_cents"`
	Advance     bool   `json:"advance,omitempty"`
}

type Order struct {
	ID              int64       `json:"id"`
	TableNumber     int         `json:"table_number"`
	WaiterName      string      `json:"waiter_name"`
	Status          string      `json:"status"`
	OpenedAt        string      `json:"opened_at"`
	ClosedAt        *string     `json:"closed_at"`
	ClosedBy        *string     `json:"closed_by,omitempty"`
	Payment         *string     `json:"payment_method"`
	BillRequestedAt *string     `json:"bill_requested_at"`
	SubtotalCents   *int64      `json:"subtotal_cents,omitempty"`
	DiscountCents   *int64      `json:"discount_cents,omitempty"`
	ServiceCents    *int64      `json:"service_cents,omitempty"`
	TipCents        *int64      `json:"tip_cents,omitempty"` // gorjeta anotada no fechamento, fora do total
	TotalCents      *int64      `json:"total_cents,omitempty"`
	Payments        []Payment   `json:"payments,omitempty"`
	PaidCents       *int64      `json:"paid_cents,omitempty"` // pago até agora (adiantamentos, na mesa aberta)
	Advances        []Advance   `json:"advances,omitempty"`
	Transfers       []Transfer  `json:"transfers,omitempty"`
	Items           []OrderItem `json:"items"`
}

// redact tira os valores da comanda para quem não lida com dinheiro (garçom e cozinha).
func redact(o *Order, u User) *Order {
	if o == nil || financial(u) {
		return o
	}
	if !u.can("ver_total") {
		o.TotalCents, o.SubtotalCents, o.DiscountCents, o.ServiceCents = nil, nil, nil, nil
	}
	o.TipCents, o.Payments, o.PaidCents, o.Advances = nil, nil, nil, nil
	for i := range o.Items {
		o.Items[i].UnitPriceCents = nil
	}
	return o
}

// sendOrder recarrega a comanda e responde já com os valores filtrados pela função de quem pediu.
func (s *Server) sendOrder(w http.ResponseWriter, r *http.Request, status int, id int64) {
	o, err := s.loadOrder(id)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, status, redact(o, userFrom(r)))
}

// cashClosed diz se o caixa fechado trava o salão e a produção (Gestão → Geral pode desligar a regra).
func (s *Server) cashClosed() bool {
	if s.settingInt("require_cash", 1) != 1 {
		return false
	}
	_, err := s.openSession()
	return err != nil
}

// cashAllowsOrders barra o movimento das mesas com o caixa fechado.
func (s *Server) cashAllowsOrders(w http.ResponseWriter) bool {
	if s.cashClosed() {
		writeErr(w, http.StatusConflict, "o caixa está fechado: abra o caixa para abrir mesas e lançar pedidos")
		return false
	}
	return true
}

// cashState é a consulta leve que todos os perfis usam para mostrar "Caixa fechado".
func (s *Server) cashState(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]bool{"closed": s.cashClosed()})
}

func (s *Server) loadOrder(id int64) (*Order, error) {
	var subtotal, discount, service, tip int64
	o := &Order{Items: []OrderItem{}, SubtotalCents: &subtotal, DiscountCents: &discount, ServiceCents: &service, TipCents: &tip}
	err := s.rdb.QueryRow(`
		SELECT o.id, o.table_number, e.name, o.status, o.opened_at, o.closed_at, c.name, o.payment_method,
		       o.bill_requested_at, o.discount_cents, o.service_cents, o.tip_cents
		FROM orders o JOIN employees e ON e.id = o.waiter_id LEFT JOIN employees c ON c.id = o.closed_by
		WHERE o.id = ?`, id).Scan(&o.ID, &o.TableNumber, &o.WaiterName, &o.Status, &o.OpenedAt, &o.ClosedAt, &o.ClosedBy,
		&o.Payment, &o.BillRequestedAt, &discount, &service, &tip)
	if err != nil {
		return nil, err
	}
	rows, err := s.rdb.Query(`
		SELECT i.id, i.product_id, i.product_name, i.options, i.quantity, i.canceled_qty, i.unit_price_cents, i.notes, i.status,
		       e.name, i.created_at, i.cancel_reason, c.name, i.canceled_at, i.launch, i.transferred_from, i.id IN (SELECT item_id FROM item_areas)
		FROM order_items i JOIN employees e ON e.id = i.created_by LEFT JOIN employees c ON c.id = i.canceled_by
		WHERE i.order_id = ? ORDER BY i.id`, id)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var it OrderItem
		var price int64
		rows.Scan(&it.ID, &it.ProductID, &it.ProductName, &it.Options, &it.Quantity, &it.CanceledQty, &price, &it.Notes, &it.Status,
			&it.CreatedBy, &it.CreatedAt, &it.CancelReason, &it.CanceledBy, &it.CanceledAt, &it.Launch, &it.TransferredFrom, &it.Tracked)
		it.UnitPriceCents = &price
		subtotal += int64(it.Quantity-it.CanceledQty) * price
		o.Items = append(o.Items, it)
	}
	rows.Close()
	total := subtotal - discount + service
	o.TotalCents = &total

	pays, err := s.rdb.Query(`SELECT method_id, method_name, amount_cents, advance FROM order_payments WHERE order_id = ? AND canceled_at IS NULL ORDER BY id`, id)
	if err != nil {
		return nil, err
	}
	var paid int64
	for pays.Next() {
		var p Payment
		pays.Scan(&p.MethodID, &p.MethodName, &p.AmountCents, &p.Advance)
		paid += p.AmountCents
		o.Payments = append(o.Payments, p)
	}
	pays.Close()
	o.PaidCents = &paid
	if o.Advances, err = s.loadAdvances(id); err != nil {
		return nil, err
	}
	if o.Transfers, err = s.queryTransfers(`WHERE t.from_order = ? OR t.to_order = ? ORDER BY t.id`, id, id); err != nil {
		return nil, err
	}
	return o, nil
}

func (s *Server) getOrder(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	o, err := s.loadOrder(id)
	if errors.Is(err, sql.ErrNoRows) {
		writeErr(w, http.StatusNotFound, "conta não encontrada")
		return
	} else if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, redact(o, userFrom(r)))
}

// addItems lança vários itens de uma vez — o garçom monta o pedido no celular e envia junto.
func (s *Server) addItems(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if ok {
		s.launch(w, r, id, 0)
	}
}

// addItemsToTable é o primeiro pedido da mesa: a mesa só fica aberta quando ele é lançado.
// Se outro garçom abriu a mesma mesa nesse meio-tempo, os itens entram na comanda dele.
func (s *Server) addItemsToTable(w http.ResponseWriter, r *http.Request) {
	if n, ok := s.tableNumber(w, r); ok {
		s.launch(w, r, 0, n)
	}
}

// launch grava os itens na comanda id ou, com table, na comanda aberta da mesa (cria se não houver).
// Comanda e itens entram na mesma transação: falhou, a mesa continua livre.
func (s *Server) launch(w http.ResponseWriter, r *http.Request, id int64, table int) {
	var in struct {
		Key   string `json:"key"` // código do envio, criado no aparelho: repetir o envio não lança de novo
		Items []struct {
			ProductID int64   `json:"product_id"`
			Quantity  int     `json:"quantity"`
			Notes     string  `json:"notes"`
			OptionIDs []int64 `json:"option_ids"`
		} `json:"items"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	if in.Key != "" && !validLaunchKey.MatchString(in.Key) {
		writeErr(w, http.StatusBadRequest, "código de envio inválido")
		return
	}
	cashClosed := s.cashClosed() // antes da transação: com uma conexão só, consulta fora dela trava
	if len(in.Items) == 0 {
		writeErr(w, http.StatusBadRequest, "pedido vazio")
		return
	}
	if len(in.Items) > 200 {
		writeErr(w, http.StatusBadRequest, "pedido grande demais; envie em partes")
		return
	}

	tx, err := s.db.Begin()
	if err != nil {
		serverErr(w, err)
		return
	}
	defer tx.Rollback()

	// A repetição vem antes de tudo: o pedido já entrou e o aparelho só precisa saber disso,
	// mesmo que o caixa tenha fechado nesse meio-tempo.
	fingerprint := ""
	if in.Key != "" {
		where := table
		if where == 0 {
			tx.QueryRow(`SELECT table_number FROM orders WHERE id = ?`, id).Scan(&where)
		}
		data, _ := json.Marshal(in.Items)
		sum := sha256.Sum256(append(strconv.AppendInt(nil, int64(where), 10), data...))
		fingerprint = hex.EncodeToString(sum[:])
		var saved string
		var firstItem int64
		err := tx.QueryRow(`SELECT fingerprint, first_item FROM launch_keys WHERE key = ?`, in.Key).Scan(&saved, &firstItem)
		switch {
		case err == nil && saved != fingerprint:
			// Código igual com outro conteúdo: nunca é tratado como repetição, nem soma na mesa de ninguém.
			writeErr(w, http.StatusUnprocessableEntity, "o envio anterior já entrou na mesa: confira antes de enviar de novo")
			return
		case err == nil:
			var orderID int64
			if tx.QueryRow(`SELECT order_id FROM order_items WHERE id = ?`, firstItem).Scan(&orderID) != nil {
				serverErr(w, errors.New("envio repetido sem o item original"))
				return
			}
			tx.Rollback()
			o, err := s.loadOrder(orderID)
			if err != nil {
				serverErr(w, err)
				return
			}
			writeJSON(w, http.StatusCreated, map[string]any{"order": redact(o, userFrom(r)), "prints": nil, "replayed": true})
			return
		case !errors.Is(err, sql.ErrNoRows):
			serverErr(w, err)
			return
		}
	}
	if cashClosed {
		writeErr(w, http.StatusConflict, "o caixa está fechado: abra o caixa para abrir mesas e lançar pedidos")
		return
	}

	if table > 0 {
		err := tx.QueryRow(`SELECT id FROM orders WHERE table_number = ? AND status = 'open'`, table).Scan(&id)
		if errors.Is(err, sql.ErrNoRows) {
			res, e := tx.Exec(`INSERT INTO orders (table_number, waiter_id) VALUES (?, ?)`, table, userFrom(r).ID)
			if e != nil {
				serverErr(w, e)
				return
			}
			id, _ = res.LastInsertId()
		} else if err != nil {
			serverErr(w, err)
			return
		}
	}
	var status string
	if err := tx.QueryRow(`SELECT status FROM orders WHERE id = ?`, id).Scan(&status); err != nil || status != "open" {
		writeErr(w, http.StatusConflict, "a conta não está aberta")
		return
	}
	var itemIDs []int64
	for _, it := range in.Items {
		if it.Quantity <= 0 || it.Quantity > 999 || len(it.OptionIDs) > 100 {
			writeErr(w, http.StatusBadRequest, "quantidade inválida")
			return
		}
		var name string
		var price int64
		err := tx.QueryRow(`SELECT name, price_cents FROM products WHERE id = ? AND active = 1`, it.ProductID).Scan(&name, &price)
		if err != nil {
			writeErr(w, http.StatusBadRequest, "produto indisponível")
			return
		}
		groups, err := loadGroups(tx, it.ProductID)
		if err != nil {
			serverErr(w, err)
			return
		}
		options, unit, err := chooseOptions(groups[it.ProductID], it.OptionIDs, price)
		if err != nil {
			writeErr(w, http.StatusBadRequest, name+": "+err.Error())
			return
		}
		// Nome, opções e preço são copiados para a comanda: mudar o cardápio depois não altera contas já lançadas.
		res, err := tx.Exec(`INSERT INTO order_items (order_id, product_id, product_name, options, quantity, unit_price_cents, notes, created_by)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, id, it.ProductID, name, options, it.Quantity, unit, cleanText(it.Notes, maxShort), userFrom(r).ID)
		if err != nil {
			serverErr(w, err)
			return
		}
		itemID, _ := res.LastInsertId()
		itemIDs = append(itemIDs, itemID)
		// Com local de produção, começa em cada área; sem local, não tem estados e já nasce entregue.
		areas, err := tx.Exec(`INSERT INTO item_areas (item_id, area_id) SELECT ?, area_id FROM product_areas WHERE product_id = ?`, itemID, it.ProductID)
		if err != nil {
			serverErr(w, err)
			return
		}
		if n, _ := areas.RowsAffected(); n == 0 {
			tx.Exec(`UPDATE order_items SET status = 'entregue', delivered_at = CURRENT_TIMESTAMP WHERE id = ?`, itemID)
		}
	}
	// Os itens deste envio formam um lançamento, identificado pelo primeiro item: é o que a reimpressão repete.
	tx.Exec(`UPDATE order_items SET launch = ? WHERE order_id = ? AND launch = 0`, itemIDs[0], id)
	tx.Exec(`UPDATE orders SET bill_requested_at = NULL WHERE id = ?`, id)
	if in.Key != "" {
		if _, err := tx.Exec(`INSERT INTO launch_keys (key, fingerprint, first_item) VALUES (?, ?, ?)`, in.Key, fingerprint, itemIDs[0]); err != nil {
			serverErr(w, err)
			return
		}
	}
	// Pedido e cupons entram na mesma gravação: nunca fica pedido sem cupom nem cupom sem pedido.
	// A impressora só é avisada depois; se estiver fora do ar, o cupom espera na fila.
	jobs, err := orderJobs(tx, id, itemIDs, userFrom(r), false)
	if err != nil {
		serverErr(w, err)
		return
	}
	queued, err := s.enqueue(tx, jobs, userFrom(r).ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	if err := tx.Commit(); err != nil {
		s.spool.forget(queued)
		serverErr(w, err)
		return
	}
	prints := s.release(queued)
	o, err := s.loadOrder(id)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"order": redact(o, userFrom(r)), "prints": prints})
}

var itemStatuses = []string{"pendente", "preparando", "pronto", "entregue"}

func (s *Server) updateItemStatus(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok || !s.cashAllowsOrders(w) {
		return
	}
	itemID, ok := pathID(w, r, "itemId")
	if !ok {
		return
	}
	var in struct {
		Status string
		AreaID int64 `json:"area_id"` // a parte de uma área; sem ele, vale para o item inteiro
	}
	if !readJSON(w, r, &in) {
		return
	}
	if !contains(itemStatuses, in.Status) {
		writeErr(w, http.StatusBadRequest, "status inválido")
		return
	}
	u := userFrom(r)
	if !s.itemInMyArea(u, itemID) {
		writeErr(w, http.StatusForbidden, "esse item é de outra área de produção")
		return
	}
	if u.AreaID > 0 {
		in.AreaID = u.AreaID
	}
	status := in.Status
	if (status == "pendente" || status == "preparando" || status == "pronto") && !waiterMayChange(u, in.AreaID) {
		writeErr(w, http.StatusForbidden, "sem permissão para alterar a produção")
		return
	}
	// Área, item e aviso mudam juntos: nunca fica pela metade, e é uma gravação só no disco.
	skipDelivery := s.settingInt("skip_delivery", 0) == 1
	tx, err := s.db.Begin()
	if err != nil {
		serverErr(w, err)
		return
	}
	defer tx.Rollback()
	if in.AreaID > 0 && (status == "pendente" || status == "preparando" || status == "pronto") {
		// Cada área cuida da sua parte; o item só fica pronto quando todas terminam.
		res, err := tx.Exec(`UPDATE item_areas SET status = ?1, ready_at = CASE WHEN ?1 = 'pronto' THEN CURRENT_TIMESTAMP END WHERE item_id = ? AND area_id = ?
			AND item_id IN (SELECT i.id FROM order_items i JOIN orders o ON o.id = i.order_id WHERE i.order_id = ? AND i.status NOT IN ('cancelado', 'entregue') AND o.status = 'open')`,
			status, itemID, in.AreaID, id)
		if err != nil {
			serverErr(w, err)
			return
		}
		if n, _ := res.RowsAffected(); n == 0 {
			writeErr(w, http.StatusNotFound, "item não encontrado ou conta fechada")
			return
		}
		var total, done, started int
		tx.QueryRow(`SELECT COUNT(*), SUM(status = 'pronto'), SUM(status <> 'pendente') FROM item_areas WHERE item_id = ?`, itemID).Scan(&total, &done, &started)
		switch {
		case done == total:
			status = "pronto"
		case started > 0:
			status = "preparando"
		default:
			status = "pendente"
		}
	}
	res, err := tx.Exec(`
		UPDATE order_items SET status = ?1,
		       ready_at = CASE WHEN ?1 = 'pronto' THEN CURRENT_TIMESTAMP WHEN ?1 IN ('pendente', 'preparando') THEN NULL ELSE ready_at END,
		       delivered_at = CASE WHEN ?1 = 'entregue' THEN CURRENT_TIMESTAMP ELSE NULL END
		WHERE id = ? AND order_id = ? AND status != 'cancelado' AND order_id IN (SELECT id FROM orders WHERE status = 'open')`,
		status, itemID, id)
	if err != nil {
		serverErr(w, err)
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeErr(w, http.StatusNotFound, "item não encontrado ou conta fechada")
		return
	}
	if in.AreaID == 0 { // mudou o item inteiro (ex.: garçom marcou entregue): todas as áreas acompanham
		tx.Exec(`UPDATE item_areas SET status = CASE WHEN ?1 = 'entregue' THEN 'pronto' ELSE ?1 END,
			ready_at = CASE WHEN ?1 IN ('pronto', 'entregue') THEN COALESCE(ready_at, CURRENT_TIMESTAMP) END WHERE item_id = ?`, status, itemID)
	}
	if status == "pronto" {
		noticeReady(tx, id, itemID, u.Name)
		if skipDelivery {
			tx.Exec(`UPDATE order_items SET status = 'entregue', delivered_at = CURRENT_TIMESTAMP WHERE id = ?`, itemID)
		}
	}
	if err := tx.Commit(); err != nil {
		serverErr(w, err)
		return
	}
	s.sendOrder(w, r, http.StatusOK, id)
}
