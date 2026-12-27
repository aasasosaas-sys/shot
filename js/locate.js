// 全員の端末が「見えた方向と距離」を出し合い、全員の位置を同時に逆算する。
// その位置と、お互いの視線・服装を合わせて、カメラに映った人が誰かを決める。
// 拡張カルマンフィルタ1つに、全員の位置(x右, y前, m)と向きセンサーのずれをまとめて持つ。
// 角度は時計回りのラジアンで、整列したときの正面が0。
import { seenHeight } from './rules.js';
export const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export const TUNING = {
  startSd: 1.0,     // 整列したときの互いのずれ(m)
  yawSd: 0.08,      // 整列したときの向きのずれ(rad)
  stepVar: 0.9,     // 1m歩くごとに増える位置の不確かさ(m²)。歩いた方向は信用しない
  roam: 0.15,       // 監視カメラがあるとき、1秒ごとに増える位置の不確かさ(m²)
  confident: 1.2,   // 2位との差がこれ以上なら、位置の逆算にも使う
  colorWeight: 14,
  prior: 1,           // 監視カメラの追跡が出した確率を、どれだけ重く見るか
  inflate: 1.5,       // 連続するコマは似た測定なので、誤差を大きめに見る
  memory: 0.5, gain: 1, // 同じ人(track)の証拠を積み上げる速さ
  bearingSd: 0.07, distSd: 0.25,
  mutualGain: 2, mutualBearingSd: 0.1, mutualDistSd: 0.35, unseen: 2.5,
};

export class Locator {
  /** use: 使う手がかり。比較実験で切り替えるためのもの。 */
  constructor(use = {}, tuning = {}) { this.use = { geometry: true, mutual: true, ...use }; this.k = { ...TUNING, ...tuning }; this.reset([]); }

  /** cams: 監視カメラ役。地図に出すために場所だけを持つ。 */
  reset(people, yawSd = this.k.yawSd, cams = []) {
    const ids = this.ids = [...people, ...cams]; this.gone = new Set(); this.cams = new Set(cams); this.placed = new Set(); this.driftAt = null;
    const N = this.N = ids.length * 3;
    this.X = new Float64Array(N); // 人ごとに x, y, 向きのずれ
    this.P = Array.from({ length: N }, (_, i) => { const r = new Float64Array(N); r[i] = (i % 3 === 2 ? yawSd : this.k.startSd) ** 2; return r; });
    this.phones = new Map(ids.map((id) => [id, { tracks: [], boxes: [], heading: null, time: -Infinity }]));
  }

  /** 場所と向きのずれがわかっているものを置く。 */
  place(id, { x, y, b }, sd = 0.3, yawSd = 0.04) {
    const i = this.ids.indexOf(id) * 3;
    if (i < 0 || ![x, y, b].every(Number.isFinite)) return;
    [x, y, b].forEach((v, k) => { for (let j = 0; j < this.N; j++) this.P[i + k][j] = this.P[j][i + k] = 0; this.X[i + k] = v; this.P[i + k][i + k] = (k === 2 ? yawSd : sd) ** 2; });
    if (this.cams.has(id)) this.placed.add(id);
  }
  /** 監視カメラの追跡でわかった位置に合わせる。向きのずれの推定も、つながりを通して一緒に直る。 */
  fix(id, x, y, sd) {
    const i = this.ids.indexOf(id) * 3; if (i < 0 || ![x, y, sd].every(Number.isFinite)) return;
    const { X, P, N } = this;
    if (Math.hypot(x - X[i], y - X[i + 1]) > 3 * Math.sqrt(P[i][i] + P[i + 1][i + 1] + sd * sd)) { P[i][i] += 9; P[i + 1][i + 1] += 9; } // 思い込みと大きく違えば、置き直す
    for (const [q, v] of [[i, x], [i + 1, y]]) { const s = P[q][q] + sd * sd, K = Array.from({ length: N }, (_, r) => P[r][q] / s), row = Float64Array.from(P[q]), e = v - X[q]; for (let r = 0; r < N; r++) { X[r] += K[r] * e; for (let c = 0; c < N; c++) P[r][c] -= K[r] * row[c]; } }
  }
  /** いまの推定位置。sdは不確かさ(m)。 */
  spot(id) { const i = this.ids.indexOf(id) * 3; return i < 0 ? null : { x: this.X[i], y: this.X[i + 1], b: this.X[i + 2], sd: Math.sqrt(Math.max(0, (this.P[i][i] + this.P[i + 1][i + 1]) / 2)) }; }

