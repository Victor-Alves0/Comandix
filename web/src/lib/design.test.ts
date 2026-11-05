import { describe, expect, it } from "vitest";
import type { TicketBlock } from "./api";
import {
  DEFAULT_DESIGN,
  STRUCTURES,
  canRemoveBlock,
  canRemoveRow,
  fromLegacy,
  insertBlock,
  moveBlock,
  moveRow,
  removeBlock,
  removeCol,
  resizeCols,
  restructure,
  splitCol,
  toDesign,
  withIds,
  type ERow,
} from "./design";

const b = (type: string, extra: Partial<TicketBlock> = {}) => ({ type, size: 0, bold: false, invert: false, align: 0, ...extra }) as TicketBlock;
const types = (rows: ERow[]) => rows.map((r) => r.cols.map((c) => c.blocks.map((x) => x.type)));
const widths = (r: ERow) => r.cols.map((c) => c.width);
const sum = (ws: number[]) => ws.reduce((a, x) => a + x, 0);

/** Linhas a partir de [[["mesa"], ["data"]], [["itens"]]]: linha > coluna > tipos. */
function make(spec: string[][][]): ERow[] {
  return withIds({ v: 2, rows: spec.map((cols) => ({ gap: 8, cols: cols.map((t) => ({ width: Math.floor(100 / cols.length), valign: 0, blocks: t.map((x) => b(x)) })) })) });
}

