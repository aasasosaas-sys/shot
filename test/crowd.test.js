import test from 'node:test';
import assert from 'node:assert/strict';
import { Crowd, assign } from '../js/crowd.js';
import { SURE, freshFor, plausible, verdict } from '../js/judge.js';
import { trial, METHODS } from './sim/compare.js';

const people = [{ id: 'a', x: 0, y: 0, b: 0, sd: 0.2 }, { id: 'b', x: 0, y: 6, b: 0, sd: 0.2 }, { id: 'c', x: 5, y: 3, b: 0, sd: 0.2 }];
test('合計がいちばん小さい組み合わせを選ぶ', () => { assert.deepEqual(assign([[1, 2, 9], [1, 5, 9]]), [1, 0]); assert.deepEqual(assign([]), []); });
test('別の角度のカメラを足すと、奥行きの誤差が消える', () => {
  const run = (cams) => { const c = new Crowd([{ id: 'a', x: 0, y: 0, b: 0, sd: 2 }]); c.place('s', { x: 0, y: -8, b: 0 }); c.place('e', { x: 8, y: 0, b: Math.PI / 2 }); for (const id of cams) c.see(id, [{ b: 0, d: 9.2 }], 0); const w = c.who().get('a'); return Math.hypot(w.x, w.y); };
  assert.ok(run(['s']) > 0.9); assert.ok(run(['s', 'e']) < 0.45); // どちらも奥行きを1.2m読み違えている
});
test('配って読み直しても同じ。壊れたものは読まない', () => {
  const c = new Crowd(people); c.place('s', { x: 1, y: -8, b: 0.1 }); const m = JSON.parse(JSON.stringify(c.pack())), o = Crowd.open(m, 0);
  assert.deepEqual(o.ids, c.ids); assert.equal(o.who().get('c').x, 5); assert.equal(o.named('s', 0.1 + Math.atan2(4, 11), Math.hypot(4, 11)).id, 'c');
  for (const bad of [null, {}, { ...m, W: [[1]] }, { ...m, tr: [[0, 0, 0, 0, null]] }, { ...m, ids: 'abc' }]) assert.equal(Crowd.open(bad, 0), null);
});
test('参加者以外の人は撃てない。位置が合う人は撃てる', () => {
  const c = new Crowd(people); assert.equal(verdict(c.guess('a', 0, 6)), 'ok'); assert.ok(c.guess('a', 0, 6).p.b > 0.8);
  assert.equal(verdict(c.guess('a', -1.5, 4)), 'stranger'); assert.equal(verdict({ none: 0, sure: SURE - 0.01 }), 'unsure');
});
test('部屋主は、その方向に明らかに別の人がいる命中を取り消す', () => {
  const c = new Crowd(people); assert.ok(plausible(c, 'a', 'b', 0, 6)); assert.ok(!plausible(c, 'a', 'c', 0, 6)); assert.ok(!plausible(c, 'a', 'b', 2.5, 6)); assert.ok(plausible(null, 'a', 'c', 0, 6)); assert.ok(!plausible(c, 'a', 'c', null, null));
});
test('並んで立っているだけなら、だれがどこにいるかを見失わない', () => {
  const c = new Crowd([0, 1, 2].map((i) => ({ id: `p${i}`, x: i - 1, y: 0, b: 0, sd: 0.5 }))); c.place('s', { x: 0, y: -5, b: 0 });
  for (let k = 0; k < 75; k++) c.see('s', [-1, 0, 1].map((x, i) => ({ b: Math.atan2(x, 5) + (((k * 7 + i * 3) % 5) - 2) * 0.006, d: Math.hypot(x, 5) * (1 + (((k * 3 + i) % 5) - 2) * 0.03) })), k * 200);
  for (const w of c.who().values()) assert.ok(w.sure > 0.7, `${w.sure}`);
});
test('隠れた人の枠は、ふつうの端末では1秒以内に消え、とても遅い端末でも撃てなくはならない', () => { assert.equal(freshFor(100), 400); assert.equal(freshFor(600), 900); assert.ok(freshFor(1000) > 1000); assert.equal(freshFor(5000), 1500); });
test('歩き回る8人でも、カメラを増やすほど正しく見分けられる', () => {
  const rate = (cams) => { let r = 0, t = 0; const shots = { hit: 0, wrong: 0, hold: 0, stranger: 0 }; for (const seed of [1, 2]) { const info = {}, [a, b] = trial({ seed, method: METHODS['位置の逆算+視線'], n: 8, size: 20, seconds: 40, cams, info }); r += a; t += b; for (const k in shots) shots[k] += info.shots[k]; } return { ok: r / t, wrong: shots.wrong / t, stranger: shots.stranger / t }; };
  const none = rate(0), four = rate(4); assert.ok(four.ok > none.ok + 0.1, `${none.ok} → ${four.ok}`); assert.ok(four.wrong < 0.15, `${four.wrong}`); assert.ok(four.stranger < 0.02);
});
