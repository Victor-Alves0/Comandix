import { AlignCenter, AlignLeft, AlignRight, ArrowLeft, Bold, Calendar, Check, Contrast, GripHorizontal, Hash, ListOrdered, MapPin, Minus, MoveVertical, Settings, SquareStack, Type, Underline, User, X, Equal } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { TicketBlock } from "../lib/api";
import { Button, Sheet, cx } from "./ui";

const CARDS: { type: string; label: string; icon: ReactNode; once?: boolean }[] = [
  { type: "area", label: "Área", icon: <MapPin size={18} strokeWidth={1.5} />, once: true },
  { type: "mesa", label: "Mesa", icon: <SquareStack size={18} strokeWidth={1.5} />, once: true },
  { type: "data", label: "Data e hora", icon: <Calendar size={18} strokeWidth={1.5} />, once: true },
  { type: "garcom", label: "Garçom", icon: <User size={18} strokeWidth={1.5} />, once: true },
  { type: "sequencia", label: "Sequência", icon: <Hash size={18} strokeWidth={1.5} />, once: true },
  { type: "itens", label: "Itens", icon: <ListOrdered size={18} strokeWidth={1.5} />, once: true },
  { type: "texto", label: "Texto", icon: <Type size={18} strokeWidth={1.5} /> },
  { type: "linha", label: "Linha", icon: <Minus size={18} strokeWidth={1.5} /> },
  { type: "dupla", label: "Linha dupla", icon: <Equal size={18} strokeWidth={1.5} /> },
  { type: "espaco", label: "Espaço", icon: <MoveVertical size={18} strokeWidth={1.5} /> },
];
const LABEL = Object.fromEntries(CARDS.map((c) => [c.type, c.label]));
const PLAIN = ["linha", "dupla", "espaco"]; // sem configurações
const SIZES = ["P", "M", "G", "GG"];

const block = (type: string, b: Partial<TicketBlock> = {}): TicketBlock => ({ type, size: 0, bold: false, align: 0, invert: false, ...b });
const fresh = (type: string) => block(type, type === "mesa" ? { size: 3, bold: true, align: 1 } : type === "itens" ? { size: 1 } : {});
const alignOf = (b: TicketBlock) => b.align ?? (b.center ? 1 : 0);

/** Ponto de partida: igual ao Destaque. */
export const DEFAULT_TICKET: TicketBlock[] = [
  block("area", { bold: true, invert: true }),
  block("mesa", { size: 3, bold: true, align: 1 }),
  block("data", { size: 1, bold: true, align: 1 }),
  block("garcom", { align: 1 }),
  block("sequencia", { align: 1 }),
  block("dupla"),
  block("itens", { size: 1 }),
];

const SAMPLE: Record<string, string> = { area: "COZINHA", mesa: "MESA 07", data: "01/11/2026 13:40", garcom: "Ana", sequencia: "Sequência #12" };
const FONT_A = ["text-[0.72rem]", "text-[0.88rem]", "text-[1.1rem]", "text-[1.6rem]"];
const FONT_B = ["text-[0.58rem]", "text-[0.72rem]", "text-[0.9rem]", "text-[1.3rem]"];
const ALIGN = ["text-left", "text-center", "text-right"];

function BlockView({ b }: { b: TicketBlock }) {
  const font = (b.font ? FONT_B : FONT_A)[b.size];
  const mark = cx(font, b.bold && "font-bold", b.underline && "underline");
  if (b.type === "linha") return <p className="my-1 border-t border-dashed border-black/60" />;
  if (b.type === "dupla") return <p className="my-1 border-t-[3px] border-double border-black/70" />;
  if (b.type === "espaco") return <p className="h-3" />;
  if (b.type === "itens")
    return (
      <div>
        {[
          ["2 HAMBÚRGUER DA CASA", "", "OBS: SEM CEBOLA"],
          ["1 SUCO", "> MORANGO", ""],
        ].map(([item, opt, obs]) => (
          <div key={item} className="border-b border-dashed border-black/40 py-0.5">
            <p className={mark}>{item}</p>
            {opt && <p className={cx("pl-2", b.size > 0 && "text-[0.78rem]")}>{opt}</p>}
            {obs && <p className={cx("pl-2 font-bold", b.size > 0 && "text-[0.78rem]")}>{obs}</p>}
          </div>
        ))}
      </div>
    );
  return <p className={cx(mark, ALIGN[alignOf(b)], b.invert && "bg-black px-1 text-white", "break-words")}>{b.type === "texto" ? b.text || "Texto" : SAMPLE[b.type]}</p>;
}

