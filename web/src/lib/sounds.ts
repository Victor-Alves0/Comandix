// Sons do sistema, gerados na hora (sem arquivos). O navegador só libera áudio depois do primeiro toque ou tecla,
// então quem depende do som vê um aviso enquanto ele estiver bloqueado.

export type Sound = "pedido" | "pronto" | "recusado" | "chamado";

// Notas em Hz: [frequência, início em segundos, duração em segundos].
const TUNES: Record<Sound, [number, number, number][]> = {
  pedido: [[880, 0, 0.16], [1175, 0.18, 0.16], [880, 0.5, 0.16], [1175, 0.68, 0.22]], // chama a atenção na cozinha barulhenta
  chamado: [[988, 0, 0.12], [988, 0.18, 0.12], [988, 0.36, 0.12], [1319, 0.54, 0.3]],
  pronto: [[784, 0, 0.14], [1047, 0.15, 0.26]],
  recusado: [[440, 0, 0.22], [349, 0.26, 0.22], [262, 0.52, 0.4]],
};

const KEY = "comandix.som";
let ctx: AudioContext | null = null;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((fn) => fn());

export const soundOn = () => localStorage.getItem(KEY) !== "0";
export const soundLocked = () => soundOn() && (!ctx || ctx.state !== "running");
export function subscribeSound(fn: () => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

function unlock() {
  if (!soundOn()) return;
  ctx ??= new AudioContext();
  if (ctx.state === "suspended") ctx.resume().then(changed);
  else changed();
}
window.addEventListener("pointerdown", unlock, true);
window.addEventListener("keydown", unlock, true);

export function playSound(sound: Sound) {
  if (!soundOn() || !ctx || ctx.state !== "running") return;
  const at = ctx.currentTime;
  for (const [freq, start, length] of TUNES[sound]) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, at + start);
    gain.gain.exponentialRampToValueAtTime(0.5, at + start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + start + length);
    osc.connect(gain).connect(ctx.destination);
    osc.start(at + start);
    osc.stop(at + start + length + 0.02);
  }
}

export function setSoundOn(on: boolean) {
  localStorage.setItem(KEY, on ? "1" : "0");
  if (on) {
    unlock();
    setTimeout(() => playSound("pronto"), 60); // para ouvir como ficou
  }
  changed();
}
