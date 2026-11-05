import type { DesignRow, TicketBlock, TicketDesign } from "./api";

// Regras do cupom desenhado, as mesmas do servidor (api/design.go): linhas com 1 a 4 colunas, larguras
// em % somando 100, nenhuma coluna abaixo de 10%. Tudo aqui é puro (sem tela), para testar sem navegador.

export const MAX_COLS = 4;
export const MIN_WIDTH = 10;
export const MIN_PX = 14;
export const MAX_PX = 200;
export const DEFAULT_PX = 24; // a letra normal da impressora
export const DEFAULT_FAMILY = "roboto";
export const PAPER_DOTS = { 58: 384, 80: 576 } as const;

/** Estruturas prontas para a linha, como no Elementor. */
export const STRUCTURES: number[][] = [[100], [50, 50], [33, 67], [67, 33], [33, 34, 33], [25, 50, 25], [25, 25, 25, 25]];

/** Tamanhos prontos; o controle deslizante vai de 14 a 200. */
export const SIZE_PRESETS: { label: string; px: number }[] = [
  { label: "P", px: 20 },
  { label: "M", px: 28 },
  { label: "G", px: 40 },
  { label: "GG", px: 64 },
  { label: "XG", px: 96 },
];

// ---- Modelo do editor: o desenho com ids, para arrastar, selecionar e o React saber quem é quem ----

export type EBlock = TicketBlock & { id: string };
export type ECol = { id: string; width: number; valign: number; blocks: EBlock[] };
export type ERow = { id: string; gap: number; cols: ECol[] };

let seq = 0;
export const newId = (p: string) => `${p}${++seq}`;

export function withIds(d: TicketDesign): ERow[] {
  return d.rows.map((r) => ({
    id: newId("r"),
    gap: r.gap ?? 8,
    cols: r.cols.map((c) => ({ id: newId("c"), width: c.width, valign: c.valign ?? 0, blocks: c.blocks.map((b) => ({ ...b, id: newId("b") })) })),
  }));
}

export function toDesign(rows: ERow[]): TicketDesign {
  return {
    v: 2,
    rows: rows.map((r) => ({ gap: r.gap, cols: r.cols.map((c) => ({ width: c.width, valign: c.valign, blocks: c.blocks.map(({ id: _id, ...b }) => b) })) })),
  };
}

export const block = (type: string, b: Partial<TicketBlock> = {}): TicketBlock => ({ type, size: 0, bold: false, align: 0, invert: false, family: DEFAULT_FAMILY, px: DEFAULT_PX, ...b });

/** Bloco novo, recém-arrastado: a mesa já vem grande e os itens um pouco maiores. */
export function fresh(type: string): TicketBlock {
  if (type === "mesa") return block(type, { family: "anton", px: 72, align: 1 });
  if (type === "itens") return block(type, { family: "montserrat", px: 30, bold: true });
  if (type === "espaco") return block(type, { px: 24 });
  return block(type);
}

const col = (width: number, blocks: TicketBlock[] = [], valign = 0) => ({ width, valign, blocks });

/** Ponto de partida: faixa da área, mesa grande ao lado de hora/garçom/sequência, e os itens. */
export const DEFAULT_DESIGN: TicketDesign = {
  v: 2,
  rows: [
    { gap: 8, cols: [col(100, [block("area", { family: "oswald", px: 30, bold: true, invert: true, align: 1 })])] },
    {
      gap: 8,
      cols: [
        col(60, [block("mesa", { family: "anton", px: 96 })], 1),
        col(40, [block("data", { family: "roboto-condensed", px: 26, bold: true, show: 1, align: 2 }), block("garcom", { px: 22, align: 2 }), block("sequencia", { px: 22, align: 2 })], 1),
      ],
    },
    { gap: 8, cols: [col(100, [block("dupla")])] },
    { gap: 8, cols: [col(100, [block("itens", { family: "montserrat", px: 32, bold: true })])] },
  ],
};

// ---- Cupom antigo (lista de blocos "ao lado do anterior") para o desenhado ----

const INLINE = ["area", "mesa", "data", "garcom", "sequencia", "texto"];
const LEGACY_PX = [24, 40, 48, 72]; // P, M (altura dupla), G (dupla), GG (tripla)

/** Junta em linhas os blocos marcados "ao lado do anterior" (até três por linha), como o servidor imprimia. */
export function legacyLines<T extends TicketBlock>(blocks: T[]): T[][] {
  const out: T[][] = [];
  for (const b of blocks) {
    const last = out.at(-1);
    if (b.join && INLINE.includes(b.type) && last && INLINE.includes(last[0].type) && last.length < 3) last.push(b);
    else out.push([b]);
  }
  return out;
}

/**
 * Converte o cupom antigo no desenhado, o mais parecido possível: cada linha dividida vira colunas iguais
 * (o primeiro à esquerda, o último à direita), na fonte monoespaçada que lembra a letra da impressora.
 */
