// 複数の監視カメラの情報を合わせて、全員を同じ地図の上で追い続ける。部屋主の端末で動かす。画面に依存しない計算だけを置く。
//
// 1. 追跡: 各カメラが見た「向きと距離」を地図の点に直し、人ごとの位置と速さ(カルマンフィルタ)に合わせる。
//    カメラ1台では奥行きの誤差が大きいが、別の角度のカメラが加わると、互いの弱い向きを補い合う。
// 2. だれか: 追っている点それぞれが誰かを確率で持つ。すれ違うと混ざり、本人のスマホの見え方と合うほうへ寄っていく。
import { wrap } from './locate.js';
import { align } from './field.js';

export const CROWD = {
  accel: 3.2,            // 歩き方の変わりやすさ(m/s²)
  range: [0.11, 0.12],   // カメラの奥行きの誤差(距離に対する割合, 足す分m)
  side: [0.03, 0.1],     // カメラの横方向の誤差
  gate: 16,              // これより合わない点は、別の人(参加者以外を含む)とみなす
  lost: 1.6,             // 見えるはずなのに見えないとき、1秒ごとに広げる不確かさ(m²)
  mix: 1.2, near: 0.55, pass: 0.7,  // すれ違いで取り違える速さ(毎秒)と、近いとみなす距離(m)
  gain: 0.7, color: 2.5, floor: 1e-4,
  hit: 1.6, miss: 0.8, stray: 1.2, // スマホの見え方の採点
  bias: 0.03, refine: 0.25,
  pace: 0.05, paceSd: 0.5, paceTime: 1800, // 歩く速さと、スマホが数えた歩数の一致
};

/** 合計が最小になる組み合わせ(ハンガリー法)。cost[行][列]、行 ≦ 列。戻り値は、行ごとの列。 */
export function assign(cost) {
  const n = cost.length, m = cost[0]?.length ?? 0, u = Array(n + 1).fill(0), v = Array(m + 1).fill(0), p = Array(m + 1).fill(0), way = Array(m + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    p[0] = i; let j0 = 0; const min = Array(m + 1).fill(Infinity), used = Array(m + 1).fill(false);
    do {
      used[j0] = true; const i0 = p[j0]; let delta = Infinity, j1 = 0;
      for (let j = 1; j <= m; j++) if (!used[j]) { const c = cost[i0 - 1][j - 1] - u[i0] - v[j]; if (c < min[j]) { min[j] = c; way[j] = j0; } if (min[j] < delta) { delta = min[j]; j1 = j; } }
      for (let j = 0; j <= m; j++) if (used[j]) { u[p[j]] += delta; v[j] -= delta; } else min[j] -= delta;
      j0 = j1;
    } while (p[j0]);
    do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0);
  }
  const out = Array(n).fill(-1); for (let j = 1; j <= m; j++) if (p[j]) out[p[j] - 1] = j - 1; return out;
}

export class Crowd {
  /** people: [{ id, x, y, b, sd }]。bは向きセンサーのずれ、sdは位置の不確かさ(m)。sure: だれがどこかが確かか(整列した直後)。 */
  constructor(people, sure = true, tuning = {}) {
    this.k = { ...CROWD, ...tuning }; this.ids = people.map((p) => p.id); const n = people.length;
    // 位置と速さは x と y が同じ構造なので、共分散は [pxx, pxy, pyy] を位置・位置速度・速度の3組持つ
    this.tracks = people.map((p) => ({ x: p.x, y: p.y, vx: 0, vy: 0, pace: 0, ax: p.x, ay: p.y, moved: 0, P: [p.sd ** 2, 0, p.sd ** 2], C: [0, 0, 0], V: [0.5, 0, 0.5], seen: -Infinity }));
    this.W = people.map((_, i) => people.map((_, j) => (sure ? (i === j ? 0.97 : 0.03 / Math.max(1, n - 1)) : Math.exp(-0.5 * ((people[i].x - people[j].x) ** 2 + (people[i].y - people[j].y) ** 2) / (people[i].sd ** 2 + 0.3)))));
    this.bias = Object.fromEntries(people.map((p) => [p.id, p.b])); this.cams = new Map(); this.at = null; this.steps = new Map(); this.#even();
  }
  /** カメラを置く。位置と向きは locate.js と同じ表し方。 */
  place(id, { x, y, b }) { this.cams.set(id, { x, y, b, wide: 0, far: 1, pairs: [], fitAt: 0 }); }

