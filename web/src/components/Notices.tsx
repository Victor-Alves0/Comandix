import { Ban, BellRing, Volume2, VolumeX, X } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Link, useLocation } from "react-router";
import { api, can, clock, pad, type ActiveItem, type Notice } from "../lib/api";
import { useAuth } from "../lib/auth";
import { playSound, setSoundOn, soundLocked, soundOn, subscribeSound } from "../lib/sounds";
import { usePolling } from "../lib/usePolling";
import { useProductionArea } from "./Areas";
import { cx, useToast } from "./ui";

type Saved = { last: number | null; pending: Notice[] };

function load(key: string): Saved {
  try {
    return { last: null, pending: [], ...JSON.parse(localStorage.getItem(key) ?? "{}") };
  } catch {
    return { last: null, pending: [] };
  }
}

/** Botão de som do topo; a escolha vale para este aparelho. */
export function SoundToggle() {
  const { user } = useAuth();
  const on = useSyncExternalStore(subscribeSound, soundOn);
  const allowed = user?.role !== "garcom" || can(user, "som");
  // Sem o botão, o som fica ligado: ninguém pode ficar mudo sem ter como voltar.
  useEffect(() => {
    if (!allowed && !on) setSoundOn(true);
  }, [allowed, on]);
  if (!allowed) return null;
  const Icon = on ? Volume2 : VolumeX;
  return (
    <button onClick={() => setSoundOn(!on)} aria-pressed={on} aria-label={on ? "Desligar os sons" : "Ligar os sons"} title={on ? "Sons ligados" : "Sons desligados"} className={cx("grid size-8 place-items-center border border-line transition-colors hover:border-line-strong", on ? "text-fg-muted" : "text-fg-faint")}>
      <Icon size={15} strokeWidth={1.6} />
    </button>
  );
}

/** Avisos do salão e som dos pedidos novos na produção, em qualquer tela. */
export function Notices() {
  const { user } = useAuth();
  const path = useLocation().pathname;
  if (!user) return null;
  const kitchen = user.role === "cozinha" || (user.role === "admin" && path.startsWith("/cozinha"));
  return (
    <>
      {kitchen && <KitchenBell />}
      {user.role !== "cozinha" && <HallNotices userId={user.id} />}
    </>
  );
}

/** Toca quando aparece pedido novo na produção. A primeira leitura só anota o que já estava lá. */
function KitchenBell() {
  const toast = useToast();
  const { area } = useProductionArea();
  const seen = useRef<Set<number> | null>(null);
  const locked = useSyncExternalStore(subscribeSound, soundLocked);
  const { data } = usePolling(() => api<ActiveItem[]>("/items?kitchen=1"), 5000);
  useEffect(() => {
    if (!data) return;
    const pending = data.filter((i) => i.status === "pendente" && (!area || i.area_id === area));
    // Item transferido pode virar uma linha nova, mas não é pedido novo.
    const fresh = seen.current ? pending.filter((i) => !seen.current!.has(i.id) && !i.transferred_from) : [];
    seen.current = new Set(pending.map((i) => i.id));
    if (fresh.length) {
      playSound("pedido");
      const tables = [...new Set(fresh.map((i) => pad(i.table_number)))].join(", ");
      toast(`Pedido novo · mesa ${tables}`);
    }
  }, [data, area, toast]);
  if (!locked) return null;
  return <p className="border-b border-line bg-warning/10 px-5 py-2.5 text-center text-sm text-warning sm:px-8 lg:px-10">Toque na tela para ativar o som dos pedidos.</p>;
}

/** Recusado e chamado da produção ficam na tela até alguém marcar como visto; pronto é só um toque e um aviso rápido. */
function HallNotices({ userId }: { userId: number }) {
  const toast = useToast();
  const key = `comandix.avisos.${userId}`;
  const [saved, setSaved] = useState<Saved>(() => load(key));
  const { data } = usePolling(() => api<{ last: number; notices: Notice[] }>(`/notices${saved.last === null ? "" : `?after=${saved.last}`}`), 5000);

  useEffect(() => {
    if (!data) return;
    const known = saved.last ?? 0;
    const fresh = data.notices.filter((n) => n.id > known);
    if (saved.last !== null && !fresh.length) return;
    if (fresh.some((n) => n.kind === "recusado")) playSound("recusado");
    else if (fresh.some((n) => n.kind === "chamado")) playSound("chamado");
    else if (fresh.length) playSound("pronto");
    for (const n of fresh) if (n.kind === "pronto") toast(`Mesa ${pad(n.table_number)}: ${n.text} pronto`);
    const next = { last: Math.max(known, ...fresh.map((n) => n.id), saved.last === null ? data.last : 0), pending: [...saved.pending, ...fresh.filter((n) => n.kind !== "pronto")] };
    localStorage.setItem(key, JSON.stringify(next));
    setSaved(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  function dismiss(id: number) {
    const next = { ...saved, pending: saved.pending.filter((n) => n.id !== id) };
    localStorage.setItem(key, JSON.stringify(next));
    setSaved(next);
  }

  if (!saved.pending.length) return null;
  return (
    <div className="border-b border-line" role="alert">
      {saved.pending.map((n) => (
        <div key={n.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 bg-accent/12 px-5 py-2.5 text-sm sm:px-8 lg:px-10">
          {n.kind === "chamado" ? <BellRing size={16} className="shrink-0 text-accent" style={{ animation: "pulso 2s infinite" }} /> : <Ban size={16} className="shrink-0 text-accent" style={{ animation: "pulso 2s infinite" }} />}
          <p className="min-w-0 flex-1">
            <strong className="font-medium">{n.kind === "chamado" ? `${n.source || "Produção"} chamando` : `Mesa ${pad(n.table_number)}`}</strong>
            {n.kind === "chamado" && n.table_number > 0 && ` · mesa ${pad(n.table_number)}`}
            {n.text && (
              <>
                {" "}
                · <span className="text-accent">{n.text}</span>
              </>
            )}
            <span className="text-fg-muted">
              {" "}
              · {n.kind === "recusado" && n.source ? `${n.source}, ` : ""}
              {n.created_by.split(" ")[0]}, {clock(n.created_at)}
            </span>
          </p>
          {n.table_number > 0 && (
            <Link to={`/mesa/${n.table_number}`} className="label text-[0.6rem] text-fg hover:text-accent">
              Ver mesa
            </Link>
          )}
          <button onClick={() => dismiss(n.id)} className="label flex items-center gap-1.5 text-[0.6rem] text-fg-muted hover:text-fg">
            <X size={12} /> Entendi
          </button>
        </div>
      ))}
    </div>
  );
}
