import { createPortal } from "react-dom";
import { ChevronDown, CircleCheck, Info, Printer as PrinterIcon, Trash2, TriangleAlert, X } from "lucide-react";
import { Children, createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ComponentProps, type CSSProperties, type ReactNode, type TouchEvent } from "react";

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

/** Atraso da animação de entrada em cascata. */
export const stagger = (i: number) => ({ "--i": i }) as CSSProperties;

// ---- Botão ----

type ButtonProps = ComponentProps<"button"> & {
  variant?: "primary" | "outline" | "ghost" | "danger";
  size?: "md" | "lg";
  loading?: boolean;
};

const variants = {
  primary: "bg-accent text-white hover:bg-accent-hover hover:shadow-[0_0_28px_var(--color-accent-glow)]",
  outline: "border border-accent text-accent hover:bg-accent hover:text-white",
  ghost: "text-fg-muted hover:text-fg",
  danger: "border border-line-strong text-fg-muted hover:border-accent hover:text-accent",
};

export function Button({ variant = "primary", size = "md", loading, className, children, disabled, ...rest }: ButtonProps) {
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cx(
        "label inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap [&_svg]:shrink-0 transition-[color,background-color,box-shadow,border-color,transform] duration-300 active:scale-[0.98]",
        "disabled:pointer-events-none disabled:opacity-40",
        size === "md" ? "h-11 px-5" : "h-14 px-7 text-[0.72rem]",
        variants[variant],
        className,
      )}
    >
      {loading && <span className="size-3 animate-spin border-2 border-current border-t-transparent" aria-hidden />}
      {children}
    </button>
  );
}

export function IconButton({ label, className, ...rest }: ComponentProps<"button"> & { label: string }) {
  return (
    <button
      {...rest}
      aria-label={label}
      title={label}
      className={cx(
        "inline-flex size-10 shrink-0 items-center justify-center border border-line-strong text-fg-muted transition-colors duration-300 hover:border-accent hover:text-accent active:scale-95",
        className,
      )}
    />
  );
}

// ---- Campos ----

export const fieldBox = "flex h-12 items-center gap-3 border bg-surface-2 px-3.5 transition-colors duration-300";

export function Field({ label, hint, children, htmlFor }: { label: string; hint?: string; children: ReactNode; htmlFor?: string }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="label mb-2 block text-fg-faint">
        {label}
      </label>
      {children}
      {hint && <p className="mt-1.5 text-xs text-fg-faint">{hint}</p>}
    </div>
  );
}

export function Input({ className, ...props }: ComponentProps<"input">) {
  return (
    <input
      {...props}
      className={cx(
        "h-12 w-full border border-line bg-surface-2 px-3.5 text-fg outline-none transition-colors duration-300 placeholder:text-fg-faint focus:border-accent",
        className,
      )}
    />
  );
}

export function TextField({ label, hint, ...props }: ComponentProps<"input"> & { label: string; hint?: string }) {
  const id = useId();
  return (
    <Field label={label} hint={hint} htmlFor={id}>
      <Input id={id} {...props} />
    </Field>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={label}
      onClick={(e) => {
        e.stopPropagation();
        onChange(!checked);
      }}
      className={cx("relative h-6 w-11 shrink-0 border transition-colors duration-300", checked ? "border-accent bg-accent/20" : "border-line-strong bg-surface-2")}
    >
      <span
        className={cx("absolute top-1 left-1 size-3.5 transition-[transform,background-color] duration-300", checked ? "translate-x-5 bg-accent" : "bg-fg-faint")}
        style={{ transitionTimingFunction: "var(--ease-out-soft)" }}
      />
    </button>
  );
}

// ---- Títulos ----

