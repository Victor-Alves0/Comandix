import { ChartColumn, ChevronDown } from "lucide-react";
import { useEffect, useState } from "react";
import { PRESETS, PeriodPicker, rangeQuery, shortDate, type Range } from "../components/Period";
import { Alert, Empty, Loading, PageHeader, SectionTitle, Tabs, cx, stagger } from "../components/ui";
import { Heatmap, Losses, Products, Waiters, type Analysis } from "./Analysis";
import { DayLine, DayTable, Donut, RankTable, ViewToggle, useView, type View } from "../components/Charts";
import { api, paymentLabel, money, type Bucket, type Sales as SalesData } from "../lib/api";

export function Sales() {
  const [range, setRange] = useState<Range>(PRESETS[0].range());
  const [data, setData] = useState<SalesData | null>(null);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<"geral" | "garcons" | "produtos" | "horarios" | "perdas">("geral");

  useEffect(() => {
    Promise.all([api<SalesData>(`/reports/sales?${rangeQuery(range)}`), api<Analysis>(`/reports/analysis?${rangeQuery(range)}`)])
      .then(([d, a]) => {
        setData(d);
        setAnalysis(a);
        setError("");
      })
      .catch((e) => setError(e.message));
  }, [range]);
  const slug = range.from === range.to ? range.from : `${range.from}_a_${range.to}`;
  const gross = analysis?.waiters.reduce((s, w) => s + w.gross_cents, 0) ?? 0;

  const ticket = data && data.orders ? Math.round(data.total_cents / data.orders) : 0;
  const [dayView, setDayView] = useView("vendas-dia", "barras");

  return (
    <>
      <PageHeader kicker="Relatórios" title="Vendas">
        <div className="mt-8">
          <PeriodPicker value={range} onChange={setRange} />
        </div>
        <div className="mt-8">
          <Tabs
            value={tab}
            onChange={setTab}
            options={[
              { value: "geral", label: "Visão geral" },
              { value: "garcons", label: "Garçons", count: analysis?.waiters.length },
              { value: "produtos", label: "Produtos" },
              { value: "horarios", label: "Horários" },
              { value: "perdas", label: "Cancelamentos e descontos" },
            ]}
          />
        </div>
      </PageHeader>

      <Alert>{error}</Alert>
      {!data || !analysis ? (
        <Loading />
      ) : tab === "garcons" ? (
        <Waiters rows={analysis.waiters} range={slug} />
      ) : tab === "produtos" ? (
        <Products data={analysis} range={slug} />
      ) : tab === "horarios" ? (
        <Heatmap data={analysis} range={slug} />
      ) : tab === "perdas" ? (
        <Losses data={analysis} range={slug} gross={gross} />
      ) : data.orders === 0 ? (
        <Empty icon={<ChartColumn size={30} strokeWidth={1.2} />} title="Sem vendas no período">
          As vendas aparecem aqui quando as contas são fechadas.
        </Empty>
      ) : (
        <>
          {/* Número-herói: o faturamento; o resto apoia. */}
          <div className="entra mb-12 grid border border-line bg-surface-0/60 sm:grid-cols-[1.4fr_1fr_1fr_1fr_1fr]">
            <div className="border-b border-line p-6 sm:border-r sm:border-b-0">
              <p className="label text-[0.6rem] text-accent">Faturamento</p>
              <p className="mt-3 font-display text-5xl font-extralight tabular-nums">{money(data.total_cents)}</p>
            </div>
            <Kpi label="Contas fechadas" value={String(data.orders)} />
            <Kpi label="Ticket médio" value={money(ticket)} />
            <Kpi label="Itens vendidos" value={String(data.items)} />
            <Kpi label="Gorjetas · fora do total" value={money(data.tips_cents ?? 0)} last />
          </div>

          {data.by_day.length > 1 && (
            <section className="entra mb-14" style={stagger(1)}>
              <SectionTitle right={<ViewToggle value={dayView} options={["barras", "linha", "tabela"]} onChange={setDayView} />}>Faturamento por dia</SectionTitle>
              {dayView === "linha" ? <DayLine days={data.by_day} /> : dayView === "tabela" ? <DayTable days={data.by_day} /> : <DayBars days={data.by_day} />}
            </section>
          )}

          <div className="grid grid-cols-[minmax(0,1fr)] gap-12 lg:grid-cols-2">
            <RankSection section="produtos" title="Produtos mais vendidos" i={2} rows={data.by_product} unit="Unidades" detail={(b) => `${b.count} un.`} />
            <div className="space-y-12">
              <RankSection section="garcons" title="Por garçom" i={3} rows={data.by_waiter} unit="Contas" detail={(b) => `${b.count} ${b.count === 1 ? "conta" : "contas"}`} />
              <RankSection
                section="pagamentos"
                title="Por forma de pagamento"
                i={4}
                rows={data.by_payment.map((b) => ({ ...b, key: paymentLabel(b.key) }))}
                unit="Contas"
                detail={(b) => `${b.count} ${b.count === 1 ? "conta" : "contas"}`}
                share={data.total_cents}
                initial="rosca"
              />
            </div>
          </div>
        </>
      )}
    </>
  );
}

/** Ranking com a visualização escolhida: barras (lista), pizza (rosca) ou tabela. */
function RankSection({ section, title, i, rows, unit, detail, share, initial = "barras" }: { section: string; title: string; i: number; rows: Bucket[]; unit: string; detail: (b: Bucket) => string; share?: number; initial?: View }) {
  const [view, setView] = useView(`vendas-${section}`, initial);
  return (
    <section className="entra" style={stagger(i)}>
      <SectionTitle right={<ViewToggle value={view} options={["barras", "rosca", "tabela"]} onChange={setView} />}>{title}</SectionTitle>
      {view === "rosca" ? <Donut rows={rows} detail={detail} /> : view === "tabela" ? <RankTable rows={rows} detail={detail} unit={unit} /> : <Ranking rows={rows} detail={detail} share={share} />}
    </section>
  );
}

