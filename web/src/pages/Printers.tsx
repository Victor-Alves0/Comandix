import { Plus, Printer as PrinterIcon } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Combobox } from "../components/Combobox";
import { Alert, Button, Empty, Field, Loading, PageHeader, Sheet, Switch, Tag, TextField, cx, stagger, useToast } from "../components/ui";
import { api, type Printer } from "../lib/api";

const SECTORS: { value: Printer["sector"]; label: string; detail: string }[] = [
  { value: "cozinha", label: "Cozinha", detail: "Imprime os pratos lançados para preparo" },
  { value: "bar", label: "Bar", detail: "Imprime bebidas e drinks" },
  { value: "caixa", label: "Caixa", detail: "Imprime o fechamento da conta" },
];

type Form = Omit<Printer, "id"> & { id: number };
const blank: Form = { id: 0, name: "", address: "", sector: "cozinha", active: true };

export function Printers() {
  const toast = useToast();
  const [printers, setPrinters] = useState<Printer[] | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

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

  if (!printers) return <Loading />;

  return (
    <>
      <PageHeader
        kicker="Gestão"
        title="Impressoras"
        action={
          <Button
            onClick={() => {
              setError("");
              setForm({ ...blank });
            }}
          >
            <Plus size={15} /> <span className="hidden sm:inline">Nova impressora</span>
          </Button>
        }
      />

      <p className="entra mb-8 max-w-2xl text-sm leading-relaxed text-fg-muted">
        Cadastre as impressoras térmicas da rede (padrão ESC/POS, normalmente na porta <span className="text-fg">9100</span>) e o setor de cada uma. A impressão automática dos pedidos usa este cadastro.
      </p>

      {printers.length === 0 ? (
        <Empty icon={<PrinterIcon size={28} strokeWidth={1.2} />} title="Nenhuma impressora cadastrada">
          Ex.: “Cozinha” em 192.168.1.50:9100.
        </Empty>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {printers.map((p, i) => (
            <button
              key={p.id}
              onClick={() => {
                setError("");
                setForm({ ...p });
              }}
              className={cx("card card-hover entra flex items-start gap-4 p-5 text-left", !p.active && "opacity-45")}
              style={stagger(i)}
            >
              <span className="flex size-12 shrink-0 items-center justify-center border border-line-strong text-fg-muted">
                <PrinterIcon size={20} strokeWidth={1.4} />
              </span>
              <div className="min-w-0">
                <p className="truncate">{p.name}</p>
                <p className="font-mono text-sm text-fg-faint">{p.address}</p>
                <div className="mt-2.5 flex gap-2">
                  <Tag tone={p.sector === "cozinha" ? "orange" : p.sector === "bar" ? "info" : "success"}>{SECTORS.find((s) => s.value === p.sector)?.label}</Tag>
                  {!p.active && <Tag>Inativa</Tag>}
                </div>
              </div>
            </button>
          ))}
        </div>
      )}

      <Sheet
        open={!!form}
        onClose={() => setForm(null)}
        kicker="Gestão"
        title={form?.id ? "Editar impressora" : "Nova impressora"}
        footer={
          <Button size="lg" className="w-full" type="submit" form="printer-form" loading={saving}>
            Salvar
          </Button>
        }
      >
        {form && (
          <form id="printer-form" onSubmit={save} className="space-y-6">
            <TextField label="Nome" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Cozinha principal" required autoFocus />
            <TextField label="Endereço na rede" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} placeholder="192.168.1.50:9100" required />
            <Field label="Setor" htmlFor="sector">
              <Combobox id="sector" options={SECTORS} value={form.sector} onChange={(sector) => setForm({ ...form, sector })} />
            </Field>
            {!!form.id && (
              <div className="flex items-center justify-between border border-line px-4 py-3">
                <p className="text-sm">Em uso</p>
                <Switch checked={form.active} onChange={(v) => setForm({ ...form, active: v })} label="Em uso" />
              </div>
            )}
            <Alert>{error}</Alert>
          </form>
        )}
      </Sheet>
    </>
  );
}