/** "i" que mostra a explicação ao passar o mouse, focar ou tocar. Fica no body para nunca ser cortada nem coberta. */
export function InfoTip({ children, label = "Mais informações" }: { children: ReactNode; label?: string }) {
  const [at, setAt] = useState<{ top: number; right: number } | null>(null);
  const show = (e: { currentTarget: HTMLElement }) => {
    const r = e.currentTarget.getBoundingClientRect();
    setAt({ top: r.bottom + 8, right: Math.max(8, window.innerWidth - r.right) });
  };
  return (
    <>
      <button type="button" aria-label={label} onMouseEnter={show} onMouseLeave={() => setAt(null)} onFocus={show} onBlur={() => setAt(null)} onClick={show} className="grid size-6 shrink-0 place-items-center text-fg-faint transition-colors hover:text-accent focus:text-accent">
        <Info size={14} strokeWidth={1.6} />
      </button>
      {at &&
        createPortal(
          <span role="tooltip" className="fixed z-[90] w-[min(20rem,calc(100vw-1rem))] border border-line-strong bg-surface-2 px-3.5 py-2.5 text-xs leading-relaxed text-fg-muted shadow-[0_24px_48px_-12px_rgb(0_0_0/0.85)]" style={at}>
            {children}
          </span>,
          document.body,
        )}
    </>
  );
}

/** Rótulo magenta seguido de linha fina terminando num círculo: motivo gráfico da referência. */
/** Com onToggle, o título abre e fecha a seção. */
export function SectionTitle({ children, right, open, onToggle }: { children: ReactNode; right?: ReactNode; open?: boolean; onToggle?: () => void }) {
  return (
    <div className={cx("flex items-center gap-3 sm:gap-4", open !== false && "mb-5")}>
      <h2 className="label min-w-0 truncate text-accent">
        {onToggle ? (
          <button type="button" aria-expanded={open} onClick={onToggle} className="label flex items-center gap-2 py-1 text-accent">
            {children}
            <ChevronDown size={14} className={cx("shrink-0 transition-transform duration-300", !open && "-rotate-90")} />
          </button>
        ) : (
          children
        )}
      </h2>
      <span className="relative h-px flex-1 bg-line">
        <span className="absolute top-1/2 right-0 size-2 -translate-y-1/2 rounded-full border border-line-strong bg-ink" />
      </span>
      {right}
    </div>
  );
}

/** Bloco que abre e fecha: guarda opções que não precisam ficar à vista o tempo todo. */
export function Expander({ title, summary, defaultOpen = false, children }: { title: string; summary?: string; defaultOpen?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="border border-line">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex h-13 w-full items-center gap-3 px-4 text-left transition-colors hover:bg-surface-2">
        <span className="label flex-1 text-fg-muted">{title}</span>
        {summary && !open && <span className="truncate text-xs text-fg-faint">{summary}</span>}
        <ChevronDown size={16} className={cx("shrink-0 text-fg-faint transition-transform duration-300", open && "rotate-180")} />
      </button>
      {open && <div className="space-y-4 border-t border-line p-4">{children}</div>}
    </div>
  );
}

export function PageHeader({ kicker, title, action, children }: { kicker: string; title: ReactNode; action?: ReactNode; children?: ReactNode }) {
  return (
    <header className="entra relative z-20 mb-10">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="label text-fg-faint">{kicker}</p>
          <h1 className="display cursor-after mt-3 text-[clamp(1.6rem,8vw,2.75rem)] sm:text-7xl">{title}</h1>
        </div>
        {action}
      </div>
      {children}
    </header>
  );
}

// ---- Janela (sobe de baixo no celular, abre no centro no computador) ----

/** Deslizar para o lado. Fica de fora o que já rola de lado (.sem-barra) e a borda da tela, que é o "voltar" do celular. */
function useSwipe(swipe?: { left?: () => void; right?: () => void }) {
  const from = useRef<{ x: number; y: number } | null>(null); // a tela pode redesenhar no meio do gesto
  if (!swipe) return {};
  return {
    onTouchStart: (e: TouchEvent<Element>) => {
      const t = e.touches[0];
      const outside = e.touches.length > 1 || t.clientX < 24 || t.clientX > window.innerWidth - 24 || (e.target as Element).closest(".sem-barra");
      from.current = outside ? null : { x: t.clientX, y: t.clientY };
    },
    onTouchEnd: (e: TouchEvent<Element>) => {
      const start = from.current;
      from.current = null;
      if (!start) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - start.x;
      const dy = t.clientY - start.y;
      if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
      (dx < 0 ? swipe.left : swipe.right)?.();
    },
  };
}

