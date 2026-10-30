import { ArrowDown, ArrowUp, ChevronDown, Download, Search } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { Button, Empty, SectionTitle, Tabs, cx, stagger } from "../components/ui";
import { money, normalize, type Bucket } from "../lib/api";

export type Analysis = {
  waiters: { name: string; tables: number; items: number; gross_cents: number; discount_cents: number; service_cents: number; net_cents: number; stay_min: number }[];
  categories: Bucket[];
  products: { name: string; category: string; qty: number; total_cents: number; orders: number; active: boolean; variants?: Bucket[] }[]; // variants: por complemento
  heat: number[][];
  heat_count: number[][];
  canceled: { reason: string; units: number; cents: number }[];
  discounts: { orders: number; cents: number };
};

const pct = (v: number, total: number) => (total ? `${((v / total) * 100).toFixed(1).replace(".", ",")}%` : "—");
const reais = (c: number) => (c / 100).toFixed(2).replace(".", ",");

/** Planilha para abrir no Excel/LibreOffice (separador ";" e BOM para os acentos). */
export function downloadCsv(name: string, rows: (string | number)[][]) {
  const text = rows.map((r) => r.map((c) => (typeof c === "string" && /[;"\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(";")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["﻿" + text], { type: "text/csv;charset=utf-8" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: `${name}.csv` });
  a.click();
  URL.revokeObjectURL(url);
}

function Export({ onClick }: { onClick: () => void }) {
  return (
    <Button variant="ghost" className="h-8 px-2 text-[0.6rem]" onClick={onClick}>
      <Download size={13} /> CSV
    </Button>
  );
}

// ---- Garçons (no formato do relatório de comissão) ----

type WaiterRow = Analysis["waiters"][number];
type Col = { key: string; label: ReactNode; value: (w: WaiterRow) => number; show: (w: WaiterRow, total: WaiterRow) => ReactNode; sub?: (w: WaiterRow, total: WaiterRow) => string };

export function Waiters({ rows, range }: { rows: WaiterRow[]; range: string }) {
  const [sort, setSort] = useState<{ key: string; desc: boolean }>({ key: "net", desc: true });
  const total = rows.reduce<WaiterRow>(
    (t, w) => ({
      name: "Total",
      tables: t.tables + w.tables,
      items: t.items + w.items,
      gross_cents: t.gross_cents + w.gross_cents,
      discount_cents: t.discount_cents + w.discount_cents,
      service_cents: t.service_cents + w.service_cents,
      net_cents: t.net_cents + w.net_cents,
      stay_min: t.stay_min + w.stay_min * w.tables,
    }),
    { name: "Total", tables: 0, items: 0, gross_cents: 0, discount_cents: 0, service_cents: 0, net_cents: 0, stay_min: 0 },
  );
  total.stay_min = total.tables ? Math.round(total.stay_min / total.tables) : 0;

  const cols: Col[] = [
    { key: "tables", label: "Mesas", value: (w) => w.tables, show: (w) => w.tables },
    { key: "items", label: "Itens", value: (w) => w.items, show: (w) => w.items },
    { key: "avg", label: "Valor / mesa", value: (w) => (w.tables ? w.net_cents / w.tables : 0), show: (w) => money(w.tables ? Math.round(w.net_cents / w.tables) : 0) },
    { key: "ipt", label: "Itens / mesa", value: (w) => (w.tables ? w.items / w.tables : 0), show: (w) => (w.tables ? (w.items / w.tables).toFixed(1).replace(".", ",") : "—") },
    { key: "gross", label: "Venda bruta", value: (w) => w.gross_cents, show: (w) => money(w.gross_cents) },
    { key: "disc", label: "Desconto", value: (w) => w.discount_cents, show: (w) => money(w.discount_cents), sub: (w) => pct(w.discount_cents, w.gross_cents) },
    { key: "net", label: "Venda líquida", value: (w) => w.net_cents, show: (w) => money(w.net_cents), sub: (w, t) => pct(w.net_cents, t.net_cents) },
    { key: "svc", label: "Serviço", value: (w) => w.service_cents, show: (w) => money(w.service_cents) },
    { key: "stay", label: "Permanência", value: (w) => w.stay_min, show: (w) => `${w.stay_min} min` },
  ];
  const col = cols.find((c) => c.key === sort.key)!;
  const sorted = [...rows].sort((a, b) => (sort.desc ? col.value(b) - col.value(a) : col.value(a) - col.value(b)));
  const max = Math.max(...rows.map((w) => w.net_cents), 1);

  const csv = () =>
    downloadCsv(`garcons-${range}`, [
      ["Garçom", "Mesas", "Itens", "Valor por mesa", "Itens por mesa", "Venda bruta", "Desconto", "Desconto %", "Venda líquida", "Participação %", "Serviço", "Permanência (min)"],
      ...[...sorted, total].map((w) => [
        w.name,
        w.tables,
        w.items,
        reais(w.tables ? Math.round(w.net_cents / w.tables) : 0),
        w.tables ? (w.items / w.tables).toFixed(1).replace(".", ",") : "0",
        reais(w.gross_cents),
        reais(w.discount_cents),
        pct(w.discount_cents, w.gross_cents),
        reais(w.net_cents),
        pct(w.net_cents, total.net_cents),
        reais(w.service_cents),
        w.stay_min,
      ]),
    ]);

  if (!rows.length) return <Empty title="Nenhuma conta fechada no período" />;

  return (
    <section className="entra">
      <SectionTitle right={<Export onClick={csv} />}>Por garçom</SectionTitle>
      <p className="-mt-2 mb-5 max-w-2xl text-sm text-fg-faint">Pelo garçom que abriu a mesa. Clique na coluna para ordenar.</p>
      <div className="overflow-x-auto border border-line">
        <table className="w-full min-w-[60rem] text-sm">
          <thead>
            <tr className="border-b border-line bg-surface-1">
              <th className="label px-4 py-3 text-left text-[0.56rem] font-normal text-fg-faint">Garçom</th>
              {cols.map((c) => (
                <th key={c.key} className="px-3 py-3 text-right">
                  <button
                    onClick={() => setSort({ key: c.key, desc: sort.key === c.key ? !sort.desc : true })}
                    className={cx("label inline-flex items-center gap-1 text-[0.56rem] transition-colors", sort.key === c.key ? "text-accent" : "text-fg-faint hover:text-fg-muted")}
                  >
                    {c.label}
                    {sort.key === c.key && (sort.desc ? <ArrowDown size={10} /> : <ArrowUp size={10} />)}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sorted.map((w, i) => (
              <tr key={w.name} className="entra border-b border-line transition-colors hover:bg-surface-1/70" style={stagger(i)}>
                <td className="px-4 py-3">
                  <p>{w.name}</p>
                  {/* Barra fina da venda líquida: comparação rápida entre garçons. */}
                  <div className="mt-1.5 h-1 w-32 bg-surface-3">
                    <div className="h-full rounded-r-[2px] bg-accent" style={{ width: `${(w.net_cents / max) * 100}%` }} />
                  </div>
                </td>
                {cols.map((c) => (
                  <td key={c.key} className={cx("px-3 py-3 text-right tabular-nums", c.key === "net" ? "text-fg" : "text-fg-muted")}>
                    {c.show(w, total)}
                    {c.sub && <span className="block text-[0.68rem] text-fg-faint">{c.sub(w, total)}</span>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="bg-surface-1 font-medium">
              <td className="label px-4 py-3 text-[0.6rem] text-fg">Total</td>
              {cols.map((c) => (
                <td key={c.key} className="px-3 py-3 text-right tabular-nums">
                  {c.show(total, total)}
                  {c.sub && c.key === "disc" && <span className="block text-[0.68rem] font-normal text-fg-faint">{c.sub(total, total)}</span>}
                </td>
              ))}
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}

// ---- Produtos e categorias ----

export function Products({ data, range }: { data: Analysis; range: string }) {
  const [view, setView] = useState<"vendidos" | "parados">("vendidos");
  const [q, setQ] = useState("");
  const sold = data.products.filter((p) => p.qty > 0);
  const idle = data.products.filter((p) => p.qty === 0);
  const total = sold.reduce((s, p) => s + p.total_cents, 0);
  const list = (view === "vendidos" ? sold : idle).filter((p) => !q || normalize(p.name + " " + p.category).includes(normalize(q)));
  const maxCat = Math.max(...data.categories.map((c) => c.total_cents), 1);
  const [open, setOpen] = useState<string[]>([]);

  const csv = () =>
    downloadCsv(`produtos-${range}`, [
      ["Produto", "Categoria", "Quantidade", "Total", "% do faturamento", "Contas", "No cardápio"],
      ...data.products.flatMap((p) => [
        [p.name, p.category, p.qty, reais(p.total_cents), pct(p.total_cents, total), p.orders, p.active ? "sim" : "não"],
        ...(p.variants ?? []).map((v) => [`${p.name} — ${v.key}`, p.category, v.count, reais(v.total_cents), pct(v.total_cents, total), "", ""]),
      ]),
    ]);

  return (
    <div className="grid gap-12 lg:grid-cols-[22rem_minmax(0,1fr)]">
      <section className="entra">
        <SectionTitle>Categorias</SectionTitle>
        {data.categories.length === 0 ? (
          <p className="text-sm text-fg-faint">Nenhuma venda no período.</p>
        ) : (
          <ul className="space-y-4">
            {data.categories.map((c) => (
              <li key={c.key}>
                <div className="flex items-baseline justify-between gap-4 text-sm">
                  <span className="text-fg-muted">
                    {c.key} <span className="text-xs text-fg-faint">· {c.count} un.</span>
                  </span>
                  <span className="tabular-nums">
                    {money(c.total_cents)} <span className="ml-1 text-xs text-fg-faint">{pct(c.total_cents, total)}</span>
                  </span>
                </div>
                <div className="mt-1.5 h-1 bg-surface-3">
                  <div className="h-full rounded-r-[2px] bg-accent" style={{ width: `${(c.total_cents / maxCat) * 100}%` }} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="entra min-w-0" style={stagger(1)}>
        <SectionTitle right={<Export onClick={csv} />}>Produtos</SectionTitle>
        <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
          <Tabs
            value={view}
            onChange={setView}
            options={[
              { value: "vendidos", label: "Mais vendidos", count: sold.length },
              { value: "parados", label: "Não vendidos", count: idle.length },
            ]}
          />
          <label className="flex h-9 w-56 items-center gap-2 border border-line bg-surface-2 px-3">
            <Search size={14} className="text-fg-faint" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filtrar produto" className="w-full bg-transparent text-sm outline-none placeholder:text-fg-faint" />
          </label>
        </div>
        {view === "parados" && <p className="mb-4 text-sm text-fg-faint">No cardápio, mas sem nenhuma venda no período.</p>}
        {list.length === 0 ? (
          <p className="py-6 text-sm text-fg-faint">{view === "parados" ? "Todos os produtos venderam no período." : "Nada encontrado."}</p>
        ) : (
          <div className="border-t border-line">
            {list.map((p, i) => {
              const expanded = open.includes(p.name);
              const row = "grid grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-4 text-sm sm:grid-cols-[2rem_minmax(0,1fr)_8rem_5rem_7rem_4rem]";
              return (
                <div key={p.name} className="border-b border-line">
                  <div
                    className={cx(row, "py-3", p.variants && "cursor-pointer hover:bg-surface-1")}
                    onClick={() => p.variants && setOpen(expanded ? open.filter((x) => x !== p.name) : [...open, p.name])}
                    aria-expanded={p.variants ? expanded : undefined}
                  >
                    <span className="text-xs text-fg-faint tabular-nums">{view === "vendidos" ? i + 1 : "—"}</span>
                    <span className="min-w-0">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate">{p.name}</span>
                        {p.variants && <ChevronDown size={14} className={cx("shrink-0 text-fg-faint transition-transform", expanded && "rotate-180")} />}
                      </span>
                      {!p.active && <span className="text-xs text-fg-faint">fora do cardápio</span>}
                      <span className="text-xs text-fg-faint sm:hidden">{p.qty} un.</span>
                    </span>
                    <span className="hidden truncate text-fg-faint sm:block">{p.category}</span>
                    <span className="hidden text-right tabular-nums sm:block">{p.qty} un.</span>
                    <span className="text-right tabular-nums">{money(p.total_cents)}</span>
                    <span className="hidden text-right text-xs text-fg-faint tabular-nums sm:block">{pct(p.total_cents, total)}</span>
                  </div>
                  {expanded &&
                    p.variants?.map((v) => (
                      <div key={v.key} className={cx(row, "border-t border-line/60 bg-surface-1/60 py-2 text-fg-muted")}>
                        <span />
                        <span className="min-w-0 truncate border-l-2 border-accent/60 pl-2">
                          {v.key}
                          <span className="ml-2 text-xs text-fg-faint sm:hidden">{v.count} un.</span>
                        </span>
                        <span className="hidden sm:block" />
                        <span className="hidden text-right tabular-nums sm:block">{v.count} un.</span>
                        <span className="text-right tabular-nums">{money(v.total_cents)}</span>
                        <span className="hidden text-right text-xs text-fg-faint tabular-nums sm:block">{pct(v.total_cents, p.total_cents)}</span>
                      </div>
                    ))}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

// ---- Dia × hora ----

const DAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const DAY_NAMES = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
const ORDER = [1, 2, 3, 4, 5, 6, 0]; // semana começando na segunda

/** Mapa de calor (sequencial, um tom só): quanto mais forte o magenta, mais vendeu naquele dia e hora. */
export function Heatmap({ data, range }: { data: Analysis; range: string }) {
  const [hover, setHover] = useState<{ d: number; h: number } | null>(null);
  const max = Math.max(...data.heat.flat(), 1);
  const used = useMemo(() => {
    const hours = data.heat.flatMap((row) => row.map((v, h) => (v ? h : -1))).filter((h) => h >= 0);
    return { from: Math.min(11, ...hours), to: Math.max(23, ...hours) };
  }, [data.heat]);
  const hours = Array.from({ length: used.to - used.from + 1 }, (_, i) => used.from + i);
  let peak = { d: 0, h: 0, v: 0 };
  data.heat.forEach((row, d) => row.forEach((v, h) => v > peak.v && (peak = { d, h, v })));
  const byDay = ORDER.map((d) => ({ d, v: data.heat[d].reduce((s, x) => s + x, 0) }));
  const bestDay = byDay.reduce((a, b) => (b.v > a.v ? b : a));
  const shade = (v: number) => (v ? `rgb(237 20 91 / ${0.12 + 0.88 * (v / max)})` : undefined);

  const csv = () =>
    downloadCsv(`horarios-${range}`, [["Dia", ...hours.map((h) => `${h}h`)], ...ORDER.map((d) => [DAY_NAMES[d], ...hours.map((h) => reais(data.heat[d][h]))])]);

  if (!peak.v) return <Empty title="Nenhuma venda no período" />;

  return (
    <section className="entra">
      <SectionTitle right={<Export onClick={csv} />}>Vendas por dia da semana e hora</SectionTitle>
      <p className="-mt-2 mb-6 text-sm text-fg-muted">
        Pico: <span className="text-fg">{DAY_NAMES[peak.d]} às {peak.h}h</span> ({money(peak.v)}). Dia mais forte: <span className="text-fg">{DAY_NAMES[bestDay.d]}</span> ({money(bestDay.v)}).
      </p>
      <div className="overflow-x-auto">
        <div className="inline-grid min-w-full gap-[2px]" style={{ gridTemplateColumns: `3rem repeat(${hours.length}, minmax(2.2rem, 1fr)) 6.5rem` }}>
          <span />
          {hours.map((h) => (
            <span key={h} className="pb-1 text-center text-[0.62rem] text-fg-faint tabular-nums">
              {h}h
            </span>
          ))}
          <span className="pb-1 text-right text-[0.62rem] text-fg-faint">Dia</span>
          {ORDER.map((d) => (
            <div key={d} className="contents">
              <span className="label flex items-center text-[0.58rem] text-fg-faint">{DAYS[d]}</span>
              {hours.map((h) => {
                const v = data.heat[d][h];
                const on = hover?.d === d && hover?.h === h;
                return (
                  <div
                    key={h}
                    onMouseEnter={() => setHover({ d, h })}
                    onMouseLeave={() => setHover(null)}
                    className={cx("relative h-9 transition-[outline] duration-150", !v && "bg-surface-2/60", on && "outline outline-1 outline-fg")}
                    style={{ backgroundColor: shade(v) }}
                  >
                    {on && (
                      <div className="pointer-events-none absolute bottom-[calc(100%+6px)] left-1/2 z-10 w-max -translate-x-1/2 border border-line-strong bg-surface-2 px-3 py-2 text-xs shadow-[0_16px_32px_-8px_rgb(0_0_0/0.8)]">
                        <p className="text-fg-faint">
                          {DAY_NAMES[d]}, {h}h – {h + 1}h
                        </p>
                        <p className="font-display text-sm tabular-nums">{money(v)}</p>
                        <p className="text-fg-faint">
                          {data.heat_count[d][h]} {data.heat_count[d][h] === 1 ? "conta" : "contas"}
                        </p>
                      </div>
                    )}
                  </div>
                );
              })}
              <span className="flex items-center justify-end text-xs text-fg-muted tabular-nums">{money(byDay.find((x) => x.d === d)!.v)}</span>
            </div>
          ))}
        </div>
      </div>
      <div className="mt-5 flex items-center gap-3 text-[0.65rem] text-fg-faint" aria-hidden>
        <span>menos</span>
        <span className="h-2 w-40" style={{ background: "linear-gradient(to right, rgb(237 20 91 / .12), rgb(237 20 91))" }} />
        <span>mais · {money(max)} no horário mais forte</span>
      </div>
    </section>
  );
}

// ---- Perdas: cancelamentos e descontos ----

export function Losses({ data, range, gross, chart }: { data: Analysis; range: string; gross: number; chart?: ReactNode }) {
  const units = data.canceled.reduce((s, c) => s + c.units, 0);
  const cents = data.canceled.reduce((s, c) => s + c.cents, 0);
  const max = Math.max(...data.canceled.map((c) => c.cents), 1);
  const csv = () => downloadCsv(`cancelamentos-${range}`, [["Motivo", "Itens", "Valor"], ...data.canceled.map((c) => [c.reason, c.units, reais(c.cents)])]);

  return (
    <div className="grid gap-12 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <section className="entra">
        <SectionTitle right={data.canceled.length > 0 && <Export onClick={csv} />}>Cancelamentos por motivo</SectionTitle>
        {data.canceled.length === 0 ? (
          <p className="text-sm text-fg-faint">Nenhum item cancelado no período.</p>
        ) : chart ? (
          chart
        ) : (
          <ul className="space-y-4">
            {data.canceled.map((c) => (
              <li key={c.reason}>
                <div className="flex items-baseline justify-between gap-4 text-sm">
                  <span className="text-fg-muted">
                    {c.reason} <span className="text-xs text-fg-faint">· {c.units} {c.units === 1 ? "item" : "itens"}</span>
                  </span>
                  <span className="tabular-nums">{money(c.cents)}</span>
                </div>
                <div className="mt-1.5 h-1 bg-surface-3">
                  <div className="h-full rounded-r-[2px] bg-accent" style={{ width: `${(c.cents / max) * 100}%` }} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      <aside className="entra space-y-4" style={stagger(1)}>
        <div className="card p-5">
          <p className="label text-[0.58rem] text-fg-faint">Cancelado</p>
          <p className="mt-2 font-display text-3xl font-light tabular-nums">{money(cents)}</p>
          <p className="mt-1 text-xs text-fg-faint">
            {units} {units === 1 ? "item" : "itens"} · {pct(cents, gross + cents)} do que foi lançado
          </p>
        </div>
        <div className="card p-5">
          <p className="label text-[0.58rem] text-fg-faint">Descontos</p>
          <p className="mt-2 font-display text-3xl font-light tabular-nums">{money(data.discounts.cents)}</p>
          <p className="mt-1 text-xs text-fg-faint">
            em {data.discounts.orders} {data.discounts.orders === 1 ? "conta" : "contas"} · {pct(data.discounts.cents, gross)} da venda bruta
          </p>
        </div>
      </aside>
    </div>
  );
}
