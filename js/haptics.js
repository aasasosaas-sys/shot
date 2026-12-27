// 振動。Androidは標準の振動機能を使う。iPhoneのブラウザにはないので、
// 切り替えスイッチを動かしたときの軽い手応えで代える(iOSの版によっては効かない)。
import { prefs } from './prefs.js';

const PATTERNS = {
  rifle: 18, pistol: 24, battle: 34, pdw: 14, lever: [50, 90, 14], amr: 170, flame: 8, plasma: [16, 20, 40], rocket: [40, 30, 90], boom: [130, 40, 60], multi: [40, 40, 40, 40, 120], laser: 12, bow: 32, shotgun: 75, sniper: 95, launcher: 55, rail: [25, 20, 130],
  hit: 12, head: [14, 30, 24], kill: [30, 40, 60], hurt: 90, down: [200, 80, 320],
  tap: 10, reload: [14, 70, 22], tick: 20, go: 90, chest: [30, 50, 30], open: [15, 60, 15, 60, 15, 60, 40], loot: [20, 40, 70],
  win: [60, 60, 60, 60, 180], lose: 260,
};
// 自分の連射で、被弾などの大事な振動が打ち消されないようにする
const STRONG = new Set(['hurt', 'down', 'kill', 'win', 'lose', 'go', 'loot', 'boom', 'multi']);
const total = (p) => [p].flat().reduce((a, b) => a + b, 0);

let strongUntil = 0, lastTick = 0, toggle = null;

function nudge() {
  const now = performance.now();
  if (now - lastTick < 55) return;
  lastTick = now;
  if (!toggle) {
    toggle = document.createElement('label'); toggle.style.display = 'none'; toggle.setAttribute('aria-hidden', 'true');
    const input = document.createElement('input'); input.type = 'checkbox'; input.setAttribute('switch', '');
    toggle.append(input); document.head.append(toggle);
  }
  toggle.click();
}
export function haptic(kind) {
  if (!prefs.vibration || document.hidden) return;
  const now = performance.now(), strong = STRONG.has(kind), pattern = PATTERNS[kind];
  if (!pattern || (!strong && now < strongUntil)) return;
  if (strong) strongUntil = now + total(pattern);
  if (navigator.vibrate) { navigator.vibrate(pattern); return; }
  let at = 0;
  [pattern].flat().forEach((ms, i) => {
    if (i % 2 === 0) for (let k = 0; k < Math.max(1, Math.round(ms / 70)); k++) { const wait = at + k * 65; if (wait) setTimeout(nudge, wait); else nudge(); }
    at += ms;
  });
}

const calm = matchMedia('(prefers-reduced-motion: reduce)');
/** 画面を揺らす。振動が使えない端末でも、衝撃が伝わるように。 */
export function shake(elements, px, ms = 220) {
  if (!prefs.shake || calm.matches) return;
  const frames = Array.from({ length: 6 }, (_, i) => { const p = i === 5 ? 0 : px * (1 - i / 5); return { transform: `translate(${(i % 2 ? -1 : 1) * p}px, ${(i % 3 ? 0.6 : -0.6) * p}px)` }; });
  for (const el of elements) el.animate(frames, { duration: ms, composite: 'add' });
}
