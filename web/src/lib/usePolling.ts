import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Carrega dados e recarrega a cada `ms` (e quando a aba volta a ficar visível),
 * para o garçom ver mesas e pedidos atualizados sem puxar a tela.
 */
export function usePolling<T>(load: () => Promise<T>, ms = 8000) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const loadRef = useRef(load);
  loadRef.current = load;

  const refresh = useCallback(
    () =>
      loadRef
        .current()
        .then((d) => {
          setData(d);
          setError("");
        })
        .catch((e: Error) => setError(e.message)),
    [],
  );

  useEffect(() => {
    refresh();
    const t = setInterval(() => document.visibilityState === "visible" && refresh(), ms);
    const onVisible = () => document.visibilityState === "visible" && refresh();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh, ms]);

  return { data, setData, error, refresh };
}
