import test from 'node:test';
import assert from 'node:assert/strict';
import { WEAPONS, BASE_WEAPONS, MAX_HP, damageFor } from '../js/rules.js';
import { RANGES, duel, killsPerMag, rng } from './sim/balance.js';

test('武器の強さが偏りすぎない(模擬戦の平均勝率)', () => {
  const random = rng(7);
  for (const id of Object.keys(WEAPONS)) {
    const foes = BASE_WEAPONS.filter((b) => b !== id), all = Object.values(RANGES).flatMap((r) => foes.map((f) => duel(id, f, r, 250, random)));
    const rate = all.reduce((a, b) => a + b) / all.length, [lo, hi] = WEAPONS[id].limited ? [0.54, 0.74] : [0.4, 0.6];
    assert.ok(rate > lo && rate < hi, `${id}: ${rate.toFixed(2)}`);
    if (WEAPONS[id].limited) { const k = killsPerMag(id, 200, random); assert.ok(k < 3.6, `${id}: 1丁で${k}人`); }
  }
});
test('体に1発では、強化弾でも即死しない', () => {
  for (const id of Object.keys(WEAPONS)) assert.ok(damageFor(id, 'body', 1, true) < MAX_HP, id);
});
