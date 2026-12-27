// 監視カメラ役のスマホが「どこから、どちらを向いて見ているか」を求める。画面に依存しない計算だけを置く。
// 座標と角度は locate.js と同じ(x右, y前, m。角度は時計回りで、測った角度 = 本当の角度 + ずれ)。
import { wrap } from './locate.js';

const median = (v) => { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const flat = ([bearing, dist]) => [Math.sin(bearing) * dist, Math.cos(bearing) * dist];

/** 検出が途切れ途切れの人も数えられるよう、立ち止まっている人を向きの近さでまとめる。向きの順に、人ごとの [[向き, 距離], ...]。 */
function gather(frames) {
  if (frames.length < 5) return [];
  const all = frames.flatMap((f, n) => f.map((p) => ({ p, n }))).sort((a, b) => a.p[0] - b.p[0]), out = [];
  for (const o of all) { const g = out.at(-1); if (g && o.p[0] - g.at(-1).p[0] < 0.022) g.push(o); else out.push([o]); }
  const sure = out.filter((g) => g.length >= Math.max(3, frames.length * 0.2));
  return sure.some((g) => new Set(g.map((o) => o.n)).size < g.length * 0.8) ? [] : sure.map((g) => g.map((o) => o.p)); // 同じコマに2人いる塊は、くっついて見えている
}
/**
 * 整列。全員が監視カメラの方を向き、自分から見て左から ids の順に並んでいるときに呼ぶ。
 * frames: カメラに映った人の [[向き, 距離], ...] を、直近の数コマ分。人数がちょうど合うコマを使い、足りなければ、立ち止まっている人をコマをまたいで数える。
 * 戻り値: { cam:{x,y,b}, people:[{id,x,y,b}] }。決められなければnull。
 */
export function lineup(ids, frames) {
  const good = frames.filter((f) => f.length === ids.length).map((f) => [...f].sort((a, b) => a[0] - b[0]));
  const spots = good.length >= 3 ? ids.map((_, k) => good.map((f) => f[k])) : gather(frames);
  if (spots.length !== ids.length) return null;
  // カメラと向き合っているので、画像では左右が逆になる
  const seen = ids.map((_, k) => ids.length - 1 - k).map((k) => ({ bearing: median(spots[k].map((p) => p[0])), dist: median(spots[k].map((p) => p[1])) }));
  const far = median(seen.map((s) => s.dist));
  const people = seen.map((s, k) => {
    const [x, y] = flat([s.bearing, s.dist * 0.4 + far * 0.6]); // 横一列なので、距離のばらつきはほとんどが誤差
    return { id: ids[k], x: -x, y: far - y };
  });
  for (const p of people) p.b = wrap(-Math.atan2(-p.x, far - p.y)); // スマホはカメラの方を指している
  return { cam: { x: 0, y: far, b: -Math.PI }, people };
}

/** 対応する点の組 [[カメラから見た点, 場所, 重み], ...] から、カメラの位置と向きを最小二乗で求める。 */
export function align(pairs) {
  let ax = 0, ay = 0, bx = 0, by = 0; const n = pairs.reduce((s, p) => s + (p.length > 2 ? p[2] : 1), 0);
  for (const [a, b, w = 1] of pairs) { ax += (a[0] * w) / n; ay += (a[1] * w) / n; bx += (b[0] * w) / n; by += (b[1] * w) / n; }
  let s = 0, c = 0;
  for (const [a, b, w = 1] of pairs) { const [x, y, u, v] = [a[0] - ax, a[1] - ay, b[0] - bx, b[1] - by]; s += w * (x * v - y * u); c += w * (x * u + y * v); }
  const t = Math.atan2(s, c), [S, C] = [Math.sin(t), Math.cos(t)];
  return { x: bx - (C * ax - S * ay), y: by - (S * ax + C * ay), b: wrap(t) };
}
const put = (m, [x, y]) => { const s = Math.sin(m.b), c = Math.cos(m.b); return [m.x + c * x - s * y, m.y + s * x + c * y]; };

/**
 * 整列のときに全員が映らなかったカメラの場所を、人の動きの重なりから探す。
 * samples: [{ seen:[[向き, 距離],...], people:[[x, y],...] }] 同じ瞬間に、そのカメラに見えた人と、わかっている全員の場所。
 */
export function register(samples, random = Math.random) {
  const views = samples.map((s) => ({ seen: s.seen.map(flat), people: s.people, far: s.seen.map((p) => p[1]) })).filter((s) => s.seen.length && s.people.length);
  const total = views.reduce((n, v) => n + v.seen.length, 0);
  if (total < 24) return null;
  const pairsFor = (m) => {
    const out = [];
    for (const v of views) v.seen.forEach((p, i) => {
      const [x, y] = put(m, p); let best = null, gap = 0.7 + v.far[i] * 0.12;
      for (const q of v.people) { const d = Math.hypot(q[0] - x, q[1] - y); if (d < gap) { gap = d; best = q; } }
      if (best) out.push([p, best, 1, gap]);
    });
    return out;
  };
  const worth = (pairs) => pairs.reduce((s, p) => s + 1 - p[3] / 4, 0), found = [], pick = (v) => v[Math.floor(random() * v.length)];
  for (let k = 0; k < 900; k++) {
    const u = pick(views), v = pick(views), a = pick(u.seen), b = pick(v.seen), A = pick(u.people), B = pick(v.people);
    const d = Math.hypot(a[0] - b[0], a[1] - b[1]), D = Math.hypot(A[0] - B[0], A[1] - B[1]);
    if (d < 2.5 || Math.abs(d - D) > 0.5 + d * 0.15) continue;
    const m = align([[a, A], [b, B]]); found.push({ m, w: worth(pairsFor(m)) });
  }
  found.sort((a, b) => b.w - a.w);
  const top = found.slice(0, 12).map(({ m }) => { let p = []; for (let i = 0; i < 5; i++) { p = pairsFor(m); if (p.length < 6) break; m = align(p); } p = pairsFor(m); return { m, w: worth(p), n: p.length }; }).sort((a, b) => b.w - a.w);
  if (!top.length || top[0].n < total * 0.75) return null;
  // 別の場所でも同じくらい説明がつくなら、まだ決めない
  const rival = top.find((t) => Math.hypot(t.m.x - top[0].m.x, t.m.y - top[0].m.y) > 2 || Math.abs(wrap(t.m.b - top[0].m.b)) > 0.3);
  if (rival && rival.w > top[0].w * 0.88) return null;
  const { x, y, b } = top[0].m;
  return { x, y, b };
}

/** 重なった区画で同じ人が2回見つかったものを1つにする。cutは、区画の端で切れている枠。 */
export function mergeBoxes(boxes) {
  const out = [];
  for (const b of [...boxes].sort((a, c) => (a.cut ? 1 : 0) - (c.cut ? 1 : 0) || c.score - a.score)) {
    const twin = out.some((o) => { const w = Math.min(o.x + o.w, b.x + b.w) - Math.max(o.x, b.x), h = Math.min(o.y + o.h, b.y + b.h) - Math.max(o.y, b.y); return w > 0 && h > 0 && (w * h) / Math.min(o.w * o.h, b.w * b.h) > 0.55; });
    if (!twin) out.push(b);
  }
  return out;
}
