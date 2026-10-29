import { Minus, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { Alert, Button, Loading, PageHeader, SectionTitle, cx, stagger, useToast } from "../components/ui";
import { api } from "../lib/api";

const PRESETS = [20, 50, 100, 200, 500, 1000];
const MAX = 9999;

export function Settings() {
  const toast = useToast();
  const [saved, setSaved] = useState<number | null>(null);
  const [count, setCount] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api<{ table_count: number }>("/settings").then((s) => {
      setSaved(s.table_count);
      setCount(String(s.table_count));
    });
  }, []);

  const n = Number(count);
  const valid = Number.isInteger(n) && n >= 1 && n <= MAX;
  const changed = valid && n !== saved;
  const step = (d: number) => setCount(String(Math.min(MAX, Math.max(1, (Number(count) || 0) + d))));

  async function save() {
    setSaving(true);
    setError("");
    try {
      await api("/settings", { method: "PUT", body: { table_count: n } });
      setSaved(n);
      toast(`Salão com ${n} mesas`);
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

        <div className="mt-8 space-y-4">
          {!valid && count !== "" && <Alert>Informe um número entre 1 e {MAX}.</Alert>}
          <Alert>{error}</Alert>
          <Button size="lg" onClick={save} disabled={!changed} loading={saving}>
            {changed ? `Salvar ${n} mesas` : "Salvo"}
          </Button>
        </div>
      </section>
    </>
  );
}
