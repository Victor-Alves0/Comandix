import {
  AlignCenter,
  AlignEndVertical,
  AlignLeft,
  AlignRight,
  AlignStartVertical,
  AlignCenterVertical,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Bold,
  Calendar,
  Check as CheckIcon,
  Columns2,
  Contrast,
  Copy,
  Equal,
  Eye,
  GripVertical,
  Hash,
  ListOrdered,
  MapPin,
  Minus,
  MoveVertical,
  PencilRuler,
  Plus,
  Redo2,
  SquareStack,
  Trash2,
  Type,
  Underline,
  Undo2,
  User,
} from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { TicketBlock, TicketDesign } from "../lib/api";
import {
  MAX_COLS,
  MAX_PX,
  MIN_PX,
  PAPER_DOTS,
  SAMPLE_ITEMS,
  SIZE_PRESETS,
  STRUCTURES,
  canRemoveBlock,
  canRemoveRow,
  duplicateRow,
  findBlock,
  fresh,
  insertBlock,
  itemText,
  mm,
  moveBlock,
  moveRow,
  newId,
  removeBlock,
  removeCol,
  resizeCols,
  restructure,
  sampleText,
  splitCol,
  toDesign,
  withIds,
  type EBlock,
  type ECol,
  type ERow,
  type Target,
} from "../lib/design";
import { fontVar, useFonts } from "../lib/fonts";
import { Combobox } from "./Combobox";
import { DesignImage } from "./DesignImage";
import { Button, Sheet, cx } from "./ui";

// Editor do cupom no jeito do Elementor: a folha é feita de linhas; cada linha se divide em colunas
// (estruturas prontas ou "dividir coluna"), a divisa entre colunas se arrasta para mudar a largura,
// e os blocos se arrastam para qualquer coluna, ou para entre duas linhas (vira uma linha nova).

const CARDS: { type: string; label: string; icon: ReactNode }[] = [
  { type: "area", label: "Área", icon: <MapPin size={18} strokeWidth={1.5} /> },
  { type: "mesa", label: "Mesa", icon: <SquareStack size={18} strokeWidth={1.5} /> },
  { type: "data", label: "Data e hora", icon: <Calendar size={18} strokeWidth={1.5} /> },
  { type: "garcom", label: "Garçom", icon: <User size={18} strokeWidth={1.5} /> },
  { type: "sequencia", label: "Sequência", icon: <Hash size={18} strokeWidth={1.5} /> },
  { type: "itens", label: "Itens", icon: <ListOrdered size={18} strokeWidth={1.5} /> },
  { type: "texto", label: "Texto", icon: <Type size={18} strokeWidth={1.5} /> },
  { type: "linha", label: "Linha", icon: <Minus size={18} strokeWidth={1.5} /> },
  { type: "dupla", label: "Linha dupla", icon: <Equal size={18} strokeWidth={1.5} /> },
  { type: "espaco", label: "Espaço", icon: <MoveVertical size={18} strokeWidth={1.5} /> },
];
const LABEL = Object.fromEntries(CARDS.map((c) => [c.type, c.label]));
const PLAIN = ["linha", "dupla"]; // sem letra para configurar
const TEXTUAL = ["area", "mesa", "data", "garcom", "sequencia", "texto"];
const DEFAULT_LABEL: Record<string, string> = { mesa: "MESA", sequencia: "Sequência #" };
const LABEL_HINT: Record<string, string> = { area: "Ex.: Setor", mesa: "Ex.: MESA, Comanda", data: "Ex.: Pedido às", garcom: "Ex.: Garçom:", sequencia: "Ex.: Sequência #, Nº" };
const VALIGN = ["justify-start", "justify-center", "justify-end"];
const INPUT = "h-10 w-full border border-line bg-surface-2 px-3 text-sm outline-none placeholder:text-fg-faint focus:border-accent";

type Sel = { kind: "row" | "col" | "block"; id: string } | null;
type Drag = { card?: string; block?: string; row?: string; x: number; y: number; active: boolean; target: Target | null };
type Resize = { row: string; i: number; label: string };

// ---- Como cada bloco aparece na folha (o servidor desenha igual; a prévia exata confirma) ----

function textStyle(b: TicketBlock, s: number, overrides: Partial<TicketBlock> = {}): CSSProperties {
  const x = { ...b, ...overrides };
  const px = x.px ?? 24;
  const pad = x.invert ? Math.max(6, px / 4) : 0;
  return {
    fontFamily: fontVar(x.family),
    fontSize: px * s,
    fontWeight: x.bold ? 700 : 400,
    lineHeight: 1.18,
    textDecoration: x.underline ? "underline" : undefined,
    textUnderlineOffset: x.underline ? px * s * 0.12 : undefined,
    textAlign: (["left", "center", "right"] as const)[x.align ?? 0],
    background: x.invert ? "#000" : undefined,
    color: x.invert ? "#fff" : undefined,
    padding: x.invert ? `${(pad / 2) * s}px ${pad * s}px` : undefined,
    overflowWrap: "anywhere",
  };
}

function Dashed({ s }: { s: number }) {
  return <div style={{ height: 14 * s, paddingTop: 6 * s }}><div style={{ borderTop: `${Math.max(1, 2 * s)}px dashed #000` }} /></div>;
}