export function Sheet({
  open,
  onClose,
  title,
  kicker,
  heading,
  children,
  footer,
  footerClass,
  fill,
  huge,
  wide,
  tall,
  full,
  swipe,
  actions,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  kicker?: string;
  heading?: ReactNode; // cabeçalho próprio, no lugar de kicker e título
  children: ReactNode;
  footer?: ReactNode;
  footerClass?: string;
  fill?: boolean; // o conteúdo cuida da própria rolagem (cabeçalho fixo, lista rolando)
  wide?: boolean;
  huge?: boolean; // editor: bem mais largo que o normal
  tall?: boolean; // ocupa a altura toda (listas longas, como o cardápio)
  full?: boolean; // no celular, ocupa a tela inteira
  swipe?: { left?: () => void; right?: () => void }; // deslizar o dedo para o lado
  actions?: ReactNode; // botões ao lado do fechar
}) {
  const swipeProps = useSwipe(swipe);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault(); // o Esc fecha a janela, não volta a página
      onClose();
    };
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="visivel fixed inset-x-0 z-50 flex items-end justify-center sm:items-center sm:p-6" role="dialog" aria-modal aria-label={title}>
      <div className="absolute inset-0 bg-ink/75 backdrop-blur-sm" style={{ animation: "surge .3s ease both" }} onClick={onClose} />
      <div
        className={cx(
          "janela relative flex max-h-[calc(var(--alto)-var(--topo))] w-full flex-col border-t border-accent bg-surface-1 sm:max-h-[88vh] sm:border sm:border-line-strong sm:border-t-accent sm:shadow-[0_40px_80px_-20px_rgb(0_0_0/0.9)]",
          huge ? "sm:max-w-5xl" : wide ? "sm:max-w-2xl" : "sm:max-w-lg",
          tall && "h-[calc(var(--alto)-var(--topo))] sm:h-[88vh]",
          full && "max-sm:h-[var(--alto)] max-sm:max-h-[var(--alto)] max-sm:border-t-0",
        )}
      >
        <div className={cx("flex items-start justify-between gap-4 border-b border-line px-6 pt-6 pb-5", full && "max-sm:pt-[calc(0.75rem+var(--topo))] max-sm:pb-3")}>
          {heading ?? (
            <div>
              {kicker && <p className="label text-accent">{kicker}</p>}
              <h2 className={cx("display mt-2 text-3xl", full && "max-sm:mt-1 max-sm:text-xl")}>{title}</h2>
            </div>
          )}
          <div className="flex shrink-0 gap-2">
            {actions}
            <IconButton label="Fechar" onClick={onClose}>
              <X size={18} />
            </IconButton>
          </div>
        </div>
        <div className={cx("flex-1 px-6 py-6", fill ? "flex min-h-0 flex-col overflow-hidden" : "overflow-y-auto")} {...swipeProps}>
          {children}
        </div>
        {footer && <div className={cx("pb-safe border-t border-line bg-surface-1 px-6 py-4", footerClass)}>{footer}</div>}
      </div>
    </div>
  );
}

/** Confirmação por cima de tudo, com a cara do sistema. O Esc fecha só ela, não a janela de baixo. */
export function ConfirmDialog({ title, text, confirm, icon, onConfirm, onClose }: { title: string; text?: string; confirm: string; icon?: ReactNode; onConfirm: () => Promise<unknown>; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  return createPortal(
    <div className="visivel fixed inset-x-0 z-[70] flex items-center justify-center p-6" role="alertdialog" aria-modal aria-label={title}>
      <div className="absolute inset-0 bg-ink/80 backdrop-blur-sm" style={{ animation: "surge .2s ease both" }} onClick={onClose} />
      <div className="janela relative w-full max-w-sm border border-line-strong border-t-accent bg-surface-1 p-6 shadow-[0_40px_80px_-20px_rgb(0_0_0/0.9)]">
        <h2 className="display text-2xl">{title}</h2>
        {text && <p className="mt-3 text-sm text-fg-muted">{text}</p>}
        <div className="mt-6 grid grid-cols-2 gap-2">
          <Button type="button" variant="outline" autoFocus onClick={onClose}>
            Cancelar
          </Button>
          <Button type="button" loading={busy} onClick={() => (setBusy(true), onConfirm().finally(() => setBusy(false)))}>
            {icon ?? <Trash2 size={14} />} {confirm}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Tecla de atalho mostrada ao lado de um botão (só no computador). */
export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd className={cx("hidden min-w-5 items-center justify-center border border-current/35 px-1 py-px font-sans text-[0.6rem] leading-none tracking-normal opacity-70 md:inline-flex", className)}>
      {children}
    </kbd>
  );
}

const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));

