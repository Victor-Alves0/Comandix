import { measure, startTelemetry } from "./telemetry";

export type Role = "admin" | "garcom" | "cozinha" | "caixa";

export type User = { id: number; name: string; role: Role; perms: Perm[]; area_id: number; area_name: string; view_areas?: number[] };
export type Area = { id: number; name: string; products: number; employees: number };

// Permissões de mesa (gerente e caixa têm todas; cada garçom tem as suas).
export type Perm = "lancar" | "transferir" | "cancelar" | "reimprimir" | "conta" | "ver_total" | "producao" | "historico" | "som";
export const PERMS: { key: Perm; label: string; hint: string }[] = [
  { key: "lancar", label: "Lançar itens", hint: "Fazer pedidos na mesa" },
  { key: "transferir", label: "Transferir itens", hint: "Passar itens ou a mesa inteira para outra" },
  { key: "cancelar", label: "Cancelar itens", hint: "Tirar itens da conta, com motivo" },
  { key: "reimprimir", label: "Reimprimir itens", hint: "Mandar de novo para a produção ou o bar" },
  { key: "conta", label: "Solicitar conta", hint: "Imprimir a conta para o cliente conferir" },
  { key: "ver_total", label: "Ver o valor da conta", hint: "Mostrar o total da mesa no celular" },
  { key: "producao", label: "Alterar a produção", hint: "Mudar o estado e recusar itens nas áreas que acompanha" },
  { key: "historico", label: "Consultar histórico temporal", hint: "Ver dias anteriores no histórico da produção" },
  { key: "som", label: "Controle de som", hint: "Mostrar o botão de ligar e desligar o som" },
];
export const can = (u: User | null, p: Perm) => !!u?.perms?.includes(p);

export type Employee = User & { username: string; active: boolean; created_at: string };

export type Product = {
  id: number;
  name: string;
  description: string;
  category: string;
  price_cents: number;
  kitchen: boolean;
  area_ids: number[]; // locais de produção; vazio não tem estados
  area_names: string[];
  active: boolean;
  printer_ids: number[];
  groups: OptionGroup[]; // complementos (ex.: Sabor)
  note_chips: string[]; // atalhos de observação; vazio usa os padrões
};

export type ProductOption = { id: number; name: string; price_cents: number };
/** price_mode "soma": a opção soma ao produto; "real": é o preço do item (com mais de uma escolha, vale a maior). */
export type OptionGroup = { id: number; name: string; min: number; max: number; price_mode: "soma" | "real"; same_price: boolean; price_cents: number; options: ProductOption[] };

export type OpenTable = {
  number: number;
  order_id: number;
  waiter_id: number;
  waiter_name: string;
  opened_at: string;
  bill_requested_at: string | null;
  last_item_at: string;
  total_cents?: number; // só chega para gerente e caixa
  item_count: number;
  ready_count: number;
};

export type Floor = { count: number; idle_minutes: number; open: OpenTable[] };

export type TableState = "livre" | "consumo" | "conta" | "ociosa";

/** Conta pedida vence ociosa; ociosa = sem pedido novo há `idle` minutos. */
export const tableState = (t: OpenTable | undefined, idle: number): TableState =>
  !t ? "livre" : t.bill_requested_at ? "conta" : minutesSince(t.last_item_at || t.opened_at) >= idle ? "ociosa" : "consumo";

export const STATE_LABEL: Record<TableState, string> = { livre: "Livre", consumo: "Consumo", conta: "Conta", ociosa: "Ociosa" };

export type ItemStatus = "pendente" | "preparando" | "pronto" | "entregue" | "cancelado";

export type OrderItem = {
  tracked: boolean; // passa por local de produção: só esses têm estados
  transferred_from?: number; // mesa de onde veio
  id: number;
  product_id: number;
  product_name: string;
  options: string; // complementos escolhidos
  quantity: number;
  canceled_qty: number;
  unit_price_cents?: number;
  notes: string;
  status: ItemStatus;
  created_by: string;
  created_at: string;
  cancel_reason?: string;
  canceled_by?: string;
  canceled_at?: string;
  launch: number; // itens enviados juntos têm o mesmo número
};

