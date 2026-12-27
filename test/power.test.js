import test from 'node:test';
import assert from 'node:assert/strict';
import { detectGap, drawGap } from '../js/power.js';
import { cleanPrefs } from '../js/prefs.js';

test('狙っている間は細かく、待っている間はまばらに人を探す', () => {
  const f = (o, p) => detectGap({ role: 'host', phase: 'fight', latency: 40, ...o }, p);
  assert.ok(f({ seen: true }) <= 70 && f({ acting: true }) <= 70); assert.ok(f({}) > f({ seen: true })); assert.ok(f({ alive: false, seen: true }) > 200); assert.ok(f({ phase: 'result' }) > 200);
  assert.ok(f({ seen: true }, 'smooth') < 40); assert.ok(f({ seen: true, latency: 200 }) > 200); // 遅い端末を休みなく動かさない
  assert.ok(detectGap({ role: 'cam', phase: 'fight' }) < 150 && detectGap({ role: 'cam', phase: 'lobby' }) > 500);
});
test('銃は動いている間だけ60コマで描く', () => { assert.equal(drawGap(true, 'long', 'auto'), 14); assert.equal(drawGap(false, 'long', 'auto'), 30); assert.equal(drawGap(false, 'smooth', 'high'), 14); assert.equal(drawGap(true, 'smooth', 'low'), 30); });
test('電池の設定は、初めは長持ち', () => { assert.equal(cleanPrefs(null).power, 'long'); assert.equal(cleanPrefs('{"power":"smooth"}').power, 'smooth'); assert.equal(cleanPrefs('{"power":"x"}').power, 'long'); });
