import test from 'node:test';
import assert from 'node:assert/strict';
import { Sync, cleanSync, FOCAL } from '../js/sync.js';
import { multiply, rotation, apply } from '../js/flow.js';
import { rng } from './sim/balance.js';

const W = 128, H = 72, D = Math.PI / 180, P = 1024, Q = 512;
const random = rng(4), tex = (() => { // 向きごとに決まった模様(経度±90度、緯度±45度)
  const layer = (nx, ny) => { const g = Float32Array.from({ length: (nx + 1) * (ny + 1) }, () => random()); return (u, v) => { const x = u * nx, y = v * ny, i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j, k = j * (nx + 1) + i; return (g[k] * (1 - a) + g[k + 1] * a) * (1 - b) + (g[k + nx + 1] * (1 - a) + g[k + nx + 2] * a) * b; }; }, A = layer(24, 12), B = layer(70, 35);
  return Float32Array.from({ length: P * Q }, (_, i) => { const u = (i % P) / P, v = Math.floor(i / P) / Q; return 30 + 110 * A(u, v) + 80 * (B(u, v) > 0.5 ? 1 : 0); });
})();
const pose = (yaw, pitch) => multiply(rotation([0, -yaw * D, 0]), rotation([pitch * D, 0, 0]));
function shot(m, focal) {
  const out = new Float32Array(W * H), f = focal * H;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const [a, b, c] = apply(m, [(x - 63.5) / f, (35.5 - y) / f, -1]), px = Math.round((Math.atan2(a, -c) / Math.PI + 0.5) * P), py = Math.round((0.5 - Math.atan2(b, Math.hypot(a, c)) / (Math.PI / 2)) * Q);
    out[y * W + x] = (tex[py * P + px] ?? 0) + (random() - 0.5) * 8;
  }
  return out;
}
/** 実際の遅れと画角を決めて、振っている映像とセンサーの値を流す。 */
function run(lag, focal, move, seconds = 14, jitter = 0) {
  const s = new Sync(), log = [], at = (t) => pose(...move(t / 1000)); let frames = 0;
  for (let t = 0; t < seconds * 1000 && !s.done; t += 33.3) { if (t > 300) { s.push(shot(at(t - lag), focal), W, H, t + (random() - 0.5) * 2 * jitter, (q) => (q > t ? null : at(q))); frames++; } }
  return { s, frames, log };
}
const swing = (t) => [18 * Math.sin(t * 2.6) + 6 * Math.sin(t * 5.3), 5 * Math.sin(t * 3.1)];
test('映像の遅れと画角を、振っている間に測れる', () => {
  for (const [lag, focal] of [[30, 1.34], [85, 1.5], [140, 1.2]]) {
    const { s, frames } = run(lag, focal, swing); if (process.env.SHOW) console.log(lag, focal, s, frames); assert.ok(s.done, `${lag}ms 測り終わる`); assert.ok(frames < 400, frames);
    assert.ok(Math.abs(s.lag - lag) < 8, `遅れ ${lag} → ${s.lag.toFixed(1)}`); assert.ok(Math.abs(s.focal / focal - 1) < 0.04, `画角 ${focal} → ${s.focal.toFixed(3)}`);
  }
});
test('コマの時刻が揺れても測れる', () => { const { s } = run(90, 1.5, swing, 14, 14); assert.ok(s.done); assert.ok(Math.abs(s.lag - 90) < 6, s.lag); assert.ok(Math.abs(s.focal / 1.5 - 1) < 0.04, s.focal); });
test('止まっている間や、一定の速さで回している間は、決めつけない', () => {
  assert.equal(run(90, 1.5, () => [0, 0], 4).s.measured, false); const r = run(90, 1.5, (t) => [t * 8 - 20, 0], 5).s; assert.equal(r.measured, false); assert.equal(r.focal, FOCAL);
});
test('壊れた保存値は使わない', () => { assert.equal(cleanSync({ lag: 'x', focal: 1.3 }), null); assert.equal(cleanSync({ lag: 900, focal: 1.3 }), null); assert.deepEqual(cleanSync({ lag: 80, focal: 1.4, z: 1 }), { lag: 80, focal: 1.4 }); });
