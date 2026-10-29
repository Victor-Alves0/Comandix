import { ChevronDown, Printer, HandCoins } from "lucide-react";
import { useState } from "react";
import { Empty, IconButton, Loading, PageHeader, Tag, cx, stagger, useToast } from "../components/ui";
import { api, clock, money, parseDate, type CashSummary, type PrintResult } from "../lib/api";
import { usePolling } from "../lib/usePolling";
import { CashReport, Difference } from "./Cash";

const day = (s: string) => parseDate(s).toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit" });

/** Relatórios → Caixas: cada turno com vendas, gaveta e diferença; abre o detalhe e reimprime o fechamento. */
export function CashHistory() {
  const toast = useToast();
  const { data } = usePolling(() => api<CashSummary[]>("/cash/sessions"), 30000);
  const [open, setOpen] = useState<number | null>(null);
  const [detail, setDetail] = useState<Record<number, CashSummary>>({});

  async function toggle(id: number) {
    setOpen(open === id ? null : id);
    if (!detail[id]) {
      const d = await api<CashSummary>(`/cash/sessions/${id}`);
      setDetail((x) => ({ ...x, [id]: d }));
    }
  }

  async function reprint(id: number) {
    const r = await api<{ prints: PrintResult[] }>(`/cash/sessions/${id}/print`, { method: "POST" });
    const bad = r.prints?.filter((p) => !p.ok) ?? [];
    toast(bad.length ? `${bad[0].printer}: ${bad[0].error} (na fila)` : "Relatório impresso", bad.length ? "error" : "print");
  }

  if (!data) return <Loading />;

  return (
    <>
      <PageHeader kicker="Relatórios" title="Caixas" />
      {data.length === 0 ? (
        <Empty icon={<HandCoins size={28} strokeWidth={1.2} />} title="Nenhum caixa ainda">
          Os turnos aparecem aqui a partir da primeira abertura de caixa.
        </Empty>
      ) : (
        <div className="border border-line">
          <div className="label hidden grid-cols-[5rem_9rem_1fr_8rem_9rem_10rem_5.5rem] gap-4 border-b border-line bg-surface-1 px-5 py-3 text-[0.58rem] text-fg-faint lg:grid">
            <span>Caixa</span>
            <span>Abertura</span>
            <span>Responsável</span>
            <span className="text-right">Contas</span>
            <span className="text-right">Vendido</span>
            <span className="text-right">Gaveta</span>
            <span />
          </div>
          {data.map((c, i) => {
            const isOpen = open === c.session.id;
            return (
              <div key={c.session.id} className="entra border-b border-line last:border-b-0" style={stagger(i)}>
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => toggle(c.session.id)}
                  onKeyDown={(e) => e.key === "Enter" && toggle(c.session.id)}
                  className="grid cursor-pointer grid-cols-[4rem_1fr_auto] items-center gap-4 px-5 py-4 transition-colors hover:bg-surface-1 lg:grid-cols-[5rem_9rem_1fr_8rem_9rem_10rem_5.5rem]"
                >
                  <span className="display text-3xl">#{c.session.id}</span>
                  <span className="text-sm">
                    {day(c.session.opened_at)} <span className="text-fg-faint">{clock(c.session.opened_at)}</span>
                    <span className="block text-xs text-fg-faint lg:hidden">
                      {c.orders} contas · {money(c.sales_cents)}
                    </span>
                  </span>
                  <span className="hidden min-w-0 truncate text-sm text-fg-muted lg:block">
                    {c.session.opened_by}
                    {c.session.closed_by && c.session.closed_by !== c.session.opened_by && ` → ${c.session.closed_by}`}
                  </span>
                  <span className="hidden text-right text-sm tabular-nums lg:block">{c.orders}</span>
                  <span className="hidden text-right font-display tabular-nums lg:block">{money(c.sales_cents)}</span>
                  <span className="hidden justify-self-end lg:block">{c.session.closed_at ? <Difference summary={c} /> : <Tag tone="success">Aberto</Tag>}</span>
                  <span className="flex items-center justify-end gap-2">
                    {c.session.closed_at && (
                      <IconButton
                        label="Reimprimir fechamento"
                        onClick={(e) => {
                          e.stopPropagation();
                          reprint(c.session.id);
                        }}
                        className="size-9 border-transparent"
                      >
                        <Printer size={15} />
                      </IconButton>
                    )}
                    <ChevronDown size={16} className={cx("text-fg-faint transition-transform duration-300", isOpen && "rotate-180 text-accent")} />
                  </span>
                </div>
                {isOpen && (
                  <div className="border-t border-line bg-surface-0 px-5 py-8" style={{ animation: "entra .3s var(--ease-out-soft) both" }}>
                    {!detail[c.session.id] ? (
                      <Loading />
                    ) : (
                      <>
                        <p className="mb-8 text-sm text-fg-muted">
                          Aberto {day(c.session.opened_at)} às {clock(c.session.opened_at)} por {c.session.opened_by}
                          {c.session.closed_at && ` · fechado ${day(c.session.closed_at)} às ${clock(c.session.closed_at)} por ${c.session.closed_by}`}
                        </p>
                        <CashReport summary={detail[c.session.id]} />
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
