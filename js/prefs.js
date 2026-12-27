// 設定の保存と読み出し。画面に依存しない部分だけを置く。
export const POWER = { long: '長持ち', smooth: 'なめらか優先' };
export const QUALITY = { auto: '自動', high: '高', mid: '標準', low: '軽量' };
export const DETECT = { normal: '標準', far: '高 遠くまで' };
export const CAMERA = { high: '高 フルHD', max: '最高 4K', light: '軽量 HD' };
/** 位置を変えられる対戦画面の部品。 */
export const MOVABLE = ['fire', 'aim', 'reload', 'swap', 'chest', 'mic', 'quit', 'ammo', 'life'];
export const SCALE = [0.6, 1.7];

const defaults = () => ({ power: 'long', quality: 'auto', camera: 'high', detect: 'normal', sfx: 1, voice: 1, vibration: true, shake: true, warp: true, opacity: 1, layout: { land: {}, port: {} } });
const num = (v, lo, hi, or) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : or);

/** 保存データを読み戻す。壊れた部分は初期値に直す。layoutは画面に対する中心の割合と大きさ。 */
export function cleanPrefs(text) {
  const p = defaults(); let d;
  try { d = JSON.parse(text); } catch { return p; }
  if (!d || typeof d !== 'object') return p;
  if (Object.hasOwn(POWER, d.power)) p.power = d.power;
  if (Object.hasOwn(QUALITY, d.quality)) p.quality = d.quality;
  if (Object.hasOwn(CAMERA, d.camera)) p.camera = d.camera;
  if (Object.hasOwn(DETECT, d.detect)) p.detect = d.detect;
  p.sfx = num(d.sfx, 0, 1, 1); p.voice = num(d.voice, 0, 1, 1); p.opacity = num(d.opacity, 0.3, 1, 1);
  for (const k of ['vibration', 'shake', 'warp']) if (typeof d[k] === 'boolean') p[k] = d[k];
  for (const side of ['land', 'port']) for (const id of MOVABLE) {
    const v = d.layout?.[side]?.[id];
    if (v && Number.isFinite(v.x) && Number.isFinite(v.y)) p.layout[side][id] = { x: num(v.x, 0, 1, 0.5), y: num(v.y, 0, 1, 0.5), s: num(v.s, ...SCALE, 1) };
  }
  return p;
}
/** 画面からはみ出さない中心の位置(px)。 */
export function keepInside(center, size, screen, margin = 4) {
  const half = size / 2 + margin;
  return half * 2 >= screen ? screen / 2 : Math.min(screen - half, Math.max(half, center));
}

const KEY = 'arsabage.prefs';
export const prefs = cleanPrefs((() => { try { return localStorage.getItem(KEY); } catch { return null; } })());
export function savePrefs(patch = {}) {
  Object.assign(prefs, patch);
  try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* プライベートモード */ }
}
