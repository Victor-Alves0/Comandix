import { ArrowDownRight, ArrowUpRight, ChefHat, ChevronRight, CircleCheck, Clock, LayoutGrid, TriangleAlert, HandCoins, Wallet } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { printProblems, printStopped, printText } from "../components/PrintStatus";
import { Loading, Tag, cx, stagger } from "../components/ui";
import { ago, api, money, pad, since, type Bucket, type Dashboard, type QueueStatus } from "../lib/api";
import { useAuth } from "../lib/auth";
import { usePolling } from "../lib/usePolling";

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Bom dia" : h < 18 ? "Boa tarde" : "Boa noite";
}

const WEEKDAY = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];

const duration = (min: number) => (min < 60 ? `${min} min` : `${Math.floor(min / 60)}h${String(min % 60).padStart(2, "0")}`);

/** Card no padrão do YaProva: título em caixa-alta pequena, "Abrir ›" e superfície escura. */
function Card({ title, to, children, className, i }: { title: string; to?: string; children: ReactNode; className?: string; i: number }) {
  return (
    <section className={cx("entra flex flex-col", className)} style={stagger(i)} aria-label={title}>
      <div className="mb-3 flex items-center justify-between">
        <h2 className="label text-fg">{title}</h2>
        {to && (
          <Link to={to} className="label flex items-center gap-1 text-fg-faint transition-colors duration-300 hover:text-fg">
            Abrir <ChevronRight size={12} />
          </Link>
        )}
      </div>
      <div className="flex-1 border border-line bg-surface-1 p-6">{children}</div>
    </section>
  );
}

type Notice = { tone: "accent" | "warning" | "success"; tag: string; text: string; to?: string };

/** Avisos do dia, escritos a partir dos números: o que pede atenção agora vem primeiro. */
function notices(d: Dashboard, printers: QueueStatus[], admin: boolean): Notice[] {
  const out: Notice[] = [];
  // Impressora parada vem antes de tudo: pedido que não sai na produção é cliente esperando.
  for (const q of printProblems(printers)) {
    const what = printText(q);
    const queued = q.queued ? ` ${q.queued} ${q.queued === 1 ? "cupom esperando" : "cupons esperando"}.` : "";
    out.push({ tone: printStopped(q) ? "accent" : "warning", tag: q.name, text: `${what.charAt(0).toUpperCase() + what.slice(1)} · ${ago(q.since)}.${queued}`, to: admin ? "/gestao/impressoras" : undefined });
  }
  if (!d.cash_session) out.push({ tone: "warning", tag: "Caixa fechado", text: "Abra o caixa para poder receber as contas.", to: "/caixa" });
  if (d.open.bill_requested) out.push({ tone: "warning", tag: "Conta pedida", text: `${d.open.bill_requested} ${d.open.bill_requested === 1 ? "mesa espera" : "mesas esperam"} para pagar.`, to: "/contas" });
  if (d.kitchen.oldest_min >= 20) out.push({ tone: "accent", tag: "Produção", text: `Tem pedido esperando há ${duration(d.kitchen.oldest_min)}.`, to: "/cozinha/pedidos" });
  if (d.kitchen.ready) out.push({ tone: "success", tag: "Para servir", text: `${d.kitchen.ready} ${d.kitchen.ready === 1 ? "prato pronto" : "pratos prontos"} esperando o garçom.`, to: "/mesas" });
  if (d.canceled.units) out.push({ tone: "accent", tag: "Cancelamentos", text: `${d.canceled.units} ${d.canceled.units === 1 ? "item cancelado" : "itens cancelados"} hoje (${money(d.canceled.cents)}).`, to: "/relatorios/historico" });
  const goal = d.goals.daily_cents;
  if (goal && d.today.revenue_cents >= goal) out.push({ tone: "success", tag: "Meta", text: `Meta do dia batida: ${money(d.today.revenue_cents)} de ${money(goal)}.`, to: "/relatorios/metas" });
  return out;
}

