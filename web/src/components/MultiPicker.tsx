import { Check, Search, X } from "lucide-react";
import { useState } from "react";
import { normalize } from "../lib/api";
import { cx } from "./ui";

export type PickerOption = { value: number; label: string; detail?: string };

/**
 * Escolher vários entre itens cadastrados, que podem ser centenas: busca, lista com rolagem e altura fixa.
 * Os já marcados ao abrir vêm primeiro; marcar não muda a ordem, para a linha não fugir do dedo.
 */
export function MultiPicker({ options, value, onChange, label }: { options: PickerOption[]; value: number[]; onChange: (v: number[]) => void; label: string }) {
  const [query, setQuery] = useState("");
  const [first] = useState(() => new Set(value));
  const ordered = [...options].sort((a, b) => Number(first.has(b.value)) - Number(first.has(a.value)));
  const shown = ordered.filter((o) => normalize(`${o.label} ${o.detail ?? ""}`).includes(normalize(query.trim())));
  const toggle = (id: number) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  const chosen = options.filter((o) => value.includes(o.value)).length;

  return (
    <div className="border border-line">
      {options.length > 5 && (
        <div className="flex h-11 items-center gap-2.5 border-b border-line bg-surface-2 px-3 transition-colors focus-within:bg-surface-3">
          <Search size={15} className="shrink-0 text-fg-faint" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault(); // dentro de formulário, Enter aqui não pode salvar
              if (shown.length === 1) toggle(shown[0].value);
            }}
            placeholder="Buscar"
            aria-label={`Buscar em ${label}`}
            className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-fg-faint"
          />
          {query && (
            <button type="button" onClick={() => setQuery("")} aria-label="Limpar busca" className="text-fg-faint hover:text-fg">
              <X size={15} />
            </button>
          )}
        </div>
      )}
      <ul role="group" aria-label={label} className="max-h-52 overflow-y-auto">
        {shown.map((o) => {
          const on = value.includes(o.value);
          return (
            <li key={o.value} className="border-b border-line last:border-b-0">
              <button type="button" role="checkbox" aria-checked={on} onClick={() => toggle(o.value)} className={cx("flex min-h-11 w-full items-center gap-3 px-3 py-2 text-left text-sm transition-colors", on ? "bg-accent/10 text-fg" : "text-fg-muted hover:bg-surface-2")}>
                <span className={cx("flex size-4.5 shrink-0 items-center justify-center border", on ? "border-accent bg-accent text-white" : "border-line-strong")}>{on && <Check size={12} strokeWidth={3} />}</span>
                <span className="min-w-0 flex-1 truncate">{o.label}</span>
                {o.detail && <span className="shrink-0 text-xs text-fg-faint">{o.detail}</span>}
              </button>
            </li>
          );
        })}
        {shown.length === 0 && <li className="px-3 py-4 text-center text-sm text-fg-faint">Nada encontrado.</li>}
      </ul>
      <div className="flex h-9 items-center justify-between border-t border-line px-3 text-xs text-fg-faint tabular-nums">
        <span>
          {chosen} de {options.length}
        </span>
        {chosen > 0 && (
          <button type="button" onClick={() => onChange([])} className="underline underline-offset-4 hover:text-fg">
            Limpar
          </button>
        )}
      </div>
    </div>
  );
}
