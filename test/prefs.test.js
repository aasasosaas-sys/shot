import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanPrefs, keepInside } from '../js/prefs.js';

test('壊れた設定は初期値に直る', () => {
  for (const t of [null, '{', '[]', '3', '{"quality":"constructor","sfx":"x","layout":{"land":{"fire":{"x":null}}}}']) {
    const p = cleanPrefs(t);
    assert.equal(p.quality, 'auto'); assert.equal(p.sfx, 1); assert.deepEqual(p.layout, { land: {}, port: {} });
  }
});
test('範囲外の値は収まり、知らない部品は捨てる', () => {
  const p = cleanPrefs(JSON.stringify({ quality: 'low', sfx: 9, opacity: 0, vibration: false, layout: { land: { fire: { x: 2, y: 0.5, s: 99 }, evil: { x: 0, y: 0 } } } }));
  assert.deepEqual([p.quality, p.sfx, p.opacity, p.vibration, p.layout.land], ['low', 1, 0.3, false, { fire: { x: 1, y: 0.5, s: 1.7 } }]);
});
test('ボタンは画面の外に出ない', () => {
  assert.equal(keepInside(-50, 100, 800), 54);
  assert.equal(keepInside(900, 100, 800), 746);
  assert.equal(keepInside(300, 100, 800), 300);
  assert.equal(keepInside(10, 900, 800), 400);
});
