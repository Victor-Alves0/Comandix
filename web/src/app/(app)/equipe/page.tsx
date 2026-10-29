"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, Button, ErrorText, Field, Input, PageHeader, Select, Sheet, cx } from "@/components/ui";
import { ROLE_LABEL, api, type Employee, type Role } from "@/lib/api";

const ROLE_TONE: Record<Role, "magenta" | "cyan" | "tangerine" | "mint"> = {
  admin: "magenta",
  garcom: "cyan",
  cozinha: "tangerine",
  caixa: "mint",
};

const blank = { id: 0, name: "", username: "", password: "", role: "garcom" as Role, active: true };
type Form = typeof blank;

export default function TeamPage() {
  const [team, setTeam] = useState<Employee[]>([]);
  const [form, setForm] = useState<Form | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(() => api<Employee[]>("/employees").then(setTeam), []);
  useEffect(() => {
    load();
  }, [load]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    const { id, ...body } = form;
    try {
      if (id) await api(`/employees/${id}`, { method: "PUT", body });
      else await api("/employees", { method: "POST", body });
      setForm(null);
      load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const edit = (emp?: Employee) => {
    setError("");
    setForm(emp ? { id: emp.id, name: emp.name, username: emp.username, password: "", role: emp.role, active: emp.active } : { ...blank });
  };

  return (
    <>
      <PageHeader kicker={`${team.filter((t) => t.active).length} ativos`} title="Equipe" action={<Button onClick={() => edit()}>+ Novo</Button>} />

      <div className="grid gap-px border border-onyx bg-onyx sm:grid-cols-2 lg:grid-cols-3">
        {team.map((emp, i) => (
          <button
            key={emp.id}
            onClick={() => edit(emp)}
            style={{ animationDelay: `${i * 30}ms` }}
            className={cx("rise flex items-center gap-4 bg-ink p-5 text-left transition-colors hover:bg-gunmetal", !emp.active && "opacity-40")}
          >
            <span className="headline flex size-14 shrink-0 items-center justify-center border-2 border-onyx text-xl font-extrabold">
              {emp.name
                .split(" ")
                .slice(0, 2)
                .map((w) => w[0])
                .join("")}
            </span>
            <div className="min-w-0">
              <p className="truncate font-medium">{emp.name}</p>
              <p className="text-sm text-slate">@{emp.username}</p>
              <div className="mt-2 flex gap-2">
                <Badge tone={ROLE_TONE[emp.role]}>{ROLE_LABEL[emp.role]}</Badge>
                {!emp.active && <Badge>Inativo</Badge>}
              </div>
            </div>
          </button>
        ))}
      </div>

      <Sheet open={!!form} onClose={() => setForm(null)} title={form?.id ? "Editar" : "Novo funcionário"}>
        {form && (
          <form onSubmit={save} className="space-y-6">
            <Field label="Nome completo">
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
            </Field>
            <div className="grid grid-cols-2 gap-6">
              <Field label="Usuário">
                <Input autoCapitalize="none" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} required />
              </Field>
              <Field label="Função">
                <Select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>
                  {(Object.keys(ROLE_LABEL) as Role[]).map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABEL[r]}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <Field label={form.id ? "Nova senha" : "Senha"} hint={form.id ? "Deixe em branco para manter a atual" : "Mínimo de 4 caracteres"}>
              <Input type="password" autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required={!form.id} />
            </Field>
            {!!form.id && (
              <label className="flex items-center gap-3">
                <input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} className="size-5 accent-magenta" />
                <span className="text-sm">Ativo (pode entrar no sistema)</span>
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
