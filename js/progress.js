// レベル、毎日の目標、連続撃破の呼び名。画面に依存しない計算だけを置く。
export const XP = { hit: 5, head: 15, kill: 100, headKill: 50, match: 80, win: 150 };
export const LEVEL_COINS = 80;
/** 次のレベルまでに必要な経験値。 */
export const need = (level) => 200 + Math.min(level, 40) * 60;

/** 短い間に続けて倒したとき、倒されずに続けて倒したときの呼び名。 */
export const multiName = (n) => (n < 2 ? '' : ['ダブルキル', 'トリプルキル', 'クアッドキル'][n - 2] ?? '大量撃破');
export const streakName = (n) => (n < 3 ? '' : n < 5 ? '止まらない' : n < 8 ? '無双' : n < 12 ? '伝説' : '神の領域');
export const MULTI_MS = 4500;

/** 毎日の目標。日付から3つ選ぶので、端末を変えても同じ日は同じ。 */
export const MISSIONS = {
  kill:  { text: (n) => `${n}体(人)倒す`, goals: [5, 10, 15], coins: 80 },
  head:  { text: (n) => `頭に${n}回当てる`, goals: [10, 20, 30], coins: 80 },
  hit:   { text: (n) => `${n}発当てる`, goals: [50, 100, 150], coins: 60 },
  chest: { text: (n) => `宝箱を${n}個開ける`, goals: [2, 3, 4], coins: 80 },
  match: { text: (n) => `対戦を${n}回終える`, goals: [1, 2, 3], coins: 100 },
  drill: { text: (n) => `練習を${n}回やり切る`, goals: [1, 2, 3], coins: 60 },
  walk:  { text: (n) => `${n}m歩く`, goals: [100, 200, 300], coins: 100 },
  streak: { text: (n) => `倒されずに${n}連続で倒す`, goals: [3, 4, 5], coins: 100 },
};
export const DAILY_GIFT = [50, 60, 80, 100, 120, 150, 300]; // 続けて遊んだ日数ごと。7日で一周
export const dayOf = (d = new Date()) => d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
const dayBefore = (day) => dayOf(new Date(Math.floor(day / 10000), (Math.floor(day / 100) % 100) - 1, (day % 100) - 1));

export function missionsOf(day) {
  let seed = day % 2147483647; const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647; for (let i = 0; i < 5; i++) random();
  const ids = Object.keys(MISSIONS), out = [];
  while (out.length < 3) { const id = ids.splice(Math.floor(random() * ids.length), 1)[0]; out.push({ id, goal: MISSIONS[id].goals[Math.floor(random() * 3)], done: 0, paid: false }); }
  return out;
}
export const newProgress = (day) => ({ level: 1, xp: 0, day, gift: 0, run: 0, missions: missionsOf(day), best: 0 });

const count = (v, max = 1e9) => (Number.isFinite(v) && v >= 0 ? Math.min(max, Math.floor(v)) : 0);
/** 保存データを読み戻し、日付が変わっていれば目標を新しくする。 */
export function restoreProgress(text, day) {
  const p = newProgress(day); let d;
  try { d = JSON.parse(text); } catch { return p; }
  if (!d || typeof d !== 'object') return p;
  p.level = Math.max(1, count(d.level, 999)); p.xp = Math.min(count(d.xp), need(p.level) - 1); p.best = count(d.best); p.gift = count(d.gift); p.run = count(d.run);
  if (d.day === day && Array.isArray(d.missions)) p.missions.forEach((m) => { const s = d.missions.find((x) => x?.id === m.id); if (s) { m.done = Math.min(m.goal, count(s.done)); m.paid = s.paid === true; } });
  return p;
}
/** 経験値を足す。戻り値のupは上がったレベルの数。 */
export function gainXp(p, xp) {
  let { level } = p, left = p.xp + Math.max(0, Math.round(xp)), up = 0;
  while (left >= need(level)) { left -= need(level); level++; up++; }
  return { progress: { ...p, level, xp: left }, up };
}
/** 目標を進める。戻り値のdoneは、いま達成したもの。streakは最高記録で数える。 */
export function advance(p, id, n = 1) {
  const done = [], missions = p.missions.map((m) => {
    if (m.id !== id || m.paid) return m;
    const next = { ...m, done: Math.min(m.goal, id === 'streak' ? Math.max(m.done, n) : m.done + n) };
    if (next.done >= next.goal) { next.paid = true; done.push(next); }
    return next;
  });
  return { progress: { ...p, missions }, done };
}
/** 1日1回の贈り物。もう受け取っていればnull。 */
export function takeGift(p, day) {
  if (p.gift === day) return null;
  const run = p.gift === dayBefore(day) ? p.run + 1 : 1;
  return { progress: { ...p, gift: day, run }, coins: DAILY_GIFT[(run - 1) % DAILY_GIFT.length], run };
}
