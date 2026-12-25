// カメラ映像だけから、スマホがどう振られたかを逆算する。
// 映像の中の目立つ点を次のコマで探し、全体のずれをいちばんよく説明する回転を求める。
const LEVELS = 3, R = 4, SIDE = R * 2 + 1, AREA = SIDE * SIDE, MAX_KEYS = 70;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
// 回転は行ごとの3×3
export const I3 = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
export const apply = (m, v) => [dot(m[0], v), dot(m[1], v), dot(m[2], v)];
export const transpose = (m) => [0, 1, 2].map((i) => [m[0][i], m[1][i], m[2][i]]);
export const multiply = (a, b) => { const t = transpose(b); return a.map((r) => t.map((c) => dot(r, c))); };
/** 回転ベクトル(軸×角度)から回転を作る。 */
export function rotation(w) {
  const a = Math.hypot(...w); if (a < 1e-9) return I3;
  const [x, y, z] = w.map((v) => v / a), c = Math.cos(a), s = Math.sin(a), k = 1 - c;
  return [[c + x * x * k, x * y * k - z * s, x * z * k + y * s], [y * x * k + z * s, c + y * y * k, y * z * k - x * s], [z * x * k - y * s, z * y * k + x * s, c + z * z * k]];
}
/** 回転を回転ベクトルに戻す。 */
export function vectorOf(m) {
  const v = [m[2][1] - m[1][2], m[0][2] - m[2][0], m[1][0] - m[0][1]], s = Math.hypot(...v) / 2, a = Math.atan2(s, (m[0][0] + m[1][1] + m[2][2] - 1) / 2);
  return s < 1e-9 ? [0, 0, 0] : v.map((x) => (x / (2 * s)) * a);
}
/** 誤差のたまった回転を整える。 */
export const tidy = (m) => { const x = unit(m[0]), z = unit(cross(x, m[1])); return [x, cross(z, x), z]; };
function solve3(a, g) {
  const c = [cross(a[1], a[2]), cross(a[2], a[0]), cross(a[0], a[1])], d = dot(a[0], c[0]);
  return Math.abs(d) < 1e-12 ? null : [0, 1, 2].map((i) => (c[0][i] * g[0] + c[1][i] * g[1] + c[2][i] * g[2]) / d);
}

