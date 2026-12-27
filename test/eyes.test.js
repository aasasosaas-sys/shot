import test from 'node:test';
import assert from 'node:assert/strict';
import { Eyes } from '../js/eyes.js';

const say = (seen, extra = {}) => ({ t: 'eye', ...extra, s: seen.map(([b, d]) => [b, d, null, null]) });
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
/** カメラ(場所x,y、向きh)から見た、全員の向きと距離。 */
const view = (cam, people) => people.map((p) => [wrap(Math.atan2(p.x - cam.x, p.y - cam.y) - cam.h), Math.hypot(p.x - cam.x, p.y - cam.y)]).filter(([b]) => Math.abs(b) < 0.58);
test('整列したときの並び順で、全員の場所が決まる', () => {
  const e = new Eyes(); e.add('p3', 'a');
  for (let i = 0; i < 6; i++) e.hear('p3', say([[-0.25, 5.1], [0, 5], [0.25, 5.1]]), 1000 + i * 150);
  const r = e.line(['p0', 'p1', 'p2']); assert.equal(r.cam.id, 'p3'); assert.deepEqual(r.people.map((p) => p.id), ['p0', 'p1', 'p2']); assert.ok(r.people[0].x < r.people[2].x);
  assert.deepEqual(e.crowd.ids, ['p0', 'p1', 'p2']); assert.equal(e.line(['p0', 'p1']), null); // 人数が合わない
});
test('歩き回る人を2台で追い、2台目の場所は自分で見つける。次のラウンドも覚えている', () => {
  const cams = { c0: { x: 0, y: 9, h: Math.PI }, c1: { x: 9, y: 0, h: -Math.PI / 2 } }, e = new Eyes(); e.add('c0', 'a'); e.add('c1', 'b');
  const people = [0, 1, 2].map((i) => ({ x: i - 1, y: 3, g: i * 2 })); let now = 1000;
  const look = () => { now += 200; for (const c of ['c0', 'c1']) e.hear(c, say(view(cams[c], people), { half: 0.58, age: 100 }), now); };
  for (let i = 0; i < 10; i++) look();
  assert.ok(e.line(['p0', 'p1', 'p2']));
  for (let k = 0; k < 150; k++) { people.forEach((p, i) => { const a = k * 0.05 + p.g; p.x += ((i - 1) * 2.2 + Math.sin(a) * 1.3 - p.x) * 0.15; p.y += (Math.cos(a) * 2.5 - p.y) * 0.15; }); look(); }
  assert.ok(e.crowd.cams.has('c1'));
  const who = e.crowd.who(), gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y), at = ['p0', 'p1', 'p2'].map((id) => who.get(id));
  for (const [i, j] of [[0, 1], [1, 2], [0, 2]]) assert.ok(Math.abs(gap(at[i], at[j]) - gap(people[i], people[j])) < 0.8); // 並び方が実際と合う
  e.reset(); assert.equal(e.crowd, null); [-1, 0, 1].forEach((x, i) => Object.assign(people[i], { x, y: 3 })); for (let i = 0; i < 10; i++) look();
  assert.ok(e.line(['p0', 'p1', 'p2'])); assert.ok(e.crowd.cams.has('c1')); // 覚えていた場所にすぐ置かれる
  e.leave('p1'); assert.deepEqual(e.crowd.ids, ['p0', 'p2']); assert.equal(e.crowd.W[0].length, 2);
});
test('壊れた報告は無視する', () => {
  const e = new Eyes(); e.add('p3', 'a'); e.hear('p3', { s: 'x' }, 0); e.hear('zz', say([[0, 5]]), 0); assert.equal(e.count, 0);
  e.hear('p3', { s: [null, [NaN, 5], [0, -1], [0, 999], ['a', 5], [0.1, 5]] }, 0); assert.equal(e.count, 1);
});
