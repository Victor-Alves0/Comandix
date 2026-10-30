import { BellRing, ChefHat, Clock, Flame, type LucideIcon } from "lucide-react";
import { useMemo } from "react";
import { Empty, Loading, PageHeader, cx, stagger, useToast } from "../components/ui";
import { api, clock, minutesSince, pad, type ActiveItem, type ItemStatus } from "../lib/api";
import { usePolling } from "../lib/usePolling";

export type Stage = "pedidos" | "ordem" | "entrega";

const STAGES: Record<Stage, { status: ItemStatus; next: ItemStatus; title: string; kicker: string; action: string; icon: LucideIcon; empty: string }> = {
  pedidos: { status: "pendente", next: "preparando", title: "Pedidos", kicker: "Novos na cozinha", action: "Iniciar preparo", icon: ChefHat, empty: "Nenhum pedido novo." },
  ordem: { status: "preparando", next: "pronto", title: "Ordem", kicker: "Em preparo · mais antigos primeiro", action: "Pronto", icon: Flame, empty: "Nada no fogo agora." },
  entrega: { status: "pronto", next: "entregue", title: "Entrega", kicker: "Prontos aguardando o garçom", action: "Entregue", icon: BellRing, empty: "Nenhum prato esperando." },
};

/** Tempo de espera: até 10 min normal, até 20 atenção, depois urgente. */
const waitTone = (min: number) => (min >= 20 ? "text-accent" : min >= 10 ? "text-orange" : "text-fg-faint");

export function Kitchen({ stage }: { stage: Stage }) {
  const cfg = STAGES[stage];
  const toast = useToast();
  const { data: items, setData, refresh } = usePolling(() => api<ActiveItem[]>("/items?kitchen=1"), 5000);

  // Um cartão por mesa (comanda), na ordem do item mais antigo.
  const cards = useMemo(() => {
    const byOrder = new Map<number, ActiveItem[]>();
    for (const it of items ?? []) if (it.status === cfg.status) byOrder.set(it.order_id, [...(byOrder.get(it.order_id) ?? []), it]);
    return [...byOrder.values()];
  }, [items, cfg.status]);
  const counts = useMemo(() => {
    const c = { pendente: 0, preparando: 0, pronto: 0 } as Record<string, number>;
    for (const it of items ?? []) c[it.status] = (c[it.status] ?? 0) + it.quantity;
    return c;
  }, [items]);

  async function advance(list: ActiveItem[]) {
    const ids = new Set(list.map((i) => i.id));
    setData((all) => all?.map((i) => (ids.has(i.id) ? { ...i, status: cfg.next } : i)) ?? null);
    try {
      await Promise.all(list.map((it) => api(`/orders/${it.order_id}/items/${it.id}`, { method: "PATCH", body: { status: cfg.next } })));
      if (cfg.next === "pronto") toast(`Mesa ${pad(list[0].table_number)}: garçom avisado`);
    } finally {
      refresh();
    }
  }

  if (!items) return <Loading />;

  return (
    <>
      <PageHeader kicker={cfg.kicker} title={cfg.title}>
        <div className="mt-8 grid grid-cols-3 border border-line bg-surface-0/60">
          {(Object.keys(STAGES) as Stage[]).map((s) => {
            const st = STAGES[s];
            return (
              <div key={s} className={cx("border-r border-line p-4 last:border-r-0 sm:p-5", s === stage && "bg-surface-1")}>
                <p className={cx("label flex items-center gap-2 text-[0.58rem]", s === stage ? "text-accent" : "text-fg-faint")}>
                  <st.icon size={12} /> {st.title}
                </p>
                <p className="mt-2 font-display text-3xl font-light tabular-nums">{counts[st.status] ?? 0}</p>
              </div>
            );
          })}
        </div>
      </PageHeader>

      {cards.length === 0 ? (
        <Empty icon={<cfg.icon size={30} strokeWidth={1.2} />} title={cfg.empty} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {cards.map((list, i) => {
            const oldest = minutesSince(list[0].created_at);
            return (
              <article key={list[0].order_id} className="card entra flex flex-col" style={stagger(i)}>
                <header className="flex items-end justify-between border-b border-line px-5 pt-4 pb-3">
                  <div>
                    <p className="label text-[0.56rem] text-fg-faint">Mesa</p>
                    <p className="display text-5xl">{pad(list[0].table_number)}</p>
                  </div>
                  <div className="text-right">
                    <p className={cx("flex items-center justify-end gap-1.5 font-display text-2xl font-light tabular-nums", waitTone(oldest))}>
                      <Clock size={16} strokeWidth={1.6} /> {oldest} min
                    </p>
                    <p className="text-xs text-fg-faint">
                      {clock(list[0].created_at)} · {list[0].created_by.split(" ")[0]}
                    </p>
                  </div>
                </header>
                <ul className="flex-1 divide-y divide-line">
                  {list.map((it) => (
                    <li key={it.id} className="flex items-start gap-3 px-5 py-3">
                      <span className="w-9 shrink-0 font-display text-2xl font-light text-accent tabular-nums">{it.quantity}×</span>
                      <div className="min-w-0 flex-1">
                        <p className="text-[1.05rem] leading-snug">{it.product_name}</p>
                        {it.options && <p className="mt-0.5 font-medium text-fg">{it.options}</p>}
                        {it.notes && <p className="mt-1 border-l-2 border-orange bg-orange/10 px-2 py-1 text-sm text-orange">{it.notes}</p>}
                      </div>
                      {list.length > 1 && (
                        <button onClick={() => advance([it])} className="label shrink-0 border border-line-strong px-2.5 py-2 text-[0.55rem] text-fg-muted transition-colors hover:border-accent hover:text-accent">
                          {cfg.action}
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
                <button
                  onClick={() => advance(list)}
                  className="label flex h-12 items-center justify-center gap-2 bg-accent text-white transition-[background-color,box-shadow] duration-300 hover:bg-accent-hover hover:shadow-[0_0_28px_var(--color-accent-glow)]"
                >
                  {cfg.action} {list.length > 1 && "· tudo"}
                </button>
              </article>
            );
          })}
        </div>
      )}
    </>
  );
}