export function Home() {
  const { user } = useAuth();
  const { data: d } = usePolling(() => api<Dashboard>("/dashboard"), 15000);
  const { data: printers } = usePolling(() => api<QueueStatus[]>("/print-queue"), 6000);
  if (!d) return <Loading />;

  const name = user?.name.trim().split(" ")[0] ?? "";
  const avg = d.today.orders ? Math.round(d.today.revenue_cents / d.today.orders) : 0;
  const lastWeekDay = WEEKDAY[(new Date().getDay() + 7) % 7];
  const delta = d.last_week.revenue_cents ? (d.today.revenue_cents - d.last_week.revenue_cents) / d.last_week.revenue_cents : null;
  const list = notices(d, printers ?? [], user?.role === "admin");

  return (
    <div>
      <header className="entra flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
        <h1 className="font-display text-4xl leading-tight font-semibold tracking-[-0.03em] sm:text-5xl">
          {greeting()},
          <br />
          <span className="font-light text-fg-muted">{name}.</span>
        </h1>
        <p className="label text-fg-faint">
          {new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" })}
        </p>
      </header>

      {/* Atalhos, como os favoritos do YaProva. */}
      <nav className="entra mt-10 grid grid-cols-2 gap-2 sm:grid-cols-4" style={stagger(1)} aria-label="Atalhos">
        {[
          { to: "/mesas", label: "Mesas", icon: LayoutGrid, detail: `${d.open.tables} abertas` },
          { to: "/contas", label: "Contas", icon: Wallet, detail: d.open.bill_requested ? `${d.open.bill_requested} pediram` : "em aberto" },
          { to: "/cozinha/pedidos", label: "Produção", icon: ChefHat, detail: `${d.kitchen.pending + d.kitchen.preparing} na fila` },
          { to: "/caixa", label: "Caixa", icon: HandCoins, detail: d.cash_session ? `#${d.cash_session} aberto` : "fechado" },
        ].map(({ to, label, icon: Icon, detail }) => (
          <Link key={to} to={to} className="group flex items-center gap-3 border border-line bg-surface-1 px-4 py-3.5 transition-colors duration-300 hover:border-line-strong">
            <Icon size={16} strokeWidth={1.5} className="text-fg-faint transition-colors group-hover:text-accent" />
            <span className="label flex-1 text-fg-muted transition-colors group-hover:text-fg">{label}</span>
            <span className="text-xs text-fg-faint tabular-nums">{detail}</span>
          </Link>
        ))}
      </nav>

      {/* Números do dia. */}
      <div className="entra mt-10 grid grid-cols-2 border border-line bg-surface-0/60 lg:grid-cols-4" style={stagger(2)}>
        <Kpi
          label="Faturamento hoje"
          value={money(d.today.revenue_cents)}
          detail={
            delta === null ? (
              `sem vendas na ${lastWeekDay} passada até agora`
            ) : (
              <span className={cx("inline-flex items-center gap-1", delta >= 0 ? "text-success" : "text-accent")}>
                {delta >= 0 ? <ArrowUpRight size={12} /> : <ArrowDownRight size={12} />}
                {Math.abs(Math.round(delta * 100))}% <span className="text-fg-faint">vs {lastWeekDay} passada até esta hora</span>
              </span>
            )
          }
        />
        <Kpi label="Contas fechadas" value={String(d.today.orders)} detail={d.today.orders ? `ticket médio ${money(avg)}` : "nenhuma ainda"} />
        <Kpi label="Em aberto agora" value={money(d.open.total_cents)} detail={`${d.open.tables} ${d.open.tables === 1 ? "mesa" : "mesas"} de ${d.open.table_count}`} accent />
        <Kpi label="Permanência média" value={d.today.avg_stay_min ? duration(d.today.avg_stay_min) : "—"} detail={`${d.today.items} itens vendidos`} />
      </div>

      <div className="mt-12 grid grid-cols-1 items-start gap-8 xl:grid-cols-[1.25fr_1fr_0.9fr]">
        {/* Coluna 1: vendas por hora + meta */}
        <div className="space-y-8">
          <Card title="Vendas por hora" to="/relatorios/vendas" i={3}>
            <HourBars hours={d.by_hour} />
          </Card>
          <Card title="Meta do dia" to="/relatorios/metas" i={4}>
            <Goal value={d.today.revenue_cents} goal={d.goals.daily_cents} />
            {d.goals.monthly_cents > 0 && (
              <p className="mt-5 border-t border-line pt-4 text-sm text-fg-muted">
                Mês: <span className="text-fg tabular-nums">{money(d.goals.month_cents)}</span> de {money(d.goals.monthly_cents)} ·{" "}
                <span className="tabular-nums">{Math.round((d.goals.month_cents / d.goals.monthly_cents) * 100)}%</span>
              </p>
            )}
          </Card>
          <Card title="Mais pedidos hoje" i={8}>
            {d.top_products.length === 0 ? <p className="text-sm text-fg-faint">Nenhum pedido hoje ainda.</p> : <Ranking rows={d.top_products} unit="un." />}
          </Card>
        </div>

        {/* Coluna 2: salão e cozinha agora */}
        <div className="space-y-8">
          <Card title="Salão agora" to="/mesas" i={5}>
            <Occupancy d={d} />
          </Card>
          <Card title="Produção agora" to="/cozinha/pedidos" i={6}>
            <div className="grid grid-cols-4 gap-4">
              <Mini label="Pendentes" value={d.kitchen.pending} />
              <Mini label="Preparando" value={d.kitchen.preparing} />
              <Mini label="A levar" value={d.kitchen.ready} accent={d.kitchen.ready > 0} />
              <Mini label="Concluídos" value={d.kitchen.done} />
            </div>
            {/* O que já saiu da cozinha e ainda não chegou na mesa (ou no cliente, se for para viagem). */}
            {d.kitchen.to_deliver.length > 0 && (
              <ul className="mt-5 space-y-1.5 border-t border-line pt-4">
                {d.kitchen.to_deliver.slice(0, 6).map((t, i) => {
                  const late = Date.now() - new Date(t.ready_at.replace(" ", "T") + "Z").getTime() > 5 * 60000;
                  return (
                    <li key={i} className="flex items-center gap-3 text-sm">
                      <span className="w-9 shrink-0 font-display text-lg font-light text-accent tabular-nums">{pad(t.table)}</span>
                      <span className="min-w-0 flex-1 truncate">
                        {t.qty}× {t.product}
                        <span className="text-fg-faint"> · {t.waiter.split(" ")[0]}</span>
                      </span>
                      {t.takeaway && <Tag tone="orange">Viagem</Tag>}
                      <span className={cx("shrink-0 text-xs tabular-nums", late ? "text-accent" : "text-fg-faint")}>{since(t.ready_at) === "agora" ? "pronto agora" : `pronto há ${since(t.ready_at)}`}</span>
                    </li>
                  );
                })}
                {d.kitchen.to_deliver.length > 6 && <li className="text-xs text-fg-faint">+ {d.kitchen.to_deliver.length - 6} esperando</li>}
              </ul>
            )}
            <p className="mt-5 flex items-center gap-2 border-t border-line pt-4 text-sm text-fg-muted">
              <Clock size={13} className="text-fg-faint" />
              {d.kitchen.pending + d.kitchen.preparing === 0 ? (
                "Nenhum prato esperando."
              ) : (
                <>
                  Espera média <span className="text-fg tabular-nums">{duration(d.kitchen.avg_wait_min)}</span> · maior{" "}
                  <span className={cx("tabular-nums", d.kitchen.oldest_min >= 20 ? "text-accent" : "text-fg")}>{duration(d.kitchen.oldest_min)}</span>
                </>
              )}
            </p>
          </Card>
          <Card title="Equipe e pagamentos" i={9}>
            {d.top_waiters.length === 0 && d.payments.length === 0 ? (
              <p className="text-sm text-fg-faint">Aparece quando a primeira conta for fechada.</p>
            ) : (
              <>
                {d.top_waiters.length > 0 && (
                  <>
                    <p className="label mb-3 text-[0.56rem] text-fg-faint">Garçons · vendas fechadas</p>
                    <Ranking rows={d.top_waiters} money />
                  </>
                )}
                {d.payments.length > 0 && (
                  <>
                    <p className="label mt-6 mb-3 text-[0.56rem] text-fg-faint">Formas de pagamento</p>
                    <Ranking rows={d.payments} money />
                  </>
                )}
              </>
            )}
          </Card>
        </div>

        {/* Coluna 3: avisos e destaques */}
        <div className="space-y-8">
          <Card title="Avisos" i={7}>
            {list.length === 0 ? (
              <p className="flex items-center gap-2 text-sm text-fg-faint">
                <CircleCheck size={15} className="text-success" /> Tudo em ordem por aqui.
              </p>
            ) : (
              <ul className="space-y-3">
                {list.map((n) => (
                  <li key={n.tag + n.text}>
                    <Link
                      to={n.to ?? "/"}
                      className={cx(
                        "block border-l-2 bg-surface-2 p-4 transition-colors hover:bg-surface-3",
                        n.tone === "accent" ? "border-accent" : n.tone === "warning" ? "border-warning" : "border-success",
                      )}
                    >
                      <Tag tone={n.tone}>
                        {n.tone === "accent" && <TriangleAlert size={10} />} {n.tag}
                      </Tag>
                      <p className="mt-2 text-sm text-fg-muted">{n.text}</p>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}

function Kpi({ label, value, detail, accent }: { label: string; value: string; detail?: ReactNode; accent?: boolean }) {
  return (
    <div className="border-line p-5 max-lg:nth-[-n+2]:border-b max-lg:odd:border-r lg:not-last:border-r sm:p-6">
      <p className="label text-[0.58rem] text-fg-faint">{label}</p>
      <p className={cx("mt-2 font-display text-2xl font-light tabular-nums sm:text-4xl", accent ? "text-accent" : "text-fg")}>{value}</p>
      {detail && <p className="mt-1.5 text-[0.72rem] text-fg-faint">{detail}</p>}
    </div>
  );
}

function Mini({ label, value, accent }: { label: string; value: number; accent?: boolean }) {
  return (
    <div>
      <p className="label text-[0.54rem] text-fg-faint">{label}</p>
      <p className={cx("mt-1.5 font-display text-3xl font-light tabular-nums", accent ? "text-accent" : "text-fg")}>{value}</p>
    </div>
  );
}

/** Ocupação: uma barra fina com as mesas abertas e, embaixo, quantas pediram conta ou estão ociosas. */
function Occupancy({ d }: { d: Dashboard }) {
  const pct = d.open.table_count ? d.open.tables / d.open.table_count : 0;
  return (
    <>
      <div className="flex items-end justify-between">
        <p className="font-display text-4xl font-extralight tabular-nums">
          {d.open.tables}
          <span className="text-lg text-fg-faint"> / {d.open.table_count}</span>
        </p>
        <p className="font-display text-xl font-light tabular-nums text-fg-muted">{Math.round(pct * 100)}%</p>
      </div>
      <div className="mt-4 h-2 bg-surface-3" role="meter" aria-label="Ocupação do salão" aria-valuemin={0} aria-valuemax={d.open.table_count} aria-valuenow={d.open.tables}>
        <div className="h-full rounded-r-[2px] bg-accent transition-[width] duration-1000" style={{ width: `${Math.max(pct * 100, d.open.tables ? 1 : 0)}%`, transitionTimingFunction: "var(--ease-out-soft)" }} />
      </div>
      <dl className="mt-5 grid grid-cols-2 gap-4 border-t border-line pt-4 text-sm">
        <div>
          <dt className="label flex items-center gap-1.5 text-[0.54rem] text-fg-faint">
            <span className="size-2 bg-warning" /> Pediram a conta
          </dt>
          <dd className="mt-1 font-display text-2xl font-light tabular-nums">{d.open.bill_requested}</dd>
        </div>
        <div>
          <dt className="label flex items-center gap-1.5 text-[0.54rem] text-fg-faint">
            <span className="size-2 border border-accent bg-accent/10" /> Ociosas
          </dt>
          <dd className="mt-1 font-display text-2xl font-light tabular-nums">{d.open.idle}</dd>
        </div>
      </dl>
    </>
  );
}

function Goal({ value, goal }: { value: number; goal: number }) {
  if (!goal)
    return (
      <p className="text-sm text-fg-faint">
        Sem meta definida.{" "}
        <Link to="/relatorios/metas" className="text-fg-muted underline-offset-4 hover:text-accent hover:underline">
          Definir meta
        </Link>
      </p>
    );
  const pct = value / goal;
  const done = pct >= 1;
  return (
    <>
      <div className="flex items-end justify-between gap-4">
        <div>
          <p className="font-display text-4xl font-extralight tabular-nums">{money(value)}</p>
          <p className="mt-1 text-sm text-fg-faint">de {money(goal)}</p>
        </div>
        <p className={cx("flex items-center gap-1.5 font-display text-3xl font-light tabular-nums", done ? "text-success" : "text-fg")}>
          {done && <CircleCheck size={20} />}
          {Math.round(pct * 100)}%
        </p>
      </div>
      <div className="mt-5 h-2 bg-surface-3" role="meter" aria-label="Meta do dia" aria-valuemin={0} aria-valuemax={goal} aria-valuenow={value}>
        <div className={cx("h-full rounded-r-[2px] transition-[width] duration-1000", done ? "bg-success" : "bg-accent")} style={{ width: `${Math.min(100, pct * 100)}%`, transitionTimingFunction: "var(--ease-out-soft)" }} />
      </div>
      {!done && <p className="mt-3 text-xs text-fg-faint">Faltam {money(goal - value)}.</p>}
    </>
  );
}

/** Ranking com barra fina proporcional ao maior; o valor fica em texto ao lado. */
function Ranking({ rows, unit, money: asMoney }: { rows: Bucket[]; unit?: string; money?: boolean }) {
  const val = (b: Bucket) => (asMoney ? b.total_cents : b.count);
  const max = Math.max(...rows.map(val), 1);
  return (
    <ul className="space-y-3.5">
      {rows.map((r) => (
        <li key={r.key}>
          <div className="flex items-baseline justify-between gap-4 text-sm">
            <span className="min-w-0 truncate text-fg-muted">{r.key}</span>
            <span className="shrink-0 tabular-nums">
              {asMoney ? money(r.total_cents) : `${r.count} ${unit}`}
              {!asMoney && <span className="ml-2 text-xs text-fg-faint">{money(r.total_cents)}</span>}
            </span>
          </div>
          <div className="mt-1.5 h-1 bg-surface-3">
            <div className="h-full rounded-r-[2px] bg-accent transition-[width] duration-700" style={{ width: `${(val(r) / max) * 100}%`, transitionTimingFunction: "var(--ease-out-soft)" }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Barras por hora (uma série): da abertura até agora, com dica ao passar o mouse e rótulo só no pico. */
function HourBars({ hours }: { hours: Bucket[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const now = new Date().getHours();
  const byHour = new Map(hours.map((h) => [Number(h.key), h]));
  const first = Math.min(11, ...hours.map((h) => Number(h.key)));
  const last = Math.max(now, ...hours.map((h) => Number(h.key)));
  const rows = Array.from({ length: last - first + 1 }, (_, i) => byHour.get(first + i) ?? { key: String(first + i), total_cents: 0, count: 0 });
  const max = Math.max(...rows.map((r) => r.total_cents), 1);
  const best = rows.findIndex((r) => r.total_cents === max && max > 1);

  if (!hours.length) return <p className="text-sm text-fg-faint">As vendas aparecem aqui conforme as contas forem fechadas.</p>;

  return (
    <div>
      <div className="relative h-44">
        <div className="absolute inset-x-0 top-4 border-t border-line/50" />
        <div className="absolute inset-x-0 bottom-0 border-t border-line-strong" />
        <div className="absolute inset-0 flex items-end gap-0.5 pt-4">
          {rows.map((r, i) => {
            const h = (r.total_cents / max) * 100;
            return (
              <div
                key={r.key}
                className="relative flex h-full flex-1 items-end justify-center"
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover(null)}
                onClick={() => setHover(i)}
              >
                <div
                  className={cx("w-full max-w-8 rounded-t-[4px] transition-[height,opacity] duration-500", hover === null || hover === i ? "bg-accent" : "bg-accent/45")}
                  style={{ height: `${r.total_cents ? Math.max(2, h) : 0}%`, transitionTimingFunction: "var(--ease-out-soft)" }}
                />
                {i === best && hover === null && (
                  <span className="absolute -translate-y-1 text-[0.62rem] whitespace-nowrap text-fg-muted tabular-nums" style={{ bottom: `${h}%` }}>
                    {money(r.total_cents)}
                  </span>
                )}
                {hover === i && (
                  <div className="pointer-events-none absolute z-10 w-max border border-line-strong bg-surface-2 px-3 py-2 text-xs shadow-[0_16px_32px_-8px_rgb(0_0_0/0.8)]" style={{ bottom: `calc(${h}% + 8px)` }}>
                    <p className="text-fg-faint">
                      {r.key}h – {Number(r.key) + 1}h{Number(r.key) === now ? " · agora" : ""}
                    </p>
                    <p className="font-display text-sm tabular-nums">{money(r.total_cents)}</p>
                    <p className="text-fg-faint">
                      {r.count} {r.count === 1 ? "conta" : "contas"}
                    </p>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
      <div className="mt-2 flex gap-0.5">
        {rows.map((r, i) => (
          <span key={r.key} className={cx("flex-1 text-center text-[0.6rem] tabular-nums", Number(r.key) === now ? "text-accent" : "text-fg-faint")}>
            {rows.length <= 12 || i % 2 === 0 ? `${r.key}h` : ""}
          </span>
        ))}
      </div>
    </div>
  );
}
