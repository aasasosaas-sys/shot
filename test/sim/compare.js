// 「撃った相手が誰か」を当てる方式の比較実験。 node test/sim/compare.js
// 乱数の種は、設定の調整に使ったもの(1〜10)とは別にしている。誤差の大きさは仮定値。実機の成績ではなく、方式どうしの優劣を見るためのもの。
import { Locator, wrap } from '../../js/locate.js';
import { lineup as lineUp, register } from '../../js/field.js';
import { Crowd } from '../../js/crowd.js';
import { verdict } from '../../js/judge.js';

function rng(seed) { return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

export function trial({ tuning, noise = 1, seed, n = 4, size = 15, seconds = 120, method, colorGap = 0, lineup = true, cams = 0, wide = 0.58, known = false, crowdTuning = {}, info = {} }) {
  const R = rng(seed), G = () => Math.sqrt(-2 * Math.log(1 - R())) * Math.cos(2 * Math.PI * R());
  const DT = 0.1, ids = Array.from({ length: n }, (_, i) => `p${i}`);
  const ps = ids.map((id, i) => ({
    id, x: i * 0.6, y: 0, h: 0, goal: null, look: 0, walked: 0,
    bias: lineup ? G() * 0.05 * noise : G() * 0.3, drift: G() * 0.0006 * noise, stride: 1 + G() * 0.12, // 向きのずれ、毎秒のずれ、歩幅の癖
    gps: { x: G() * 5, y: G() * 5 }, side: 0,
  }));
  const loc = method.locator ? new Locator(method.locator, tuning) : null; // 全端末が同じデータを共有するので1つで足りる
  // 監視カメラ役のスマホ。1台目は整列した人たちの正面、2台目以降は横や後ろに置く。画角の個体差つき
  const eyes = Array.from({ length: cams }, (_, i) => { const at = [0, Math.PI / 2, Math.PI, -Math.PI / 2][i], r = size * 0.62; return { id: `c${i}`, x: Math.sin(at) * r, y: Math.cos(at) * r, h: wrap(at + Math.PI), scale: 1 + G() * 0.05, frames: [], samples: [], sent: false }; });
  const tall = ps.map(() => 1 + G() * 0.06);
  const watch = (c) => {
    const seen = ps.map((q, i) => { const dx = q.x - c.x, dy = q.y - c.y; return { truth: q.id, d: Math.hypot(dx, dy) / tall[i], off: wrap(Math.atan2(dx, dy) - c.h) }; }).filter((b) => Math.abs(b.off) < wide && b.d > 0.8 && b.d < 24 && R() > 0.1 * noise);
    return seen.filter((b) => !seen.some((o) => o !== b && o.d < b.d && Math.abs(o.off - b.off) < 0.35 / b.d)).map((b) => ({ truth: b.truth, off: b.off, color: Object.fromEntries(ps.map((o) => [o.id, 0.85 + (o.id === b.truth ? colorGap : 0) + G() * 0.04])), bearing: b.off * c.scale + G() * 0.015 * noise, dist: b.d * Math.exp(G() * 0.12 * noise) }));
  };
  loc?.reset(ids, lineup ? undefined : 0.35, eyes.map((c) => c.id));
  if (eyes.length && lineup) {
    const fix = lineUp(ids, Array.from({ length: 40 }, () => watch(eyes[0]).map((b) => [b.bearing, b.dist])));
    // 整列は、カメラを指して合わせる。向きのずれは、その方向からの誤差になる
    for (const p of ps) p.bias += wrap(-Math.atan2(eyes[0].x - p.x, eyes[0].y - p.y));
    info.lined = !!fix;
    if (fix) { loc.place('c0', fix.cam, 0.4, 0.03); for (const p of fix.people) loc.place(p.id, p, 0.5, 0.06); }
  }
  let right = 0, total = 0, crowd = null;
  const gather = () => { crowd = new Crowd(ids.map((id) => ({ id, ...loc.spot(id) })), !!info.lined, crowdTuning); for (const c of loc.placed) crowd.place(c, loc.spot(c)); };
  if (info.lined) {
    // 整列している間に、ほかのカメラにも映っていれば、場所合わせの材料にする
    for (const c of eyes.slice(1)) for (let k = 0; k < 6; k++) { const b = watch(c); if (b.length) c.samples.push({ seen: b.map((v) => [v.bearing, v.dist]), people: ids.map((id) => { const s = loc.spot(id); return [s.x, s.y]; }), line: true }); }
    if (known) for (const c of eyes.slice(1)) loc.place(c.id, { x: c.x + G() * 0.4, y: c.y + G() * 0.4, b: -c.h + G() * 0.03 }, 0.4, 0.04);
    gather();
  }
  for (let step = 0; step < seconds / DT; step++) {
    const t = step * DT;
    for (const p of ps) {
      if (!p.goal || Math.hypot(p.goal.x - p.x, p.goal.y - p.y) < 0.5) p.goal = { x: (R() - 0.5) * size, y: (R() - 0.5) * size, v: 0.6 + R() * 2 };
      if (R() < 0.04) p.look = Math.floor(R() * n);
      const go = Math.atan2(p.goal.x - p.x, p.goal.y - p.y), q = ps[p.look];
      const want = q !== p && step > 50 ? Math.atan2(q.x - p.x, q.y - p.y) : go;
      p.h = wrap(p.h + Math.max(-0.35, Math.min(0.35, wrap(want - p.h))));
      const len = p.goal.v * DT; p.x += Math.sin(go) * len; p.y += Math.cos(go) * len;
      p.walked += len; p.steps = 0;
      p.yaw = wrap(p.h + p.bias + p.drift * t + G() * 0.03 * noise);
      while (p.walked > 0.7) { p.walked -= 0.7; p.steps += 0.7 * p.stride; }
      p.gps.x += -p.gps.x * 0.002 + G() * 0.3; p.gps.y += -p.gps.y * 0.002 + G() * 0.3;
    }
    if (step % 2 === 0) for (const c of eyes) {
      const boxes = watch(c); if (crowd && loc.placed.has(c.id)) { const to = crowd.see(c.id, boxes.map((b) => ({ b: b.bearing, d: b.dist, color: colorGap ? b.color : null })), t * 1000, wide), who = crowd.who(), name = (j) => [...who].find(([, w]) => w.track === crowd.tracks[j])?.[0]; boxes.forEach((b, i) => { b.who = to[i] < 0 ? null : name(to[i]); }); }
      if (loc.placed.has(c.id)) { for (const b of boxes) { info.all = (info.all ?? 0) + 1; if (b.who === b.truth) info.ok = (info.ok ?? 0) + 1; } continue; }
      if (step % 4 || !boxes.length) continue;
      c.samples.push({ seen: boxes.map((b) => [b.bearing, b.dist]), people: crowd ? crowd.tracks.filter((k) => k.P[0] + k.P[2] < 2.5).map((k) => [k.x, k.y]) : ids.map((id) => { const s = loc.spot(id); return [s.x, s.y]; }) }); if (c.samples.length > 46) c.samples.splice(c.samples.findIndex((s) => !s.line), 1);
      if (step % 20 === 0) { const m = register(c.samples, R); if (m) { const q = { x: c.x, y: c.y, b: -c.h }; (info.off ??= []).push([+Math.hypot(m.x - q.x, m.y - q.y).toFixed(2), +wrap(m.b - q.b).toFixed(2)]); loc.place(c.id, m, 0.5, 0.05); if (crowd) crowd.place(c.id, m); else gather(); (info.found ??= []).push(+t.toFixed(0)); } }
    }
    if (crowd && step % 2 === 0) for (const [id, w] of crowd.who()) { const p = ps.find((q) => q.id === id), e = Math.hypot(w.x - p.x, w.y - p.y); (info.gap ??= []).push(e); (info.near ??= []).push(Math.min(...crowd.tracks.map((k) => Math.hypot(k.x - p.x, k.y - p.y)))); if (w.sure > 0.55) loc.fix(id, w.x, w.y, w.sd + 0.15 + (1 - w.sure) * 3); }
    for (const p of ps) {
      const boxes = [];
      for (const q of ps) {
        if (q === p) continue;
        const dx = q.x - p.x, dy = q.y - p.y, d = Math.hypot(dx, dy), off = wrap(Math.atan2(dx, dy) - p.h);
        if (Math.abs(off) > 0.35 || d < 0.8 || R() < 0.12 * noise) continue;
        const w = 0.6 / d, x = 0.5 + Math.tan(off) * 1.34 - w / 2;
        const color = Object.fromEntries(ps.filter((o) => o !== p).map((o) => [o.id, 0.85 + (o === q ? colorGap : 0) + G() * 0.04]));
        boxes.push({ truth: q.id, off, bearing: p.yaw + off + G() * 0.03 * noise, dist: d * Math.exp(G() * 0.2 * noise), box: { x, y: 0.2, w, h: Math.min(0.9, 2.2 / d) }, color });
      }
      // 手前の人に重なって隠れた人は映らない
      p.boxes = boxes.filter((b) => !boxes.some((o) => o !== b && o.dist < b.dist && Math.abs(o.off - b.off) < 0.04));
      if (loc) { loc.walked(p.id, p.steps); if (crowd) for (const b of p.boxes) { const g = crowd.guess(p.id, b.bearing, b.dist); b.prior = g.p; b.none = g.none; b.out = verdict(g) === 'stranger'; } loc.observe(p.id, p.boxes.filter((b) => !b.out), p.yaw, t * 1000); p.since = (p.since ?? 0) + p.steps; if (crowd && step % 2 === 0) { const w = p.since; p.since = 0; crowd.phone(p.id, p.yaw, p.boxes.map((b) => ({ b: b.bearing, d: b.dist })), t * 1000, w); } }
      else for (const b of p.boxes) b.who = method.pick(b, p, ps, R);
      const aim = p.boxes.find((b) => Math.abs(b.off) < 0.05);
      if (aim && t > 8) {
        total++; if (aim.who === aim.truth) right++;
        { const v = !crowd ? 'ok' : aim.out ? 'stranger' : verdict(aim), a = info.shots ??= { hit: 0, wrong: 0, hold: 0, stranger: 0 }; a[v === 'stranger' ? 'stranger' : v === 'unsure' || !aim.who ? 'hold' : aim.who === aim.truth ? 'hit' : 'wrong']++; }
        if (crowd) { const g = crowd.guess(p.id, aim.bearing, aim.dist), [w, v] = Object.entries(g.p).sort((a, b) => b[1] - a[1])[0]; (info.guess ??= []).push([w === aim.truth ? 1 : 0, v, aim.who === w ? 1 : 0, aim.who === aim.truth ? 1 : 0, Math.min(9, aim.margin ?? 0), aim.sure]); }
      }
    }
  }
  return [right, total];
}

const argmax = (o) => Object.entries(o).sort((a, b) => b[1] - a[1])[0][0];
export const METHODS = {
  'あてずっぽう': { pick: (b, p, ps, R) => { const o = ps.filter((q) => q !== p); return o[Math.floor(R() * o.length)].id; } },
  '服の色だけ': { pick: (b) => argmax(b.color) },
  'GPS': { pick: (b, p, ps) => argmax(Object.fromEntries(ps.filter((q) => q !== p).map((q) => {
    const dx = q.x + q.gps.x - p.x - p.gps.x, dy = q.y + q.gps.y - p.y - p.gps.y;
    return [q.id, -Math.hypot(dx - Math.sin(b.bearing) * b.dist, dy - Math.cos(b.bearing) * b.dist)];
  }))) },
  '視線の突き合わせだけ': { locator: { geometry: false } },
  '位置の逆算だけ': { locator: { mutual: false } },
  '位置の逆算+視線': { locator: {} },
};
export function accuracy(method, opts, trials = 30, first = 1) {
  let r = 0, t = 0;
  for (let seed = first; seed < first + trials; seed++) { const [a, b] = trial({ seed, method, ...opts }); r += a; t += b; }
  return r / t;
}

if (process.argv[1]?.endsWith('compare.js')) {
  const cases = { '同じ服/4人/15m': {}, '少し違う/4人/15m': { colorGap: 0.05 }, '違う服/4人/15m': { colorGap: 0.4 }, '同じ服/4人/7m': { size: 7 }, '同じ服/8人/20m': { n: 8, size: 20 }, '同じ服/整列なし': { lineup: false }, '同じ服/誤差1.5倍': { noise: 1.5 }, '同じ服/4人/監視カメラ1台': { cams: 1 }, '同じ服/4人/監視カメラ2台': { cams: 2 }, '同じ服/4人/監視カメラ4台': { cams: 4 }, '同じ服/8人/監視カメラ1台': { n: 8, size: 20, cams: 1 }, '同じ服/8人/監視カメラ2台': { n: 8, size: 20, cams: 2 }, '同じ服/8人/監視カメラ4台': { n: 8, size: 20, cams: 4 } };
  const only = process.argv[2]; // 条件名の一部を渡すと、その条件だけ試す
  for (const c of Object.keys(cases)) if (only && !c.includes(only)) delete cases[c];
  const rows = {};
  for (const [name, m] of Object.entries(METHODS)) rows[name] = Object.fromEntries(Object.entries(cases).map(([c, o]) => [c, `${Math.round(accuracy(m, o, 12, 1000) * 100)}%`]));
  console.table(rows);
}
