// 武器の立体モデル。すべてコードで組み立てる(モデルファイルなし)。
// 座標は f=前方, y=上, x=右(m)。部品は役割(ROLES)ごとに1つの形へまとめ、描画を軽くする。
import * as T from '../../vendor/three.js';

export const ROLES = ['BODY', 'METAL', 'GRIP', 'ACCENT', 'GLASS', 'GLOW', 'BRASS'];

/** 複数の形を1つにまとめ、柄がつながって見えるよう、位置からテクスチャ座標を作り直す。 */
function merge(list) {
  const geos = list.map((g) => (g.index ? g.toNonIndexed() : g));
  const n = geos.reduce((a, g) => a + g.attributes.position.count, 0);
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2), edge = new Float32Array(n);
  let o = 0;
  for (const g of geos) { pos.set(g.attributes.position.array, o * 3); nor.set(g.attributes.normal.array, o * 3); if (g.userData.beveled) edge.fill(1, o, o + g.attributes.position.count); o += g.attributes.position.count; }
  for (let i = 0; i < n; i++) {
    const [x, y, z, nx, ny] = [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2], Math.abs(nor[i * 3]), Math.abs(nor[i * 3 + 1])];
    // 面取りした角ほど1に近い。塗装のすり減りに使う
    const m = Math.max(nx, ny, Math.abs(nor[i * 3 + 2])); edge[i] = edge[i] && nx > 0.12 && nx < 0.97 ? Math.min(1, (1 - m) * 4) : 0;
    uv[i * 2] = (nx > 0.4 || ny > 0.4 ? -z : x) * 2.2;
    uv[i * 2 + 1] = (nx > 0.4 || ny < 0.4 ? y : x) * 2.2;
  }
  const out = new T.BufferGeometry();
  out.setAttribute('position', new T.BufferAttribute(pos, 3)); out.setAttribute('normal', new T.BufferAttribute(nor, 3)); out.setAttribute('uv', new T.BufferAttribute(uv, 2)); out.setAttribute('edge', new T.BufferAttribute(edge, 1));
  return out;
}

/** 部品を集めて Group にする。動く部分は part() で別のグループに分ける。 */
class Kit {
  parts = { main: {} }; cur = 'main'; pivots = {};
  add(role, geo) { (this.parts[this.cur][role] ??= []).push(geo); return this; }
  part(name, pivot = [0, 0], fn) { this.parts[name] = {}; this.pivots[name] = pivot; this.cur = name; fn(); this.cur = 'main'; return this; }
  /** 横から見た輪郭[[f,y],...]を、幅wで押し出す。縁は面取りする。 */
  plate(role, pts, w, { x = 0, bevel = 0.009 } = {}) {
    const s = new T.Shape(); pts.forEach(([f, y], i) => (i ? s.lineTo(f, y) : s.moveTo(f, y))); s.closePath();
    const d = Math.max(0.001, w - bevel * 2);
    const g = new T.ExtrudeGeometry(s, { depth: d, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 3, curveSegments: 6 });
    g.translate(0, 0, -d / 2); g.rotateY(Math.PI / 2); g.translate(x, 0, 0); g.userData.beveled = bevel > 0.004;
    return this.add(role, g);
  }
  block(role, f0, f1, y0, y1, w, opt) { return this.plate(role, [[f0, y0], [f1, y0], [f1, y1], [f0, y1]], w, opt); }
  /** 前後方向の円筒。 */
  tube(role, f0, f1, y, r, { r1 = r, x = 0, seg = 24 } = {}) {
    const g = new T.CylinderGeometry(r1, r, f1 - f0, seg); g.rotateX(-Math.PI / 2); g.translate(x, y, -(f0 + f1) / 2);
    return this.add(role, g);
  }
  /** 回転体。profileは[[f, 半径],...]。 */
  lathe(role, y, profile, { x = 0, seg = 28 } = {}) {
    const g = new T.LatheGeometry(profile.map(([f, r]) => new T.Vector2(r, f)), seg); g.rotateX(-Math.PI / 2); g.translate(x, y, 0);
    return this.add(role, g);
  }
  /** 左右に貫く軸(ねじ、ピン、シリンダー)。 */
  pin(role, f, y, r, len, { x = 0, seg = 14 } = {}) { const g = new T.CylinderGeometry(r, r, len, seg); g.rotateZ(Math.PI / 2); g.translate(x, y, -f); return this.add(role, g); }
  ring(role, f, y, r, t, { side = false, x = 0 } = {}) { const g = new T.TorusGeometry(r, t, 8, 24); if (side) g.rotateY(Math.PI / 2); g.translate(x, y, -f); return this.add(role, g); }
  screws(...at) { for (const [f, y, w] of at) this.pin('METAL', f, y, 0.0085, w + 0.004); return this; }
  /** 上面のレール。 */
  rail(f0, f1, y, w = 0.05) { this.block('METAL', f0, f1, y, y + 0.012, w, { bevel: 0.002 }); for (let f = f0 + 0.012; f < f1 - 0.015; f += 0.034) this.block('METAL', f, f + 0.02, y + 0.01, y + 0.024, w, { bevel: 0.002 }); return this; }
  guard(f, y, r = 0.05) { const g = new T.TorusGeometry(r, 0.007, 8, 24, Math.PI * 1.15); g.rotateZ(Math.PI * 0.93); g.rotateY(Math.PI / 2); g.translate(0, y, -f); this.add('METAL', g); return this.plate('METAL', [[f - 0.004, y + 0.005], [f + 0.008, y + 0.005], [f + 0.016, y - 0.032], [f + 0.008, y - 0.036]], 0.012, { bevel: 0.002 }); }
  /** 握り。滑り止めの溝つき。 */
  grip(f, y, h = 0.19, w = 0.058) {
    this.plate('GRIP', [[f + 0.045, y], [f - 0.045, y], [f - 0.06, y - h * 0.3], [f - 0.1, y - h], [f - 0.02, y - h - 0.008], [f + 0.012, y - h * 0.45], [f + 0.034, y - h * 0.25]], w, { bevel: 0.012 });
    for (let i = 0; i < 5; i++) { const t = 0.34 + i * 0.12; this.plate('BODY', [[f - 0.015 - t * 0.062, y - h * t], [f + 0.015 - t * 0.04, y - h * t], [f + 0.012 - t * 0.04, y - h * t - 0.008], [f - 0.018 - t * 0.062, y - h * t - 0.008]], w + 0.004, { bevel: 0.001 }); }
    return this;
  }
  scope(f0, f1, y, r = 0.034) {
    const m = f0 + (f1 - f0) * 0.45;
    this.lathe('BODY', y, [[f0, 0], [f0, r * 1.25], [f0 + 0.05, r * 1.25], [f0 + 0.09, r * 0.8], [f1 - 0.15, r * 0.8], [f1 - 0.08, r * 1.5], [f1, r * 1.5], [f1, r * 1.3], [f1 - 0.012, r * 1.3], [f1 - 0.012, 0]]);
    this.tube('GLASS', f1 - 0.011, f1 - 0.005, y, r * 1.29); this.tube('GLASS', f0 - 0.004, f0 + 0.001, y, r * 1.05);
    const up = new T.CylinderGeometry(r * 0.55, r * 0.6, r * 1.1, 18); up.translate(0, y + r * 1.15, -m); this.add('METAL', up);
    this.pin('METAL', m, y, r * 0.55, r * 1.1, { x: r * 1.15 });
    this.ring('ACCENT', f1 - 0.075, y, r * 1.47, 0.003);
    for (const f of [f0 + 0.12, f1 - 0.18]) { this.ring('METAL', f, y, r * 0.86, 0.007); this.block('METAL', f - 0.014, f + 0.014, y - r * 2, y - r * 0.8, 0.034, { bevel: 0.003 }); }
    return this;
  }
  /** 左右の側面に入れる刻印。 */
  decal(text, f, y, w, h = 0.013) { (this.decals ??= []).push([text, f, y, w, h]); return this; }
  build(info) {
    const g = new T.Group(), moving = {};
    for (const [name, roles] of Object.entries(this.parts)) {
      const holder = name === 'main' ? g : new T.Group(), [pf, py] = this.pivots[name] ?? [0, 0];
      for (const [role, geos] of Object.entries(roles)) {
        const geo = merge(geos); geo.translate(0, -py, pf);
        const mesh = new T.Mesh(geo); mesh.userData.role = role; mesh.castShadow = role !== 'GLASS'; mesh.receiveShadow = true; holder.add(mesh);
      }
      if (name !== 'main') { holder.position.set(0, py, -pf); holder.userData.home = holder.position.clone(); moving[name] = holder; g.add(holder); }
    }
    for (const [text, f, y, w, h] of this.decals ?? []) {
      const { map, aspect } = engraving(text), m = new T.MeshStandardMaterial({ map, transparent: true, roughness: 0.6, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, depthWrite: false });
      for (const s of [-1, 1]) { const p = new T.Mesh(new T.PlaneGeometry(h * aspect, h), m); p.position.set(s * (w / 2 + 0.0012), y, -f); p.rotation.y = (s * Math.PI) / 2; g.add(p); }
    }
    g.userData = { ...info, ...moving };
    return g;
  }
}

