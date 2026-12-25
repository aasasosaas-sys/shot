// 銃の質感。金属の梨地、樹脂のシボ、木目などをその場で描き、凹凸・粗さ・すり減りまで付ける。
import * as T from '../../vendor/three.js';
import { ROLES } from './models.js';

/* ---------- 模様づくりの道具 ---------- */
const SIZE = 256;
function rng(seed) { return () => (seed = (seed * 48271) % 2147483647) / 2147483647; }
/** 継ぎ目なく並べられる、なめらかなノイズ(0〜1)。 */
function noise(cx, cy, octaves, seed) {
  const out = new Float32Array(SIZE * SIZE); let amp = 1, total = 0;
  const axis = (n) => { const a = new Int32Array(SIZE), b = new Int32Array(SIZE), f = new Float32Array(SIZE); for (let i = 0; i < SIZE; i++) { const u = (i / SIZE) * n, k = u | 0, t = u - k; a[i] = k; b[i] = (k + 1) % n; f[i] = t * t * (3 - 2 * t); } return [a, b, f]; };
  for (let o = 0; o < octaves; o++, amp *= 0.55) {
    const w = Math.min(SIZE, cx << o), h = Math.min(SIZE, cy << o), r = rng(seed + o * 97), g = new Float32Array(w * h); total += amp;
    for (let i = 0; i < g.length; i++) g[i] = r();
    const [xa, xb, xf] = axis(w), [ya, yb, yf] = axis(h);
    for (let y = 0, i = 0; y < SIZE; y++) {
      const p = ya[y] * w, q = yb[y] * w, fy = yf[y];
      for (let x = 0; x < SIZE; x++, i++) { const a = xa[x], b = xb[x], fx = xf[x], t = g[p + a] + (g[p + b] - g[p + a]) * fx, u = g[q + a] + (g[q + b] - g[q + a]) * fx; out[i] += amp * (t + (u - t) * fy); }
    }
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}
function texture(pixel, { srgb = false } = {}) {
  const c = document.createElement('canvas'); c.width = c.height = SIZE;
  const x = c.getContext('2d'), img = x.createImageData(SIZE, SIZE), d = img.data;
  for (let i = 0, k = 0; i < SIZE * SIZE; i++, k += 4) { const p = pixel(i, i % SIZE, (i / SIZE) | 0); d[k] = p[0]; d[k + 1] = p[1]; d[k + 2] = p[2]; d[k + 3] = 255; }
  x.putImageData(img, 0, 0);
  return wrapTex(c, srgb);
}
/** 柄の細かさを変える。 */
function repeated(t, n) { t.repeat.set(n, n); return t; }
function wrapTex(canvas, srgb) { const t = new T.CanvasTexture(canvas); t.wrapS = t.wrapT = T.RepeatWrapping; t.anisotropy = 4; if (srgb) t.colorSpace = 'srgb'; return t; }
function painted(paint, seed = 7) { const c = document.createElement('canvas'); c.width = c.height = SIZE; paint(c.getContext('2d'), rng(seed)); return wrapTex(c, true); }
/** 高さから法線マップを作る。 */
function normalMap(h, k, repeat = 1) {
  const at = (x, y) => h[((y + SIZE) % SIZE) * SIZE + ((x + SIZE) % SIZE)];
  const t = texture((i, x, y) => { const dx = (at(x - 1, y) - at(x + 1, y)) * k, dy = (at(x, y - 1) - at(x, y + 1)) * k, l = 127 / Math.hypot(dx, dy, 1); return [128 + dx * l, 128 - dy * l, 128 + l]; });
  t.repeat.set(repeat, repeat);
  return t;
}
/** 継ぎ目が出ないよう、端をまたぐものは反対側にも描く。 */
function tiled(x, px, py, r, fn) { for (const ox of [-SIZE, 0, SIZE]) for (const oy of [-SIZE, 0, SIZE]) if (px + ox > -r && px + ox < SIZE + r && py + oy > -r && py + oy < SIZE + r) { x.save(); x.translate(px + ox, py + oy); fn(); x.restore(); } }
const lazy = (fn) => { let v; return () => (v ??= fn()); };
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

/* ---------- 共通の凹凸 ---------- */
const grain = lazy(() => normalMap(noise(128, 128, 2, 3), 1.1, 3));                         // 梨地(サンドブラスト)
const stipple = lazy(() => { const n = noise(64, 64, 2, 21); return normalMap(n.map((v) => Math.min(1, Math.max(0, (v - 0.35) * 2.4))), 2.2, 4); }); // 樹脂のシボ
const brushed = lazy(() => normalMap(noise(4, 128, 2, 9), 0.8, 2));                         // ヘアライン
const smudge = lazy(() => { const a = noise(4, 4, 5, 33), b = noise(3, 90, 2, 5); return texture((i) => { const v = 150 + (a[i] - 0.5) * 190 + (b[i] - 0.5) * 60; return [v, v, v]; }); }); // 粗さのむら(手あか)
const wearNoise = lazy(() => { const a = noise(16, 16, 4, 41), b = noise(6, 6, 3, 77); return texture((i) => { const v = 255 * Math.min(1, Math.max(0, (a[i] * 0.65 + b[i] * 0.35 - 0.3) * 2.4)); return [v, v, v]; }); });

/**
 * 塗装や表面処理の質感を持った材質。wearは角のすり減り(0〜1)で、下地のbareが見える。
 */
function surface({ color = 0xffffff, map = null, metal = 0.5, rough = 0.5, normal = null, normalScale = 0.5, wear = 0.35, bare = 0xb9bcc0, scratch = 0, coat = 0, coatRough = 0.08, irid = 0, emissive = null, emissiveMap = null, glow = 1 }) {
  const base = { color, map, metalness: metal, roughness: Math.min(1, rough * 1.6), roughnessMap: smudge(), normalMap: normal };
  // 透明な塗り重ねがいらない部品は、軽いほうの材質にする
  const m = !coat && !irid ? new T.MeshStandardMaterial(base) : new T.MeshPhysicalMaterial({ ...base, clearcoat: coat, clearcoatRoughness: coatRough, iridescence: irid, iridescenceIOR: 1.9, iridescenceThicknessMinimum: 180, iridescenceThicknessMaximum: 620 });
  if (normal) m.normalScale.set(normalScale, normalScale);
  if (emissive !== null) { m.emissive.set(emissive); m.emissiveMap = emissiveMap; m.emissiveIntensity = glow; }
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uWear: { value: wearNoise() }, uBare: { value: new T.Color(bare) }, uAmount: { value: wear }, uScratch: { value: scratch } });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float edge; varying float vEdge; varying vec2 vWear;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvEdge = edge; vWear = uv;`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D uWear; uniform vec3 uBare; uniform float uAmount, uScratch; varying float vEdge; varying vec2 vWear;\nfloat gWear;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        float wn = texture2D(uWear, vWear * 1.7).r, wl = texture2D(uWear, vWear * vec2(0.6, 7.0)).r;
        gWear = smoothstep(1.0 - uAmount, 1.12 - uAmount * 0.7, vEdge * 0.75 + wn * 0.45) * step(0.02, vEdge) * step(0.001, uAmount);
        gWear = max(gWear, uScratch * smoothstep(0.72, 0.9, wn * 0.55 + wl * 0.5));
        diffuseColor.rgb = mix(diffuseColor.rgb, uBare, gWear);`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.34, gWear);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor, 1.0, gWear);');
  };
  m.customProgramCacheKey = () => 'worn';
  return m;
}

