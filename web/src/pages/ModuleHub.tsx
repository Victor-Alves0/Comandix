import { ArrowUpRight } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, Navigate, useParams } from "react-router";
import { modulesFor } from "../components/AppLayout";
import { AreaSelector, useProductionArea } from "../components/Areas";
import { PageHeader, Tag, cx, stagger } from "../components/ui";
import { api, isFinancial, money, since, type ActiveItem, type Dashboard, type Employee, type Floor, type Printer, type Product, type Role, type Settings } from "../lib/api";
import { useAuth } from "../lib/auth";

type Stats = Record<string, { text: string; alert?: boolean }>;

const n = (v: number, one: string, many: string) => `${v} ${v === 1 ? one : many}`;

/** Número ao vivo de cada card: o que interessa saber antes de entrar na tela. */
async function load(key: string, role: Role, area = 0): Promise<Stats> {
  const safe = <T,>(p: Promise<T>) => p.catch(() => null);
  const out: Stats = {};
  if (key === "mesas") {
    const [floor, cash] = await Promise.all([
      safe(api<Floor>("/tables")),
      isFinancial({ id: 0, name: "", role, perms: [], area_id: 0, area_name: "" }) ? safe(api<{ open: { session: { id: number } } | null }>("/cash")) : null,
    ]);
    if (floor) {
      const bill = floor.open.filter((t) => t.bill_requested_at).length;
      out["/mesas"] = { text: `${n(floor.open.length, "aberta", "abertas")} de ${floor.count}` };
      out["/contas"] = { text: bill ? `${n(bill, "mesa pediu", "mesas pediram")} a conta` : "ninguém pediu a conta", alert: bill > 0 };
    }
    if (cash) out["/caixa"] = cash.open ? { text: `Caixa #${cash.open.session.id} aberto` } : { text: "Caixa fechado", alert: true };
  }
  if (key === "gestao") {
    const [products, team, printers, settings] = await Promise.all([
      safe(api<Product[]>("/products?all=1")),
      safe(api<Employee[]>("/employees")),
      safe(api<Printer[]>("/printers")),
      safe(api<Settings>("/settings")),
    ]);
    if (products) out["/gestao/produtos"] = { text: `${n(products.filter((p) => p.active).length, "produto ativo", "produtos ativos")}` };
    if (team) out["/gestao/funcionarios"] = { text: `${n(team.filter((e) => e.active).length, "pessoa", "pessoas")} na equipe` };
    if (printers) {
      const bad = printers.filter((p) => p.active && p.last_status === "erro").length;
      out["/gestao/impressoras"] = printers.length
        ? { text: bad ? `${n(bad, "impressora parada", "impressoras paradas")}` : `${n(printers.length, "impressora", "impressoras")} respondendo`, alert: bad > 0 }
        : { text: "Nenhuma impressora cadastrada", alert: true };
    }
    const backups = await safe(api<{ files: { created_at: string }[] }>("/backups"));
    if (backups) out["/gestao/backups"] = backups.files.length ? { text: `última cópia ${since(backups.files[0].created_at) === "agora" ? "agora" : "há " + since(backups.files[0].created_at)}` } : { text: "Nenhuma cópia ainda", alert: true };
    if (settings) out["/gestao/geral"] = { text: `${settings.table_count} mesas · serviço ${settings.service_percent}%` };
  }
  if (key === "relatorios") {
    const d = await safe(api<Dashboard>("/dashboard"));
    if (d) {
      out["/relatorios/vendas"] = { text: `${money(d.today.revenue_cents)} hoje` };
      out["/relatorios/metas"] = d.goals.daily_cents ? { text: `${Math.round((d.today.revenue_cents / d.goals.daily_cents) * 100)}% da meta do dia` } : { text: "Meta não definida" };
      out["/relatorios/historico"] = { text: `${n(d.today.orders, "conta fechada", "contas fechadas")} hoje` };
      out["/relatorios/caixas"] = { text: d.cash_session ? `Caixa #${d.cash_session} aberto` : "Caixa fechado" };
    }
  }
  if (key === "cozinha") {
    const items = await safe(api<ActiveItem[]>("/items?kitchen=1"));
    if (items) {
      const count = (s: string) => items.filter((i) => i.status === s && (!area || i.area_id === area)).length;
      out["/cozinha/pedidos"] = { text: `${n(count("pendente"), "pendente", "pendentes")}` };
      out["/cozinha/ordem"] = { text: `${count("preparando")} em preparo` };
    }
  }
  return out;
}

