import { Check, ChevronDown, Plus, Search } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { normalize } from "../lib/api";
import { cx, fieldBox } from "./ui";

export type Option<T extends string | number> = { value: T; label: string; detail?: string };

/**
 * Seletor com busca (padrão combobox da WAI-ARIA), no lugar do <select> nativo:
 * digite para filtrar, setas para navegar, Enter para escolher, Esc para fechar.
 * Com `creatable`, o texto digitado pode virar uma opção nova (ex.: categoria nova).
 */
export function Combobox<T extends string | number>({
  id,
  options,
  value,
  onChange,
  placeholder = "Digite para buscar",
  creatable,
  icon,
  label,
}: {
  id?: string;
  options: Option<T>[];
  value: T | undefined;
  onChange: (v: T) => void;
  placeholder?: string;
  creatable?: (text: string) => T;
  icon?: React.ReactNode; // aparece com a lista fechada
  label?: string;
}) {
  const auto = useId();
  const inputId = id ?? auto;
  const listId = `${inputId}-lista`;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const current = options.find((o) => o.value === value);

  const filtered = useMemo(() => {
    const terms = normalize(query).split(/\s+/).filter(Boolean);
    if (!terms.length) return options;
    return options.filter((o) => terms.every((t) => normalize(`${o.label} ${o.detail ?? ""}`).includes(t)));
  }, [query, options]);

  const typed = query.trim();
  const canCreate = !!creatable && typed !== "" && !options.some((o) => normalize(o.label) === normalize(typed));
  const total = filtered.length + (canCreate ? 1 : 0);

  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) close();
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  // Dentro de um painel com rolagem, a lista aberta não fica escondida embaixo do rodapé.
  useEffect(() => {
    if (open) list.current?.scrollIntoView({ block: "nearest" });
  }, [open, total]);

  useEffect(() => {
    list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  function openList() {
    setOpen(true);
    setActive(Math.max(0, options.findIndex((o) => o.value === value)));
  }
  function close() {
    setOpen(false);
    setQuery("");
  }
  function pick(index: number) {
    if (index < filtered.length) onChange(filtered[index].value);
    else if (canCreate) onChange(creatable!(typed));
    close();
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) return openList();
      setActive((i) => Math.min(total - 1, Math.max(0, i + (e.key === "ArrowDown" ? 1 : -1))));
    } else if (e.key === "Enter" && open) {
      e.preventDefault();
      if (total) pick(active);
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      e.stopPropagation(); // fecha só a lista, não a folha em volta
      close();
    }
  }

  return (
    <div ref={root} className="relative">
      <div className={cx(fieldBox, open ? "border-accent" : "border-line")}>
        {open ? <Search size={15} className="shrink-0 text-fg-faint" aria-hidden /> : icon}
        <input
          id={inputId}
          role="combobox"
          aria-label={label}
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && total ? `${listId}-${active}` : undefined}
          autoComplete="off"
          value={open ? query : (current?.label ?? "")}
          placeholder={open || !current ? placeholder : ""}
          onFocus={openList}
          onClick={() => !open && openList()}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
            if (!open) setOpen(true);
          }}
          onKeyDown={onKeyDown}
          className="h-full min-w-0 flex-1 bg-transparent text-fg outline-none placeholder:text-fg-faint"
        />
        <button
          type="button"
          tabIndex={-1}
          aria-label={open ? "Fechar lista" : "Abrir lista"}
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => (open ? close() : openList())}
          className="text-fg-faint hover:text-fg"
        >
          <ChevronDown size={16} className={cx("transition-transform duration-300", open && "rotate-180")} />
        </button>
      </div>

      {open && (
        <ul
          ref={list}
          id={listId}
          role="listbox"
          className="absolute inset-x-0 top-full z-30 max-h-64 overflow-y-auto border border-t-0 border-accent bg-surface-2 shadow-[0_24px_48px_-12px_rgb(0_0_0/0.85)]"
          style={{ animation: "surge .2s ease both" }}
        >
          {total === 0 && <li className="px-4 py-3 text-sm text-fg-faint">Nada encontrado para “{query}”.</li>}
          {filtered.map((o, i) => {
            const chosen = o.value === value;
            return (
              <li
                key={String(o.value)}
                id={`${listId}-${i}`}
                data-index={i}
                role="option"
                aria-selected={chosen}
                onPointerDown={(e) => e.preventDefault()}
                onMouseEnter={() => setActive(i)}
                onClick={() => pick(i)}
                className={cx("flex cursor-pointer items-center gap-3 border-l-2 px-4 py-3", i === active ? "border-accent bg-surface-3" : "border-transparent")}
              >
                <span className="min-w-0 flex-1">
                  <span className={cx("block text-sm", chosen ? "text-accent" : "text-fg")}>{o.label}</span>
                  {o.detail && <span className="mt-0.5 block truncate text-xs text-fg-faint">{o.detail}</span>}
                </span>
                {chosen && <Check size={14} className="shrink-0 text-accent" aria-hidden />}
              </li>
            );
          })}
          {canCreate && (
            <li
              id={`${listId}-${filtered.length}`}
              data-index={filtered.length}
              role="option"
              aria-selected={false}
              onPointerDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActive(filtered.length)}
              onClick={() => pick(filtered.length)}
              className={cx(
                "flex cursor-pointer items-center gap-3 border-t border-l-2 border-t-line px-4 py-3 text-sm",
                active === filtered.length ? "border-l-accent bg-surface-3" : "border-l-transparent",
              )}
            >
              <Plus size={14} className="text-accent" />
              Criar “<span className="text-accent">{typed}</span>”
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