export function fromLegacy(blocks: TicketBlock[]): TicketDesign {
  const rows: DesignRow[] = legacyLines(blocks).map((line) => {
    const n = line.length;
    const widths = n === 1 ? [100] : n === 2 ? [50, 50] : [33, 34, 33];
    return {
      gap: 8,
      cols: line.map((b, i) => {
        const px = Math.round(LEGACY_PX[Math.min(3, Math.max(0, b.size ?? 0))] * (b.font === 1 ? 0.75 : 1));
        // Formato bem antigo: "center" com alinhamento 0 é centro (a mesma regra do servidor, layout.go).
        const own = b.center && !b.align ? 1 : (b.align ?? 0);
        const align = n === 1 ? own : i === 0 ? 0 : i === n - 1 ? 2 : 1;
        const { join: _j, center: _c, ...rest } = b;
        return col(widths[i], [{ ...rest, align, family: "roboto-mono", px: Math.max(MIN_PX, px) }], n > 1 ? 2 : 0);
      }),
    };
  });
  return { v: 2, rows };
}

// ---- Operações (sempre devolvem uma lista nova) ----

/** Troca a estrutura da linha sem perder blocos: os das colunas que sobram vão para a última. */
export function restructure(row: ERow, widths: number[]): ERow {
  const cols: ECol[] = widths.map((w, i) => ({ id: row.cols[i]?.id ?? newId("c"), width: w, valign: row.cols[i]?.valign ?? 0, blocks: row.cols[i]?.blocks ?? [] }));
  const rest = row.cols.slice(widths.length).flatMap((c) => c.blocks);
  if (rest.length) cols[cols.length - 1] = { ...cols[cols.length - 1], blocks: [...cols[cols.length - 1].blocks, ...rest] };
  return { ...row, cols };
}

/** Divide a coluna ao meio; a metade nova, vazia, fica à direita. */
export function splitCol(row: ERow, colId: string): ERow {
  const i = row.cols.findIndex((c) => c.id === colId);
  if (i < 0 || row.cols.length >= MAX_COLS) return row;
  const c = row.cols[i];
  const left = Math.max(MIN_WIDTH, Math.ceil(c.width / 2));
  const right = c.width - left;
  if (right < MIN_WIDTH) {
    // Coluna estreita: as outras cedem espaço, tudo fica igual.
    const n = row.cols.length + 1;
    const even = equalWidths(n);
    const cols = [...row.cols.slice(0, i + 1), { id: newId("c"), width: 0, valign: c.valign, blocks: [] }, ...row.cols.slice(i + 1)];
    return { ...row, cols: cols.map((x, k) => ({ ...x, width: even[k] })) };
  }
  const cols = [...row.cols];
  cols.splice(i, 1, { ...c, width: left }, { id: newId("c"), width: right, valign: c.valign, blocks: [] });
  return { ...row, cols };
}

export function equalWidths(n: number): number[] {
  const base = Math.floor(100 / n);
  return Array.from({ length: n }, (_, i) => (i === n - 1 ? 100 - base * (n - 1) : base));
}

/** Tira a coluna; a largura e os blocos dela vão para a vizinha (a da esquerda, ou a da direita na primeira). */
export function removeCol(row: ERow, colId: string): ERow {
  const i = row.cols.findIndex((c) => c.id === colId);
  if (i < 0 || row.cols.length <= 1) return row;
  const n = i > 0 ? i - 1 : 1;
  const gone = row.cols[i];
  const cols = row.cols.map((c, k) => (k === n ? { ...c, width: c.width + gone.width, blocks: n < i ? [...c.blocks, ...gone.blocks] : [...gone.blocks, ...c.blocks] } : c));
  return { ...row, cols: cols.filter((_, k) => k !== i) };
}

/** Arrasta a divisa entre a coluna i e a i+1: a coluna i fica com `width`%, a i+1 com o resto do par. */
export function resizeCols(widths: number[], i: number, width: number): number[] {
  if (i < 0 || i >= widths.length - 1) return widths;
  const pair = widths[i] + widths[i + 1];
  const w = Math.min(pair - MIN_WIDTH, Math.max(MIN_WIDTH, Math.round(width)));
  const out = [...widths];
  out[i] = w;
  out[i + 1] = pair - w;
  return out;
}

export type Where = { row: number; col: number; index: number };

export function findBlock(rows: ERow[], id: string): (Where & { block: EBlock }) | null {
  for (let r = 0; r < rows.length; r++)
    for (let c = 0; c < rows[r].cols.length; c++) {
      const index = rows[r].cols[c].blocks.findIndex((b) => b.id === id);
      if (index >= 0) return { row: r, col: c, index, block: rows[r].cols[c].blocks[index] };
    }
  return null;
}

/** Linha que ficou só com uma coluna vazia não serve para nada: some junto com o bloco. */
const pruned = (rows: ERow[], touched: string) => rows.filter((r) => r.id !== touched || r.cols.length > 1 || r.cols[0].blocks.length > 0);

