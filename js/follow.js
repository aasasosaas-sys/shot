// 検出の結果は、撮影から少し遅れて届く。その間に動いた分を、映像の模様を見比べて追いかけ、枠を体に貼り付ける。
// 模様が見つからなくなったら(物陰に隠れたなど)、追うのをやめる。画面に依存しない計算だけを置く。
export const SIZE = 160; // 見比べる画像の1辺。映像の中央の正方形を縮めたもの
const KEEP = 32, SAMPLES = 420, SCORE = 0.62;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
/** RGBAから明るさだけの画像を作る。 */
export function gray(rgba) { const out = new Uint8Array(rgba.length >> 2); for (let i = 0, j = 0; j < out.length; i += 4, j++) out[j] = (rgba[i] * 77 + rgba[i + 1] * 151 + rgba[i + 2] * 28) >> 8; return out; }

export class Follower {
  #shots = [];
  reset() { this.#shots = []; }
  get ready() { return this.#shots.length > 0; }
  /** 画面に出たコマを覚える。timeはそのコマの時刻(ms)。 */
  push(img, time) { if (this.#shots.length && time <= this.#shots.at(-1).time) return; this.#shots.push({ img, time }); if (this.#shots.length > KEEP) this.#shots.shift(); }
  /** 撮影の瞬間の、枠の中の模様を切り取る。boxは中央の正方形の中の割合。小さすぎるか、模様がなければnull。 */
  cut(box, time) {
    let shot = null; for (const s of this.#shots) if (!shot || Math.abs(s.time - time) < Math.abs(shot.time - time)) shot = s;
    if (!shot || Math.abs(shot.time - time) > 70) return null;
    // 背景と、動きの大きい足を避けて、頭から胸のあたりを使う
    const x0 = Math.round(clamp(box.x + box.w * 0.12, 0, 1) * SIZE), x1 = Math.round(clamp(box.x + box.w * 0.88, 0, 1) * SIZE), y0 = Math.round(clamp(box.y, 0, 1) * SIZE), y1 = Math.round(clamp(box.y + Math.min(box.h, box.w * 1.5), 0, 1) * SIZE);
    const w = x1 - x0, h = y1 - y0; if (w < 6 || h < 7) return null;
    const step = Math.max(1, Math.sqrt((w * h) / SAMPLES)), at = []; for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step) at.push([Math.floor(x), Math.floor(y)]);
    const v = at.map(([x, y]) => shot.img[(y0 + y) * SIZE + x0 + x]), mean = v.reduce((a, b) => a + b, 0) / v.length; let dev = 0; for (let i = 0; i < v.length; i++) { v[i] -= mean; dev += v[i] * v[i]; }
    return dev / v.length < 60 ? null : { at, v, dev: Math.sqrt(dev), x: x0, y: y0, w, h };
  }
  #score(t, img, x, y) {
    let sum = 0, sq = 0, cross = 0, n = 0;
    for (let i = 0; i < t.at.length; i++) { const px = x + t.at[i][0], py = y + t.at[i][1]; if (px < 0 || py < 0 || px >= SIZE || py >= SIZE) continue; const p = img[py * SIZE + px]; sum += p; sq += p * p; cross += p * t.v[i]; n++; }
    if (n < t.at.length * 0.6) return -1;
    const dev = Math.sqrt(Math.max(1, sq - (sum * sum) / n)); return cross / (dev * t.dev);
  }
  /** いまのコマで同じ模様を探す。dx, dyは、向きセンサーなどから見込んだずれ(割合)。戻り値は見込みも含めたずれと一致度。 */
  find(t, dx = 0, dy = 0, reach = 0.09) {
    const img = this.#shots.at(-1)?.img; if (!img) return null;
    const cx = t.x + Math.round(dx * SIZE), cy = t.y + Math.round(dy * SIZE), R = Math.max(4, Math.round(reach * SIZE)); let best = { s: -2, x: cx, y: cy };
    const look = (x, y, bonus = 0) => { const s = this.#score(t, img, x, y) - bonus; if (s > best.s) best = { s, x, y }; };
    for (let y = -R; y <= R; y += 2) for (let x = -R; x <= R; x += 2) look(cx + x, cy + y, (0.05 * (x * x + y * y)) / (R * R)); // 見込みに近いほうを優先
    best.s = this.#score(t, img, best.x, best.y);
    for (let n = 0; n < 6; n++) { const { x, y } = best; for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) if (i || j) look(x + i, y + j); if (best.x === x && best.y === y) break; } // いちばん合う所まで少しずつ寄せる
    return { dx: (best.x - t.x) / SIZE, dy: (best.y - t.y) / SIZE, score: best.s, ok: best.s > SCORE };
  }
}
