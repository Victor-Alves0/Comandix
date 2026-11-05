import { ArrowRightLeft, MoreVertical, Plus, Printer as PrinterIcon, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { DesignEditor, DesignPreview } from "../components/DesignEditor";
import { TicketPreview } from "../components/TicketEditor";
import { DEFAULT_DESIGN, fromLegacy } from "../lib/design";
import { DeleteAction, Alert, Button, Empty, Expander, Field, IconButton, Loading, PageHeader, SectionTitle, Sheet, Switch, Tag, TextField, cx, menuFrom, stagger, useMenu, useToast, type MenuItem } from "../components/ui";
import { api, clock, pad, since, type PrintJob, type PrintResult, type PrintStyle, type Printer } from "../lib/api";
import { usePolling } from "../lib/usePolling";

// O que sai em cada impressora é escolhido no produto (ou na categoria inteira), não aqui.
type Form = Omit<Printer, "last_status" | "last_error" | "last_at" | "product_ids">;
const blank: Form = { id: 0, name: "", address: "", paper: 80, style: "destaque", print_orders: true, print_bills: false, active: true };

const KIND: Record<PrintJob["kind"], string> = { pedido: "Pedido", conta: "Conta", teste: "Teste" };

export function Printers() {
  const toast = useToast();
  const [printers, setPrinters] = useState<Printer[] | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState<number | null>(null);
  const [testingForm, setTestingForm] = useState(false);
  const [editing, setEditing] = useState(false); // editor do cupom personalizado
  const { data: jobs, refresh: refreshJobs } = usePolling(() => api<PrintJob[]>("/print-jobs"), 5000);
  const openMenu = useMenu();

  const load = useCallback(() => api<Printer[]>("/printers").then(setPrinters), []);
  useEffect(() => {
    load();
  }, [load]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    setSaving(true);
    setError("");
    try {
      if (form.id) await api(`/printers/${form.id}`, { method: "PUT", body: form });
      else await api("/printers", { method: "POST", body: form });
      toast("Impressora salva");
      setForm(null);
      load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function test(p: Printer) {
    setTesting(p.id);
    try {
      const r = await api<PrintResult>(`/printers/${p.id}/test`, { method: "POST" });
      if (r.ok) toast(`Página de teste enviada para ${p.name}`, "print");
      else toast(r.error ?? "Falha na impressão", "error");
    } finally {
      setTesting(null);
      load();
      refreshJobs();
    }
  }

  // Testa o que está no formulário, mesmo sem salvar.
  async function testForm() {
    if (!form) return;
    setTestingForm(true);
    try {
      const r = await api<PrintResult>("/printers/test", { method: "POST", body: form });
      if (r.ok) toast("Teste enviado para a impressora", "print");
      else toast(r.error ?? "Falha na impressão", "error");
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setTestingForm(false);
    }
  }

  async function act(j: PrintJob, path: string, body?: unknown) {
    try {
      const r = await api<PrintResult | undefined>(`/print-jobs/${j.id}/${path}`, { method: "POST", body });
      if (path === "discard") toast("Impressão cancelada. O pedido continua na mesa.");
      else if (r?.ok) toast(`Impresso em ${r.printer}`, "print");
      else toast(`${r?.printer}: ${r?.error ?? "falha"} (segue na fila)`, "error");
    } catch (e) {
      toast((e as Error).message, "error");
    }
    load();
    refreshJobs();
  }

  // Ações do cupom: botão direito na linha ou o botão ⋯.
  function jobMenu(j: PrintJob): MenuItem[] {
    if (j.status !== "fila") return [{ label: "Imprimir 2ª via", icon: <RotateCcw size={15} />, onSelect: () => act(j, "retry") }];
    const others = (printers ?? []).filter((p) => p.active && p.id !== j.printer_id);
    return others.map((p): MenuItem => ({ label: `Imprimir em ${p.name}`, icon: <ArrowRightLeft size={15} />, onSelect: () => act(j, "move", { printer_id: p.id }) }));
  }
  const queued = jobs?.filter((j) => j.status === "fila").length ?? 0;

  if (!printers) return <Loading />;

  return (
    <>
      <PageHeader
        kicker="Gestão"
        title="Impressoras"
        action={
          <Button aria-label="Nova impressora"
            onClick={() => {
              setError("");
              setForm({ ...blank });
            }}
          >
            <Plus size={15} /> <span className="hidden sm:inline">Nova impressora</span>
          </Button>
        }
      />

      {printers.length === 0 ? (
        <Empty icon={<PrinterIcon size={28} strokeWidth={1.2} />} title="Nenhuma impressora cadastrada" />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {printers.map((p, i) => (
            <article key={p.id} className={cx("card entra flex flex-col", !p.active && "opacity-50")} style={stagger(i)}>
              <button
                onClick={() => {
                  setError("");
                  setForm({ id: p.id, name: p.name, address: p.address, paper: p.paper, style: p.style, layout: p.layout, design: p.design, print_orders: p.print_orders, print_bills: p.print_bills, active: p.active });
                }}
                className="flex flex-1 items-start gap-4 p-5 text-left transition-colors hover:bg-surface-2/60"
              >
                <span className="relative flex size-12 shrink-0 items-center justify-center border border-line-strong text-fg-muted">
                  <PrinterIcon size={20} strokeWidth={1.4} />
                  <span
                    className={cx("absolute -top-1 -right-1 size-2.5 rounded-full border-2 border-surface-1", p.last_status === "ok" ? "bg-success" : p.last_status === "aviso" ? "bg-warning" : p.last_status === "erro" ? "bg-accent" : "bg-fg-faint")}
                    title={p.last_status === "erro" ? p.last_error : p.last_status === "ok" ? "Respondendo" : "Ainda não imprimiu"}
                  />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[1.05rem]">{p.name}</p>
                  <p className="font-mono text-sm text-fg-faint">
                    {p.address} · {p.paper} mm
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {p.print_orders && <Tag tone="orange">Pedidos · {p.product_ids.length}</Tag>}
                    <Tag>{STYLES.find((x) => x.value === p.style)?.label}</Tag>
                    {p.print_bills && <Tag tone="success">Contas</Tag>}
                    {!p.active && <Tag>Desligada</Tag>}
                  </div>
                  {(p.last_status === "erro" || p.last_status === "aviso") && <p className={cx("mt-3 text-xs", p.last_status === "erro" ? "text-accent" : "text-warning")}>{p.last_error}</p>}
                </div>
              </button>
              <div className="flex border-t border-line">
                <button onClick={() => test(p)} disabled={testing === p.id} className="label flex h-11 flex-1 items-center justify-center gap-2 text-[0.6rem] text-fg-muted transition-colors hover:bg-surface-2 hover:text-accent disabled:opacity-50">
                  {testing === p.id ? <span className="size-3 animate-spin border-2 border-current border-t-transparent" /> : <PrinterIcon size={13} />} Testar
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      <section className="entra mt-14" style={stagger(3)}>
        <SectionTitle right={<span className={cx("label", queued ? "text-accent" : "text-fg-faint")}>{queued ? `${queued} na fila` : `${jobs?.length ?? 0} recentes`}</span>}>Fila e impressões</SectionTitle>
        {!jobs ? (
          <Loading />
        ) : jobs.length === 0 ? (
          <p className="text-sm text-fg-faint">Nada impresso ainda.</p>
        ) : (
          <ul className="border border-line">
            {jobs.map((j) => (
              <li
                key={j.id}
                onContextMenu={(e) => jobMenu(j).length && openMenu(e, jobMenu(j), `${j.printer_name} · ${j.summary}`)}
                className={cx("flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-4 py-3 last:border-b-0", j.status === "fila" && "bg-accent/[0.06]", j.status === "descartado" && "opacity-45")}
              >
                <span
                  className={cx("size-2 shrink-0 rounded-full", j.status === "ok" ? "bg-success" : j.status === "fila" ? "bg-accent" : "bg-fg-faint")}
                  style={j.status === "fila" ? { animation: "pulso 2s infinite" } : undefined}
                />
                <span className="w-14 shrink-0 text-sm text-fg-faint tabular-nums">{clock(j.created_at)}</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm">
                    {j.printer_name} · {KIND[j.kind]}
                    {j.table_number ? ` · Mesa ${pad(j.table_number)}` : ""} <span className="text-fg-faint">· {j.summary}</span>
                  </p>
                  <p className={cx("truncate text-xs", j.status === "fila" || j.status === "erro" ? "text-accent" : "text-fg-faint")}>
                    {j.status === "fila"
                      ? `Na fila · ${j.error || "aguardando a vez"}${j.attempts ? ` · ${j.attempts} ${j.attempts === 1 ? "tentativa" : "tentativas"}` : ""}`
                      : j.status === "descartado"
                        ? "Impressão cancelada"
                        : j.status === "erro"
                          ? j.error
                          : `${j.created_by || "sistema"} · ${since(j.created_at)}${j.attempts > 1 ? ` · saiu na ${j.attempts}ª tentativa` : ""}`}
                  </p>
                </div>
                {j.status === "fila" && (
                  <div className="flex w-full gap-2 sm:w-auto">
                    <Button variant="outline" className="h-9 flex-1 px-3 sm:flex-none" onClick={() => act(j, "retry")}>
                      Tentar novamente
                    </Button>
                    <Button variant="danger" className="h-9 flex-1 px-3 sm:flex-none" onClick={() => act(j, "discard")}>
                      Cancelar
                    </Button>
                  </div>
                )}
                {jobMenu(j).length > 0 && (
                  <IconButton label="Ações" onClick={(e) => openMenu(menuFrom(e), jobMenu(j), `${j.printer_name} · ${j.summary}`)} className="size-9 border-transparent">
                    <MoreVertical size={15} />
                  </IconButton>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <Sheet
        open={!!form}
        wide
        onClose={() => (editing ? setEditing(false) : setForm(null))}
        kicker="Gestão"
        title={form?.id ? "Editar impressora" : "Nova impressora"}
        actions={
          !!form?.id && (
            <DeleteAction
              what={form.name || "impressora"}
              text="O histórico continua com o nome."
              onConfirm={() =>
                api(`/printers/${form.id}`, { method: "DELETE" }).then(
                  () => (toast(`${form.name} excluída`), setForm(null), load()),
                  (e) => setError(e.message),
                )
              }
            />
          )
        }
        footer={
          <div className="grid grid-cols-2 gap-2">
            <Button size="lg" variant="outline" type="button" loading={testingForm} onClick={testForm}>
              Testar
            </Button>
            <Button size="lg" type="submit" form="printer-form" loading={saving}>
              Salvar
            </Button>
          </div>
        }
      >
        {form && (
          <form id="printer-form" onSubmit={save} className="space-y-6">
            <TextField label="Nome" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Cozinha 1, Bar, Caixa…" required autoFocus />
            <TextField
              label="IP e porta"
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value.trim() })}
              placeholder="192.168.1.50:9100"
              required
            />
            <Field label="Largura do papel">
              <div className="grid grid-cols-2 gap-2">
                {([80, 58] as const).map((mm) => (
                  <button
                    key={mm}
                    type="button"
                    onClick={() => setForm({ ...form, paper: mm })}
                    aria-pressed={form.paper === mm}
                    className={cx("h-12 border text-sm transition-colors", form.paper === mm ? "border-accent bg-accent/10 text-fg" : "border-line text-fg-muted hover:border-line-strong")}
                  >
                    {mm} mm <span className="text-fg-faint">· {mm === 80 ? "48" : "32"} colunas</span>
                  </button>
                ))}
              </div>
            </Field>

            <Expander title="Configurações">
            <div className="-m-4 divide-y divide-line">
              <div className="flex items-center justify-between px-4 py-3">
                <div>
                  <p className="text-sm">Imprime pedidos</p>
                  <p className="text-xs text-fg-faint">Via da produção ou do bar.</p>
                </div>
                <Switch checked={form.print_orders} onChange={(v) => setForm({ ...form, print_orders: v })} label="Imprime pedidos" />
              </div>
              <div className="flex items-center justify-between px-4 py-3">
                <div>
                  <p className="text-sm">Imprime contas</p>
                  <p className="text-xs text-fg-faint">Pré-conta e comprovante ao fechar a mesa.</p>
                </div>
                <Switch checked={form.print_bills} onChange={(v) => setForm({ ...form, print_bills: v })} label="Imprime contas" />
              </div>
              {!!form.id && (
                <div className="flex items-center justify-between px-4 py-3">
                  <p className="text-sm">Ligada</p>
                  <Switch checked={form.active} onChange={(v) => setForm({ ...form, active: v })} label="Ligada" />
                </div>
              )}
            </div>
            </Expander>

            <Expander title="Estilo do cupom" summary={STYLES.find((x) => x.value === form.style)?.label}>
              <div className="grid gap-4 sm:grid-cols-[1fr_auto]">
                <div className="self-start">
                  <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Estilo do cupom">
                    {STYLES.map((st) => (
                      <button
                        key={st.value}
                        type="button"
                        role="radio"
                        aria-checked={form.style === st.value}
                        onClick={() => {
                          // Quem nunca montou um cupom começa do modelo; quem tem o antigo continua com ele até editar.
                          setForm({ ...form, style: st.value, design: st.value === "personalizado" && !form.design && !form.layout?.length ? DEFAULT_DESIGN : form.design });
                          if (st.value === "personalizado") setEditing(true);
                        }}
                        className={cx("h-12 border px-3 text-left text-sm transition-colors", form.style === st.value ? "border-accent bg-accent/10" : "border-line hover:border-line-strong")}
                      >
                        {st.label}
                      </button>
                    ))}
                  </div>
                  {form.style === "personalizado" && (
                    <Button type="button" variant="outline" className="mt-2 w-full" onClick={() => setEditing(true)}>
                      Editar cupom
                    </Button>
                  )}
                </div>
                {form.style !== "personalizado" ? (
                  <StylePreview style={form.style} paper={form.paper} />
                ) : form.design ? (
                  <DesignPreview design={form.design} paper={form.paper} />
                ) : (
                  <TicketPreview blocks={form.layout ?? []} paper={form.paper} />
                )}
              </div>
            </Expander>
            <Alert>{error}</Alert>
          </form>
        )}
      </Sheet>
      {form && editing && (
        <DesignEditor
          value={form.design ?? (form.layout?.length ? fromLegacy(form.layout) : DEFAULT_DESIGN)}
          paper={form.paper}
          // Salvo do editor novo, o cupom passa a ser desenhado (o antigo deixa de valer).
          onChange={(design) => setForm((f) => f && { ...f, design, layout: undefined })}
          onClose={() => setEditing(false)}
        />
      )}
    </>
  );
}

const STYLES: { value: PrintStyle; label: string }[] = [
  { value: "destaque", label: "Destaque" },
  { value: "compacto", label: "Compacto" },
  { value: "grande", label: "Grande" },
  { value: "personalizado", label: "Personalizado" },
];

/** Prévia do cupom de pedido no estilo escolhido (papel térmico: preto no branco). */
function StylePreview({ style, paper }: { style: PrintStyle; paper: 58 | 80 }) {
  const s = style;
  return (
    <div className={cx("mx-auto bg-[#f4f1ea] px-3 py-3 font-mono text-[0.62rem] leading-tight text-black shadow-[0_10px_30px_-10px_rgb(0_0_0/0.8)]", paper === 58 ? "w-44" : "w-60")} aria-hidden>
      {s === "compacto" ? (
        <>
          <p className="flex justify-between text-[0.8rem] font-bold">
            <span>MESA 07</span>
            <span>COZINHA</span>
          </p>
          <p>30/10 13:40 · Ana · #12</p>
          <p className="my-1 border-t border-dashed border-black/60" />
        </>
      ) : (
        <div className="text-center">
          {s === "destaque" ? <p className="bg-black px-1 text-left font-bold text-white">COZINHA</p> : <p className="text-[0.75rem] font-bold">COZINHA</p>}
          <p className="my-0.5 text-[1.6rem] leading-none font-light tracking-tight">MESA 07</p>
          <p className={cx(s === "destaque" ? "font-bold" : "text-[0.72rem]")}>30/10/2026 13:40</p>
          <p className={cx(s === "grande" && "text-[0.72rem]")}>Ana · Sequência #12</p>
          <p className="my-1 border-t-2 border-double border-black/70" />
        </div>
      )}
      {[
        ["2 HAMBÚRGUER DA CASA", "", "OBS: SEM CEBOLA"],
        ["1 SUCO", "> MORANGO", ""],
      ].map(([item, opt, obs]) => (
        <div key={item} className="border-b border-dashed border-black/40 py-0.5">
          <p className={cx(s === "compacto" ? "font-bold" : s === "grande" ? "text-[0.95rem] leading-snug" : "text-[0.75rem]")}>{item}</p>
          {opt && <p className={cx("pl-2", s !== "compacto" && "text-[0.7rem]")}>{opt}</p>}
          {obs && <p className={cx("pl-2 font-bold", s !== "compacto" && "text-[0.7rem]")}>{obs}</p>}
        </div>
      ))}
    </div>
  );
}
