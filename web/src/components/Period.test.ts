import { afterEach, describe, expect, it, vi } from "vitest";
import { PRESETS, rangeQuery, shortDate } from "./Period";

const at = (y: number, m: number, d: number) => vi.setSystemTime(new Date(y, m - 1, d, 12));
const preset = (key: string) => PRESETS.find((p) => p.key === key)!.range();

describe("períodos", () => {
  afterEach(() => vi.useRealTimers());

  it("hoje, ontem e janelas contam o dia de hoje", () => {
    vi.useFakeTimers();
    at(2026, 3, 15);
    expect(preset("hoje")).toEqual({ from: "2026-03-15", to: "2026-03-15" });
    expect(preset("ontem")).toEqual({ from: "2026-03-14", to: "2026-03-14" });
    expect(preset("7d")).toEqual({ from: "2026-03-09", to: "2026-03-15" });
    expect(preset("30d")).toEqual({ from: "2026-02-14", to: "2026-03-15" });
    expect(preset("mes")).toEqual({ from: "2026-03-01", to: "2026-03-15" });
  });

  it("atravessa mês e ano", () => {
    vi.useFakeTimers();
    at(2026, 1, 1);
    expect(preset("ontem")).toEqual({ from: "2025-12-31", to: "2025-12-31" });
    expect(preset("mes-anterior")).toEqual({ from: "2025-12-01", to: "2025-12-31" });
  });

  it("mês anterior acerta fevereiro e dia 31", () => {
    vi.useFakeTimers();
    at(2026, 3, 31);
    expect(preset("mes-anterior")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    at(2028, 3, 31);
    expect(preset("mes-anterior")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
  });

  it("monta a consulta e a data curta", () => {
    expect(rangeQuery({ from: "2026-01-02", to: "2026-01-03" })).toBe("from=2026-01-02&to=2026-01-03");
    expect(shortDate("2026-01-02")).toMatch(/02/);
  });
});
