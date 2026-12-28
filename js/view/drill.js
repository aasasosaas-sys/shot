// 練習モードの3D表示。カメラ映像の上に、的やゾンビを実際の床に立っているように重ねる。
import * as T from '../../vendor/three.js';
import { EYE, HEAD_Y } from '../drill.js';

const ease = (t) => t * t * (3 - 2 * t), clamp01 = (t) => Math.min(1, Math.max(0, t)), mix = (a, b, t) => a + (b - a) * t;
const hash = (x, y, z) => { const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return s - Math.floor(s); };
/** なめらかな3次元の模様(0〜1)。 */
function noise(x, y, z) {
  const [i, j, k] = [x, y, z].map(Math.floor), [u, v, w] = [x - i, y - j, z - k].map(ease), at = (a, b, c) => hash(i + a, j + b, k + c);
  const row = (b, c) => mix(at(0, b, c), at(1, b, c), u);
  return mix(mix(row(0, 0), row(1, 0), v), mix(row(0, 1), row(1, 1), v), w);
}
const rgb = (hex) => { const c = new T.Color(hex); return [c.r, c.g, c.b]; };
const blend = (a, b, t) => a.map((v, i) => mix(v, b[i], t));

/** 形を集め、頂点ごとに色をつけて1つにまとめる。paint(x,y,z)が色を返す。warpで形を崩す。 */
class Body {
  list = [];
  add(geo, paint, warp) {
    const p = geo.attributes.position;
    if (warp) { for (let i = 0; i < p.count; i++) p.setXYZ(i, ...warp(p.getX(i), p.getY(i), p.getZ(i))); geo.computeVertexNormals(); }
    const col = new Float32Array(p.count * 3); for (let i = 0; i < p.count; i++) col.set(paint(p.getX(i), p.getY(i), p.getZ(i)), i * 3);
    geo.setAttribute('color', new T.BufferAttribute(col, 3)); this.list.push(geo.index ? geo.toNonIndexed() : geo); return this;
  }
  build() {
    const g = new T.BufferGeometry();
    for (const k of ['position', 'normal', 'color']) { const n = this.list.reduce((a, b) => a + b.attributes[k].array.length, 0), out = new Float32Array(n); let o = 0; for (const b of this.list) { out.set(b.attributes[k].array, o); o += b.attributes[k].array.length; } g.setAttribute(k, new T.BufferAttribute(out, 3)); }
    // 細かい模様は、面の向きに合わせて貼る
    const { position: p, normal: q } = g.attributes, uv = new Float32Array(p.count * 2);
    for (let i = 0; i < p.count; i++) { const [a, b, c] = [q.getX(i), q.getY(i), q.getZ(i)].map(Math.abs); uv[i * 2] = (a > c && a > b ? p.getZ(i) : p.getX(i)) * 4.2; uv[i * 2 + 1] = (b > a && b > c ? p.getZ(i) : p.getY(i)) * 4.2; }
    g.setAttribute('uv', new T.BufferAttribute(uv, 2));
    return g;
  }
}
/** 上から下へ太さを並べた、手足や胴。points: [y, 太さ]。 */
const limb = (points, seg = 14, steps = 4) => {
  const fine = []; for (let i = 0; i < points.length - 1; i++) for (let k = 0; k < steps; k++) { const t = k / steps; fine.push([mix(points[i][0], points[i + 1][0], t), mix(points[i][1], points[i + 1][1], ease(t))]); }
  fine.push(points.at(-1)); return new T.LatheGeometry(fine.map(([y, r]) => new T.Vector2(Math.max(0.001, r), y)).reverse(), seg);
};
const ball = (r, x, y, z, sx = 1, sy = 1, sz = 1, d = 12) => new T.SphereGeometry(r, d, Math.ceil(d * 0.7)).scale(sx, sy, sz).translate(x, y, z);