  #step(now) {
    const dt = Math.min(1, Math.max(0, (now - (this.at ?? now)) / 1000)); if (this.at === null || now > this.at) this.at = now;
    if (!dt) return;
    const q = this.k.accel ** 2;
    for (const t of this.tracks) {
      const damp = Math.exp(-dt * 0.35); const slow = 1 - Math.exp(-dt / 2); t.ax += (t.x - t.ax) * slow; t.ay += (t.y - t.ay) * slow; t.moved = Math.hypot(t.x - t.ax, t.y - t.ay); t.pace += (Math.hypot(t.vx, t.vy) - t.pace) * (1 - Math.exp((-dt * 1000) / this.k.paceTime)); t.x += t.vx * dt; t.y += t.vy * dt; t.vx *= damp; t.vy *= damp;
      for (const i of [0, 1, 2]) { t.P[i] += 2 * dt * t.C[i] + dt * dt * t.V[i]; t.C[i] = (t.C[i] + dt * t.V[i]) * damp; t.V[i] *= damp * damp; }
      for (const i of [0, 2]) { t.P[i] += q * dt ** 3 / 3; t.C[i] += q * dt * dt / 2; t.V[i] = Math.min(6, t.V[i] + q * dt); t.P[i] = Math.min(t.P[i], 60); }
    }
    // すれ違う2人は、入れ替わったかもしれない。並んで立っているだけなら、入れ替わらない
    for (let i = 0; i < this.tracks.length; i++) for (let j = 0; j < i; j++) {
      const a = this.tracks[i], b = this.tracks[j], s = this.k.near ** 2 + (a.P[0] + a.P[2] + b.P[0] + b.P[2]) / 4, go = Math.min(1, 0.01 + Math.max(0, Math.max(a.moved, b.moved) - 0.45) / this.k.pass), m = Math.min(0.5, this.k.mix * go * dt * Math.exp(-0.5 * ((a.x - b.x) ** 2 + (a.y - b.y) ** 2) / s));
      if (m > 0.002) for (let c = 0; c < this.ids.length; c++) { const u = this.W[i][c], w = this.W[j][c]; this.W[i][c] = u + (w - u) * m; this.W[j][c] = w + (u - w) * m; }
    }
  }
  /** 1人は1か所にしかいないので、行も列も合計1にそろえる。 */
  #even() {
    const W = this.W; for (const r of W) for (let c = 0; c < r.length; c++) r[c] = Math.max(this.k.floor, r[c]);
    for (let k = 0; k < 6; k++) { for (let c = 0; c < W.length; c++) { let s = 0; for (const r of W) s += r[c]; for (const r of W) r[c] /= s; } for (const r of W) { const s = r.reduce((a, b) => a + b, 0); for (let c = 0; c < r.length; c++) r[c] /= s; } }
  }

  /** カメラから見えた人 [{ b, d, color? }] で、全員の位置を直す。戻り値は、見えた人ごとの追跡番号(-1は参加者以外)。 */
  see(id, seen, now, half = 0.55) {
    const cam = this.cams.get(id); if (!cam || !this.tracks.length) return seen.map(() => -1);
    this.#step(now);
    // カメラごとの画角の違いと、距離の癖を直してから使う
    const k = this.k, local = seen.map((s) => ({ b: s.b * (1 + cam.wide), d: s.d * cam.far })), obs = local.map((s) => {
      const a = s.b - cam.b, S = Math.sin(a), C = Math.cos(a), r = (s.d * k.range[0] + k.range[1]) ** 2, t = (s.d * k.side[0] + k.side[1]) ** 2;
      return { x: cam.x + S * s.d, y: cam.y + C * s.d, R: [r * S * S + t * C * C, (r - t) * S * C, r * C * C + t * S * S] };
    });
    const fit = (o, t) => { const a = t.P[0] + o.R[0], b = t.P[1] + o.R[1], c = t.P[2] + o.R[2], det = a * c - b * b, x = o.x - t.x, y = o.y - t.y; return { a, b, c, det, x, y, m: (x * x * c - 2 * x * y * b + y * y * a) / det }; };
    // 列は 人数分 + 「だれでもない」。費用は合わなさ
    const cost = obs.map((o, i) => [...this.tracks.map((t) => { const f = fit(o, t); return f.m > k.gate ? 1e3 : f.m + Math.log(f.det); }), ...obs.map((_, j) => (i === j ? k.gate * 0.8 : 1e4))]);
    const to = obs.length ? assign(cost).map((j, i) => (j < this.tracks.length && cost[i][j] < 1e3 ? j : -1)) : [];
    to.forEach((j, i) => {
      if (j < 0) return;
      const t = this.tracks[j], { a, b, c, det, x, y } = fit(obs[i], t), I = [c / det, -b / det, a / det];
      const mul = (M) => [M[0] * I[0] + M[1] * I[1], M[0] * I[1] + M[1] * I[2], M[1] * I[0] + M[2] * I[1], M[1] * I[1] + M[2] * I[2]], K = mul(t.P), L = mul(t.C);
      t.x += K[0] * x + K[1] * y; t.y += K[2] * x + K[3] * y; t.vx += L[0] * x + L[1] * y; t.vy += L[2] * x + L[3] * y;
      const less = (A, M, B) => [A[0] - M[0] * B[0] - M[1] * B[1], A[1] - (M[0] * B[1] + M[1] * B[2] + M[2] * B[0] + M[3] * B[1]) / 2, A[2] - M[2] * B[1] - M[3] * B[2]];
      const P = t.P, C = t.C; t.P = less(P, K, P); t.C = less(C, K, C); t.V = less(t.V, L, C); t.seen = now;
      // 服の色が登録されていれば、だれかの手がかりにする
      const color = seen[i].color; if (color && this.ids.every((id) => Number.isFinite(color[id]))) { const top = Math.max(...this.ids.map((id) => color[id])); this.ids.forEach((id, q) => { this.W[j][q] *= Math.exp(Math.max(-3, k.color * (color[id] - top))); }); }
      if (this.cams.size > 1 && t.P[0] + t.P[2] < 0.5) cam.pairs.push([seen[i].b, seen[i].d, t.x, t.y]);
    });
    this.#refine(cam, now);
    // 見えるはずなのに見えない人は、そこにいないかもしれない
    const dt = Math.min(0.5, (now - (cam.at ?? now)) / 1000), polar = this.tracks.map((t) => [wrap(Math.atan2(t.x - cam.x, t.y - cam.y) + cam.b), Math.hypot(t.x - cam.x, t.y - cam.y)]); cam.at = now;
    this.tracks.forEach((t, j) => {
      const [b, d] = polar[j]; if (to.includes(j) || Math.abs(b) > half * 0.9 || d > 18 || now - t.seen < 400) return;
      if (polar.some(([c, e], i) => i !== j && e < d && Math.abs(wrap(c - b)) < 0.5 / e)) return; // 手前の人に隠れている
      t.P[0] += k.lost * dt; t.P[2] += k.lost * dt;
    });
    this.#even();
    return to;
  }

  /** ほかのカメラと合わせて決まった位置を手本に、カメラ自身の場所、向き、画角、距離の癖を直していく。 */
  #refine(cam, now) {
    if (cam.pairs.length > 160) cam.pairs.splice(0, cam.pairs.length - 160);
    if (cam.pairs.length < 50 || now - cam.fitAt < 1500) return;
    cam.fitAt = now; const k = this.k.refine, n = cam.pairs.length;
    const m = align(cam.pairs.map(([b, d, x, y]) => { const a = b * (1 + cam.wide), r = d * cam.far; return [[Math.sin(a) * r, Math.cos(a) * r], [x, y], 1 / (0.3 + r * 0.1)]; }));
    if (Math.hypot(m.x - cam.x, m.y - cam.y) > 3) return;
    cam.x += (m.x - cam.x) * k; cam.y += (m.y - cam.y) * k; cam.b = wrap(cam.b + wrap(m.b - cam.b) * k);
    let sb = 0, se = 0, bb = 0, be = 0, far = 0;
    for (const [b, d, x, y] of cam.pairs) { const e = wrap(Math.atan2(x - cam.x, y - cam.y) + cam.b - b * (1 + cam.wide)); sb += b / n; se += e / n; bb += b * b / n; be += b * e / n; far += Math.log(Math.hypot(x - cam.x, y - cam.y) / (d * cam.far)) / n; }
    const spread = bb - sb * sb; if (spread > 0.02) cam.wide = Math.max(-0.2, Math.min(0.2, cam.wide + ((be - sb * se) / spread) * k));
    cam.far = Math.max(0.75, Math.min(1.3, cam.far * Math.exp(far * k)));
  }

  /**
   * だれのスマホかはわかっているので、「この点が本人なら、スマホにはこう映るはず」と、実際の見え方を比べる。
   * seen: [{ b, d }] 向き(ずれを含む)と距離、heading: スマホが向いている方向。
   */
  phone(id, heading, seen, now, walked = 0) {
    const me = this.ids.indexOf(id), k = this.k; if (me < 0 || !Number.isFinite(heading)) return;
    this.#step(now);
    const step = this.steps.get(id) ?? { pace: 0, at: now, since: now }, keep = Math.exp(-(now - step.at) / k.paceTime); step.pace = step.pace * keep + (walked * 1000) / k.paceTime; step.at = now; if (walked > 0) step.on = true; this.steps.set(id, step);
    const paced = step.on && now - step.since > 3000 ? k.pace : 0;
    const bias = this.bias[id], score = this.tracks.map((from, i) => {
      const rest = this.tracks.filter((_, j) => j !== i).map((t) => { const x = t.x - from.x, y = t.y - from.y, d = Math.max(0.5, Math.hypot(x, y)); return { a: Math.atan2(x, y) + bias, d, s: Math.sqrt((t.P[0] + t.P[2] + from.P[0] + from.P[2]) / 2) }; });
      let sum = 0;
      for (const c of seen) { let best = -k.stray; for (const r of rest) best = Math.max(best, k.hit - 0.5 * (wrap(r.a - c.b) / (0.07 + (0.2 + r.s) / r.d)) ** 2 - 0.5 * (Math.log(r.d / c.d) / (0.3 + r.s / r.d)) ** 2); sum += best; }
      for (const r of rest) { const w = 0.1 + (0.3 + r.s) / r.d; if (r.d > 1.2 && r.d < 15 && w < 0.3 && Math.abs(wrap(r.a - heading)) < 0.3 - w && !seen.some((c) => Math.abs(wrap(r.a - c.b)) < w * 2)) sum -= k.miss; }
      return sum * k.gain - 0.5 * paced * Math.min(9, ((from.pace - step.pace) / k.paceSd) ** 2);
    });
    const top = Math.max(...score); score.forEach((s, i) => { this.W[i][me] *= Math.exp(Math.max(-3, s - top)); }); this.#even();
    // 本人の場所が確かなら、向きセンサーのずれも少しずつ直す
    const at = this.who().get(id); if (!at || at.sure < 0.8) return;
    for (const c of seen) { let best = null; for (const t of this.tracks) { if (t === at.track) continue; const d = Math.hypot(t.x - at.track.x, t.y - at.track.y), e = wrap(c.b - bias - Math.atan2(t.x - at.track.x, t.y - at.track.y)); if (d > 1.5 && Math.abs(e) < 0.25 && Math.abs(Math.log(d / c.d)) < 0.5 && (!best || Math.abs(e) < Math.abs(best))) best = e; } if (best !== null) this.bias[id] = wrap(this.bias[id] + best * k.bias); }
  }

  /** idの人のスマホに映った、向きb、距離dの人が、それぞれ誰である確率か。 */
  guess(id, b, d) {
    const me = this.ids.indexOf(id), bias = this.bias[id], out = this.ids.map(() => 0); let none = 0;
    this.tracks.forEach((from, i) => {
      const own = this.W[i][me]; if (own < 0.02) return;
      const like = this.tracks.map((t, j) => { if (j === i) return 0; const x = t.x - from.x, y = t.y - from.y, r = Math.max(0.5, Math.hypot(x, y)), s = Math.sqrt((t.P[0] + t.P[2] + from.P[0] + from.P[2]) / 2); return Math.exp(-0.5 * (wrap(Math.atan2(x, y) + bias - b) / (0.05 + (0.2 + s) / r)) ** 2 - 0.5 * (Math.log(r / d) / (0.25 + s / r)) ** 2); });
      like.forEach((l, j) => { for (let c = 0; c < out.length; c++) if (c !== me) out[c] += own * l * this.W[j][c]; }); none += own * 0.02;
    });
    const sum = out.reduce((a, v) => a + v, none); return { p: Object.fromEntries(this.ids.map((v, c) => [v, out[c] / sum])), none: none / sum };
  }
  /** カメラから見えた人が誰か。{ id, sure }。追っている人の誰とも合わなければnull。 */
  named(cam, b, d) {
    const c = this.cams.get(cam); if (!c) return null;
    const a = b * (1 + c.wide) - c.b, r = d * c.far, x = c.x + Math.sin(a) * r, y = c.y + Math.cos(a) * r; let best = null, gap = 0.9 + r * 0.12;
    for (const [id, w] of this.who()) { const e = Math.hypot(w.x - x, w.y - y); if (e < gap) { gap = e; best = { id, sure: w.sure }; } }
    return best;
  }
  /** 全員の端末に配る形。 */
  pack() {
    const r = (v, k) => Math.round(v * k) / k;
    return { ids: this.ids, tr: this.tracks.map((t) => [r(t.x, 100), r(t.y, 100), r(t.vx, 100), r(t.vy, 100), r(Math.sqrt((t.P[0] + t.P[2]) / 2), 100)]), W: this.W.map((l) => l.map((v) => r(v, 1000))), bias: this.ids.map((id) => r(this.bias[id], 1000)), cams: [...this.cams].map(([id, c]) => [id, r(c.x, 100), r(c.y, 100), r(c.b, 1000), r(c.wide, 1000), r(c.far, 1000)]) };
  }
  /** 配られたものを読む。壊れていればnull。 */
  static open(m, now) {
    const n = m?.ids?.length, nums = (l, k) => Array.isArray(l) && l.length === k && l.every(Number.isFinite);
    if (!Array.isArray(m?.ids) || !n || n > 16 || !Array.isArray(m.tr) || m.tr.length !== n || !m.tr.every((t) => nums(t, 5)) || !Array.isArray(m.W) || m.W.length !== n || !m.W.every((l) => nums(l, n)) || !nums(m.bias, n)) return null;
    const c = new Crowd(m.ids.map((id, i) => ({ id: String(id), x: m.tr[i][0], y: m.tr[i][1], b: m.bias[i], sd: m.tr[i][4] })));
    c.W = m.W.map((l) => l.map((v) => Math.max(1e-4, v))); m.tr.forEach((t, i) => { c.tracks[i].vx = t[2]; c.tracks[i].vy = t[3]; }); c.at = now;
    for (const p of Array.isArray(m.cams) ? m.cams.slice(0, 8) : []) if (Array.isArray(p) && nums(p.slice(1), 5)) { c.place(String(p[0]), { x: p[1], y: p[2], b: p[3] }); Object.assign(c.cams.get(String(p[0])), { wide: p[4], far: p[5] }); }
    return c;
  }
  /** 配られてから経った時間の分だけ、動きの続きを予想する。 */
  advance(now) { const dt = Math.min(0.4, Math.max(0, (now - this.at) / 1000)); this.at = Math.max(this.at, now); for (const t of this.tracks) { t.x += t.vx * dt; t.y += t.vy * dt; } }
  /** 途中で抜けた人を外す。 */
  leave(id) {
    const c = this.ids.indexOf(id); if (c < 0) return;
    const track = this.who().get(id).track, i = this.tracks.indexOf(track);
    this.ids = this.ids.filter((x) => x !== id); this.tracks.splice(i, 1); this.W.splice(i, 1); for (const r of this.W) r.splice(c, 1); this.#even();
  }
  /** いちばん確からしい組み合わせ。id → { x, y, sd, sure, track }。 */
  who() {
    const to = assign(this.W.map((r) => r.map((w) => -Math.log(w)))), out = new Map();
    to.forEach((c, i) => { const t = this.tracks[i]; out.set(this.ids[c], { x: t.x, y: t.y, sd: Math.sqrt((t.P[0] + t.P[2]) / 2), sure: this.W[i][c], track: t }); });
    return out;
  }
}
