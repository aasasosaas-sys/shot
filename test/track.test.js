import test from 'node:test';
import assert from 'node:assert/strict';
import { Tracker, ahead } from '../js/track.js';
import { apply, multiply, rotation, transpose, I3 } from '../js/flow.js';
import { rng } from './sim/balance.js';

const F = 1.34, D = Math.PI / 180;
const turn = (yaw, pitch = 0) => multiply(rotation([0, -yaw * D, 0]), rotation([pitch * D, 0, 0]));
/** 方位a度にいる人が、向きmのカメラにどう写るか。 */
const seen = (a, m, random = null) => { const j = () => (random ? (random() - 0.5) * 0.012 : 0), [x, y, z] = apply(transpose(m), [Math.sin(a * D), 0, -Math.cos(a * D)]), w = 0.16, h = 0.5; return { x: 0.5 - (x / z) * F - w / 2 + j(), y: 0.5 + (y / z) * F - h / 2 + j(), w, h, score: 0.8, who: 'p1' }; };
const mid = (b) => b.x + b.w / 2;
/** 100msごとに検出し、結果が120ms遅れで届くとして、画面上の誤差を測る。 */
function play(yaw, person, fix = true) {
  const random = rng(3), t = new Tracker(); let sum = 0, n = 0, last = null;
  for (let ms = 0; ms < 4000; ms += 20) {
    const shot = Math.floor((ms - 120) / 100) * 100;
    if (shot >= 0 && shot !== last) { last = shot; t.see([seen(person(shot / 1000), turn(yaw(shot / 1000)), random)], turn(yaw(shot / 1000)), F, shot); }
    if (last === null || ms < 800) continue;
    const real = mid(seen(person(ms / 1000), turn(yaw(ms / 1000)))), got = fix ? t.now(turn(yaw(ms / 1000)), F, ms) : [seen(person(last / 1000), turn(yaw(last / 1000)))];
    sum += (mid(got[0]) - real) ** 2; n++;
  }
  return Math.sqrt(sum / n) / 0.16; // 人の幅に対する割合
}
test('スマホを振っている間も、枠が人についていく', () => {
  const swing = (s) => 14 * Math.sin(s * 3), before = play(swing, () => 0, false), after = play(swing, () => 0); assert.ok(before > 0.5 && after < 0.12, `${before.toFixed(2)} → ${after.toFixed(2)}`);
});
test('横に走る相手を先読みし、止まっている相手では揺れない', () => {
  const run = (s) => 14 * s - 28, before = play(() => 0, run, false), after = play(() => 0, run); assert.ok(after < before * 0.4, `${before.toFixed(2)} → ${after.toFixed(2)}`);
  const turnBack = (s) => 9 * Math.sin(s * 2.2); assert.ok(play(() => 0, turnBack) < play(() => 0, turnBack, false) * 0.65);
  assert.ok(play(() => 0, () => 0) < 0.05);
});
test('センサーがなくても動き、目印の情報は引き継ぐ', () => {
  const t = new Tracker(); t.see([seen(3, I3)], null, F, 0); const [b] = t.now(null, F, 50); assert.equal(b.who, 'p1'); assert.ok(Math.abs(mid(b) - mid(seen(3, I3))) < 1e-9); t.see([], null, F, 100); assert.deepEqual(t.now(null, F, 120), []);
});
test('先回りは余っている映像の範囲に収まる', () => {
  for (const deg of [0.5, 3, 10, 40]) { const v = ahead([deg * D, deg * D, deg * D / 3], 520, [42, 30], [844, 390]), x = Math.tan(v[1]) * 520 + (Math.abs(v[2]) * 390) / 2, y = Math.tan(v[0]) * 520 + (Math.abs(v[2]) * 844) / 2; assert.ok(x <= 42.5 && y <= 30.5, `${deg}: ${x} ${y}`); }
  assert.ok(ahead([0, 1 * D, 0], 520, [42, 30], [844, 390])[1] > 0.9 * D); assert.deepEqual(ahead([1, 1, 1], 520, [0, 0], [844, 390]), [0, 0, 0]);
});
