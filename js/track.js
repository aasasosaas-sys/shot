// 人物検出の結果は、撮影から少し遅れて届く。その間にスマホを振った分と、相手が動いた分を補って、
// いま画面に出ている映像の上での位置に直す。
import { apply, transpose, I3 } from './flow.js';

const unit = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
const toAngles = ([x, y, z]) => [Math.atan2(x, -z), Math.asin(Math.max(-1, Math.min(1, y)))];
const toRay = ([a, b]) => [Math.sin(a) * Math.cos(b), Math.sin(b), -Math.cos(a) * Math.cos(b)];
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const FAST = 1.2, QUIET = 0.05, REACH = 0.16, AHEAD = 0.25; // 速さの上限と、枠の揺れとみなす速さ(rad/s)、同じ人とみなす範囲(rad)、先読みの上限(秒)

export class Tracker {
  #people = []; #time = null;
  reset() { this.#people = []; this.#time = null; }
  /** 新しい検出結果。turn: 撮影した瞬間のカメラの向き。focal: 枠の座標での焦点距離。time: 撮影のコマの時刻(ms)。 */
  see(boxes, turn, focal, time) {
    const dt = this.#time === null ? 0 : (time - this.#time) / 1000, old = dt > 0 && dt < 0.6 ? [...this.#people] : [];
    this.#time = time;
    this.#people = boxes.map((box) => {
      const at = toAngles(apply(turn ?? I3, unit([(box.x + box.w / 2 - 0.5) / focal, (0.5 - box.y - box.h / 2) / focal, -1]))), size = box.h / focal;
      let near = null;
      for (const p of old) {
        if (Math.abs(Math.log(size / p.size)) > 0.5) continue;
        const gap = Math.hypot(wrap(at[0] - p.at[0] - p.v[0] * dt), at[1] - p.at[1] - p.v[1] * dt);
        if (gap < REACH && (!near || gap < near.gap)) near = { p, gap };
      }
      let v = [0, 0];
      if (near) {
        const { p } = near; old.splice(old.indexOf(p), 1);
        v = [wrap(at[0] - p.at[0]), at[1] - p.at[1]].map((d, i) => p.v[i] + (Math.max(-FAST, Math.min(FAST, d / dt)) - p.v[i]) * 0.45);
      }
      return { box, at, size, v };
    });
  }
  /** いまの映像の上での枠。turn: 画面に出ている向き。time: 画面に出ているコマの時刻。 */
  now(turn, focal, time) {
    const dt = Math.max(0, Math.min(AHEAD, (time - this.#time) / 1000)), back = transpose(turn ?? I3), out = [];
    for (const { box, at, v } of this.#people) {
      const speed = Math.hypot(...v), k = speed > QUIET ? (1 - QUIET / speed) * dt : 0, d = apply(back, toRay([at[0] + v[0] * k, at[1] + v[1] * k]));
      if (d[2] > -0.3) continue; // 視野から大きく外れた
      out.push({ ...box, x: 0.5 - (d[0] / d[2]) * focal - box.w / 2, y: 0.5 + (d[1] / d[2]) * focal - box.h / 2 });
    }
    return out;
  }
}

/**
 * 映像を先回りさせる量。from: 映像が撮られた瞬間の向き、to: いまの向き。
 * room: 画面の外に余っている映像の幅[横, 縦](px)。足りない分は動かさず、端に隙間を作らない。
 */
export function ahead(v, focalPx, room, screen) {
  const soft = (x, m) => (m > 0 ? m * Math.tanh(x / m) : 0), [W, H] = screen;
  const roll = soft(v[2], Math.min(room[1] / W, room[0] / H)), used = Math.abs(roll);
  return [soft(v[0], Math.atan((room[1] - (used * W) / 2) / focalPx)), soft(v[1], Math.atan((room[0] - (used * H) / 2) / focalPx)), roll];
}