function Kpi({ label, value, last }: { label: string; value: string; last?: boolean }) {
  return (
    <div className={cx("border-line p-6", !last && "border-r")}>
      <p className="label text-[0.6rem] text-fg-faint">{label}</p>
      <p className="mt-3 font-display text-3xl font-light tabular-nums">{value}</p>
    </div>
  );
}

/** Barras verticais finas (uma série): linhas de grade discretas, dica ao passar o mouse, rótulo só no maior dia. */
function DayBars({ days }: { days: Bucket[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(...days.map((d) => d.total_cents), 1);
  const best = days.findIndex((d) => d.total_cents === max);
  const ticks = [1, 0.5];

  return (
    <div className="border border-line bg-surface-0/60 p-5 pt-8">
      <div className="relative h-56">
        {ticks.map((t) => (
          <div key={t} className="absolute inset-x-0 border-t border-line/70" style={{ bottom: `${t * 100}%` }}>
            <span className="absolute -top-2.5 left-0 bg-surface-0 pr-2 text-[0.65rem] text-fg-faint tabular-nums">{money(max * t)}</span>
          </div>
        ))}
        <div className="absolute inset-x-0 bottom-0 border-t border-line-strong" />
        <div className="absolute inset-0 flex items-end gap-0.5 pl-16">
          {days.map((d, i) => (
            <div
              key={d.key}
              className="relative flex h-full flex-1 items-end justify-center"
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(null)}
              onClick={() => setHover(i)}
            >
              <div
                className={cx("w-full max-w-10 rounded-t-[4px] transition-[height,opacity] duration-500", hover === null || hover === i ? "bg-accent" : "bg-accent/45")}
                style={{ height: `${Math.max(1.5, (d.total_cents / max) * 100)}%`, transitionTimingFunction: "var(--ease-out-soft)" }}
              />
              {i === best && hover === null && (
                <span className="absolute -translate-y-1 text-[0.65rem] text-fg-muted tabular-nums" style={{ bottom: `${(d.total_cents / max) * 100}%` }}>
                  {money(d.total_cents)}
                </span>
              )}
              {hover === i && (
                <div className="pointer-events-none absolute z-10 w-max border border-line-strong bg-surface-2 px-3 py-2 text-xs shadow-[0_16px_32px_-8px_rgb(0_0_0/0.8)]" style={{ bottom: `calc(${(d.total_cents / max) * 100}% + 8px)` }}>
                  <p className="text-fg-faint">{shortDate(d.key)}</p>
                  <p className="font-display text-sm tabular-nums">{money(d.total_cents)}</p>
                  <p className="text-fg-faint">{d.count} contas</p>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
      <div className="mt-2 flex gap-0.5 pl-16">
        {days.map((d, i) => (
          <span key={d.key} className="flex-1 text-center text-[0.6rem] text-fg-faint tabular-nums">
            {days.length <= 16 || i % Math.ceil(days.length / 10) === 0 ? shortDate(d.key) : ""}
          </span>
        ))}
      </div>
    </div>
  );
}

/** Ranking em lista: nome, barra horizontal fina proporcional ao maior, valor em texto. */
function Ranking({ rows, detail, share }: { rows: Bucket[]; detail: (b: Bucket) => string; share?: number }) {
  const [open, setOpen] = useState<string[]>([]);
  if (rows.length === 0) return <p className="text-sm text-fg-faint">Sem dados.</p>;
  const max = Math.max(...rows.map((r) => r.total_cents), 1);
  return (
    <ul className="space-y-4">
      {rows.map((r, i) => (
        <li key={r.key}>
          {/* Produto com complementos: toque para ver cada opção (Suco → Laranja, Morango…). */}
          <div
            className={cx("flex items-baseline justify-between gap-4 text-sm", r.parts && "cursor-pointer")}
            onClick={() => r.parts && setOpen(open.includes(r.key) ? open.filter((x) => x !== r.key) : [...open, r.key])}
            aria-expanded={r.parts ? open.includes(r.key) : undefined}
          >
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="mr-1.5 font-display text-fg-faint tabular-nums">{String(i + 1).padStart(2, "0")}</span>
              <span className="truncate">{r.key}</span>
              {r.parts && <ChevronDown size={14} className={cx("shrink-0 self-center text-fg-faint transition-transform", open.includes(r.key) && "rotate-180")} />}
            </span>
            <span className="shrink-0 tabular-nums">
              {money(r.total_cents)}
              <span className="ml-2 text-xs text-fg-faint">{share ? `${Math.round((r.total_cents / share) * 100)}%` : detail(r)}</span>
            </span>
          </div>
          <div className="mt-2 h-1 bg-surface-3">
            <div className="h-full rounded-r-[2px] bg-accent transition-[width] duration-700" style={{ width: `${(r.total_cents / max) * 100}%`, transitionTimingFunction: "var(--ease-out-soft)" }} />
          </div>
          {r.parts && open.includes(r.key) && (
            <ul className="mt-3 space-y-1.5 border-l-2 border-accent/50 pl-3 text-sm text-fg-muted">
              {r.parts.map((v) => (
                <li key={v.key} className="flex items-baseline justify-between gap-4">
                  <span className="min-w-0 truncate">{v.key}</span>
                  <span className="shrink-0 tabular-nums">
                    {money(v.total_cents)}
                    <span className="ml-2 text-xs text-fg-faint">{v.count} un.</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ul>
  );
}
