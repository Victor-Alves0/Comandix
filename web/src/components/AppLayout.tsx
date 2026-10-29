import {
  CreditCard,
  LockKeyhole,
  HandCoins,
  House,
  BellRing,
  ChartColumn,
  ChefHat,
  ClipboardList,
  Flame,
  History,
  LayoutGrid,
  LogOut,
  Menu,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Printer,
  Settings2,
  Target,
  UsersRound,
  Wallet,
  X,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Navigate, NavLink, Outlet, useLocation } from "react-router";
import { ROLE_LABEL, type Role, type User } from "../lib/api";
import { PrintStatus } from "./PrintStatus";
import { useAuth } from "../lib/auth";
import { cx } from "./ui";

type Item = { to: string; label: string; icon: LucideIcon; roles: Role[]; end?: boolean };

const ALL: Role[] = ["admin", "caixa", "garcom", "cozinha"];

// Os quatro módulos do sistema. Cada funcionário só vê o que a função dele usa.
const SECTIONS: { title: string; items: Item[] }[] = [
  {
    title: "Início",
    items: [{ to: "/", label: "Início", icon: House, roles: ["admin", "caixa"], end: true }],
  },
  {
    title: "Mesas",
    items: [
      { to: "/mesas", label: "Mesas", icon: LayoutGrid, roles: ["admin", "caixa", "garcom"] },
      { to: "/pedidos", label: "Pedidos", icon: ClipboardList, roles: ["admin", "caixa", "garcom"] },
      { to: "/contas", label: "Contas", icon: Wallet, roles: ["admin", "caixa"] },
      { to: "/caixa", label: "Caixa", icon: HandCoins, roles: ["admin", "caixa"] },
    ],
  },
  {
    title: "Gestão",
    items: [
      { to: "/gestao/produtos", label: "Produtos", icon: Package, roles: ["admin"] },
      { to: "/gestao/funcionarios", label: "Funcionários", icon: UsersRound, roles: ["admin"] },
      { to: "/gestao/impressoras", label: "Impressoras", icon: Printer, roles: ["admin"] },
      { to: "/gestao/pagamentos", label: "Pagamentos", icon: CreditCard, roles: ["admin"] },
      { to: "/gestao/salao", label: "Salão", icon: Settings2, roles: ["admin"] },
    ],
  },
  {
    title: "Relatórios",
    items: [
      { to: "/relatorios/vendas", label: "Vendas", icon: ChartColumn, roles: ["admin"] },
      { to: "/relatorios/metas", label: "Metas", icon: Target, roles: ["admin"] },
      { to: "/relatorios/historico", label: "Histórico", icon: History, roles: ["admin"] },
      { to: "/relatorios/caixas", label: "Caixas", icon: LockKeyhole, roles: ["admin", "caixa"] },
    ],
  },
  {
    title: "Cozinha",
    items: [
      { to: "/cozinha/pedidos", label: "Pedidos", icon: ChefHat, roles: ["admin", "cozinha"] },
      { to: "/cozinha/ordem", label: "Ordem", icon: Flame, roles: ["admin", "cozinha"] },
      { to: "/cozinha/entrega", label: "Entrega", icon: BellRing, roles: ["admin", "cozinha"] },
    ],
  },
];

const sectionsFor = (role: Role) =>
  SECTIONS.map((s) => ({ ...s, items: s.items.filter((i) => i.roles.includes(role)) })).filter((s) => s.items.length > 0);

/** Primeira tela de cada função: a cozinha cai direto na fila de pedidos. */
export const homeFor = (u: User) => (u.role === "cozinha" ? "/cozinha/pedidos" : u.role === "garcom" ? "/mesas" : "/");

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cx("font-display font-light tracking-[-0.04em] whitespace-nowrap uppercase", className)}>
      Comandi<span className="font-semibold text-accent">x</span>
    </span>
  );
}

