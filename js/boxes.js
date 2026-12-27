// 検出した枠の選び方。画面に依存しない計算だけを置く。
export const ACCEPT = 0.35, KEEP = 0.17; // 新しく人とみなす確かさと、直前まで見えていた人なら認める確かさ
export const CLOSER = 0.55;              // 照準のまわりを拡大して調べるときの、範囲の1辺

const over = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
/** 重なりの深さ。小さいほうの枠の、どれだけが重なっているか。 */
export const inside = (a, b) => over(a, b) / Math.max(1e-9, Math.min(a.w * a.h, b.w * b.h));

/** 確かな枠と、直前に見えていた人の続きとみなせる枠を残し、同じ人への二重の枠を除く。before: 直前に認めた枠。 */
export function choose(boxes, before = []) {
  const near = (b) => before.some((o) => Math.abs(b.x + b.w / 2 - o.x - o.w / 2) < 0.7 * Math.max(b.w, o.w) && Math.abs(b.y - o.y) < 0.5 * Math.max(b.w, o.w) && b.w < o.w * 2 && o.w < b.w * 2.5);
  const out = [];
  for (const b of [...boxes].sort((p, q) => q.score - p.score)) {
    if (b.score < ACCEPT && !(b.score >= KEEP && near(b))) continue;
    if (out.some((o) => inside(b, o) > 0.75 && (b.score < o.score * 0.75 || over(b, o) > 0.6 * Math.max(b.w * b.h, o.w * o.h)))) continue; // 体の一部だけを囲んだ枠
    out.push(b);
  }
  return out;
}
/** 拡大して調べた枠を、ふだんの範囲での位置に直す。拡大した範囲の縁で切れている人は、大きさが分からないので使わない。 */
export function shrink(boxes, k = CLOSER) {
  return boxes.filter((b) => b.x > 0.01 && b.y > 0.01 && b.x + b.w < 0.99 && b.y + b.h < 0.99).map((b) => ({ ...b, x: 0.5 + (b.x - 0.5) * k, y: 0.5 + (b.y - 0.5) * k, w: b.w * k, h: b.h * k }));
}
/** 照準の近くに確かな人がいなければ、次は拡大して調べる。 */
export const wantsCloser = (boxes) => !boxes.some((b) => b.score >= 0.5 && Math.abs(b.x + b.w / 2 - 0.5) < 0.2 + b.w / 2);
