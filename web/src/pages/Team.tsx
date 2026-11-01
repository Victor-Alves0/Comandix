import { Plus, Search, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Combobox } from "../components/Combobox";
import { MultiPicker } from "../components/MultiPicker";
import { Alert, Button, DeleteAction, Expander, Field, Loading, PageHeader, Sheet, Switch, Tag, TextField, cx, stagger, useToast } from "../components/ui";
import { useAreas } from "../components/Areas";
import { PERMS, ROLE_LABEL, api, normalize, type Employee, type Perm, type Role } from "../lib/api";

const ROLE_TONE: Record<Role, "accent" | "info" | "orange" | "success"> = {
  admin: "accent",
  garcom: "info",
  cozinha: "orange",
  caixa: "success",
};

const ROLE_OPTIONS: { value: Role; label: string; detail: string }[] = [
  { value: "garcom", label: "Garçom", detail: "Abre mesas, lança pedidos e fecha contas" },
  { value: "caixa", label: "Caixa", detail: "Mesmo acesso do garçom, focado em fechar contas" },
  { value: "cozinha", label: "Produção", detail: "Vê os pedidos e muda o status do preparo" },
  { value: "admin", label: "Gerente", detail: "Acesso total: equipe, cardápio e salão" },
];

type Form = { id: number; name: string; username: string; password: string; role: Role; active: boolean; perms: Perm[]; area_id: number; view_areas: number[] };
// Garçom novo já lança, transfere, reimprime e tira conta; cancelar e ver o valor ficam a critério do gerente.
const DEFAULT_PERMS: Perm[] = ["lancar", "transferir", "reimprimir", "conta", "som"];
const blank: Form = { id: 0, name: "", username: "", password: "", role: "garcom", active: true, perms: DEFAULT_PERMS, area_id: 0, view_areas: [] };

