import type { ReactNode } from "react";
import type { TicketBlock } from "../lib/api";
import { SAMPLE_ITEMS, itemText, legacyLines, sampleText } from "../lib/design";
import { cx } from "./ui";

// Prévia do cupom personalizado antigo (em texto da impressora, com "ao lado do anterior").
// Ele continua imprimindo igual até alguém abrir o editor novo (DesignEditor) e salvar.

export { legacyLines as lines };

const alignOf = (b: TicketBlock) => b.align ?? (b.center ? 1 : 0);
const FONT_A = ["text-[0.72rem]", "text-[0.88rem]", "text-[1.1rem]", "text-[1.6rem]"];
const FONT_B = ["text-[0.58rem]", "text-[0.72rem]", "text-[0.9rem]", "text-[1.3rem]"];
const ALIGN = ["text-left", "text-center", "text-right"];

function BlockView({ b, inline }: { b: TicketBlock; inline?: boolean }) {
  const font = (b.font ? FONT_B : FONT_A)[b.size];
  const mark = cx(font, b.bold && "font-bold", b.underline && "underline");
  const up = (t: string) => (b.lower ? t : t.toUpperCase());
  if (b.type === "linha") return <p className="my-1 border-t border-dashed border-black/60" />;
  if (b.type === "dupla") return <p className="my-1 border-t-[3px] border-double border-black/70" />;
  if (b.type === "espaco") return <p className="h-3" />;
  if (b.type === "itens")
    return (
      <div>
        {SAMPLE_ITEMS.map((it) => (
          <div key={it.name} className={cx("py-0.5", !b.no_sep && "border-b border-dashed border-black/40")}>
            <p className={mark}>{itemText(b, it.qty, it.name)}</p>
            {b.desc && <p className={cx("pl-2", b.size > 0 && "text-[0.78rem]")}>{it.desc}</p>}
            {!b.no_options && it.opt && <p className={cx("pl-2", b.size > 0 && "text-[0.78rem]")}>{"> " + up(it.opt)}</p>}
            {!b.no_notes && it.obs && <p className={cx("pl-2 font-bold", b.size > 0 && "text-[0.78rem]")}>{`${b.notes_label ?? "OBS:"} ${up(it.obs)}`.trim()}</p>}
          </div>
        ))}
      </div>
    );
  return <p className={cx(mark, !inline && ALIGN[alignOf(b)], b.invert && "bg-black px-1 text-white", inline ? "truncate" : "break-words")}>{sampleText(b)}</p>;
}

/** Linha com dois ou três blocos: o primeiro à esquerda, o último à direita, o do meio no centro. */
function SplitLine({ children }: { children: ReactNode[] }) {
  return (
    <div className={cx("items-end gap-2 [&>*]:min-w-0", children.length === 3 ? "grid grid-cols-[1fr_auto_1fr] [&>*:nth-child(2)]:text-center [&>*:last-child]:text-right" : "flex justify-between [&>*:last-child]:text-right")}>
      {children}
    </div>
  );
}

const PAPER = (paper: 58 | 80) => cx("bg-[#f4f1ea] px-3 py-3 font-mono text-[0.72rem] leading-tight text-black shadow-[0_10px_30px_-10px_rgb(0_0_0/0.8)]", paper === 58 ? "w-56" : "w-80 max-w-full");

/** Como o cupom antigo sai: letras da impressora, preto no branco. */
export function TicketPreview({ blocks, paper }: { blocks: TicketBlock[]; paper: 58 | 80 }) {
  return (
    <div className={cx("mx-auto self-start", PAPER(paper))} aria-label="Prévia do cupom">
      {legacyLines(blocks).map((line, i) =>
        line.length === 1 ? (
          <BlockView key={i} b={line[0]} />
        ) : (
          <SplitLine key={i}>
            {line.map((b, j) => (
              <BlockView key={j} b={b} inline />
            ))}
          </SplitLine>
        ),
      )}
    </div>
  );
}
