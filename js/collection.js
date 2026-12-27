// ガチャと所持品。コインは遊ぶだけでたまり、課金はない。画面に依存しない純粋な関数だけを置く。
export const RARITY = {
  N:   { odds: 60, refund: 20 },
  R:   { odds: 28, refund: 40 },
  SR:  { odds: 10, refund: 100 },
  SSR: { odds: 2,  refund: 300 },
};
import { BASE_WEAPONS, ITEMS, ITEMS_MIN } from './rules.js';

export const PRICE = 100;
export const PRICE_TEN = 900;
export const PITY = 40;      // この回数までに必ずSSRが出る
export const DECK_MAX = 3;   // 宝箱に入れられる限定武器の数
export const REWARD = { chest: 20, kill: 20, practiceKill: 5, match: 50, win: 100 };

export const SKINS = {
  standard:  { name: 'ミリタリーブラック' },
  tan:       { name: 'デザートタン',   rarity: 'N' },
  olive:     { name: 'オリーブドラブ', rarity: 'N' },
  camo:      { name: '森林迷彩',       rarity: 'N' },
  snow:      { name: '雪原迷彩',       rarity: 'N' },
  walnut:    { name: 'ウォールナット', rarity: 'R' },
  stainless: { name: 'ステンレス',     rarity: 'R' },
  carbon:    { name: 'カーボン',       rarity: 'R' },
  heat:      { name: '焼きチタン',     rarity: 'R' },
  veteran:   { name: '歴戦',           rarity: 'SR' },
  damascus:  { name: 'ダマスカス鋼',   rarity: 'SR' },
  makie:     { name: '桜蒔絵',         rarity: 'SR' },
  gold:      { name: '彫金ゴールド',   rarity: 'SR' },
  neon:      { name: 'サーキット',     rarity: 'SR' },
  raden:     { name: '螺鈿',           rarity: 'SSR' },
  galaxy:    { name: '銀河',           rarity: 'SSR' },
};
export const CHEST_WEAPONS = { smg: 'N', autoshot: 'R', magnum: 'R', lmg: 'R', laser: 'R', flame: 'SR', plasma: 'SR', crossbow: 'SR', launcher: 'SR', minigun: 'SR', amr: 'SSR', rocket: 'SSR', railgun: 'SSR' };

/** ガチャの中身。idは 'skin:gold' や 'weapon:lmg'。 */
export const PRIZES = [
  ...Object.entries(SKINS).filter(([, s]) => s.rarity).map(([id, s]) => ({ id: `skin:${id}`, rarity: s.rarity })),
  ...Object.entries(CHEST_WEAPONS).map(([id, rarity]) => ({ id: `weapon:${id}`, rarity })),
];

export const newCollection = () => ({ coins: 300, sinceSSR: 0, owned: ['weapon:smg'], deck: ['smg'], items: ['medkit', 'armor', 'boost', 'rapid', 'regen', 'steady'], skins: {}, loadout: ['rifle', 'pistol'] });

/** 保存データを読み戻す。壊れていたり古かったりする部分は初期値に直す。 */
export function restore(text) {
  const c = newCollection();
  let d;
  try { d = JSON.parse(text); } catch { return c; }
  if (!d || typeof d !== 'object') return c;
  if (Number.isFinite(d.coins) && d.coins >= 0) c.coins = Math.floor(d.coins);
  if (Number.isInteger(d.sinceSSR) && d.sinceSSR >= 0) c.sinceSSR = d.sinceSSR;
  if (Array.isArray(d.owned)) c.owned = PRIZES.map((p) => p.id).filter((id) => id === 'weapon:smg' || d.owned.includes(id));
  if (Array.isArray(d.deck)) c.deck = [...new Set(d.deck)].filter((w) => c.owned.includes(`weapon:${w}`)).slice(0, DECK_MAX);
  if (Array.isArray(d.items)) { const items = ITEMS.filter((id) => d.items.includes(id)); if (items.length >= ITEMS_MIN) c.items = items; }
  for (const [w, s] of Object.entries(d.skins ?? {})) if (c.owned.includes(`skin:${s}`)) c.skins[w] = s;
  const l = d.loadout;
  if (Array.isArray(l) && l.length === 2 && l[0] !== l[1] && l.every((w) => BASE_WEAPONS.includes(w))) c.loadout = [...l];
  return c;
}

/** 持っていく武器を入れ替える。slotは0(メイン)か1(サブ)。もう片方と同じなら交換する。 */
export function equipSlot(collection, slot, weapon) {
  const l = [...collection.loadout];
  if (l[1 - slot] === weapon) l[1 - slot] = l[slot];
  l[slot] = weapon;
  return { ...collection, loadout: l };
}

function drawRarity(random, sinceSSR, atLeastR) {
  if (sinceSSR >= PITY - 1) return 'SSR';
  let r = random() * 100;
  for (const [id, { odds }] of Object.entries(RARITY)) if ((r -= odds) < 0) return id === 'N' && atLeastR ? 'R' : id;
  return 'SSR';
}

/** countは1か10。10連は最後の1回がR以上。コイン不足ならnull。 */
export function draw(collection, count, random = Math.random) {
  const price = count === 10 ? PRICE_TEN : PRICE * count;
  if (collection.coins < price) return null;
  const next = { ...collection, coins: collection.coins - price, owned: [...collection.owned], deck: [...collection.deck] };
  const results = [];
  for (let i = 0; i < count; i++) {
    const guarantee = count === 10 && i === 9 && results.every((x) => x.rarity === 'N');
    const rarity = drawRarity(random, next.sinceSSR, guarantee);
    next.sinceSSR = rarity === 'SSR' ? 0 : next.sinceSSR + 1;
    const pool = PRIZES.filter((p) => p.rarity === rarity), { id } = pool[Math.floor(random() * pool.length)];
    const isNew = !next.owned.includes(id), refund = isNew ? 0 : RARITY[rarity].refund;
    next.coins += refund;
    if (isNew) {
      next.owned.push(id);
      const [kind, name] = id.split(':');
      if (kind === 'weapon' && next.deck.length < DECK_MAX) next.deck.push(name); // 空きがあればすぐ使えるように
    }
    results.push({ id, rarity, isNew, refund });
  }
  return { collection: next, results };
}

/** 宝箱に入れる装備を付け外しする。最低の数より減るなら変えない。 */
export function toggleItem(collection, id) {
  const has = collection.items.includes(id);
  if (!ITEMS.includes(id) || (has && collection.items.length <= ITEMS_MIN)) return collection;
  return { ...collection, items: ITEMS.filter((x) => (x === id ? !has : collection.items.includes(x))) };
}
/** 宝箱に入れる限定武器を付け外しする。満杯なら変えない。 */
export function toggleDeck(collection, weapon) {
  const { deck } = collection;
  if (deck.includes(weapon)) return { ...collection, deck: deck.filter((w) => w !== weapon) };
  if (deck.length >= DECK_MAX || !collection.owned.includes(`weapon:${weapon}`)) return collection;
  return { ...collection, deck: [...deck, weapon] };
}
