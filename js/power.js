// 電池の減りを抑えるため、場面ごとに処理の回数を決める。画面に依存しない計算だけを置く。
export const CAMERA_FPS = { long: 30, smooth: 60 }, IDLE_FPS = 10; // 対戦中と、待っている間のカメラのコマ数
export const REST_AFTER = 15000; // ロビーで、カメラを休ませるまで(ms)

/**
 * 人を探す間隔(ms)。
 * phase: 場面。seen: いま人が見えている。acting: 撃っているか、狙っている。alive: 倒れていない。latency: 1回にかかる時間。
 */
export function detectGap({ role, phase, seen = false, acting = false, alive = true, latency = 100 }, power = 'long') {
  if (role === 'cam') return ['lineup', 'countdown', 'fight'].includes(phase) ? 130 : 600; // カメラ役は1秒に約7回しか報告しない
  if (phase === 'scan') return 66;
  if (phase !== 'fight' || !alive) return 220;
  if (power === 'smooth') return latency < 45 ? 34 : 48;
  return Math.max(seen || acting ? 66 : 100, latency * 1.25); // 遅い端末を、休みなく動かし続けない
}
/** 銃を描く間隔(ms)。動いていないときは半分にする。 */
export const drawGap = (busy, power, quality) => (quality === 'low' || (power === 'long' && !busy) ? 30 : 14);
