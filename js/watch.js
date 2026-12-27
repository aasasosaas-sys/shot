// 監視カメラ役のスマホ。全体を映して置いておくと、映った人の方向と距離を部屋主へ送り続ける。
import { Pose, headingOf } from './pose.js';
import { FOCAL } from './sync.js';
import { apply } from './flow.js';
import { Locator, sight, wrap } from './locate.js';
import { compare, zoneWeights } from './identity.js';
import { drawMap } from './radar.js';
import { TEAMS } from './rules.js';

const $ = (id) => document.getElementById(id), FFA = ['#ffb347', '#6fd3ff', '#b6f36a', '#ff8fb8', '#c7a6ff', '#ffe66b', '#7ff0cf', '#ff9d7a', '#9fb6ff', '#e8e8e8', '#d6ff9c', '#f3a0ff'];
/** 地図や枠で使う、その人の色。 */
export const colorOf = (players, mode, id) => { const i = players.findIndex((p) => p.id === id); return i < 0 ? '#888' : mode === 'team' ? (players[i].team === 'red' ? '#ff6b5e' : '#6aa8ff') : FFA[i % FFA.length]; };

export class Watch {
  pose = new Pose(); locator = new Locator(); on = false;
  #touchedAt = 0; #S; #vision; #send; #turned = 0; #yaw = null; #heights = []; #sentAt = 0; #weights = []; #own = []; #dead = new Set();
  constructor(S, vision, send) { this.#S = S; this.#vision = vision; this.#send = send; addEventListener('pointerdown', () => { this.#touchedAt = performance.now(); document.body.classList.remove('dimmed'); }, { capture: true }); }
  get id() { return this.#S.myId; }

  start() {
    this.on = true; this.#touchedAt = performance.now(); this.#turned = 0; this.#yaw = null; this.#heights = []; this.#own = []; this.locator.reset([]);
    this.pose.start(); this.#vision.readColors = true; this.#vision.onResult = (r) => this.#look(r); // 検出は、モデルを読み込めたら始まる
    $('watch').hidden = false; document.body.classList.add('live', 'watching');
    const frame = () => { if (!this.on) return; setTimeout(() => requestAnimationFrame(frame), ['fight', 'lineup'].includes(this.#S.phase) ? 90 : 300); document.body.classList.toggle('dimmed', performance.now() - this.#touchedAt > 30000 && this.#S.phase !== 'over'); this.#draw(); }; frame();
  }
  stop() { if (!this.on) return; this.on = false; this.pose.stop(); this.#vision.onResult = null; this.#vision.stop(); $('watch').hidden = true; document.body.classList.remove('live', 'watching', 'dimmed'); }

  /** 枠から、向き(時計回り)と距離を求める。傾けて置いても合うように、向きセンサーで補正する。 */
  #measure(b, m) {
    const { offset, dist } = sight(b, 1);
    if (!m) return [offset, dist];
    const ray = (x, y) => apply(m, [(x - 0.5) / FOCAL, (0.5 - y) / FOCAL, -1]), mid = ray(b.x + b.w / 2, b.y + b.h / 2), foot = ray(b.x + b.w / 2, b.y + b.h);
    const bearing = wrap(Math.atan2(mid[0], -mid[2]) - this.#yaw), down = Math.atan2(-foot[1], Math.hypot(foot[0], foot[2])), whole = b.y + b.h < 0.5 + (this.#vision.reach?.[1] ?? 0) + 0.48 && !b.cut;
    if (!whole || down < 0.1) return [bearing, dist];
    // 足元が見えていれば、カメラの高さと見下ろす角度から距離を出せる。高さは、背丈から出した距離の中央値で決める
    this.#heights.push(dist * Math.tan(down)); if (this.#heights.length > 80) this.#heights.shift();
    if (this.#heights.length < 12) return [bearing, dist];
    const s = [...this.#heights].sort((a, c) => a - c); return [bearing, Math.min(25, 0.7 * (s[s.length >> 1] / Math.tan(down)) + 0.3 * dist)];
  }
  #look(r) {
    const m = this.pose.shotAt(r.time);
    if (m) { const yaw = headingOf(m.map((row) => row[2])), d = this.#yaw === null ? 0 : wrap(yaw - this.#yaw); if (Math.abs(d) > 0.007) this.#turned = wrap(this.#turned + d); this.#yaw = yaw; } // ごくゆっくりした変化は、センサーのずれとみなす
    const S = this.#S, dressed = S.players.length > 1 && S.players.every((p) => p.sigs.length), own = [];
    for (const b of r.boxes) {
      const color = dressed && b.sig ? compare(b.sig, S.players, this.#weights.length ? this.#weights : zoneWeights(S.players)) : undefined;
      if (color === null) continue; // 参加者の誰にも似ていない
      const [bearing, dist] = this.#measure(b, m); own.push({ box: b, b: wrap(bearing + this.#turned), d: dist, color });
    }
    this.#own = own;
    const now = performance.now(); if (now - this.#sentAt < 110) return;
    this.#sentAt = now; const lining = S.phase === 'lineup';
    this.#send({ t: 'eye', age: Math.round(now - r.time), half: Math.atan((0.5 + (this.#vision.reach?.[0] ?? 0)) / FOCAL), s: own.map((o) => [o.b, o.d, o.color ?? null, lining ? o.box.sig : null]) });
  }

  /** 部屋主からの知らせ。名簿の反映(applyRoom)は呼び出し側で済ませる。 */
  receive(m) {
    const S = this.#S, L = this.locator;
    if (m.t === 'round') { S.phase = 'lineup'; this.#dead.clear(); L.reset(S.players.map((p) => p.id), undefined, Array.isArray(m.eyes) ? m.eyes : []); this.#weights = zoneWeights(S.players); }
    if (m.t === 'go') { S.phase = 'fight'; this.#weights = zoneWeights(S.players); }
    if (m.t === 'kill') this.#dead.add(m.id);
    if (m.t === 'gone') { L.leave(m.id); S.players = S.players.filter((p) => p.id !== m.id); }
    if (m.t === 'result') { S.score = m.score ?? {}; if (m.matchOver) S.phase = 'over'; }
    if (m.t === 'abort') S.phase = 'lobby';
  }

  /** 部屋主がまとめた追跡から、映っている人の名前を引く。 */
  #who(o) { return this.#S.crowd?.named(this.id, o.b, o.d)?.id ?? null; }
  #draw() {
    const S = this.#S, v = $('cam'), cv = $('watchView'), W = innerWidth, H = innerHeight, c = cv.getContext('2d'), vw = v.videoWidth, vh = v.videoHeight;
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    c.clearRect(0, 0, W, H);
    if (vw) {
      const side = Math.min(vw, vh) * Math.max(W / vw, H / vh), playing = S.phase === 'fight'; c.font = '700 15px system-ui,sans-serif'; c.lineWidth = 2;
      for (const o of this.#own) {
        const x = W / 2 + (o.box.x - 0.5) * side, y = H / 2 + (o.box.y - 0.5) * side, w = o.box.w * side, h = o.box.h * side, who = playing ? this.#who(o) : null, col = who ? colorOf(S.players, S.mode, who) : '#fff';
        c.strokeStyle = col; c.strokeRect(x, y, w, h);
        const text = `${who ? S.players.find((p) => p.id === who)?.name ?? '' : ''}${this.#dead.has(who) ? '(退場)' : ''} ${o.d.toFixed(1)}m`; c.fillStyle = '#000a'; c.fillRect(x, y - 21, c.measureText(text).width + 10, 20); c.fillStyle = col; c.fillText(text, x + 5, y - 6);
      }
    }
    const first = S.eyes?.[0] === this.id, wait = { lobby: '対戦が始まるのを待っています', over: '対戦が終わりました。次を待っています', lineup: first ? `全員をこのカメラの前に並べてください ${this.#own.length} / ${S.players.length}人` : `${this.#own.length}人を確認中` }[S.phase];
    const placed = this.locator.placed.has(this.id), text = wait ?? (!S.locating ? '映像だけで見守っています(向きセンサーを使えない人がいるため、位置は計算しません)' : placed ? '全員の位置を計算しています' : 'カメラの場所を、人の動きから計算しています');
    if ($('watchState').textContent !== text) $('watchState').textContent = text;
    const count = `${this.#own.length}人`; if ($('watchCount').textContent !== count) $('watchCount').textContent = count;
    const show = S.phase === 'fight' && !!S.locating; $('watchMap').hidden = !show;
    if (show) drawMap($('watchMap'), this.locator, { color: (id) => (this.#dead.has(id) ? '#666' : colorOf(S.players, S.mode, id)), name: (id) => S.players.find((p) => p.id === id)?.name ?? '' });
    const score = S.mode === 'team' ? Object.entries(TEAMS).map(([k, n]) => `${n} ${S.score[k] ?? 0}`).join(' - ') : S.players.map((p) => `${p.name} ${S.score[p.id] ?? 0}`).join(' ・ ');
    if ($('watchScore').textContent !== score) $('watchScore').textContent = score;
  }
}
