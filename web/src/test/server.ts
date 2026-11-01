import { vi } from "vitest";
import type { User } from "../lib/api";

type Reply = { status?: number; body?: unknown } | (() => { status?: number; body?: unknown });

/** Responde às chamadas da API por "MÉTODO /caminho" e guarda o que foi pedido. */
export function fakeApi(routes: Record<string, Reply>) {
  const calls: { key: string; body?: unknown; auth: string | null }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const key = `${init.method ?? "GET"} ${url.replace(/^\/api/, "")}`;
      calls.push({ key, body: init.body ? JSON.parse(init.body as string) : undefined, auth: new Headers(init.headers).get("Authorization") });
      const route = routes[key];
      if (!route) return new Response(JSON.stringify({ error: `sem rota: ${key}` }), { status: 404 });
      const r = typeof route === "function" ? route() : route;
      const status = r.status ?? 200;
      return new Response(status === 204 ? null : JSON.stringify(r.body ?? {}), { status });
    }),
  );
  return calls;
}

export const user = (role: User["role"], over: Partial<User> = {}): User => ({ id: 1, name: "Pessoa", role, perms: [], area_id: 0, area_name: "", ...over });

export const auth = (u: User | null) => ({ user: u, loading: false, login: async () => {}, logout: () => {} });
