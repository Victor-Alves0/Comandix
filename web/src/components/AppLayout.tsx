import {
  CreditCard,
  DatabaseBackup,
  LockKeyhole,
  HandCoins,
  House,
  ChartColumn,
  ChefHat,
  Flame,
  History,
  ArrowRightLeft,
  LayoutGrid,
  LogOut,
  Menu,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Power,
  Printer,
  Settings2,
  Target,
  UsersRound,
  Wallet,
  X,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link, Navigate, Outlet, useLocation, useNavigate } from "react-router";
import { trackPage } from "../lib/telemetry";
import { ROLE_LABEL, api, type Role, type User } from "../lib/api";
import { Notices, SoundToggle } from "./Notices";
import { PrintStatus } from "./PrintStatus";
import { useAuth } from "../lib/auth";
import { ConfirmDialog, Kbd, Sheet, cx, useHotkeys, useToast } from "./ui";

export type Item = { to: string; label: string; icon: LucideIcon; roles: Role[]; desc: string; soon?: boolean }; // soon: card sem função, ainda não existe
export type Module = { key: string; title: string; icon: LucideIcon; desc: string; items: Item[]; to?: string; roles?: Role[] };

const ALL: Role[] = ["admin", "caixa", "garcom", "cozinha"];

// Os módulos do sistema. A barra lateral mostra só os módulos; cada um abre uma página com os cards das funções.
export const MODULES: Module[] = [
  { key: "inicio", title: "Início", icon: House, desc: "O dia em números", to: "/", roles: ["admin", "caixa"], items: [] },
  {
    key: "mesas",
    title: "Mesas",
    icon: LayoutGrid,
    desc: "Atendimento do salão, contas e caixa",
    items: [
      { to: "/mesas", label: "Mesas", icon: LayoutGrid, roles: ["admin", "caixa", "garcom"], desc: "Mapa do salão, abrir mesa e lançar pedidos" },
      { to: "/contas", label: "Contas", icon: Wallet, roles: ["admin", "caixa"], desc: "Contas abertas e quem pediu para fechar" },
      { to: "/caixa", label: "Caixa", icon: HandCoins, roles: ["admin", "caixa"], desc: "Abertura, sangria, suprimento e fechamento do dia" },
    ],
  },
  {
    key: "gestao",
    title: "Gestão",
    icon: Settings2,
    desc: "Cadastros e configurações",
    items: [
      { to: "/gestao/geral", label: "Geral", icon: Settings2, roles: ["admin"], desc: "Mesas, produção, pagamentos, conta e comprovantes" },
      { to: "/gestao/produtos", label: "Produtos", icon: Package, roles: ["admin"], desc: "Preço, categorias e produtos" },
      { to: "/gestao/funcionarios", label: "Funcionários", icon: UsersRound, roles: ["admin"], desc: "Garçons, caixa e produção, com login e função" },
      { to: "/gestao/impressoras", label: "Impressoras", icon: Printer, roles: ["admin"], desc: "Impressoras de rede e a fila de impressão" },
      { to: "/gestao/pagamentos", label: "Pagamentos", icon: CreditCard, roles: ["admin"], desc: "Controle financeiro do negócio", soon: true },
      { to: "/gestao/backups", label: "Backups", icon: DatabaseBackup, roles: ["admin"], desc: "Exportar e importar os dados" },
    ],
  },
  {
    key: "relatorios",
    title: "Relatórios",
    icon: ChartColumn,
    desc: "Vendas, metas e histórico",
    items: [
      { to: "/relatorios/vendas", label: "Vendas", icon: ChartColumn, roles: ["admin"], desc: "Faturamento, garçons, produtos, horários e perdas" },
      { to: "/relatorios/metas", label: "Metas", icon: Target, roles: ["admin"], desc: "Meta do dia e do mês e o ritmo até lá" },
      { to: "/relatorios/historico", label: "Histórico", icon: History, roles: ["admin"], desc: "Todas as contas fechadas, item por item" },
      { to: "/relatorios/transferencias", label: "Transferências", icon: ArrowRightLeft, roles: ["admin"], desc: "Itens que mudaram de mesa, quando e por quem" },
      { to: "/relatorios/caixas", label: "Caixas", icon: LockKeyhole, roles: ["admin", "caixa"], desc: "Turnos de caixa, sobras, faltas e 2ª via" },
    ],
  },
  {
    key: "cozinha",
    title: "Produção",
    icon: ChefHat,
    desc: "Fila de produção",
    items: [
      { to: "/cozinha/pedidos", label: "Solicitados", icon: ChefHat, roles: ["admin", "cozinha", "garcom"], desc: "Tudo o que foi pedido, em ordem de chegada" },
      { to: "/cozinha/ordem", label: "Preparando", icon: Flame, roles: ["admin", "cozinha", "garcom"], desc: "O que está em preparo agora" },
      { to: "/cozinha/historico", label: "Histórico", icon: History, roles: ["admin", "cozinha", "garcom"], desc: "O que saiu, tempos de preparo e o que foi recusado" },
    ],
  },
];

