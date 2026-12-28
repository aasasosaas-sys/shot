// ゲームのルールと当たり判定。DOMに依存しない純粋な関数だけを置く。

export const MAX_HP = 100;
export const COUNTDOWN_MS = 5000;
export const TRADE_WINDOW_MS = 350; // この間に両者が倒れたら相打ち

// interval: 次の弾まで(ms)、tolerance: 当たり判定の広さ、burst: 1回で撃つ数、spin: 回り始めるまで(ms)
// recoil: 1発ごとの照準のはね上がりと横ぶれ(画面の短い辺に対する割合)、flight: 着弾まで(ms)、blast: 爆風の届く広さ(体の幅の何倍か)
export const WEAPONS = {
  rifle:   { name: 'アサルトライフル', mag: 30, body: 12, head: 24, interval: 110, reload: 1900, auto: true,  zoom: 1.6, tolerance: -0.10, recoil: [0.012, 0.008], sound: 'rifle' },
  burst:   { name: 'バーストライフル', mag: 24, body: 15, head: 31, interval: 70, rest: 420, burst: 3, reload: 2000, auto: false, zoom: 1.9, tolerance: -0.12, recoil: [0.014, 0.006], sound: 'rifle' },
  battle:  { name: 'バトルライフル',   mag: 20, body: 21, head: 42, interval: 195, reload: 2200, auto: true,  zoom: 1.9, tolerance: -0.12, recoil: [0.026, 0.012], sound: 'battle' },
  dmr:     { name: 'マークスマンライフル', mag: 10, body: 29, head: 60, interval: 400, reload: 2300, auto: false, zoom: 2.3, tolerance: -0.12, recoil: [0.036, 0.01], sound: 'battle' },
  pdw:     { name: 'PDW',              mag: 36, body: 9,  head: 18, interval: 78,  reload: 1800, auto: true,  zoom: 1.4, tolerance: -0.05, recoil: [0.009, 0.01], sound: 'pdw' },
  shotgun: { name: 'ショットガン',     mag: 6,  body: 60, head: 75, interval: 1000, reload: 2400, auto: false, zoom: 1.2, tolerance: 0.15, falloff: true, recoil: [0.06, 0.02], sound: 'shotgun' },
  lever:   { name: 'レバーアクション', mag: 7,  body: 47, head: 94, interval: 640, reload: 2500, auto: false, zoom: 1.8, tolerance: -0.08, recoil: [0.05, 0.015], sound: 'lever' },
  sniper:  { name: 'スナイパー',       mag: 4,  body: 60, head: 100, interval: 1350, reload: 2700, auto: false, zoom: 3,  tolerance: -0.12, scope: true, recoil: [0.08, 0.02], sound: 'sniper' },
  pistol:  { name: 'ハンドガン',       mag: 12, body: 18, head: 40, interval: 170, reload: 1100, auto: false, zoom: 1.4, tolerance: 0, recoil: [0.022, 0.008], sound: 'pistol' },
  mpistol: { name: 'マシンピストル',   mag: 18, body: 10, head: 20, interval: 72,  reload: 1300, auto: true,  zoom: 1.2, tolerance: -0.02, recoil: [0.016, 0.014], sound: 'pdw' },
  // 限定武器: 宝箱からだけ出る。リロードできず、撃ち切ると消える
  smg:      { name: 'サブマシンガン',   mag: 45, body: 9,  head: 17,  interval: 75, auto: true,  zoom: 1.4, tolerance: 0,     limited: true, recoil: [0.008, 0.008], sound: 'pistol' },
  magnum:   { name: 'マグナム',         mag: 6,  body: 40, head: 85, interval: 500, auto: false, zoom: 1.6, tolerance: -0.05, limited: true, recoil: [0.06, 0.015], sound: 'shotgun' },
  lmg:      { name: '軽機関銃',         mag: 45, body: 13, head: 22,  interval: 105, auto: true,  zoom: 1.5, tolerance: -0.05, limited: true, recoil: [0.013, 0.012], sound: 'rifle' },
  autoshot: { name: 'フルオートショットガン', mag: 10, body: 46, head: 56, interval: 300, auto: true, zoom: 1.2, tolerance: 0.14, falloff: true, limited: true, recoil: [0.04, 0.02], sound: 'shotgun' },
  laser:    { name: 'レーザーライフル', mag: 45, body: 10, head: 18,  interval: 95, auto: true,  zoom: 1.8, tolerance: 0.02,  limited: true, recoil: [0.003, 0.002], sound: 'laser' },
  crossbow: { name: 'クロスボウ',       mag: 4,  body: 70, head: 100, interval: 1100, auto: false, zoom: 2.2, tolerance: -0.05, limited: true, recoil: [0.02, 0.005], sound: 'bow' },
  flame:    { name: '火炎放射器',       mag: 70, body: 8,  head: 8,   interval: 55, auto: true,  zoom: 1.1, tolerance: 0.25, falloff: true, limited: true, recoil: [0.001, 0.003], sound: 'flame' },
  plasma:   { name: 'プラズマキャノン', mag: 9,  body: 45, head: 60,  interval: 350, auto: false, zoom: 1.6, tolerance: 0.12, flight: 160, limited: true, recoil: [0.035, 0.01], sound: 'plasma' },
  launcher: { name: 'グレネードランチャー', mag: 5, body: 60, head: 60, interval: 620, auto: false, zoom: 1.3, tolerance: 0.25, flight: 260, blast: 0.9, limited: true, recoil: [0.05, 0.015], sound: 'launcher' },
  minigun:  { name: 'ミニガン',         mag: 60, body: 9, head: 13,  interval: 50, spin: 450, auto: true, zoom: 1.2, tolerance: 0.05, limited: true, recoil: [0.006, 0.009], sound: 'rifle' },
  amr:      { name: '対物ライフル',     mag: 3,  body: 79, head: 100, interval: 1150, auto: false, zoom: 3,  tolerance: 0.0, scope: true, limited: true, recoil: [0.12, 0.03], sound: 'amr' },
  rocket:   { name: 'ロケットランチャー', mag: 2, body: 100, head: 100, interval: 1700, auto: false, zoom: 1.5, tolerance: 0.1, flight: 650, blast: 1.6, limited: true, recoil: [0.09, 0.02], sound: 'rocket' },
  railgun:  { name: 'レールガン',       mag: 4,  body: 75, head: 100, interval: 1200, auto: false, zoom: 2.5, tolerance: 0.05, limited: true, recoil: [0.05, 0.01], sound: 'rail' },
};
/** 反動: 照準が上(+y)と左右(x)にずれる量。撃つたびに足し、時間とともに戻る。 */
export function addRecoil(at, id, random, scale = 1) {
  const [up, side] = WEAPONS[id].recoil;
  at.y = Math.min(0.22, at.y + up * scale); at.x = Math.max(-0.1, Math.min(0.1, at.x + (random() * 2 - 1) * side * scale));
}
export function easeRecoil(at, seconds) { const k = Math.exp(-seconds / RECOVER); at.x *= k; at.y *= k; if (Math.hypot(at.x, at.y) < 0.0004) at.x = at.y = 0; }
const RECOVER = 0.2;
/** 武器カードの棒グラフ用(0〜1)。 */
export function weaponStats(id) {
  const w = WEAPONS[id], perSecond = w.burst ? (w.burst * 1000) / (w.interval * (w.burst - 1) + w.rest) : 1000 / w.interval;
  return { 威力: Math.min(1, w.body / 100), 連射: Math.min(1, Math.sqrt(perSecond / 22)), 当てやすさ: Math.min(1, (w.tolerance + 0.2) / 0.5), 弾数: Math.min(1, Math.sqrt(w.mag / 60)), 反動: Math.min(1, Math.sqrt(w.recoil[0] / 0.12)) };
}
export const BASE_WEAPONS = Object.keys(WEAPONS).filter((id) => !WEAPONS[id].limited);

