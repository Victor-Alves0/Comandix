/**
 * No iPhone, o teclado cobre a página sem encolhê-la, e o que está preso embaixo fica atrás dele.
 * Publica no CSS o tamanho do teclado e a altura visível; barras e janelas se ajustam a eles.
 */
export function trackViewport() {
  const vv = window.visualViewport;
  if (!vv) return;
  const root = document.documentElement;
  let open = false;
  const update = () => {
    const kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
    const now = kb > 100; // abaixo disso é barra do navegador, não teclado
    root.classList.toggle("teclado", now);
    if (now) {
      root.style.setProperty("--kb", `${kb}px`);
      root.style.setProperty("--alto", `${vv.height}px`);
      root.style.setProperty("--vvtopo", `${vv.offsetTop}px`);
    } else {
      for (const v of ["--kb", "--alto", "--vvtopo"]) root.style.removeProperty(v);
    }
    // Teclado abriu: o campo em uso continua à vista na área que sobrou.
    if (now && !open) requestAnimationFrame(() => document.activeElement?.scrollIntoView?.({ block: "nearest" }));
    open = now;
  };
  vv.addEventListener("resize", update);
  vv.addEventListener("scroll", update);
  update();
}