export const hubPath = (m: Module) => m.to ?? `/m/${m.key}`;

/** Módulos que a função enxerga, só com as funções dela dentro. */
export const modulesFor = ({ role, view_areas }: Pick<User, "role" | "view_areas">) =>
  MODULES.filter((m) => m.key !== "cozinha" || role !== "garcom" || view_areas?.length) // garçom só vê se acompanha alguma área
    .map((m) => ({ ...m, items: m.items.filter((i) => i.roles.includes(role)) })).filter((m) => (m.to ? m.roles!.includes(role) : m.items.length > 0));

/** Em qual módulo a tela atual está (a mesa aberta conta como Mesas). */
const moduleOf = (mods: Module[], path: string) =>
  mods.find((m) => (m.to ? path === m.to : path === hubPath(m) || m.items.some((i) => path.startsWith(i.to)) || (m.key === "mesas" && path.startsWith("/mesa/"))));

/** Primeira tela de cada função: a produção cai direto na fila de pedidos. */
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
  useEffect(() => trackPage(path), [path]);
  const navigate = useNavigate();
  const [help, setHelp] = useState(false);
  const toast = useToast();
  const [leaving, setLeaving] = useState(false); // opções do Sair
  const [confirmOff, setConfirmOff] = useState(false);
  const [off, setOff] = useState(false);

  // Só o gerente tem o que escolher; os outros saem direto.
  const askLeave = () => (user?.role === "admin" ? setLeaving(true) : logout());
  const shutdown = async () => {
    try {
      await api("/system/shutdown", { method: "POST" });
      setOff(true);
    } catch (e) {
      toast((e as Error).message, "error");
      setConfirmOff(false);
    }
  };

  // Alt+1…9 levam a cada item do menu lateral, na ordem; "?" mostra a lista de atalhos.
  const jump = user ? (modulesFor(user).length === 1 ? modulesFor(user)[0].items.map((i) => i.to) : modulesFor(user).map(hubPath)) : [];
  const keys: Record<string, () => void> = { "?": () => setHelp((h) => !h) };
  jump.slice(0, 9).forEach((to, i) => (keys[`alt+${i + 1}`] = () => navigate(to)));
  useHotkeys(keys, !!user);

  // Esc volta uma página (não há botão de voltar no topo). Janela, menu ou painel aberto ficam com o Esc.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const modal = document.querySelector('[role="dialog"], [role="menu"]');
      setTimeout(() => {
        if (modal || e.defaultPrevented) return;
        if ((window.history.state?.idx ?? 0) > 0) navigate(-1);
        else if (window.location.pathname !== "/") navigate("/");
      });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navigate]);

  if (loading) return <Splash />;
  if (!user) return <Navigate to="/login" replace />;
  if (off) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-4 px-6 text-center">
        <Logo className="text-4xl" />
        <p className="label text-accent">Sistema desligado</p>
      </div>
    );
  }

  const mods = modulesFor(user);
  const active = moduleOf(mods, path);
  const page = active?.items.find((i) => path.startsWith(i.to)) ?? (path.startsWith("/mesa/") ? active?.items[0] : undefined);
  // Quem usa um módulo só (garçom, cozinha) vê as funções direto, sem a página do módulo no meio.
  const single = mods.length === 1;
  const links = single
    ? mods[0].items.map((i) => ({ key: i.to, to: i.to, label: i.label, icon: i.icon, on: i === page }))
    : mods.map((m) => ({ key: m.key, to: hubPath(m), label: m.title, icon: m.icon, on: m === active }));
  const bar = links.length > 4 ? links.slice(0, 3) : links;
  const overflow = links.length > 4;
  const label = cx("transition-opacity duration-300", pinned ? "opacity-100" : "opacity-0 group-hover/menu:opacity-100 group-focus-within/menu:opacity-100");

  return (
    <div className="min-h-dvh">
      {/* Desktop: trilho de ícones que se expande em painel com rótulos (como no Yaprova). */}
      <nav
        aria-label="Módulos"
        className={cx(
          "group/menu sem-barra fixed inset-y-0 left-0 z-40 hidden flex-col overflow-x-hidden overflow-y-auto border-r border-line bg-ink transition-[width,box-shadow] duration-300 md:flex",
          pinned ? "w-60" : "w-16 hover:w-60 hover:shadow-[24px_0_48px_rgb(0_0_0/0.6)] focus-within:w-60",
        )}
        style={{ transitionTimingFunction: "var(--ease-out-soft)" }}
      >
        <div className="flex h-16 shrink-0 items-center border-b border-line px-[0.9375rem]">
          <img src="/favicon.svg" alt="" className="size-[2.125rem] shrink-0" />
          <Logo className={cx("ml-3 text-xl", label)} />
        </div>

        <div className="flex-1 py-4">
          {links.map(({ key, to, label: text, icon: Icon, on }) => (
            <Link
              key={key}
              to={to}
              aria-current={on ? "page" : undefined}
              className={cx("relative flex h-12 items-center gap-4 px-[1.4rem] whitespace-nowrap transition-colors duration-300", on ? "bg-surface-1 text-accent" : "text-fg-faint hover:bg-surface-1 hover:text-fg")}
            >
              {on && <span className="absolute inset-y-3 left-0 w-0.5 bg-accent" />}
              <Icon size={19} strokeWidth={1.6} className="shrink-0" />
              <span className={cx("label text-[0.7rem]", label)}>{text}</span>
            </Link>
          ))}
        </div>

        <div className="border-t border-line py-2">
          <button onClick={() => setPinned((p) => !p)} aria-pressed={pinned} className="flex h-11 w-full items-center gap-4 px-[1.4rem] whitespace-nowrap text-fg-faint hover:text-fg">
            {pinned ? <PanelLeftClose size={18} strokeWidth={1.6} className="shrink-0" /> : <PanelLeftOpen size={18} strokeWidth={1.6} className="shrink-0" />}
            <span className={cx("label text-[0.7rem]", label)}>{pinned ? "Recolher menu" : "Fixar menu aberto"}</span>
          </button>
          <Link to="/configuracoes" className="flex h-11 w-full items-center gap-4 px-[1.4rem] whitespace-nowrap text-fg-faint hover:text-fg">
            <Settings2 size={18} strokeWidth={1.6} className="shrink-0" />
            <span className={cx("label text-[0.7rem]", label)}>Configurações</span>
          </Link>
          <button onClick={askLeave} className="flex h-11 w-full items-center gap-4 px-[1.4rem] whitespace-nowrap text-fg-faint hover:text-accent">
            <LogOut size={18} strokeWidth={1.6} className="shrink-0" />
            <span className={cx("label text-[0.7rem]", label)}>Sair</span>
          </button>
        </div>
      </nav>

      <div className={cx("transition-[padding] duration-300", pinned ? "md:pl-60" : "md:pl-16")}>
        <header className="sticky top-0 z-30 flex h-[calc(4rem+var(--topo))] items-center justify-between gap-6 border-b border-line/70 bg-ink/75 px-5 pt-[var(--topo)] backdrop-blur-xl sm:px-8 lg:px-10">
          <div className="flex min-w-0 items-center gap-4">
            <Logo className="text-xl md:hidden" />
            {active && (
              <p className="label hidden truncate text-fg-faint md:block">
                {page && !single && page.label !== active.title ? (
                  <>
                    <Link to={hubPath(active)} className="transition-colors hover:text-fg">
                      {active.title}
                    </Link>
                    <span className="mx-2 text-line-strong">/</span>
                    <span className="text-fg">{page.label}</span>
                  </>
                ) : (
                  <span className="text-fg">{page?.label ?? active.title}</span>
                )}
              </p>
            )}
          </div>
          <div className="flex items-center gap-3">
            <button onClick={() => setHelp(true)} title="Atalhos do teclado (?)" className="hidden h-8 items-center gap-2 border border-line px-2.5 text-fg-faint transition-colors hover:border-line-strong hover:text-fg lg:flex">
              <span className="label text-[0.55rem]">Atalhos</span>
              <Kbd>?</Kbd>
            </button>
            <SoundToggle />
            <div className="text-right leading-tight">
              <p className="text-sm">{user.name.split(" ")[0]}</p>
              <p className="label mt-0.5 text-[0.55rem] text-accent">{user.area_name || ROLE_LABEL[user.role]}</p>
            </div>
            <span className="grid size-9 place-items-center rounded-full border border-line-strong font-display text-xs font-medium">{initials(user.name)}</span>
          </div>
        </header>

        <PrintStatus />
        <Notices />
        <Shortcuts open={help} onClose={() => setHelp(false)} modules={links.map((l) => l.label)} />
        <main key={path} className="mx-auto w-full max-w-7xl px-5 pt-8 pb-[calc(6rem+env(safe-area-inset-bottom))] sm:px-8 sm:pt-10 md:pb-16 lg:px-10">
          <Outlet />
        </main>
      </div>

      {/* Celular: atalhos principais + Menu com todos os módulos. */}
      <nav aria-label="Módulos" className="pb-safe fixed inset-x-0 bottom-[var(--kb)] z-40 border-t border-line bg-ink/90 backdrop-blur-xl md:hidden">
        <div className="flex h-16">
          {bar.map(({ key, to, label: text, icon: Icon, on }) => (
            <Link key={key} to={to} onClick={() => setMenu(false)} className={cx("relative flex flex-1 flex-col items-center justify-center gap-1.5 transition-colors", on && !menu ? "text-accent" : "text-fg-faint")}>
              {on && !menu && <span className="absolute top-0 h-0.5 w-8 bg-accent" />}
              <Icon size={20} strokeWidth={1.6} />
              <span className="label text-[0.55rem]">{text}</span>
            </Link>
          ))}
          <button
            onClick={() => setMenu((m) => !m)}
            aria-expanded={menu}
            className={cx("relative flex flex-1 flex-col items-center justify-center gap-1.5 transition-colors", menu || (overflow && links.slice(3).some((l) => l.on)) ? "text-accent" : "text-fg-faint")}
          >
            {(menu || (overflow && links.slice(3).some((l) => l.on))) && <span className="absolute top-0 h-0.5 w-8 bg-accent" />}
            {menu ? <X size={20} strokeWidth={1.6} /> : <Menu size={20} strokeWidth={1.6} />}
            <span className="label text-[0.55rem]">Menu</span>
          </button>
        </div>
      </nav>

      {menu && (
        <div className="fixed inset-x-0 top-0 bottom-[calc(4rem+var(--sb)+var(--kb))] z-30 overflow-y-auto bg-ink pt-[var(--topo)] md:hidden" role="dialog" aria-label="Menu" style={{ animation: "surge .25s ease both" }}>
          <div className="flex items-center gap-4 border-b border-line px-5 py-5">
            <span className="grid size-12 place-items-center rounded-full border border-line-strong font-display text-sm">{initials(user.name)}</span>
            <div>
              <p className="font-display text-lg">{user.name}</p>
              <p className="label text-[0.58rem] text-accent">{user.area_name || ROLE_LABEL[user.role]}</p>
            </div>
          </div>
          <div className="border-b border-line py-3">
            {links.map(({ key, to, label: text, icon: Icon, on }) => (
              <Link key={key} to={to} onClick={() => setMenu(false)} className={cx("relative flex h-14 items-center gap-4 px-5", on ? "text-accent" : "text-fg-muted")}>
                {on && <span className="absolute inset-y-3 left-0 w-0.5 bg-accent" />}
                <Icon size={19} strokeWidth={1.6} />
                <span className="label text-[0.72rem]">{text}</span>
              </Link>
            ))}
          </div>
          <Link to="/configuracoes" onClick={() => setMenu(false)} className="flex h-14 items-center gap-4 px-5 text-fg-muted">
            <Settings2 size={19} strokeWidth={1.6} />
            <span className="label text-[0.72rem]">Configurações</span>
          </Link>
          <button onClick={askLeave} className="flex h-14 w-full items-center gap-4 px-5 text-fg-faint">
            <LogOut size={19} strokeWidth={1.6} />
            <span className="label text-[0.72rem]">Sair</span>
          </button>
        </div>
      )}

      <Sheet open={leaving} onClose={() => setLeaving(false)} title="Sair">
        <div className="grid gap-2">
          <button onClick={logout} className="card flex items-center gap-4 px-5 py-4 text-left transition-colors hover:border-accent">
            <LogOut size={18} strokeWidth={1.6} className="text-fg-muted" />
            <span className="text-sm">Sair</span>
          </button>
          <button onClick={() => (setLeaving(false), setConfirmOff(true))} className="card flex items-center gap-4 px-5 py-4 text-left transition-colors hover:border-accent">
            <Power size={18} strokeWidth={1.6} className="text-accent" />
            <span className="text-sm">Desligar sistema</span>
          </button>
        </div>
      </Sheet>
      {confirmOff && (
        <ConfirmDialog
          title="Desligar o sistema?"
          text="Todos os aparelhos param até ligar de novo no computador."
          confirm="Desligar"
          icon={<Power size={14} />}
          onConfirm={shutdown}
          onClose={() => setConfirmOff(false)}
        />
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

const SHORTCUTS: [string, [string, string][]][] = [
  ["Mapa de mesas", [["0–9", "digitar o número da mesa"], ["↵", "abrir a mesa digitada"], ["/", "focar o campo da mesa"]]],
  ["Dentro da mesa", [["P", "lançar pedido (ou abrir a mesa livre)"], ["C", "pedir a conta"], ["T", "transferir / juntar"], ["A", "adiantamentos"], ["R", "receber a conta"], ["Esc", "voltar ao mapa"]]],
  ["Lançar pedido", [["digitar", "busca no cardápio (o cursor já começa lá)"], ["↑ ↓", "escolher o item"], ["↵", "um resultado: selecionar; vários: ir para a lista. Selecionado: quantidade, observação e conferência"], ["← →", "diminuir / aumentar a quantidade"], ["Tab", "trocar entre Lançar e Conferir"], ["Ctrl ↵", "ir para Conferir e lançar"], ["Esc", "limpar a busca / fechar"]]],
  ["Produtos", [["Tab", "trocar entre Todos, Ativos e Desativados"]]],
  ["Produção", [["Tab", "trocar entre Solicitados e Preparando"]]],
  ["Receber conta", [["1–9", "lançar a forma de pagamento"], ["Ctrl ↵", "confirmar o recebimento"]]],
];

/** Lista de atalhos do teclado (tecla "?"). */
function Shortcuts({ open, onClose, modules }: { open: boolean; onClose: () => void; modules: string[] }) {
  const groups: [string, [string, string][]][] = [["Geral", [["?", "mostrar esta lista"], ...modules.slice(0, 9).map((m, i): [string, string] => [`Alt ${i + 1}`, m])]], ...SHORTCUTS];
  return (
    <Sheet open={open} onClose={onClose} wide kicker="Teclado" title="Atalhos">
      <div className="grid gap-x-10 gap-y-8 sm:grid-cols-2">
        {groups.map(([title, list]) => (
          <section key={title}>
            <p className="label mb-3 text-[0.6rem] text-accent">{title}</p>
            <ul className="space-y-2.5">
              {list.map(([k, what]) => (
                <li key={k + what} className="flex items-baseline justify-between gap-4 text-sm">
                  <span className="text-fg-muted">{what}</span>
                  <kbd className="shrink-0 border border-line-strong px-1.5 py-0.5 font-sans text-[0.68rem] text-fg">{k}</kbd>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Sheet>
  );
}
