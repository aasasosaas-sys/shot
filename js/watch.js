// 監視カメラ役のスマホ。全体を映して置いておくと、映った人の方向と距離を部屋主へ送り続ける。
import { Pose, headingOf } from './pose.js';
import { FOCAL } from './sync.js';
import { apply } from './flow.js';
import { Locator, sight, wrap } from './locate.js';
import { compare, zoneWeights } from './identity.js';
import { drawMap } from './radar.js';
import { TEAMS, WEAPONS, findTarget } from './rules.js';
import { haptic } from './haptics.js';
import { sfx } from './audio.js';

const $ = (id) => document.getElementById(id), FFA = ['#ffb347', '#6fd3ff', '#b6f36a', '#ff8fb8', '#c7a6ff', '#ffe66b', '#7ff0cf', '#ff9d7a', '#9fb6ff', '#e8e8e8', '#d6ff9c', '#f3a0ff'];
/** 地図や枠で使う、その人の色。 */
export const colorOf = (players, mode, id) => { const i = players.findIndex((p) => p.id === id); return i < 0 ? '#888' : mode === 'team' ? (players[i].team === 'red' ? '#ff6b5e' : '#6aa8ff') : FFA[i % FFA.length]; };

export class Watch {
  pose = new Pose(); locator = new Locator(); on = false; rig = false; link = null; // link: 横づけしている人のid
  #S; #vision; #send; #turned = 0; #yaw = null; #heights = []; #sentAt = 0; #weights = []; #own = []; #dead = new Set();
  constructor(S, vision, send) { this.#S = S; this.#vision = vision; this.#send = send; 
    $('watchPlace').onchange = () => { const v = $('watchPlace').value; this.rig = v === 'rig'; this.link = v.startsWith('p:') ? v.slice(2) : null; this.#turned = 0; this.#yaw = null; this.#zero = null; send({ t: 'link', to: this.link, rig: this.rig }); this.#label(); };
    $('watchZero').onclick = () => { this.#turned = 0; this.#zero = this.#yaw; haptic('tap'); sfx.tick(); if (this.link) send({ t: 'zero' }); this.#label(this.#yaw === null ? '向きセンサーを使えないので、向きをそろえられません。' : this.link ? 'そろえました。外側へ少し開いて固定してください。' : 'そろえました。少しずつ外側へ開いて置いてください。'); };
    const fire = $('linkFire'); fire.addEventListener('pointerdown', (e) => { e.preventDefault(); this.#firing = true; fire.classList.add('on'); this.#shoot(); });
    for (const t of ['pointerup', 'pointercancel', 'pointerleave']) fire.addEventListener(t, () => { this.#firing = false; fire.classList.remove('on'); });
  }
  #zero = null; #firing = false; #shotAt = 0; #status = {}; #hits = 0;
  /** 横づけのとき、この画面の中央に映った人を、本人の武器で撃つ。 */
  #shoot() {
    const now = performance.now(), w = WEAPONS[this.#status.weapon] ?? WEAPONS.rifle; if (!this.link || this.#S.phase !== 'fight' || now - this.#shotAt < Math.max(60, w.interval * 0.7)) return;
    this.#shotAt = now; const t = this.#aimed(w); this.#send({ t: 'trigger', hit: !!t, b: t?.own.b ?? null, zone: t?.zone, size: t?.size }); haptic('tap');
    if (!w.auto) this.#firing = false;
  }
  #aimed(w) { const t = findTarget(this.#own.map((o) => ({ ...o.box, own: o })), w.tolerance, 1); return t && { ...t, own: t.box.own }; }
  get id() { return this.rig ? 'rig' : this.#S.myId; }

  start() {
    this.on = true; this.rig = false; this.#turned = 0; this.#yaw = null; this.#heights = []; this.#own = []; this.locator.reset([]);
    this.link = null; this.#status = {}; this.pose.start(); this.#vision.readColors = true; this.#vision.onResult = (r) => this.#look(r); // 検出は、モデルを読み込めたら始まる
    $('watch').hidden = false; document.body.classList.add('live', 'watching'); this.#label();
    const frame = () => { if (!this.on) return; setTimeout(() => requestAnimationFrame(frame), 90); this.#draw(); }; frame();
  }
  stop() { if (!this.on) return; this.on = false; this.pose.stop(); this.#vision.onResult = null; this.#vision.stop(); $('watch').hidden = true; document.body.classList.remove('live', 'watching', 'linked'); this.#firing = false; }
  /** 置き方の選択肢を、部屋の人に合わせて作り直す。 */
  #label(note = '') {
    const list = [['fixed', '固定して全体を見る'], ['rig', '固定して、ほかのカメラと横に並べる'], ...this.#S.players.map((p) => [`p:${p.id}`, `${p.name}さんのスマホに横づけ`])], now = this.link ? `p:${this.link}` : this.rig ? 'rig' : 'fixed';
    if (this.link && !this.#S.players.some((p) => p.id === this.link)) { this.link = null; }
    $('watchPlace').replaceChildren(...list.map(([v, t]) => new Option(t, v, false, v === now)));
    $('watchZero').hidden = !this.rig && !this.link; document.body.classList.toggle('linked', !!this.link);
    $('watchHint').textContent = note || (this.link ? '2台を同じ方向に向けて「向きをそろえた」を押し、外側へ少し開いて固定します。こちらに映った人も撃てて、HPと残弾も一緒に表示します。' : this.rig ? '並べるスマホを全部、同じ方向に向けて「向きをそろえた」を押してから、少しずつ外側へ開いて置いてください。隣と少し重なるように映します。' : '全員が映る場所に、横向きで動かないように置いてください。高い所から見下ろすと、人が重ならず正確です。');
  }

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
      const [bearing, dist] = this.#measure(b, m); own.push({ box: b, b: wrap(bearing + (this.link ? (this.#zero === null || this.#yaw === null ? 0 : this.#yaw - this.#zero) : this.#turned)), d: dist, color });
    }
    this.#own = own;
    if (this.#firing) this.#shoot();
    const now = performance.now(); if (now - this.#sentAt < 150) return;
    this.#sentAt = now; const lining = S.phase === 'lineup';
    this.#send({ t: 'eye', rig: this.rig, s: own.map((o) => [o.b, o.d, o.color ?? null, lining && !this.link ? o.box.sig : null]) });
  }

  /** 部屋主からの知らせ。名簿の反映(applyRoom)は呼び出し側で済ませる。 */
  receive(m) {
    const S = this.#S, L = this.locator;
    if (m.t === 'room') this.#label();
    if (m.t === 'status') this.#show(m);
    if (m.t === 'round') { S.phase = 'lineup'; this.#dead.clear(); L.reset(S.players.map((p) => p.id), undefined, Array.isArray(m.eyes) ? m.eyes : []); this.#weights = zoneWeights(S.players); }
    if (m.t === 'go') { S.phase = 'fight'; this.#weights = zoneWeights(S.players); }
    if (m.t === 'kill') this.#dead.add(m.id);
    if (m.t === 'gone') { L.leave(m.id); S.players = S.players.filter((p) => p.id !== m.id); }
    if (m.t === 'result') { S.score = m.score ?? {}; if (m.matchOver) S.phase = 'over'; }
    if (m.t === 'abort') S.phase = 'lobby';
  }

  /** 本人のHPと残弾、当たったこと、撃たれたことを、こちらの画面にも出す。 */
  #show(m) {
    if (!Object.hasOwn(WEAPONS, m.weapon)) return;
    this.#status = m; $('linkHp').style.setProperty('--v', Math.max(0, Math.min(1, m.hp / 100))); $('linkHp').textContent = Math.round(Number(m.hp) || 0); $('linkAmmo').textContent = m.reloading ? 'リロード中' : `${WEAPONS[m.weapon].name} ${Number(m.ammo) || 0} / ${Number(m.mag) || 0}`;
    if (m.hurt) { sfx.hurt(); haptic('hurt'); const el = $('watchHurt'); el.className = ''; void el.offsetWidth; el.className = 'show'; }
    if (m.dmg > 0) { const b = document.createElement('b'); b.textContent = Math.round(m.dmg); if (m.head) b.className = 'head'; b.style.left = `${20 + (this.#hits++ % 3) * 22}px`; setTimeout(() => b.remove(), 800); $('linkDamage').append(b); (m.head ? sfx.head : sfx.hit)(1); }
  }

  #who(o) {
    let best = null, gap = 0.12;
    for (const b of this.locator.phones.get(this.id)?.boxes ?? []) { const g = Math.abs(wrap(b.bearing - o.b)); if (g < gap && b.who) { gap = g; best = b.who; } }
    return best;
  }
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
    if (this.#firing) this.#shoot();
    if (this.link) { $('linkCross').classList.toggle('lock', !!this.#aimed(WEAPONS[this.#status.weapon] ?? WEAPONS.rifle)); $('watchMap').hidden = true; const t = { lobby: '対戦が始まるのを待っています', over: '対戦が終わりました', lineup: '本人の整列を待っています' }[S.phase] ?? `${S.players.find((p) => p.id === this.link)?.name ?? ''}さんの広角カメラ`; if ($('watchState').textContent !== t) $('watchState').textContent = t; $('watchCount').textContent = `${this.#own.length}人`; return; }
    const placed = this.locator.placed.has(this.id), text = wait ?? (!S.locating ? '映像だけで見守っています(向きセンサーを使えない人がいるため、位置は計算しません)' : placed ? '全員の位置を計算しています' : 'カメラの場所を、人の動きから計算しています');
    if ($('watchState').textContent !== text) $('watchState').textContent = text;
    const count = `${this.#own.length}人`; if ($('watchCount').textContent !== count) $('watchCount').textContent = count;
    const show = S.phase === 'fight' && !!S.locating; $('watchMap').hidden = !show;
    if (show) drawMap($('watchMap'), this.locator, { color: (id) => (this.#dead.has(id) ? '#666' : colorOf(S.players, S.mode, id)), name: (id) => S.players.find((p) => p.id === id)?.name ?? '' });
    const score = S.mode === 'team' ? Object.entries(TEAMS).map(([k, n]) => `${n} ${S.score[k] ?? 0}`).join(' - ') : S.players.map((p) => `${p.name} ${S.score[p.id] ?? 0}`).join(' ・ ');
    if ($('watchScore').textContent !== score) $('watchScore').textContent = score;
  }
}
