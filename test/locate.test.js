import test from 'node:test';
import assert from 'node:assert/strict';
import { cameraYaw, sight, wrap } from '../js/locate.js';
import { accuracy, METHODS } from './sim/compare.js';

const near = (a, b, tol = 0.02) => assert.ok(Math.abs(wrap(a - b)) < tol, `${a} vs ${b}`);
test('カメラの方位は縦持ちでも横持ちでも同じ', () => {
  near(cameraYaw(0, 90, 0), 0);               // 縦持ちで北
  near(cameraYaw(270, 90, 0), Math.PI / 2);   // 縦持ちで東
  near(cameraYaw(90, 0, -90), 0);             // 横持ち(左に倒す)で北
  near(cameraYaw(270, 0, 90), 0);             // 横持ち(右に倒す)で北
  near(cameraYaw(0, 0, -90), Math.PI / 2);    // 横持ちのまま東
});
test('枠の位置と大きさから方向と距離を見積もる', () => {
  const s = sight({ x: 0.45, y: 0.1, w: 0.1, h: 0.5 }, 1);
  near(s.offset, 0); assert.ok(s.dist > 3 && s.dist < 5.5);
  assert.ok(Math.abs(sight({ x: 0.4, y: 0.1, w: 0.2, h: 0.8 }, 1.6).dist - sight({ x: 0.44, y: 0.2, w: 0.12, h: 0.5 }, 1).dist) < 0.5); // ズームしても同じ
});
test('全員が同じ服でも、色だけより大幅に当てられる', () => {
  const m = accuracy(METHODS['位置の逆算+視線'], {}, 3, 500), color = accuracy(METHODS['服の色だけ'], {}, 3, 500);
  assert.ok(m > 0.75, `${m}`); assert.ok(m > color + 0.3);
});
