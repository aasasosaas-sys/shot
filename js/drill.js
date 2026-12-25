// 練習モードのルール。エイム練習とゾンビ。画面にも3Dにも依存しない。
// 座標は、目の高さから見て x=右, y=床からの高さ, z=手前(m)。正面は -z。
import { WEAPONS, damageFor, MAX_HP } from './rules.js';

export const EYE = 1.45;          // 床から目(スマホ)までの高さの想定
export const RANGE_SECONDS = 60;
export const DISTANCES = { 5: 1, 10: 1.5, 20: 2.2 }; // 距離(m)と得点の倍率
/** エイム練習の種目。r: 球の半径(m)、par: コイン1枚あたりの得点、hold: 撃たずに照準を合わせ続ける種目。 */
export const AIMS = {
  grid:   { name: 'グリッド',     type: 'フリック', r: 0.24, par: 395, note: '3つの球を好きな順に撃つ。撃つとすぐ次が出る。速く正確に照準を動かす基本の練習。' },
  spider: { name: 'スパイダー',   type: 'フリック', r: 0.24, par: 410, note: '中央の球と、周りに出る球を交互に撃つ。大きく振って止める練習。' },
  micro:  { name: 'マイクロ',     type: 'フリック', r: 0.13, par: 545, note: '小さい球が中央のすぐ近くに出る。最後の細かい調整の練習。' },
  motion: { name: 'モーション',   type: 'フリック', r: 0.24, par: 415, note: '動き続ける球を撃つ。動きを読んでタイミングを合わせる練習。' },
  reflex: { name: '反応',         type: 'フリック', r: 0.26, par: 125,  note: '球がいつ、どこに出るか分からない。約1秒で消える前に撃つ。' },
  track:  { name: 'トラッキング', type: '追いかけ', r: 0.27, par: 240, hold: true, note: '不規則に左右へ動く球に、照準を合わせ続ける。撃たなくていい。' },
  swap:   { name: 'スイッチ',     type: '切り替え', r: 0.27, par: 280, hold: true, note: '照準を合わせている間だけ球が削れる。壊したらすぐ次の球へ。撃たなくていい。' },
  cover:  { name: '物陰',         type: '横移動',   r: 0.26, par: 195, note: '球が壁に隠れる。自分が横に動くと、壁の横から狙える。待っていても、ときどき出てくる。' },
};
export const SHOT_EVERY = 120;    // エイム練習での発射間隔(ms)。どの銃でも同じ条件にする
const MISS = 50, HP = 0.65, REFLEX_LIFE = 1.15;

export const ZOMBIES = {
  walker: { hp: 60, speed: 0.42, bite: 12, points: 100, scale: 1 },
  runner: { hp: 40, speed: 0.85, bite: 9, points: 140, scale: 0.94 },
  brute:  { hp: 210, speed: 0.33, bite: 26, points: 350, scale: 1.22 },
};
export const REACH = 1.05;        // ここまで来たら襲ってくる(m)
const RISE = 1.3, REST = 3.5, MAX_ALIVE = 5, BITE_EVERY = 1.4;

/** もらえるコイン。対戦より稼げすぎないように上限を置く。 */
export function drillCoins(d) {
  return d.kind === 'range' ? Math.min(60, Math.floor(d.score / AIMS[d.aim].par)) : Math.min(250, Math.floor(d.score / 70));
}
export const BEST_BONUS = 20;     // 最後まで遊んで自己ベストを更新したとき

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** 視線が点の横を通るときの、最も近い距離と、そこまでの奥行き。 */
function pass(eye, dir, p) {
  const v = sub(p, eye), t = dot(v, dir);
  return { t, miss: Math.sqrt(Math.max(0, dot(v, v) - t * t)) };
}
/** 縦の線分(y0〜y1)に視線がどれだけ近づくか。 */
function passPost(eye, dir, x, z, y0, y1) {
  const vx = x - eye[0], vz = z - eye[2], flat = dir[0] ** 2 + dir[2] ** 2;
  if (flat < 1e-6) return { t: -1, miss: 99, y: 0 };
  const t = (vx * dir[0] + vz * dir[2]) / flat, y = eye[1] + dir[1] * t, cy = Math.min(y1, Math.max(y0, y));
  return { ...pass(eye, dir, [x, cy, z]), y };
}
/** 散らばる武器ほど、少し外しても当たる(ラジアン)。 */
const spread = (id) => Math.max(0, WEAPONS[id].tolerance + 0.12) * 0.06;

