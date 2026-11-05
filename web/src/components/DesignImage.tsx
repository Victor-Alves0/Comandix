import { LoaderCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { api, type TicketDesign } from "../lib/api";
import { cx } from "./ui";

/**
 * Prévia exata: a imagem que o servidor desenha, já em preto e branco, igual à que vai para a impressora.
 * Espera a pessoa parar de mexer (meio segundo) antes de pedir de novo.
 */
export function DesignImage({ design, paper, className, width }: { design: TicketDesign; paper: 58 | 80; className?: string; width?: number }) {
  const [img, setImg] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const key = JSON.stringify(design);

  useEffect(() => {
    let alive = true;
    setBusy(true);
    const t = setTimeout(() => {
      api<{ image: string }>("/printers/preview", { method: "POST", body: { paper, design } })
        .then((r) => {
          if (!alive) return;
          setImg(r.image);
          setError("");
        })
        .catch((e: Error) => alive && setError(e.message))
        .finally(() => alive && setBusy(false));
    }, 500);
    return () => {
      alive = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, paper]);

  return (
    <div
      className={cx("relative mx-auto self-start bg-white p-2 shadow-[0_10px_30px_-10px_rgb(0_0_0/0.8)]", !width && (paper === 58 ? "w-56" : "w-80 max-w-full"), className)}
      style={width ? { width: width + 16 } : undefined}
      aria-label="Prévia exata do cupom"
      aria-busy={busy}
    >
      {img ? <img src={img} alt="Como o cupom sai na impressora" className="block w-full" /> : <div className="h-40" />}
      {busy && (
        <span className="absolute top-2 right-2 text-black/50">
          <LoaderCircle size={16} className="animate-spin" />
        </span>
      )}
      {error && <p className="mt-2 text-xs text-red-700">{error}</p>}
    </div>
  );
}
