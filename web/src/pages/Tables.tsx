import { ArrowRight, ArrowRightLeft, BellRing, Coffee, DoorOpen, Plus, Printer, Wallet } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import { Empty, Loading, SectionTitle, cx, stagger, useHotkeys, useMenu, useToast, type MenuItem } from "../components/ui";
import { STATE_LABEL, api, can, isFinancial, money, pad, since, tableState, type Floor, type OpenTable, type PrintResult, type TableState, printFailed } from "../lib/api";
import { useAuth } from "../lib/auth";
import { usePolling } from "../lib/usePolling";

const PAGE = 100;

type MapFilter = "todas" | "abertas" | "ociosas";
const MAP_FILTERS: { value: MapFilter; label: string }[] = [
  { value: "todas", label: "Todas" },
  { value: "abertas", label: "Abertas" },
  { value: "ociosas", label: "Ociosas" },
];

// Cores do mapa: consumo é o magenta da marca; conta pedida chama atenção em âmbar; ociosa fica só contornada.
const STATE_CELL: Record<TableState, string> = {
  livre: "border border-line bg-surface-1/60 font-light text-fg-muted hover:border-fg-faint hover:text-fg",
  consumo: "bg-accent font-medium text-white hover:bg-accent-hover",
  conta: "bg-warning font-medium text-ink hover:brightness-110",
  ociosa: "border border-accent bg-accent/10 font-medium text-accent hover:bg-accent/20",
};
const STATE_DOT: Record<TableState, string> = { livre: "border border-line-strong", consumo: "bg-accent", conta: "bg-warning", ociosa: "border border-accent bg-accent/10" };

/** Seção que abre e fecha; o aparelho lembra como ela ficou. */
function useRemembered(name: string): [boolean, () => void] {
  const key = `comandix.recolhido.${name}`;
  const [open, setOpen] = useState(() => localStorage.getItem(key) !== "1");
  const toggle = () =>
    setOpen((o) => {
      localStorage.setItem(key, o ? "1" : "0");
      return !o;
    });
  return [open, toggle];
}

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Bom dia" : h < 18 ? "Boa tarde" : "Boa noite";
}

