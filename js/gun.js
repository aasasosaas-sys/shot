// 画面右下に構える3Dの銃。モデルファイルは使わず、基本図形を組み合わせている。
import * as T from '../vendor/three.js';

const mat = (color, metalness = 0.5, roughness = 0.45) => new T.MeshStandardMaterial({ color, metalness, roughness });
const DARK = mat(0x23272b), STEEL = mat(0x5d666d, 0.7, 0.35), POLY = mat(0x3b4248, 0.1, 0.8), ACCENT = mat(0xff5a1f, 0.1, 0.6);

function box(g, m, w, h, d, x, y, z, rx = 0) {
  const o = new T.Mesh(new T.BoxGeometry(w, h, d), m); o.position.set(x, y, z); o.rotation.x = rx; g.add(o); return o;
}
function tube(g, m, r, len, x, y, z, r2 = r) {
  const o = new T.Mesh(new T.CylinderGeometry(r, r2, len, 20), m); o.rotation.x = Math.PI / 2; o.position.set(x, y, z); g.add(o); return o;
}

const BUILD = {
  rifle(g) {
    box(g, DARK, 0.09, 0.13, 0.55, 0, 0, 0);
    box(g, POLY, 0.1, 0.1, 0.42, 0, 0.005, -0.47);
    for (let i = 0; i < 5; i++) box(g, DARK, 0.106, 0.018, 0.045, 0, 0.012, -0.32 - i * 0.075);
    tube(g, STEEL, 0.018, 0.32, 0, 0.01, -0.82); tube(g, DARK, 0.03, 0.1, 0, 0.01, -0.99);
    box(g, STEEL, 0.045, 0.02, 0.8, 0, 0.075, -0.2);
    box(g, DARK, 0.055, 0.075, 0.12, 0, 0.12, -0.05); box(g, ACCENT, 0.058, 0.012, 0.03, 0, 0.13, -0.05);
    box(g, POLY, 0.06, 0.18, 0.08, 0, -0.14, 0.16, 0.35);
    box(g, POLY, 0.07, 0.15, 0.3, 0, -0.03, 0.4);
    box(g, ACCENT, 0.092, 0.02, 0.1, 0, -0.03, 0.08);
    g.userData = { mag: box(g, POLY, 0.055, 0.24, 0.1, 0, -0.17, -0.08, -0.2), muzzle: [0, 0.01, -1.07] };
  },
  shotgun(g) {
    box(g, DARK, 0.1, 0.13, 0.45, 0, 0, 0.05);
    tube(g, STEEL, 0.034, 0.85, 0, 0.035, -0.55); tube(g, STEEL, 0.026, 0.7, 0, -0.035, -0.48);
    const pump = tube(g, ACCENT, 0.05, 0.24, 0, -0.035, -0.5);
    for (let i = 0; i < 5; i++) tube(g, POLY, 0.053, 0.014, 0, -0.035, -0.42 - i * 0.04);
    box(g, STEEL, 0.012, 0.02, 0.02, 0, 0.08, -0.93);
    box(g, POLY, 0.07, 0.13, 0.42, 0, -0.07, 0.42, 0.18);
    g.userData = { pump, mag: pump, muzzle: [0, 0.035, -1.0] };
  },
  sniper(g) {
    box(g, POLY, 0.085, 0.12, 0.85, 0, -0.03, 0.05);
    tube(g, STEEL, 0.024, 0.95, 0, 0.03, -0.8); tube(g, DARK, 0.04, 0.14, 0, 0.03, -1.3);
    tube(g, DARK, 0.042, 0.4, 0, 0.14, 0); tube(g, DARK, 0.058, 0.12, 0, 0.14, -0.23); tube(g, DARK, 0.052, 0.09, 0, 0.14, 0.2);
    box(g, STEEL, 0.03, 0.06, 0.04, 0, 0.08, -0.1); box(g, STEEL, 0.03, 0.06, 0.04, 0, 0.08, 0.1);
    box(g, ACCENT, 0.088, 0.02, 0.22, 0, 0.0, -0.2);
    box(g, POLY, 0.07, 0.16, 0.25, 0, -0.06, 0.52);
    g.userData = { mag: box(g, DARK, 0.055, 0.12, 0.13, 0, -0.14, -0.02), muzzle: [0, 0.03, -1.4] };
  },
};

function buildChest() {
  const g = new T.Group(), wood = mat(0x7a4522, 0, 0.8), gold = mat(0xffc531, 0.6, 0.3);
  box(g, wood, 0.5, 0.22, 0.32, 0, 0, 0);
  for (const x of [-0.19, 0.19]) box(g, gold, 0.045, 0.235, 0.335, x, 0, 0);
  const lid = new T.Group(); lid.position.set(0, 0.11, -0.16); g.add(lid);
  box(lid, wood, 0.5, 0.12, 0.32, 0, 0.06, 0.16);
  for (const x of [-0.19, 0.19]) box(lid, gold, 0.045, 0.135, 0.335, x, 0.06, 0.16);
  box(lid, gold, 0.08, 0.1, 0.03, 0, 0, 0.33);
  const glow = new T.Mesh(new T.PlaneGeometry(0.9, 0.9), new T.MeshBasicMaterial({ map: flashTexture(), transparent: true, blending: T.AdditiveBlending, depthWrite: false }));
  glow.position.set(0, 0.2, 0); g.add(glow);
  g.userData = { lid, glow }; g.visible = false;
  return g;
}

function flashTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const x = c.getContext('2d'); x.translate(64, 64);
  const g = x.createRadialGradient(0, 0, 2, 0, 0, 62);
  g.addColorStop(0, '#fff'); g.addColorStop(0.3, '#ffd36b'); g.addColorStop(1, 'rgba(255,90,0,0)');
  x.fillStyle = g; x.beginPath();
  for (let i = 0; i < 16; i++) { const r = i % 2 ? 20 : 62, a = (i / 16) * Math.PI * 2; x.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
  x.fill();
  return new T.CanvasTexture(c);
}

export class GunView {
  constructor(canvas) {
    this.renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: true });
    this.scene = new T.Scene();
    this.camera = new T.PerspectiveCamera(50, 1, 0.05, 10);
    const sun = new T.DirectionalLight(0xffffff, 3); sun.position.set(-1.5, 3, 1);
    this.scene.add(new T.HemisphereLight(0xdfeaff, 0x6a5a48, 2.4), sun);
    this.models = {};
    for (const [id, build] of Object.entries(BUILD)) {
      const g = new T.Group(); build(g); g.visible = false; g.userData.magY = g.userData.mag.position.y;
      this.models[id] = g; this.scene.add(g);
    }
    this.flash = new T.Mesh(new T.PlaneGeometry(0.5, 0.5), new T.MeshBasicMaterial({ map: flashTexture(), transparent: true, blending: T.AdditiveBlending, depthWrite: false }));
    this.scene.add(this.flash);
    this.chest = buildChest(); this.scene.add(this.chest); this.chestAt = 0; this.chestMs = 1;
    this.recoil = 0; this.flashUntil = 0; this.aim = 0; this.reloadAt = 0; this.reloadMs = 1; this.last = 0;
    this.setWeapon('rifle');
    this.resize();
  }
  setWeapon(id) { this.id = id; for (const k in this.models) this.models[k].visible = k === id; this.reloadAt = 0; }
  fire() { this.recoil = this.id === 'rifle' ? 0.45 : 1; this.flashUntil = performance.now() + 45; this.flash.rotation.z = Math.random() * 6; }
  reload(ms) { this.reloadAt = performance.now(); this.reloadMs = ms; }
  openChest(ms) { this.chestAt = performance.now(); this.chestMs = ms; }
  closeChest() { this.chestAt = 0; }
  resize() {
    const w = innerWidth, h = innerHeight;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
  render(aiming) {
    const now = performance.now(), dt = Math.min(0.05, (now - this.last) / 1000); this.last = now;
    this.recoil *= Math.exp(-dt * 11);
    this.aim += ((aiming ? 1 : 0) - this.aim) * (1 - Math.exp(-dt * 16));
    const g = this.models[this.id], a = this.aim;
    const p = this.reloadAt ? (now - this.reloadAt) / this.reloadMs : 1;
    const dip = p < 1 ? Math.sin(Math.PI * Math.min(1, Math.max(0, p))) : 0;
    const c = this.chestAt ? (now - this.chestAt) / this.chestMs : 9;
    this.chest.visible = c < 1.35;
    if (this.chest.visible) {
      const rise = Math.min(1, c * 5), open = Math.min(1, Math.max(0, (c - 0.45) * 2.6));
      this.chest.position.set(0, -0.75 + rise * 0.45, -1.35);
      this.chest.rotation.set(0.3, Math.sin(c * 30) * 0.06 * (1 - open), 0);
      this.chest.userData.lid.rotation.x = -1.9 * open;
      this.chest.userData.glow.visible = open > 0;
      this.chest.userData.glow.scale.setScalar(open || 0.01);
      this.chest.userData.glow.rotation.z = now / 700;
    }
    const side = Math.min(0.42, 0.24 * this.camera.aspect);
    const sway = Math.sin(now / 900) * 0.005;
    g.position.set(side * (1 - a * 0.45), -0.33 - a * 0.05 - dip * 0.12 + sway, -0.72 + this.recoil * 0.13);
    g.rotation.set(this.recoil * 0.16 + dip * 0.35, 0.2 * (1 - a * 0.4), -dip * 0.5);
    const { mag, magY, pump, muzzle } = g.userData;
    if (pump) pump.position.z = -0.5 + Math.max(0, Math.sin(Math.min(1, dip + this.recoil) * Math.PI)) * 0.13;
    else mag.position.y = magY - dip * 0.35;
    this.flash.visible = now < this.flashUntil;
    if (this.flash.visible) { g.updateMatrixWorld(); this.flash.position.set(...muzzle).applyMatrix4(g.matrixWorld); }
    g.visible = !this.chest.visible;
    this.renderer.render(this.scene, this.camera);
  }
}