const LOOKS = [
  { skin: '#7f8f6c', shirt: '#4a5a6b', pants: '#2c3036', hair: '#1d1712' },
  { skin: '#8d8a76', shirt: '#7a3f34', pants: '#3b3a33', hair: '#4a3d2c' },
  { skin: '#6f8478', shirt: '#8a8468', pants: '#27313f', hair: '#2a2a2a' },
];
/** 離れた場所にいる相手や仲間の見た目。 */
const PEOPLE = {
  gunman: [{ skin: '#c98f6b', shirt: '#7c2f22', pants: '#33415a', hair: '#24180f', hat: '#5a3a20', cloth: '#b8482c' }, { skin: '#b57d5a', shirt: '#2f5a4c', pants: '#40352a', hair: '#1a1410', hat: '#26221e', cloth: '#d8b04a' }],
  soldier: [{ skin: '#c08a68', shirt: '#5a6440', pants: '#4a4f3a', hair: '#1d1712', helmet: '#4b5438', cloth: '#262a24' }, { skin: '#a87452', shirt: '#4b5a68', pants: '#353c44', hair: '#17120e', helmet: '#3a4650', cloth: '#1f2326' }],
};
/** ゾンビの部品。原点はそれぞれの関節。正面は+z。 */
function zombieParts(look, seed) {
  const [skin, shirt, pants, hair] = [look.skin, look.shirt, look.pants, look.hair].map(rgb), blood = rgb('#3d0f0c'), rot = rgb('#39422f'), pale = rgb('#a9ab8d'), dark = rgb('#120d0b'), bone = rgb('#b9ae8c'), dirt = rgb('#2b241b');
  const n = (x, y, z, f) => noise(x * f + seed, y * f + seed * 2, z * f);
  const human = !!look.cloth, plain = (c, k = 0.12) => (x, y, z) => c.map((v) => v * (1 - k / 2 + n(x, y, z, 40) * k));
  const flesh = human ? plain(skin) : (x, y, z) => { let c = blend(skin, rot, clamp01(n(x, y, z, 16) * 1.5 - 0.45)); c = blend(c, pale, clamp01(n(x, y, z, 31) - 0.55)); return blend(c, blood, clamp01((n(x, y, z, 9) - 0.68) * 5)); };
  const cloth = (base, wear) => human ? plain(base, 0.35) : (x, y, z) => { let c = blend(base, dirt, clamp01(n(x, y, z, 7) * 1.3 - 0.35) * 0.75); c = blend(c, blood, clamp01((n(x + 3, y, z, 6) - 0.63) * 6) * 0.9); const hole = n(x, y + 5, z, 13) + (n(x, y, z, 55) - 0.5) * 0.12; return hole > wear ? flesh(x, y, z) : hole > wear - 0.05 ? dark : c.map((v) => v * (0.82 + n(x, y, z, 60) * 0.3)); };
  const ragged = (at, depth) => human ? (x, y, z) => [x, y, z] : (x, y, z) => [x * (1 + (n(x, y, z, 12) - 0.5) * 0.08), y < at ? y - (hash(Math.round(Math.atan2(z, x) * 5), 1, seed) - 0.3) * depth : y, z * (1 + (n(x, y, z, 12) - 0.5) * 0.08)];
  // 服のしわ
  const folds = (warp) => (x, y, z) => { const r = Math.hypot(x, z) || 1, a = Math.atan2(z, x), k = 1 + ((n(Math.cos(a) * 0.2, y * 0.55 + x * 0.5, Math.sin(a) * 0.2, 17) - 0.5) * 0.022 + Math.sin(y * 34 + a * 3 + n(x, y, z, 6) * 6) * 0.0028) / r; return warp(x * k, y, z * k); };
  const parts = {};

  const head = new Body(), eyes = [[-0.041, 0.018], [0.041, 0.018]];
  head.add(new T.SphereGeometry(0.115, 40, 30), (x, y, z) => {
    const socket = z > 0 ? Math.min(...eyes.map(([a, b]) => Math.hypot(x - a, (y - b) * 1.15))) : 1;
    if (human) return y > 0.03 + Math.max(0, z) * 0.5 ? hair : flesh(x, y, z);
    let c = flesh(x, y, z); c = blend(c, blend(dark, blood, 0.35), clamp01(1 - (socket - 0.012) / 0.03) * 0.95);
    if (z > 0.06 && Math.hypot(x * 1.6, y + 0.022) < 0.016) c = dark; // 崩れた鼻
    if (y < -0.045 && z > 0.02) c = blend(c, blood, clamp01(1.2 - Math.abs(x) / 0.055));
    const bald = n(x, y, z, 15); if (y > 0.035 + Math.max(0, z) * 0.45 && bald < 0.62) c = blend(hair, dark, bald);
    return c;
  }, (x, y, z) => {
    let [a, b, c] = [x * 0.84, y * 1.16, z * 0.98]; const front = clamp01(z / 0.08);
    if (y < 0) { const k = clamp01(-y / 0.1); a *= 1 - k * 0.24; c *= 1 - k * 0.08; }
    if (!human) for (const [ex, ey] of eyes) { const d = Math.hypot(a - ex, b - ey); c -= front * 0.022 * clamp01(1 - d / 0.034); }
    c += front * 0.012 * clamp01(1 - Math.abs(b - 0.052) / 0.016) * clamp01(1 - Math.abs(a) / 0.09); // 眉の骨
    c += front * 0.014 * clamp01(1 - Math.hypot(a * 1.5, b + 0.012) / 0.028);
    a *= 1 - 0.1 * clamp01(1 - Math.abs(b + 0.045) / 0.03) * front; // こけた頬
    const h = y > 0.05 ? (n(x, y, z, 40) - 0.4) * 0.012 : 0; return [a * (1 + h * 6), b + h, c];
  });
  for (const s of [-1, 1]) head.add(ball(0.026, s * 0.096, -0.005, -0.004, 0.45, 1.25, 0.8, 8), flesh);
  if (human) dress(head, look); else for (let i = 0; i < 7; i++) head.add(new T.BoxGeometry(0.0085, 0.013 + hash(i, 1, seed) * 0.006, 0.006).translate((i - 3) * 0.0105, -0.066, 0.088 - Math.abs(i - 3) * 0.0035), () => bone);
  head.add(limb([[-0.06, 0.05], [-0.16, 0.056], [-0.2, 0.07]], 12).translate(0, 0, -0.018), flesh);
  parts.head = head.build();
  parts.jaw = new Body().add(new T.SphereGeometry(0.062, 16, 12), (x, y, z) => (human ? rgb(look.cloth) : y > 0.008 ? blend(blood, dark, 0.5) : blend(flesh(x, y, z), blood, clamp01(z * 9))), (x, y, z) => [x * 0.95, Math.min(y, 0.012) * 0.62, z * 1.05 + 0.048])
    .add(new T.BoxGeometry(0.05, 0.011, 0.006).translate(0, 0.013, human ? 0.09 : 0.106), () => (human ? rgb(look.cloth) : bone)).build();
  parts.eyes = new Body().add(ball(0.0095, eyes[0][0], eyes[0][1], 0.081, 1, 1, 1, 10), () => [0.95, 0.74, 0.3]).add(ball(0.0095, eyes[1][0], eyes[1][1], 0.081, 1, 1, 1, 10), () => [0.95, 0.74, 0.3]).build();

  const squash = (warp) => (x, y, z) => { const [a, b, c] = warp(x, y, z); return [a, b, c * 0.62]; };
  parts.torso = new Body().add(limb([[0.53, 0.06], [0.5, 0.15], [0.45, 0.198], [0.34, 0.2], [0.18, 0.168], [0.05, 0.172], [-0.1, 0.19]], 40, 6), cloth(shirt, 0.7), squash(folds(ragged(-0.04, 0.1))))
    .add(ball(0.075, -0.185, 0.445, 0, 1, 0.95, 0.95), cloth(shirt, 0.74)).add(ball(0.075, 0.185, 0.445, 0, 1, 0.95, 0.95), cloth(shirt, 0.74))
    .add(limb([[0.06, 0.155], [-0.06, 0.168], [-0.13, 0.12]], 20), cloth(pants, 0.9), squash((x, y, z) => [x, y, z])).build();
  parts.upper = new Body().add(limb([[0.03, 0.06], [-0.06, 0.066], [-0.16, 0.062]], 18, 6), cloth(shirt, 0.76), folds(ragged(-0.12, 0.07))).add(limb([[-0.02, 0.043], [-0.14, 0.046], [-0.27, 0.036], [-0.3, 0.03]], 18, 7), flesh).build();
  const fore = new Body().add(limb([[0.02, 0.034], [-0.07, 0.042], [-0.2, 0.026], [-0.25, 0.024]], 18, 8), flesh).add(ball(0.04, 0, -0.29, 0, 0.95, 1.15, 0.5), flesh);
  for (let i = 0; i < 4; i++) { const g = limb([[0, 0.0095], [-0.04, 0.0085], [-0.085, 0.004]], 7).rotateX(0.35 + hash(i, 2, seed) * 0.55).rotateZ((i - 1.5) * 0.14).translate((i - 1.5) * 0.019, -0.325, 0); fore.add(g, (x, y, z) => blend(flesh(x, y, z), dark, clamp01((-0.365 - y) * 25))); }
  fore.add(limb([[0, 0.011], [-0.05, 0.006]], 7).rotateZ(0.8).translate(0.036, -0.285, 0.004), flesh); parts.fore = fore.build();
  parts.thigh = new Body().add(limb([[0.04, 0.09], [-0.1, 0.092], [-0.3, 0.068], [-0.45, 0.058]], 20, 5), cloth(pants, 0.84), folds((x, y, z) => [x, y, z])).build();
  parts.shin = new Body().add(limb([[0.03, 0.058], [-0.1, 0.064], [-0.3, 0.056], [-0.36, 0.06]], 20, 5), cloth(pants, 0.72), folds(ragged(-0.31, 0.1))).add(limb([[-0.2, 0.042], [-0.42, 0.034]], 10), flesh)
    .add(ball(0.055, 0, -0.44, 0.045, 0.88, 0.72, 2.05), (x, y, z) => blend(rgb('#1b1714'), dirt, n(x, y, z, 14)), (x, y, z) => [x, Math.max(y, -0.478), z]).build();
  return parts;
}

