import test from 'node:test';
import assert from 'node:assert/strict';
import { newProgress, restoreProgress, gainXp, advance, takeGift, missionsOf, need, multiName, streakName, dayOf } from '../js/progress.js';

test('経験値でレベルが上がり、余りは持ち越す', () => {
  const r = gainXp(newProgress(20261227), need(1) + need(2) + 7); assert.deepEqual([r.progress.level, r.progress.xp, r.up], [3, 7, 2]);
});
test('毎日の目標は3つで重ならず、日付が変わると新しくなる', () => {
  for (let d = 20260101; d < 20260129; d++) assert.equal(new Set(missionsOf(d).map((m) => m.id)).size, 3);
  let p = newProgress(20261227); const m = p.missions.find((x) => x.goal > 1); p = advance(p, m.id, 1).progress;
  assert.equal(restoreProgress(JSON.stringify(p), 20261227).missions.find((x) => x.id === m.id).done, 1); assert.equal(restoreProgress(JSON.stringify(p), 20261228).missions.every((x) => x.done === 0), true);
  const end = advance(p, m.id, 999); assert.equal(end.done.length, 1); assert.equal(advance(end.progress, m.id, 999).done.length, 0); // 報酬は1回だけ
});
test('毎日の贈り物は1日1回、続けると増える', () => {
  const a = takeGift(newProgress(20261231), 20261231); assert.equal(a.run, 1); assert.equal(takeGift(a.progress, 20261231), null);
  const b = takeGift(a.progress, 20270101); assert.equal(b.run, 2); assert.ok(b.coins > a.coins); assert.equal(takeGift(b.progress, 20270103).run, 1);
});
test('壊れた記録でも始められる', () => {
  for (const t of [null, '{', '5', '{"level":"x","xp":-4,"missions":5}']) assert.equal(restoreProgress(t, 20261227).level, 1);
  assert.equal(dayOf(new Date(2026, 0, 5)), 20260105);
});
test('連続撃破の呼び名', () => { assert.equal(multiName(1), ''); assert.equal(multiName(2), 'ダブルキル'); assert.equal(multiName(9), '大量撃破'); assert.equal(streakName(2), ''); assert.equal(streakName(5), '無双'); });