export function Tables() {
  const { user } = useAuth();
  const showMoney = isFinancial(user);
  const navigate = useNavigate();
  const { data: floor, refresh } = usePolling(() => api<Floor>("/tables"));
  const openMenu = useMenu();
  const toast = useToast();

  const printed = (prints: PrintResult[] | null, what: string) => {
    const bad = (prints ?? []).filter(printFailed);
    if (bad.length) toast(`${bad[0].printer}: ${bad[0].error} (na fila)`, "error");
    else toast(what, "print");
  };

  // Botão direito numa mesa: atalhos sem precisar abrir a tela dela.
  function tableMenu(n: number, t: OpenTable | undefined): MenuItem[] {
    const go = (acao?: string) => navigate(`/mesa/${n}${acao ? `?acao=${acao}` : ""}`);
    if (!t) return [{ label: `Ir para mesa ${pad(n)}`, icon: <DoorOpen size={15} />, onSelect: () => go() }];
    const items: MenuItem[] = [{ label: "Ver mesa", icon: <ArrowRight size={15} />, onSelect: () => go() }];
    if (can(user, "lancar")) items.push({ label: "Lançar pedido", icon: <Plus size={15} />, onSelect: () => go("pedido") });
    if (can(user, "conta") && !t.bill_requested_at)
      items.push({
        label: "Pedir conta",
        hint: "imprime a conferência",
        icon: <BellRing size={15} />,
        onSelect: async () => {
          try {
            const r = await api<{ prints: PrintResult[] }>(`/orders/${t.order_id}/request-bill`, { method: "POST" });
            printed(r.prints, `Mesa ${pad(n)} pediu a conta`);
            refresh();
          } catch (e) {
            toast((e as Error).message, "error");
          }
        },
      });
    else if (can(user, "conta"))
      items.push({
        label: "Solicitar conta",
        icon: <Printer size={15} />,
        onSelect: async () => {
          try {
            printed((await api<{ prints: PrintResult[] }>(`/orders/${t.order_id}/print-bill`, { method: "POST" })).prints, `Conferência da mesa ${pad(n)} impressa`);
          } catch (e) {
            toast((e as Error).message, "error");
          }
        },
      });
    if (can(user, "transferir")) items.push({ label: "Transferir / juntar", icon: <ArrowRightLeft size={15} />, onSelect: () => go("transferir") });
    if (showMoney) items.push("-", { label: "Receber conta", hint: t.total_cents !== undefined ? money(t.total_cents) : undefined, icon: <Wallet size={15} />, onSelect: () => go("receber") });
    return items;
  }
  const [typed, setTyped] = useState("");
  // Digitar um número em qualquer lugar da tela já vai para o campo "Mesa nº"; "/" só foca.
  useHotkeys({
    "/": () => document.getElementById("mesa")?.focus(),
    ...Object.fromEntries(
      "0123456789".split("").map((d) => [
        d,
        () => {
          document.getElementById("mesa")?.focus();
          setTyped((t) => (t + d).slice(0, 4));
        },
      ]),
    ),
  });
  const [mine, setMine] = useState(user?.role === "garcom");
  const [page, setPage] = useState(0);
  const [filter, setFilter] = useState<MapFilter>("todas");
  const [mapOpen, toggleMap] = useRemembered("mapa");
  const [serviceOpen, toggleService] = useRemembered("atendimento");
  const showMap = mapOpen || !!typed; // digitou um número: o mapa filtrado aparece mesmo recolhido

  const count = floor?.count ?? 0;
  const all = floor?.open ?? [];
  const byNumber = useMemo(() => new Map(all.map((t) => [t.number, t])), [all]);
  const open = all.filter((t) => !mine || t.waiter_id === user?.id);
  const ready = all.reduce((s, t) => s + t.ready_count, 0);
  const total = all.reduce((s, t) => s + (t.total_cents ?? 0), 0);
  const idle = floor?.idle_minutes ?? 40;

  const validTable = Number(typed) >= 1 && Number(typed) <= count;

  function go(e?: React.FormEvent) {
    e?.preventDefault();
    if (validTable) navigate(`/mesa/${Number(typed)}`);
  }

  // Mapa: com número digitado, mostra só as mesas que começam com ele; senão, a faixa de 100 escolhida.
  // Filtrado, mostra todas as que combinam, sem páginas.
  const mapNumbers = useMemo(() => {
    if (filter !== "todas") {
      return all
        .filter((t) => (filter === "abertas" || tableState(t, idle) === "ociosa") && String(t.number).startsWith(typed))
        .map((t) => t.number)
        .sort((a, b) => a - b);
    }
    if (typed) {
      const out: number[] = [];
      for (let n = 1; n <= count && out.length < 200; n++) if (String(n).startsWith(typed)) out.push(n);
      return out;
    }
    const start = page * PAGE + 1;
    return Array.from({ length: Math.max(0, Math.min(PAGE, count - start + 1)) }, (_, i) => start + i);
  }, [typed, count, page, filter, all, idle]);
  const pages = Math.ceil(count / PAGE);

  if (!floor) return <Loading />;

  return (
    <div className="grid gap-x-10 gap-y-12 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="min-w-0">
        <header className="entra mb-8 flex flex-wrap items-end justify-between gap-x-4 gap-y-4">
          <div className="min-w-0">
            <p className="label text-fg-faint">{showMoney ? "Mesas" : `${greeting()},`}</p>
            <h1 className="display mt-2 truncate text-[2.75rem] sm:text-6xl">
              {showMoney ? "Salão" : user?.name.split(" ")[0]}
              <span className="text-accent">.</span>
            </h1>
          </div>
          <div className="flex gap-4 pb-1 sm:gap-6">
            <Stat label="Ocupadas" value={`${all.length}`} />
            {showMoney && <Stat label="Em aberto" value={money(total)} />}
            <Stat label="Prontos p/ servir" value={`${ready}`} accent={ready > 0} />
          </div>
        </header>

        {/* Atalho principal: digitar o número da mesa e ir. */}
        <form onSubmit={go} className="entra card mb-8 flex items-stretch" style={stagger(1)}>
          <label htmlFor="mesa" className="flex flex-1 flex-col justify-center px-5 py-[0.43rem] sm:py-2">
            <span className="label text-accent">Mesa nº</span>
            <input
              id="mesa"
              inputMode="numeric"
              pattern="[0-9]*"
              autoComplete="off"
              autoFocus={window.matchMedia("(pointer: fine)").matches}
              value={typed}
              onChange={(e) => {
                setTyped(e.target.value.replace(/\D/g, "").slice(0, 4));
              }}
              placeholder="—"
              className="display mt-0.5 w-full bg-transparent text-[2.75rem] leading-none text-fg outline-none placeholder:text-line-strong sm:text-5xl"
            />
          </label>
          <button
            type="submit"
            disabled={!validTable}
            aria-label="Abrir mesa"
            className="group flex w-24 items-center justify-center bg-accent text-white transition-[background-color,box-shadow] duration-300 hover:bg-accent-hover hover:shadow-[0_0_28px_var(--color-accent-glow)] disabled:bg-surface-3 disabled:text-fg-faint sm:w-32"
          >
            <ArrowRight size={30} strokeWidth={1.4} className="transition-transform duration-300 group-hover:translate-x-1" />
          </button>
        </form>

        {/* No celular, as mesas em atendimento vêm antes do mapa: é o que o garçom mais consulta. */}
        <div className={cx("lg:hidden", serviceOpen ? "mb-12" : "mb-3")}>
          <InService shown={serviceOpen} onToggle={toggleService} open={open} mine={mine} setMine={setMine} idle={idle} onMenu={(e, t) => openMenu(e, tableMenu(t.number, t), `Mesa ${pad(t.number)}`)} />
        </div>

        <section>
          <SectionTitle open={showMap} onToggle={toggleMap} right={<span className="label text-fg-faint">{typed || filter !== "todas" ? `${mapNumbers.length} ${mapNumbers.length === 1 ? "encontrada" : "encontradas"}` : `${count} mesas`}</span>}>
            Mapa do salão
          </SectionTitle>

          {showMap && (
          <>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-x-5 gap-y-3">
          <ul className="flex flex-wrap gap-x-5 gap-y-2" aria-label="Legenda">
            {(Object.keys(STATE_LABEL) as TableState[]).map((s) => (
              <li key={s} className="label flex items-center gap-2 text-[0.56rem] text-fg-faint">
                <span className={cx("size-2.5", STATE_DOT[s])} />
                {STATE_LABEL[s]}
                {s !== "livre" && <span className="tabular-nums text-fg-muted">{all.filter((t) => tableState(t, idle) === s).length}</span>}
              </li>
            ))}
          </ul>
          <div className="flex border border-line" role="radiogroup" aria-label="Filtrar mesas">
            {MAP_FILTERS.map((f) => (
              <button key={f.value} type="button" role="radio" aria-checked={filter === f.value} onClick={() => setFilter(f.value)} className={cx("label px-3 py-1.5 text-[0.56rem] transition-colors duration-300", filter === f.value ? "bg-surface-3 text-fg" : "text-fg-faint hover:text-fg")}>
                {f.label}
              </button>
            ))}
          </div>
          </div>

          {!typed && filter === "todas" && pages > 1 && (
            <div className="sem-barra -mx-5 mb-4 flex gap-2 overflow-x-auto px-5 sm:mx-0 sm:px-0">
              {Array.from({ length: pages }, (_, p) => {
                const busy = all.some((t) => t.number > p * PAGE && t.number <= (p + 1) * PAGE);
                return (
                  <button
                    key={p}
                    onClick={() => setPage(p)}
                    className={cx(
                      "label relative shrink-0 border px-3 py-2 text-[0.58rem] tabular-nums transition-colors duration-300",
                      page === p ? "border-accent bg-accent text-white" : "border-line text-fg-faint hover:border-line-strong",
                    )}
                  >
                    {p * PAGE + 1}–{Math.min(count, (p + 1) * PAGE)}
                    {busy && page !== p && <span className="absolute -top-1 -right-1 size-2 rounded-full bg-accent" />}
                  </button>
                );
              })}
            </div>
          )}

          {mapNumbers.length === 0 && <p className="py-6 text-sm text-fg-faint">Nenhuma mesa.</p>}
          <div className="grid grid-cols-[repeat(auto-fill,minmax(3.6rem,1fr))] gap-1.5">
            {mapNumbers.map((n) => {
              const t = byNumber.get(n);
              const state = tableState(t, idle);
              return (
                <Link
                  key={n}
                  to={`/mesa/${n}`}
                  onContextMenu={(e) => openMenu(e, tableMenu(n, t), `Mesa ${pad(n)} · ${STATE_LABEL[state]}`)}
                  title={t ? `Mesa ${n} · ${STATE_LABEL[state]} · ${t.waiter_name}` : `Mesa ${n} livre`}
                  className={cx(
                    "relative flex aspect-square items-center justify-center font-display text-sm tabular-nums transition-[background-color,border-color,color,transform] duration-300 active:scale-95",
                    STATE_CELL[state],
                  )}
                >
                  {pad(n)}
                  {t && t.ready_count > 0 && <span className={cx("absolute top-1 right-1 size-1.5 rounded-full", state === "consumo" ? "bg-white" : "bg-accent")} />}
                </Link>
              );
            })}
          </div>
          </>
          )}
        </section>
      </div>

      <aside className="hidden lg:sticky lg:top-24 lg:block lg:self-start">
        <InService shown={serviceOpen} onToggle={toggleService} open={open} mine={mine} setMine={setMine} idle={idle} onMenu={(e, t) => openMenu(e, tableMenu(t.number, t), `Mesa ${pad(t.number)}`)} />
      </aside>
    </div>
  );
}

