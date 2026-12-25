// 端末の向きと横移動を推定し、カメラの目の位置と視線を求める。
import { CameraTurn, transpose } from './flow.js';
const D = Math.PI / 180;
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/** 端末の姿勢(度)と画面の回転から、画面の右・上・手前の向きを求める。x=東, y=上, z=南。 */
export function screenAxes(alpha, beta, gamma, turn = 0) {
  const [a, b, g, t] = [alpha, beta, gamma, turn].map((d) => d * D), [ca, sa, cb, sb, cg, sg, ct, st] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b), Math.cos(g), Math.sin(g), Math.cos(t), Math.sin(t)];
  const col = (x, y, z) => { const e = [ // Rz(a)Rx(b)Ry(g)
    (ca * cg - sa * sb * sg) * x - sa * cb * y + (ca * sg + sa * sb * cg) * z,
    (sa * cg + ca * sb * sg) * x + ca * cb * y + (sa * sg - ca * sb * cg) * z,
    -cb * sg * x + sb * y + cb * cg * z]; return [e[0], e[2], -e[1]]; };
  return { right: col(ct, -st, 0), up: col(st, ct, 0), back: col(0, 0, 1) };
}
export const headingOf = (back) => Math.atan2(-back[0], back[2]); // 正面(-z)から時計回り
const spin = ([x, y, z], a) => [Math.cos(a) * x + Math.sin(a) * z, y, -Math.sin(a) * x + Math.cos(a) * z];

const COLS = 128, BANDS = 3, REACH = 14, DEPTH = 2.6; // DEPTH: 背景までの距離の想定(m)
/**
 * カメラ映像の横ずれから、自分の横移動を見積もる。向きを変えたことによるずれは、センサーの値で差し引く。
 * 基準の画像と比べるので、止まっていればずれは増えない。
 */
