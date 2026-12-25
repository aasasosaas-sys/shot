import { LOOT, CHEST_METERS, CHEST_FALLBACK_MS, CHEST_OPEN_MS, CHEST_MAX, EFFECT_MS, drawLoot, applyDamage, WEAPONS, MAX_HP, COUNTDOWN_MS, TRADE_WINDOW_MS, findTarget, damageFor, sideOf, sidesAlive, startBlocker, MAX_PLAYERS, TEAMS, makeCode, normalizeCode, cleanName } from './rules.js';
import { Vision } from './vision.js';
import { setThumbnail } from './thumbs.js';
import { Net } from './net.js';
import { setupInstall } from './install.js';
import { sfx, unlockAudio } from './audio.js';
import { Voice } from './voice.js';
import { haptic, shake } from './haptics.js';
import { prefs } from './prefs.js';
import { Tracker } from './track.js';
import { applyLayout, startEditing, stopEditing, isEditing } from './settings.js';
import { needsPermit, motionAlive, askPermit, openPermit, closePermit } from './permit.js';
import { STEP_METERS, watchSteps, watchYaw } from './steps.js';
import { compare, zoneWeights, lookalikes, averageSignature, cleanSignature } from './identity.js';
import { Locator, sight, wrap } from './locate.js';
import { REWARD, SKINS } from './collection.js';
import { loadGun, deck, loadout, skinOf, earn, openHome, openArmory, closeStage } from './armory.js';
import { SHOT_EVERY } from './drill.js';
import { Training, renderTraining, showResult as showDrillResult } from './training.js';
import qrcode from '../vendor/qrcode.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const store = { get: (k) => { try { return localStorage.getItem(`arsabage.${k}`); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(`arsabage.${k}`, v); } catch { /* プライベートモード */ } } };

const vision = new Vision($('cam'));
const net = new Net();
const voice = new Voice(net);
const training = new Training();
let gunView = null;
let wakeLock = null;
let timers = [];
let epoch = 0; // 部屋を出たあとに古い非同期処理が続きを実行しないための番号

const S = {
  role: null, phase: 'menu', code: null, // phase: menu | lobby | scan | lineup | countdown | fight | result | over
  myId: 'p0', myReady: false, myName: '',
  players: [], mode: 'ffa', score: {}, target: 3, round: 0, // 部屋主が正しい値を持ち、全員に配る
  hp: MAX_HP, foeHp: MAX_HP, aimedId: null, scanId: null,
  weapon: 'rifle', baseWeapon: 'rifle', slots: ['rifle', 'pistol'], burstLeft: 0, pressedAt: 0, released: true, special: null, ammo: {}, firing: false, aiming: false, nextShot: 0, reloading: 0,
  armor: 0, chests: 0, progress: 0, opening: 0, boostUntil: 0, rapidUntil: 0, // progress: 次の宝箱までの割合(0〜1)
};
const player = (id) => S.players.find((p) => p.id === id);
const me = () => player(S.myId);
const inMatch = () => ['lineup', 'countdown', 'fight', 'result'].includes(S.phase);
const newPlayer = (id, name, ready = false) => {
  const count = (team) => S.players.filter((p) => p.team === team).length;
  return { id, name, ready, team: count('red') > count('blue') ? 'blue' : 'red', sigs: [], sensor: false, voice: '', alive: true, weapon: 'rifle', skin: 'standard' };
};
/** 部屋で見せる自分の武器。 */
const showcase = () => ({ weapon: loadout()[0], skin: skinOf(loadout()[0]) });
const cleanShowcase = (m) => ({ weapon: typeof m.weapon === 'string' && Object.hasOwn(WEAPONS, m.weapon) ? m.weapon : 'rifle', skin: typeof m.skin === 'string' && Object.hasOwn(SKINS, m.skin) ? m.skin : 'standard' });
/** 部屋主あてに送る。自分が部屋主ならその場で処理する。 */
const toHost = (m) => (S.role === 'host' ? hostReceive(S.myId, m) : net.send('p0', m));
const later = (fn, ms) => { const e = epoch; timers.push(setTimeout(() => { if (e === epoch) fn(); }, ms)); };
const clearTimers = () => { timers.forEach(clearTimeout); timers = []; };

/* ---------- メニュー ---------- */
$('name').value = store.get('name') ?? '';
$('cpu').checked = store.get('cpu') === '1';
$('cpu').onchange = () => { store.set('cpu', $('cpu').checked ? '1' : '0'); if (vision.ready) location.reload(); };
const invited = normalizeCode(new URLSearchParams(location.hash.slice(1)).get('room'));
if (invited) $('code').value = invited;
$('home').classList.toggle('invited', !!invited);
addEventListener('hashchange', () => { // 開いたまま別の招待リンクを踏んだとき
  const code = normalizeCode(new URLSearchParams(location.hash.slice(1)).get('room'));
  if (code) { $('code').value = code; $('home').classList.add('invited'); }
});

const message = (t = '') => { $('message').textContent = t; };
function show(id) {
  if (id !== 'permit') closePermit();
  stopEditing();
  $('menu').hidden = id === null;
  $('home').hidden = id !== 'home';
  $('lobby').hidden = id !== 'lobby';
  $('armory').hidden = id !== 'armory';
  $('settings').hidden = id !== 'settings';
  $('drill').hidden = id !== 'drill';
  $('permit').hidden = id !== 'permit';
  $('back').hidden = !['armory', 'settings', 'drill', 'permit'].includes(id);
  $('gear').hidden = id === 'settings';
  $('menu').dataset.view = id ?? '';
  if (id !== 'home' && id !== 'armory') closeStage();
  const live = id === null;
  $('hud').hidden = !live; $('scan').hidden = $('lineup').hidden = true; $('brackets').hidden = true;
  document.body.classList.toggle('live', live);
  document.documentElement.classList.toggle('playing', live);
  if (live) applyLayout();
}

/** カメラ・音・全画面の準備。必ずボタン操作の中から呼ぶ。 */
async function prepare(full = false) {
  if (needsPermit()) { const from = $('menu').dataset.view; await askPermit(show); show(from); }
  if (full) goFullscreen(); // 許可画面を読み終えてから
  unlockAudio();
  message();
  S.myName = cleanName($('name').value);
  store.set('name', $('name').value.trim());
  S.slots = loadout(); S.weapon = S.baseWeapon = S.slots[0];
  const gun = loadGun();
  gun.catch(() => { /* 下のawaitで知らせる */ });
  await vision.openCamera(prefs.camera);
  gunView = await gun;
}
function goFullscreen() {
  document.documentElement.requestFullscreen?.({ navigationUI: 'hide' })
    .then(() => screen.orientation?.lock?.('landscape')).catch(() => {});
}
async function keepAwake() {
  try {
    const lock = await navigator.wakeLock?.request('screen');
    if (S.role) { wakeLock?.release?.(); wakeLock = lock; } else lock?.release(); // 待つ間に部屋を出ていた
  } catch { /* 非対応 */ }
}

let starting = 0; // 準備中のボタンの数
async function guarded(button, fn) {
  starting++;
  const label = button.textContent;
  button.disabled = true; button.textContent = '準備中…';
  const e = ++epoch;
  try { await fn(e); } catch (err) { if (e === epoch) { backHome(); message(err.message); } }
  button.disabled = false; button.textContent = label;
  if (!--starting && !S.role) vision.closeCamera();
}
function loadModel() {
  const e = epoch;
  vision.loadModel($('cpu').checked).then(() => {
    if (e !== epoch) return;
    S.myReady = true;
    toHost({ t: 'hello', name: S.myName, ready: true, sensor: yaw.alive, ...showcase() });
  }).catch((err) => { if (e === epoch) { backHome(); message(err.message); } });
}

