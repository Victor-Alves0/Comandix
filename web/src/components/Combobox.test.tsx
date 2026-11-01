import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { Combobox, type Option } from "./Combobox";

const options: Option<number>[] = [
  { value: 1, label: "Água com Gás" },
  { value: 2, label: "Pão de Queijo", detail: "Porções" },
  { value: 3, label: "Suco de Laranja" },
];

function setup(creatable?: (t: string) => number) {
  const onChange = vi.fn();
  function Host() {
    const [value, setValue] = useState<number | undefined>(undefined);
    return <Combobox label="Produto" options={options} value={value} creatable={creatable} onChange={(v) => { setValue(v); onChange(v); }} />;
  }
  render(<Host />);
  return { onChange, input: screen.getByRole("combobox") };
}

describe("Combobox", () => {
  it("filtra sem acento, por várias palavras e pelo detalhe", async () => {
    const { input } = setup();
    await userEvent.type(input, "agua");
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([expect.stringContaining("Água com Gás")]);
    await userEvent.clear(input);
    await userEvent.type(input, "laranja suco");
    expect(screen.getByRole("option")).toHaveTextContent("Suco de Laranja");
    await userEvent.clear(input);
    await userEvent.type(input, "porcoes");
    expect(screen.getByRole("option")).toHaveTextContent("Pão de Queijo");
  });

  it("setas e Enter escolhem", async () => {
    const { input, onChange } = setup();
    await userEvent.click(input);
    await userEvent.keyboard("{ArrowDown}{ArrowDown}{Enter}");
    expect(onChange).toHaveBeenCalledExactlyOnceWith(3);
    expect(screen.queryByRole("option")).toBeNull();
  });

  it("clique escolhe e Esc fecha sem escolher", async () => {
    const { input, onChange } = setup();
    await userEvent.click(input);
    await userEvent.keyboard("{Escape}");
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByRole("option")).toBeNull();
    await userEvent.click(input);
    await userEvent.click(screen.getByRole("option", { name: /Pão de Queijo/ }));
    expect(onChange).toHaveBeenCalledWith(2);
  });

  it("sem resultado Enter não escolhe nada", async () => {
    const { input, onChange } = setup();
    await userEvent.type(input, "xyz{Enter}");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("creatable cria o que não existe, e só isso", async () => {
    const create = vi.fn(() => 99);
    const { input, onChange } = setup(create);
    await userEvent.type(input, "PAO DE QUEIJO");
    expect(screen.getAllByRole("option")).toHaveLength(1); // já existe: não oferece criar
    await userEvent.clear(input);
    await userEvent.type(input, "Novo{Enter}");
    expect(create).toHaveBeenCalledWith("Novo");
    expect(onChange).toHaveBeenCalledWith(99);
  });
});