export type Payment = { method_id: number | null; method_name: string; amount_cents: number };

export type PaymentMethod = { id: number; name: string; kind: "dinheiro" | "outro"; active: boolean; position: number };

export type Settings = { table_count: number; service_percent: number; idle_minutes: number; service_auto: boolean; advance_receipt: boolean; transfer_ticket: boolean; skip_delivery: boolean; require_cash: boolean; drawer_control: boolean };

export type Order = {
  transfers?: Transfer[];
  id: number;
  table_number: number;
  waiter_name: string;
  status: "open" | "closed";
  opened_at: string;
  closed_at: string | null;
  closed_by?: string;
  payment_method: string | null;
  bill_requested_at: string | null;
  subtotal_cents?: number;
  discount_cents?: number;
  service_cents?: number;
  tip_cents?: number; // gorjeta anotada, fora do total
  total_cents?: number;
  payments?: Payment[];
  paid_cents?: number; // já pago (adiantamentos, na mesa aberta)
  advances?: Advance[];
  items: OrderItem[];
};

export type Advance = {
  id: number;
  method_name: string;
  payer_name?: string;
  amount_cents: number;
  created_by: string;
  created_at: string;
  canceled_by?: string;
  canceled_at?: string;
  cancel_reason?: string;
};

export type Transfer = {
  id: number;
  from_table: number;
  to_table: number;
  whole: boolean;
  items: { quantity: number; name: string; options?: string; notes?: string }[];
  created_by: string;
  created_at: string;
};

export type Notice = { id: number; kind: "recusado" | "pronto" | "chamado"; table_number: number; text: string; source: string; created_by: string; created_at: string };

export type KitchenRecord = {
  area_id: number;
  area_name: string;
  id: number;
  table_number: number;
  product_name: string;
  options: string;
  quantity: number;
  canceled_qty: number;
  notes: string;
  status: ItemStatus;
  created_by: string;
  created_at: string;
  ready_at: string | null;
  delivered_at: string | null;
  canceled_by: string | null;
  canceled_at: string | null;
  cancel_reason: string;
};

export type ActiveItem = {
  also?: string; // outras áreas que fazem parte do mesmo item
  area_id: number;
  area_name: string;
  transferred_from?: number;
  id: number;
  order_id: number;
  table_number: number;
  product_name: string;
  options: string;
  quantity: number;
  notes: string;
  status: ItemStatus;
  kitchen: boolean;
  created_by: string;
  created_at: string;
};

// Contas fechadas antes das formas de pagamento configuráveis guardavam só a chave.
export const PAYMENT_LABEL: Record<string, string> = { dinheiro: "Dinheiro", pix: "Pix", credito: "Crédito", debito: "Débito", outro: "Outro" };
export const paymentLabel = (k: string | null) => (k ? (PAYMENT_LABEL[k] ?? k) : "");

export type ClosedOrder = {
  id: number;
  table_number: number;
  waiter_name: string;
  payment_method: string | null;
  opened_at: string;
  closed_at: string;
  total_cents: number;
  tip_cents: number;
  item_count: number;
};

export type Bucket = { key: string; total_cents: number; count: number; parts?: Bucket[] }; // parts: vendas por complemento

export type Sales = {
  from: string;
  to: string;
  total_cents: number;
  orders: number;
  tips_cents: number;
  items: number;
  by_day: Bucket[];
  by_product: Bucket[];
  by_waiter: Bucket[];
  by_payment: Bucket[];
  series: SeriesSet;
};

export type Series = { key: string; total_cents: number; values: number[] };
/** Valores ao longo do período: por dia ou, num período de um dia só, por hora. */
export type SeriesSet = { hourly: boolean; buckets: string[]; waiter: Series[]; product: Series[]; category: Series[]; payment: Series[]; canceled: Series[] };

export type Goals = {
  daily_goal_cents: number;
  monthly_goal_cents: number;
  today_cents: number;
  month_cents: number;
  day_of_month: number;
  days_in_month: number;
};

