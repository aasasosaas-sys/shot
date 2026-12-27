import test from 'node:test';
import assert from 'node:assert/strict';
import { newCollection, restore, draw, toggleDeck, toggleItem, equipSlot, RARITY, PITY, PRIZES, CHEST_WEAPONS, DECK_MAX } from '../js/collection.js';
import { WEAPONS } from '../js/rules.js';

function rng(seed) { return () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; }; }
test('提供割合の合計は100%で、どのレア度にも中身がある', () => {
  assert.equal(Object.values(RARITY).reduce((a, r) => a + r.odds, 0), 100);
  for (const r of Object.keys(RARITY)) assert.ok(PRIZES.some((p) => p.rarity === r), r);
  for (const w of Object.keys(CHEST_WEAPONS)) assert.ok(WEAPONS[w].limited, w);
});
test('コインが足りなければ引けない', () => assert.equal(draw({ ...newCollection(), coins: 99 }, 1), null));
test('表示どおりの割合で出る(天井ぶんSSRは少し多い)', () => {
  const r = rng(7), n = { N: 0, R: 0, SR: 0, SSR: 0 }; let c = { ...newCollection(), coins: 1e9 };
  for (let i = 0; i < 20000; i++) { const d = draw(c, 1, r); c = d.collection; n[d.results[0].rarity]++; }
  assert.ok(Math.abs(n.R / 200 - 28) < 2); assert.ok(Math.abs(n.SR / 200 - 10) < 1.5); assert.ok(n.SSR / 200 > 2 && n.SSR / 200 < 5);
});
test('天井と10連の保証', () => {
  assert.equal(draw({ ...newCollection(), sinceSSR: PITY - 1 }, 1, () => 0).results[0].rarity, 'SSR');
  const ten = draw({ ...newCollection(), coins: 900 }, 10, () => 0);
  assert.equal(ten.results.length, 10); assert.equal(ten.results[9].rarity, 'R');
});
test('重複はコインで戻る', () => {
  const c = { ...newCollection(), owned: PRIZES.map((p) => p.id), coins: 100 };
  const d = draw(c, 1, () => 0);
  assert.equal(d.results[0].isNew, false); assert.equal(d.collection.coins, RARITY.N.refund);
});
test('宝箱の武器は3つまで、持っているものだけ', () => {
  let c = { ...newCollection(), owned: PRIZES.map((p) => p.id), deck: [] };
  for (const w of Object.keys(CHEST_WEAPONS)) c = toggleDeck(c, w);
  assert.equal(c.deck.length, DECK_MAX);
  assert.deepEqual(toggleDeck(newCollection(), 'railgun').deck, ['smg']);
});
test('壊れた保存データでも始められる', () => {
  for (const t of [null, '', '{', '5', '{"coins":"x","owned":5,"skins":null}']) assert.deepEqual(restore(t), newCollection());
  const c = restore('{"coins":50,"owned":["skin:gold","skin:none"],"deck":["railgun","smg"],"loadout":["railgun","rifle"],"skins":{"rifle":"gold","sniper":"galaxy"}}');
  assert.deepEqual([c.coins, c.owned, c.deck, c.skins, c.loadout], [50, ['skin:gold', 'weapon:smg'], ['smg'], { rifle: 'gold' }, ['rifle', 'pistol']]);
});
test('宝箱の装備は選べるが、4種類より減らせない', () => {
  let c = newCollection(); for (const id of ['medkit', 'armor', 'boost', 'rapid']) c = toggleItem(c, id);
  assert.deepEqual(c.items, ['boost', 'rapid', 'regen', 'steady'].filter((x) => c.items.includes(x))); assert.equal(c.items.length, 4);
  assert.ok(toggleItem(c, 'radar').items.includes('radar')); assert.equal(toggleItem(c, 'legend'), c);
  assert.deepEqual(restore(JSON.stringify(c)).items, c.items); assert.equal(restore('{"items":["medkit"]}').items.length, 6);
});
test('装備の入れ替え。同じ武器を両方には持てない', () => {
  assert.deepEqual(equipSlot(newCollection(), 0, 'sniper').loadout, ['sniper', 'pistol']);
  assert.deepEqual(equipSlot(newCollection(), 0, 'pistol').loadout, ['pistol', 'rifle']);
});
