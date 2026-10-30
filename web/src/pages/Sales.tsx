import { ChartColumn } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { PRESETS, PeriodPicker, rangeQuery, type Range } from "../components/Period";
import { Alert, Empty, Loading, PageHeader, SectionTitle, Tabs, cx, stagger } from "../components/ui";
import { Heatmap, Losses, Products, Waiters, type Analysis } from "./Analysis";
import { DayLine, DayTable, Donut, RankTable, SeriesLine, SeriesTable, ViewToggle, useView, type View } from "../components/Charts";
import { api, paymentLabel, money, type Bucket, type Sales as SalesData, type Series } from "../lib/api";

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
  const [dayView, setDayView] = useView("vendas-dia", "linha");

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
        <TabView section="garcons" options={["linha", "rosca", "tabela"]} initial="tabela">
          {(view) =>
            view === "linha" ? (
              <SeriesLine series={data.series.waiter} buckets={data.series.buckets} hourly={data.series.hourly} />
            ) : view === "rosca" ? (
              <Donut rows={data.by_waiter} detail={accounts} />
            ) : (
              <Waiters rows={analysis.waiters} range={slug} />
            )
          }
        </TabView>
      ) : tab === "produtos" ? (
        <TabView section="produtos" options={["linha", "rosca", "tabela"]} initial="tabela">
          {(view) =>
            view === "tabela" ? (
              <Products data={analysis} range={slug} />
            ) : (
              <div className="grid grid-cols-[minmax(0,1fr)] gap-12 xl:grid-cols-2">
                <section className="entra min-w-0">
                  <SectionTitle>Produtos</SectionTitle>
                  {view === "linha" ? <SeriesLine series={data.series.product} buckets={data.series.buckets} hourly={data.series.hourly} /> : <Donut rows={analysis.products.filter((x) => x.qty > 0).map((x) => ({ key: x.name, total_cents: x.total_cents, count: x.qty }))} detail={units} />}
                </section>
                <section className="entra min-w-0" style={stagger(1)}>
                  <SectionTitle>Categorias</SectionTitle>
                  {view === "linha" ? <SeriesLine series={data.series.category} buckets={data.series.buckets} hourly={data.series.hourly} /> : <Donut rows={analysis.categories} detail={units} />}
                </section>
              </div>
            )
          }
        </TabView>
      ) : tab === "horarios" ? (
        <TabView section="horarios" options={["mapa", "linha", "tabela"]} initial="mapa">
          {(view) => {
            if (view === "mapa") return <Heatmap data={analysis} range={slug} />;
            const hours = byHour(analysis);
            return (
              <section className="entra">
                <SectionTitle>Faturamento por hora do dia</SectionTitle>
                {view === "linha" ? <SeriesLine series={hours.series} buckets={hours.buckets} hourly /> : <SeriesTable series={hours.series} buckets={hours.buckets} hourly />}
              </section>
            );
          }}
        </TabView>
      ) : tab === "perdas" ? (
        <TabView section="perdas" options={["linha", "rosca", "tabela"]} initial="tabela">
          {(view) => (
            <Losses
              data={analysis}
              range={slug}
              gross={gross}
              chart={
                view === "linha" ? (
                  <SeriesLine series={data.series.canceled} buckets={data.series.buckets} hourly={data.series.hourly} />
                ) : view === "rosca" ? (
                  <Donut rows={analysis.canceled.map((c) => ({ key: c.reason, total_cents: c.cents, count: c.units }))} detail={(b) => `${b.count} ${b.count === 1 ? "item" : "itens"}`} />
                ) : undefined
              }
            />
          )}
        </TabView>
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

          {/* Um dia só: o eixo vira as horas do dia. */}
          {(data.by_day.length > 1 || data.series.hourly) && (
            <section className="entra mb-14" style={stagger(1)}>
              <SectionTitle right={<ViewToggle value={dayView} options={["linha", "tabela"]} onChange={setDayView} />}>{data.series.hourly ? "Faturamento por hora" : "Faturamento por dia"}</SectionTitle>
              {data.series.hourly ? (
                dayView === "tabela" ? (
                  <SeriesTable series={sumSeries(data)} buckets={data.series.buckets} hourly />
                ) : (
                  <SeriesLine series={sumSeries(data)} buckets={data.series.buckets} hourly />
                )
              ) : dayView === "tabela" ? (
                <DayTable days={data.by_day} />
              ) : (
                <DayLine days={data.by_day} />
              )}
            </section>
          )}

          <div className="grid grid-cols-[minmax(0,1fr)] gap-12 lg:grid-cols-2">
            <RankSection section="geral-produtos" title="Produtos mais vendidos" i={2} rows={data.by_product} unit="Unidades" detail={units} line={data.series.product} data={data} initial="tabela" />
            <div className="space-y-12">
              <RankSection section="geral-garcons" title="Por garçom" i={3} rows={data.by_waiter} unit="Contas" detail={accounts} line={data.series.waiter} data={data} initial="tabela" />
              <RankSection
                section="geral-pagamentos"
                title="Por forma de pagamento"
                i={4}
                rows={data.by_payment.map((b) => ({ ...b, key: paymentLabel(b.key) }))}
                unit="Contas"
                detail={accounts}
                line={data.series.payment.map((x) => ({ ...x, key: paymentLabel(x.key) }))}
                data={data}
                initial="rosca"
              />
            </div>
          </div>
        </>
      )}
    </>
  );
}