export type PrintStyle = "destaque" | "compacto" | "grande" | "personalizado";
export type TicketBlock = {
  type: string;
  size: number;
  font?: number;
  bold: boolean;
  underline?: boolean;
  align?: number;
  center?: boolean;
  invert: boolean;
  text?: string;
  join?: boolean; // na mesma linha do bloco anterior
  label?: string; // texto antes do dado; sem ele vale o padrão ("MESA", "Sequência #")
  show?: number; // mesa: 0 "07", 1 "7"; data: 0 data e hora, 1 só hora, 2 só data
  qty?: number; // itens: 0 "2 NOME", 1 "2x NOME", 2 "NOME x2"
  lower?: boolean;
  no_options?: boolean;
  no_notes?: boolean;
  desc?: boolean;
  no_sep?: boolean;
  notes_label?: string;
  family?: string; // cupom desenhado: fonte do catálogo (GET /fonts)
  px?: number; // cupom desenhado: altura da letra em pontos da impressora (8 = 1 mm)
};
/** Cupom desenhado (como no Elementor): linhas divididas em colunas, blocos dentro das colunas. */
export type DesignCol = { width: number; valign: number; blocks: TicketBlock[] }; // width em %; valign 0 cima, 1 meio, 2 baixo
export type DesignRow = { cols: DesignCol[]; gap: number }; // gap: pontos entre as colunas
export type TicketDesign = { v: 2; rows: DesignRow[] };
export type FontFamily = { id: string; name: string; kind: string; has_bold: boolean; note?: string };
export type Printer = {
  id: number;
  name: string;
  address: string;
  paper: 58 | 80;
  style: PrintStyle; // aparência dos cupons
  layout?: TicketBlock[]; // cupom personalizado antigo, em texto da impressora
  design?: TicketDesign; // cupom personalizado desenhado: substitui o layout quando salvo
  print_orders: boolean;
  print_bills: boolean;
  active: boolean;
  product_ids: number[];
  last_status?: "ok" | "aviso" | "erro" | "fila";
  last_error?: string;
  last_at?: string;
};

/** queued: não saiu ainda, mas segue na fila da impressora e imprime sozinho quando ela voltar. */
/** waking: está na fila porque a impressora estava em economia de energia e está acordando (não é erro). */
export type PrintResult = { job_id: number; printer: string; ok: boolean; queued?: boolean; waking?: boolean; error?: string; warning?: string };
/** Na fila sem erro é só a vez dele chegar: não é problema para avisar. */
export const printFailed = (p: PrintResult) => !p.ok && (!p.queued || !!p.error);

export type QueueStatus = {
  printer_id: number;
  name: string;
  state: "ok" | "aviso" | "erro";
  message: string;
  since: string;
  queued: number;
  oldest_at: string | null;
  head_job_id: number | null;
};

export type Dashboard = {
  today: { revenue_cents: number; orders: number; items: number; avg_stay_min: number };
  last_week: { revenue_cents: number; orders: number };
  open: { tables: number; table_count: number; total_cents: number; bill_requested: number; idle: number };
  by_hour: Bucket[];
  top_products: Bucket[];
  top_waiters: Bucket[];
  payments: Bucket[];
  kitchen: {
    pending: number;
    preparing: number;
    ready: number;
    done: number;
    avg_wait_min: number;
    oldest_min: number;
    to_deliver: { table: number; product: string; qty: number; waiter: string; ready_at: string; takeaway: boolean }[];
  };
  canceled: { units: number; cents: number };
  goals: { daily_cents: number; monthly_cents: number; month_cents: number };
  cash_session: number | null;
};

export type PrintJob = {
  id: number;
  printer_id: number;
  printer_name: string;
  kind: "pedido" | "conta" | "teste";
  table_number: number | null;
  summary: string;
  status: "fila" | "ok" | "erro" | "descartado";
  error: string;
  attempts: number;
  printed_at: string | null;
  created_by: string;
  created_at: string;
};

/** Gerente e caixa lidam com dinheiro; garçom e produção não veem valores. */
export const isFinancial = (u: User | null) => u?.role === "admin" || u?.role === "caixa";

export const ROLE_LABEL: Record<Role, string> = {
  admin: "Gerente",
  garcom: "Garçom",
  cozinha: "Produção",
  caixa: "Caixa",
};

