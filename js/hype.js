// 盛り上げ役。連続撃破の表示、レベル、毎日の目標、対戦の成績表。計算はprogress.jsにある。
import { XP, LEVEL_COINS, MULTI_MS, MISSIONS, need, multiName, streakName, dayOf, restoreProgress, gainXp, advance, takeGift } from './progress.js';
import { earn } from './armory.js';
import { sfx } from './audio.js';
import { haptic } from './haptics.js';

const $ = (id) => document.getElementById(id), KEY = 'arsabage.progress';
const el = (tag, cls = '', text = '') => { const x = document.createElement(tag); if (cls) x.className = cls; if (text !== '') x.textContent = text; return x; };
let p = restoreProgress((() => { try { return localStorage.getItem(KEY); } catch { return null; } })(), dayOf());
const save = (next) => { p = next; try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* プライベートモード */ } };
/** 日付をまたいで開きっぱなしのとき、目標を新しくする。 */
const today = () => { const d = dayOf(); if (p.day !== d) save(restoreProgress(JSON.stringify(p), d)); };

export const stats = { shots: 0, hits: 0, heads: 0, dmg: 0, kills: 0, deaths: 0, xp: 0, best: 0 };
let streak = 0, multi = 0, killedAt = -Infinity;
export function resetStats() { for (const k in stats) stats[k] = 0; streak = multi = 0; killedAt = -Infinity; $('hype').replaceChildren(); }
export const level = () => p.level;

/** 画面に一瞬出す知らせ。 */
function pop(cls, big, small = '', ms = 1500) {
  const box = el('div', cls); box.append(el('strong', '', big)); if (small) box.append(el('span', '', small));
  for (const old of $('hype').querySelectorAll(`.${cls.split(' ')[0]}`)) old.remove();
  $('hype').append(box); setTimeout(() => box.remove(), ms);
}
export function gain(xp) {
  stats.xp += xp; const r = gainXp(p, xp); save(r.progress);
  if (r.up) { earn(LEVEL_COINS * r.up); setTimeout(() => { sfx.levelUp(); pop('level', `レベル ${p.level}`, `+${LEVEL_COINS * r.up}コイン`, 2600); }, 500); }
}
/** 毎日の目標を進める。 */
export function mission(id, n = 1) {
  today(); const r = advance(p, id, n); save(r.progress);
  for (const m of r.done) { earn(MISSIONS[m.id].coins); setTimeout(() => { sfx.coin(); sfx.coin(1); pop('goal', '目標達成', `${MISSIONS[m.id].text(m.goal)} +${MISSIONS[m.id].coins}コイン`, 2600); }, 250); }
}
export function onHit(head) { stats.hits++; if (head) { stats.heads++; mission('head'); } mission('hit'); gain(head ? XP.head : XP.hit); }
/** 倒したとき。 */
export function onKill(name, head = false) {
  const now = performance.now(); multi = now - killedAt < MULTI_MS ? multi + 1 : 1; killedAt = now; streak++; stats.kills++; stats.best = Math.max(stats.best, streak);
  const xp = XP.kill + (head ? XP.headKill : 0) + (multi - 1) * 50;
  sfx.kill(multi); haptic(multi > 1 ? 'multi' : 'kill');
  const title = multiName(multi) || streakName(streak) || (head ? 'ヘッドショット' : '撃破');
  pop(`kill${multi > 1 || streak >= 3 ? ' big' : ''}${head ? ' head' : ''}`, title, `${name} +${xp}`, 1700);
  $('hype').dataset.heat = Math.min(3, Math.floor(streak / 3) + (multi > 1 ? 1 : 0));
  const glow = $('glow'); glow.className = ''; void glow.offsetWidth; glow.className = 'show';
  gain(xp); mission('kill'); mission('streak', streak);
}
export function onDeath() { stats.deaths++; streak = 0; multi = 0; $('hype').dataset.heat = 0; }

/* ---------- ホーム ---------- */
export function renderRank() {
  today();
  $('rankLevel').textContent = p.level; $('rankBar').style.setProperty('--v', p.xp / need(p.level)); $('rankNeed').textContent = `次まで ${(need(p.level) - p.xp).toLocaleString('ja-JP')}`;
  const gift = takeGift(p, dayOf()); $('gift').hidden = !gift; if (gift) $('gift').textContent = `${gift.run}日目の贈り物を受け取る +${gift.coins}コイン`;
  $('missions').replaceChildren(...p.missions.map((m) => { const li = el('li', m.paid ? 'done' : ''), bar = el('i'); bar.style.setProperty('--v', m.done / m.goal); li.append(el('span', '', MISSIONS[m.id].text(m.goal)), el('b', '', m.paid ? '達成' : `${m.done} / ${m.goal}`), bar); return li; }));
}
$('gift').onclick = () => { today(); const g = takeGift(p, dayOf()); if (!g) return; save(g.progress); earn(g.coins); for (let i = 0; i < 4; i++) sfx.coin(i); renderRank(); };

/* ---------- 対戦の成績表 ---------- */
/** rows: [{ name, kills, deaths, me, mvp, text }]。list: 撃ち合い以外の遊びで出す成績 */
export function showReport(won, rows, list = null) {
  $('report').hidden = false; $('report').className = won ? 'won' : '';
  const acc = stats.shots ? Math.round((Math.min(stats.hits, stats.shots) / stats.shots) * 100) : 0;
  $('reportStats').replaceChildren(...(list ?? [['撃破', stats.kills], ['与ダメージ', stats.dmg], ['命中率', `${acc}%`], ['頭に命中', stats.heads], ['最大連続', stats.best], ['経験値', `+${stats.xp}`]]).map(([k, v], i) => { const d = el('div'); d.style.setProperty('--i', i); d.append(el('dt', '', k), el('dd', '', v)); return d; }));
  $('reportRows').replaceChildren(...rows.map((r) => { const li = el('li', r.me ? 'me' : ''); li.append(el('span', '', r.name + (r.mvp ? ' MVP' : '')), el('b', '', r.text ?? `${r.kills}撃破 ${r.deaths}退場`)); return li; }));
}
export const hideReport = () => { $('report').hidden = true; };