export function Splash() {
  return (
    <div className="flex min-h-dvh items-center justify-center">
      <Logo className="animate-pulse text-4xl" />
    </div>
  );
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join("");

export function AppLayout() {
  const { user, loading, logout } = useAuth();
  const path = useLocation().pathname;
  // Menu fixo aberto (preferência do navegador); fechado, ele abre ao passar o mouse.
  const [pinned, setPinned] = useState(() => localStorage.getItem("comandix.menu-fixo") === "1");
  const [menu, setMenu] = useState(false);
  useEffect(() => localStorage.setItem("comandix.menu-fixo", pinned ? "1" : "0"), [pinned]);
  useEffect(() => setMenu(false), [path]);

  if (loading) return <Splash />;
  if (!user) return <Navigate to="/login" replace />;

  const sections = sectionsFor(user.role);
  const flat = sections.flatMap((s) => s.items);
  const bar = flat.slice(0, 3);
  const current = flat.find((i) => (i.end ? path === i.to : path.startsWith(i.to))) ?? (path.startsWith("/mesa/") ? flat.find((i) => i.to === "/mesas") : undefined);
  const outsideBar = !bar.some((b) => b === current);
  const label = cx("transition-opacity duration-300", pinned ? "opacity-100" : "opacity-0 group-hover/menu:opacity-100 group-focus-within/menu:opacity-100");

  return (
    <div className="min-h-dvh">
      {/* Desktop: trilho de ícones que se expande em painel com rótulos (como no Yaprova). */}
      <nav
        aria-label="Módulos"
        className={cx(
          "group/menu fixed inset-y-0 left-0 z-40 hidden flex-col overflow-x-hidden overflow-y-auto border-r border-line bg-ink transition-[width,box-shadow] duration-300 md:flex",
          pinned ? "w-60" : "w-16 hover:w-60 hover:shadow-[24px_0_48px_rgb(0_0_0/0.6)] focus-within:w-60",
        )}
        style={{ transitionTimingFunction: "var(--ease-out-soft)" }}
      >
        <div className="flex h-16 shrink-0 items-center border-b border-line px-[1.15rem]">
          <span className="font-display text-2xl font-light text-accent">x</span>
          <Logo className={cx("ml-3 text-xl", label)} />
        </div>

        <div className="flex-1 py-3">
          {sections.map((s) => (
            <div key={s.title} className="mt-3 first:mt-0">
              <p className={cx("label h-7 px-6 pt-2 text-[0.58rem] whitespace-nowrap text-fg-faint", label)}>{s.title}</p>
              {s.items.map(({ to, label: text, icon: Icon, end }) => (
                <NavLink
                  key={to}
                  to={to}
                  end={end}
                  className={({ isActive }) =>
                    cx(
                      "relative flex h-11 items-center gap-4 px-[1.4rem] whitespace-nowrap transition-colors duration-300",
                      isActive || (end && path.startsWith("/mesa/")) ? "bg-surface-1 text-accent" : "text-fg-faint hover:bg-surface-1 hover:text-fg",
                    )
                  }
                >
                  {({ isActive }) => (
                    <>
                      {(isActive || (end && path.startsWith("/mesa/"))) && <span className="absolute inset-y-2.5 left-0 w-0.5 bg-accent" />}
                      <Icon size={18} strokeWidth={1.6} className="shrink-0" />
                      <span className={cx("label text-[0.7rem]", label)}>{text}</span>
                    </>
                  )}
                </NavLink>
              ))}
            </div>
          ))}
        </div>

        <div className="border-t border-line py-2">
          <button onClick={() => setPinned((p) => !p)} aria-pressed={pinned} className="flex h-11 w-full items-center gap-4 px-[1.4rem] whitespace-nowrap text-fg-faint hover:text-fg">
            {pinned ? <PanelLeftClose size={18} strokeWidth={1.6} className="shrink-0" /> : <PanelLeftOpen size={18} strokeWidth={1.6} className="shrink-0" />}
            <span className={cx("label text-[0.7rem]", label)}>{pinned ? "Recolher menu" : "Fixar menu aberto"}</span>
          </button>
          <button onClick={logout} className="flex h-11 w-full items-center gap-4 px-[1.4rem] whitespace-nowrap text-fg-faint hover:text-accent">
            <LogOut size={18} strokeWidth={1.6} className="shrink-0" />
            <span className={cx("label text-[0.7rem]", label)}>Sair</span>
          </button>
        </div>
      </nav>

      <div className={cx("transition-[padding] duration-300", pinned ? "md:pl-60" : "md:pl-16")}>
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-6 border-b border-line/70 bg-ink/75 px-5 backdrop-blur-xl sm:px-8 lg:px-10">
          <div className="flex min-w-0 items-center gap-4">
            <Logo className="text-xl md:hidden" />
            {current && (
              <p className="label hidden truncate text-fg-faint md:block">
                {sections.find((s) => s.items.includes(current))?.title} <span className="mx-2 text-line-strong">/</span>
                <span className="text-fg">{current.label}</span>
              </p>
            )}
          </div>
          <div className="flex items-center gap-3">
            <div className="text-right leading-tight">
              <p className="text-sm">{user.name.split(" ")[0]}</p>
              <p className="label mt-0.5 text-[0.55rem] text-accent">{ROLE_LABEL[user.role]}</p>
            </div>
            <span className="grid size-9 place-items-center rounded-full border border-line-strong font-display text-xs font-medium">{initials(user.name)}</span>
          </div>
        </header>

        <PrintStatus />
        <main key={path} className="mx-auto w-full max-w-7xl px-5 pt-8 pb-[calc(6rem+env(safe-area-inset-bottom))] sm:px-8 sm:pt-10 md:pb-16 lg:px-10">
          <Outlet />
        </main>
      </div>

      {/* Celular: atalhos principais + Menu com todos os módulos. */}
      <nav aria-label="Módulos" className="pb-safe fixed inset-x-0 bottom-0 z-40 border-t border-line bg-ink/90 backdrop-blur-xl md:hidden">
        <div className="flex h-16">
          {bar.map(({ to, label: text, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) => cx("relative flex flex-1 flex-col items-center justify-center gap-1.5 transition-colors", (isActive || current === bar.find((b) => b.to === to)) && !menu ? "text-accent" : "text-fg-faint")}
            >
              {({ isActive }) => (
                <>
                  {(isActive || current?.to === to) && !menu && <span className="absolute top-0 h-0.5 w-8 bg-accent" />}
                  <Icon size={20} strokeWidth={1.6} />
                  <span className="label text-[0.55rem]">{text}</span>
                </>
              )}
            </NavLink>
          ))}
          <button
            onClick={() => setMenu((m) => !m)}
            aria-expanded={menu}
            className={cx("relative flex flex-1 flex-col items-center justify-center gap-1.5 transition-colors", menu || (outsideBar && current) ? "text-accent" : "text-fg-faint")}
          >
            {(menu || (outsideBar && current)) && <span className="absolute top-0 h-0.5 w-8 bg-accent" />}
            {menu ? <X size={20} strokeWidth={1.6} /> : <Menu size={20} strokeWidth={1.6} />}
            <span className="label text-[0.55rem]">Menu</span>
          </button>
        </div>
      </nav>

      {menu && (
        <div className="fixed inset-x-0 top-0 bottom-16 z-30 overflow-y-auto bg-ink md:hidden" role="dialog" aria-label="Menu" style={{ animation: "surge .25s ease both" }}>
          <div className="flex items-center gap-4 border-b border-line px-5 py-5">
            <span className="grid size-12 place-items-center rounded-full border border-line-strong font-display text-sm">{initials(user.name)}</span>
            <div>
              <p className="font-display text-lg">{user.name}</p>
              <p className="label text-[0.58rem] text-accent">{ROLE_LABEL[user.role]}</p>
            </div>
          </div>
          {sections.map((s) => (
            <div key={s.title} className="border-b border-line py-3">
              <p className="label px-5 py-2 text-[0.58rem] text-fg-faint">{s.title}</p>
              {s.items.map(({ to, label: text, icon: Icon, end }) => (
                <NavLink key={to} to={to} end={end} className={({ isActive }) => cx("relative flex h-12 items-center gap-4 px-5", isActive ? "text-accent" : "text-fg-muted")}>
                  {({ isActive }) => (
                    <>
                      {isActive && <span className="absolute inset-y-3 left-0 w-0.5 bg-accent" />}
                      <Icon size={19} strokeWidth={1.6} />
                      <span className="label text-[0.72rem]">{text}</span>
                    </>
                  )}
                </NavLink>
              ))}
            </div>
          ))}
          <button onClick={logout} className="flex h-14 w-full items-center gap-4 px-5 text-fg-faint">
            <LogOut size={19} strokeWidth={1.6} />
            <span className="label text-[0.72rem]">Sair</span>
          </button>
        </div>
      )}
    </div>
  );
}

/** Bloqueia a tela para quem não tem a função; manda para a tela inicial da própria função. */
export function RequireRole({ roles, children }: { roles: Role[]; children: ReactNode }) {
  const { user } = useAuth();
  if (!user) return null;
  return roles.includes(user.role) ? children : <Navigate to={homeFor(user)} replace />;
}

export { ALL };