export function BlockArt({ b, s }: { b: TicketBlock; s: number }) {
  const px = b.px ?? 24;
  if (b.type === "linha") return <Dashed s={s} />;
  if (b.type === "dupla")
    return (
      <div style={{ height: 18 * s, paddingTop: 5 * s }}>
        <div style={{ borderTop: `${Math.max(1, 2 * s)}px solid #000`, marginBottom: 4 * s }} />
        <div style={{ borderTop: `${Math.max(1, 2 * s)}px solid #000` }} />
      </div>
    );
  if (b.type === "espaco") return <div style={{ height: px * s }} className="bg-[repeating-linear-gradient(45deg,transparent_0_4px,rgb(0_0_0/0.06)_4px_8px)]" />;
  if (b.type === "itens") {
    const small = Math.max(MIN_PX, Math.min(px, Math.max(20, Math.round((px * 3) / 4))));
    const indent = Math.max(12, small / 2) * s;
    const up = (t: string) => (b.lower ? t : t.toUpperCase());
    const detail = (bold: boolean): CSSProperties => ({ ...textStyle(b, s, { px: small, bold, align: 0, underline: false, invert: false }), paddingLeft: indent });
    return (
      <div style={{ display: "flex", flexDirection: "column", rowGap: 2 * s }}>
        {SAMPLE_ITEMS.map((it) => (
          <div key={it.name} style={{ display: "flex", flexDirection: "column", rowGap: 2 * s }}>
            <p style={textStyle(b, s)}>{itemText(b, it.qty, it.name)}</p>
            {b.desc && <p style={detail(false)}>{it.desc}</p>}
            {!b.no_options && it.opt && <p style={detail(false)}>{"> " + up(it.opt)}</p>}
            {!b.no_notes && it.obs && <p style={detail(true)}>{`${b.notes_label ?? "OBS:"} ${up(it.obs)}`.trim()}</p>}
            {!b.no_sep && <Dashed s={s} />}
          </div>
        ))}
      </div>
    );
  }
  // Texto ainda sem escrever: aparece apagado, porque no papel sai em branco.
  if (b.type === "texto" && !b.text)
    return (
      <p style={{ ...textStyle(b, s), opacity: 0.3 }} title="Escreva o texto no painel: vazio, não sai nada no papel">
        {sampleText(b)}
      </p>
    );
  return <p style={textStyle(b, s)}>{sampleText(b)}</p>;
}

/** Desenho da estrutura (as colunas em miniatura), para os botões. */
function StructureIcon({ widths, on }: { widths: number[]; on?: boolean }) {
  return (
    <span className="flex h-6 w-full gap-0.5">
      {widths.map((w, i) => (
        <span key={i} style={{ flexGrow: w }} className={cx("basis-0", on ? "bg-accent" : "bg-fg-faint/50")} />
      ))}
    </span>
  );
}

