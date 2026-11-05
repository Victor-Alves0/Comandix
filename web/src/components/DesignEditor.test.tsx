import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { TicketBlock, TicketDesign } from "../lib/api";
import { DEFAULT_DESIGN } from "../lib/design";
import { DesignEditor } from "./DesignEditor";

vi.mock("../lib/fonts", () => ({
  useFonts: () => [
    { id: "roboto", name: "Roboto", kind: "leitura", has_bold: true },
    { id: "oswald", name: "Oswald", kind: "condensada", has_bold: true, note: "ótima para a mesa" },
    { id: "pacifico", name: "Pacifico", kind: "manuscrita", has_bold: false },
  ],
  fontVar: (id?: string) => `"cx-${id ?? "roboto"}"`,
}));
// A prévia exata pede a imagem ao servidor; aqui só interessa a folha de edição.
vi.mock("./DesignImage", () => ({ DesignImage: () => <div aria-label="Prévia exata do cupom" /> }));

const blk = (type: string, extra: Partial<TicketBlock> = {}) => ({ type, size: 0, bold: false, invert: false, align: 0, family: "roboto", px: 24, ...extra }) as TicketBlock;
const simple: TicketDesign = {
  v: 2,
  rows: [
    { gap: 8, cols: [{ width: 100, valign: 0, blocks: [blk("mesa")] }] },
    { gap: 8, cols: [{ width: 100, valign: 0, blocks: [blk("itens")] }] },
  ],
};

function setup(value: TicketDesign = simple) {
  const onChange = vi.fn();
  render(<DesignEditor value={value} paper={80} onChange={onChange} onClose={() => {}} />);
  const last = () => onChange.mock.lastCall![0] as TicketDesign;
  const sheet = () => within(screen.getByLabelText("Folha do cupom"));
  const card = (name: string) => screen.getAllByRole("button", { name }).find((b) => !b.hasAttribute("aria-pressed"))!;
  return { onChange, last, sheet, card };
}
const shape = (d: TicketDesign) => d.rows.map((r) => r.cols.map((c) => c.blocks.map((b) => b.type)));

