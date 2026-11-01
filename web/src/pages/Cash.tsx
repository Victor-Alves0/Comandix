import { ArrowDownToLine, ArrowUpFromLine, LockKeyhole, LockKeyholeOpen, Printer, HandCoins } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { Alert, Button, ConfirmDialog, Loading, PageHeader, SectionTitle, Sheet, cx, stagger, useToast } from "../components/ui";
import { ago, api, clock, money, pad, parseDate, toCents, type CashSummary, type PrintResult, printFailed } from "../lib/api";
import { usePolling } from "../lib/usePolling";

type Current = { open: CashSummary | null; last: CashSummary | null };

const FUNDOS = [0, 5000, 10000, 20000, 30000];
const REASONS = {
  sangria: ["Depósito no banco", "Pagamento a fornecedor", "Retirada do dono", "Excesso na gaveta"],
  suprimento: ["Troco extra", "Reforço de moedas"],
};

const dateTime = (s: string) => `${parseDate(s).toLocaleDateString("pt-BR")} ${clock(s)}`;

/** Campo de dinheiro grande, no padrão do "Mesa nº". */
function MoneyInput({ label, value, onChange, autoFocus }: { label: string; value: string; onChange: (v: string) => void; autoFocus?: boolean }) {
  return (
    <label className="card flex flex-col px-5 py-4">
      <span className="label text-accent">{label}</span>
      <span className="mt-1 flex items-baseline gap-3">
        <span className="font-display text-2xl font-light text-fg-faint">R$</span>
        <input
          inputMode="decimal"
          autoFocus={autoFocus}
          value={value}
          onChange={(e) => onChange(e.target.value.replace(/[^\d,.]/g, ""))}
          placeholder="0,00"
          className="display w-full bg-transparent text-5xl text-fg outline-none placeholder:text-line-strong sm:text-6xl"
        />
      </span>
    </label>
  );
}

