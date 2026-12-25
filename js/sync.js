// カメラ映像は、センサーの値より少し遅れて届く。その遅れと、カメラの画角を、映像とセンサーの動きを見比べて測る。
// 測り終えたら映像の解析はやめるので、ふだんはセンサーだけで軽く動く。
import { pyramid, corners, turnBetween, multiply, transpose, vectorOf, tidy, I3 } from './flow.js';

export const FOCAL = 1.34; // 焦点距離の想定(映像の短い辺に対する割合)
const SPAN = 240; // ms
const LAGS = Array.from({ length: 26 }, (_, i) => i * 10), DEG = Math.PI / 180, dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cleanSync = (d) => (d && Number.isFinite(d.lag) && Number.isFinite(d.focal) && d.lag >= 0 && d.lag <= 250 && d.focal > 0.9 && d.focal < 2 ? { lag: d.lag, focal: d.focal } : null);

export class Sync {
  lag = 70; focal = FOCAL; done = false; measured = false; trusted = false; #last = null; #chain = []; #sum = LAGS.map(() => ({ gg: 0, wg: 0 })); #ww = 0; #n = 0; #tries = 0;
  constructor(saved) { const s = cleanSync(saved); if (s) Object.assign(this, s, { trusted: true }); }
  /** time: 映像のコマが届いた時刻。poseAt(時刻): その瞬間のセンサーの向き(なければnull)。測り終えたらtrue。 */
  push(img, w, h, time, poseAt) {
    if (this.done) return true;
    const pyr = pyramid(img, w, h), last = this.#last, at = (L, from) => { const a = poseAt(from - L), b = poseAt(time - L); return a && b && multiply(transpose(b), a); };
    this.#last = { pyr, points: corners(pyr[0]), time };
    if (++this.#tries > 1800) this.done = true; // 手がかりの少ない場所では、想定の値のまま続ける
    if (!last || last.pyr[0].w !== w || time - last.time > 150) { this.#chain = []; return this.done; }
    const guess = at(this.lag, last.time), turn = guess && turnBetween(last.pyr, last.points, pyr, FOCAL * Math.min(w, h), guess);
    if (!turn) { this.#chain = []; return this.done; }
    // 隣り合うコマだけで比べるとコマの時刻の揺れに弱いので、約0.25秒ぶんの動きをつないで比べる
    const chain = this.#chain; if (!chain.length) chain.push({ time: last.time, m: I3 });
    chain.push({ time, m: tidy(multiply(turn, chain.at(-1).m)) });
    while (chain.length > 1 && time - chain[1].time >= SPAN) chain.shift();
    if (time - chain[0].time < SPAN) return this.done;
    const from = chain[0], total = multiply(chain.at(-1).m, transpose(from.m)), all = LAGS.map((L) => at(L, from.time)); if (all.some((m) => !m)) return this.done;
    const v = vectorOf(total); this.#ww += dot(v, v); this.#n++;
    all.forEach((m, i) => { const g = vectorOf(m), s = this.#sum[i]; s.gg += dot(g, g); s.wg += dot(v, g); });
    if (this.#n >= 20 && this.#ww > 700 * DEG * DEG) this.#solve();
    return this.done;
  }
  #solve() {
    const score = this.#sum.map((s) => s.wg / Math.sqrt(s.gg * this.#ww || 1)); let k = 0; score.forEach((v, i) => { if (v > score[k]) k = i; });
    // 一定の速さで回しているだけでは遅れが分からない。山がはっきりするまで待つ
    if (score[k] < 0.9 || k === LAGS.length - 1 || score[k] - Math.min(...score) < 0.06) return;
    const [l, m, r] = [score[k - 1] ?? score[k], score[k], score[k + 1]], fine = k ? (l - r) / (2 * (l - 2 * m + r) || 1) : 0, s = this.#sum[k];
    this.lag = LAGS[k] + 10 * Math.max(-0.5, Math.min(0.5, fine));
    this.focal = Math.max(1, Math.min(1.9, FOCAL * (s.wg / s.gg))); this.measured = this.trusted = true;
    if (this.#n >= 90 && this.#ww > 3500 * DEG * DEG) this.done = true;
  }
}
