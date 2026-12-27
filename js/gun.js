// 銃の表示。対戦中の構えとメニューでの展示を1つの描画器でまかなう。
import * as T from '../vendor/three.js';
import { WEAPONS } from './rules.js';
import { prefs } from './prefs.js';
import { drawGap } from './power.js';
import { buildWeapon, buildChest } from './view/models.js';
import { applySkin } from './view/skins.js';
import { loadEnvironment } from './view/env.js';

const ease = (t) => t * t * (3 - 2 * t);
const clamp01 = (t) => Math.min(1, Math.max(0, t));
const pulse = (t, a, b, c, d) => ease(clamp01((t - a) / (b - a))) * (1 - ease(clamp01((t - c) / (d - c))));

function flashTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const x = c.getContext('2d'); x.translate(128, 128); x.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 9; i++) { const a = i * 2.4, l = 60 + ((i * 53) % 66), g = x.createLinearGradient(0, 0, l, 0); g.addColorStop(0, 'rgba(255,240,200,.9)'); g.addColorStop(0.35, 'rgba(255,170,70,.55)'); g.addColorStop(1, 'rgba(255,80,10,0)'); x.save(); x.rotate(a); x.fillStyle = g; x.beginPath(); x.moveTo(0, -9); x.quadraticCurveTo(l * 0.5, -13, l, 0); x.quadraticCurveTo(l * 0.5, 13, 0, 9); x.fill(); x.restore(); }
  const g = x.createRadialGradient(0, 0, 0, 0, 0, 80); g.addColorStop(0, '#fff'); g.addColorStop(0.25, 'rgba(255,214,140,.8)'); g.addColorStop(1, 'rgba(255,100,20,0)'); x.fillStyle = g; x.fillRect(-128, -128, 256, 256);
  return new T.CanvasTexture(c);
}
function glowTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d'), g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, '#fff'); g.addColorStop(0.2, 'rgba(255,255,255,.55)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  return new T.CanvasTexture(c);
}

// 描画の細かさ。追いつかない端末では自動で下げる
const SHARPNESS = [1.5, 1.2, 1, 0.75], FIXED = { high: 2, mid: 1, low: 0.75 };

