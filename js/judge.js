// その弾は本当に当たるのか。監視カメラの情報は「誰か」を決めるためだけに使い、当たる理由にはしない。画面に依存しない計算だけを置く。
//
// - 当てられるのは、撃つ人のスマホのカメラに、いま映っている人だけ。壁の向こうの人は、位置がわかっていても撃てない。
// - 参加者の人数より多く映っているときだけ、いちばん合わない人を参加者以外とみなす。映っている人を、むやみに疑わない。
// - だれか決めきれないときは「判別中」にして、違う人に当てない。
export const SURE = 0.6;      // これより自信がなければ、当てない
export const STRANGER = 0.93; // 参加者の誰でもない確率がこれを超えたら、余った人を参加者以外とみなす
/** 映っていると言える時間(ms)。検出が遅い端末では少し延ばすが、0.9秒までに抑える。検出そのものが0.7秒より遅い端末だけは、撃てなくならないように1.5秒まで待つ。 */
export const freshFor = (latency) => Math.max(400, Math.min(900, latency * 2.3), Math.min(1500, latency * 1.3));

/** 映った人のうち、参加者以外とみなす番号。nones: 人ごとの、参加者の誰でもない確率。room: 自分以外の参加者の数。 */
export function strangers(nones, room) {
  return nones.map((none, i) => ({ none, i })).filter((o) => o.none > STRANGER).sort((a, b) => b.none - a.none).slice(0, Math.max(0, nones.length - room)).map((o) => o.i);
}

/** 部屋主による確認。撃った人のスマホに映っていない相手と、明らかに別の人がいる方向への命中を取り消す。 */
export function plausible(crowd, from, to, b, d) {
  if (!crowd) return true;
  if (!Number.isFinite(b) || !(d > 0)) return false; // 自分のスマホに映っていない人は撃てない
  if (crowd.ids.length < 3) return true; // 相手が1人なら、位置の見立てより映像を信じる
  const { p, none } = crowd.guess(from, b, d), top = Math.max(...Object.values(p));
  return none > 0.5 || !((p[to] ?? 0) < 0.03 && top > 0.75);
}
