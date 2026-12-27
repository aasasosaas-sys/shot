// 設定画面と、対戦中のボタンの配置。
import { prefs, savePrefs, POWER, QUALITY, CAMERA, DETECT, MOVABLE, SCALE, keepInside } from './prefs.js';
import { sfx, unlockAudio } from './audio.js';
import { haptic, shake } from './haptics.js';

const $ = (id) => document.getElementById(id);
const hud = $('hud');
let editing = false, picked = 'fire', onDone = null;
const side = () => (innerWidth > innerHeight ? 'land' : 'port');

/* ---------- 配置 ---------- */
export function applyLayout() {
  hud.style.setProperty('--pad', prefs.opacity);
  const W = hud.clientWidth, H = hud.clientHeight;
  for (const id of MOVABLE) {
    const el = $(id), v = prefs.layout[side()][id];
    if (!v) { for (const k of ['left', 'top', 'right', 'bottom', 'translate', 'scale']) el.style[k] = ''; continue; }
    Object.assign(el.style, { right: 'auto', bottom: 'auto', translate: '-50% -50%', scale: v.s });
    if (!W) continue; // 表示されたときに、もう一度計算する
    el.style.left = `${keepInside(v.x * W, el.offsetWidth * v.s, W)}px`; el.style.top = `${keepInside(v.y * H, el.offsetHeight * v.s, H)}px`;
  }
}
/** いまの見た目の中心と大きさ。まだ動かしていない部品にも使える。 */
function placeOf(id) {
  const r = $(id).getBoundingClientRect(), h = hud.getBoundingClientRect();
  return { x: (r.left + r.width / 2 - h.left) / h.width, y: (r.top + r.height / 2 - h.top) / h.height, s: prefs.layout[side()][id]?.s ?? 1 };
}
function place(id, v) { prefs.layout[side()][id] = v; applyLayout(); }
function pick(id) {
  picked = id;
  for (const m of MOVABLE) $(m).classList.toggle('picked', editing && m === id);
  $('padSize').value = prefs.layout[side()][id]?.s ?? 1;
}

export const isEditing = () => editing;
export function startEditing(done) {
  editing = true; onDone = done;
  document.body.classList.add('editing'); $('editor').hidden = false;
  $('padOpacity').value = prefs.opacity;
  applyLayout(); pick('fire');
}
export function stopEditing() {
  if (!editing) return;
  editing = false; savePrefs();
  document.body.classList.remove('editing'); $('editor').hidden = true; pick(picked);
}
let grab = null;
// 編集中は、ボタン本来の働きを止めて動かすだけにする
hud.addEventListener('pointerdown', (e) => {
  if (!editing || e.target.closest('#editor')) return;
  e.stopPropagation(); e.preventDefault();
  const el = e.target.closest(MOVABLE.map((id) => `#${id}`).join());
  if (!el) return;
  const at = placeOf(el.id), h = hud.getBoundingClientRect();
  pick(el.id); haptic('tap');
  grab = { id: el.id, pointer: e.pointerId, dx: at.x * h.width - e.clientX, dy: at.y * h.height - e.clientY };
  try { hud.setPointerCapture(e.pointerId); } catch { /* 合成イベント */ }
}, true);
hud.addEventListener('pointermove', (e) => {
  if (!grab || e.pointerId !== grab.pointer) return;
  const el = $(grab.id), W = hud.clientWidth, H = hud.clientHeight, s = prefs.layout[side()][grab.id]?.s ?? 1;
  place(grab.id, { x: keepInside(e.clientX + grab.dx, el.offsetWidth * s, W) / W, y: keepInside(e.clientY + grab.dy, el.offsetHeight * s, H) / H, s });
});
for (const t of ['pointerup', 'pointercancel']) hud.addEventListener(t, (e) => { if (grab?.pointer === e.pointerId) { grab = null; savePrefs(); } });
hud.addEventListener('click', (e) => { if (editing && !e.target.closest('#editor')) { e.stopPropagation(); e.preventDefault(); } }, true);

$('padSize').min = SCALE[0]; $('padSize').max = SCALE[1];
$('padSize').oninput = () => place(picked, { ...placeOf(picked), s: Number($('padSize').value) });
$('padOpacity').oninput = () => { prefs.opacity = Number($('padOpacity').value); applyLayout(); };
$('padFlip').onclick = () => { // 左利き用。すべての部品を左右反対の位置へ
  const all = MOVABLE.map((id) => [id, placeOf(id)]);
  for (const [id, v] of all) prefs.layout[side()][id] = { ...v, x: 1 - v.x };
  applyLayout(); savePrefs(); pick(picked);
};
$('padReset').onclick = () => { prefs.layout[side()] = {}; prefs.opacity = 1; $('padOpacity').value = 1; applyLayout(); savePrefs(); pick(picked); };
$('padDone').onclick = () => { stopEditing(); onDone?.(); };
addEventListener('resize', () => { if (hud.hidden) return; applyLayout(); if (editing) pick(picked); });

/* ---------- 設定画面 ---------- */
for (const [key, list] of [['power', POWER], ['quality', QUALITY], ['camera', CAMERA], ['detect', DETECT]]) $(key).append(...Object.entries(list).map(([id, name]) => {
  const l = document.createElement('label'), i = document.createElement('input'), s = document.createElement('span');
  i.type = 'radio'; i.name = key; i.value = id; i.checked = prefs[key] === id; s.textContent = name;
  i.onchange = () => savePrefs({ [key]: id }); l.append(i, s); return l;
}));
for (const [id, key, test] of [['sfxVolume', 'sfx', () => sfx.rifle()], ['voiceVolume', 'voice', null]]) {
  const el = $(id), show = () => { el.nextElementSibling.textContent = `${Math.round(el.value * 100)}%`; };
  el.value = prefs[key]; show();
  el.oninput = () => { prefs[key] = Number(el.value); show(); };
  el.onchange = () => { savePrefs(); if (test) { unlockAudio(); test(); } };
}
for (const [id, key, test] of [['vibration', 'vibration', () => haptic('hurt')], ['shake', 'shake', () => shake([$('settings')], 8)], ['warp', 'warp', () => {}]]) {
  $(id).checked = prefs[key];
  $(id).onchange = () => { savePrefs({ [key]: $(id).checked }); test(); };
}
