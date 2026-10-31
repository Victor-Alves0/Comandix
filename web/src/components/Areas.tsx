import { createPortal } from "react-dom";
import { ArrowDown, ArrowUp, Check, ChefHat, ChevronDown, ChevronRight, Plus, Search, Trash2 } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { api, normalize, type Area } from "../lib/api";
import { useAuth } from "../lib/auth";
import { Alert, Button, IconButton, Sheet, cx, useToast } from "./ui";

export function useAreas() {
  const [areas, setAreas] = useState<Area[]>([]);
  useEffect(() => {
    api<Area[]>("/areas").then(setAreas, () => {});
  }, []);
  return { areas, setAreas };
}

// A área escolhida vale para este aparelho, em todas as telas de produção.
const KEY = "comandix.producao";
const listeners = new Set<() => void>();
const chosen = () => Number(localStorage.getItem(KEY)) || 0;
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};

/** A área que a tela mostra: a do funcionário, se ele tiver uma; senão a escolhida no seletor (0 é todas). */
export function useProductionArea() {
  const { user } = useAuth();
  const { areas: all } = useAreas();
  const picked = useSyncExternalStore(subscribe, chosen);
  // Garçom só acompanha as áreas dele; com uma só, ela já é a escolhida.
  const areas = user?.role === "garcom" ? all.filter((a) => user.view_areas?.includes(a.id)) : all;
  const fixed = user?.area_id || (user?.role === "garcom" && areas.length === 1 ? areas[0].id : 0);
  const area = fixed || (picked && areas.some((a) => a.id === picked) ? picked : 0);
  const set = useCallback((id: number) => {
    localStorage.setItem(KEY, String(id));
    listeners.forEach((fn) => fn());
  }, []);
  return { area, areas, fixed: !!fixed, setArea: set };
}

