import test from 'node:test';
import assert from 'node:assert/strict';
import { Horde, EYE, REACH, WIND, HEAD_Y, drillCoins } from '../js/drill.js';
import { CONE_FAR, Draw, judgeDraw, judgeScore, seeded, cleanGame, CONE, NO_SENSOR, GIVE_UP, DUEL_AIMS } from '../js/duel.js';
import { startBlocker } from '../js/rules.js';
import { Range, AIMS } from '../js/drill.js';

const run = (h, s, dt = 0.05) => { for (let t = 0; t < s && !h.over; t += dt) h.update(dt); };
const only = (h, x, z, more = {}) => { h.queue = []; h.zombies = [{ id: 1, type: 'walker', to: h.men[0].id, x, z, hp: 60, max: 60, born: -9, rise: 1, walk: 0, dead: 0, hurt: -9, biteAt: 0, bit: -9, speed: 0.42, scale: 1, look: 0, ...more }]; return h.zombies[0]; };
const dirTo = (m, z, y = 1) => { const v = [z.x - m.x, y - EYE, z.z - m.z], l = Math.hypot(...v); return v.map((a) => a / l); };

test('歩く: 敵を向いていれば下がり、背を向けていれば前に進んで、どちらも離れる', () => {
  for (const yaw of [0, Math.PI, 0.6, Math.PI - 0.6]) { const h = new Horde({ random: seeded(1) }); only(h, 0, -2.5); h.step('me', yaw, 0.7); const m = h.me; assert.ok(Math.hypot(m.x, -2.5 - m.z) > 2.9, `${yaw}`); }
  const h = new Horde({ random: seeded(1) }); only(h, 0, -9); h.step('me', 0, 0.7); assert.ok(h.me.z < 0, '近くにいなければ前へ');
});
test('歩く: 襲われる前に離れれば噛まれず、立ち止まると追いつかれる', () => {
  const h = new Horde({ random: seeded(2) }); const z = only(h, 0, -REACH - 0.05); run(h, 0.4); assert.equal(h.hp, 100);
  h.step('me', 0, 0.7); h.step('me', 0, 0.7); run(h, 1); assert.equal(h.hp, 100); assert.ok(z.r > REACH + 0.5); run(h, 6); assert.ok(h.hp < 100);
});
test('歩く: 続けると息が切れ、止まると戻る', () => {
  const h = new Horde({ random: seeded(3) }); only(h, 0, -3); let far = 0; for (let i = 0; i < 40; i++) far += h.step('me', 0, 0.7);
  assert.ok(far > WIND && far < WIND + 7, far); assert.equal(h.me.wind, 0); h.zombies = []; h.queue = ['walker']; h.spawnAt = 99; run(h, 6); assert.ok(h.me.wind > 3.5);
});
test('歩く: 歩き続けるだけでは逃げ切れない', () => {
  const h = new Horde({ random: seeded(4) }); let t = 0; while (!h.over && h.time < 600) { h.update(0.05); if ((t += 0.05) > 0.55) { t = 0; h.step('me', 0, 0.7); } } assert.ok(h.over, `${h.time}`);
});
test('協力: いちばん近い人を狙い、倒れた人は狙わない。全員倒れると終わる', () => {
  const h = new Horde({ ids: ['a', 'b'], random: seeded(5) }); h.stand('b', 6, 0); const z = only(h, 5, -2, { to: 'a' }); h.update(0.05); assert.equal(z.to, 'b');
  h.man('b').hp = 0; h.update(0.05); assert.equal(z.to, 'a'); assert.equal(h.over, false); h.man('a').hp = 1; only(h, h.man('a').x, -1, { to: 'a' }); run(h, 5); assert.ok(h.over); assert.equal(h.drain().at(-1).type, 'end');
});
test('協力: ウェーブを倒しきると、倒れた人が戻る', () => {
  const h = new Horde({ ids: ['a', 'b'], random: seeded(6) }); h.man('b').hp = 0; h.man('a').hp = 50; h.queue = []; h.zombies = []; h.update(0.05);
  assert.equal(h.man('b').hp, 50); assert.equal(h.man('a').hp, 70); assert.deepEqual(h.drain().find((e) => e.type === 'clear').back, ['b']);
});
test('協力: 抜けた人は狙われず、残りの人で続く', () => {
  const h = new Horde({ ids: ['a', 'b'], random: seeded(6) }); only(h, -0.6, -2); h.leave('a'); h.update(0.05); assert.equal(h.zombies[0].to, 'b'); h.leave('b'); h.update(0.05); assert.ok(h.over);
});
test('協力: 部屋主の様子が写り、撃った手応えはその場で、得点は部屋主が決める', () => {
  const host = new Horde({ ids: ['a', 'b'], random: seeded(7) }), guest = new Horde({ ids: ['a', 'b'], self: 'b', mirror: true });
  const share = () => guest.apply(structuredClone(host.pack())); run(host, 3); share(); assert.equal(guest.zombies.length, host.zombies.length); assert.equal(guest.wave, 1);
  for (let i = 0; i < 40; i++) { host.update(0.05); if (i % 2) share(); guest.update(0.05); }
  const z = guest.zombies.find((o) => !o.dead), real = host.zombies.find((o) => o.id === z.id); assert.ok(Math.hypot(z.x - real.x, z.z - real.z) < 0.15); assert.ok(Math.abs(guest.time - host.time) < 0.2);
  const me = guest.me, eye = [me.x, EYE, me.z], fire = () => { const hit = guest.shoot(eye, dirTo(me, z), 'sniper'); if (hit) host.strike('b', hit.id, hit.zone, 'sniper'); return hit; };
  const before = guest.score; const hit = fire(); assert.ok(hit.killed); assert.equal(guest.score, before); assert.ok(z.dead);
  assert.equal(host.man('b').kills, 1); assert.ok(host.score > 0); share(); assert.equal(guest.score, host.score); assert.equal(guest.man('b').kills, 1);
  guest.step('b', 0, 0.7); const at = guest.me.z; share(); assert.equal(guest.me.z, at, '自分の位置は自分の端末のもの');
});
test('協力: 倒した知らせが届く前の古い様子で、生き返らない', () => {
  const host = new Horde({ ids: ['a', 'b'], random: seeded(8) }), guest = new Horde({ ids: ['a', 'b'], self: 'b', mirror: true }); run(host, 3); guest.apply(host.pack());
  const z = guest.zombies[0]; guest.strike('b', z.id, 'head', 'sniper'); assert.ok(z.dead); guest.apply(host.pack()); assert.ok(guest.zombies[0].dead);
});
test('協力: おかしな知らせは無視する', () => {
  const h = new Horde({ ids: ['a', 'b'], random: seeded(9) }); run(h, 2); const z = h.zombies[0].id;
  for (const a of [['x', z, 'head', 'rifle'], ['a', 999, 'head', 'rifle'], ['a', z, 'foot', 'rifle'], ['a', z, 'head', 'constructor']]) assert.equal(h.strike(...a), null);
  h.stand('a', NaN, 0); h.stand('a', 1e9, 0); assert.ok(Math.abs(h.man('a').x) < 1); const g = new Horde({ ids: ['a'], mirror: true }); for (const p of [null, {}, { z: [], m: [] }, { n: 1, z: [3, ['x']], m: [null, 4] }]) g.apply(p); g.update(0.1);
});
test('協力: コインは人数で割り増ししない', () => {
  const one = new Horde(), two = new Horde({ ids: ['a', 'b'] }); one.score = 7000; two.score = 7000 * two.load; assert.equal(drillCoins(one), drillCoins(two));
});

