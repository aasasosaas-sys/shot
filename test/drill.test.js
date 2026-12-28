import test from 'node:test';
import assert from 'node:assert/strict';
import { Range, Horde, EYE, REACH, HEAD_Y, RANGE_SECONDS, DISTANCES, AIMS, SHOT_EVERY, drillCoins, cleanBest } from '../js/drill.js';
import { WEAPONS, BASE_WEAPONS } from '../js/rules.js';
import { screenAxes, headingOf, SideStep } from '../js/pose.js';
import { rng } from './sim/balance.js';

const eye = [0, EYE, 0];
const aim = (p, from = eye) => { const v = p.map((x, i) => x - from[i]), l = Math.hypot(...v); return v.map((x) => x / l); };
const near = (a, b, e = 1e-6) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < e, `${a} ≠ ${b}`));

const at = (t) => [t.x, t.y, t.z];
const live = (r) => r.targets.filter((t) => !t.down);
test('エイム: 当てると得点、外すと減点して連続が切れる。撃つとすぐ次が出る', () => {
  const r = new Range({ dist: 10, random: rng(1) }); r.update(0.25);
  assert.equal(live(r).length, 3); const t = live(r)[0], hit = r.shoot(eye, aim(at(t))); assert.equal(hit.points, 300); assert.equal(r.streak, 1);
  assert.equal(live(r).length, 3); assert.equal(new Set(live(r).map((x) => x.cell)).size, 3); assert.ok(live(r).every((x) => x.cell !== t.cell), '同じ場所には続けて出ない');
  assert.equal(r.shoot(eye, aim([0, 9, -10])), null); assert.equal(r.score, 250); assert.equal(r.streak, 0); assert.equal(r.accuracy, 0.5);
});
test('エイム: 全種目・全距離で、球が画面に収まり、時間で終わる', () => {
  for (const key of Object.keys(AIMS)) for (const dist of Object.keys(DISTANCES)) {
    const r = new Range({ aim: key, dist: Number(dist), random: rng(2) });
    for (let i = 0; i < RANGE_SECONDS * 30 + 5; i++) { r.update(1 / 30); for (const t of live(r)) { const a = Math.atan2(t.x, -t.z) * 57.3, b = Math.atan2(t.y - EYE, dist) * 57.3; assert.ok(Math.abs(a) < (key === 'cover' ? 27 : 23) && Math.abs(b) < 10.5, `${key} ${dist}m ${a.toFixed(1)} ${b.toFixed(1)}`); } if (i % 9 === 0 && live(r).length) r.shoot(eye, aim(at(live(r)[0]))); }
    assert.ok(r.over, key); assert.equal(r.drain().filter((e) => e.type === 'end').length, 1); assert.equal(r.shoot(eye, [0, 0, -1]), null); assert.equal(typeof r.advice(), 'string');
  }
});
test('スパイダーは中央と外側を往復し、反応は撃たないと消える', () => {
  const s = new Range({ aim: 'spider', random: rng(8) }); for (let i = 0; i < 8; i++) { s.update(0.3); const t = live(s)[0]; assert.equal(live(s).length, 1); assert.equal(Math.hypot(t.a, t.b) === 0, i % 2 === 0); s.shoot(eye, aim(at(t))); }
  const r = new Range({ aim: 'reflex', random: rng(8) }); assert.equal(live(r).length, 0); for (let i = 0; i < 400; i++) r.update(0.05); assert.ok(r.expired >= 6, r.expired); assert.equal(r.score, 0);
});
test('トラッキングとスイッチは、照準を合わせた時間で得点が入り、撃っても変わらない', () => {
  const r = new Range({ aim: 'track', random: rng(9) }); for (let i = 0; i < 60; i++) r.update(1 / 30, eye, aim(at(r.targets[0]))); assert.ok(r.accuracy > 0.98, r.accuracy); assert.ok(Math.abs(r.score - 400) < 15, r.score);
  assert.equal(r.shoot(eye, aim(at(r.targets[0]))), null); assert.equal(r.shots, 0); const before = r.score; r.update(0.1, eye, [0, 1, 0]); assert.equal(r.score, before);
  const w = new Range({ aim: 'swap', random: rng(9) }), first = w.targets[0]; for (let i = 0; i < 24; i++) w.update(1 / 30, eye, aim(at(first))); assert.equal(w.hits, 1); assert.ok(first.down); assert.equal(live(w).length, 3); assert.ok(w.drain().some((e) => e.type === 'break'));
});
test('外した向きの癖を知らせる', () => {
  const r = new Range({ aim: 'spider', random: rng(3) }); for (let i = 0; i < 6; i++) { r.update(0.2); r.shoot(eye, aim([5 * Math.tan(4 / 57.3), EYE, -5])); } assert.match(r.advice(), /右に[34]\.\d度/);
});
test('物陰: 正面からは壁に隠れ、横に動くと当たる。待てば球も出てくる', () => {
  for (const dist of [5, 10, 20]) {
    const r = new Range({ dist, aim: 'cover', random: rng(3) }), t = r.targets.find((x) => x.wall === 1); t.phase = 0; r.update(0.1);
    assert.equal(r.shoot(eye, aim(at(t))), null, `${dist}m`); const side = [0.6, EYE, 0]; assert.ok(r.shoot(side, aim(at(t), side)), `${dist}m 横から`);
    const q = new Range({ dist, aim: 'cover', random: rng(4) }); let seen = 0; for (let i = 0; i < 400; i++) { q.update(0.05); if (q.find(eye, aim(at(q.targets.find((x) => x.wall === 1))))) seen++; } assert.ok(seen > 80, `${dist}m 出ている割合 ${seen / 400}`);
  }
});
test('ゾンビ: 頭は威力が高く、近づくと襲い、HPがなくなると終わる', () => {
  const h = new Horde({ random: rng(5) }); for (let i = 0; i < 40; i++) h.update(0.05);
  const z = h.zombies[0], hit = h.shoot(eye, aim([z.x, HEAD_Y - (1 - z.rise) * 1.8, z.z]), 'rifle');
  assert.equal(hit.head, true); assert.equal(hit.dmg, 24);
  const body = h.shoot(eye, aim([z.x, 0.9, z.z]), 'rifle'); assert.equal(body.dmg, 12); assert.equal(body.head, false);
  for (let i = 0; i < 4000 && !h.over; i++) { h.update(0.05); for (const o of h.zombies) assert.ok(o.r >= REACH - 1e-9); }
  const e = h.drain(); assert.ok(h.over); assert.equal(h.hp, 0); assert.ok(e.some((x) => x.type === 'bite')); assert.equal(e.at(-1).type, 'end');
});
test('ゾンビ: 地面の下にいる部分には当たらない', () => {
  const h = new Horde({ random: rng(6) }); for (let i = 0; i < 14; i++) h.update(0.05);
  const z = h.zombies[0]; assert.ok(z.rise < 0.1); assert.equal(h.shoot(eye, aim([z.x, -0.3, z.z]), 'rifle'), null);
});
test('ゾンビ: 画面の外の敵を左右別に知らせる', () => {
  const h = new Horde({ random: rng(7) }); h.zombies = [[-1, 2], [1.2, 3], [0, 1.5]].map(([a, r]) => ({ x: Math.sin(a) * r, z: -Math.cos(a) * r, dead: 0 }));
  const m = (t) => Object.fromEntries(Object.entries(t).map(([k, v]) => [k, Math.round(v * 1e6) / 1e6]));
  assert.deepEqual(m(h.threats(0, 0.5)), { left: 2, right: 3 }); assert.deepEqual(m(h.threats(1.2, 0.5)), { left: 1.5, right: Infinity });
});