describe("cupom desenhado", () => {
  it("o modelo tem os itens e as estruturas somam 100%", () => {
    expect(DEFAULT_DESIGN.rows.some((r) => r.cols.some((c) => c.blocks.some((x) => x.type === "itens")))).toBe(true);
    for (const r of DEFAULT_DESIGN.rows) expect(sum(r.cols.map((c) => c.width))).toBe(100);
    for (const ws of STRUCTURES) expect(sum(ws)).toBe(100);
  });

  it("ida e volta sem perder nada", () => {
    expect(toDesign(withIds(DEFAULT_DESIGN))).toEqual(DEFAULT_DESIGN);
  });

  it("o cupom antigo vira colunas: o primeiro à esquerda, o último à direita", () => {
    const d = fromLegacy([b("mesa", { size: 3, bold: true }), b("data", { join: true }), b("linha"), b("texto", { font: 1, center: true, text: "Oi" }), b("itens", { size: 1 })]);
    expect(d.rows.map((r) => r.cols.map((c) => c.blocks[0].type))).toEqual([["mesa", "data"], ["linha"], ["texto"], ["itens"]]);
    const [mesa, data] = d.rows[0].cols;
    expect([mesa.width, data.width]).toEqual([50, 50]);
    expect([mesa.blocks[0].align, data.blocks[0].align]).toEqual([0, 2]);
    expect(mesa.valign).toBe(2); // como a linha dividida antiga, que alinhava pela base
    expect(mesa.blocks[0]).toMatchObject({ px: 72, bold: true, family: "roboto-mono" });
    expect(data.blocks[0].join).toBeUndefined();
    expect(d.rows[2].cols[0].blocks[0]).toMatchObject({ align: 1, px: 18, text: "Oi" }); // fonte pequena e centralizado do formato velho
    expect(d.rows[3].cols[0].blocks[0].px).toBe(40);
  });

  it("trocar a estrutura não perde blocos", () => {
    const [row] = make([[["mesa"], ["data"], ["garcom"]]]);
    const two = restructure(row, [33, 67]);
    expect(widths(two)).toEqual([33, 67]);
    expect(two.cols.map((c) => c.blocks.map((x) => x.type))).toEqual([["mesa"], ["data", "garcom"]]);
    const four = restructure(two, [25, 25, 25, 25]);
    expect(four.cols.map((c) => c.blocks.length)).toEqual([1, 2, 0, 0]);
  });

  it("dividir coluna: metade nova vazia à direita, até 4 colunas", () => {
    let [row] = make([[["mesa"]]]);
    row = splitCol(row, row.cols[0].id);
    expect(widths(row)).toEqual([50, 50]);
    expect(row.cols[1].blocks).toEqual([]);
    row = splitCol(row, row.cols[1].id);
    expect(widths(row)).toEqual([50, 25, 25]);
    row = splitCol(row, row.cols[0].id);
    expect(row.cols).toHaveLength(4);
    expect(splitCol(row, row.cols[0].id)).toBe(row);
    // Estreita demais para dividir: as quatro ficam iguais.
    const [narrow] = withIds({ v: 2, rows: [{ gap: 8, cols: [{ width: 15, valign: 0, blocks: [] }, { width: 85, valign: 0, blocks: [] }] }] });
    expect(widths(splitCol(narrow, narrow.cols[0].id))).toEqual([33, 33, 34]);
  });

  it("apagar coluna: largura e blocos vão para a vizinha", () => {
    const [row] = make([[["mesa"], ["data"], ["garcom"]]]);
    const out = removeCol(row, row.cols[1].id);
    expect(widths(out)).toEqual([66, 33]);
    expect(out.cols[0].blocks.map((x) => x.type)).toEqual(["mesa", "data"]);
    const first = removeCol(row, row.cols[0].id);
    expect(first.cols[0].blocks.map((x) => x.type)).toEqual(["mesa", "data"]);
    const [single] = make([[["mesa"]]]);
    expect(removeCol(single, single.cols[0].id)).toBe(single);
  });

  it("arrastar a divisa: o par troca largura, nunca abaixo de 10%", () => {
    expect(resizeCols([50, 50], 0, 62.4)).toEqual([62, 38]);
    expect(resizeCols([50, 50], 0, 2)).toEqual([10, 90]);
    expect(resizeCols([25, 25, 50], 1, 70)).toEqual([25, 65, 10]);
    expect(resizeCols([100], 0, 50)).toEqual([100]);
  });

  it("mover bloco entre colunas, para uma linha nova e dentro da mesma coluna", () => {
    let rows = make([[["mesa"], ["data", "garcom"]], [["itens"]]]);
    const garcom = rows[0].cols[1].blocks[1].id;
    rows = moveBlock(rows, garcom, { kind: "col", colId: rows[0].cols[0].id, index: 0 });
    expect(types(rows)).toEqual([[["garcom", "mesa"], ["data"]], [["itens"]]]);
    rows = moveBlock(rows, garcom, { kind: "row", index: 2 });
    expect(types(rows)).toEqual([[["mesa"], ["data"]], [["itens"]], [["garcom"]]]);
    // Saiu de uma linha que ficou vazia: a linha some.
    rows = moveBlock(rows, garcom, { kind: "col", colId: rows[0].cols[1].id, index: 0 });
    expect(types(rows)).toEqual([[["mesa"], ["garcom", "data"]], [["itens"]]]);
    // O índice é contado sem o próprio bloco: "depois do data" é o 1.
    rows = moveBlock(rows, garcom, { kind: "col", colId: rows[0].cols[1].id, index: 1 });
    expect(types(rows)).toEqual([[["mesa"], ["data", "garcom"]], [["itens"]]]);
  });

  it("linha de várias colunas não some quando uma coluna esvazia", () => {
    let rows = make([[["mesa"], ["data"]], [["itens"]]]);
    rows = removeBlock(rows, rows[0].cols[1].blocks[0].id);
    expect(types(rows)).toEqual([[["mesa"], []], [["itens"]]]);
  });

  it("mover e inserir linhas", () => {
    let rows = make([[["mesa"]], [["linha"]], [["itens"]]]);
    rows = moveRow(rows, rows[0].id, 2);
    expect(types(rows)).toEqual([[["linha"]], [["itens"]], [["mesa"]]]);
    rows = insertBlock(rows, { kind: "row", index: 0 }, { ...b("texto"), id: "x" });
    expect(types(rows)[0]).toEqual([["texto"]]);
  });

  it("o cupom nunca fica sem os itens", () => {
    const rows = make([[["mesa"]], [["itens"]]]);
    expect(canRemoveBlock(rows, rows[1].cols[0].blocks[0])).toBe(false);
    expect(canRemoveRow(rows, rows[1].id)).toBe(false);
    expect(canRemoveRow(rows, rows[0].id)).toBe(true);
    const twice = make([[["itens"]], [["itens"]]]);
    expect(canRemoveRow(twice, twice[0].id)).toBe(true);
  });
});
