import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { TicketBlock } from "../lib/api";
import { DEFAULT_TICKET, TicketEditor } from "./TicketEditor";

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
});
