import { Check, ChefHat, ChevronDown, Plus, X } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { api, type Area } from "../lib/api";
import { useAuth } from "../lib/auth";
import { Alert, Button, IconButton, cx } from "./ui";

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
  const { areas } = useAreas();
  const picked = useSyncExternalStore(subscribe, chosen);
  const fixed = user?.area_id || 0;
  const area = fixed || (picked && (!areas.length || areas.some((a) => a.id === picked)) ? picked : 0);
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
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
    const outside = (e: MouseEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", outside);
    return () => document.removeEventListener("mousedown", outside);
  }, [open]);

  if (fixed || areas.length < 2) return null;
  const options = [{ id: 0, name: "Todas as áreas", detail: `${areas.length} áreas juntas` }, ...areas.map((a) => ({ id: a.id, name: a.name, detail: `${a.products} ${a.products === 1 ? "produto" : "produtos"}` }))];
  const current = options.find((o) => o.id === area) ?? options[0];

  function pick(value: number) {
    setArea(value);
    setOpen(false);
    button.current?.focus();
  }
  function onKey(e: React.KeyboardEvent) {
    const items = [...(menu.current?.querySelectorAll<HTMLElement>("[role=menuitemradio]") ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      items[(i + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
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
        className={cx("group flex min-h-14 w-full items-center gap-4 border bg-surface-1 px-5 py-3 text-left transition-colors duration-300 hover:border-line-strong sm:min-w-60", open ? "border-accent" : "border-line")}
      >
        <ChefHat size={22} strokeWidth={1.5} className="shrink-0 text-accent" aria-hidden />
        <span>
          <span className="label block text-[0.58rem] text-fg-faint">Vendo a produção de</span>
          <span className="mt-0.5 block font-display text-lg font-medium text-fg">{current.name}</span>
        </span>
        <ChevronDown size={16} className={cx("ml-auto shrink-0 text-fg-faint transition-transform duration-300", open && "rotate-180")} aria-hidden />
      </button>
      {open && (
        <div ref={menu} id={`${id}-menu`} role="menu" onKeyDown={onKey} className="absolute right-0 z-40 mt-2 max-h-[min(30rem,calc(100dvh-6rem))] w-[min(22rem,calc(100vw-3rem))] overflow-y-auto border border-line-strong bg-surface-1 py-2 shadow-[0_24px_64px_-16px_rgb(0_0_0/0.9)]">
          <p className="label px-4 pt-2 pb-2 text-[0.58rem] text-fg-faint" role="presentation">
            Ver a produção de
          </p>
          {options.map((o) => (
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

/** Gestão → Geral: cria, renomeia e tira áreas. */
export function AreaEditor() {
  const { areas, setAreas } = useAreas();
  const [name, setName] = useState("");
  const [error, setError] = useState("");

  async function run(path: string, method: string, body?: object) {
    setError("");
    try {
      setAreas(await api<Area[]>(path, { method, body }));
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  }

  return (
    <>
      <Alert>{error}</Alert>
      <ul className="divide-y divide-line border-y border-line">
        {areas.map((a) => (
          <li key={a.id} className="flex items-center gap-4 py-2">
            <input
              key={a.name}
              defaultValue={a.name}
              aria-label={`Nome da área ${a.name}`}
              onBlur={(e) => {
                const v = e.target.value.trim();
                if (v && v !== a.name) run(`/areas/${a.id}`, "PUT", { name: v }).then((ok) => !ok && (e.target.value = a.name));
                else e.target.value = a.name;
              }}
              onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
              className="h-10 min-w-0 flex-1 border-b border-transparent bg-transparent outline-none hover:border-line focus:border-accent"
            />
            <span className="text-xs text-fg-faint tabular-nums">
              {a.products} {a.products === 1 ? "produto" : "produtos"} · {a.employees} {a.employees === 1 ? "pessoa" : "pessoas"}
            </span>
            <IconButton label={`Excluir ${a.name}`} onClick={() => run(`/areas/${a.id}`, "DELETE")}>
              <X size={15} />
            </IconButton>
          </li>
        ))}
      </ul>
      <form
        className="mt-4 flex gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (name.trim() && (await run("/areas", "POST", { name }))) setName("");
        }}
      >
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nova área (ex.: Churrasqueira)" aria-label="Nova área" className="h-11 min-w-0 flex-1 border border-line bg-surface-2 px-3.5 outline-none placeholder:text-fg-faint focus:border-accent" />
        <Button type="submit" className="h-11 px-4">
          <Plus size={15} /> Criar
        </Button>
      </form>
    </>
  );
}
