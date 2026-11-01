import { act, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAuth } from "../lib/auth";
import { auth, fakeApi, user } from "../test/server";
import { CashGate } from "./CashGate";

vi.mock("../lib/auth", () => ({ useAuth: vi.fn() }));

const show = (role: "admin" | "caixa" | "garcom" | "cozinha") => {
  vi.mocked(useAuth).mockReturnValue(auth(user(role)));
  return render(
    <MemoryRouter>
      <CashGate>
        <p>mesas</p>
      </CashGate>
    </MemoryRouter>,
  );
};

describe("CashGate", () => {
  afterEach(() => vi.unstubAllGlobals());
  beforeEach(() => {
    vi.resetModules();
  });

  it("caixa fechado esconde a tela para todos os perfis", async () => {
    fakeApi({ "GET /cash/state": { body: { closed: true } } });
    for (const role of ["admin", "caixa", "garcom", "cozinha"] as const) {
      const { unmount } = show(role);
      expect(await screen.findByRole("heading", { name: "Caixa fechado" })).toBeInTheDocument();
      expect(screen.queryByText("mesas")).not.toBeInTheDocument();
      unmount();
    }
  });

  it("só quem lida com dinheiro vê Abrir caixa", async () => {
    fakeApi({ "GET /cash/state": { body: { closed: true } } });
    for (const [role, visible] of [["admin", true], ["caixa", true], ["garcom", false], ["cozinha", false]] as const) {
      const { unmount } = show(role);
      await screen.findByRole("heading", { name: "Caixa fechado" });
      const link = screen.queryByRole("link", { name: "Abrir caixa" });
      if (visible) expect(link).toHaveAttribute("href", "/caixa");
      else expect(link).toBeNull();
      unmount();
    }
  });

  it("caixa aberto mostra a tela", async () => {
    fakeApi({ "GET /cash/state": { body: { closed: false } } });
    show("garcom");
    expect(await screen.findByText("mesas")).toBeInTheDocument();
    expect(screen.queryByText("Caixa fechado")).toBeNull();
  });

  it("servidor fora do ar não troca a tela por um falso caixa fechado", async () => {
    fakeApi({ "GET /cash/state": { status: 500, body: { error: "falhou" } } });
    show("garcom");
    expect(await screen.findByText("mesas")).toBeInTheDocument();
  });

  it("fechar o caixa com a tela aberta troca sozinho, e abrir volta", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let closed = false;
      fakeApi({ "GET /cash/state": () => ({ body: { closed } }) });
      show("caixa");
      await waitFor(() => expect(screen.getByText("mesas")).toBeInTheDocument());
      closed = true;
      await act(() => vi.advanceTimersByTimeAsync(5000));
      expect(screen.getByRole("heading", { name: "Caixa fechado" })).toBeInTheDocument();
      expect(screen.queryByText("mesas")).toBeNull();
      closed = false;
      await act(() => vi.advanceTimersByTimeAsync(5000));
      expect(screen.getByText("mesas")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});
