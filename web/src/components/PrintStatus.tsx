import { Printer, RotateCcw, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { ago, api, isFinancial, since, type PrintResult, type QueueStatus } from "../lib/api";
import { useAuth } from "../lib/auth";
import { usePolling } from "../lib/usePolling";
import { cx, useToast } from "./ui";

/**
 * Aviso do topo quando alguma impressora para (sem papel, tampa aberta, desligada) ou tem cupons esperando.
 * Os cupons não se perdem: ficam na fila e saem sozinhos, em ordem, quando a impressora volta.
 */
export function PrintStatus() {
  const { user } = useAuth();
  const toast = useToast();
  const { data, refresh } = usePolling(() => api<QueueStatus[]>("/print-queue"), 6000);
  const [busy, setBusy] = useState<number | null>(null);
  const problems = (data ?? []).filter((q) => q.state === "erro" || q.queued > 0 || q.state === "aviso");
  if (!problems.length) return null;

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

  return (
    <div className="border-b border-line" role="status" aria-live="polite">
      {problems.map((q) => {
        const stopped = q.state === "erro" || q.queued > 0;
        return (
          <div key={q.printer_id} className={cx("flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-2.5 text-sm sm:px-8 lg:px-10", stopped ? "bg-accent/12" : "bg-warning/10")}>
            {stopped ? <TriangleAlert size={16} className="shrink-0 text-accent" style={{ animation: "pulso 2s infinite" }} /> : <Printer size={16} className="shrink-0 text-warning" />}
            <p className="min-w-0 flex-1">
              <strong className="font-medium">{q.name}</strong>
              <span className={stopped ? "text-accent" : "text-warning"}> · {q.message || (q.queued ? "imprimindo a fila" : "")}</span>
              {q.queued > 0 && (
                <span className="text-fg-muted">
                  {" "}
                  · {q.queued} {q.queued === 1 ? "cupom esperando" : "cupons esperando"}
                  {q.oldest_at && since(q.oldest_at) !== "agora" && ` ${ago(q.oldest_at)}`}.<span className="hidden sm:inline"> Saem sozinhos, em ordem, quando ela voltar.</span>
                </span>
              )}
              {!stopped && <span className="text-fg-muted"> · troque a bobina assim que puder.</span>}
            </p>
            {q.queued > 0 && (
              <button onClick={() => retry(q)} disabled={busy === q.printer_id} className="label flex items-center gap-1.5 text-[0.6rem] text-fg hover:text-accent disabled:opacity-50">
                <RotateCcw size={12} className={busy === q.printer_id ? "animate-spin" : ""} /> Tentar agora
              </button>
            )}
            {q.queued > 0 && user?.role === "admin" && (
              <Link to="/gestao/impressoras" className="label text-[0.6rem] text-fg-faint hover:text-fg">
                Ver fila
              </Link>
            )}
            {q.queued > 0 && isFinancial(user) && user?.role !== "admin" && <span className="label text-[0.56rem] text-fg-faint">Gerente pode mover para outra impressora</span>}
          </div>
        );
      })}
    </div>
  );
}