/** Seletor "Vendo a produção de": some para quem trabalha numa área só ou quando só existe uma. */
export function AreaSelector() {
  const { area, areas, fixed, setArea } = useProductionArea();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    setQuery("");
    search.current?.focus();
    const outside = (e: MouseEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", outside);
    return () => document.removeEventListener("mousedown", outside);
  }, [open]);

  if (fixed || areas.length < 2) return null;
  const options = [{ id: 0, name: "Todas as áreas", detail: `${areas.length} áreas juntas` }, ...areas.map((a) => ({ id: a.id, name: a.name, detail: `${a.products} ${a.products === 1 ? "produto" : "produtos"}` }))];
  const current = options.find((o) => o.id === area) ?? options[0];
  const shown = options.filter((o) => normalize(o.name).includes(normalize(query.trim())));

  function pick(value: number) {
    setArea(value);
    setOpen(false);
    button.current?.focus();
  }
  function onKey(e: React.KeyboardEvent) {
    const items = [...(menu.current?.querySelectorAll<HTMLElement>("[role=menuitemradio]") ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    // Da busca, a seta para baixo entra na lista; do primeiro item, a seta para cima volta à busca.
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = i + (e.key === "ArrowDown" ? 1 : -1);
      if (next < 0) search.current?.focus();
      else items[Math.min(next, items.length - 1)]?.focus();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      button.current?.focus();
    } else if (e.key === "Tab") setOpen(false);
  }

  return (
    <div ref={root} className="relative shrink-0">
      <button
        ref={button}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={`${id}-menu`}
        aria-label={`Área atual: ${current.name}. Trocar área`}
        onClick={() => setOpen(!open)}
        onKeyDown={(e) => (e.key === "ArrowDown" || e.key === "ArrowUp") && (e.preventDefault(), setOpen(true))}
        className={cx("group flex h-14 w-full items-center gap-4 border bg-surface-1 px-5 text-left transition-colors duration-300 hover:border-line-strong sm:min-w-60", open ? "border-accent" : "border-line")}
      >
        <ChefHat size={22} strokeWidth={1.5} className="shrink-0 text-accent" aria-hidden />
        <span>
          <span className="label block text-[0.58rem] text-fg-faint">Vendo a produção de</span>
          <span className="mt-0.5 block font-display text-lg font-medium text-fg">{current.name}</span>
        </span>
        <ChevronDown size={16} className={cx("ml-auto shrink-0 text-fg-faint transition-transform duration-300", open && "rotate-180")} aria-hidden />
      </button>
      {open && (
        <div ref={menu} id={`${id}-menu`} role="menu" onKeyDown={onKey} className="absolute right-0 z-40 mt-2 max-h-[min(30rem,calc(100dvh-6rem))] w-[min(22rem,calc(100vw-3rem))] overflow-y-auto border border-line-strong bg-surface-1 pb-2 shadow-[0_24px_64px_-16px_rgb(0_0_0/0.9)]">
          <div className="mb-2 flex items-center gap-2 border-b border-line px-4" role="presentation">
            <Search size={14} className="shrink-0 text-fg-faint" aria-hidden />
            <input
              ref={search}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && shown[0] && (e.preventDefault(), pick(shown[0].id))}
              placeholder="Buscar produção"
              aria-label="Buscar produção"
              className="h-11 min-w-0 flex-1 bg-transparent text-sm text-fg outline-none placeholder:text-fg-faint"
            />
          </div>
          {shown.length === 0 && <p className="px-4 py-3 text-sm text-fg-faint">Nada encontrado para “{query}”.</p>}
          {shown.map((o) => (
            <div
              key={o.id}
              role="menuitemradio"
              aria-checked={o.id === current.id}
              tabIndex={-1}
              onClick={() => pick(o.id)}
              onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), pick(o.id))}
              className="flex min-h-11 cursor-pointer items-center gap-3 px-4 py-2 outline-none hover:bg-surface-2 focus:bg-surface-2"
            >
              <ChefHat size={18} strokeWidth={1.5} className={o.id ? "text-accent" : "text-fg-faint"} aria-hidden />
              <span className="flex-1">
                <span className="block text-sm text-fg">{o.name}</span>
                <span className="block text-xs text-fg-faint">{o.detail}</span>
              </span>
              {o.id === current.id && <Check size={16} className="text-accent" aria-hidden />}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Gestão → Geral: resumo das áreas, que abre a janela de gerenciar (no molde de Categorias). */
export function AreaManager() {
  const { areas, setAreas } = useAreas();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)} className="card flex w-full items-center gap-4 px-5 py-4 text-left transition-colors hover:border-accent">
        <ChefHat size={18} strokeWidth={1.5} className="shrink-0 text-accent" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm">{areas.map((a) => a.name).join(", ") || "…"}</span>
          <span className="mt-0.5 block text-xs text-fg-faint">
            {areas.length} {areas.length === 1 ? "área" : "áreas"}
          </span>
        </span>
        <span className="label text-[0.58rem] text-fg-muted">Gerenciar</span>
        <ChevronRight size={16} className="text-fg-faint" />
      </button>
      {/* No body: a seção animada em volta prenderia a janela dentro dela. */}
      {open && createPortal(<AreaSheet areas={areas} onChange={setAreas} onClose={() => setOpen(false)} />, document.body)}
    </>
  );
}