// 宝箱: 歩いた距離でたまり、開けると装備が1つ出る
export const CHEST_METERS = 30;
export const CHEST_FALLBACK_MS = 60000; // 歩数を測れない端末では時間でたまる
export const CHEST_OPEN_MS = 1300;      // 開けている間は撃てない
export const CHEST_MAX = 3;
export const BOOST_RATE = 1.25;
export const EFFECT_MS = 15000;
export const LOOT = {
  medkit: { name: '回復キット',   note: 'HP +40',              weight: 30 },
  armor:  { name: 'アーマー',     note: 'ダメージを50まで防ぐ', weight: 30 },
  boost:  { name: '強化弾',       note: '15秒間 威力1.25倍',     weight: 18 },
  rapid:  { name: '速射グローブ', note: '15秒間 連射とリロードが速い', weight: 18 },
  regen:  { name: '再生カプセル', note: '10秒かけて HP +60',     weight: 22 },
  steady: { name: '安定グリップ', note: '20秒間 反動がほぼなくなる', weight: 20 },
  vamp:   { name: '吸血弾',       note: '15秒間 与えたダメージの3割を回復', weight: 14 },
  refill: { name: '予備弾倉',     note: '全部の銃の弾が満タン',   weight: 20 },
  radar:  { name: '索敵レーダー', note: '12秒間 全員の位置が見える', weight: 14 },
  legend: { name: '黄金の装備',   note: '全回復 + アーマー + 強化弾', weight: 4 },
};
/** 武器庫で選べる中身(黄金の装備は必ず入る)と、選ぶ最低の数。 */
export const ITEMS = Object.keys(LOOT).filter((id) => id !== 'legend');
export const ITEMS_MIN = 4;
const WEAPON_WEIGHT = 80, ITEM_WEIGHT = 100; // 宝箱から限定武器が出る重みと、ほかの中身の重みの合計
/**
 * 宝箱の中身を決める。randomは0以上1未満を返す関数。戻り値は LOOT のid か 'weapon:武器id'。
 * 役に立たない中身(満タン時の回復など)は候補から外す。deckは武器庫で選んだ限定武器、itemsは選んだ装備。
 */