/** 半分ずつ縮めた画像の組。 */
export function pyramid(img, w, h) {
  const out = [{ img, w, h }];
  for (let l = 1; l < LEVELS; l++) {
    const p = out[l - 1], W = p.w >> 1, H = p.h >> 1, o = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * 2 * p.w + x * 2; o[y * W + x] = (p.img[i] + p.img[i + 1] + p.img[i + p.w] + p.img[i + p.w + 1]) / 4; }
    out.push({ img: o, w: W, h: H });
  }
  return out;
}
/** 縦にも横にも特徴のある点を、画面全体から偏りなく選ぶ。 */
export function corners({ img, w, h }) {
  const nx = w >= h ? 9 : 5, ny = w >= h ? 5 : 9, pad = R + 2, out = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    let best = 0, at = null;
    const x0 = pad + ((w - pad * 2) * i) / nx, x1 = pad + ((w - pad * 2) * (i + 1)) / nx, y0 = pad + ((h - pad * 2) * j) / ny, y1 = pad + ((h - pad * 2) * (j + 1)) / ny;
    for (let y = Math.ceil(y0); y < y1; y += 2) for (let x = Math.ceil(x0); x < x1; x += 2) {
      let a = 0, b = 0, c = 0;
      for (let v = -3; v <= 3; v += 1) for (let u = -3; u <= 3; u += 1) { const k = (y + v) * w + x + u, gx = img[k + 1] - img[k - 1], gy = img[k + w] - img[k - w]; a += gx * gx; b += gx * gy; c += gy * gy; }
      const low = (a + c) / 2 - Math.sqrt(((a - c) / 2) ** 2 + b * b);
      if (low > best) { best = low; at = [x, y]; }
    }
    if (best > 900) out.push(at);
  }
  return out;
}
const T = new Float32Array(AREA), GX = new Float32Array(AREA), GY = new Float32Array(AREA), J = new Float32Array(AREA);
function sample({ img, w }, x, y, out) {
  const xi = Math.floor(x), yi = Math.floor(y), a = x - xi, b = y - yi, k0 = (1 - a) * (1 - b), k1 = a * (1 - b), k2 = (1 - a) * b, k3 = a * b; let n = 0, sum = 0;
  for (let v = -R; v <= R; v++) { let k = (yi + v) * w + xi - R; for (let u = 0; u < SIDE; u++, k++) { const s = img[k] * k0 + img[k + 1] * k1 + img[k + w] * k2 + img[k + w + 1] * k3; out[n++] = s; sum += s; } }
  return sum / AREA;
}
const inside = (p, x, y) => x > R + 1 && y > R + 1 && x < p.w - R - 3 && y < p.h - R - 3;
/** 1点を、縮めた画像から順に追う。見失ったらnull。 */
function follow(from, to, [px, py], guess) {
  let [gx, gy] = guess;
  for (let l = LEVELS - 1; l >= 0; l--) {
    const s = 1 / (1 << l), a = from[l], b = to[l], x = (px + 0.5) * s - 0.5, y = (py + 0.5) * s - 0.5; let dx = gx * s, dy = gy * s;
    if (!inside(a, x, y) || !inside(b, x + dx, y + dy)) { if (l) continue; return null; }
    const mt = sample(a, x, y, T); sample(a, x + 1, y, GX); sample(a, x - 1, y, J); for (let i = 0; i < AREA; i++) GX[i] = (GX[i] - J[i]) / 2; sample(a, x, y + 1, GY); sample(a, x, y - 1, J);
    let h0 = 0, h1 = 0, h2 = 0; for (let i = 0; i < AREA; i++) { GY[i] = (GY[i] - J[i]) / 2; h0 += GX[i] * GX[i]; h1 += GX[i] * GY[i]; h2 += GY[i] * GY[i]; }
    const det = h0 * h2 - h1 * h1; if (det < 1) { if (l) continue; return null; }
    let error = 0, contrast = 0; for (let i = 0; i < AREA; i++) contrast += Math.abs(T[i] - mt);
    for (let it = 0; it < 7; it++) {
      if (!inside(b, x + dx, y + dy)) { if (l) break; return null; }
      const mj = sample(b, x + dx, y + dy, J); let ex = 0, ey = 0; error = 0;
      for (let i = 0; i < AREA; i++) { const e = J[i] - mj - (T[i] - mt); ex += e * GX[i]; ey += e * GY[i]; error += Math.abs(e); }
      const sx = (h2 * ex - h1 * ey) / det, sy = (h0 * ey - h1 * ex) / det; dx -= sx; dy -= sy;
      if (sx * sx + sy * sy < 0.0004) break;
    }
    if (l === 0 && (error / AREA > 14 || error > contrast * 0.55)) return null; // 後ろの条件は、映像のざらつきを景色と間違えないため
    gx = dx / s; gy = dy / s;
  }
  return [px + gx, py + gy];
}

