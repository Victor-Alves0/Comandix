import { LayoutGrid, LogOut, Settings2, UsersRound, UtensilsCrossed } from "lucide-react";
import { NavLink, Navigate, Outlet, useLocation } from "react-router";
import { ROLE_LABEL } from "../lib/api";
import { useAuth } from "../lib/auth";
import { cx } from "./ui";

const NAV = [
  { to: "/", label: "Mesas", Icon: LayoutGrid, admin: false },
  { to: "/cardapio", label: "Cardápio", Icon: UtensilsCrossed, admin: false },
  { to: "/equipe", label: "Equipe", Icon: UsersRound, admin: true },
  { to: "/salao", label: "Salão", Icon: Settings2, admin: true },
];

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cx("font-display font-light tracking-[-0.04em] uppercase", className)}>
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

export function AppLayout() {
  const { user, loading, logout } = useAuth();
  const { pathname } = useLocation();

  if (loading) return <Splash />;
  if (!user) return <Navigate to="/login" replace />;

  const items = NAV.filter((n) => !n.admin || user.role === "admin");
  const isActive = (to: string) => (to === "/" ? pathname === "/" || pathname.startsWith("/mesa/") : pathname.startsWith(to));

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-40 border-b border-line/70 bg-ink/70 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-8 px-5">
          <NavLink to="/" aria-label="Início">
            <Logo className="text-[1.6rem]" />
          </NavLink>
          <nav className="hidden h-full gap-7 sm:flex">
            {items.map(({ to, label }) => (
              <NavLink
                key={to}
                to={to}
                className={cx("label relative flex items-center transition-colors duration-300", isActive(to) ? "text-fg" : "text-fg-faint hover:text-fg-muted")}
              >
                {label}
                <span className={cx("absolute inset-x-0 bottom-0 h-0.5 origin-left bg-accent transition-transform duration-500", isActive(to) ? "scale-x-100" : "scale-x-0")} />
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-4">
            <div className="text-right leading-tight">
              <p className="text-sm text-fg">{user.name.split(" ")[0]}</p>
              <p className="label mt-0.5 text-[0.56rem] text-accent">{ROLE_LABEL[user.role]}</p>
            </div>
            <button
              onClick={logout}
              aria-label="Sair"
              title="Sair"
              className="flex size-10 items-center justify-center border border-line-strong text-fg-faint transition-colors duration-300 hover:border-accent hover:text-accent"
            >
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </header>

      <main key={pathname} className="mx-auto w-full max-w-6xl flex-1 px-5 pt-10 pb-32 sm:pb-16">
        <Outlet />
      </main>

      <nav className="pb-safe fixed inset-x-0 bottom-0 z-40 border-t border-line/70 bg-ink/85 backdrop-blur-xl sm:hidden">
        <div className="flex">
          {items.map(({ to, label, Icon }) => (
            <NavLink
              key={to}
              to={to}
              className={cx("relative flex flex-1 flex-col items-center gap-1.5 pt-3 pb-2.5 transition-colors duration-300", isActive(to) ? "text-fg" : "text-fg-faint")}
            >
              <span className={cx("absolute inset-x-6 top-0 h-0.5 origin-center bg-accent transition-transform duration-500", isActive(to) ? "scale-x-100" : "scale-x-0")} />
              <Icon size={19} strokeWidth={1.6} className={isActive(to) ? "text-accent" : ""} />
              <span className="label text-[0.55rem]">{label}</span>
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  );
}

export function AdminOnly({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  return user?.role === "admin" ? children : <Navigate to="/" replace />;
}
