import { ArrowRight, BellRing, Coffee } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import { Empty, Loading, SectionTitle, cx, stagger } from "../components/ui";
import { api, isFinancial, money, pad, since, type Floor, type OpenTable } from "../lib/api";
import { useAuth } from "../lib/auth";
import { usePolling } from "../lib/usePolling";

const PAGE = 100;

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Bom dia" : h < 18 ? "Boa tarde" : "Boa noite";
}

export function Tables() {
  const { user } = useAuth();
  const showMoney = isFinancial(user);
  const navigate = useNavigate();
  const { data: floor } = usePolling(() => api<Floor>("/tables"));
  const [typed, setTyped] = useState("");
  const [error, setError] = useState("");
  const [mine, setMine] = useState(user?.role === "garcom");
  const [page, setPage] = useState(0);

  const count = floor?.count ?? 0;
  const all = floor?.open ?? [];
  const byNumber = useMemo(() => new Map(all.map((t) => [t.number, t])), [all]);
  const open = all.filter((t) => !mine || t.waiter_id === user?.id);
  const ready = all.reduce((s, t) => s + t.ready_count, 0);
  const total = all.reduce((s, t) => s + (t.total_cents ?? 0), 0);

  function go(e?: React.FormEvent) {
    e?.preventDefault();
    const n = Number(typed);
    if (!Number.isInteger(n) || n < 1 || n > count) {
      setError(`O salão tem mesas de 1 a ${count}.`);
      return;
    }
    navigate(`/mesa/${n}`);
  }

  // Mapa: com número digitado, mostra só as mesas que começam com ele; senão, a faixa de 100 escolhida.
  const mapNumbers = useMemo(() => {
    if (typed) {
      const out: number[] = [];
      for (let n = 1; n <= count && out.length < 200; n++) if (String(n).startsWith(typed)) out.push(n);
      return out;
    }
    const start = page * PAGE + 1;
    return Array.from({ length: Math.max(0, Math.min(PAGE, count - start + 1)) }, (_, i) => start + i);
  }, [typed, count, page]);
  const pages = Math.ceil(count / PAGE);

  if (!floor) return <Loading />;
  const typedTable = typed ? byNumber.get(Number(typed)) : undefined;

  return (
    <div className="grid gap-x-10 gap-y-12 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="min-w-0">
        <header className="entra mb-8">
          <p className="label text-fg-faint">{greeting()},</p>
          <h1 className="display mt-2 text-[2.75rem] sm:text-6xl">
            {user?.name.split(" ")[0]}
            <span className="text-accent">.</span>
          </h1>
        </header>

        {/* Atalho principal: digitar o número da mesa e ir. */}
        <form onSubmit={go} className="entra card flex items-stretch" style={stagger(1)}>
          <label htmlFor="mesa" className="flex flex-1 flex-col justify-center px-5 py-4">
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
                setError("");
              }}
              placeholder="—"
              className="display mt-1 w-full bg-transparent text-6xl text-fg outline-none placeholder:text-line-strong sm:text-7xl"
            />
          </label>
          <button
            type="submit"
            disabled={!typed}
            aria-label="Abrir mesa"
            className="group flex w-24 items-center justify-center bg-accent text-white transition-[background-color,box-shadow] duration-300 hover:bg-accent-hover hover:shadow-[0_0_28px_var(--color-accent-glow)] disabled:bg-surface-3 disabled:text-fg-faint sm:w-32"
          >
            <ArrowRight size={30} strokeWidth={1.4} className="transition-transform duration-300 group-hover:translate-x-1" />
          </button>
        </form>
        <p className={cx("mt-3 mb-8 h-5 text-sm", error ? "text-accent" : "text-fg-faint")}>
          {error || (typedTable ? `Mesa ${typed} em atendimento · ${typedTable.waiter_name}` : typed ? `Mesa ${typed} livre · Enter para abrir` : "Digite o número e aperte Enter")}
        </p>

        <div className="entra mb-12 grid grid-cols-3 border border-line bg-surface-0/60" style={stagger(2)}>
          <Stat label="Ocupadas" value={`${all.length}`} detail={`de ${count}`} />
          {showMoney ? <Stat label="Em aberto" value={money(total)} detail="nas contas abertas" /> : <Stat label="Livres" value={`${count - all.length}`} detail="mesas" />}
          <Stat label="Prontos" value={`${ready}`} detail="para servir" accent={ready > 0} />
        </div>

        {/* No celular, as mesas em atendimento vêm antes do mapa: é o que o garçom mais consulta. */}
        <div className="mb-12 lg:hidden">
          <InService open={open} mine={mine} setMine={setMine} />
        </div>

        <section>
          <SectionTitle right={<span className="label text-fg-faint">{typed ? `${mapNumbers.length} encontradas` : `${count} mesas`}</span>}>Mapa do salão</SectionTitle>

          {!typed && pages > 1 && (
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

          <div className="grid grid-cols-[repeat(auto-fill,minmax(3.6rem,1fr))] gap-1.5">
            {mapNumbers.map((n) => {
              const t = byNumber.get(n);
              return (
                <Link
                  key={n}
                  to={`/mesa/${n}`}
                  title={t ? `Mesa ${n} · ${t.waiter_name}` : `Mesa ${n} livre`}
                  className={cx(
                    "relative flex aspect-square items-center justify-center font-display text-sm tabular-nums transition-[background-color,border-color,color,transform] duration-300 active:scale-95",
                    t ? "bg-accent font-medium text-white hover:bg-accent-hover" : "border border-line bg-surface-1/60 font-light text-fg-muted hover:border-fg-faint hover:text-fg",
                  )}
                >
                  {pad(n)}
                  {t && t.ready_count > 0 && <span className="absolute top-1 right-1 size-1.5 rounded-full bg-white" />}
                </Link>
              );
            })}
          </div>
        </section>
      </div>

      <aside className="hidden lg:sticky lg:top-24 lg:block lg:self-start">
        <InService open={open} mine={mine} setMine={setMine} />
      </aside>
    </div>
  );
}

