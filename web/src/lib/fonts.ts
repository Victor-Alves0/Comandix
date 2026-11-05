import { useEffect, useState } from "react";
import { api, type FontFamily } from "./api";

// Fontes do cupom desenhado: as mesmas que o servidor usa para imprimir, servidas por ele (GET /api/fonts/...).
// O editor mostra cada bloco na fonte de verdade; a prévia exata (imagem do servidor) tira a dúvida do resto.

let catalog: Promise<FontFamily[]> | null = null;
const loaded = new Set<string>();

/** Nome da família no CSS da página (prefixo para não brigar com as fontes da tela do Comandix). */
export const fontVar = (id: string | undefined) => `"cx-${id || "roboto"}", sans-serif`;

/** Registra a fonte no navegador (uma vez só). Sem negrito próprio, o navegador engrossa, como o servidor. */
export function loadFont(f: FontFamily) {
  if (loaded.has(f.id) || typeof document === "undefined") return;
  loaded.add(f.id);
  const css = [400, ...(f.has_bold ? [700] : [])]
    .map((w) => `@font-face{font-family:"cx-${f.id}";src:url("/api/fonts/${f.id}-${w}.ttf") format("truetype");font-weight:${w};font-display:swap}`)
    .join("");
  const style = document.createElement("style");
  style.dataset.font = f.id;
  style.textContent = css;
  document.head.appendChild(style);
}

/** Catálogo de fontes, buscado uma vez; já registra todas para o seletor mostrar o nome escrito em cada uma. */
export function useFonts(): FontFamily[] {
  const [list, setList] = useState<FontFamily[]>([]);
  useEffect(() => {
    let alive = true;
    catalog ??= api<FontFamily[]>("/fonts").catch(() => {
      catalog = null; // tenta de novo na próxima vez
      return [];
    });
    catalog.then((l) => {
      l.forEach(loadFont);
      if (alive) setList(l);
    });
    return () => {
      alive = false;
    };
  }, []);
  return list;
}