/** 準備している間にほかの画面へ移ったら、あとから勝手に始めない。 */
const cancelStart = () => { if (starting && !S.role) { epoch++; if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); } };
const toArmory = (slot, tab) => { cancelStart(); message(); show('armory'); openArmory(slot, tab); scrollTo(0, 0); };
$('toArmory').onclick = () => toArmory(0);
$('toArmory').addEventListener('open', (e) => toArmory(e.detail));
$('toGacha').onclick = () => { if (!S.role) toArmory(0, 'gacha'); };
const goBack = () => { const at = $('menu').dataset.view; cancelStart(); message(); if (at === 'permit' && permitFrom === 'settings') { permitFrom = ''; toSettings(); } else if (S.role) { show('lobby'); renderLobby(); } else { show('home'); openHome(); } };
$('back').onclick = goBack;
const toSettings = () => { cancelStart(); message(); show('settings'); scrollTo(0, 0); };
$('gear').onclick = toSettings;
let permitFrom = '';
$('checkMotion').onclick = () => { permitFrom = 'settings'; openPermit(show); scrollTo(0, 0); };
$('gyroOpen').onclick = () => { permitFrom = ''; openPermit(show); scrollTo(0, 0); };
$('editLayout').onclick = () => {
  show(null); renderChest();
  $('swapName').textContent = WEAPONS[loadout()[1]].name; setThumbnail($('swapImg'), loadout()[1], skinOf(loadout()[1])); $('swap').dataset.face = '';
  $('mic').hidden = false; $('armor').hidden = true; $('ammo').children[0].textContent = WEAPONS[loadout()[0]].name;
  startEditing(toSettings);
};
$('create').onclick = () => guarded($('create'), async (e) => {
  await prepare();
  if (e !== epoch) return;
  S.role = 'host'; S.code = makeCode(); S.myId = 'p0'; S.players = []; S.players.push({ ...newPlayer('p0', S.myName), ...showcase() });
  await net.host(S.code, (n) => (inMatch() ? 'いまは対戦中です。終わってからもう一度参加してください。' : n + 1 >= MAX_PLAYERS ? `この部屋は満員です(最大${MAX_PLAYERS}人)。` : null));
  if (e !== epoch) return;
  enterLobby();
});
$('joinForm').onsubmit = (ev) => {
  ev.preventDefault();
  const code = normalizeCode($('code').value);
  if (!code) { message('部屋コードは6文字です。相手の画面のコードを確認してください。'); return; }
  $('code').blur();
  guarded($('joinForm').querySelector('button'), async (e) => {
    await prepare();
    if (e !== epoch) return;
    S.role = 'guest'; S.code = code; S.players = []; S.myId = null; // 番号は部屋主が決める
    await net.join(code);
    if (e !== epoch) return;
    enterLobby();
  });
};
/** センサーが使えず、カメラの映像で動かしたことを知らせる。 */
function showGyroHelp() { $('gyroHelp').hidden = false; }
const toDrill = () => { message(); $('drillResult').hidden = $('gyroHelp').hidden = true; show('drill'); renderTraining(); scrollTo(0, 0); };
$('practice').onclick = toDrill;
const startDrill = (kind, button) => guarded(button, async (e) => {
  await prepare(true);
  training.pose.start();
  const [moving] = await Promise.all([training.pose.ready(matchMedia('(pointer: coarse)').matches && !motionAlive() ? 300 : 2000), training.load(gunView)]);
  if (e !== epoch) { training.pose.stop(); return; }
  // センサーが使えないスマホでは、カメラ映像から向きを逆算する。パソコンではマウスで見回す
  if (!moving && matchMedia('(pointer: coarse)').matches) training.pose.useCamera();
  S.role = 'solo'; S.mode = 'ffa'; S.myId = 'p0'; S.players = [newPlayer('p0', S.myName, true)]; S.score = {}; S.drill = kind;
  document.body.classList.add('drill');
  keepAwake(); S.phase = 'countdown';
  training.begin(kind); $('life').hidden = kind === 'range';
  document.body.classList.toggle('range', kind === 'range'); document.body.classList.toggle('hold', !!training.drill.hold);
  enterGame(); resetRound(); renderChest(); $('effects').textContent = '';
  for (let i = 0; i < 3; i++) later(() => { banner(String(3 - i), training.pose.camera ? 'スマホを動かして狙う。カメラの映像で向きを読み取ります' : training.pose.moves ? (training.drill.hold ? 'スマホを動かして、照準を球に合わせ続ける' : 'スマホを動かして狙う。正面を向いて構えて') : 'マウスで引っぱって見回す'); sfx.tick(); haptic('tick'); }, i * 1000);
  later(() => { S.phase = 'fight'; training.go(); banner('GO'); sfx.go(); haptic('go'); later(() => { if ($('banner').children[0].textContent === 'GO') banner(); }, 700); }, 3000);
});
$('startRange').onclick = () => startDrill('range', $('startRange'));
$('startZombie').onclick = () => startDrill('zombie', $('startZombie'));
/** 練習を終えて、成績とコインを見せる。 */
function leaveDrill() {
  const r = training.settle(), byCamera = training.pose.camera;
  if (r?.coins) earn(r.coins);
  backHome();
  toDrill();
  if (byCamera) showGyroHelp();
  if (r && (r.drill.shots || r.drill.onTime || r.drill.over)) showDrillResult(r);
}
let drillAt = 0, groanAt = 0;
function tickDrill(now) {
  const dt = Math.min(0.1, Math.max(0, (now - drillAt) / 1000)), d = training.drill, { videoWidth: vw, videoHeight: vh } = $('cam'); drillAt = now;
  const W = innerWidth, H = innerHeight, side = vw ? Math.min(vw, vh) * Math.max(W / vw, H / vh) : Math.min(W, H);
  const focal = training.pose.focal * side * vision.zoom * training.backdrop.grow, fov = (Math.atan(H / 2 / focal) * 360) / Math.PI, half = Math.atan(W / 2 / focal);
  const events = training.frame(dt, { running: S.phase === 'fight', centering: S.phase === 'countdown', fov, aspect: W / H, video: $('cam') });
  for (const e of events) {
    if (e.type === 'pop') sfx.tick();
    if (e.type === 'spawn') sfx.groan(Math.sin(e.angle - training.pose.yaw));
    if (e.type === 'wave' && S.phase === 'fight') { const text = `ウェーブ${e.wave}`; banner(text, e.wave === 1 ? 'ゾンビが床から出てくる。その場で回って撃つ' : ''); later(() => { if ($('banner').children[0].textContent === text) banner(); }, 1800); }
    if (e.type === 'clear') { banner(`ウェーブ${e.wave} クリア`, `+${e.bonus}点 ・ HP回復`); sfx.loot(); haptic('loot'); }
    if (e.type === 'bite') { sfx.hurt(); haptic(d.hp ? 'hurt' : 'down'); shake([$('cam'), $('view'), $('gun')], d.hp ? 11 : 18, d.hp ? 260 : 480); const el = $('hurt'); el.className = ''; void el.offsetWidth; el.className = 'show'; }
    if (e.type === 'end') { S.phase = 'result'; S.firing = false; setAim(false); banner(d.kind === 'range' ? '終了' : 'やられた', `${Math.round(d.score).toLocaleString('ja-JP')}点`); (d.kind === 'range' ? sfx.win : sfx.lose)(); haptic(d.kind === 'range' ? 'win' : 'lose'); later(leaveDrill, 2200); }
  }
  if (d.kind === 'zombie') {
    if (now > groanAt) { groanAt = now + 1800 + Math.random() * 2200; const z = d.zombies.filter((z) => !z.dead)[0]; if (z && S.phase === 'fight') sfx.groan(Math.sin(z.angle - training.pose.yaw)); }
    const t = d.threats(training.pose.yaw, half); for (const k of ['left', 'right']) { const el = $(`${k}Threat`); el.hidden = t[k] === Infinity; el.classList.toggle('near', t[k] < 2); }
  }
  const text = training.pose.blind && S.phase === 'fight' ? '向きを見失いました。ゆっくり動かしてください' : d.kind !== 'range' ? '' : d.hold ? `命中 ${Math.round(d.accuracy * 100)}%` : d.streak > 2 ? `${d.streak}連続` : '';
  if ($('effects').textContent !== text) $('effects').textContent = text;
  const clock = d.kind === 'range' ? Math.ceil(d.left) : d.wave;
  if (S.hp !== (d.hp ?? MAX_HP) || Number($('myScore').textContent) !== Math.round(d.score) || Number($('foeScore').textContent) !== clock) { S.hp = d.hp ?? MAX_HP; renderHud(); }
}
function drillShot() {
  const hit = training.shoot(S.weapon);
  if (!hit) return;
  const el = $('marker'); el.className = hit.head ? 'head' : ''; void el.offsetWidth; el.classList.add('show');
  if (S.drill === 'zombie') (hit.head ? sfx.head : sfx.hit)();
  haptic(hit.killed && S.drill === 'zombie' ? 'kill' : hit.head ? 'head' : 'hit');
  showDamage({ dmg: S.drill === 'range' ? hit.points : hit.dmg, zone: hit.head ? 'head' : 'body' });
}
// センサーのないパソコンでは、マウスで見回す
let look = null;
$('hud').addEventListener('pointerdown', (e) => { if (S.drill && e.pointerType === 'mouse' && !training.pose.moves && e.target === $('hud')) look = { id: e.pointerId, x: e.clientX, y: e.clientY }; });
$('hud').addEventListener('pointermove', (e) => { if (!look || e.pointerId !== look.id) return; const k = 1.4 / innerHeight / vision.zoom; training.pose.drag((e.clientX - look.x) * k, (e.clientY - look.y) * k); look.x = e.clientX; look.y = e.clientY; });
for (const t of ['pointerup', 'pointercancel']) addEventListener(t, (e) => { if (look?.id === e.pointerId) look = null; });