describe("DesignEditor", () => {
  it("abrir e fechar sem mexer não muda o cupom", () => {
    const { onChange } = setup(DEFAULT_DESIGN);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("tocar num bloco o põe numa linha nova no fim; pelo painel da coluna, entra nela", async () => {
    const { last, card } = setup();
    await userEvent.click(card("Texto"));
    expect(shape(last())).toEqual([[["mesa"]], [["itens"]], [["texto"]]]);
    // O texto novo fica escolhido; subindo para a coluna dele, dá para pôr mais blocos ali.
    expect(screen.getByRole("button", { name: "Texto", current: true })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Blocos" }));
    await userEvent.click(screen.getAllByLabelText("Coluna 1")[2]);
    await userEvent.click(screen.getByRole("button", { name: "Adicionar Garçom nesta coluna" }));
    expect(shape(last()).at(-1)).toEqual([["texto", "garcom"]]);
  });

  it("fonte pela busca, tamanho e negrito valem na hora", async () => {
    const { last, sheet } = setup();
    await userEvent.click(sheet().getByRole("button", { name: "Mesa" }));
    const font = screen.getByRole("combobox", { name: "Fonte" });
    await userEvent.click(font);
    await userEvent.type(font, "condens");
    expect(screen.queryByRole("option", { name: /Pacifico/ })).toBeNull();
    await userEvent.click(screen.getByRole("option", { name: /Oswald/ }));
    expect(last().rows[0].cols[0].blocks[0].family).toBe("oswald");

    await userEvent.click(within(screen.getByRole("radiogroup", { name: "Tamanho da letra: prontos" })).getByRole("radio", { name: "GG" }));
    expect(last().rows[0].cols[0].blocks[0].px).toBe(64);
    const n = screen.getByRole("spinbutton", { name: "Tamanho da letra (número)" });
    await userEvent.clear(n);
    await userEvent.type(n, "120");
    expect(last().rows[0].cols[0].blocks[0].px).toBe(120);
    await userEvent.clear(n);
    await userEvent.type(n, "5");
    await userEvent.tab(); // abaixo do mínimo: ao sair do campo vira o menor tamanho
    expect(last().rows[0].cols[0].blocks[0].px).toBe(14);

    await userEvent.click(screen.getByRole("button", { name: "Negrito" }));
    await userEvent.click(within(screen.getByRole("radiogroup", { name: "Alinhamento" })).getByRole("radio", { name: "Centro" }));
    expect(last().rows[0].cols[0].blocks[0]).toMatchObject({ bold: true, align: 1 });
  });

  it("fonte sem negrito próprio avisa que o Comandix engrossa", async () => {
    const { sheet } = setup({ v: 2, rows: [{ gap: 8, cols: [{ width: 100, valign: 0, blocks: [blk("texto", { family: "pacifico", bold: true }), blk("itens")] }] }] });
    await userEvent.click(sheet().getByRole("button", { name: "Texto" }));
    expect(screen.getByText(/não tem negrito próprio/)).toBeInTheDocument();
  });

  it("estrutura da linha, dividir coluna, apagar coluna e alinhamento vertical", async () => {
    const { last } = setup();
    await userEvent.click(screen.getAllByRole("button", { name: "Configurar linha" })[0]);
    await userEvent.click(within(screen.getByRole("radiogroup", { name: "Estrutura da linha" })).getByRole("radio", { name: "33% + 67%" }));
    expect(last().rows[0].cols.map((c) => c.width)).toEqual([33, 67]);
    expect(shape(last())[0]).toEqual([["mesa"], []]);

    // A coluna vazia da direita: dividir e depois apagar uma das metades.
    await userEvent.click(screen.getByLabelText("Coluna 2"));
    const panel = within(screen.getByRole("complementary", { name: "Painel do cupom" }));
    await userEvent.click(panel.getByRole("button", { name: "Dividir coluna" }));
    expect(last().rows[0].cols.map((c) => c.width)).toEqual([33, 34, 33]);
    await userEvent.click(within(screen.getByRole("radiogroup", { name: "Alinhamento vertical" })).getByRole("radio", { name: "No meio" }));
    expect(last().rows[0].cols[1].valign).toBe(1);
    // Apagada, a largura dela vai para a vizinha da esquerda (a da mesa).
    await userEvent.click(panel.getByRole("button", { name: "Apagar coluna" }));
    expect(last().rows[0].cols.map((c) => c.width)).toEqual([67, 33]);
    expect(shape(last())[0]).toEqual([["mesa"], []]);
  });

  it("a divisa entre colunas anda pelo teclado, e o desfazer volta", async () => {
    const two: TicketDesign = { v: 2, rows: [{ gap: 8, cols: [{ width: 50, valign: 0, blocks: [blk("mesa")] }, { width: 50, valign: 0, blocks: [blk("garcom")] }] }, simple.rows[1]] };
    const { last } = setup(two);
    const divider = screen.getByRole("separator", { name: "Largura das colunas 1 e 2" });
    divider.focus();
    await userEvent.keyboard("{ArrowRight}{Shift>}{ArrowRight}{/Shift}");
    expect(last().rows[0].cols.map((c) => c.width)).toEqual([56, 44]);
    await userEvent.click(screen.getByRole("button", { name: "Desfazer" }));
    expect(last().rows[0].cols.map((c) => c.width)).toEqual([51, 49]);
    await userEvent.click(screen.getByRole("button", { name: "Refazer" }));
    expect(last().rows[0].cols.map((c) => c.width)).toEqual([56, 44]);
  });

  it("os itens não saem: nem o bloco, nem a linha dele", async () => {
    const { sheet } = setup();
    await userEvent.click(sheet().getByRole("button", { name: "Itens" }));
    expect(screen.queryByRole("button", { name: "Remover Itens" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Remover bloco" })).toBeNull();
    await userEvent.click(screen.getAllByRole("button", { name: "Configurar linha" })[1]);
    expect(screen.queryByRole("button", { name: "Apagar linha" })).toBeNull();
    await userEvent.click(screen.getAllByRole("button", { name: "Configurar linha" })[0]);
    expect(screen.getByRole("button", { name: "Apagar linha" })).toBeInTheDocument();
  });

  it("itens: quantidade, maiúsculas, descrição, complementos, observação e separador", async () => {
    const { last, sheet } = setup();
    await userEvent.click(sheet().getByRole("button", { name: "Itens" }));
    await userEvent.click(within(screen.getByRole("radiogroup", { name: "Quantidade" })).getByRole("radio", { name: "2x NOME" }));
    await userEvent.click(screen.getByRole("switch", { name: "Em maiúsculas" }));
    await userEvent.click(screen.getByRole("switch", { name: /Descrição do produto/ }));
    await userEvent.click(screen.getByRole("switch", { name: "Complementos" }));
    await userEvent.click(screen.getByRole("switch", { name: "Linha entre os itens" }));
    const obs = screen.getByRole("textbox");
    await userEvent.clear(obs);
    await userEvent.type(obs, "Atenção:");
    expect(last().rows[1].cols[0].blocks[0]).toMatchObject({ qty: 1, lower: true, desc: true, no_options: true, no_sep: true, notes_label: "Atenção:" });
    const paper = screen.getByLabelText("Folha do cupom");
    expect(paper).toHaveTextContent("2x Hambúrguer da Casa");
    expect(paper).toHaveTextContent("180g, queijo, salada e fritas");
    expect(paper).toHaveTextContent("Atenção: sem cebola");
    expect(paper).not.toHaveTextContent("Morango");
  });

  it("mesa só com o número e sem zero", async () => {
    const { last, sheet } = setup();
    await userEvent.click(sheet().getByRole("button", { name: "Mesa" }));
    const label = screen.getByRole("textbox");
    expect(label).toHaveValue("MESA");
    await userEvent.clear(label);
    await userEvent.click(within(screen.getByRole("radiogroup", { name: "Número" })).getByRole("radio", { name: "7" }));
    expect(last().rows[0].cols[0].blocks[0]).toMatchObject({ label: "", show: 1 });
    expect(screen.getByLabelText("Folha do cupom")).toHaveTextContent(/^7/);
  });

  it("duplicar e apagar bloco pela barrinha dele", async () => {
    const { last, sheet } = setup();
    await userEvent.click(sheet().getByRole("button", { name: "Mesa" }));
    await userEvent.click(screen.getByRole("button", { name: "Duplicar Mesa" }));
    expect(shape(last())[0]).toEqual([["mesa", "mesa"]]);
    await userEvent.click(screen.getByRole("button", { name: "Remover Mesa" }));
    expect(shape(last())[0]).toEqual([["mesa"]]);
  });

  it("como sai no papel: troca para a prévia exata", async () => {
    setup();
    await userEvent.click(screen.getByRole("radio", { name: /Como sai no papel/ }));
    expect(screen.getByLabelText("Prévia exata do cupom")).toBeInTheDocument();
    expect(screen.queryByLabelText("Folha do cupom")).toBeNull();
  });
});