/** 人の頭に、帽子かヘルメット、色つき眼鏡、口元の布をつける。 */
function dress(head, look) {
  const top = rgb(look.hat ?? look.helmet), paint = () => top, band = () => top.map((v) => v * 0.4), cloth = () => rgb(look.cloth);
  if (look.hat) head.add(new T.CylinderGeometry(0.235, 0.225, 0.014, 32).scale(1, 1, 0.86).translate(0, 0.075, 0), paint, (x, y, z) => [x, y + Math.max(0, Math.abs(x) - 0.12) ** 2 * 4, z])
    .add(new T.CylinderGeometry(0.088, 0.116, 0.125, 28).translate(0, 0.14, 0), paint, (x, y, z) => [x, y - (y > 0.18 ? 0.03 * clamp01(1 - Math.abs(x) / 0.06) : 0), z]).add(new T.CylinderGeometry(0.118, 0.12, 0.022, 28).translate(0, 0.092, 0), band);
  else head.add(new T.SphereGeometry(0.137, 32, 16, 0, Math.PI * 2, 0, Math.PI * 0.55).translate(0, 0.03, -0.004), paint).add(new T.CylinderGeometry(0.139, 0.142, 0.018, 32).translate(0, 0.018, -0.004), band);
  for (const s of [-1, 1]) head.add(new T.CylinderGeometry(0.026, 0.026, 0.012, 18).rotateX(Math.PI / 2).translate(s * 0.036, 0.02, 0.108), () => [0.015, 0.02, 0.03]);
  head.add(new T.BoxGeometry(0.17, 0.008, 0.01).translate(0, 0.026, 0.1), () => [0.03, 0.03, 0.03]);
  head.add(new T.SphereGeometry(0.112, 28, 20, 0, Math.PI * 2, Math.PI * 0.5, Math.PI * 0.5).scale(0.9, 1.25, 1.04).translate(0, -0.012, 0.004), cloth);
}

