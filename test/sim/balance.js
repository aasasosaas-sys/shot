// 武器どうしの撃ち合いを模擬して、強さの偏りを調べる。照準の揺れ方は仮定で、実測ではない。
// 使い方: node test/sim/balance.js
import { WEAPONS, MAX_HP, damageFor, addRecoil, easeRecoil } from '../../js/rules.js';

export function rng(seed) { return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
// size: 画面に対する身長、sway: 体の幅を1としたときの照準のぶれ
export const RANGES = { 近い: { size: 0.9, sway: 0.42 }, 中間: { size: 0.5, sway: 0.65 }, 遠い: { size: 0.25, sway: 1.1 } };
const STEP = 10;

function shooter(id, range, random) {
  const w = WEAPONS[id], gauss = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  const sway = range.sway / Math.sqrt(w.zoom), keep = Math.exp(-STEP / 350), push = sway * Math.sqrt(1 - keep * keep);
  let x = gauss() * sway, y = gauss(), next = 250 + random() * 250 + (w.spin ?? 0), ammo = w.mag, left = 0, waited = 0;
  const kick = { x: 0, y: 0 }, flying = [], HOLD = 0.5; // 反動の半分は、手で抑え込めるとみなす
  return (t) => {
    x = x * keep + gauss() * push; y = y * keep + gauss() * Math.sqrt(1 - keep * keep);
    easeRecoil(kick, STEP / 1000);
    const px = x + (kick.x * HOLD) / (range.size * 0.4), py = y + (kick.y * HOLD) / (range.size * 0.31), landed = flying.length && flying[0] <= t ? (flying.shift(), judge(px, py)) : 0;
    if (t < next || ammo <= 0) return landed;
    const reach = 0.5 + w.tolerance;
    // 単発の武器は、合ったと思ってから撃つ(最大0.6秒待つ)
    if (!w.auto && !left && (Math.abs(px) > reach * 0.9 || kick.y > w.recoil[0] * 0.5) && (waited += STEP) < 600) return landed;
    waited = 0; ammo--;
    if (w.burst) left = (left || w.burst) - 1;
    next = t + (w.burst && !left ? w.rest : w.interval) + (w.auto || left ? 0 : 40 + random() * 60);
    if (!ammo) { if (w.limited) { ammo = 0; next = Infinity; } else { ammo = w.mag; left = 0; next = t + w.reload + 250; } }
    addRecoil(kick, id, random, 0.8);
    if (w.flight) { flying.push(t + w.flight); return landed; }
    return landed + judge(px, py);
  };
  function judge(px, py) {
    if (Math.abs(px) > 0.5 + w.tolerance || (py > 1.7 && y <= 1.7)) return 0; // 反動で頭の上を抜けた
    return damageFor(id, Math.abs(px) < 0.3 && py > 1.1 ? 'head' : 'body', range.size);
  }
}
/** aがbに勝つ割合。引き分けは半分。限定武器を撃ち切ったらライフルに戻る。 */
export function duel(a, b, range, n, random) {
  let won = 0;
  for (let i = 0; i < n; i++) {
    const s = [shooter(a, range, random), shooter(b, range, random)]; let ha = MAX_HP, hb = MAX_HP;
    for (let t = 0; t < 30000 && ha > 0 && hb > 0; t += STEP) { const da = s[0](t), db = s[1](t); hb -= da; ha -= db; }
    won += ha > 0 && hb <= 0 ? 1 : ha <= 0 && hb > 0 ? 0 : 0.5;
  }
  return won / n;
}
/** 弾倉1つで倒せる平均人数(中間の距離)。 */
export function killsPerMag(id, n, random) {
  let kills = 0; const w = WEAPONS[id];
  for (let i = 0; i < n; i++) { const s = shooter(id, RANGES.中間, random); let hp = MAX_HP; for (let t = 0; t < 60000; t += STEP) { hp -= s(t); if (hp <= 0) { kills++; hp = MAX_HP; } if (!w.limited && t > w.interval * w.mag) break; } }
  return kills / n;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const random = rng(1), base = Object.keys(WEAPONS).filter((id) => !WEAPONS[id].limited), pct = (v) => `${Math.round(v * 100)}%`.padStart(5);
  console.log('最初からの武器を相手にした平均勝率(近い / 中間 / 遠い / 平均)と、限定武器1丁で倒せる人数');
  for (const id of Object.keys(WEAPONS)) {
    const foes = base.filter((b) => b !== id), r = Object.values(RANGES).map((g) => foes.reduce((s, f) => s + duel(id, f, g, 500, random), 0) / foes.length);
    console.log(id.padEnd(9), r.map(pct).join(' '), '|', pct(r.reduce((a, b) => a + b) / 3), WEAPONS[id].limited ? `  ${killsPerMag(id, 400, random).toFixed(1)}人` : '');
  }
}
