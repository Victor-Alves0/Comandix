"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge, Button, Empty, ErrorText, Input, Sheet, cx } from "@/components/ui";
import { api, money, since, type ItemStatus, type Order, type Product, type Table } from "@/lib/api";
import { useAuth } from "@/lib/auth";

const STATUS_TONE: Record<ItemStatus, "lemon" | "cyan" | "mint" | "slate" | "magenta"> = {
  pendente: "lemon",
  preparando: "cyan",
  pronto: "mint",
  entregue: "slate",
  cancelado: "magenta",
};

export default function TableOrderPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const canOrder = user?.role !== "cozinha";

  const [table, setTable] = useState<Table | null>(null);
  const [order, setOrder] = useState<Order | null>(null);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const [closing, setClosing] = useState(false);

  const load = useCallback(
    () =>
      api<Table[]>("/tables").then(async (tables) => {
        const t = tables.find((x) => x.id === Number(id)) ?? null;
        const o = t?.order_id ? await api<Order>(`/orders/${t.order_id}`) : null;
        setTable(t);
        setOrder(o);
      }),
    [id],
  );

  useEffect(() => {
    load().catch((e) => setError(e.message));
    const t = setInterval(() => load().catch(() => {}), 10_000);
    return () => clearInterval(t);
  }, [load]);

  async function openTable() {
    setError("");
    try {
      await api(`/tables/${id}/open`, { method: "POST" });
      await load();
      setAdding(true);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function setStatus(itemId: number, status: ItemStatus) {
    if (!order) return;
    setOrder(await api<Order>(`/orders/${order.id}/items/${itemId}`, { method: "PATCH", body: { status } }));
  }

  async function closeOrder() {
    if (!order) return;
    await api(`/orders/${order.id}/close`, { method: "POST" });
    router.push("/");
  }

  if (!table) {
    return error ? <ErrorText>{error}</ErrorText> : <p className="kicker animate-pulse text-slate">Carregando…</p>;
  }

  return (
    <>
      <Link href="/" className="kicker text-slate transition-colors hover:text-white">
        ← Mesas
      </Link>

      <header className="rise mt-4 mb-8 flex flex-wrap items-end justify-between gap-6">
        <div>
          <p className="kicker text-magenta">{order ? `Aberta há ${since(order.opened_at)} · ${order.waiter_name}` : "Mesa livre"}</p>
          <h1 className="headline mt-2 text-7xl font-extrabold sm:text-9xl">
            Mesa <span className={order ? "text-magenta" : "text-outer"}>{String(table.number).padStart(2, "0")}</span>
          </h1>
        </div>
        {order && (
          <div className="text-right">
            <p className="kicker text-slate">Total</p>
            <p className="headline text-5xl font-extrabold">{money(order.total_cents)}</p>
          </div>
        )}
      </header>

      <ErrorText>{error}</ErrorText>

      {!order ? (
        <div className="rise border border-onyx bg-gunmetal/60 p-8 text-center sm:p-14">
          <p className="font-light text-cadet">Nenhuma comanda aberta. {table.seats} lugares.</p>
          {canOrder && (
            <Button variant="solid" className="mt-8" onClick={openTable}>
              Abrir comanda +
            </Button>
          )}
        </div>
      ) : (
        <>
          {order.items.length === 0 ? (
            <Empty>Comanda aberta. Lance o primeiro pedido.</Empty>
          ) : (
            <ul className="divide-y divide-onyx border-y border-onyx">
              {order.items.map((it) => (
                <li key={it.id} className={cx("flex items-start gap-4 py-4", it.status === "cancelado" && "opacity-40")}>
                  <span className="headline w-10 shrink-0 text-3xl font-extrabold text-magenta">{it.quantity}×</span>
                  <div className="min-w-0 flex-1">
                    <p className={cx("font-medium", it.status === "cancelado" && "line-through")}>{it.product_name}</p>
                    {it.notes && <p className="mt-0.5 text-sm text-tangerine">↳ {it.notes}</p>}
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <Badge tone={STATUS_TONE[it.status]}>{it.status}</Badge>
                      <span className="text-xs text-slate">
                        {it.created_by} · {since(it.created_at)}
                      </span>
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-2">
                    <span className="font-bold">{money(it.quantity * it.unit_price_cents)}</span>
                    {it.status !== "cancelado" && it.status !== "entregue" && (
                      <div className="flex gap-1">
                        <button onClick={() => setStatus(it.id, "entregue")} className="kicker border border-mint px-2 py-1 text-[0.55rem] text-mint">
                          Entregue
                        </button>
                        {canOrder && (
                          <button onClick={() => setStatus(it.id, "cancelado")} aria-label="Cancelar item" className="kicker border border-outer px-2 py-1 text-[0.55rem] text-slate hover:border-magenta hover:text-magenta">
                            ✕
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}

          {/* Espaço para a barra fixa de ações não cobrir o último item no celular. */}
          {canOrder && <div className="h-20 sm:hidden" />}

          {canOrder && (
            <div className="pb-safe fixed inset-x-0 bottom-[4.25rem] z-30 border-t border-onyx bg-ink/95 p-4 backdrop-blur sm:static sm:mt-8 sm:border-0 sm:bg-transparent sm:p-0">
              <div className="mx-auto flex max-w-6xl gap-3">
                <Button variant="solid" className="flex-1" onClick={() => setAdding(true)}>
                  + Pedido
                </Button>
                <Button onClick={() => setClosing(true)}>Fechar conta</Button>
              </div>
            </div>
          )}
        </>
      )}

      {order && adding && (
        <AddItemsSheet
          onClose={() => setAdding(false)}
          orderId={order.id}
          onSent={(o) => {
            setOrder(o);
            setAdding(false);
          }}
        />
      )}

      <Sheet open={closing} onClose={() => setClosing(false)} title="Fechar conta">
        {order && (
          <div className="space-y-6">
            <ul className="space-y-1 text-sm">
              {order.items
                .filter((i) => i.status !== "cancelado")
                .map((i) => (
                  <li key={i.id} className="flex justify-between gap-4">
                    <span className="text-cadet">
                      {i.quantity}× {i.product_name}
                    </span>
                    <span>{money(i.quantity * i.unit_price_cents)}</span>
                  </li>
                ))}
            </ul>
            <div className="flex items-end justify-between border-t border-outer pt-4">
              <span className="kicker text-slate">Total</span>
              <span className="headline text-5xl font-extrabold text-magenta">{money(order.total_cents)}</span>
            </div>
            <Button variant="solid" block onClick={closeOrder}>
              Confirmar e liberar mesa
            </Button>
          </div>
        )}
      </Sheet>
    </>
  );
}

type Draft = Record<number, { qty: number; notes: string }>;

// Montado só enquanto aberto, então o rascunho do pedido some ao fechar.
function AddItemsSheet({ onClose, orderId, onSent }: { onClose: () => void; orderId: number; onSent: (o: Order) => void }) {
  const [products, setProducts] = useState<Product[]>([]);
  const [category, setCategory] = useState("Todos");
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState<Draft>({});
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);

  useEffect(() => {
    api<Product[]>("/products").then(setProducts);
  }, []);

  const categories = useMemo(() => ["Todos", ...new Set(products.map((p) => p.category))], [products]);
  const visible = products.filter(
    (p) => (category === "Todos" || p.category === category) && p.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const picked = Object.entries(draft).filter(([, d]) => d.qty > 0);
  const count = picked.reduce((s, [, d]) => s + d.qty, 0);
  const subtotal = picked.reduce((s, [id, d]) => s + d.qty * (products.find((p) => p.id === Number(id))?.price_cents ?? 0), 0);

  const bump = (id: number, delta: number) =>
    setDraft((d) => ({ ...d, [id]: { qty: Math.max(0, (d[id]?.qty ?? 0) + delta), notes: d[id]?.notes ?? "" } }));

  async function send() {
    setSending(true);
    setError("");
    try {
      const o = await api<Order>(`/orders/${orderId}/items`, {
        method: "POST",
        body: { items: picked.map(([id, d]) => ({ product_id: Number(id), quantity: d.qty, notes: d.notes })) },
      });
      onSent(o);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSending(false);
    }
  }

  return (
    <Sheet open onClose={onClose} title="Lançar pedido">
      <Input placeholder="Buscar produto…" value={query} onChange={(e) => setQuery(e.target.value)} />

      <div className="-mx-6 mt-4 flex gap-2 overflow-x-auto px-6 pb-2">
        {categories.map((c) => (
          <button
            key={c}
            onClick={() => setCategory(c)}
            className={cx("kicker shrink-0 border px-3 py-2 text-[0.6rem] transition-colors", category === c ? "border-magenta bg-magenta text-ink" : "border-outer text-slate")}
          >
            {c}
          </button>
        ))}
      </div>

      <ul className="mt-2 divide-y divide-onyx">
        {visible.map((p) => {
          const d = draft[p.id];
          return (
            <li key={p.id} className="py-3">
              <div className="flex items-center gap-3">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{p.name}</p>
                  <p className="text-sm text-slate">{money(p.price_cents)}</p>
                </div>
                {d?.qty ? (
                  <div className="flex items-center">
                    <button onClick={() => bump(p.id, -1)} className="size-10 border-2 border-outer text-xl">
                      −
                    </button>
                    <span className="headline w-10 text-center text-2xl font-extrabold text-magenta">{d.qty}</span>
                    <button onClick={() => bump(p.id, 1)} className="size-10 border-2 border-magenta bg-magenta text-xl text-ink">
                      +
                    </button>
                  </div>
                ) : (
                  <button onClick={() => bump(p.id, 1)} className="size-10 border-2 border-magenta text-xl text-magenta transition-colors hover:bg-magenta hover:text-ink">
                    +
                  </button>
                )}
              </div>
              {!!d?.qty && (
                <input
                  value={d.notes}
                  onChange={(e) => setDraft((x) => ({ ...x, [p.id]: { ...x[p.id], notes: e.target.value } }))}
                  placeholder="Observação (sem gelo, ao ponto…)"
                  className="mt-2 w-full border-l-2 border-tangerine bg-onyx/50 px-3 py-2 text-sm text-tangerine outline-none placeholder:text-slate"
                />
              )}
            </li>
          );
        })}
      </ul>

      <div className="sticky bottom-0 -mx-6 -mb-6 mt-4 space-y-3 border-t border-onyx bg-gunmetal p-6">
        <ErrorText>{error}</ErrorText>
        <Button variant="solid" block disabled={!count || sending} onClick={send}>
          {sending ? "Enviando…" : count ? `Enviar ${count} ${count === 1 ? "item" : "itens"} · ${money(subtotal)}` : "Selecione os itens"}
        </Button>
      </div>
    </Sheet>
  );
}