export function drawLoot(random, { hp, armor, special = null, radar = false }, deck = [], items = ITEMS) {
  const useless = (id) => ((id === 'medkit' || id === 'regen') && hp >= MAX_HP) || (id === 'armor' && armor >= 50) || (id === 'radar' && !radar);
  const pool = Object.keys(LOOT).filter((id) => (id === 'legend' || items.includes(id)) && !useless(id)).map((id) => [id, LOOT[id].weight]);
  const sum = pool.reduce((n, [, w]) => n + w, 0); for (const p of pool) p[1] *= ITEM_WEIGHT / sum;
  const weapons = deck.filter((id) => WEAPONS[id]?.limited);
  if (!special && weapons.length) for (const id of weapons) pool.unshift([`weapon:${id}`, WEAPON_WEIGHT / weapons.length]);
  let left = random() * pool.reduce((n, [, w]) => n + w, 0);
  for (const [id, w] of pool) if ((left -= w) < 0) return id;
  return pool.at(-1)[0];
}
/** アーマーが先に減り、余りがHPに届く。 */
/** 頭に当たれば一撃で倒れる。アーマーは一度だけ防ぎ、代わりに全部壊れる。 */
export const headshot = (hp, armor) => (armor > 0 ? { hp, armor: 0 } : { hp: 0, armor: 0 });
export function applyDamage(hp, armor, dmg) {
  const blocked = Math.min(armor, dmg);
  return { hp: Math.max(0, hp - (dmg - blocked)), armor: armor - blocked };
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** 枠に映っている部分の、実際の高さ(m)。頭だけ、上半身だけ、座っている人は、枠が横に広くなることから見当をつける。 */
export const seenHeight = (b) => Math.min(1.6, (0.7 * b.h) / b.w);
/** 枠のうち、頭とみなす上からの割合。隠れて頭や上半身しか見えていないほど大きい。 */
export const headShare = (b) => clamp(0.256 / seenHeight(b), 0.16, 0.55);
/**
 * 照準に重なっている人物を探す。atは照準の位置(ふだんは切り出し画像の中心。反動でずれる)。
 * boxes: [{x,y,w,h,score}] 切り出し画像に対する0〜1の座標。
 * 戻り値: null または {zone:'head'|'body', size, box}。sizeは画面短辺に対する身長の割合。
 */
export function findTarget(boxes, tolerance, zoom, [ax, ay] = [0.5, 0.5]) {
  let best = null;
  for (const b of boxes) {
    const pad = b.w * tolerance;
    if (ax < b.x - pad || ax > b.x + b.w + pad || ay < b.y - b.h * headShare(b) * 0.3 || ay > b.y + b.h) continue; // 髪や帽子は枠から少しはみ出す
    if (!best || b.y + b.h > best.y + best.h + 0.03 || (Math.abs(b.y + b.h - best.y - best.h) <= 0.03 && b.score > best.score)) best = b; // 重なっているときは、足元が下にある手前の人に当たる
  }
  if (!best) return null;
  const topVisible = best.y > 0.015; // 上端が切れていると頭の位置が分からない
  const inHead = topVisible && ay < best.y + best.h * headShare(best) && Math.abs(ax - (best.x + best.w / 2)) < best.w * 0.3;
  return { zone: inHead ? 'head' : 'body', size: clamp((best.h * 1.6) / seenHeight(best) / zoom, 0, 1), box: best }; // 隠れていても、距離に合った威力にする
}
/** 爆風に巻き込まれる人。直撃した人(direct)は除く。奥や手前に離れている人には届かない。 */
export function inBlast(boxes, blast, direct = null, [ax, ay] = [0.5, 0.5]) {
  return boxes.filter((b) => b !== direct && (!direct || Math.abs(Math.log(b.h / direct.h)) < 0.45)
    && Math.hypot(Math.max(0, b.x - ax, ax - b.x - b.w) / b.w, Math.max(0, b.y - ay, ay - b.y - b.h) / b.h) < blast);
}

/** 受けるダメージ。撃たれた側の端末が計算する。不正な入力は0。 */
export function damageFor(weaponId, zone, size, boosted = false) {
  if (!Object.hasOwn(WEAPONS, weaponId)) return 0;
  const w = WEAPONS[weaponId];
  const base = Math.round((zone === 'head' ? w.head : zone === 'blast' ? (w.blast ? w.body * 0.45 : 0) : w.body) * (boosted ? BOOST_RATE : 1));
  if (!w.falloff) return base;
  const s = Number.isFinite(size) ? clamp(size, 0, 1) : 0;
  return Math.round(base * clamp(s / 0.6, 0.15, 1)); // 遠いほど弱い
}

export const MAX_PLAYERS = 12;
export const MAX_CAMS = 4; // 監視カメラ役のスマホ
export const TEAMS = { red: '赤チーム', blue: '青チーム' };
/** 勝敗を数える単位。個人戦は本人、チーム戦はチーム。 */
export const sideOf = (player, mode) => (mode === 'team' ? player.team : player.id);
/** まだ立っている陣営。1つ以下になったらラウンド終了(0なら相打ち)。 */
export const sidesAlive = (players, mode) => [...new Set(players.filter((p) => p.alive).map((p) => sideOf(p, mode)))];

/** 開始できない理由。開始できるならnull。 */
export function startBlocker(players, mode, game = 'battle') {
  if (players.length < 2) return '相手を待っています';
  if (game !== 'battle') return null; // 人を見分けない遊びでは、人物検出もチームも服装もいらない
  if (players.some((p) => !p.ready)) return '全員の準備を待っています';
  if (mode === 'team' && new Set(players.map((p) => p.team)).size < 2) return '両チームに1人以上必要です';
  // 向きセンサーが使えない人がいると位置を逆算できないので、服装だけで見分ける
  if (players.length > 2 && players.some((p) => !p.sensor) && players.some((p) => !p.sigs.length)) return '全員の服を登録してください';
  return null;
}

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function makeCode(random = (n) => crypto.getRandomValues(new Uint32Array(1))[0] % n) {
  return Array.from({ length: 6 }, () => ALPHABET[random(ALPHABET.length)]).join('');
}
export function normalizeCode(text) {
  const c = String(text ?? '').normalize('NFKC').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return c.length === 6 && [...c].every((x) => ALPHABET.includes(x)) ? c : null;
}
/** QRから読んだ文字列(招待リンクかコード)から、部屋コードを取り出す。ほかのQRならnull。 */
export function codeFromQr(text) {
  try { const u = new URL(String(text)); return normalizeCode(new URLSearchParams(u.hash.slice(1)).get('room')); } catch { return /^[A-Za-z0-9 -]{6,9}$/.test(text) ? normalizeCode(text) : null; }
}
export const cleanName = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 12) || 'プレイヤー';
