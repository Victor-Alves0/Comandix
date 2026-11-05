import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeApi, user } from "../test/server";
import { ApiError, ago, newSendKey, pendingKey, settleKey, api, can, clock, isFinancial, isoDay, minutesSince, money, normalize, pad, parseDate, paymentLabel, printFailed, setUnauthorizedHandler, since, tableState, toCents, tokenStore, type OpenTable } from "./api";

const realCrypto = globalThis.crypto;
const nbsp = (s: string) => s.replace(/ /g, " ");
const minutesAgo = (m: number) => new Date(Date.now() - m * 60000).toISOString().replace(/\.\d+Z$/, "Z");

describe("dinheiro", () => {
  it.each([
    [0, "R$ 0,00"],
    [5, "R$ 0,05"],
    [700, "R$ 7,00"],
    [123456, "R$ 1.234,56"],
    [-100, "-R$ 1,00"],
  ])("money(%i) = %s", (cents, text) => expect(nbsp(money(cents))).toBe(text));

  it.each([
    ["7", 700],
    ["7,5", 750],
    ["7,50", 750],
    ["1.234,56", 123456],
    ["R$ 10,00", 1000],
    ["0,07", 7],
    ["0,29", 29], // 0,29 × 100 em ponto flutuante dá 28,999…
    ["1,15", 115],
  ])("toCents(%j) = %i", (text, cents) => expect(toCents(text)).toBe(cents));

  it.each(["", "abc", ","])("toCents(%j) sem número vale zero", (text) => expect(toCents(text)).toBe(0));
});

describe("datas", () => {
  it("entende os dois formatos que o banco devolve como UTC", () => {
    const iso = "2026-11-01T13:40:00.000Z";
    expect(parseDate("2026-11-01 13:40:00").toISOString()).toBe(iso);
    expect(parseDate("2026-11-01T13:40:00Z").toISOString()).toBe(iso);
    expect(parseDate("2026-11-01T10:40:00-03:00").toISOString()).toBe(iso);
    expect(parseDate("2026-11-01T10:40:00.123456-03:00").toISOString()).toBe("2026-11-01T13:40:00.123Z");
  });

  it.each([
    [0, "agora"],
    [5, "5 min"],
    [59, "59 min"],
    [60, "1h00"],
    [125, "2h05"],
    [1439, "23h59"],
    [1440, "1 dia"],
    [2880, "2 dias"],
  ])("since %i minutos = %s", (m, text) => expect(since(minutesAgo(m))).toBe(text));

  it("nunca escreve 'há agora'", () => {
    expect(ago(minutesAgo(0))).toBe("agora");
    expect(ago(minutesAgo(5))).toBe("há 5 min");
  });

  it("relógio adiantado não vira tempo negativo", () => {
    expect(since(minutesAgo(-30))).toBe("agora");
    expect(minutesSince(minutesAgo(-30))).toBe(0);
  });

  it("isoDay usa a data local, não a UTC", () => {
    expect(isoDay(new Date(2026, 0, 5, 23, 30))).toBe("2026-01-05");
  });

  it("clock mostra hora e minuto", () => {
    expect(clock("2026-11-01T13:40:00Z")).toMatch(/^\d{2}:40$/);
  });
});

describe("texto", () => {
  it("busca sem acento e sem caixa", () => {
    expect(normalize("ÁGUA com Gás")).toBe("agua com gas");
    expect(normalize("Pão")).toBe(normalize("pao"));
  });
  it("pad", () => {
    expect(pad(7)).toBe("07");
    expect(pad(120)).toBe("120");
  });
  it("paymentLabel", () => {
    expect(paymentLabel("pix")).toBe("Pix");
    expect(paymentLabel("Vale")).toBe("Vale");
    expect(paymentLabel(null)).toBe("");
  });
});

describe("regras de perfil", () => {
  it("só gerente e caixa lidam com dinheiro", () => {
    expect(isFinancial(user("admin"))).toBe(true);
    expect(isFinancial(user("caixa"))).toBe(true);
    expect(isFinancial(user("garcom"))).toBe(false);
    expect(isFinancial(user("cozinha"))).toBe(false);
    expect(isFinancial(null)).toBe(false);
  });
  it("can olha as permissões", () => {
    expect(can(user("garcom", { perms: ["lancar"] }), "lancar")).toBe(true);
    expect(can(user("garcom"), "lancar")).toBe(false);
    expect(can(null, "lancar")).toBe(false);
  });
  it("printFailed: na fila sem erro não é falha", () => {
    const base = { job_id: 1, printer: "x" };
    expect(printFailed({ ...base, ok: true })).toBe(false);
    expect(printFailed({ ...base, ok: false, queued: true })).toBe(false);
    expect(printFailed({ ...base, ok: false, queued: true, error: "sem papel" })).toBe(true);
    expect(printFailed({ ...base, ok: false, queued: true, waking: true })).toBe(false);
    expect(printFailed({ ...base, ok: false })).toBe(true);
  });
});