function InService({ shown, onToggle, open, mine, setMine, idle, onMenu }: { shown: boolean; onToggle: () => void; open: OpenTable[]; mine: boolean; setMine: (m: boolean) => void; idle: number; onMenu: (e: React.MouseEvent, t: OpenTable) => void }) {
  return (
    <>
      <SectionTitle
        open={shown}
        onToggle={onToggle}
        right={
          <div className="flex border border-line">
            {[false, true].map((m) => (
              <button
                key={String(m)}
                onClick={() => setMine(m)}
                className={cx("label px-3 py-1.5 text-[0.56rem] transition-colors duration-300", mine === m ? "bg-surface-3 text-fg" : "text-fg-faint")}
              >
                {m ? "Minhas" : "Todas"}
              </button>
            ))}
          </div>
        }
      >
        Em atendimento
      </SectionTitle>

      {!shown ? null : open.length === 0 ? (
        <Empty icon={<Coffee size={28} strokeWidth={1.2} />} title={mine ? "Nenhuma mesa sua" : "Salão vazio"}>
          Digite o número da mesa para abrir.
        </Empty>
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-1">
          {open.map((t, i) => (
            <OpenRow key={t.number} t={t} i={i} state={tableState(t, idle)} onMenu={(e) => onMenu(e, t)} />
          ))}
        </ul>
      )}
    </>
  );
}

