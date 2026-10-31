import { ArrowRight, ArrowRightLeft, Search } from "lucide-react";
import { useState } from "react";
import { PRESETS, PeriodPicker, rangeQuery, type Range } from "../components/Period";
import { Alert, Empty, Loading, PageHeader, Tag } from "../components/ui";
import { api, clock, normalize, pad, parseDate, type Transfer } from "../lib/api";
import { usePolling } from "../lib/usePolling";

/** Quais itens mudaram de mesa, quando e por quem. */
export function Transfers() {
  const [range, setRange] = useState<Range>(PRESETS[0].range());
  const [q, setQ] = useState("");
  const { data, error, refresh } = usePolling(() => api<Transfer[]>(`/transfers?${rangeQuery(range)}`), 15000);
  const pick = (r: Range) => {
    setRange(r);
    setTimeout(refresh);
  };
  const list = data?.filter((t) => !q || normalize(`${pad(t.from_table)} ${pad(t.to_table)} ${t.created_by} ${t.items.map((i) => `${i.name} ${i.options ?? ""}`).join(" ")}`).includes(normalize(q))) ?? [];

  return (
    <>
      <PageHeader kicker="Relatórios" title="Transferências">
        <div className="mt-8">
          <PeriodPicker value={range} onChange={pick} />
        </div>
      </PageHeader>
      <Alert>{error}</Alert>
      {!data ? (
        <Loading />
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-4">
            <p className="label text-fg-faint">
              {list.length} {list.length === 1 ? "transferência" : "transferências"}
            </p>
            <label className="flex h-9 w-full items-center gap-2 border border-line bg-surface-2 px-3 sm:w-64">
              <Search size={14} className="text-fg-faint" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filtrar mesa, item ou pessoa" className="w-full bg-transparent text-sm outline-none placeholder:text-fg-faint" />
            </label>
          </div>
          {list.length === 0 ? (
            <Empty icon={<ArrowRightLeft size={28} strokeWidth={1.2} />} title="Nenhuma transferência no período." />
          ) : (
            <ul className="divide-y divide-line border-y border-line">
              {list.map((t) => (
                <li key={t.id} className="grid gap-x-6 gap-y-2 py-4 sm:grid-cols-[11rem_minmax(0,1fr)_auto]">
                  <p className="flex items-center gap-2 font-display text-2xl font-light tabular-nums">
                    {pad(t.from_table)} <ArrowRight size={16} className="text-accent" /> {pad(t.to_table)}
                  </p>
                  <ul className="min-w-0 space-y-1">
                    {t.items.map((i, n) => (
                      <li key={n} className="text-[0.95rem]">
                        <span className="font-display text-accent tabular-nums">{i.quantity}× </span>
                        {i.name}
                        {i.options && <span className="text-fg-muted"> · {i.options}</span>}
                      </li>
                    ))}
                  </ul>
                  <div className="flex items-center gap-3 sm:flex-col sm:items-end sm:gap-1">
                    {t.whole && <Tag>Mesa inteira</Tag>}
                    <p className="text-xs text-fg-faint">
                      {t.created_by.split(" ")[0]} · {parseDate(t.created_at).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })} {clock(t.created_at)}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </>
  );
}