const accounts = (b: Bucket) => `${b.count} ${b.count === 1 ? "conta" : "contas"}`;
const units = (b: Bucket) => `${b.count} un.`;

/** Total de todas as séries, para a linha única do faturamento por hora. */
function sumSeries(d: SalesData): Series[] {
  const values = d.series.buckets.map((_, i) => d.series.waiter.reduce((s, x) => s + x.values[i], 0));
  return [{ key: "Faturamento", total_cents: values.reduce((a, b) => a + b, 0), values }];
}

/** Soma o mapa dia × hora em uma linha só, da primeira à última hora com venda. */
function byHour(a: Analysis) {
  const totals = Array.from({ length: 24 }, (_, h) => a.heat.reduce((s, day) => s + day[h], 0));
  const used = totals.flatMap((v, h) => (v ? [h] : []));
  if (!used.length) return { buckets: [], series: [] as Series[] };
  const hours = Array.from({ length: used[used.length - 1] - used[0] + 1 }, (_, i) => used[0] + i);
  const values = hours.map((h) => totals[h]);
  return { buckets: hours.map(String), series: [{ key: "Faturamento", total_cents: values.reduce((x, y) => x + y, 0), values }] };
}

/** Aba com os botões de visualização no topo; a escolha fica guardada. */
function TabView({ section, options, initial, children }: { section: string; options: View[]; initial: View; children: (view: View) => ReactNode }) {
  const [view, setView] = useView(`aba-${section}`, initial);
  return (
    <>
      <div className="mb-6 flex justify-end">
        <ViewToggle value={view} options={options} onChange={setView} />
      </div>
      {children(view)}
    </>
  );
}

/** Ranking na visualização escolhida: linha (ao longo do tempo), pizza (rosca) ou tabela. */
function RankSection({ section, title, i, rows, unit, detail, line, data, initial }: { section: string; title: string; i: number; rows: Bucket[]; unit: string; detail: (b: Bucket) => string; line: Series[]; data: SalesData; initial: View }) {
  const [view, setView] = useView(section, initial);
  return (
    <section className="entra min-w-0" style={stagger(i)}>
      <SectionTitle right={<ViewToggle value={view} options={["linha", "rosca", "tabela"]} onChange={setView} />}>{title}</SectionTitle>
      {view === "linha" ? <SeriesLine series={line} buckets={data.series.buckets} hourly={data.series.hourly} /> : view === "rosca" ? <Donut rows={rows} detail={detail} /> : <RankTable rows={rows} detail={detail} unit={unit} />}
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