/** Folha somente leitura do cupom desenhado (no formulário, ao lado dos estilos). */
export function DesignPreview({ design, paper }: { design: TicketDesign; paper: 58 | 80 }) {
  useFonts();
  const width = paper === 58 ? 224 : 320;
  const s = width / PAPER_DOTS[paper];
  return (
    <div className="mx-auto self-start bg-[#f4f1ea] p-2 text-black shadow-[0_10px_30px_-10px_rgb(0_0_0/0.8)]" aria-label="Prévia do cupom">
      <div style={{ width, display: "flex", flexDirection: "column" }}>
        {design.rows.map((r, i) => (
          <div key={i} style={{ display: "grid", gridTemplateColumns: r.cols.map((c) => `${c.width}fr`).join(" "), columnGap: r.gap * s }}>
            {r.cols.map((c, j) => (
              <div key={j} className={cx("flex min-w-0 flex-col", VALIGN[c.valign])} style={{ rowGap: 4 * s }}>
                {c.blocks.map((b, k) => (
                  <BlockArt key={k} b={b} s={s} />
                ))}
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

// ---- Controles do painel ----

function Choice({ label, value, options, onChange }: { label: string; value: number; options: ReactNode[]; onChange: (i: number) => void }) {
  return (
    <div>
      <p className="label mb-2 text-[0.56rem] text-fg-faint">{label}</p>
      <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }} role="radiogroup" aria-label={label}>
        {options.map((o, i) => (
          <button key={i} type="button" role="radio" aria-checked={value === i} aria-label={typeof o === "string" ? o : undefined} onClick={() => onChange(i)} className={pick(value === i)}>
            {o}
          </button>
        ))}
      </div>
    </div>
  );
}

const pick = (on: boolean) => cx("flex min-h-10 items-center justify-center border px-1 text-center text-xs transition-colors", on ? "border-accent bg-accent/15 text-accent" : "border-line text-fg-muted hover:border-line-strong");

function Check2({ on, onChange, title, hint }: { on: boolean; onChange: (on: boolean) => void; title: string; hint?: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)} className={cx("flex w-full items-start gap-3 border px-3 py-2.5 text-left transition-colors", on ? "border-accent bg-accent/10" : "border-line hover:border-line-strong")}>
      <span className={cx("mt-0.5 grid size-4 shrink-0 place-items-center border", on ? "border-accent bg-accent text-white" : "border-line-strong")}>{on && <CheckIcon size={11} strokeWidth={3} />}</span>
      <span className="min-w-0 flex-1">
        <span className="text-sm">{title}</span>
        {hint && <span className="mt-0.5 block text-xs text-fg-faint">{hint}</span>}
      </span>
    </button>
  );
}

function Range({ label, value, min, max, step = 1, unit, onChange, presets }: { label: string; value: number; min: number; max: number; step?: number; unit: (v: number) => string; onChange: (v: number) => void; presets?: { label: string; value: number }[] }) {
  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between">
        <p className="label text-[0.56rem] text-fg-faint">{label}</p>
        <span className="text-xs text-fg-muted">{unit(value)}</span>
      </div>
      {presets && (
        <div className="mb-2 grid gap-1.5" style={{ gridTemplateColumns: `repeat(${presets.length}, minmax(0, 1fr))` }} role="radiogroup" aria-label={`${label}: prontos`}>
          {presets.map((p) => (
            <button key={p.label} type="button" role="radio" aria-checked={value === p.value} onClick={() => onChange(p.value)} className={pick(value === p.value)}>
              {p.label}
            </button>
          ))}
        </div>
      )}
      <div className="flex items-center gap-2">
        <input type="range" aria-label={label} min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="min-w-0 flex-1 accent-[var(--color-accent)]" />
        <NumberBox label={`${label} (número)`} value={value} min={min} max={max} onChange={onChange} />
      </div>
    </div>
  );
}

/** Número que se digita à vontade: vale assim que fica dentro dos limites; ao sair do campo, é corrigido. */
function NumberBox({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (v: number) => void }) {
  const [text, setText] = useState(String(value));
  const [focused, setFocused] = useState(false);
  const shown = focused ? text : String(value);
  return (
    <input
      type="number"
      inputMode="numeric"
      aria-label={label}
      min={min}
      max={max}
      value={shown}
      onFocus={() => {
        setFocused(true);
        setText(String(value));
      }}
      onChange={(e) => {
        setText(e.target.value);
        const v = Math.round(Number(e.target.value));
        if (e.target.value !== "" && v >= min && v <= max) onChange(v);
      }}
      onBlur={() => {
        setFocused(false);
        const v = Math.round(Number(text));
        if (Number.isFinite(v) && text !== "") onChange(Math.min(max, Math.max(min, v)));
      }}
      className="h-9 w-16 border border-line bg-surface-2 px-2 text-sm outline-none focus:border-accent"
    />
  );
}

function PanelButton({ onClick, icon, children, danger, disabled }: { onClick: () => void; icon: ReactNode; children: ReactNode; danger?: boolean; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className={cx("flex h-10 items-center gap-2 border border-line px-3 text-sm transition-colors hover:border-line-strong disabled:opacity-40", danger && "text-accent")}>
      {icon}
      {children}
    </button>
  );
}

// ---- Editor ----

export function DesignEditor({ value, paper, onChange, onClose }: { value: TicketDesign; paper: 58 | 80; onChange: (d: TicketDesign) => void; onClose: () => void }) {
  const fonts = useFonts();
  const [rows, setRows] = useState<ERow[]>(() => withIds(value));
  const [past, setPast] = useState<ERow[][]>([]);
  const [future, setFuture] = useState<ERow[][]>([]);
  const [sel, setSel] = useState<Sel>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [resize, setResize] = useState<Resize | null>(null);
  const [view, setView] = useState<"editar" | "exata">("editar");
  const [scale, setScale] = useState(paper === 58 ? 0.6 : 0.56);
  const sheet = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const touched = useRef(false);
  const W = PAPER_DOTS[paper];

  // Só avisa o formulário quando alguém mexe: abrir e fechar o editor não converte o cupom antigo.
  useEffect(() => {
    if (touched.current) onChange(toDesign(rows));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows]);

  // A folha cabe na área: a largura do papel (576 ou 384 pontos) vira pixels da tela.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const fit = () => setScale(Math.min(1, Math.max(0.35, (el.clientWidth - 64) / W)));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [W]);

  const commit = useCallback((change: (rs: ERow[]) => ERow[]) => {
    setRows((rs) => {
      const next = change(rs);
      if (next === rs) return rs;
      touched.current = true;
      setPast((p) => [...p.slice(-49), rs]);
      setFuture([]);
      return next;
    });
  }, []);
  function undo() {
    const prev = past.at(-1);
    if (!prev) return;
    touched.current = true;
    setFuture((f) => [rows, ...f]);
    setPast((p) => p.slice(0, -1));
    setRows(prev);
  }
  function redo() {
    const next = future[0];
    if (!next) return;
    touched.current = true;
    setPast((p) => [...p, rows]);
    setFuture((f) => f.slice(1));
    setRows(next);
  }

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.closest?.("input, textarea, [contenteditable]");
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !typing) {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y" && !typing) {
        e.preventDefault();
        redo();
      } else if ((e.key === "Delete" || e.key === "Backspace") && !typing && sel) {
        e.preventDefault();
        removeSelected();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  // ---- Seleção ----

  const blockAt = sel?.kind === "block" ? findBlock(rows, sel.id) : null;
  const rowOf = (id: string) => rows.find((r) => r.id === id || r.cols.some((c) => c.id === id || c.blocks.some((b) => b.id === id)));
  const selRow = sel ? rowOf(sel.id) : undefined;
  const selCol: ECol | undefined = sel?.kind === "col" ? selRow?.cols.find((c) => c.id === sel.id) : blockAt ? rows[blockAt.row].cols[blockAt.col] : undefined;
  const current = blockAt?.block;

  function removeSelected() {
    if (!sel) return;
    if (sel.kind === "block" && current && canRemoveBlock(rows, current)) commit((rs) => removeBlock(rs, sel.id));
    else if (sel.kind === "col" && selRow && selRow.cols.length > 1) commit((rs) => rs.map((r) => (r.id === selRow.id ? removeCol(r, sel.id) : r)));
    else if (sel.kind === "row" && canRemoveRow(rows, sel.id)) commit((rs) => rs.filter((r) => r.id !== sel.id));
    else return;
    setSel(null);
  }

  const editBlock = (patch: Partial<TicketBlock>) => {
    if (sel?.kind !== "block") return;
    commit((rs) => rs.map((r) => ({ ...r, cols: r.cols.map((c) => ({ ...c, blocks: c.blocks.map((b) => (b.id === sel.id ? { ...b, ...patch } : b)) })) })));
  };
  const editRow = (id: string, change: (r: ERow) => ERow) => commit((rs) => rs.map((r) => (r.id === id ? change(r) : r)));
  const editCol = (id: string, patch: Partial<ECol>) => commit((rs) => rs.map((r) => ({ ...r, cols: r.cols.map((c) => (c.id === id ? { ...c, ...patch } : c)) })));

  /** Toque num cartão: entra no fim da coluna escolhida, ou numa linha nova no fim do cupom. */
  function add(type: string, target?: Target | null) {
    const b: EBlock = { ...fresh(type), id: newId("b") };
    const where: Target = target ?? (selCol ? { kind: "col", colId: selCol.id, index: selCol.blocks.length } : { kind: "row", index: rows.length });
    commit((rs) => insertBlock(rs, where, b));
    setSel({ kind: "block", id: b.id });
  }
  function addRow(widths: number[], at = rows.length) {
    const row: ERow = { id: newId("r"), gap: 8, cols: widths.map((w) => ({ id: newId("c"), width: w, valign: 0, blocks: [] })) };
    commit((rs) => [...rs.slice(0, at), row, ...rs.slice(at)]);
    setSel({ kind: widths.length === 1 ? "col" : "row", id: widths.length === 1 ? row.cols[0].id : row.id });
  }

  // ---- Arrastar ----

  /** Onde um bloco cairia: perto da divisa entre linhas, numa linha nova; dentro de uma coluna, nela. */
  function blockTarget(x: number, y: number, moving?: string): Target | null {
    const el = sheet.current;
    if (!el) return null;
    const box = el.getBoundingClientRect();
    if (x < box.left - 40 || x > box.right + 40 || y < box.top - 40 || y > box.bottom + 40) return null;
    for (const slot of el.querySelectorAll<HTMLElement>("[data-slot]")) {
      const r = slot.getBoundingClientRect();
      if (y >= r.top && y <= r.bottom) return { kind: "row", index: Number(slot.dataset.slot) };
    }
    const cols = [...el.querySelectorAll<HTMLElement>("[data-col]")];
    const inRow = cols.filter((c) => {
      const r = c.getBoundingClientRect();
      return y >= r.top && y <= r.bottom;
    });
    if (!inRow.length) {
      const rowsEls = [...el.querySelectorAll<HTMLElement>("[data-row]")];
      const at = rowsEls.findIndex((r) => y < r.getBoundingClientRect().top + r.getBoundingClientRect().height / 2);
      return { kind: "row", index: at < 0 ? rowsEls.length : at };
    }
    const dist = (c: HTMLElement) => {
      const r = c.getBoundingClientRect();
      return x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
    };
    const colEl = inRow.reduce((a, b) => (dist(b) < dist(a) ? b : a));
    const items = [...colEl.querySelectorAll<HTMLElement>(":scope > [data-block]")].filter((b) => b.dataset.block !== moving);
    const at = items.findIndex((b) => y < b.getBoundingClientRect().top + b.getBoundingClientRect().height / 2);
    return { kind: "col", colId: colEl.dataset.col!, index: at < 0 ? items.length : at };
  }

  function rowTarget(y: number, moving: string): Target | null {
    const el = sheet.current;
    if (!el) return null;
    const rowsEls = [...el.querySelectorAll<HTMLElement>("[data-row]")].filter((r) => r.dataset.row !== moving);
    const at = rowsEls.findIndex((r) => y < r.getBoundingClientRect().top + r.getBoundingClientRect().height / 2);
    return { kind: "row", index: at < 0 ? rowsEls.length : at };
  }

  function start(e: React.PointerEvent, from: { card?: string; block?: string; row?: string }) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const x0 = e.clientX;
    const y0 = e.clientY;
    let last: Drag = { ...from, x: x0, y: y0, active: false, target: null };
    const move = (ev: PointerEvent) => {
      const active = last.active || Math.hypot(ev.clientX - x0, ev.clientY - y0) > 5;
      if (!active) return;
      const sc = scroller.current;
      if (sc) {
        const r = sc.getBoundingClientRect();
        if (ev.clientY < r.top + 40) sc.scrollBy(0, -12);
        else if (ev.clientY > r.bottom - 40) sc.scrollBy(0, 12);
      }
      const target = from.row ? rowTarget(ev.clientY, from.row) : blockTarget(ev.clientX, ev.clientY, from.block);
      last = { ...last, x: ev.clientX, y: ev.clientY, active: true, target };
      setDrag(last);
    };
    const finish = (ev: Event) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      setDrag(null);
      if (ev.type === "pointercancel") return;
      if (!last.active) {
        if (from.card) add(from.card);
        else if (from.block) setSel({ kind: "block", id: from.block });
        else if (from.row) setSel({ kind: "row", id: from.row });
        return;
      }
      const t = last.target;
      if (!t) return;
      if (from.card) add(from.card, t);
      else if (from.block) {
        commit((rs) => moveBlock(rs, from.block!, t));
        setSel({ kind: "block", id: from.block });
      } else if (from.row && t.kind === "row") commit((rs) => moveRow(rs, from.row!, t.index));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  }

  /** Arrastar a divisa entre a coluna i e a i+1. */
  function startResize(e: React.PointerEvent, row: ERow, i: number, rowEl: HTMLElement | null) {
    e.preventDefault();
    e.stopPropagation();
    if (!rowEl) return;
    const free = rowEl.getBoundingClientRect().width - row.gap * scale * (row.cols.length - 1);
    const x0 = e.clientX;
    const startW = row.cols.map((c) => c.width);
    let changed = false;
    const label = (ws: number[]) => `${ws[i]}% | ${ws[i + 1]}%`;
    setResize({ row: row.id, i, label: label(startW) });
    const move = (ev: PointerEvent) => {
      const ws = resizeCols(startW, i, startW[i] + ((ev.clientX - x0) / free) * 100);
      setResize({ row: row.id, i, label: label(ws) });
      changed = true;
      setRows((rs) => rs.map((r) => (r.id === row.id ? { ...r, cols: r.cols.map((c, k) => ({ ...c, width: ws[k] })) } : r)));
    };
    const finish = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      setResize(null);
      if (changed) {
        // O desfazer volta para as larguras de antes do arraste inteiro, não para cada passo dele.
        touched.current = true;
        setPast((p) => [...p.slice(-49), rows]);
        setFuture([]);
        setRows((rs) => [...rs]); // avisa o formulário com as larguras finais
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  }

  function nudge(row: ERow, i: number, delta: number) {
    const ws = resizeCols(
      row.cols.map((c) => c.width),
      i,
      row.cols[i].width + delta,
    );
    editRow(row.id, (r) => ({ ...r, cols: r.cols.map((c, k) => ({ ...c, width: ws[k] })) }));
  }

  // ---- Folha ----

  const s = scale;
  const dragging = drag?.active ? drag : null;
  const tgt = dragging?.target ?? null;
  const rowRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const marker = (label?: string) => (
    <div className="pointer-events-none relative z-20 -my-px h-0.5 bg-accent" aria-hidden>
      {label && <span className="absolute -top-2.5 left-1/2 -translate-x-1/2 bg-accent px-1.5 text-[0.6rem] leading-5 text-white">{label}</span>}
    </div>
  );
  const rowSlotActive = (index: number) => tgt?.kind === "row" && tgt.index === index;
  let rowIndex = 0; // linhas contadas sem a que está sendo arrastada (é assim que o destino é medido)

  function colView(r: ERow, c: ECol, ci: number) {
    const on = sel?.kind === "col" && sel.id === c.id;
    const inside = selCol?.id === c.id;
    let k = 0;
    const parts: ReactNode[] = [];
    for (const b of c.blocks) {
      const moving = dragging?.block === b.id;
      if (!moving && tgt?.kind === "col" && tgt.colId === c.id && tgt.index === k) parts.push(<div key={`m${b.id}`}>{marker()}</div>);
      if (!moving) k++;
      const bOn = sel?.kind === "block" && sel.id === b.id;
      parts.push(
        <div
          key={b.id}
          data-block={b.id}
          role="button"
          tabIndex={0}
          aria-label={LABEL[b.type]}
          aria-pressed={bOn}
          onKeyDown={(e) => e.key === "Enter" && setSel({ kind: "block", id: b.id })}
          onPointerDown={(e) => start(e, { block: b.id })}
          className={cx("relative cursor-grab touch-none outline-1 outline-offset-1 select-none active:cursor-grabbing", bOn ? "outline-accent outline-2" : "outline-transparent hover:outline-accent/50", moving && "opacity-30")}
        >
          <BlockArt b={b} s={s} />
          {bOn && (
            <div className="absolute top-0 right-0 z-30 flex" onPointerDown={(e) => e.stopPropagation()}>
              <button type="button" aria-label={`Duplicar ${LABEL[b.type]}`} title="Duplicar" onClick={() => {
                const copy: EBlock = { ...b, id: newId("b") };
                const at = findBlock(rows, b.id)!;
                commit((rs) => insertBlock(rs, { kind: "col", colId: c.id, index: at.index + 1 }, copy));
                setSel({ kind: "block", id: copy.id });
              }} className="flex size-6 items-center justify-center bg-accent text-white hover:bg-accent-hover">
                <Copy size={12} />
              </button>
              {canRemoveBlock(rows, b) && (
                <button type="button" aria-label={`Remover ${LABEL[b.type]}`} title="Remover" onClick={() => {
                  commit((rs) => removeBlock(rs, b.id));
                  setSel(null);
                }} className="flex size-6 items-center justify-center bg-black text-white hover:text-accent">
                  <Trash2 size={12} />
                </button>
              )}
            </div>
          )}
        </div>,
      );
    }
    if (tgt?.kind === "col" && tgt.colId === c.id && tgt.index === k) parts.push(<div key="mfim">{marker()}</div>);
    const empty = c.blocks.every((b) => dragging?.block === b.id);
    return (
      <div
        key={c.id}
        data-col={c.id}
        aria-label={`Coluna ${ci + 1}`}
        onPointerDown={(e) => {
          if (e.target === e.currentTarget || (e.target as HTMLElement).dataset.empty) {
            e.stopPropagation();
            setSel({ kind: "col", id: c.id });
          }
        }}
        className={cx(
          "relative flex min-h-8 min-w-0 flex-col outline-1 -outline-offset-1",
          VALIGN[c.valign],
          on ? "outline-2 outline-accent" : inside ? "outline-dashed outline-accent/60" : r.cols.length > 1 || empty ? "outline-dashed outline-black/15" : "outline-transparent",
        )}
        style={{ rowGap: 4 * s }}
      >
        {parts}
        {empty && (
          <span data-empty="1" className="pointer-events-auto flex min-h-8 flex-1 items-center justify-center text-[0.65rem] text-black/35 select-none">
            <Plus size={12} data-empty="1" /> arraste um bloco
          </span>
        )}
        {(on || inside) && (
          <div className="absolute bottom-0 left-0 z-30 flex" onPointerDown={(e) => e.stopPropagation()}>
            <span className="flex h-5 items-center bg-accent/90 px-1.5 text-[0.58rem] text-white">Coluna {ci + 1} · {c.width}%</span>
            {r.cols.length < MAX_COLS && (
              <button type="button" aria-label="Dividir coluna" title="Dividir coluna" onClick={() => editRow(r.id, (x) => splitCol(x, c.id))} className="flex size-5 items-center justify-center bg-accent text-white hover:bg-accent-hover">
                <Columns2 size={11} />
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  function rowView(r: ERow) {
    const moving = dragging?.row === r.id;
    const index = moving ? -1 : rowIndex++;
    const on = sel?.kind === "row" && sel.id === r.id;
    const inside = selRow?.id === r.id;
    const n = r.cols.length;
    const free = W - r.gap * (n - 1);
    let cum = 0;
    return (
      <div key={r.id} className="relative">
        {/* Perto da divisa entre linhas, o bloco solto vira uma linha nova. */}
        {!moving && <div data-slot={index} className="absolute inset-x-0 -top-1 z-10 h-2" aria-hidden />}
        {!moving && rowSlotActive(index) && <div className="absolute inset-x-0 top-0 z-20">{marker(dragging?.row ? undefined : "Nova linha")}</div>}
        <div
          ref={(el) => {
            rowRefs.current[r.id] = el;
          }}
          data-row={r.id}
          className={cx("group/row relative outline-1 outline-offset-2", on ? "outline-2 outline-accent" : inside ? "outline-dashed outline-accent/40" : "outline-transparent hover:outline-dashed hover:outline-black/20", moving && "opacity-30")}
          style={{ display: "grid", gridTemplateColumns: r.cols.map((c) => `${c.width}fr`).join(" "), columnGap: r.gap * s }}
        >
          {r.cols.map((c, ci) => colView(r, c, ci))}
          {/* Divisas entre colunas: arrastar muda a largura das duas vizinhas. */}
          {r.cols.slice(0, -1).map((c, i) => {
            cum += c.width;
            const left = ((free * cum) / 100 + r.gap * i + r.gap / 2) * s;
            const active = resize?.row === r.id && resize.i === i;
            return (
              <div
                key={`d${c.id}`}
                role="separator"
                aria-orientation="vertical"
                aria-label={`Largura das colunas ${i + 1} e ${i + 2}`}
                aria-valuenow={c.width}
                aria-valuemin={10}
                aria-valuemax={c.width + r.cols[i + 1].width - 10}
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                    e.preventDefault();
                    nudge(r, i, (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 5 : 1));
                  }
                }}
                onPointerDown={(e) => startResize(e, r, i, rowRefs.current[r.id])}
                className="group/div absolute inset-y-0 z-20 w-3 -translate-x-1/2 cursor-col-resize touch-none outline-none"
                style={{ left }}
              >
                <span className={cx("absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 transition-colors", active ? "bg-accent" : "bg-transparent group-hover/div:bg-accent/70 group-focus-visible/div:bg-accent")} />
                {active && <span className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 bg-accent px-1.5 py-0.5 text-[0.6rem] whitespace-nowrap text-white">{resize.label}</span>}
              </div>
            );
          })}
          {/* Alça da linha: arrastar move a linha inteira; o nome seleciona. */}
          <div className={cx("absolute top-0 -left-7 z-30 flex flex-col", on || inside ? "opacity-100" : "opacity-0 group-hover/row:opacity-100 focus-within:opacity-100")}>
            <button type="button" aria-label="Arrastar linha" title="Arrastar linha" onPointerDown={(e) => start(e, { row: r.id })} className="flex h-7 w-6 cursor-grab touch-none items-center justify-center bg-accent text-white active:cursor-grabbing">
              <GripVertical size={13} />
            </button>
            <button type="button" aria-label="Configurar linha" title="Linha: estrutura e espaço" onClick={() => setSel({ kind: "row", id: r.id })} className="flex h-6 w-6 items-center justify-center bg-surface-2 text-fg hover:text-accent">
              <PencilRuler size={12} />
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ---- Painel ----

  function blockPanel(b: EBlock) {
    const textual = TEXTUAL.includes(b.type);
    const family = fonts.find((f) => f.id === (b.family ?? "roboto"));
    return (
      <div className="space-y-5">
        {b.type === "texto" && (
          <label className="block">
            <span className="label mb-2 block text-[0.56rem] text-fg-faint">Texto</span>
            <input autoFocus value={b.text ?? ""} maxLength={60} onChange={(e) => editBlock({ text: e.target.value })} placeholder="Escreva o texto" className={INPUT} />
          </label>
        )}
        {textual && b.type !== "texto" && (
          <label className="block">
            <span className="label mb-2 block text-[0.56rem] text-fg-faint">Texto antes</span>
            <input value={b.label ?? DEFAULT_LABEL[b.type] ?? ""} maxLength={30} onChange={(e) => editBlock({ label: e.target.value })} placeholder={LABEL_HINT[b.type]} className={INPUT} />
            <span className="mt-1.5 block text-xs text-fg-faint">Vazio mostra só o dado: {sampleText({ ...b, label: "" })}</span>
          </label>
        )}
        {b.type === "mesa" && <Choice label="Número" value={b.show ?? 0} options={["07", "7"]} onChange={(show) => editBlock({ show })} />}
        {b.type === "data" && <Choice label="Mostrar" value={b.show ?? 0} options={["Data e hora", "Só hora", "Só data"]} onChange={(show) => editBlock({ show })} />}
        {b.type === "itens" && (
          <>
            <Choice label="Quantidade" value={b.qty ?? 0} options={["2 NOME", "2x NOME", "NOME x2"]} onChange={(qty) => editBlock({ qty })} />
            <div className="space-y-2">
              <p className="label text-[0.56rem] text-fg-faint">Mostrar</p>
              <Check2 on={!b.lower} onChange={(on) => editBlock({ lower: !on })} title="Em maiúsculas" />
              <Check2 on={!!b.desc} onChange={(desc) => editBlock({ desc })} title="Descrição do produto" hint="A que está no cadastro, ex.: 180g, queijo e salada." />
              <Check2 on={!b.no_options} onChange={(on) => editBlock({ no_options: !on })} title="Complementos" />
              <Check2 on={!b.no_notes} onChange={(on) => editBlock({ no_notes: !on })} title="Observação" />
              <Check2 on={!b.no_sep} onChange={(on) => editBlock({ no_sep: !on })} title="Linha entre os itens" />
            </div>
            {!b.no_notes && (
              <label className="block">
                <span className="label mb-2 block text-[0.56rem] text-fg-faint">Texto antes da observação</span>
                <input value={b.notes_label ?? "OBS:"} maxLength={30} onChange={(e) => editBlock({ notes_label: e.target.value })} placeholder="Ex.: OBS:, Atenção:" className={INPUT} />
              </label>
            )}
          </>
        )}
        {b.type === "espaco" && <Range label="Altura do espaço" value={b.px ?? 24} min={MIN_PX} max={200} step={2} unit={(v) => `${mm(v)} mm`} onChange={(px) => editBlock({ px })} />}
        {(textual || b.type === "itens") && (
          <>
            <div>
              <p className="label mb-2 text-[0.56rem] text-fg-faint">Fonte</p>
              <Combobox
                label="Fonte"
                placeholder="Busque: Oswald, condensada, manuscrita…"
                value={b.family ?? "roboto"}
                onChange={(family) => editBlock({ family })}
                options={fonts.map((f) => ({ value: f.id, label: f.name, detail: [f.kind, f.note].filter(Boolean).join(" · "), style: { fontFamily: fontVar(f.id), fontSize: "1rem" } }))}
              />
              {family && !family.has_bold && b.bold && <p className="mt-1.5 text-xs text-fg-faint">Essa fonte não tem negrito próprio: o Comandix engrossa a letra.</p>}
            </div>
            <Range label="Tamanho da letra" value={b.px ?? 24} min={MIN_PX} max={MAX_PX} step={2} unit={(v) => `${v} pontos · ${mm(v)} mm`} presets={SIZE_PRESETS.map((p) => ({ label: p.label, value: p.px }))} onChange={(px) => editBlock({ px })} />
            <div>
              <p className="label mb-2 text-[0.56rem] text-fg-faint">Formatação</p>
              <div className="grid grid-cols-3 gap-1.5">
                <button type="button" aria-label="Negrito" aria-pressed={b.bold} onClick={() => editBlock({ bold: !b.bold })} className={pick(b.bold)}>
                  <Bold size={15} />
                </button>
                <button type="button" aria-label="Sublinhado" aria-pressed={!!b.underline} onClick={() => editBlock({ underline: !b.underline })} className={pick(!!b.underline)}>
                  <Underline size={15} />
                </button>
                {b.type !== "itens" && (
                  <button type="button" aria-label="Faixa preta" aria-pressed={b.invert} onClick={() => editBlock({ invert: !b.invert })} className={pick(b.invert)}>
                    <Contrast size={15} />
                  </button>
                )}
              </div>
            </div>
            {b.type !== "itens" && (
              <Choice
                label="Alinhamento"
                value={b.align ?? 0}
                options={[<AlignLeft key="l" size={15} aria-label="Esquerda" />, <AlignCenter key="c" size={15} aria-label="Centro" />, <AlignRight key="r" size={15} aria-label="Direita" />]}
                onChange={(align) => editBlock({ align })}
              />
            )}
          </>
        )}
        {PLAIN.includes(b.type) && <p className="text-xs text-fg-faint">A linha ocupa a largura da coluna em que está.</p>}
        <div className="flex flex-wrap gap-2">
          {canRemoveBlock(rows, b) && (
            <PanelButton danger icon={<Trash2 size={14} />} onClick={removeSelected}>
              Remover bloco
            </PanelButton>
          )}
        </div>
      </div>
    );
  }

  function colPanel(r: ERow, c: ECol) {
    const i = r.cols.findIndex((x) => x.id === c.id);
    return (
      <div className="space-y-5">
        {r.cols.length > 1 && (
          <Range
            label="Largura da coluna"
            value={c.width}
            min={10}
            max={i < r.cols.length - 1 ? c.width + r.cols[i + 1].width - 10 : c.width + r.cols[i - 1].width - 10}
            unit={(v) => `${v}%`}
            onChange={(w) => {
              // A vizinha da direita cede (ou a da esquerda, na última coluna).
              const ws = r.cols.map((x) => x.width);
              const next = i < ws.length - 1 ? resizeCols(ws, i, w) : resizeCols(ws, i - 1, ws[i - 1] - (w - ws[i]));
              editRow(r.id, (x) => ({ ...x, cols: x.cols.map((y, k) => ({ ...y, width: next[k] })) }));
            }}
          />
        )}
        <Choice
          label="Alinhamento vertical"
          value={c.valign}
          options={[<AlignStartVertical key="t" size={15} aria-label="Em cima" />, <AlignCenterVertical key="m" size={15} aria-label="No meio" />, <AlignEndVertical key="b" size={15} aria-label="Embaixo" />]}
          onChange={(valign) => editCol(c.id, { valign })}
        />
        <p className="-mt-3 text-xs text-fg-faint">Vale quando a coluna é mais baixa que a vizinha (ex.: a hora ao lado da mesa grande).</p>
        <div>
          <p className="label mb-2 text-[0.56rem] text-fg-faint">Adicionar nesta coluna</p>
          <div className="grid grid-cols-3 gap-1.5">
            {CARDS.map((k) => (
              <button key={k.type} type="button" aria-label={`Adicionar ${k.label} nesta coluna`} onClick={() => add(k.type)} className="flex h-14 flex-col items-center justify-center gap-1 border border-line text-[0.65rem] text-fg-muted hover:border-accent hover:text-fg">
                {k.icon}
                {k.label}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <PanelButton icon={<Columns2 size={14} />} disabled={r.cols.length >= MAX_COLS} onClick={() => editRow(r.id, (x) => splitCol(x, c.id))}>
            Dividir coluna
          </PanelButton>
          {r.cols.length > 1 && (
            <PanelButton danger icon={<Trash2 size={14} />} onClick={removeSelected}>
              Apagar coluna
            </PanelButton>
          )}
        </div>
        {r.cols.length > 1 && <p className="text-xs text-fg-faint">Ao apagar, os blocos da coluna passam para a vizinha.</p>}
      </div>
    );
  }

  function rowPanel(r: ERow) {
    const i = rows.findIndex((x) => x.id === r.id);
    const widths = r.cols.map((c) => c.width);
    return (
      <div className="space-y-5">
        <div>
          <p className="label mb-2 text-[0.56rem] text-fg-faint">Estrutura</p>
          <div className="grid grid-cols-4 gap-1.5" role="radiogroup" aria-label="Estrutura da linha">
            {STRUCTURES.map((ws) => {
              const on = ws.length === widths.length && ws.every((w, k) => Math.abs(w - widths[k]) <= 1);
              return (
                <button key={ws.join("-")} type="button" role="radio" aria-checked={on} aria-label={ws.map((w) => `${w}%`).join(" + ")} title={ws.map((w) => `${w}%`).join(" + ")} onClick={() => editRow(r.id, (x) => restructure(x, ws))} className={cx("border p-1.5", on ? "border-accent" : "border-line hover:border-line-strong")}>
                  <StructureIcon widths={ws} on={on} />
                </button>
              );
            })}
          </div>
          <p className="mt-1.5 text-xs text-fg-faint">Nenhum bloco se perde: os das colunas que sobram vão para a última.</p>
        </div>
        {r.cols.length > 1 && <Range label="Espaço entre as colunas" value={r.gap} min={0} max={48} step={2} unit={(v) => `${mm(v)} mm`} onChange={(gap) => editRow(r.id, (x) => ({ ...x, gap }))} />}
        <div className="flex flex-wrap gap-2">
          <PanelButton icon={<ArrowUp size={14} />} disabled={i === 0} onClick={() => commit((rs) => moveRow(rs, r.id, i - 1))}>
            Subir
          </PanelButton>
          <PanelButton icon={<ArrowDown size={14} />} disabled={i === rows.length - 1} onClick={() => commit((rs) => moveRow(rs, r.id, i + 1))}>
            Descer
          </PanelButton>
          <PanelButton icon={<Copy size={14} />} onClick={() => commit((rs) => duplicateRow(rs, r.id))}>
            Duplicar
          </PanelButton>
          <PanelButton icon={<Plus size={14} />} onClick={() => addRow([100], i + 1)}>
            Linha abaixo
          </PanelButton>
          {canRemoveRow(rows, r.id) && (
            <PanelButton danger icon={<Trash2 size={14} />} onClick={removeSelected}>
              Apagar linha
            </PanelButton>
          )}
        </div>
      </div>
    );
  }

  const crumbs: { label: string; sel: Sel }[] = [];
  if (selRow) crumbs.push({ label: `Linha ${rows.indexOf(selRow) + 1}`, sel: { kind: "row", id: selRow.id } });
  if (selRow && selCol && selRow.cols.length > 1) crumbs.push({ label: `Coluna ${selRow.cols.indexOf(selCol) + 1}`, sel: { kind: "col", id: selCol.id } });
  if (current) crumbs.push({ label: LABEL[current.type], sel: { kind: "block", id: current.id } });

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
      <div className="flex min-h-0 flex-1 flex-col gap-4 sm:grid sm:grid-cols-[18rem_minmax(0,1fr)] sm:gap-6">
        <aside className="min-h-0 overflow-y-auto max-sm:max-h-[40%]" aria-label="Painel do cupom">
          {sel ? (
            <div className="space-y-5">
              <nav className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[0.62rem]" aria-label="Onde está">
                <button type="button" onClick={() => setSel(null)} className="label flex items-center gap-1.5 text-fg-faint hover:text-fg">
                  <ArrowLeft size={13} /> Blocos
                </button>
                {crumbs.map((c, i) => (
                  <span key={i} className="flex items-center gap-1.5">
                    <span className="text-fg-faint">›</span>
                    <button type="button" onClick={() => setSel(c.sel)} aria-current={i === crumbs.length - 1} className={cx("label", i === crumbs.length - 1 ? "text-accent" : "text-fg-muted hover:text-fg")}>
                      {c.label}
                    </button>
                  </span>
                ))}
              </nav>
              {current ? blockPanel(current) : sel.kind === "col" && selRow && selCol ? colPanel(selRow, selCol) : selRow ? rowPanel(selRow) : null}
            </div>
          ) : (
            <div className="space-y-6">
              <div>
                <p className="label mb-2 text-[0.56rem] text-fg-faint">Blocos · arraste para a folha</p>
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-2">
                  {CARDS.map((c) => (
                    <button
                      key={c.type}
                      type="button"
                      onPointerDown={(e) => start(e, { card: c.type })}
                      onClick={(e) => e.detail === 0 && add(c.type)}
                      className="relative flex h-18 cursor-grab touch-none flex-col items-center justify-center gap-1.5 border border-line-strong bg-surface-2 text-xs text-fg-muted transition-colors select-none hover:border-accent hover:text-fg active:cursor-grabbing"
                    >
                      {c.icon}
                      {c.label}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <p className="label mb-2 text-[0.56rem] text-fg-faint">Nova linha</p>
                <div className="grid grid-cols-4 gap-1.5">
                  {STRUCTURES.map((ws) => (
                    <button key={ws.join("-")} type="button" aria-label={`Nova linha ${ws.map((w) => `${w}%`).join(" + ")}`} title={ws.map((w) => `${w}%`).join(" + ")} onClick={() => addRow(ws)} className="border border-line p-1.5 hover:border-accent">
                      <StructureIcon widths={ws} />
                    </button>
                  ))}
                </div>
              </div>
              <ul className="space-y-1.5 text-xs text-fg-faint">
                <li>Solte um bloco perto da divisa entre duas linhas para criar uma linha nova.</li>
                <li>Arraste a borda entre duas colunas para mudar a largura.</li>
                <li>Toque num bloco para escolher fonte, tamanho e alinhamento.</li>
              </ul>
            </div>
          )}
        </aside>

        <div className="flex min-h-0 flex-1 flex-col gap-3">
          <div className="flex items-center gap-2">
            <div className="flex border border-line" role="radiogroup" aria-label="Modo da folha">
              <button type="button" role="radio" aria-checked={view === "editar"} onClick={() => setView("editar")} className={cx("flex h-9 items-center gap-1.5 px-3 text-xs", view === "editar" ? "bg-accent/15 text-accent" : "text-fg-muted")}>
                <PencilRuler size={13} /> Editar
              </button>
              <button type="button" role="radio" aria-checked={view === "exata"} onClick={() => setView("exata")} className={cx("flex h-9 items-center gap-1.5 px-3 text-xs", view === "exata" ? "bg-accent/15 text-accent" : "text-fg-muted")}>
                <Eye size={13} /> Como sai no papel
              </button>
            </div>
            <span className="flex-1" />
            <button type="button" aria-label="Desfazer" title="Desfazer (Ctrl+Z)" disabled={!past.length} onClick={undo} className="flex size-9 items-center justify-center border border-line text-fg-muted hover:text-fg disabled:opacity-35">
              <Undo2 size={15} />
            </button>
            <button type="button" aria-label="Refazer" title="Refazer (Ctrl+Shift+Z)" disabled={!future.length} onClick={redo} className="flex size-9 items-center justify-center border border-line text-fg-muted hover:text-fg disabled:opacity-35">
              <Redo2 size={15} />
            </button>
          </div>
          <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto bg-surface-0/70 py-8 pr-4 pl-10" onPointerDown={(e) => e.target === e.currentTarget && setSel(null)}>
            {view === "exata" ? (
              <DesignImage design={toDesign(rows)} paper={paper} width={W * s} />
            ) : (
              <div className={cx("mx-auto w-fit bg-[#f4f1ea] p-3 text-black shadow-[0_10px_30px_-10px_rgb(0_0_0/0.8)]", tgt && "outline-2 outline-offset-4 outline-accent/40")}>
                <div ref={sheet} aria-label="Folha do cupom" style={{ width: W * s, display: "flex", flexDirection: "column" }} onPointerDown={(e) => e.target === e.currentTarget && setSel(null)}>
                  {rows.map((r) => rowView(r))}
                  <div className="relative h-3">
                    <div data-slot={rowIndex} className="absolute inset-x-0 -top-1 h-4" aria-hidden />
                    {rowSlotActive(rowIndex) && <div className="absolute inset-x-0 top-0">{marker(dragging?.row ? undefined : "Nova linha")}</div>}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
      {dragging && (
        <div className="pointer-events-none fixed z-[95] flex items-center gap-2 border border-accent bg-surface-2 px-3 py-2 text-xs shadow-xl" style={{ left: dragging.x + 12, top: dragging.y + 12 }}>
          <GripVertical size={13} className="text-accent" /> {dragging.row ? "Linha" : LABEL[dragging.card ?? (dragging.block && findBlock(rows, dragging.block)?.block.type) ?? ""]}
        </div>
      )}
    </Sheet>
  );
}
