"use client";

import { useEffect } from "react";

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "solid" | "outline" | "ghost";
  block?: boolean;
};

// Botões no padrão FIAP: cantos retos, caixa-alta espaçada, contorno ou preenchimento magenta.
export function Button({ variant = "outline", block, className, ...props }: ButtonProps) {
  return (
    <button
      {...props}
      className={cx(
        "kicker inline-flex items-center justify-center gap-2 whitespace-nowrap px-5 py-3.5 sm:px-6 text-[0.75rem] transition-colors duration-300",
        "disabled:opacity-40 disabled:pointer-events-none active:scale-[0.98]",
        variant === "solid" && "bg-magenta text-ink hover:bg-white",
        variant === "outline" && "border-2 border-magenta text-magenta hover:bg-magenta hover:text-ink",
        variant === "ghost" && "text-cadet hover:text-white",
        block && "w-full",
        className,
      )}
    />
  );
}

type FieldProps = { label: string; hint?: string; children: React.ReactNode };

export function Field({ label, hint, children }: FieldProps) {
  return (
    <label className="block">
      <span className="kicker text-slate">{label}</span>
      <div className="mt-2">{children}</div>
      {hint && <span className="mt-1 block text-xs text-slate">{hint}</span>}
    </label>
  );
}

const inputCls =
  "w-full bg-transparent border-b-2 border-outer px-0 py-2.5 text-lg font-light text-white placeholder:text-outer " +
  "outline-none transition-colors focus:border-magenta";

export function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cx(inputCls, props.className)} />;
}

export function Select(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={cx(inputCls, "bg-ink", props.className)} />;
}

export function PageHeader({ kicker, title, action }: { kicker: string; title: string; action?: React.ReactNode }) {
  return (
    <header className="rise mb-8 flex items-end justify-between gap-4">
      <div className="min-w-0">
        <p className="kicker text-magenta">{kicker}</p>
        <h1 className="headline mt-2 text-[2.6rem] font-extrabold sm:text-7xl">{title}</h1>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </header>
  );
}

// No celular abre como folha de baixo para cima; no desktop, como painel central.
export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/80 backdrop-blur-sm sm:items-center" onClick={onClose}>
      <div
        className="rise pb-safe max-h-[92dvh] w-full overflow-y-auto border-t-4 border-magenta bg-gunmetal sm:max-w-lg sm:border-t-0 sm:border-l-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-6 pt-6">
          <h2 className="headline text-3xl font-extrabold">{title}</h2>
          <button onClick={onClose} aria-label="Fechar" className="flex size-10 items-center justify-center border-2 border-magenta text-magenta transition-colors hover:bg-magenta hover:text-ink">
            ✕
          </button>
        </div>
        <div className="p-6">{children}</div>
      </div>
    </div>
  );
}

export function ErrorText({ children }: { children: React.ReactNode }) {
  if (!children) return null;
  return <p className="border-l-4 border-magenta bg-magenta/10 px-4 py-3 text-sm text-white">{children}</p>;
}

export function Badge({ children, tone = "slate" }: { children: React.ReactNode; tone?: "magenta" | "cyan" | "mint" | "tangerine" | "lemon" | "slate" }) {
  const tones = {
    magenta: "border-magenta text-magenta",
    cyan: "border-cyan text-cyan",
    mint: "border-mint text-mint",
    tangerine: "border-tangerine text-tangerine",
    lemon: "border-lemon text-lemon",
    slate: "border-outer text-slate",
  };
  return <span className={cx("kicker inline-block border px-2 py-0.5 text-[0.6rem]", tones[tone])}>{children}</span>;
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="border border-dashed border-outer px-6 py-12 text-center text-slate">{children}</p>;
}

export { cx };
