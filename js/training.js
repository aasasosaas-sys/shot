// 練習モードの進行。ルール(drill.js)、向き(pose.js)、3D表示(view/drill.js)をつなぐ。
import { AIMS, Range, Horde, EYE, BEST_BONUS, drillCoins, cleanBest } from './drill.js';
import { Draw } from './duel.js';
import { Pose } from './pose.js';
import { sfx } from './audio.js';
import { haptic } from './haptics.js';
import { prefs } from './prefs.js';
import { ahead } from './track.js';
import { apply, transpose, rotation } from './flow.js';

const $ = (id) => document.getElementById(id), KEY = 'arsabage.best';
const best = cleanBest((() => { try { return localStorage.getItem(KEY); } catch { return null; } })());
const chosen = (name) => document.querySelector(`[name=${name}]:checked`).value;
const rangeKey = () => `aim-${chosen('aim')}-${chosen('dist')}`;
$('aimList').append(...Object.entries(AIMS).map(([id, a], i) => {
  const l = document.createElement('label'), input = document.createElement('input'), box = document.createElement('span'), type = document.createElement('small');
  input.type = 'radio'; input.name = 'aim'; input.value = id; input.checked = i === 0; type.textContent = a.type; box.append(a.name, type); l.append(input, box); return l;
}));

export function renderTraining() {
  const mark = (key) => (best[key] ? `自己ベスト ${Math.round(best[key]).toLocaleString('ja-JP')}` : '記録なし');
  $('rangeBest').textContent = mark(rangeKey()); $('zombieBest').textContent = mark('zombie'); $('aimNote').textContent = AIMS[chosen('aim')].note;
}
for (const el of document.querySelectorAll('[name=dist],[name=aim]')) el.onchange = renderTraining;

const ORB = ['#ff5a1f', '#ffb08a', '#ff3a00'];
/**
 * 練習中のカメラ映像。videoのままだと、ブラウザが3Dとは別のタイミングで画面に出すので、
 * 同じコマの映像と3Dが必ず一緒に出るよう、届いたコマを自分で描く。
 */