export class SideStep {
  x = 0; #ref = null; #from = 0; #yaw = 0;
  reset() { this.x = 0; this.#ref = null; this.#from = 0; }
  /** bands: 横COLS個の明るさをBANDS段。focal: その画像での焦点距離。yaw: 時計回りの向き。 */
  push(bands, yaw, focal) {
    if (!this.#ref) { this.#ref = bands; this.#yaw = yaw; this.#from = this.x; return this.x; }
    const turned = wrap(yaw - this.#yaw), expect = -turned * focal, found = [];
    for (let i = 0; i < BANDS; i++) { const s = shiftOf(this.#ref[i], bands[i], expect); if (s !== null) found.push(s); }
    found.sort((a, b) => a - b);
    const shift = found.length >= 2 ? (found[(found.length - 1) >> 1] + found[found.length >> 1]) / 2 : null;
    // 大きく向きを変えている間は誤差が大きいので、横移動とはみなさない
    if (shift !== null && Math.abs(turned) < 0.12) this.x = Math.max(-1.6, Math.min(1.6, this.#from - ((shift - expect) / focal) * DEPTH));
    if (shift === null || Math.abs(shift) > 7 || Math.abs(turned) >= 0.12) { this.#ref = bands; this.#yaw = yaw; this.#from = this.x; }
    return this.x;
  }
}
/** aからbへの横ずれ(画素)。見分けのつかない模様ならnull。 */
function shiftOf(a, b, around) {
  const mean = (v) => v.reduce((s, x) => s + x, 0) / v.length, ma = mean(a), mb = mean(b);
  let detail = 0; for (let i = 1; i < COLS; i++) detail += Math.abs(a[i] - a[i - 1]);
  if (detail / COLS < 0.7) return null;
  const c = Math.round(Math.max(-30, Math.min(30, around))), cost = [];
  for (let s = c - REACH; s <= c + REACH; s++) {
    let sum = 0, n = 0;
    for (let i = Math.max(0, -s); i < Math.min(COLS, COLS - s); i++) { sum += Math.abs(a[i] - ma - (b[i + s] - mb)); n++; }
    cost.push(sum / n);
  }
  let k = 0; cost.forEach((v, i) => { if (v < cost[k]) k = i; });
  if (k === 0 || k === cost.length - 1 || cost[k] > (cost.reduce((x, y) => x + y, 0) / cost.length) * 0.75) return null;
  const [l, m, r] = [cost[k - 1], cost[k], cost[k + 1]], fine = (l - r) / (2 * (l - 2 * m + r) || 1);
  return c - REACH + k + Math.max(-0.5, Math.min(0.5, fine));
}

const SOURCES = ['deviceorientation', 'deviceorientationabsolute'];
export class Pose {
  right = [1, 0, 0]; up = [0, 1, 0]; back = [0, 0, 1]; x = 0;
  side = new SideStep(); #raw = null; #zero = 0; #hand = { yaw: 0, pitch: 0 }; #fresh = true; #seen = 0;
  /** センサーの代わりに、カメラ映像から向きを逆算しているか。 */
  camera = false; turn = new CameraTurn(); #frame = -1;
  #relative = false;
  #listen = (e) => {
    if (typeof e.alpha !== 'number' || typeof e.beta !== 'number' || typeof e.gamma !== 'number') return;
    // 方位磁石を使う値は揺れやすいので、ふつうの値が届かない端末でだけ使う
    if (e.type === 'deviceorientation') this.#relative = true; else if (this.#relative) return;
    const first = !this.#raw;
    this.#raw = screenAxes(e.alpha, e.beta, e.gamma, screen.orientation?.angle ?? window.orientation ?? 0);
    if (first && this.camera) { this.camera = false; this.#zero = headingOf(this.#raw.back) - this.yaw; } // 遅れて届いたら、向きを保ったままセンサーに切り替える
  };
  start() { this.stop(); this.#raw = null; this.#relative = this.camera = false; this.turn.reset(); this.#hand = { yaw: 0, pitch: 0 }; this.#zero = 0; this.x = 0; this.side.reset(); this.#fresh = true; for (const t of SOURCES) addEventListener(t, this.#listen); }
  stop() { for (const t of SOURCES) removeEventListener(t, this.#listen); }
  /** センサーの値が届くまで待つ。届かなければfalse。 */
  async ready(ms = 2000) { const end = performance.now() + ms; while (!this.sensed && performance.now() < end) await new Promise((r) => setTimeout(r, 50)); return this.sensed; }
  useCamera() { if (!this.#raw) { this.camera = true; this.turn.reset(); } }
  /** カメラ映像から向きを逆算しているのに、しばらく手がかりがない。 */
  get blind() { return this.camera && this.turn.lost > 8; }
  /** 端末を振って狙えるか。センサーもカメラも使わないパソコンでは、マウスで見回す。 */
  get moves() { return this.sensed || this.camera; }
  /** 向きセンサーが動いているか。 */
  get sensed() { return this.#raw !== null; }
  get forward() { return this.back.map((v) => -v); }
  get yaw() { return headingOf(this.back); }
  /** いま向いている方向と立ち位置を、正面・中央にする。 */
  recenter() { if (this.#raw) this.#zero = headingOf(this.#raw.back); this.#hand = { yaw: 0, pitch: 0 }; this.turn.reset(); this.side.reset(); this.x = 0; this.#fresh = true; }
  drag(dx, dy) { this.#hand.yaw = wrap(this.#hand.yaw - dx); this.#hand.pitch = Math.max(-1.2, Math.min(1.2, this.#hand.pitch + dy)); }
  update(dt) {
    let to;
    if (this.#raw) to = Object.fromEntries(['right', 'up', 'back'].map((k) => [k, spin(this.#raw[k], this.#zero)]));
    else if (this.camera) { const [right, up, back] = transpose(this.turn.pose); to = { right, up, back }; }
    else {
      const { yaw, pitch } = this.#hand, f = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)], right = [Math.cos(yaw), 0, Math.sin(yaw)], back = f.map((v) => -v);
      to = { right, back, up: cross(back, right) };
    }
    const k = this.#fresh || this.camera ? 1 : 1 - Math.exp(-dt * 32); this.#fresh = false; // 細かい震えだけをならす
    const mix = (a, b) => a.map((v, i) => v + (b[i] - v) * k);
    this.back = unit(mix(this.back, to.back)); this.right = unit(cross(mix(this.up, to.up), this.back)); this.up = cross(this.back, this.right);
    this.x += (this.side.x - this.x) * (1 - Math.exp(-dt * 12));
  }
  /** 新しいコマが届いていれば、カメラ映像から向きを逆算する。 */
  see(video) {
    if (!this.camera || !video.videoWidth || video.currentTime === this.#frame) return;
    this.#frame = video.currentTime;
    const { videoWidth: vw, videoHeight: vh } = video, k = 128 / Math.max(vw, vh), w = Math.round((vw * k) / 4) * 4, h = Math.round((vh * k) / 4) * 4;
    if (this.eyes?.canvas.width !== w || this.eyes.canvas.height !== h) this.eyes = Object.assign(document.createElement('canvas'), { width: w, height: h }).getContext('2d', { willReadFrequently: true });
    this.eyes.drawImage(video, 0, 0, w, h);
    const d = this.eyes.getImageData(0, 0, w, h).data, img = new Float32Array(w * h);
    for (let i = 0; i < img.length; i++) img[i] = d[i * 4] * 0.3 + d[i * 4 + 1] * 0.6 + d[i * 4 + 2] * 0.1;
    this.turn.push(img, w, h, 1.34 * Math.min(w, h));
  }
  /** カメラ映像から横移動を調べる(1秒に15回まで)。 */
  watch(video, now) {
    if (!this.#raw || !video.videoWidth || now - this.#seen < 66) return;
    this.#seen = now;
    const H = 36; this.ctx ??= Object.assign(document.createElement('canvas'), { width: COLS, height: H }).getContext('2d', { willReadFrequently: true });
    this.ctx.drawImage(video, 0, 0, COLS, H);
    const d = this.ctx.getImageData(0, 0, COLS, H).data, rows = H / BANDS;
    const bands = Array.from({ length: BANDS }, (_, b) => { const v = new Float32Array(COLS); for (let y = b * rows; y < (b + 1) * rows; y++) for (let x = 0; x < COLS; x++) { const i = (y * COLS + x) * 4; v[x] += (d[i] * 0.3 + d[i + 1] * 0.6 + d[i + 2] * 0.1) / rows; } return v; });
    this.side.push(bands, headingOf(this.#raw.back), (1.34 * Math.min(video.videoWidth, video.videoHeight) * COLS) / video.videoWidth);
  }
}
