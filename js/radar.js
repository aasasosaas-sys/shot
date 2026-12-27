// 全員の位置を上から見た地図。監視カメラの画面、索敵レーダー、倒されたあとの観戦で使う。
import { wrap } from './locate.js';

/** center: 中心にして上向きに回す人のid(なければ全体を収める)。color(id): 点の色。name(id): 名前。 */
export function drawMap(canvas, locator, { center = null, color, name = () => '', skip = () => false, reach = 15 }) {
  const k = Math.min(2, devicePixelRatio), W = canvas.clientWidth, H = canvas.clientHeight; if (!W) return;
  if (canvas.width !== Math.round(W * k) || canvas.height !== Math.round(H * k)) { canvas.width = Math.round(W * k); canvas.height = Math.round(H * k); }
  const c = canvas.getContext('2d'); c.setTransform(k, 0, 0, k, 0, 0); c.clearRect(0, 0, W, H);
  const spots = locator.ids.filter((id) => !locator.gone.has(id) && (!locator.cams.has(id) || locator.placed.has(id)) && !skip(id)).map((id) => ({ id, ...locator.spot(id), h: locator.phones.get(id).heading }));
  if (!spots.length) return;
  const me = spots.find((s) => s.id === center), mid = me ?? { x: (Math.max(...spots.map((s) => s.x)) + Math.min(...spots.map((s) => s.x))) / 2, y: (Math.max(...spots.map((s) => s.y)) + Math.min(...spots.map((s) => s.y))) / 2 };
  const turn = me && me.h !== null ? wrap(me.h - me.b) : 0, s = Math.sin(turn), C = Math.cos(turn);
  const far = me ? reach : Math.max(4, ...spots.map((p) => Math.hypot(p.x - mid.x, p.y - mid.y))) + 1.5, scale = (Math.min(W, H) / 2 - 6) / far;
  const at = (p) => { const x = p.x - mid.x, y = p.y - mid.y; let u = x * C - y * s, v = x * s + y * C; const d = Math.hypot(u, v); if (me && d > far) { u *= far / d; v *= far / d; } return [W / 2 + u * scale, H / 2 - v * scale]; };
  c.strokeStyle = '#ffffff2e'; c.lineWidth = 1; for (let r = 5; r <= far + 1; r += 5) { c.beginPath(); c.arc(W / 2, H / 2, r * scale, 0, 7); c.stroke(); }
  c.font = '700 11px system-ui,sans-serif'; c.textAlign = 'center';
  for (const p of spots) {
    const [x, y] = at(p), cam = locator.cams.has(p.id), dir = cam ? -p.b - turn : p.h === null ? null : p.h - p.b - turn;
    c.fillStyle = cam ? '#ffffff' : color(p.id);
    if (dir !== null) { c.globalAlpha = cam ? 0.12 : 0.28; c.beginPath(); c.moveTo(x, y); c.arc(x, y, cam ? 60 : 26, dir - Math.PI / 2 - 0.45, dir - Math.PI / 2 + 0.45); c.fill(); c.globalAlpha = 1; }
    c.beginPath(); if (cam) c.rect(x - 5, y - 4, 10, 8); else c.arc(x, y, p.id === center ? 6 : 5, 0, 7); c.fill();
    const text = name(p.id); if (text) { c.strokeStyle = '#000c'; c.lineWidth = 3; c.strokeText(text, x, y - 10); c.fillStyle = '#fff'; c.fillText(text, x, y - 10); }
  }
}