const level = [0, 0, -1], down = [0, -0.95, -0.312], off = (a) => [Math.sin(a), 0, -Math.cos(a)];
const ready = (o) => { const d = new Draw(o); assert.equal(d.fire(0, level), 'home'); d.look(10, down); d.look(400, down); assert.equal(d.state, 'set'); d.steady(2000, 500); return d; };
test('ガンマン: 下げて待ち、合図のあとに構えて撃つ', () => {
  const d = ready(); d.look(2400, down); assert.equal(d.state, 'wait'); d.look(2510, down); assert.equal(d.state, 'draw');
  assert.equal(d.fire(2700, down), 'miss'); assert.equal(d.fire(2800, level), null, '続けては撃てない'); assert.equal(d.fire(3010, off(CONE * 0.9)), 'hit'); assert.equal(d.ms, 500);
  assert.deepEqual(d.drain().map((e) => e.type), ['set', 'signal', 'drew']);
});
test('ガンマン: 合図の前に撃つか構えると反則。下げ直しは反則にしない', () => {
  let d = ready(); assert.equal(d.fire(1500, down), 'foul'); assert.ok(d.foul); d = ready(); d.look(1500, level); assert.ok(d.foul);
  d = ready(); d.look(2510, down); assert.equal(d.fire(2505, level), 'foul', '合図より先に指が動いていた');
  d = new Draw(); d.fire(0, level); d.look(10, down); d.look(400, down); d.look(420, level); assert.equal(d.state, 'lower'); assert.deepEqual(d.drain().map((e) => e.type), ['set', 'unset']);
});
test('ガンマン: 撃たなければ時間切れ、センサーのない端末は時間を足す', () => {
  let d = ready(); d.look(2510, down); d.look(2520 + GIVE_UP, down); assert.equal(d.state, 'done'); assert.equal(d.ms, null); assert.equal(d.foul, false);
  d = new Draw({ moves: false }); d.fire(0, level); d.look(10, level); assert.equal(d.state, 'set'); d.steady(1000, 20); d.look(900, level); assert.equal(d.state, 'wait'); d.look(1020, level); assert.equal(d.fire(1320, level), 'hit'); assert.equal(d.ms, 300 + NO_SENSOR);
});
test('ガンマンの勝敗', () => {
  const s = (ms, foul = false) => ({ ms, foul }), ids = ['a', 'b'];
  assert.equal(judgeDraw(ids, { a: s(400) }), null); assert.deepEqual(judgeDraw(ids, { a: s(400) }, true), { winner: 'a' }); assert.deepEqual(judgeDraw(ids, { a: s(400), b: s(390) }), { winner: 'b' });
  assert.deepEqual(judgeDraw(ids, { a: s(400), b: s(400) }), { winner: null }); assert.deepEqual(judgeDraw(ids, { a: s(null, true) }), { winner: 'b' }); assert.deepEqual(judgeDraw(ids, { a: s(null, true), b: s(null, true) }), { winner: null });
  assert.equal(judgeDraw(['a', 'b', 'c'], { a: s(null, true) }), null); assert.equal(judgeDraw(ids, { a: s(null) }), null, '時間切れは反則ではないので待つ');
});
test('エイム対決: 同じ種なら同じ球が出る。同点は引き分け', () => {
  for (const aim of DUEL_AIMS) { assert.ok(AIMS[aim]); const [a, b] = [0, 0].map(() => new Range({ aim, random: seeded(77), seconds: 30 })); for (let i = 0; i < 700; i++) { a.update(0.05); b.update(0.05); } assert.ok(a.over); assert.equal(a.nextId, b.nextId); assert.deepEqual(a.targets, b.targets); }
  assert.deepEqual(judgeScore(['a', 'b'], { a: 100, b: 200 }), { winner: 'b' }); assert.deepEqual(judgeScore(['a', 'b'], { a: 5, b: 5 }), { winner: null }); assert.deepEqual(judgeScore(['a', 'b'], { a: 5 }), { winner: 'a' });
});
test('ゲームの種類と、始められる条件', () => {
  assert.equal(cleanGame('toString'), 'battle'); assert.equal(cleanGame('aim'), 'aim'); const p = (id, ready = true) => ({ id, ready, team: 'red', sigs: [], sensor: false }), l = [p('a'), p('b'), p('c')];
  assert.ok(startBlocker(l, 'team')); assert.equal(startBlocker(l, 'team', 'zombie'), null); assert.ok(startBlocker([p('a')], 'ffa', 'aim')); assert.equal(startBlocker([p('a'), p('b', false)], 'ffa', 'aim'), null, '人物検出の準備は待たない'); assert.ok(startBlocker([p('a'), p('b', false)], 'ffa'));
});