$('startPerson').onclick = () => guarded($('startPerson'), async (e) => {
  await prepare(true);
  await vision.loadModel($('cpu').checked);
  if (e !== epoch) return;
  S.role = 'solo'; S.mode = 'ffa'; S.myId = 'p0'; S.players = [];
  S.players.push(newPlayer('p0', S.myName, true)); S.players.push(newPlayer('bot', '練習相手', true)); S.score = {}; resetChests();
  keepAwake();
  enterGame(); S.phase = 'fight'; resetRound();
  banner('練習', '映った人が的になります');
  later(() => banner(), 2500);
});

/* ---------- 部屋 ---------- */
function enterLobby() {
  S.phase = 'lobby';
  show('lobby');
  renderInvite();
  loadModel();
  renderLobby();
  keepAwake();
}
const inviteUrl = () => `${location.origin}${location.pathname}${location.search}#room=${S.code}`;
function renderInvite() {
  $('invite').hidden = S.role !== 'host';
  $('roomCode').textContent = S.code;
  const qr = qrcode(0, 'M'); qr.addData(inviteUrl()); qr.make();
  $('qr').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
}
function renderLobby() {
  if (S.phase !== 'lobby' && S.phase !== 'over') return;
  const host = S.role === 'host', many = S.players.length > 2, blocker = startBlocker(S.players, S.mode);
  $('invite').hidden = !host || S.phase === 'over' || S.players.length >= MAX_PLAYERS;
  $('scanNote').hidden = !many;
  $('mode').hidden = $('target').hidden = !host;
  if (S.phase === 'lobby') $('lobbyTitle').textContent = S.players.length < 2 ? '参加を待っています' : `${S.players.length}人が参加中`;
  $('players').replaceChildren(...S.players.map((p) => playerRow(p, host, many)));
  if (S.players.length < 2) { const li = document.createElement('li'); li.className = 'empty'; li.textContent = 'ここに参加者が並びます'; $('players').append(li); }
  renderVoice();
  $('start').disabled = !host || !!blocker;
  $('start').textContent = blocker ?? (host ? (S.phase === 'over' ? 'もう一度対戦する' : '対戦開始') : '部屋を作った人の開始を待っています');
}
function playerRow(p, host, many) {
  const li = document.createElement('li'), acts = document.createElement('div'), add = (tag, text, cls = '', to = li) => { const x = document.createElement(tag); x.textContent = text; x.className = cls; to.append(x); return x; };
  li.className = S.mode === 'team' ? p.team : ''; li.dataset.id = p.id;
  setThumbnail(add('img', ''), p.weapon, p.skin);
  add('b', p.name + (p.id === S.myId ? '(自分)' : ''));
  add('span', WEAPONS[p.weapon].name);
  if (S.phase === 'over') add('span', `${S.score[sideOf(p, S.mode)] ?? 0}本`);
  else if (!p.ready) add('span', '人物検出を読み込み中…', 'wait');
  else add('span', !many ? '準備OK' : p.sigs.length ? '準備OK ・ 服を登録済み' : '準備OK ・ 服は未登録');
  add('span', '', 'voice');
  if (many && p.id !== S.myId) {
    const b = add('button', p.sigs.length ? '服を追加' : '服を登録', '', acts);
    b.disabled = !S.myReady; b.onclick = () => startScan(p.id);
  }
  if (S.mode === 'team') {
    const b = add('button', TEAMS[p.team].slice(0, 1), `team ${p.team}`, acts);
    b.setAttribute('aria-label', `${p.name}は${TEAMS[p.team]}${host ? '。押すと変更' : ''}`);
    b.disabled = !host; b.onclick = () => { p.team = p.team === 'red' ? 'blue' : 'red'; syncRoom(); };
  }
  if (acts.children.length) li.append(acts);
  return li;
}
$('share').onclick = async () => {
  const url = inviteUrl();
  try {
    if (navigator.share) await navigator.share({ title: 'ARサバゲー', text: `部屋コード ${S.code}`, url });
    else { await navigator.clipboard.writeText(url); message('招待リンクをコピーしました。'); }
  } catch (e) { if (e.name !== 'AbortError') message(`このリンクを送ってください: ${url}`); }
};
$('leave').onclick = () => backHome();
for (const r of document.querySelectorAll('[name=mode]')) r.onchange = () => { S.mode = r.value; syncRoom(); };
$('start').onclick = () => { goFullscreen(); startMatch(); };

