import { Check, ChevronDown, Plus, Trash2, X } from "lucide-react";
import { useState } from "react";
import { money, toCents, type OptionGroup, type Product } from "../lib/api";
import { Button, Switch, cx } from "./ui";

// Complementos: o gerente monta os grupos no produto ("Suco" → Sabor), o garçom escolhe ao lançar.

/** Preço do item com as opções escolhidas (a mesma conta que o servidor faz ao lançar). */
export function unitPrice(p: Product, ids: number[] = []) {
  let extra = 0;
  let real = -1;
  for (const g of p.groups ?? []) {
    for (const o of g.options) {
      if (!ids.includes(o.id)) continue;
      const price = g.same_price ? g.price_cents : o.price_cents;
      if (g.price_mode === "real") real = Math.max(real, price);
      else extra += price;
    }
  }
  return (real >= 0 ? real : p.price_cents) + extra;
}

/** Nomes das opções escolhidas, na ordem do cardápio: "Morango, Leite condensado". */
export function optionsLabel(p: Product, ids: number[] = []) {
  return (p.groups ?? []).flatMap((g) => g.options.filter((o) => ids.includes(o.id)).map((o) => o.name)).join(", ");
}

/** Preço para a lista do cardápio: com sabor de valor real obrigatório, mostra "a partir de". */
export function priceLabel(p: Product) {
  const real = (p.groups ?? []).find((g) => g.price_mode === "real" && g.min > 0);
  if (!real) return money(p.price_cents);
  const prices = real.same_price ? [real.price_cents] : real.options.map((o) => o.price_cents);
  const low = Math.min(...prices);
  return prices.every((x) => x === low) ? money(low) : `a partir de ${money(low)}`;
}

/** O que falta escolher; vazio quando dá para adicionar. */
export function missing(p: Product, ids: number[]) {
  const g = (p.groups ?? []).find((g) => g.options.filter((o) => ids.includes(o.id)).length < g.min);
  return g ? `Escolha ${g.name.toLowerCase()}` : "";
}

// ---- Garçom: escolher as opções ----