export function Cash() {
  const toast = useToast();
  const { data, setData, refresh } = usePolling(() => api<Current>("/cash"), 10000);
  const [fundo, setFundo] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [move, setMove] = useState<"sangria" | "suprimento" | null>(null);
  const [closing, setClosing] = useState(false);

  function printed(prints: PrintResult[] | null, what: string) {
    const bad = (prints ?? []).filter(printFailed);
    if (bad.length) toast(`${bad[0].printer}: ${bad[0].error} (na fila)`, "error");
    else if (prints?.length) toast(what, "print");
  }

  async function open() {
    setBusy(true);
    setError("");
    try {
      const c = await api<CashSummary>("/cash/open", { method: "POST", body: { opening_cents: toCents(fundo) } });
      setData({ open: c, last: null });
      toast(`Caixa aberto com ${money(c.session.opening_cents)} de troco`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function print(path: string, what: string) {
    try {
      printed((await api<{ prints: PrintResult[] }>(path, { method: "POST" })).prints, what);
    } catch (e) {
      toast((e as Error).message, "error");
    }
  }

  if (!data) return <Loading />;
  const c = data.open;

  if (!c) {
    return (
      <>
        <PageHeader kicker="Mesas" title="Caixa" />
        <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_24rem]">
          <section className="entra" style={stagger(1)}>
            <SectionTitle>Abrir caixa</SectionTitle>
            <p className="mb-6 max-w-lg text-sm text-fg-muted">Quanto fica na gaveta para troco? Pode deixar em branco.</p>
            <MoneyInput label="Fundo de troco" value={fundo} onChange={setFundo} autoFocus />
            <div className="mt-3 flex flex-wrap gap-2">
              {FUNDOS.map((f) => (
                <button
                  key={f}
                  onClick={() => setFundo(f ? (f / 100).toFixed(2).replace(".", ",") : "0")}
                  className={cx("label border px-3 py-2 text-[0.6rem] tabular-nums transition-colors", toCents(fundo) === f && fundo !== "" ? "border-accent bg-accent text-white" : "border-line text-fg-faint hover:border-line-strong")}
                >
                  {f ? money(f) : "Sem troco"}
                </button>
              ))}
            </div>
            <div className="mt-8 space-y-4">
              <Alert>{error}</Alert>
              <Button size="lg" onClick={open} loading={busy}>
                <LockKeyholeOpen size={16} /> Abrir caixa · {money(toCents(fundo))}
              </Button>
            </div>
          </section>

          {data.last && (
            <aside className="entra" style={stagger(2)}>
              <SectionTitle right={<span className="label text-fg-faint">#{data.last.session.id}</span>}>Último fechamento</SectionTitle>
              <div className="card p-5">
                <p className="text-sm text-fg-muted">
                  {data.last.session.closed_at ? dateTime(data.last.session.closed_at) : "—"} · {data.last.session.closed_by}
                </p>
                <p className="mt-3 font-display text-4xl font-extralight tabular-nums">{money(data.last.sales_cents)}</p>
                <p className="text-xs text-fg-faint">
                  {data.last.orders} {data.last.orders === 1 ? "conta" : "contas"}
                </p>
                <Difference summary={data.last} className="mt-4" />
                <div className="mt-5 flex gap-2">
                  <Button variant="outline" className="h-10 px-4" onClick={() => print(`/cash/sessions/${data.last!.session.id}/print`, "2ª via do fechamento impressa")}>
                    <Printer size={14} /> 2ª via
                  </Button>
                  <Link to="/relatorios/historico/caixas" className="label flex h-10 items-center px-3 text-[0.6rem] text-fg-faint hover:text-fg">
                    Todos os caixas
                  </Link>
                </div>
              </div>
            </aside>
          )}
        </div>
      </>
    );
  }

  return (
    <>
      <PageHeader
        kicker="Mesas"
        title="Caixa"
        action={
          <Button aria-label="Fechar caixa" size="lg" onClick={() => setClosing(true)}>
            <LockKeyhole size={16} /> <span className="hidden sm:inline">Fechar caixa</span>
          </Button>
        }
      >
        <p className="label mt-5 flex items-center gap-2 text-fg-faint">
          <span className="size-1.5 rounded-full bg-success" style={{ animation: "pulso 2s infinite" }} />
          Caixa #{c.session.id} aberto às {clock(c.session.opened_at)} por {c.session.opened_by} · {ago(c.session.opened_at)}
        </p>
      </PageHeader>

      <div className="entra mb-6 flex flex-wrap gap-2" style={stagger(1)}>
        <Button variant="outline" onClick={() => setMove("sangria")}>
          <ArrowUpFromLine size={15} /> Sangria
        </Button>
        <Button variant="outline" onClick={() => setMove("suprimento")}>
          <ArrowDownToLine size={15} /> Suprimento
        </Button>
        <Button variant="danger" onClick={() => print("/cash/print", "Leitura parcial impressa")}>
          <Printer size={15} /> Leitura parcial
        </Button>
      </div>

      <div className="entra mb-12 grid grid-cols-2 border border-line bg-surface-0/60 lg:grid-cols-4" style={stagger(2)}>
        <Kpi label="Total vendido" value={money(c.sales_cents)} detail={`${c.orders} ${c.orders === 1 ? "conta recebida" : "contas recebidas"}`} />
        <Kpi label="Esperado na gaveta" value={money(c.expected_cents)} detail="dinheiro que deve ter agora" accent />
        <Kpi label="Ticket médio" value={c.orders ? money(Math.round(c.sales_cents / c.orders)) : "—"} detail={[c.discount_cents ? `${money(c.discount_cents)} em descontos` : "sem descontos", c.tips_cents ? `${money(c.tips_cents)} em gorjetas` : ""].filter(Boolean).join(" · ")} />
        <Kpi
          label="Mesas abertas"
          value={String(c.open_tables.length)}
          detail={c.open_tables.length ? "em aberto" : "pode fechar o caixa"}
          tone={c.open_tables.length ? "text-warning" : "text-success"}
        />
      </div>

      <CashReport summary={c} />

      {move && (
        <MoveSheet
          kind={move}
          expected={c.expected_cents}
          onClose={() => setMove(null)}
          onDone={(s, prints) => {
            setData({ open: s, last: null });
            setMove(null);
            toast(`${move === "sangria" ? "Sangria" : "Suprimento"} registrado`);
            printed(prints, "Comprovante impresso");
          }}
        />
      )}
      {closing && (
        <CloseSheet
          summary={c}
          onClose={() => setClosing(false)}
          onDone={(s, prints) => {
            setClosing(false);
            const diff = (s.session.counted_cents ?? 0) - (s.session.expected_cents ?? 0);
            toast(`Caixa fechado${diff ? ` · ${diff > 0 ? "sobra" : "falta"} de ${money(Math.abs(diff))}` : " · gaveta confere"}`);
            printed(prints, "Relatório de fechamento impresso");
            setData({ open: null, last: s });
            refresh();
          }}
        />
      )}
    </>
  );
}

function Kpi({ label, value, detail, accent, tone }: { label: string; value: string; detail?: string; accent?: boolean; tone?: string }) {
  return (
    <div className="border-line p-5 max-lg:nth-[-n+2]:border-b max-lg:odd:border-r lg:not-last:border-r sm:p-6">
      <p className="label text-[0.58rem] text-fg-faint">{label}</p>
      <p className={cx("mt-2 font-display text-2xl font-light tabular-nums sm:text-4xl", tone ?? (accent ? "text-accent" : "text-fg"))}>{value}</p>
      {detail && <p className="mt-1.5 text-[0.72rem] text-fg-faint">{detail}</p>}
    </div>
  );
}

/** Sobra ou falta na contagem do fechamento. */
export function Difference({ summary, className }: { summary: CashSummary; className?: string }) {
  const { counted_cents: counted, expected_cents: expected } = summary.session;
  if (counted === null || expected === null) return null;
  const diff = counted - expected;
  return (
    <p className={cx("label flex items-center gap-2 text-[0.6rem]", diff === 0 ? "text-success" : diff > 0 ? "text-warning" : "text-accent", className)}>
      <span className="size-1.5 rounded-full bg-current" />
      {diff === 0 ? "Gaveta conferida" : `${diff > 0 ? "Sobra" : "Falta"} de ${money(Math.abs(diff))}`}
    </p>
  );
}

/** Formas de pagamento, gaveta e movimentações de um turno (aberto ou fechado). */
export function CashReport({ summary: c }: { summary: CashSummary }) {
  const max = Math.max(...c.by_method.map((m) => m.cents), 1);
  const drawer: [string, number, string?][] = [
    ["Fundo de troco", c.session.opening_cents],
    ["+ Vendas em dinheiro", c.cash_sales_cents],
  ];
  if (c.supply_cents) drawer.push(["+ Suprimentos", c.supply_cents]);
  if (c.withdraw_cents) drawer.push(["− Sangrias", c.withdraw_cents, "text-accent"]);
  return (
    <div className="grid gap-x-10 gap-y-12 lg:grid-cols-2">
      <section className="entra" style={stagger(3)}>
        <SectionTitle right={<span className="label text-fg-faint">{money(c.sales_cents)}</span>}>Por forma de pagamento</SectionTitle>
        {c.by_method.length === 0 ? (
          <p className="text-sm text-fg-faint">Nenhuma conta recebida neste caixa ainda.</p>
        ) : (
          <ul className="space-y-4">
            {c.by_method.map((m) => (
              <li key={m.name}>
                <div className="flex items-baseline justify-between gap-4 text-sm">
                  <span className="text-fg-muted">
                    {m.name} <span className="text-xs text-fg-faint">· {m.orders} {m.orders === 1 ? "conta" : "contas"}</span>
                  </span>
                  <span className="tabular-nums">{money(m.cents)}</span>
                </div>
                <div className="mt-1.5 h-1 bg-surface-3">
                  <div className="h-full rounded-r-[2px] bg-accent transition-[width] duration-700" style={{ width: `${(m.cents / max) * 100}%` }} />
                </div>
              </li>
            ))}
          </ul>
        )}
        {(c.discount_cents > 0 || c.service_cents > 0 || c.canceled_units > 0) && (
          <dl className="mt-8 grid grid-cols-3 gap-4 border-t border-line pt-5 text-sm">
            <div>
              <dt className="label text-[0.54rem] text-fg-faint">Descontos</dt>
              <dd className="mt-1 tabular-nums">{money(c.discount_cents)}</dd>
            </div>
            <div>
              <dt className="label text-[0.54rem] text-fg-faint">Taxa de serviço</dt>
              <dd className="mt-1 tabular-nums">{money(c.service_cents)}</dd>
            </div>
            <div>
              <dt className="label text-[0.54rem] text-fg-faint">Cancelamentos</dt>
              <dd className="mt-1 tabular-nums">
                {c.canceled_units} {c.canceled_units === 1 ? "item" : "itens"} · {money(c.canceled_cents)}
              </dd>
            </div>
          </dl>
        )}
      </section>

      <section className="entra" style={stagger(4)}>
        <SectionTitle>
          <span className="flex items-center gap-2">
            <HandCoins size={13} /> Gaveta
          </span>
        </SectionTitle>
        <dl className="divide-y divide-line border-y border-line text-sm">
          {drawer.map(([k, v, tone]) => (
            <div key={k} className="flex justify-between py-3">
              <dt className="text-fg-muted">{k}</dt>
              <dd className={cx("tabular-nums", tone)}>{money(v)}</dd>
            </div>
          ))}
          <div className="flex items-end justify-between py-4">
            <dt className="label text-fg-faint">Esperado</dt>
            <dd className="font-display text-3xl font-light text-accent tabular-nums">{money(c.session.expected_cents ?? c.expected_cents)}</dd>
          </div>
          {c.session.counted_cents !== null && (
            <div className="flex items-center justify-between py-3">
              <dt className="text-fg-muted">Contado no fechamento</dt>
              <dd className="flex items-center gap-4 tabular-nums">
                <Difference summary={c} /> {money(c.session.counted_cents)}
              </dd>
            </div>
          )}
        </dl>

        {!!c.moves?.length && (
          <>
            <p className="label mt-8 mb-3 text-[0.58rem] text-fg-faint">Sangrias e suprimentos</p>
            <ul className="divide-y divide-line border-y border-line">
              {c.moves.map((m) => (
                <li key={m.id} className="flex items-center gap-4 py-3 text-sm">
                  <span className="w-12 shrink-0 text-fg-faint tabular-nums">{clock(m.created_at)}</span>
                  {m.kind === "sangria" ? <ArrowUpFromLine size={14} className="text-accent" /> : <ArrowDownToLine size={14} className="text-success" />}
                  <span className="min-w-0 flex-1 truncate">
                    {m.kind === "sangria" ? "Sangria" : "Suprimento"}
                    <span className="text-fg-faint">
                      {" "}
                      · {m.reason || "sem motivo"} · {m.created_by}
                    </span>
                  </span>
                  <span className={cx("tabular-nums", m.kind === "sangria" ? "text-accent" : "text-success")}>
                    {m.kind === "sangria" ? "−" : "+"} {money(m.amount_cents)}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
        {c.session.note && <p className="mt-6 border-l-2 border-line-strong pl-3 text-sm text-fg-muted">{c.session.note}</p>}
      </section>
    </div>
  );
}

function MoveSheet({ kind, expected, onClose, onDone }: { kind: "sangria" | "suprimento"; expected: number; onClose: () => void; onDone: (s: CashSummary, prints: PrintResult[] | null) => void }) {
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const cents = toCents(amount);

  async function save() {
    setBusy(true);
    setError("");
    try {
      const r = await api<{ summary: CashSummary; prints: PrintResult[] | null }>("/cash/moves", { method: "POST", body: { kind, amount_cents: cents, reason } });
      onDone(r.summary, r.prints);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <Sheet
      open
      onClose={onClose}
      kicker="Caixa"
      title={kind === "sangria" ? "Sangria" : "Suprimento"}
      footer={
        <Button size="lg" className="w-full justify-between" onClick={save} loading={busy} disabled={cents <= 0}>
          <span>Registrar e imprimir</span>
          <span className="tabular-nums">{money(cents)}</span>
        </Button>
      }
    >
      <p className="mb-6 text-sm text-fg-muted">
        {kind === "sangria" ? "Dinheiro que sai da gaveta. " : "Dinheiro que entra na gaveta para troco. "}
        Sai um comprovante para assinar. Na gaveta agora: <span className="text-fg tabular-nums">{money(expected)}</span>.
      </p>
      <Alert>{error}</Alert>
      <div className="mt-2">
        <MoneyInput label="Valor" value={amount} onChange={setAmount} autoFocus />
      </div>
      <p className="label mt-8 mb-3 text-fg-faint">Motivo</p>
      <div className="flex flex-wrap gap-1.5">
        {REASONS[kind].map((r) => (
          <button key={r} onClick={() => setReason(r)} className={cx("border px-2.5 py-1.5 text-xs transition-colors", reason === r ? "border-accent bg-accent/15 text-accent" : "border-line text-fg-faint hover:text-fg-muted")}>
            {r}
          </button>
        ))}
      </div>
      <input
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder="Ou escreva o motivo"
        className="mt-3 h-11 w-full border-b border-line bg-transparent px-1 text-sm outline-none placeholder:text-fg-faint focus:border-accent"
      />
    </Sheet>
  );
}

function CloseSheet({ summary: c, onClose, onDone }: { summary: CashSummary; onClose: () => void; onDone: (s: CashSummary, prints: PrintResult[] | null) => void }) {
  const [counted, setCounted] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const blocked = c.open_tables.length > 0;
  const [asking, setAsking] = useState(false);
  // Fechando assim, o adiantamento em dinheiro das mesas abertas volta ao cliente e sai da gaveta.
  const expected = c.expected_cents - (c.open_cash_advance_cents ?? 0);
  const diff = toCents(counted) - expected;

  async function save(cancelOpen = false) {
    setAsking(false);
    setBusy(true);
    setError("");
    try {
      const r = await api<{ summary: CashSummary; prints: PrintResult[] | null }>("/cash/close", { method: "POST", body: { counted_cents: toCents(counted), note, cancel_open_tables: cancelOpen } });
      onDone(r.summary, r.prints);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <Sheet
      open
      onClose={onClose}
      kicker={`Caixa #${c.session.id}`}
      title="Fechar caixa"
      footer={
        <Button size="lg" className="w-full justify-between" onClick={() => (blocked ? setAsking(true) : save())} loading={busy}>
          <span>{blocked ? "Fechar mesmo assim" : "Fechar e imprimir"}</span>
          <LockKeyhole size={16} />
        </Button>
      }
    >
      <Alert>{error}</Alert>
      {blocked && (
        <div className="mb-6">
          <p className="label mb-3 text-[0.6rem] text-warning">Mesas em aberto</p>
          <div className="flex flex-wrap gap-2">
            {c.open_tables.map((n) => (
              <Link key={n} to={`/mesa/${n}?acao=receber`} className="display border border-warning/60 px-3 py-1.5 text-xl text-warning transition-colors hover:bg-warning hover:text-ink">
                {pad(n)}
              </Link>
            ))}
          </div>
        </div>
      )}
      <>
          <dl className="mb-6 space-y-2 text-sm">
            <div className="flex justify-between">
              <dt className="text-fg-muted">Total vendido no turno</dt>
              <dd className="tabular-nums">{money(c.sales_cents)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-fg-muted">Esperado na gaveta (dinheiro)</dt>
              <dd className="tabular-nums text-accent">{money(expected)}</dd>
            </div>
          </dl>
          <MoneyInput label="Dinheiro contado na gaveta" value={counted} onChange={setCounted} autoFocus />
          {/* Contar a gaveta é opcional: em branco, fecha com R$ 0,00 contado. */}
          {counted === "" && <p className="mt-3 text-xs text-fg-faint">Em branco fecha como R$ 0,00.</p>}
          {counted !== "" && (
            <p className={cx("mt-4 flex items-center justify-between border px-4 py-3", diff === 0 ? "border-success/40 text-success" : diff > 0 ? "border-warning/40 text-warning" : "border-accent/50 text-accent")}>
              <span className="label text-[0.6rem]">{diff === 0 ? "Confere" : diff > 0 ? "Sobra" : "Falta"}</span>
              <span className="font-display text-2xl font-light tabular-nums">{money(Math.abs(diff))}</span>
            </p>
          )}
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={3}
            placeholder="Observação (opcional)"
            className="mt-6 w-full resize-none border border-line bg-surface-2 p-3 text-sm outline-none placeholder:text-fg-faint focus:border-accent"
          />
          <p className="mt-3 text-xs text-fg-faint">O relatório sai na impressora de contas.</p>
      </>
      {asking && (
        <ConfirmDialog
          title="Fechar caixa"
          text="Tem certeza que deseja fechar o caixa? Mesas em aberto serão canceladas."
          confirm="Fechar caixa"
          icon={<LockKeyhole size={14} />}
          onClose={() => setAsking(false)}
          onConfirm={() => save(true)}
        />
      )}
    </Sheet>
  );
}