/* ---------- ボイスチャット ---------- */
const TALK = 'M12 15a3.5 3.5 0 0 0 3.5-3.5v-5a3.5 3.5 0 0 0-7 0v5A3.5 3.5 0 0 0 12 15Zm6.5-3.5a6.5 6.5 0 0 1-13 0M12 18v3.5';
$('mic').innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${TALK}"/><path class="off" d="M4 3l16 18"/></svg>`;
let voiceBusy = false, toldAt = 0;
async function joinVoice() {
  if (voiceBusy || !S.role || S.role === 'solo') return;
  voiceBusy = true; unlockAudio(); renderVoice();
  try {
    if (await voice.start()) { toHost({ t: 'voice', on: true }); toldAt = performance.now(); if (voice.listenOnly) voiceNote('マイクが使えないので、聞くだけで参加しました。話すには、ブラウザの設定でマイクを許可して入り直してください。'); }
  } catch (e) { voiceNote(e.message); }
  voiceBusy = false; tickVoice();
}
function leaveVoice() { voice.stop(); toHost({ t: 'voice', on: false }); renderVoice(); }
const voiceNote = (text) => { if ($('hud').hidden) message(text); else { banner('', text); later(() => { if ($('banner').children[1].textContent === text) banner(); }, 3500); } };
const toggleMic = () => { if (!voice.on) { joinVoice(); return; } if (voice.listenOnly) { voiceNote('マイクが許可されていないので、聞くだけになっています。'); return; } voice.muted = !voice.muted; haptic('tap'); tickVoice(); };
$('mic').onclick = toggleMic; $('voiceMic').onclick = toggleMic;
$('voiceJoin').onclick = () => (voice.on ? leaveVoice() : joinVoice());
let talking = [];
/** 名簿に合わせて音声をつなぎ、話している人を調べる。 */
function tickVoice() {
  if (voice.on && me()) {
    if (!me().voice && performance.now() - toldAt > 2000) { toHost({ t: 'voice', on: true }); toldAt = performance.now(); }
    // チーム戦の間は、作戦が筒抜けにならないよう味方にだけ届ける
    const secret = inMatch() && S.mode === 'team';
    voice.sync(others().filter((p) => p.voice).map((p) => ({ id: p.id, peer: p.voice, heard: !secret || p.team === me().team })));
    const now = voice.speaking(); talking = others().filter((p) => p.voice && now.includes(p.voice)).map((p) => p.id);
  } else talking = [];
  renderVoice();
}
setInterval(tickVoice, 400);
function renderVoice() {
  const live = voice.on && !voice.muted && !voice.listenOnly, set = (el, text) => { if (el.textContent !== text) el.textContent = text; };
  if (!isEditing()) $('mic').hidden = S.role === 'solo'; $('mic').className = voice.on ? (live ? 'on' : 'muted') : '';
  $('mic').setAttribute('aria-label', !voice.on ? 'ボイスチャットに参加' : live ? 'マイクを切る' : 'マイクを入れる');
  set($('talking'), talking.map((id) => player(id)?.name).filter(Boolean).join('、'));
  set($('voiceJoin'), voiceBusy ? '準備中…' : voice.on ? 'ボイスを抜ける' : 'ボイスチャットに参加'); $('voiceJoin').disabled = voiceBusy;
  $('voiceMic').hidden = !voice.on || voice.listenOnly; set($('voiceMic'), live ? 'マイクを切る' : 'マイクを入れる'); $('voiceMic').setAttribute('aria-pressed', live);
  for (const li of $('players').children) {
    const p = player(li.dataset.id), el = li.querySelector('.voice');
    if (!p || !el) continue;
    li.classList.toggle('talk', talking.includes(p.id));
    set(el, !p.voice ? '' : p.id === S.myId ? (live ? 'ボイス参加中' : 'ボイス参加中(マイク切)') : !voice.on ? 'ボイス参加中' : talking.includes(p.id) ? '話しています' : voice.connected(p.voice) ? 'ボイス接続中' : 'ボイスをつないでいます…');
  }
}

/* ---------- 服の登録 ---------- */
let scanSamples = null;
function startScan(id) {
  S.phase = 'scan'; S.scanId = id; scanSamples = null; message();
  setAim(false);
  $('menu').hidden = true; $('scan').hidden = false;
  document.body.classList.add('live'); document.body.classList.add('scanning');
  $('scanName').textContent = `${player(id).name}さんの服を登録`;
  $('scanGo').textContent = 'この服で登録';
  vision.readColors = true; vision.start();
  startLoop();
}
function endScan(text = '') {
  document.body.classList.remove('scanning');
  vision.stop(); S.phase = 'lobby'; S.scanId = null;
  show('lobby'); renderLobby(); message(text);
}
$('scanCancel').onclick = () => endScan();
$('scanGo').onclick = () => { scanSamples = []; $('scanGo').textContent = '登録中…'; $('scanGo').disabled = true; };
let scannedAt = 0;
function tickScan() {
  const p = player(S.scanId);
  if (!p) { endScan('その人は部屋を出ました。'); return; }
  const target = findTarget(vision.fresh(), 0, 1);
  drawBrackets(target?.box, !!target, target ? p.name : '');
  $('scanHint').textContent = target ? '背中側も後から追加すると、より正確になります' : '画面の中央に、1人だけ全身を映してください';
  if (!scanSamples) { $('scanGo').disabled = !target?.box.sig; return; }
  if (!target?.box.sig || vision.result.time === scannedAt) return;
  scannedAt = vision.result.time; scanSamples.push(target.box.sig);
  if (scanSamples.length < 4) return;
  const sig = averageSignature(scanSamples);
  const twin = lookalikes(S.players.map((q) => (q.id === p.id ? { ...q, sigs: [...q.sigs, sig] } : q)).filter((q) => q.sigs.length)).find((pair) => pair.some((q) => q.id === p.id))?.find((q) => q.id !== p.id);
  toHost({ t: 'sig', id: p.id, sig });
  sfx.loot();
  endScan(twin ? `${p.name}さんと${twin.name}さんの見た目がよく似ています。このままでも位置から見分けますが、どちらかが帽子やタオルなどの目印をつけて登録し直すと、さらに正確です。` : '');
}

function backHome() {
  epoch++;
  clearTimers();
  voice.stop(); renderVoice();
  net.close();
  vision.stop(); stopView(); if (!starting) vision.closeCamera();
  S.role = null; S.phase = 'menu';
  if (S.drill) { S.drill = null; training.end(); document.body.classList.remove('drill', 'range', 'hold'); $('leftThreat').hidden = $('rightThreat').hidden = true; $('life').hidden = false; look = null; }
  S.players = []; S.myReady = false; S.scanId = null; waiting.clear();
  document.body.classList.remove('scanning');
  setAim(false); S.firing = false;
  wakeLock?.release?.(); wakeLock = null;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  message();
  show('home'); openHome();
}

/* ---------- 通信 ---------- */
// 部屋主: 参加者の一覧を持ち、変わるたびに全員へ配る
function syncRoom() {
  for (const p of S.players) if (p.id !== S.myId) net.send(p.id, { t: 'room', you: p.id, players: S.players, mode: S.mode });
  renderLobby();
}
function applyRoom(m) {
  if (!Array.isArray(m.players)) return;
  S.mode = m.mode === 'team' ? 'team' : 'ffa';
  S.players = m.players.slice(0, MAX_PLAYERS).map((p) => ({
    id: String(p.id), name: cleanName(p.name), ready: p.ready === true, sensor: p.sensor === true, voice: typeof p.voice === 'string' ? p.voice.slice(0, 80) : '', ...cleanShowcase(p), team: p.team === 'blue' ? 'blue' : 'red', alive: p.alive !== false,
    sigs: (Array.isArray(p.sigs) ? p.sigs : []).slice(0, 4).map(cleanSignature).filter(Boolean),
  }));
}

net.addEventListener('joined', () => { if (S.role === 'guest') toHost({ t: 'hello', name: S.myName, ready: S.myReady, sensor: yaw.alive, ...showcase() }); });
net.addEventListener('left', ({ detail: { id } }) => {
  if (S.role === 'guest') { backHome(); message('部屋との接続が切れました。もう一度「参加する」を押すと入り直せます。'); return; }
  if (S.role !== 'host') return;
  waiting.delete(id);
  const gone = player(id);
  if (!gone) return;
  const text = `${gone.name}さんとの接続が切れました。同じコードで入り直せます。`;
  S.players = S.players.filter((p) => p.id !== id);
  if (inMatch() && S.players.length >= 2) {
    net.broadcast({ t: 'gone', id }); addFeed(`${gone.name} 切断`); locator.leave(id); colorOnly.leave(id);
    if (S.mode === 'team' && new Set(S.players.map((p) => p.team)).size < 2) { abortMatch(text); return; }
    renderHud(); checkAligned(); checkRoundEnd(); return;
  }
  if (inMatch()) { abortMatch(text); return; }
  syncRoom(); if (S.phase !== 'scan') message(text);
});
/** 人数が足りなくなったので、残った全員を部屋に戻す。 */
function abortMatch(text) {
  net.broadcast({ t: 'abort', text }); toLobby(text); syncRoom(); admitWaiting();
}
function toLobby(text) {
  clearTimers(); document.body.classList.remove('scanning'); S.phase = 'lobby'; S.firing = false; S.opening = 0; setAim(false); vision.stop(); stopView();
  show('lobby'); renderLobby(); message(text);
}

