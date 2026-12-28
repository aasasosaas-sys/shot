// 効果音はすべてその場で合成する(音声ファイルなし)。
import { prefs } from './prefs.js';

let ctx, noise, master;

export function unlockAudio() {
  const Context = window.AudioContext ?? window.webkitAudioContext;
  if (!Context) return;
  ctx ??= new Context();
  if (ctx.state !== 'running') ctx.resume().catch(() => {});
  if (noise) return;
  noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const d = noise.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
}

/** 設定の音量を通した出口。 */
function output() {
  if (!master) { master = ctx.createGain(); master.connect(ctx.destination); }
  master.gain.value = prefs.sfx;
  return master;
}

function burst(dur, freq, vol, type = 'lowpass', delay = 0, to = output) {
  if (!ctx) return;
  const t = ctx.currentTime + delay, s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  s.buffer = noise; f.type = type; f.frequency.setValueAtTime(freq, t); f.frequency.exponentialRampToValueAtTime(freq / 6, t + dur);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  s.connect(f).connect(g).connect(to()); s.start(t, Math.random() * 0.3, dur);
}
/** 左右(-1〜1)を決めた出口。 */
function side(pan) {
  if (!ctx?.createStereoPanner) return output;
  const p = ctx.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan)); p.connect(output());
  return () => p;
}
function tone(from, to, dur, vol, type = 'square', delay = 0, into = output) {
  if (!ctx) return;
  const t = ctx.currentTime + delay, o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.setValueAtTime(from, t); o.frequency.exponentialRampToValueAtTime(to, t + dur);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(into()); o.start(t); o.stop(t + dur);
}

