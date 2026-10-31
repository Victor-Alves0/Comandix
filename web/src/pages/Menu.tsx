import { ArrowDown, ArrowUp, Check, ChefHat, Download, FileUp, MoreVertical, Pencil, Settings, Plus, Printer as PrinterIcon, Search, Tags, Trash2, UtensilsCrossed, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Combobox } from "../components/Combobox";
import { GroupsEditor, NoteChipsEditor, fromEdit, priceLabel, toEdit, type EditGroup } from "../components/Options";
import { useAreas } from "../components/Areas";
import { Alert, Button, ConfirmDialog, Empty, Expander, Field, menuFrom, useMenu, IconButton, Loading, PageHeader, SectionTitle, Sheet, Switch, Tabs, Tag, TextField, cx, stagger, useHotkeys, useToast } from "../components/ui";
import { api, normalize, type Printer, type Product } from "../lib/api";
import { useAuth } from "../lib/auth";

type Category = { id: number; name: string; position: number; products: number };

type Form = { id: number; name: string; description: string; category: string; price: string; area_ids: number[]; active: boolean; printer_ids: number[]; groups: EditGroup[]; note_chips: string[] };
const blank: Form = { id: 0, name: "", description: "", category: "", price: "", area_ids: [], active: true, printer_ids: [], groups: [], note_chips: [] };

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
  const { areas } = useAreas();
  const [confirming, setConfirming] = useState(false);
  useHotkeys({
    tab: () => {
      if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')) return;
      setShow((v) => (v === "todos" ? "ativos" : v === "ativos" ? "inativos" : "todos"));
    },
  });
  const [cats, setCats] = useState<Category[]>([]);
  const [managing, setManaging] = useState(false);
  const [importing, setImporting] = useState<MenuFile | null>(null);
  const openMenu = useMenu();
  const fileRef = useRef<HTMLInputElement>(null);

  async function exportMenu() {
    try {
      const data = await api<MenuFile>("/menu/export");
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
      const a = Object.assign(document.createElement("a"), { href: url, download: `cardapio-comandix-${new Date().toISOString().slice(0, 10)}.json` });
      a.click();
      URL.revokeObjectURL(url);
      toast(`Cardápio exportado · ${data.products.length} produtos`);
    } catch (e) {
      toast((e as Error).message, "error");
    }
  }
  async function pickFile(f: File | undefined) {
    if (!f) return;
    try {
      const data = JSON.parse(await f.text()) as MenuFile;
      if (data.format !== "comandix-cardapio" || !Array.isArray(data.products)) throw new Error();
      setImporting(data);
    } catch {
      toast("Esse arquivo não é um cardápio do Comandix", "error");
    }
  }

  const load = useCallback(() => {
    api<Category[]>("/categories").then(setCats);
    return api<Product[]>(`/products${isAdmin ? "?all=1" : ""}`).then(setProducts);
  }, [isAdmin]);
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
  const categories = cats.map((c) => c.name);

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
    const body = { name: form.name, description: form.description, category: form.category, price_cents, kitchen: form.area_ids.length > 0, area_ids: form.area_ids, active: form.active, printer_ids: form.printer_ids, groups: fromEdit(form.groups), note_chips: form.note_chips };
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
    setForm(p ? { id: p.id, name: p.name, description: p.description, category: p.category, price: (p.price_cents / 100).toFixed(2).replace(".", ","), area_ids: p.area_ids, active: p.active, printer_ids: p.printer_ids, groups: toEdit(p.groups), note_chips: p.note_chips ?? [] } : { ...blank });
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
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setManaging(true)} className="px-4 sm:px-5" aria-label="Categorias">
                <Tags size={15} /> <span className="hidden sm:inline">Categorias</span>
              </Button>
              <IconButton
                label="Importar ou exportar cardápio"
                className="size-11"
                onClick={(e) =>
                  openMenu(menuFrom(e), [
                    { label: "Importar cardápio…", icon: <FileUp size={15} />, onSelect: () => fileRef.current?.click() },
                    { label: "Exportar cardápio", icon: <Download size={15} />, onSelect: exportMenu },
                  ])
                }
              >
                <MoreVertical size={16} />
              </IconButton>
              <input ref={fileRef} type="file" accept=".json,application/json" className="hidden" onChange={(e) => (pickFile(e.target.files?.[0]), (e.target.value = ""))} />
              <Button onClick={() => edit()} className="px-4 sm:px-5" aria-label="Novo produto">
                <Plus size={15} /> <span className="hidden sm:inline">Novo produto</span>
              </Button>
            </div>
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
                      <p className="font-display text-lg font-light tabular-nums">{priceLabel(p)}</p>
                      {isAdmin && p.area_names.length > 0 && <Tag tone="orange">{p.area_names.join(" + ")}</Tag>}
                      {p.groups.length > 0 && <span className="text-xs text-fg-faint">{p.groups.map((g) => g.name).join(" · ")}</span>}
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
        actions={
          !!form?.id && (
            <IconButton label={`Excluir ${form.name || "produto"}`} onClick={() => setConfirming(true)} className="hover:border-accent hover:text-accent">
              <Trash2 size={16} />
            </IconButton>
          )
        }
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
            <TextField label="Preço (R$)" inputMode="decimal" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} placeholder="0,00" required
              hint={form.groups.some((g) => g.price_mode === "real") ? "Com complemento de valor real, o preço do item vem da opção." : undefined}
            />
            <Expander
              title="Complementos"
              summary={form.groups.length ? form.groups.map((g) => g.name || "Sem nome").join(" · ") : "Sabores, adicionais…"}
              defaultOpen={form.groups.length > 0}
            >
              <GroupsEditor value={form.groups} onChange={(groups) => setForm({ ...form, groups })} />
            </Expander>
            <Expander title="Atalhos de observação" summary={form.note_chips.join(" · ") || "Padrões"} defaultOpen={form.note_chips.length > 0}>
              <NoteChipsEditor value={form.note_chips} onChange={(note_chips) => setForm({ ...form, note_chips })} />
            </Expander>
            <Expander title="Configurações" summary={[areas.filter((a) => form.area_ids.includes(a.id)).map((a) => a.name).join(" + "), !form.active && "Desativado"].filter(Boolean).join(" · ")}>
              <Field label="Sai nas impressoras">
                {printers.filter((pr) => pr.print_orders).length === 0 ? (
                  <p className="border border-dashed border-line px-4 py-3 text-sm text-fg-faint">Nenhuma impressora de pedidos. Cadastre em Gestão → Impressoras.</p>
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
              <Field label="Local de produção" hint="Sem nenhum, não tem pendente nem entregue.">
                <div className="flex flex-wrap gap-2">
                  {areas.map((a) => {
                    const on = form.area_ids.includes(a.id);
                    return (
                      <button key={a.id} type="button" aria-pressed={on} onClick={() => setForm({ ...form, area_ids: on ? form.area_ids.filter((x) => x !== a.id) : [...form.area_ids, a.id] })} className={cx("flex h-10 items-center gap-2 border px-3 text-sm transition-colors", on ? "border-accent bg-accent/10 text-fg" : "border-line text-fg-muted hover:border-line-strong")}>
                        {on ? <Check size={14} className="text-accent" /> : <ChefHat size={14} />} {a.name}
                      </button>
                    );
                  })}
                </div>
              </Field>
              {!!form.id && (
                <div className="flex items-center justify-between border border-line px-4 py-3">
                  <div>
                    <p className="text-sm">Disponível para os garçons</p>
                    <p className="text-xs text-fg-faint">Desativado, some do pedido.</p>
                  </div>
                  <Switch checked={form.active} onChange={(v) => setForm({ ...form, active: v })} label="Disponível" />
                </div>
              )}
            </Expander>
            <Alert>{error}</Alert>
          </form>
        )}
      </Sheet>

      {form && confirming && (
        <ConfirmDialog
          title={`Excluir ${form.name || "produto"}?`}
          text="Sai do cardápio. O histórico continua com o nome."
          confirm="Excluir"
          onClose={() => setConfirming(false)}
          onConfirm={() =>
            api<{ archived: boolean }>(`/products/${form.id}`, { method: "DELETE" }).then(
              () => (toast(`${form.name} excluído do cardápio`), setConfirming(false), setForm(null), load()),
              (e) => (setConfirming(false), setError(e.message)),
            )
          }
        />
      )}

      {importing && <ImportSheet file={importing} current={products.length} onClose={() => setImporting(null)} onDone={() => (setImporting(null), load())} />}
      {managing && <CategoriesSheet cats={cats} printers={printers.filter((pr) => pr.print_orders)} onClose={() => setManaging(false)} onChanged={load} />}
    </>
  );
}