let GLOW = null;
export class GunView {
  level = 0; slow = 0;
  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'gunview';
    const r = this.renderer = new T.WebGLRenderer({ canvas: this.canvas, alpha: true, antialias: true });
    r.toneMapping = T.ACESFilmicToneMapping; r.toneMappingExposure = 1.05; r.shadowMap.enabled = true;
    this.scene = new T.Scene(); this.scene.environmentIntensity = 0.85;
    this.camera = new T.PerspectiveCamera(50, 1, 0.05, 20);
    const sun = this.sun = new T.DirectionalLight(0xfff1df, 2.2); sun.position.set(-1.4, 3, 1.2); sun.castShadow = true;
    sun.shadow.mapSize.set(512, 512); sun.shadow.normalBias = 0.012; Object.assign(sun.shadow.camera, { left: -1.4, right: 1.4, top: 1.4, bottom: -1.4, near: 0.1, far: 8 });
    const rim = new T.DirectionalLight(0x9fc4ff, 1); rim.position.set(1.5, 0.6, -3);
    this.scene.add(sun, sun.target, rim, new T.HemisphereLight(0xdfe8ff, 0x57504a, 0.5));
    this.models = new Map();
    const add = (geo, map, color = 0xffffff) => { const m = new T.Mesh(geo, new T.MeshBasicMaterial({ map, color, transparent: true, blending: T.AdditiveBlending, depthWrite: false, toneMapped: false })); m.visible = false; this.scene.add(m); return m; };
    this.flash = add(new T.PlaneGeometry(0.6, 0.6), flashTexture());
    this.tracer = add(new T.CylinderGeometry(0.004, 0.012, 1, 8, 1, true).translate(0, 0.5, 0).rotateX(-Math.PI / 2), null, 0xffd9a0);
    // 飛んでいく弾、炎、爆発
    this.shot = add(new T.PlaneGeometry(1, 1), glowTexture(), 0xffa040); this.flying = null;
    this.flames = Array.from({ length: 26 }, () => { const m = add(new T.PlaneGeometry(1, 1), GLOW ??= glowTexture(), 0xff7a1c); m.material = m.material.clone(); m.userData = { born: -1e9, v: new T.Vector3() }; return m; }); this.flameNo = 0;
    this.blasts = Array.from({ length: 6 }, (_, i) => { const m = add(new T.PlaneGeometry(1, 1), i % 2 ? flashTexture() : GLOW ??= glowTexture(), 0xffffff); m.material = m.material.clone(); m.userData = { born: -1e9, size: 1 }; return m; }); this.blastNo = 0;
    this.chest = buildChest(); applySkin(this.chest, 'walnut'); this.chest.visible = false; this.scene.add(this.chest);
    this.chestGlow = add(new T.PlaneGeometry(1.3, 1.3), glowTexture(), 0xffc766);
    // 薬莢。使い回す
    const brass = new T.MeshStandardMaterial({ color: 0xc8963e, metalness: 1, roughness: 0.25 });
    const hull = new T.MeshStandardMaterial({ color: 0xa3241b, metalness: 0, roughness: 0.5 });
    this.shells = Array.from({ length: 14 }, () => { const m = new T.Mesh(new T.CylinderGeometry(0.008, 0.009, 0.042, 10), brass); m.visible = false; m.userData = { v: new T.Vector3(), w: 0, until: 0 }; this.scene.add(m); return m; });
    this.shellMats = { brass, hull }; this.shellNo = 0;
    this.kick = 0; this.recoil = 0; this.aim = 0; this.last = 0; this.shotAt = -1e9; this.flashUntil = 0; this.reloadAt = 0; this.reloadMs = 1; this.chestAt = 0; this.chestMs = 1; this.spin = 0; this.equipAt = 0; this.turn = 0; this.drag = 0;
    this.ready = loadEnvironment(r).then((e) => { this.scene.environment = e; }).catch(() => { this.scene.children.forEach((c) => { if (c.isHemisphereLight) c.intensity = 3; }); });
    // iPhoneなどで描画が一度失われると、環境光だけ戻らず真っ黒になる
    this.canvas.addEventListener('webglcontextrestored', () => loadEnvironment(r).then((e) => { this.scene.environment = e; }).catch(() => {}));
    this.setWeapon('rifle');
  }
  /** 描画の準備を裏で済ませる。対応していない端末では最初の描画のときに準備される。 */
  async compile() { await Promise.race([this.renderer.compileAsync(this.scene, this.camera).catch(() => {}), new Promise((r) => setTimeout(r, 3000))]); }
  /** 表示する場所へキャンバスを移す。 */
  mount(parent) { if (this.canvas.parentElement !== parent) parent.append(this.canvas); this.resize(); }
  #model(id) {
    let m = this.models.get(id);
    if (!m) { m = buildWeapon(id); m.visible = false; this.scene.add(m); this.models.set(id, m); }
    return m;
  }
  setWeapon(id, skin = 'standard') {
    const m = this.#model(id);
    if (m.userData.skin !== skin) { m.userData.glow = applySkin(m, skin); m.userData.skin = skin; }
    if (this.id !== id) this.equipAt = performance.now();
    this.id = id;
    for (const [k, v] of this.models) v.visible = k === id;
    this.reloadAt = 0;
  }
  /** 対戦中に初めて出る宝箱や武器で画面が止まらないよう、先に一度描いておく。 */
  prepare(list) {
    const shown = this.id, skin = this.#model(shown).userData.skin;
    for (const [id, s] of list) this.setWeapon(id, s);
    this.setWeapon(shown, skin);
    const all = [this.chest, this.chestGlow, this.flash, this.tracer, this.shot, ...this.flames, ...this.blasts, ...this.shells, ...list.map(([id]) => this.#model(id))];
    this.camera.position.set(0, 0, 6); this.camera.rotation.set(0, 0, 0); this.camera.updateMatrixWorld();
    this.sun.castShadow = prefs.quality === 'high';
    for (const o of all) { o.visible = true; o.traverse((c) => { c.frustumCulled = false; }); }
    this.renderer.render(this.scene, this.camera);
    for (const o of all) { o.visible = false; o.traverse((c) => { c.frustumCulled = true; }); }
    this.#model(shown).visible = true;
  }
  fire() {
    const w = WEAPONS[this.id], u = this.#model(this.id).userData, now = performance.now();
    this.kick = Math.max(0.3, Math.min(1.5, Math.sqrt(w.recoil[0]) * 4.6)) * (this.calm ? 0.35 : 1); this.shotAt = now; this.flashUntil = now + (u.energy ? 90 : 45); this.flash.rotation.z = Math.random() * 6; this.tilt = (Math.random() - 0.5) * 0.5;
    const color = u.energy ? u.glow : 0xffffff; this.flash.material.color.set(color); this.tracer.material.color.set(u.energy ? u.glow : 0xffd9a0);
    if (w.flight) this.flying = { at: now, ms: w.flight, orb: !!u.orb, trail: 0 };
    if (u.flame) for (let i = 0; i < 2; i++) this.#puff(this.#muzzle(), new T.Vector3((Math.random() - 0.5) * 0.5, 0.25 + Math.random() * 0.3, -7 - Math.random() * 3), 0xff7a1c, 420, 0.1, 1.5);
    if (!u.noShell) {
      const s = this.shells[this.shellNo++ % this.shells.length], g = this.#model(this.id); g.updateMatrixWorld();
      s.position.set(0.05, 0.03, -0.05).applyMatrix4(g.matrixWorld); s.material = u.shell ? this.shellMats.hull : this.shellMats.brass; s.scale.setScalar(u.shell ? 1.5 : 1);
      s.userData.v.set(0.7 + Math.random() * 0.5, 1 + Math.random() * 0.5, 0.2 + Math.random() * 0.3); s.userData.w = 14 + Math.random() * 12; s.userData.until = now + 900; s.visible = true;
    }
  }
  #muzzle() { const g = this.#model(this.id); g.updateMatrixWorld(); return new T.Vector3(...g.userData.muzzle).applyMatrix4(g.matrixWorld); }
  #puff(at, v, color, life, from, to) { const m = this.flames[this.flameNo++ % this.flames.length], d = m.userData; m.position.copy(at); d.v.copy(v); d.born = performance.now(); d.life = life; d.from = from; d.to = to; m.material.color.set(color); }
  /** 照準の先での爆発。x, yは画面の中心からのずれ(-1〜1)、sizeは大きさ。 */
  explode(x = 0, y = 0, size = 1, color = 0xffc27a) {
    const z = 5, h = Math.tan((25 * Math.PI) / 180) * z;
    let m; for (const k of [1.5, 0.8]) { m = this.blasts[this.blastNo++ % this.blasts.length]; m.position.set(x * h * this.camera.aspect, y * h, -z); m.rotation.z = Math.random() * 6; m.material.color.set(color); m.userData.born = performance.now(); m.userData.size = size * k; } // 火の玉と閃光
    for (let i = 0; i < 12; i++) { const a = Math.random() * 6.3, s = (1 + Math.random() * 2) * size; this.#puff(m.position, new T.Vector3(Math.cos(a) * s, Math.sin(a) * s + 0.6, 0.5), i % 3 ? 0xff7a1c : 0xffd27a, 500 + Math.random() * 300, 0.5 * size, 1.1 * size); }
    this.flying = null;
  }
  #animateEffects(now, dt, muzzle, hidden) {
    const f = this.flying; this.shot.visible = false;
    if (f && !hidden) {
      const t = (now - f.at) / f.ms; if (t >= 1.05) this.flying = null;
      else { const e = f.orb ? t : t * t * 0.7 + t * 0.3; this.shot.position.lerpVectors(f.from ??= muzzle.clone(), new T.Vector3(...(this.aimAt ?? [0, 0]), -16), Math.min(1, e)); this.shot.visible = true; this.shot.scale.setScalar(f.orb ? 0.75 : 0.5); this.shot.material.color.set(f.orb ? this.#model(this.id).userData.glow ?? 0x7fe0ff : 0xffb04a); if (!f.orb && now - f.trail > 26) { f.trail = now; this.#puff(this.shot.position, new T.Vector3((Math.random() - 0.5) * 0.3, 0.2, 0), 0x9a948c, 520, 0.16, 0.7); } }
    }
    for (const m of this.flames) { const d = m.userData, t = (now - d.born) / d.life; m.visible = t < 1; if (t >= 1) continue; m.position.addScaledVector(d.v, dt); m.scale.setScalar(d.from + (d.to - d.from) * t); m.material.opacity = 0.75 * (1 - t); }
    for (const m of this.blasts) { const t = (now - m.userData.born) / 420; m.visible = t < 1; if (t < 1) { m.scale.setScalar(m.userData.size * (1.2 + 4.2 * (1 - (1 - t) ** 3))); m.material.opacity = 1 - t; } }
  }
  reload(ms) { this.reloadAt = performance.now(); this.reloadMs = ms; }
  openChest(ms) { this.chestAt = performance.now(); this.chestMs = ms; }
  closeChest() { this.chestAt = 0; }
  resize() {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    if (!w || !h) return;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, FIXED[prefs.quality] ?? SHARPNESS[this.level]));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
  }
  #tick() { const now = performance.now(), dt = Math.min(0.05, (now - this.last) / 1000); this.last = now; return [now, dt]; }
  /** 対戦中、1コマに30ms以上かかる状態が続いたら1段軽くする。 */
  #adapt(gap, rest) {
    if (rest || gap > 250 || prefs.quality !== 'auto') return; // 画面を離れていただけ
    this.slow += ((gap > 30 ? 1 : 0) - this.slow) * 0.03;
    if (this.slow > 0.6 && this.level < SHARPNESS.length - 1) { this.level++; this.slow = 0; this.resize(); }
  }

  /** 動く部品: 遊底、ポンプ、弾倉、回転銃身。 */
  #animateParts(g, now, dt, reload, firing) {
    const { bolt, pump, mag, spin, spins } = g.userData, since = (now - this.shotAt) / 1000, auto = WEAPONS[this.id].auto;
    const back = Math.max(pulse(since, 0, 0.02, 0.03, auto ? 0.07 : 0.14), pulse(reload, 0.8, 0.86, 0.9, 0.95));
    if (bolt) bolt.position.z = bolt.userData.home.z + (this.id === 'sniper' || this.id === 'amr' ? Math.max(pulse(since, 0.35, 0.55, 0.65, 0.9), pulse(reload, 0.8, 0.86, 0.9, 0.95)) * 0.16 : back * 0.09);
    if (pump) pump.position.z = pump.userData.home.z + Math.max(pulse(since, 0.2, 0.34, 0.4, 0.56), pulse(reload * 4 % 1, 0.1, 0.4, 0.5, 0.9) * (reload > 0 && reload < 1)) * (this.id === 'lever' ? 0.06 : 0.17);
    if (pump && this.id === 'lever') pump.rotation.x = pulse(since, 0.15, 0.32, 0.38, 0.56) * 0.9;
    if (mag && this.id !== 'crossbow' && this.id !== 'rocket') { mag.position.y = mag.userData.home.y - pulse(reload, 0.12, 0.32, 0.5, 0.72) * 0.55; mag.position.z = mag.userData.home.z + pulse(reload, 0.12, 0.32, 0.5, 0.72) * 0.08; }
    if (mag && (this.id === 'crossbow' || this.id === 'rocket')) mag.visible = since > (this.id === 'rocket' ? 1.1 : 0.55);
    if (spin && spins) { this.spin += ((firing ? 34 : 0) - this.spin) * (1 - Math.exp(-dt * (firing ? 5 : 1.6))); spin.rotation.z += this.spin * dt; }
    else if (spin && since < 0.18) spin.rotation.z += (Math.PI / 3 / 0.18) * dt; // 1発ごとに1室ぶん回す
  }
  #animateChest(now, menu) {
    const c = this.chestAt ? (now - this.chestAt) / this.chestMs : 9, on = c < 1.35;
    this.chest.visible = on; this.chestGlow.visible = false;
    if (!on) return false;
    const rise = ease(clamp01(c * 4)), open = ease(clamp01((c - 0.45) * 2.2)), z = menu ? -2.1 : -1.5;
    this.chest.position.set(0, -0.8 + rise * (menu ? 0.72 : 0.5), z);
    this.chest.rotation.set(0.32, -0.45 + Math.sin(c * 34) * 0.05 * rise * (1 - open), Math.sin(c * 41) * 0.03 * (1 - open));
    this.chest.userData.lid.rotation.x = -1.9 * open;
    if (open > 0) { this.chestGlow.visible = true; this.chestGlow.position.set(0, this.chest.position.y + 0.16, z + 0.02); this.chestGlow.scale.setScalar(open * 1.15); }
    return true;
  }
  #light(x, y, z) { this.sun.target.position.set(x, y, z); this.sun.position.set(x - 1.3, y + 2.6, z + 1.4); }

  /** 対戦中の構え。 */
  render(aiming, firing = false, force = false) {
    const at = performance.now(), busy = !!this.world || firing || Math.abs((aiming ? 1 : 0) - this.aim) > 0.01 || at - this.shotAt < 1500 || at - this.equipAt < 400 || (this.reloadAt && at - this.reloadAt < this.reloadMs + 100) || (this.chestAt && at - this.chestAt < this.chestMs * 1.4) || this.blasts.some((b) => b.visible);
    if (at - this.last < (force ? 10 : drawGap(busy, prefs.power, prefs.quality))) return; // 120Hzの画面でも60コマまで。動いていない間と軽量は30コマ
    this.#adapt(at - this.last, !busy); this.sun.castShadow = prefs.quality === 'high'; // 対戦中の影は「高」だけ
    const [now, dt] = this.#tick(), g = this.#model(this.id), u = g.userData;
    this.renderer.toneMappingExposure = 1.05; this.camera.fov = 50; this.camera.position.set(0, 0, 0); this.camera.rotation.set(0, 0, 0); this.camera.updateProjectionMatrix();
    this.kick *= Math.exp(-dt * 17); this.recoil += (this.kick - this.recoil) * (1 - Math.exp(-dt * 38));
    this.aim += ((aiming ? 1 : 0) - this.aim) * (1 - Math.exp(-dt * 15));
    const a = ease(this.aim), p = this.reloadAt ? (now - this.reloadAt) / this.reloadMs : 1, tip = pulse(p, 0, 0.16, 0.76, 0.98), raise = 1 - ease(clamp01((now - this.equipAt) / 320));
    const side = Math.min(u.small ? 0.26 : 0.3, (u.small ? 0.19 : 0.23) * this.camera.aspect), t = now / 1000;
    const bx = Math.sin(t * 0.9) * 0.004 * (1 - a * 0.7), by = Math.sin(t * 1.8) * 0.004 * (1 - a * 0.7);
    g.position.set(side * (1 - a * 0.55) + bx - tip * 0.04, -0.27 - a * 0.015 - tip * 0.03 - raise * 0.4 + by, (u.small ? -0.62 : -0.68) + this.recoil * 0.1);
    g.rotation.set(this.recoil * 0.13 + tip * 0.3 - raise * 0.7, 0.13 * (1 - a * 0.6) + this.recoil * (this.tilt ?? 0) * 0.08 + tip * 0.35, -tip * 0.55 + this.recoil * (this.tilt ?? 0) * 0.12);
    g.scale.setScalar(1);
    this.#light(g.position.x, g.position.y, g.position.z - 0.3);
    const bare = this.world && document.body.classList.contains('scoped'); // スコープをのぞく間は、的だけを描く
    this.#animateParts(g, now, dt, p, firing);
    const chest = this.#animateChest(now, false); g.visible = !chest && !bare; g.updateMatrixWorld();
    const muzzle = new T.Vector3(...u.muzzle).applyMatrix4(g.matrixWorld), lit = now < this.flashUntil && !chest && !bare;
    this.flash.visible = lit && !u.noFlash; this.flash.position.copy(muzzle); this.flash.scale.setScalar(u.energy ? 0.55 : u.small ? 0.7 : 1);
    this.tracer.visible = now - this.shotAt < (u.energy ? 130 : 55) && !chest && !bare && !u.flame && !WEAPONS[this.id].flight;
    this.#animateEffects(now, dt, muzzle, chest);
    if (this.tracer.visible) { const [ax, ay] = this.aimAt ?? [0, 0], far = new T.Vector3(ax, ay, -14); this.tracer.position.copy(muzzle); this.tracer.lookAt(muzzle.clone().multiplyScalar(2).sub(far)); this.tracer.scale.set(u.energy ? 2.4 : 1, u.energy ? 2.4 : 1, muzzle.distanceTo(far)); this.tracer.material.opacity = u.energy ? 0.95 : 0.55; }
    for (const s of this.shells) if (s.visible) { const d = s.userData; d.v.y -= 6 * dt; s.position.addScaledVector(d.v, dt); s.rotation.x += d.w * dt; s.rotation.z += d.w * 0.7 * dt; if (now > d.until || bare) s.visible = false; }
    // 練習モードの的やゾンビを先に描き、銃は必ず手前に重ねる
    if (this.world) { this.renderer.render(this.world.scene, this.world.camera); this.renderer.autoClear = false; this.renderer.clearDepth(); }
    this.renderer.render(this.scene, this.camera); this.renderer.autoClear = true;
  }

  /** メニューでの展示。横に引くと回せる。 */
  renderStage() {
    if (performance.now() - this.last < 30) return; // 展示は30コマで足りる
    this.sun.castShadow = true;
    const [now, dt] = this.#tick(), g = this.#model(this.id), chest = this.#animateChest(now, true);
    this.#hideEffects(); this.renderer.toneMappingExposure = 1.45; this.drag *= Math.exp(-dt * 3); this.turn += this.drag * dt; if (!this.held) this.turn += (Math.round(this.turn / (Math.PI * 2)) * Math.PI * 2 - this.turn) * (1 - Math.exp(-dt * 0.8));
    this.#animateParts(g, now, dt, 1, false);
    if (chest) { this.camera.fov = 38; this.camera.position.set(0, 0, 0); this.camera.rotation.set(0, 0, 0); this.camera.updateProjectionMatrix(); this.#light(0, 0, -2.1); }
    else this.#pose(g, this.turn + Math.sin(now / 2600) * 0.16, 1 - 0.12 * (1 - ease(clamp01((now - this.equipAt) / 380))));
    g.visible = !chest;
    this.renderer.render(this.scene, this.camera);
  }
  #hideEffects() { this.flash.visible = this.tracer.visible = this.shot.visible = false; for (const m of [...this.flames, ...this.blasts]) m.visible = false; for (const s of this.shells) s.visible = false; }
  // 銃口を左上に向けて、画面いっぱいに収める
  #pose(g, turn, scale = 1) {
    const box = (g.userData.bounds ??= this.#bounds(g)), a = this.camera.aspect;
    g.scale.setScalar(scale); g.rotation.set(0, 0, 0); g.position.set(0, 0, 0);
    const fov = 16, span = box.max - box.min, h = box.top - box.bottom, half = Math.tan((fov * Math.PI) / 360), d = Math.max((span * 1.04) / 2 / (half * a), (h * 1.3) / 2 / half) + 0.4;
    g.position.set(0, -(box.top + box.bottom) / 2 * scale, ((box.max + box.min) / 2) * scale);
    const yaw = -Math.PI / 2 + 0.36 + turn;
    this.camera.fov = fov; this.camera.position.set(Math.sin(yaw) * d, d * 0.09, -Math.cos(yaw) * d); this.camera.up.set(0, 1, 0); this.camera.lookAt(0, 0, 0); this.camera.rotateZ(-0.09); this.camera.updateProjectionMatrix();
    this.sun.target.position.set(0, 0, 0); this.sun.position.set(-0.8, 2.6, 1).add(this.camera.position.clone().multiplyScalar(0.25));
  }
  #bounds(g) {
    let min = 9, max = -9, top = -9, bottom = 9; g.position.set(0, 0, 0); g.rotation.set(0, 0, 0); g.scale.setScalar(1); g.updateMatrixWorld(true);
    g.traverse((o) => { if (!o.isMesh) return; o.geometry.computeBoundingBox(); const b = o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld); min = Math.min(min, -b.max.z); max = Math.max(max, -b.min.z); top = Math.max(top, b.max.y); bottom = Math.min(bottom, b.min.y); });
    return { min, max, top, bottom };
  }

  /** 一覧用の静止画を作る。tools/bake-thumbs.cjs から使う。 */
  thumbnail(id, skin) {
    const shown = this.id, skinNow = this.#model(shown).userData.skin, at = this.equipAt, re = this.reloadAt, c = this.canvas, [w, h] = [c.width, c.height], asp = this.camera.aspect;
    this.renderer.setPixelRatio(1); this.renderer.setSize(480, 240, false); this.camera.aspect = 2; this.setWeapon(id, skin);
    const wasChest = this.chest.visible; this.chest.visible = this.chestGlow.visible = false; this.#hideEffects();
    const m = this.#model(id); m.visible = true; for (const k of ['bolt', 'pump', 'mag']) if (m.userData[k]) { m.userData[k].position.copy(m.userData[k].userData.home); m.userData[k].visible = true; }
    this.sun.castShadow = true; this.#pose(m, 0); this.renderer.toneMappingExposure = 1.8; this.renderer.render(this.scene, this.camera);
    const url = c.toDataURL('image/webp', 0.84);
    this.renderer.setSize(w, h, false); this.camera.aspect = asp; this.setWeapon(shown, skinNow); this.equipAt = at; this.reloadAt = re; this.chest.visible = wasChest;
    this.resize();
    return url;
  }
}

let shared = null;
/** 描画器は1つだけ作り、画面の間で移して使う(スマホではWebGLを複数持つと重い)。 */
export const gunView = () => (shared ??= new GunView());