const PAPER = (paper: 58 | 80) => cx("bg-[#f4f1ea] px-3 py-3 font-mono text-[0.72rem] leading-tight text-black shadow-[0_10px_30px_-10px_rgb(0_0_0/0.8)]", paper === 58 ? "w-56" : "w-80 max-w-full");

/** Como o cupom vai sair: papel térmico, preto no branco. */
export function TicketPreview({ blocks, paper }: { blocks: TicketBlock[]; paper: 58 | 80 }) {
  return (
    <div className={cx("mx-auto self-start", PAPER(paper))} aria-label="Prévia do cupom">
      {blocks.map((b, i) => (
        <BlockView key={i} b={b} />
      ))}
    </div>
  );
}

type Row = TicketBlock & { key: number };
type Drag = { card?: string; row?: number; x: number; y: number; active: boolean; at: number | null };
let nextRow = 1;

/** Editor do cupom: cartões à esquerda, folha à direita. Arrastar no mouse ou no dedo. */
export function TicketEditor({ value, paper, onChange, onClose }: { value: TicketBlock[]; paper: 58 | 80; onChange: (b: TicketBlock[]) => void; onClose: () => void }) {
  const [rows, setRows] = useState<Row[]>(() => value.map((b) => ({ ...b, align: alignOf(b), key: nextRow++ })));
  const [selected, setSelected] = useState<number | null>(null);
  const [settings, setSettings] = useState(false);
  const [drag, setDrag] = useState<Drag | null>(null);
  const sheet = useRef<HTMLDivElement>(null);

  useEffect(() => {
    onChange(rows.map(({ key: _key, ...b }) => b));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows]);

  /** Onde a peça cairia na folha; fora dela, em lugar nenhum. */
  function dropIndex(x: number, y: number, moving?: number): number | null {
    const el = sheet.current;
    if (!el) return null;
    const box = el.getBoundingClientRect();
    if (x < box.left - 32 || x > box.right + 32 || y < box.top - 32 || y > box.bottom + 32) return null;
    const parts = [...el.querySelectorAll<HTMLElement>("[data-row]")].filter((c) => c.dataset.row !== String(moving));
    const at = parts.findIndex((c) => {
      const r = c.getBoundingClientRect();
      return y < r.top + r.height / 2;
    });
    return at < 0 ? parts.length : at;
  }

  function start(e: React.PointerEvent, from: { card?: string; row?: number }) {
    e.preventDefault();
    const x0 = e.clientX;
    const y0 = e.clientY;
    let last: Drag = { ...from, x: x0, y: y0, active: false, at: null };
    const move = (ev: PointerEvent) => {
      const active = last.active || Math.hypot(ev.clientX - x0, ev.clientY - y0) > 5;
      if (!active) return;
      const scroller = sheet.current?.parentElement;
      if (scroller) {
        const r = scroller.getBoundingClientRect();
        if (ev.clientY < r.top + 36) scroller.scrollBy(0, -10);
        else if (ev.clientY > r.bottom - 36) scroller.scrollBy(0, 10);
      }
      last = { ...last, x: ev.clientX, y: ev.clientY, active: true, at: dropIndex(ev.clientX, ev.clientY, from.row) };
      setDrag(last);
    };
    const finish = (ev: Event) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      setDrag(null);
      if (ev.type === "pointercancel") return;
      if (!last.active) {
        if (from.card) place(from.card, null); // toque simples: entra no fim
        else if (from.row !== undefined) setSelected(from.row);
        return;
      }
      if (last.at === null) return;
      if (from.card) place(from.card, last.at);
      else if (from.row !== undefined) {
        const key = from.row;
        const at = last.at;
        setRows((rs) => {
          const row = rs.find((r) => r.key === key);
          if (!row) return rs;
          const next = rs.filter((r) => r.key !== key);
          next.splice(at, 0, row);
          return next;
        });
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  }

  function place(type: string, at: number | null) {
    const key = nextRow++;
    setRows((rs) => {
      const next = [...rs];
      next.splice(at ?? next.length, 0, { ...fresh(type), key });
      return next;
    });
    setSelected(key);
  }

  const edit = (patch: Partial<TicketBlock>) => setRows((rs) => rs.map((r) => (r.key === selected ? { ...r, ...patch } : r)));
  function remove(key: number) {
    setRows((rs) => rs.filter((r) => r.key !== key));
    setSelected(null);
    setSettings(false);
  }

  const current = rows.find((r) => r.key === selected);
  const used = rows.map((r) => r.type);
  const moving = drag?.active ? drag.row : undefined;
  const dropAt = drag?.active ? drag.at : null;
  const line = <div className="-mx-1 my-0.5 h-0.5 bg-accent" aria-hidden />;
  let index = -1;
  const pick = (on: boolean) => cx("flex h-10 items-center justify-center border text-sm transition-colors", on ? "border-accent bg-accent/15 text-accent" : "border-line text-fg-muted hover:border-line-strong");

  return (
    <Sheet
      open
      huge
      tall
      full
      fill
      onClose={onClose}
      kicker="Estilo do cupom"
      title="Personalizado"
      footer={
        <Button size="lg" className="w-full" onClick={onClose}>
          Concluir
        </Button>
      }
    >
      <div className="flex min-h-0 flex-1 flex-col gap-4 sm:grid sm:grid-cols-[17rem_minmax(0,1fr)] sm:gap-6">
        <aside className="min-h-0 overflow-y-auto max-sm:max-h-[38%]">
          {settings && current && !PLAIN.includes(current.type) ? (
            <div className="space-y-5">
              <button type="button" onClick={() => setSettings(false)} className="label flex items-center gap-2 text-[0.6rem] text-fg-faint hover:text-fg">
                <ArrowLeft size={13} /> {LABEL[current.type]}
              </button>
              {current.type === "texto" && (
                <label className="block">
                  <span className="label mb-2 block text-[0.56rem] text-fg-faint">Texto</span>
                  <input autoFocus value={current.text ?? ""} maxLength={60} onChange={(e) => edit({ text: e.target.value })} placeholder="Escreva o texto" className="h-10 w-full border border-line bg-surface-2 px-3 text-sm outline-none placeholder:text-fg-faint focus:border-accent" />
                </label>
              )}
              <div>
                <p className="label mb-2 text-[0.56rem] text-fg-faint">Fonte</p>
                <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Fonte">
                  {["Normal", "Pequena"].map((f, i) => (
                    <button key={f} type="button" role="radio" aria-checked={(current.font ?? 0) === i} onClick={() => edit({ font: i })} className={pick((current.font ?? 0) === i)}>
                      {f}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <p className="label mb-2 text-[0.56rem] text-fg-faint">Tamanho</p>
                <div className="grid grid-cols-4 gap-1.5" role="radiogroup" aria-label="Tamanho">
                  {SIZES.map((s, i) => (
                    <button key={s} type="button" role="radio" aria-checked={current.size === i} onClick={() => edit({ size: i })} className={pick(current.size === i)}>
                      {s}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <p className="label mb-2 text-[0.56rem] text-fg-faint">Formatação</p>
                <div className="grid grid-cols-3 gap-1.5">
                  <button type="button" aria-label="Negrito" aria-pressed={current.bold} onClick={() => edit({ bold: !current.bold })} className={pick(current.bold)}>
                    <Bold size={15} />
                  </button>
                  <button type="button" aria-label="Sublinhado" aria-pressed={!!current.underline} onClick={() => edit({ underline: !current.underline })} className={pick(!!current.underline)}>
                    <Underline size={15} />
                  </button>
                  {current.type !== "itens" && (
                    <button type="button" aria-label="Faixa preta" aria-pressed={current.invert} onClick={() => edit({ invert: !current.invert })} className={pick(current.invert)}>
                      <Contrast size={15} />
                    </button>
                  )}
                </div>
              </div>
              {current.type !== "itens" && (
                <div>
                  <p className="label mb-2 text-[0.56rem] text-fg-faint">Alinhamento</p>
                  <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="Alinhamento">
                    {[
                      ["Esquerda", <AlignLeft key="l" size={15} />],
                      ["Centro", <AlignCenter key="c" size={15} />],
                      ["Direita", <AlignRight key="r" size={15} />],
                    ].map(([name, icon], i) => (
                      <button key={String(name)} type="button" role="radio" aria-label={String(name)} aria-checked={alignOf(current) === i} onClick={() => edit({ align: i })} className={pick(alignOf(current) === i)}>
                        {icon}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-2">
              {CARDS.map((c) => {
                const off = !!c.once && used.includes(c.type);
                return (
                  <button
                    key={c.type}
                    type="button"
                    disabled={off}
                    onPointerDown={(e) => start(e, { card: c.type })}
                    onClick={(e) => e.detail === 0 && place(c.type, null)}
                    className={cx("relative flex h-20 touch-none flex-col items-center justify-center gap-2 border text-xs transition-colors select-none", off ? "border-line text-fg-faint opacity-40" : "cursor-grab border-line-strong bg-surface-2 text-fg-muted hover:border-accent hover:text-fg active:cursor-grabbing")}
                  >
                    {c.icon}
                    {c.label}
                    {off && <Check size={12} className="absolute top-1.5 right-1.5" />}
                  </button>
                );
              })}
            </div>
          )}
        </aside>

        <div className="min-h-0 flex-1 overflow-y-auto bg-surface-0/70 p-4 sm:p-6" onPointerDown={(e) => e.target === e.currentTarget && (setSelected(null), setSettings(false))}>
          <div ref={sheet} className={cx("mx-auto min-h-40", PAPER(paper), dropAt !== null && "outline-2 outline-offset-4 outline-accent/50")} aria-label="Folha do cupom">
            {rows.map((r) => {
              const isMoving = moving === r.key;
              if (!isMoving) index++;
              const on = selected === r.key;
              return (
                <div key={r.key}>
                  {!isMoving && dropAt === index && line}
                  <div
                    data-row={r.key}
                    role="button"
                    tabIndex={0}
                    aria-label={LABEL[r.type]}
                    aria-pressed={on}
                    onKeyDown={(e) => e.key === "Enter" && setSelected(r.key)}
                    onPointerDown={(e) => start(e, { row: r.key })}
                    className={cx("relative cursor-grab touch-none outline-1 outline-offset-1 select-none active:cursor-grabbing", on ? "outline-accent" : "outline-transparent hover:outline-accent/40", isMoving && "opacity-30")}
                  >
                    <BlockView b={r} />
                    {on && (
                      <div className="absolute -top-7 right-0 z-10 flex sm:top-0 sm:right-auto sm:left-full sm:ml-4" onPointerDown={(e) => e.stopPropagation()}>
                        {!PLAIN.includes(r.type) && (
                          <button type="button" aria-label={`Configurar ${LABEL[r.type]}`} onClick={() => setSettings(true)} className="flex size-7 items-center justify-center bg-accent text-white hover:bg-accent-hover">
                            <Settings size={14} />
                          </button>
                        )}
                        {r.type !== "itens" && (
                          <button type="button" aria-label={`Remover ${LABEL[r.type]}`} onClick={() => remove(r.key)} className="flex size-7 items-center justify-center bg-black text-white hover:text-accent">
                            <X size={14} />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
            {dropAt !== null && dropAt === index + 1 && line}
          </div>
        </div>
      </div>
      {drag?.active && (
        <div className="pointer-events-none fixed z-[95] flex items-center gap-2 border border-accent bg-surface-2 px-3 py-2 text-xs shadow-xl" style={{ left: drag.x + 10, top: drag.y + 10 }}>
          <GripHorizontal size={13} className="text-accent" /> {LABEL[drag.card ?? rows.find((r) => r.key === drag.row)?.type ?? ""]}
        </div>
      )}
    </Sheet>
  );
}
