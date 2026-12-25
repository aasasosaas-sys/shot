// 実写の環境光。assets/studio.png は上半分が色、下半分が明るさの指数(Poly Haven「Royal Esplanade」CC0 を縮小)。
import * as T from '../../vendor/three.js';

const edge = (v, a, b, soft) => Math.min(1, Math.max(0, (v - a) / soft)) * Math.min(1, Math.max(0, (b - v) / soft));
/** 方位u(0〜1)・天頂からの角度v(0〜1)に置いた面光源の明るさ。左右の側面に長いハイライトが入る配置。 */
function softboxes(u, v) {
  const side = Math.max(edge(u, 0.4, 0.62, 0.02), edge(u, 0.9, 1.12, 0.02), edge(u + 1, 0.9, 1.12, 0.02)) * edge(v, 0.2, 0.36, 0.02) * 9;
  const over = edge(v, -0.1, 0.13, 0.05) * 6, rim = edge(u, 0.68, 0.78, 0.02) * edge(v, 0.4, 0.62, 0.05) * 4;
  return [side + over + rim * 0.55, side * 0.97 + over * 0.98 + rim * 0.8, side * 0.92 + over + rim * 1.2];
}

export async function loadEnvironment(renderer) {
  const img = new Image(); img.src = new URL('../../assets/studio.png', import.meta.url).href;
  await img.decode();
  const W = 512, H = 256, c = document.createElement('canvas'); c.width = W; c.height = H * 2;
  const x = c.getContext('2d', { colorSpace: 'srgb' }); x.drawImage(img, 0, 0);
  const d = x.getImageData(0, 0, W, H * 2).data, out = new Float32Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let i = 0; i < W; i++) {
    const s = (y * W + i) * 4, k = 2 ** (Math.round(d[s + W * H * 4] / 10) - 10) / 255, o = ((H - 1 - y) * W + i) * 4;
    // 太陽の直射は点状のぎらつきになるので抑え、撮影用の大きな面光源を足す
    const top = Math.max(d[s], d[s + 1], d[s + 2]) * k, cut = top > 5 ? 5 / top : 1, u = i / W, v = y / H, light = softboxes(u, v);
    for (let c = 0; c < 3; c++) out[o + c] = d[s + c] * k * cut * 0.8 + 0.05 + light[c];
    out[o + 3] = 1;
  }
  // iPhoneには32bit浮動小数の補間に対応しない機種があるので16bitにする
  const t = new T.DataTexture(Uint16Array.from(out, T.DataUtils.toHalfFloat), W, H, T.RGBAFormat, T.HalfFloatType);
  t.mapping = T.EquirectangularReflectionMapping; t.minFilter = t.magFilter = T.LinearFilter; t.needsUpdate = true;
  const gen = new T.PMREMGenerator(renderer), env = gen.fromEquirectangular(t).texture;
  gen.dispose(); t.dispose();
  return env;
}
