import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { TicketBlock } from "../lib/api";
import { DEFAULT_TICKET, TicketEditor, TicketPreview, lines } from "./TicketEditor";

const blocks = (...types: string[]): TicketBlock[] => types.map((type) => ({ type, size: 0, bold: false, invert: false, align: 0 }) as TicketBlock);

function setup(value = blocks("mesa", "texto", "itens")) {
  const onChange = vi.fn();
  render(<TicketEditor value={value} paper={80} onChange={onChange} onClose={() => {}} />);
  const last = () => onChange.mock.lastCall![0] as TicketBlock[];
  return { last };
}

describe("TicketEditor", () => {
  it("o ponto de partida tem os itens", () => {
    expect(DEFAULT_TICKET.some((b) => b.type === "itens")).toBe(true);
  });

  it("X remove o bloco; Itens não tem X", async () => {
    const { last } = setup();
    await userEvent.click(screen.getAllByRole("button", { name: "Texto" }).at(-1)!);
    await userEvent.click(screen.getByRole("button", { name: "Remover Texto" }));
    expect(last().map((b) => b.type)).toEqual(["mesa", "itens"]);
    const itens = screen.getAllByRole("button", { name: /Itens/ }).at(-1)!;
    await userEvent.click(itens);
    expect(screen.queryByRole("button", { name: "Remover Itens" })).toBeNull();
    expect(screen.getByRole("button", { name: "Configurar Itens" })).toBeInTheDocument();
  });

  it("linha não tem o que configurar", async () => {
    setup(blocks("linha", "itens"));
    await userEvent.click(screen.getAllByRole("button", { name: "Linha" }).at(-1)!);
    expect(screen.queryByRole("button", { name: "Configurar Linha" })).toBeNull();
    expect(screen.getByRole("button", { name: "Remover Linha" })).toBeInTheDocument();
  });

  it("a engrenagem abre fonte, tamanho e formatação, e vale na hora", async () => {
    const { last } = setup();
    await userEvent.click(screen.getAllByRole("button", { name: "Mesa" }).at(-1)!);
    await userEvent.click(screen.getByRole("button", { name: "Configurar Mesa" }));
    await userEvent.click(screen.getByRole("button", { name: "Negrito" }));
    expect(last()[0].bold).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Sublinhado" }));
    expect(last()[0].underline).toBe(true);
    await userEvent.click(within(screen.getByRole("radiogroup", { name: "Fonte" })).getAllByRole("radio")[1]);
    expect(last()[0].font).toBe(1);
    await userEvent.click(within(screen.getByRole("radiogroup", { name: "Tamanho" })).getAllByRole("radio")[3]);
    expect(last()[0].size).toBe(3);
    await userEvent.click(within(screen.getByRole("radiogroup", { name: "Alinhamento" })).getAllByRole("radio")[2]);
    expect(last()[0].align).toBe(2);
  });

  it("Itens não tem faixa preta nem alinhamento", async () => {
    setup();
    await userEvent.click(screen.getAllByRole("button", { name: /Itens/ }).at(-1)!);
    await userEvent.click(screen.getByRole("button", { name: "Configurar Itens" }));
    expect(screen.queryByRole("button", { name: "Faixa preta" })).toBeNull();
    expect(screen.queryByRole("radiogroup", { name: "Alinhamento" })).toBeNull();
  });

  it("qualquer bloco se repete: mesa e itens duas vezes", async () => {
    const { last } = setup(blocks("mesa", "itens"));
    const card = (name: string) => screen.getAllByRole("button", { name }).find((b) => !b.hasAttribute("aria-pressed"))!;
    await userEvent.click(card("Mesa"));
    await userEvent.click(card("Itens"));
    expect(last().map((b) => b.type)).toEqual(["mesa", "itens", "mesa", "itens"]);
    // Com dois blocos de itens, dá para remover um deles.
    await userEvent.click(screen.getAllByRole("button", { name: "Itens", pressed: false }).at(-1)!);
    await userEvent.click(screen.getByRole("button", { name: "Remover Itens" }));
    expect(last().filter((b) => b.type === "itens")).toHaveLength(1);
  });

  it("mesa só com o número e sem zero", async () => {
    const { last } = setup();
    await userEvent.click(screen.getAllByRole("button", { name: "Mesa" }).at(-1)!);
    await userEvent.click(screen.getByRole("button", { name: "Configurar Mesa" }));
    const before = screen.getByRole("textbox");
    expect(before).toHaveValue("MESA");
    await userEvent.clear(before);
    expect(last()[0].label).toBe("");
    await userEvent.click(within(screen.getByRole("radiogroup", { name: "Número" })).getByRole("radio", { name: "7" }));
    expect(last()[0].show).toBe(1);
    expect(screen.getByLabelText("Folha do cupom")).toHaveTextContent(/^7/);
  });

  it("divide a linha: o bloco fica ao lado do anterior", async () => {
    const { last } = setup(blocks("mesa", "data", "linha", "texto", "itens"));
    await userEvent.click(screen.getAllByRole("button", { name: "Data e hora" }).at(-1)!);
    await userEvent.click(screen.getByRole("button", { name: "Configurar Data e hora" }));
    await userEvent.click(screen.getByRole("switch", { name: /Ao lado do bloco anterior/ }));
    expect(last()[1].join).toBe(true);
    // Lado a lado não tem alinhamento: o primeiro vai à esquerda e o último à direita.
    expect(screen.queryByRole("radiogroup", { name: "Alinhamento" })).toBeNull();
    // Texto logo depois de uma linha não tem com quem dividir.
    await userEvent.click(screen.getAllByRole("button", { name: /Data e hora/ })[0]); // volta do painel
    await userEvent.click(screen.getAllByRole("button", { name: "Texto", pressed: false }).at(-1)!);
    await userEvent.click(screen.getByRole("button", { name: "Configurar Texto" }));
    expect(screen.getByRole("switch", { name: /Ao lado do bloco anterior/ })).toBeDisabled();
  });

  it("itens: quantidade, maiúsculas, descrição, complementos, observação e separador", async () => {
    const { last } = setup();
    await userEvent.click(screen.getAllByRole("button", { name: /Itens/ }).at(-1)!);
    await userEvent.click(screen.getByRole("button", { name: "Configurar Itens" }));
    await userEvent.click(within(screen.getByRole("radiogroup", { name: "Quantidade" })).getByRole("radio", { name: "2x NOME" }));
    await userEvent.click(screen.getByRole("switch", { name: "Em maiúsculas" }));
    await userEvent.click(screen.getByRole("switch", { name: /Descrição do produto/ }));
    await userEvent.click(screen.getByRole("switch", { name: "Complementos" }));
    await userEvent.click(screen.getByRole("switch", { name: "Linha entre os itens" }));
    const obs = screen.getByRole("textbox");
    await userEvent.clear(obs);
    await userEvent.type(obs, "Atenção:");
    const b = last()[2];
    expect(b).toMatchObject({ qty: 1, lower: true, desc: true, no_options: true, no_sep: true, notes_label: "Atenção:" });
    const sheet = screen.getByLabelText("Folha do cupom");
    expect(sheet).toHaveTextContent("2x Hambúrguer da Casa");
    expect(sheet).toHaveTextContent("180g, queijo, salada e fritas");
    expect(sheet).toHaveTextContent("Atenção: sem cebola");
    expect(sheet).not.toHaveTextContent("Morango");
    await userEvent.click(screen.getByRole("switch", { name: "Observação" }));
    expect(last()[2].no_notes).toBe(true);
    expect(screen.getByLabelText("Folha do cupom")).not.toHaveTextContent("sem cebola");
  });
});

describe("lines", () => {
  const b = (type: string, join = false) => ({ type, size: 0, bold: false, invert: false, join }) as TicketBlock;
  it("junta até três blocos de texto por linha, como o servidor", () => {
    const got = lines([b("mesa"), b("data", true), b("garcom", true), b("sequencia", true), b("linha"), b("texto", true), b("itens", true)]).map((l) => l.map((x) => x.type));
    expect(got).toEqual([["mesa", "data", "garcom"], ["sequencia"], ["linha"], ["texto"], ["itens"]]);
  });
  it("cupom salvo antes (sem os campos novos) aparece igual", () => {
    render(<TicketPreview blocks={DEFAULT_TICKET} paper={80} />);
    const p = screen.getByLabelText("Prévia do cupom");
    expect(p).toHaveTextContent("MESA 07");
    expect(p).toHaveTextContent("Sequência #12");
    expect(p).toHaveTextContent("2 HAMBÚRGUER DA CASA");
    expect(p).toHaveTextContent("OBS: SEM CEBOLA");
  });
});