/** 対戦が始まる瞬間に入ってきた人。終わってから部屋に加える。 */
const waiting = new Map();
function admitWaiting() {
  const list = [...waiting]; waiting.clear();
  for (const [id, m] of list) if (net.conns.has(id)) hostReceive(id, m);
}
/** 部屋主が受け取るもの。fromは接続から決まるので、なりすましはできない。 */
function hostReceive(from, m) {
  switch (m.t) {
    case 'hello': {
      let p = player(from);
      if (!p) { if (inMatch()) { waiting.set(from, m); return; } p = newPlayer(from, ''); S.players.push(p); message(); }
      p.name = cleanName(m.name); p.ready = m.ready === true; p.sensor = m.sensor === true; Object.assign(p, cleanShowcase(m));
      syncRoom(); break;
    }
    case 'sig': {
      const p = player(m.id), sig = cleanSignature(m.sig);
      if (!p || !sig || inMatch()) return;
      p.sigs = [...p.sigs, sig].slice(-4);
      syncRoom(); break;
    }
    case 'hit': {
      const a = player(from), b = player(m.to);
      if (S.phase !== 'fight' || !a || !b || a === b || !b.alive || sideOf(a, S.mode) === sideOf(b, S.mode)) return;
      deliver(b.id, { t: 'hit', from, weapon: m.weapon, zone: m.zone, size: m.size, boost: m.boost }); break;
    }
    case 'hp': if (player(m.to)) deliver(m.to, { t: 'hp', from, hp: m.hp, dmg: m.dmg, armored: m.armored, zone: m.zone }); break;
    case 'down': recordDown(from, m.by); break;
    case 'voice': {
      const p = player(from), id = m.on === true ? (from === S.myId ? net.peer?.id ?? '' : net.peerOf(from)) : '';
      if (p && p.voice !== id) { p.voice = id; syncRoom(); }
      break;
    }
    case 'aligned': aligned.add(from); checkAligned(); break;
    case 'pose': {
      const pose = { ...m, from };
      for (const p of S.players) if (p.id !== from && p.id !== S.myId) net.send(p.id, pose);
      if (from !== S.myId) hearPose(pose);
      break;
    }
  }
}
const deliver = (id, m) => (id === S.myId ? playerReceive(m) : net.send(id, m));
const announce = (m) => { net.broadcast(m); playerReceive(m); };

/** 参加者全員(部屋主自身も含む)が受け取るもの。 */
function playerReceive(m) {
  // 自分が参加していない対戦の知らせは無視する(始まる瞬間に入室したとき)
  if (!['refused', 'room', 'abort'].includes(m.t) && !(m.t === 'round' ? S.role === 'host' || (S.myId && m.players?.some?.((p) => p.id === S.myId)) : me())) { if (m.t === 'round') message('対戦が始まりました。終わると参加できます。'); return; }
  switch (m.t) {
    case 'refused': backHome(); message(String(m.reason ?? '').slice(0, 60)); break;
    case 'room': S.myId = String(m.you); applyRoom(m); renderLobby(); break;
    case 'round': beginRound(m); break;
    case 'alignedCount': $('alignedCount').textContent = `${Number(m.n) || 0} / ${S.players.length}人`; break;
    case 'go': startCountdown(); break;
    case 'pose': hearPose(m); break;
    case 'hit': takeHit(m); break;
    case 'hp': if (S.phase === 'fight') onFoeHp(m); break;
    case 'kill': onKill(m); break;
    case 'gone': addFeed(`${player(m.id)?.name ?? '?'} 切断`); locator.leave(m.id); colorOnly.leave(m.id); S.players = S.players.filter((p) => p.id !== m.id); renderHud(); break;
    case 'result': showResult(m); break;
    case 'abort': toLobby(String(m.text ?? '').slice(0, 80)); break;
  }
}
net.addEventListener('message', ({ detail: { id, m } }) => (S.role === 'host' ? hostReceive(id, m) : S.role === 'guest' && playerReceive(m)));

/* ---------- 進行(審判は部屋を作った人) ---------- */
let roundEnding = false;
function startMatch() {
  if (S.role !== 'host' || startBlocker(S.players, S.mode)) return;
  S.target = Number(document.querySelector('[name=target]:checked').value);
  S.score = {}; S.round = 0;
  startRound();
}
function startRound() {
  S.round++; roundEnding = false;
  for (const p of S.players) p.alive = true;
  aligned.clear();
  announce({ t: 'round', round: S.round, score: S.score, target: S.target, players: S.players, mode: S.mode });
}
const safeScore = (s) => Object.fromEntries(Object.entries(s ?? {}).map(([k, v]) => [k, Number(v) || 0]));
function beginRound(m) {
  if (S.role === 'guest') applyRoom(m);
  clearTimers(); document.body.classList.remove('scanning');
  S.score = safeScore(m.score); S.target = Number(m.target) || 3; S.round = Number(m.round) || 1;
  clearFeed(); // 消えるのを待つタイマーも止まるので、毎ラウンド消す
  if (S.round === 1) resetChests();
  locator.reset(S.players.map((p) => p.id)); colorOnly.reset(S.players.map((p) => p.id)); meters = 0;
  weights = zoneWeights(S.players);
  // 3人以上で、全員に向きセンサーがあれば、整列して位置の基準を作る
  locating = S.players.length > 2 && S.players.every((p) => p.sensor);
  S.phase = 'lineup';
  enterGame(); resetRound(); banner();
  if (!locating) { startCountdown(); return; }
  $('lineup').hidden = false; $('aligned').disabled = false; $('aligned').textContent = '向きを合わせた'; $('alignedCount').textContent = '';
}
const aligned = new Set();
$('aligned').onclick = () => {
  yawZero = yaw.at(performance.now()); locator.reset(S.players.map((p) => p.id));
  $('aligned').disabled = true; $('aligned').textContent = '全員を待っています';
  toHost({ t: 'aligned' });
};
function checkAligned() {
  if (S.role !== 'host' || S.phase !== 'lineup' || !locating) return;
  const n = S.players.filter((p) => aligned.has(p.id)).length;
  announce({ t: 'alignedCount', n });
  if (n === S.players.length) announce({ t: 'go' });
}
function startCountdown() {
  if (S.phase !== 'lineup') return;
  $('lineup').hidden = true; S.phase = 'countdown';
  const ms = S.players.length > 2 ? COUNTDOWN_MS * 2 : COUNTDOWN_MS, n = ms / 1000, team = S.mode === 'team' ? `あなたは${TEAMS[me().team]}` : `${S.target}本先取`;
  for (let i = 0; i < n; i++) later(() => { banner(String(n - i), `ラウンド${S.round} ・ ${team} ・ 相手から離れて`); sfx.tick(); haptic('tick'); }, i * 1000);
  later(() => { S.phase = 'fight'; banner('GO'); sfx.go(); haptic('go'); later(() => { if (S.hp > 0) banner(); }, 700); }, ms);
}
function recordDown(id, by) {
  const p = player(id);
  if (S.phase !== 'fight' || !p?.alive) return;
  announce({ t: 'kill', id, by: player(by) ? by : null });
  checkRoundEnd();
}
function onKill({ id, by }) {
  const p = player(id);
  if (!p) return;
  p.alive = false;
  addFeed(`${player(by)?.name ?? '?'} ▶ ${p.name}`);
  if (by === S.myId && id !== S.myId) { sfx.head(); haptic('kill'); earn(REWARD.kill); }
  if (id === S.myId && S.players.length > 2) banner('倒された', '勝負がつくまで観戦');
  renderHud();
}
function checkRoundEnd() {
  if (S.role !== 'host' || S.phase !== 'fight' || roundEnding || sidesAlive(S.players, S.mode).length > 1) return;
  roundEnding = true;
  later(() => { // 少し待って、同時に倒れたら相打ちにする
    const [winner = null] = sidesAlive(S.players, S.mode);
    if (winner) S.score[winner] = (S.score[winner] ?? 0) + 1;
    const matchOver = winner !== null && S.score[winner] >= S.target;
    announce({ t: 'result', winner, matchOver, score: S.score });
    if (!matchOver) later(startRound, 3500);
  }, TRADE_WINDOW_MS);
}
const sideName = (side) => (S.mode === 'team' ? TEAMS[side] : player(side)?.name) ?? '?';
function showResult(m) {
  S.score = safeScore(m.score);
  S.phase = 'result'; S.firing = false; cancelOpening(); setAim(false); renderHud();
  const won = m.winner === sideOf(me(), S.mode);
  const sides = [...new Set(S.players.map((p) => sideOf(p, S.mode)))].sort((a, b) => (S.score[b] ?? 0) - (S.score[a] ?? 0));
  const table = sides.slice(0, 4).map((x) => `${sideName(x)} ${S.score[x] ?? 0}`).join(' ・ ');
  if (m.winner === null) banner('相打ち', table);
  else banner(m.matchOver ? (won ? '勝利' : '敗北') : won ? '1本取った' : `${sideName(m.winner)}が1本`, table);
  if (m.winner !== null) { (won ? sfx.win : sfx.lose)(); haptic(won ? 'win' : 'lose'); }
  if (m.matchOver) earn(REWARD.match + (won ? REWARD.win : 0));
  if (m.matchOver) later(() => {
    S.phase = 'over'; vision.stop(); stopView(); show('lobby');
    $('lobbyTitle').textContent = won ? '勝ち!' : `${sideName(m.winner)}の勝ち`;
    renderLobby();
    if (S.role === 'host') admitWaiting();
  }, 4000);
}

