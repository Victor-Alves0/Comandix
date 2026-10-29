import { ArrowLeft, Banknote, Check, CreditCard, Minus, Plus, Printer, QrCode, Receipt, RotateCcw, Search, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { Alert, Button, Empty, IconButton, Loading, Sheet, Tag, cx, stagger, useToast } from "../components/ui";
import { api, isFinancial, money, normalize, pad, since, type ItemStatus, type Order, type PaymentMethod, type PrintResult, type Product } from "../lib/api";
import { useAuth } from "../lib/auth";
import { usePolling } from "../lib/usePolling";

const STATUS: Record<ItemStatus, { tone: "warning" | "info" | "success" | "muted" | "accent"; label: string }> = {
  pendente: { tone: "warning", label: "Pendente" },
  preparando: { tone: "info", label: "Preparando" },
  pronto: { tone: "success", label: "Pronto" },
  entregue: { tone: "muted", label: "Entregue" },
  cancelado: { tone: "accent", label: "Cancelado" },
};

type TableState = { number: number; order: Order | null };

export function TableOrder() {
  const { number } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { user } = useAuth();
  const canOrder = user?.role !== "cozinha";
  // Valores e fechamento de conta ficam com gerente e caixa; o garçom só lança e acompanha.
  const showMoney = isFinancial(user);
  const [payment, setPayment] = useState<PaymentMethod | null>(null);
  // Impressões que falharam no último envio: o pedido já está salvo, falta só o papel.
  const [failed, setFailed] = useState<PrintResult[]>([]);
  const [received, setReceived] = useState("");

  const { data, setData, error, refresh } = usePolling(() => api<TableState>(`/tables/${number}`));
  const [adding, setAdding] = useState(false);
  const [closing, setClosing] = useState(false);
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);
  const order = data?.order ?? null;

  async function openTable() {
    setBusy(true);
    setActionError("");
    try {
      const o = await api<Order>(`/tables/${number}/open`, { method: "POST" });
      setData({ number: Number(number), order: o });
      setAdding(true);
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function setStatus(itemId: number, status: ItemStatus) {
    if (!order) return;
    try {
      const o = await api<Order>(`/orders/${order.id}/items/${itemId}`, { method: "PATCH", body: { status } });
      setData({ number: Number(number), order: o });
    } catch (e) {
      setActionError((e as Error).message);
    }
  }

  async function closeOrder() {
    if (!order || !payment) return;
    setBusy(true);
    try {
      const res = await api<{ prints: PrintResult[] }>(`/orders/${order.id}/close`, { method: "POST", body: { payment_method: payment } });
      toast(`Mesa ${number} fechada · ${money(order.total_cents ?? 0)}`);
      announcePrints(res.prints);
      navigate("/");
    } catch (e) {
      setActionError((e as Error).message);
      setBusy(false);
    }
  }

  /** Avisa onde imprimiu; as falhas ficam na tela com o botão de reimprimir. */
  function announcePrints(prints: PrintResult[] | null) {
    if (!prints?.length) return;
    const ok = prints.filter((p) => p.ok).map((p) => p.printer);
    const bad = prints.filter((p) => !p.ok);
    if (ok.length) toast(`Impresso em ${ok.join(", ")}`, "print");
    if (bad.length) toast(`Não imprimiu em ${bad.map((p) => p.printer).join(", ")}`, "error");
    setFailed(bad);
  }

  async function retry(p: PrintResult) {
    const r = await api<PrintResult>(`/print-jobs/${p.job_id}/retry`, { method: "POST" });
    if (r.ok) {
      toast(`Impresso em ${p.printer}`, "print");
      setFailed((f) => f.filter((x) => x.job_id !== p.job_id));
    } else {
      toast(r.error ?? "Falha na impressão", "error");
      setFailed((f) => f.map((x) => (x.job_id === p.job_id ? { ...r, job_id: r.job_id } : x)));
    }
  }

  if (!data) return error ? <Alert>{error}</Alert> : <Loading />;

  const live = order?.items.filter((i) => i.status !== "cancelado") ?? [];

  return (
    <>
      <Link to="/" className="label inline-flex items-center gap-2 text-fg-faint transition-colors hover:text-fg">
        <ArrowLeft size={14} /> Mesas
      </Link>

      <header className="entra mt-6 mb-10 flex flex-wrap items-end justify-between gap-6">
        <div>
          <p className="label flex items-center gap-2 text-fg-faint">
            <span className={cx("size-1.5 rounded-full", order ? "bg-accent" : "bg-success")} />
            {order ? `Aberta há ${since(order.opened_at)} · ${order.waiter_name}` : "Livre"}
          </p>
          <h1 className="display mt-3 text-7xl sm:text-9xl">
            <span className="text-fg-faint">Mesa </span>
            <span className={order ? "text-accent" : "text-fg"}>{pad(data.number)}</span>
          </h1>
        </div>
        {order && (
          <div className="text-right">
            <p className="label text-fg-faint">{showMoney ? "Total" : "Itens"}</p>
            <p className="mt-2 font-display text-4xl font-light tabular-nums sm:text-5xl">{showMoney ? money(order.total_cents ?? 0) : live.reduce((s, i) => s + i.quantity, 0)}</p>
            {showMoney && <p className="mt-1 text-xs text-fg-faint">{live.reduce((s, i) => s + i.quantity, 0)} itens</p>}
          </div>
        )}
      </header>

      <div className="mb-6 space-y-2">
        <Alert>{actionError}</Alert>
        {failed.map((p) => (
          <div key={p.job_id} role="alert" className="flex items-center gap-3 border-l-2 border-accent bg-accent/10 px-4 py-3 text-sm">
            <Printer size={16} className="shrink-0 text-accent" />
            <div className="min-w-0 flex-1">
              <p>
                Não imprimiu em <strong>{p.printer}</strong>. O pedido está salvo.
              </p>
              <p className="truncate text-xs text-fg-faint">{p.error}</p>
            </div>
            <Button variant="outline" onClick={() => retry(p)} className="h-9 px-3">
              <RotateCcw size={13} /> Reimprimir
            </Button>
          </div>
        ))}
      </div>

      {!order ? (
        <div className="card entra flex flex-col items-center px-6 py-16 text-center" style={stagger(1)}>
          <Receipt size={34} strokeWidth={1.1} className="text-fg-faint" />
          <p className="label mt-5 text-fg-muted">Nenhuma comanda aberta</p>
          {canOrder && (
            <Button size="lg" className="mt-8" onClick={openTable} loading={busy}>
              <Plus size={16} /> Abrir mesa
            </Button>
          )}
        </div>
      ) : order.items.length === 0 ? (
        <Empty icon={<Receipt size={30} strokeWidth={1.1} />} title="Comanda aberta">
          Lance o primeiro pedido desta mesa.
        </Empty>
      ) : (
        <ul className="border-t border-line">
          {order.items.map((it, i) => (
            <li key={it.id} className={cx("entra flex items-start gap-4 border-b border-line py-4", it.status === "cancelado" && "opacity-40")} style={stagger(i)}>
              <span className="w-10 shrink-0 font-display text-2xl font-light text-accent tabular-nums">{it.quantity}×</span>
              <div className="min-w-0 flex-1">
                <p className={cx("text-[0.95rem]", it.status === "cancelado" && "line-through")}>{it.product_name}</p>
                {it.notes && <p className="mt-1 border-l border-orange pl-2 text-sm text-orange">{it.notes}</p>}
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <Tag tone={STATUS[it.status].tone}>{STATUS[it.status].label}</Tag>
                  <span className="text-xs text-fg-faint">
                    {it.created_by.split(" ")[0]} · {since(it.created_at)}
                  </span>
                </div>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-2">
                {it.unit_price_cents !== undefined && <span className="font-display text-sm tabular-nums">{money(it.quantity * it.unit_price_cents)}</span>}
                {it.status !== "cancelado" && it.status !== "entregue" && (
                  <div className="flex gap-1.5">
                    <IconButton label="Marcar como entregue" onClick={() => setStatus(it.id, "entregue")} className="size-9 border-success/40 text-success hover:border-success hover:text-success">
                      <Check size={16} />
                    </IconButton>
                    {canOrder && (
                      <IconButton label="Cancelar item" onClick={() => setStatus(it.id, "cancelado")} className="size-9">
                        <X size={16} />
                      </IconButton>
                    )}
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {order && canOrder && (
        <>
          <div className="h-20 sm:hidden" />
          <div className="fixed inset-x-0 bottom-[4.4rem] z-30 border-t border-line bg-ink/85 px-5 py-3 backdrop-blur-xl sm:static sm:mt-10 sm:border-0 sm:bg-transparent sm:p-0 sm:backdrop-blur-none">
            <div className="mx-auto flex max-w-6xl gap-3">
              <Button size="lg" className="flex-1 sm:flex-none" onClick={() => setAdding(true)}>
                <Plus size={16} /> Pedido
              </Button>
              {showMoney && (
                <Button
                  size="lg"
                  variant="outline"
                  onClick={() => {
                    setPayment(null);
                    setReceived("");
                    setClosing(true);
                  }}
                  disabled={live.length === 0}
                >
                  Fechar conta
                </Button>
              )}
            </div>
          </div>
        </>
      )}

      {order && adding && (
        <AddItems
          orderId={order.id}
          tableNumber={data.number}
          showMoney={showMoney}
          onClose={() => setAdding(false)}
          onSent={(o, n, prints) => {
            setData({ number: Number(number), order: o });
            setAdding(false);
            toast(`${n} ${n === 1 ? "item enviado" : "itens enviados"} para a mesa ${pad(data.number)}`);
            announcePrints(prints);
            refresh();
          }}
        />
      )}

      {order && showMoney && (
        <CloseSheet
          open={closing}
          onClose={() => setClosing(false)}
          order={order}
          tableNumber={data.number}
          payment={payment}
          setPayment={setPayment}
          received={received}
          setReceived={setReceived}
          onConfirm={closeOrder}
          onPrintBill={async () => {
            try {
              announcePrints((await api<{ prints: PrintResult[] }>(`/orders/${order.id}/print-bill`, { method: "POST" })).prints);
            } catch (e) {
              toast((e as Error).message, "error");
            }
          }}
          busy={busy}
        />
      )}
    </>
  );
}

const PAYMENTS: { value: PaymentMethod; label: string; icon: typeof Banknote }[] = [
  { value: "dinheiro", label: "Dinheiro", icon: Banknote },
  { value: "pix", label: "Pix", icon: QrCode },
  { value: "credito", label: "Crédito", icon: CreditCard },
  { value: "debito", label: "Débito", icon: CreditCard },
];

function CloseSheet({
  open,
  onClose,
  order,
  tableNumber,
  payment,
  setPayment,
  received,
  setReceived,
  onConfirm,
  onPrintBill,
  busy,
}: {
  open: boolean;
  onClose: () => void;
  order: Order;
  tableNumber: number;
  payment: PaymentMethod | null;
  setPayment: (p: PaymentMethod) => void;
  received: string;
  setReceived: (v: string) => void;
  onConfirm: () => void;
  onPrintBill: () => void;
  busy: boolean;
}) {
  const total = order.total_cents ?? 0;
  const live = order.items.filter((i) => i.status !== "cancelado");
  const receivedCents = Math.round(parseFloat(received.replace(/\./g, "").replace(",", ".")) * 100) || 0;
  const change = receivedCents - total;
  const cashShort = payment === "dinheiro" && received !== "" && change < 0;

  return (
    <Sheet
      open={open}
      onClose={onClose}
      kicker={`Mesa ${pad(tableNumber)}`}
      title="Fechar conta"
      footer={
        <div className="flex gap-2">
          <Button size="lg" variant="outline" onClick={onPrintBill} className="px-4" title="Imprimir pré-conta para o cliente conferir">
            <Printer size={16} /> <span className="hidden sm:inline">Pré-conta</span>
          </Button>
          <Button size="lg" className="flex-1 justify-between" onClick={onConfirm} loading={busy} disabled={!payment || cashShort}>
            <span>{payment ? "Confirmar e liberar" : "Escolha o pagamento"}</span>
            <span className="tabular-nums">{money(total)}</span>
          </Button>
        </div>
      }
    >
      <ul className="space-y-2.5 text-sm">
        {live.map((i) => (
          <li key={i.id} className="flex justify-between gap-4">
            <span className="text-fg-muted">
              <span className="text-fg-faint tabular-nums">{i.quantity}×</span> {i.product_name}
            </span>
            <span className="tabular-nums">{money(i.quantity * (i.unit_price_cents ?? 0))}</span>
          </li>
        ))}
      </ul>
      <div className="mt-6 flex items-end justify-between border-t border-line-strong pt-5">
        <span className="label text-fg-faint">Total</span>
        <span className="font-display text-5xl font-light text-accent tabular-nums">{money(total)}</span>
      </div>

      <p className="label mt-8 mb-3 text-fg-faint">Forma de pagamento</p>
      <div className="grid grid-cols-2 gap-2">
        {PAYMENTS.map(({ value, label, icon: Icon }) => (
          <button
            key={value}
            type="button"
            onClick={() => setPayment(value)}
            aria-pressed={payment === value}
            className={cx(
              "flex h-14 items-center gap-3 border px-4 transition-colors duration-300",
              payment === value ? "border-accent bg-accent/10 text-fg" : "border-line text-fg-muted hover:border-line-strong",
            )}
          >
            <Icon size={18} strokeWidth={1.5} className={payment === value ? "text-accent" : ""} />
            <span className="label text-[0.68rem]">{label}</span>
          </button>
        ))}
      </div>

      {payment === "dinheiro" && (
        <div className="mt-6 grid grid-cols-2 gap-4" style={{ animation: "entra .35s var(--ease-out-soft) both" }}>
          <label className="block">
            <span className="label mb-2 block text-fg-faint">Recebido (R$)</span>
            <input
              inputMode="decimal"
              autoFocus
              value={received}
              onChange={(e) => setReceived(e.target.value)}
              placeholder="0,00"
              className="h-12 w-full border border-line bg-surface-2 px-3.5 text-lg tabular-nums outline-none focus:border-accent"
            />
          </label>
          <div>
            <span className="label mb-2 block text-fg-faint">Troco</span>
            <p className={cx("flex h-12 items-center font-display text-2xl font-light tabular-nums", cashShort ? "text-accent" : "text-success")}>
              {received === "" ? "—" : cashShort ? "Falta " + money(-change) : money(change)}
            </p>
          </div>
        </div>
      )}
    </Sheet>
  );
}

type Line = { key: number; productId: number; qty: number; notes: string };

// Atalhos de observação: um toque adiciona ou tira o texto da observação da linha.
const FOOD_NOTES = ["Sem cebola", "Sem tomate", "Sem molho", "Ao ponto", "Bem passado", "Mal passado", "Para viagem"];
const DRINK_NOTES = ["Sem gelo", "Pouco gelo", "Com limão", "Sem açúcar", "Copo com gelo", "Bem gelada"];

function toggleNote(notes: string, chip: string) {
  const parts = notes.split(",").map((p) => p.trim()).filter(Boolean);
  const has = parts.some((p) => normalize(p) === normalize(chip));
  return (has ? parts.filter((p) => normalize(p) !== normalize(chip)) : [...parts, chip.toLowerCase()]).join(", ");
}

let nextKey = 1;

function AddItems({
  orderId,
  tableNumber,
  showMoney,
  onClose,
  onSent,
}: {
  orderId: number;
  tableNumber: number;
  showMoney: boolean;
  onClose: () => void;
  onSent: (o: Order, count: number, prints: PrintResult[] | null) => void;
}) {
  const [products, setProducts] = useState<Product[] | null>(null);
  const [category, setCategory] = useState("Todos");
  const [query, setQuery] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);

  useEffect(() => {
    api<Product[]>("/products").then(setProducts).catch((e) => setError(e.message));
  }, []);

  const byId = useMemo(() => new Map((products ?? []).map((p) => [p.id, p])), [products]);
  const categories = useMemo(() => ["Todos", ...new Set((products ?? []).map((p) => p.category))], [products]);
  const visible = (products ?? []).filter((p) => (category === "Todos" || p.category === category) && normalize(p.name).includes(normalize(query.trim())));
  const count = lines.reduce((s, l) => s + l.qty, 0);
  const subtotal = lines.reduce((s, l) => s + l.qty * (byId.get(l.productId)?.price_cents ?? 0), 0);

  /** Toque no produto: soma na primeira linha dele (ou cria uma). */
  const add = useCallback(
    (productId: number) =>
      setLines((ls) => {
        const i = ls.findIndex((l) => l.productId === productId);
        if (i < 0) return [...ls, { key: nextKey++, productId, qty: 1, notes: "" }];
        return ls.map((l, j) => (j === i ? { ...l, qty: l.qty + 1 } : l));
      }),
    [],
  );
  /** Nova linha do mesmo produto, para uma unidade com observação diferente. */
  const split = (productId: number) => setLines((ls) => [...ls, { key: nextKey++, productId, qty: 1, notes: "" }]);
  const update = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)).filter((l) => l.qty > 0));

  async function send() {
    setSending(true);
    setError("");
    try {
      const res = await api<{ order: Order; prints: PrintResult[] | null }>(`/orders/${orderId}/items`, {
        method: "POST",
        body: { items: lines.map((l) => ({ product_id: l.productId, quantity: l.qty, notes: l.notes })) },
      });
      onSent(res.order, count, res.prints);
    } catch (e) {
      // Ex.: o gerente desativou um produto enquanto o pedido era montado.
      setError((e as Error).message);
      api<Product[]>("/products").then(setProducts);
    } finally {
      setSending(false);
    }
  }

  return (
    <Sheet
      open
      onClose={onClose}
      kicker={`Mesa ${pad(tableNumber)}`}
      title="Lançar pedido"
      footer={
        <div className="space-y-3">
          <Alert>{error}</Alert>
          <Button size="lg" className="w-full justify-between" disabled={!count} loading={sending} onClick={send}>
            <span>{count ? `Enviar ${count} ${count === 1 ? "item" : "itens"}` : "Toque nos produtos"}</span>
            {count > 0 && showMoney && <span className="tabular-nums">{money(subtotal)}</span>}
          </Button>
        </div>
      }
    >
      <div className="flex h-12 items-center gap-3 border border-line bg-surface-2 px-3.5 transition-colors focus-within:border-accent">
        <Search size={16} className="text-fg-faint" />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar no cardápio" className="h-full flex-1 bg-transparent outline-none placeholder:text-fg-faint" />
        {query && (
          <button onClick={() => setQuery("")} aria-label="Limpar busca" className="text-fg-faint hover:text-fg">
            <X size={16} />
          </button>
        )}
      </div>

      <div className="sem-barra -mx-6 mt-4 flex gap-2 overflow-x-auto px-6">
        {categories.map((c) => (
          <button
            key={c}
            onClick={() => setCategory(c)}
            className={cx("label shrink-0 border px-3 py-2 text-[0.58rem] transition-colors duration-300", category === c ? "border-accent bg-accent text-white" : "border-line text-fg-faint hover:border-line-strong")}
          >
            {c}
          </button>
        ))}
      </div>

      {!products ? (
        <Loading />
      ) : visible.length === 0 ? (
        <p className="py-10 text-center text-sm text-fg-faint">Nada encontrado.</p>
      ) : (
        <ul className="mt-3">
          {visible.map((p) => {
            const mine = lines.filter((l) => l.productId === p.id);
            const total = mine.reduce((s, l) => s + l.qty, 0);
            return (
              <li key={p.id} className={cx("border-b border-line py-3.5 transition-colors", total > 0 && "bg-accent/[0.04]")}>
                <div className="flex items-center gap-3">
                  <button className="min-w-0 flex-1 text-left" onClick={() => add(p.id)}>
                    <p className="text-[0.95rem]">{p.name}</p>
                    <p className="mt-0.5 text-sm text-fg-faint tabular-nums">{money(p.price_cents)}</p>
                  </button>
                  {total > 0 && <span className="font-display text-xl font-light text-accent tabular-nums">{total}</span>}
                  <button
                    onClick={() => add(p.id)}
                    aria-label={`Adicionar ${p.name}`}
                    className={cx("flex size-10 items-center justify-center border transition-colors duration-300 active:scale-95", total ? "border-accent bg-accent text-white" : "border-accent text-accent hover:bg-accent hover:text-white")}
                  >
                    <Plus size={16} />
                  </button>
                </div>

                {mine.map((l, i) => (
                  <div key={l.key} className="mt-3 border-l-2 border-orange bg-surface-2/70 p-3" style={{ animation: "entra .35s var(--ease-out-soft) both" }}>
                    <div className="flex items-center gap-2">
                      <div className="flex items-center">
                        <button onClick={() => update(l.key, { qty: l.qty - 1 })} aria-label={`Menos ${p.name}`} className="flex size-8 items-center justify-center border border-line-strong text-fg-muted active:scale-95">
                          <Minus size={14} />
                        </button>
                        <span className="w-8 text-center font-display text-lg font-light tabular-nums">{l.qty}</span>
                        <button onClick={() => update(l.key, { qty: l.qty + 1 })} aria-label={`Mais ${p.name}`} className="flex size-8 items-center justify-center border border-line-strong text-fg-muted active:scale-95">
                          <Plus size={14} />
                        </button>
                      </div>
                      <input
                        value={l.notes}
                        onChange={(e) => update(l.key, { notes: e.target.value })}
                        placeholder={mine.length > 1 ? `Observação da ${i + 1}ª` : "Observação para a cozinha"}
                        aria-label={`Observação de ${p.name}`}
                        className="h-8 min-w-0 flex-1 border-b border-line bg-transparent px-1 text-sm text-orange outline-none placeholder:text-fg-faint focus:border-orange"
                      />
                    </div>
                    <div className="sem-barra mt-2.5 flex gap-1.5 overflow-x-auto">
                      {(p.kitchen ? FOOD_NOTES : DRINK_NOTES).map((chip) => {
                        const on = l.notes.split(",").some((x) => normalize(x.trim()) === normalize(chip));
                        return (
                          <button
                            key={chip}
                            onClick={() => update(l.key, { notes: toggleNote(l.notes, chip) })}
                            className={cx("shrink-0 border px-2 py-1 text-xs transition-colors", on ? "border-orange bg-orange/15 text-orange" : "border-line text-fg-faint hover:text-fg-muted")}
                          >
                            {chip}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
                {mine.length > 0 && (
                  <button onClick={() => split(p.id)} className="mt-2 text-xs text-fg-faint underline-offset-4 hover:text-orange hover:underline">
                    + outra com observação diferente
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Sheet>
  );
}
