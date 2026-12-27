// 顔の登録と照合。計算は端末の中だけで行い、写真は送らず、残さない。
// 送るのは顔の特徴を表す数値だけで、その部屋の人のスマホにだけ届き、部屋を出ると消える。
export const SAME = 0.55, OTHER = 0.7, GAP = 0.06; // これより近ければ本人、これより遠ければ別人、2位との差
export const SHOTS = 3;           // 1人につき覚える数(正面と左右)
const LENGTH = 128, MEMORY = 2500, MIN_PX = 24;

export const apart = (a, b) => Math.sqrt(a.reduce((s, x, i) => s + (x - b[i]) ** 2, 0));
const valid = (v) => Array.isArray(v) && v.length === LENGTH && v.every((x) => Number.isFinite(x) && Math.abs(x) <= 1);
export const cleanFaces = (list) => (Array.isArray(list) ? list : []).slice(0, SHOTS).filter(valid);

/** 読み取った顔がだれか。id: 本人とみなせる人。null: 登録した誰でもない。undefined: 決められない。 */
export function whose(v, people) {
  const r = people.filter((p) => p.faces?.length).map((p) => [Math.min(...p.faces.map((f) => apart(f, v))), p.id]).sort((a, b) => a[0] - b[0]);
  if (!r.length) return undefined;
  if (r[0][0] < SAME && (r.length < 2 || r[1][0] - r[0][0] > GAP)) return r[0][1];
  return r[0][0] > OTHER && r.length === people.length ? null : undefined;
}
/** 登録に使うコマを選ぶ。互いに同じ人で、できるだけ向きの違う3つ。足りなければnull。 */
export function pickFaces(list) {
  const good = list.filter((v) => list.filter((o) => apart(v, o) < SAME).length > list.length / 2); if (good.length < SHOTS) return null;
  const out = [good[0]]; while (out.length < SHOTS) out.push(good.filter((v) => !out.includes(v)).sort((a, b) => Math.min(...out.map((o) => apart(o, b))) - Math.min(...out.map((o) => apart(o, a))))[0]);
  return out;
}
/** 読み取った顔を、同じ方向に見えている人へしばらく結びつけておく。すれ違って入れ替わる前に忘れる。 */
export class FaceMemory {
  #known = [];
  reset() { this.#known = []; }
  add(id, bearing, dist, now) { this.#known = this.#known.filter((k) => k.id !== id || id === null); this.#known.push({ id, bearing, dist, at: now, seen: now }); }
  /** 見えている人ごとの { id, k }(kは証拠の強さ0〜1)。分からなければundefined。 */
  match(seen, now) {
    this.#known = this.#known.filter((k) => now - k.at < MEMORY && now - k.seen < 500); const out = seen.map(() => undefined);
    for (const k of this.#known) {
      const c = seen.map((s, i) => ({ i, d: Math.abs(Math.atan2(Math.sin(s.bearing - k.bearing), Math.cos(s.bearing - k.bearing))) })).filter((o) => o.d < 0.14 && Math.abs(Math.log(seen[o.i].dist / k.dist)) < 0.7).sort((a, b) => a.d - b.d);
      if (!c.length || (c[1] && c[1].d < c[0].d + 0.07)) continue; // 2人が重なっている間は決めない
      Object.assign(k, { bearing: seen[c[0].i].bearing, dist: seen[c[0].i].dist, seen: now }); out[c[0].i] = { id: k.id, k: 1 - (now - k.at) / MEMORY };
    }
    return out;
  }
  /** この方向の人の顔を、最近読んだか。 */
  recent(bearing, now) { return this.#known.some((k) => now - k.at < 900 && Math.abs(k.bearing - bearing) < 0.1); }
}
/** 顔の証拠を、服装の似かたと同じ形に直して重ねる。 */
export function blend(color, face, ids) {
  if (!face?.id || !ids.includes(face.id)) return color;
  return Object.fromEntries(ids.map((id) => [id, Math.round(((color?.[id] ?? 0.6) * (1 - face.k) + (id === face.id ? 1 : 0.25) * face.k) * 1000) / 1000]));
}

/** 顔を読む係。だれかが登録するまで、何も読み込まない。 */
export class FaceReader {
  busy = false; ready = false; took = 200; #n = 0; #wait = null; #last = 0; #canvas = null;
  load() {
    this.loading ??= new Promise((resolve, reject) => {
      this.worker = new Worker(new URL('./face.worker.js', import.meta.url), { type: 'module' });
      const fail = () => { this.loading = null; this.ready = false; this.worker.terminate(); reject(new Error('この端末では顔の読み取りを使えませんでした。通信状況を確認して、もう一度試してください。')); };
      this.worker.onerror = fail;
      this.worker.onmessage = ({ data }) => { if (data.ready) { this.ready = true; resolve(); } else if (data.error) fail(); else if (data.n === this.#n) { this.busy = false; this.took += (performance.now() - this.#last - this.took) * 0.3; this.#wait?.(data.face); } };
    });
    return this.loading;
  }
  /** 重い処理なので、続けて動かさず合間をあける。 */
  get free() { return this.ready && !this.busy && performance.now() - this.#last > Math.max(250, this.took * 4); }
  /** imageの一部(中心x, yと1辺、画素)から顔を読む。 */
  async read(image, x, y, side) {
    this.#canvas ??= Object.assign(document.createElement('canvas'), { width: 224, height: 224 }).getContext('2d');
    this.busy = true; this.#last = performance.now(); const n = ++this.#n;
    try {
      this.#canvas.fillStyle = '#888'; this.#canvas.fillRect(0, 0, 224, 224); this.#canvas.drawImage(image, x - side / 2, y - side / 2, side, side, 0, 0, 224, 224);
      const bitmap = await createImageBitmap(this.#canvas.canvas);
      return await new Promise((resolve) => { this.#wait = resolve; this.worker.postMessage({ n, bitmap }, [bitmap]); });
    } catch { this.busy = false; return null; }
  }
}
/** 映った人の顔が、映像の上でどこにあるか。小さすぎて読めなければnull。boxは中央の正方形での割合、distは距離(m)。 */
export function facePlace(box, dist, width, height, focal) {
  const side = Math.min(width, height), meter = (focal * side) / dist; // 1mが何画素か
  if (0.15 * meter < MIN_PX) return null;
  return { x: width / 2 + (box.x + box.w / 2 - 0.5) * side, y: height / 2 + (box.y - 0.5) * side + 0.13 * meter, side: 0.42 * meter };
}
