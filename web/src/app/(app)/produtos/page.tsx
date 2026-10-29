"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge, Button, Empty, ErrorText, Field, Input, PageHeader, Sheet, cx } from "@/components/ui";
import { api, money, type Product } from "@/lib/api";
import { useAuth } from "@/lib/auth";

const blank = { id: 0, name: "", description: "", category: "", price: "", active: true };
type Form = typeof blank;

export default function ProductsPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const [products, setProducts] = useState<Product[]>([]);
  const [form, setForm] = useState<Form | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(() => api<Product[]>(`/products${isAdmin ? "?all=1" : ""}`).then(setProducts), [isAdmin]);
  useEffect(() => {
    load();
  }, [load]);

  const grouped = useMemo(() => {
    const m = new Map<string, Product[]>();
    for (const p of products) m.set(p.category, [...(m.get(p.category) ?? []), p]);
    return [...m];
  }, [products]);
  const categories = grouped.map(([c]) => c);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    const price_cents = Math.round(parseFloat(form.price.replace(",", ".")) * 100);
    if (!Number.isFinite(price_cents)) return setError("Preço inválido");
    const body = { name: form.name, description: form.description, category: form.category, price_cents, active: form.active };
    try {
      if (form.id) await api(`/products/${form.id}`, { method: "PUT", body });
      else await api("/products", { method: "POST", body });
      setForm(null);
      load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const edit = (p?: Product) => {
    setError("");
    setForm(p ? { id: p.id, name: p.name, description: p.description, category: p.category, price: (p.price_cents / 100).toFixed(2).replace(".", ","), active: p.active } : { ...blank });
  };

  return (
    <>
      <PageHeader kicker={`${products.length} produtos`} title="Cardápio" action={isAdmin && <Button onClick={() => edit()}>+ Novo</Button>} />

      {products.length === 0 && <Empty>Nenhum produto cadastrado.</Empty>}

      <div className="space-y-12">
        {grouped.map(([category, list]) => (
          <section key={category} className="rise">
            <h2 className="kicker mb-4 flex items-center gap-3 text-magenta">
              {category}
              <span className="h-px flex-1 bg-onyx" />
            </h2>
            <div className="grid gap-px bg-onyx sm:grid-cols-2 lg:grid-cols-3">
              {list.map((p) => (
                <button
                  key={p.id}
                  disabled={!isAdmin}
                  onClick={() => edit(p)}
                  className={cx("group flex items-start justify-between gap-4 bg-ink p-5 text-left transition-colors enabled:hover:bg-gunmetal", !p.active && "opacity-40")}
                >
                  <div>
                    <p className="font-medium">{p.name}</p>
                    {p.description && <p className="mt-1 text-sm font-light text-slate">{p.description}</p>}
                    {!p.active && (
                      <span className="mt-2 inline-block">
                        <Badge>Inativo</Badge>
                      </span>
                    )}
                  </div>
                  <span className="headline shrink-0 text-xl font-extrabold">{money(p.price_cents)}</span>
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>

      <Sheet open={!!form} onClose={() => setForm(null)} title={form?.id ? "Editar produto" : "Novo produto"}>
        {form && (
          <form onSubmit={save} className="space-y-6">
            <Field label="Nome">
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
            </Field>
            <Field label="Descrição">
              <Input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            </Field>
            <div className="grid grid-cols-2 gap-6">
              <Field label="Categoria">
                <Input list="categories" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} placeholder="Bebidas" />
                <datalist id="categories">
                  {categories.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              </Field>
              <Field label="Preço (R$)">
                <Input inputMode="decimal" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} placeholder="0,00" required />
              </Field>
            </div>
            {!!form.id && (
              <label className="flex items-center gap-3">
                <input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} className="size-5 accent-magenta" />
                <span className="text-sm">Disponível no cardápio</span>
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