/* ---------- よく使う部品の質感 ---------- */
const anodized = (color, o = {}) => surface({ color, metal: 0.72, rough: 0.46, normal: grain(), normalScale: 0.35, wear: 0.34, ...o });
const steel = (color, o = {}) => surface({ color, metal: 1, rough: 0.27, normal: brushed(), normalScale: 0.25, wear: 0.3, bare: 0xd9dbdd, ...o });
const polymer = (color, o = {}) => surface({ color, metal: 0, rough: 0.62, normal: stipple(), normalScale: 0.55, wear: 0, ...o });
const paint = (map, o = {}) => surface({ map, metal: 0.1, rough: 0.5, normal: grain(), normalScale: 0.35, wear: 0.42, bare: 0x55585c, ...o });
const set = (BODY, METAL, GRIP, ACCENT, GLOW = 0x35d6ff) => ({ BODY, METAL, GRIP, ACCENT, glow: GLOW });

function camo(colors, seed) {
  const fields = colors.slice(1).map((_, i) => noise(5 + i * 2, 4 + i, 4, seed + i * 31)), rgb = colors.map((c) => [(c >> 16) & 255, (c >> 8) & 255, c & 255]), fine = noise(90, 90, 2, seed);
  return texture((i) => { let c = rgb[0]; fields.forEach((f, k) => { if (f[i] > 0.53 + k * 0.025) c = rgb[k + 1]; }); return c.map((v) => v * (0.9 + fine[i] * 0.2)); }, { srgb: true });
}
const walnutMap = lazy(() => {
  const warp = noise(3, 3, 3, 12), fine = noise(3, 120, 2, 8), pores = noise(10, 128, 1, 15);
  return texture((i, x, y) => {
    const ring = 0.5 + 0.5 * Math.sin((y / SIZE) * Math.PI * 14 + warp[i] * 13), t = Math.min(1, ring * 0.55 + fine[i] * 0.55 - 0.05);
    let c = mix([50, 27, 15], [118, 72, 41], t); if (pores[i] > 0.86) c = c.map((v) => v * 0.55); return c;
  }, { srgb: true });
});
const walnutBump = lazy(() => normalMap(noise(3, 120, 2, 8), 1.4));
const carbonMaps = lazy(() => {
  const cell = 16, h = new Float32Array(SIZE * SIZE);
  for (let i = 0; i < h.length; i++) { const x = i % SIZE, y = (i / SIZE) | 0, over = (Math.floor(x / cell) + Math.floor(y / cell)) % 2, u = ((over ? x : y) % cell) / cell; h[i] = Math.sin(u * Math.PI) * 0.8 + (((over ? y : x) % 3) / 3) * 0.12; }
  return { map: texture((i, x, y) => { const over = (Math.floor(x / cell) + Math.floor(y / cell)) % 2, v = (over ? 22 : 46) + h[i] * 24; return [v, v, v * 1.06]; }, { srgb: true }), normal: normalMap(h, 1.8) };
});
const heatMap = lazy(() => { const n = noise(4, 4, 4, 61), ramp = [[120, 112, 108], [188, 142, 74], [150, 70, 92], [72, 60, 158], [40, 116, 190], [120, 176, 190]]; return texture((i, x) => { const t = (0.5 + 0.5 * Math.sin((x / SIZE) * Math.PI * 2 + n[i] * 2.2)) * 4.99, k = t | 0; return mix(ramp[k], ramp[k + 1], t - k); }, { srgb: true }); });
const damascus = lazy(() => { const a = noise(4, 3, 4, 71), h = a.map((v, i) => 0.5 + 0.5 * Math.sin(((i / SIZE) | 0) / SIZE * Math.PI * 16 + v * 34)); return { map: texture((i) => { const v = 92 + Math.pow(h[i], 1.6) * 92; return [v, v, v * 1.03]; }, { srgb: true }), normal: normalMap(h, 0.8) }; });
/** 金の文様(彫金と蒔絵)。 */
function flower(x, r, petals, style) { for (let k = 0; k < petals; k++) { x.rotate((Math.PI * 2) / petals); x.beginPath(); x.moveTo(0, 0); x.bezierCurveTo(-r * 0.62, -r * 0.35, -r * 0.42, -r, -r * 0.1, -r * 0.92); x.lineTo(0, -r * 0.78); x.lineTo(r * 0.1, -r * 0.92); x.bezierCurveTo(r * 0.42, -r, r * 0.62, -r * 0.35, 0, 0); style(); } }
const makieMap = lazy(() => repeated(painted((x, r) => {
  x.fillStyle = '#0b0708'; x.fillRect(0, 0, SIZE, SIZE);
  for (let i = 0; i < 900; i++) { x.fillStyle = `rgba(226,178,84,${r() * 0.5})`; x.fillRect(r() * SIZE, r() * SIZE, 1, 1); }
  for (let i = 0; i < 11; i++) { const R = 13 + r() * 21, a = r() * 6, red = i % 4 === 0; tiled(x, r() * SIZE, r() * SIZE, R, () => { x.rotate(a); flower(x, R, 5, () => { x.fillStyle = red ? '#a02a22' : '#c8963c'; x.fill(); x.strokeStyle = '#f3d48a'; x.lineWidth = 1.1; x.stroke(); }); x.fillStyle = '#f6dfa0'; for (let k = 0; k < 7; k++) { x.beginPath(); x.arc(Math.cos(k) * R * 0.24, Math.sin(k) * R * 0.24, 1.3, 0, 7); x.fill(); } }); }
  for (let i = 0; i < 26; i++) tiled(x, r() * SIZE, r() * SIZE, 8, () => { x.rotate(i); x.fillStyle = '#b98a37'; x.beginPath(); x.ellipse(0, 0, 5.5, 2.6, 0, 0, 7); x.fill(); });
}), 1.7));
const engraveBump = lazy(() => {
  const c = document.createElement('canvas'); c.width = c.height = SIZE; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, SIZE, SIZE); x.strokeStyle = '#000'; x.lineWidth = 2.6; x.lineCap = 'round';
  const r = rng(19);
  for (let i = 0; i < 15; i++) { const R = 18 + r() * 20, a = r() * 7, dir = i % 2 ? 1 : -1; tiled(x, r() * SIZE, r() * SIZE, R * 2, () => { x.rotate(a); x.beginPath(); for (let t = 0; t < 11; t += 0.2) { const q = R * Math.exp(-t * 0.21); x.lineTo(Math.cos(t * dir) * q, Math.sin(t * dir) * q); } x.stroke(); for (let k = 0; k < 4; k++) { x.beginPath(); x.ellipse(Math.cos(k * 0.7) * R * 1.12, dir * Math.sin(k * 0.7) * R * 1.12, 6, 2.8, k * 0.7, 0, 7); x.stroke(); } }); }
  const d = x.getImageData(0, 0, SIZE, SIZE).data; return normalMap(Float32Array.from({ length: SIZE * SIZE }, (_, i) => d[i * 4] / 255), 1.7);
});
const radenMap = lazy(() => { // 割れた貝の小片
  // 8×8のます目に1点ずつ置き、近くの9ますだけ調べる
  const n = 8, cell = SIZE / n, r = rng(29), pts = Array.from({ length: n * n }, (_, i) => [((i % n) + r()) * cell, (((i / n) | 0) + r()) * cell, r()]), pal = [[64, 178, 160], [92, 92, 196], [178, 88, 156], [70, 150, 206], [120, 188, 130]];
  return texture((i, x, y) => {
    let a = 1e9, b = 1e9, k = 0; const cx = (x / cell) | 0, cy = (y / cell) | 0;
    for (let v = -1; v < 2; v++) for (let u = -1; u < 2; u++) { const j = ((cy + v + n) % n) * n + ((cx + u + n) % n); let dx = Math.abs(x - pts[j][0]), dy = Math.abs(y - pts[j][1]); dx = Math.min(dx, SIZE - dx); dy = Math.min(dy, SIZE - dy); const d = Math.sqrt(dx * dx + dy * dy); if (d < a) { b = a; a = d; k = j; } else if (d < b) b = d; }
    if (b - a < 2.6 || pts[k][2] < 0.2) return [9, 8, 14]; const t = pts[k][2] * 4.99, c = t | 0; return mix(pal[c % 5], pal[(c + 1) % 5], (Math.sin(x * 0.12 + y * 0.07 + k) + 1) / 2).map((v) => Math.min(255, v * 1.05));
  }, { srgb: true });
});
const galaxyMap = lazy(() => { const a = noise(3, 3, 5, 51), b = noise(4, 3, 5, 91), r = rng(5), stars = new Map(Array.from({ length: 420 }, () => [(r() * SIZE * SIZE) | 0, 90 + r() * 165])); return texture((i) => { let c = mix([5, 4, 20], [92, 36, 190], Math.max(0, a[i] - 0.42) * 3.4); c = mix(c, [40, 150, 235], Math.max(0, b[i] - 0.52) * 3.2); c = mix(c, [255, 150, 210], Math.max(0, a[i] * b[i] - 0.33) * 5); const s = stars.get(i); return s ? [s, s, 255] : c; }, { srgb: true }); });
const circuitMap = lazy(() => painted((x, r) => { x.fillStyle = '#000'; x.fillRect(0, 0, SIZE, SIZE); x.strokeStyle = x.fillStyle = '#fff'; x.lineWidth = 2; for (let i = 0; i < 26; i++) { let px = ((r() * 16) | 0) * 16, py = ((r() * 16) | 0) * 16; x.beginPath(); x.moveTo(px, py); for (let k = 0; k < 4; k++) { if (k % 2) py += (((r() * 5) | 0) - 2) * 16; else px += (((r() * 7) | 0) - 1) * 16; x.lineTo(px, py); } x.stroke(); x.beginPath(); x.arc(px, py, 3.5, 0, 7); x.fill(); } }));

