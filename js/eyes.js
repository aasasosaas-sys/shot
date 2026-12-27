// 部屋主の端末で、監視カメラ役のスマホからの報告をまとめる。横に並べた端末は、1つの広角カメラ('rig')として扱う。
import { lineup, register, stitch } from './field.js';
import { averageSignature, cleanSignature } from './identity.js';
import { MAX_CAMS } from './rules.js';

const PEOPLE = 14, ok = Number.isFinite;
export class Eyes {
  cams = []; #last = new Map(); #frames = new Map(); #samples = new Map(); #sentAt = 0;
  get full() { return this.cams.length >= MAX_CAMS; }
  get(id) { return this.cams.find((c) => c.id === id); }
  add(id, name) { if (!this.get(id)) this.cams.push({ id, name, rig: false, link: null, ready: false, n: 0 }); }
  remove(id) { this.cams = this.cams.filter((c) => c.id !== id); this.#last.delete(id); }
  clear() { this.cams = []; this.reset(); }
  reset() { this.#last.clear(); this.#frames.clear(); this.#samples.clear(); }
  /** 位置の計算に加わるカメラ。先頭が、整列のときに全員の正面に置くカメラ。 */
  get ids() { const free = this.cams.filter((c) => !c.link); return [...(free.some((c) => c.rig) ? ['rig'] : []), ...free.filter((c) => !c.rig).map((c) => c.id)]; }

  /** 報告を受け取る。まとめ終わった見え方があれば { id, seen:[{b,d,color,sig}] } を返す。 */
  hear(from, m, now) {
    const cam = this.get(from);
    if (!cam || !Array.isArray(m.s)) return null;
    cam.rig = m.rig === true;
    const seen = m.s.slice(0, PEOPLE).filter((v) => Array.isArray(v) && ok(v[0]) && Math.abs(v[0]) < 7 && v[1] > 0 && v[1] < 60)
      .map(([b, d, color, sig]) => ({ b, d, color: color && typeof color === 'object' ? color : null, sig: sig ? cleanSignature(sig) : null }));
    cam.n = seen.length;
    let id = from, view = seen;
    if (cam.rig) {
      this.#last.set(from, { now, seen });
      if (now - this.#sentAt < 140) return null; // 並べた端末の数だけ重ねて送らない
      this.#sentAt = now; id = 'rig';
      view = stitch(this.cams.filter((c) => c.rig).map((c) => this.#last.get(c.id)).filter((l) => l && now - l.now < 600).map((l) => l.seen));
    }
    const list = this.#frames.get(id) ?? []; list.push({ now, seen: view }); while (list.length > 40 || now - list[0].now > 4000) list.shift(); this.#frames.set(id, list);
    return { id, seen: view };
  }
  /** 正面のカメラに、いま何人映っているか。 */
  get count() { return this.#frames.get(this.ids[0])?.at(-1)?.seen.length ?? 0; }

  /** 整列した瞬間の、カメラと全員の場所。服の特徴も一緒に取り出す。 */
  line(people) {
    const id = this.ids[0], frames = this.#frames.get(id) ?? [], r = lineup(people, frames.map((f) => f.seen.map((s) => [s.b, s.d])));
    if (!r) return null;
    // 左右の順がわかったので、コマごとに同じ人の服の色を集める
    const good = frames.filter((f) => f.seen.length === people.length).map((f) => [...f.seen].sort((a, b) => b.b - a.b)), sigs = {};
    people.forEach((p, k) => { const list = good.map((f) => f[k].sig).filter(Boolean); if (list.length >= 3) sigs[p] = averageSignature(list); });
    return { cam: { id, ...r.cam }, people: r.people.map(({ id, x, y, b }) => ({ id, x, y, b })), sigs };
  }
  /** まだ場所がわからないカメラについて、人の動きから場所を探す。見つかれば { id, x, y, b }。 */
  search({ id, seen }, spots, now) {
    const s = this.#samples.get(id) ?? { list: [], at: 0, tried: now }; this.#samples.set(id, s);
    if (now - s.at < 500 || !seen.length) return null;
    s.at = now; s.list.push({ seen: seen.map((v) => [v.b, v.d]), people: spots }); if (s.list.length > 40) s.list.shift();
    if (now - s.tried < 3000) return null;
    s.tried = now; const m = register(s.list);
    return m && { id, ...m };
  }
}
