import { ArrowLeft, RefreshCw, Search } from "lucide-react";
import { Fragment, useState } from "react";
import { Link } from "react-router";
import { Alert, Button, DeleteButton, Loading, PageHeader, Switch, Tabs, Tag, cx, useToast } from "../components/ui";
import { Combobox } from "../components/Combobox";
import { api } from "../lib/api";
import { usePolling } from "../lib/usePolling";

type Stat = { name: string; kind: string; count: number; refused: number; failed: number; avg: number; p50: number; p95: number; max: number; client_avg: number; client_p95: number; last_at: number };
type System = {
  uptime_seconds: number;
  goroutines: number;
  go: string;
  memory_bytes: number;
  memory_system_bytes: number;
  gc_runs: number;
  gc_pause_ms: number;
  db_bytes: number;
  debug_bytes: number;
  db_in_use: number;
  db_wait_count: number;
  db_wait_ms: number;
  stored: number;
  keep: number;
  dropped: number;
};
type Summary = { hours: number; endpoints: Stat[]; total: { count: number; refused: number; failed: number; slow: number; problems: number; listed: number; avg: number; p50: number; p95: number }; system: System };
type Event = { id: number; at: number; kind: string; req_id?: string; method?: string; name: string; path?: string; status: number; ms: number; client_ms?: number; user?: string; page?: string; detail?: string };

const KINDS: Record<string, string> = { api: "Chamada", action: "Ação", page: "Tela", load: "Carregamento", print: "Impressão", js: "Erro de tela", net: "Sem rede", panic: "Defeito" };
const PERIODS = [
  { hours: 1, label: "1 h" },
  { hours: 24, label: "24 h" },
  { hours: 168, label: "7 dias" },
  { hours: 720, label: "30 dias" },
];