export function Team() {
  const toast = useToast();
  const { areas } = useAreas();
  const [team, setTeam] = useState<Employee[] | null>(null);
  const [query, setQuery] = useState("");
  const [form, setForm] = useState<Form | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => api<Employee[]>("/employees").then(setTeam), []);
  useEffect(() => {
    load();
  }, [load]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    const { id, ...body } = form;
    setSaving(true);
    try {
      if (id) await api(`/employees/${id}`, { method: "PUT", body });
      else await api("/employees", { method: "POST", body });
      toast(id ? "Funcionário atualizado" : `${form.name.split(" ")[0]} entrou para a equipe`);
      setForm(null);
      load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function remove(id: number, name: string) {
    try {
      await api(`/employees/${id}`, { method: "DELETE" });
      toast(`${name.split(" ")[0]} saiu da equipe`);
      setForm(null);
      load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const edit = (emp?: Employee) => {
    setError("");
    setForm(emp ? { id: emp.id, name: emp.name, username: emp.username, password: "", role: emp.role, active: emp.active, perms: emp.role === "garcom" ? emp.perms : DEFAULT_PERMS, area_id: emp.area_id, view_areas: emp.view_areas ?? [] } : { ...blank });
  };

  if (!team) return <Loading />;
  const shown = team.filter((t) => normalize(`${t.name} ${t.username} ${ROLE_LABEL[t.role]}`).includes(normalize(query.trim())));

  return (
    <>
      <PageHeader
        kicker={`${team.filter((t) => t.active).length} ativos`}
        title="Equipe"
        action={
          <Button aria-label="Novo funcionário" onClick={() => edit()}>
            <Plus size={15} /> <span className="hidden sm:inline">Novo funcionário</span>
          </Button>
        }
      />

      <div className="entra mb-8 flex h-12 items-center gap-3 border border-line bg-surface-1 px-3.5 transition-colors focus-within:border-accent" style={stagger(1)}>
        <Search size={16} className="text-fg-faint" />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar por nome, usuário ou função" className="h-full flex-1 bg-transparent outline-none placeholder:text-fg-faint" />
        {query && (
          <button onClick={() => setQuery("")} aria-label="Limpar busca" className="text-fg-faint hover:text-fg">
            <X size={16} />
          </button>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {shown.map((emp, i) => (
          <button key={emp.id} onClick={() => edit(emp)} className={cx("card card-hover entra flex items-center gap-4 p-5 text-left", !emp.active && "opacity-45")} style={stagger(i + 2)}>
            <span className="flex size-14 shrink-0 items-center justify-center border border-line-strong font-display text-lg font-light tracking-wide uppercase">
              {emp.name
                .split(" ")
                .filter(Boolean)
                .slice(0, 2)
                .map((w) => w[0])
                .join("")}
            </span>
            <div className="min-w-0">
              <p className="truncate">{emp.name}</p>
              <p className="text-sm text-fg-faint">@{emp.username}</p>
              <div className="mt-2.5 flex flex-wrap gap-2">
                <Tag tone={ROLE_TONE[emp.role]}>{emp.area_name || ROLE_LABEL[emp.role]}</Tag>
                {!emp.active && <Tag>Inativo</Tag>}
                {emp.role === "garcom" && emp.active && <Tag>{emp.perms.length} de {PERMS.length} permissões</Tag>}
              </div>
            </div>
          </button>
        ))}
      </div>

      <Sheet
        open={!!form}
        onClose={() => setForm(null)}
        kicker="Equipe"
        title={form?.id ? "Editar" : "Novo funcionário"}
        actions={!!form?.id && <DeleteAction what={form.name.split(" ")[0] || "funcionário"} text="Perde o acesso na hora. O histórico continua com o nome." onConfirm={() => remove(form.id, form.name)} />}
        footer={
          <Button size="lg" className="w-full" type="submit" form="employee-form" loading={saving}>
            Salvar
          </Button>
        }
      >
        {form && (
          <form id="employee-form" onSubmit={save} className="space-y-6">
            <TextField label="Nome completo" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required autoFocus />
            <TextField label="Usuário" autoCapitalize="none" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} placeholder="ana.souza" required />
            <Field label="Função" htmlFor="role">
              <Combobox id="role" options={ROLE_OPTIONS} value={form.role} onChange={(role) => setForm({ ...form, role })} placeholder="Digite para buscar" />
            </Field>
            {form.role === "cozinha" && (
              <Field label="Área de produção" htmlFor="area" hint="Só vê e mexe nos pedidos dessa área.">
                <Combobox id="area" options={[{ value: 0, label: "Todas as áreas", detail: "Escolhe qual ver na tela" }, ...areas.map((a) => ({ value: a.id, label: a.name }))]} value={form.area_id} onChange={(area_id) => setForm({ ...form, area_id })} />
              </Field>
            )}
            <TextField
              label={form.id ? "Nova senha" : "Senha"}
              hint={form.id ? "Deixe em branco para manter a atual" : "Mínimo de 3 caracteres"}
              type="password"
              autoComplete="new-password"
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              required={!form.id}
            />
            {form.role === "garcom" && areas.length > 0 && (
              <Expander title="Acompanha a produção" summary={`${areas.filter((a) => form.view_areas.includes(a.id)).length} de ${areas.length}`}>
                <MultiPicker label="Acompanha a produção de" options={areas.map((a) => ({ value: a.id, label: a.name }))} value={form.view_areas} onChange={(view_areas) => setForm({ ...form, view_areas })} />
              </Expander>
            )}
            {/* Permissões só fazem sentido para garçom: gerente e caixa podem tudo, produção só vê os pedidos. */}
            {form.role === "garcom" ? (
              <Permissions value={form.perms} onChange={(perms) => setForm({ ...form, perms })} />
            ) : (
              form.role !== "cozinha" && <p className="text-xs text-fg-faint">{ROLE_LABEL[form.role]} pode fazer tudo na mesa: lançar, transferir, cancelar, reimprimir, tirar e receber a conta.</p>
            )}
            {!!form.id && (
              <div className="flex items-center justify-between border border-line px-4 py-3">
                <div>
                  <p className="text-sm">Pode entrar no sistema</p>
                  <p className="text-xs text-fg-faint">Desativado, perde o acesso na hora.</p>
                </div>
                <Switch checked={form.active} onChange={(v) => setForm({ ...form, active: v })} label="Ativo" />
              </div>
            )}
            <Alert>{error}</Alert>
          </form>
        )}
      </Sheet>
    </>
  );
}

/** O que o garçom pode fazer na mesa: recolhido, com busca. */
function Permissions({ value, onChange }: { value: Perm[]; onChange: (v: Perm[]) => void }) {
  const [query, setQuery] = useState("");
  const shown = PERMS.filter((p) => normalize(`${p.label} ${p.hint}`).includes(normalize(query.trim())));
  return (
    <Expander title="Permissões" summary={`${value.length} de ${PERMS.length}`}>
      <div className="flex h-11 items-center gap-2.5 border border-line bg-surface-2 px-3">
        <Search size={15} className="shrink-0 text-fg-faint" />
        <input value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === "Enter" && e.preventDefault()} placeholder="Buscar permissão" aria-label="Buscar permissão" className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-fg-faint" />
      </div>
      {shown.length === 0 ? (
        <p className="py-3 text-center text-sm text-fg-faint">Nada encontrado.</p>
      ) : (
        <ul className="divide-y divide-line border border-line">
          {shown.map((p) => {
            const on = value.includes(p.key);
            return (
              <li key={p.key} className="flex items-center justify-between gap-4 px-4 py-3">
                <div>
                  <p className="text-sm">{p.label}</p>
                  <p className="text-xs text-fg-faint">{p.hint}</p>
                </div>
                <Switch checked={on} onChange={(v) => onChange(v ? [...value, p.key] : value.filter((x) => x !== p.key))} label={p.label} />
              </li>
            );
          })}
        </ul>
      )}
    </Expander>
  );
}
