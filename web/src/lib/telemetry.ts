// Medições do aparelho para o Debug: tempo das chamadas visto daqui (servidor + rede), do clique até a
// ação terminar, troca de tela e erros de JavaScript. Vão em lotes; se não der para enviar, somem sem atrapalhar.

type Ev = { kind: "api" | "action" | "page" | "load" | "js"; req_id?: string; name: string; ms?: number; status?: number; page?: string; detail?: string };

const MAX_QUEUE = 500;
const CLICK_WINDOW = 1500; // clique até a chamada começar: acima disso, não foi esse clique que a causou

let queue: Ev[] = [];
let getToken: () => string | null = () => null;
let started = false;
let lastClick: { label: string; at: number } | null = null;

function report(e: Ev) {
  if (queue.length < MAX_QUEUE) queue.push({ page: location.pathname, ...e });
}

function flush(keepalive = false) {
  const token = getToken();
  if (!queue.length || !token) return;
  const batch = queue;
  queue = [];
  fetch("/api/debug/client", {
    method: "POST",
    keepalive,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(batch),
  }).catch(() => {});
}

export function startTelemetry(token: () => string | null) {
  if (started) return;
  started = true;
  getToken = token;
  setInterval(flush, 10_000);
  window.addEventListener("pagehide", () => flush(true));
  document.addEventListener(
    "click",
    (e) => {
      const el = (e.target as Element | null)?.closest?.("button, a, [role=button], [role=option]");
      if (!el) return;
      const label = (el.getAttribute("aria-label") || el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 60);
      lastClick = { label: label || el.tagName.toLowerCase(), at: performance.now() };
    },
    true,
  );
  window.addEventListener("error", (e) => report({ kind: "js", name: e.message || "Erro", detail: `${e.filename}:${e.lineno}:${e.colno}\n${(e.error as Error | undefined)?.stack ?? ""}` }));
  window.addEventListener("unhandledrejection", (e) => {
    const r = e.reason as Error | undefined;
    report({ kind: "js", name: r?.message ?? String(e.reason), detail: r?.stack });
  });
  window.addEventListener("load", () =>
    setTimeout(() => {
      const nav = performance.getEntriesByType("navigation")[0];
      if (nav) report({ kind: "load", name: location.pathname, ms: nav.duration });
    }),
  );
}

/** Marca o início de uma chamada; a função devolvida fecha a medição com a situação da resposta (0 = sem conexão). */
export function measure(method: string, path: string) {
  const id = Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  const start = performance.now();
  // Só o que muda algo conta como ação do usuário; o primeiro pedido depois do clique fica com ele.
  const click = method !== "GET" && lastClick && start - lastClick.at < CLICK_WINDOW ? lastClick : null;
  if (click) lastClick = null;
  const done = (status: number) => {
    if (path.startsWith("/debug/")) return;
    const now = performance.now();
    report({ kind: "api", req_id: id, name: `${method} ${path}`, ms: now - start, status });
    if (click) report({ kind: "action", name: click.label, ms: now - click.at, status, detail: `${method} ${path}` });
  };
  done.id = id;
  return done;
}

export function trackPage(path: string) {
  const click = lastClick && performance.now() - lastClick.at < CLICK_WINDOW ? lastClick : null;
  report({ kind: "page", name: path, ms: click ? performance.now() - click.at : undefined, page: path, detail: click?.label });
}
