import test from 'node:test';
import assert from 'node:assert/strict';
import { findTarget, damageFor, sidesAlive, startBlocker, normalizeCode, makeCode, drawLoot, applyDamage } from '../js/rules.js';

const box = (x, y, w, h, score = 0.9) => ({ x, y, w, h, score });

test('照準が体に重なれば命中、外れていれば外れ', () => {
  assert.equal(findTarget([box(0.4, 0.2, 0.2, 0.7)], 0, 1).zone, 'body');
  assert.equal(findTarget([box(0.6, 0.2, 0.2, 0.7)], 0, 1), null);
  assert.equal(findTarget([], 0, 1), null);
});
test('箱の上端付近は頭、上端が画面外なら体あつかい', () => {
  assert.equal(findTarget([box(0.4, 0.45, 0.2, 0.5)], 0, 1).zone, 'head');
  assert.equal(findTarget([box(0, 0, 1, 1)], 0, 1).zone, 'body');
});
test('ショットガンは判定が広いぶん遠いと弱い', () => {
  const near = [box(0.52, 0.2, 0.3, 0.7)];
  assert.ok(findTarget(near, 0.15, 1));
  assert.equal(findTarget(near, -0.1, 1), null);
  assert.ok(damageFor('shotgun', 'body', 0.9) > damageFor('shotgun', 'body', 0.2));
});
test('不正な武器やサイズで壊れない', () => {
  assert.equal(damageFor('constructor', 'body', 1), 0);
  assert.equal(damageFor(undefined, 'body', 1), 0);
  assert.ok(Number.isFinite(damageFor('shotgun', 'body', NaN)));
});
const player = (id, team, over = {}) => ({ id, team, alive: true, ready: true, sigs: [{}], ...over });
test('残っている陣営を数える', () => {
  const ps = [player('a', 'red'), player('b', 'red'), player('c', 'blue', { alive: false })];
  assert.deepEqual(sidesAlive(ps, 'ffa'), ['a', 'b']);
  assert.deepEqual(sidesAlive(ps, 'team'), ['red']);
  assert.deepEqual(sidesAlive(ps.map((p) => ({ ...p, alive: false })), 'ffa'), []);
});
test('開始条件: 位置センサーのない人がいる3人以上の部屋だけ、服の登録が必須', () => {
  const bare = { sigs: [] };
  assert.equal(startBlocker([player('a', 'red', bare), player('b', 'blue', bare)], 'ffa'), null);
  assert.match(startBlocker([player('a', 'red'), player('b', 'blue'), player('c', 'red', bare)], 'ffa'), /服/);
  const s = { ...bare, sensor: true };
  assert.equal(startBlocker([player('a', 'red', s), player('b', 'blue', s), player('c', 'red', s)], 'ffa'), null);
  assert.match(startBlocker([player('a', 'red'), player('b', 'red')], 'team'), /チーム/);
  assert.match(startBlocker([player('a', 'red')], 'ffa'), /待って/);
});
test('部屋コード', () => {
  assert.equal(normalizeCode(' abc-234 '), 'ABC234');
  assert.equal(normalizeCode('ABC23'), null);
  assert.ok(normalizeCode(makeCode()));
});
test('宝箱の中身は役に立つものだけ', () => {
  for (let r = 0; r < 1; r += 0.01) {
    assert.notEqual(drawLoot(() => r, { hp: 100, armor: 0 }), 'medkit');
    assert.notEqual(drawLoot(() => r, { hp: 50, armor: 50 }), 'armor');
  }
  assert.equal(drawLoot(() => 0.999, { hp: 50, armor: 0 }), 'legend');
});
test('アーマーが先に減る。強化弾は1.25倍', () => {
  assert.deepEqual(applyDamage(100, 50, 65), { hp: 85, armor: 0 });
  assert.deepEqual(applyDamage(10, 0, 65), { hp: 0, armor: 0 });
  assert.equal(damageFor('sniper', 'head', 1, true), 125);
});
test('限定武器は選んだものだけが出て、所持中は重ねて出ない', () => {
  const full = { hp: 100, armor: 0 };
  const got = new Set(Array.from({ length: 200 }, (_, i) => drawLoot(() => i / 200, full, ['lmg', 'railgun'])));
  assert.ok(got.has('weapon:lmg') && got.has('weapon:railgun') && !got.has('weapon:smg'));
  for (let r = 0; r < 1; r += 0.01) assert.ok(!drawLoot(() => r, { ...full, special: 'lmg' }, ['lmg']).startsWith('weapon'));
});
