// ゲームのルールと当たり判定。DOMに依存しない純粋な関数だけを置く。

export const MAX_HP = 100;
export const COUNTDOWN_MS = 5000;
export const TRADE_WINDOW_MS = 350; // この間に両者が倒れたら相打ち
export const DETECTION_MAX_AGE_MS = 450;

export const WEAPONS = {
  rifle:   { name: 'ライフル',     mag: 30, body: 11, head: 24, interval: 110,  reload: 1900, auto: true,  zoom: 1.6, tolerance: -0.10 },
  shotgun: { name: 'ショットガン', mag: 6,  body: 60, head: 75, interval: 800,  reload: 2400, auto: false, zoom: 1.2, tolerance: 0.15 },
  sniper:  { name: 'スナイパー',   mag: 4,  body: 65, head: 100, interval: 1300, reload: 2700, auto: false, zoom: 3,   tolerance: -0.12 },
};

// 宝箱: 歩いた距離でたまり、開けると装備が1つ出る
export const CHEST_METERS = 15;
export const CHEST_FALLBACK_MS = 35000; // 歩数を測れない端末では時間でたまる
export const CHEST_OPEN_MS = 1300;      // 開けている間は撃てない
export const CHEST_MAX = 3;
export const BOOST_RATE = 1.5;
export const EFFECT_MS = 15000;
export const LOOT = {
  medkit: { name: '回復キット',   note: 'HP +40',              weight: 30 },
  armor:  { name: 'アーマー',     note: 'ダメージを50まで防ぐ', weight: 30 },
  boost:  { name: '強化弾',       note: '15秒間 威力1.5倍',     weight: 18 },
  rapid:  { name: '速射グローブ', note: '15秒間 連射とリロードが速い', weight: 18 },
  legend: { name: '黄金の装備',   note: '全回復 + アーマー + 強化弾', weight: 4 },
};
/** r は0以上1未満の乱数。役に立たない中身(満タン時の回復など)は候補から外す。 */
export function drawLoot(r, { hp, armor }) {
  const pool = Object.entries(LOOT).filter(([id]) => !(id === 'medkit' && hp >= MAX_HP) && !(id === 'armor' && armor >= 50));
  let left = r * pool.reduce((n, [, v]) => n + v.weight, 0);
  for (const [id, v] of pool) if ((left -= v.weight) < 0) return id;
  return pool[pool.length - 1][0];
}
/** アーマーが先に減り、余りがHPに届く。 */
export function applyDamage(hp, armor, dmg) {
  const blocked = Math.min(armor, dmg);
  return { hp: Math.max(0, hp - (dmg - blocked)), armor: armor - blocked };
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * 照準(切り出し画像の中心)に重なっている人物を探す。
 * boxes: [{x,y,w,h,score}] 切り出し画像に対する0〜1の座標。
 * 戻り値: null または {zone:'head'|'body', size, box}。sizeは画面短辺に対する身長の割合。
 */
export function findTarget(boxes, tolerance, zoom) {
  let best = null;
  for (const b of boxes) {
    const pad = b.w * tolerance;
    if (0.5 < b.x - pad || 0.5 > b.x + b.w + pad || 0.5 < b.y || 0.5 > b.y + b.h) continue;
    if (!best || b.score > best.score) best = b;
  }
  if (!best) return null;
  const topVisible = best.y > 0.015; // 上端が切れていると頭の位置が分からない
  const inHead = topVisible && 0.5 < best.y + best.h * 0.16 && Math.abs(0.5 - (best.x + best.w / 2)) < best.w * 0.3;
  return { zone: inHead ? 'head' : 'body', size: clamp(best.h / zoom, 0, 1), box: best };
}

/** 受けるダメージ。撃たれた側の端末が計算する。不正な入力は0。 */
export function damageFor(weaponId, zone, size, boosted = false) {
  if (!Object.hasOwn(WEAPONS, weaponId)) return 0;
  const w = WEAPONS[weaponId];
  const base = Math.round((zone === 'head' ? w.head : w.body) * (boosted ? BOOST_RATE : 1));
  if (weaponId !== 'shotgun') return base;
  const s = Number.isFinite(size) ? clamp(size, 0, 1) : 0;
  return Math.round(base * clamp(s / 0.7, 0.15, 1)); // 遠いほど弱い
}

export const MAX_PLAYERS = 8;
export const TEAMS = { red: '赤チーム', blue: '青チーム' };
/** 勝敗を数える単位。個人戦は本人、チーム戦はチーム。 */
export const sideOf = (player, mode) => (mode === 'team' ? player.team : player.id);
/** まだ立っている陣営。1つ以下になったらラウンド終了(0なら相打ち)。 */
export const sidesAlive = (players, mode) => [...new Set(players.filter((p) => p.alive).map((p) => sideOf(p, mode)))];

/** 開始できない理由。開始できるならnull。 */
export function startBlocker(players, mode) {
  if (players.length < 2) return '相手を待っています';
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
export const cleanName = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 12) || 'プレイヤー';
