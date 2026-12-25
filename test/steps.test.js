import test from 'node:test';
import assert from 'node:assert/strict';
import { StepCounter } from '../js/steps.js';

function simulate(hz, amp, seconds) {
  const c = new StepCounter(); let n = 0;
  for (let t = 0; t < seconds * 1000; t += 1000 / 60) if (c.push(0, 9.8 + amp * Math.sin((2 * Math.PI * hz * t) / 1000), 0, t)) n++;
  return n;
}
test('歩き(毎秒2歩)と走り(毎秒3歩)を数える', () => {
  assert.ok(Math.abs(simulate(2, 3, 20) - 40) <= 2);
  assert.ok(Math.abs(simulate(3, 6, 20) - 60) <= 3);
});
test('静止や小さな手ぶれは数えない', () => {
  assert.equal(simulate(2, 0, 10), 0);
  assert.equal(simulate(5, 0.7, 10), 0);
});
test('小刻みに振っても毎秒4歩を超えない', () => assert.ok(simulate(8, 15, 10) <= 40));