function OpenRow({ t, i, state, onMenu }: { t: OpenTable; i: number; state: TableState; onMenu: (e: React.MouseEvent) => void }) {
  return (
    <li className="entra" style={stagger(i + 3)}>
      <Link to={`/mesa/${t.number}`} onContextMenu={onMenu} className="card card-hover group flex items-center gap-4 px-4 py-3">
        <span className="display w-16 shrink-0 text-4xl text-fg transition-colors duration-300 group-hover:text-accent">{pad(t.number)}</span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm">{t.waiter_name}</p>
          {state !== "consumo" && (
            <p className={cx("label mt-1 flex items-center gap-1.5 text-[0.54rem]", state === "conta" ? "text-warning" : "text-accent")}>
              <span className={cx("size-1.5", STATE_DOT[state])} />
              {state === "conta" ? `Pediu a conta · ${since(t.bill_requested_at!)}` : `Ociosa · sem pedido há ${since(t.last_item_at || t.opened_at)}`}
            </p>
          )}
        </div>
        <div className="flex flex-col items-end gap-1">
          {t.total_cents !== undefined && <span className="font-display text-sm tabular-nums">{money(t.total_cents)}</span>}
          {t.ready_count > 0 && (
            <span className="label flex items-center gap-1 bg-accent px-1.5 py-0.5 text-[0.52rem] text-white" style={{ animation: "pulso 2s infinite" }}>
              <BellRing size={10} /> {t.ready_count}
            </span>
          )}
        </div>
      </Link>
    </li>
  );
}

function Stat({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div>
      <p className="label text-[0.5rem] whitespace-nowrap text-fg-faint sm:text-[0.56rem]">{label}</p>
      <p className={cx("mt-1 font-display text-sm font-light whitespace-nowrap tabular-nums sm:text-xl", accent ? "text-accent" : "text-fg")}>{value}</p>
    </div>
  );
}