/**
 * Atalhos de teclado da tela. As teclas simples (ex.: "p") só valem fora de campos de texto;
 * combinações com Ctrl/Alt valem sempre. Chave no formato "ctrl+enter", "alt+1", "p", "escape".
 */
export function useHotkeys(map: Record<string, (e: KeyboardEvent) => void>, enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      const key = [e.ctrlKey || e.metaKey ? "ctrl" : "", e.altKey ? "alt" : "", e.key.toLowerCase()].filter(Boolean).join("+");
      const fn = map[key];
      if (!fn) return;
      if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key !== "Escape" && typing(e.target)) return;
      e.preventDefault();
      fn(e);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
}

/**
 * Excluir em dois toques, sem caixa de confirmação do navegador. onConfirm cuida do erro;
 * o aviso lembra que o histórico não some.
 */
/** Lixeira para o lado do X da janela (Sheet actions), com a confirmação em popup. */
export function DeleteAction({ what, text, onConfirm }: { what: string; text?: string; onConfirm: () => Promise<unknown> }) {
  const [asking, setAsking] = useState(false);
  return (
    <>
      <IconButton label={`Excluir ${what}`} onClick={() => setAsking(true)} className="hover:border-accent hover:text-accent">
        <Trash2 size={16} />
      </IconButton>
      {asking && <ConfirmDialog title={`Excluir ${what}?`} text={text} confirm="Excluir" onClose={() => setAsking(false)} onConfirm={() => onConfirm().finally(() => setAsking(false))} />}
    </>
  );
}

export function DeleteButton({ what, onConfirm }: { what: string; onConfirm: () => Promise<unknown> }) {
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!armed)
    return (
      <button type="button" onClick={() => setArmed(true)} className="label flex items-center gap-2 text-[0.6rem] text-fg-faint transition-colors hover:text-accent">
        <Trash2 size={13} /> Excluir {what}
      </button>
    );
  return (
    <div className="border-l-2 border-accent bg-accent/10 p-4" style={{ animation: "entra .3s var(--ease-out-soft) both" }}>
      <p className="text-sm">Excluir {what}?</p>
      <p className="mt-1 text-xs text-fg-faint">O histórico continua com o nome.</p>
      <div className="mt-3 flex gap-2">
        <Button
          type="button"
          loading={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await onConfirm();
            } finally {
              setBusy(false);
              setArmed(false);
            }
          }}
        >
          <Trash2 size={14} /> Excluir
        </Button>
        <Button type="button" variant="ghost" onClick={() => setArmed(false)}>
          Voltar
        </Button>
      </div>
    </div>
  );
}

// ---- Feedback ----

/** Mensagem de erro: vira popup. Fica aqui para qualquer tela só informar o texto. */
export function Alert({ children }: { children: ReactNode }) {
  const toast = useToast();
  const text = Children.toArray(children).filter((c) => typeof c === "string" || typeof c === "number").join("");
  useEffect(() => {
    if (text) toast(text, "error");
  }, [text, toast]);
  return null;
}

type Tone = "accent" | "success" | "warning" | "info" | "orange" | "muted";
const tones: Record<Tone, string> = {
  accent: "bg-accent/15 text-accent",
  success: "bg-success/12 text-success",
  warning: "bg-warning/12 text-warning",
  info: "bg-info/12 text-info",
  orange: "bg-orange/12 text-orange",
  muted: "bg-surface-3 text-fg-faint",
};

