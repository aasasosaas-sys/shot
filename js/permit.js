// モーションの許可画面。許可を求め、実際に動いているかをその場で見せる。
import { requestMotion } from './steps.js';
import { Pose } from './pose.js';

const $ = (id) => document.getElementById(id);
const apple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const asks = () => typeof window.DeviceOrientationEvent?.requestPermission === 'function';
const pose = new Pose();
let heard = false; // センサーの値が一度でも届いたか
for (const t of ['deviceorientation', 'deviceorientationabsolute']) addEventListener(t, function first(e) { if (typeof e.beta === 'number') { heard = true; removeEventListener(t, first); } });
export const motionAlive = () => heard;
let waiting = null, running = false, skipped = false;

/** 直し方の手順。 */
export function motionSteps() {
  return apple()
    ? ['このページ(アプリ)を完全に閉じて、開き直す', 'もう一度この画面で「モーションを許可する」を押し、「許可」を選ぶ', '聞かれないときは、LINEなどのアプリ内ではなくSafariで開く']
    : ['Chromeのアドレスバー左のアイコンを押し、「権限」か「サイトの設定」を開く', '「モーションセンサー」を許可にして、ページを開き直す', 'LINEなどのアプリ内で開いているときは、Chromeで開く'];
}
function state(name) { // ask: これから許可 / wait: 値を待っている / ok: 動いている / bad: 使えない
  const box = $('permit'); box.dataset.state = name;
  $('permitState').textContent = { ask: 'まだ許可されていません', wait: 'センサーを確認しています…', ok: '動いています。スマホを傾けると、点が動きます', bad: 'モーションを使えません' }[name];
  $('permitAsk').hidden = name === 'ok' || name === 'wait'; $('permitAsk').textContent = name === 'bad' ? 'もう一度試す' : 'モーションを許可する';
  $('permitGo').hidden = name !== 'ok'; $('permitSkip').hidden = name === 'ok' || !waiting; $('permitGo').textContent = waiting ? 'この状態で始める' : '完了';
  $('permitSteps').replaceChildren(...(name === 'bad' ? motionSteps() : []).map((t) => { const li = document.createElement('li'); li.textContent = t; return li; }));
}
function draw() {
  if (!running) return;
  if (pose.sensed) {
    if ($('permit').dataset.state !== 'ok') { pose.recenter(); state('ok'); }
    pose.update(1 / 60);
    const x = Math.max(-1, Math.min(1, pose.yaw / 0.6)), y = Math.max(-1, Math.min(1, Math.asin(pose.forward[1]) / 0.6));
    $('permitDot').style.transform = `translate(${x * 62}px,${-y * 62}px)`;
  }
  requestAnimationFrame(draw);
}
async function check(ms) { state('wait'); if (!await pose.ready(ms) && running) state('bad'); }
/** 画面を出したとき。 */
function open() { running = true; pose.start(); draw(); if (asks()) state('ask'); else check(1500); }
export function closePermit() {
  if (!running) return;
  running = false; pose.stop(); const w = waiting; waiting = null; w?.reject(new Error('cancelled'));
}
$('permitAsk').onclick = async () => {
  const asked = requestMotion(); state('wait'); // 許可のダイアログは、ボタン操作の中でしか出せない
  if (await asked) check(1500); else if (running) state('bad');
};
const finish = () => { const w = waiting; waiting = null; if (w) w.resolve(); else $('back').click(); };
$('permitGo').onclick = finish;
$('permitSkip').onclick = () => { skipped = true; finish(); };

/** 始める前に、この画面で許可を取る必要があるか。パソコンでは出さない。 */
export const needsPermit = () => !heard && !skipped && matchMedia('(pointer: coarse)').matches;
/** 画面を出し、進むまで待つ。戻ったら例外。 */
export function askPermit(show) { return new Promise((resolve, reject) => { waiting = { resolve, reject }; show('permit'); open(); }); }
export function openPermit(show) { waiting = null; show('permit'); open(); }