/* ---------- 撃ち合い ---------- */
function enterGame() {
  show(null);
  gunView.mount($('gun'));
  gunView.prepare([...S.slots, ...deck()].map((id) => [id, skinOf(id)]));
  vision.readColors = S.players.length > 2;
  if (!S.drill) { startView(); vision.start(); } // 的やゾンビには人物検出を使わない
  startLoop();
}
function resetRound() {
  S.armor = S.opening = S.boostUntil = S.rapidUntil = 0; gunView.closeChest();
  S.hp = S.foeHp = MAX_HP; S.firing = false; S.reloading = 0; S.nextShot = 0; S.burstLeft = 0;
  for (const id of S.slots) S.ammo[id] = WEAPONS[id].mag;
  S.special = null;
  if (WEAPONS[S.weapon].limited) S.weapon = S.baseWeapon;
  setAim(false); gunView.setWeapon(S.weapon, skinOf(S.weapon)); renderHud();
}
function setAim(on) {
  S.aiming = on;
  const w = S.drill === 'range' ? { zoom: 2 } : WEAPONS[S.weapon]; // エイム練習は、どの銃でも同じ条件
  vision.zoom = on ? w.zoom : 1;
  $('cam').style.transform = on ? `scale(${w.zoom})` : ''; training.backdrop.zoom = vision.zoom;
  document.body.classList.toggle('scoped', on && !!w.scope);
  $('aim').classList.toggle('on', on);
}
const pace = () => (performance.now() < S.rapidUntil ? 0.75 : 1);
const canAct = () => S.phase === 'fight' && S.hp > 0;
function reload() {
  const w = WEAPONS[S.weapon];
  if (S.drill === 'range' || w.limited || S.reloading || S.opening || S.ammo[S.weapon] === w.mag || !['fight', 'countdown'].includes(S.phase)) return;
  const ms = w.reload * pace();
  S.reloading = performance.now() + ms;
  if (!w.auto) { S.firing = false; S.burstLeft = 0; }
  setAim(false); sfx.reload(ms); gunView.reload(ms); renderHud();
}
function swapWeapon() {
  if (S.drill === 'range' || S.opening || !['fight', 'countdown'].includes(S.phase)) return;
  const ids = S.special ? [...S.slots, S.special] : S.slots;
  equip(ids[(ids.indexOf(S.weapon) + 1) % ids.length]); haptic('tap');
}
function equip(id) {
  S.weapon = id;
  if (!WEAPONS[id].limited) S.baseWeapon = id;
  S.reloading = 0; S.firing = false; S.burstLeft = 0; S.nextShot = performance.now() + 380;
  setAim(false); gunView.setWeapon(id, skinOf(id)); renderHud();
}
function shoot(now) {
  const w = WEAPONS[S.weapon];
  if (S.drill === 'range') { S.firing = false; S.burstLeft = 0; S.nextShot = now + SHOT_EVERY; sfx.pistol(); gunView.fire(); haptic('pistol'); drillShot(); return; }
  if (w.burst) { S.burstLeft = (S.burstLeft || w.burst) - 1; if (!S.burstLeft) S.firing = false; }
  else if (!w.auto || S.released) S.firing = false;
  if (w.limited && S.ammo[S.weapon] === 0) return; // 消えるのを待っている
  if (S.ammo[S.weapon] === 0) { S.firing = false; S.burstLeft = 0; sfx.empty(); reload(); return; }
  S.nextShot = now + (w.burst && !S.burstLeft ? w.rest : w.interval) * pace();
  S.ammo[S.weapon]--;
  sfx[w.sound](); gunView.fire(); haptic(w.sound); if (!w.auto && !w.burst) shake([$('cam'), $('view')], w.body >= 40 ? 5 : 2, 160);
  $('cross').animate([{ transform: 'scale(1.7)' }, { transform: 'none' }], 130);
  if (S.drill) drillShot();
  const target = S.drill ? null : acquire();
  if (target?.enemy) {
    const hit = { t: 'hit', to: target.id, weapon: S.weapon, zone: target.zone, size: target.size, boost: now < S.boostUntil };
    if (S.role !== 'solo' || S.foeHp > 0) hitMark(target.zone); // 相手の返事を待たずに、当たった手応えを出す
    if (S.role === 'solo') practiceHit(hit); else toHost(hit);
  }
  if (S.ammo[S.weapon] === 0) {
    if (w.limited) { const used = S.weapon; later(() => { if (S.special !== used) return; S.special = null; if (S.weapon === used) equip(S.baseWeapon); else renderHud(); }, 350); }
    else { const emptied = S.weapon; later(() => { if (S.weapon === emptied && !S.ammo[emptied]) reload(); }, 250); }
  }
  renderHud();
}
/* 誰が誰か: 自分の検出結果と、ほかの端末から届く向き・見えている人を合わせて推定する */
const locator = new Locator();
const yaw = watchYaw();
let yawZero = 0, weights = [], locating = false, seenAt = 0, meters = 0, posedAt = 0;
const others = () => S.players.filter((p) => p.id !== S.myId);

function recognize() {
  const r = vision.result;
  if (S.players.length < 3 || r.time === seenAt) return;
  seenAt = r.time;
  const all = others(), dressed = all.every((p) => p.sigs.length);
  const seen = [];
  for (const box of r.boxes) {
    const color = dressed && box.sig ? compare(box.sig, all, weights) : undefined;
    if (color === null) continue; // 参加者の誰にも似ていない
    const s = sight(box, r.zoom);
    seen.push({ box, color, dist: s.dist, offset: s.offset });
  }
  const heading = locating ? wrap((yaw.at(r.time) ?? 0) - yawZero) : null;
  for (const s of seen) s.bearing = (heading ?? 0) + s.offset;
  (locating ? locator : colorOnly).observe(S.myId, seen, heading, r.time);
  for (const s of seen) if (locating || s.color) s.box.who = s.who;
  if (!locating || r.time - posedAt < 180) return;
  posedAt = r.time;
  toHost({ t: 'pose', h: heading, w: meters, s: seen.slice(0, 5).map((s) => [s.bearing, s.dist, s.color ?? null]) });
  meters = 0;
}
// センサーがない部屋では服装だけで見分ける
const colorOnly = new Locator({ geometry: false, mutual: false });

function hearPose({ from, h, w, s }) {
  if (!locating || !Number.isFinite(h) || !Array.isArray(s) || !player(from)) return;
  locator.walked(from, Math.min(Number(w) || 0, 5));
  const ids = S.players.map((p) => p.id);
  const boxes = s.slice(0, 5).filter((b) => Array.isArray(b) && Number.isFinite(b[0]) && b[1] > 0 && b[1] < 100)
    .map(([bearing, dist, c]) => ({ bearing, dist, color: c && ids.every((id) => id === from || Number.isFinite(c[id])) ? c : undefined }));
  locator.observe(from, boxes, h, performance.now());
}