export function removeBlock(rows: ERow[], id: string): ERow[] {
  const at = findBlock(rows, id);
  if (!at) return rows;
  const row = rows[at.row];
  const next = rows.map((r, i) => (i !== at.row ? r : { ...r, cols: r.cols.map((c, k) => (k !== at.col ? c : { ...c, blocks: c.blocks.filter((b) => b.id !== id) })) }));
  return pruned(next, row.id);
}

/** Onde soltar: dentro de uma coluna (na posição index) ou numa linha nova, inteira, na posição row. */
export type Target = { kind: "col"; colId: string; index: number } | { kind: "row"; index: number };

export function insertBlock(rows: ERow[], target: Target, b: EBlock): ERow[] {
  if (target.kind === "row") {
    const next = [...rows];
    next.splice(Math.min(target.index, rows.length), 0, { id: newId("r"), gap: 8, cols: [{ id: newId("c"), width: 100, valign: 0, blocks: [b] }] });
    return next;
  }
  return rows.map((r) => ({
    ...r,
    cols: r.cols.map((c) => {
      if (c.id !== target.colId) return c;
      const blocks = [...c.blocks];
      blocks.splice(Math.min(target.index, blocks.length), 0, b);
      return { ...c, blocks };
    }),
  }));
}

/** Move um bloco; o índice do destino é contado sem o bloco que está sendo movido. */
export function moveBlock(rows: ERow[], id: string, target: Target): ERow[] {
  const at = findBlock(rows, id);
  if (!at) return rows;
  const without = rows.map((r, i) => (i !== at.row ? r : { ...r, cols: r.cols.map((c, k) => (k !== at.col ? c : { ...c, blocks: c.blocks.filter((x) => x.id !== id) })) }));
  // A linha de onde ele saiu só some depois de soltar, para o índice das linhas novas não andar.
  const placed = insertBlock(without, target, at.block);
  return pruned(placed, rows[at.row].id);
}

export function moveRow(rows: ERow[], id: string, index: number): ERow[] {
  const row = rows.find((r) => r.id === id);
  if (!row) return rows;
  const next = rows.filter((r) => r.id !== id);
  next.splice(Math.min(index, next.length), 0, row);
  return next;
}

export function duplicateRow(rows: ERow[], id: string): ERow[] {
  const i = rows.findIndex((r) => r.id === id);
  if (i < 0) return rows;
  const r = rows[i];
  const copy: ERow = { ...r, id: newId("r"), cols: r.cols.map((c) => ({ ...c, id: newId("c"), blocks: c.blocks.map((b) => ({ ...b, id: newId("b") })) })) };
  const next = [...rows];
  next.splice(i + 1, 0, copy);
  return next;
}

export const countItems = (rows: ERow[]) => rows.reduce((n, r) => n + r.cols.reduce((m, c) => m + c.blocks.filter((b) => b.type === "itens").length, 0), 0);

/** A linha pode sair? O cupom nunca fica sem os itens. */
export const canRemoveRow = (rows: ERow[], id: string) => {
  const r = rows.find((x) => x.id === id);
  const inside = r ? r.cols.reduce((m, c) => m + c.blocks.filter((b) => b.type === "itens").length, 0) : 0;
  return countItems(rows) - inside > 0;
};

export const canRemoveBlock = (rows: ERow[], b: TicketBlock) => b.type !== "itens" || countItems(rows) > 1;

// ---- O que cada bloco mostra na prévia: as mesmas regras do servidor (layout.go) ----

const DEFAULT_LABEL: Record<string, string> = { mesa: "MESA", sequencia: "Sequência #" };

export function withLabel(b: TicketBlock, value: string) {
  const label = b.label ?? DEFAULT_LABEL[b.type] ?? "";
  if (!label) return value;
  return /[#º°]$/.test(label) ? label + value : `${label} ${value}`;
}

export function sampleText(b: TicketBlock) {
  switch (b.type) {
    case "area":
      return withLabel(b, "COZINHA");
    case "mesa":
      return withLabel(b, b.show === 1 ? "7" : "07");
    case "data":
      return withLabel(b, b.show === 1 ? "13:40" : b.show === 2 ? "01/11/2026" : "01/11/2026  13:40");
    case "garcom":
      return withLabel(b, "Ana");
    case "sequencia":
      return withLabel(b, "12");
    case "texto":
      return b.text || "Texto";
  }
  return "";
}

export const SAMPLE_ITEMS = [
  { qty: 2, name: "Hambúrguer da Casa", desc: "180g, queijo, salada e fritas", opt: "", obs: "sem cebola" },
  { qty: 1, name: "Suco", desc: "500ml", opt: "Morango, Leite condensado", obs: "" },
];

export function itemText(b: TicketBlock, qty: number, name: string) {
  const n = b.lower ? name : name.toUpperCase();
  return b.qty === 1 ? `${qty}x ${n}` : b.qty === 2 ? `${n} x${qty}` : `${qty} ${n}`;
}

/** Altura da letra em milímetros, para quem não pensa em pontos. */
export const mm = (px: number) => (px / 8).toLocaleString("pt-BR", { maximumFractionDigits: 1 });
