import test from 'node:test';
import assert from 'node:assert/strict';
import { Eyes } from '../js/eyes.js';

const say = (seen, rig = false) => ({ t: 'eye', rig, s: seen.map(([b, d]) => [b, d, null, null]) });
test('横に並べたカメラの報告を1つの広角カメラにまとめる', () => {
  const e = new Eyes(); for (const id of ['p3', 'p4', 'p5']) e.add(id, id);
  e.hear('p3', say([[-0.5, 6], [0.3, 5]], true), 1000);
  const r = e.hear('p4', say([[0.32, 5.1], [0.9, 7]], true), 1200);
  e.hear('p5', say([[0, 4]]), 1200);
  assert.equal(r.id, 'rig'); assert.equal(r.seen.length, 3); assert.deepEqual(e.ids, ['rig', 'p5']);
  // 止まった端末の古い報告は混ぜない
  assert.equal(e.hear('p4', say([[0.9, 7]], true), 2500).seen.length, 1);
});
test('だれかのスマホに横づけした端末は、固定カメラに数えない', () => {
  const e = new Eyes(); e.add('p3', 'a'); e.get('p3').link = 'p0'; assert.deepEqual(e.ids, []);
});
test('整列したときの並び順で、全員の場所が決まる', () => {
  const e = new Eyes(); e.add('p3', 'a');
  for (let i = 0; i < 6; i++) e.hear('p3', say([[-0.25, 5.1], [0, 5], [0.25, 5.1]]), 1000 + i * 150);
  const r = e.line(['p0', 'p1', 'p2']); assert.equal(r.cam.id, 'p3'); assert.deepEqual(r.people.map((p) => p.id), ['p0', 'p1', 'p2']); assert.ok(r.people[0].x < r.people[2].x);
  assert.equal(e.line(['p0', 'p1']), null); // 人数が合わない
});
test('壊れた報告は無視する', () => {
  const e = new Eyes(); e.add('p3', 'a');
  assert.equal(e.hear('p3', { s: 'x' }, 0), null); assert.equal(e.hear('zz', say([[0, 5]]), 0), null);
  assert.equal(e.hear('p3', { s: [null, [NaN, 5], [0, -1], [0, 999], ['a', 5], [0.1, 5]] }, 0).seen.length, 1);
});
