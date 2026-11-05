import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { TicketBlock } from "../lib/api";
import { TicketPreview, lines } from "./TicketEditor";

// O cupom personalizado antigo continua aparecendo (e imprimindo) igual até ser editado no editor novo.

const b = (type: string, extra: Partial<TicketBlock> = {}) => ({ type, size: 0, bold: false, invert: false, align: 0, ...extra }) as TicketBlock;

describe("cupom antigo", () => {
  it("junta até três blocos de texto por linha, como o servidor", () => {
    const got = lines([b("mesa"), b("data", { join: true }), b("garcom", { join: true }), b("sequencia", { join: true }), b("linha"), b("texto", { join: true }), b("itens", { join: true })]).map((l) => l.map((x) => x.type));
    expect(got).toEqual([["mesa", "data", "garcom"], ["sequencia"], ["linha"], ["texto"], ["itens"]]);
  });

  it("cupom salvo antes (sem os campos novos) aparece igual", () => {
    const old = [b("area", { bold: true, invert: true }), b("mesa", { size: 3, bold: true, align: 1 }), b("sequencia", { align: 1 }), b("dupla"), b("itens", { size: 1 })];
    render(<TicketPreview blocks={old} paper={80} />);
    const p = screen.getByLabelText("Prévia do cupom");
    expect(p).toHaveTextContent("MESA 07");
    expect(p).toHaveTextContent("Sequência #12");
    expect(p).toHaveTextContent("2 HAMBÚRGUER DA CASA");
    expect(p).toHaveTextContent("OBS: SEM CEBOLA");
  });
});
