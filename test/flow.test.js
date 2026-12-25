import test from 'node:test';
import assert from 'node:assert/strict';
import { CameraTurn, I3, apply, multiply, transpose, rotation, vectorOf } from '../js/flow.js';
import { rng } from './sim/balance.js';

const W = 128, H = 72, F = 1.34 * H, D = Math.PI / 180;
const hash = (x, y, z) => { const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return s - Math.floor(s); };
const lerp = (a, b, t) => a + (b - a) * t;
function noise(x, y, z) {
  const [i, j, k] = [x, y, z].map(Math.floor), [u, v, w] = [x - i, y - j, z - k].map((t) => t * t * (3 - 2 * t)), at = (a, b, c) => hash(i + a, j + b, k + c), row = (b, c) => lerp(at(0, b, c), at(1, b, c), u);
  return lerp(lerp(row(0, 0), row(1, 0), v), lerp(row(0, 1), row(1, 1), v), w);
}
/** 部屋の景色の代わり。向きごとに決まった明るさの模様を持つ球の内側。 */
const room = ([x, y, z]) => 30 + 110 * noise(x * 7 + 20, y * 7 + 20, z * 7 + 20) + 80 * (noise(x * 17 + 50, y * 17, z * 17) > 0.5 ? 1 : 0);
function shot(pose, random, { grain = 5, person = null, F2 = F, blank = false } = {}) {
  const out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const inPerson = person !== null && Math.abs(x - person) < 17 && y > 14;
    const v = blank ? 120 : inPerson ? 40 + 160 * noise((x - person) * 0.2 + 90, y * 0.2, 3) : room(apply(pose, (() => { const v = [(x - (W - 1) / 2) / F2, ((H - 1) / 2 - y) / F2, -1], l = Math.hypot(...v); return v.map((q) => q / l); })()));
    out[y * W + x] = v + (random() - 0.5) * grain * 2;
  }
  return out;
}
const pose = (yaw, pitch, roll = 0) => multiply(multiply(rotation([0, -yaw * D, 0]), rotation([pitch * D, 0, 0])), rotation([0, 0, roll * D]));
const gap = (a, b) => Math.hypot(...vectorOf(multiply(a, transpose(b)))) / D;
function run(path, n, opt = () => ({})) {
  const random = rng(5), t = new CameraTurn(); let worst = 0, off = 0; t.reset(path(0));
  for (let i = 0; i <= n; i++) { t.push(shot(path(i), random, opt(i)), W, H, F); off = gap(t.pose, path(i)); worst = Math.max(worst, off); }
  return { t, off, worst };
}

test('回転の計算が元に戻る', () => {
  const w = [0.3, -0.2, 0.5]; vectorOf(rotation(w)).forEach((v, i) => assert.ok(Math.abs(v - w[i]) < 1e-9)); assert.ok(gap(multiply(rotation(w), transpose(rotation(w))), I3) < 1e-6);
});
test('ゆっくり振っても速く振っても、映像だけで向きが分かる', () => {
  for (const [name, step, n, limit] of [['ゆっくり', 1, 40, 0.8], ['ふつう 毎秒90度', 3, 30, 1.5], ['速い 毎秒210度', 7, 12, 3]]) { const r = run((i) => pose(i * step, 0), n); assert.ok(r.worst < limit, `${name}: 最大${r.worst.toFixed(2)}度`); }
});
test('上下と傾きを混ぜて動かしても合う', () => {
  const r = run((i) => pose(25 * Math.sin(i / 14), 12 * Math.sin(i / 9), 8 * Math.sin(i / 17)), 120); assert.ok(r.worst < 2, `最大${r.worst.toFixed(2)}度`);
});
test('止まっていれば動かず、往復しても、ずれがたまらない', () => {
  const still = run(() => pose(0, 0), 60); assert.ok(still.worst < 0.25, `静止 ${still.worst.toFixed(2)}度`);
  const r = run((i) => pose(35 * Math.sin(i / 12), 0), 450); assert.ok(r.off < 1.5 && r.worst < 2.5, `15秒の往復 最後${r.off.toFixed(2)} 最大${r.worst.toFixed(2)}度`);
});
test('人が横切っても、背景を基準にする', () => {
  const r = run(() => pose(0, 0), 50, (i) => ({ person: i * 2.6 })); assert.ok(r.worst < 1, `最大${r.worst.toFixed(2)}度`);
});
test('何も写らなければ見失ったと知らせ、向きは保ち、戻れば続ける', () => {
  const r = run((i) => pose(i < 20 ? i : 19, 0), 60, (i) => ({ blank: i > 25 && i < 40 })); assert.ok(r.worst < 1.5, r.worst); assert.equal(r.t.lost, 0);
  const b = new CameraTurn(), random = rng(1); b.push(shot(I3, random), W, H, F); assert.equal(b.push(shot(I3, random, { blank: true }), W, H, F), false);
});
test('コマが途切れて向きを誤っても、前に見た景色で直る', () => {
  const at = (i) => pose(22 * Math.sin(i / 11), 0), random = rng(6), t = new CameraTurn(); t.reset(at(0));
  for (let i = 0; i < 80; i++) t.push(shot(at(i), random), W, H, F);
  t.pose = multiply(rotation([0, 10 * D, 0]), t.pose); assert.ok(gap(t.pose, at(79)) > 9);
  for (let i = 80; i < 150; i++) t.push(shot(at(i), random), W, H, F); assert.ok(gap(t.pose, at(149)) < 1.5, gap(t.pose, at(149)));
});