test('離れた場所: ガンマンの相手は向いた方向に立ち、狙って撃つ。負けた人が倒れる', () => {
  const d = new Draw({ rivals: [{ id: 'b', name: 'B' }] }), at = off(1), chest = (() => { const v = [Math.sin(1) * 4, -0.2, -Math.cos(1) * 4], l = Math.hypot(...v); return v.map((a) => a / l); })();
  d.look(0, at); const [p] = d.people; assert.ok(Math.hypot(p.x - Math.sin(1) * 4, p.z + Math.cos(1) * 4) < 1e-9); assert.ok(Math.abs(p.x + Math.sin(p.face) * 4) < 1e-9 && Math.abs(p.z + Math.cos(p.face) * 4) < 1e-9, 'こちらを向く');
  d.fire(5, [Math.sin(1) * 0.9, 0.436, -Math.cos(1) * 0.9]); d.look(10, down); d.look(400, down); d.steady(1000, 500); d.look(1500, down);
  assert.equal(d.fire(1600, off(1 + CONE_FAR * 1.3)), 'miss'); assert.equal(d.fire(1950, chest), 'hit'); assert.equal(d.shot('b'), true); assert.equal(d.shot('x'), false); d.finish('me'); assert.equal(p.down, true); d.finish('b'); assert.equal(p.down, false);
});
test('離れた場所: 仲間の向きが伝わり、自分は人物に出ない。同じ場所なら誰も出さない', () => {
  const names = { a: 'A', b: 'B', c: 'C' }, ids = ['a', 'b', 'c'], host = new Horde({ ids, names }), guest = new Horde({ ids, self: 'b', mirror: true, names }); host.stand('c', 2, 1, 1.2); host.man('a').hp = 0; guest.apply(host.pack());
  const l = guest.people; assert.deepEqual(l.map((p) => p.name), ['A', 'C']); assert.equal(l[0].down, true); assert.ok(Math.abs(Math.sin(l[1].face) - Math.sin(1.2)) < 1e-9 && Math.abs(Math.cos(l[1].face) + Math.cos(1.2)) < 1e-9); assert.equal(new Horde({ ids }).people.length, 0);
});

test('歩いている途中で、進む向きがひっくり返らない', () => {
  const d = new Horde({ random: () => 0.5 }), m = d.me, at = (id, z) => ({ id, type: 'walker', x: 0, z, rise: 1, dead: 0, hp: 60 });
  d.zombies = [at(1, -2), at(2, 2.5)]; // 前に近い1体、後ろに少し遠い1体
  const seen = [];
  for (let i = 0; i < 4; i++) { d.step('me', 0, 0.66); d.time += 0.5; seen.push(m.z); }
  assert.ok(seen.every((z, i) => z > (seen[i - 1] ?? 0)), `下がり続ける ${seen}`);
  d.time += 2; d.zombies = [at(3, m.z + 1.5)]; const z = m.z; d.step('me', 0, 0.66);
  assert.ok(m.z < z, '止まったあとは、向きを選び直す');
});
