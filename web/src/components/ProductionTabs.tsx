import { ChefHat, Flame, History, type LucideIcon } from "lucide-react";
import { useEffect } from "react";
import { Link, useNavigate } from "react-router";
import { api, type ActiveItem, type KitchenRecord } from "../lib/api";
import { usePolling } from "../lib/usePolling";
import { useProductionArea } from "./Areas";
import { Kbd, cx, useHotkeys } from "./ui";

export type ProductionTab = "pedidos" | "ordem" | "historico";

const TABS: { key: ProductionTab; to: string; label: string; icon: LucideIcon }[] = [
  { key: "pedidos", to: "/cozinha/pedidos", label: "Solicitados", icon: ChefHat },
  { key: "ordem", to: "/cozinha/ordem", label: "Preparando", icon: Flame },
  { key: "historico", to: "/cozinha/historico", label: "Histórico", icon: History },
];

/** Cards do topo da produção: mostram quanto tem em cada tela e trocam de tela com um toque. Tab alterna as duas filas. */
export function ProductionTabs({ active, counts }: { active: ProductionTab; counts?: { pendente: number; preparando: number } }) {
  const navigate = useNavigate();
  const { area } = useProductionArea();
  const inArea = (i: { area_id: number }) => !area || i.area_id === area;
  // Na fila, os números vêm da própria tela, que atualiza na hora do toque.
  const { data: items } = usePolling(() => (counts ? Promise.resolve(null) : api<ActiveItem[]>("/items?kitchen=1")), 5000);
  const { data: today, refresh: refreshToday } = usePolling(() => api<KitchenRecord[]>("/kitchen/history"), 15000);
  const units = (s: string) => items?.filter((i) => i.status === s && inArea(i)).reduce((n, i) => n + i.quantity, 0) ?? 0;
  const out = today?.filter((i) => inArea(i) && (i.status === "pronto" || i.status === "entregue")).reduce((n, i) => n + i.quantity - i.canceled_qty, 0) ?? 0;
  const value = { pedidos: counts ? counts.pendente : units("pendente"), ordem: counts ? counts.preparando : units("preparando"), historico: out };

  // Saiu da fila: o número do histórico acompanha, sem esperar a próxima leitura.
  const preparing = counts?.preparando;
  useEffect(() => {
    refreshToday();
  }, [preparing, refreshToday]);

  useHotkeys({
    tab: () => {
      if (!document.querySelector('[role="dialog"], [role="menu"]')) navigate(active === "pedidos" ? "/cozinha/ordem" : "/cozinha/pedidos");
    },
  });

  return (
    <nav aria-label="Telas da produção" className="mt-8 grid grid-cols-3 border border-line bg-surface-0/60">
      {TABS.map((t) => (
        <Link key={t.key} to={t.to} aria-current={t.key === active ? "page" : undefined} className={cx("block min-w-0 border-r border-line p-3 transition-colors last:border-r-0 hover:bg-surface-1 sm:p-5", t.key === active && "bg-surface-1")}>
          <span className={cx("label flex items-center gap-2 text-[0.58rem]", t.key === active ? "text-accent" : "text-fg-faint")}>
            <t.icon size={12} className="hidden shrink-0 sm:block" /> <span className="truncate">{t.label}</span>
            {t.key !== "historico" && t.key !== active && <span className="ml-auto hidden sm:inline"><Kbd>Tab</Kbd></span>}
          </span>
          <span className="mt-2 block font-display text-3xl font-light tabular-nums">{value[t.key]}</span>
        </Link>
      ))}
    </nav>
  );
}
