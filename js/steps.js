// 加速度センサーから歩数を数え、歩いた距離を見積もる。
import { cameraYaw } from './locate.js';
export const STEP_METERS = 0.7;

export class StepCounter {
  constructor() { this.gravity = null; this.smooth = 0; this.armed = true; this.lastStep = -Infinity; }
  /** 重力込みの加速度(m/s²)と時刻(ms)を渡す。1歩と判定したらtrue。 */
  push(x, y, z, now) {
    const m = Math.hypot(x, y, z);
    if (!Number.isFinite(m)) return false;
    this.gravity ??= m;
    this.gravity += (m - this.gravity) * 0.03;
    this.smooth += (m - this.gravity - this.smooth) * 0.35;
    if (this.smooth < 0.2) this.armed = true;
    // 1歩ごとに山が1つ。速すぎる山は手ぶれや振っただけとみなす
    if (this.armed && this.smooth > 1 && now - this.lastStep > 270) {
      this.armed = false; this.lastStep = now;
      return true;
    }
    return false;
  }
}

const listeners = [];
function listen(type, fn) { const add = () => { removeEventListener(type, fn); addEventListener(type, fn); }; listeners.push(add); add(); }
/** iPhoneでは許可のダイアログが要るので、必ずボタン操作の中から同期的に呼ぶ。 */
export async function requestMotion() {
  // 2つとも、待たずに続けて呼ぶ(待つとボタン操作の扱いが切れる)
  const ask = [window.DeviceMotionEvent, window.DeviceOrientationEvent].map((E) => E?.requestPermission?.());
  const got = await Promise.allSettled(ask); // 拒否されたら、宝箱は時間式、見分け方は服装だけになる
  const ok = !got.some((r) => r.status === 'rejected' || r.value === 'denied');
  if (ok) for (const add of listeners) add(); // 許可の前に登録した分には値が届かないブラウザがあるので、登録し直す
  return ok;
}

/** 背面カメラの向きを記録する。検出は少し遅れて届くので、撮影した瞬間の向きを取り出せるようにする。 */
export function watchYaw() {
  const log = [];
  listen('deviceorientation', (e) => {
    if (e.alpha === null || e.beta === null || e.gamma === null) return;
    log.push([performance.now(), cameraYaw(e.alpha, e.beta, e.gamma)]);
    if (log.length > 120) log.shift();
  });
  return {
    get alive() { return log.length > 0; },
    at(time) { let i = log.length - 1; while (i > 0 && log[i][0] > time) i--; return log[i]?.[1] ?? null; },
  };
}

export function watchSteps(onStep) {
  const counter = new StepCounter();
  const state = { alive: false };
  listen('devicemotion', (e) => {
    const a = e.accelerationIncludingGravity;
    if (!a || a.x === null) return;
    state.alive = true;
    if (counter.push(a.x, a.y, a.z, performance.now())) onStep();
  });
  return state;
}