/* 対戦中の映像と、人の位置。検出が届くまでの間に振った分と、相手が動いた分を補う */
const eye = training.pose, backdrop = training.backdrop, tracker = new Tracker();
let tracked = null, trackedBySensor = false, viewAt = 0;
function startView() {
  eye.start(); tracker.reset(); tracked = null; vision.clock = () => eye.shown; vision.source = () => backdrop.image;
  eye.onFrame = (video, now) => { if (backdrop.wanted && eye.leads) return backdrop.draw(video, now); backdrop.hide(); return video; };
}
function stopView() { if (S.drill) return; eye.stop(); eye.onFrame = null; backdrop.hide(); vision.grow = 1; }
function tickView(now) {
  const dt = Math.min(0.1, Math.max(0, (now - viewAt) / 1000)), video = $('cam'); viewAt = now;
  if (video.videoWidth) eye.follow(video);
  vision.grow = backdrop.grow; backdrop.steer(eye, video, dt); backdrop.place();
}
/** いま画面に出ている映像の上での、人の枠。 */
function people() {
  const r = vision.result;
  if (eye.sensed !== trackedBySensor) { trackedBySensor = eye.sensed; tracker.reset(); tracked = null; }
  if (r !== tracked && Number.isFinite(r.shown)) { tracked = r; tracker.see(r.boxes, eye.shotAt(r.shown), eye.focal * r.zoom, r.shown); }
  return vision.fresh().length ? tracker.now(eye.view, eye.focal * vision.zoom, eye.shown) : [];
}

/** 照準の先にいる人と、それが誰か。2人のときは必ず相手、3人以上は位置と服装から決める。 */
function acquire() {
  const target = findTarget(people(), WEAPONS[S.weapon].tolerance, vision.zoom);
  if (!target) { S.aimedId = null; return null; }
  const rivals = others();
  S.aimedId = rivals.length === 1 ? rivals[0].id : target.box.who ?? null;
  const p = player(S.aimedId);
  target.id = p?.id;
  target.enemy = !!p?.alive && sideOf(p, S.mode) !== sideOf(me(), S.mode);
  target.label = !p ? '判別中' : !p.alive ? `${p.name} 退場` : !target.enemy ? `${p.name} 味方` : target.zone === 'head' ? `${p.name} HEAD` : p.name;
  return target;
}
function practiceHit(m) {
  if (S.foeHp <= 0) return;
  const dmg = damageFor(m.weapon, m.zone, m.size, m.boost), hp = Math.max(0, S.foeHp - dmg);
  onFoeHp({ hp, zone: m.zone, dmg });
  if (hp === 0) { S.score.p0 = (S.score.p0 ?? 0) + 1; earn(REWARD.practiceKill); haptic('kill'); banner('撃破'); renderHud(); later(() => { S.foeHp = MAX_HP; banner(); }, 1200); }
}
function hitMark(zone) {
  const head = zone === 'head', el = $('marker'); el.className = head ? 'head' : ''; void el.offsetWidth; el.classList.add('show');
  (head ? sfx.head : sfx.hit)(); haptic(head ? 'head' : 'hit');
}
function onFoeHp(m) {
  S.foeHp = Math.min(MAX_HP, Math.max(0, Number(m.hp) || 0));
  showDamage(m);
}
/** 与えたダメージを照準のそばに浮かべる。 */
function showDamage(m) {
  const dmg = Math.round(Number(m.dmg));
  if (!(dmg > 0)) return;
  const b = document.createElement('b');
  b.textContent = dmg; b.className = m.armored ? 'armor' : m.zone === 'head' ? 'head' : '';
  b.style.left = `${26 + Math.random() * 34}px`; b.style.top = `${-34 + Math.random() * 26}px`; // 連射でも重ならないよう散らす
  setTimeout(() => b.remove(), 800);
  $('damage').append(b);
}
function takeHit(m) {
  if (!canAct()) return;
  const dmg = damageFor(m.weapon, m.zone, m.size, m.boost === true);
  if (!dmg) return;
  const armored = S.armor > 0;
  ({ hp: S.hp, armor: S.armor } = applyDamage(S.hp, S.armor, dmg));
  toHost({ t: 'hp', to: m.from, hp: S.hp, dmg, armored, zone: m.zone === 'head' ? 'head' : 'body' });
  sfx.hurt(); haptic(S.hp ? 'hurt' : 'down'); shake([$('cam'), $('view'), $('gun')], S.hp ? 9 : 18, S.hp ? 240 : 480);
  const el = $('hurt'); el.className = ''; void el.offsetWidth; el.className = 'show';
  renderHud();
  if (S.hp === 0) {
    if (S.opening) { cancelOpening(); banner(); }
    S.firing = false; setAim(false);
    toHost({ t: 'down', by: m.from });
  }
}

/* ---------- 宝箱 ---------- */
const moving = () => ['countdown', 'fight'].includes(S.phase);
const motion = watchSteps(() => { if (!moving() || S.drill) return; locator.walked(S.myId, STEP_METERS); meters += STEP_METERS; addProgress(STEP_METERS / CHEST_METERS); });
let chestTick = 0, sensorShown = false;

function resetChests() { S.chests = 0; S.progress = 0; chestTick = performance.now(); renderChest(); }
function addProgress(p) {
  if (S.chests >= CHEST_MAX) return;
  S.progress += p;
  if (S.progress >= 1 - 1e-9) {
    S.progress = S.chests + 1 >= CHEST_MAX ? 0 : Math.max(0, S.progress - 1);
    S.chests++; earn(REWARD.chest); sfx.chest(); haptic('chest');
  }
  renderChest();
}
function openChest() {
  if (S.drill) { training.pose.recenter(); haptic('tap'); return; } // 練習では、的の向きを合わせ直すボタンになる
  if (!canAct() || !S.chests || S.opening) return;
  S.chests--; S.opening = performance.now() + CHEST_OPEN_MS;
  S.firing = false; S.burstLeft = 0; S.reloading = 0; setAim(false);
  sfx.open(); haptic('open'); gunView.openChest(CHEST_OPEN_MS); renderChest(); renderHud();
}
/** 開ける途中で倒れたり勝負がついたりしたら、宝箱は手元に戻る。 */
function cancelOpening() {
  if (S.opening) { S.opening = 0; S.chests++; renderChest(); }
  gunView.closeChest();
}
function applyLoot(id) {
  if (id.startsWith('weapon:')) {
    const w = id.slice(7);
    S.special = w; S.ammo[w] = WEAPONS[w].mag; equip(w);
    announceLoot(WEAPONS[w].name, `限定武器 ・ 弾${WEAPONS[w].mag}発を撃ち切ると消える`);
    return;
  }
  const until = performance.now() + EFFECT_MS, all = id === 'legend';
  if (all) S.hp = MAX_HP; else if (id === 'medkit') S.hp = Math.min(MAX_HP, S.hp + 40);
  if (all || id === 'armor') S.armor = 50;
  if (all || id === 'boost') S.boostUntil = until;
  if (id === 'rapid') S.rapidUntil = until;
  announceLoot(LOOT[id].name, LOOT[id].note);
  renderHud();
}
function announceLoot(name, note) {
  sfx.loot(); haptic('loot'); banner(name, note);
  later(() => { if (S.phase === 'fight' && $('banner').children[0].textContent === name) banner(); }, 1800);
}
function tickChest(now) {
  const dt = now - chestTick; chestTick = now;
  if (!motion.alive && moving()) addProgress(Math.min(dt, 1000) / CHEST_FALLBACK_MS);
  if (motion.alive !== sensorShown) { sensorShown = motion.alive; renderChest(); }
  if (S.opening && now >= S.opening) { S.opening = 0; if (canAct()) applyLoot(drawLoot(Math.random, S, deck())); }
  const left = (t) => Math.ceil((t - now) / 1000);
  const text = [now < S.boostUntil && `強化弾 ${left(S.boostUntil)}秒`, now < S.rapidUntil && `速射 ${left(S.rapidUntil)}秒`].filter(Boolean).join('  ');
  if ($('effects').textContent !== text) $('effects').textContent = text;
}
function renderChest() {
  const el = $('chest'), rest = 1 - S.progress;
  if (S.drill) { el.classList.remove('has'); el.children[0].textContent = '正面を合わせる'; el.children[1].textContent = '向きがずれたら押す'; el.children[2].style.width = '0'; return; }
  el.classList.toggle('has', S.chests > 0);
  el.children[0].textContent = S.chests ? `宝箱を開ける ×${S.chests}` : '宝箱';
  el.children[1].textContent = S.chests >= CHEST_MAX ? 'これ以上持てない' : motion.alive ? `次まで約${Math.ceil(rest * CHEST_METERS)}m歩く` : `次まで${Math.ceil(rest * CHEST_FALLBACK_MS / 1000)}秒`;
  el.children[2].style.width = `${Math.round(S.progress * 100)}%`;
}