/** 布目と肌荒れを兼ねた、白黒の細かい模様。頂点の色に掛け合わせる。 */
const grain = () => canvas(512, 512, (x, w, h) => {
  x.fillStyle = '#c4c4c4'; x.fillRect(0, 0, w, h);
  for (let i = 0; i < 70; i++) { const r = 20 + Math.random() * 70, a = Math.random() * w, b = Math.random() * h, v = Math.random() < 0.6 ? '40,36,32' : '255,255,250'; for (const dx of [-w, 0, w]) for (const dy of [-h, 0, h]) { const g = x.createRadialGradient(a + dx, b + dy, 0, a + dx, b + dy, r); g.addColorStop(0, `rgba(${v},.2)`); g.addColorStop(1, `rgba(${v},0)`); x.fillStyle = g; x.fillRect(a + dx - r, b + dy - r, r * 2, r * 2); } }
  x.lineWidth = 1; for (let i = 0; i < 512; i += 3) { x.strokeStyle = `rgba(20,18,16,${0.1 + Math.random() * 0.16})`; x.beginPath(); x.moveTo(i, 0); x.lineTo(i, h); x.stroke(); x.beginPath(); x.moveTo(0, i); x.lineTo(w, i); x.stroke(); }
  x.globalAlpha = 0.45; speckle(x, w, h, 16000, ['#1c1814', '#fff', '#5a5249']);
  x.globalAlpha = 0.5; for (let i = 0; i < 60; i++) { x.strokeStyle = i % 3 ? '#2a231d' : '#e8e4da'; x.beginPath(); let a = Math.random() * w, b = Math.random() * h; x.moveTo(a, b); for (let k = 0; k < 6; k++) x.lineTo((a += (Math.random() - 0.5) * 22), (b += (Math.random() - 0.5) * 22)); x.stroke(); }
});

function canvas(w, h, draw) { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); const t = new T.CanvasTexture(c); t.colorSpace = 'srgb'; t.anisotropy = 4; return t; }
const speckle = (x, w, h, n, colors) => { for (let i = 0; i < n; i++) { x.fillStyle = colors[i % colors.length]; const s = 0.5 + Math.random() * 1.8; x.fillRect(Math.random() * w, Math.random() * h, s, s); } };
const wallTexture = () => canvas(256, 512, (x, w, h) => {
  x.fillStyle = '#85837c'; x.fillRect(0, 0, w, h); x.globalAlpha = 0.2; speckle(x, w, h, 9000, ['#2e2d2a', '#c9c5b8', '#5d5a52']);
  x.globalAlpha = 0.35; for (let i = 0; i < 14; i++) { const g = x.createLinearGradient(0, 0, 0, h * Math.random()); g.addColorStop(0, '#3a3833'); g.addColorStop(1, 'rgba(58,56,51,0)'); x.fillStyle = g; x.fillRect(Math.random() * w, 0, 4 + Math.random() * 18, h); }
  x.globalAlpha = 1; x.save(); x.beginPath(); x.rect(0, 40, w, 54); x.clip(); x.fillStyle = '#d79a22'; x.fillRect(0, 40, w, 54); x.fillStyle = '#1f1e1b'; for (let i = -2; i < 8; i++) { x.beginPath(); x.moveTo(i * 52, 94); x.lineTo(i * 52 + 26, 94); x.lineTo(i * 52 + 80, 40); x.lineTo(i * 52 + 54, 40); x.fill(); } x.restore();
  x.globalAlpha = 0.25; speckle(x, w, 110, 2500, ['#000', '#85837c']);
});
const softTexture = () => canvas(128, 128, (x) => { const g = x.createRadialGradient(64, 64, 4, 64, 64, 64); g.addColorStop(0, 'rgba(0,0,0,.62)'); g.addColorStop(0.5, 'rgba(0,0,0,.34)'); g.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = g; x.fillRect(0, 0, 128, 128); });
const holeTexture = () => canvas(256, 256, (x) => {
  const blob = (r, c, rough) => { x.fillStyle = c; x.beginPath(); for (let i = 0; i <= 40; i++) { const a = (i / 40) * Math.PI * 2, d = r * (1 - rough * hash(i % 40, r, 3)); x.lineTo(128 + Math.cos(a) * d, 128 + Math.sin(a) * d); } x.fill(); };
  x.strokeStyle = 'rgba(14,10,8,.85)'; for (let i = 0; i < 15; i++) { let a = (i / 15) * 6.28 + hash(i, 1, 1), r = 55; x.lineWidth = 3.5; x.beginPath(); x.moveTo(128 + Math.cos(a) * r, 128 + Math.sin(a) * r); while (r < 80 + hash(i, 2, 2) * 44) { r += 9; a += (hash(i, r, 5) - 0.5) * 0.24; x.lineTo(128 + Math.cos(a) * r, 128 + Math.sin(a) * r); } x.stroke(); }
  blob(82, '#4a3c2d', 0.3); x.globalAlpha = 0.5; x.save(); x.beginPath(); x.arc(128, 128, 62, 0, 7); x.clip(); speckle(x, 256, 256, 2600, ['#241b13', '#6f5b44', '#392d21']); x.restore(); x.globalAlpha = 1; blob(56, '#0c0806', 0.22);
});

