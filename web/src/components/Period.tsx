import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { isoDay } from "../lib/api";
import { cx } from "./ui";

export type Range = { from: string; to: string };

const shift = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return isoDay(d);
};

export const PRESETS: { key: string; label: string; range: () => Range }[] = [
  { key: "hoje", label: "Hoje", range: () => ({ from: isoDay(), to: isoDay() }) },
  { key: "ontem", label: "Ontem", range: () => ({ from: shift(-1), to: shift(-1) }) },
  { key: "7d", label: "7 dias", range: () => ({ from: shift(-6), to: isoDay() }) },
  { key: "30d", label: "30 dias", range: () => ({ from: shift(-29), to: isoDay() }) },
  { key: "mes", label: "Este mês", range: () => ({ from: isoDay().slice(0, 8) + "01", to: isoDay() }) },
  {
    key: "mes-anterior",
    label: "Mês anterior",
    range: () => {
      const d = new Date();
      return { from: isoDay(new Date(d.getFullYear(), d.getMonth() - 1, 1)), to: isoDay(new Date(d.getFullYear(), d.getMonth(), 0)) };
    },
  },
];

const dateInput = "h-9 border border-line bg-surface-2 px-2 text-sm text-fg outline-none [color-scheme:dark] focus:border-accent";

/** Filtro de período numa linha só, acima dos números (atalhos + datas livres). */
export function PeriodPicker({ value, onChange }: { value: Range; onChange: (r: Range) => void }) {
  const active = PRESETS.find((p) => {
    const r = p.range();
    return r.from === value.from && r.to === value.to;
  });
  return (
    <div className="flex flex-wrap items-center gap-2">
      {PRESETS.map((p) => (
        <button
          key={p.key}
          onClick={() => onChange(p.range())}
          className={cx(
            "label h-9 border px-3 text-[0.58rem] transition-colors duration-300",
            active?.key === p.key ? "border-accent bg-accent text-white" : "border-line text-fg-faint hover:border-line-strong hover:text-fg-muted",
          )}
        >
          {p.label}
        </button>
      ))}
      <span className="mx-1 hidden h-5 w-px bg-line sm:block" />
      <input type="date" aria-label="De" value={value.from} max={value.to} onChange={(e) => e.target.value && onChange({ ...value, from: e.target.value })} className={dateInput} />
      <span className="text-fg-faint">→</span>
      <input type="date" aria-label="Até" value={value.to} min={value.from} max={isoDay()} onChange={(e) => e.target.value && onChange({ ...value, to: e.target.value })} className={dateInput} />
    </div>
  );
}

/** Período num seletor só: não quebra linha no celular. As datas aparecem só em "Personalizado". */
export function PeriodSelect({ value, onChange }: { value: Range; onChange: (r: Range) => void }) {
  const [custom, setCustom] = useState(false);
  const preset = PRESETS.find((p) => {
    const r = p.range();
    return r.from === value.from && r.to === value.to;
  });
  const showDates = custom || !preset;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative w-full sm:w-56">
        <select
          aria-label="Período"
          value={showDates ? "personalizado" : preset!.key}
          onChange={(e) => {
            const p = PRESETS.find((x) => x.key === e.target.value);
            setCustom(!p);
            if (p) onChange(p.range());
          }}
          className="h-11 w-full appearance-none border border-line bg-surface-2 pr-10 pl-3.5 text-sm text-fg outline-none transition-colors focus:border-accent"
        >
          {PRESETS.map((p) => (
            <option key={p.key} value={p.key}>
              {p.label}
            </option>
          ))}
          <option value="personalizado">Personalizado</option>
        </select>
        <ChevronDown size={16} className="pointer-events-none absolute top-1/2 right-3.5 -translate-y-1/2 text-fg-faint" />
      </div>
      {showDates && (
        <div className="flex min-w-0 items-center gap-2">
          <input type="date" aria-label="De" value={value.from} max={value.to} onChange={(e) => e.target.value && onChange({ ...value, from: e.target.value })} className={dateInput} />
          <span className="text-fg-faint">→</span>
          <input type="date" aria-label="Até" value={value.to} min={value.from} max={isoDay()} onChange={(e) => e.target.value && onChange({ ...value, to: e.target.value })} className={dateInput} />
        </div>
      )}
    </div>
  );
}

export const rangeQuery = (r: Range) => `from=${r.from}&to=${r.to}`;

export const shortDate = (iso: string) => {
  const [, m, d] = iso.split("-");
  return `${d}/${m}`;
};