/** Categorias do cardápio: criar, renomear, ordenar (é a ordem das abas do garçom) e excluir movendo os produtos. */
function CategoriesSheet({ cats, printers, onClose, onChanged }: { cats: Category[]; printers: Printer[]; onClose: () => void; onChanged: () => void }) {
  const toast = useToast();
  const [names, setNames] = useState<Record<number, string>>({});
  const [added, setAdded] = useState("");
  const [removing, setRemoving] = useState<{ cat: Category; to: number } | null>(null);
  const [tuning, setTuning] = useState<number | null>(null); // categoria com os ajustes em massa abertos
  const [error, setError] = useState("");

  async function run(fn: () => Promise<unknown>, ok?: string) {
    setError("");
    try {
      await fn();
      if (ok) toast(ok);
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const rename = (c: Category) => {
    const name = (names[c.id] ?? c.name).trim();
    if (name && name !== c.name) run(() => api(`/categories/${c.id}`, { method: "PUT", body: { name } }), `Categoria renomeada para ${name}`);
  };
  const move = (i: number, d: number) => {
    const ids = cats.map((c) => c.id);
    [ids[i], ids[i + d]] = [ids[i + d], ids[i]];
    run(() => api("/categories/order", { method: "PUT", body: { ids } }));
  };
  const create = () => {
    const name = added.trim();
    if (!name) return;
    run(() => api("/categories", { method: "POST", body: { name } }).then(() => setAdded("")), `Categoria ${name} criada`);
  };

  return (
    <Sheet open onClose={onClose} kicker="Cardápio" title="Categorias">
      <p className="mb-5 text-sm text-fg-muted">A ordem vale para as abas do pedido. Toque no nome para renomear.</p>
      <Alert>{error}</Alert>
      <ul className="divide-y divide-line border border-line">
        {cats.map((c, i) => (
          <li key={c.id} className="px-3 py-2.5">
            <div className="flex items-center gap-2">
              <div className="flex">
                <IconButton label="Subir" onClick={() => move(i, -1)} disabled={i === 0} className="size-8 border-transparent disabled:opacity-20">
                  <ArrowUp size={13} />
                </IconButton>
                <IconButton label="Descer" onClick={() => move(i, 1)} disabled={i === cats.length - 1} className="size-8 border-transparent disabled:opacity-20">
                  <ArrowDown size={13} />
                </IconButton>
              </div>
              <input
                value={names[c.id] ?? c.name}
                onChange={(e) => setNames({ ...names, [c.id]: e.target.value })}
                onBlur={() => rename(c)}
                onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()}
                aria-label={`Nome da categoria ${c.name}`}
                className="h-10 min-w-0 flex-1 border-b border-transparent bg-transparent px-1 outline-none hover:border-line focus:border-accent"
              />
              <span className="shrink-0 text-xs text-fg-faint tabular-nums">
                {c.products}
                <span className="hidden sm:inline"> {c.products === 1 ? "produto" : "produtos"}</span>
              </span>
              <IconButton
                label={`Ajustes de ${c.name}`}
                onClick={() => (setRemoving(null), setTuning(tuning === c.id ? null : c.id))}
                disabled={!c.products}
                aria-expanded={tuning === c.id}
                className={cx("size-9 border-transparent disabled:opacity-20", tuning === c.id ? "text-accent" : "hover:text-accent")}
              >
                <Settings size={14} />
              </IconButton>
              <IconButton
                label={`Excluir ${c.name}`}
                onClick={() => {
                  setTuning(null);
                  if (c.products) setRemoving({ cat: c, to: cats.find((x) => x.id !== c.id)?.id ?? 0 });
                  else run(() => api(`/categories/${c.id}`, { method: "DELETE" }), `${c.name} excluída`);
                }}
                className="size-9 border-transparent hover:text-accent"
              >
                <Trash2 size={14} />
              </IconButton>
            </div>
            {tuning === c.id && <CategoryTools cat={c} printers={printers} onDone={(msg) => run(async () => {}, msg)} onError={setError} />}
            {/* Categoria com produtos: escolhe para onde eles vão antes de excluir. */}
            {removing?.cat.id === c.id && (
              <div className="mt-2 border-l-2 border-accent bg-accent/10 p-3 text-sm">
                <p>
                  Os {c.products} produtos de <strong>{c.name}</strong> vão para:
                </p>
                <select
                  value={removing.to}
                  onChange={(e) => setRemoving({ ...removing, to: Number(e.target.value) })}
                  className="mt-2 h-10 w-full border border-line bg-surface-2 px-2 outline-none focus:border-accent"
                >
                  {cats
                    .filter((x) => x.id !== c.id)
                    .map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name}
                      </option>
                    ))}
                </select>
                <div className="mt-3 flex gap-2">
                  <Button
                    disabled={!removing.to}
                    onClick={() => run(() => api(`/categories/${c.id}?para=${removing.to}`, { method: "DELETE" }).then(() => setRemoving(null)), `${c.name} excluída`)}
                  >
                    <Trash2 size={14} /> Mover e excluir
                  </Button>
                  <Button variant="ghost" onClick={() => setRemoving(null)}>
                    Voltar
                  </Button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          create();
        }}
        className="mt-5 flex gap-2"
      >
        <input
          value={added}
          onChange={(e) => setAdded(e.target.value)}
          placeholder="Nova categoria (ex.: Cervejas)"
          aria-label="Nova categoria"
          className="h-11 min-w-0 flex-1 border border-line bg-surface-2 px-3.5 outline-none placeholder:text-fg-faint focus:border-accent"
        />
        <Button type="submit" className="px-4">
          <Plus size={15} /> Criar
        </Button>
      </form>
    </Sheet>
  );
}

/** Ajustes em massa: valem para todos os produtos da categoria de uma vez. */
function CategoryTools({ cat, printers, onDone, onError }: { cat: Category; printers: Printer[]; onDone: (msg: string) => void; onError: (msg: string) => void }) {
  const { areas } = useAreas();
  const [chosen, setChosen] = useState<number[]>([]);
  const [chosenAreas, setChosenAreas] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const apply = async (body: object, what: string) => {
    setBusy(true);
    try {
      const r = await api<{ products: number }>(`/categories/${cat.id}/apply`, { method: "PUT", body });
      onDone(`${what} · ${r.products} ${r.products === 1 ? "produto" : "produtos"} de ${cat.name}`);
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const row = "flex flex-wrap items-center gap-2";
  const btn = "h-9 border border-line px-3 text-sm transition-colors hover:border-accent hover:text-accent disabled:opacity-40";

  return (
    <div className="mt-2 space-y-4 border-l-2 border-accent bg-surface-2/60 p-3 text-sm">
      <p className="text-xs text-fg-faint">Vale para todos os produtos de {cat.name}.</p>
      <div>
        <p className="label mb-2 text-[0.58rem] text-fg-faint">Cardápio</p>
        <div className={row}>
          <button type="button" disabled={busy} onClick={() => apply({ active: true }, "Ativados")} className={btn}>
            Ativar todos
          </button>
          <button type="button" disabled={busy} onClick={() => apply({ active: false }, "Desativados")} className={btn}>
            Desativar todos
          </button>
        </div>
      </div>
      <div>
        <p className="label mb-2 text-[0.58rem] text-fg-faint">Local de produção</p>
        <div className={row}>
          {areas.map((a) => {
            const on = chosenAreas.includes(a.id);
            return (
              <button key={a.id} type="button" aria-pressed={on} onClick={() => setChosenAreas(on ? chosenAreas.filter((x) => x !== a.id) : [...chosenAreas, a.id])} className={cx("flex h-9 items-center gap-2 border px-3 transition-colors", on ? "border-accent bg-accent/10" : "border-line text-fg-muted hover:border-line-strong")}>
                {on ? <Check size={13} className="text-accent" /> : <ChefHat size={13} />} {a.name}
              </button>
            );
          })}
        </div>
        <Button className="mt-3 h-10 px-4" disabled={busy} onClick={() => apply({ area_ids: chosenAreas }, chosenAreas.length ? "Locais definidos" : "Sem local de produção")}>
          Aplicar a todos
        </Button>
        <p className="mt-1.5 text-xs text-fg-faint">Substitui os locais de cada produto.</p>
      </div>
      <div>
        <p className="label mb-2 text-[0.58rem] text-fg-faint">Saem nas impressoras</p>
        {printers.length === 0 ? (
          <p className="text-xs text-fg-faint">Nenhuma impressora de pedidos cadastrada.</p>
        ) : (
          <>
            <div className={row}>
              {printers.map((pr) => {
                const on = chosen.includes(pr.id);
                return (
                  <button
                    key={pr.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setChosen(on ? chosen.filter((x) => x !== pr.id) : [...chosen, pr.id])}
                    className={cx("flex h-9 items-center gap-2 border px-3 transition-colors", on ? "border-accent bg-accent/10" : "border-line text-fg-muted hover:border-line-strong")}
                  >
                    {on ? <Check size={13} className="text-accent" /> : <PrinterIcon size={13} />} {pr.name}
                  </button>
                );
              })}
            </div>
            <Button className="mt-3 h-10 px-4" disabled={busy} onClick={() => apply({ printer_ids: chosen }, chosen.length ? "Impressoras definidas" : "Sem impressora")}>
              Aplicar a todos
            </Button>
            <p className="mt-1.5 text-xs text-fg-faint">Substitui as impressoras de cada produto.</p>
          </>
        )}
      </div>
    </div>
  );
}

type MenuFile = { format: string; version: number; categories: string[]; products: (Omit<Product, "id" | "printer_ids"> & { groups?: Product["groups"] })[] };

/** Importar cardápio: mostra o que vem no arquivo e se é para somar ou substituir o atual. */
function ImportSheet({ file, current, onClose, onDone }: { file: MenuFile; current: number; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [replace, setReplace] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const cats = [...new Set(file.products.map((p) => p.category))];

  async function run() {
    setBusy(true);
    setError("");
    try {
      const r = await api<{ created: number; updated: number; removed: number }>(`/menu/import${replace ? "?substituir=1" : ""}`, { method: "POST", body: file });
      const n = (v: number, one: string, many: string) => `${v} ${v === 1 ? one : many}`;
      toast([n(r.created, "criado", "criados"), r.updated && n(r.updated, "atualizado", "atualizados"), r.removed && n(r.removed, "retirado", "retirados")].filter(Boolean).join(" · "));
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      open
      onClose={onClose}
      kicker="Cardápio"
      title="Importar cardápio"
      footer={
        <Button size="lg" className="w-full" loading={busy} onClick={run}>
          Importar {file.products.length} produtos
        </Button>
      }
    >
      <p className="text-sm text-fg-muted">
        {file.products.length} produtos em {cats.length} categorias. Quem já existe com o mesmo nome é atualizado; impressoras não vêm no arquivo.
      </p>
      <ul className="mt-5 divide-y divide-line border-y border-line text-sm">
        {cats.map((c) => (
          <li key={c} className="flex justify-between py-2.5">
            <span>{c}</span>
            <span className="text-fg-faint tabular-nums">{file.products.filter((p) => p.category === c).length}</span>
          </li>
        ))}
      </ul>
      <label className="mt-5 flex items-center justify-between gap-4 border border-line px-4 py-3">
        <span>
          <span className="block text-sm">Substituir o cardápio atual</span>
          <span className="block text-xs text-fg-faint">Dos {current} produtos de hoje, os que não estão no arquivo saem. O histórico de vendas continua.</span>
        </span>
        <Switch checked={replace} onChange={setReplace} label="Substituir o cardápio atual" />
      </label>
      <div className="mt-4">
        <Alert>{error}</Alert>
      </div>
    </Sheet>
  );
}