function InService({ open, mine, setMine }: { open: OpenTable[]; mine: boolean; setMine: (m: boolean) => void }) {
  return (
    <>
      <SectionTitle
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

      {open.length === 0 ? (
        <Empty icon={<Coffee size={28} strokeWidth={1.2} />} title={mine ? "Nenhuma mesa sua" : "Salão vazio"}>
          Digite o número da mesa para abrir uma comanda.
        </Empty>
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-1">
          {open.map((t, i) => (
            <OpenRow key={t.number} t={t} i={i} />
          ))}
        </ul>
      )}
    </>
  );
}

function OpenRow({ t, i }: { t: OpenTable; i: number }) {
  return (
    <li className="entra" style={stagger(i + 3)}>
      <Link to={`/mesa/${t.number}`} className="card card-hover group flex items-center gap-4 px-4 py-3">
        <span className="display w-16 shrink-0 text-4xl text-fg transition-colors duration-300 group-hover:text-accent">{pad(t.number)}</span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm">{t.waiter_name}</p>
          <p className="text-xs text-fg-faint">
            {since(t.opened_at)} · {t.item_count} {t.item_count === 1 ? "item" : "itens"}
          </p>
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

function Stat({ label, value, detail, accent }: { label: string; value: string; detail?: string; accent?: boolean }) {
  return (
    <div className="border-r border-line p-4 last:border-r-0 sm:p-6">
      <p className="label text-[0.58rem] text-fg-faint">{label}</p>
      <p className={cx("mt-2 font-display text-xl font-light tabular-nums sm:text-4xl", accent ? "text-accent" : "text-fg")}>{value}</p>
      {detail && <p className="mt-1 text-[0.7rem] text-fg-faint">{detail}</p>}
    </div>
  );
}