/** 狙いをつける時間と腕前をまねて遊ばせる。狙いは目標へ少しずつ近づき、手ぶれが乗る。 */
function play(g, weapon, { delay, speed, shake, patience }, random) {
  const w = WEAPONS[weapon], every = g.kind === 'range' ? SHOT_EVERY : w.rest ? (w.interval * 2 + w.rest) / 3 : w.interval; let ammo = w.mag, ready = 0, goal = null, seen = 0, at2 = [0, 0], wob = [0, 0], calm = 0;
  const dt = 0.02, dir = () => { const [a, b] = [at2[0] + wob[0], at2[1] + wob[1]]; return [Math.sin(a) * Math.cos(b), Math.sin(b), -Math.cos(a) * Math.cos(b)]; };
  while (!g.over && g.time < 900) {
    g.update(dt, eye, dir());
    const list = g.targets ? live(g).filter((t) => g.find(eye, aim(at(t)))?.t === t).map((t) => ({ t, p: at(t) })) : g.zombies.filter((z) => !z.dead && z.rise > 0.6).sort((a, b) => a.r - b.r).map((t) => ({ t, p: [t.x, 1.2 * t.scale - (1 - t.rise) * 1.8, t.z] }));
    if (goal && !list.some((o) => o.t === goal)) goal = null;
    if (!goal && list.length) { goal = list.map((o) => o.t)[0]; seen = g.time; }
    wob = wob.map((v) => v * 0.93 + (random() - 0.5) * shake * 0.72);
    if (!goal || g.time - seen < delay) continue;
    const p = list.find((o) => o.t === goal).p, a = Math.atan2(p[0], -p[2]) - at2[0], b = Math.atan2(p[1] - EYE, Math.hypot(p[0], p[2])) - at2[1], near = Math.hypot(a, b), k = Math.min(1, dt * speed);
    at2 = [at2[0] + a * k, at2[1] + b * k];
    if (near < 0.025) calm += dt; else calm = 0;
    if (calm < patience || g.time < ready || g.hold) continue;
    g.shoot(eye, dir(), weapon); ready = g.time + every / 1000; if (g.kind !== 'range' && !--ammo) { ammo = w.mag; ready = g.time + w.reload / 1000; }
  }
  return g;
}
const mean = (n, f) => Array.from({ length: n }, f).reduce((a, b) => a + b, 0) / n;
test('稼ぎが対戦とつり合い、種目で差がつきすぎない', () => {
  const random = rng(11), rate = {};
  for (const [name, skill] of Object.entries({ 初心者: { delay: 0.3, speed: 5, shake: 0.03, patience: 0.12 }, 上級者: { delay: 0.24, speed: 8.5, shake: 0.014, patience: 0.06 } })) {
    for (const key of Object.keys(AIMS)) rate[`${name} ${key}`] = mean(5, () => drillCoins(play(new Range({ aim: key, random }), 'rifle', skill, random)));
    for (const weapon of BASE_WEAPONS) rate[`${name} ゾンビ ${weapon}`] = mean(4, () => { const g = play(new Horde({ random }), weapon, skill, random); return drillCoins(g) / (g.time / 60); });
  }
  if (process.env.SHOW) { console.log(rate); for (const key of Object.keys(AIMS)) console.log(key, ...[[0.3, 5, 0.03, 0.12], [0.24, 8.5, 0.014, 0.06]].map(([delay, speed, shake, patience]) => Math.round(mean(5, () => play(new Range({ aim: key, random }), 'rifle', { delay, speed, shake, patience }, random).score)))); }
  for (const [k, v] of Object.entries(rate)) assert.ok(k.startsWith('初心者') ? v >= 10 && v <= 48 : v >= 25 && v <= 60, `${k}: 1分に${v.toFixed(1)}コイン`);
});
test('コインに上限があり、壊れた記録は捨てる', () => {
  assert.equal(drillCoins({ kind: 'range', aim: 'grid', score: 1e9 }), 60); assert.equal(drillCoins({ kind: 'zombie', score: 1e9, load: 1 }), 250); assert.equal(drillCoins({ kind: 'range', aim: 'grid', score: 0 }), 0);
  assert.deepEqual(cleanBest('{"zombie":500,"aim-grid-5":-1,"aim-grid-7":9,"x":1,"aim-cover-10":70}'), { zombie: 500, 'aim-cover-10': 70 });
  for (const t of [null, '{', '3', 'null']) assert.deepEqual(cleanBest(t), {});
});

