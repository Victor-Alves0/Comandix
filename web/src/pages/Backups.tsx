import { ArchiveRestore, DatabaseBackup, Download, HardDriveDownload, Trash2, Upload } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Button, Empty, Input, Loading, PageHeader, SectionTitle, Sheet, Tag, stagger, useToast } from "../components/ui";
import { ApiError, api, parseDate, tokenStore } from "../lib/api";

type BackupFile = { name: string; size: number; created_at: string; auto: boolean };

const size = (b: number) => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1).replace(".", ",")} MB`);
const when = (s: string) => parseDate(s).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
const kind = (n: string) =>
  n.startsWith("comandix-auto-") ? "Automático" : n.startsWith("comandix-antes-de-restaurar-") ? "Antes de restaurar" : n.startsWith("comandix-antes-de-apagar-") ? "Antes de apagar" : "Manual";

/** Chamada crua (arquivo em vez de JSON), com o mesmo login da API. */
async function raw(path: string, init: RequestInit = {}) {
  const token = tokenStore.get();
  const res = await fetch(`/api${path}`, { ...init, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...init.headers } });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError(res.status, data.error ?? "Falha na comunicação com o servidor");
  }
  return res;
}

async function download(query = "") {
  const res = await raw(`/backups/export${query}`);
  const name = res.headers.get("Content-Disposition")?.match(/filename="(.+)"/)?.[1] ?? "comandix-backup.db";
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** Gestão → Backups: tudo do estabelecimento (cardápio, histórico, equipe, caixa e configurações) num arquivo. */
export function Backups() {
  const toast = useToast();
  const [data, setData] = useState<{ folder: string; files: BackupFile[] } | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  // Restaurar troca tudo: pede confirmação numa janela antes (arquivo enviado ou backup guardado).
  const [restore, setRestore] = useState<{ file?: File; stored?: BackupFile } | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  // Apagar dados: janela de confirmação em que é preciso digitar APAGAR.
  const [wipe, setWipe] = useState<string | null>(null);
  const [wipePass, setWipePass] = useState("");
  const [wipeError, setWipeError] = useState("");
  const wipeReady = wipe?.trim().toUpperCase() === "APAGAR" && wipePass !== "";

  const load = useCallback(() => api<{ folder: string; files: BackupFile[] }>("/backups").then(setData, (e) => setError(e.message)), []);
  useEffect(() => {
    load();
  }, [load]);

  async function run(key: string, fn: () => Promise<unknown>, ok: string) {
    setBusy(key);
    setError("");
    try {
      await fn();
      toast(ok);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  async function confirmRestore() {
    if (!restore) return;
    setBusy("restore");
    setError("");
    try {
      if (restore.file) await raw("/backups/restore", { method: "POST", body: restore.file });
      else await raw(`/backups/restore?file=${encodeURIComponent(restore.stored!.name)}`, { method: "POST" });
      // Os usuários agora são os do backup: todo mundo entra de novo.
      tokenStore.clear();
      window.location.assign("/login");
    } catch (e) {
      setError((e as Error).message);
      setBusy("");
      setRestore(null);
    }
  }

  async function confirmWipe() {
    setBusy("wipe");
    setError("");
    try {
      await api("/system/reset", { method: "POST", body: { confirm: "APAGAR", password: wipePass } });
      // Sistema novo: só existe o admin inicial, e todos entram de novo.
      tokenStore.clear();
      window.location.assign("/login");
    } catch (e) {
      // Senha errada: a janela fica aberta para tentar de novo; o erro aparece nela.
      setWipeError((e as Error).message);
      setWipePass("");
      setBusy("");
    }
  }

  return (
    <>
      <PageHeader kicker="Gestão" title="Backups">
        <p className="mt-6 max-w-xl text-sm text-fg-muted">Tudo do estabelecimento num arquivo: cardápio, vendas, equipe e configurações.</p>
      </PageHeader>

      <Alert>{error}</Alert>

      <div className="entra grid gap-3 sm:grid-cols-2" style={stagger(1)}>
        <section className="card flex flex-col p-6">
          <HardDriveDownload size={22} strokeWidth={1.4} className="text-accent" />
          <h2 className="display mt-6 text-2xl">Exportar</h2>
          <p className="mt-2 flex-1 text-sm leading-relaxed text-fg-faint">Cópia completa de agora. Guarde num pendrive ou na nuvem.</p>
          <Button size="lg" className="mt-6 self-start" loading={busy === "export"} onClick={() => run("export", () => download(), "Backup baixado")}>
            <Download size={16} /> Baixar backup
          </Button>
        </section>
        <section className="card flex flex-col p-6">
          <Upload size={22} strokeWidth={1.4} className="text-accent" />
          <h2 className="display mt-6 text-2xl">Importar</h2>
          <p className="mt-2 flex-1 text-sm leading-relaxed text-fg-faint">Troca os dados atuais pelos do backup. O atual fica guardado.</p>
          <input
            ref={picker}
            type="file"
            accept=".db,application/octet-stream"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) setRestore({ file: f });
              e.target.value = "";
            }}
          />
          <Button size="lg" variant="outline" className="mt-6 self-start" onClick={() => picker.current?.click()}>
            <Upload size={16} /> Escolher arquivo
          </Button>
        </section>
      </div>

      <section className="entra mt-14" style={stagger(2)}>
        <SectionTitle>Cópias guardadas</SectionTitle>
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <p className="max-w-xl text-sm text-fg-muted">
            Cópia automática todo dia (guarda 30){data ? <> em <code className="text-xs text-fg-faint">{data.folder}</code></> : null}.
          </p>
          <Button variant="outline" loading={busy === "now"} onClick={() => run("now", () => api("/backups", { method: "POST" }).then(load), "Cópia guardada")}>
            <DatabaseBackup size={15} /> Guardar cópia agora
          </Button>
        </div>
        {!data ? (
          <Loading />
        ) : data.files.length === 0 ? (
          <Empty icon={<DatabaseBackup size={28} strokeWidth={1.2} />} title="Nenhuma cópia ainda">
            A primeira cópia automática sai em instantes.
          </Empty>
        ) : (
          <ul className="card divide-y divide-line">
            {data.files.map((f) => (
              <li key={f.name} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4">
                <div className="min-w-0 flex-1">
                  <p className="text-sm tabular-nums">{when(f.created_at)}</p>
                  <p className="mt-0.5 truncate text-xs text-fg-faint">
                    {f.name} · {size(f.size)}
                  </p>
                </div>
                <Tag tone={f.auto ? "muted" : "accent"}>{kind(f.name)}</Tag>
                <div className="flex gap-2">
                  <Button variant="ghost" onClick={() => run("dl" + f.name, () => download(`?file=${encodeURIComponent(f.name)}`), "Backup baixado")} loading={busy === "dl" + f.name}>
                    <Download size={14} /> Baixar
                  </Button>
                  <Button variant="outline" onClick={() => setRestore({ stored: f })}>
                    <ArchiveRestore size={14} /> Restaurar
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="entra mt-14" style={stagger(3)}>
        <SectionTitle>Apagar dados</SectionTitle>
        <div className="card flex flex-wrap items-center justify-between gap-4 border-l-2 border-l-accent p-6">
          <p className="max-w-xl text-sm leading-relaxed text-fg-muted">
            Reseta o sistema: apaga cardápio, vendas, caixa, equipe e configurações e volta ao começo, com o login <strong className="text-fg">admin / admin123</strong>. Antes, uma cópia fica guardada aqui em cima.
          </p>
          <Button
            variant="danger"
            onClick={() => {
              setWipe("");
              setWipePass("");
              setWipeError("");
            }}
          >
            <Trash2 size={15} /> Apagar dados
          </Button>
        </div>
      </section>

      {wipe !== null && (
        <Sheet
          open
          onClose={() => busy !== "wipe" && setWipe(null)}
          kicker="Apagar dados"
          title="Resetar o sistema?"
          footer={
            <div className="flex gap-2">
              <Button size="lg" variant="ghost" onClick={() => setWipe(null)} disabled={busy === "wipe"}>
                Voltar
              </Button>
              <Button size="lg" className="flex-1" loading={busy === "wipe"} disabled={!wipeReady} onClick={confirmWipe}>
                <Trash2 size={16} /> Apagar tudo
              </Button>
            </div>
          }
        >
          <p className="text-sm leading-relaxed text-fg-muted">
            Isto <strong className="text-fg">resetará o sistema</strong>: cardápio, mesas, vendas, histórico, caixa, equipe, impressoras e configurações voltam a ser como na primeira vez que ele foi ligado. Todos saem e só o login{" "}
            <strong className="text-fg">admin / admin123</strong> continua.
          </p>
          <p className="mt-4 border-l-2 border-warning bg-warning/10 px-4 py-3 text-sm">
            Uma cópia do que existe hoje fica guardada em Backups ("Antes de apagar"). Restaurando ela, tudo volta.
          </p>
          <label className="label mt-6 mb-2 block text-fg-faint" htmlFor="confirmar-apagar">
            Para confirmar, digite APAGAR
          </label>
          <Input id="confirmar-apagar" autoComplete="off" autoFocus value={wipe} onChange={(e) => setWipe(e.target.value)} onKeyDown={(e) => e.key === "Enter" && wipeReady && confirmWipe()} placeholder="APAGAR" />
          <label className="label mt-5 mb-2 block text-fg-faint" htmlFor="senha-apagar">
            Sua senha de gerente
          </label>
          <Input id="senha-apagar" type="password" autoComplete="current-password" value={wipePass} onChange={(e) => setWipePass(e.target.value)} onKeyDown={(e) => e.key === "Enter" && wipeReady && confirmWipe()} />
          {wipeError && (
            <p role="alert" className="mt-3 text-sm text-accent">
              {wipeError}
            </p>
          )}
        </Sheet>
      )}

      {restore && (
        <Sheet
          open
          onClose={() => busy !== "restore" && setRestore(null)}
          kicker="Restaurar backup"
          title="Substituir os dados?"
          footer={
            <div className="flex gap-2">
              <Button size="lg" variant="ghost" onClick={() => setRestore(null)} disabled={busy === "restore"}>
                Voltar
              </Button>
              <Button size="lg" className="flex-1" loading={busy === "restore"} onClick={confirmRestore}>
                <ArchiveRestore size={16} /> Substituir os dados
              </Button>
            </div>
          }
        >
          <p className="text-sm leading-relaxed text-fg-muted">
            Todos os dados atuais serão trocados por{" "}
            <strong className="text-fg">{restore.file ? restore.file.name : when(restore.stored!.created_at)}</strong>
            {restore.file ? ` (${size(restore.file.size)})` : ""}.
          </p>
          <p className="mt-4 border-l-2 border-warning bg-warning/10 px-4 py-3 text-sm">
            Uma cópia do que existe hoje fica guardada. Depois, todos entram de novo.
          </p>
        </Sheet>
      )}
    </>
  );
}
