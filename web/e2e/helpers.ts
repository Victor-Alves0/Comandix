import { expect, type APIRequestContext, type Page, test as base } from "@playwright/test";

export type Api = ReturnType<typeof client>;

function client(request: APIRequestContext, token?: string) {
  const call = async <T = any>(method: string, path: string, data?: unknown, ok = true): Promise<T> => {
    const res = await request.fetch(`/api${path}`, { method, data, headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (ok && !res.ok()) throw new Error(`${method} ${path}: ${res.status()} ${await res.text()}`);
    return res.status() === 204 ? (undefined as T) : res.json();
  };
  return { token, call, get: <T = any>(p: string) => call<T>("GET", p), post: <T = any>(p: string, d: unknown = {}) => call<T>("POST", p, d) };
}

let seq = 0;

export const test = base.extend<{ api: Api; login: (page: Page, token?: string) => Promise<void> }>({
  // O Playwright começa com o cursor em (0,0), em cima do menu lateral: o menu abre por hover e cobre
  // os botões da esquerda (como "Funções" da mesa). Uma pessoa tira o mouse de lá para clicar; aqui
  // o cursor vai para o meio da tela a cada página carregada (o Chromium o põe de volta em 0,0 ao navegar).
  page: async ({ page }, use) => {
    const size = page.viewportSize();
    if (size) page.on("domcontentloaded", () => page.mouse.move(size.width / 2, size.height / 2).catch(() => {}));
    await use(page);
  },
  api:async ({ request }, use) => {
    const { token } = await client(request).post<{ token: string }>("/auth/login", { username: "admin", password: "admin123" });
    const api = client(request, token);
    // Todo teste começa do mesmo jeito: caixa aberto com R$ 100 e salão vazio.
    const cash = await api.get("/cash");
    if (cash.open) await api.post("/cash/close", { counted_cents: 0, cancel_open_tables: true });
    await api.post("/cash/open", { opening_cents: 10000 });
    await use(api);
  },
  login: async ({ api }, use) => {
    await use(async (page, token = api.token!) => {
      await page.addInitScript((t) => localStorage.setItem("comandix.token", t), token);
    });
  },
});

export { expect };

export async function product(api: Api, name: string, cents: number, areaIds: number[] = []) {
  return (await api.post<{ id: number }>("/products", { name: `${name} ${++seq}`, category: "E2E", price_cents: cents, area_ids: areaIds })) as { id: number; name: string };
}

export async function employee(request: APIRequestContext, api: Api, role: string, extra: object = {}) {
  const username = `e2e${Date.now()}${++seq}`;
  await api.post("/employees", { name: `Pessoa ${seq}`, username, password: "senha123", role, ...extra });
  const { token } = await client(request).post<{ token: string }>("/auth/login", { username, password: "senha123" });
  return token;
}

export async function launch(api: Api, table: number, ...items: { id: number; qty?: number }[]) {
  const res = await api.post(`/tables/${table}/items`, { items: items.map((i) => ({ product_id: i.id, quantity: i.qty ?? 1 })) });
  return res.order as { id: number; items: { id: number; status: string }[] };
}

export const closeCash = (api: Api) => api.post("/cash/close", { counted_cents: 0, cancel_open_tables: true });

/** Falha o teste se a página der erro de JavaScript. */
export function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  return () => expect(errors, "erros de JavaScript na página").toEqual([]);
}

/** Espera as animações de entrada terminarem: medir antes pega a tela no meio do caminho. */
export const settled = (page: Page) =>
  page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))));

export const brl = (s: string) => new RegExp(s.replace("R$ ", "R\\$\\s*"));
