import { ArrowDown, ArrowUp, Banknote, Plus, Wallet } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Alert, Button, DeleteButton, Empty, IconButton, Loading, PageHeader, SectionTitle, Sheet, Switch, Tag, TextField, cx, stagger, useToast } from "../components/ui";
import { api, type PaymentMethod } from "../lib/api";

const blank: PaymentMethod = { id: 0, name: "", kind: "outro", active: true, position: 0 };
const SUGGESTIONS = ["Crédito PagBank", "Débito PagBank", "Vale-refeição", "Fiado", "Cortesia"];

export function Payments() {
  const toast = useToast();
  const [list, setList] = useState<PaymentMethod[] | null>(null);
  const [form, setForm] = useState<PaymentMethod | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => api<PaymentMethod[]>("/payment-methods?all=1").then(setList), []);
  useEffect(() => {
    load();
  }, [load]);

  const put = (m: PaymentMethod) => api(`/payment-methods/${m.id}`, { method: "PUT", body: m });

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    setSaving(true);
    setError("");
    try {
      if (form.id) await put(form);
      else await api("/payment-methods", { method: "POST", body: form });
      toast(`${form.name.trim()} salvo`);
      setForm(null);
      load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function toggle(m: PaymentMethod, active: boolean) {
    setList((l) => l?.map((x) => (x.id === m.id ? { ...x, active } : x)) ?? null);
    await put({ ...m, active });
    toast(active ? `${m.name} disponível no caixa` : `${m.name} desativado`);
  }

  // Reordenar troca as posições dos dois vizinhos; a ordem é a dos botões na tela de receber.
  async function move(i: number, d: -1 | 1) {
    if (!list) return;
    const a = list[i];
    const b = list[i + d];
    const next = list.map((m, k) => ({ ...m, position: k }));
    next[i] = { ...b, position: i };
    next[i + d] = { ...a, position: i + d };
    setList(next);
    await Promise.all(next.filter((m, k) => m.position !== list[k].position || m.id !== list[k].id).map(put));
  }

  if (!list) return <Loading />;

  return (
    <>
      <PageHeader
        kicker="Gestão"
        title="Pagamentos"
        action={
          <Button
            onClick={() => {
              setError("");
              setForm({ ...blank });
            }}
          >
            <Plus size={16} /> Nova forma
          </Button>
        }
      >
        <p className="mt-6 max-w-xl text-sm leading-relaxed text-fg-muted">
          As formas que aparecem ao receber uma conta. Crie quantas precisar (ex.: uma por maquininha), renomeie ou desative. Desativar não apaga o histórico de vendas.
        </p>
      </PageHeader>

      <section className="entra max-w-3xl" style={stagger(1)}>
        <SectionTitle right={<span className="label text-fg-faint">{list.filter((m) => m.active).length} ativas</span>}>Formas de pagamento</SectionTitle>
        {list.length === 0 ? (
          <Empty title="Nenhuma forma cadastrada" />
        ) : (
          <ul className="border-t border-line">
            {list.map((m, i) => (
              <li key={m.id} className={cx("entra flex items-center gap-4 border-b border-line py-3.5", !m.active && "opacity-50")} style={stagger(i)}>
                <span className="flex size-10 shrink-0 items-center justify-center border border-line text-fg-muted">{m.kind === "dinheiro" ? <Banknote size={17} strokeWidth={1.5} /> : <Wallet size={17} strokeWidth={1.5} />}</span>
                <button onClick={() => (setError(""), setForm(m))} className="min-w-0 flex-1 text-left">
                  <p className="truncate transition-colors hover:text-accent">{m.name}</p>
                  <div className="mt-1 flex gap-1.5">
                    {m.kind === "dinheiro" && <Tag tone="success">Aceita troco</Tag>}
                    {!m.active && <Tag>Desativada</Tag>}
                  </div>
                </button>
                <div className="flex gap-1">
                  <IconButton label="Subir" onClick={() => move(i, -1)} disabled={i === 0} className="size-8 disabled:opacity-25">
                    <ArrowUp size={14} />
                  </IconButton>
                  <IconButton label="Descer" onClick={() => move(i, 1)} disabled={i === list.length - 1} className="size-8 disabled:opacity-25">
                    <ArrowDown size={14} />
                  </IconButton>
                </div>
                <Switch checked={m.active} onChange={(v) => toggle(m, v)} label={`${m.name} ativa`} />
              </li>
            ))}
          </ul>
        )}
      </section>

      {form && (
        <Sheet
          open
          onClose={() => setForm(null)}
          kicker="Forma de pagamento"
          title={form.id ? form.name : "Nova forma"}
          footer={
            <Button size="lg" className="w-full" type="submit" form="pagamento" loading={saving} disabled={!form.name.trim()}>
              Salvar
            </Button>
          }
        >
          <form id="pagamento" onSubmit={save} className="space-y-6">
            <Alert>{error}</Alert>
            <TextField label="Nome" autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Ex.: Crédito PagBank" />
            {!form.id && (
              <div className="-mt-3 flex flex-wrap gap-1.5">
                {SUGGESTIONS.filter((s) => !list.some((m) => m.name === s)).map((s) => (
                  <button key={s} type="button" onClick={() => setForm({ ...form, name: s })} className="border border-line px-2 py-1 text-xs text-fg-faint transition-colors hover:text-fg-muted">
                    {s}
                  </button>
                ))}
              </div>
            )}
            <label className="flex items-center justify-between gap-4 border border-line p-4">
              <span>
                <span className="block text-sm">Aceita troco</span>
                <span className="text-xs text-fg-faint">Marque só para dinheiro: o caixa pode receber a mais e devolver a diferença.</span>
              </span>
              <Switch checked={form.kind === "dinheiro"} onChange={(v) => setForm({ ...form, kind: v ? "dinheiro" : "outro" })} label="Aceita troco" />
            </label>
            {form.id > 0 && (
              <label className="flex items-center justify-between gap-4 border border-line p-4">
                <span className="text-sm">Disponível no caixa</span>
                <Switch checked={form.active} onChange={(v) => setForm({ ...form, active: v })} label="Ativa" />
              </label>
            )}
            {form.id > 0 && (
              <DeleteButton
                what={form.name}
                onConfirm={() =>
                  api(`/payment-methods/${form.id}`, { method: "DELETE" }).then(
                    () => (toast(`${form.name} excluída`), setForm(null), load()),
                    (e) => setError(e.message),
                  )
                }
              />
            )}
          </form>
        </Sheet>
      )}
    </>
  );
}