test('端末の姿勢から画面の向きを求める(縦持ち、横持ち)', () => {
  let a = screenAxes(0, 90, 0); near(a.right, [1, 0, 0]); near(a.up, [0, 1, 0]); near(a.back, [0, 0, 1]);
  assert.ok(Math.abs(headingOf(screenAxes(330, 90, 0).back) - Math.PI / 6) < 1e-6, '右に30度');
  a = screenAxes(0, 120, 0); assert.ok(-a.back[1] > 0.49, '見上げると視線が上を向く');
  // 左に倒した横持ち。上端が西、画面は南(手前)を向く
  a = screenAxes(90, 0, -90, 90); near(a.right, [1, 0, 0]); near(a.up, [0, 1, 0]); near(a.back, [0, 0, 1]);
  a = screenAxes(270, 0, 90, 270); near(a.right, [1, 0, 0]); near(a.up, [0, 1, 0]); near(a.back, [0, 0, 1]);
});
const wall = rng(21), pattern = Array.from({ length: 600 }, () => wall() * 120);
const smooth = (x) => { const i = Math.floor(x / 5), f = x / 5 - i, s = f * f * (3 - 2 * f); return pattern[(i + 300) % 600] * (1 - s) + pattern[(i + 301) % 600] * s; };
/** 正面2.6mの壁を、横位置xと向きyawで見た画像。 */
const view = (x, yaw, F = 96) => [0, 1, 2].map((b) => Float32Array.from({ length: 128 }, (_, i) => smooth(i - 64 + (x / 2.6 + yaw) * F + b * 400) + wall() * 2));
test('横移動を映像から見積もり、その場で向きを変えただけでは動かない', () => {
  let s = new SideStep(); for (let i = 0; i <= 60; i++) s.push(view(i * 0.01, 0), 0, 96);
  assert.ok(Math.abs(s.x - 0.6) < 0.08, `右へ0.6m → ${s.x}`);
  for (let i = 60; i >= 0; i--) s.push(view(i * 0.01, 0), 0, 96); assert.ok(Math.abs(s.x) < 0.1, `戻る → ${s.x}`);
  s = new SideStep(); for (let i = 0; i <= 80; i++) s.push(view(0, i * 0.01), i * 0.01, 96); assert.ok(Math.abs(s.x) < 0.12, `向きだけ → ${s.x}`);
  s = new SideStep(); for (let i = 0; i <= 300; i++) s.push(view(0, 0), 0, 96); assert.ok(Math.abs(s.x) < 0.03, `静止 → ${s.x}`);
  s = new SideStep(); for (let i = 0; i < 20; i++) s.push([0, 1, 2].map(() => new Float32Array(128).fill(90)), 0, 96); assert.equal(s.x, 0, '無地の壁');
});
