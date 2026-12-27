// 見た目(頭・胸・腹・もも・足元の色)で人を見分ける。
// 写真は残さず、色の割合(数値)だけを扱う。顔はface.jsで扱う。
const HUES = 12, GRAYS = 4;
export const BINS = HUES + GRAYS;
export const MIN_SIMILARITY = 0.35; // これより似ていなければ参加者以外とみなす
// 部位ごとの範囲(枠の高さに対する割合)。上半身しか映っていないときは別の割合を使う
const WHOLE = [[0, 0.13], [0.17, 0.33], [0.33, 0.49], [0.53, 0.7], [0.74, 0.96]];
const UPPER = [[0, 0.25], [0.36, 0.62], [0.62, 0.95], null, null];
const ZONES = WHOLE.length;

/** RGBA画素の並びから、色の割合(合計1)を作る。 */
export function histogram(data) {
  const h = new Array(BINS).fill(0);
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
    const chroma = Math.min(1, Math.max(0, (d - 14) / 40));
    if (chroma > 0) {
      const hue = (max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4) * (HUES / 6);
      const lo = Math.floor(hue), f = hue - lo; // 隣の色にも分けて、照明の差に強くする
      h[lo % HUES] += chroma * (1 - f);
      h[(lo + 1) % HUES] += chroma * f;
    }
    const v = (max / 255) * (GRAYS - 1), lo = Math.floor(v), f = v - lo;
    h[HUES + lo] += (1 - chroma) * (1 - f);
    if (f) h[HUES + lo + 1] += (1 - chroma) * f;
  }
  const sum = h.reduce((a, b) => a + b, 0) || 1;
  return h.map((x) => Math.round((x / sum) * 1000) / 1000);
}

/** ctx内の人物枠(0〜1座標)から、部位ごとの色を読む。読めない部位はnull。 */
export function readSignature(ctx, box) {
  const { width: W, height: H } = ctx.canvas;
  const whole = box.h > box.w * 1.6 && box.y + box.h < 0.985;
  const sig = (whole ? WHOLE : UPPER).map((range, i) => {
    if (!range || (i === 0 && box.y < 0.015)) return null;
    const half = i === 0 ? 0.13 : 0.2; // 背景が混ざらないよう中央だけ
    const x = Math.max(0, (box.x + box.w * (0.5 - half)) * W), y = Math.max(0, (box.y + box.h * range[0]) * H);
    const w = Math.min(W, (box.x + box.w * (0.5 + half)) * W) - x, h = Math.min(H, (box.y + box.h * range[1]) * H) - y;
    return w >= 2 && h >= 2 ? histogram(ctx.getImageData(x, y, w, h).data) : null;
  });
  return sig[1] ? sig : null;
}

const overlap = (a, b) => a.reduce((s, x, i) => s + Math.sqrt(x * b[i]), 0);
const EVEN = [0.5, 1, 1, 1, 0.7]; // 頭と足元は背景が混ざりやすいので控えめ

export function similarity(a, b, weights = EVEN) {
  let s = 0, w = 0;
  for (let i = 0; i < ZONES; i++) if (a[i] && b[i]) { s += weights[i] * overlap(a[i], b[i]); w += weights[i]; }
  return w ? s / w : 0;
}

/** 参加者の間で違いが大きい部位ほど重くする。制服なら、髪や帽子、靴や目印の差が効くようになる。 */
export function zoneWeights(people) {
  return EVEN.map((base, z) => {
    let diff = 0, n = 0;
    people.forEach((p, i) => people.slice(i + 1).forEach((q) => {
      let best = -1;
      for (const a of p.sigs) for (const b of q.sigs) if (a[z] && b[z]) best = Math.max(best, overlap(a[z], b[z]));
      if (best >= 0) { diff += 1 - best; n++; }
    }));
    return base * (0.1 + (n ? diff / n : 0));
  });
}

/** 登録者それぞれとの類似度。誰にも似ていなければnull(参加者以外)。 */
export function compare(sig, people, weights) {
  const best = (p, w) => Math.max(...p.sigs.map((s) => similarity(sig, s, w)));
  if (Math.max(...people.map((p) => best(p))) < MIN_SIMILARITY) return null;
  return Object.fromEntries(people.map((p) => [p.id, Math.round(best(p, weights) * 1000) / 1000]));
}

/** 見た目がほぼ同じ人の組。 */
export function lookalikes(people) {
  const w = zoneWeights(people), out = [];
  people.forEach((p, i) => people.slice(i + 1).forEach((q) => {
    if (p.sigs.some((a) => q.sigs.some((b) => similarity(a, b, w) > 0.9))) out.push([p, q]);
  }));
  return out;
}

export function averageSignature(sigs) {
  return Array.from({ length: ZONES }, (_, z) => {
    const list = sigs.map((s) => s[z]).filter(Boolean);
    return list.length ? list[0].map((_, i) => list.reduce((s, h) => s + h[i], 0) / list.length) : null;
  });
}

const validHist = (h) => Array.isArray(h) && h.length === BINS && h.every((x) => Number.isFinite(x) && x >= 0 && x <= 1);
export function cleanSignature(s) {
  if (!Array.isArray(s) || !validHist(s[1])) return null;
  return Array.from({ length: ZONES }, (_, i) => (validHist(s[i]) ? s[i] : null));
}
