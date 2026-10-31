import { ArrowDown, ArrowUp, Banknote, ChevronRight, CreditCard, Plus, Search, Wallet, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Alert, Button, DeleteAction, IconButton, Sheet, Switch, Tag, TextField, cx, useToast } from "./ui";
import { api, normalize, type PaymentMethod } from "../lib/api";

const blank: PaymentMethod = { id: 0, name: "", kind: "outro", active: true, position: 0 };
const SUGGESTIONS = ["Crédito PagBank", "Débito PagBank", "Vale-refeição", "Fiado", "Cortesia"];

/** Bloco de Gestão → Geral: mostra as formas de pagamento e abre a janela para gerenciar. */
export function PaymentManager() {
  const [list, setList] = useState<PaymentMethod[] | null>(null);
  const [open, setOpen] = useState(false);
  const load = useCallback(() => api<PaymentMethod[]>("/payment-methods?all=1").then(setList), []);
  useEffect(() => {
    load();
  }, [load]);
  const active = list?.filter((m) => m.active) ?? [];
  return (
    <>
      <button onClick={() => setOpen(true)} className="card flex w-full items-center gap-4 px-5 py-4 text-left transition-colors hover:border-accent">
        <CreditCard size={18} strokeWidth={1.5} className="shrink-0 text-accent" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm">{active.map((m) => m.name).join(", ") || "…"}</span>
          <span className="mt-0.5 block text-xs text-fg-faint">
            {active.length} {active.length === 1 ? "ativa" : "ativas"}
          </span>
        </span>
        <span className="label text-[0.58rem] text-fg-muted">Gerenciar</span>
        <ChevronRight size={16} className="text-fg-faint" />
      </button>
      {/* No body: a seção animada em volta prenderia a janela dentro dela. */}
      {open && list && createPortal(<PaymentSheet list={list} setList={setList} reload={load} onClose={() => setOpen(false)} />, document.body)}
    </>
  );
}