/* ---------- 見た目の一覧(名前とレア度は collection.js) ---------- */
const MAKE = {
  standard: () => set(anodized(0x4b4e53), steel(0x6a6e74), polymer(0x303236), anodized(0x25272a)),
  tan: () => set(anodized(0xa48a63, { metal: 0.35, rough: 0.55, bare: 0x8b8d90 }), steel(0x5d6066), polymer(0x8d7450), anodized(0x3a3c40)),
  olive: () => set(anodized(0x4a4f35, { metal: 0.3, rough: 0.56, bare: 0x8b8d90 }), steel(0x5d6066), polymer(0x3b402b), surface({ color: 0xb7a35a, metal: 0.1, rough: 0.6 })),
  camo: () => { const m = camo([0x8a7f5c, 0x59603d, 0x3c3527, 0xb5a884], 100); return set(paint(m), steel(0x5d6066), paint(m, { normal: stipple(), wear: 0.1 }), anodized(0x3a3c40)); },
  snow: () => { const m = camo([0xdfe3e4, 0xaab3b8, 0x6f797f, 0xf5f7f7], 210); return set(paint(m), steel(0x42464a), paint(m, { normal: stipple(), wear: 0.1 }), anodized(0x2b3a45)); },
  walnut: () => set(steel(0x4d5560, { rough: 0.24, bare: 0xa9adb2 }), steel(0x6b727c), surface({ map: walnutMap(), metal: 0, rough: 0.4, normal: walnutBump(), normalScale: 0.5, wear: 0.12, bare: 0x7a4a28, coat: 0.55, coatRough: 0.22 }), steel(0xb08d4a)),
  stainless: () => set(steel(0xaeb2b5, { rough: 0.3, wear: 0 }), steel(0xd3d6d8, { rough: 0.17, wear: 0 }), polymer(0x2a2b2d), steel(0x55595d)),
  carbon: () => { const c = carbonMaps(); repeated(c.map, 3); repeated(c.normal, 3); return set(anodized(0x3a3c41), steel(0x5a5e63), surface({ map: c.map, metal: 0.25, rough: 0.42, normal: c.normal, normalScale: 0.7, wear: 0, coat: 1, coatRough: 0.05 }), surface({ color: 0xc4231a, metal: 0.4, rough: 0.35, wear: 0.1 })); },
  heat: () => set(surface({ map: heatMap(), metal: 1, rough: 0.24, normal: brushed(), normalScale: 0.3, wear: 0.15 }), surface({ map: heatMap(), metal: 1, rough: 0.16, wear: 0 }), polymer(0x2a2b30), steel(0xc9ccd0)),
  veteran: () => set(anodized(0x4a4b49, { wear: 0.72, scratch: 0.85, rough: 0.52 }), steel(0x75746f, { wear: 0.6, scratch: 0.6, rough: 0.38 }), surface({ map: walnutMap(), color: 0xa89a88, metal: 0, rough: 0.68, normal: walnutBump(), normalScale: 1, wear: 0.4, bare: 0xb08a5e, scratch: 0.35 }), surface({ color: 0x7d2a1b, metal: 0.1, rough: 0.7, wear: 0.7, scratch: 0.7 })),
  damascus: () => { const d = damascus(); return set(surface({ map: d.map, metal: 1, rough: 0.26, normal: d.normal, normalScale: 0.6, wear: 0 }), steel(0x8d9196, { rough: 0.2, wear: 0 }), surface({ map: walnutMap(), color: 0x8a7a70, metal: 0, rough: 0.34, normal: walnutBump(), wear: 0, coat: 0.7, coatRough: 0.15 }), steel(0xc39a4c)); },
  makie: () => { const o = { map: makieMap(), metal: 0.45, rough: 0.3, wear: 0, coat: 1, coatRough: 0.03 }; return set(surface(o), steel(0xc99a45, { rough: 0.2, wear: 0 }), surface(o), surface({ color: 0x8f1d18, metal: 0.1, rough: 0.25, wear: 0, coat: 1 }), 0xffc766); },
  gold: () => set(surface({ color: 0xe2ab3e, metal: 1, rough: 0.2, normal: engraveBump(), normalScale: 1.1, wear: 0 }), surface({ color: 0xf0c15c, metal: 1, rough: 0.12, wear: 0 }), surface({ color: 0x1a0f0c, metal: 0, rough: 0.35, normal: stipple(), normalScale: 0.3, wear: 0, coat: 0.8 }), surface({ color: 0xf5f1e6, metal: 0.1, rough: 0.2, wear: 0, coat: 1 }), 0xffd66e),
  neon: () => { const e = { emissive: 0x19e6d0, emissiveMap: circuitMap(), glow: 2.2 }; return set(surface({ color: 0x101217, metal: 0.8, rough: 0.34, normal: grain(), normalScale: 0.3, wear: 0, ...e }), steel(0x2a2f3a, { wear: 0 }), polymer(0x0d0e12), surface({ color: 0x062420, metal: 0.2, rough: 0.4, wear: 0, emissive: 0x19e6d0, glow: 2.4 }), 0x19e6d0); },
  raden: () => { const o = { map: repeated(radenMap(), 2.4), metal: 0.5, rough: 0.2, wear: 0, coat: 1, coatRough: 0.02, irid: 1 }; return set(surface(o), steel(0xd8dce0, { rough: 0.12, wear: 0 }), surface({ color: 0x0b0a10, metal: 0.1, rough: 0.2, wear: 0, coat: 1, coatRough: 0.03 }), steel(0xe0b65a, { wear: 0 }), 0x9ff0ff); },
  galaxy: () => { const o = { map: galaxyMap(), metal: 0.35, rough: 0.24, wear: 0, coat: 1, coatRough: 0.03, emissive: 0xffffff, emissiveMap: galaxyMap(), glow: 0.75 }; return set(surface(o), steel(0xc7c2ea, { rough: 0.14, wear: 0 }), surface({ color: 0x0c0a18, metal: 0.4, rough: 0.28, wear: 0, coat: 1 }), steel(0xf0cf86, { wear: 0 }), 0xc79bff); },
};
const cache = {};
const GLASS = lazy(() => new T.MeshPhysicalMaterial({ color: 0x2a3550, metalness: 0.9, roughness: 0.04, transparent: true, opacity: 0.55, iridescence: 1, iridescenceIOR: 1.6 }));
const BRASS = lazy(() => surface({ color: 0xc8963e, metal: 1, rough: 0.24, wear: 0 }));

/** 見た目の材質一式。作ったものは使い回す。 */
export function materials(skin) {
  if (!Object.hasOwn(MAKE, skin)) skin = 'standard';
  return (cache[skin] ??= (() => { const { glow, ...m } = MAKE[skin](); return { ...m, GLASS: GLASS(), BRASS: BRASS(), GLOW: new T.MeshStandardMaterial({ color: 0x05080a, emissive: glow, emissiveIntensity: 3 }), glow }; })());
}
export function applySkin(model, skin) { const m = materials(skin); model.traverse((o) => { if (o.isMesh && ROLES.includes(o.userData.role)) o.material = m[o.userData.role]; }); return m.glow; }
export const SKIN_IDS = Object.keys(MAKE);
