"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { ROLE_LABEL } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cx } from "./ui";

const NAV = [
  { href: "/", label: "Mesas", icon: "▦", admin: false },
  { href: "/produtos", label: "Cardápio", icon: "◫", admin: false },
  { href: "/equipe", label: "Equipe", icon: "◉", admin: true },
  { href: "/mesas", label: "Salão", icon: "⊞", admin: true },
];

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cx("headline font-extrabold tracking-tight", className)}>
      Comandi<span className="text-magenta">x</span>
    </span>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, loading, logout } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (!loading && !user) router.replace("/login");
  }, [loading, user, router]);

  if (!user) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Logo className="animate-pulse text-4xl" />
      </div>
    );
  }

  const items = NAV.filter((n) => !n.admin || user.role === "admin");
  const isActive = (href: string) => (href === "/" ? pathname === "/" || pathname.startsWith("/mesa/") : pathname.startsWith(href));

  return (
    <div className="grid-bg flex min-h-dvh flex-col">
      <header className="sticky top-0 z-40 border-b border-onyx bg-ink/90 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5">
          <Link href="/">
            <Logo className="text-2xl" />
          </Link>
          <nav className="hidden gap-8 sm:flex">
            {items.map((n) => (
              <Link
                key={n.href}
                href={n.href}
                className={cx(
                  "kicker border-b-2 py-5 transition-colors",
                  isActive(n.href) ? "border-magenta text-white" : "border-transparent text-slate hover:text-white",
                )}
              >
                {n.label}
              </Link>
            ))}
          </nav>
          <div className="flex items-center gap-4">
            <div className="text-right leading-tight">
              <p className="text-sm font-medium">{user.name.split(" ")[0]}</p>
              <p className="kicker text-[0.6rem] text-magenta">{ROLE_LABEL[user.role]}</p>
            </div>
            <button
              onClick={() => {
                logout();
                router.replace("/login");
              }}
              className="kicker border border-outer px-3 py-2 text-[0.6rem] text-slate transition-colors hover:border-magenta hover:text-magenta"
            >
              Sair
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-5 pt-8 pb-28 sm:pb-12">{children}</main>

      <nav className="pb-safe fixed inset-x-0 bottom-0 z-40 border-t border-onyx bg-ink/95 backdrop-blur sm:hidden">
        <div className="flex">
          {items.map((n) => (
            <Link
              key={n.href}
              href={n.href}
              className={cx(
                "flex flex-1 flex-col items-center gap-1 border-t-2 py-3 transition-colors",
                isActive(n.href) ? "border-magenta text-white" : "border-transparent text-slate",
              )}
            >
              <span className="text-lg leading-none">{n.icon}</span>
              <span className="kicker text-[0.55rem]">{n.label}</span>
            </Link>
          ))}
        </div>
      </nav>
    </div>
  );
}
