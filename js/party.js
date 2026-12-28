// 部屋で遊ぶミニゲーム(協力ゾンビ、ガンマン、エイム対決)の進行。
// 審判は部屋主。ルールはdrill.jsとduel.jsにあり、ここは端末どうしのやり取りと画面への知らせをつなぐ。
import { AIMS, drillCoins } from './drill.js';
import { GAMES, DUEL_AIMS, DUEL_SECONDS, judgeDraw, judgeScore, seeded } from './duel.js';
import { sfx } from './audio.js';
import { haptic } from './haptics.js';

const SHARE = 100, SCORE_EVERY = 400; // 様子を送る間隔(ms)
const seconds = (ms) => `${(ms / 1000).toFixed(2)}秒`;

export class Party {
  #io; #shots = {}; #set = new Set(); #points = {}; #ended = new Set(); #events = []; #sentAt = 0; #movedAt = 0; #steady = false; #closed = false; #moved = false;
  heardAt = 0; points = {}; best = null; // points: 全員の得点(エイム対決)、best: この対戦での自分の最高
  /** io: { S, training, toHost, announce, later, banner, name, finish(winner, note), over(m), start } */
  constructor(io) { this.#io = io; }
  get #host() { return this.#io.S.role === 'host'; }
  get #ids() { return this.#io.S.players.map((p) => p.id); }

  /** 部屋主: 1回分の条件を決める。 */
  deal(game, pick) {
    this.#shots = {}; this.#set.clear(); this.#points = {}; this.#ended.clear(); this.#steady = this.#closed = false; // ほかの端末が先に始めても取りこぼさないよう、配る前に空にする
    if (game !== 'aim') return {};
    return { aim: DUEL_AIMS.includes(pick) ? pick : DUEL_AIMS[Math.floor(Math.random() * DUEL_AIMS.length)], seed: Math.floor(Math.random() * 2 ** 31) };
  }
  /** 始まりの知らせから、この端末で動かす内容を作る。 */
  options(m) {
    const { S, training } = this.#io;
    this.heardAt = performance.now() + 5000; this.#events = []; this.#moved = false; this.points = {}; if (S.round === 1) this.best = null;
    if (S.game === 'zombie') return ['zombie', { ids: this.#ids, self: S.myId, mirror: !this.#host, all: S.players.every((p) => p.sensor), names: S.far ? Object.fromEntries(S.players.map((p) => [p.id, p.name])) : null }];
    if (S.game === 'aim') return ['range', { aim: DUEL_AIMS.includes(m.aim) ? m.aim : 'grid', dist: 5, seconds: DUEL_SECONDS, random: seeded(Number(m.seed) || 1) }];
    return ['duel', { moves: training.pose.sensed, rivals: S.far ? S.players.filter((p) => p.id !== S.myId).map(({ id, name }) => ({ id, name })) : null }];
  }
  /** カウントダウンの間に出す説明。 */
  get hint() {
    const { S, training } = this.#io;
    if (S.game === 'zombie') return S.far ? '好きな方向を正面にして構える' : '全員で横に並び、同じ方向を向く';
    if (S.game === 'aim') return `${S.target}本先取 ・ ${training.drill.spec.name}: ${training.drill.hold ? '球に照準を合わせ続ける' : '出てくる球を撃つ'}`;
    return '';
  }

  /* ---------- 毎コマ ---------- */
  tick(now, events) {
    const { S, training, toHost, announce } = this.#io, d = training.drill;
    if (S.phase !== 'fight') return;
    if (d.kind === 'zombie') {
      if (S.far && d.me) { const yaw = training.pose.yaw; if (Math.abs(Math.atan2(Math.sin(yaw - d.me.h), Math.cos(yaw - d.me.h))) > 0.08) { if (this.#host || now - this.#movedAt >= SHARE) { d.me.h = yaw; this.#moved = true; } } }
      if (this.#host) {
        this.#events.push(...events);
        if (now - this.#sentAt >= SHARE || d.over) { this.#sentAt = now; const e = this.#events; this.#events = []; announce({ t: 'zs', p: d.pack(), e }); }
      } else if (this.#moved && now - this.#movedAt >= SHARE && d.me) { this.#moved = false; this.#movedAt = now; toHost({ t: 'zme', x: d.me.x, z: d.me.z, h: d.me.h }); }
    } else if (d.kind === 'range' && (now - this.#sentAt >= SCORE_EVERY)) { this.#sentAt = now; toHost({ t: 'pt', s: Math.round(d.score) }); }
    else if (d.kind === 'duel') d.look(now, training.pose.actual);
  }
  walked() { this.#moved = true; }
  /** この端末のエイム練習が終わった。 */
  rangeOver(d) { this.best = Math.max(this.best ?? 0, Math.round(d.score)); this.#io.toHost({ t: 'pt', s: Math.round(d.score), end: true }); }
  /** 早撃ちの状態が変わった。 */
  duelEvent(type) {
    const { training, toHost, banner } = this.#io, d = training.drill;
    if (type === 'set' || type === 'unset') { toHost({ t: 'set', on: type === 'set' }); if (type === 'set') { sfx.tick(); haptic('tick'); } }
    if (type === 'signal') { sfx.bell(); haptic('go'); banner('撃て!'); }
    if (type === 'drew') { if (d.ms !== null) this.best = Math.min(this.best ?? Infinity, d.ms); banner(d.foul ? '反則' : d.ms === null ? '時間切れ' : seconds(d.ms), d.foul ? '合図の前に動いた' : ''); if (d.foul) { sfx.lose(); haptic('lose'); } toHost({ t: 'drew', ms: d.ms, foul: d.foul }); }
  }
  /** 画面の上に出す、いま何をするか。 */
  get status() {
    const { S, training } = this.#io, d = training.drill;
    if (d.kind !== 'duel' || S.phase !== 'fight') return '';
    return { face: S.far ? '好きな方向にスマホを向けて、FIREを押す' : 'スマホを相手に向けて、FIREを押す', lower: 'スマホを下に向けて待つ', set: '全員が下げるのを待っています', wait: '合図を待つ…', draw: '構えて撃つ!', done: '相手を待っています' }[d.state];
  }
  /** 先頭の相手と得点(エイム対決)。 */
  get rival() { const { S, name } = this.#io, l = this.#ids.filter((id) => id !== S.myId).sort((a, b) => (this.points[b] ?? 0) - (this.points[a] ?? 0)); return { name: l.length ? name(l[0]) : '', score: this.points[l[0]] ?? 0 }; }

  /* ---------- 部屋主が受け取る ---------- */
  hear(from, m) {
    const { S, training, announce, later } = this.#io, d = training.drill;
    if (!['countdown', 'fight', 'result'].includes(S.phase) || this.#closed || !this.#ids.includes(from)) return;
    if (S.game === 'zombie' && d?.kind === 'zombie') {
      if (m.t === 'zme') d.stand(from, m.x, m.z, m.h);
      if (m.t === 'zhit' && S.phase === 'fight') d.strike(from, m.id, m.zone, m.weapon);
    } else if (S.game === 'gunman') {
      if (m.t === 'set') { if (m.on === true) this.#set.add(from); else this.#set.delete(from); this.#ready(); }
      if (m.t === 'drew' && !this.#shots[from]) {
        this.#shots[from] = { ms: Number.isFinite(m.ms) && m.ms >= 0 ? m.ms : null, foul: m.foul === true };
        if (S.far && this.#shots[from].ms !== null) announce({ t: 'shot', id: from });
        if (this.#shots[from].ms !== null) later(() => this.#settle(true), 2500); // 先に撃った人がいたら、長くは待たない
        this.#settle();
      }
    } else if (S.game === 'aim' && m.t === 'pt' && !this.#ended.has(from)) {
      this.#points[from] = Math.max(0, Math.min(1e6, Number(m.s) || 0));
      if (m.end === true) { this.#ended.add(from); later(() => this.#settle(true), 5000); this.#settle(); }
      if (!this.#closed && (from === S.myId || m.end === true)) announce({ t: 'pts', l: { ...this.#points } });
    }
  }
  #ready() {
    if (this.#steady || !this.#ids.every((id) => this.#set.has(id))) return;
    this.#steady = true; this.#io.announce({ t: 'steady', wait: Math.round(1800 + Math.random() * 3700) });
  }
  #settle(late = false) {
    const { S, finish, name } = this.#io, ids = this.#ids; if (this.#closed || !this.#host || !['fight', 'result'].includes(S.phase)) return;
    let r = null, note = '';
    if (S.game === 'gunman') { r = judgeDraw(ids, this.#shots, late); note = ids.map((id) => { const s = this.#shots[id]; return `${name(id)} ${!s ? '-' : s.foul ? '反則' : s.ms === null ? '時間切れ' : seconds(s.ms)}`; }).join(' ・ '); }
    if (S.game === 'aim' && (late || ids.every((id) => this.#ended.has(id)))) { r = judgeScore(ids, this.#points); note = [...ids].sort((a, b) => (this.#points[b] ?? 0) - (this.#points[a] ?? 0)).slice(0, 5).map((id) => `${name(id)} ${Math.round(this.#points[id] ?? 0)}点`).join(' ・ '); }
    if (!r) return;
    this.#closed = true; finish(r.winner, note);
  }
  /** 部屋主: 途中で抜けた人がいる。 */
  left(id) { this.#set.delete(id); delete this.#shots[id]; delete this.#points[id]; this.#ended.delete(id); if (this.#io.S.game === 'gunman') this.#ready(); this.#settle(); }

  /* ---------- 全員が受け取る ---------- */
  receive(m, onEvents) {
    const { S, training } = this.#io, d = training.drill; if (!d) return;
    if (m.t === 'zs' && d.kind === 'zombie' && d.mirror) {
      this.heardAt = performance.now();
      d.apply(m.p); const list = (Array.isArray(m.e) ? m.e : []).filter((e) => e && typeof e === 'object').slice(0, 40);
      if (list.some((e) => e.type === 'end')) d.over = true;
      onEvents(list);
    }
    if (m.t === 'steady' && d.kind === 'duel') d.steady(Math.max(500, Math.min(8000, Number(m.wait) || 2000)), performance.now());
    if (m.t === 'shot' && d.kind === 'duel' && m.id !== S.myId && d.shot(String(m.id))) sfx.battle();
    if (m.t === 'pts' && m.l && typeof m.l === 'object') this.points = Object.fromEntries(Object.entries(m.l).map(([k, v]) => [k, Number(v) || 0]));
  }
  /** 協力ゾンビの成績。 */
  report(d) {
    const { S, name } = this.#io, coins = drillCoins(d), rows = d.men.map((m) => ({ name: name(m.id), me: m.id === S.myId, score: m.score, text: `${m.kills}体 ${m.score}点` })).sort((a, b) => b.score - a.score); if (rows[0]?.score) rows[0].mvp = true;
    return { coins, rows, title: `ウェーブ${d.wave}まで ・ ${Math.round(d.score).toLocaleString('ja-JP')}点`, stats: [['ウェーブ', d.wave], ['全員で倒した数', d.kills], ['自分が倒した数', d.me?.kills ?? 0], ['命中率', `${Math.round(d.accuracy * 100)}%`], ['頭に命中', d.heads], ['コイン', `+${coins}`]] };
  }
  /** 1対1系の成績。 */
  stats(reward) {
    const { S } = this.#io;
    return [S.game === 'gunman' ? ['自分の最速', this.best === null ? '-' : seconds(this.best)] : ['自分の最高得点', this.best ?? 0], ['取った本数', S.score[S.myId] ?? 0], ['コイン', `+${reward}`]];
  }
}
export const aimLabel = (id) => AIMS[id]?.name ?? 'おまかせ';
export { GAMES };