export const sfx = {
  rifle() { burst(0.16, 5200, 0.5); tone(170, 50, 0.1, 0.4, 'triangle'); },
  shotgun() { burst(0.45, 3200, 0.9); tone(120, 35, 0.25, 0.7, 'triangle'); burst(0.07, 4000, 0.25, 'highpass', 0.42); burst(0.07, 3000, 0.25, 'highpass', 0.58); },
  battle() { burst(0.24, 4600, 0.65); tone(150, 40, 0.16, 0.55, 'triangle'); },
  pdw() { burst(0.09, 5600, 0.38); tone(260, 90, 0.05, 0.28, 'triangle'); },
  lever() { burst(0.4, 4200, 0.75); tone(160, 40, 0.2, 0.6, 'triangle'); burst(0.05, 4200, 0.3, 'highpass', 0.26); burst(0.05, 3400, 0.3, 'highpass', 0.42); },
  amr() { burst(1.1, 5200, 1); tone(120, 24, 0.55, 0.9, 'triangle'); burst(0.5, 900, 0.6, 'lowpass', 0.06); },
  flame() { burst(0.16, 1500, 0.28, 'bandpass'); burst(0.12, 420, 0.3); },
  plasma() { tone(340, 1300, 0.07, 0.25, 'sawtooth'); tone(1200, 110, 0.32, 0.3, 'square', 0.05); burst(0.25, 3000, 0.3, 'bandpass', 0.05); },
  rocket() { burst(0.9, 2400, 0.8, 'lowpass'); tone(90, 34, 0.5, 0.7, 'triangle'); burst(0.7, 1200, 0.5, 'bandpass', 0.05); },
  boom() { burst(1.1, 1600, 1); burst(0.25, 5200, 0.6); tone(88, 22, 0.9, 1, 'triangle'); },
  sniper() { burst(0.8, 6500, 0.8); tone(210, 35, 0.3, 0.7, 'triangle'); },
  pistol() { burst(0.13, 4200, 0.45); tone(240, 70, 0.08, 0.35, 'triangle'); },
  laser() { tone(1900, 320, 0.09, 0.16, 'sawtooth'); burst(0.05, 6000, 0.1, 'highpass'); },
  launcher() { tone(150, 45, 0.18, 0.7, 'triangle'); burst(0.12, 900, 0.5); },
  bow() { burst(0.12, 1800, 0.5, 'bandpass'); tone(420, 90, 0.18, 0.35, 'triangle'); },
  rail() { tone(180, 2400, 0.12, 0.25, 'sawtooth'); tone(2600, 60, 0.6, 0.4, 'sawtooth', 0.1); burst(0.7, 7000, 0.6, 'lowpass', 0.1); },
  pop() { tone(620, 1500, 0.07, 0.22, 'sine'); burst(0.05, 5200, 0.22, 'highpass'); },
  /** ゾンビのうなり声。panは聞こえる向き。 */
  groan(pan = 0, dying = false) { if (!ctx) return; const to = side(pan), f = 82 + Math.random() * 40; tone(f * 1.25, f * (dying ? 0.45 : 0.8), dying ? 0.6 : 0.95, 0.22, 'sawtooth', 0, to); tone(f * 1.32, f * 0.7, 0.8, 0.14, 'square', 0.05, to); burst(0.8, 620, 0.35, 'bandpass', 0, to); },
  empty() { tone(1400, 900, 0.03, 0.15); },
  reload(ms) { for (const p of [0.1, 0.6, 0.85]) burst(0.06, 4500, 0.3, 'highpass', (ms / 1000) * p); },
  /** 続けて当てるほど音が高くなる。comboは続けて当てた数。 */
  hit(combo = 1) { const k = 2 ** (Math.min(combo - 1, 12) / 12); tone(1400 * k, 1250 * k, 0.06, 0.24, 'sine'); burst(0.03, 6000, 0.12, 'highpass'); },
  head(combo = 1) { const k = 2 ** (Math.min(combo - 1, 12) / 24); tone(2100 * k, 2000 * k, 0.07, 0.28, 'sine'); tone(2800 * k, 2600 * k, 0.12, 0.24, 'sine', 0.05); burst(0.04, 7000, 0.2, 'highpass'); },
  /** 倒したとき。続けて倒すほど派手になる。 */
  kill(n = 1) { tone(110, 40, 0.3, 0.8, 'triangle'); burst(0.25, 3200, 0.5); const up = 2 ** ((Math.min(n, 5) - 1) / 6); [784, 1175, 1568, 1976, 2349].slice(0, 2 + Math.min(n, 3)).forEach((f, i) => tone(f * up, f * up, 0.16, 0.22, 'square', 0.04 + i * 0.055)); },
  levelUp() { [523, 659, 784, 1047, 1319, 1568].forEach((f, i) => { tone(f, f, 0.26, 0.2, 'square', i * 0.08); tone(f / 2, f / 2, 0.26, 0.16, 'triangle', i * 0.08); }); burst(0.6, 8000, 0.15, 'highpass', 0.45); },
  coin(i = 0) { tone(1319, 1319, 0.05, 0.14, 'square', i * 0.07); tone(1976, 1976, 0.12, 0.14, 'square', i * 0.07 + 0.05); },
  hurt() { burst(0.2, 700, 0.8); tone(140, 60, 0.2, 0.5, 'sawtooth'); },
  tick() { tone(700, 690, 0.1, 0.2, 'square'); },
  /** 早撃ちの合図の鐘。 */
  bell() { tone(1760, 1750, 0.9, 0.4, 'sine'); tone(2637, 2620, 0.6, 0.25, 'sine'); burst(0.05, 7000, 0.4, 'highpass'); },
  go() { tone(1050, 1040, 0.45, 0.25, 'square'); },
  chest() { tone(880, 1320, 0.12, 0.2, 'sine'); tone(1320, 1760, 0.2, 0.2, 'sine', 0.12); },
  open() { burst(0.3, 900, 0.3, 'bandpass'); },
  loot() { [659, 880, 1175, 1568].forEach((f, i) => tone(f, f, 0.18, 0.18, 'triangle', i * 0.07)); },
  win() { [523, 659, 784, 1047].forEach((f, i) => tone(f, f, 0.22, 0.2, 'square', i * 0.12)); },
  lose() { [392, 330, 262].forEach((f, i) => tone(f, f * 0.98, 0.3, 0.2, 'square', i * 0.18)); },
};

/** 無音の音声トラック。マイクなしでボイスチャットを聞くために使う。 */
export function silentTrack() { return ctx?.createMediaStreamDestination().stream.getAudioTracks()[0] ?? null; }