const BITS = 90;
export class DrillView {
  time = 0; zombies = new Map(); pool = []; figures = new Map(); cast = {}; plates = new Map(); platePool = [];
  constructor(environment) {
    const s = this.scene = new T.Scene(); s.environment = environment; s.environmentIntensity = 0.75;
    this.camera = new T.PerspectiveCamera(50, 1, 0.1, 60); this.camera.matrixAutoUpdate = false;
    const sun = new T.DirectionalLight(0xfff1df, 2.4); sun.position.set(-2, 5, 3); const rim = new T.DirectionalLight(0xa9c8ff, 1.2); rim.position.set(3, 2, -4); s.add(sun, rim);
    // 見えない床。床より下にある体を隠し、地面から出てくるように見せる
    const floor = new T.Mesh(new T.PlaneGeometry(60, 60).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({ colorWrite: false })); floor.renderOrder = -2; s.add(floor); this.floor = floor;
    const decal = (map) => new T.MeshBasicMaterial({ map, transparent: true, depthWrite: false });
    this.mats = { shadow: decal(softTexture()), hole: holeTexture(), eyes: new T.MeshBasicMaterial({ vertexColors: true, toneMapped: false }) }; this.flat = new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0, 0.006, 0);
    const bits = this.bits = new T.InstancedMesh(new T.BoxGeometry(1, 1, 1), new T.MeshStandardMaterial({ roughness: 0.9 }), BITS); bits.frustumCulled = false; s.add(bits);
    this.dots = Array.from({ length: BITS }, () => ({ until: -1, p: [0, 0, 0], v: [0, 0, 0], size: 0, life: 1 })); this.nextDot = 0; const m = new T.Matrix4().makeScale(0, 0, 0); for (let i = 0; i < BITS; i++) { bits.setMatrixAt(i, m); bits.setColorAt(i, new T.Color(0xffffff)); }
  }
  /** 時間のかかる形作りを、待っている間に1つずつ済ませる。作り終えていたらfalse。 */
  warm(kind, people) {
    const make = (list, all, k) => { if (list.length >= all.length) return false; list.push(zombieParts(all[list.length], list.length * k[0] + k[1])); return true; };
    if (kind === 'zombie' && make(this.looks ??= [], LOOKS, [7.3, 1])) return true;
    const cast = people && { zombie: 'soldier', duel: 'gunman' }[kind]; return !!cast && make(this.cast[cast] ??= [], PEOPLE[cast], [5.1, 2]);
  }
  /** 始める前に使う部品を作っておく。途中で画面が止まらないように。 */
  prepare(drill, renderer) {
    this.clear(); while (this.warm(drill.kind, !!drill.people?.length)); this.floor.visible = drill.kind === 'zombie'; // 遠い球は、床より低い方向にも出る
    if (drill.kind === 'zombie') { while (this.pool.length < 4 + 2 * Math.min(3, drill.crew)) this.pool.push(this.#makeZombie()); for (const z of this.pool) { this.scene.add(z.root, z.shadow, z.hole); z.root.position.set(0, 0, -4); } }
    else { while (this.platePool.length < 6) this.platePool.push(this.#makePlate()); for (const p of this.platePool) { this.scene.add(p.root); p.root.position.set(0, 1, -5); } this.#walls(drill); }
    this.camera.matrix.setPosition(0, EYE, 0); this.camera.matrixWorldNeedsUpdate = true; renderer.render(this.scene, this.camera);
    for (const f of drill.people ?? []) this.#figure(f, drill, 0);
    if (this.figures.size) renderer.render(this.scene, this.camera);
    for (const o of [...this.pool, ...this.platePool]) this.#away(o);
  }
  #away(o) { for (const k of ['root', 'shadow', 'hole', 'tag']) if (o[k]) this.scene.remove(o[k]); }
  clear() {
    for (const z of this.zombies.values()) { this.#away(z); this.pool.push(z); } this.zombies.clear();
    for (const id of [...this.figures.keys()]) this.#dismiss(id);
    for (const p of this.plates.values()) { this.#away(p); this.platePool.push(p); } this.plates.clear();
    if (this.set) { this.scene.remove(this.set); this.set.traverse((o) => { if (o.isMesh && o.geometry !== this.flat) o.geometry.dispose(); }); } this.set = null; for (const d of this.dots) d.until = -1;
  }
  #decal(mat) { const m = new T.Mesh(this.flat, mat); m.renderOrder = -1; return m; }
  #dismiss(id) { const v = this.figures.get(id); this.#away(v); v.tag.material.map.dispose(); v.tag.material.dispose(); v.mat.dispose(); v.hole.material.dispose(); this.figures.delete(id); }
  /** 離れた場所にいる人。up: 銃を構える度合い、down: 倒れているか。 */
  #figure(f, drill, dt) {
    let v = this.figures.get(f.id);
    if (!v) {
      const kind = drill.kind === 'duel' ? 'gunman' : 'soldier', looks = this.cast[kind];
      v = this.#makeZombie(looks[f.look % looks.length]); v.mat.bumpScale = 0.5; v.mat.roughness = 0.8; v.j.jaw.visible = false; // 口元は布で隠れる
      const long = kind === 'soldier', metal = this.gunMetal ??= new T.MeshStandardMaterial({ color: 0x202327, roughness: 0.4, metalness: 0.7 }), part = (w, h, d, y, z) => { const m = new T.Mesh(this.cube ??= new T.BoxGeometry(1, 1, 1), metal); m.scale.set(w, h, d); m.position.set(0, y, z); v.j.foreR.add(m); };
      if (long) { part(0.05, 0.62, 0.075, -0.4, 0.05); part(0.022, 0.26, 0.022, -0.8, 0.06); part(0.035, 0.05, 0.14, -0.42, -0.05); } else { part(0.024, 0.2, 0.03, -0.45, 0.045); part(0.042, 0.075, 0.055, -0.37, 0.04); part(0.03, 0.05, 0.11, -0.33, 0); }
      const map = canvas(512, 96, (x) => { x.font = '700 52px system-ui,sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.lineWidth = 10; x.lineJoin = 'round'; x.strokeStyle = '#000c'; x.strokeText(f.name, 256, 48, 500); x.fillStyle = '#fff'; x.fillText(f.name, 256, 48, 500); });
      v.tag = new T.Mesh(this.label ??= new T.PlaneGeometry(0.96, 0.18), new T.MeshBasicMaterial({ map, transparent: true, depthWrite: false, toneMapped: false })); // 名札
      Object.assign(v, { x: f.x, z: f.z, turn: f.face, up: f.up, fall: f.down ? 1 : 0, walk: 0, kick: 0, shots: f.shots ?? 0 }); this.scene.add(v.root, v.shadow, v.tag); this.figures.set(f.id, v);
    }
    const near = drill.kind === 'duel' ? 1 : 1 - Math.exp(-dt * 7), go = Math.hypot(f.x - v.x, f.z - v.z) * near; v.x += (f.x - v.x) * near; v.z += (f.z - v.z) * near; v.walk += go * 5;
    v.stride = (v.stride ?? 0) + (Math.min(1, go / Math.max(dt, 0.001)) - (v.stride ?? 0)) * Math.min(1, dt * 8);
    v.turn += Math.atan2(Math.sin(f.face - v.turn), Math.cos(f.face - v.turn)) * near; v.up += (f.up - v.up) * Math.min(1, dt * 14); v.fall += ((f.down ? 1 : 0) - v.fall) * Math.min(1, dt * 5);
    if ((f.shots ?? 0) !== v.shots) { v.shots = f.shots; v.kick = 1; this.burst([v.x + Math.sin(v.turn) * 0.8, 1.35, v.z + Math.cos(v.turn) * 0.8], 10, ['#ffd27a', '#fff2c0', '#ff8a2e'], { size: 0.03, speed: 1.6, up: 0.8, life: 0.25 }); }
    v.kick *= Math.exp(-dt * 9);
    const { root, j } = v, s = Math.sin(v.walk) * 0.45 * v.stride, breath = Math.sin(this.time * 1.8 + f.look) * 0.015;
    root.position.set(v.x, v.fall * 0.12, v.z); root.rotation.set(-v.fall * 1.5, v.turn, 0, 'YXZ'); j.torso.rotation.set(0.03 + breath, 0, 0); j.head.rotation.set(0, 0, 0); j.jaw.rotation.x = 0;
    j.legL.rotation.x = -s; j.legR.rotation.x = s; j.shinL.rotation.x = Math.max(0, -s) + 0.04; j.shinR.rotation.x = Math.max(0, s) + 0.04; j.legL.rotation.z = -0.07; j.legR.rotation.z = 0.07;
    const long = drill.kind !== 'duel', up = v.up * (1 - v.fall);
    j.armR.rotation.set(-0.08 - up * (long ? 1.05 : 1.4) - v.kick * 0.35, 0, 0.1 - up * 0.12); j.foreR.rotation.x = -0.12 - up * (long ? 0.42 : 0.02);
    j.armL.rotation.set(-0.05 - (long ? up * 1.15 : 0) - v.fall * 0.4, 0, -0.12 + (long ? up * 0.85 : 0)); j.foreL.rotation.x = -0.15 - (long ? up * 0.3 : 0);
    v.shadow.position.set(v.x, 0, v.z); v.shadow.scale.setScalar(1.05); const eye = this.camera.matrix.elements; v.tag.position.set(v.x, 2.04, v.z); v.tag.rotation.y = Math.atan2(eye[12] - v.x, eye[14] - v.z); v.tag.visible = v.fall < 0.5;
  }
  #makeZombie(L = this.looks[0]) {
    if (!this.grain) { this.grain = grain(); this.grain.wrapS = this.grain.wrapT = T.RepeatWrapping; }
    const mat = new T.MeshStandardMaterial({ vertexColors: true, map: this.grain, bumpMap: this.grain, bumpScale: 1.6, roughness: 0.92, metalness: 0, envMapIntensity: 0.7 }), root = new T.Group(), hip = new T.Group(), j = { hip };
    const mesh = (name, parent, x, y, z) => { const g = new T.Group(); g.position.set(x, y, z); const m = new T.Mesh(L[name], name === 'eyes' ? this.mats.eyes : mat); m.userData.part = name; g.add(m); parent.add(g); return g; };
    hip.position.y = 0.94; root.add(hip); j.torso = mesh('torso', hip, 0, 0, 0); j.head = mesh('head', j.torso, 0, HEAD_Y - 0.94, 0.02); j.jaw = mesh('jaw', j.head, 0, -0.078, 0.004); mesh('eyes', j.head, 0, 0, 0);
    for (const [s, k] of [[-1, 'L'], [1, 'R']]) { j[`arm${k}`] = mesh('upper', j.torso, s * 0.215, 0.44, 0); j[`fore${k}`] = mesh('fore', j[`arm${k}`], 0, -0.29, 0); if (s < 0) j[`fore${k}`].scale.x = -1; j[`leg${k}`] = mesh('thigh', hip, s * 0.095, -0.03, 0); j[`shin${k}`] = mesh('shin', j[`leg${k}`], 0, -0.44, 0); }
    const hole = this.#decal(new T.MeshBasicMaterial({ map: this.mats.hole, transparent: true, depthWrite: false }));
    return { root, j, mat, shadow: this.#decal(this.mats.shadow), hole };
  }
  #makePlate() {
    this.orb ??= new T.SphereGeometry(1, 40, 28);
    const mat = new T.MeshPhysicalMaterial({ color: 0xff4d12, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.12, emissive: 0xff3a00, emissiveIntensity: 0.28 }), root = new T.Mesh(this.orb, mat); return { root, mat };
  }
  #walls(drill) {
    this.set = new T.Group(); this.wallMat ??= new T.MeshStandardMaterial({ map: wallTexture(), roughness: 0.95 });
    for (const w of drill.walls) { const m = new T.Mesh(new T.BoxGeometry(w.w, w.h, 0.12), this.wallMat), a = Math.atan2(-w.x, -w.z); m.position.set(w.x, w.h / 2, w.z); m.rotation.y = a; const s = this.#decal(this.mats.shadow); s.position.set(w.x, 0, w.z); s.rotation.y = a; s.scale.set(w.w * 1.7, 1, 0.9); this.set.add(m, s); }
    this.scene.add(this.set);
  }
  /** 破片を散らす。 */
  burst(at, count, colors, { speed = 1.6, size = 0.02, up = 1.2, life = 0.6 } = {}) {
    for (let i = 0; i < count; i++) { const k = this.nextDot++ % BITS, d = this.dots[k], a = Math.random() * 6.28, s = speed * (0.3 + Math.random() * 0.7); d.p = [...at]; d.v = [Math.cos(a) * s, up * (0.3 + Math.random()), Math.sin(a) * s]; d.size = size * (0.5 + Math.random()); d.life = life * (0.6 + Math.random() * 0.6); d.until = this.time + d.life; this.bits.setColorAt(k, new T.Color(colors[i % colors.length])); }
    this.bits.instanceColor.needsUpdate = true;
  }
  #zombie(z, now) {
    let v = this.zombies.get(z.id);
    if (!v) { v = this.pool.pop() ?? this.#makeZombie(); v.root.traverse((o) => { if (o.isMesh) o.geometry = this.looks[z.look][o.userData.part]; }); v.home = [z.x, z.z]; this.scene.add(v.root, v.shadow, v.hole); this.zombies.set(z.id, v); this.burst([z.x, 0.05, z.z], 14, ['#4a3c2d', '#2a2119', '#6f5b44'], { size: 0.045, up: 1.9, speed: 0.9 }); }
    const { root, j, mat } = v, s = z.scale, hurt = clamp01(1 - (now - z.hurt) / 0.28), dead = z.dead ? now - z.dead : 0, fall = z.dead ? ease(clamp01(dead / 0.55)) : 0, sink = z.dead ? clamp01((dead - 1) / 0.8) : 0, up = 1 - ease(z.rise), w = z.walk, run = z.type === 'runner' ? 1.35 : 1, bite = clamp01(1 - (now - z.bit) / 0.45), close = z.biteAt && !z.dead ? clamp01(1 - (z.biteAt - now) / 0.35) * (z.biteAt > now ? 1 : 0) : 0;
    root.scale.setScalar(s); root.position.set(z.x, -(1 - z.rise) * 1.8 * s - sink * 0.6, z.z); root.rotation.set(0, 0, 0); root.rotation.order = 'YXZ'; root.rotation.y = z.face; root.rotation.x = -fall * 1.5;
    const sway = Math.sin(w) * 0.09, wave = Math.sin(now * 1.7 + z.id);
    j.hip.position.y = 0.94 - Math.abs(Math.sin(w)) * 0.02; j.torso.rotation.set(0.1 * run - hurt * 0.3 + bite * 0.35, sway * 0.7 + hurt * 0.25 * (z.id % 2 ? 1 : -1), sway * 0.6);
    j.head.rotation.set(-0.08 - hurt * 0.3 + wave * 0.05, -sway * 0.5, 0.16 * (z.id % 2 ? 1 : -1) + wave * 0.06); j.jaw.rotation.x = 0.25 + 0.16 * Math.sin(now * 3 + z.id) + Math.max(bite, close) * 0.35;
    for (const [k, q] of [['L', 0], ['R', Math.PI]]) {
      const step = Math.sin(w + q); j[`leg${k}`].rotation.x = -step * 0.42 * run; j[`shin${k}`].rotation.x = Math.max(0, Math.cos(w + q)) * 0.6 * run + 0.06;
      const reach = (k === 'L' ? 1.25 : 1.45) + wave * 0.08 + up * 1.1 + close * 0.5 - bite * 0.5; j[`arm${k}`].rotation.set(-reach * (1 - fall * 0.5), 0, (k === 'L' ? -1 : 1) * (0.1 + fall * 0.7)); j[`fore${k}`].rotation.x = -0.22 - 0.12 * Math.sin(now * 2.3 + q) - close * 0.4;
    }
    mat.emissive.setRGB(hurt * 0.4, hurt * 0.1, hurt * 0.06);
    v.shadow.position.set(z.x, 0, z.z); v.shadow.scale.setScalar(mix(0.2, 1.15 * s, z.rise) * (1 - sink) + 0.001);
    const age = now - z.born; v.hole.visible = age < 5 || !!z.dead; v.hole.position.set(...(z.dead ? [z.x, 0, z.z] : [v.home[0], 0, v.home[1]])); v.hole.scale.setScalar((z.dead ? clamp01((dead - 0.5) * 3) : ease(clamp01(age * 4))) * 1.25 * s + 0.001); v.hole.material.opacity = z.dead ? 1 - clamp01((dead - 1.5) / 0.3) : clamp01(5 - age);
  }
  #plate(t, now) {
    let v = this.plates.get(t.id);
    if (!v) { v = this.platePool.pop() ?? this.#makePlate(); this.scene.add(v.root); this.plates.set(t.id, v); }
    const up = ease(clamp01((now - t.born) / 0.09)), gone = t.down ? clamp01((now - t.down) / (t.lost ? 0.2 : 0.07)) : 0;
    v.root.position.set(t.x, t.y, t.z); v.root.scale.setScalar(t.r * (0.35 + 0.65 * up) * (1 - gone) * (0.72 + 0.28 * t.hp) + 0.0001);
    v.mat.color.set(t.on ? 0x2fe07a : 0xff4d12); v.mat.emissive.set(t.on ? 0x12b050 : 0xff3a00); // 照準が合っている間は緑
  }
  /** 状態に合わせて配置する。pose: 目の位置と向き、fov: 縦の画角(度)。 */
  sync(drill, pose, fov, aspect, dt, eye = [pose.x, EYE, 0]) {
    this.time += dt; const now = drill.time, c = this.camera, V = (a) => new T.Vector3(...a);
    c.matrix.makeBasis(V(pose.right), V(pose.up), V(pose.back)).setPosition(...eye); this.floor.position.set(eye[0], 0, eye[2]); c.matrixWorldNeedsUpdate = true; c.fov = fov; c.aspect = aspect; c.updateProjectionMatrix();
    const [list, shown, pool, draw] = drill.kind === 'zombie' ? [drill.zombies, this.zombies, this.pool, (z) => this.#zombie(z, now)] : [drill.targets, this.plates, this.platePool, (t) => this.#plate(t, now)];
    for (const o of list) draw(o);
    const people = drill.people ?? []; for (const f of people) this.#figure(f, drill, dt); for (const id of [...this.figures.keys()]) if (!people.some((f) => f.id === id)) this.#dismiss(id);
    for (const [id, v] of shown) if (!list.some((o) => o.id === id)) { this.#away(v); shown.delete(id); pool.push(v); }
    const m = new T.Matrix4();
    this.dots.forEach((d, i) => {
      if (d.until < 0) return;
      const left = d.until - this.time; d.v[1] -= 6 * dt; for (let k = 0; k < 3; k++) d.p[k] += d.v[k] * dt;
      if (left <= 0) d.until = -1; const s = left > 0 ? d.size * clamp01(left / d.life * 1.6) : 0; m.makeRotationY(i + this.time * 7).scale(new T.Vector3(s, s, s)).setPosition(...d.p); this.bits.setMatrixAt(i, m);
    });
    this.bits.instanceMatrix.needsUpdate = true;
  }
}