const TOKEN_KEY = "comandix.token";

startTelemetry(() => tokenStore.get());

export const tokenStore = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (t: string) => localStorage.setItem(TOKEN_KEY, t),
  clear: () => localStorage.removeItem(TOKEN_KEY),
};

/**
 * Código de um envio: 128 bits aleatórios. Usa getRandomValues porque randomUUID só existe em HTTPS,
 * e o Comandix também roda em HTTP na rede local.
 */
export function newSendKey() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
}

const PENDING_KEY = "comandix_envio_";

/** Código da ação sem resposta confirmada: o mesmo até o servidor responder, mesmo se a tela recarregar. */
export function pendingKey(scope: string) {
  const saved = localStorage.getItem(PENDING_KEY + scope);
  if (saved) return saved;
  const key = newSendKey();
  localStorage.setItem(PENDING_KEY + scope, key);
  return key;
}

/** Sem rede ou erro 5xx a ação pode ter sido gravada: o código fica para a repetição. Com 4xx foi recusada. */
export function settleKey(scope: string, e?: unknown) {
  const status = e instanceof ApiError ? e.status : 200;
  if (status >= 200 && status < 500) localStorage.removeItem(PENDING_KEY + scope);
}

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
  const method = init.method ?? "GET";
  const done = measure(method, path);
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        "X-Req-Id": done.id,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch {
    done(0);
    throw new ApiError(0, "Sem conexão com o servidor. Confira o Wi-Fi.");
  }
  done(res.status);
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

// SQLite devolve "YYYY-MM-DD HH:MM:SS" em UTC; o Go manda RFC3339, que já traz o fuso ("Z" ou "-03:00").
export const parseDate = (s: string) => new Date(s.replace(" ", "T") + (/(Z|[+-]\d\d:\d\d)$/.test(s) ? "" : "Z"));

export function since(s: string) {
  const min = Math.max(0, Math.floor((Date.now() - parseDate(s).getTime()) / 60000));
  if (min < 1) return "agora";
  if (min < 60) return `${min} min`;
  if (min < 24 * 60) return `${Math.floor(min / 60)}h${String(min % 60).padStart(2, "0")}`;
  const days = Math.floor(min / 1440);
  return days === 1 ? "1 dia" : `${days} dias`;
}

/** "há 5 min" ou "agora" (nunca "há agora"). */
export const ago = (s: string) => (since(s) === "agora" ? "agora" : `há ${since(s)}`);

export const pad = (n: number, width = 2) => String(n).padStart(width, "0");

/** Data local no formato da API (AAAA-MM-DD). */
export const isoDay = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export const clock = (s: string) => parseDate(s).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

/** Minutos desde o horário dado (para o tempo de espera na cozinha). */
export const minutesSince = (s: string) => Math.max(0, Math.floor((Date.now() - parseDate(s).getTime()) / 60000));

// Busca sem acento e sem caixa: "agua" encontra "Água".
export const normalize = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export type CashSession = {
  id: number;
  opened_by: string;
  opened_at: string;
  opening_cents: number;
  closed_by: string | null;
  closed_at: string | null;
  expected_cents: number | null;
  counted_cents: number | null;
  note: string;
};

export type CashMove = { id: number; kind: "sangria" | "suprimento"; amount_cents: number; reason: string; created_by: string; created_at: string };

export type CashSummary = {
  session: CashSession;
  orders: number;
  sales_cents: number;
  discount_cents: number;
  service_cents: number;
  canceled_units: number;
  canceled_cents: number;
  by_method: { name: string; cash: boolean; cents: number; orders: number }[];
  cash_sales_cents: number;
  supply_cents: number;
  withdraw_cents: number;
  expected_cents: number;
  tips_cents: number;
  moves: CashMove[] | null;
  open_tables: number[];
  open_cash_advance_cents: number;
};

/** "R$ 1.234,56" digitado (ou "1234,56") → centavos. */
export const toCents = (s: string) => Math.round(parseFloat(s.replace(/[^\d,.-]/g, "").replace(/\./g, "").replace(",", ".")) * 100) || 0;
