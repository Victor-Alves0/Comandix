import { AlignCenter, Bold, Contrast, GripVertical, Plus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { TicketBlock } from "../lib/api";
import { Button, Sheet, cx } from "./ui";

const LABEL: Record<string, string> = {
  area: "Área",
  mesa: "Mesa",
  data: "Data e hora",
  garcom: "Garçom",
  sequencia: "Sequência",
  itens: "Itens do pedido",
  linha: "Linha",
  dupla: "Linha dupla",
  espaco: "Espaço",
  texto: "Texto",
};
const ONCE = ["area", "mesa", "data", "garcom", "sequencia", "itens"];
const NO_STYLE = ["linha", "dupla", "espaco"];
const SIZES = ["P", "M", "G", "GG"];

const block = (type: string, b: Partial<TicketBlock> = {}): TicketBlock => ({ type, size: 0, bold: false, center: false, invert: false, ...b });

/** Ponto de partida: igual ao Destaque. */
export const DEFAULT_TICKET: TicketBlock[] = [
  block("area", { bold: true, invert: true }),
  block("mesa", { size: 3, bold: true, center: true }),
  block("data", { size: 1, bold: true, center: true }),
  block("garcom", { center: true }),
  block("sequencia", { center: true }),
  block("dupla"),
  block("itens", { size: 1 }),
];

const SAMPLE: Record<string, string> = { area: "COZINHA", mesa: "MESA 07", data: "01/11/2026 13:40", garcom: "Ana", sequencia: "Sequência #12" };
const FONT = ["text-[0.62rem]", "text-[0.78rem]", "text-[0.95rem]", "text-[1.35rem]"];

/** Como o cupom vai sair: papel térmico, preto no branco. */
export function TicketPreview({ blocks, paper }: { blocks: TicketBlock[]; paper: 58 | 80 }) {
  return (
    <div className={cx("mx-auto self-start bg-[#f4f1ea] px-3 py-3 font-mono text-[0.62rem] leading-tight text-black shadow-[0_10px_30px_-10px_rgb(0_0_0/0.8)]", paper === 58 ? "w-44" : "w-60")} aria-label="Prévia do cupom">
      {blocks.map((b, i) => {
        if (b.type === "linha") return <p key={i} className="my-1 border-t border-dashed border-black/60" />;
        if (b.type === "dupla") return <p key={i} className="my-1 border-t-2 border-double border-black/70" />;
        if (b.type === "espaco") return <p key={i} className="h-3" />;
        if (b.type === "itens")
          return (
            <div key={i}>
              {[
                ["2 HAMBÚRGUER DA CASA", "", "OBS: SEM CEBOLA"],
                ["1 SUCO", "> MORANGO", ""],
              ].map(([item, opt, obs]) => (
                <div key={item} className="border-b border-dashed border-black/40 py-0.5">
                  <p className={cx(FONT[b.size], b.bold && "font-bold")}>{item}</p>
                  {opt && <p className={cx("pl-2", b.size > 0 && "text-[0.7rem]")}>{opt}</p>}
                  {obs && <p className={cx("pl-2 font-bold", b.size > 0 && "text-[0.7rem]")}>{obs}</p>}
                </div>
              ))}
            </div>
          );
        return (
          <p key={i} className={cx(FONT[b.size], b.bold && "font-bold", b.center && "text-center", b.invert && "bg-black px-1 text-white", "break-words")}>
            {b.type === "texto" ? b.text || "Texto" : SAMPLE[b.type]}
          </p>
        );
      })}
    </div>
  );
}

type Row = TicketBlock & { key: number };
let nextRow = 1;

/** Monta o cupom de pedido arrastando os blocos; funciona no mouse e no toque. */
export function TicketEditor({ value, paper, onChange, onClose }: { value: TicketBlock[]; paper: 58 | 80; onChange: (b: TicketBlock[]) => void; onClose: () => void }) {
  const [rows, setRows] = useState<Row[]>(() => value.map((b) => ({ ...b, key: nextRow++ })));
  const [dragging, setDragging] = useState<number | null>(null);
  const list = useRef<HTMLUListElement>(null);

  const strip = (rs: Row[]) => rs.map(({ key: _key, ...b }) => b);
  useEffect(() => {
    onChange(strip(rows));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows]);

  /** Enquanto o dedo ou o mouse se move, a linha troca de lugar com as vizinhas. */
  function startDrag(key: number) {
    setDragging(key);
    const move = (e: PointerEvent) => {
      const el = list.current;
      if (!el) return;
      const scroller = el.closest<HTMLElement>(".overflow-y-auto");
      if (scroller) {
        const r = scroller.getBoundingClientRect();
        if (e.clientY < r.top + 40) scroller.scrollBy(0, -12);
        else if (e.clientY > r.bottom - 40) scroller.scrollBy(0, 12);
      }
      const others = [...el.children].filter((c) => (c as HTMLElement).dataset.key !== String(key));
      let at = others.findIndex((c) => {
        const r = c.getBoundingClientRect();
        return e.clientY < r.top + r.height / 2;
      });
      if (at < 0) at = others.length;
      setRows((rs) => {
        const from = rs.findIndex((x) => x.key === key);
        if (from < 0 || from === at) return rs;
        const next = rs.filter((x) => x.key !== key);
        next.splice(at, 0, rs[from]);
        return next;
      });
    };
    const end = () => {
      setDragging(null);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  }

  /** Bloco novo entra no fim e já vem preso ao ponteiro: tocar adiciona, arrastar escolhe o lugar. */
  function addBlock(type: string) {
    const key = nextRow++;
    setRows((rs) => [...rs, { ...block(type, type === "mesa" ? { size: 3, bold: true, center: true } : {}), key }]);
    startDrag(key);
  }

  const edit = (key: number, patch: Partial<TicketBlock>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const used = rows.map((r) => r.type);
  // Durante o arraste a peça continua na paleta: tirá-la do lugar soltaria o dedo no celular.
  const palette = [...ONCE, "texto", "linha", "dupla", "espaco"].filter((t) => dragging !== null || !ONCE.includes(t) || !used.includes(t));
  const toggle = "flex size-8 items-center justify-center border transition-colors";

  return (
    <Sheet
      open
      wide
      tall
      full
      onClose={onClose}
      kicker="Estilo do cupom"
      title="Personalizado"
      footer={
        <Button size="lg" className="w-full" onClick={onClose}>
          Concluir
        </Button>
      }
    >
      <div className="grid gap-6 sm:grid-cols-[1fr_auto]">
        <div className="min-w-0">
          <p className="label mb-2 text-[0.6rem] text-fg-faint">Blocos</p>
          <div className="flex flex-wrap gap-1.5">
            {palette.map((t) => (
              <button
                key={t}
                type="button"
                onPointerDown={(e) => {
                  e.preventDefault();
                  addBlock(t);
                }}
                onClick={(e) => e.detail === 0 && setRows((rs) => [...rs, { ...block(t), key: nextRow++ }])}
                className="flex h-9 touch-none items-center gap-1.5 border border-line px-2.5 text-xs text-fg-muted transition-colors select-none hover:border-accent hover:text-fg"
              >
                <Plus size={12} /> {LABEL[t]}
              </button>
            ))}
          </div>

          <p className="label mt-6 mb-2 text-[0.6rem] text-fg-faint">Cupom</p>
          <ul ref={list} className="space-y-1.5">
            {rows.map((r) => (
              <li key={r.key} data-key={r.key} className={cx("border bg-surface-2/60 p-2", dragging === r.key ? "border-accent" : "border-line")}>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    aria-label={`Arrastar ${LABEL[r.type]}`}
                    onPointerDown={(e) => {
                      e.preventDefault();
                      startDrag(r.key);
                    }}
                    className="flex size-8 cursor-grab touch-none items-center justify-center text-fg-faint select-none hover:text-fg active:cursor-grabbing"
                  >
                    <GripVertical size={16} />
                  </button>
                  <span className="min-w-20 flex-1 text-sm">{LABEL[r.type]}</span>
                  {!NO_STYLE.includes(r.type) && (
                    <>
                      <span className="flex border border-line" role="radiogroup" aria-label={`Tamanho de ${LABEL[r.type]}`}>
                        {SIZES.map((s, i) => (
                          <button key={s} type="button" role="radio" aria-checked={r.size === i} onClick={() => edit(r.key, { size: i })} className={cx("label h-8 w-8 text-[0.56rem]", r.size === i ? "bg-accent text-white" : "text-fg-faint hover:text-fg")}>
                            {s}
                          </button>
                        ))}
                      </span>
                      <button type="button" aria-label="Negrito" aria-pressed={r.bold} onClick={() => edit(r.key, { bold: !r.bold })} className={cx(toggle, r.bold ? "border-accent text-accent" : "border-line text-fg-faint")}>
                        <Bold size={14} />
                      </button>
                      {r.type !== "itens" && (
                        <>
                          <button type="button" aria-label="Centralizar" aria-pressed={r.center} onClick={() => edit(r.key, { center: !r.center })} className={cx(toggle, r.center ? "border-accent text-accent" : "border-line text-fg-faint")}>
                            <AlignCenter size={14} />
                          </button>
                          <button type="button" aria-label="Faixa preta" aria-pressed={r.invert} onClick={() => edit(r.key, { invert: !r.invert })} className={cx(toggle, r.invert ? "border-accent text-accent" : "border-line text-fg-faint")}>
                            <Contrast size={14} />
                          </button>
                        </>
                      )}
                    </>
                  )}
                  {r.type !== "itens" && (
                    <button type="button" aria-label={`Remover ${LABEL[r.type]}`} onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))} className="flex size-8 items-center justify-center text-fg-faint hover:text-accent">
                      <X size={15} />
                    </button>
                  )}
                </div>
                {r.type === "texto" && <input value={r.text ?? ""} maxLength={60} onChange={(e) => edit(r.key, { text: e.target.value })} placeholder="Escreva o texto" aria-label="Texto do bloco" className="mt-2 h-9 w-full border-b border-line bg-transparent px-1 text-sm outline-none placeholder:text-fg-faint focus:border-accent" />}
              </li>
            ))}
          </ul>
        </div>
        <div className="sm:sticky sm:top-0 sm:self-start">
          <TicketPreview blocks={strip(rows)} paper={paper} />
        </div>
      </div>
    </Sheet>
  );
}