export function OptionPicker({ product, value, onChange }: { product: Product; value: number[]; onChange: (ids: number[]) => void }) {
  function toggle(g: OptionGroup, id: number) {
    const mine = g.options.filter((o) => value.includes(o.id)).map((o) => o.id);
    const others = value.filter((x) => !mine.includes(x));
    if (mine.includes(id)) return onChange([...others, ...mine.filter((x) => x !== id)]);
    if (g.max === 1) return onChange([...others, id]); // escolha única: troca
    if (g.max > 0 && mine.length >= g.max) return;
    onChange([...others, ...mine, id]);
  }

  return (
    <div className="space-y-8">
      {product.groups.map((g) => {
        const n = g.options.filter((o) => value.includes(o.id)).length;
        return (
          <section key={g.id}>
            <div className="mb-3 flex items-baseline justify-between gap-3">
              <h3 className="label text-accent">{g.name}</h3>
              <span className={cx("text-xs", n < g.min ? "text-orange" : "text-fg-faint")}>
                {g.min > 0 ? "Obrigatório" : "Opcional"}
                {g.max === 1 ? " · escolha 1" : g.max > 1 ? ` · até ${g.max}` : ""}
              </span>
            </div>
            <ul className="divide-y divide-line border-y border-line">
              {g.options.map((o) => {
                const on = value.includes(o.id);
                const price = g.same_price ? g.price_cents : o.price_cents;
                return (
                  <li key={o.id}>
                    <button
                      type="button"
                      role={g.max === 1 ? "radio" : "checkbox"}
                      aria-checked={on}
                      onClick={() => toggle(g, o.id)}
                      className={cx("flex min-h-13 w-full items-center gap-3 px-3 text-left transition-colors", on ? "bg-accent/10" : "hover:bg-surface-2")}
                    >
                      <span className={cx("flex size-5 shrink-0 items-center justify-center border", g.max === 1 && "rounded-full", on ? "border-accent bg-accent text-white" : "border-line-strong")}>
                        {on && <Check size={12} strokeWidth={3} />}
                      </span>
                      <span className="min-w-0 flex-1">{o.name}</span>
                      {(g.price_mode === "real" || price > 0) && (
                        <span className="shrink-0 text-sm text-fg-muted tabular-nums">{g.price_mode === "real" ? money(price) : `+ ${money(price)}`}</span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

// ---- Gerente: montar os grupos no cadastro do produto ----

export type EditGroup = {
  id: number;
  name: string;
  required: boolean;
  max: number; // 0: sem limite
  price_mode: "soma" | "real";
  same_price: boolean;
  price: string;
  options: { id: number; name: string; price: string }[];
};

const reais = (c: number) => (c ? (c / 100).toFixed(2).replace(".", ",") : "");

export const toEdit = (groups: OptionGroup[] = []): EditGroup[] =>
  groups.map((g) => ({
    id: g.id,
    name: g.name,
    required: g.min > 0,
    max: g.max,
    price_mode: g.price_mode,
    same_price: g.same_price,
    price: reais(g.price_cents),
    options: g.options.map((o) => ({ id: o.id, name: o.name, price: reais(o.price_cents) })),
  }));

export const fromEdit = (groups: EditGroup[]): OptionGroup[] =>
  groups.map((g) => ({
    id: g.id,
    name: g.name,
    min: g.required ? 1 : 0,
    max: g.max,
    price_mode: g.price_mode,
    same_price: g.same_price,
    price_cents: toCents(g.price),
    options: g.options.map((o) => ({ id: o.id, name: o.name, price_cents: g.same_price ? 0 : toCents(o.price) })),
  }));

const newGroup = (): EditGroup => ({ id: 0, name: "", required: true, max: 1, price_mode: "soma", same_price: false, price: "", options: [{ id: 0, name: "", price: "" }] });

const small = "h-10 min-w-0 border-b border-line bg-transparent px-1 outline-none placeholder:text-fg-faint focus:border-accent";

export function GroupsEditor({ value, onChange }: { value: EditGroup[]; onChange: (g: EditGroup[]) => void }) {
  const set = (i: number, patch: Partial<EditGroup>) => onChange(value.map((g, j) => (j === i ? { ...g, ...patch } : g)));
  // Grupos fechados para não poluir; grupo novo já abre.
  const [opened, setOpened] = useState<number[]>([]);
  const toggle = (i: number) => setOpened((o) => (o.includes(i) ? o.filter((x) => x !== i) : [...o, i]));
  const remove = (i: number) => {
    onChange(value.filter((_, j) => j !== i));
    setOpened((o) => o.filter((x) => x !== i).map((x) => (x > i ? x - 1 : x)));
  };
  const setOpt = (i: number, k: number, patch: Partial<EditGroup["options"][number]>) =>
    set(i, { options: value[i].options.map((o, j) => (j === k ? { ...o, ...patch } : o)) });

  return (
    <div className="space-y-3">
      {value.map((g, i) => (
        <div key={i} className="border border-line bg-surface-2/40 p-4">
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => toggle(i)} aria-expanded={opened.includes(i)} aria-label={`${opened.includes(i) ? "Fechar" : "Abrir"} ${g.name || "grupo"}`} className="flex size-9 shrink-0 items-center justify-center text-fg-faint hover:text-fg">
              <ChevronDown size={16} className={cx("transition-transform duration-300", opened.includes(i) && "rotate-180")} />
            </button>
            <input value={g.name} onChange={(e) => set(i, { name: e.target.value })} placeholder="Nome do grupo (ex.: Sabor)" aria-label="Nome do grupo" className={cx(small, "flex-1 text-[0.95rem]")} />
            {!opened.includes(i) && (
              <span className="shrink-0 text-xs text-fg-faint">
                {g.options.filter((o) => o.name.trim()).length} {g.options.filter((o) => o.name.trim()).length === 1 ? "opção" : "opções"}
              </span>
            )}
            <button type="button" onClick={() => remove(i)} aria-label="Remover grupo" className="flex size-9 items-center justify-center text-fg-faint hover:text-accent">
              <Trash2 size={15} />
            </button>
          </div>

          {opened.includes(i) && (
            <>
          <div className="mt-4 grid grid-cols-2 gap-3">
            <label className="flex items-center justify-between gap-2 border border-line px-3 py-2 text-sm">
              Obrigatório
              <Switch checked={g.required} onChange={(v) => set(i, { required: v })} label="Obrigatório" />
            </label>
            <label className="flex items-center justify-between gap-2 border border-line px-3 py-2 text-sm">
              Escolhe até
              <input value={g.max || ""} onChange={(e) => set(i, { max: Number(e.target.value.replace(/\D/g, "").slice(0, 2)) })} inputMode="numeric" placeholder="Sem limite" aria-label="Quantas escolhas" className={cx(small, "h-7 w-20 text-right tabular-nums")} />
            </label>
          </div>

          <div className="mt-3 grid grid-cols-2 border border-line text-sm" role="radiogroup" aria-label="Como o valor entra">
            {(["soma", "real"] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={g.price_mode === m}
                onClick={() => set(i, { price_mode: m })}
                className={cx("h-10 transition-colors not-last:border-r not-last:border-line", g.price_mode === m ? "bg-accent/15 text-fg" : "text-fg-faint hover:text-fg")}
              >
                {m === "soma" ? "Valor adicional" : "Valor real"}
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-xs text-fg-faint">{g.price_mode === "soma" ? "Soma ao preço do produto." : "Vira o preço do item. Com mais de uma escolha, vale a maior."}</p>

          <div className="mt-3 flex items-center justify-between gap-3 border border-line px-3 py-2 text-sm">
            <span>Mesmo valor para todas</span>
            <div className="flex items-center gap-3">
              {g.same_price && <input value={g.price} onChange={(e) => set(i, { price: e.target.value })} inputMode="decimal" placeholder="0,00" aria-label="Valor do grupo" className={cx(small, "w-20 text-right tabular-nums")} />}
              <Switch checked={g.same_price} onChange={(v) => set(i, { same_price: v })} label="Mesmo valor para todas" />
            </div>
          </div>

          <ul className="mt-3">
            {g.options.map((o, k) => (
              <li key={k} className="flex items-center gap-2">
                <input
                  value={o.name}
                  onChange={(e) => setOpt(i, k, { name: e.target.value })}
                  onKeyDown={(e) => {
                    // Enter na última opção já abre a próxima: cadastrar sabores fica rápido.
                    if (e.key === "Enter" && k === g.options.length - 1) {
                      e.preventDefault();
                      set(i, { options: [...g.options, { id: 0, name: "", price: "" }] });
                    }
                  }}
                  placeholder={`Opção ${k + 1}`}
                  aria-label={`Opção ${k + 1}`}
                  className={cx(small, "flex-1")}
                />
                {!g.same_price && (
                  <input value={o.price} onChange={(e) => setOpt(i, k, { price: e.target.value })} inputMode="decimal" placeholder="0,00" aria-label={`Valor de ${o.name || `opção ${k + 1}`}`} className={cx(small, "w-20 text-right tabular-nums")} />
                )}
                <button type="button" onClick={() => set(i, { options: g.options.filter((_, j) => j !== k) })} aria-label="Remover opção" className="flex size-8 shrink-0 items-center justify-center text-fg-faint hover:text-fg">
                  <X size={14} />
                </button>
              </li>
            ))}
          </ul>
          <button type="button" onClick={() => set(i, { options: [...g.options, { id: 0, name: "", price: "" }] })} className="mt-2 flex items-center gap-1.5 text-xs text-fg-muted hover:text-accent">
            <Plus size={13} /> Opção
          </button>
            </>
          )}
        </div>
      ))}
      <button type="button" onClick={() => (onChange([...value, newGroup()]), setOpened((o) => [...o, value.length]))} className="flex h-11 w-full items-center justify-center gap-2 border border-dashed border-line-strong text-sm text-fg-muted transition-colors hover:border-accent hover:text-accent">
        <Plus size={15} /> {value.length ? "Outro grupo" : "Adicionar complementos"}
      </button>
    </div>
  );
}

// Atalhos de observação: um toque adiciona ou tira o texto. O produto pode ter os seus; sem eles, valem estes.
export const FOOD_NOTES = ["Sem cebola", "Sem tomate", "Sem molho", "Ao ponto", "Bem passado", "Mal passado", "Para viagem"];
export const DRINK_NOTES = ["Sem gelo", "Pouco gelo", "Com limão", "Sem açúcar", "Copo com gelo", "Bem gelada"];
export const defaultNotes = (kitchen: boolean) => (kitchen ? FOOD_NOTES : DRINK_NOTES);
export const noteChips = (p: Product) => (p.note_chips?.length ? p.note_chips : defaultNotes(p.kitchen));

/** Editor dos atalhos de observação de um produto, no cadastro. */
export function NoteChipsEditor({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const [text, setText] = useState("");
  function add() {
    const chip = text.trim().replace(/\s+/g, " ").slice(0, 40);
    if (chip && value.length < 20 && !value.some((v) => v.toLowerCase() === chip.toLowerCase())) onChange([...value, chip]);
    setText("");
  }
  return (
    <div>
      {value.length > 0 && (
        <ul className="mb-3 flex flex-wrap gap-1.5">
          {value.map((chip) => (
            <li key={chip} className="flex items-center gap-1.5 border border-orange/50 py-1 pr-1 pl-2 text-xs text-orange">
              {chip}
              <button type="button" aria-label={`Tirar ${chip}`} onClick={() => onChange(value.filter((v) => v !== chip))} className="text-fg-faint hover:text-fg">
                <X size={13} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-2">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={add}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
          placeholder="Ex.: sem gelo"
          aria-label="Novo atalho de observação"
          className="h-10 min-w-0 flex-1 border-b border-line bg-transparent px-1 text-sm outline-none placeholder:text-fg-faint focus:border-accent"
        />
        <Button type="button" variant="outline" className="h-10 px-3" aria-label="Adicionar atalho" onClick={add}>
          <Plus size={14} />
        </Button>
      </div>
    </div>
  );
}
