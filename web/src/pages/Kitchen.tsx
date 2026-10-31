import { ArrowRightLeft, Ban, BellRing, ChefHat, Clock, Flame, Megaphone, Minus, Plus, type LucideIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { AreaSelector, useProductionArea } from "../components/Areas";
import { Combobox } from "../components/Combobox";
import { Alert, Button, Empty, Field, Loading, PageHeader, Sheet, cx, stagger, useToast } from "../components/ui";
import { ROLE_LABEL, api, clock, minutesSince, pad, type ActiveItem, type ItemStatus, type Role } from "../lib/api";
import { usePolling } from "../lib/usePolling";

export type Stage = "pedidos" | "ordem" | "entrega";

const STAGES: Record<Stage, { status: ItemStatus; next: ItemStatus; title: string; kicker: string; action: string; icon: LucideIcon; empty: string }> = {
  pedidos: { status: "pendente", next: "preparando", title: "Pedidos", kicker: "Novos na produção", action: "Iniciar preparo", icon: ChefHat, empty: "Nenhum pedido novo." },
  ordem: { status: "preparando", next: "pronto", title: "Ordem", kicker: "Em preparo · mais antigos primeiro", action: "Pronto", icon: Flame, empty: "Nada no fogo agora." },
  entrega: { status: "pronto", next: "entregue", title: "Entrega", kicker: "Prontos aguardando o garçom", action: "Entregue", icon: BellRing, empty: "Nenhum prato esperando." },
};

/** Tempo de espera: até 10 min normal, até 20 atenção, depois urgente. */
const waitTone = (min: number) => (min >= 20 ? "text-accent" : min >= 10 ? "text-orange" : "text-fg-faint");

export function Kitchen({ stage }: { stage: Stage }) {
  const cfg = STAGES[stage];
  const toast = useToast();
  const { area, areas } = useProductionArea();
  const { data: all, setData, refresh } = usePolling(() => api<ActiveItem[]>("/items?kitchen=1"), 5000);
  const items = useMemo(() => all?.filter((i) => !area || i.area_id === area), [all, area]);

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

  const [refusing, setRefusing] = useState<ActiveItem | null>(null);
  const [calling, setCalling] = useState<{ table: number; area: number } | null>(null); // table 0 é sem mesa

  async function advance(list: ActiveItem[]) {
    const ids = new Set(list.map((i) => i.id));
    setData((old) => old?.map((i) => (ids.has(i.id) ? { ...i, status: cfg.next } : i)) ?? null);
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
      <PageHeader
        kicker={cfg.kicker}
        title={cfg.title}
        action={
          <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:items-center">
            <AreaSelector />
            <Button variant="outline" className="h-14" onClick={() => setCalling({ table: 0, area })}>
              <Megaphone size={15} /> Chamar garçom
            </Button>
          </div>
        }
      >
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
                    <button onClick={() => setCalling({ table: list[0].table_number, area: area || list[0].area_id })} className="label mt-2 inline-flex items-center gap-1.5 text-[0.55rem] text-fg-muted transition-colors hover:text-accent">
                      <Megaphone size={11} /> Chamar garçom
                    </button>
                  </div>
                </header>
                <ul className="flex-1 divide-y divide-line">
                  {list.map((it) => (
                    <li key={it.id} className="flex items-start gap-3 px-5 py-3">
                      <span className="w-9 shrink-0 font-display text-2xl font-light text-accent tabular-nums">{it.quantity}×</span>
                      <div className="min-w-0 flex-1">
                        <p className="text-[1.05rem] leading-snug">{it.product_name}</p>
                        {!area && areas.length > 1 && <p className="label mt-1 text-[0.55rem] text-fg-faint">{it.area_name}</p>}
                        {!!it.transferred_from && <p className="label mt-1 flex items-center gap-1.5 text-[0.55rem] text-warning"><ArrowRightLeft size={11} /> Veio da mesa {pad(it.transferred_from)}</p>}
                        {it.options && <p className="mt-0.5 font-medium text-fg">{it.options}</p>}
                        {it.notes && <p className="mt-1 border-l-2 border-orange bg-orange/10 px-2 py-1 text-sm text-orange">{it.notes}</p>}
                      </div>
                      <div className="flex shrink-0 flex-col items-stretch gap-1.5">
                        {list.length > 1 && (
                          <button onClick={() => advance([it])} className="label border border-line-strong px-2.5 py-2 text-[0.55rem] text-fg-muted transition-colors hover:border-accent hover:text-accent">
                            {cfg.action}
                          </button>
                        )}
                        {stage !== "entrega" && (
                          <button onClick={() => setRefusing(it)} className="label flex items-center justify-center gap-1.5 border border-line px-2.5 py-2 text-[0.55rem] text-fg-faint transition-colors hover:border-accent hover:text-accent">
                            <Ban size={11} /> Recusar
                          </button>
                        )}
                      </div>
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

      {calling !== null && (
        <CallSheet
          table={calling.table}
          area={calling.area}
          onClose={() => setCalling(null)}
          onDone={(who) => {
            toast(who ? `${who} foi chamado` : "Todos foram chamados");
            setCalling(null);
          }}
        />
      )}

      {refusing && (
        <RefuseSheet
          item={refusing}
          onClose={() => setRefusing(null)}
          onDone={() => {
            toast(`Mesa ${pad(refusing.table_number)}: recusado, salão avisado`);
            setRefusing(null);
            refresh();
          }}
        />
      )}
    </>
  );
}

const CALL_REASONS = ["Prato pronto", "Dúvida no pedido", "Venha aqui"];

/** Chamar garçom: por padrão todos; dá para escolher uma pessoa. O aviso diz de qual área veio. */
function CallSheet({ table, area, onClose, onDone }: { table: number; area: number; onClose: () => void; onDone: (who: string) => void }) {
  const { areas, fixed } = useProductionArea();
  const [waiters, setWaiters] = useState<{ id: number; name: string; role: Role }[]>([]);
  const [waiter, setWaiter] = useState(0);
  const [from, setFrom] = useState(area);
  const [number, setNumber] = useState(table ? String(table) : "");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    api<typeof waiters>("/kitchen/waiters").then(setWaiters, () => {});
  }, []);
  const source = from || areas[0]?.id || 0;

  async function call() {
    setBusy(true);
    setError("");
    try {
      await api("/kitchen/call", { method: "POST", body: { table_number: Number(number) || 0, text, waiter_id: waiter, area_id: source } });
      onDone(waiters.find((w) => w.id === waiter)?.name.split(" ")[0] ?? "");
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <Sheet
      open
      onClose={onClose}
      kicker="Produção"
      title="Chamar garçom"
      footer={
        <Button size="lg" className="w-full" loading={busy} onClick={call}>
          <Megaphone size={16} /> Chamar
        </Button>
      }
    >
      <Alert>{error}</Alert>
      <div className="space-y-6">
        <Field label="Quem chamar" htmlFor="chamar-quem">
          <Combobox
            id="chamar-quem"
            value={waiter}
            onChange={setWaiter}
            options={[{ value: 0, label: "Todos", detail: "Todo o salão recebe" }, ...waiters.map((w) => ({ value: w.id, label: w.name, detail: ROLE_LABEL[w.role] }))]}
          />
        </Field>
        {!fixed && areas.length > 1 && (
          <div>
            <p className="label mb-3 text-fg-faint">Chamando de</p>
            <div className="flex flex-wrap gap-1.5">
              {areas.map((a) => (
                <button key={a.id} onClick={() => setFrom(a.id)} aria-pressed={source === a.id} className={cx("border px-2.5 py-1.5 text-xs transition-colors", source === a.id ? "border-accent bg-accent/15 text-accent" : "border-line text-fg-faint hover:text-fg-muted")}>
                  {a.name}
                </button>
              ))}
            </div>
          </div>
        )}
        <div>
          <label className="label mb-2 block text-fg-faint" htmlFor="chamar-mesa">
            Mesa (opcional)
          </label>
          <input id="chamar-mesa" value={number} onChange={(e) => setNumber(e.target.value.replace(/\D/g, "").slice(0, 4))} inputMode="numeric" placeholder="Sem mesa" className="h-11 w-full border-b border-line bg-transparent px-1 font-display text-2xl font-light tabular-nums outline-none placeholder:text-base placeholder:text-fg-faint focus:border-accent" />
        </div>
        <div>
          <p className="label mb-3 text-fg-faint">Recado (opcional)</p>
          <div className="flex flex-wrap gap-1.5">
            {CALL_REASONS.map((r) => (
              <button key={r} onClick={() => setText(r)} className={cx("border px-2.5 py-1.5 text-xs transition-colors", text === r ? "border-accent bg-accent/15 text-accent" : "border-line text-fg-faint hover:text-fg-muted")}>
                {r}
              </button>
            ))}
          </div>
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Ou escreva o recado" className="mt-3 h-11 w-full border-b border-line bg-transparent px-1 text-sm outline-none placeholder:text-fg-faint focus:border-accent" />
        </div>
      </div>
    </Sheet>
  );
}

const REFUSE_REASONS = ["Acabou", "Sem ingrediente", "Equipamento parado", "Fechado agora"];

/** Recusar: tira da comanda (total ou parte) e avisa o salão. */
function RefuseSheet({ item, onClose, onDone }: { item: ActiveItem; onClose: () => void; onDone: () => void }) {
  const [qty, setQty] = useState(item.quantity);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function refuse() {
    setBusy(true);
    setError("");
    try {
      await api(`/orders/${item.order_id}/items/${item.id}/refuse`, { method: "POST", body: { quantity: qty, reason } });
      onDone();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <Sheet
      open
      onClose={onClose}
      kicker={`Mesa ${pad(item.table_number)} · recusar`}
      title={item.product_name}
      footer={
        <Button size="lg" className="w-full" loading={busy} onClick={refuse}>
          <Ban size={16} /> Recusar {qty} e avisar o salão
        </Button>
      }
    >
      <Alert>{error}</Alert>
      {item.options && <p className="mb-4 text-sm text-fg-muted">{item.options}</p>}
      {item.quantity > 1 && (
        <>
          <p className="label mb-3 text-fg-faint">Quantas recusar</p>
          <div className="mb-6 flex items-center border border-line">
            <button onClick={() => setQty(Math.max(1, qty - 1))} aria-label="Menos" className="flex size-12 items-center justify-center border-r border-line text-fg-muted hover:text-accent">
              <Minus size={16} />
            </button>
            <span className="flex-1 text-center font-display text-2xl font-light tabular-nums">
              {qty} <span className="text-sm text-fg-faint">de {item.quantity}</span>
            </span>
            <button onClick={() => setQty(Math.min(item.quantity, qty + 1))} aria-label="Mais" className="flex size-12 items-center justify-center border-l border-line text-fg-muted hover:text-accent">
              <Plus size={16} />
            </button>
          </div>
        </>
      )}
      <p className="label mb-3 text-fg-faint">Motivo</p>
      <div className="flex flex-wrap gap-1.5">
        {REFUSE_REASONS.map((r) => (
          <button key={r} onClick={() => setReason(r)} className={cx("border px-2.5 py-1.5 text-xs transition-colors", reason === r ? "border-accent bg-accent/15 text-accent" : "border-line text-fg-faint hover:text-fg-muted")}>
            {r}
          </button>
        ))}
      </div>
      <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ou escreva o motivo" className="mt-3 h-11 w-full border-b border-line bg-transparent px-1 text-sm outline-none placeholder:text-fg-faint focus:border-accent" />
      <p className="mt-4 text-xs text-fg-faint">Sai da comanda e os garçons recebem o aviso na hora.</p>
    </Sheet>
  );
}