/* ---------- 表示 ---------- */
function banner(big = '', small = '') { $('banner').children[0].textContent = big; $('banner').children[1].textContent = small; }
function renderHud() {
  const w = WEAPONS[S.weapon];
  $('life').querySelector('i').style.height = `${S.hp}%`;
  $('life').lastElementChild.textContent = S.hp;
  $('life').classList.toggle('low', S.hp <= 35);
  $('armor').hidden = S.armor === 0;
  $('armor').firstElementChild.style.height = `${S.armor * 2}%`;
  const ids = S.special ? [...S.slots, S.special] : S.slots, next = ids[(ids.indexOf(S.weapon) + 1) % ids.length];
  const face = `${next}|${skinOf(next)}`; // 見た目を変えたら絵も変える
  if ($('swap').dataset.face !== face) { $('swap').dataset.face = face; $('swapName').textContent = WEAPONS[next].name; setThumbnail($('swapImg'), next, skinOf(next)); }
  $('ammo').children[0].textContent = w.name;
  $('ammo').children[1].textContent = S.reloading ? '…' : S.ammo[S.weapon];
  $('ammo').lastElementChild.textContent = w.mag;
  $('ammo').classList.toggle('empty', !S.reloading && S.ammo[S.weapon] <= w.mag * 0.2);
  if (S.drill) {
    const d = training.drill, range = d.kind === 'range';
    $('myName').textContent = 'スコア'; $('myScore').textContent = Math.round(d.score); $('foeScore').textContent = range ? Math.ceil(d.left) : d.wave; $('foeName').textContent = range ? '残り秒' : 'ウェーブ';
    return;
  }
  const mySide = sideOf(me(), S.mode), foes = S.players.filter((p) => sideOf(p, S.mode) !== mySide);
  $('myScore').textContent = S.score[mySide] ?? 0;
  if (S.mode === 'team') {
    const foeSide = mySide === 'red' ? 'blue' : 'red', up = (side) => S.players.filter((p) => p.team === side && p.alive).length;
    $('myName').textContent = `${TEAMS[mySide]} 残${up(mySide)}`; $('foeName').textContent = `残${up(foeSide)} ${TEAMS[foeSide]}`;
    $('foeScore').textContent = S.score[foeSide] ?? 0;
  } else if (foes.length === 1) {
    $('myName').textContent = S.myName; $('foeName').textContent = foes[0].name;
    $('foeScore').textContent = S.score[foes[0].id] ?? 0;
  } else {
    $('myName').textContent = S.myName; $('foeName').textContent = '残りの敵';
    $('foeScore').textContent = foes.filter((p) => p.alive).length;
  }
}
let feed = [];
function addFeed(text) { feed = [...feed, text].slice(-4); $('feed').textContent = feed.join('\n'); later(() => { feed = feed.filter((x) => x !== text); $('feed').textContent = feed.join('\n'); }, 6000); }
function clearFeed() { feed = []; $('feed').textContent = ''; }

function drawBrackets(box, lock, label) {
  const el = $('brackets');
  el.hidden = !box;
  if (!box) return;
  const r = vision.toScreen(box, innerWidth, innerHeight);
  Object.assign(el.style, { transform: `translate(${r.x}px,${r.y}px)`, width: `${r.w}px`, height: `${r.h}px` });
  el.classList.toggle('lock', lock);
  $('lockLabel').textContent = label;
}
let looping = false;
function startLoop() { if (!looping) { looping = true; requestAnimationFrame(loop); } }
function loop() {
  if (S.phase !== 'scan' && $('hud').hidden) { looping = false; return; }
  requestAnimationFrame(loop); // 先に予約する。途中で失敗しても画面が固まらない
  if (S.phase === 'scan') { tickScan(); return; }
  const now = performance.now();
  if (S.reloading && now >= S.reloading) { S.reloading = 0; S.ammo[S.weapon] = WEAPONS[S.weapon].mag; haptic('reload'); renderHud(); }
  if (S.drill) tickDrill(now); else tickChest(now);
  if (!S.role) return; // 練習が終わって画面を離れた
  // 撃てない間に押した単発は、少しだけ待って撃つ。あとから勝手に撃たない
  if (S.firing && !S.burstLeft && (S.released || !WEAPONS[S.weapon].auto) && now - S.pressedAt > 250) S.firing = false;
  if (S.firing && canAct() && !S.reloading && !S.opening && now >= S.nextShot) shoot(now);

  if (S.drill) {
    $('cross').classList.toggle('lock', S.phase === 'fight' && training.aimed(S.weapon));
    const leading = training.pose.leads && training.backdrop.wanted; // 先回り中は、画面の更新ごとに向きが変わる
    gunView.render(S.aiming, S.firing && canAct() && S.ammo[S.weapon] > 0, leading || training.pose.fresh); training.backdrop.place(); training.pose.fresh = false;
    return;
  }
  tickView(now);
  recognize();
  const target = acquire();
  $('cross').classList.toggle('lock', !!target?.enemy);
  const shown = target?.box ?? people().reduce((a, b) => (!a || b.score > a.score ? b : a), null);
  drawBrackets(shown, !!target?.enemy, target?.label ?? '');
  gunView.render(S.aiming, S.firing && canAct() && S.ammo[S.weapon] > 0);
}

/* ---------- 操作 ---------- */
function hold(el, down, up) {
  el.addEventListener('pointerdown', (e) => { e.preventDefault(); try { el.setPointerCapture(e.pointerId); } catch { /* 合成イベント */ } down(); });
  for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(t, () => up?.());
}
hold($('fire'), () => { if (canAct()) { S.firing = true; S.released = false; S.pressedAt = performance.now(); const spin = WEAPONS[S.weapon].spin; if (spin) S.nextShot = Math.max(S.nextShot, performance.now() + spin); $('fire').classList.add('on'); } }, () => { S.released = true; if (WEAPONS[S.weapon].spin) S.firing = false; $('fire').classList.remove('on'); });
hold($('aim'), () => { if (!S.reloading && !S.opening && ['fight', 'countdown'].includes(S.phase)) setAim(!S.aiming); });
hold($('reload'), reload);
hold($('swap'), swapWeapon);
hold($('chest'), openChest);
$('quit').onclick = () => { if (S.drill) leaveDrill(); else if (S.role === 'solo' || confirm(S.role === 'host' ? '部屋を閉じると全員の対戦が終わります。閉じますか?' : '対戦をやめて部屋を出ますか?')) backHome(); };
for (const t of ['touchmove', 'gesturestart', 'dblclick', 'contextmenu']) document.addEventListener(t, (e) => { if (document.body.classList.contains('live')) e.preventDefault(); }, { passive: false });
addEventListener('resize', () => { if (!$('hud').hidden) gunView?.resize(); });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { S.firing = false; S.burstLeft = 0; return; }
  if (!S.role) return;
  voice.revive().catch(() => {});
  unlockAudio(); keepAwake(); // 電話などから戻ると、音もカメラも止まっていることがある
  vision.openCamera(prefs.camera).then(() => $('cam').play()).catch((e) => { if (!$('lobby').hidden) message(e.message); });
});
openHome();
setupInstall();
if (params.has('debug')) window.__game = { S, vision, net, locator, voice, training };
