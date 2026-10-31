import { ChevronDown, History, Printer, Search, X } from "lucide-react";
import { printerQuery, useBillPrinters } from "../components/BillPrinter";
import { useEffect, useState } from "react";
import { PRESETS, PeriodPicker, rangeQuery, shortDate, type Range } from "../components/Period";
import { Alert, Button, Empty, Loading, PageHeader, Tag, cx, menuFrom, useToast } from "../components/ui";
import { api, paymentLabel, clock, isoDay, money, normalize, pad, parseDate, type ClosedOrder, type Order, type PrintResult, printFailed } from "../lib/api";

export function HistoryPage() {
  const [range, setRange] = useState<Range>(PRESETS[0].range());
  const [orders, setOrders] = useState<ClosedOrder[] | null>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const [detail, setDetail] = useState<Record<number, Order>>({});
  const [error, setError] = useState("");
  const bill = useBillPrinters();
  const toast = useToast();

  // 2ª via do comprovante: para quando o cliente pede de novo ou deu problema na impressão.
  async function reprint(o: ClosedOrder, printer?: number) {
    try {
      const r = await api<{ prints: PrintResult[] }>(`/orders/${o.id}/print-bill${printerQuery(printer)}`, { method: "POST" });
      const bad = r.prints.filter(printFailed);
      if (bad.length) toast(`${bad[0].printer}: na fila, ${bad[0].error ?? "aguardando"}`, "error");
      else toast(`2ª via da mesa ${pad(o.table_number)} impressa`, "print");
    } catch (e) {
      toast((e as Error).message, "error");
    }
  }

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
  const tips = shown.reduce((s, o) => s + (o.tip_cents ?? 0), 0);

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
            {tips > 0 && (
              <>
                {" "}
                · gorjetas <span className="text-fg">{money(tips)}</span>
              </>
            )}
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
                    <span className="hidden sm:block">{o.payment_method && <Tag>{paymentLabel(o.payment_method)}</Tag>}</span>
                    <span className="text-right font-display tabular-nums">{money(o.total_cents)}</span>
                    <ChevronDown size={16} className={cx("text-fg-faint transition-transform duration-300", isOpen && "rotate-180 text-accent")} />
                  </button>
                  {isOpen && (
                    <div className="border-t border-line bg-surface-0 px-5 py-4" style={{ animation: "entra .3s var(--ease-out-soft) both" }}>
                      {!detail[o.id] ? (
                        <Loading />
                      ) : (
                        <ul className="space-y-1.5 text-sm">
                          {detail[o.id].items.map((it) => {
                            const q = it.quantity - it.canceled_qty;
                            return (
                              <li key={it.id} className={cx("flex justify-between gap-4", q === 0 && "text-fg-faint line-through")}>
                                <span>
                                  <span className="text-fg-faint tabular-nums">{q || it.quantity}×</span> {it.product_name}
                                  {it.options && <span className="text-fg-muted"> ({it.options})</span>}
                                  {it.notes && <span className="text-orange"> · {it.notes}</span>}
                                  {it.canceled_qty > 0 && q > 0 && <span className="text-accent"> · {it.canceled_qty} cancelado</span>}
                                </span>
                                <span className="tabular-nums">{money(q * (it.unit_price_cents ?? 0))}</span>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                      {detail[o.id] && <Breakdown o={detail[o.id]} />}
                      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                        <p className="text-xs text-fg-faint">
                          Aberta às {clock(o.opened_at)} · fechada às {clock(o.closed_at)}{detail[o.id]?.closed_by ? ` por ${detail[o.id].closed_by}` : ""} · {o.item_count} itens
                        </p>
                        <Button variant="outline" onClick={(e) => bill.choose(menuFrom(e), "Imprimir 2ª via em", (id) => reprint(o, id))}>
                          <Printer size={14} /> Imprimir 2ª via da conta
                        </Button>
                      </div>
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

/** Desconto, serviço e como a conta foi paga. */
function Breakdown({ o }: { o: Order }) {
  const rows: [string, string, string?][] = [];
  if (o.discount_cents || o.service_cents) {
    rows.push(["Subtotal", money(o.subtotal_cents ?? 0)]);
    if (o.discount_cents) rows.push(["Desconto", "− " + money(o.discount_cents), "text-accent"]);
    if (o.service_cents) rows.push(["Serviço", money(o.service_cents)]);
  }
  for (const p of o.payments ?? []) rows.push([p.method_name, money(p.amount_cents), "text-fg"]);
  const paid = (o.payments ?? []).reduce((s, p) => s + p.amount_cents, 0);
  if (o.payments?.length && paid > (o.total_cents ?? 0)) rows.push(["Troco", money(paid - (o.total_cents ?? 0))]);
  if (o.tip_cents) rows.push(["Gorjeta (fora da conta)", money(o.tip_cents), "text-success"]);
  if (!rows.length) return null;
  return (
    <dl className="mt-3 space-y-1 border-t border-line pt-3 text-sm">
      {rows.map(([k, v, tone]) => (
        <div key={k} className="flex justify-between gap-4 text-fg-muted">
          <dt>{k}</dt>
          <dd className={cx("tabular-nums", tone)}>{v}</dd>
        </div>
      ))}
    </dl>
  );
}
