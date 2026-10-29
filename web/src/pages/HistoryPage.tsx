import { ChevronDown, History, Search, X } from "lucide-react";
import { useEffect, useState } from "react";
import { PRESETS, PeriodPicker, rangeQuery, shortDate, type Range } from "../components/Period";
import { Alert, Empty, Loading, PageHeader, Tag, cx } from "../components/ui";
import { PAYMENT_LABEL, api, clock, isoDay, money, normalize, pad, parseDate, type ClosedOrder, type Order } from "../lib/api";

export function HistoryPage() {
  const [range, setRange] = useState<Range>(PRESETS[0].range());
  const [orders, setOrders] = useState<ClosedOrder[] | null>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const [detail, setDetail] = useState<Record<number, Order>>({});
  const [error, setError] = useState("");

  useEffect(() => {
    api<ClosedOrder[]>(`/orders?${rangeQuery(range)}`)
      .then((o) => {
        setOrders(o);
        setError("");
      })
      .catch((e) => setError(e.message));
  }, [range]);

  function toggle(id: number) {
    setOpen((o) => (o === id ? null : id));
    if (!detail[id]) api<Order>(`/orders/${id}`).then((o) => setDetail((d) => ({ ...d, [id]: o })));
  }

  const q = normalize(query.trim());
  const shown = (orders ?? []).filter((o) => !q || pad(o.table_number).includes(q) || normalize(o.waiter_name).includes(q));
  const total = shown.reduce((s, o) => s + o.total_cents, 0);

  return (
    <>
      <PageHeader kicker="Relatórios" title="Histórico">
        <div className="mt-8 flex flex-wrap items-center justify-between gap-4">
          <PeriodPicker value={range} onChange={setRange} />
          <div className="flex h-9 w-full items-center gap-2 border border-line bg-surface-1 px-3 focus-within:border-accent sm:w-64">
            <Search size={14} className="text-fg-faint" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Mesa ou garçom" className="h-full flex-1 bg-transparent text-sm outline-none placeholder:text-fg-faint" />
            {query && (
              <button onClick={() => setQuery("")} aria-label="Limpar" className="text-fg-faint">
                <X size={14} />
              </button>
            )}
          </div>
        </div>
      </PageHeader>

      <Alert>{error}</Alert>
      {!orders ? (
        <Loading />
      ) : shown.length === 0 ? (
        <Empty icon={<History size={28} strokeWidth={1.2} />} title="Nenhuma conta fechada no período" />
      ) : (
        <>
          <p className="label mb-4 text-fg-faint">
            {shown.length} contas · <span className="text-fg">{money(total)}</span>
          </p>
          <div className="border border-line">
            {shown.map((o) => {
              const d = parseDate(o.closed_at);
              const isOpen = open === o.id;
              return (
                <div key={o.id} className="border-b border-line last:border-b-0">
                  <button onClick={() => toggle(o.id)} aria-expanded={isOpen} className="grid w-full grid-cols-[4rem_1fr_auto_1.5rem] items-center gap-4 px-5 py-3.5 text-left transition-colors hover:bg-surface-1 sm:grid-cols-[5rem_8rem_1fr_7rem_7rem_1.5rem]">
                    <span className="display text-3xl">{pad(o.table_number)}</span>
                    <span className="hidden text-sm text-fg-muted tabular-nums sm:block">
                      {isoDay(d) === isoDay() ? "Hoje" : shortDate(isoDay(d))} · {clock(o.closed_at)}
                    </span>
                    <span className="min-w-0 truncate text-sm">
                      {o.waiter_name}
                      <span className="text-fg-faint sm:hidden"> · {clock(o.closed_at)}</span>
                    </span>
                    <span className="hidden sm:block">{o.payment_method && <Tag>{PAYMENT_LABEL[o.payment_method]}</Tag>}</span>
                    <span className="text-right font-display tabular-nums">{money(o.total_cents)}</span>
                    <ChevronDown size={16} className={cx("text-fg-faint transition-transform duration-300", isOpen && "rotate-180 text-accent")} />
                  </button>
                  {isOpen && (
                    <div className="border-t border-line bg-surface-0 px-5 py-4" style={{ animation: "entra .3s var(--ease-out-soft) both" }}>
                      {!detail[o.id] ? (
                        <Loading />
                      ) : (
                        <ul className="space-y-1.5 text-sm">
                          {detail[o.id].items.map((it) => (
                            <li key={it.id} className={cx("flex justify-between gap-4", it.status === "cancelado" && "text-fg-faint line-through")}>
                              <span>
                                <span className="text-fg-faint tabular-nums">{it.quantity}×</span> {it.product_name}
                                {it.notes && <span className="text-orange"> · {it.notes}</span>}
                              </span>
                              <span className="tabular-nums">{money(it.quantity * (it.unit_price_cents ?? 0))}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                      <p className="mt-3 text-xs text-fg-faint">
                        Aberta às {clock(o.opened_at)} · fechada às {clock(o.closed_at)} · {o.item_count} itens
                      </p>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </>
  );
}
