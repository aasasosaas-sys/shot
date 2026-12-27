import test from 'node:test';
import assert from 'node:assert/strict';
import { findTarget, inBlast, addRecoil, easeRecoil, WEAPONS, damageFor, sidesAlive, startBlocker, normalizeCode, codeFromQr, makeCode, drawLoot, applyDamage, headshot, headShare } from '../js/rules.js';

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
test('反動で照準が上がり、時間で戻る', () => {
  const at = { x: 0, y: 0 }; for (let i = 0; i < 6; i++) addRecoil(at, 'rifle', () => 0.5); assert.ok(at.y > 0.05);
  const b = [box(0.4, 0.47, 0.2, 0.5)]; assert.equal(findTarget(b, 0, 1, [0.5, 0.5 - at.y]), null); assert.ok(findTarget(b, 0, 1));
  easeRecoil(at, 2); assert.deepEqual(at, { x: 0, y: 0 }); assert.ok(Object.values(WEAPONS).every((w) => w.recoil.length === 2));
});
test('爆風は近くの人にも届くが、離れた人や奥の人には届かない', () => {
  const direct = box(0.4, 0.2, 0.2, 0.6), beside = box(0.65, 0.2, 0.2, 0.6), far = box(0.95, 0.2, 0.05, 0.6), behind = box(0.62, 0.4, 0.06, 0.2);
  assert.deepEqual(inBlast([direct, beside, far, behind], 1.6, direct), [beside]); assert.deepEqual(inBlast([beside], 0.5), []);
  assert.equal(damageFor('rifle', 'blast', 1), 0); assert.ok(damageFor('rocket', 'blast', 1) < damageFor('rocket', 'body', 1));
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
  assert.equal(codeFromQr('https://example.com/shot/?debug=1#room=ABC234'), 'ABC234'); assert.equal(codeFromQr('abc234'), 'ABC234');
  for (const t of ['https://example.com/', 'WIFI:S:home;;', 'https://example.com/#room=x', '', null]) assert.equal(codeFromQr(t), null);
});
test('宝箱の中身は役に立つものだけ', () => {
  for (let r = 0; r < 1; r += 0.01) {
    assert.notEqual(drawLoot(() => r, { hp: 100, armor: 0 }), 'medkit');
    assert.notEqual(drawLoot(() => r, { hp: 50, armor: 50 }), 'armor');
  }
  assert.equal(drawLoot(() => 0.999, { hp: 50, armor: 0 }), 'legend');
  const got = new Set(Array.from({ length: 300 }, (_, i) => drawLoot(() => i / 300, { hp: 50, armor: 0 }, ['smg'], ['vamp', 'radar', 'boost', 'rapid'])));
  assert.deepEqual([...got].sort(), ['boost', 'legend', 'rapid', 'vamp', 'weapon:smg']); // レーダーは使える部屋でだけ出る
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

test('物陰から頭だけ出している人は、頭に当たる', () => {
  // 実際の対戦で、机の箱から頭と腕だけが出ていたときの枠
  const peek = { x: 0.39, y: 0.3, w: 0.19, h: 0.16, score: 0.4 }, cx = 0.485;
  assert.equal(findTarget([peek], 0, 1, [cx, 0.36]).zone, 'head'); assert.equal(findTarget([peek], 0, 1, [cx, 0.285]).zone, 'head'); // 髪は枠から少し出る
  assert.equal(findTarget([peek], 0, 1, [cx, 0.44]).zone, 'body'); assert.equal(findTarget([peek], 0, 1, [cx, 0.2]), null);
  assert.equal(headShare({ w: 0.2, h: 0.6 }), 0.16); // 立っている人は今までどおり
});
test('頭は一撃。アーマーは一度だけ防いで壊れる', () => { assert.deepEqual(headshot(100, 0), { hp: 0, armor: 0 }); assert.deepEqual(headshot(100, 30), { hp: 100, armor: 0 }); });
