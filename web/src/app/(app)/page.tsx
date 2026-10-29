"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Empty, PageHeader, cx } from "@/components/ui";
import { api, money, since, type Table } from "@/lib/api";

type Filter = "todas" | "livres" | "ocupadas";

export default function TablesPage() {
  const [tables, setTables] = useState<Table[] | null>(null);
  const [filter, setFilter] = useState<Filter>("todas");

  const load = useCallback(() => api<Table[]>("/tables").then(setTables).catch(() => {}), []);

  useEffect(() => {
    load();
    const t = setInterval(load, 10_000);
    return () => clearInterval(t);
  }, [load]);

  const busy = tables?.filter((t) => t.order_id).length ?? 0;
  const total = tables?.reduce((s, t) => s + t.total_cents, 0) ?? 0;
  const shown = (tables ?? []).filter((t) => (filter === "livres" ? !t.order_id : filter === "ocupadas" ? !!t.order_id : true));

  return (
    <>
      <PageHeader kicker="Salão ao vivo" title="Mesas" />

      <div className="rise mb-8 grid grid-cols-3 border border-onyx" style={{ animationDelay: "60ms" }}>
        <Stat label="Ocupadas" value={`${busy}`} accent />
        <Stat label="Livres" value={`${(tables?.length ?? 0) - busy}`} />
        <Stat label="Em aberto" value={money(total)} />
      </div>

      <div className="mb-6 flex gap-6 border-b border-onyx">
        {(["todas", "livres", "ocupadas"] as Filter[]).map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={cx("kicker -mb-px border-b-2 pb-3 transition-colors", filter === f ? "border-magenta text-white" : "border-transparent text-slate")}
          >
            {f}
          </button>
        ))}
      </div>

      {tables && shown.length === 0 && <Empty>Nenhuma mesa aqui.</Empty>}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {shown.map((t, i) => (
          <Link
            key={t.id}
            href={`/mesa/${t.id}`}
            style={{ animationDelay: `${i * 25}ms` }}
            className={cx(
              "rise group relative flex aspect-square flex-col justify-between overflow-hidden border-2 p-4 transition-colors",
              t.order_id ? "border-magenta bg-magenta text-ink" : "border-onyx bg-gunmetal/60 hover:border-slate",
            )}
          >
            <div className="flex items-start justify-between">
              <span className={cx("kicker text-[0.6rem]", t.order_id ? "text-ink/70" : "text-slate")}>Mesa</span>
              <span className={cx("kicker text-[0.6rem]", t.order_id ? "text-ink" : "text-mint")}>{t.order_id ? `● ${since(t.opened_at!)}` : "Livre"}</span>
            </div>
            <span className="headline text-7xl font-extrabold sm:text-8xl">{String(t.number).padStart(2, "0")}</span>
            <div className={cx("flex items-end justify-between text-sm", t.order_id ? "text-ink" : "text-slate")}>
              {t.order_id ? (
                <>
                  <span className="truncate font-medium">{t.waiter_name}</span>
                  <span className="font-bold">{money(t.total_cents)}</span>
                </>
              ) : (
                <span>{t.seats} lugares</span>
              )}
            </div>
          </Link>
        ))}
      </div>
    </>
  );
}

function Stat({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="border-r border-onyx p-4 last:border-r-0 sm:p-6">
      <p className="kicker text-[0.6rem] text-slate">{label}</p>
      <p className={cx("headline mt-2 text-2xl font-extrabold sm:text-4xl", accent && "text-magenta")}>{value}</p>
    </div>
  );
}