describe("estado da mesa", () => {
  const table = (over: Partial<OpenTable>) => ({ number: 1, order_id: 1, waiter_id: 1, waiter_name: "", opened_at: minutesAgo(5), bill_requested_at: null, last_item_at: minutesAgo(5), item_count: 1, ready_count: 0, ...over }) as OpenTable;
  it("livre, consumo, conta e ociosa", () => {
    expect(tableState(undefined, 40)).toBe("livre");
    expect(tableState(table({}), 40)).toBe("consumo");
    expect(tableState(table({ last_item_at: minutesAgo(41) }), 40)).toBe("ociosa");
    expect(tableState(table({ bill_requested_at: minutesAgo(1) }), 40)).toBe("conta");
    expect(tableState(table({ bill_requested_at: minutesAgo(1), last_item_at: minutesAgo(99) }), 40)).toBe("conta");
  });
});

describe("chamadas à API", () => {
  afterEach(() => {
    setUnauthorizedHandler(() => {});
    vi.unstubAllGlobals();
  });

  it("manda o token, o corpo e devolve o JSON", async () => {
    tokenStore.set("abc");
    const calls = fakeApi({ "POST /x": { body: { ok: 1 } } });
    await expect(api("/x", { method: "POST", body: { a: 1 } })).resolves.toEqual({ ok: 1 });
    expect(calls[0]).toMatchObject({ key: "POST /x", body: { a: 1 }, auth: "Bearer abc" });
  });

  it("sem login não manda Authorization", async () => {
    const calls = fakeApi({ "GET /x": {} });
    await api("/x");
    expect(calls[0].auth).toBeNull();
  });

  it("204 não tenta ler o corpo", async () => {
    fakeApi({ "DELETE /x": { status: 204 } });
    await expect(api("/x", { method: "DELETE" })).resolves.toBeUndefined();
  });

  it("erro da API vem com a mensagem do servidor e o status", async () => {
    fakeApi({ "GET /x": { status: 409, body: { error: "caixa fechado" } } });
    const err = await api("/x").catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 409, message: "caixa fechado" });
  });

  it("erro sem JSON tem mensagem própria", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>", { status: 502 })));
    await expect(api("/x")).rejects.toThrow("Falha na comunicação");
  });

  it("sem rede avisa para conferir o Wi-Fi e mantém o login", async () => {
    tokenStore.set("abc");
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("failed"); }));
    await expect(api("/x")).rejects.toThrow("Wi-Fi");
    expect(tokenStore.get()).toBe("abc");
  });

  it("401 limpa o login e avisa o app", async () => {
    tokenStore.set("abc");
    const out = vi.fn();
    setUnauthorizedHandler(out);
    fakeApi({ "GET /x": { status: 401, body: { error: "sessão expirada" } } });
    await expect(api("/x")).rejects.toThrow("sessão expirada");
    expect(tokenStore.get()).toBeNull();
    expect(out).toHaveBeenCalledOnce();
  });

  it("senha errada no login não conta como sessão expirada", async () => {
    const out = vi.fn();
    setUnauthorizedHandler(out);
    fakeApi({ "POST /auth/login": { status: 401, body: { error: "inválidos" } } });
    await expect(api("/auth/login", { method: "POST", body: {} })).rejects.toThrow("inválidos");
    expect(out).not.toHaveBeenCalled();
  });

  it("403 não derruba o login", async () => {
    tokenStore.set("abc");
    fakeApi({ "GET /x": { status: 403, body: { error: "sem permissão" } } });
    await expect(api("/x")).rejects.toThrow("sem permissão");
    expect(tokenStore.get()).toBe("abc");
  });
});

describe("código de envio", () => {
  it("tem 128 bits em hexadecimal, no formato que o servidor aceita", () => {
    expect(newSendKey()).toMatch(/^[0-9a-f]{32}$/);
  });
  it("não repete", () => {
    const keys = new Set(Array.from({ length: 10000 }, newSendKey));
    expect(keys.size).toBe(10000);
  });
  it("funciona sem HTTPS: não depende de randomUUID", () => {
    vi.stubGlobal("crypto", { getRandomValues: (a: Uint8Array<ArrayBuffer>) => realCrypto.getRandomValues(a) });
    expect(newSendKey()).toHaveLength(32);
    vi.unstubAllGlobals();
  });
});

describe("código de ação sem resposta", () => {
  it("continua o mesmo até o servidor responder", () => {
    localStorage.clear();
    const key = pendingKey("x");
    expect(pendingKey("x")).toBe(key);
    expect(pendingKey("y")).not.toBe(key);
  });
  it("sem rede ou com erro do servidor, fica: a ação pode ter sido gravada", () => {
    localStorage.clear();
    const key = pendingKey("x");
    settleKey("x", new ApiError(0, "sem rede"));
    settleKey("x", new ApiError(500, "falha"));
    expect(pendingKey("x")).toBe(key);
  });
  it("com sucesso ou recusa, libera: a próxima ação é outra", () => {
    for (const e of [undefined, new ApiError(400, "inválido"), new ApiError(422, "confira")]) {
      localStorage.clear();
      const key = pendingKey("x");
      settleKey("x", e);
      expect(pendingKey("x")).not.toBe(key);
    }
  });
});
