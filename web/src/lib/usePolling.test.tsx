import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePolling } from "./usePolling";

function Show({ load, ms }: { load: () => Promise<string>; ms: number }) {
  const { data, error } = usePolling(load, ms);
  return <p>{error ? `erro:${error}` : (data ?? "carregando")}</p>;
}

const tick = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
const setVisibility = (v: "visible" | "hidden") => {
  Object.defineProperty(document, "visibilityState", { value: v, configurable: true });
  document.dispatchEvent(new Event("visibilitychange"));
};

describe("usePolling", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    setVisibility("visible");
    vi.useRealTimers();
  });

  it("carrega na hora e repete no intervalo", async () => {
    const load = vi.fn(async () => "um");
    render(<Show load={load} ms={1000} />);
    await tick();
    expect(screen.getByText("um")).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(1);
    await tick(3000);
    expect(load).toHaveBeenCalledTimes(4);
  });

  it("erro aparece e some quando volta a funcionar, sem perder o último dado", async () => {
    let fail = true;
    render(<Show load={async () => { if (fail) throw new Error("fora"); return "ok"; }} ms={1000} />);
    await tick();
    expect(screen.getByText("erro:fora")).toBeInTheDocument();
    fail = false;
    await tick(1000);
    expect(screen.getByText("ok")).toBeInTheDocument();
  });

  it("não gasta rede com a aba escondida e atualiza ao voltar", async () => {
    const load = vi.fn(async () => "x");
    render(<Show load={load} ms={1000} />);
    await tick();
    setVisibility("hidden");
    await tick(5000);
    expect(load).toHaveBeenCalledTimes(1);
    setVisibility("visible");
    await tick();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("para ao sair da tela", async () => {
    const load = vi.fn(async () => "x");
    const { unmount } = render(<Show load={load} ms={1000} />);
    await tick();
    unmount();
    await tick(5000);
    expect(load).toHaveBeenCalledTimes(1);
  });
});
