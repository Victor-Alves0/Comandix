import { ArrowLeft, ArrowRight, ArrowRightLeft, Ban, Banknote, BellRing, Check, ChevronDown, ChevronUp, Eye, HandCoins, Minus, MoreVertical, Plus, Printer, Receipt, Search, Trash2, Wallet, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { Alert, Button, Empty, IconButton, Kbd, Loading, Sheet, Switch, Tabs, Tag, cx, menuFrom, stagger, useHotkeys, useMenu, useToast, type MenuItem } from "../components/ui";
import {
  ApiError,
  newSendKey,
  pendingKey,
  settleKey,
  ago,
  api,
  clock,
  can,
  isFinancial,
  money,
  normalize,
  pad,
  parseDate,
  since,
  type ItemStatus,
  type Floor,
  type Perm,
  type Order,
  type OrderItem,
  type PaymentMethod,
  type PrintResult,
  type Product,
  type Settings, printFailed } from "../lib/api";
import { useAuth } from "../lib/auth";
import { printerQuery, useBillPrinters, type BillPrinter } from "../components/BillPrinter";
import { usePolling } from "../lib/usePolling";
import { Combobox } from "../components/Combobox";
import { OptionPicker, missing, noteChips, optionsLabel, priceLabel, unitPrice } from "../components/Options";

const STATUS: Record<ItemStatus, { tone: "warning" | "info" | "success" | "muted" | "accent"; label: string }> = {
  pendente: { tone: "warning", label: "Pendente" },
  preparando: { tone: "info", label: "Preparando" },
  pronto: { tone: "success", label: "Pronto" },
  entregue: { tone: "muted", label: "Entregue" },
  cancelado: { tone: "accent", label: "Cancelado" },
};

type TableData = { number: number; order: Order | null };

const left = (i: OrderItem) => i.quantity - i.canceled_qty;

/** "12,50" ou "12.50" → centavos. */
const cents = (s: string) => Math.round(parseFloat(s.replace(/\./g, "").replace(",", ".")) * 100) || 0;
const typed = (c: number) => (c / 100).toFixed(2).replace(".", ",");

/** key: trocar de mesa começa a tela do zero, sem mostrar os dados da mesa anterior. */
export function TableOrder() {
  const { number } = useParams();
  return <TableScreen key={number} />;
}

function TableScreen() {
  const { number } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { user } = useAuth();
  const canOrder = user?.role !== "cozinha";
  // Valores, cancelamento e recebimento ficam com gerente e caixa; o garçom lança, pede a conta e acompanha.
  const showMoney = isFinancial(user);
  // O que este funcionário pode fazer na mesa (Gestão → Funcionários → permissões).
  const may = (p: Perm) => can(user, p);
  const showTotal = showMoney || may("ver_total");
  // Impressões que falharam no último envio: o pedido já está salvo, falta só o papel.

  const { data, setData, error, refresh } = usePolling(() => api<TableData>(`/tables/${number}`));
  // O mapa de mesas abre direto numa ação pelo menu do botão direito (?acao=receber).
  const [params, setParams] = useSearchParams();
  const [sheet, setSheet] = useState<"add" | "transfer" | "advances" | "cancel" | null>(() => {
    const a = params.get("acao");
    return a === "transferir" ? "transfer" : a === "pedido" ? "add" : null;
  });
  // Recebendo: o painel do caixa abre ao lado dos itens, que continuam na tela.
  const [receiving, setReceiving] = useState(() => params.get("acao") === "receber");
  const bill = useBillPrinters();
  const [transferOnly, setTransferOnly] = useState<number[] | null>(null);
  const [skipDelivery, setSkipDelivery] = useState(false);
  useEffect(() => {
    api<Settings>("/settings").then((s) => setSkipDelivery(s.skip_delivery), () => {});
  }, []);
  const openMenu = useMenu();
  useEffect(() => {
    if (!sheet && !receiving && params.has("acao")) setParams({}, { replace: true });
  }, [sheet, receiving, params, setParams]);
  const [detail, setDetail] = useState<number | null>(null);
  const [cancelNow, setCancelNow] = useState(false); // abriu pelo "Cancelar item…": já vem no cancelamento
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false); // dados da comanda, recolhidos no celular
  const order = data?.order ?? null;
  const setOrder = (o: Order) => setData({ number: Number(number), order: o });

  async function setStatus(itemId: number, status: ItemStatus) {
    if (!order) return;
    try {
      setOrder(await api<Order>(`/orders/${order.id}/items/${itemId}`, { method: "PATCH", body: { status } }));
    } catch (e) {
      setActionError((e as Error).message);
    }
  }

  async function requestBill(printer?: number) {
    if (!order) return;
    setBusy(true);
    try {
      const res = await api<{ order: Order; prints: PrintResult[] }>(`/orders/${order.id}/request-bill${printerQuery(printer)}`, { method: "POST" });
      setOrder(res.order);
      toast(`Mesa ${pad(Number(number))} pediu a conta`);
      announcePrints(res.prints);
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  /** Avisa onde imprimiu; o que ficou na fila aparece na tela (sai sozinho quando a impressora voltar). */
  // Impressora falhou: o pedido está salvo; o popup oferece tentar de novo.
  function failPrint(p: PrintResult) {
    toast(`${p.printer}: ${p.error ?? "aguardando"}. ${p.queued ? "O cupom sai sozinho quando ela voltar." : "Não entrou na fila."}`, "error", { label: "Tentar agora", run: () => retry(p) });
  }

  function announcePrints(prints: PrintResult[] | null) {
    if (!prints?.length) return;
    const ok = prints.filter((p) => p.ok);
    const bad = prints.filter(printFailed);
    if (ok.length) toast(`Impresso em ${ok.map((p) => p.printer).join(", ")}`, "print");
    for (const p of ok) if (p.warning) toast(`${p.printer}: ${p.warning}`, "error");
    for (const p of prints) if (p.waking) toast(`${p.printer}: acordando a impressora, o cupom sai em instantes`, "print");
    for (const p of bad) failPrint(p);
  }

  async function reprint(ids: number[], what: string) {
    if (!order) return;
    try {
      const res = await api<{ prints: PrintResult[] }>(`/orders/${order.id}/reprint`, { method: "POST", body: { item_ids: ids } });
      toast(`2ª via: ${what}`, "print");
      announcePrints(res.prints);
    } catch (e) {
      toast((e as Error).message, "error");
    }
  }

  // Ações de um item: botão direito na linha (PC) ou o botão ⋯ (toque).
  function itemMenu(it: OrderItem): MenuItem[] {
    if (!order) return [];
    const q = left(it);
    const batch = order.items.filter((i) => i.launch === it.launch && left(i) > 0);
    const items: MenuItem[] = [{ label: "Ver detalhes", icon: <Eye size={15} />, onSelect: () => (setCancelNow(false), setDetail(it.id)) }];
    if (canOrder && q > 0) {
      items.push("-");
      if (may("reimprimir")) {
        items.push({ label: "Reimprimir este item", icon: <Printer size={15} />, onSelect: () => reprint([it.id], it.product_name) });
        if (batch.length > 1)
          items.push({ label: `Reimprimir pedido das ${clock(it.created_at)}`, hint: `${batch.length} itens`, icon: <Printer size={15} />, onSelect: () => reprint(batch.map((i) => i.id), `pedido das ${clock(it.created_at)}`) });
      }
      if (it.tracked && it.status !== "entregue" && !skipDelivery) items.push({ label: "Marcar como entregue", icon: <Check size={15} />, onSelect: () => setStatus(it.id, "entregue") });
      if (may("transferir")) items.push({ label: "Transferir item", icon: <ArrowRightLeft size={15} />, onSelect: () => (setTransferOnly([it.id]), setSheet("transfer")) });
    }
    if (may("cancelar") && q > 0) items.push("-", { label: "Cancelar item…", icon: <Ban size={15} />, danger: true, onSelect: () => (setCancelNow(true), setDetail(it.id)) });
    return items;
  }

  async function retry(p: PrintResult) {
    const r = await api<PrintResult>(`/print-jobs/${p.job_id}/retry`, { method: "POST" });
    if (r.ok) {
      toast(`Impresso em ${p.printer}`, "print");
    } else failPrint({ ...r, job_id: r.job_id });
  }

  // O que fica dentro do botão Funções.
  function functionsMenu(): MenuItem[] {
    const live = order?.items.some((i) => left(i) > 0);
    const items: MenuItem[] = [];
    if (may("transferir") && live) items.push({ label: "Transferir", hint: "T", icon: <ArrowRightLeft size={15} />, onSelect: () => (setTransferOnly(null), setSheet("transfer")) });
    if (showMoney && (live || order?.advances?.length)) items.push({ label: "Adiantamentos", hint: order?.advances?.some((a) => !a.canceled_at) ? money(order.paid_cents ?? 0) : "A", icon: <HandCoins size={15} />, onSelect: () => setSheet("advances") });
    if (live ? may("cancelar") : canOrder) {
      if (items.length) items.push("-");
      items.push({ label: "Cancelar mesa…", icon: <Ban size={15} />, danger: true, onSelect: () => setSheet("cancel") });
    }
    return items;
  }

  // Atalhos da mesa (fora de campos de texto e com nenhuma janela aberta).
  const free = !sheet && detail === null;
  const hasItems = !!order?.items.some((i) => left(i) > 0);
  useHotkeys(
    {
      p: () => may("lancar") && setSheet("add"),
      c: () => order && may("conta") && hasItems && bill.choose(null, "Imprimir a conta em", order.bill_requested_at ? printBill : requestBill),
      t: () => order && may("transferir") && (setTransferOnly(null), setSheet("transfer")),
      r: () => order && showMoney && hasItems && setReceiving(true),
      a: () => order && showMoney && hasItems && setSheet("advances"),
      // Fora do recebimento, o Esc volta uma página (atalho global do AppLayout).
    },
    free,
  );

  async function printBill(printer?: number) {
    if (!order) return;
    try {
      announcePrints((await api<{ prints: PrintResult[] }>(`/orders/${order.id}/print-bill${printerQuery(printer)}`, { method: "POST" })).prints);
    } catch (e) {
      toast((e as Error).message, "error");
    }
  }

  // Recebendo no computador, o painel fica fixo à direita e a página encolhe (index.css).
  const paying = receiving && showMoney && !!order;
  useEffect(() => {
    document.body.classList.toggle("com-painel", paying);
    return () => document.body.classList.remove("com-painel");
  }, [paying]);

  if (!data) return <><Alert>{error}</Alert><Loading /></>;

  const live = order?.items.filter((i) => left(i) > 0) ?? [];
  const units = live.reduce((s, i) => s + left(i), 0);
  const lastAt = order?.items.reduce((m, i) => (i.created_at > m ? i.created_at : m), order.opened_at);
  const item = order?.items.find((i) => i.id === detail);
  const advanced = showMoney ? (order?.paid_cents ?? 0) : 0;
  const remaining = Math.max(0, (order?.total_cents ?? 0) - advanced);
  const functions = order ? functionsMenu() : [];

  return (
    <>
      <header className="entra mt-3 mb-4 flex flex-wrap items-end justify-between gap-6 sm:mt-6 sm:mb-8">
        <div>
          <p className="label flex items-center gap-2 text-fg-faint">
            <span className={cx("size-1.5 rounded-full", !order ? "bg-success" : order.bill_requested_at ? "bg-warning" : "bg-accent")} />
            {!order ? "Livre" : order.bill_requested_at ? `Conta pedida ${ago(order.bill_requested_at)}` : `Em consumo · ${order.waiter_name}`}
          </p>
          <h1 className="display mt-2 text-5xl sm:mt-3 sm:text-9xl">
            {/* No celular, tocar no nome abre os dados da comanda; no computador eles ficam sempre à vista. */}
            <button type="button" disabled={!order} aria-expanded={order ? infoOpen : undefined} onClick={() => setInfoOpen((o) => !o)} className="display flex items-center gap-3 text-left sm:pointer-events-none">
              <span>
                <span className="text-fg-faint">Mesa </span>
                <span className={!order ? "text-fg" : order.bill_requested_at ? "text-warning" : "text-accent"}>{pad(data.number)}</span>
              </span>
              {order && <ChevronDown size={22} strokeWidth={1.4} className={cx("shrink-0 text-fg-faint transition-transform duration-300 sm:hidden", infoOpen && "rotate-180")} />}
            </button>
          </h1>
        </div>
        {order && (
          <div className={cx("w-full text-center sm:w-auto sm:text-right", canOrder && !paying && "hidden sm:block")}>
            <p className="label text-fg-faint">{!showTotal ? "Itens" : advanced > 0 ? "Restante" : "Total"}</p>
            <p className="mt-2 font-display text-4xl font-light tabular-nums sm:text-5xl">{showTotal ? money(remaining) : units}</p>
            {showTotal && <p className="mt-1 text-xs text-fg-faint">{units} itens</p>}
            {advanced > 0 && <p className="mt-1 text-xs text-fg-faint tabular-nums">TOTAL: {money(order.total_cents ?? 0)} · ADIANTAMENTO: {money(advanced)}</p>}
          </div>
        )}
      </header>

      {/* Dados da comanda, como no caixa: quem abriu, quando, há quanto tempo sem pedido e quando pediu a conta. */}
      {order && (
        <dl className={cx("entra mb-4 grid-cols-2 border border-line bg-surface-0/60 sm:mb-8 sm:grid sm:grid-cols-4", infoOpen ? "grid" : "hidden")} style={stagger(1)}>
          <Info label="Sequência" value={`#${order.id}`} detail={order.waiter_name} />
          <Info label="Abertura" value={`${parseDate(order.opened_at).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })} ${clock(order.opened_at)}`} detail={`${ago(order.opened_at)}`} />
          <Info label="Último pedido" value={order.items.length && lastAt ? clock(lastAt) : "—"} detail={order.items.length ? ago(lastAt!) : "nenhum ainda"} />
          <Info label="Conta pedida" value={order.bill_requested_at ? clock(order.bill_requested_at) : "—"} detail={order.bill_requested_at ? `${ago(order.bill_requested_at)}` : "ainda não"} tone={order.bill_requested_at ? "text-warning" : undefined} />
        </dl>
      )}

      <Alert>{actionError}</Alert>

      {!order ? (
        <div className="card entra flex flex-col items-center px-6 py-16 text-center" style={stagger(1)}>
          <Receipt size={34} strokeWidth={1.1} className="text-fg-faint" />
          <p className="label mt-5 text-fg-muted">Mesa livre</p>
          {may("lancar") && (
            <Button size="lg" className="mt-8" onClick={() => setSheet("add")}>
              <Plus size={16} /> Lançar pedido <Kbd>P</Kbd>
            </Button>
          )}
        </div>
      ) : (
        <div>
          {paying && (
            <div className="mb-6 lg:fixed lg:top-16 lg:right-0 lg:bottom-0 lg:z-20 lg:mb-0 lg:w-[var(--painel-w)]">
              <PanelResizer />
              <ReceivePanel
                order={order}
                active={free}
                printers={bill.printers}
                onClose={() => setReceiving(false)}
                onPrintBill={(e) => bill.choose(menuFrom(e), "Imprimir a conta em", printBill)}
                onClosed={(change, prints) => {
                  toast(`Mesa ${pad(data.number)} fechada${change > 0 ? ` · troco ${money(change)}` : ""}`);
                  announcePrints(prints);
                  navigate("/mesas");
                }}
              />
            </div>
          )}

          <div className="min-w-0">
            {/* Recebendo: os controles da mesa ficam em cima dos itens, para ainda lançar ou cancelar. */}
            {paying && canOrder && (
              <div className="mb-4 flex flex-wrap items-center gap-2">
                {functions.length > 0 && (
                  <Button variant="outline" onClick={(e) => openMenu(menuFrom(e), functions, "Funções")}>
                    Funções <ChevronDown size={15} />
                  </Button>
                )}
                {may("lancar") && (
                  <Button className="ml-auto" onClick={() => setSheet("add")}>
                    <Plus size={15} /> Pedido <Kbd>P</Kbd>
                  </Button>
                )}
              </div>
            )}

            {order.items.length === 0 ? (
              <Empty icon={<Receipt size={30} strokeWidth={1.1} />} title="Mesa aberta">
                Lance o primeiro pedido ou cancele a mesa.
              </Empty>
            ) : (
              <div className="border-t border-line">
                {/* Cabeçalho da tabela só no computador; no celular cada item vira um bloco. */}
                <div className={cx("label hidden gap-4 border-b border-line px-4 py-3 text-[0.56rem] text-fg-faint md:grid", gridCols(showMoney, paying))}>
                  <span>Qtd</span>
                  <span>Produto</span>
                  {!paying && <span>Observação</span>}
                  {showMoney && !paying && <span className="text-right">Unitário</span>}
                  {showMoney && <span className="text-right">Total</span>}
                  {!paying && <span>Atendente</span>}
                  {!paying && <span>Hora</span>}
                  <span className="pr-14 text-right">Status</span>
                </div>
                <ul className="[&>li:last-child]:border-b-0">
                  {order.items.map((it, i) => (
                    <ItemRow
                      key={it.id}
                      it={it}
                      i={i}
                      showMoney={showMoney}
                      compact={paying}
                      onOpen={() => (setCancelNow(false), setDetail(it.id))}
                      onMenu={(e) => openMenu(e, itemMenu(it), `${left(it) || it.quantity}× ${it.product_name}`)}
                      onDeliver={canOrder && !skipDelivery ? () => setStatus(it.id, "entregue") : undefined}
                    />
                  ))}
                </ul>
              </div>
            )}

            {!!order.transfers?.length && (
              <section className="mt-8">
                <p className="label mb-3 flex items-center gap-2 text-fg-faint">
                  <ArrowRightLeft size={12} /> Transferências
                </p>
                <ul className="divide-y divide-line border-y border-line">
                  {order.transfers.map((t) => (
                    <li key={t.id} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 py-2.5 text-sm">
                      <span className="font-display tabular-nums">
                        {pad(t.from_table)} → {pad(t.to_table)}
                      </span>
                      <span className="min-w-0 flex-1">{t.whole ? "Mesa inteira: " : ""}{t.items.map((i) => `${i.quantity}× ${i.name}`).join(", ")}</span>
                      <span className="text-xs text-fg-faint">
                        {t.created_by.split(" ")[0]} · {clock(t.created_at)}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {canOrder && !paying && (
              <>
                <div className="h-28 sm:hidden" />
                {/* No computador a barra gruda no rodapé: o total da conta fica sempre à vista. */}
                <div className={cx("fixed inset-x-0 bottom-[calc(4rem+var(--sb)+var(--kb))] z-30 border-t border-line bg-ink/85 px-5 pt-2 pb-3 backdrop-blur-xl sm:sticky sm:bottom-0 sm:px-0 sm:py-4", (order.items.length === 0 || !!order.transfers?.length) && "sm:mt-8")}>
                  <div className="mb-2 flex items-baseline justify-between gap-3 text-xs tabular-nums sm:hidden">
                    <span className="text-fg-faint">
                      {advanced > 0 ? `TOTAL: ${money(order.total_cents ?? 0)} · ADIANTAMENTO: ${money(advanced)}` : `${units} ${units === 1 ? "item" : "itens"}`}
                    </span>
                    {showTotal && (
                      <span className="text-fg-faint">
                        {advanced > 0 ? "Restante" : "Total"} <span className="font-display text-sm text-fg">{money(remaining)}</span>
                      </span>
                    )}
                  </div>
                  <div className="mx-auto flex max-w-6xl items-center gap-1.5 sm:mx-0 sm:max-w-none sm:gap-3">
                    {functions.length > 0 && (
                      <Button aria-label="Funções" size="lg" variant="outline" onClick={(e) => openMenu(menuFrom(e), functions, "Funções")} className="w-14 flex-col gap-1 px-0 sm:w-auto sm:flex-row sm:gap-2 sm:px-4">
                        <ChevronUp size={16} className="sm:order-2" />
                        <span className="text-[0.5rem] sm:text-[0.72rem]">Funções</span>
                      </Button>
                    )}
                    {/* Solicitar conta: a primeira vez marca a mesa como "conta pedida"; depois só imprime de novo. */}
                    {may("conta") && live.length > 0 && (
                      <Button
                        size="lg"
                        variant="outline"
                        onClick={(e) => bill.choose(menuFrom(e), "Imprimir a conta em", order.bill_requested_at ? printBill : requestBill)}
                        loading={busy}
                        className="w-14 flex-col gap-1 px-0 sm:w-auto sm:flex-row sm:gap-2 sm:px-4"
                      >
                        {order.bill_requested_at ? <Printer size={16} /> : <BellRing size={16} />}
                        <span className="text-[0.55rem] sm:hidden">Conta</span>
                        <span className="hidden sm:inline">Solicitar conta</span> <Kbd>C</Kbd>
                      </Button>
                    )}
                    {showTotal && (
                      <div className="ml-auto hidden items-baseline gap-3 pr-2 sm:flex">
                        <span className="label text-[0.6rem] text-fg-faint">{advanced > 0 ? "Restante" : "Total"}</span>
                        <span className="font-display text-3xl font-light tabular-nums">{money(remaining)}</span>
                      </div>
                    )}
                    {showMoney && live.length > 0 && (
                      <Button aria-label="Receber" size="lg" variant="outline" onClick={() => setReceiving(true)} className="w-14 flex-col gap-1 px-0 sm:w-auto sm:flex-row sm:gap-2 sm:px-4">
                        <Wallet size={16} /> <span className="text-[0.5rem] sm:text-[0.72rem]">Receber</span> <Kbd>R</Kbd>
                      </Button>
                    )}
                    {/* Sempre na ponta direita. */}
                    {may("lancar") && (
                      <Button size="lg" className="min-w-0 flex-1 px-3 sm:flex-none sm:px-7" onClick={() => setSheet("add")}>
                        <Plus size={16} /> Pedido <Kbd>P</Kbd>
                      </Button>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {sheet === "add" && (
        <AddItems
          orderId={order?.id ?? null}
          tableNumber={data.number}
          showMoney={showMoney}
          onClose={() => setSheet(null)}
          onMove={(n) => navigate(`/mesa/${n}?acao=pedido`, { replace: true })}
          onSent={(o, n, prints) => {
            setOrder(o);
            setSheet(null);
            toast(`${n} ${n === 1 ? "item enviado" : "itens enviados"} para a mesa ${pad(data.number)}`);
            announcePrints(prints);
            refresh();
          }}
        />
      )}

      {order && item && (
        <ItemSheet
          key={`${item.id}-${cancelNow}`}
          order={order}
          item={item}
          startCancel={cancelNow}
          canCancel={may("cancelar")}
          onReprint={may("reimprimir") ? (ids, what) => reprint(ids, what) : undefined}
          onClose={() => setDetail(null)}
          onCanceled={(o, prints) => {
            setOrder(o);
            setDetail(null);
            toast(`Item cancelado na mesa ${pad(data.number)}`);
            announcePrints(prints);
          }}
        />
      )}

      {order && sheet === "advances" && <AdvancesSheet order={order} onChange={setOrder} onPrints={announcePrints} onClose={() => setSheet(null)} />}

      {order && sheet === "cancel" && (
        <CancelTableSheet
          order={order}
          showMoney={showMoney}
          onClose={() => setSheet(null)}
          onDone={(prints, refund) => {
            toast(`Mesa ${pad(data.number)} cancelada${refund > 0 ? ` · devolva ${money(refund)}` : ""}`);
            announcePrints(prints);
            navigate("/mesas");
          }}
        />
      )}

      {sheet === "transfer" && (
        <TransferSheet
          table={data.number}
          only={transferOnly}
          onMoved={(prints) => {
            announcePrints(prints);
            refresh();
          }}
          onClose={async (lastTo) => {
            setSheet(null);
            // A mesa desta tela ficou vazia: segue para onde os itens foram.
            if (lastTo && !(await api<TableData>(`/tables/${data.number}`)).order) navigate(`/mesa/${lastTo}`);
          }}
        />
      )}

    </>
  );
}

function Info({ label, value, detail, tone }: { label: string; value: string; detail?: string; tone?: string }) {
  return (
    <div className="border-line p-3 not-last:border-r max-sm:nth-2:border-r-0 max-sm:nth-[-n+2]:border-b sm:p-4">
      <dt className="label text-[0.56rem] text-fg-faint">{label}</dt>
      <dd className={cx("mt-1 font-display text-lg font-light tabular-nums sm:mt-1.5 sm:text-xl", tone ?? "text-fg")}>{value}</dd>
      {detail && <dd className="mt-0.5 truncate text-[0.7rem] text-fg-faint">{detail}</dd>}
    </div>
  );
}

/** Colunas da tabela de itens; recebendo, ela fica enxuta para caber ao lado do painel. */
function gridCols(showMoney: boolean, compact: boolean) {
  if (compact) return showMoney ? "md:grid-cols-[3rem_minmax(0,1fr)_6.5rem_9.5rem]" : "md:grid-cols-[3rem_minmax(0,1fr)_9.5rem]";
  return showMoney ? "md:grid-cols-[3rem_minmax(0,1.3fr)_minmax(0,1fr)_6rem_6.5rem_8.5rem_7rem_9.5rem]" : "md:grid-cols-[3rem_minmax(0,1.3fr)_minmax(0,1fr)_8.5rem_7rem_9.5rem]";
}

function ItemRow({ it, i, showMoney, compact = false, onOpen, onMenu, onDeliver }: { it: OrderItem; i: number; showMoney: boolean; compact?: boolean; onOpen: () => void; onMenu: (e: { clientX: number; clientY: number; preventDefault: () => void }) => void; onDeliver?: () => void }) {
  const q = left(it);
  const gone = q === 0;
  return (
    <li className="entra border-b border-line" style={stagger(i)}>
      <div
        role="button"
        tabIndex={0}
        onClick={onOpen}
        onContextMenu={onMenu}
        onKeyDown={(e) => e.key === "Enter" && onOpen()}
        className={cx(
          "grid cursor-pointer grid-cols-[2.5rem_minmax(0,1fr)_auto] items-start gap-x-4 gap-y-1 py-4 transition-colors hover:bg-surface-1/70 md:items-center md:px-4",
          gridCols(showMoney, compact),
          gone && "opacity-45",
        )}
      >
        <span className="font-display text-2xl font-light text-accent tabular-nums">{gone ? it.quantity : q}×</span>
        <div className="min-w-0">
          <p className={cx("text-[0.95rem]", gone && "line-through")}>{it.product_name}</p>
          {it.options && <p className="mt-0.5 text-sm text-fg-muted">{it.options}</p>}
          {it.notes && <p className={cx("mt-1 border-l border-orange pl-2 text-sm text-orange", !compact && "md:hidden")}>{it.notes}</p>}
          {it.canceled_qty > 0 && (
            <p className="mt-1 flex items-center gap-1.5 text-xs text-accent">
              <Ban size={11} />
              {gone ? "Cancelado" : `${it.canceled_qty} de ${it.quantity} cancelado${it.canceled_qty > 1 ? "s" : ""}`}
              {it.cancel_reason && ` · ${it.cancel_reason}`}
            </p>
          )}
          {!!it.transferred_from && (
            <p className="mt-1 flex items-center gap-1.5 text-xs text-warning">
              <ArrowRightLeft size={11} /> Veio da mesa {pad(it.transferred_from)}
            </p>
          )}
          {/* No celular, atendente e hora vão embaixo do nome. */}
          <p className={cx("mt-1.5 text-xs text-fg-faint", !compact && "md:hidden")}>
            {it.created_by.split(" ")[0]} · {clock(it.created_at)} · {since(it.created_at)}
          </p>
        </div>
        {!compact && <span className="hidden min-w-0 md:block">{it.notes ? <span className="block border-l border-orange pl-2 text-sm text-orange">{it.notes}</span> : <span className="text-sm text-fg-faint">—</span>}</span>}
        {showMoney && !compact && <span className="hidden text-right text-sm text-fg-muted tabular-nums md:block">{money(it.unit_price_cents ?? 0)}</span>}
        {showMoney && <span className="hidden text-right font-display text-sm tabular-nums md:block">{money(q * (it.unit_price_cents ?? 0))}</span>}
        {!compact && <span className="hidden truncate text-sm text-fg-muted md:block">{it.created_by}</span>}
        {!compact && (
          <span className="hidden text-sm tabular-nums md:block">
            {clock(it.created_at)} <span className="text-xs text-fg-faint">· {since(it.created_at)}</span>
          </span>
        )}
        <div className="flex flex-col items-end gap-2">
          {showMoney && <span className="font-display text-sm tabular-nums md:hidden">{money(q * (it.unit_price_cents ?? 0))}</span>}
          <div className="flex items-center gap-1.5 md:gap-6">
            {(it.tracked || gone) && <Tag tone={STATUS[it.status].tone}>{STATUS[it.status].label}</Tag>}
            {onDeliver && it.tracked && !gone && it.status !== "entregue" && (
              <IconButton
                label="Marcar como entregue"
                onClick={(e) => {
                  e.stopPropagation();
                  onDeliver();
                }}
                className="size-8 border-success/40 text-success hover:border-success hover:text-success md:hidden"
              >
                <Check size={15} />
              </IconButton>
            )}
            <IconButton
              label="Mais ações"
              onClick={(e) => {
                e.stopPropagation(); // a linha abre os detalhes; aqui é só o menu
                onMenu(menuFrom(e));
              }}
              className="size-8 border-transparent"
            >
              <MoreVertical size={15} />
            </IconButton>
          </div>
        </div>
      </div>
    </li>
  );
}

const CANCEL_REASONS = ["Cliente desistiu", "Lançado errado", "Demorou demais", "Em falta", "Cortesia"];

/** Tudo sobre o item lançado e, para o caixa, o cancelamento (total ou parcial) com motivo. */
function ItemSheet({
  order,
  item,
  canCancel,
  startCancel = false,
  onReprint,
  onClose,
  onCanceled,
}: {
  order: Order;
  item: OrderItem;
  canCancel: boolean;
  startCancel?: boolean;
  onReprint?: (ids: number[], what: string) => void;
  onClose: () => void;
  onCanceled: (o: Order, prints: PrintResult[] | null) => void;
}) {
  const batch = order.items.filter((i) => i.launch === item.launch && left(i) > 0);
  const q = left(item);
  const [qty, setQty] = useState(1);
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState(startCancel && canCancel && q > 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function cancel() {
    setBusy(true);
    setError("");
    try {
      const res = await api<{ order: Order; prints: PrintResult[] | null }>(`/orders/${order.id}/items/${item.id}/cancel`, { method: "POST", body: { quantity: qty, reason } });
      onCanceled(res.order, res.prints);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  const rows: [string, string][] = [
    ["Lançado por", item.created_by],
    ["Hora do pedido", `${parseDate(item.created_at).toLocaleDateString("pt-BR")} ${clock(item.created_at)} · ${ago(item.created_at)}`],
    ["Quantidade", item.canceled_qty ? `${item.quantity} lançados · ${item.canceled_qty} cancelados · ${q} na conta` : `${item.quantity}`],
  ];
  if (item.unit_price_cents !== undefined) rows.push(["Valor", money(item.unit_price_cents)]);
  if (item.canceled_qty && item.canceled_at) rows.push(["Cancelamento", `${item.canceled_by ?? ""} · ${clock(item.canceled_at)}${item.cancel_reason ? ` · ${item.cancel_reason}` : ""}`]);

  return (
    <Sheet
      open
      onClose={onClose}
      kicker={`Mesa ${pad(order.table_number)} · item`}
      title={item.options ? `${item.product_name} (${item.options})` : item.product_name}
      actions={
        canCancel &&
        q > 0 &&
        !confirming && (
          <IconButton label="Cancelar item" onClick={() => setConfirming(true)}>
            <Ban size={18} />
          </IconButton>
        )
      }
      footer={
        confirming && (
          <div className="flex gap-2">
            <Button size="lg" variant="ghost" onClick={() => setConfirming(false)}>
              Voltar
            </Button>
            <Button size="lg" className="flex-1" onClick={cancel} loading={busy}>
              <Trash2 size={16} /> Cancelar {qty} {qty === 1 ? "unidade" : "unidades"}
            </Button>
          </div>
        )
      }
    >
      {(item.tracked || item.status === "cancelado") && (
        <div className="mb-6">
          <Tag tone={STATUS[item.status].tone}>{STATUS[item.status].label}</Tag>
        </div>
      )}
      {item.notes && (
        <div className="mb-6 border-l-2 border-orange bg-orange/10 px-4 py-3">
          <p className="label text-[0.56rem] text-orange">Observação</p>
          <p className="mt-1 text-orange">{item.notes}</p>
        </div>
      )}
      {onReprint && q > 0 && !confirming && (
        <div className="mb-6">
          <p className="label mb-2 text-[0.6rem] text-fg-faint">Reimprimir</p>
          <div className={cx("grid gap-2", batch.length > 1 && "grid-cols-2")}>
            <Button variant="outline" className="h-11 min-w-0 px-3" onClick={() => onReprint([item.id], item.product_name)}>
              <Printer size={14} /> <span className="truncate">Este item</span>
            </Button>
            {batch.length > 1 && (
              <Button variant="danger" className="h-11 min-w-0 px-3" onClick={() => onReprint(batch.map((i) => i.id), `pedido das ${clock(item.created_at)}`)}>
                <Printer size={14} /> <span className="truncate">Pedido · {batch.length}</span>
              </Button>
            )}
          </div>
        </div>
      )}
      <dl className="divide-y divide-line border-y border-line">
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-6 py-3 text-sm">
            <dt className="text-fg-faint">{k}</dt>
            <dd className="text-right">{v}</dd>
          </div>
        ))}
      </dl>

      {confirming && (
        <div className="mt-8" style={{ animation: "entra .35s var(--ease-out-soft) both" }}>
          <Alert>{error}</Alert>
          {q > 1 && (
            <>
              <p className="label mt-4 mb-3 text-fg-faint">Quantas cancelar</p>
              <div className="flex items-center border border-line">
                <button onClick={() => setQty(Math.max(1, qty - 1))} aria-label="Menos" className="flex size-12 items-center justify-center border-r border-line text-fg-muted hover:text-accent">
                  <Minus size={16} />
                </button>
                <span className="flex-1 text-center font-display text-2xl font-light tabular-nums">
                  {qty} <span className="text-sm text-fg-faint">de {q}</span>
                </span>
                <button onClick={() => setQty(Math.min(q, qty + 1))} aria-label="Mais" className="flex size-12 items-center justify-center border-l border-line text-fg-muted hover:text-accent">
                  <Plus size={16} />
                </button>
              </div>
            </>
          )}
          <p className="label mt-6 mb-3 text-fg-faint">Motivo</p>
          <div className="flex flex-wrap gap-1.5">
            {CANCEL_REASONS.map((r) => (
              <button key={r} onClick={() => setReason(r)} className={cx("border px-2.5 py-1.5 text-xs transition-colors", reason === r ? "border-accent bg-accent/15 text-accent" : "border-line text-fg-faint hover:text-fg-muted")}>
                {r}
              </button>
            ))}
          </div>
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Ou escreva o motivo"
            className="mt-3 h-11 w-full border-b border-line bg-transparent px-1 text-sm outline-none placeholder:text-fg-faint focus:border-accent"
          />
          {(item.status === "pendente" || item.status === "preparando") && <p className="mt-4 text-xs text-fg-faint">A produção recebe o aviso impresso.</p>}
        </div>
      )}
    </Sheet>
  );
}

type Picked = Map<number, number>; // item marcado → quantos vão

/**
 * Transferência entre duas mesas quaisquer: cada coluna mostra os itens da sua mesa. Marque um ou
 * mais, na quantidade que quiser, e mande para o outro lado. A janela continua aberta para seguir movendo.
 */
function TransferSheet({ table, only, onMoved, onClose }: { table: number; only: number[] | null; onMoved: (prints: PrintResult[]) => void; onClose: (lastTo: number | null) => void }) {
  const toast = useToast();
  const [left_, setLeft] = useState(String(table));
  const [right, setRight] = useState("");
  const [orders, setOrders] = useState<{ a?: Order | null; b?: Order | null }>({});
  const [pickA, setPickA] = useState<Picked>(new Map());
  const [pickB, setPickB] = useState<Picked>(new Map());
  const [count, setCount] = useState<number | null>(null);
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const lastTo = useRef<number | null>(null);
  const preselect = useRef(only);

  useEffect(() => {
    api<Floor>("/tables").then((f) => setCount(f.count), () => {});
  }, []);
  const valid = (s: string) => !!s && Number(s) >= 1 && (count === null || Number(s) <= count);

  useEffect(() => {
    if (!valid(left_)) return setOrders((o) => ({ ...o, a: null }));
    let stale = false;
    api<TableData>(`/tables/${left_}`).then(
      (d) => {
        if (stale) return;
        setOrders((o) => ({ ...o, a: d.order }));
        // "Transferir item" no menu do item: ele já vem marcado.
        if (preselect.current) {
          const ids = preselect.current;
          preselect.current = null;
          setPickA(new Map((d.order?.items ?? []).filter((i) => left(i) > 0 && ids.includes(i.id)).map((i) => [i.id, left(i)])));
        }
      },
      () => !stale && setOrders((o) => ({ ...o, a: null })),
    );
    return () => {
      stale = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [left_, count, version]);
  useEffect(() => {
    if (!valid(right)) return setOrders((o) => ({ ...o, b: null }));
    let stale = false;
    api<TableData>(`/tables/${right}`).then(
      (d) => !stale && setOrders((o) => ({ ...o, b: d.order })),
      () => !stale && setOrders((o) => ({ ...o, b: null })),
    );
    return () => {
      stale = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [right, count, version]);

  const ready = valid(left_) && valid(right) && Number(left_) !== Number(right);
  const sum = (p: Picked) => [...p.values()].reduce((a, b) => a + b, 0);

  async function move(from: Order | null | undefined, picked: Picked, to: string) {
    if (!from || !picked.size || !ready || busy) return;
    setBusy(true);
    const units = sum(picked);
    const scope = `transferencia_${from.id}`;
    try {
      const r = await api<{ prints?: PrintResult[]; replayed?: boolean }>(`/orders/${from.id}/transfer`, { method: "POST", body: { key: pendingKey(scope), table_number: Number(to), items: [...picked].map(([id, quantity]) => ({ id, quantity })) } });
      settleKey(scope);
      toast(r.replayed ? "Essa transferência já tinha sido feita" : `${units} ${units === 1 ? "item" : "itens"} da mesa ${pad(from.table_number)} para a ${pad(Number(to))}`);
      lastTo.current = Number(to);
      onMoved(r.prints ?? []);
    } catch (e) {
      settleKey(scope, e);
      toast((e as Error).message, "error");
    }
    setPickA(new Map());
    setPickB(new Map());
    setVersion((v) => v + 1);
    setBusy(false);
  }

  const toRight = () => move(orders.a, pickA, right);
  const toLeft = () => move(orders.b, pickB, left_);

  return (
    <Sheet
      open
      wide
      tall
      full
      fill
      onClose={() => onClose(lastTo.current)}
      title="Transferir"
      footer={
        <div className="grid grid-cols-2 gap-2">
          <Button size="lg" variant="outline" className="px-2" disabled={!ready || !pickB.size} loading={busy} onClick={toLeft}>
            <ArrowLeft size={16} /> Transferir{pickB.size ? ` ${sum(pickB)}` : ""}
          </Button>
          <Button size="lg" className="px-2" disabled={!ready || !pickA.size} loading={busy} onClick={toRight}>
            Transferir{pickA.size ? ` ${sum(pickA)}` : ""} <ArrowRight size={16} />
          </Button>
        </div>
      }
    >
      <div className="grid min-h-0 flex-1 grid-cols-2 gap-3 sm:gap-6">
        <TransferSide value={left_} onValue={(v) => (setLeft(v), setPickA(new Map()))} order={orders.a} picked={pickA} onPicked={setPickA} count={count} other={right} onEnter={toRight} />
        <TransferSide autoFocus value={right} onValue={(v) => (setRight(v), setPickB(new Map()))} order={orders.b} picked={pickB} onPicked={setPickB} count={count} other={left_} onEnter={toRight} />
      </div>
    </Sheet>
  );
}

function TransferSide({ value, onValue, order, picked, onPicked, count, other, autoFocus, onEnter }: { value: string; onValue: (v: string) => void; order: Order | null | undefined; picked: Picked; onPicked: (p: Picked) => void; count: number | null; other: string; autoFocus?: boolean; onEnter: () => void }) {
  const items = order?.items.filter((i) => left(i) > 0) ?? [];
  const n = Number(value);
  const outside = !!value && count !== null && (n < 1 || n > count);
  const same = !!value && n === Number(other);
  const all = items.length > 0 && items.every((i) => picked.get(i.id) === left(i));
  const status = !value ? "" : outside ? `Mesas de 1 a ${count}` : same ? "Mesma mesa" : order ? `Aberta · ${order.waiter_name.split(" ")[0]}` : order === null ? "Livre" : "";
  const toggle = (i: OrderItem) => {
    const p = new Map(picked);
    if (p.has(i.id)) p.delete(i.id);
    else p.set(i.id, left(i));
    onPicked(p);
  };
  const change = (i: OrderItem, by: number) => onPicked(new Map(picked).set(i.id, Math.min(left(i), Math.max(1, (picked.get(i.id) ?? 1) + by))));

  return (
    <div className="flex min-h-0 min-w-0 flex-col">
      <label className="block border-b-2 border-line-strong pb-1 focus-within:border-accent">
        <span className="label text-[0.6rem] text-accent">Mesa</span>
        <input
          inputMode="numeric"
          autoFocus={autoFocus}
          aria-label="Número da mesa"
          value={value}
          onFocus={(e) => e.target.select()}
          onChange={(e) => onValue(e.target.value.replace(/\D/g, "").slice(0, 4))}
          onKeyDown={(e) => e.key === "Enter" && onEnter()}
          placeholder="—"
          className="display mt-1 w-full bg-transparent text-4xl outline-none placeholder:text-line-strong"
        />
      </label>
      <div className="mt-2 mb-2 flex min-h-5 items-center justify-between gap-2 text-xs">
        <span className={cx("truncate", outside || same ? "text-accent" : "text-fg-faint")}>{status}</span>
        {items.length > 0 && (
          <button onClick={() => onPicked(all ? new Map() : new Map(items.map((i) => [i.id, left(i)])))} className="label shrink-0 text-[0.55rem] text-fg-faint hover:text-accent">
            {all ? "Desmarcar" : "Marcar todos"}
          </button>
        )}
      </div>
      <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto border-y border-line">
        {items.map((i) => {
          const qty = picked.get(i.id);
          return (
            <li key={i.id} className="py-2.5">
              <button onClick={() => toggle(i)} aria-pressed={!!qty} className="flex w-full items-start gap-2.5 text-left text-sm">
                <span className={cx("flex size-5 shrink-0 items-center justify-center border transition-colors", qty ? "border-accent bg-accent text-white" : "border-line-strong")}>{!!qty && <Check size={13} />}</span>
                <span className="min-w-0 flex-1 leading-5">
                  <span className="text-fg-faint tabular-nums">{left(i)}× </span>
                  {i.product_name}
                  {i.options && <span className="text-fg-faint"> · {i.options}</span>}
                  <span className="block text-xs text-fg-faint">{clock(i.created_at)}</span>
                </span>
              </button>
              {!!qty && left(i) > 1 && (
                <div className="mt-2 ml-7 flex w-fit items-center border border-line">
                  <button onClick={() => change(i, -1)} aria-label={`Menos ${i.product_name}`} className="flex size-8 items-center justify-center text-fg-muted hover:text-accent">
                    <Minus size={14} />
                  </button>
                  <span className="w-14 text-center text-sm tabular-nums">
                    {qty} <span className="text-xs text-fg-faint">de {left(i)}</span>
                  </span>
                  <button onClick={() => change(i, 1)} aria-label={`Mais ${i.product_name}`} className="flex size-8 items-center justify-center text-fg-muted hover:text-accent">
                    <Plus size={14} />
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

type PayLine = { key: number; method: PaymentMethod; amount: string };
let payKey = 1;

/**
 * Receber conta: painel ao lado dos itens (que continuam visíveis e editáveis), com o total sempre à vista.
 * Desconto, taxa de serviço (editável), gorjeta só anotada e uma ou mais formas de pagamento.
 * O valor de cada pagamento é digitado; pagou a mais vira troco.
 */
function ReceivePanel({
  order,
  active,
  printers,
  onClose,
  onPrintBill,
  onClosed,
}: {
  order: Order;
  active: boolean;
  printers: BillPrinter[];
  onClose: () => void;
  onPrintBill: (e: React.MouseEvent<HTMLElement>) => void;
  onClosed: (change: number, prints: PrintResult[] | null) => void;
}) {
  const [methods, setMethods] = useState<PaymentMethod[] | null>(null);
  const [servicePct, setServicePct] = useState("");
  const [service, setService] = useState(false);
  const [discount, setDiscount] = useState("");
  const [percent, setPercent] = useState(false);
  const [tip, setTip] = useState("");
  const [lines, setLines] = useState<PayLine[]>([]);
  const [printer, setPrinter] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const [cashOpen, setCashOpen] = useState<boolean | null>(null);
  useEffect(() => {
    api<{ open: unknown }>("/cash").then((c) => setCashOpen(!!c.open), () => setCashOpen(true));
    api<PaymentMethod[]>("/payment-methods").then(setMethods, (e) => setError(e.message));
    api<Settings>("/settings").then((s) => {
      setServicePct(String(s.service_percent || 10));
      setService(s.service_auto && s.service_percent > 0);
    });
  }, []);

  const subtotal = order.subtotal_cents ?? 0;
  const discountCents = Math.min(subtotal, percent ? Math.round((subtotal * (parseFloat(discount.replace(",", ".")) || 0)) / 100) : cents(discount));
  const pct = Math.min(30, parseFloat(servicePct.replace(",", ".")) || 0);
  const serviceCents = service ? Math.round((subtotal * pct) / 100) : 0;
  const total = subtotal - discountCents + serviceCents;
  const advances = order.advances?.filter((a) => !a.canceled_at) ?? [];
  const advanced = order.paid_cents ?? 0;
  const due = total - advanced; // o que faltava antes dos pagamentos de agora
  const paid = lines.reduce((s, l) => s + cents(l.amount), 0);
  const rest = due - paid;
  const change = Math.max(0, -rest);
  const ready = (lines.length > 0 || advanced > 0) && rest <= 0 && cashOpen !== false;
  const cashMethod = methods?.find((m) => m.kind === "dinheiro");
  const others = methods?.filter((m) => m !== cashMethod) ?? [];

  // A forma entra com o valor em branco: o caixa digita quanto foi pago nela (Enter vazio preenche o que falta).
  const add = (m: PaymentMethod) => setLines((ls) => [...ls, { key: payKey++, method: m, amount: "" }]);
  const restBefore = (key: number) => Math.max(0, due - lines.filter((l) => l.key !== key).reduce((s, l) => s + cents(l.amount), 0));

  async function confirm() {
    setBusy(true);
    setError("");
    try {
      const res = await api<{ change_cents: number; prints: PrintResult[] | null }>(`/orders/${order.id}/close`, {
        method: "POST",
        body: {
          discount_cents: discountCents,
          service_cents: serviceCents,
          tip_cents: cents(tip),
          printer_id: printer || printers[0]?.id || 0,
          payments: lines.filter((l) => cents(l.amount) > 0).map((l) => ({ method_id: l.method.id, amount_cents: cents(l.amount) })),
        },
      });
      onClosed(res.change_cents, res.prints);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  // 1 = dinheiro, 2–9 = as outras formas na ordem da lista; Ctrl+Enter confirma; Esc fecha o painel.
  const keys: Record<string, () => void> = { "ctrl+enter": () => ready && !busy && confirm(), escape: onClose };
  [cashMethod, ...others].filter(Boolean).slice(0, 9).forEach((m, i) => (keys[String(i + 1)] = () => add(m!)));
  useHotkeys(keys, active);

  const field = "h-9 border-b border-line bg-transparent text-right tabular-nums outline-none focus:border-accent";

  return (
    <aside className="entra flex h-full flex-col border border-line bg-surface-0 lg:border-y-0 lg:border-r-0">
      {/* O que importa no topo: quanto ainda falta receber. */}
      <div className="border-b border-line p-5">
        <div className="flex items-center justify-between gap-4">
          <p className="label text-[0.6rem] text-accent">
            Receber · Mesa {pad(order.table_number)} <span className="text-fg-faint">· #{order.id}</span>
          </p>
          <IconButton label="Fechar recebimento (Esc)" onClick={onClose} className="size-9">
            <X size={15} />
          </IconButton>
        </div>
        <p className="label mt-3 text-[0.56rem] text-fg-faint">{rest > 0 ? "Falta receber" : change > 0 ? "Troco" : "Conta paga"}</p>
        <div className="mt-1 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
          <p className={cx("font-display text-5xl font-light tabular-nums", rest > 0 ? "text-accent" : "text-success")}>{money(rest > 0 ? rest : change)}</p>
          <div className="space-y-1 text-sm">
            <div className="flex items-center justify-end gap-2">
              <span className="text-fg-muted">Desconto</span>
              <span className="flex border border-line">
                {[false, true].map((p) => (
                  <button key={String(p)} onClick={() => setPercent(p)} className={cx("label px-2 py-1 text-[0.56rem]", percent === p ? "bg-surface-3 text-fg" : "text-fg-faint")}>
                    {p ? "%" : "R$"}
                  </button>
                ))}
              </span>
              <input inputMode="decimal" value={discount} onChange={(e) => setDiscount(e.target.value.replace(/[^\d,.]/g, ""))} placeholder="0" aria-label="Desconto" className={cx(field, "w-16")} />
            </div>
            <div className="flex items-center justify-end gap-2">
              <Switch checked={service} onChange={setService} label="Taxa de serviço" />
              <span className="text-fg-muted">Serviço</span>
              <input inputMode="decimal" value={servicePct} onChange={(e) => setServicePct(e.target.value.replace(/[^\d,.]/g, "").slice(0, 4))} aria-label="Percentual do serviço" className={cx(field, "w-12")} />
              <span className="text-fg-faint">%</span>
            </div>
          </div>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {(error || cashOpen === false) && (
          <div className="border-b border-line p-5 pb-3">
            <Alert>{error}</Alert>
            {cashOpen === false && (
              <div role="alert" className="flex items-center gap-3 border-l-2 border-warning bg-warning/10 px-4 py-3 text-sm">
                <span className="flex-1">O caixa está fechado.</span>
                <Link to="/caixa" className="label shrink-0 text-[0.6rem] text-warning hover:text-fg">
                  Abrir caixa
                </Link>
              </div>
            )}
          </div>
        )}

        <PanelSection title="Conta">
          <dl className="space-y-1.5 text-sm">
            <SumRow label={`Subtotal · ${order.items.reduce((s, i) => s + left(i), 0)} itens`} value={money(subtotal)} />
            {discountCents > 0 && <SumRow label="Desconto" value={`− ${money(discountCents)}`} tone="text-accent" />}
            {serviceCents > 0 && <SumRow label={`Serviço · ${pct}%`} value={money(serviceCents)} />}
            <div className="flex justify-between border-t border-line pt-2 text-base">
              <dt>Total</dt>
              <dd className="font-display tabular-nums">{money(total)}</dd>
            </div>
            {advances.map((a) => (
              <SumRow key={a.id} label={`Adiantado · ${a.method_name} · ${clock(a.created_at)}`} value={`− ${money(a.amount_cents)}`} tone="text-success" />
            ))}
          </dl>
        </PanelSection>

        <PanelSection title="Ajustes">
          <div className="space-y-2 text-sm">
            <div className="flex items-center justify-between gap-4">
              <span className="text-fg-muted">
                Gorjeta <span className="text-xs text-fg-faint">· fora do total</span>
              </span>
              <input inputMode="decimal" value={tip} onChange={(e) => setTip(e.target.value.replace(/[^\d,.]/g, ""))} placeholder="0,00" aria-label="Gorjeta" className={cx(field, "w-24")} />
            </div>
          </div>
        </PanelSection>

        <PanelSection title="Pagamento" right={paid > 0 ? <span className="text-xs text-fg-muted tabular-nums">{money(paid)}</span> : undefined}>
          {!methods ? (
            <Loading />
          ) : (
            <div className="grid grid-cols-2 gap-2">
              {cashMethod && (
                <button type="button" onClick={() => add(cashMethod)} className="flex h-12 items-center gap-2.5 border border-line bg-surface-2 px-3 text-fg-muted transition-colors duration-300 hover:border-accent hover:text-fg">
                  <Banknote size={16} strokeWidth={1.5} />
                  <span className="label flex-1 truncate text-left text-[0.62rem]">{cashMethod.name}</span>
                  <Kbd>1</Kbd>
                </button>
              )}
              {others.length > 0 && (
                <div className={cx(!cashMethod && "col-span-2")}>
                  <Combobox<number>
                    label="Outras formas de pagamento"
                    icon={<Wallet size={16} strokeWidth={1.5} className="shrink-0 text-fg-muted" />}
                    options={others.map((m, i) => ({ value: m.id, label: m.name, kbd: i < 8 ? String(i + 2) : undefined }))}
                    value={undefined}
                    onChange={(id) => add(others.find((o) => o.id === id)!)}
                    placeholder="Outras formas"
                  />
                </div>
              )}
            </div>
          )}

          {lines.length > 0 && (
            <ul className="mt-3 space-y-2">
              {lines.map((l) => (
                <li key={l.key} className="flex items-center gap-3 border-l-2 border-accent bg-surface-2/70 py-2 pr-2 pl-3" style={{ animation: "entra .35s var(--ease-out-soft) both" }}>
                  <span className="min-w-0 flex-1 truncate text-sm">{l.method.name}</span>
                  <span className="text-sm text-fg-faint">R$</span>
                  <input
                    autoFocus
                    inputMode="decimal"
                    value={l.amount}
                    placeholder={typed(restBefore(l.key))}
                    onChange={(e) => setLines((ls) => ls.map((x) => (x.key === l.key ? { ...x, amount: e.target.value.replace(/[^\d,.]/g, "") } : x)))}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.ctrlKey && !l.amount) setLines((ls) => ls.map((x) => (x.key === l.key ? { ...x, amount: typed(restBefore(l.key)) } : x)));
                    }}
                    aria-label={`Valor em ${l.method.name}`}
                    className="h-9 w-28 border border-line bg-surface-1 px-2 text-right font-display tabular-nums outline-none placeholder:text-fg-faint/60 focus:border-accent"
                  />
                  <IconButton label="Remover" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} className="size-9">
                    <X size={15} />
                  </IconButton>
                </li>
              ))}
            </ul>
          )}
          {lines.length > 0 && (
            <p className="mt-2 hidden text-[0.7rem] text-fg-faint md:block">
              <Kbd>↵</Kbd> com o campo vazio preenche o que falta
            </p>
          )}
        </PanelSection>
      </div>

      <div className="space-y-3 border-t border-line p-5">
        {printers.length > 1 && (
          <div>
            <p className="label mb-1.5 flex items-center gap-1.5 text-[0.56rem] text-fg-faint">
              <Printer size={12} /> Comprovante em
            </p>
            <Combobox<number> label="Comprovante em" options={printers.map((p) => ({ value: p.id, label: p.name }))} value={printer || printers[0].id} onChange={setPrinter} />
          </div>
        )}
        <div className="flex gap-2">
          <Button size="lg" variant="outline" onClick={onPrintBill} className="px-4" title="Imprimir a conta para o cliente conferir">
            <Printer size={16} /> Pré-conta
          </Button>
          <Button size="lg" className="min-w-0 flex-1 justify-between px-5" onClick={confirm} loading={busy} disabled={!ready}>
            <span>Receber</span>
            {ready && <Kbd>Ctrl ↵</Kbd>}
          </Button>
        </div>
      </div>
    </aside>
  );
}

const PANEL_KEY = "comandix.painel";

/** Publica no CSS a largura guardada do painel de receber. */
function applyPanelWidth(px: number) {
  document.documentElement.style.setProperty("--painel", `${px}px`);
}

/** Alça na borda esquerda do painel de receber: arrastar muda a largura, que fica guardada no aparelho. */
function PanelResizer() {
  useEffect(() => {
    const saved = Number(localStorage.getItem(PANEL_KEY));
    if (saved) applyPanelWidth(saved);
  }, []);
  const set = (px: number) => {
    const w = Math.round(Math.max(380, Math.min(px, window.innerWidth - 416)));
    applyPanelWidth(w);
    localStorage.setItem(PANEL_KEY, String(w));
  };
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Largura do painel"
      tabIndex={0}
      title="Arraste para mudar a largura"
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && set(window.innerWidth - e.clientX)}
      onKeyDown={(e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        e.stopPropagation();
        set(window.innerWidth - e.currentTarget.getBoundingClientRect().left + (e.key === "ArrowLeft" ? 24 : -24));
      }}
      className="absolute inset-y-0 -left-1.5 z-30 hidden w-3 cursor-col-resize touch-none outline-none after:absolute after:inset-y-0 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:bg-transparent after:transition-colors hover:after:bg-accent focus-visible:after:bg-accent active:after:bg-accent lg:block"
    />
  );
}

function PanelSection({ title, right, children }: { title: string; right?: ReactNode; children: ReactNode }) {
  return (
    <section className="border-b border-line p-5 last:border-b-0">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="label text-[0.6rem] text-fg-faint">{title}</h3>
        {right}
      </div>
      {children}
    </section>
  );
}

function SumRow({ label, value, tone = "text-fg-muted" }: { label: string; value: string; tone?: string }) {
  return (
    <div className={cx("flex justify-between gap-4", tone)}>
      <dt className="min-w-0 truncate">{label}</dt>
      <dd className="shrink-0 tabular-nums">{value}</dd>
    </div>
  );
}

/** Parte da conta paga com a mesa aberta: receber, ver e cancelar (devolver). Abate no Receber. */
function AdvancesSheet({ order, onChange, onPrints, onClose }: { order: Order; onChange: (o: Order) => void; onPrints: (p: PrintResult[] | null) => void; onClose: () => void }) {
  const toast = useToast();
  const [methods, setMethods] = useState<PaymentMethod[]>([]);
  const [method, setMethod] = useState<number>();
  const [amount, setAmount] = useState("");
  const [payer, setPayer] = useState("");
  const [canceling, setCanceling] = useState<number | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api<PaymentMethod[]>("/payment-methods").then((list) => {
      setMethods(list);
      setMethod(list[0]?.id);
    }, (e) => setError(e.message));
  }, []);

  const subtotal = order.subtotal_cents ?? 0;
  const paid = order.paid_cents ?? 0;
  const due = Math.max(0, subtotal - paid);
  const value = amount ? cents(amount) : due;

  async function run(path: string, body: unknown, done: string, scope?: string) {
    setBusy(true);
    setError("");
    try {
      const res = await api<Order | { order: Order; prints: PrintResult[] | null; replayed?: boolean }>(path, { method: "POST", body });
      if (scope) settleKey(scope);
      if ("order" in res) {
        onChange(res.order);
        onPrints(res.prints);
        toast(res.replayed ? "Esse adiantamento já estava registrado" : done);
      } else {
        onChange(res);
        toast(done);
      }
      setAmount("");
      setPayer("");
      setCanceling(null);
      setReason("");
    } catch (e) {
      if (scope) settleKey(scope, e);
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const receive = () => !busy && run(`/orders/${order.id}/advances`, { key: pendingKey(`adiantamento_${order.id}`), method_id: method, amount_cents: value, payer_name: payer }, `Adiantamento de ${money(value)} recebido`, `adiantamento_${order.id}`);

  return (
    <Sheet
      open
      fill
      onClose={onClose}
      kicker={`Mesa ${pad(order.table_number)}`}
      title="Adiantamentos"
      footer={
        <Button size="lg" className="w-full justify-between" loading={busy} onClick={receive}>
          <span>Receber adiantamento</span>
          <span className="tabular-nums">{money(value)}</span>
        </Button>
      }
    >
      <Alert>{error}</Alert>
      <dl className="grid shrink-0 grid-cols-3 border border-line">
        <Info label="Conta" value={money(subtotal)} />
        <Info label="Adiantado" value={money(paid)} tone={paid > 0 ? "text-success" : undefined} />
        <Info label="Falta" value={money(due)} tone="text-accent" />
      </dl>

      <form
        className="mt-6 grid shrink-0 grid-cols-2 gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          receive();
        }}
      >
        <label className="col-span-2">
          <span className="label mb-2 block text-[0.6rem] text-fg-faint">Nome</span>
          <input
            autoFocus
            maxLength={60}
            value={payer}
            onChange={(e) => setPayer(e.target.value)}
            placeholder="Quem adiantou"
            className="h-12 w-full border border-line bg-surface-2 px-3.5 outline-none placeholder:text-fg-faint/60 focus:border-accent"
          />
        </label>
        <div>
          <p className="label mb-2 text-[0.6rem] text-fg-faint">Forma</p>
          <Combobox<number> label="Forma do adiantamento" options={methods.map((m) => ({ value: m.id, label: m.name }))} value={method} onChange={setMethod} />
        </div>
        <label>
          <span className="label mb-2 block text-[0.6rem] text-fg-faint">Valor</span>
          <input
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/[^\d,.]/g, ""))}
            placeholder={typed(due)}
            className="h-12 w-full border border-line bg-surface-2 px-3.5 text-right font-display tabular-nums outline-none placeholder:text-fg-faint/60 focus:border-accent"
          />
        </label>
        <button type="submit" hidden aria-hidden tabIndex={-1} />
      </form>

      <p className="label mt-8 mb-2 shrink-0 text-fg-faint">Recebidos</p>
      {!order.advances?.length ? (
        <p className="border-y border-line py-4 text-sm text-fg-faint">Nenhum adiantamento nesta mesa.</p>
      ) : (
        <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto border-y border-line">
          {order.advances.map((a) => (
            <li key={a.id} className="py-3">
              <div className={cx("flex items-center gap-3", a.canceled_at && "opacity-50")}>
                <div className="min-w-0 flex-1">
                  <p className={cx("truncate text-sm", a.canceled_at && "line-through")}>{a.payer_name || a.method_name}</p>
                  <p className="mt-0.5 truncate text-xs text-fg-faint">
                    {a.payer_name && `${a.method_name} · `}
                    {a.created_by.split(" ")[0]} · {clock(a.created_at)}
                    {a.canceled_at && ` · cancelado${a.canceled_by ? ` por ${a.canceled_by.split(" ")[0]}` : ""}${a.cancel_reason ? `: ${a.cancel_reason}` : ""}`}
                  </p>
                </div>
                <span className="font-display tabular-nums">{money(a.amount_cents)}</span>
                {!a.canceled_at && (
                  <Button variant="danger" className="h-9 px-3" onClick={() => (setCanceling(a.id), setReason(""))}>
                    Cancelar
                  </Button>
                )}
              </div>
              {canceling === a.id && (
                <div className="mt-3 flex items-center gap-2">
                  <input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !busy && run(`/orders/${order.id}/advances/${a.id}/cancel`, { reason }, `Adiantamento cancelado: devolva ${money(a.amount_cents)}`)} placeholder="Motivo (opcional)" className="h-10 min-w-0 flex-1 border-b border-line bg-transparent px-1 text-sm outline-none placeholder:text-fg-faint focus:border-accent" />
                  <Button className="h-10 px-3" loading={busy} onClick={() => run(`/orders/${order.id}/advances/${a.id}/cancel`, { reason }, `Adiantamento cancelado: devolva ${money(a.amount_cents)}`)}>
                    Confirmar
                  </Button>
                  <Button variant="ghost" className="h-10 px-3" onClick={() => setCanceling(null)}>
                    Voltar
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  );
}

/** Cancela a mesa inteira, com motivo opcional; sem nada na conta, só libera. */
function CancelTableSheet({ order, showMoney, onClose, onDone }: { order: Order; showMoney: boolean; onClose: () => void; onDone: (prints: PrintResult[] | null, refund: number) => void }) {
  const live = order.items.filter((i) => left(i) > 0);
  const advances = order.advances?.filter((a) => !a.canceled_at) ?? [];
  const refund = advances.reduce((s, a) => s + a.amount_cents, 0);
  const hasAdvances = advances.length > 0;
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function cancel() {
    setBusy(true);
    setError("");
    try {
      if (live.length || hasAdvances) onDone((await api<{ prints: PrintResult[] | null }>(`/orders/${order.id}/cancel`, { method: "POST", body: { reason, cancel_advances: hasAdvances } })).prints, refund);
      else {
        await api(`/orders/${order.id}/release`, { method: "POST" });
        onDone(null, 0);
      }
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <Sheet
      open
      onClose={onClose}
      kicker={`Mesa ${pad(order.table_number)}`}
      title="Cancelar mesa"
      footer={
        <Button size="lg" className="w-full" onClick={cancel} loading={busy} disabled={hasAdvances && !showMoney}>
          <Ban size={16} /> {hasAdvances ? "Confirmar cancelamento" : `Cancelar mesa ${pad(order.table_number)}`}
        </Button>
      }
    >
      <Alert>{error}</Alert>
      {hasAdvances && (
        <div role="alert" className="mb-6 border-l-2 border-warning bg-warning/10 px-4 py-3 text-sm">
          {showMoney ? (
            <>
              Esta mesa tem {advances.length === 1 ? "1 adiantamento" : `${advances.length} adiantamentos`} de {money(refund)}. Ao confirmar, {advances.length === 1 ? "ele será cancelado" : "eles serão cancelados"}: devolva o valor ao cliente.
            </>
          ) : (
            "Esta mesa tem adiantamentos. Só o caixa ou o gerente pode cancelar."
          )}
        </div>
      )}
      {live.length === 0 ? (
        !hasAdvances && <p className="text-sm text-fg-muted">Não há nada na conta. A mesa será liberada.</p>
      ) : (
        <>
          <p className="label mb-3 text-fg-faint">Motivo</p>
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Opcional" className="h-11 w-full border-b border-line bg-transparent px-1 text-sm outline-none placeholder:text-fg-faint focus:border-accent" />
        </>
      )}
    </Sheet>
  );
}

type Line = { key: number; productId: number; qty: number; notes: string; options?: number[] }; // options: complementos escolhidos
const sameOptions = (a: number[] = [], b: number[] = []) => a.length === b.length && a.every((x) => b.includes(x));
const sumQty = (ls: Line[]) => ls.reduce((s, l) => s + l.qty, 0);

function toggleNote(notes: string, chip: string) {
  const parts = notes.split(",").map((p) => p.trim()).filter(Boolean);
  const has = parts.some((p) => normalize(p) === normalize(chip));
  return (has ? parts.filter((p) => normalize(p) !== normalize(chip)) : [...parts, chip.toLowerCase()]).join(", ");
}

let nextKey = 1;

/** Rascunho do aparelho: o que já foi salvo (vai para a conferência) e a leva sendo montada. */
type Draft = { lines: Line[]; batch: Line[]; sendKey?: string }; // sendKey: envio sem resposta confirmada
function loadDraft(key: string): Draft {
  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? "null");
    const d: Draft = Array.isArray(raw) ? { lines: raw, batch: [] } : { lines: raw?.lines ?? [], batch: raw?.batch ?? [], sendKey: raw?.sendKey };
    nextKey = Math.max(nextKey, ...[...d.lines, ...d.batch].map((l) => l.key + 1));
    return d;
  } catch {
    return { lines: [], batch: [] };
  }
}

/** Junta a leva no que já foi salvo: mesmo produto, complementos e observação viram uma linha só. */
/** Pedido a caminho de outra mesa: a tela seguinte o assume e soma com o rascunho que já houver lá. */
let moving: { draft: Draft; review: boolean } | null = null;

function joinDrafts(a: Draft, b: Draft): Draft {
  const fresh = (ls: Line[]) => ls.map((l) => ({ ...l, key: nextKey++ }));
  return { lines: merge(a.lines, fresh(b.lines)), batch: merge(a.batch, fresh(b.batch)), sendKey: a.sendKey ?? b.sendKey };
}

function merge(lines: Line[], batch: Line[]) {
  const out = [...lines];
  for (const b of batch) {
    const i = out.findIndex((l) => l.productId === b.productId && sameOptions(l.options, b.options) && l.notes.trim() === b.notes.trim());
    if (i < 0) out.push({ ...b, notes: b.notes.trim() });
    else out[i] = { ...out[i], qty: out[i].qty + b.qty };
  }
  return out;
}

function AddItems({
  orderId,
  tableNumber,
  showMoney,
  onClose,
  onMove,
  onSent,
}: {
  orderId: number | null; // nulo: mesa livre, que só abre quando este pedido for lançado
  tableNumber: number;
  showMoney: boolean;
  onClose: () => void;
  onMove: (table: number) => void;
  onSent: (o: Order, count: number, prints: PrintResult[] | null) => void;
}) {
  const [products, setProducts] = useState<Product[] | null>(null);
  const [category, setCategory] = useState("Todos");
  const [query, setQuery] = useState("");
  // Rascunho salvo no aparelho: fechar a janela sem querer não perde o que já foi anotado.
  // A chave não muda com a tela aberta, mesmo que outro garçom abra a mesa nesse meio-tempo.
  const freeKey = `comandix.rascunho.mesa.${tableNumber}`;
  const [draftKey] = useState(() => (orderId ? `comandix.rascunho.${orderId}` : freeKey));
  const [draft, setDraft] = useState<Draft>(() => {
    let d = loadDraft(draftKey);
    if (draftKey !== freeKey) d = joinDrafts(d, loadDraft(freeKey)); // anotado com a mesa livre, que abriu depois
    return moving ? joinDrafts(d, moving.draft) : d;
  });
  const [changing, setChanging] = useState(false);
  const { lines, batch } = draft;
  useEffect(() => {
    if (lines.length || batch.length) localStorage.setItem(draftKey, JSON.stringify(draft));
    else localStorage.removeItem(draftKey);
  }, [draft, lines.length, batch.length, draftKey]);
  // Abas: Lançar (salva cada leva com a sua observação) e Conferir (edita o que foi salvo e manda para a mesa).
  const [step, setStep] = useState<"montar" | "conferir">(() => (moving?.review ? "conferir" : "montar"));
  useEffect(() => {
    moving = null;
    if (draftKey !== freeKey) localStorage.removeItem(freeKey);
  }, [draftKey, freeKey]);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [hi, setHi] = useState(0); // produto destacado pelas setas
  const [reviewHi, setReviewHi] = useState(0); // linha destacada na conferência
  const search = useRef<HTMLInputElement>(null);
  // Produto com complementos: abre a escolha antes de entrar na leva (key: trocando as opções de uma linha).
  // send: veio do Enter, então já segue para a conferência ao confirmar.
  const [picking, setPicking] = useState<{ productId: number; ids: number[]; key?: number; send?: boolean } | null>(null);
  const [inList, setInList] = useState(false); // Enter saiu da busca: as setas e o Enter agem na lista
  // Item selecionado pelo Enter: passa pela quantidade e pela observação até ir para a conferência.
  const [flow, setFlow] = useState<{ productId: number; options?: number[]; stage: "qtd" | "obs" } | null>(null);
  const [flowQty, setFlowQty] = useState("1");
  const [notesOpen, setNotesOpen] = useState<number[]>([]); // produtos com a observação aberta
  const toggleNotes = (id: number) => setNotesOpen((o) => (o.includes(id) ? o.filter((x) => x !== id) : [...o, id]));

  useEffect(() => {
    api<Product[]>("/products").then(setProducts).catch((e) => setError(e.message));
  }, []);

  const byId = useMemo(() => new Map((products ?? []).map((p) => [p.id, p])), [products]);
  const categories = useMemo(() => ["Todos", ...new Set((products ?? []).map((p) => p.category))], [products]);
  const visible = (products ?? []).filter((p) => (category === "Todos" || p.category === category) && normalize(p.name).includes(normalize(query.trim())));
  const count = sumQty(lines);
  const batchCount = sumQty(batch);
  const total = (ls: Line[]) =>
    ls.reduce((s, l) => {
      const p = byId.get(l.productId);
      return s + (p ? l.qty * unitPrice(p, l.options) : 0);
    }, 0);

  const setBatch = (fn: (b: Line[]) => Line[]) => setDraft((d) => ({ ...d, batch: fn(d.batch).filter((l) => l.qty > 0) }));
  const setLines = (fn: (ls: Line[]) => Line[]) => setDraft((d) => ({ ...d, lines: fn(d.lines).filter((l) => l.qty > 0) }));

  /** + no produto: com complementos, escolhe antes; sem, soma na leva. */
  const choose = (productId: number) => {
    if (byId.get(productId)?.groups.length) return setPicking({ productId, ids: [] });
    setBatch((b) => {
      const i = b.findIndex((l) => l.productId === productId);
      if (i < 0) return [...b, { key: nextKey++, productId, qty: 1, notes: "" }];
      return b.map((l, j) => (j === i ? { ...l, qty: l.qty + 1 } : l));
    });
  };
  /** − no produto: tira uma unidade da última linha dele na leva. */
  const less = (productId: number) =>
    setBatch((b) => {
      const i = b.findLastIndex((l) => l.productId === productId);
      return b.map((l, j) => (j === i ? { ...l, qty: l.qty - 1 } : l));
    });
  function confirmPick() {
    if (!picking) return;
    const { productId, ids, key, send: sendNow } = picking;
    if (key !== undefined) {
      const swap = (ls: Line[]) => ls.map((l) => (l.key === key ? { ...l, options: ids } : l));
      setDraft((d) => ({ ...d, lines: swap(d.lines), batch: swap(d.batch) }));
    } else {
      setBatch((b) => {
        const i = b.findIndex((l) => l.productId === productId && sameOptions(l.options, ids));
        if (i < 0) return [...b, { key: nextKey++, productId, qty: 1, notes: "", options: ids }];
        return b.map((l, j) => (j === i ? { ...l, qty: l.qty + 1 } : l));
      });
      if (sendNow) {
        const same = batch.find((l) => l.productId === productId && sameOptions(l.options, ids));
        setFlowQty(String(same ? same.qty + 1 : 1));
        setFlow({ productId, options: ids, stage: "qtd" });
      }
    }
    setPicking(null);
  }
  const picked = picking ? byId.get(picking.productId) : undefined;
  /** Salvar: a leva entra na lista e a tela fica livre para o mesmo item com outra observação. */
  const save = () => setDraft((d) => ({ ...d, lines: merge(d.lines, d.batch), batch: [] }));
  const editBatch = (key: number, patch: Partial<Line>) => setBatch((b) => b.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const editLine = (key: number, patch: Partial<Line>) => {
    const next = lines.map((l) => (l.key === key ? { ...l, ...patch } : l)).filter((l) => l.qty > 0);
    setLines(() => next);
  };
  /** Ir para Conferir leva junto o que está aberto: nada fica para trás sem querer. */
  const openTab = (tab: "montar" | "conferir") => {
    if (tab === "conferir") save();
    setStep(tab);
  };

  function moveTo(table: number) {
    moving = { draft, review: step === "conferir" };
    localStorage.removeItem(draftKey);
    onMove(table);
  }

  async function send() {
    setSending(true);
    setError("");
    // O mesmo código vale até o servidor confirmar: se a resposta se perder, enviar de novo não lança em dobro.
    // Vai para o aparelho antes do envio, para valer mesmo se a tela fechar no meio.
    const key = draft.sendKey ?? newSendKey();
    const sending = { ...draft, sendKey: key };
    localStorage.setItem(draftKey, JSON.stringify(sending));
    setDraft(sending);
    try {
      const res = await api<{ order: Order; prints: PrintResult[] | null }>(orderId ? `/orders/${orderId}/items` : `/tables/${tableNumber}/items`, {
        method: "POST",
        body: { key, items: lines.map((l) => ({ product_id: l.productId, quantity: l.qty, notes: l.notes, option_ids: l.options ?? [] })) },
      });
      localStorage.removeItem(draftKey);
      onSent(res.order, count, res.prints);
    } catch (e) {
      // Ex.: o gerente desativou um produto enquanto o pedido era montado.
      setError((e as Error).message);
      // O envio anterior entrou e o rascunho mudou depois: o aviso já foi dado, o próximo envio é um pedido novo.
      if ((e as ApiError).status === 422) setDraft((d) => ({ ...d, sendKey: undefined }));
      api<Product[]>("/products").then(setProducts);
    } finally {
      setSending(false);
    }
  }

  /** Volta para a busca limpa, pronta para o próximo item. */
  const nextSearch = () => {
    setQuery("");
    setHi(0);
    setInList(false);
    search.current?.focus();
  };
  /** Linha que o Enter está conduzindo. */
  const flowLine = flow ? batch.findLast((l) => l.productId === flow.productId && sameOptions(l.options, flow.options)) : undefined;
  const typeQty = (text: string) => {
    const v = text.replace(/\D/g, "").slice(0, 3);
    setFlowQty(v);
    if (flowLine && Number(v) > 0) editBatch(flowLine.key, { qty: Number(v) });
  };
  /** Enter num item: selecionado, ele abre a quantidade (com complementos, escolhe antes). */
  const select = (p: Product | undefined) => {
    if (!p) return;
    setInList(false);
    const line = batch.findLast((l) => l.productId === p.id);
    if (!line && p.groups.length) return setPicking({ productId: p.id, ids: [], send: true });
    if (!line) choose(p.id);
    setFlowQty(String(line?.qty ?? 1));
    setFlow({ productId: p.id, options: line?.options, stage: "qtd" });
  };

  // Teclado do PDV. Tab troca de aba. Ctrl+Enter vai para Conferir e, lá, lança. Enter na busca: com um resultado, seleciona;
  // com vários, desce para a lista, onde as setas escolhem. Selecionado: Enter vai da quantidade à observação e à conferência.
  // Fica na janela, antes dos botões: depois de um clique o foco continua no botão, e o Enter não pode repetir o clique.
  useEffect(() => {
    const toList = () => {
      if (visible.length === 1) return select(visible[0]);
      if (!visible.length) return;
      setHi(0);
      setInList(true);
      search.current?.blur();
    };
    // Usou o mouse ou o dedo fora do item selecionado: o Enter volta a salvar a leva.
    const onPointer = (e: PointerEvent) => {
      setInList(false);
      if (!(e.target as Element).closest?.("[data-fluxo]")) setFlow(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (changing) return; // a janela de trocar mesa cuida do próprio teclado
      const el = e.target as HTMLElement;
      if (el.tagName === "SELECT" || e.altKey) return;
      if (flow && e.key === "Escape" && !picking) {
        // Sai do passo a passo; o item continua na leva.
        e.preventDefault();
        e.stopPropagation();
        setFlow(null);
        search.current?.focus();
        return;
      }
      if (inList && !e.ctrlKey && !e.metaKey && (e.key === "Escape" || e.key === "Backspace" || e.key.length === 1)) {
        // Na lista: digitar volta para a busca (a letra entra nela), e Esc volta sem fechar a janela.
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
        }
        setInList(false);
        search.current?.focus();
        return;
      }
      if (e.key === "Tab" && !picking) {
        e.preventDefault();
        e.stopPropagation();
        setFlow(null);
        openTab(step === "conferir" ? "montar" : "conferir");
        return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        if (e.repeat) return; // segurar a tecla não pode atravessar até lançar o pedido
        if (picking) return void (picked && !missing(picked, picking.ids) && confirmPick());
        const note = el.tagName === "INPUT" && el !== search.current;
        if (step === "conferir") return void (!note && count > 0 && !sending && send());
        if (e.ctrlKey || e.metaKey) {
          setFlow(null);
          return void (count + batchCount > 0 && openTab("conferir"));
        }
        if (flow) {
          if (flow.stage === "qtd") {
            setNotesOpen((o) => (o.includes(flow.productId) ? o : [...o, flow.productId]));
            setFlow({ ...flow, stage: "obs" });
          } else {
            setFlow(null);
            save();
            nextSearch();
          }
          return;
        }
        if (el.tagName === "INPUT" && el !== search.current) return void (batchCount && (save(), nextSearch()));
        if (el === search.current && query.trim()) return toList();
        if (inList) return select(visible[Math.min(hi, visible.length - 1)]);
        if (batchCount) return (save(), nextSearch());
        return toList();
      }
      if (e.ctrlKey || e.metaKey || e.shiftKey) return;
      const arrow = e.key === "ArrowLeft" || e.key === "ArrowRight";
      if (picking || (el.tagName === "INPUT" && el !== search.current)) return; // na observação, as setas movem o cursor
      const vertical = e.key === "ArrowUp" || e.key === "ArrowDown";
      if (!arrow && !vertical) return;
      e.preventDefault();
      const dir = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : -1;
      if (step === "conferir") {
        const i = Math.min(reviewHi, lines.length - 1);
        if (vertical) setReviewHi(Math.max(0, Math.min(lines.length - 1, i + dir)));
        else if (lines[i]) editLine(lines[i].key, { qty: lines[i].qty + dir });
      } else {
        const i = Math.min(hi, visible.length - 1);
        if (vertical) setHi(Math.max(0, Math.min(visible.length - 1, i + dir)));
        else if (visible[i]) (dir > 0 ? choose : less)(visible[i].id);
      }
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onPointer, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onPointer, true);
    };
  });

  // Passo da observação: o cursor já vai para o campo da linha selecionada.
  useEffect(() => {
    if (flow?.stage === "obs") document.querySelector<HTMLInputElement>("[data-fluxo-linha] input")?.focus();
  }, [flow?.stage]);

  // A linha destacada pelas setas acompanha a rolagem.
  useEffect(() => {
    document.querySelector("[data-destaque]")?.scrollIntoView({ block: "nearest" });
  }, [hi, reviewHi, step]);

  // Esc na busca: limpa antes de fechar.
  function onSearchKey(e: ReactKeyboardEvent<HTMLInputElement>) {
    if (e.key === "Escape" && query) {
      e.stopPropagation();
      setQuery("");
      setHi(0);
    }
  }

  return (
    <>
    <Sheet
      open
      wide
      tall
      full
      swipe={picking ? undefined : { left: step === "montar" ? () => (setFlow(null), openTab("conferir")) : undefined, right: step === "conferir" ? () => openTab("montar") : undefined }}
      onClose={() => (changing ? setChanging(false) : picking ? setPicking(null) : onClose())}
      kicker={`Mesa ${pad(tableNumber)}`}
      title={picked ? picked.name : "Pedido"}
      footerClass={step === "montar" && !picking ? "some-no-teclado" : undefined}
      heading={
        picked ? undefined : (
          <div className="flex min-w-0 items-baseline gap-3">
            <button type="button" onClick={() => setChanging(true)} aria-label={`Mesa ${pad(tableNumber)}: trocar mesa`} className="display flex items-center gap-1 text-3xl hover:text-accent">
              Mesa {pad(tableNumber)} <ChevronDown size={18} className="text-accent" />
            </button>
            <span className="label text-fg-faint">Pedido</span>
          </div>
        )
      }
      footer={
        picking && picked ? (
          <div className="flex gap-2">
            <Button size="lg" variant="outline" onClick={() => setPicking(null)} className="px-4" aria-label="Voltar">
              <ArrowLeft size={16} />
            </Button>
            <Button size="lg" className="min-w-0 flex-1 justify-between" disabled={!!missing(picked, picking.ids)} onClick={confirmPick}>
              <span className="truncate">{missing(picked, picking.ids) || (picking.key !== undefined ? "Trocar" : "Adicionar")}</span>
              {showMoney && !missing(picked, picking.ids) && <span className="tabular-nums">{money(unitPrice(picked, picking.ids))}</span>}
            </Button>
          </div>
        ) : step === "conferir" ? (
          <div className="space-y-3">
            <Alert>{error}</Alert>
            <Button size="lg" className="w-full justify-between" loading={sending} disabled={!count} onClick={send}>
              <span>{count ? "Confirmar e lançar" : "Nada para lançar"}</span>
              {count > 0 && (
                <span className="flex items-center gap-3">
                  {showMoney && <span className="tabular-nums">{money(total(lines))}</span>}
                  <Kbd>↵</Kbd>
                </span>
              )}
            </Button>
            <p className="hidden text-center text-[0.7rem] text-fg-faint md:block">
              <Kbd>↑</Kbd> <Kbd>↓</Kbd> escolhe · <Kbd>←</Kbd> <Kbd>→</Kbd> quantidade · <Kbd>Tab</Kbd> Lançar · <Kbd>Esc</Kbd> fecha
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            <Alert>{error}</Alert>
            {batchCount > 0 ? (
              <Button size="lg" className="w-full justify-between" onClick={save}>
                <span>
                  Salvar · {batchCount} {batchCount === 1 ? "item" : "itens"}
                </span>
                <span className="flex items-center gap-3">
                  {showMoney && <span className="tabular-nums">{money(total(batch))}</span>}
                  {!query.trim() && <Kbd>↵</Kbd>}
                </span>
              </Button>
            ) : (
              <Button size="lg" className="w-full justify-between" disabled={!count} onClick={() => openTab("conferir")}>
                <span>{count ? `Conferir · ${count} ${count === 1 ? "item" : "itens"}` : "Toque nos produtos"}</span>
                <span className="flex items-center gap-3">
                  {count > 0 && showMoney && <span className="tabular-nums">{money(total(lines))}</span>}
                  {count > 0 && <Kbd>Ctrl ↵</Kbd>}
                </span>
              </Button>
            )}
            <p className="hidden text-center text-[0.7rem] text-fg-faint md:block">
              {flow ? (
                <>
                  {flow.stage === "qtd" ? "Digite a quantidade" : "Escreva a observação, se quiser"} · <Kbd>↵</Kbd> {flow.stage === "qtd" ? "observação" : "envia para a conferência"} · <Kbd>Esc</Kbd> sai
                </>
              ) : (
                <>
                  <Kbd>↑</Kbd> <Kbd>↓</Kbd> escolhe · <Kbd>↵</Kbd> seleciona · <Kbd>←</Kbd> <Kbd>→</Kbd> quantidade · <Kbd>Tab</Kbd> Conferir · <Kbd>Esc</Kbd> limpa/fecha
                </>
              )}
            </p>
          </div>
        )
      }
    >
      {!picking && (
        <div className="sticky -top-6 z-10 -mt-2 mb-5 bg-surface-1 pt-2">
          <Tabs
            fill
            value={step}
            onChange={openTab}
            options={[
              { value: "montar", label: "Lançar", count: batchCount || undefined },
              { value: "conferir", label: "Conferir", count: count + batchCount || undefined },
            ]}
          />
        </div>
      )}
      {picking && picked ? (
        <OptionPicker product={picked} value={picking.ids} onChange={(ids) => setPicking({ ...picking, ids })} />
      ) : step === "conferir" ? (
        <Review lines={lines} byId={byId} showMoney={showMoney} count={count} hi={Math.min(reviewHi, lines.length - 1)} onEdit={editLine} onOptions={(l) => setPicking({ productId: l.productId, ids: l.options ?? [], key: l.key })} />
      ) : (
      <>
      <div className="flex h-12 items-center gap-3 border border-line bg-surface-2 px-3.5 transition-colors focus-within:border-accent">
        <Search size={16} className="text-fg-faint" />
        <input
          ref={search}
          // No computador já entra digitando; no celular o teclado não sobe sozinho e a lista fica livre.
          autoFocus={matchMedia("(pointer: fine)").matches}
          value={query}
          onChange={(e) => (setQuery(e.target.value), setHi(0))}
          onFocus={() => setInList(false)}
          onKeyDown={onSearchKey}
          placeholder="Buscar no cardápio"
          aria-label="Buscar no cardápio"
          className="h-full flex-1 bg-transparent outline-none placeholder:text-fg-faint" />
        {query && (
          <button onClick={() => setQuery("")} aria-label="Limpar busca" className="text-fg-faint hover:text-fg">
            <X size={16} />
          </button>
        )}
      </div>

      {categories.length > 2 && (
        <div className="relative mt-3">
          <select
            value={category}
            onChange={(e) => (setCategory(e.target.value), setHi(0))}
            aria-label="Categoria"
            className={cx("h-12 w-full appearance-none border bg-surface-2 pr-10 pl-3.5 outline-none transition-colors focus:border-accent", category === "Todos" ? "border-line text-fg-muted" : "border-accent text-fg")}
          >
            {categories.map((c) => (
              <option key={c} value={c}>
                {c === "Todos" ? "Todas as categorias" : c}
              </option>
            ))}
          </select>
          <ChevronDown size={16} className="pointer-events-none absolute top-1/2 right-3.5 -translate-y-1/2 text-fg-faint" />
        </div>
      )}

      {!products ? (
        <Loading />
      ) : visible.length === 0 ? (
        <p className="py-10 text-center text-sm text-fg-faint">Nada encontrado.</p>
      ) : (
        <ul className="mt-3">
          {visible.map((p, idx) => {
            const mine = batch.filter((l) => l.productId === p.id);
            const qty = sumQty(mine);
            const saved = sumQty(lines.filter((l) => l.productId === p.id));
            return (
              <li
                key={p.id}
                data-destaque={idx === Math.min(hi, visible.length - 1) ? "" : undefined}
                data-fluxo={flow?.productId === p.id ? "" : undefined}
                className={cx(
                  "border-b border-l-2 border-b-line py-3.5 pr-3 pl-3 transition-colors",
                  idx === Math.min(hi, visible.length - 1) ? "border-l-accent bg-surface-2/60" : "border-l-transparent",
                  qty > 0 && "bg-accent/[0.04]",
                )}
              >
                <div className="flex items-center gap-2">
                  {/* Só o + adiciona; com itens na leva, tocar no item abre e fecha a observação. */}
                  <button className="min-w-0 flex-1 text-left" onClick={() => qty > 0 && toggleNotes(p.id)} aria-expanded={qty ? notesOpen.includes(p.id) : undefined}>
                    <p className="text-[0.95rem]">{p.name}</p>
                    <p className="mt-0.5 text-sm text-fg-faint tabular-nums">
                      {priceLabel(p)}
                      {saved > 0 && <span className="text-accent/80"> · {saved} salvo{saved > 1 && "s"}</span>}
                    </p>
                  </button>
                  {qty > 0 && (
                    <>
                      {flow?.productId === p.id && flow.stage === "qtd" ? (
                        <input
                          autoFocus
                          inputMode="numeric"
                          value={flowQty}
                          onFocus={(e) => e.target.select()}
                          onChange={(e) => typeQty(e.target.value)}
                          aria-label={`Quantidade de ${p.name}`}
                          className="h-10 w-14 border border-accent bg-surface-1 text-center font-display text-xl font-light text-accent tabular-nums outline-none"
                        />
                      ) : (
                        <span className="w-8 text-center font-display text-xl font-light text-accent tabular-nums">{qty}</span>
                      )}
                      <button
                        onClick={() => less(p.id)}
                        aria-label={`Menos ${p.name}`}
                        className="flex size-10 items-center justify-center border border-accent text-accent transition-colors active:scale-95 hover:bg-accent/10"
                      >
                        <Minus size={16} />
                      </button>
                    </>
                  )}
                  <button
                    onClick={() => choose(p.id)}
                    aria-label={`Adicionar ${p.name}`}
                    className={cx("flex size-10 items-center justify-center border transition-colors duration-300 active:scale-95", qty ? "border-accent bg-accent text-white" : "border-accent text-accent hover:bg-accent hover:text-white")}
                  >
                    <Plus size={16} />
                  </button>
                </div>

                {/* A leva deste produto: só a observação (e os complementos); quantidade fica no topo.
                    Recolhida, mostra só o resumo; tocar no item abre para editar. */}
                {qty > 0 && !notesOpen.includes(p.id) && mine.some((l) => l.notes || l.options?.length) && (
                  <button onClick={() => toggleNotes(p.id)} className="mt-2 flex w-full items-center gap-2 text-left text-sm">
                    <span className="min-w-0 flex-1 truncate">
                      {mine
                        .map((l) => [p.groups.length ? optionsLabel(p, l.options) : "", l.notes].filter(Boolean).join(" · "))
                        .filter(Boolean)
                        .map((t, i) => (
                          <span key={i} className="text-orange">
                            {i > 0 && " / "}
                            {t}
                          </span>
                        ))}
                    </span>
                    <ChevronDown size={14} className="shrink-0 text-fg-faint" />
                  </button>
                )}
                {notesOpen.includes(p.id) && mine.map((l) => (
                  <div key={l.key} data-fluxo-linha={l === flowLine && flow?.stage === "obs" ? "" : undefined} className="mt-3 border-l-2 border-orange bg-surface-2/70 p-3" style={{ animation: "entra .35s var(--ease-out-soft) both" }}>
                    {p.groups.length > 0 && (
                      <button onClick={() => setPicking({ productId: p.id, ids: l.options ?? [], key: l.key })} className="mb-2 flex w-full items-baseline gap-2 text-left text-sm">
                        <span className="min-w-0 flex-1">
                          {mine.length > 1 && <span className="text-accent tabular-nums">{l.qty}× </span>}
                          {optionsLabel(p, l.options) || "Sem complemento"}
                        </span>
                        <span className="shrink-0 text-xs text-fg-faint underline underline-offset-4">trocar</span>
                      </button>
                    )}
                    <NoteInput line={l} product={p} onChange={(notes) => editBatch(l.key, { notes })} />
                  </div>
                ))}
              </li>
            );
          })}
        </ul>
      )}
      </>
      )}
    </Sheet>
    {changing && <ChangeTable current={tableNumber} onClose={() => setChanging(false)} onPick={moveTo} />}
    </>
  );
}

/** Troca a mesa do pedido que ainda está sendo tirado. */
function ChangeTable({ current, onClose, onPick }: { current: number; onClose: () => void; onPick: (n: number) => void }) {
  const [to, setTo] = useState("");
  const [floor, setFloor] = useState<Floor | null>(null);
  useEffect(() => {
    api<Floor>("/tables").then(setFloor, () => {});
  }, []);
  const n = Number(to);
  const dest = floor?.open.find((t) => t.number === n);
  const outside = !!floor && !!to && (n < 1 || n > floor.count);
  const can = !!to && n > 0 && !outside && n !== current;
  const hint = !to
    ? ""
    : outside
      ? `O salão tem mesas de 1 a ${floor!.count}.`
      : n === current
        ? "É a mesa atual."
        : dest
          ? `Aberta (${dest.waiter_name.split(" ")[0]}): o pedido entra na conta dela.`
          : floor
            ? "Livre."
            : "";
  return (
    <Sheet
      open
      onClose={onClose}
      kicker={`Mesa ${pad(current)}`}
      title="Trocar mesa"
      footer={
        <Button size="lg" className="w-full" disabled={!can} onClick={() => onPick(n)}>
          {can ? `Trocar para a mesa ${pad(n)}` : "Trocar mesa"}
        </Button>
      }
    >
      <label className="block border-b-2 border-line-strong pb-1 focus-within:border-accent">
        <span className="label text-fg-faint">Nova mesa</span>
        <input
          inputMode="numeric"
          autoFocus
          aria-label="Nova mesa"
          value={to}
          onChange={(e) => setTo(e.target.value.replace(/\D/g, "").slice(0, 4))}
          onKeyDown={(e) => e.key === "Enter" && can && onPick(n)}
          placeholder="—"
          className="display mt-1 w-full bg-transparent text-6xl outline-none placeholder:text-line-strong"
        />
      </label>
      <p className={cx("mt-3 min-h-4 text-xs", outside || n === current ? "text-accent" : dest ? "text-warning" : "text-success")}>{hint}</p>
    </Sheet>
  );
}

/** Observação com os atalhos (sem gelo, ao ponto…). */
function NoteInput({ line, product, onChange }: { line: Line; product: Product; onChange: (notes: string) => void }) {
  return (
    <>
      <input
        value={line.notes}
        onChange={(e) => onChange(e.target.value)}
        placeholder={product.kitchen ? "Observação para a produção" : "Observação"}
        aria-label={`Observação de ${product.name}`}
        className="h-9 w-full border-b border-line bg-transparent px-1 text-sm text-orange outline-none placeholder:text-fg-faint focus:border-orange"
      />
      <div className="sem-barra mt-2.5 flex gap-1.5 overflow-x-auto">
        {noteChips(product).map((chip) => {
          const on = line.notes.split(",").some((x) => normalize(x.trim()) === normalize(chip));
          return (
            <button
              key={chip}
              onClick={() => onChange(toggleNote(line.notes, chip))}
              className={cx("shrink-0 border px-2 py-1 text-xs transition-colors", on ? "border-orange bg-orange/15 text-orange" : "border-line text-fg-faint hover:text-fg-muted")}
            >
              {chip}
            </button>
          );
        })}
      </div>
    </>
  );
}

/** Conferência: tudo o que foi salvo, em letra grande para ler com a mesa, ainda editável (quantidade e observação). */
function Review({
  lines,
  byId,
  showMoney,
  count,
  hi,
  onEdit,
  onOptions,
}: {
  lines: Line[];
  byId: Map<number, Product>;
  showMoney: boolean;
  count: number;
  hi: number; // linha destacada pelas setas
  onEdit: (key: number, patch: Partial<Line>) => void;
  onOptions: (l: Line) => void;
}) {
  const [notesOpen, setNotesOpen] = useState<number[]>([]); // linhas com a observação aberta
  const toggle = (key: number) => setNotesOpen((o) => (o.includes(key) ? o.filter((k) => k !== key) : [...o, key]));
  if (!lines.length) return <p className="py-10 text-center text-sm text-fg-faint">Nada salvo ainda. Adicione em Lançar.</p>;
  return (
    <>
      <p className="mb-5 text-sm text-fg-muted">Confira com a mesa. Ainda não foi enviado.</p>
      <ul className="divide-y divide-line border-y border-line">
        {lines.map((l, i) => {
          const p = byId.get(l.productId);
          if (!p) return null;
          return (
            <li key={l.key} data-destaque={i === hi ? "" : undefined} className={cx("py-4 border-l-2 pr-3 pl-3", i === hi ? "border-l-accent bg-surface-2/60" : "border-l-transparent")}>
              <div className="flex items-start gap-3">
                <span className="shrink-0 font-display text-2xl leading-tight font-light text-accent tabular-nums">{l.qty}×</span>
                <div className="min-w-0 flex-1">
                  <p className="text-lg leading-snug">{p.name}</p>
                  {p.groups.length > 0 && (
                    <button onClick={() => onOptions(l)} className="mt-0.5 text-left text-fg-muted">
                      {optionsLabel(p, l.options) || "Sem complemento"} <span className="text-xs text-fg-faint underline underline-offset-4">trocar</span>
                    </button>
                  )}
                  {showMoney && <p className="mt-0.5 text-sm text-fg-faint tabular-nums">{money(l.qty * unitPrice(p, l.options))}</p>}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button onClick={() => onEdit(l.key, { qty: l.qty - 1 })} aria-label={`Menos ${p.name}`} className="flex size-10 items-center justify-center border border-line-strong text-fg-muted active:scale-95">
                    <Minus size={16} />
                  </button>
                  <button onClick={() => onEdit(l.key, { qty: l.qty + 1 })} aria-label={`Mais ${p.name}`} className="flex size-10 items-center justify-center border border-line-strong text-fg-muted active:scale-95">
                    <Plus size={16} />
                  </button>
                </div>
              </div>
              {/* Como no Lançar: recolhida mostra só o resumo; tocar abre para editar. */}
              <button onClick={() => toggle(l.key)} aria-expanded={notesOpen.includes(l.key)} className="mt-2 flex w-full items-center gap-2 text-left text-sm">
                <span className={cx("min-w-0 flex-1 truncate", l.notes ? "text-orange" : "text-fg-faint")}>{l.notes && !notesOpen.includes(l.key) ? l.notes : notesOpen.includes(l.key) ? "Observação" : "+ observação"}</span>
                <ChevronDown size={14} className={cx("shrink-0 text-fg-faint transition-transform duration-300", notesOpen.includes(l.key) && "rotate-180")} />
              </button>
              {notesOpen.includes(l.key) && (
                <div className="mt-2 border-l-2 border-orange bg-surface-2/70 p-3" style={{ animation: "entra .35s var(--ease-out-soft) both" }}>
                  <NoteInput line={l} product={p} onChange={(notes) => onEdit(l.key, { notes })} />
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <p className="label mt-4 text-right text-[0.6rem] text-fg-faint">
        {count} {count === 1 ? "item" : "itens"} no total
      </p>
    </>
  );
}