function PaymentSheet({ list, setList, reload, onClose }: { list: PaymentMethod[]; setList: (l: PaymentMethod[]) => void; reload: () => Promise<unknown>; onClose: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState<PaymentMethod | null>(null);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const put = (m: PaymentMethod) => api(`/payment-methods/${m.id}`, { method: "PUT", body: m });
  const fail = (e: unknown) => setError((e as Error).message);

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
      await reload();
    } catch (err) {
      fail(err);
    } finally {
      setSaving(false);
    }
  }

  async function toggle(m: PaymentMethod, active: boolean) {
    setList(list.map((x) => (x.id === m.id ? { ...x, active } : x)));
    try {
      await put({ ...m, active });
      toast(active ? `${m.name} disponível no caixa` : `${m.name} desativado`);
    } catch (err) {
      fail(err);
      reload();
    }
  }

  // Reordenar troca as posições dos dois vizinhos; a ordem é a dos botões na tela de receber.
  async function move(i: number, d: -1 | 1) {
    const next = list.map((m, k) => ({ ...m, position: k }));
    next[i] = { ...list[i + d], position: i };
    next[i + d] = { ...list[i], position: i + d };
    setList(next);
    try {
      await Promise.all([put(next[i]), put(next[i + d])]);
    } catch (err) {
      fail(err);
      reload();
    }
  }

  const edit = (m: PaymentMethod) => (setError(""), setForm(m));

  if (form)
    return (
      <Sheet
        open
        onClose={() => (setError(""), setForm(null))}
        kicker="Formas de pagamento"
        title={form.id ? form.name : "Nova forma"}
        actions={
          form.id > 0 && (
            <DeleteAction
              what={form.name}
              text="Sai do caixa. O histórico continua com o nome."
              onConfirm={() =>
                api(`/payment-methods/${form.id}`, { method: "DELETE" }).then(
                  async () => (toast(`${form.name} excluída`), setForm(null), await reload()),
                  fail,
                )
              }
            />
          )
        }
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
            <div className="sem-barra -mt-3 flex gap-1.5 overflow-x-auto">
              {SUGGESTIONS.filter((s) => !list.some((m) => m.name === s)).map((s) => (
                <button key={s} type="button" onClick={() => setForm({ ...form, name: s })} className="shrink-0 border border-line px-2 py-1 text-xs text-fg-faint transition-colors hover:text-fg-muted">
                  {s}
                </button>
              ))}
            </div>
          )}
          <label className="flex items-center justify-between gap-4 border border-line p-4">
            <span>
              <span className="block text-sm">Aceita troco</span>
              <span className="text-xs text-fg-faint">Só para dinheiro.</span>
            </span>
            <Switch checked={form.kind === "dinheiro"} onChange={(v) => setForm({ ...form, kind: v ? "dinheiro" : "outro" })} label="Aceita troco" />
          </label>
          {form.id > 0 && (
            <label className="flex items-center justify-between gap-4 border border-line p-4">
              <span className="text-sm">Disponível no caixa</span>
              <Switch checked={form.active} onChange={(v) => setForm({ ...form, active: v })} label="Ativa" />
            </label>
          )}
        </form>
      </Sheet>
    );

  const searching = !!query.trim();
  const shown = list.filter((m) => normalize(m.name).includes(normalize(query.trim())));
  return (
    <Sheet
      open
      onClose={onClose}
      kicker="Gestão"
      title="Formas de pagamento"
      footer={
        <Button size="lg" className="w-full" onClick={() => edit({ ...blank })}>
          <Plus size={16} /> Nova forma
        </Button>
      }
    >
      <Alert>{error}</Alert>
      {list.length > 5 && (
        <div className="mb-4 flex h-11 items-center gap-2.5 border border-line bg-surface-2 px-3 transition-colors focus-within:border-accent">
          <Search size={15} className="shrink-0 text-fg-faint" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar forma" aria-label="Buscar forma de pagamento" className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-fg-faint" />
          {query && (
            <button type="button" onClick={() => setQuery("")} aria-label="Limpar busca" className="text-fg-faint hover:text-fg">
              <X size={15} />
            </button>
          )}
        </div>
      )}
      {shown.length === 0 ? (
        <p className="py-8 text-center text-sm text-fg-faint">{list.length ? "Nada encontrado." : "Nenhuma forma cadastrada."}</p>
      ) : (
        <ul className="border-t border-line">
          {shown.map((m) => {
            const i = list.indexOf(m);
            return (
              <li key={m.id} className={cx("flex items-center gap-3 border-b border-line py-3", !m.active && "opacity-50")}>
                <span className="hidden size-10 shrink-0 items-center justify-center border border-line text-fg-muted sm:flex">{m.kind === "dinheiro" ? <Banknote size={17} strokeWidth={1.5} /> : <Wallet size={17} strokeWidth={1.5} />}</span>
                <button onClick={() => edit(m)} className="min-w-0 flex-1 text-left">
                  <p className="truncate transition-colors hover:text-accent">{m.name}</p>
                  {(m.kind === "dinheiro" || !m.active) && (
                    <div className="mt-1 flex gap-1.5">
                      {m.kind === "dinheiro" && <Tag tone="success">Aceita troco</Tag>}
                      {!m.active && <Tag>Desativada</Tag>}
                    </div>
                  )}
                </button>
                {/* A ordem vale para a lista inteira: filtrada, os vizinhos não são os da tela. */}
                {!searching && (
                  <div className="flex gap-1">
                    <IconButton label={`Subir ${m.name}`} onClick={() => move(i, -1)} disabled={i === 0} className="size-8 disabled:opacity-25">
                      <ArrowUp size={14} />
                    </IconButton>
                    <IconButton label={`Descer ${m.name}`} onClick={() => move(i, 1)} disabled={i === list.length - 1} className="size-8 disabled:opacity-25">
                      <ArrowDown size={14} />
                    </IconButton>
                  </div>
                )}
                <Switch checked={m.active} onChange={(v) => toggle(m, v)} label={`${m.name} ativa`} />
              </li>
            );
          })}
        </ul>
      )}
    </Sheet>
  );
}
