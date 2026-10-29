import { Check, Pencil, Plus, Printer as PrinterIcon, Search, UtensilsCrossed, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Combobox } from "../components/Combobox";
import { Alert, Button, Empty, Field, Loading, PageHeader, SectionTitle, Sheet, Switch, Tabs, Tag, TextField, cx, stagger, useToast } from "../components/ui";
import { api, money, normalize, type Printer, type Product } from "../lib/api";
import { useAuth } from "../lib/auth";

type Form = { id: number; name: string; description: string; category: string; price: string; kitchen: boolean; active: boolean; printer_ids: number[] };
const blank: Form = { id: 0, name: "", description: "", category: "", price: "", kitchen: true, active: true, printer_ids: [] };

export function Menu() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const toast = useToast();
  const [products, setProducts] = useState<Product[] | null>(null);
  const [printers, setPrinters] = useState<Printer[]>([]);
  const [query, setQuery] = useState("");
  const [show, setShow] = useState<"todos" | "ativos" | "inativos">("todos");
  const [form, setForm] = useState<Form | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => api<Product[]>(`/products${isAdmin ? "?all=1" : ""}`).then(setProducts), [isAdmin]);
  useEffect(() => {
    load();
    if (isAdmin) api<Printer[]>("/printers").then(setPrinters);
  }, [load, isAdmin]);

  const filtered = (products ?? []).filter(
    (p) => normalize(`${p.name} ${p.category}`).includes(normalize(query.trim())) && (show === "todos" || (show === "ativos") === p.active),
  );
  const grouped = useMemo(() => {
    const m = new Map<string, Product[]>();
    for (const p of filtered) m.set(p.category, [...(m.get(p.category) ?? []), p]);
    return [...m];
  }, [filtered]);
  const categories = useMemo(() => [...new Set((products ?? []).map((p) => p.category))].sort(), [products]);

  async function toggle(p: Product, active: boolean) {
    // Otimista: o interruptor responde na hora; se a API recusar, volta.
    setProducts((list) => list?.map((x) => (x.id === p.id ? { ...x, active } : x)) ?? null);
    try {
      await api(`/products/${p.id}`, { method: "PUT", body: { ...p, active } });
      toast(active ? `${p.name} voltou ao cardápio` : `${p.name} saiu do cardápio dos garçons`);
    } catch {
      setProducts((list) => list?.map((x) => (x.id === p.id ? { ...x, active: p.active } : x)) ?? null);
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    const price_cents = Math.round(parseFloat(form.price.replace(/\./g, "").replace(",", ".")) * 100);
    if (!Number.isFinite(price_cents) || price_cents < 0) return setError("Preço inválido. Use o formato 12,50.");
    const body = { name: form.name, description: form.description, category: form.category, price_cents, kitchen: form.kitchen, active: form.active, printer_ids: form.printer_ids };
    setSaving(true);
    try {
      if (form.id) await api(`/products/${form.id}`, { method: "PUT", body });
      else await api("/products", { method: "POST", body });
      toast(form.id ? "Produto atualizado" : "Produto criado");
      setForm(null);
      load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const edit = (p?: Product) => {
    setError("");
    setForm(p ? { id: p.id, name: p.name, description: p.description, category: p.category, price: (p.price_cents / 100).toFixed(2).replace(".", ","), kitchen: p.kitchen, active: p.active, printer_ids: p.printer_ids } : { ...blank });
  };

  if (!products) return <Loading />;
  const inactive = products.filter((p) => !p.active).length;

  return (
    <>
      <PageHeader
        kicker={`${products.length - inactive} no cardápio${inactive ? ` · ${inactive} desativados` : ""}`}
        title="Produtos"
        action={
          isAdmin && (
            <Button onClick={() => edit()}>
              <Plus size={15} /> <span className="hidden sm:inline">Novo produto</span>
            </Button>
          )
        }
      />

      <div className="entra mb-6 flex h-12 items-center gap-3 border border-line bg-surface-1 px-3.5 transition-colors focus-within:border-accent" style={stagger(1)}>
        <Search size={16} className="text-fg-faint" />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar produto ou categoria" className="h-full flex-1 bg-transparent outline-none placeholder:text-fg-faint" />
        {query && (
          <button onClick={() => setQuery("")} aria-label="Limpar busca" className="text-fg-faint hover:text-fg">
            <X size={16} />
          </button>
        )}
      </div>

      {isAdmin && (
        <div className="mb-10">
          <Tabs
            value={show}
            onChange={setShow}
            options={[
              { value: "todos", label: "Todos", count: products.length },
              { value: "ativos", label: "Ativos", count: products.length - inactive },
              { value: "inativos", label: "Desativados", count: inactive },
            ]}
          />
        </div>
      )}

      {grouped.length === 0 && <Empty icon={<UtensilsCrossed size={28} strokeWidth={1.2} />} title="Nada por aqui" />}

      <div className="space-y-12">
        {grouped.map(([category, list], gi) => (
          <section key={category} className="entra" style={stagger(gi + 2)}>
            <SectionTitle right={<span className="label text-fg-faint">{list.length}</span>}>{category}</SectionTitle>
            <div className="grid gap-px border border-line bg-line sm:grid-cols-2 lg:grid-cols-3">
              {list.map((p) => (
                <div
                  key={p.id}
                  onClick={() => isAdmin && edit(p)}
                  className={cx("group relative flex items-start gap-4 bg-surface-0 p-5 transition-colors duration-300", isAdmin && "cursor-pointer hover:bg-surface-2")}
                >
                  <div className={cx("min-w-0 flex-1 transition-opacity duration-300", !p.active && "opacity-40")}>
                    <p className="text-[0.95rem]">{p.name}</p>
                    {p.description && <p className="mt-1 text-sm font-light text-fg-faint">{p.description}</p>}
                    <div className="mt-3 flex items-center gap-3">
                      <p className="font-display text-lg font-light tabular-nums">{money(p.price_cents)}</p>
                      {isAdmin && <Tag tone={p.kitchen ? "orange" : "info"}>{p.kitchen ? "Cozinha" : "Bar"}</Tag>}
                      {isAdmin && p.printer_ids.length > 0 && (
                        <span className="flex items-center gap-1 text-xs text-fg-faint" title={printers.filter((pr) => p.printer_ids.includes(pr.id)).map((pr) => pr.name).join(", ")}>
                          <PrinterIcon size={12} /> {p.printer_ids.length}
                        </span>
                      )}
                    </div>
                  </div>
                  {isAdmin && (
                    <div className="flex flex-col items-end gap-3">
                      <Switch checked={p.active} onChange={(v) => toggle(p, v)} label={p.active ? `Desativar ${p.name}` : `Ativar ${p.name}`} />
                      <Pencil size={14} className="text-fg-faint opacity-0 transition-opacity group-hover:opacity-100" />
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>

      <Sheet
        open={!!form}
        onClose={() => setForm(null)}
        kicker="Cardápio"
        title={form?.id ? "Editar produto" : "Novo produto"}
        footer={
          <Button size="lg" className="w-full" type="submit" form="product-form" loading={saving}>
            Salvar
          </Button>
        }
      >
        {form && (
          <form id="product-form" onSubmit={save} className="space-y-6">
            <TextField label="Nome" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required autoFocus />
            <TextField label="Descrição" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Opcional" />
            <Field label="Categoria" htmlFor="cat">
              <Combobox
                id="cat"
                options={categories.map((c) => ({ value: c, label: c }))}
                value={form.category || undefined}
                onChange={(c) => setForm({ ...form, category: c })}
                placeholder="Busque ou crie uma categoria"
                creatable={(text) => text}
              />
            </Field>
            <TextField label="Preço (R$)" inputMode="decimal" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} placeholder="0,00" required />
            <Field label="Sai nas impressoras">
              {printers.filter((pr) => pr.print_orders).length === 0 ? (
                <p className="border border-dashed border-line px-4 py-3 text-sm text-fg-faint">Nenhuma impressora de pedidos cadastrada. Cadastre em Gestão → Impressoras.</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {printers
                    .filter((pr) => pr.print_orders)
                    .map((pr) => {
                      const on = form.printer_ids.includes(pr.id);
                      return (
                        <button
                          key={pr.id}
                          type="button"
                          aria-pressed={on}
                          onClick={() => setForm({ ...form, printer_ids: on ? form.printer_ids.filter((x) => x !== pr.id) : [...form.printer_ids, pr.id] })}
                          className={cx("flex h-10 items-center gap-2 border px-3 text-sm transition-colors", on ? "border-accent bg-accent/10 text-fg" : "border-line text-fg-muted hover:border-line-strong")}
                        >
                          {on ? <Check size={14} className="text-accent" /> : <PrinterIcon size={14} />} {pr.name}
                        </button>
                      );
                    })}
                </div>
              )}
            </Field>
            <div className="flex items-center justify-between border border-line px-4 py-3">
              <div>
                <p className="text-sm">Vai para a cozinha</p>
                <p className="text-xs text-fg-faint">Desligado, sai pronto do bar e não aparece na tela da cozinha.</p>
              </div>
              <Switch checked={form.kitchen} onChange={(v) => setForm({ ...form, kitchen: v })} label="Vai para a cozinha" />
            </div>
            {!!form.id && (
              <div className="flex items-center justify-between border border-line px-4 py-3">
                <div>
                  <p className="text-sm">Disponível para os garçons</p>
                  <p className="text-xs text-fg-faint">Desativado, some na hora da lista de pedidos.</p>
                </div>
                <Switch checked={form.active} onChange={(v) => setForm({ ...form, active: v })} label="Disponível" />
              </div>
            )}
            <Alert>{error}</Alert>
          </form>
        )}
      </Sheet>
    </>
  );
}
