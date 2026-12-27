import test from 'node:test';
import assert from 'node:assert/strict';
import { choose, shrink, wantsCloser, CLOSER } from '../js/boxes.js';
import { Follower, SIZE } from '../js/follow.js';
import { FaceMemory, blend, cleanFaces, facePlace, pickFaces, whose } from '../js/face.js';
import { Locator } from '../js/locate.js';
import { rng } from './sim/balance.js';

const box = (x, y, w, h, score) => ({ x, y, w, h, score });
test('直前まで見えていた人は、確かさが下がっても見失わない', () => {
  const weak = box(0.4, 0.3, 0.15, 0.2, 0.2); assert.deepEqual(choose([weak]), []);
  assert.deepEqual(choose([weak], [box(0.42, 0.31, 0.16, 0.3, 0.6)]), [weak]); assert.deepEqual(choose([weak], [box(0.8, 0.3, 0.15, 0.3, 0.6)]), []); // 別の場所の影は拾わない
});
test('同じ人への二重の枠を除き、重なって立つ2人は残す', () => {
  const whole = box(0.4, 0.4, 0.2, 0.4, 0.8); assert.deepEqual(choose([box(0.42, 0.4, 0.12, 0.1, 0.4), whole]), [whole]);
  assert.equal(choose([whole, box(0.5, 0.45, 0.18, 0.38, 0.7)]).length, 2);
});
test('照準のまわりを拡大して調べた枠を、元の位置に戻す', () => {
  const [b] = shrink([box(0.4, 0.3, 0.2, 0.4, 0.6), box(0.5, 0.8, 0.2, 0.2, 0.9)]); assert.ok(Math.abs(b.x + b.w / 2 - 0.5) < 1e-9 && Math.abs(b.h - 0.4 * CLOSER) < 1e-9);
  assert.equal(shrink([box(0.5, 0.8, 0.2, 0.2, 0.9)]).length, 0); // 縁で切れた人は大きさが分からない
  assert.ok(wantsCloser([]) && wantsCloser([box(0.9, 0.1, 0.1, 0.3, 0.9)]) && !wantsCloser([box(0.4, 0.3, 0.2, 0.5, 0.7)]));
});
test('映像の模様を追って、検出が遅れて届いても枠が体につく', () => {
  const random = rng(4), back = new Uint8Array(SIZE * SIZE).map(() => 90 + random() * 40), man = new Uint8Array(30 * 60).map((_, i) => (Math.floor(i / 30 / 7) % 2 ? 40 : 200) + ((i % 30) > 15 ? 30 : 0));
  const shot = (x, y, hidden) => { const img = back.slice(); if (!hidden) for (let j = 0; j < 60; j++) for (let i = 0; i < 30; i++) img[(y + j) * SIZE + x + i] = man[j * 30 + i]; return img; };
  const f = new Follower(); for (let k = 0; k <= 6; k++) f.push(shot(50 + k * 2, 40 + k), k * 33);
  const look = f.cut(box(50 / SIZE, 40 / SIZE, 30 / SIZE, 60 / SIZE), 0), r = f.find(look, 0, 0, 0.1); assert.ok(r.ok && Math.abs(r.dx * SIZE - 12) < 1.1 && Math.abs(r.dy * SIZE - 6) < 1.1, JSON.stringify(r));
  f.push(shot(0, 0, true), 231); assert.ok(!f.find(look, r.dx, r.dy, 0.06).ok); // 隠れたら追わない
  assert.equal(f.cut(box(0.3, 0.3, 0.02, 0.02), 0), null); assert.equal(f.cut(box(0.3, 0.3, 0.2, 0.4), 9999), null);
});

const face = (seed, wobble = 0, w = 1) => { const a = rng(seed), b = rng(w + 100); return Array.from({ length: 128 }, () => (a() - 0.5) * 0.2 + (b() - 0.5) * wobble); };
const people = ['b', 'c', 'd'].map((id, i) => ({ id, faces: [face(i + 1), face(i + 1, 0.02, 2)] }));
test('顔から本人を決め、迷うときは決めない', () => {
  assert.equal(whose(face(2, 0.05, 9), people), 'c'); assert.equal(whose(face(1), []), undefined);
  assert.equal(whose(face(1).map((x, i) => (x + face(2)[i]) / 2), people), undefined); // 2人の中間
  const far = face(77).map((x) => x * 2); assert.equal(whose(far, people), null); assert.equal(whose(far, [...people, { id: 'e', faces: [] }]), undefined); // 未登録の人がいれば、部外者とは決めない
});
test('登録では違う顔が混ざったら除き、壊れた値は受け取らない', () => {
  const mix = [face(1), face(1, 0.03, 1), face(9), face(1, 0.05, 2), face(1, 0.05, 3)], got = pickFaces(mix); assert.equal(got.length, 3); assert.ok(!got.includes(mix[2])); assert.equal(pickFaces([face(1), face(2), face(3)]), null);
  assert.deepEqual(cleanFaces([[1, 2], 'x', face(1).map(() => NaN)]), []); assert.equal(cleanFaces(Array(9).fill(face(1))).length, 3); assert.deepEqual(cleanFaces(null), []);
});
test('読んだ顔は同じ方向の人に結びつき、すれ違いや時間切れで忘れる', () => {
  const m = new FaceMemory(), at = (...b) => b.map((bearing) => ({ bearing, dist: 4 })); m.add('c', 0.1, 4, 0);
  assert.deepEqual(m.match(at(-0.4, 0.13), 100).map((x) => x?.id), [undefined, 'c']); assert.deepEqual(m.match(at(0.12, 0.17), 200), [undefined, undefined]);
  assert.equal(m.match(at(0.15), 300)[0].id, 'c'); assert.equal(m.match(at(0.15), 2700)[0], undefined);
});
test('同じ服で位置もあいまいな2人を、顔で見分ける', () => {
  const run = (k) => { const l = new Locator(); l.reset(['a', 'b', 'c']); l.place('b', { x: -0.3, y: 4, b: Math.PI }); l.place('c', { x: 0.3, y: 4, b: Math.PI }); let s; for (let i = 0; i < 6; i++) { s = [{ bearing: -0.06, dist: 4, color: blend(undefined, k ? { id: 'c', k } : undefined, ['b', 'c']) }]; l.observe('a', s, 0, i * 100); } return s[0].who; };
  assert.equal(run(0), 'b'); assert.equal(run(0.6), 'c'); assert.equal(blend(undefined, undefined, ['b']), undefined);
});
test('遠すぎて小さい顔は読まない', () => {
  const b = box(0.4, 0.3, 0.2, 0.5); assert.equal(facePlace(b, 20, 1920, 1080, 1.34), null); const p = facePlace(b, 4, 1920, 1080, 1.34); assert.ok(p.x === 960 && p.y > 0.3 * 1080 && p.side < 200);
});
