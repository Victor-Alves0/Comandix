import { ArrowRight, Wallet } from "lucide-react";
import { Link } from "react-router";
import { Empty, Loading, PageHeader, cx, stagger } from "../components/ui";
import { api, clock, money, pad, since, type Floor } from "../lib/api";
import { usePolling } from "../lib/usePolling";

/** Contas abertas para o caixa: quem está consumindo, há quanto tempo e quanto. */
export function Bills() {
  const { data: floor } = usePolling(() => api<Floor>("/tables"));
  if (!floor) return <Loading />;

  // Quem pediu a conta vem primeiro (é o que o caixa vai receber agora); depois, as maiores.
  const open = [...floor.open].sort((a, b) => Number(!!b.bill_requested_at) - Number(!!a.bill_requested_at) || (b.total_cents ?? 0) - (a.total_cents ?? 0));
  const total = open.reduce((s, t) => s + (t.total_cents ?? 0), 0);

  return (
    <>
      <PageHeader kicker="Caixa" title="Contas">
        <div className="mt-8 grid grid-cols-2 border border-line bg-surface-0/60 sm:grid-cols-3">
          <div className="border-r border-line p-5">
            <p className="label text-[0.58rem] text-fg-faint">Contas abertas</p>
            <p className="mt-2 font-display text-3xl font-light tabular-nums">{open.length}</p>
          </div>
          <div className="p-5 sm:border-r sm:border-line">
            <p className="label text-[0.58rem] text-fg-faint">A receber</p>
            <p className="mt-2 font-display text-3xl font-light text-accent tabular-nums">{money(total)}</p>
          </div>
          <div className="hidden p-5 sm:block">
            <p className="label text-[0.58rem] text-fg-faint">Ticket médio aberto</p>
            <p className="mt-2 font-display text-3xl font-light tabular-nums">{money(open.length ? Math.round(total / open.length) : 0)}</p>
          </div>
        </div>
      </PageHeader>

      {open.length === 0 ? (
        <Empty icon={<Wallet size={28} strokeWidth={1.2} />} title="Nenhuma conta aberta" />
      ) : (
        <div className="border border-line">
          <div className="label hidden grid-cols-[6rem_1fr_7rem_7rem_8rem_3rem] gap-4 border-b border-line bg-surface-1 px-5 py-3 text-[0.58rem] text-fg-faint sm:grid">
            <span>Mesa</span>
            <span>Garçom</span>
            <span>Abertura</span>
            <span>Itens</span>
            <span className="text-right">Total</span>
            <span />
          </div>
          {open.map((t, i) => (
            <Link
              key={t.number}
              to={`/mesa/${t.number}`}
              style={stagger(i)}
              className={cx(
                "entra group grid grid-cols-[4.5rem_1fr_auto] items-center gap-4 border-b border-line px-5 py-4 transition-colors duration-300 last:border-b-0 hover:bg-surface-1 sm:grid-cols-[6rem_1fr_7rem_7rem_8rem_3rem]",
              )}
            >
              <span className={cx("display text-4xl group-hover:text-accent", t.bill_requested_at && "text-warning")}>{pad(t.number)}</span>
              <span className="min-w-0">
                <span className="block truncate">{t.waiter_name}</span>
                {t.bill_requested_at && (
                  <span className="label mt-1 flex items-center gap-1.5 text-[0.54rem] text-warning">
                    <span className="size-1.5 bg-warning" /> Pediu a conta · {since(t.bill_requested_at)}
                  </span>
                )}
                <span className="block text-xs text-fg-faint sm:hidden">
                  {since(t.opened_at)} · {t.item_count} itens
                </span>
              </span>
              <span className="hidden text-sm text-fg-muted tabular-nums sm:block">
                {clock(t.opened_at)} <span className="text-fg-faint">· {since(t.opened_at)}</span>
              </span>
              <span className="hidden text-sm text-fg-muted tabular-nums sm:block">{t.item_count}</span>
              <span className="text-right font-display text-lg tabular-nums">{money(t.total_cents ?? 0)}</span>
              <ArrowRight size={16} className="hidden justify-self-end text-fg-faint transition-transform group-hover:translate-x-1 group-hover:text-accent sm:block" />
            </Link>
          ))}
        </div>
      )}
    </>
  );
}