class Backdrop {
  zoom = 1; grow = 1; #css = ''; #last = 0; #canvas = $('view'); #ctx = null;
  draw(video, now) {
    if (now - this.#last < (prefs.quality === 'low' ? 25 : 12)) return null;
    this.#last = now; const c = this.#canvas, { videoWidth: vw, videoHeight: vh } = video;
    // 画面に出る細かさまで。それ以上は見た目が変わらず、重くなるだけ
    const k = Math.min(1, Math.max(innerWidth / vw, innerHeight / vh) * devicePixelRatio * this.zoom), w = Math.round(vw * k), h = Math.round(vh * k);
    this.#ctx ??= c.getContext('2d', { alpha: false });
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    this.#ctx.drawImage(video, 0, 0, w, h); c.hidden = false; return c;
  }
  /** いま表示しているキャンバス。使っていなければnull。 */
  get image() { return this.#canvas.hidden || !this.#canvas.width ? null : this.#canvas; }
  get wanted() { return prefs.warp && prefs.quality !== 'low'; }
  /**
   * 向きを進める。届いた映像を、いまのスマホの向きまで先回りしてずらすことで、振ったときの遅れを見えなくする。
   * 端に隙間が出ないよう、少しだけ拡大しておき、その範囲で動かす。
   */
  steer(pose, video, dt) {
    const { videoWidth: vw, videoHeight: vh } = video, W = innerWidth, H = innerHeight, on = this.wanted && !this.#canvas.hidden && pose.leads && vw > 0, grow = this.grow;
    if (!on) pose.update(dt);
    else {
      const k = Math.max(W / vw, H / vh) * this.zoom * grow, focal = pose.focal * Math.min(vw, vh) * k;
      pose.update(dt, (v) => ahead(v, focal, [(vw * k - W) / 2, (vh * k - H) / 2], [W, H]));
      const [x, y, z] = apply(transpose(rotation(pose.lead)), [0, 0, -1]);
      this.#css = `translate(${((-x / z) * focal).toFixed(2)}px,${((y / z) * focal).toFixed(2)}px) rotate(${pose.lead[2].toFixed(5)}rad) scale(${(this.zoom * grow).toFixed(4)})`;
    }
    if (!on) this.#css = `scale(${(this.zoom * grow).toFixed(4)})`;
    this.grow = this.#canvas.hidden ? 1 : grow + ((on ? 1.1 : 1) - grow) * (1 - Math.exp(-dt * 3));
  }
  /** 3Dを描いた直後に呼び、映像も同じ瞬間の位置へ動かす。 */
  place() { if (this.#canvas.style.transform !== this.#css) this.#canvas.style.transform = this.#css; }
  hide() { this.#canvas.hidden = true; this.grow = 1; }
}
export class Training {
  backdrop = new Backdrop();
  pose = new Pose(); drill = null; #paid = true;
  /** 3D表示を読み込んでおく。 */
  async load(gun) { this.gun = gun; const { DrillView } = await import('./view/drill.js'); this.view ??= new DrillView(gun.scene.environment); }
  /** 部屋で待っている間に、3Dの形を少しずつ作っておく。 */
  async warm(kind, people) { while (!this.drill && this.view?.warm(kind, people)) await new Promise((r) => setTimeout(r, 60)); }
  /** room: 部屋で遊ぶときの条件。渡さなければ1人の練習。 */
  begin(kind, room = null) {
    this.drill = kind === 'zombie' ? new Horde(room ?? {}) : kind === 'duel' ? new Draw(room) : new Range(room ?? { dist: Number(chosen('dist')), aim: chosen('aim') });
    this.#paid = !!room; const me = this.drill.me; this.seat = me ? [me.x, me.z] : [0, 0]; this.kick = [0, 0]; this.pose.onFrame = (video, now) => this.backdrop.draw(video, now); this.view.prepare(this.drill, this.gun.renderer); this.gun.world = this.view;
  }
  go() { if (this.drill.kind === 'zombie' && !this.#paid) this.drill.all = this.pose.moves; }
  seat = [0, 0]; // 歩いて動いた先。画面が跳ばないよう、少し遅れてついていく
  /** 1歩あるいた。 */
  walk(length) { return this.drill.step(this.drill.self, this.pose.yaw, length); }
  get eye() { return [this.pose.x + this.seat[0], EYE, this.seat[1]]; }
  kick = [0, 0]; // 反動で照準がずれている角度(右, 上)
  /** 照準の向き。 */
  get aim() {
    const f = this.pose.forward, [a, b] = this.kick; if (!a && !b) return f;
    const n = Math.hypot(f[0], f[2]) || 1, right = [-f[2] / n, 0, f[0] / n], up = [right[1] * f[2] - right[2] * f[1], right[2] * f[0] - right[0] * f[2], right[0] * f[1] - right[1] * f[0]];
    const d = f.map((v, i) => v + right[i] * Math.tan(a) + up[i] * Math.tan(b)), l = Math.hypot(...d); return d.map((v) => v / l);
  }
  /** 照準の先に何かいるか。 */
  aimed(weapon) { if (this.drill.over) return false; if (this.drill.kind === 'duel') return this.drill.aimed(this.pose.actual); return this.drill.find(this.eye, this.aim, weapon) !== null; }
  shoot(weapon) {
    const hit = this.drill.shoot(this.eye, this.aim, weapon);
    if (hit) {
      const zombie = this.drill.kind === 'zombie';
      this.view.burst(hit.at, hit.killed ? 14 : 6, zombie ? ['#46523a', '#2d1a16', '#6d7458'] : ORB, { size: zombie ? 0.028 : 0.05 * Math.sqrt(this.drill.dist / 5), speed: zombie ? 1.1 : 2.4 });
      if (!zombie) sfx.pop(); else if (hit.killed) sfx.groan(0, true);
    }
    return hit;
  }
  /** 1コマ進める。running: 本番中か。centering: 正面を合わせている間か。 */
  frame(dt, { running, centering, fov, aspect, video }) {
    const { drill, pose } = this;
    if (centering) pose.recenter();
    if (video.videoWidth) pose.follow(video);
    pose.see(video);
    this.backdrop.steer(pose, video, dt);
    if (drill.aim === 'cover' && !centering) pose.watch(video, performance.now());
    if (running) drill.update?.(dt, this.eye, pose.forward);
    if (drill.me) { const k = 1 - Math.exp(-dt * 7); this.seat = [drill.me.x, drill.me.z].map((v, i) => this.seat[i] + (v - this.seat[i]) * k); }
    this.view.scene.environment = this.gun.scene.environment; // 描画が失われて復帰すると、作り直されている
    this.view.sync(drill, pose, fov, aspect, dt, this.eye);
    const events = running ? drill.drain() : []; // 始まる前の出来事は、始まってから知らせる
    for (const e of events) if (e.type === 'break') { this.view.burst(e.at, 14, ['#2fe07a', '#c4ffd9', '#12b050'], { size: 0.05 * Math.sqrt(drill.dist / 5), speed: 2.4 }); sfx.pop(); }
    return events;
  }
  /** 終わり(または途中でやめた)ときの精算。1回の練習につき1度だけ。 */
  settle() {
    if (this.#paid) return null;
    this.#paid = true;
    const d = this.drill; d.score = Math.round(d.score);
    const record = d.score > (best[d.key] ?? 0), first = !best[d.key];
    if (record) { best[d.key] = d.score; try { localStorage.setItem(KEY, JSON.stringify(best)); } catch { /* プライベートモード */ } }
    // 記録の更新だけを狙って途中でやめるのを繰り返しても、得をしないように
    const bonus = record && !first && d.over && (d.kind === 'range' || d.wave >= 3) ? BEST_BONUS : 0;
    return { drill: d, coins: drillCoins(d) + bonus, bonus, record };
  }
  end() { this.pose.stop(); this.pose.onFrame = null; this.backdrop.hide(); this.view?.clear(); if (this.gun) this.gun.world = null; this.drill = null; }
}

function aimRows(d) {
  const pct = ['命中率', `${Math.round(d.accuracy * 100)}%`], pace = [d.aim === 'reflex' ? '平均の反応' : '1個あたり', d.waits.length ? `${d.pace.toFixed(2)}秒` : '-'];
  if (d.aim === 'track') return [['合っていた時間', `${d.onTime.toFixed(1)}秒`], ['割合', pct[1]]];
  if (d.aim === 'swap') return [['壊した数', d.hits], pace, ['合っていた割合', pct[1]]];
  return [['当てた数', d.hits], pct, pace, d.aim === 'reflex' ? ['逃した数', d.expired] : ['最大連続', d.bestStreak]];
}
export function showResult(r) {
  const d = r.drill, zombie = d.kind === 'zombie', rows = zombie ? [['倒した数', `${d.kills}体`], ['ウェーブ', d.wave], ['命中率', `${Math.round(d.accuracy * 100)}%`], ['頭に命中', d.heads]] : aimRows(d);
  $('resultTitle').textContent = !d.over ? '途中で終了' : r.record ? '自己ベスト更新' : zombie ? 'やられた' : `${d.spec.name} 終了`;
  $('resultScore').textContent = d.score.toLocaleString('ja-JP'); $('resultCoins').textContent = `+${r.coins}コイン${r.bonus ? `(自己ベスト+${r.bonus}を含む)` : ''}`;
  $('resultRows').replaceChildren(...rows.map(([k, v]) => { const x = document.createElement('div'), a = document.createElement('dt'), b = document.createElement('dd'); a.textContent = k; b.textContent = v; x.append(a, b); return x; }));
  $('resultAdvice').textContent = zombie ? '' : d.advice();
  $('drillResult').hidden = false;
}
