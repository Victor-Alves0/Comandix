import { Ban, History, Search } from "lucide-react";
import { useState } from "react";
import { AreaSelector, useProductionArea } from "../components/Areas";
import { ProductionTabs } from "../components/ProductionTabs";
import { PRESETS, PeriodSelect, rangeQuery, type Range } from "../components/Period";
import { Alert, Empty, Loading, PageHeader, Tabs, Tag, cx } from "../components/ui";
import { api, can, clock, normalize, pad, parseDate, type KitchenRecord } from "../lib/api";
import { useAuth } from "../lib/auth";
import { usePolling } from "../lib/usePolling";

const minutes = (from: string, to?: string | null) => (to ? Math.max(0, Math.round((parseDate(to).getTime() - parseDate(from).getTime()) / 60000)) : null);
const day = (s: string) => parseDate(s).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });

/** Tudo o que passou pela produção: o que saiu, com o tempo de preparo, e o que foi recusado ou cancelado. */
export function KitchenHistory() {
  const { user } = useAuth();
  const mayPickPeriod = user?.role !== "garcom" || can(user, "historico"); // sem a permissão, o garçom vê só hoje
  const [range, setRange] = useState<Range>(PRESETS[0].range());
  const [tab, setTab] = useState<"saiu" | "recusado">("saiu");
  const [q, setQ] = useState("");
  const { data, error, refresh } = usePolling(() => api<KitchenRecord[]>(`/kitchen/history?${rangeQuery(range)}`), 15000);
  const pick = (r: Range) => {
    setRange(r);
    setTimeout(refresh);
  };

  const { area } = useProductionArea();
  const mine = data?.filter((i) => !area || i.area_id === area);
  const out = mine?.filter((i) => i.quantity > i.canceled_qty && (i.status === "pronto" || i.status === "entregue")) ?? [];
  const off = mine?.filter((i) => i.canceled_qty > 0) ?? [];
  const units = out.reduce((s, i) => s + i.quantity - i.canceled_qty, 0);
  const times = out.flatMap((i) => minutes(i.created_at, i.ready_at) ?? []);
  const average = times.length ? Math.round(times.reduce((a, b) => a + b, 0) / times.length) : null;
  const list = (tab === "saiu" ? out : off).filter((i) => !q || normalize(`${i.product_name} ${i.options} ${i.notes} ${pad(i.table_number)} ${i.cancel_reason}`).includes(normalize(q)));

  return (
    <>
      <PageHeader kicker="Produção" title="Histórico" action={<AreaSelector />}>
        <ProductionTabs active="historico" />
        {mayPickPeriod && (
          <div className="mt-6">
            <PeriodSelect value={range} onChange={pick} />
          </div>
        )}
      </PageHeader>
      <Alert>{error}</Alert>
      {!data ? (
        <Loading />
      ) : (
        <>
          <div className="mb-8 grid grid-cols-3 border border-line bg-surface-0/60">
            <Tile label="Itens que saíram" value={String(units)} />
            <Tile label="Preparo médio" value={average === null ? "—" : `${average} min`} />
            <Tile label="Recusados e cancelados" value={String(off.reduce((s, i) => s + i.canceled_qty, 0))} />
          </div>
          <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
            <Tabs
              value={tab}
              onChange={setTab}
              options={[
                { value: "saiu", label: "Saíram", count: out.length },
                { value: "recusado", label: "Recusados e cancelados", count: off.length },
              ]}
            />
            <label className="flex h-9 w-full items-center gap-2 border border-line bg-surface-2 px-3 sm:w-64">
              <Search size={14} className="text-fg-faint" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filtrar item ou mesa" className="w-full bg-transparent text-sm outline-none placeholder:text-fg-faint" />
            </label>
          </div>
          {list.length === 0 ? (
            <Empty icon={tab === "saiu" ? <History size={28} strokeWidth={1.2} /> : <Ban size={28} strokeWidth={1.2} />} title={tab === "saiu" ? "Nada saiu no período." : "Nada recusado ou cancelado."} />
          ) : (
            <ul className="divide-y divide-line border-y border-line">
              {list.map((i) => (
                <Row key={`${i.id}-${i.area_id}`} item={i} canceled={tab === "recusado"} />
              ))}
            </ul>
          )}
        </>
      )}
    </>
  );
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="border-r border-line p-4 last:border-r-0 sm:p-5">
      <p className="label text-[0.56rem] text-fg-faint">{label}</p>
      <p className="mt-2 font-display text-3xl font-light tabular-nums">{value}</p>
    </div>
  );
}

function Row({ item: i, canceled }: { item: KitchenRecord; canceled: boolean }) {
  const prep = minutes(i.created_at, i.ready_at);
  const refused = /Recusado (pela cozinha|na produção)/.test(i.cancel_reason);
  return (
    <li className="grid grid-cols-[3.5rem_minmax(0,1fr)_auto] items-start gap-x-4 gap-y-1 py-3.5">
      <div>
        <p className="label text-[0.5rem] text-fg-faint">Mesa</p>
        <p className="font-display text-2xl font-light tabular-nums">{pad(i.table_number)}</p>
      </div>
      <div className="min-w-0">
        <p className="text-[0.95rem]">
          <span className="font-display text-accent tabular-nums">{canceled ? i.canceled_qty : i.quantity - i.canceled_qty}× </span>
          {i.product_name}
        </p>
        {i.options && <p className="mt-0.5 text-sm text-fg-muted">{i.options}</p>}
        {i.notes && <p className="mt-1 border-l border-orange pl-2 text-sm text-orange">{i.notes}</p>}
        {canceled && i.cancel_reason && <p className="mt-1 text-sm text-accent">{i.cancel_reason}</p>}
        <p className="mt-1 text-xs text-fg-faint">
          {i.area_name && `${i.area_name} · `}
          {i.created_by.split(" ")[0]} · {day(i.created_at)} {clock(i.created_at)}
          {!canceled && i.ready_at && ` · pronto ${clock(i.ready_at)}`}
          {!canceled && i.delivered_at && ` · entregue ${clock(i.delivered_at)}`}
          {canceled && i.canceled_at && ` · ${clock(i.canceled_at)}${i.canceled_by ? `, ${i.canceled_by.split(" ")[0]}` : ""}`}
        </p>
      </div>
      <div className="text-right">
        {canceled ? (
          <Tag tone="accent">{refused ? "Recusado" : "Cancelado"}</Tag>
        ) : (
          <>
            <p className={cx("font-display text-xl font-light tabular-nums", prep !== null && prep >= 20 ? "text-accent" : prep !== null && prep >= 10 ? "text-orange" : "text-fg-muted")}>{prep === null ? "—" : `${prep} min`}</p>
            <p className="text-[0.65rem] text-fg-faint">preparo</p>
          </>
        )}
      </div>
    </li>
  );
}