/** Página do módulo: um card por função, como os cards do YaProva. */
export function ModuleHub() {
  const { key = "" } = useParams();
  const { user } = useAuth();
  const mod = user ? modulesFor(user).find((m) => m.key === key) : undefined;
  const [stats, setStats] = useState<Stats>({});
  const { area } = useProductionArea();
  const allowed = !!mod; // modulesFor cria objetos novos a cada render: depender de "mod" buscaria sem parar

  useEffect(() => {
    if (!user || !allowed) return;
    let alive = true;
    const run = () => load(key, user.role, area).then((s) => alive && setStats(s));
    run();
    const t = setInterval(run, 15000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [key, user, allowed, area]);

  if (!user) return null;
  if (!mod || mod.to) return <Navigate to="/" replace />;
  if (mod.items.length === 1) return <Navigate to={mod.items[0].to} replace />;

  return (
    <>
      <PageHeader kicker="Módulo" title={mod.title} action={key === "cozinha" ? <AreaSelector /> : undefined}>
        <p className="mt-6 max-w-xl text-sm text-fg-muted">{mod.desc}.</p>
      </PageHeader>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {mod.items.map((it, i) => {
          const s = stats[it.to];
          if (it.soon)
            return (
              <div key={it.to} style={stagger(i + 1)} aria-disabled className="card entra relative flex flex-col justify-between overflow-hidden p-5 opacity-50 sm:min-h-52 sm:p-7">
                <div className="flex items-start justify-between">
                  <span className="flex size-10 items-center justify-center border border-line-strong text-fg-muted sm:size-12">
                    <it.icon size={21} strokeWidth={1.4} />
                  </span>
                  <Tag>Em breve</Tag>
                </div>
                <div className="mt-5 sm:mt-10">
                  <h2 className="display text-2xl sm:text-3xl">{it.label}</h2>
                  <p className="mt-2 text-sm leading-relaxed text-fg-faint">{it.desc}</p>
                </div>
              </div>
            );
          return (
            <Link
              key={it.to}
              to={it.to}
              style={stagger(i + 1)}
              className="card card-hover entra group relative flex flex-col justify-between overflow-hidden p-5 sm:min-h-52 sm:p-7"
            >
              <div className="flex items-start justify-between">
                <span className="flex size-10 items-center justify-center border sm:size-12 border-line-strong text-fg-muted transition-colors duration-300 group-hover:border-accent group-hover:text-accent">
                  <it.icon size={21} strokeWidth={1.4} />
                </span>
                <ArrowUpRight size={20} strokeWidth={1.4} className="text-fg-faint transition-[color,transform] duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-accent" />
              </div>
              <div className="mt-5 sm:mt-10">
                <h2 className="display text-2xl sm:text-3xl">{it.label}</h2>
                <p className="mt-2 text-sm leading-relaxed text-fg-faint">{it.desc}</p>
                <p className={cx("label mt-4 flex h-4 sm:mt-5 items-center gap-2 text-[0.6rem]", s?.alert ? "text-accent" : "text-fg-muted")}>
                  {s && <span className={cx("size-1.5 rounded-full", s.alert ? "bg-accent" : "bg-success")} style={s.alert ? { animation: "pulso 2s infinite" } : undefined} />}
                  {s?.text}
                </p>
              </div>
              {/* Faixa magenta que cresce no hover, como nos cards da FIAP. */}
              <span className="absolute inset-x-0 bottom-0 h-0.5 origin-left scale-x-0 bg-accent transition-transform duration-500 group-hover:scale-x-100" style={{ transitionTimingFunction: "var(--ease-out-soft)" }} />
            </Link>
          );
        })}
      </div>
    </>
  );
}