function engraving(text) {
  const c = document.createElement('canvas'), x = c.getContext('2d'), font = '600 40px "Saira Condensed", "Arial Narrow", sans-serif';
  x.font = font; c.width = Math.ceil(x.measureText(text).width) + 8; c.height = 48;
  x.font = font; x.fillStyle = 'rgba(226,224,214,.62)'; x.textBaseline = 'middle'; x.fillText(text, 4, 26);
  const map = new T.CanvasTexture(c); map.colorSpace = 'srgb'; map.anisotropy = 4;
  return { map, aspect: c.width / c.height };
}

const curvedMag = (f, y, h, w = 0.048, len = 0.085) => [[f - len / 2, y], [f + len / 2, y], [f + len / 2 + 0.012, y - h * 0.45], [f + len / 2 + 0.045, y - h], [f - len / 2 + 0.05, y - h - 0.012], [f - len / 2 + 0.01, y - h * 0.5]];

const BUILD = {
  rifle() {
    const k = new Kit();
    k.plate('BODY', [[-0.2, 0.055], [0.24, 0.055], [0.27, 0.03], [0.27, -0.03], [-0.2, -0.03]], 0.075);
    k.plate('BODY', [[-0.2, -0.025], [0.2, -0.025], [0.18, -0.085], [0.06, -0.09], [0.02, -0.065], [-0.2, -0.065]], 0.066);
    k.block('METAL', -0.01, 0.12, 0.0, 0.03, 0.079, { bevel: 0.002 }); // 排莢口
    k.plate('GRIP', [[0.27, 0.05], [0.68, 0.05], [0.7, 0.03], [0.7, -0.02], [0.68, -0.035], [0.27, -0.035]], 0.078, { bevel: 0.012 });
    for (let i = 0; i < 6; i++) k.plate('BODY', [[0.31 + i * 0.062, -0.012], [0.34 + i * 0.062, -0.012], [0.352 + i * 0.062, 0.028], [0.322 + i * 0.062, 0.028]], 0.081, { bevel: 0.001 });
    k.tube('METAL', 0.7, 0.98, 0.012, 0.015).tube('METAL', 0.76, 0.8, 0.012, 0.024).lathe('BODY', 0.012, [[0.95, 0], [0.95, 0.025], [1.07, 0.025], [1.08, 0.02], [1.08, 0.01], [1.06, 0]]);
    for (let i = 0; i < 3; i++) k.ring('METAL', 0.985 + i * 0.026, 0.012, 0.0245, 0.003);
    k.rail(-0.18, 0.66, 0.055);
    // ドットサイト
    k.block('BODY', 0.0, 0.13, 0.078, 0.092, 0.052, { bevel: 0.003 }).plate('BODY', [[0.105, 0.09], [0.13, 0.09], [0.13, 0.155], [0.105, 0.155]], 0.008, { x: -0.028, bevel: 0.002 }).plate('BODY', [[0.105, 0.09], [0.13, 0.09], [0.13, 0.155], [0.105, 0.155]], 0.008, { x: 0.028, bevel: 0.002 }).block('BODY', 0.105, 0.13, 0.15, 0.158, 0.064, { bevel: 0.002 }).block('GLASS', 0.115, 0.12, 0.092, 0.15, 0.048, { bevel: 0 }).block('ACCENT', 0.01, 0.05, 0.09, 0.1, 0.03, { bevel: 0.002 });
    k.plate('BODY', [[0.62, 0.078], [0.65, 0.078], [0.64, 0.125], [0.63, 0.125]], 0.01, { bevel: 0.002 });
    k.tube('METAL', -0.4, -0.2, 0.015, 0.02);
    k.plate('GRIP', [[-0.27, 0.05], [-0.52, 0.055], [-0.54, 0.04], [-0.54, -0.105], [-0.5, -0.11], [-0.42, -0.04], [-0.27, -0.02]], 0.055, { bevel: 0.012 }).block('BODY', -0.555, -0.535, -0.108, 0.055, 0.058, { bevel: 0.006 });
    k.block('ACCENT', -0.17, -0.06, -0.012, -0.002, 0.0785, { bevel: 0.001 }).pin('ACCENT', -0.1, -0.045, 0.01, 0.07);
    k.grip(-0.11, -0.06).guard(-0.02, -0.075, 0.045).screws([-0.17, -0.045, 0.066], [0.15, -0.05, 0.066], [0.24, 0.01, 0.075]);
    k.plate('GRIP', [[0.42, -0.035], [0.48, -0.035], [0.47, -0.13], [0.43, -0.13]], 0.034, { bevel: 0.01 });
    k.part('mag', [0.12, -0.08], () => { k.plate('BODY', curvedMag(0.12, -0.08, 0.2), 0.044); for (let i = 0; i < 3; i++) k.plate('METAL', [[0.098 + i * 0.014, -0.13 - i * 0.045], [0.165 + i * 0.012, -0.13 - i * 0.045], [0.166 + i * 0.012, -0.138 - i * 0.045], [0.1 + i * 0.014, -0.138 - i * 0.045]], 0.047, { bevel: 0.001 }); });
    k.decal('SG-15  CAL 5.56', 0.17, -0.013, 0.075).decal('SAFE  SEMI  AUTO', -0.1, -0.03, 0.075, 0.008);
    return k.build({ muzzle: [0, 0.012, -1.1] });
  },
  burst() {
    const k = new Kit(); // 弾倉が後ろにある短い形
    k.plate('BODY', [[-0.52, 0.06], [0.2, 0.075], [0.42, 0.06], [0.46, 0.02], [0.4, -0.05], [0.12, -0.05], [0.06, -0.07], [-0.1, -0.075], [-0.5, -0.075], [-0.54, -0.05]], 0.08, { bevel: 0.014 });
    k.plate('GRIP', [[-0.5, 0.045], [-0.2, 0.05], [-0.14, -0.02], [-0.2, -0.055], [-0.5, -0.055]], 0.086, { bevel: 0.008 }).plate('ACCENT', [[-0.13, 0.05], [-0.1, 0.05], [-0.04, -0.02], [-0.07, -0.02]], 0.0835, { bevel: 0.001 }).plate('ACCENT', [[-0.08, 0.052], [-0.05, 0.052], [0.01, -0.018], [-0.02, -0.018]], 0.0835, { bevel: 0.001 });
    k.plate('METAL', [[-0.1, 0.07], [0.3, 0.085], [0.28, 0.135], [0.24, 0.145], [-0.04, 0.14], [-0.08, 0.12]], 0.026, { bevel: 0.006 }).rail(-0.02, 0.24, 0.14, 0.04);
    k.tube('METAL', 0.42, 0.66, 0.015, 0.017).lathe('BODY', 0.015, [[0.6, 0], [0.6, 0.028], [0.74, 0.028], [0.75, 0.012], [0.73, 0]]).block('METAL', 0.4, 0.5, -0.02, 0.045, 0.05);
    k.grip(0.08, -0.05, 0.17).guard(0.165, -0.06, 0.05).plate('GRIP', [[0.24, -0.05], [0.38, -0.05], [0.33, -0.09], [0.27, -0.09]], 0.05, { bevel: 0.01 }).block('BODY', -0.56, -0.535, -0.08, 0.06, 0.07, { bevel: 0.006 }).screws([-0.45, 0.0, 0.086], [-0.26, 0.0, 0.086], [0.33, 0.01, 0.08]);
    k.part('mag', [-0.28, -0.07], () => k.plate('BODY', curvedMag(-0.28, -0.07, 0.17), 0.046).plate('METAL', [[-0.3, -0.14], [-0.22, -0.14], [-0.218, -0.15], [-0.298, -0.15]], 0.049, { bevel: 0.001 }));
    k.decal('BR-3  BURST CARBINE', 0.2, 0.03, 0.08);
    return k.build({ muzzle: [0, 0.015, -0.78] });
  },
  shotgun() {
    const k = new Kit();
    k.plate('BODY', [[-0.2, 0.06], [0.22, 0.07], [0.24, 0.05], [0.24, -0.06], [0.0, -0.065], [-0.2, -0.03]], 0.078, { bevel: 0.01 }).block('METAL', 0.0, 0.14, 0.0, 0.035, 0.082, { bevel: 0.002 });
    k.tube('METAL', 0.22, 1.05, 0.04, 0.026).tube('METAL', 0.22, 0.95, -0.022, 0.021).lathe('BODY', -0.022, [[0.93, 0], [0.93, 0.026], [0.97, 0.026], [0.985, 0.018], [0.985, 0]]);
    k.block('METAL', 0.26, 1.02, 0.067, 0.073, 0.014, { bevel: 0.001 }); for (let i = 0; i < 11; i++) k.block('METAL', 0.28 + i * 0.068, 0.292 + i * 0.068, 0.058, 0.07, 0.009, { bevel: 0.001 });
    k.pin('ACCENT', 1.03, 0.082, 0.007, 0.012).block('BODY', 0.88, 0.92, -0.045, 0.066, 0.034);
    k.ring('METAL', 1.04, 0.04, 0.0265, 0.003);
    k.plate('GRIP', [[-0.18, 0.045], [-0.3, 0.02], [-0.62, 0.0], [-0.64, -0.02], [-0.64, -0.15], [-0.6, -0.155], [-0.34, -0.085], [-0.26, -0.12], [-0.2, -0.115], [-0.17, -0.04]], 0.056, { bevel: 0.016 }).block('BODY', -0.665, -0.638, -0.155, 0.0, 0.054, { bevel: 0.008 });
    k.guard(-0.06, -0.05, 0.046).screws([-0.14, 0.01, 0.078], [0.19, -0.03, 0.078]).block('ACCENT', -0.15, -0.03, 0.036, 0.044, 0.0815, { bevel: 0.001 });
    // 側面に差した予備の弾
    for (let i = 0; i < 4; i++) for (const [role, y0, y1] of [['ACCENT', -0.04, 0.012], ['BRASS', -0.055, -0.04]]) { const g = new T.CylinderGeometry(0.0125, 0.0125, y1 - y0, 14); g.translate(-0.05, (y0 + y1) / 2, 0.14 - i * 0.031); k.add(role, g); }
    k.part('pump', [0.55, -0.022], () => { k.lathe('GRIP', -0.022, [[0.42, 0.02], [0.42, 0.036], [0.44, 0.042], [0.67, 0.042], [0.69, 0.034], [0.69, 0.02]]); for (let i = 0; i < 7; i++) k.ring('BODY', 0.46 + i * 0.03, -0.022, 0.042, 0.004); });
    k.decal('M12 TACTICAL  12GA', 0.13, -0.02, 0.078);
    return k.build({ muzzle: [0, 0.04, -1.08], shell: 'shot' });
  },
  sniper() {
    const k = new Kit();
    k.plate('GRIP', [[-0.62, 0.05], [-0.34, 0.06], [-0.24, 0.02], [0.52, 0.015], [0.56, -0.005], [0.5, -0.055], [0.1, -0.065], [-0.12, -0.075], [-0.2, -0.19], [-0.28, -0.2], [-0.29, -0.16], [-0.26, -0.07], [-0.36, -0.06], [-0.48, -0.12], [-0.62, -0.13]], 0.066, { bevel: 0.014 });
    k.block('BODY', -0.65, -0.615, -0.135, 0.052, 0.062, { bevel: 0.008 }).plate('BODY', [[-0.58, 0.05], [-0.36, 0.06], [-0.37, 0.085], [-0.57, 0.08]], 0.05, { bevel: 0.01 });
    k.tube('METAL', -0.18, 0.3, 0.035, 0.03).tube('METAL', 0.3, 1.12, 0.035, 0.021, { r1: 0.016 });
    for (let i = 0; i < 6; i++) { const g = new T.BoxGeometry(0.007, 0.007, 0.5); g.translate(0, 0.02, 0); g.rotateZ((i * Math.PI) / 3); g.translate(0, 0.035, -0.65); k.add('BODY', g); }
    k.lathe('BODY', 0.035, [[1.1, 0], [1.1, 0.03], [1.24, 0.034], [1.26, 0.028], [1.26, 0.012], [1.24, 0]]); for (const f of [1.13, 1.17, 1.21]) k.block('METAL', f, f + 0.014, 0.025, 0.045, 0.07, { bevel: 0.001 });
    k.rail(-0.14, 0.26, 0.062).scope(-0.2, 0.32, 0.155);
    k.guard(-0.05, -0.07, 0.045).block('ACCENT', 0.2, 0.42, -0.028, -0.018, 0.0675, { bevel: 0.001 }).screws([0.05, -0.03, 0.066], [0.46, -0.025, 0.066]);
    for (const x of [-1, 1]) { const g = new T.CylinderGeometry(0.008, 0.008, 0.26, 10); g.rotateX(0.95); g.translate(x * 0.03, -0.08, -0.62); k.add('METAL', g); const b = new T.SphereGeometry(0.014, 10, 8); b.translate(x * 0.03, -0.155, -0.72); k.add('BODY', b); }
    k.part('bolt', [-0.12, 0.035], () => { k.tube('METAL', -0.24, -0.1, 0.035, 0.018).pin('METAL', -0.14, 0.035, 0.008, 0.075, { x: 0.05 }); const b = new T.SphereGeometry(0.017, 14, 10); b.translate(0.09, 0.03, 0.14); k.add('ACCENT', b); });
    k.part('mag', [0.05, -0.065], () => k.plate('BODY', [[-0.01, -0.05], [0.12, -0.05], [0.115, -0.13], [-0.005, -0.13]], 0.048));
    k.decal('LR-98  .338', 0.12, -0.01, 0.066);
    return k.build({ muzzle: [0, 0.035, -1.28] });
  },
  pistol() {
    const k = new Kit();
    k.plate('BODY', [[-0.12, -0.005], [0.33, -0.005], [0.33, -0.035], [0.06, -0.045], [-0.1, -0.045]], 0.05);
    k.block('METAL', 0.13, 0.3, -0.04, -0.032, 0.036, { bevel: 0.002 }).plate('GLOW', [[0.2, -0.05], [0.3, -0.05], [0.3, -0.04], [0.2, -0.04]], 0.024, { bevel: 0.002 }).tube('METAL', 0.3, 0.37, 0.025, 0.014);
    k.grip(-0.045, -0.035, 0.22, 0.05).guard(0.065, -0.045, 0.045).screws([0.02, -0.022, 0.05], [0.1, -0.022, 0.05]);
    k.part('bolt', [0, 0.025], () => {
      k.plate('METAL', [[-0.135, 0.0], [0.35, 0.0], [0.35, 0.045], [0.335, 0.058], [-0.12, 0.058], [-0.135, 0.045]], 0.054, { bevel: 0.008 });
      for (let i = 0; i < 6; i++) k.plate('BODY', [[-0.115 + i * 0.016, 0.008], [-0.107 + i * 0.016, 0.008], [-0.101 + i * 0.016, 0.048], [-0.109 + i * 0.016, 0.048]], 0.0555, { bevel: 0.001 });
      k.block('BODY', 0.05, 0.14, 0.036, 0.0595, 0.036, { bevel: 0.002 }).block('ACCENT', 0.32, 0.335, 0.058, 0.074, 0.008, { bevel: 0.002 }).block('BODY', -0.12, -0.1, 0.058, 0.074, 0.03, { bevel: 0.002 }).block('ACCENT', 0.17, 0.29, 0.024, 0.029, 0.0552, { bevel: 0.0005 });
    });
    k.part('mag', [-0.1, -0.24], () => k.plate('METAL', [[-0.155, -0.255], [-0.06, -0.262], [-0.056, -0.276], [-0.158, -0.27]], 0.05, { bevel: 0.004 }));
    k.decal('P9 COMPACT', 0.06, 0.012, 0.054, 0.012);
    return k.build({ muzzle: [0, 0.025, -0.4], small: true });
  },
  smg() {
    const k = new Kit();
    k.plate('BODY', [[-0.2, 0.05], [0.34, 0.05], [0.36, 0.035], [0.36, -0.035], [0.3, -0.05], [-0.2, -0.045]], 0.07, { bevel: 0.01 }).block('METAL', 0.0, 0.11, 0.0, 0.028, 0.074, { bevel: 0.002 });
    k.plate('GRIP', [[0.16, 0.03], [0.34, 0.03], [0.34, -0.03], [0.2, -0.04]], 0.076, { bevel: 0.006 }); for (let i = 0; i < 4; i++) k.pin('BODY', 0.21 + i * 0.036, 0.0, 0.011, 0.079);
    k.lathe('BODY', 0.005, [[0.35, 0], [0.35, 0.034], [0.37, 0.038], [0.62, 0.038], [0.64, 0.032], [0.64, 0.012], [0.62, 0]]); for (let i = 0; i < 5; i++) k.ring('METAL', 0.41 + i * 0.045, 0.005, 0.0375, 0.003);
    k.rail(-0.16, 0.3, 0.05, 0.04).lathe('BODY', 0.105, [[0.0, 0.018], [0.0, 0.028], [0.1, 0.028], [0.1, 0.022]]).tube('GLASS', 0.045, 0.05, 0.105, 0.024).block('METAL', 0.03, 0.07, 0.072, 0.085, 0.03, { bevel: 0.002 });
    k.tube('METAL', -0.46, -0.2, 0.03, 0.009, { x: -0.026 }).tube('METAL', -0.46, -0.2, 0.03, 0.009, { x: 0.026 }).block('GRIP', -0.48, -0.455, -0.1, 0.05, 0.07, { bevel: 0.008 });
    k.grip(-0.1, -0.04, 0.17).guard(-0.015, -0.05, 0.042).plate('GRIP', [[0.24, -0.045], [0.31, -0.04], [0.3, -0.16], [0.25, -0.16]], 0.036, { bevel: 0.012 }).block('ACCENT', -0.17, -0.03, 0.012, 0.022, 0.0735, { bevel: 0.001 }).screws([-0.16, -0.02, 0.07], [0.12, -0.03, 0.07]);
    k.part('mag', [0.08, -0.05], () => { k.plate('METAL', [[0.05, -0.04], [0.115, -0.04], [0.125, -0.3], [0.06, -0.3]], 0.034, { bevel: 0.005 }).block('BODY', 0.054, 0.132, -0.312, -0.296, 0.042, { bevel: 0.004 }); });
    k.decal('V-9  9x19', -0.11, -0.01, 0.07);
    return k.build({ muzzle: [0, 0.005, -0.66] });
  },
  magnum() {
    const k = new Kit();
    k.plate('METAL', [[-0.1, 0.045], [0.08, 0.075], [0.56, 0.075], [0.56, 0.035], [0.52, 0.0], [0.22, -0.005], [0.2, -0.04], [-0.08, -0.05], [-0.12, -0.02]], 0.044, { bevel: 0.008 });
    k.tube('METAL', 0.2, 0.58, 0.045, 0.025).lathe('BODY', 0.045, [[0.555, 0.012], [0.585, 0.012], [0.585, 0.024]]);
    for (let i = 0; i < 5; i++) k.block('BODY', 0.26 + i * 0.05, 0.285 + i * 0.05, 0.074, 0.084, 0.013, { bevel: 0.001 }); k.block('METAL', 0.22, 0.56, 0.082, 0.092, 0.016, { bevel: 0.002 }).plate('ACCENT', [[0.5, 0.09], [0.55, 0.09], [0.54, 0.118], [0.52, 0.118]], 0.008, { bevel: 0.001 });
    k.plate('METAL', [[-0.1, 0.05], [-0.075, 0.04], [-0.105, 0.105], [-0.14, 0.1]], 0.016, { bevel: 0.004 });
    k.plate('GRIP', [[-0.02, -0.04], [-0.1, -0.01], [-0.12, -0.06], [-0.19, -0.2], [-0.18, -0.24], [-0.09, -0.245], [-0.06, -0.13], [-0.02, -0.08]], 0.056, { bevel: 0.018 }).pin('ACCENT', -0.115, -0.14, 0.014, 0.058).guard(0.05, -0.035, 0.05).screws([0.15, -0.02, 0.044]);
    k.part('spin', [0.1, 0.025], () => { k.lathe('METAL', 0.025, [[0.035, 0], [0.035, 0.05], [0.042, 0.056], [0.16, 0.056], [0.175, 0.048], [0.175, 0]], { seg: 36 }); for (let i = 0; i < 6; i++) { const a = (i * Math.PI) / 3; k.tube('BODY', 0.08, 0.178, 0.025 + Math.sin(a + 0.52) * 0.056, 0.012, { x: Math.cos(a + 0.52) * 0.056, seg: 12 }); k.tube('BRASS', 0.03, 0.036, 0.025 + Math.sin(a) * 0.034, 0.013, { x: Math.cos(a) * 0.034, seg: 12 }); } });
    k.decal('.44 MAGNUM', 0.42, 0.018, 0.044, 0.016);
    return k.build({ muzzle: [0, 0.045, -0.62], small: true, noShell: true });
  },
  lmg() {
    const k = new Kit();
    k.plate('BODY', [[-0.24, 0.07], [0.3, 0.07], [0.34, 0.04], [0.34, -0.06], [0.1, -0.08], [-0.24, -0.06]], 0.096, { bevel: 0.01 }).plate('BODY', [[-0.12, 0.07], [0.22, 0.07], [0.2, 0.1], [-0.1, 0.1]], 0.088, { bevel: 0.008 }).rail(-0.08, 0.18, 0.1);
    k.plate('GRIP', [[0.34, 0.0], [0.6, 0.0], [0.6, -0.05], [0.56, -0.065], [0.34, -0.06]], 0.084, { bevel: 0.012 });
    k.tube('METAL', 0.32, 1.0, 0.03, 0.024).tube('METAL', 0.34, 0.78, -0.012, 0.012); k.lathe('METAL', 0.03, [[0.36, 0.02], [0.36, 0.04], [0.72, 0.04], [0.74, 0.025]]); for (let i = 0; i < 7; i++) for (const a of [0.4, 1.57, 2.74]) { const g = new T.BoxGeometry(0.012, 0.004, 0.026); g.translate(0, 0.0405, 0); g.rotateZ(a - 1.57); g.translate(0, 0.03, -(0.395 + i * 0.048)); k.add('BODY', g); }
    k.lathe('BODY', 0.03, [[0.98, 0], [0.98, 0.034], [1.02, 0.036], [1.12, 0.042], [1.12, 0.03], [1.04, 0]]);
    k.plate('BODY', [[0.42, 0.075], [0.46, 0.075], [0.5, 0.135], [0.68, 0.135], [0.7, 0.115], [0.52, 0.115]], 0.02, { bevel: 0.004 }).plate('METAL', [[0.86, 0.05], [0.9, 0.05], [0.89, 0.12], [0.875, 0.12]], 0.012, { bevel: 0.002 });
    for (const x of [-1, 1]) { const g = new T.CylinderGeometry(0.009, 0.007, 0.28, 10); g.rotateZ(x * 0.35); g.translate(x * 0.055, -0.13, -0.8); k.add('METAL', g); k.block('BODY', 0.775, 0.83, -0.27, -0.255, 0.028, { x: x * 0.102, bevel: 0.004 }); }
    k.plate('GRIP', [[-0.24, 0.05], [-0.56, 0.05], [-0.58, 0.03], [-0.58, -0.12], [-0.54, -0.125], [-0.42, -0.05], [-0.24, -0.04]], 0.062, { bevel: 0.014 }).block('BODY', -0.602, -0.575, -0.125, 0.052, 0.062, { bevel: 0.006 }).grip(-0.13, -0.055, 0.18).guard(-0.04, -0.075, 0.045).block('ACCENT', -0.2, 0.0, 0.034, 0.044, 0.0985, { bevel: 0.001 }).screws([-0.2, -0.02, 0.096], [0.29, 0.0, 0.096], [0.02, -0.04, 0.096]);
    // 弾帯
    for (let i = 0; i < 9; i++) { const t = i / 8, x = -0.045 - Math.sin(t * 1.5) * 0.07, y = 0.055 - t * t * 0.15; k.tube('BRASS', 0.06, 0.135, y, 0.0085, { x, seg: 10 }).tube('BRASS', 0.135, 0.165, y, 0.0075, { r1: 0.002, x, seg: 10 }); }
    k.part('mag', [0.1, -0.08], () => k.plate('GRIP', [[0.0, -0.075], [0.2, -0.075], [0.2, -0.24], [0.18, -0.26], [0.02, -0.26], [0.0, -0.24]], 0.15, { x: -0.03, bevel: 0.012 }).block('BODY', 0.03, 0.17, -0.2, -0.13, 0.155, { x: -0.03, bevel: 0.003 }));
    k.decal('HG-80  CAL 7.62', 0.1, 0.0, 0.096, 0.018);
    return k.build({ muzzle: [0, 0.03, -1.15] });
  },
  laser() {
    const k = new Kit();
    k.plate('BODY', [[-0.3, 0.06], [0.1, 0.09], [0.5, 0.07], [0.56, 0.03], [0.5, -0.03], [0.14, -0.05], [-0.04, -0.06], [-0.3, -0.03]], 0.09, { bevel: 0.02 });
    k.plate('GRIP', [[-0.28, 0.045], [-0.02, 0.06], [0.04, 0.02], [-0.04, -0.035], [-0.28, -0.015]], 0.098, { bevel: 0.012 }).plate('GLOW', [[0.1, 0.055], [0.46, 0.045], [0.48, 0.03], [0.1, 0.032]], 0.093, { bevel: 0.002 });
    k.lathe('METAL', 0.02, [[0.52, 0], [0.52, 0.036], [0.6, 0.03], [0.86, 0.024], [0.86, 0.01], [0.84, 0]]); for (let i = 0; i < 4; i++) k.ring('GLOW', 0.62 + i * 0.055, 0.02, 0.033 - i * 0.0015, 0.0055); k.lathe('BODY', 0.02, [[0.84, 0.012], [0.84, 0.036], [0.9, 0.04], [0.92, 0.03], [0.92, 0.016]]).tube('GLOW', 0.88, 0.9, 0.02, 0.018);
    k.plate('METAL', [[-0.12, 0.08], [0.2, 0.09], [0.16, 0.13], [-0.08, 0.125]], 0.022, { bevel: 0.006 }).grip(-0.1, -0.045, 0.18).guard(-0.01, -0.055, 0.046).plate('GRIP', [[0.24, -0.04], [0.42, -0.03], [0.38, -0.08], [0.28, -0.085]], 0.05, { bevel: 0.014 }).plate('BODY', [[-0.3, 0.04], [-0.5, 0.03], [-0.52, -0.09], [-0.48, -0.1], [-0.44, -0.02], [-0.3, -0.01]], 0.04, { bevel: 0.01 }).screws([-0.22, 0.02, 0.098], [0.05, 0.0, 0.09]);
    k.part('mag', [0.12, -0.05], () => k.lathe('METAL', -0.09, [[0.06, 0], [0.06, 0.034], [0.08, 0.038], [0.1, 0.038]]).lathe('GLOW', -0.09, [[0.1, 0.03], [0.17, 0.03]]).lathe('METAL', -0.09, [[0.17, 0.038], [0.19, 0.038], [0.21, 0.034], [0.21, 0]]));
    k.decal('LX-7 BEAM', 0.3, 0.005, 0.09, 0.014);
    return k.build({ muzzle: [0, 0.02, -0.94], energy: true, noShell: true });
  },
  crossbow() {
    const k = new Kit();
    k.plate('GRIP', [[-0.52, 0.03], [-0.26, 0.03], [-0.16, 0.0], [0.62, 0.0], [0.64, -0.02], [0.6, -0.05], [0.02, -0.055], [-0.06, -0.08], [-0.18, -0.07], [-0.36, -0.06], [-0.46, -0.13], [-0.54, -0.13]], 0.06, { bevel: 0.012 }).block('BODY', -0.565, -0.535, -0.135, 0.032, 0.056, { bevel: 0.006 });
    k.block('METAL', -0.12, 0.62, 0.0, 0.014, 0.036, { bevel: 0.003 }).block('BODY', 0.56, 0.68, -0.05, 0.02, 0.09, { bevel: 0.008 });
    for (const s of [-1, 1]) {
      for (const [a, len, x0, f0] of [[0.32, 0.24, 0.13, 0.6], [0.75, 0.2, 0.315, 0.49]]) { const g = new T.BoxGeometry(len, 0.034 - (x0 > 0.2 ? 0.008 : 0), 0.026); g.rotateY(-s * a); g.translate(s * x0, -0.012, -f0); k.add(x0 > 0.2 ? 'METAL' : 'BODY', g); }
      const w = new T.CylinderGeometry(0.03, 0.03, 0.014, 22); w.translate(s * 0.385, -0.012, -0.415); k.add('ACCENT', w); const h = new T.CylinderGeometry(0.012, 0.012, 0.018, 14); h.translate(s * 0.385, -0.012, -0.415); k.add('METAL', h);
      const len = Math.hypot(0.37, 0.41), c = new T.CylinderGeometry(0.0035, 0.0035, len, 6); c.rotateZ(Math.PI / 2); c.rotateY(s * Math.atan2(0.41, 0.37)); c.translate(s * 0.2, 0.022, -0.2); k.add('METAL', c);
    }
    k.rail(-0.1, 0.12, 0.05).block('BODY', -0.08, 0.1, 0.012, 0.05, 0.05).scope(-0.14, 0.24, 0.13, 0.027).grip(-0.12, -0.065, 0.17).guard(-0.035, -0.075, 0.042).screws([0.2, -0.026, 0.06], [0.42, -0.026, 0.06]);
    k.part('mag', [0.3, 0.025], () => { k.tube('BODY', 0.0, 0.7, 0.024, 0.0065, { seg: 10 }).lathe('METAL', 0.024, [[0.7, 0.009], [0.72, 0.014], [0.78, 0]], { seg: 4 }); for (const a of [0, 2.09, 4.19]) { const g = new T.BoxGeometry(0.003, 0.026, 0.09); g.translate(0, 0.018, 0); g.rotateZ(a); g.translate(0, 0.024, -0.06); k.add('ACCENT', g); } });
    return k.build({ muzzle: [0, 0.024, -0.8], noShell: true, noFlash: true });
  },
  launcher() {
    const k = new Kit();
    k.plate('BODY', [[-0.18, 0.05], [0.04, 0.06], [0.06, -0.05], [-0.18, -0.045]], 0.07, { bevel: 0.01 }).block('METAL', 0.3, 0.36, -0.07, 0.07, 0.07, { bevel: 0.012 });
    k.lathe('METAL', 0.045, [[0.32, 0.03], [0.32, 0.046], [0.72, 0.046], [0.73, 0.052], [0.78, 0.052], [0.79, 0.046], [0.79, 0.036], [0.6, 0.034]], { seg: 32 }).lathe('GRIP', 0.045, [[0.42, 0.047], [0.42, 0.055], [0.64, 0.055], [0.64, 0.047]]); for (let i = 0; i < 6; i++) k.ring('BODY', 0.445 + i * 0.034, 0.045, 0.0545, 0.004);
    k.ring('ACCENT', 0.755, 0.045, 0.053, 0.004).block('BODY', 0.04, 0.32, 0.075, 0.095, 0.03, { bevel: 0.004 }).rail(-0.1, 0.2, 0.095, 0.036).plate('BODY', [[0.05, 0.12], [0.08, 0.12], [0.1, 0.2], [0.07, 0.2]], 0.034, { bevel: 0.004 }).plate('GLASS', [[0.09, 0.13], [0.094, 0.13], [0.106, 0.19], [0.102, 0.19]], 0.028, { bevel: 0 });
    k.tube('METAL', -0.38, -0.16, 0.0, 0.017).plate('GRIP', [[-0.34, 0.03], [-0.48, 0.03], [-0.5, -0.1], [-0.45, -0.105], [-0.36, -0.03]], 0.05, { bevel: 0.012 }).grip(-0.09, -0.04, 0.18).guard(-0.005, -0.05, 0.044).screws([-0.13, 0.01, 0.07]).plate('GRIP', [[0.5, -0.01], [0.58, -0.01], [0.565, -0.15], [0.515, -0.15]], 0.04, { bevel: 0.012 });
    k.part('spin', [0.18, 0.0], () => { k.lathe('BODY', 0.0, [[0.07, 0], [0.07, 0.085], [0.08, 0.094], [0.27, 0.094], [0.285, 0.085], [0.285, 0]], { seg: 40 }); for (let i = 0; i < 6; i++) { const a = (i * Math.PI) / 3 + Math.PI / 2; k.tube('METAL', 0.1, 0.29, Math.sin(a) * 0.055, 0.027, { x: Math.cos(a) * 0.055, seg: 18 }).tube('BRASS', 0.286, 0.297, Math.sin(a) * 0.055, 0.02, { x: Math.cos(a) * 0.055, seg: 18 }); const b = a + Math.PI / 6; k.tube('GRIP', 0.11, 0.24, Math.sin(b) * 0.093, 0.013, { x: Math.cos(b) * 0.093, seg: 12 }); } });
    k.decal('40MM', -0.07, 0.022, 0.07, 0.016);
    return k.build({ muzzle: [0, 0.045, -0.82], noShell: true });
  },
  minigun() {
    const k = new Kit();
    k.lathe('BODY', 0.0, [[-0.36, 0], [-0.36, 0.05], [-0.33, 0.08], [-0.1, 0.092], [0.12, 0.092], [0.16, 0.075], [0.16, 0]], { seg: 32 }).block('METAL', -0.26, 0.02, -0.04, 0.03, 0.2, { bevel: 0.014 }).plate('GRIP', [[-0.3, 0.08], [0.1, 0.08], [0.06, 0.1], [0.04, 0.16], [-0.22, 0.16], [-0.26, 0.1]], 0.034, { bevel: 0.01 }).block('BODY', -0.21, 0.03, 0.098, 0.135, 0.05, { bevel: 0.002 });
    for (const f of [-0.28, -0.05, 0.08]) k.ring('ACCENT', f, 0, 0.093, 0.004); k.grip(-0.3, -0.07, 0.19).guard(-0.22, -0.08, 0.046).screws([-0.2, -0.005, 0.2], [-0.04, -0.005, 0.2]);
    for (let i = 0; i < 10; i++) { const t = i / 9, x = -0.1 - Math.sin(t * 2) * 0.06, y = -0.02 - t * 0.2; k.tube('BRASS', -0.14, -0.06, y, 0.0085, { x, seg: 8 }).tube('BRASS', -0.06, -0.03, y, 0.0075, { r1: 0.002, x, seg: 8 }); }
    k.part('mag', [-0.1, -0.09], () => k.block('GRIP', -0.18, 0.06, -0.26, -0.09, 0.13, { bevel: 0.014 }).block('BODY', -0.14, 0.02, -0.21, -0.14, 0.134, { bevel: 0.003 }));
    k.part('spin', [0.5, 0.0], () => { for (let i = 0; i < 6; i++) { const a = (i * Math.PI) / 3; k.tube('METAL', 0.14, 0.92, Math.sin(a) * 0.046, 0.0165, { x: Math.cos(a) * 0.046, seg: 14 }).tube('BODY', 0.9, 0.95, Math.sin(a) * 0.046, 0.02, { x: Math.cos(a) * 0.046, seg: 14 }); } for (const f of [0.17, 0.5, 0.84]) k.lathe('BODY', 0, [[f, 0], [f, 0.068], [f + 0.03, 0.068], [f + 0.03, 0]]); k.tube('BODY', 0.16, 0.9, 0, 0.014); });
    k.decal('M-6 ROTARY  CAUTION', -0.12, -0.02, 0.2, 0.016);
    return k.build({ muzzle: [0, 0.03, -1.0], spins: true });
  },
  railgun() {
    const k = new Kit();
    k.plate('BODY', [[-0.24, 0.08], [0.16, 0.1], [0.26, 0.07], [0.26, -0.07], [0.08, -0.09], [-0.24, -0.06]], 0.11, { bevel: 0.016 });
    for (const [y, s] of [[0.062, 1], [-0.05, -1]]) k.plate('METAL', [[0.22, y - 0.02], [1.0, y - 0.016], [1.12, y + s * 0.012 - 0.004], [1.12, y + s * 0.012 + 0.012], [1.0, y + 0.024], [0.22, y + 0.024]], 0.062, { bevel: 0.008 });
    k.block('GLOW', 0.26, 1.02, -0.002, 0.014, 0.022, { bevel: 0.003 }); for (let i = 0; i < 6; i++) { const f = 0.32 + i * 0.12; k.plate('GRIP', [[f, 0.095], [f + 0.045, 0.095], [f + 0.055, 0.0], [f + 0.045, -0.085], [f, -0.085], [f - 0.01, 0.0]], 0.082, { bevel: 0.008 }).block('GLOW', f + 0.015, f + 0.03, -0.03, 0.04, 0.0845, { bevel: 0.001 }); }
    k.plate('GLOW', [[-0.18, 0.03], [0.1, 0.045], [0.14, 0.03], [0.1, 0.02], [-0.18, 0.012]], 0.1125, { bevel: 0.001 }).rail(-0.16, 0.12, 0.092).scope(-0.2, 0.18, 0.175, 0.028);
    k.plate('GRIP', [[-0.24, 0.06], [-0.5, 0.06], [-0.54, 0.02], [-0.54, -0.11], [-0.49, -0.115], [-0.4, -0.03], [-0.24, -0.02]], 0.066, { bevel: 0.014 }).block('BODY', -0.565, -0.535, -0.115, 0.03, 0.062, { bevel: 0.006 }).grip(-0.1, -0.06, 0.18).guard(-0.01, -0.08, 0.045).screws([-0.2, -0.025, 0.11], [0.2, -0.03, 0.11]);
    k.part('mag', [0.14, -0.08], () => k.plate('METAL', [[0.06, -0.075], [0.22, -0.065], [0.2, -0.18], [0.08, -0.18]], 0.076, { bevel: 0.01 }).block('GLOW', 0.09, 0.19, -0.15, -0.11, 0.0785, { bevel: 0.002 }));
    k.decal('EM-01 RAILGUN  HIGH VOLTAGE', -0.03, -0.015, 0.11, 0.014);
    return k.build({ muzzle: [0, 0.006, -1.16], energy: true, noShell: true });
  },
};

