// 部屋で遊ぶミニゲームのルール。早撃ち(ガンマン)の1回分と、勝敗の決め方。画面には依存しない。
export const GAMES = {
  battle: { name: 'サバゲー', note: 'カメラに映った相手を撃ち合う、いつもの対戦。' },
  zombie: { name: '協力ゾンビ', note: '全員で同じゾンビと戦う。歩くと、歩いた分だけゾンビから離れられる。倒れても、仲間がそのウェーブを倒しきれば戻ってくる。広くて物のない場所で、周りを見ながら。', far: 'それぞれの場所で、画面に出る仲間と同じゾンビと戦う。歩くと、歩いた分だけゾンビから離れられる。倒れても、仲間がそのウェーブを倒しきれば戻ってくる。広くて物のない場所で、周りを見ながら。' },
  gunman: { name: 'ガンマン', note: '向かい合って、スマホを下げて待つ。合図が鳴ったら構えて、相手を先に撃った人の勝ち。合図の前に動いたら反則負け。', far: '画面の中に立つ相手と勝負。スマホを下げて待ち、合図が鳴ったら構えて、先に撃った人の勝ち。合図の前に動いたら反則負け。' },
  aim: { name: 'エイム対決', note: '全員が同じ条件で、30秒の的撃ち。得点がいちばん高い人の勝ち。離れた場所にいても遊べる。' },
};
export const cleanGame = (v) => (typeof v === 'string' && Object.hasOwn(GAMES, v) ? v : 'battle');
/** エイム対決の種目。横に動く必要があるものは入れない。 */
export const DUEL_AIMS = ['grid', 'spider', 'motion', 'reflex', 'track', 'swap'];
export const DUEL_SECONDS = 30;
export const MINI_REWARD = { match: 20, win: 30 }; // 短く終わるので、対戦より少なくする

/** 種を渡すと、どの端末でも同じ並びになる乱数。 */
export function seeded(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

const DEG = Math.PI / 180;
export const LOWERED = -40 * DEG, RAISED = -25 * DEG, EARLY = -15 * DEG; // スマホの上下の向き。下げた、上げかけた、合図の前に構えた
export const CONE = 10 * DEG;     // 相手の方向から、これ以内なら命中
export const CONE_FAR = 7 * DEG;  // 画面の中の人物を狙うとき
const AWAY = 4, CHEST = 1.25, EYES = 1.45; // 離れた相手を立たせる距離、狙う高さ、自分の目の高さ(m)
export const NO_SENSOR = 400;     // 構える動きを測れない端末に足す時間(ms)
export const GIVE_UP = 6000;
const HOLD = 350, GRACE = 500;    // 下げたまま保つ時間、合図待ちに入ってから反則を見始めるまで
const angle = (a, b) => Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])));

/**
 * 早撃ち1回分。時刻(ms)はその端末のもの。合図も撃った時刻も自分の端末で測るので、通信の遅れで損をしない。
 * state: face(相手に向けて撃つ) → lower(下げる) → set(全員を待つ) → wait(合図を待つ) → draw(撃つ) → done
 */
