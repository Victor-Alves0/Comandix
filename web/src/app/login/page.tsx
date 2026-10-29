"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Logo } from "@/components/AppShell";
import { Button, ErrorText, Field, Input } from "@/components/ui";
import { useAuth } from "@/lib/auth";

export default function LoginPage() {
  const { user, login } = useAuth();
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (user) router.replace("/");
  }, [user, router]);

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
    <div className="grid min-h-dvh lg:grid-cols-2">
      <section className="grid-bg relative hidden flex-col justify-between overflow-hidden border-r border-onyx p-12 lg:flex">
        <Logo className="text-3xl" />
        <div>
          <p className="kicker text-magenta">Bar &amp; Restaurante</p>
          <h1 className="headline mt-4 text-[7.5rem] font-extrabold">
            Pedido
            <br />
            na mão,
            <br />
            <span className="text-magenta">mesa</span>
            <br />
            feliz.
          </h1>
        </div>
        <p className="max-w-sm font-light text-slate">Comandas digitais lançadas direto do celular do garçom. Sem papel, sem erro, sem espera.</p>
        <div aria-hidden className="absolute -right-24 -bottom-24 size-96 border-[3rem] border-magenta/20" />
      </section>

      <section className="flex flex-col justify-center px-6 py-12 sm:px-16">
        <div className="rise mx-auto w-full max-w-sm">
          <Logo className="text-5xl lg:hidden" />
          <p className="kicker mt-10 text-magenta lg:mt-0">Acesso da equipe</p>
          <h2 className="headline mt-3 text-5xl font-extrabold">Entrar</h2>

          <form onSubmit={submit} className="mt-10 space-y-8">
            <Field label="Usuário">
              <Input autoFocus autoCapitalize="none" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="seu.usuario" required />
            </Field>
            <Field label="Senha">
              <Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••" required />
            </Field>
            <ErrorText>{error}</ErrorText>
            <Button type="submit" variant="solid" block disabled={busy}>
              {busy ? "Entrando…" : "Entrar →"}
            </Button>
          </form>
        </div>
      </section>
    </div>
  );
}