const ms = (v?: number) => (v === undefined || v === null ? "—" : v >= 1000 ? `${(v / 1000).toFixed(2).replace(".", ",")} s` : v >= 10 ? `${Math.round(v)} ms` : `${v.toFixed(1).replace(".", ",")} ms`);
const speed = (v = 0) => (v >= 1000 ? "text-accent" : v >= 300 ? "text-warning" : "text-fg-muted");
const bytes = (v: number) => (v >= 1 << 30 ? `${(v / (1 << 30)).toFixed(2)} GB` : v >= 1 << 20 ? `${(v / (1 << 20)).toFixed(1)} MB` : `${Math.round(v / 1024)} KB`);
const when = (at: number) => new Date(at).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
const short = (name: string) => name.replace("/api/", "/");
const uptime = (s: number) => (s >= 86400 ? `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h` : s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}min` : `${Math.floor(s / 60)} min`);

export function Debug() {
  const [tab, setTab] = useState<"tempos" | "historico" | "erros" | "sistema">("tempos");
  const [hours, setHours] = useState(24);
  const [search, setSearch] = useState("");
  const { data, error, refresh } = usePolling(() => api<Summary>(`/debug/summary?hours=${hours}`), 5000);
  const pick = (h: number) => {
    setHours(h);
    setTimeout(refresh);
  };

  return (
    <>
      <Link to="/gestao/geral" className="label mb-6 inline-flex items-center gap-2 text-fg-faint transition-colors hover:text-fg">
        <ArrowLeft size={14} /> Geral
      </Link>
      <PageHeader kicker="Gestão" title="Debug" />
      <Alert>{error}</Alert>

      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <Tabs
          value={tab}
          onChange={setTab}
          options={[
            { value: "tempos", label: "Tempos" },
            { value: "historico", label: "Histórico" },
            { value: "erros", label: "Erros", count: data?.total.listed },
            { value: "sistema", label: "Sistema" },
          ]}
        />
        {tab === "tempos" && (
          <div className="flex border border-line">
            {PERIODS.map((p) => (
              <button key={p.hours} onClick={() => pick(p.hours)} className={cx("label px-3 py-2 text-[0.58rem]", hours === p.hours ? "bg-surface-3 text-fg" : "text-fg-faint hover:text-fg-muted")}>
                {p.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {!data ? (
        <Loading />
      ) : tab === "tempos" ? (
        <Times data={data} onOpen={(name) => (setSearch(name), setTab("historico"))} />
      ) : tab === "sistema" ? (
        <SystemInfo system={data.system} />
      ) : (
        <History key={tab} errorsOnly={tab === "erros"} initial={tab === "historico" ? search : ""} />
      )}
    </>
  );
}

function Tile({ label, value, detail, tone = "text-fg" }: { label: string; value: string; detail?: string; tone?: string }) {
  return (
    <div className="border-line p-4 not-last:border-r max-sm:nth-2:border-r-0 max-sm:nth-[-n+2]:border-b">
      <p className="label text-[0.56rem] text-fg-faint">{label}</p>
      <p className={cx("mt-1.5 font-display text-2xl font-light tabular-nums", tone)}>{value}</p>
      {detail && <p className="mt-0.5 text-[0.7rem] text-fg-faint">{detail}</p>}
    </div>
  );
}

function Times({ data, onOpen }: { data: Summary; onOpen: (name: string) => void }) {
  const [group, setGroup] = useState<"api" | "action" | "page" | "print">("api");
  const { total } = data;
  const list = data.endpoints.filter((e) => e.kind === group);
  const server = group === "api" || group === "print";
  const client = group !== "print";
  return (
    <>
      <div className="mb-8 grid grid-cols-2 border border-line sm:grid-cols-4">
        <Tile label="Chamadas" value={total.count.toLocaleString("pt-BR")} detail={`${total.refused} recusadas`} />
        <Tile label="Tempo típico" value={ms(total.p50)} detail={`média ${ms(total.avg)}`} />
        <Tile label="95% abaixo de" value={ms(total.p95)} detail={`${total.slow} acima de 1 s`} tone={speed(total.p95)} />
        <Tile label="Erros" value={String(total.problems)} detail={`${total.failed} defeitos no servidor`} tone={total.problems ? "text-accent" : "text-success"} />
      </div>

      <div className="mb-3 flex flex-wrap gap-1.5">
        {(["api", "action", "page", "print"] as const).map((g) => (
          <button key={g} onClick={() => setGroup(g)} className={cx("border px-2.5 py-1.5 text-xs transition-colors", group === g ? "border-accent bg-accent/15 text-accent" : "border-line text-fg-faint hover:text-fg-muted")}>
            {{ api: "Endpoints", action: "Ações do usuário", page: "Telas", print: "Impressoras" }[g]}
          </button>
        ))}
      </div>

      {list.length === 0 ? (
        <p className="border-y border-line py-6 text-sm text-fg-faint">Nada medido neste período.</p>
      ) : (
        <div className="overflow-x-auto border-y border-line">
          <table className="w-full min-w-[46rem] text-sm">
            <thead className="label text-[0.56rem] text-fg-faint">
              <tr className="border-b border-line text-right">
                <th className="px-3 py-3 text-left font-normal">{{ api: "Endpoint", action: "Ação", page: "Tela", print: "Impressora" }[group]}</th>
                <th className="px-3 font-normal">Vezes</th>
                <th className="px-3 font-normal">Erros</th>
                {server && <th className="px-3 font-normal">Típico</th>}
                {server && <th className="px-3 font-normal">95%</th>}
                {server && <th className="px-3 font-normal">Máximo</th>}
                {client && <th className="px-3 font-normal">No aparelho</th>}
                {client && <th className="px-3 font-normal">95% aparelho</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {list.map((e) => (
                <tr key={e.name} onClick={() => onOpen(e.name.split(" ").pop()!)} className="cursor-pointer text-right tabular-nums transition-colors hover:bg-surface-1/70">
                  <td className="max-w-[24rem] truncate px-3 py-2.5 text-left font-mono text-xs text-fg" title={e.name}>
                    {short(e.name)}
                  </td>
                  <td className="px-3 text-fg-muted">{e.count}</td>
                  <td className={cx("px-3", e.failed ? "text-accent" : e.refused ? "text-warning" : "text-fg-faint")}>{e.failed + e.refused || "—"}</td>
                  {server && <td className={cx("px-3", speed(e.p50))}>{ms(e.p50)}</td>}
                  {server && <td className={cx("px-3", speed(e.p95))}>{ms(e.p95)}</td>}
                  {server && <td className={cx("px-3", speed(e.max))}>{ms(e.max)}</td>}
                  {client && <td className={cx("px-3", speed(e.client_avg))}>{e.client_avg ? ms(e.client_avg) : "—"}</td>}
                  {client && <td className={cx("px-3", speed(e.client_p95))}>{e.client_p95 ? ms(e.client_p95) : "—"}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-3 text-xs text-fg-faint">Os mais lentos primeiro. Clique para ver cada vez que aconteceu. A diferença entre o aparelho e o servidor é a rede.</p>
    </>
  );
}

function History({ errorsOnly, initial }: { errorsOnly: boolean; initial: string }) {
  const toast = useToast();
  const [q, setQ] = useState(initial);
  const [kind, setKind] = useState("");
  const [slowest, setSlowest] = useState(false);
  const [limit, setLimit] = useState(200);
  const [open, setOpen] = useState<number | null>(null);
  const query = new URLSearchParams({ limit: String(limit) });
  if (q.trim()) query.set("q", q.trim());
  if (kind) query.set("kind", kind);
  if (errorsOnly) query.set("errors", "1");
  if (slowest) query.set("order", "slow");
  const { data, error, refresh } = usePolling(() => api<Event[]>(`/debug/events?${query}`), 5000);

  return (
    <>
      <Alert>{error}</Alert>
      <div className="mb-4 grid gap-2 md:grid-cols-[minmax(0,1fr)_14rem_auto_auto] md:items-center">
        <label className="flex h-12 items-center gap-3 border border-line bg-surface-2 px-3.5 focus-within:border-accent">
          <Search size={15} className="text-fg-faint" />
          <input value={q} onChange={(e) => (setQ(e.target.value), setTimeout(refresh))} placeholder="Rota, usuário, tela ou erro" className="h-full min-w-0 flex-1 bg-transparent outline-none placeholder:text-fg-faint" />
        </label>
        <Combobox<string>
          label="Tipo"
          options={[{ value: "", label: "Todos os tipos" }, ...Object.entries(KINDS).map(([value, label]) => ({ value, label }))]}
          value={kind}
          onChange={(k) => (setKind(k), setTimeout(refresh))}
        />
        <label className="flex items-center gap-2 px-1 text-sm text-fg-muted">
          <Switch checked={slowest} onChange={(v) => (setSlowest(v), setTimeout(refresh))} label="Mais lentos primeiro" /> Mais lentos
        </label>
        <div className="flex items-center gap-2">
          <Button variant="outline" className="h-12" onClick={() => refresh()}>
            <RefreshCw size={14} /> Atualizar
          </Button>
          <DeleteButton
            what="todo o histórico do debug"
            onConfirm={async () => {
              await api("/debug/events", { method: "DELETE" });
              toast("Histórico do debug apagado");
              refresh();
            }}
          />
        </div>
      </div>

      {!data ? (
        <Loading />
      ) : data.length === 0 ? (
        <p className="border-y border-line py-6 text-sm text-fg-faint">{errorsOnly ? "Nenhum erro registrado." : "Nada encontrado."}</p>
      ) : (
        <div className="overflow-x-auto border-y border-line">
          <table className="w-full min-w-[56rem] text-sm">
            <thead className="label text-[0.56rem] text-fg-faint">
              <tr className="border-b border-line text-left">
                <th className="px-3 py-3 font-normal">Quando</th>
                <th className="px-3 font-normal">Tipo</th>
                <th className="px-3 font-normal">O quê</th>
                <th className="px-3 text-right font-normal">Situação</th>
                <th className="px-3 text-right font-normal">Servidor</th>
                <th className="px-3 text-right font-normal">Aparelho</th>
                <th className="px-3 font-normal">Quem</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.map((e) => {
                const bad = e.status >= 400 || ["panic", "js", "net"].includes(e.kind);
                return (
                  <Fragment key={e.id}>
                    <tr onClick={() => setOpen(open === e.id ? null : e.id)} className="cursor-pointer transition-colors hover:bg-surface-1/70">
                      <td className="px-3 py-2.5 whitespace-nowrap text-xs text-fg-faint tabular-nums">{when(e.at)}</td>
                      <td className="px-3">
                        <Tag tone={bad ? "accent" : "muted"}>{KINDS[e.kind] ?? e.kind}</Tag>
                      </td>
                      <td className="max-w-[26rem] truncate px-3 font-mono text-xs" title={e.name}>
                        {e.method && <span className="text-fg-faint">{e.method} </span>}
                        {short(e.name)}
                      </td>
                      <td className={cx("px-3 text-right tabular-nums", e.status >= 500 ? "text-accent" : e.status >= 400 ? "text-warning" : "text-fg-faint")}>{e.status || "—"}</td>
                      <td className={cx("px-3 text-right tabular-nums", speed(e.ms))}>{e.kind === "api" || e.kind === "panic" || e.kind === "print" ? ms(e.ms) : "—"}</td>
                      <td className={cx("px-3 text-right tabular-nums", speed(e.client_ms))}>{ms(e.client_ms)}</td>
                      <td className="max-w-[9rem] truncate px-3 text-xs text-fg-muted">{e.user || "—"}</td>
                    </tr>
                    {open === e.id && (
                      <tr className="bg-surface-1/60">
                        <td colSpan={7} className="px-3 py-3 text-xs text-fg-muted">
                          {e.path && <p>Endereço: <span className="font-mono">{e.path}</span></p>}
                          {e.page && <p>Tela: <span className="font-mono">{e.page}</span></p>}
                          {e.client_ms !== undefined && e.kind === "api" && <p>Rede e navegador: {ms(Math.max(0, e.client_ms - e.ms))}</p>}
                          {e.req_id && <p>Identificador: <span className="font-mono">{e.req_id}</span></p>}
                          {e.detail ? <pre className="mt-2 max-h-72 overflow-auto border-l-2 border-accent bg-ink/60 p-3 font-mono whitespace-pre-wrap text-fg">{e.detail}</pre> : !e.path && !e.page && <p>Sem mais detalhes.</p>}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {data && data.length >= limit && (
        <Button variant="outline" className="mt-4" onClick={() => (setLimit(limit + 500), setTimeout(refresh))}>
          Carregar mais
        </Button>
      )}
    </>
  );
}

function SystemInfo({ system: s }: { system: System }) {
  const rows: [string, string, string?][] = [
    ["Ligado há", uptime(s.uptime_seconds)],
    ["Memória em uso", bytes(s.memory_bytes), `${bytes(s.memory_system_bytes)} reservados do computador`],
    ["Tarefas simultâneas", String(s.goroutines), "goroutines"],
    ["Limpeza de memória", `${s.gc_runs} ${s.gc_runs === 1 ? "vez" : "vezes"}`, `${ms(s.gc_pause_ms)} parado no total`],
    ["Banco do restaurante", bytes(s.db_bytes)],
    ["Fila do banco", `${s.db_wait_count} ${s.db_wait_count === 1 ? "espera" : "esperas"}`, `${ms(s.db_wait_ms)} esperando desde que ligou. Subindo rápido indica gargalo.`],
    ["Banco do debug", bytes(s.debug_bytes), `${s.stored.toLocaleString("pt-BR")} registros, guarda até ${s.keep.toLocaleString("pt-BR")}`],
    ["Registros perdidos", String(s.dropped), "Fila do debug cheia; acima de zero, o histórico tem buracos."],
    ["Versão do Go", s.go],
  ];
  return (
    <dl className="grid border-t border-line md:grid-cols-2 md:gap-x-12">
      {rows.map(([k, v, hint]) => (
        <div key={k} className="flex justify-between gap-6 border-b border-line py-3 text-sm">
          <dt className="min-w-0 text-fg-muted">
            {k}
            {hint && <span className="mt-0.5 block text-xs text-fg-faint">{hint}</span>}
          </dt>
          <dd className="shrink-0 font-display tabular-nums">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
