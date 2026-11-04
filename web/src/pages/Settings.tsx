import { Activity, ChevronRight, Minus, Plus, Printer as PrinterIcon } from "lucide-react";
import { Link } from "react-router";
import { useEffect, useState } from "react";
import { AreaManager } from "../components/Areas";
import { PaymentManager } from "../components/PaymentMethods";
import { Alert, Button, InfoTip, Loading, PageHeader, SectionTitle, Switch, cx, stagger, useToast } from "../components/ui";
import { api, type Printer, type Settings as SettingsData } from "../lib/api";

const PRESETS = [20, 50, 100, 200, 500, 1000];
const MAX = 9999;

export function Settings() {
  const toast = useToast();
  const [saved, setSaved] = useState<SettingsData | null>(null);
  const [count, setCount] = useState("");
  const [service, setService] = useState("");
  const [idle, setIdle] = useState("");
  const [auto, setAuto] = useState(false);
  const [advanceReceipt, setAdvanceReceipt] = useState(false);
  const [transferTicket, setTransferTicket] = useState(false);
  const [skipDelivery, setSkipDelivery] = useState(false);
  const [requireCash, setRequireCash] = useState(true);
  const [drawerControl, setDrawerControl] = useState(true);
  const [printers, setPrinters] = useState<Printer[] | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api<SettingsData>("/settings").then((s) => {
      setSaved(s);
      setCount(String(s.table_count));
      setService(String(s.service_percent));
      setIdle(String(s.idle_minutes));
      setAuto(s.service_auto);
      setAdvanceReceipt(s.advance_receipt);
      setTransferTicket(s.transfer_ticket);
      setSkipDelivery(s.skip_delivery);
      setRequireCash(s.require_cash);
      setDrawerControl(s.drawer_control);
    });
    api<Printer[]>("/printers").then(setPrinters, () => setPrinters([]));
  }, []);

  // Liga/desliga na hora: a impressora passa (ou deixa) de tirar pré-conta e comprovante.
  async function toggleBills(p: Printer, on: boolean) {
    try {
      await api(`/printers/${p.id}`, { method: "PUT", body: { ...p, print_bills: on } });
      setPrinters((ps) => ps?.map((x) => (x.id === p.id ? { ...x, print_bills: on } : x)) ?? null);
      toast(on ? `${p.name} agora imprime contas` : `${p.name} não imprime mais contas`);
    } catch (e) {
      toast((e as Error).message, "error");
    }
  }

  const n = Number(count);
  const sp = Number(service);
  const im = Number(idle);
  const valid = Number.isInteger(n) && n >= 1 && n <= MAX && service !== "" && sp >= 0 && sp <= 30 && im >= 5 && im <= 600;
  const changed = valid && (n !== saved?.table_count || sp !== saved?.service_percent || im !== saved?.idle_minutes || auto !== saved?.service_auto || advanceReceipt !== saved?.advance_receipt || transferTicket !== saved?.transfer_ticket || skipDelivery !== saved?.skip_delivery || requireCash !== saved?.require_cash || drawerControl !== saved?.drawer_control);
  const step = (d: number) => setCount(String(Math.min(MAX, Math.max(1, (Number(count) || 0) + d))));

  async function save() {
    setSaving(true);
    setError("");
    try {
      setSaved(await api<SettingsData>("/settings", { method: "PUT", body: { table_count: n, service_percent: sp, idle_minutes: im, service_auto: auto, advance_receipt: advanceReceipt, transfer_ticket: transferTicket, skip_delivery: skipDelivery, require_cash: requireCash, drawer_control: drawerControl } }));
      toast("Configurações salvas");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  if (saved === null) return <Loading />;

  return (
    <>
      <PageHeader
        kicker="Configuração"
        title="Geral"
        action={
          <Button size="lg" onClick={save} disabled={!changed} loading={saving} className="shrink-0">
            {changed ? "Salvar" : "Salvo"}
          </Button>
        }
      />
      <div className="mb-8 space-y-4 empty:hidden">
        {!valid && count !== "" && <Alert>Mesas de 1 a {MAX}, serviço de 0 a 30% e ociosa de 5 a 600 minutos.</Alert>}
        <Alert>{error}</Alert>
      </div>

      <div className="grid items-start gap-x-12 gap-y-14 lg:grid-cols-2">
      <section className="entra" style={stagger(1)}>
        <SectionTitle right={<InfoTip label="Sobre a quantidade de mesas">As mesas são numeradas de 1 até a quantidade definida aqui. Os garçons abrem qualquer uma digitando o número. Pode ir até {MAX.toLocaleString("pt-BR")}.</InfoTip>}>Quantidade de mesas</SectionTitle>

        <div className="card flex items-stretch">
          <button onClick={() => step(-1)} aria-label="Menos uma mesa" className="flex w-16 items-center justify-center border-r border-line text-fg-muted transition-colors hover:text-accent sm:w-20">
            <Minus size={22} strokeWidth={1.4} />
          </button>
          <label className="flex flex-1 flex-col items-center py-6">
            <span className="label text-fg-faint">Mesas</span>
            <input
              inputMode="numeric"
              value={count}
              onChange={(e) => setCount(e.target.value.replace(/\D/g, "").slice(0, 4))}
              className="display mt-2 w-full bg-transparent text-center text-7xl text-fg outline-none sm:text-8xl"
              aria-label="Quantidade de mesas"
            />
          </label>
          <button onClick={() => step(1)} aria-label="Mais uma mesa" className="flex w-16 items-center justify-center border-l border-line text-fg-muted transition-colors hover:text-accent sm:w-20">
            <Plus size={22} strokeWidth={1.4} />
          </button>
        </div>

        <div className="mt-4 grid grid-cols-6 gap-2">
          {PRESETS.map((p) => (
            <button
              key={p}
              onClick={() => setCount(String(p))}
              className={cx("label border py-2 text-center text-[0.6rem] tabular-nums transition-colors duration-300", n === p ? "border-accent bg-accent text-white" : "border-line text-fg-faint hover:border-line-strong")}
            >
              {p}
            </button>
          ))}
        </div>

      </section>

      <section className="entra" style={stagger(2)}>
        <SectionTitle>Áreas de produção</SectionTitle>
        <AreaManager />
      </section>

      <section className="entra" style={stagger(2)}>
        <SectionTitle>Formas de pagamento</SectionTitle>
        <PaymentManager />
      </section>

      <section className="entra" style={stagger(2)}>
        <SectionTitle>Conta e atendimento</SectionTitle>
        <div className="grid gap-4 sm:grid-cols-2">
          <Number_ label="Taxa de serviço" suffix="%" value={service} onChange={setService} max={2} hint="Sugerida ao receber; dá para mudar na hora." />
          <Number_ label="Mesa ociosa após" suffix="min" value={idle} onChange={setIdle} max={3} hint="Sem pedido novo nesse tempo, fica ociosa." />
        </div>
        <div className="mt-4 space-y-4">
          <Toggle checked={auto} onChange={setAuto} title="Taxa de serviço já vem marcada" hint="Desligado, o caixa marca quando o cliente aceitar." />
          <Toggle checked={skipDelivery} onChange={setSkipDelivery} title="Garçom não precisa marcar entregue" hint="Pronto já conta como entregue. O garçom continua recebendo o aviso." />
        </div>
      </section>

      <section className="entra" style={stagger(3)}>
        <SectionTitle>Caixa e comprovantes</SectionTitle>
        <div className="space-y-4">
          <Toggle checked={requireCash} onChange={setRequireCash} title="Exigir caixa aberto" hint="Mesas e pedidos só com o caixa aberto. Receber a conta sempre exige." />
          <Toggle
            checked={drawerControl}
            onChange={setDrawerControl}
            title="Controlar a gaveta"
            hint="Troco de cartão ou Pix e sangria só até o que tem na gaveta. Desligue se o caixa abre com R$ 0 e a gaveta não é conferida."
          />
          <Toggle checked={advanceReceipt} onChange={setAdvanceReceipt} title="Comprovante de adiantamento" hint="Imprime um papel para quem pagou só uma parte da conta." />
          <Toggle checked={transferTicket} onChange={setTransferTicket} title="Imprimir aviso de transferência" hint="Item que muda de mesa sai no papel das impressoras dele, se ainda não foi entregue." />
        </div>
      </section>

      <section className="entra" style={stagger(4)}>
        <SectionTitle right={<InfoTip label="Sobre as impressoras de contas">Conta, comprovante e 2ª via. Com mais de uma, o sistema pergunta.</InfoTip>}>Impressoras de contas (PDV)</SectionTitle>
        {!printers ? (
          <Loading />
        ) : printers.length === 0 ? (
          <p className="text-sm text-fg-faint">
            Nenhuma impressora cadastrada.{" "}
            <Link to="/gestao/impressoras" className="text-accent hover:underline">
              Cadastrar impressora
            </Link>
          </p>
        ) : (
          <ul className="card divide-y divide-line">
            {printers.map((p) => (
              <li key={p.id} className={cx("flex items-center gap-4 px-5 py-4", !p.active && "opacity-50")}>
                <PrinterIcon size={18} strokeWidth={1.5} className={p.print_bills ? "text-accent" : "text-fg-faint"} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm">{p.name}</p>
                  <p className="truncate text-xs text-fg-faint">
                    {p.address}
                    {!p.active && " · desativada"}
                  </p>
                </div>
                <Switch checked={p.print_bills} onChange={(on) => toggleBills(p, on)} label={`${p.name} imprime contas`} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="entra" style={stagger(5)}>
        <SectionTitle>Sistema</SectionTitle>
        <Link to="/gestao/debug" className="card flex items-center gap-4 px-5 py-4 transition-colors hover:border-accent">
          <Activity size={18} strokeWidth={1.5} className="text-accent" />
          <div className="min-w-0 flex-1">
            <p className="text-sm">Abrir o Debug</p>
          </div>
          <ChevronRight size={16} className="text-fg-faint" />
        </Link>
      </section>
      </div>
    </>
  );
}

function Toggle({ checked, onChange, title, hint }: { checked: boolean; onChange: (v: boolean) => void; title: string; hint: string }) {
  return (
    <div className="card flex items-center gap-4 px-5 py-4">
      <Switch checked={checked} onChange={onChange} label={title} />
      <div>
        <p className="text-sm">{title}</p>
        <p className="mt-0.5 text-xs text-fg-faint">{hint}</p>
      </div>
    </div>
  );
}

function Number_({ label, suffix, value, onChange, max, hint }: { label: string; suffix: string; value: string; onChange: (v: string) => void; max: number; hint: string }) {
  return (
    <label className="card block px-5 py-4">
      <span className="label text-fg-faint">{label}</span>
      <span className="mt-1 flex items-baseline gap-2">
        <input
          inputMode="numeric"
          value={value}
          onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, max))}
          className="display w-24 bg-transparent text-5xl text-fg outline-none"
        />
        <span className="label text-accent">{suffix}</span>
      </span>
      <span className="mt-2 block text-xs leading-relaxed text-fg-faint">{hint}</span>
    </label>
  );
}