export function Tag({ tone = "muted", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={cx("label inline-flex items-center gap-1.5 px-2 py-1 text-[0.58rem]", tones[tone])}>{children}</span>;
}

export function Empty({ icon, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="entra flex flex-col items-center border border-dashed border-line px-6 py-14 text-center">
      {icon && <div className="mb-4 text-fg-faint">{icon}</div>}
      <p className="label text-fg-muted">{title}</p>
      {children && <p className="mt-2 max-w-xs text-sm text-fg-faint">{children}</p>}
    </div>
  );
}

export function Loading() {
  return (
    <div className="flex items-center gap-3 py-10" aria-live="polite">
      <span className="size-4 animate-spin border-2 border-accent border-t-transparent" />
      <span className="label text-fg-faint">Carregando</span>
    </div>
  );
}

/** Abas com sublinhado magenta. */
export function Tabs<T extends string>({ value, onChange, options, fill = false }: { value: T; onChange: (v: T) => void; options: { value: T; label: string; count?: number }[]; fill?: boolean }) {
  return (
    <div role="tablist" className={cx("sem-barra flex overflow-x-auto border-b border-line", !fill && "gap-6")}>
      {options.map((o) => (
        <button
          key={o.value}
          role="tab"
          aria-selected={value === o.value}
          onClick={() => onChange(o.value)}
          className={cx(
            "label -mb-px flex shrink-0 items-center gap-2 border-b-2 pb-3 transition-colors duration-300",
            fill && "flex-1 justify-center",
            value === o.value ? "border-accent text-fg" : "border-transparent text-fg-faint hover:text-fg-muted",
          )}
        >
          {o.label}
          {o.count !== undefined && <span className={cx("tabular-nums", value === o.value ? "text-accent" : "")}>{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

// ---- Avisos rápidos ----

type ToastTone = "success" | "error" | "print";
type ToastAction = { label: string; run: () => void };
type Toast = { id: number; text: string; tone: ToastTone; action?: ToastAction };
const ToastContext = createContext<(text: string, tone?: ToastTone, action?: ToastAction) => void>(() => {});

/** Avisos do sistema: popups no canto superior direito, empilhados, que fecham no X ou sozinhos. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const close = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const show = useCallback(
    (text: string, tone: ToastTone = "success", action?: ToastAction) => {
      const id = Date.now() + Math.random();
      // O mesmo aviso já na tela não empilha de novo.
      setToasts((t) => (t.some((x) => x.text === text) ? t : [{ id, text, tone, action }, ...t].slice(0, 5)));
      setTimeout(() => close(id), action ? 20000 : tone === "error" ? 6000 : 3500);
    },
    [close],
  );
  return (
    <ToastContext value={show}>
      {children}
      <div className="pointer-events-none fixed top-[calc(1rem+var(--topo))] right-4 z-[90] flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-2" aria-live="polite">
        {/* Avisos que ficam até alguém dispensar (recusa e chamado da produção) entram aqui, em cima. */}
        <div id="avisos-fixos" className="contents" />
        {toasts.map((t) => (
          <div
            key={t.id}
            role={t.tone === "error" ? "alert" : "status"}
            className={cx("pointer-events-auto flex items-start gap-3 border border-l-2 bg-surface-2 py-3 pr-2 pl-4 text-sm shadow-[0_20px_40px_-12px_rgb(0_0_0/0.8)]", t.tone === "error" ? "border-line-strong border-l-accent" : "border-line-strong border-l-success")}
            style={{ animation: "entra .3s var(--ease-out-soft) both" }}
          >
            <span className="mt-0.5 shrink-0">{t.tone === "error" ? <TriangleAlert size={16} className="text-accent" /> : t.tone === "print" ? <PrinterIcon size={16} className="text-success" /> : <CircleCheck size={16} className="text-success" />}</span>
            <div className="min-w-0 flex-1">
              <p className="break-words">{t.text}</p>
              {t.action && (
                <button
                  onClick={() => {
                    close(t.id);
                    t.action!.run();
                  }}
                  className="label mt-2 text-[0.6rem] text-accent hover:underline"
                >
                  {t.action.label}
                </button>
              )}
            </div>
            <button onClick={() => close(t.id)} aria-label="Fechar aviso" className="flex size-6 shrink-0 items-center justify-center text-fg-faint hover:text-fg">
              <X size={14} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext>
  );
}

export const useToast = () => useContext(ToastContext);

// ---- Menu de contexto (botão direito, ou o botão "⋯" no toque) ----

export type MenuItem = { label: string; icon?: ReactNode; hint?: string; onSelect: () => void; danger?: boolean; disabled?: boolean } | "-";
type MenuPoint = { clientX: number; clientY: number; above?: number; preventDefault: () => void };
type MenuState = { x: number; y: number; above?: number; title?: string; items: MenuItem[] };
const MenuContext = createContext<(e: MenuPoint, items: MenuItem[], title?: string) => void>(() => {});

export function MenuProvider({ children }: { children: ReactNode }) {
  const [menu, setMenu] = useState<MenuState | null>(null);
  const open = useCallback((e: MenuPoint, items: MenuItem[], title?: string) => {
    e.preventDefault();
    setMenu({ x: e.clientX, y: e.clientY, above: e.above, title, items });
  }, []);

  useEffect(() => {
    if (!menu) return;
    const opened = Date.now();
    const close = () => setMenu(null);
    // A rolagem que o próprio clique provoca (botão perto da borda) não fecha o menu.
    const onScroll = () => Date.now() - opened > 300 && close();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [menu]);

  // Mantém o menu dentro da tela: abre para a esquerda/para cima perto das bordas.
  const place = (el: HTMLDivElement | null) => {
    if (!el || !menu) return;
    const r = el.getBoundingClientRect();
    el.style.left = `${Math.max(8, Math.min(menu.x, window.innerWidth - r.width - 8))}px`;
    el.style.top = `${Math.max(8, menu.y + r.height > window.innerHeight - 8 ? (menu.above ?? menu.y) - r.height : menu.y)}px`;
    el.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({ preventScroll: true });
  };

  return (
    <MenuContext value={open}>
      {children}
      {menu && (
        <div className="fixed inset-0 z-[80]" onMouseDown={() => setMenu(null)} onContextMenu={(e) => (e.preventDefault(), setMenu(null))}>
          <div
            ref={place}
            role="menu"
            aria-label={menu.title}
            onMouseDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
              e.preventDefault();
              const btns = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
              const i = btns.indexOf(document.activeElement as HTMLButtonElement);
              btns[(i + (e.key === "ArrowDown" ? 1 : btns.length - 1)) % btns.length]?.focus();
            }}
            className="fixed min-w-56 border border-line-strong bg-surface-2 py-1.5 shadow-[0_24px_48px_-12px_rgb(0_0_0/0.85)]"
            style={{ left: menu.x, top: menu.y, animation: "entra .18s var(--ease-out-soft) both" }}
          >
            {menu.title && <p className="label border-b border-line px-3.5 pt-1.5 pb-2.5 text-[0.56rem] text-fg-faint">{menu.title}</p>}
            {menu.items.map((it, i) =>
              it === "-" ? (
                <div key={i} className="my-1.5 h-px bg-line" />
              ) : (
                <button
                  key={i}
                  role="menuitem"
                  disabled={it.disabled}
                  onClick={() => {
                    setMenu(null);
                    it.onSelect();
                  }}
                  className={cx(
                    "flex w-full items-center gap-3 px-3.5 py-2 text-left text-sm outline-none transition-colors disabled:opacity-35",
                    it.danger ? "text-accent hover:bg-accent/12 focus:bg-accent/12" : "text-fg-muted hover:bg-surface-3 hover:text-fg focus:bg-surface-3 focus:text-fg",
                  )}
                >
                  <span className="flex size-4 shrink-0 items-center justify-center">{it.icon}</span>
                  <span className="flex-1">{it.label}</span>
                  {it.hint && <span className="text-xs text-fg-faint">{it.hint}</span>}
                </button>
              ),
            )}
          </div>
        </div>
      )}
    </MenuContext>
  );
}

export const useMenu = () => useContext(MenuContext);

/** Abre o mesmo menu do botão direito a partir de um botão (no celular não existe botão direito). */
export const menuFrom = (e: React.MouseEvent<HTMLElement>) => {
  const r = e.currentTarget.getBoundingClientRect();
  return { clientX: r.left, clientY: r.bottom + 4, above: r.top - 4, preventDefault: () => e.stopPropagation() };
};
