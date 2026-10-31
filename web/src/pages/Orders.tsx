import { Check, ClipboardList } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { Empty, IconButton, Loading, PageHeader, Tabs, Tag, cx, stagger, useToast } from "../components/ui";
import { api, pad, since, type ActiveItem, type ItemStatus, type Settings } from "../lib/api";
import { usePolling } from "../lib/usePolling";

type View = "prontos" | "cozinha" | "bar" | "todos";

const STATUS: Record<string, { tone: "warning" | "info" | "success"; label: string }> = {
  pendente: { tone: "warning", label: "Pendente" },
  preparando: { tone: "info", label: "Preparando" },
  pronto: { tone: "success", label: "Pronto" },
};

const VIEWS: Record<View, (i: ActiveItem) => boolean> = {
  prontos: (i) => i.status === "pronto",
  cozinha: (i) => i.kitchen && i.status !== "pronto",
  bar: (i) => !i.kitchen && i.status !== "pronto",
  todos: () => true,
};

/** Tudo o que foi lançado e ainda não chegou à mesa, em todas as comandas abertas. */
export function Orders() {
  const toast = useToast();
  const { data: items, setData, refresh } = usePolling(() => api<ActiveItem[]>("/items"), 6000);
  const [view, setView] = useState<View>("prontos");
  const [skipDelivery, setSkipDelivery] = useState(false);
  useEffect(() => {
    api<Settings>("/settings").then((s) => setSkipDelivery(s.skip_delivery), () => {});
  }, []);

  async function deliver(it: ActiveItem) {
    setData((list) => list?.filter((x) => x.id !== it.id) ?? null);
    try {
      await api(`/orders/${it.order_id}/items/${it.id}`, { method: "PATCH", body: { status: "entregue" satisfies ItemStatus } });
      toast(`${it.quantity}× ${it.product_name} entregue na mesa ${pad(it.table_number)}`);
    } finally {
      refresh();
    }
  }

  if (!items) return <Loading />;
  const shown = items.filter(VIEWS[view]);
  const counts = (v: View) => items.filter(VIEWS[v]).length;

  return (
    <>
      <PageHeader kicker={`${items.length} em andamento`} title="Pedidos" />

      <div className="mb-8">
        <Tabs
          value={view}
          onChange={setView}
          options={[
            { value: "prontos", label: "Prontos p/ servir", count: counts("prontos") },
            { value: "cozinha", label: "Na produção", count: counts("cozinha") },
            { value: "bar", label: "Do bar", count: counts("bar") },
            { value: "todos", label: "Todos", count: items.length },
          ]}
        />
      </div>

      {shown.length === 0 ? (
        <Empty icon={<ClipboardList size={28} strokeWidth={1.2} />} title="Nada por aqui">
          {view === "prontos" ? "Quando a produção marcar um prato como pronto, ele aparece aqui." : "Nenhum item nesta etapa."}
        </Empty>
      ) : (
        <ul className="border-t border-line">
          {shown.map((it, i) => (
            <li key={it.id} className="entra flex items-center gap-4 border-b border-line py-3.5" style={stagger(i)}>
              <Link to={`/mesa/${it.table_number}`} className="flex w-20 shrink-0 flex-col transition-colors hover:text-accent">
                <span className="label text-[0.55rem] text-fg-faint">Mesa</span>
                <span className="display text-4xl">{pad(it.table_number)}</span>
              </Link>
              <div className="min-w-0 flex-1">
                <p>
                  <span className="font-display text-accent tabular-nums">{it.quantity}×</span> {it.product_name}
                </p>
                {it.options && <p className="mt-0.5 text-sm text-fg-muted">{it.options}</p>}
                {it.notes && <p className="mt-0.5 border-l border-orange pl-2 text-sm text-orange">{it.notes}</p>}
                <div className="mt-1.5 flex flex-wrap items-center gap-2">
                  <Tag tone={STATUS[it.status].tone}>{STATUS[it.status].label}</Tag>
                  <Tag>{it.kitchen ? it.area_name || "Produção" : "Bar"}</Tag>
                  <span className="text-xs text-fg-faint">
                    {it.created_by.split(" ")[0]} · {since(it.created_at)}
                  </span>
                </div>
              </div>
              {!skipDelivery && (
                <IconButton
                  label="Marcar como entregue"
                  onClick={() => deliver(it)}
                  className={cx("size-11", it.status === "pronto" ? "border-success bg-success/10 text-success hover:border-success hover:text-success" : "")}
                >
                  <Check size={18} />
                </IconButton>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
