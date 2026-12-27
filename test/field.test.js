import test from 'node:test';
import assert from 'node:assert/strict';
import { lineup, register, stitch, mergeBoxes } from '../js/field.js';
import { wrap } from '../js/locate.js';
import { accuracy, METHODS } from './sim/compare.js';
import { rng } from './sim/balance.js';

test('整列した人の並びから、カメラと全員の位置を決める', () => {
  const ids = ['a', 'b', 'c'], xs = [-1, 0, 1]; // 自分から見て左から a, b, c。カメラは正面6mにいて、こちらを見ている
  const frame = xs.map((x) => [Math.atan2(-x, 6), Math.hypot(x, 6)]), r = lineup(ids, [frame, frame, [...frame].reverse(), frame.slice(1)]);
  for (const [i, p] of r.people.entries()) { assert.equal(p.id, ids[i]); assert.ok(Math.abs(p.x - xs[i]) < 0.15 && Math.abs(p.y) < 0.15, JSON.stringify(p)); assert.ok(Math.abs(wrap(p.b + Math.atan2(-xs[i], 6))) < 0.05); }
  assert.ok(Math.abs(r.cam.y - 6) < 0.2); assert.deepEqual(r.people.map((p) => p.order), [2, 1, 0]);
  assert.equal(lineup(ids, [frame.slice(1), frame.slice(1), frame.slice(1)]), null);
});
test('整列に映らなかったカメラの場所を、人の動きから見つける', () => {
  const R = rng(5), cam = { x: 7, y: -2, b: 1.1 }, people = [[0, 0], [2, 3], [-3, 1]], samples = [];
  for (let k = 0; k < 40; k++) {
    for (const p of people) { p[0] += (R() - 0.5) * 1.6; p[1] += (R() - 0.5) * 1.6; }
    samples.push({ people: people.map((p) => [...p]), seen: people.slice(0, 2 + (k % 2)).map(([x, y]) => [wrap(Math.atan2(x - cam.x, y - cam.y) + cam.b + (R() - 0.5) * 0.04), Math.hypot(x - cam.x, y - cam.y) * (1 + (R() - 0.5) * 0.15)]) });
  }
  const m = register(samples, R);
  assert.ok(m && Math.hypot(m.x - cam.x, m.y - cam.y) < 0.8 && Math.abs(wrap(m.b - cam.b)) < 0.08, JSON.stringify(m));
  assert.equal(register(samples.slice(0, 3), R), null);
});
test('監視カメラ2台で、撃った相手の判定が上がる', () => {
  const m = METHODS['位置の逆算+視線'], o = { n: 8, size: 20, seconds: 40 }, alone = accuracy(m, o, 5, 2100), two = accuracy(m, { ...o, cams: 2 }, 5, 2100);
  assert.ok(two > alone + 0.05, `${alone.toFixed(3)} → ${two.toFixed(3)}`);
});
test('横に並べたスマホを1つの広角カメラにまとめ、両方に映る人は1人と数える', () => {
  const s = stitch([[{ b: -0.6, d: 6 }, { b: 0.02, d: 8 }], [{ b: 0.05, d: 8.8, color: { a: 1 } }, { b: 0.7, d: 5 }], [{ b: 0.71, d: 5 }]]);
  assert.equal(s.length, 3); assert.deepEqual(s.map((x) => x.by.length), [1, 2, 2]); assert.ok(Math.abs(s[1].d - 8.4) < 0.01 && s[1].color);
  assert.equal(stitch([[{ b: 0, d: 5 }, { b: 0.03, d: 5 }]]).length, 2); // 同じ端末に映った2人はまとめない
});
test('映像を分けて調べたときの、つなぎ目の重複を消す', () => {
  const whole = { x: 0.4, y: 0.2, w: 0.1, h: 0.5, score: 0.6 }, half = { x: 0.4, y: 0.2, w: 0.05, h: 0.5, score: 0.9, cut: true }, other = { x: 0.6, y: 0.2, w: 0.1, h: 0.5, score: 0.7 };
  assert.deepEqual(mergeBoxes([half, whole, other]), [other, whole]);
});
