import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { useAuth } from "../lib/auth";
import { auth, user } from "../test/server";
import { HistoryHub, HistoryIndex } from "./HistoryHub";

vi.mock("../lib/auth", () => ({ useAuth: vi.fn() }));

const Where = () => <p data-testid="onde">{useLocation().pathname}</p>;

function show(role: "admin" | "caixa" | "garcom", at = "/relatorios/historico") {
  vi.mocked(useAuth).mockReturnValue(auth(user(role)));
  render(
    <MemoryRouter initialEntries={[at]}>
      <Routes>
        <Route path="/relatorios/historico" element={<HistoryHub />}>
          <Route index element={<HistoryIndex />} />
          <Route path="contas" element={<p>tela contas</p>} />
          <Route path="caixas" element={<p>tela caixas</p>} />
          <Route path="transferencias" element={<p>tela transferências</p>} />
        </Route>
        <Route path="*" element={<p>início</p>} />
      </Routes>
      <Where />
    </MemoryRouter>,
  );
}

describe("Histórico", () => {
  it("gerente vê os três cards e entra em Contas", () => {
    show("admin");
    for (const name of ["Contas", "Caixas", "Transferências"]) expect(screen.getByRole("link", { name })).toBeInTheDocument();
    expect(screen.getByText("tela contas")).toBeInTheDocument();
    expect(screen.getByTestId("onde")).toHaveTextContent("/relatorios/historico/contas");
  });

  it("os cards trocam a tela e marcam o escolhido", async () => {
    show("admin");
    await userEvent.click(screen.getByRole("link", { name: "Transferências" }));
    expect(screen.getByText("tela transferências")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Transferências" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Contas" })).not.toHaveAttribute("aria-current");
  });

  it("caixa vai direto para Caixas, sem cards", () => {
    show("caixa");
    expect(screen.getByText("tela caixas")).toBeInTheDocument();
    expect(screen.queryByRole("navigation")).toBeNull();
  });

  it("perfil sem acesso volta para o início", () => {
    show("garcom");
    expect(screen.getByTestId("onde")).toHaveTextContent("/");
  });
});
