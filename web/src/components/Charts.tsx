import { ChartLine, ChartPie, Grid3x3, Table2, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { money, type Bucket, type Series } from "../lib/api";
import { shortDate } from "./Period";
import { cx } from "./ui";

// Gráficos dos relatórios, sem biblioteca: linha (por dia), rosca (participação) e tabelas.
// Paleta da rosca validada no fundo escuro (#141618): magenta da marca, azul, laranja, verde-água, amarelo;
// da 6ª categoria em diante tudo vira "Outros" em cinza. Cada fatia tem legenda com valor e % (não só cor).
export const SLICE_COLORS = ["#ed145b", "#3987e5", "#d95926", "#199e70", "#c98500"];
const OTHER = "#5b6066";

export type View = "linha" | "rosca" | "tabela" | "mapa";
const VIEW: Record<View, { icon: LucideIcon; label: string }> = {
  mapa: { icon: Grid3x3, label: "Mapa" },
  linha: { icon: ChartLine, label: "Linha" },
  rosca: { icon: ChartPie, label: "Pizza" },
  tabela: { icon: Table2, label: "Tabela" },
};

/** Visualização escolhida por seção; fica guardada no navegador. */
export function useView(section: string, fallback: View): [View, (v: View) => void] {
  const key = `comandix.view.${section}`;
  const [v, setV] = useState<View>(() => {
    const saved = localStorage.getItem(key) as View | null;
    return saved && saved in VIEW ? saved : fallback; // quem tinha escolhido as barras antigas cai no padrão
  });
  return [v, (n) => (localStorage.setItem(key, n), setV(n))];
}

export function ViewToggle({ value, options, onChange }: { value: View; options: View[]; onChange: (v: View) => void }) {
  return (
    <div className="flex shrink-0 border border-line" role="radiogroup" aria-label="Tipo de visualização">
      {options.map((o) => {
        const { icon: Icon, label } = VIEW[o];
        return (
          <button
            key={o}
            role="radio"
            aria-checked={value === o}
            title={label}
            onClick={() => onChange(o)}
            className={cx("flex h-8 items-center gap-1.5 px-2.5 text-[0.6rem] transition-colors not-last:border-r not-last:border-line", value === o ? "bg-surface-3 text-fg" : "text-fg-faint hover:text-fg")}
          >
            <Icon size={14} strokeWidth={1.6} />
            <span className="label hidden sm:inline">{label}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Faturamento por dia em linha: 2px, área bem leve, cruz + dica ao passar o mouse, rótulo só no maior dia. */
export function DayLine({ days }: { days: Bucket[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(...days.map((d) => d.total_cents), 1);
  const best = days.findIndex((d) => d.total_cents === max);
  const x = (i: number) => (days.length === 1 ? 50 : (i / (days.length - 1)) * 100);
  const y = (v: number) => 100 - (v / max) * 92; // 8% de folga em cima para o rótulo
  const line = days.map((d, i) => `${i ? "L" : "M"}${x(i) * 10},${y(d.total_cents)}`).join(" ");
  const h = hover ?? -1;

  return (
    <div className="border border-line bg-surface-0/60 p-5 pt-8">
      <div className="relative h-56">
        {[1, 0.5].map((t) => (
          <div key={t} className="absolute inset-x-0 border-t border-line/70" style={{ top: `${100 - t * 92}%` }}>
            <span className="absolute -top-2.5 left-0 bg-surface-0 pr-2 text-[0.65rem] text-fg-faint tabular-nums">{money(max * t)}</span>
          </div>
        ))}
        <div className="absolute inset-x-0 bottom-0 border-t border-line-strong" />
        <div className="absolute inset-y-0 right-2 left-16">
          <svg viewBox="0 0 1000 100" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible" aria-hidden>
            <defs>
              <linearGradient id="area" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0" stopColor="#ed145b" stopOpacity="0.22" />
                <stop offset="1" stopColor="#ed145b" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path d={`${line} L${x(days.length - 1) * 10},100 L${x(0) * 10},100 Z`} fill="url(#area)" />
            <path d={line} fill="none" stroke="#ed145b" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          </svg>
          {/* Pontos em HTML para não deformarem com a escala do SVG; anel na cor do fundo. */}
          {days.map((d, i) =>
            i === h || i === best || i === days.length - 1 ? (
              <span
                key={d.key}
                className={cx("pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent ring-2 ring-surface-0", i === h && "size-3")}
                style={{ left: `${x(i)}%`, top: `${y(d.total_cents)}%` }}
              />
            ) : null,
          )}
          {hover === null && (
            <span className="pointer-events-none absolute -translate-x-1/2 -translate-y-[160%] text-[0.65rem] text-fg-muted tabular-nums" style={{ left: `${x(best)}%`, top: `${y(max)}%` }}>
              {money(max)}
            </span>
          )}
          {hover !== null && (
            <>
              <span className="pointer-events-none absolute inset-y-0 w-px bg-line-strong" style={{ left: `${x(hover)}%` }} />
              <div
                className={cx(
                  "pointer-events-none absolute top-0 z-10 w-max border border-line-strong bg-surface-2 px-3 py-2 text-xs shadow-[0_16px_32px_-8px_rgb(0_0_0/0.8)]",
                  x(hover) > 70 ? "-translate-x-[calc(100%+10px)]" : "translate-x-2.5",
                )}
                style={{ left: `${x(hover)}%` }}
              >
                <p className="text-fg-faint">{shortDate(days[hover].key)}</p>
                <p className="font-display text-sm tabular-nums">{money(days[hover].total_cents)}</p>
                <p className="text-fg-faint">{days[hover].count} contas</p>
              </div>
            </>
          )}
          {/* Faixas de toque maiores que a linha: cada dia ocupa a sua coluna inteira. */}
          <div className="absolute inset-0 flex" onMouseLeave={() => setHover(null)}>
            {days.map((d, i) => (
              <div key={d.key} className="h-full flex-1" onMouseEnter={() => setHover(i)} onClick={() => setHover(i)} />
            ))}
          </div>
        </div>
      </div>
      <div className="relative mt-2 ml-16 mr-2 h-4">
        {days.map((d, i) =>
          days.length <= 12 || i % Math.ceil(days.length / 8) === 0 || i === days.length - 1 ? (
            <span key={d.key} className="absolute -translate-x-1/2 text-[0.6rem] whitespace-nowrap text-fg-faint tabular-nums" style={{ left: `${x(i)}%` }}>
              {shortDate(d.key)}
            </span>
          ) : null,
        )}
      </div>
    </div>
  );
}

/** Rótulo do eixo do tempo: "14h" ou "30/10". */
export const bucketLabel = (b: string, hourly: boolean) => (hourly ? `${Number(b)}h` : shortDate(b));

const seriesColor = (s: Series, i: number) => (s.key.startsWith("Outros") ? OTHER : SLICE_COLORS[i % SLICE_COLORS.length]);

/** Várias linhas no mesmo eixo: 2px, cruz + dica com todas as séries, legenda com total e % (identidade nunca só por cor). */
export function SeriesLine({ series, buckets, hourly }: { series: Series[]; buckets: string[]; hourly: boolean }) {
  const [hover, setHover] = useState<number | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  if (!series.length || !buckets.length) return <p className="text-sm text-fg-faint">Sem dados no período.</p>;
  const max = Math.max(...series.flatMap((s) => s.values), 1);
  const total = series.reduce((sum, s) => sum + s.total_cents, 0) || 1;
  const x = (i: number) => (buckets.length === 1 ? 50 : (i / (buckets.length - 1)) * 100);
  const y = (v: number) => 100 - (v / max) * 92;
  const path = (s: Series) => s.values.map((v, i) => `${i ? "L" : "M"}${x(i) * 10},${y(v)}`).join(" ");
  const every = Math.ceil(buckets.length / 8);

  return (
    <div className="border border-line bg-surface-0/60 p-5 pt-8">
      <div className="relative h-56">
        {[1, 0.5].map((t) => (
          <div key={t} className="absolute inset-x-0 border-t border-line/70" style={{ top: `${100 - t * 92}%` }}>
            <span className="absolute -top-2.5 left-0 bg-surface-0 pr-2 text-[0.65rem] text-fg-faint tabular-nums">{money(max * t)}</span>
          </div>
        ))}
        <div className="absolute inset-x-0 bottom-0 border-t border-line-strong" />
        <div className="absolute inset-y-0 right-2 left-16">
          <svg viewBox="0 0 1000 100" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible" aria-hidden>
            {series.map((s, i) => (
              <path key={s.key} d={path(s)} fill="none" stroke={seriesColor(s, i)} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" opacity={focus === null || focus === s.key ? 1 : 0.2} className="transition-opacity duration-200" />
            ))}
          </svg>
          {/* Um dia só: sem linha para desenhar, ficam os pontos. Com a cruz, o ponto de cada série. */}
          {(hover !== null || buckets.length === 1) &&
            series.map((s, i) => {
              const at = hover ?? 0;
              return <span key={s.key} className="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-surface-0" style={{ left: `${x(at)}%`, top: `${y(s.values[at])}%`, background: seriesColor(s, i) }} />;
            })}
          {hover !== null && (
            <>
              <span className="pointer-events-none absolute inset-y-0 w-px bg-line-strong" style={{ left: `${x(hover)}%` }} />
              <div className={cx("pointer-events-none absolute top-0 z-10 w-max min-w-40 border border-line-strong bg-surface-2 px-3 py-2 text-xs shadow-[0_16px_32px_-8px_rgb(0_0_0/0.8)]", x(hover) > 60 ? "-translate-x-[calc(100%+10px)]" : "translate-x-2.5")} style={{ left: `${x(hover)}%` }}>
                <p className="mb-1 text-fg-faint">{bucketLabel(buckets[hover], hourly)}</p>
                {series.map((s, i) => (
                  <p key={s.key} className="flex items-center gap-2">
                    <span className="size-2 shrink-0 rounded-[2px]" style={{ background: seriesColor(s, i) }} />
                    <span className="max-w-40 flex-1 truncate text-fg-muted">{s.key}</span>
                    <span className="ml-3 font-display tabular-nums">{money(s.values[hover])}</span>
                  </p>
                ))}
              </div>
            </>
          )}
          <div className="absolute inset-0 flex" onMouseLeave={() => setHover(null)}>
            {buckets.map((b, i) => (
              <div key={b} className="h-full flex-1" onMouseEnter={() => setHover(i)} onClick={() => setHover(i)} />
            ))}
          </div>
        </div>
      </div>
      <div className="relative mt-2 mr-2 ml-16 h-4">
        {buckets.map((b, i) =>
          buckets.length <= 12 || i % every === 0 || i === buckets.length - 1 ? (
            <span key={b} className="absolute -translate-x-1/2 text-[0.6rem] whitespace-nowrap text-fg-faint tabular-nums" style={{ left: `${x(i)}%` }}>
              {bucketLabel(b, hourly)}
            </span>
          ) : null,
        )}
      </div>
      {series.length > 1 && (
        <ul className="mt-4 grid gap-x-6 border-t border-line pt-3 sm:grid-cols-2">
          {series.map((s, i) => (
            <li key={s.key} onMouseEnter={() => setFocus(s.key)} onMouseLeave={() => setFocus(null)} className={cx("flex items-center gap-3 px-2 py-1.5 text-sm transition-colors", focus === s.key && "bg-surface-1")}>
              <span className="size-2.5 shrink-0 rounded-[2px]" style={{ background: seriesColor(s, i) }} />
              <span className="min-w-0 flex-1 truncate">{s.key}</span>
              <span className="shrink-0 tabular-nums">{money(s.total_cents)}</span>
              <span className="w-9 shrink-0 text-right text-xs text-fg-faint tabular-nums">{Math.round((s.total_cents / total) * 100)}%</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A mesma informação do gráfico de linhas, em tabela. */
export function SeriesTable({ series, buckets, hourly, first = "Dia" }: { series: Series[]; buckets: string[]; hourly: boolean; first?: string }) {
  if (!series.length || !buckets.length) return <p className="text-sm text-fg-faint">Sem dados no período.</p>;
  return (
    <div className="overflow-x-auto border border-line">
      <table className="w-full text-sm">
        <thead>
          <tr className="label border-b border-line text-right text-[0.56rem] text-fg-faint">
            <th className="px-4 py-3 text-left font-normal">{hourly ? "Hora" : first}</th>
            {series.map((s) => (
              <th key={s.key} className="max-w-40 truncate px-4 py-3 font-normal">
                {s.key}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {buckets.map((b, i) => (
            <tr key={b} className="text-right tabular-nums hover:bg-surface-1">
              <td className="px-4 py-2.5 text-left">{bucketLabel(b, hourly)}</td>
              {series.map((s) => (
                <td key={s.key} className="px-4 py-2.5">
                  {s.values[i] ? money(s.values[i]) : <span className="text-fg-faint">—</span>}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t border-line-strong text-right font-medium tabular-nums">
            <td className="px-4 py-3 text-left">Total</td>
            {series.map((s) => (
              <td key={s.key} className="px-4 py-3">
                {money(s.total_cents)}
              </td>
            ))}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

export function DayTable({ days }: { days: Bucket[] }) {
  const total = days.reduce((s, d) => s + d.total_cents, 0);
  const orders = days.reduce((s, d) => s + d.count, 0);
  return (
    <div className="overflow-x-auto border border-line">
      <table className="w-full text-sm">
        <thead>
          <tr className="label border-b border-line text-left text-[0.56rem] text-fg-faint">
            <th className="px-4 py-3 font-normal">Dia</th>
            <th className="px-4 py-3 text-right font-normal">Contas</th>
            <th className="px-4 py-3 text-right font-normal">Ticket médio</th>
            <th className="px-4 py-3 text-right font-normal">Faturamento</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {days.map((d) => (
            <tr key={d.key} className="hover:bg-surface-1">
              <td className="px-4 py-2.5 tabular-nums">{shortDate(d.key)}</td>
              <td className="px-4 py-2.5 text-right tabular-nums">{d.count}</td>
              <td className="px-4 py-2.5 text-right text-fg-muted tabular-nums">{money(d.count ? Math.round(d.total_cents / d.count) : 0)}</td>
              <td className="px-4 py-2.5 text-right tabular-nums">{money(d.total_cents)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t border-line-strong font-medium">
            <td className="px-4 py-3">Total</td>
            <td className="px-4 py-3 text-right tabular-nums">{orders}</td>
            <td className="px-4 py-3 text-right text-fg-muted tabular-nums">{money(orders ? Math.round(total / orders) : 0)}</td>
            <td className="px-4 py-3 text-right tabular-nums">{money(total)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

/** Até 5 fatias coloridas; o resto soma em "Outros". */
function slices(rows: Bucket[]) {
  const sorted = [...rows].sort((a, b) => b.total_cents - a.total_cents);
  const top = sorted.slice(0, 5).map((r, i) => ({ ...r, color: SLICE_COLORS[i] }));
  const rest = sorted.slice(5);
  if (rest.length) top.push({ key: `Outros (${rest.length})`, total_cents: rest.reduce((s, r) => s + r.total_cents, 0), count: rest.reduce((s, r) => s + r.count, 0), color: OTHER });
  return top;
}

/** Rosca de participação: fatias com 2px de respiro, total no centro, legenda com valor e %. */
export function Donut({ rows, detail }: { rows: Bucket[]; detail: (b: Bucket) => string }) {
  const [hover, setHover] = useState<number | null>(null);
  if (rows.length === 0) return <p className="text-sm text-fg-faint">Sem dados.</p>;
  const parts = slices(rows);
  const total = parts.reduce((s, p) => s + p.total_cents, 0) || 1;
  const r = 80;
  const C = 2 * Math.PI * r;
  const gap = parts.length > 1 ? 2.5 : 0;
  let offset = 0;
  const focus = hover !== null ? parts[hover] : null;

  return (
    <div className="flex flex-col items-center gap-6 sm:flex-row sm:items-center">
      <div className="relative size-48 shrink-0">
        <svg viewBox="0 0 200 200" className="size-full -rotate-90" onMouseLeave={() => setHover(null)}>
          <circle cx="100" cy="100" r={r} fill="none" stroke="var(--color-surface-3, #22252a)" strokeWidth="22" opacity="0.4" />
          {parts.map((p, i) => {
            const len = (p.total_cents / total) * C;
            const seg = (
              <circle
                key={p.key}
                cx="100"
                cy="100"
                r={r}
                fill="none"
                stroke={p.color}
                strokeWidth={hover === i ? 26 : 22}
                strokeDasharray={`${Math.max(0.5, len - gap)} ${C}`}
                strokeDashoffset={-offset}
                opacity={hover === null || hover === i ? 1 : 0.35}
                className="cursor-pointer transition-[opacity,stroke-width] duration-300"
                onMouseEnter={() => setHover(i)}
                onClick={() => setHover(i)}
              >
                <title>{`${p.key}: ${money(p.total_cents)} (${Math.round((p.total_cents / total) * 100)}%)`}</title>
              </circle>
            );
            offset += len;
            return seg;
          })}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-10 text-center">
          <p className="label max-w-full truncate text-[0.55rem] text-fg-faint">{focus ? focus.key : "Total"}</p>
          <p className="mt-1 font-display text-[0.85rem] whitespace-nowrap tabular-nums">{money(focus ? focus.total_cents : total)}</p>
          {focus && <p className="text-xs text-fg-faint tabular-nums">{Math.round((focus.total_cents / total) * 100)}%</p>}
        </div>
      </div>
      <ul className="w-full min-w-0 flex-1 space-y-1">
        {parts.map((p, i) => (
          <li
            key={p.key}
            onMouseEnter={() => setHover(i)}
            onMouseLeave={() => setHover(null)}
            className={cx("flex items-center gap-3 px-2 py-1.5 text-sm transition-colors", hover === i && "bg-surface-1")}
          >
            <span className="size-2.5 shrink-0 rounded-[2px]" style={{ background: p.color }} />
            <span className="min-w-0 flex-1 truncate">{p.key}</span>
            <span className="shrink-0 text-xs text-fg-faint">{detail(p)}</span>
            <span className="w-24 shrink-0 text-right tabular-nums">{money(p.total_cents)}</span>
            <span className="w-10 shrink-0 text-right text-xs text-fg-faint tabular-nums">{Math.round((p.total_cents / total) * 100)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function RankTable({ rows, detail, unit }: { rows: Bucket[]; detail: (b: Bucket) => string; unit: string }) {
  if (rows.length === 0) return <p className="text-sm text-fg-faint">Sem dados.</p>;
  const total = rows.reduce((s, r) => s + r.total_cents, 0) || 1;
  return (
    <div className="overflow-x-auto border border-line">
      <table className="w-full text-sm">
        <thead>
          <tr className="label border-b border-line text-left text-[0.56rem] text-fg-faint">
            <th className="w-10 px-4 py-3 font-normal">#</th>
            <th className="w-full px-2 py-3 font-normal">Nome</th>
            <th className="px-4 py-3 text-right font-normal">{unit}</th>
            <th className="px-4 py-3 text-right font-normal">Valor</th>
            <th className="px-4 py-3 text-right font-normal">%</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.flatMap((r, i) => [
            <tr key={r.key} className="hover:bg-surface-1">
              <td className="px-4 py-2.5 font-display text-fg-faint tabular-nums">{String(i + 1).padStart(2, "0")}</td>
              <td className="max-w-0 truncate px-2 py-2.5" title={r.key}>{r.key}</td>
              <td className="px-4 py-2.5 text-right whitespace-nowrap text-fg-muted tabular-nums">{detail(r)}</td>
              <td className="px-4 py-2.5 text-right whitespace-nowrap tabular-nums">{money(r.total_cents)}</td>
              <td className="px-4 py-2.5 text-right text-fg-faint tabular-nums">{Math.round((r.total_cents / total) * 100)}%</td>
            </tr>,
            // Complementos aparecem logo abaixo do produto, recuados.
            ...(r.parts ?? []).map((v) => (
              <tr key={`${r.key}/${v.key}`} className="text-fg-muted">
                <td />
                <td className="max-w-0 truncate px-2 py-1.5 pl-5 text-xs">↳ {v.key}</td>
                <td className="px-4 py-1.5 text-right text-xs tabular-nums">{v.count} un.</td>
                <td className="px-4 py-1.5 text-right text-xs tabular-nums">{money(v.total_cents)}</td>
                <td />
              </tr>
            )),
          ])}
        </tbody>
      </table>
    </div>
  );
}
