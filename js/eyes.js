// 部屋主の端末で、監視カメラ役のスマホからの報告を1つにまとめる。
// カメラの場所決め(整列、人の動き、前のラウンドの配置)と、全員の追跡(crowd.js)を受け持つ。
import { lineup, register } from './field.js';
import { averageSignature, cleanSignature } from './identity.js';
import { Crowd } from './crowd.js';
import { wrap } from './locate.js';
import { MAX_CAMS } from './rules.js';

const PEOPLE = 14, ok = Number.isFinite;
/** カメラaから見た、カメラbの置き方。整列のたびに地図の原点が変わるので、相対の形で覚えておく。 */
const relative = (a, b) => { const x = b.x - a.x, y = b.y - a.y, s = Math.sin(a.b), c = Math.cos(a.b); return { x: c * x + s * y, y: c * y - s * x, b: wrap(b.b - a.b) }; };
const compose = (a, r) => { const s = Math.sin(a.b), c = Math.cos(a.b); return { x: a.x + c * r.x - s * r.y, y: a.y + s * r.x + c * r.y, b: wrap(a.b + r.b) }; };

export class Eyes {
  cams = []; crowd = null; #frames = new Map(); #samples = new Map(); #known = new Map(); #tried = new Map();
  /** spots: 監視カメラの追跡がまだないときに使う、全員のだいたいの場所を返す関数。 */
  constructor(spots = () => []) { this.spots = spots; }
  get full() { return this.cams.length >= MAX_CAMS; }
  get ids() { return this.cams.map((c) => c.id); }
  get(id) { return this.cams.find((c) => c.id === id); }
  add(id, name) { if (!this.get(id)) this.cams.push({ id, name, ready: false }); }
  /** 参加者が抜けた。 */
  leave(id) { this.crowd?.leave(id); }
  remove(id) { if (this.cams[0]?.id === id) this.#known.clear(); this.cams = this.cams.filter((c) => c.id !== id); this.#known.delete(id); this.crowd?.cams.delete(id); }
  clear() { this.cams = []; this.#known.clear(); this.crowd = null; this.reset(); }
  /** ラウンドの始め。前のラウンドでわかったカメラどうしの置き方は覚えておく。 */
  reset() {
    const first = this.crowd?.cams.get(this.cams[0]?.id);
    if (first) for (const [id, c] of this.crowd.cams) if (c !== first && c.seen > 60) this.#known.set(id, relative(first, c));
    this.crowd = null; this.#frames.clear(); this.#samples.clear(); this.#tried.clear();
  }

  /** カメラからの報告を受け取る。 */
  hear(from, m, now) {
    if (!this.get(from) || !Array.isArray(m.s)) return;
    const seen = m.s.slice(0, PEOPLE).filter((v) => Array.isArray(v) && ok(v[0]) && Math.abs(v[0]) < 7 && v[1] > 0 && v[1] < 60)
      .map(([b, d, color, sig]) => ({ b, d, color: color && typeof color === 'object' ? color : null, sig: sig ? cleanSignature(sig) : null }));
    const list = this.#frames.get(from) ?? []; list.push({ now, seen }); while (list.length > 40 || now - list[0].now > 4000) list.shift(); this.#frames.set(from, list);
    const { crowd } = this, at = now - Math.min(400, Math.max(0, Number(m.age) || 0)), half = Math.min(1.2, Math.max(0.2, Number(m.half) || 0.55));
    if (crowd?.cams.has(from)) {
      const to = crowd.see(from, seen, at, half), c = crowd.cams.get(from); c.seen = (c.seen ?? 0) + 1;
      if (seen.length) c.fit = (c.fit ?? 0.8) * 0.97 + (to.filter((j) => j >= 0).length / seen.length) * 0.03;
      if (c.fit < 0.3 && crowd.cams.size > 1) { crowd.cams.delete(from); this.#known.delete(from); this.#samples.delete(from); } // 動かされたらしいので、場所を探し直す
      return;
    }
    this.#search(from, seen, now);
  }
  /** 場所のわからないカメラを、人の動きの重なりから置く。 */
  #search(id, seen, now) {
    const s = this.#samples.get(id) ?? { list: [], at: 0 }; this.#samples.set(id, s); this.#tried.set(id, this.#tried.get(id) ?? now);
    if (now - s.at < 400 || !seen.length) return;
    const people = this.crowd ? this.crowd.tracks.filter((t) => t.P[0] + t.P[2] < 2.5).map((t) => [t.x, t.y]) : this.spots().map((p) => [p.x, p.y]);
    if (!people.length) return;
    s.at = now; s.list.push({ seen: seen.map((v) => [v.b, v.d]), people }); if (s.list.length > 46) s.list.splice(s.list.findIndex((x) => !x.line), 1);
    if (now - this.#tried.get(id) < 2000) return;
    this.#tried.set(id, now); const m = register(s.list); if (!m) return;
    this.crowd ??= new Crowd(this.spots(), false); this.crowd.place(id, m);
  }

  /** 正面のカメラに、いま何人映っているか。 */
  get count() { return this.#frames.get(this.ids[0])?.at(-1)?.seen.length ?? 0; }
  /** 整列した瞬間の、カメラと全員の場所。服の特徴も一緒に取り出す。決まれば追跡を始める。 */
  line(people) {
    const id = this.ids[0], frames = this.#frames.get(id) ?? [], r = lineup(people, frames.map((f) => f.seen.map((s) => [s.b, s.d])));
    if (!r) return null;
    this.crowd = new Crowd(r.people.map((p) => ({ ...p, sd: 0.5 }))); this.crowd.place(id, r.cam);
    for (const c of this.ids.slice(1)) {
      const known = this.#known.get(c); if (known && this.#still(c, compose(r.cam, known), r.people)) { this.crowd.place(c, compose(r.cam, known)); continue; }
      const spots = r.people.map((p) => [p.x, p.y]); // 並んでいる全員がほかのカメラにも映っていれば、場所合わせの材料になる
      this.#samples.set(c, { at: 0, list: (this.#frames.get(c) ?? []).filter((f, i) => i % 4 === 0 && f.seen.length).slice(-6).map((f) => ({ line: true, seen: f.seen.map((s) => [s.b, s.d]), people: spots })) });
    }
    // 左右の順がわかったので、コマごとに同じ人の服の色を集める
    const good = frames.filter((f) => f.seen.length === people.length).map((f) => [...f.seen].sort((a, b) => b.b - a.b)), sigs = {};
    people.forEach((p, k) => { const list = good.map((f) => f[k].sig).filter(Boolean); if (list.length >= 3) sigs[p] = averageSignature(list); });
    return { cam: { id, ...r.cam }, people: r.people.map(({ id, x, y, b }) => ({ id, x, y, b })), sigs };
  }
  /** 前のラウンドで覚えた場所のままか。並んでいる人が映っているのに合わなければ、動かされている。 */
  #still(id, at, people) {
    const seen = (this.#frames.get(id) ?? []).slice(-6).flatMap((f) => f.seen); if (seen.length < 3) return true;
    const fits = seen.filter((s) => { const a = s.b - at.b, x = at.x + Math.sin(a) * s.d, y = at.y + Math.cos(a) * s.d; return people.some((p) => Math.hypot(p.x - x, p.y - y) < 1.2 + s.d * 0.15); });
    return fits.length / seen.length > 0.5;
  }
  /** 参加者のスマホからの報告。だれがどこにいるかの証拠になる。 */
  pose(from, heading, seen, walked, now) { this.crowd?.phone(from, heading, seen, now, walked); }
}
