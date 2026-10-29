export type Role = "admin" | "garcom" | "cozinha" | "caixa";

export type User = { id: number; name: string; role: Role };

export type Employee = User & { username: string; active: boolean; created_at: string };

export type Product = {
  id: number;
  name: string;
  description: string;
  category: string;
  price_cents: number;
  kitchen: boolean;
  active: boolean;
  printer_ids: number[];
};

export type OpenTable = {
  number: number;
  order_id: number;
  waiter_id: number;
  waiter_name: string;
  opened_at: string;
  total_cents?: number; // só chega para gerente e caixa
  item_count: number;
  ready_count: number;
};

export type Floor = { count: number; open: OpenTable[] };

export type ItemStatus = "pendente" | "preparando" | "pronto" | "entregue" | "cancelado";

export type OrderItem = {
  id: number;
  product_id: number;
  product_name: string;
  quantity: number;
  unit_price_cents?: number;
  notes: string;
  status: ItemStatus;
  created_by: string;
  created_at: string;
};

export type Order = {
  id: number;
  table_number: number;
  waiter_name: string;
  status: "open" | "closed";
  opened_at: string;
  closed_at: string | null;
  payment_method: PaymentMethod | null;
  total_cents?: number;
  items: OrderItem[];
};

export type ActiveItem = {
  id: number;
  order_id: number;
  table_number: number;
  product_name: string;
  quantity: number;
  notes: string;
  status: ItemStatus;
  kitchen: boolean;
  created_by: string;
  created_at: string;
};

export type PaymentMethod = "dinheiro" | "pix" | "credito" | "debito";
export const PAYMENT_LABEL: Record<string, string> = { dinheiro: "Dinheiro", pix: "Pix", credito: "Crédito", debito: "Débito", outro: "Outro" };

export type ClosedOrder = {
  id: number;
  table_number: number;
  waiter_name: string;
  payment_method: PaymentMethod | null;
  opened_at: string;
  closed_at: string;
  total_cents: number;
  item_count: number;
};

export type Bucket = { key: string; total_cents: number; count: number };

export type Sales = {
  from: string;
  to: string;
  total_cents: number;
  orders: number;
  items: number;
  by_day: Bucket[];
  by_product: Bucket[];
  by_waiter: Bucket[];
  by_payment: Bucket[];
};

export type Goals = {
  daily_goal_cents: number;
  monthly_goal_cents: number;
  today_cents: number;
  month_cents: number;
  day_of_month: number;
  days_in_month: number;
};

export type Printer = {
  id: number;
  name: string;
  address: string;
  paper: 58 | 80;
  print_orders: boolean;
  print_bills: boolean;
  active: boolean;
  product_ids: number[];
  last_status?: "ok" | "erro";
  last_error?: string;
  last_at?: string;
};

export type PrintResult = { job_id: number; printer: string; ok: boolean; error?: string };

export type PrintJob = {
  id: number;
  printer_id: number;
  printer_name: string;
  kind: "pedido" | "conta" | "teste";
  table_number: number | null;
  summary: string;
  status: "ok" | "erro";
  error: string;
  created_by: string;
  created_at: string;
};

/** Gerente e caixa lidam com dinheiro; garçom e cozinha não veem valores. */
export const isFinancial = (u: User | null) => u?.role === "admin" || u?.role === "caixa";

export const ROLE_LABEL: Record<Role, string> = {
  admin: "Gerente",
  garcom: "Garçom",
  cozinha: "Cozinha",
  caixa: "Caixa",
};

const TOKEN_KEY = "comandix.token";

export const tokenStore = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (t: string) => localStorage.setItem(TOKEN_KEY, t),
  clear: () => localStorage.removeItem(TOKEN_KEY),
};

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

// Avisado pelo AuthProvider: sessão expirada em qualquer chamada leva de volta ao login.
let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn: () => void) => (onUnauthorized = fn);

export async function api<T = unknown>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const token = tokenStore.get();
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: init.method ?? "GET",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch {
    throw new ApiError(0, "Sem conexão com o servidor. Confira o Wi-Fi.");
  }
  if (res.status === 401 && path !== "/auth/login") {
    tokenStore.clear();
    onUnauthorized();
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError(res.status, data.error ?? "Falha na comunicação com o servidor");
  }
  return res.status === 204 ? (undefined as T) : res.json();
}

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
export const money = (cents: number) => brl.format(cents / 100);

// SQLite devolve "YYYY-MM-DD HH:MM:SS" em UTC.
export const parseDate = (s: string) => new Date(s.replace(" ", "T") + (s.endsWith("Z") ? "" : "Z"));

export function since(s: string) {
  const min = Math.max(0, Math.floor((Date.now() - parseDate(s).getTime()) / 60000));
  if (min < 1) return "agora";
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)}h${String(min % 60).padStart(2, "0")}`;
}

export const pad = (n: number, width = 2) => String(n).padStart(width, "0");

/** Data local no formato da API (AAAA-MM-DD). */
export const isoDay = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export const clock = (s: string) => parseDate(s).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

/** Minutos desde o horário dado (para o tempo de espera na cozinha). */
export const minutesSince = (s: string) => Math.max(0, Math.floor((Date.now() - parseDate(s).getTime()) / 60000));

// Busca sem acento e sem caixa: "agua" encontra "Água".
export const normalize = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
