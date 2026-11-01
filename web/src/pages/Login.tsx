import { ArrowRight, Eye, EyeOff } from "lucide-react";
import { useState } from "react";
import { Navigate } from "react-router";
import { Logo } from "../components/AppLayout";
import { Alert, Button, Field, Input } from "../components/ui";
import { useAuth } from "../lib/auth";

const BAND = ["Mesa", "Pedido", "Produção", "Caixa", "Autoatendimento"];

export function Login() {
  const { user, login } = useAuth();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to="/" replace />;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await login(username, password);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid min-h-dvh pt-[var(--topo)] lg:grid-cols-[1.15fr_1fr]">
      <section className="relative hidden flex-col justify-between overflow-hidden border-r border-line p-14 lg:flex">
        <span aria-hidden className="texto-vazado display pointer-events-none absolute -right-8 bottom-16 text-[13rem] leading-none opacity-60 select-none">
          Comandix
        </span>

        <Logo className="entra text-3xl" />

        <div className="relative">
          <div className="entra mb-8 flex items-center gap-4" style={{ "--i": 2 } as React.CSSProperties}>
            <span className="h-px w-24 bg-fg-faint" />
            <span className="size-2.5 rounded-full border border-fg-faint" />
            <span className="label text-accent">Bar &amp; restaurante</span>
          </div>
          <h1 className="display entra text-[5.5rem] text-fg-subtle xl:text-[6.5rem]" style={{ "--i": 3 } as React.CSSProperties}>
            Pedido
            <br />
            na mão,
            <br />
            mesa <span className="font-normal text-accent">feliz</span>
            <span className="text-accent">.</span>
          </h1>
          <p className="entra mt-8 max-w-md text-sm leading-relaxed font-light text-fg-muted uppercase" style={{ "--i": 5 } as React.CSSProperties}>
            Salão, produção e caixa no mesmo sistema. Cada pedido registrado, cada venda conferida, cada fechamento sob controle.{" "}
            <strong className="font-medium text-fg">A gestão do seu bar em um só lugar.</strong>
          </p>
        </div>

        <div aria-hidden className="-mx-14 overflow-hidden border-y border-line py-4">
          <div className="faixa-correndo flex w-max gap-10">
            {[...BAND, ...BAND, ...BAND, ...BAND].map((w, i) => (
              <span key={i} className="display flex items-center gap-10 text-3xl text-fg-faint/60">
                {w}
                <span className="size-1.5 rounded-full bg-accent" />
              </span>
            ))}
          </div>
        </div>
      </section>

      <section className="flex flex-col justify-center px-6 py-14 sm:px-16">
        <div className="mx-auto w-full max-w-sm">
          <Logo className="entra text-5xl lg:hidden" />
          <p className="label entra mt-12 text-accent lg:mt-0" style={{ "--i": 1 } as React.CSSProperties}>
            Acesso da equipe
          </p>
          <h2 className="display cursor-after entra mt-3 text-6xl" style={{ "--i": 2 } as React.CSSProperties}>
            Entrar
          </h2>

          <form onSubmit={submit} className="entra mt-12 space-y-6" style={{ "--i": 3 } as React.CSSProperties}>
            <Field label="Usuário" htmlFor="user">
              <Input id="user" autoFocus autoCapitalize="none" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="seu.usuario" required />
            </Field>
            <Field label="Senha" htmlFor="pass">
              <div className="relative">
                <Input id="pass" type={show ? "text" : "password"} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••" required className="pr-12" />
                <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? "Esconder senha" : "Mostrar senha"} className="absolute inset-y-0 right-0 flex w-12 items-center justify-center text-fg-faint hover:text-fg">
                  {show ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </Field>
            <Alert>{error}</Alert>
            <Button type="submit" size="lg" loading={busy} className="group w-full">
              Entrar <ArrowRight size={16} className="transition-transform duration-300 group-hover:translate-x-1" />
            </Button>
          </form>
        </div>
      </section>
    </div>
  );
}
