import { LockKeyhole } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { api, isFinancial } from "../lib/api";
import { useAuth } from "../lib/auth";
import { usePolling } from "../lib/usePolling";
import { Loading } from "./ui";

let knownOpen = false; // já visto aberto: troca de tela sem piscar o carregando

/** Com o caixa fechado, mesas e produção dão lugar a este aviso, para todos os perfis. */
export function CashGate({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { data, error } = usePolling(() => api<{ closed: boolean }>("/cash/state"), 5000);
  if (data) knownOpen = !data.closed;
  if (data ? !data.closed : knownOpen || error) return children;
  if (!data) return <Loading />;
  return (
    <section className="entra flex min-h-[60vh] flex-col items-center justify-center gap-8 text-center">
      <LockKeyhole size={40} strokeWidth={1} className="text-accent" />
      <h1 className="display text-[clamp(2rem,9vw,5rem)]">Caixa fechado</h1>
      {user && isFinancial(user) && (
        <Link to="/caixa" className="label border border-accent bg-accent px-8 py-4 text-[0.7rem] text-white transition-colors hover:bg-transparent hover:text-accent">
          Abrir caixa
        </Link>
      )}
    </section>
  );
}
