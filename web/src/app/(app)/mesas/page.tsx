"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, Button, ErrorText, Field, Input, PageHeader, Sheet, cx } from "@/components/ui";
import { api, type Table } from "@/lib/api";

type Form = { id: number; number: string; seats: string; active: boolean };

export default function FloorPage() {
  const [tables, setTables] = useState<Table[]>([]);
  const [form, setForm] = useState<Form | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(() => api<Table[]>("/tables?all=1").then(setTables), []);
  useEffect(() => {
    load();
  }, [load]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    const body = { number: Number(form.number), seats: Number(form.seats), active: form.active };
    try {
      if (form.id) await api(`/tables/${form.id}`, { method: "PUT", body });
      else await api("/tables", { method: "POST", body });
      setForm(null);
      load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const edit = (t?: Table) => {
    setError("");
    const next = Math.max(0, ...tables.map((x) => x.number)) + 1;
    setForm(t ? { id: t.id, number: String(t.number), seats: String(t.seats), active: t.active } : { id: 0, number: String(next), seats: "4", active: true });
  };

  return (
    <>
      <PageHeader kicker="Configuração do salão" title="Salão" action={<Button onClick={() => edit()}>+ Mesa</Button>} />

      <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 lg:grid-cols-6">
        {tables.map((t) => (
          <button
            key={t.id}
            onClick={() => edit(t)}
            className={cx("flex aspect-square flex-col items-center justify-center gap-1 border-2 border-onyx bg-gunmetal/60 transition-colors hover:border-magenta", !t.active && "opacity-40")}
          >
            <span className="headline text-5xl font-extrabold">{String(t.number).padStart(2, "0")}</span>
            <span className="text-xs text-slate">{t.seats} lugares</span>
            {!t.active && <Badge>Inativa</Badge>}
          </button>
        ))}
      </div>

      <Sheet open={!!form} onClose={() => setForm(null)} title={form?.id ? "Editar mesa" : "Nova mesa"}>
        {form && (
          <form onSubmit={save} className="space-y-6">
            <div className="grid grid-cols-2 gap-6">
              <Field label="Número">
                <Input type="number" min={1} inputMode="numeric" value={form.number} onChange={(e) => setForm({ ...form, number: e.target.value })} required />
              </Field>
              <Field label="Lugares">
                <Input type="number" min={1} inputMode="numeric" value={form.seats} onChange={(e) => setForm({ ...form, seats: e.target.value })} required />
              </Field>
            </div>
            {!!form.id && (
              <label className="flex items-center gap-3">
                <input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} className="size-5 accent-magenta" />
                <span className="text-sm">Mesa em uso no salão</span>
              </label>
            )}
            <ErrorText>{error}</ErrorText>
            <Button type="submit" variant="solid" block>
              Salvar
            </Button>
          </form>
        )}
      </Sheet>
    </>
  );
}
