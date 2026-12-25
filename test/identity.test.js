import test from 'node:test';
import assert from 'node:assert/strict';
import { histogram, compare, zoneWeights, lookalikes, cleanSignature } from '../js/identity.js';

const cloth = ([r, g, b], gain = 1) => {
  const d = [];
  for (let i = 0; i < 400; i++) { const n = ((i * 7919) % 31) - 15; d.push(...[r, g, b].map((c) => Math.min(255, Math.max(0, c * gain + n))), 255); }
  return histogram(d);
};
const RED = [190, 40, 40], BLUE = [40, 70, 180], WHITE = [225, 225, 220], BLACK = [30, 30, 33], GREEN = [40, 170, 60];
const body = (head, top, legs, shoes, gain) => [cloth(head, gain), cloth(top, gain), cloth(top, gain), cloth(legs, gain), cloth(shoes, gain)];
const best = (o) => Object.entries(o).sort((a, b) => b[1] - a[1])[0][0];

test('明るさが変わっても服の色で見分ける', () => {
  const looks = { red: RED, blue: BLUE, white: WHITE, black: BLACK };
  const people = Object.entries(looks).map(([id, c]) => ({ id, sigs: [body(BLACK, c, BLACK, WHITE)] }));
  for (const [id, c] of Object.entries(looks)) for (const gain of [0.75, 1, 1.15]) assert.equal(best(compare(body(BLACK, c, BLACK, WHITE, gain), people, zoneWeights(people))), id);
});
test('同じ制服でも、靴や帽子の違いで見分ける', () => {
  const people = [{ id: 'cap', sigs: [body(RED, WHITE, BLACK, WHITE)] }, { id: 'plain', sigs: [body(BLACK, WHITE, BLACK, WHITE)] }, { id: 'shoes', sigs: [body(BLACK, WHITE, BLACK, BLUE)] }];
  const w = zoneWeights(people);
  for (const p of people) {
    const sim = compare(p.sigs[0], people, w), rest = Math.max(...Object.entries(sim).filter(([id]) => id !== p.id).map(([, v]) => v));
    assert.ok(sim[p.id] - rest > 0.1, p.id);
  }
  assert.equal(lookalikes(people).length, 0);
  assert.equal(lookalikes([people[1], { ...people[1], id: 'twin' }]).length, 1);
});
test('登録者の誰とも違う人は対象外', () => {
  const people = [{ id: 'a', sigs: [body(BLACK, RED, RED, RED)] }, { id: 'b', sigs: [body(BLACK, BLUE, BLUE, BLUE)] }];
  assert.equal(compare(body(GREEN, GREEN, GREEN, GREEN), people, zoneWeights(people)), null);
});
test('壊れた登録データを捨てる', () => {
  assert.equal(cleanSignature([[1, 2]]), null);
  assert.equal(cleanSignature(null), null);
  assert.deepEqual(cleanSignature([null, cloth(RED), 'x'])[2], null);
});
