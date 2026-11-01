import { Download } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Alert, Button, PageHeader, SectionTitle, TextField, useToast } from "../components/ui";
import { api, tokenStore } from "../lib/api";
import { useAuth } from "../lib/auth";

/** Configurações de quem está logado: a própria senha e o certificado do aparelho. */
export function Account() {
  const { user } = useAuth();
  const toast = useToast();
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const needCurrent = user?.role !== "admin";

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      const res = await api<{ token: string }>("/auth/password", { method: "POST", body: { current, password } });
      tokenStore.set(res.token); // os outros aparelhos saem; este continua logado
      setCurrent("");
      setPassword("");
      toast("Senha trocada");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <PageHeader kicker="Conta" title="Configurações" />
      <section className="max-w-md">
        <SectionTitle>Trocar senha</SectionTitle>
        <form onSubmit={save} className="mt-4 space-y-4">
          {needCurrent && <TextField label="Senha atual" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />}
          <TextField label="Nova senha" hint="Mínimo de 3 caracteres" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          <Alert>{error}</Alert>
          <Button type="submit" size="lg" className="w-full" loading={saving} disabled={!password || (needCurrent && !current)}>
            Trocar senha
          </Button>
        </form>
      </section>
      <section className="mt-10 max-w-md">
        <SectionTitle>Certificado</SectionTitle>
        <a href="/comandix-ca.crt" download="comandix-ca.crt" className="card mt-4 flex items-center gap-4 px-5 py-4 text-sm transition-colors hover:border-accent">
          <Download size={18} strokeWidth={1.6} className="text-accent" />
          Baixar certificado
        </a>
      </section>
    </>
  );
}