/** 2枚の画像の間の回転。前のコマで方向bに見えたものは、次のコマで turn·b に見える。 */
export function turnBetween(from, points, to, focal, guess) {
  const { w, h } = to[0], cx = (w - 1) / 2, cy = (h - 1) / 2, ray = ([x, y]) => unit([(x - cx) / focal, (cy - y) / focal, -1]), pairs = [];
  for (const p of points) {
    const b = ray(p), g = apply(guess, b); if (g[2] > -0.2) continue;
    const at = [cx - (g[0] / g[2]) * focal, cy + (g[1] / g[2]) * focal], q = follow(from, to, p, [at[0] - p[0], at[1] - p[1]]);
    if (q) pairs.push([b, ray(q)]);
  }
  if (pairs.length < 7) return null;
  let m = guess;
  for (const limit of [0.1, 0.05, 0.025, 0.012, 0.008, 0.008]) { // 動いている人など、全体と合わない点の重みを下げていく
    const a = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], g = [0, 0, 0];
    for (const [b, c] of pairs) {
      const d = apply(m, b), r = [c[0] - d[0], c[1] - d[1], c[2] - d[2]], k = 1 / (1 + dot(r, r) / (limit * limit)) ** 2, t = cross(d, r);
      for (let i = 0; i < 3; i++) { g[i] += k * t[i]; for (let j = 0; j < 3; j++) a[i][j] += k * ((i === j ? 1 : 0) - d[i] * d[j]); }
    }
    const step = solve3(a, g); if (!step) return null; m = multiply(rotation(step), m);
  }
  const good = pairs.filter(([b, c]) => { const d = apply(m, b); return Math.hypot(c[0] - d[0], c[1] - d[1], c[2] - d[2]) < 0.02; }).length;
  return good >= 7 && good / pairs.length > 0.45 ? tidy(m) : null;
}

export class CameraTurn {
  /** カメラの向き。列は画面の右・上・手前。 */
  pose = I3; lost = 0; #last = null; #speed = I3; #keys = []; #count = 0;
  reset(pose = I3) { this.pose = pose; this.#last = null; this.#speed = I3; this.#keys = []; this.lost = 0; }
  /** img: 明るさ(0〜255)、focal: この画像での焦点距離(画素)。向きが分かったらtrue。 */
  push(img, w, h, focal) {
    const pyr = pyramid(img, w, h), points = corners(pyr[0]), last = this.#last; this.#last = { pyr, points };
    if (!last || last.pyr[0].w !== w) { this.#keep(pyr, points); return true; }
    const turn = turnBetween(last.pyr, last.points, pyr, focal, this.#speed) ?? turnBetween(last.pyr, last.points, pyr, focal, I3);
    if (turn) { this.pose = tidy(multiply(this.pose, transpose(turn))); this.#speed = turn; this.lost = 0; }
    else { this.lost++; this.#speed = I3; }
    // 前に見た景色に戻ったら、覚えておいた向きと照らし合わせて、たまったずれを直す
    if (++this.#count % 5 === 0 || this.lost) {
      const near = this.#nearest(), limit = this.lost ? 0.5 : 0.3;
      // 古い景色ほどずれが少ないので、先に覚えたものから照らし合わせる
      search: for (const { key } of this.#keys.map((k) => ({ key: k, angle: this.#angle(k) })).filter((k) => k.angle < limit).slice(0, 2)) for (const guess of [multiply(transpose(this.pose), key.pose), I3]) {
        const seen = turnBetween(key.pyr, key.points, pyr, focal, guess); if (!seen) continue;
        const real = multiply(key.pose, transpose(seen)), off = vectorOf(multiply(real, transpose(this.pose))), size = Math.hypot(...off); if (size > 0.6) continue;
        this.pose = tidy(multiply(rotation(off.map((v) => v * (this.lost || size > 0.05 ? 1 : 0.3))), this.pose)); // 大きくずれていたら、一度で戻す
        this.lost = 0; break search;
      }
      if (!this.lost && points.length > 14 && (!near || near.angle > 0.2)) this.#keep(pyr, points);
    }
    return this.lost === 0;
  }
  #angle(key) { return Math.acos(Math.min(1, this.pose.reduce((s, r, i) => s + r[2] * key.pose[i][2], 0))); }
  #nearest() { let best = null; for (const key of this.#keys) { const angle = this.#angle(key); if (!best || angle < best.angle) best = { key, angle }; } return best; }
  #keep(pyr, points) { this.#keys.push({ pyr, points, pose: this.pose }); if (this.#keys.length > MAX_KEYS) this.#keys.splice(1, 1); }
}
