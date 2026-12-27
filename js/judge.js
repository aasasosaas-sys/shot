// その弾は本当に当たるのか。監視カメラの情報は「誰か」を決めるためだけに使い、当たる理由にはしない。画面に依存しない計算だけを置く。
//
// - 当てられるのは、撃つ人のスマホのカメラに、いま映っている人だけ。壁の向こうの人は、位置がわかっていても撃てない。
// - 追跡中の誰の場所とも合わない人は、参加者ではないとみなす。
// - だれか決めきれないときは「判別中」にして、違う人に当てない。
export const SURE = 0.75;     // これより自信がなければ、当てない
export const STRANGER = 0.93; // 参加者の誰でもない確率がこれを超えたら、参加者以外とみなす
/** 映っていると言える時間(ms)。検出が遅い端末では少し延ばすが、0.9秒までに抑える。検出そのものが0.7秒より遅い端末だけは、撃てなくならないように1.5秒まで待つ。 */
export const freshFor = (latency) => Math.max(400, Math.min(900, latency * 2.3), Math.min(1500, latency * 1.3));

/** 見分けた結果から、撃てる相手かどうか。戻り値は 'ok' | 'stranger' | 'unsure'。 */
export function verdict({ none = 0, sure = 1 }) { return none > STRANGER ? 'stranger' : sure < SURE ? 'unsure' : 'ok'; }

/** 部屋主による確認。撃った人のスマホが見た向きと距離に、当てたという相手が本当にいるか。明らかに別の人か、誰もいない方向なら取り消す。 */
export function plausible(crowd, from, to, b, d) {
  if (!crowd) return true;
  if (!Number.isFinite(b) || !(d > 0)) return false; // 自分のスマホに映っていない人は撃てない
  const { p, none } = crowd.guess(from, b, d), top = Math.max(...Object.values(p));
  if (none > STRANGER) return false; // その方向には誰もいない
  return !((p[to] ?? 0) < 0.03 && top > 0.75);
}
