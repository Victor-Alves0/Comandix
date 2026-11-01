import { ArrowRightLeft, LockKeyhole, Receipt } from "lucide-react";
import { NavLink, Navigate, Outlet } from "react-router";
import { PageHeader, cx } from "../components/ui";
import type { Role } from "../lib/api";
import { useAuth } from "../lib/auth";

const TABS: { to: string; label: string; icon: typeof Receipt; roles: Role[] }[] = [
  { to: "/relatorios/historico/contas", label: "Contas", icon: Receipt, roles: ["admin"] },
  { to: "/relatorios/historico/caixas", label: "Caixas", icon: LockKeyhole, roles: ["admin", "caixa"] },
  { to: "/relatorios/historico/transferencias", label: "Transferências", icon: ArrowRightLeft, roles: ["admin"] },
];

const tabsFor = (role?: Role) => TABS.filter((t) => role && t.roles.includes(role));

/** Histórico de Relatórios: os cards escolhem o que aparece embaixo. */
export function HistoryHub() {
  const { user } = useAuth();
  const tabs = tabsFor(user?.role);
  return (
    <>
      <PageHeader kicker="Relatórios" title="Histórico" />
      {tabs.length > 1 && (
        <nav className="mb-8 grid grid-cols-3 gap-2 sm:gap-3" aria-label="O que ver no histórico">
          {tabs.map((t) => (
            <NavLink
              key={t.to}
              to={t.to}
              className={({ isActive }) =>
                cx(
                  "flex min-w-0 flex-col items-start gap-2 border px-3 py-3 transition-colors sm:flex-row sm:items-center sm:gap-3 sm:px-5 sm:py-4",
                  isActive ? "border-accent bg-accent/10 text-accent" : "border-line bg-surface-1 text-fg-muted hover:border-line-strong hover:text-fg",
                )
              }
            >
              <t.icon size={18} strokeWidth={1.5} className="shrink-0" />
              <span className="label w-full truncate text-[0.56rem] max-sm:tracking-[0.06em] sm:text-[0.68rem]">{t.label}</span>
            </NavLink>
          ))}
        </nav>
      )}
      <Outlet />
    </>
  );
}

/** Entrando em Histórico sem escolher: o primeiro card que a pessoa pode ver. */
export function HistoryIndex() {
  const { user } = useAuth();
  return <Navigate to={tabsFor(user?.role)[0]?.to ?? "/"} replace />;
}
