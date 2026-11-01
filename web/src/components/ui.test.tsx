import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Alert, Button, IconButton, Sheet, cx } from "./ui";

describe("Sheet", () => {
  const open = (extra = {}) => {
    const onClose = vi.fn();
    render(
      <Sheet open onClose={onClose} title="Cancelar mesa" kicker="Mesa 01" {...extra}>
        <p>conteúdo</p>
      </Sheet>,
    );
    return onClose;
  };

  it("fechada não mostra nada", () => {
    render(<Sheet open={false} onClose={() => {}} title="x"><p>conteúdo</p></Sheet>);
    expect(screen.queryByText("conteúdo")).toBeNull();
  });

  it("mostra título e conteúdo como diálogo", () => {
    open();
    expect(screen.getByRole("dialog", { name: "Cancelar mesa" })).toBeInTheDocument();
    expect(screen.getByText("Mesa 01")).toBeInTheDocument();
  });

  it("fecha no X e no Esc", async () => {
    const onClose = open();
    await userEvent.click(screen.getByRole("button", { name: "Fechar" }));
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("trava a rolagem do fundo enquanto aberta", () => {
    const { unmount } = render(<Sheet open onClose={() => {}} title="x"><p>c</p></Sheet>);
    expect(document.body.style.overflow).toBe("hidden");
    unmount();
    expect(document.body.style.overflow).toBe("");
  });

  it("botões extras ficam ao lado do fechar", () => {
    open({ actions: <IconButton label="Cancelar item">x</IconButton> });
    const close = screen.getByRole("button", { name: "Fechar" });
    expect(screen.getByRole("button", { name: "Cancelar item" }).parentElement).toBe(close.parentElement);
  });
});

describe("botões", () => {
  it("IconButton sempre tem nome para quem não enxerga o ícone", () => {
    render(<IconButton label="Mais ações">i</IconButton>);
    expect(screen.getByRole("button", { name: "Mais ações" })).toHaveAttribute("title", "Mais ações");
  });

  it("Button carregando não aceita outro clique", async () => {
    const click = vi.fn();
    render(<Button loading onClick={click}>Salvar</Button>);
    await userEvent.click(screen.getByRole("button"));
    expect(click).not.toHaveBeenCalled();
  });
});

describe("avisos", () => {
  it("Alert vazio não ocupa espaço", () => {
    const { container } = render(<Alert>{""}</Alert>);
    expect(container).toBeEmptyDOMElement();
  });
  it("cx ignora o que é falso", () => {
    expect(cx("a", false, null, undefined, "b")).toBe("a b");
  });
});
