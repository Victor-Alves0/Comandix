import { Printer, RotateCcw, TriangleAlert, X } from "lucide-react";
import { useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router";
import { ago, api, clock, isFinancial, since, type PrintResult, type QueueStatus } from "../lib/api";
import { useAuth } from "../lib/auth";
import { usePolling } from "../lib/usePolling";
import { cx, useToast } from "./ui";

/** Impressora com problema (desligada, sem papel, tampa aberta) ou com cupons esperando. */
export const printProblems = (list: QueueStatus[] | null | undefined) => (list ?? []).filter((q) => q.state === "erro" || q.queued > 0 || q.state === "aviso");

/** Parou de vez (ou tem cupom preso), e não só um aviso como "pouco papel". */
export const printStopped = (q: QueueStatus) => q.state === "erro" || q.queued > 0;

/** Texto do problema, o mesmo no popup e nos Avisos da home. */
export const printText = (q: QueueStatus) => q.message || (q.queued ? "imprimindo a fila" : "");

type Closed = Record<number, { since: string; queued: number }>;
const CLOSED_KEY = "comandix.impressoras.fechadas";

/**
 * Popup no canto superior direito quando alguma impressora para ou tem cupons esperando.
 * Fecha no X; volta se a situação mudar (outro problema) ou se mais cupons entrarem na fila.
 * Os cupons não se perdem: ficam na fila e saem sozinhos, em ordem, quando a impressora volta.
 */
export function PrintStatus() {
  const { user } = useAuth();
  const toast = useToast();
  const { data, refresh } = usePolling(() => api<QueueStatus[]>("/print-queue"), 6000);
  const [busy, setBusy] = useState<number | null>(null);
  // Fechado no X: guarda a situação de quando fechou e quantos cupons esperavam (vale até fechar a aba).
  const [closed, setClosed] = useState<Closed>(() => {
    try {
      return JSON.parse(sessionStorage.getItem(CLOSED_KEY) ?? "{}");
    } catch {
      return {};
    }
  });
  const problems = printProblems(data).filter((q) => {
    const c = closed[q.printer_id];
    return !c || c.since !== q.since || q.queued > c.queued;
  });
  const corner = document.getElementById("avisos-fixos");
  if (!problems.length || !corner) return null;

  async function retry(q: QueueStatus) {
    if (!q.head_job_id) return;
    setBusy(q.printer_id);
    try {
      const r = await api<PrintResult>(`/print-jobs/${q.head_job_id}/retry`, { method: "POST" });
      toast(r.ok ? `${q.name} voltou: imprimindo a fila` : `${q.name}: ${r.error}`, r.ok ? "print" : "error");
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(null);
      refresh();
    }
  }

  return createPortal(
    problems.map((q) => {
      const stopped = printStopped(q);
      return (
        <div
          key={q.printer_id}
          role="alert"
          className={cx("pointer-events-auto flex items-start gap-3 border border-l-2 border-line-strong bg-surface-2 py-3 pr-2 pl-4 text-sm shadow-[0_20px_40px_-12px_rgb(0_0_0/0.8)]", stopped ? "border-l-accent" : "border-l-warning")}
          style={{ animation: "entra .3s var(--ease-out-soft) both" }}
        >
          <span className="mt-0.5 shrink-0">{stopped ? <TriangleAlert size={16} className="text-accent" style={{ animation: "pulso 2s infinite" }} /> : <Printer size={16} className="text-warning" />}</span>
          <div className="min-w-0 flex-1">
            <p className="break-words">
              <strong className="font-medium">{q.name}</strong>
              <span className={stopped ? "text-accent" : "text-warning"}> · {printText(q)}</span>
            </p>
            {q.queued > 0 && (
              <p className="mt-1 text-fg-muted">
                {q.queued} {q.queued === 1 ? "cupom esperando" : "cupons esperando"}
                {q.oldest_at && since(q.oldest_at) !== "agora" && ` ${ago(q.oldest_at)}`}. Saem sozinhos, em ordem, quando ela voltar.
              </p>
            )}
            {!stopped && <p className="mt-1 text-fg-muted">Troque a bobina assim que puder.</p>}
            <p className="mt-0.5 text-xs text-fg-faint">
              Desde {clock(q.since)}
              {since(q.since) !== "agora" && ` · ${ago(q.since)}`}
            </p>
            {q.queued > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
                <button onClick={() => retry(q)} disabled={busy === q.printer_id} className="label flex items-center gap-1.5 text-[0.6rem] text-accent hover:underline disabled:opacity-50">
                  <RotateCcw size={12} className={busy === q.printer_id ? "animate-spin" : ""} /> Tentar agora
                </button>
                {user?.role === "admin" && (
                  <Link to="/gestao/impressoras" className="label text-[0.6rem] text-fg-faint hover:text-fg">
                    Ver fila
                  </Link>
                )}
                {isFinancial(user) && user?.role !== "admin" && <span className="label text-[0.56rem] text-fg-faint">Gerente pode mover para outra impressora</span>}
              </div>
            )}
          </div>
          <button
            onClick={() => {
              const next = { ...closed, [q.printer_id]: { since: q.since, queued: q.queued } };
              sessionStorage.setItem(CLOSED_KEY, JSON.stringify(next));
              setClosed(next);
            }} aria-label="Fechar aviso" className="flex size-6 shrink-0 items-center justify-center text-fg-faint hover:text-fg">
            <X size={14} />
          </button>
        </div>
      );
    }),
    corner,
  );
}