  /** 途中で抜けた人を候補から外す。 */
  leave(id) { this.gone.add(id); }

  /** idの人がmetersだけ歩いた(方向は不明)。 */
  walked(id, meters) {
    const i = this.ids.indexOf(id) * 3;
    if (i < 0 || !(meters > 0)) return;
    const v = this.k.stepVar * Math.min(meters, 5);
    this.P[i][i] += v; this.P[i + 1][i + 1] += v; this.P[i + 2][i + 2] += 1e-5;
  }

  /** 監視カメラがあるときは、歩数に出ない動きを取りこぼさないよう、時間でも不確かさを増やす。 */
  #drift(now) {
    const dt = Math.min(1, Math.max(0, (now - (this.driftAt ?? now)) / 1000)); this.driftAt = now;
    this.ids.forEach((id, n) => { if (this.cams.has(id)) return; this.P[n * 3][n * 3] += this.k.roam * dt; this.P[n * 3 + 1][n * 3 + 1] += this.k.roam * dt; });
  }

  // pの端末から見たqの位置のずれと、その共分散
  #innovation(p, q, bearing, dist, inflate = 1) {
    const { X, P, N } = this, s = Math.sin(bearing), c = Math.cos(bearing);
    const dx = X[q] - X[p], dy = X[q + 1] - X[p + 1], b = X[p + 2], cb = Math.cos(b), sb = Math.sin(b);
    const hx = dx * cb + dy * sb, hy = dy * cb - dx * sb; // ずれた向きセンサーの座標に直した予測
    const H = [[[p, -cb], [p + 1, -sb], [q, cb], [q + 1, sb], [p + 2, hy]], [[p, sb], [p + 1, -cb], [q, -sb], [q + 1, cb], [p + 2, -hx]]];
    const PH = H.map((row) => { const v = new Float64Array(N); for (let i = 0; i < N; i++) for (const [j, h] of row) v[i] += P[i][j] * h; return v; });
    const S = H.map((row) => PH.map((v) => row.reduce((a, [j, h]) => a + h * v[j], 0)));
    const ds = this.k.distSd, bs = this.k.bearingSd, base = 0.2;
    const r = (dist * ds + base) ** 2 * inflate, t = (dist * bs + base) ** 2 * inflate;
    const a = S[0][0] + r * s * s + t * c * c, o = S[0][1] + (r - t) * s * c, d = S[1][1] + r * c * c + t * s * s;
    return { e: [dist * s - hx, dist * c - hy], a, o, d, det: a * d - o * o, PH };
  }
  #likelihood(p, q, bearing, dist) {
    const { e: [x, y], a, o, d, det } = this.#innovation(p, q, bearing, dist);
    return -0.5 * ((x * x * d - 2 * x * y * o + y * y * a) / det + Math.log(det));
  }
  #update(p, q, bearing, dist) {
    const { X, P, N } = this, { e, a, o, d, det, PH } = this.#innovation(p, q, bearing, dist, this.k.inflate);
    const K = Array.from({ length: N }, (_, i) => [(PH[0][i] * d - PH[1][i] * o) / det, (PH[1][i] * a - PH[0][i] * o) / det]);
    for (let i = 0; i < N; i++) {
      X[i] += K[i][0] * e[0] + K[i][1] * e[1];
      for (let j = 0; j < N; j++) P[i][j] -= K[i][0] * PH[0][j] + K[i][1] * PH[1][j];
    }
  }

  /** こちらから見た方向の正反対に、似た距離で相手も誰かを見ていれば、本人の証拠になる。 */
  #mutual(p, q, b, now) {
    const o = this.phones.get(this.ids[q / 3]);
    if (o.heading === null || now - o.time > 500) return 0;
    const back = b.bearing - this.X[p + 2] + this.X[q + 2] + Math.PI;
    let best = -Infinity;
    for (const c of o.boxes) best = Math.max(best, this.k.mutualGain - 0.5 * (wrap(c.bearing - back) / this.k.mutualBearingSd) ** 2 - 0.5 * (Math.log(c.dist / b.dist) / this.k.mutualDistSd) ** 2);
    if (best > 0) return best;
    return Math.abs(wrap(o.heading - back)) < 0.25 ? -this.k.unseen : 0;
  }

  /**
   * fromの端末に映った人たちを見分け、各要素に who と margin(2位との差)を書き込む。
   * boxes: [{bearing, dist, color?:{id:類似度0〜1}, prior?:{id:監視カメラの追跡による確率}}]
   * 複数のコマの証拠を同じ人(track)に積み上げ、1人が2か所に割り当たらないようにする。
   */
  observe(from, boxes, heading, now) {
    const me = this.phones.get(from), p = this.ids.indexOf(from) * 3;
    if (!me || this.gone.has(from)) return boxes;
    if (this.placed.size) this.#drift(now);
    const ids = this.ids.filter((id) => id !== from && !this.gone.has(id) && !this.cams.has(id)), free = me.tracks.filter((t) => now - t.time < 700);
    const tracks = boxes.map((b, n) => {
      let k = -1, best = 1;
      free.forEach((t, i) => { const v = Math.abs(wrap(t.bearing - b.bearing)) / 0.16 + Math.abs(Math.log(t.dist / b.dist)) / 1.4; if (v < best) { best = v; k = i; } });
      const t = k >= 0 ? free.splice(k, 1)[0] : { ev: Object.fromEntries(ids.map((id) => [id, 0])) };
      const s = ids.map((id) => {
        const q = this.ids.indexOf(id) * 3;
        return (this.use.geometry ? Math.max(-10, this.#likelihood(p, q, b.bearing, b.dist)) : 0) + (this.use.mutual ? this.#mutual(p, q, b, now) : 0) + (b.color ? this.k.colorWeight * (b.color[id] ?? 0) : 0) + (b.prior ? this.k.prior * Math.log(Math.max(0.01, b.prior[id] ?? 0)) : 0);
      });
      const top = Math.max(...s);
      ids.forEach((id, i) => { t.ev[id] = (t.ev[id] ?? 0) * this.k.memory + Math.max(-8, s[i] - top) * this.k.gain; });
      return Object.assign(t, { bearing: b.bearing, dist: b.dist, time: now });
    });
    me.tracks = tracks.concat(free);
    // 確かな組から順に割り当てる
    const left = new Set(ids), todo = new Set(boxes.keys());
    while (todo.size && left.size) {
      let pick = null;
      for (const i of todo) {
        const r = [...left].map((id) => [tracks[i].ev[id], id]).sort((a, b) => b[0] - a[0]);
        const margin = r.length > 1 ? r[0][0] - r[1][0] : 9;
        if (!pick || margin > pick.margin) pick = { i, id: r[0][1], margin };
      }
      todo.delete(pick.i); left.delete(pick.id);
      const b = boxes[pick.i], t = tracks[pick.i]; b.who = t.who = pick.id; b.margin = t.margin = pick.margin; { const all = ids.map((id) => tracks[pick.i].ev[id]), top = Math.max(...all); b.sure = Math.exp(t.ev[pick.id] - top) / all.reduce((a, v) => a + Math.exp(v - top), 0); } b.track = t;
      if (this.use.geometry && pick.margin > this.k.confident) {
        const q = this.ids.indexOf(pick.id) * 3;
        this.#update(p, q, b.bearing, b.dist);
      }
    }
    for (const i of todo) { boxes[i].who = null; boxes[i].margin = 0; }
    Object.assign(me, { boxes, heading, time: now });
    return boxes;
  }
}

/** 検出枠から方向(正面からのずれ)と距離を見積もる。スマホの標準カメラの画角を仮定。 */
const FOCAL = 1.34; // 画面短辺を1としたときの焦点距離
export function sight(box, zoom) {
  const f = FOCAL * zoom, whole = box.y > 0.02 && box.y + box.h < 0.98;
  const dist = whole ? (seenHeight(box) * f) / box.h : (0.7 * f) / box.w; // 体が切れているときは、スマホを構えた幅で
  return { offset: Math.atan((box.x + box.w / 2 - 0.5) / f), dist: Math.min(25, Math.max(0.5, dist)) };
}

/** 端末の姿勢(度)から、背面カメラが向いている方位(時計回りラジアン)を求める。縦持ちでも横持ちでも同じ式。 */
export function cameraYaw(alpha, beta, gamma) {
  const [a, b, g] = [alpha, beta, gamma].map((d) => (d * Math.PI) / 180);
  const x = -(Math.cos(a) * Math.sin(g) + Math.sin(a) * Math.sin(b) * Math.cos(g));
  const y = -(Math.sin(a) * Math.sin(g) - Math.cos(a) * Math.sin(b) * Math.cos(g));
  return Math.atan2(x, y);
}
