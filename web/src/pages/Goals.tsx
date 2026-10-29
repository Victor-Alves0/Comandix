import { CircleCheck, Target } from "lucide-react";
import { useEffect, useState } from "react";
import { Alert, Button, Loading, PageHeader, SectionTitle, TextField, cx, stagger, useToast } from "../components/ui";
import { api, money, type Goals as GoalsData } from "../lib/api";

const toInput = (cents: number) => (cents ? (cents / 100).toFixed(2).replace(".", ",") : "");
const toCents = (s: string) => Math.round(parseFloat(s.replace(/\./g, "").replace(",", ".")) * 100) || 0;

export function Goals() {
  const toast = useToast();
  const [data, setData] = useState<GoalsData | null>(null);
  const [daily, setDaily] = useState("");
  const [monthly, setMonthly] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const apply = (g: GoalsData) => {
    setData(g);
    setDaily(toInput(g.daily_goal_cents));
    setMonthly(toInput(g.monthly_goal_cents));
  };
  useEffect(() => {
    api<GoalsData>("/goals").then(apply).catch((e) => setError(e.message));
  }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      apply(await api<GoalsData>("/goals", { method: "PUT", body: { daily_goal_cents: toCents(daily), monthly_goal_cents: toCents(monthly) } }));
      toast("Metas salvas");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  if (!data) return error ? <Alert>{error}</Alert> : <Loading />;

  // Projeção simples: se o ritmo do mês se mantiver até o último dia.
  const projection = Math.round((data.month_cents / data.day_of_month) * data.days_in_month);
  const daysLeft = data.days_in_month - data.day_of_month + 1;
  const neededPerDay = data.monthly_goal_cents > data.month_cents ? Math.ceil((data.monthly_goal_cents - data.month_cents) / daysLeft) : 0;

  return (
    <>
      <PageHeader kicker="Relatórios" title="Metas" />

      <div className="grid gap-12 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="space-y-6">
          <Meter i={1} label="Meta do dia" value={data.today_cents} goal={data.daily_goal_cents} />
          <Meter i={2} label="Meta do mês" value={data.month_cents} goal={data.monthly_goal_cents} marker={data.day_of_month / data.days_in_month} />

          <div className="entra grid grid-cols-2 border border-line bg-surface-0/60" style={stagger(3)}>
            <div className="border-r border-line p-5">
              <p className="label text-[0.58rem] text-fg-faint">Projeção do mês</p>
              <p className="mt-2 font-display text-2xl font-light tabular-nums">{money(projection)}</p>
              <p className="mt-1 text-xs text-fg-faint">mantendo o ritmo atual</p>
            </div>
            <div className="p-5">
              <p className="label text-[0.58rem] text-fg-faint">Preciso vender por dia</p>
              <p className="mt-2 font-display text-2xl font-light tabular-nums">{data.monthly_goal_cents ? money(neededPerDay) : "—"}</p>
              <p className="mt-1 text-xs text-fg-faint">{daysLeft} dias até o fim do mês</p>
            </div>
          </div>
        </div>

        <form onSubmit={save} className="entra space-y-6" style={stagger(2)}>
          <SectionTitle>Definir metas</SectionTitle>
          <TextField label="Meta diária (R$)" inputMode="decimal" value={daily} onChange={(e) => setDaily(e.target.value)} placeholder="0,00" />
          <TextField label="Meta mensal (R$)" inputMode="decimal" value={monthly} onChange={(e) => setMonthly(e.target.value)} placeholder="0,00" />
          <Alert>{error}</Alert>
          <Button type="submit" size="lg" className="w-full" loading={saving}>
            Salvar metas
          </Button>
        </form>
      </div>
    </>
  );
}

/** Medidor: barra de progresso com valor e percentual em texto; a marca fina indica onde o mês "deveria" estar hoje. */
function Meter({ label, value, goal, marker, i }: { label: string; value: number; goal: number; marker?: number; i: number }) {
  const pct = goal ? value / goal : 0;
  const done = goal > 0 && pct >= 1;
  return (
    <section className="card entra p-6" style={stagger(i)}>
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="label flex items-center gap-2 text-[0.6rem] text-fg-faint">
            <Target size={12} /> {label}
          </p>
          <p className="mt-3 font-display text-4xl font-extralight tabular-nums">{money(value)}</p>
          <p className="mt-1 text-sm text-fg-faint">{goal ? `de ${money(goal)}` : "Meta não definida"}</p>
        </div>
        {goal > 0 && (
          <p className={cx("flex items-center gap-1.5 font-display text-3xl font-light tabular-nums", done ? "text-success" : "text-fg")}>
            {done && <CircleCheck size={20} />}
            {Math.round(pct * 100)}%
          </p>
        )}
      </div>
      {goal > 0 && (
        <div className="relative mt-6 h-2 bg-surface-3" role="meter" aria-valuemin={0} aria-valuemax={goal} aria-valuenow={value} aria-label={label}>
          <div
            className={cx("h-full rounded-r-[2px] transition-[width] duration-1000", done ? "bg-success" : "bg-accent")}
            style={{ width: `${Math.min(100, pct * 100)}%`, transitionTimingFunction: "var(--ease-out-soft)" }}
          />
          {marker !== undefined && (
            <span className="absolute -top-1.5 -bottom-1.5 w-px bg-fg-muted" style={{ left: `${marker * 100}%` }} title="Onde o mês deveria estar hoje" />
          )}
        </div>
      )}
      {marker !== undefined && goal > 0 && <p className="mt-3 text-xs text-fg-faint">A linha fina marca o ritmo esperado para hoje.</p>}
    </section>
  );
}
