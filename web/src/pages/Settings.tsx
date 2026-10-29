import { Minus, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { Alert, Button, Loading, PageHeader, SectionTitle, cx, stagger, useToast } from "../components/ui";
import { api, type Settings as SettingsData } from "../lib/api";

const PRESETS = [20, 50, 100, 200, 500, 1000];
const MAX = 9999;

export function Settings() {
  const toast = useToast();
  const [saved, setSaved] = useState<SettingsData | null>(null);
  const [count, setCount] = useState("");
  const [service, setService] = useState("");
  const [idle, setIdle] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api<SettingsData>("/settings").then((s) => {
      setSaved(s);
      setCount(String(s.table_count));
      setService(String(s.service_percent));
      setIdle(String(s.idle_minutes));
    });
  }, []);

  const n = Number(count);
  const sp = Number(service);
  const im = Number(idle);
  const valid = Number.isInteger(n) && n >= 1 && n <= MAX && service !== "" && sp >= 0 && sp <= 30 && im >= 5 && im <= 600;
  const changed = valid && (n !== saved?.table_count || sp !== saved?.service_percent || im !== saved?.idle_minutes);
  const step = (d: number) => setCount(String(Math.min(MAX, Math.max(1, (Number(count) || 0) + d))));

  async function save() {
    setSaving(true);
    setError("");
    try {
      setSaved(await api<SettingsData>("/settings", { method: "PUT", body: { table_count: n, service_percent: sp, idle_minutes: im } }));
      toast("Configurações salvas");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  if (saved === null) return <Loading />;

  return (
    <>
      <PageHeader kicker="Configuração" title="Salão" />

      <section className="entra max-w-2xl" style={stagger(1)}>
        <SectionTitle>Quantidade de mesas</SectionTitle>
        <p className="mb-8 max-w-lg text-sm leading-relaxed text-fg-muted">
          As mesas são numeradas de <strong className="text-fg">1</strong> até a quantidade definida aqui. Os garçons abrem qualquer uma digitando o número. Pode ir até {MAX.toLocaleString("pt-BR")}.
        </p>

        <div className="card flex items-stretch">
          <button onClick={() => step(-1)} aria-label="Menos uma mesa" className="flex w-16 items-center justify-center border-r border-line text-fg-muted transition-colors hover:text-accent sm:w-20">
            <Minus size={22} strokeWidth={1.4} />
          </button>
          <label className="flex flex-1 flex-col items-center py-6">
            <span className="label text-fg-faint">Mesas</span>
            <input
              inputMode="numeric"
              value={count}
              onChange={(e) => setCount(e.target.value.replace(/\D/g, "").slice(0, 4))}
              className="display mt-2 w-full bg-transparent text-center text-7xl text-fg outline-none sm:text-8xl"
              aria-label="Quantidade de mesas"
            />
          </label>
          <button onClick={() => step(1)} aria-label="Mais uma mesa" className="flex w-16 items-center justify-center border-l border-line text-fg-muted transition-colors hover:text-accent sm:w-20">
            <Plus size={22} strokeWidth={1.4} />
          </button>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          {PRESETS.map((p) => (
            <button
              key={p}
              onClick={() => setCount(String(p))}
              className={cx("label border px-3 py-2 text-[0.6rem] tabular-nums transition-colors duration-300", n === p ? "border-accent bg-accent text-white" : "border-line text-fg-faint hover:border-line-strong")}
            >
              {p}
            </button>
          ))}
        </div>

      </section>

      <section className="entra mt-14 max-w-2xl" style={stagger(2)}>
        <SectionTitle>Conta e atendimento</SectionTitle>
        <div className="grid gap-4 sm:grid-cols-2">
          <Number_ label="Taxa de serviço" suffix="%" value={service} onChange={setService} max={2} hint="Sugerida ao receber a conta; o caixa pode tirar. 0 desliga." />
          <Number_ label="Mesa ociosa após" suffix="min" value={idle} onChange={setIdle} max={3} hint="Sem pedido novo nesse tempo, a mesa aparece como ociosa no mapa." />
        </div>

        <div className="mt-8 space-y-4">
          {!valid && count !== "" && <Alert>Mesas de 1 a {MAX}, serviço de 0 a 30% e ociosa de 5 a 600 minutos.</Alert>}
          <Alert>{error}</Alert>
          <Button size="lg" onClick={save} disabled={!changed} loading={saving}>
            {changed ? "Salvar alterações" : "Salvo"}
          </Button>
        </div>
      </section>
    </>
  );
}

function Number_({ label, suffix, value, onChange, max, hint }: { label: string; suffix: string; value: string; onChange: (v: string) => void; max: number; hint: string }) {
  return (
    <label className="card block px-5 py-4">
      <span className="label text-fg-faint">{label}</span>
      <span className="mt-1 flex items-baseline gap-2">
        <input
          inputMode="numeric"
          value={value}
          onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, max))}
          className="display w-24 bg-transparent text-5xl text-fg outline-none"
        />
        <span className="label text-accent">{suffix}</span>
      </span>
      <span className="mt-2 block text-xs leading-relaxed text-fg-faint">{hint}</span>
    </label>
  );
}