class Drill {
  time = 0; score = 0; shots = 0; hits = 0; heads = 0; streak = 0; bestStreak = 0; over = false; events = [];
  constructor(random) { this.random = random; this.nextId = 1; }
  emit(type, more = {}) { this.events.push({ type, ...more }); }
  /** たまった出来事を取り出す。 */
  drain() { const e = this.events; this.events = []; return e; }
  get accuracy() { return this.shots ? this.hits / this.shots : 0; }
}

const DEG = Math.PI / 180;
/** エイム練習。球は正面の方向(a: 右, b: 上、ラジアン)と距離で置く。 */
export class Range extends Drill {
  kind = 'range'; targets = []; walls = []; expired = 0; onTime = 0; lastHit = 0; waits = []; off = []; #turn = 0; #wait = 0;
  constructor({ dist = 5, aim = 'grid', random = Math.random } = {}) {
    super(random);
    this.dist = Object.hasOwn(DISTANCES, dist) ? Number(dist) : 5; this.aim = Object.hasOwn(AIMS, aim) ? aim : 'grid';
    this.key = `aim-${this.aim}-${this.dist}`; this.spec = AIMS[this.aim]; this.hold = !!this.spec.hold;
    if (this.aim === 'cover') this.walls = [-17, 0, 17].map((d) => { const near = Math.min(this.dist / 2, 3), k = near / this.dist; return { a: d * DEG, x: Math.sin(d * DEG) * near, z: -Math.cos(d * DEG) * near, w: Math.max(0.5, 2 * (this.spec.r + 0.14) * k), h: 2.1 }; });
    for (let i = 0; i < ({ grid: 3, swap: 3, cover: 3, reflex: 0 }[this.aim] ?? 1); i++) this.#spawn();
    this.#wait = 0.8;
  }
  get left() { return Math.max(0, RANGE_SECONDS - this.time); }
  /** 合わせ続ける種目では、照準が合っていた時間の割合。 */
  get accuracy() { return this.hold ? (this.time ? this.onTime / this.time : 0) : super.accuracy; }
  #between(lo, hi) { return lo + this.random() * (hi - lo); }
  #spawn(last = null) {
    const t = { id: this.nextId++, a: 0, b: 0, r: this.spec.r, born: this.time, down: 0, hp: 1, va: 0, vb: 0, turnAt: 0, on: false }, sign = () => (this.random() < 0.5 ? -1 : 1);
    if (this.aim === 'grid') { // 5×3のます目。いま出ている場所と、撃ったばかりの場所は避ける
      const used = [...this.targets.filter((o) => !o.down), last].filter(Boolean).map((o) => o.cell), free = Array.from({ length: 15 }, (_, i) => i).filter((i) => !used.includes(i));
      t.cell = free[Math.floor(this.random() * free.length)]; t.a = ((t.cell % 5) - 2) * 5.6 * DEG; t.b = (Math.floor(t.cell / 5) - 1) * 5.6 * DEG;
    } else if (this.aim === 'spider' || this.aim === 'micro') {
      if (this.#turn++ % 2) { const small = this.aim === 'micro', angle = this.random() * Math.PI * 2, far = small ? this.#between(2.2, 4.6) : this.#between(10, 16); t.a = Math.cos(angle) * far * DEG; t.b = Math.sin(angle) * far * (small ? 1 : 0.55) * DEG; if (!small) t.r *= this.#between(0.75, 1.25); }
    } else if (this.aim === 'motion') { t.a = this.#between(-10, 10) * DEG; t.b = this.#between(-5, 5) * DEG; const angle = this.random() * Math.PI * 2, v = this.#between(5, 10) * DEG; t.va = Math.cos(angle) * v; t.vb = Math.sin(angle) * v * 0.6; }
    else if (this.aim === 'reflex') { t.a = this.#between(-14, 14) * DEG; t.b = this.#between(-7, 7) * DEG; }
    else if (this.aim === 'track') t.va = sign() * 8 * DEG;
    else if (this.aim === 'swap') {
      for (let i = 0; i < 12; i++) { t.a = this.#between(-14, 14) * DEG; t.b = this.#between(-6, 6) * DEG; if (this.targets.every((o) => o.down || Math.hypot(o.a - t.a, o.b - t.b) > 6.5 * DEG)) break; }
      t.va = sign() * this.#between(1.5, 4) * DEG;
    } else { const used = this.targets.filter((o) => !o.down).map((o) => o.wall), free = [0, 1, 2].filter((i) => !used.includes(i)); t.wall = free[Math.floor(this.random() * free.length)]; t.phase = this.random() * 4.4; t.dir = sign(); t.high = this.#between(1.05, 1.8); }
    this.targets.push(t); this.#move(t, 0);
  }
  #move(t, dt) {
    if (this.aim === 'track') { // 向きを変える間隔と速さを、読めないように変え続ける
      if (this.time >= t.turnAt) { t.turnAt = this.time + this.#between(0.35, 1.4); t.want = -Math.sign(t.want ?? t.va) * this.#between(5, 12) * DEG; if (Math.abs(t.a) > 10 * DEG) t.want = -Math.sign(t.a) * Math.abs(t.want); }
      t.va += (t.want - t.va) * Math.min(1, dt * 9); t.b = Math.sin(this.time * 0.7) * 2.2 * DEG;
    }
    t.a += t.va * dt; if (this.aim !== 'track') t.b += t.vb * dt;
    const [A, B] = [15 * DEG, 7.5 * DEG]; if (Math.abs(t.a) > A) { t.a = Math.sign(t.a) * A; t.va = -Math.sign(t.a) * Math.abs(t.va); t.want = t.va; } if (Math.abs(t.b) > B) { t.b = Math.sign(t.b) * B; t.vb = -Math.sign(t.b) * Math.abs(t.vb); }
    let off = 0;
    if (this.aim === 'cover') {
      const w = this.walls[t.wall], out = (w.w / 2) * (this.dist / Math.hypot(w.x, w.z)) + t.r * 0.9, p = (this.time - t.born + t.phase) % 4.4;
      off = t.dir * out * Math.min(1, Math.max(0, Math.min((p - 2.4) / 0.35, (4.1 - p) / 0.3))); t.a = w.a;
    }
    t.x = Math.sin(t.a) * this.dist + Math.cos(t.a) * off; t.z = -Math.cos(t.a) * this.dist + Math.sin(t.a) * off; t.y = t.high ?? EYE + Math.tan(t.b) * this.dist;
  }
  update(dt, eye = [0, EYE, 0], dir = [0, 1, 0]) {
    if (this.over) return;
    this.time += dt;
    for (const t of this.targets) if (!t.down) this.#move(t, dt);
    if (this.hold) this.#drain(dt, eye, dir);
    if (this.aim === 'reflex') {
      const t = this.targets.find((o) => !o.down);
      if (t && this.time - t.born > REFLEX_LIFE) { t.down = this.time; t.lost = true; this.expired++; this.streak = 0; this.#wait = this.time + this.#between(0.5, 1.9); }
      else if (!t && this.time >= this.#wait) { this.#spawn(); this.emit('pop'); this.#wait = Infinity; }
    }
    this.targets = this.targets.filter((t) => !t.down || this.time - t.down < 0.3);
    if (this.time >= RANGE_SECONDS) { this.over = true; this.emit('end', { finished: true }); }
  }
  /** 照準が合っている間、得点が入り、スイッチでは球が削れる。 */
  #drain(dt, eye, dir) {
    const t = this.find(eye, dir)?.t; for (const o of this.targets) o.on = o === t;
    if (!t) return;
    this.onTime += dt; this.score += dt * 200 * DISTANCES[this.dist];
    if (this.aim !== 'swap' || (t.hp -= dt / HP) > 0) return;
    t.down = this.time; t.on = false; this.hits++; this.score += 100 * DISTANCES[this.dist]; this.waits.push(this.time - this.lastHit); this.lastHit = this.time;
    this.emit('break', { at: [t.x, t.y, t.z] }); this.#spawn(t);
  }
  /** 壁に当たるまでの奥行き。当たらなければInfinity。 */
  #blocked(eye, dir) {
    let near = Infinity;
    for (const w of this.walls) {
      const d = Math.hypot(w.x, w.z), n = [w.x / d, 0, w.z / d], t = dot(sub([w.x, 0, w.z], eye), n) / (dot(dir, n) || 1e-9);
      if (t <= 0) continue;
      const p = [eye[0] + dir[0] * t - w.x, eye[1] + dir[1] * t, eye[2] + dir[2] * t - w.z], side = -p[0] * n[2] + p[2] * n[0];
      if (Math.abs(side) <= w.w / 2 && p[1] >= 0 && p[1] <= w.h) near = Math.min(near, t);
    }
    return near;
  }
  /** 照準の先の球。 */
  find(eye, dir) {
    const wall = this.#blocked(eye, dir); let best = null;
    for (const t of this.targets) {
      if (t.down) continue;
      const p = pass(eye, dir, [t.x, t.y, t.z]);
      if (p.t > 0 && p.t < wall && p.miss <= t.r && (!best || p.miss / t.r < best.off)) best = { t, off: p.miss / t.r };
    }
    return best;
  }
  shoot(eye, dir) {
    if (this.over || this.hold) return null;
    this.shots++;
    const best = this.find(eye, dir);
    if (!best) { this.streak = 0; this.score = Math.max(0, this.score - MISS); this.#noteMiss(eye, dir); return null; }
    const { t } = best, wait = this.time - (this.aim === 'reflex' ? t.born : Math.max(this.lastHit, this.aim === 'cover' ? t.born : 0));
    const fast = this.aim === 'reflex' ? 1 - (wait - 0.3) / (REFLEX_LIFE - 0.3) : 1 - (wait - 0.25) / 1.25, points = Math.round(((100 + 100 * Math.min(1, Math.max(0, fast))) * DISTANCES[this.dist]) / 5) * 5;
    t.down = this.time; this.waits.push(wait); this.lastHit = this.time; this.hits++; this.streak++; this.bestStreak = Math.max(this.bestStreak, this.streak); this.score += points;
    if (this.aim === 'reflex') this.#wait = this.time + this.#between(0.5, 1.9); else this.#spawn(t);
    return { id: t.id, points, head: false, killed: true, at: [t.x, t.y, t.z] };
  }
  /** 外した弾が、いちばん近い球からどちらへ何度ずれていたか。 */
  #noteMiss(eye, dir) {
    let near = null; const a = Math.atan2(dir[0], -dir[2]), b = Math.asin(Math.max(-1, Math.min(1, dir[1])));
    for (const t of this.targets) { if (t.down) continue; const [x, y, z] = sub([t.x, t.y, t.z], eye), d = [(a - Math.atan2(x, -z)) / DEG, (b - Math.atan2(y, Math.hypot(x, z))) / DEG]; if (!near || Math.hypot(...d) < Math.hypot(...near)) near = d; }
    if (near && Math.hypot(...near) < 6) this.off.push(near);
  }
  /** 平均の間隔(反応では反応時間)。秒。 */
  get pace() { return this.waits.length ? this.waits.reduce((a, b) => a + b, 0) / this.waits.length : 0; }
  /** 成績から、次に意識することを1つ選ぶ。 */
  advice() {
    if (this.hold) return this.accuracy < 0.4 ? '球の動きを先読みせず、見てからゆっくりついていくと合いやすくなります。' : this.accuracy < 0.7 ? '向きが変わる瞬間に行き過ぎています。手首ではなく体ごと回すと安定します。' : 'よく合っています。距離を伸ばしてみましょう。';
    if (this.shots < 5) return '';
    if (this.off.length >= 5) {
      const [x, y] = [0, 1].map((i) => this.off.reduce((s, o) => s + o[i], 0) / this.off.length);
      if (Math.max(Math.abs(x), Math.abs(y)) > 0.6) return Math.abs(x) > Math.abs(y) ? `外した弾は、平均で${x > 0 ? '右' : '左'}に${Math.abs(x).toFixed(1)}度ずれています。` : `外した弾は、平均で${y > 0 ? '上' : '下'}に${Math.abs(y).toFixed(1)}度ずれています。`;
    }
    return this.accuracy < 0.7 ? '外すと減点です。止めてから撃つと、結果的に速くなります。' : this.accuracy > 0.92 ? '命中率は十分です。もっと速く撃ってみましょう。' : '速さと正確さのつり合いが取れています。';
  }
}

export class Horde extends Drill {
  kind = 'zombie'; key = 'zombie'; hp = MAX_HP; wave = 0; kills = 0; zombies = []; queue = []; spawnAt = 0; restUntil = 0;
  /** all: 向きセンサーがあり、後ろまで見回せるとき。 */
  constructor({ random = Math.random, all = true } = {}) { super(random); this.all = all; this.#next(); }
  #next() {
    const n = ++this.wave, count = Math.min(16, 3 + n);
    this.queue = Array.from({ length: count }, (_, i) => (n >= 3 && i % 3 === 2 ? 'runner' : 'walker'));
    if (n % 4 === 0) this.queue.push(...Array(Math.floor(n / 4)).fill('brute'));
    this.spawnAt = this.time + 0.6; this.restUntil = 0;
    this.emit('wave', { wave: n });
  }
  #spawn() {
    const type = this.queue.shift(), z = ZOMBIES[type], reach = Math.min(this.all ? 2.4 : 0.9, 0.5 + (this.wave - 1) * 0.24);
    let angle = 0; // 近くに重ならない場所を探す
    for (let i = 0; i < 8; i++) { angle = (this.random() * 2 - 1) * reach; if (this.zombies.every((o) => o.dead || Math.abs(o.angle - angle) > 0.3)) break; }
    const hp = Math.round(z.hp * (1 + Math.min(1, (this.wave - 1) * 0.06)));
    const it = { id: this.nextId++, type, angle, r: 3 + this.random() * 1.5, hp, max: hp, born: this.time, rise: 0, walk: this.random() * 6, dead: 0, hurt: -9, biteAt: 0, bit: -9, speed: z.speed * (0.9 + this.random() * 0.2) * (1 + Math.min(0.5, (this.wave - 1) * 0.04)), scale: z.scale, look: Math.floor(this.random() * 3) };
    this.zombies.push(it); this.#place(it); this.emit('spawn', { id: it.id, angle });
  }
  #place(z) { z.x = Math.sin(z.angle) * z.r; z.z = -Math.cos(z.angle) * z.r; }
  update(dt) {
    if (this.over) return;
    this.time += dt;
    this.zombies = this.zombies.filter((z) => !z.dead || this.time - z.dead < 1.8);
    const alive = this.zombies.filter((z) => !z.dead);
    if (this.queue.length && this.time >= this.spawnAt && alive.length < Math.min(MAX_ALIVE, 2 + Math.ceil(this.wave / 2))) { this.#spawn(); this.spawnAt = this.time + Math.max(0.7, 2 - this.wave * 0.12); }
    for (const z of alive) {
      z.rise = Math.min(1, (this.time - z.born) / RISE);
      if (z.rise < 1) continue;
      for (const o of alive) if (o !== z && Math.abs(o.r - z.r) < 0.7) { const gap = z.angle - o.angle, need = 0.6 / Math.max(1, z.r); if (Math.abs(gap) < need) z.angle += (gap >= 0 ? 1 : -1) * dt * 0.25; }
      const slow = this.time - z.hurt < 0.18 ? 0.25 : 1; // 撃たれるとひるむ
      if (z.r > REACH) { z.r = Math.max(REACH, z.r - z.speed * slow * dt); z.walk += z.speed * slow * dt * 4.2; if (z.r === REACH) z.biteAt = this.time + 0.55; }
      else if (this.time >= z.biteAt) {
        z.biteAt = this.time + BITE_EVERY; z.bit = this.time;
        this.hp = Math.max(0, this.hp - ZOMBIES[z.type].bite); this.streak = 0;
        this.emit('bite', { id: z.id, angle: z.angle, dmg: ZOMBIES[z.type].bite });
        if (!this.hp) { this.over = true; this.emit('end', { finished: true }); return; }
      }
      this.#place(z);
    }
    if (!this.queue.length && !alive.length) {
      if (!this.restUntil) { const bonus = this.wave * 50; this.score += bonus; this.hp = Math.min(MAX_HP, this.hp + 20); this.restUntil = this.time + REST; this.emit('clear', { wave: this.wave, bonus }); }
      else if (this.time >= this.restUntil) this.#next();
    }
  }
  /** 照準の先のゾンビと、当たる場所。 */
  find(eye, dir, weapon) {
    const pad = spread(weapon); let best = null;
    for (const z of this.zombies) {
      if (z.dead) continue;
      const s = z.scale, sink = (1 - z.rise) * 1.8 * s, head = pass(eye, dir, [z.x, HEAD_Y * s - sink, z.z]);
      const body = passPost(eye, dir, z.x, z.z, 0.1 - sink, 1.36 * s - sink);
      const above = (p) => eye[1] + dir[1] * p.t > 0; // 床より下には当たらない
      const zone = head.t > 0 && above(head) && head.miss <= 0.14 * s + pad * head.t ? 'head' : body.t > 0 && above(body) && body.miss <= 0.25 * s + pad * body.t ? 'body' : null;
      if (zone && (!best || z.r < best.z.r)) best = { z, zone, y: zone === 'head' ? HEAD_Y * s - sink : Math.min(1.36 * s, Math.max(0.1, body.y)) };
    }
    return best;
  }
  shoot(eye, dir, weapon) {
    if (this.over) return null;
    this.shots++;
    const best = this.find(eye, dir, weapon);
    if (!best) { this.streak = 0; return null; }
    const { z, zone, y } = best, dmg = damageFor(weapon, zone, Math.min(1, 2.2 / z.r)), killed = dmg >= z.hp;
    z.hp = Math.max(0, z.hp - dmg); z.hurt = this.time; this.hits++; this.streak++; this.bestStreak = Math.max(this.bestStreak, this.streak);
    if (zone === 'head') this.heads++;
    let points = 0;
    if (killed) { z.dead = this.time; this.kills++; points = Math.round(ZOMBIES[z.type].points * (zone === 'head' ? 1.5 : 1)); this.score += points; }
    return { id: z.id, dmg, points, head: zone === 'head', killed, at: [z.x, y, z.z] };
  }
  /** 画面の外にいる敵の、いちばん近いものまでの距離。左右別。 */
  threats(yaw, half) {
    const out = { left: Infinity, right: Infinity };
    for (const z of this.zombies) {
      if (z.dead) continue;
      const d = Math.atan2(Math.sin(z.angle - yaw), Math.cos(z.angle - yaw));
      if (Math.abs(d) > half) { const k = d < 0 ? 'left' : 'right'; out[k] = Math.min(out[k], z.r); }
    }
    return out;
  }
}
export const HEAD_Y = 1.58;

/** 保存してあった自己ベストを読み戻す。 */
export function cleanBest(text) {
  let d; try { d = JSON.parse(text); } catch { return {}; }
  if (!d || typeof d !== 'object') return {};
  return Object.fromEntries(Object.entries(d).filter(([k, v]) => /^(zombie|aim-(grid|spider|micro|motion|reflex|track|swap|cover)-(5|10|20))$/.test(k) && Number.isFinite(v) && v > 0));
}