export const buildWeapon = (id) => BUILD[id]();

export function buildChest() {
  const k = new Kit();
  k.block('GRIP', -0.16, 0.16, -0.11, 0.09, 0.5, { bevel: 0.012 });
  for (let i = 0; i < 3; i++) k.block('BODY', -0.163, 0.163, -0.06 + i * 0.05, -0.055 + i * 0.05, 0.503, { bevel: 0.001 });
  for (const x of [-0.2, 0.2]) k.block('ACCENT', -0.168, 0.168, -0.114, 0.092, 0.05, { x, bevel: 0.004 });
  k.block('ACCENT', -0.166, 0.166, 0.07, 0.094, 0.506, { bevel: 0.004 });
  k.part('lid', [0.16, 0.09], () => {
    const arc = Array.from({ length: 11 }, (_, i) => [Math.cos((i / 10) * Math.PI) * 0.16, 0.09 + Math.sin((i / 10) * Math.PI) * 0.12]);
    k.plate('GRIP', arc, 0.5, { bevel: 0.008 });
    for (const x of [-0.2, 0.2]) k.plate('ACCENT', arc.map(([f, y]) => [f * 1.05, y + (y > 0.1 ? 0.008 : 0)]), 0.05, { x, bevel: 0.004 });
    k.block('ACCENT', -0.185, -0.155, 0.04, 0.135, 0.09, { bevel: 0.008 }).pin('BODY', -0.186, 0.085, 0.012, 0.02);
  });
  return k.build({});
}