export class Draw {
  kind = 'duel'; key = 'duel'; targets = []; walls = []; score = 0; time = 0; over = false; state = 'face'; ms = null; foul = false; events = [];
  #low = null; #goAt = 0; #from = 0; #next = 0;
  /** rivals: 離れた場所で遊ぶときの相手([{ id, name }])。画面の中に立たせる。 */
  constructor({ moves = true, rivals = null } = {}) { this.moves = moves; this.people = (rivals ?? []).map((r, i) => ({ ...r, look: i, x: 0, z: -AWAY, face: 0, up: 0, down: false, shots: 0 })); this.#seat([0, 0, -1]); }
  /** 相手を、向いている方向の4m先に並べる。 */
  #seat(dir) {
    const n = this.people.length, yaw = Math.atan2(dir[0], -dir[2]), gap = Math.min(18, 150 / Math.max(1, n)) * DEG;
    this.people.forEach((p, i) => { const a = yaw + (i - (n - 1) / 2) * gap; p.x = Math.sin(a) * AWAY; p.z = -Math.cos(a) * AWAY; p.face = -a; });
  }
  /** 相手が撃った。 */
  shot(id) { const p = this.people.find((o) => o.id === id); if (p) { p.up = 1; p.shots++; } return !!p; }
  /** 勝敗がついた。負けた人は倒れる。 */
  finish(winner) { for (const p of this.people) if (winner !== null) { p.down = p.id !== winner; if (!p.down) p.up = 1; } }
  leave(id) { this.people = this.people.filter((p) => p.id !== id); }
  emit(type) { this.events.push({ type }); }
  drain() { const e = this.events; this.events = []; return e; }
  #done(ms, foul = false) { this.state = 'done'; this.ms = ms; this.foul = foul; this.emit('drew'); }
  /** 部屋主の「全員そろった」。wait: 合図までの時間(ms)。 */
  steady(wait, now) { if (this.state === 'set' || this.state === 'lower') { this.state = 'wait'; this.#from = now + GRACE; this.#goAt = now + wait; } }
  look(now, dir) {
    const up = Math.asin(Math.max(-1, Math.min(1, dir[1])));
    if (this.state === 'face') this.#seat(dir);
    if (this.state === 'lower') {
      if (up > LOWERED) this.#low = null; else this.#low ??= now;
      if (!this.moves || (this.#low !== null && now - this.#low >= HOLD)) { this.state = 'set'; this.emit('set'); }
    } else if (this.state === 'set' && this.moves && up > RAISED) { this.state = 'lower'; this.#low = null; this.emit('unset'); }
    else if (this.state === 'wait') {
      if (now >= this.#goAt) { this.state = 'draw'; this.signal = now; this.emit('signal'); }
      else if (this.moves && now >= this.#from && up > EARLY) this.#done(null, true);
    } else if (this.state === 'draw' && now - this.signal > GIVE_UP) this.#done(null);
  }
  /** 引き金。now: 指で押した時刻。結果は 'home' | 'foul' | 'hit' | 'miss' | null。 */
  fire(now, dir) {
    if (this.state === 'face') { if (this.moves && Math.abs(dir[1]) > 0.6) return null; this.#seat(dir); this.homes = this.people.length ? this.people.map((p) => { const v = [p.x, CHEST - EYES, p.z], l = Math.hypot(...v); return v.map((a) => a / l); }) : [[...dir]]; this.state = 'lower'; return 'home'; }
    if (this.state === 'wait' || (this.state === 'draw' && now < this.signal)) { this.#done(null, true); return 'foul'; }
    if (this.state !== 'draw' || now < this.#next) return null;
    this.#next = now + 300;
    if (this.moves && !this.aimed(dir)) return 'miss';
    this.#done(Math.round(now - this.signal) + (this.moves ? 0 : NO_SENSOR)); return 'hit';
  }
  aimed(dir) { return this.state === 'draw' && !!this.homes?.some((h) => angle(dir, h) <= (this.people.length ? CONE_FAR : CONE)); }
}

/**
 * 早撃ちの勝敗。shots: 人ごとの { ms, foul }、ids: 参加者。
 * 決まらなければnull、決まったら { winner }(引き分けはwinner: null)。late: もう待たない。
 */
export function judgeDraw(ids, shots, late = false) {
  const left = ids.filter((id) => !shots[id]), hits = ids.filter((id) => Number.isFinite(shots[id]?.ms)).sort((a, b) => shots[a].ms - shots[b].ms);
  if (left.length === 1 && !hits.length && ids.length > 1 && ids.every((id) => id === left[0] || shots[id].foul)) return { winner: left[0] }; // 残り全員の反則
  if (left.length && !late) return null;
  return { winner: hits.length && (hits.length === 1 || shots[hits[0]].ms < shots[hits[1]].ms) ? hits[0] : null };
}
/** 得点の勝敗。同点は引き分け。 */
export function judgeScore(ids, points) {
  const l = ids.map((id) => ({ id, p: Number(points[id]) || 0 })).sort((a, b) => b.p - a.p);
  return { winner: l.length === 1 || (l.length && l[0].p > l[1].p) ? l[0].id : null };
}