function AreaSheet({ areas, onChange, onClose }: { areas: Area[]; onChange: (a: Area[]) => void; onClose: () => void }) {
  const toast = useToast();
  const [names, setNames] = useState<Record<number, string>>({});
  const [added, setAdded] = useState("");
  const [removing, setRemoving] = useState<{ area: Area; to: number } | null>(null);
  const [error, setError] = useState("");

  async function run(path: string, method: string, body?: object, ok?: string) {
    setError("");
    try {
      onChange(await api<Area[]>(path, { method, body }));
      if (ok) toast(ok);
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  }

  const rename = (a: Area) => {
    const name = (names[a.id] ?? a.name).trim();
    if (name && name !== a.name) run(`/areas/${a.id}`, "PUT", { name }, `Área renomeada para ${name}`);
  };
  const move = (i: number, d: number) => {
    const ids = areas.map((a) => a.id);
    [ids[i], ids[i + d]] = [ids[i + d], ids[i]];
    run("/areas/order", "PUT", { ids });
  };
  const uses = (a: Area) => [a.products && `${a.products} ${a.products === 1 ? "produto" : "produtos"}`, a.employees && `${a.employees} ${a.employees === 1 ? "pessoa" : "pessoas"}`].filter(Boolean).join(" e ");

  return (
    <Sheet open onClose={onClose} kicker="Geral" title="Áreas de produção">
      <Alert>{error}</Alert>
      <ul className="divide-y divide-line border border-line">
        {areas.map((a, i) => (
          <li key={a.id} className="px-3 py-2.5">
            <div className="flex items-center gap-2">
              <div className="flex">
                <IconButton label="Subir" onClick={() => move(i, -1)} disabled={i === 0} className="size-8 border-transparent disabled:opacity-20">
                  <ArrowUp size={13} />
                </IconButton>
                <IconButton label="Descer" onClick={() => move(i, 1)} disabled={i === areas.length - 1} className="size-8 border-transparent disabled:opacity-20">
                  <ArrowDown size={13} />
                </IconButton>
              </div>
              <input
                value={names[a.id] ?? a.name}
                onChange={(e) => setNames({ ...names, [a.id]: e.target.value })}
                onBlur={() => rename(a)}
                onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                aria-label={`Nome da área ${a.name}`}
                className="h-10 min-w-0 flex-1 border-b border-transparent bg-transparent px-1 outline-none hover:border-line focus:border-accent"
              />
              <span className="shrink-0 text-xs text-fg-faint tabular-nums">
                {a.products}
                <span className="hidden sm:inline"> {a.products === 1 ? "produto" : "produtos"}</span>
              </span>
              <IconButton
                label={`Excluir ${a.name}`}
                disabled={areas.length === 1}
                onClick={() => {
                  if (a.products || a.employees) setRemoving({ area: a, to: areas.find((x) => x.id !== a.id)?.id ?? 0 });
                  else run(`/areas/${a.id}`, "DELETE", undefined, `${a.name} excluída`);
                }}
                className="size-9 border-transparent hover:text-accent disabled:opacity-20"
              >
                <Trash2 size={14} />
              </IconButton>
            </div>
            {/* Área em uso: escolhe para onde vão produtos e funcionários antes de excluir. */}
            {removing?.area.id === a.id && (
              <div className="mt-2 border-l-2 border-accent bg-accent/10 p-3 text-sm">
                <p>
                  {uses(a)} de <strong>{a.name}</strong> vão para:
                </p>
                <select value={removing.to} onChange={(e) => setRemoving({ ...removing, to: Number(e.target.value) })} className="mt-2 h-10 w-full border border-line bg-surface-2 px-2 outline-none focus:border-accent">
                  {areas
                    .filter((x) => x.id !== a.id)
                    .map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name}
                      </option>
                    ))}
                </select>
                <div className="mt-3 flex gap-2">
                  <Button onClick={() => run(`/areas/${a.id}?para=${removing.to}`, "DELETE", undefined, `${a.name} excluída`).then((ok) => ok && setRemoving(null))}>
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
        onSubmit={async (e) => {
          e.preventDefault();
          const name = added.trim();
          if (name && (await run("/areas", "POST", { name }, `Área ${name} criada`))) setAdded("");
        }}
        className="mt-5 flex gap-2"
      >
        <input value={added} onChange={(e) => setAdded(e.target.value)} placeholder="Nova área (ex.: Churrasqueira)" aria-label="Nova área" className="h-11 min-w-0 flex-1 border border-line bg-surface-2 px-3.5 outline-none placeholder:text-fg-faint focus:border-accent" />
        <Button type="submit" className="px-4">
          <Plus size={15} /> Criar
        </Button>
      </form>
    </Sheet>
  );
}
