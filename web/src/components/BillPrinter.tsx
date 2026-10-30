import { Printer } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";
import { useMenu } from "./ui";

export type BillPrinter = { id: number; name: string };
type Anchor = { clientX: number; clientY: number; preventDefault: () => void };

/**
 * Impressoras de contas (pré-conta, comprovante, 2ª via). Com uma só, imprime direto;
 * com mais de uma, abre um menu para escolher onde a conta sai.
 */
export function useBillPrinters() {
  const [printers, setPrinters] = useState<BillPrinter[]>([]);
  const openMenu = useMenu();
  useEffect(() => {
    api<BillPrinter[]>("/bill-printers").then(setPrinters, () => setPrinters([]));
  }, []);

  const choose = useCallback(
    (anchor: Anchor | null, title: string, print: (printerId?: number) => void) => {
      if (printers.length < 2) return print(printers[0]?.id);
      // Atalho de teclado não tem onde clicar: o menu abre no meio da tela.
      const at = anchor ?? { clientX: window.innerWidth / 2 - 120, clientY: window.innerHeight / 2 - 80, preventDefault: () => {} };
      openMenu(at, printers.map((p) => ({ label: p.name, icon: <Printer size={15} />, onSelect: () => print(p.id) })), title);
    },
    [printers, openMenu],
  );
  return { printers, choose };
}

export const printerQuery = (id?: number) => (id ? `?printer=${id}` : "");
