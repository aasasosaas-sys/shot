import { LOOT, CHEST_METERS, CHEST_FALLBACK_MS, CHEST_OPEN_MS, CHEST_MAX, EFFECT_MS, drawLoot, applyDamage, WEAPONS, MAX_HP, COUNTDOWN_MS, TRADE_WINDOW_MS, findTarget, headshot, inBlast, addRecoil, easeRecoil, codeFromQr, damageFor, sideOf, sidesAlive, startBlocker, MAX_PLAYERS, MAX_CAMS, TEAMS, makeCode, normalizeCode, cleanName } from './rules.js';
import { Vision } from './vision.js';
import { setThumbnail } from './thumbs.js';
import { Net } from './net.js';
import { setupInstall } from './install.js';
import { sfx, unlockAudio } from './audio.js';
import { Voice } from './voice.js';
import { haptic, shake } from './haptics.js';
import { prefs } from './prefs.js';
import { Tracker } from './track.js';
import { Follower, SIZE, gray } from './follow.js';
import { FaceReader, FaceMemory, facePlace, whose, blend, pickFaces, cleanFaces } from './face.js';
import { applyLayout, startEditing, stopEditing, isEditing } from './settings.js';
import { needsPermit, motionAlive, askPermit, openPermit, closePermit } from './permit.js';
import { STEP_METERS, watchSteps, watchYaw } from './steps.js';
import { compare, zoneWeights, lookalikes, averageSignature, cleanSignature } from './identity.js';
import { Locator, sight, wrap } from './locate.js';
import { REWARD, SKINS } from './collection.js';
import { Eyes } from './eyes.js';
import { Crowd } from './crowd.js';
import { SURE, plausible, strangers } from './judge.js';
import { detectGap, CAMERA_FPS, IDLE_FPS, REST_AFTER } from './power.js';
import { Watch, colorOf } from './watch.js';
import { drawMap, drawHorde } from './radar.js';
import { scanQr } from './scan.js';
import * as hype from './hype.js';
import { XP } from './progress.js';
import { loadGun, deck, items, loadout, skinOf, earn, openHome, openArmory, closeStage } from './armory.js';
import { SHOT_EVERY } from './drill.js';
import { Party, GAMES } from './party.js';
import { MINI_REWARD, cleanGame } from './duel.js';
import { Training, renderTraining, showResult as showDrillResult } from './training.js';
import qrcode from '../vendor/qrcode.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const store = { get: (k) => { try { return localStorage.getItem(`arsabage.${k}`); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(`arsabage.${k}`, v); } catch { /* プライベートモード */ } } };

const vision = new Vision($('cam'));
const net = new Net();
const voice = new Voice(net);
const training = new Training();
const eyes = new Eyes(() => (S.locating && ['countdown', 'fight', 'result'].includes(S.phase) ? S.players.map((p) => ({ id: p.id, ...locator.spot(p.id) })) : [])); // 部屋主だけが使う、監視カメラの報告のまとめ役
let gunView = null;
let wakeLock = null;
let timers = [];
let epoch = 0; // 部屋を出たあとに古い非同期処理が続きを実行しないための番号

const S = {
  role: null, phase: 'menu', code: null, // phase: menu | lobby | scan | lineup | countdown | fight | result | over
  myId: 'p0', myReady: false, myName: '',
  players: [], game: 'battle', far: false, mode: 'ffa', oneHead: true, score: {}, target: 3, round: 0, // 部屋主が正しい値を持ち、全員に配る
  hp: MAX_HP, foeHp: MAX_HP, aimedId: null, scanId: null,
  weapon: 'rifle', baseWeapon: 'rifle', slots: ['rifle', 'pistol'], burstLeft: 0, pressedAt: 0, released: true, special: null, ammo: {}, firing: false, aiming: false, nextShot: 0, reloading: 0,
  cams: [], eyes: [], locating: false, // cams: 部屋にいる監視カメラ役、eyes: 位置の計算に加わるカメラ
  kick: { x: 0, y: 0 }, steadyUntil: 0, vampUntil: 0, radarUntil: 0, regen: 0, regenAt: 0, combo: 0, tally: {},
  armor: 0, chests: 0, progress: 0, opening: 0, boostUntil: 0, rapidUntil: 0, // progress: 次の宝箱までの割合(0〜1)
};
const player = (id) => S.players.find((p) => p.id === id);
const me = () => player(S.myId);
const inMatch = () => ['lineup', 'countdown', 'fight', 'result'].includes(S.phase);
const newPlayer = (id, name, ready = false) => {
  const count = (team) => S.players.filter((p) => p.team === team).length;
  return { id, name, ready, team: count('red') > count('blue') ? 'blue' : 'red', sigs: [], faces: [], sensor: false, voice: '', alive: true, weapon: 'rifle', skin: 'standard' };
};
/** 部屋で見せる自分の武器。 */
const showcase = () => ({ weapon: loadout()[0], skin: skinOf(loadout()[0]) });
const cleanShowcase = (m) => ({ weapon: typeof m.weapon === 'string' && Object.hasOwn(WEAPONS, m.weapon) ? m.weapon : 'rifle', skin: typeof m.skin === 'string' && Object.hasOwn(SKINS, m.skin) ? m.skin : 'standard' });
/** 部屋主あてに送る。自分が部屋主ならその場で処理する。 */
const toHost = (m) => (S.role === 'host' ? hostReceive(S.myId, m) : net.send('p0', m));
const later = (fn, ms) => { const e = epoch; timers.push(setTimeout(() => { if (e === epoch) fn(); }, ms)); };
const watch = new Watch(S, vision, (m) => net.send('p0', m));
const clearTimers = () => { timers.forEach(clearTimeout); timers = []; };

/* ---------- 電池 ---------- */
vision.gap = () => detectGap({ role: S.role, phase: S.phase, alive: S.hp > 0, acting: S.firing || S.aiming, seen: vision.result.boxes.length > 0 && performance.now() - vision.result.time < 1500, latency: vision.latency }, prefs.power);
let restTimer = 0;
/** 待ち時間が続いたら、カメラを休ませる。 */
function restCamera() {
  clearTimeout(restTimer); const idle = () => ['host', 'guest'].includes(S.role) && ['lobby', 'over'].includes(S.phase) && !faceStop && !starting;
  restTimer = setTimeout(() => { if (idle()) vision.rest(IDLE_FPS, idle); }, REST_AFTER);
}
/** 対戦や登録の前に、カメラを元に戻す。 */
function wakeCamera() {
  clearTimeout(restTimer); const fps = vision.fps = CAMERA_FPS[prefs.power];
  return vision.openCamera(prefs.camera).then(() => { if (!S.role && !starting && !stopQr) vision.closeCamera(); else vision.setRate(fps); }, (e) => { message(e.message); if (inMatch()) banner('カメラが開けません', e.message); });
}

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
  $('home').hidden = id !== 'home'; if (id === 'home') hype.renderRank();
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
async function prepare(full = false, gunToo = true) {
  if (needsPermit()) { const from = $('menu').dataset.view; await askPermit(show); show(from); }
  if (full) goFullscreen(); // 許可画面を読み終えてから
  unlockAudio();
  message();
  S.myName = cleanName($('name').value);
  store.set('name', $('name').value.trim());
  await vision.setWide(!gunToo); vision.fps = gunToo ? CAMERA_FPS[prefs.power] : 15; // 置いておくカメラ役は、コマ数がいらない
  if (!gunToo) { await vision.openCamera(prefs.camera); return; }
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
let modelFor = -1; // どの部屋のために読み込みを始めたか
function loadModel() {
  const e = epoch; if (modelFor === e) return; modelFor = e;
  vision.loadModel($('cpu').checked, prefs.detect === 'far').then(() => {
    if (e !== epoch) return;
    S.myReady = true; if (S.role === 'cam') vision.start();
    toHost({ t: 'hello', cam: S.role === 'cam', name: S.myName, ready: true, sensor: yaw.alive, ...showcase() });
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
  eyes.clear(); S.cams = [];
  S.oneHead = document.querySelector('[name=head]:checked').value === 'one'; S.game = cleanGame(document.querySelector('[name=game]:checked').value); S.far = document.querySelector('[name=far]:checked').value === 'far'; pickMode();
  await net.host(S.code, (n, cam) => (inMatch() ? 'いまは対戦中です。終わってからもう一度参加してください。' : cam && eyes.full ? `監視カメラは${MAX_CAMS}台までです。` : !cam && S.players.length >= MAX_PLAYERS ? `この部屋は満員です(最大${MAX_PLAYERS}人)。` : n + 1 >= MAX_PLAYERS + MAX_CAMS ? 'この部屋には、これ以上つなげません。' : null));
  if (e !== epoch) return;
  enterLobby();
});
$('joinForm').onsubmit = (ev) => { ev.preventDefault(); join(false); };
$('joinCam').onclick = () => join(true);
/** 部屋に入る。cam: 撃つ人ではなく、監視カメラ役として入る。 */
function join(cam) {
  const code = normalizeCode($('code').value);
  if (!code) { message('部屋コードは6文字です。相手の画面のコードを確認してください。'); return; }
  $('code').blur();
  guarded(cam ? $('joinCam') : $('joinGo'), async (e) => {
    await prepare(cam, !cam);
    if (e !== epoch) return;
    S.role = cam ? 'cam' : 'guest'; S.code = code; S.players = []; S.myId = null; // 番号は部屋主が決める
    await net.join(code, cam);
    if (e !== epoch) return;
    if (!cam) { enterLobby(); return; }
    S.phase = 'lobby'; S.score = {}; S.eyes = []; show(null); $('hud').hidden = true; watch.start(); loadModel(); keepAwake();
  });
}
/* 招待QRをアプリの中で読む */
let stopQr = null;
function closeQr(text = '') { stopQr?.(); stopQr = null; $('qrScan').hidden = true; document.body.classList.remove('live'); $('menu').hidden = false; if (!S.role) vision.closeCamera(); message(text); }
$('scanQr').onclick = async () => {
  if (starting || stopQr) return;
  starting++; $('scanQr').disabled = true; message();
  try {
    await vision.openCamera(prefs.camera);
    if ($('home').hidden) { vision.closeCamera(); return; } // 待つ間に別の画面へ移った
    $('menu').hidden = true; $('qrScan').hidden = false; $('qrHint').textContent = ''; document.body.classList.add('live');
    stopQr = scanQr($('cam'), (text) => {
      const code = codeFromQr(text);
      if (!code) { $('qrHint').textContent = 'このゲームの招待コードではありません'; return false; }
      $('code').value = code; $('home').classList.add('invited'); sfx.loot(); haptic('loot'); closeQr(`部屋 ${code} を読み取りました。参加のしかたを選んでください。`); $('joinForm').scrollIntoView({ block: 'center' }); return true;
    });
  } catch (e) { message(e.message); } finally { starting--; $('scanQr').disabled = false; }
};
$('qrCancel').onclick = () => closeQr();
$('watchLeave').onclick = () => backHome();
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
  keepAwake(); S.phase = 'countdown';
  training.begin(kind); hype.resetStats(); dressDrill(kind);
  enterGame(); resetRound(); renderChest(); $('effects').textContent = '';
  for (let i = 0; i < 3; i++) later(() => { banner(String(3 - i), training.pose.camera ? 'スマホを動かして狙う。カメラの映像で向きを読み取ります' : training.pose.moves ? (training.drill.hold ? 'スマホを動かして、照準を球に合わせ続ける' : 'スマホを動かして狙う。正面を向いて構えて') : 'マウスで引っぱって見回す'); sfx.tick(); haptic('tick'); }, i * 1000);
  later(() => { S.phase = 'fight'; training.go(); banner('GO'); sfx.go(); haptic('go'); later(() => { if ($('banner').children[0].textContent === 'GO') banner(); }, 700); }, 3000);
});
/** 遊びに合わせて、使わないボタンを隠す。 */
function dressDrill(kind) {
  $('life').hidden = kind !== 'zombie'; const c = document.body.classList;
  c.add('drill'); c.toggle('range', kind !== 'zombie'); c.toggle('duel', kind === 'duel'); c.toggle('versus', kind === 'range' && S.role !== 'solo'); c.toggle('hold', !!training.drill.hold);
}
/** 練習やミニゲームの画面を片付ける。 */
function endDrill() {
  if (!S.drill) return;
  if (S.drill === 'duel') S.weapon = S.baseWeapon;
  S.drill = null; training.end(); document.body.classList.remove('drill', 'range', 'hold', 'duel', 'versus'); $('leftThreat').hidden = $('rightThreat').hidden = $('radar').hidden = true; $('life').hidden = false; $('effects').textContent = ''; look = null;
}
$('startRange').onclick = () => startDrill('range', $('startRange'));
$('startZombie').onclick = () => startDrill('zombie', $('startZombie'));
/** 練習を終えて、成績とコインを見せる。 */
function leaveDrill() {
  const r = training.settle(), byCamera = training.pose.camera;
  if (r?.coins) { earn(r.coins); hype.gain(r.coins * 2); }
  if (r?.drill.over) hype.mission('drill');
  backHome();
  toDrill();
  if (byCamera) showGyroHelp();
  if (r && (r.drill.shots || r.drill.onTime || r.drill.over)) showDrillResult(r);
}
let drillAt = 0, groanAt = 0, drillFocal = 1;
function tickDrill(now) {
  const dt = Math.min(0.1, Math.max(0, (now - drillAt) / 1000)), d = training.drill, { videoWidth: vw, videoHeight: vh } = $('cam'); drillAt = now;
  const W = innerWidth, H = innerHeight, side = vw ? Math.min(vw, vh) * Math.max(W / vw, H / vh) : Math.min(W, H);
  const focal = drillFocal = training.pose.focal * side * vision.zoom * training.backdrop.grow, fov = (Math.atan(H / 2 / focal) * 360) / Math.PI, half = Math.atan(W / 2 / focal);
  const events = training.frame(dt, { running: S.phase === 'fight', centering: S.phase === 'countdown', fov, aspect: W / H, video: $('cam') });
  if (S.role !== 'solo') party.tick(now, events); // 全滅の知らせも配れるよう、自分の画面に出すより先に
  drillEvents(events);
  if (!S.drill) return;
  if (d.kind === 'zombie') {
    if (now > groanAt) { groanAt = now + 1800 + Math.random() * 2200; const z = d.zombies.filter((z) => !z.dead)[0]; if (z && S.phase === 'fight') sfx.groan(panOf(z)); }
    const t = d.threats(training.pose.yaw, half); for (const k of ['left', 'right']) { const el = $(`${k}Threat`); el.hidden = t[k] === Infinity; el.classList.toggle('near', t[k] < 2); }
    $('radar').hidden = false; $('radar').classList.remove('wide'); if (now - mapAt > 60) { mapAt = now; drawHorde($('radar'), d, training.pose.yaw); }
  }
  const text = drillStatus(d), room = S.role !== 'solo', rival = room && d.kind === 'range' ? party.rival : null;
  if ($('effects').textContent !== text) $('effects').textContent = text;
  const clock = rival ? rival.score : d.kind === 'range' ? Math.ceil(d.left) : d.kind === 'duel' ? Number($('foeScore').textContent) : d.wave, points = d.kind === 'duel' ? S.score[S.myId] ?? 0 : Math.round(d.score);
  if (S.hp !== (d.hp ?? MAX_HP) || Number($('myScore').textContent) !== points || Number($('foeScore').textContent) !== clock) { S.hp = d.hp ?? MAX_HP; if (!S.hp) { S.firing = false; setAim(false); } renderHud(); }
}
/** ゾンビの声が聞こえてくる左右。 */
const panOf = (z) => { const m = training.drill.me ?? { x: 0, z: 0 }; return Math.sin(Math.atan2(z.x - m.x, m.z - z.z) - training.pose.yaw); };
function drillStatus(d) {
  if (S.phase !== 'fight') return '';
  if (training.pose.blind) return '向きを見失いました。ゆっくり動かしてください';
  if (d.kind === 'duel') return party.status;
  if (d.kind === 'zombie' && d.mirror && performance.now() - party.heardAt > 2500) return '部屋を作った人からの通信を待っています';
  if (d.kind === 'zombie') return !d.hp ? '仲間がこのウェーブを倒しきると復活' : !motion.alive ? '' : d.me.wind < 0.7 ? '息切れ。止まると、また走れる' : `歩いて離れられる距離 あと${Math.ceil(d.me.wind)}m`;
  const run = d.hold ? `命中 ${Math.round(d.accuracy * 100)}%` : d.streak > 2 ? `${d.streak}連続` : '';
  return S.role === 'solo' ? run : `残り${Math.ceil(d.left)}秒${run ? ` ・ ${run}` : ''}`;
}
/** ルールの側で起きたことを、音と振動と文字にする。部屋では、部屋主から届いた分もここを通る。 */
function drillEvents(events) {
  const d = training.drill, solo = S.role === 'solo';
  for (const e of events) {
    if (e.type === 'pop') sfx.tick();
    if (e.type === 'spawn') sfx.groan(panOf(e));
    if (['set', 'unset', 'signal', 'drew'].includes(e.type)) party.duelEvent(e.type);
    if (e.type === 'bite' && e.to !== d.self) { if (e.hp === 0) { addFeed(`${player(e.to)?.name ?? '?'} が倒れた`); } continue; }
    if (e.type === 'wave' && S.phase === 'fight') { const text = `ウェーブ${e.wave}`; banner(text, e.wave === 1 ? motion.alive ? 'ゾンビが床から出てくる。近づかれたら歩いて離れる' : 'ゾンビが床から出てくる。その場で回って撃つ' : ''); later(() => { if ($('banner').children[0].textContent === text) banner(); }, 1800); }
    if (e.type === 'clear') { banner(`ウェーブ${e.wave} クリア`, `+${e.bonus}点 ・ HP回復${e.back?.length && !solo ? ' ・ 倒れた人が復活' : ''}`); sfx.loot(); haptic('loot'); }
    if (e.type === 'bite') { sfx.hurt(); haptic(e.hp ? 'hurt' : 'down'); shake([$('cam'), $('view'), $('gun')], e.hp ? 11 : 18, e.hp ? 260 : 480); const el = $('hurt'); el.className = ''; void el.offsetWidth; el.className = 'show'; }
    if (e.type === 'bite' && !e.hp) { hype.onDeath(); if (!solo && d.standing.length) banner('倒された', '仲間がこのウェーブを倒しきると復活'); }
    if (e.type === 'end' && !solo) { partyEnd(d); continue; }
    if (e.type === 'end') { S.phase = 'result'; S.firing = false; setAim(false); banner(d.kind === 'range' ? '終了' : 'やられた', `${Math.round(d.score).toLocaleString('ja-JP')}点`); (d.kind === 'range' ? sfx.win : sfx.lose)(); haptic(d.kind === 'range' ? 'win' : 'lose'); later(leaveDrill, 2200); }
  }
}
function drillShot(id = S.weapon) {
  const hit = training.shoot(id), zombie = S.drill === 'zombie';
  if (hit && zombie && training.drill.mirror) toHost({ t: 'zhit', id: hit.id, zone: hit.zone, weapon: id });
  if (!hit) { S.combo = 0; return; }
  S.combo++;
  const el = $('marker'); el.className = hit.head ? 'head' : ''; void el.offsetWidth; el.classList.add('show');
  if (zombie) { (hit.head ? sfx.head : sfx.hit)(S.combo); hype.onHit(hit.head); if (hit.killed) hype.onKill('ゾンビ', hit.head); }
  if (!zombie || !hit.killed) haptic(hit.head ? 'head' : 'hit');
  showDamage({ dmg: S.drill === 'range' ? hit.points : hit.dmg, zone: hit.head ? 'head' : 'body' });
}
// センサーのないパソコンでは、マウスで見回す
let look = null;
$('hud').addEventListener('pointerdown', (e) => { if (S.drill && e.pointerType === 'mouse' && !training.pose.moves && e.target === $('hud')) look = { id: e.pointerId, x: e.clientX, y: e.clientY }; });
$('hud').addEventListener('pointermove', (e) => { if (!look || e.pointerId !== look.id) return; const k = 1.4 / innerHeight / vision.zoom; training.pose.drag((e.clientX - look.x) * k, (e.clientY - look.y) * k); look.x = e.clientX; look.y = e.clientY; });
for (const t of ['pointerup', 'pointercancel']) addEventListener(t, (e) => { if (look?.id === e.pointerId) look = null; });

$('startPerson').onclick = () => guarded($('startPerson'), async (e) => {
  await prepare(true);
  await vision.loadModel($('cpu').checked, prefs.detect === 'far');
  if (e !== epoch) return;
  S.role = 'solo'; S.mode = 'ffa'; S.oneHead = true; S.myId = 'p0'; S.players = [];
  S.players.push(newPlayer('p0', S.myName, true)); S.players.push(newPlayer('bot', '練習相手', true)); S.score = {}; S.eyes = []; S.cams = []; S.locating = false; resetChests(); hype.resetStats(); hype.hideReport();
  keepAwake();
  enterGame(); S.phase = 'fight'; resetRound();
  banner('練習', '映った人が的になります');
  later(() => banner(), 2500);
});

/* ---------- 部屋で遊ぶミニゲーム ---------- */
const party = new Party({ S, training, toHost, announce: (m) => announce(m), later, banner, name: (id) => player(id)?.name ?? '?', finish: (winner, note) => closeRound(winner, note) });
let partyRun = 0;
async function beginParty(m) {
  const run = ++partyRun, e = epoch, alive = () => run === partyRun && e === epoch && inMatch();
  S.phase = 'countdown'; S.locating = false; S.crowd = null; message('準備中…');
  try { await Promise.all([wakeCamera(), training.load(gunView)]); } catch { if (alive()) message('3D表示を読み込めませんでした。通信状況を確認してください。'); return; }
  if (!alive()) return;
  if (!S.drill) {
    stopView(); training.pose.start();
    const moving = await training.pose.ready(motionAlive() ? 2000 : 300);
    if (!alive()) { training.pose.stop(); return; }
    if (!moving && matchMedia('(pointer: coarse)').matches) training.pose.useCamera();
  }
  message(); if (S.round === 1) { hype.resetStats(); hype.hideReport(); }
  const [kind, room] = party.options(m); S.drill = kind; training.begin(kind, room); dressDrill(kind);
  if (kind === 'duel') { S.weapon = 'magnum'; S.ammo.magnum = WEAPONS.magnum.mag; } else S.weapon = S.baseWeapon;
  enterGame(); resetRound(); if (kind === 'duel') { S.weapon = 'magnum'; gunView.setWeapon('magnum', skinOf('magnum')); }
  renderChest(); renderHud(); $('effects').textContent = '';
  const go = () => { S.phase = 'fight'; };
  if (kind === 'duel') { banner(`ラウンド${S.round}`, `${S.target}本先取 ・ ${S.far ? '好きな方向にスマホを向ける' : '向かい合って、相手にスマホを向ける'}`); later(() => { go(); banner(); }, 1600); return; }
  const n = kind === 'zombie' ? 5 : 3;
  for (let i = 0; i < n; i++) later(() => { banner(String(n - i), party.hint); sfx.tick(); haptic('tick'); }, i * 1000);
  later(() => { go(); banner('GO'); sfx.go(); haptic('go'); later(() => { if ($('banner').children[0].textContent === 'GO') banner(); }, 700); }, n * 1000);
}
/** この端末での1回分が終わった。 */
function partyEnd(d) {
  S.firing = false; setAim(false);
  if (d.kind === 'range') { S.phase = 'result'; banner(`${Math.round(d.score).toLocaleString('ja-JP')}点`, 'ほかの人を待っています'); party.rangeOver(d); return; }
  S.phase = 'result'; banner('全滅', `ウェーブ${d.wave} ・ ${Math.round(d.score).toLocaleString('ja-JP')}点`); sfx.lose(); haptic('lose');
  const r = party.report(d); if (r.coins) { earn(r.coins); hype.gain(r.coins * 2); } hype.mission('match');
  later(() => showOver(r.title, false, r.rows, r.stats), 3200);
}
/** 部屋主: 1本の勝敗を配り、続きがあれば次を始める。 */
function closeRound(winner, note) {
  if (roundEnding) return; roundEnding = true;
  if (winner) S.score[winner] = (S.score[winner] ?? 0) + 1;
  const matchOver = winner !== null && S.score[winner] >= S.target;
  announce({ t: 'result', winner, matchOver, score: S.score, note });
  if (!matchOver) later(startRound, S.game === 'gunman' ? 4200 : 5000);
}
/** 成績を出して、部屋の画面に戻る。 */
function showOver(title, won, rows, list) {
  S.phase = 'over'; endDrill(); vision.stop(); stopView(); show('lobby'); restCamera();
  $('lobbyTitle').textContent = title; hype.showReport(won, rows, list); renderLobby(); scrollTo(0, 0);
  if (S.role === 'host') admitWaiting();
}
for (const r of document.querySelectorAll('[name=game]')) r.onchange = () => { S.game = cleanGame(r.value); store.set('game', S.game); pickMode(); syncRoom(); };
for (const r of document.querySelectorAll('[name=far]')) r.onchange = () => { S.far = r.value === 'far'; store.set('far', r.value); syncRoom(); };
// 前に選んだ遊び方から始める。ミニゲームだけの人は、人物検出を読み込まずに済む
for (const k of ['game', 'far']) { const v = store.get(k); for (const r of document.querySelectorAll(`[name=${k}]`)) if (r.value === v) r.checked = true; }
/** ミニゲームは、いつも個人戦として数える。 */
function pickMode() { S.mode = S.game === 'battle' ? document.querySelector('[name=mode]:checked').value : 'ffa'; }

/* ---------- 部屋 ---------- */
function enterLobby() {
  S.phase = 'lobby';
  show('lobby');
  renderInvite();
  renderLobby();
  keepAwake(); restCamera();
}
const inviteUrl = () => `${location.origin}${location.pathname}${location.search}#room=${S.code}`;
function renderInvite() {
  $('invite').hidden = S.role !== 'host';
  $('roomCode').textContent = S.code;
  const qr = qrcode(0, 'M'); qr.addData(inviteUrl()); qr.make();
  $('qr').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
}
function renderLobby() {
  if (S.role && S.role !== 'cam' && S.game === 'battle' && S.players.length) loadModel(); // ミニゲームだけなら、人物検出は読み込まない
  if (S.role !== 'cam' && S.game === 'battle' && S.players.length > 1 && S.players.some((p) => p.id !== S.myId && p.faces.length)) faces.load().catch(() => { /* 対戦では使わないだけ */ }); // 対戦が始まる前に用意しておく
  if (S.phase !== 'lobby' && S.phase !== 'over') return;
  const host = S.role === 'host', battle = S.game === 'battle', many = S.players.length > 2 && battle, blocker = startBlocker(S.players, S.mode, S.game);
  $('invite').hidden = !host || S.phase === 'over' || S.players.length >= MAX_PLAYERS;
  $('scanNote').hidden = !many; $('camNote').hidden = !host || !battle || S.cams.length > 0; if (S.phase !== 'over') hype.hideReport();
  $('camList').replaceChildren(...S.cams.map((c) => { const li = document.createElement('li'); li.textContent = `${c.name}: 監視カメラ${c.ready ? '' : '(準備中)'}`; return li; }));
  $('game').hidden = !host; $('mode').hidden = $('head').hidden = !host || !battle; $('target').hidden = !host || S.game === 'zombie'; $('aimPick').hidden = !host || S.game !== 'aim'; $('far').hidden = !host || !['zombie', 'gunman'].includes(S.game);
  const note = (S.far && GAMES[S.game].far) || GAMES[S.game].note; $('gameNote').textContent = host ? note : `${GAMES[S.game].name}: ${note}`; if (!battle) training.load(gunView).then(() => training.warm({ zombie: 'zombie', gunman: 'duel' }[S.game], S.far)).catch(() => { /* 始めるときに、もう一度読み込む */ });
  if (S.phase === 'lobby') $('lobbyTitle').textContent = S.players.length < 2 ? '参加を待っています' : `${S.players.length}人が参加中`;
  $('players').replaceChildren(...S.players.map((p) => playerRow(p, host, many)));
  if (S.players.length < 2) { const li = document.createElement('li'); li.className = 'empty'; li.textContent = 'ここに参加者が並びます'; $('players').append(li); }
  renderVoice();
  $('start').disabled = !host || !!blocker;
  $('start').textContent = blocker ?? (host ? (S.phase === 'over' ? 'もう一度遊ぶ' : battle ? '対戦開始' : `${GAMES[S.game].name}を始める`) : '部屋を作った人の開始を待っています');
}
function playerRow(p, host, many) {
  const li = document.createElement('li'), acts = document.createElement('div'), add = (tag, text, cls = '', to = li) => { const x = document.createElement(tag); x.textContent = text; x.className = cls; to.append(x); return x; };
  const teams = S.mode === 'team' && S.game === 'battle'; li.className = teams ? p.team : ''; li.dataset.id = p.id;
  setThumbnail(add('img', ''), p.weapon, p.skin);
  add('b', p.name + (p.id === S.myId ? '(自分)' : ''));
  add('span', WEAPONS[p.weapon].name);
  if (S.phase === 'over' && S.game !== 'zombie') add('span', `${S.score[sideOf(p, S.mode)] ?? 0}本`);
  else if (S.game === 'battle' && !p.ready) add('span', '人物検出を読み込み中…', 'wait');
  else add('span', !many ? '準備OK' : p.sigs.length ? '準備OK ・ 服を登録済み' : '準備OK ・ 服は未登録');
  add('span', '', 'voice');
  if (p.faces.length) add('span', '顔を登録済み');
  if (p.id === S.myId && S.role !== 'cam' && S.game === 'battle') { const b = add('button', p.faces.length ? '顔を消す' : '顔を登録', '', acts); b.onclick = () => (p.faces.length ? toHost({ t: 'face', v: [] }) : startFace()); }
  if (many && p.id !== S.myId) {
    const b = add('button', p.sigs.length ? '服を追加' : '服を登録', '', acts);
    b.disabled = !S.myReady; b.onclick = () => startScan(p.id);
  }
  if (teams) {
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
for (const r of document.querySelectorAll('[name=head]')) r.onchange = () => { S.oneHead = r.value === 'one'; syncRoom(); };
$('start').onclick = () => { goFullscreen(); startMatch(); };

/* ---------- ボイスチャット ---------- */
const TALK = 'M12 15a3.5 3.5 0 0 0 3.5-3.5v-5a3.5 3.5 0 0 0-7 0v5A3.5 3.5 0 0 0 12 15Zm6.5-3.5a6.5 6.5 0 0 1-13 0M12 18v3.5';
$('mic').innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${TALK}"/><path class="off" d="M4 3l16 18"/></svg>`;
let voiceBusy = false, toldAt = 0;
async function joinVoice() {
  if (voiceBusy || !S.role || S.role === 'solo' || S.role === 'cam') return;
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
  wakeCamera(); vision.readColors = true; vision.start();
  startLoop();
}
function endScan(text = '') {
  document.body.classList.remove('scanning');
  vision.stop(); S.phase = 'lobby'; S.scanId = null;
  show('lobby'); renderLobby(); message(text); restCamera();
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

/* ---------- 顔の登録 ---------- */
// 自分のスマホの前面カメラで、本人が登録する。ほかの人の顔は登録できない
const faces = new FaceReader(), faceMemory = new FaceMemory();
let faceStop = null;
function startFace() {
  if (faceStop) return;
  const v = $('faceView'); let live = true, stream = null;
  message(); $('menu').hidden = true; $('faceScan').hidden = false; $('faceHint').textContent = ''; $('faceGo').disabled = false; $('faceGo').textContent = '登録する';
  vision.closeCamera(); // 前と後ろのカメラを同時に使えない端末がある
  faceStop = () => { live = false; faceStop = null; stream?.getTracks().forEach((t) => t.stop()); v.srcObject = null; $('faceScan').hidden = true; if (S.role) { $('menu').hidden = false; restCamera(); } }; // 後ろのカメラは、対戦が始まるときに開く
  navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } } }).then((s) => { if (!live) { s.getTracks().forEach((t) => t.stop()); return; } stream = s; v.srcObject = s; return v.play(); }).catch(() => { if (live) { faceStop(); message('前面カメラを開けませんでした。カメラの許可を確認してください。'); } });
  $('faceGo').onclick = async () => {
    $('faceGo').disabled = true; $('faceGo').textContent = '準備中…';
    try { await faces.load(); } catch (e) { if (live) { faceStop(); message(e.message); } return; }
    const got = []; const end = performance.now() + 25000; if (live) $('faceGo').textContent = '登録中…';
    while (live && got.length < 9 && performance.now() < end) {
      if (!v.videoWidth || faces.busy) { await new Promise((r) => setTimeout(r, 60)); continue; }
      const face = await faces.read(v, v.videoWidth / 2, v.videoHeight / 2, Math.min(v.videoWidth, v.videoHeight)); if (!live) return;
      const ok = face && face.size > 0.18; if (ok) got.push(face.v);
      $('faceHint').textContent = !face ? '顔を枠の中に入れてください' : !ok ? 'もう少し近づいてください' : got.length < 3 ? '正面を向いてください' : got.length < 6 ? 'ゆっくり右を向いてください' : 'ゆっくり左を向いてください';
      await new Promise((r) => setTimeout(r, ok ? 250 : 80));
    }
    if (!live) return;
    const v3 = pickFaces(got); faceStop();
    if (v3 && S.phase !== 'menu') { toHost({ t: 'face', v: v3 }); sfx.loot(); haptic('loot'); message('顔を登録しました。'); } else message('顔をうまく読み取れませんでした。明るい場所で、もう一度試してください。');
  };
}
$('faceCancel').onclick = () => faceStop?.();
/** 映っている人の顔を、ときどき1人ずつ読む。相手が1人だけなら必要ない。 */
async function readFace(seen, now) {
  const all = others(); if (!all.some((p) => p.faces.length) || (all.length < 2 && seen.length < 2)) return;
  if (!faces.loading) { faces.load().catch(() => { faces.loading = Promise.resolve(); }); return; } // 使えない端末では、あきらめる
  if (!faces.free) return;
  const image = vision.source() ?? $('cam'), w = image.videoWidth ?? image.width, h = image.videoHeight ?? image.height, live = people();
  const pick = seen.filter((s) => !faceMemory.recent(s.bearing, now)).sort((a, b) => Math.abs(a.offset) - Math.abs(b.offset)).map((s) => { const b = live.find((o) => o.key === s.box.key), z = vision.zoom; return b && { s, at: facePlace({ x: 0.5 + (b.x - 0.5) / z, y: 0.5 + (b.y - 0.5) / z, w: b.w / z, h: b.h / z }, s.dist, w, h, eye.focal) }; }).find((o) => o?.at);
  if (!pick) return;
  const face = await faces.read(image, pick.at.x, pick.at.y, pick.at.side); if (!face) return;
  const id = whose(face.v, others()); if (id !== undefined) faceMemory.add(id, pick.s.bearing, pick.s.dist, performance.now());
}

function backHome() {
  faceStop?.(); faceMemory.reset();
  epoch++;
  clearTimers();
  voice.stop(); renderVoice();
  net.close(); watch.stop(); eyes.clear(); S.cams = []; S.eyes = []; S.locating = false; S.crowd = null; poseQueue.clear(); if (stopQr) closeQr();
  vision.stop(); stopView(); if (!starting) vision.closeCamera();
  S.role = null; S.phase = 'menu';
  endDrill(); partyRun++;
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
  S.cams = eyes.cams.map(({ id, name, ready }) => ({ id, name, ready: !!ready }));
  for (const p of [...S.players, ...S.cams]) if (p.id !== S.myId) net.send(p.id, { t: 'room', you: p.id, players: S.players, game: S.game, far: S.far, mode: S.mode, oneHead: S.oneHead, cams: S.cams, eyes: eyes.ids });
  renderLobby();
}
function applyRoom(m) {
  if (!Array.isArray(m.players)) return;
  S.game = cleanGame(m.game); S.far = m.far === true; S.mode = m.mode === 'team' ? 'team' : 'ffa'; S.oneHead = m.oneHead !== false;
  if (Array.isArray(m.cams)) S.cams = m.cams.slice(0, MAX_CAMS).map((c) => ({ id: String(c.id), name: cleanName(c.name), ready: c.ready === true }));
  S.players = m.players.slice(0, MAX_PLAYERS).map((p) => ({
    id: String(p.id), name: cleanName(p.name), ready: p.ready === true, sensor: p.sensor === true, voice: typeof p.voice === 'string' ? p.voice.slice(0, 80) : '', ...cleanShowcase(p), team: p.team === 'blue' ? 'blue' : 'red', alive: p.alive !== false,
    sigs: (Array.isArray(p.sigs) ? p.sigs : []).slice(0, 4).map(cleanSignature).filter(Boolean), faces: cleanFaces(p.faces),
  }));
}

net.addEventListener('joined', () => { if (S.role === 'cam') toHost({ t: 'hello', cam: true, ready: S.myReady }); if (S.role === 'guest') toHost({ t: 'hello', name: S.myName, ready: S.myReady, sensor: yaw.alive, ...showcase() }); });
net.addEventListener('left', ({ detail: { id } }) => {
  if (S.role === 'guest' || S.role === 'cam') { backHome(); message('部屋との接続が切れました。もう一度「参加する」を押すと入り直せます。'); return; }
  if (S.role !== 'host') return;
  waiting.delete(id);
  if (eyes.get(id)) { eyes.remove(id); if (inMatch()) net.broadcast({ t: 'gone', id }); locator.leave(id); syncRoom(); checkAligned(); return; }
  const gone = player(id);
  if (!gone) return;
  const text = `${gone.name}さんとの接続が切れました。同じコードで入り直せます。`;
  S.players = S.players.filter((p) => p.id !== id);
  if (inMatch() && S.game !== 'battle' && S.players.length >= (S.game === 'zombie' ? 1 : 2)) { announce({ t: 'gone', id, name: gone.name }); party.left(id); return; } // ゾンビは、1人になっても続けられる
  if (inMatch() && S.players.length >= 2) {
    net.broadcast({ t: 'gone', id }); addFeed(`${gone.name} 切断`); eyes.leave(id); locator.leave(id); colorOnly.leave(id);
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
  clearTimers(); document.body.classList.remove('scanning'); endDrill(); partyRun++; S.phase = 'lobby'; S.firing = false; S.opening = 0; setAim(false); vision.stop(); stopView();
  show('lobby'); renderLobby(); message(text); restCamera();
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
      if (m.cam === true) {
        if (player(from)) return;
        if (inMatch()) { waiting.set(from, m); return; }
        if (!eyes.get(from)) { let n = 1; while (eyes.cams.some((c) => c.name === `カメラ${n}`)) n++; eyes.add(from, `カメラ${n}`); }
        eyes.get(from).ready = m.ready === true; syncRoom(); return;
      }
      if (eyes.get(from)) return;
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
    case 'face': { const p = player(from); if (!p || inMatch()) return; p.faces = cleanFaces(m.v); syncRoom(); break; } // 自分の顔だけを登録・削除できる
    case 'hit': {
      const a = player(from), b = player(m.to);
      if (S.phase !== 'fight' || !a || !b || a === b || !b.alive || sideOf(a, S.mode) === sideOf(b, S.mode)) return;
      if (S.locating && !plausible(eyes.crowd, from, b.id, m.b, m.d)) return; // その方向にいるのは、明らかに別の人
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
    case 'pose': if (player(from)) { eyes.pose(from, m.h, sightings(m.s), Math.min(5, Math.max(0, Number(m.w) || 0)), performance.now()); relay({ from, h: m.h, w: m.w, s: m.s }); } break;
    case 'eye': hearEye(from, m); break;
    case 'zme': case 'zhit': case 'pt': case 'set': case 'drew': party.hear(from, m); break;
  }
}
/* 位置の情報の中継。人数が多いときは少しためて、まとめて送る(部屋主の回線を詰まらせないため) */
const poseQueue = new Map(); let poseTimer = 0;
function relay(pose) {
  if (pose.from !== S.myId) hearPose(pose);
  const old = poseQueue.get(pose.from); if (old) pose.w = (Number(pose.w) || 0) + (Number(old.w) || 0);
  poseQueue.set(pose.from, pose);
  const flush = () => { poseTimer = 0; const l = [...poseQueue.values()]; poseQueue.clear(); if (!l.length) return; for (const p of S.players) if (p.id !== S.myId) { const mine = l.filter((x) => x.from !== p.id); if (mine.length) net.send(p.id, { t: 'poses', l: mine }); } for (const c of S.cams) net.send(c.id, { t: 'poses', l }); };
  if (S.players.length + S.cams.length <= 4) flush(); else poseTimer ||= setTimeout(flush, 110);
}
/** 監視カメラからの報告。まとめた追跡を、全員とほかのカメラに配る。 */
let sharedAt = 0;
function hearEye(from, m) {
  const now = performance.now(); if (!eyes.get(from)) return;
  eyes.hear(from, m, now);
  if (!eyes.crowd || !S.locating || !['countdown', 'fight', 'result'].includes(S.phase) || now - sharedAt < 210) return;
  sharedAt = now; announce({ t: 'crowd', m: eyes.crowd.pack() });
}
const round = (v, k) => Math.round(v * k) / k;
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
    case 'alignedCount': $('alignedCount').textContent = `${Number(m.n) || 0} / ${S.players.length}人${Number.isFinite(m.seen) ? ` ・ カメラに${m.seen}人映っています` : ''}`; break;
    case 'go': placeAll(m); startCountdown(); break;
    case 'relineup': askLineup(false); break;
    case 'poses': if (Array.isArray(m.l)) for (const p of m.l.slice(0, MAX_PLAYERS + MAX_CAMS)) if (p && p.from !== S.myId) hearPose(p); break;
    case 'crowd': hearCrowd(m.m); break;
    case 'hit': takeHit(m); break;
    case 'hp': if (S.phase === 'fight') onFoeHp(m); break;
    case 'kill': onKill(m); break;
    case 'gone': addFeed(`${player(m.id)?.name ?? cleanName(m.name)} 切断`); training.drill?.leave?.(m.id); locator.leave(m.id); colorOnly.leave(m.id); S.players = S.players.filter((p) => p.id !== m.id); renderHud(); break;
    case 'result': showResult(m); break;
    case 'zs': case 'shot': case 'steady': case 'pts': if (inMatch()) party.receive(m, drillEvents); break;
    case 'abort': toLobby(String(m.text ?? '').slice(0, 80)); break;
  }
}
/** 監視カメラ役の端末が受け取るもの。 */
function camReceive(m) {
  if (m.t === 'refused') { backHome(); message(String(m.reason ?? '').slice(0, 60)); return; }
  if (m.t === 'room') { S.myId = String(m.you); applyRoom(m); S.eyes = cleanEyes(m.eyes); S.phase = S.phase === 'over' ? 'over' : 'lobby'; }
  if (S.game !== 'battle' && !['refused', 'room', 'abort'].includes(m.t)) return; // ミニゲームでは、監視カメラは使わない
  if (m.t === 'round') { applyRoom(m); S.score = safeScore(m.score); setEyes(m.eyes); S.crowd = null; }
  if (m.t === 'go') placeAll(m, watch.locator);
  if (m.t === 'crowd') hearCrowd(m.m, watch.locator);
  if (m.t === 'poses' && Array.isArray(m.l)) for (const p of m.l.slice(0, MAX_PLAYERS + MAX_CAMS)) if (p) hearPose(p, watch.locator);
  if (m.t === 'abort') message(String(m.text ?? '').slice(0, 80));
  watch.receive(m);
}
net.addEventListener('message', ({ detail: { id, m } }) => (S.role === 'host' ? hostReceive(id, m) : S.role === 'cam' ? camReceive(m) : S.role === 'guest' && playerReceive(m)));

/* ---------- 進行(審判は部屋を作った人) ---------- */
let roundEnding = false;
function startMatch() {
  if (S.role !== 'host' || startBlocker(S.players, S.mode, S.game)) return;
  S.target = Number(document.querySelector('[name=target]:checked').value);
  S.score = {}; S.round = 0;
  startRound();
}
function startRound() {
  S.round++; roundEnding = false;
  for (const p of S.players) p.alive = true;
  aligned.clear(); eyes.reset(); lining = eyes.ids.length > 0; lineSince = 0; poseQueue.clear();
  announce({ t: 'round', game: S.game, far: S.far, ...party.deal(S.game, document.querySelector('[name=pick]:checked').value), round: S.round, score: S.score, target: S.target, players: S.players, mode: S.mode, oneHead: S.oneHead, eyes: eyes.ids });
}
const cleanEyes = (l) => (Array.isArray(l) ? l.slice(0, MAX_CAMS).map(String) : []);
// 3人以上か監視カメラがあって、全員に向きセンサーがあれば、整列して位置の基準を作る
const setEyes = (l) => { S.eyes = cleanEyes(l); S.locating = (S.players.length > 2 || S.eyes.length > 0) && S.players.every((p) => p.sensor); };
const safeScore = (s) => Object.fromEntries(Object.entries(s ?? {}).map(([k, v]) => [k, Number(v) || 0]));
function beginRound(m) {
  if (S.role === 'guest') applyRoom(m);
  clearTimers(); document.body.classList.remove('scanning');
  S.score = safeScore(m.score); S.target = Number(m.target) || 3; S.round = Number(m.round) || 1;
  clearFeed(); // 消えるのを待つタイマーも止まるので、毎ラウンド消す
  if (S.round === 1) { resetChests(); hype.resetStats(); hype.hideReport(); S.tally = {}; }
  if (S.game !== 'battle') { beginParty(m); return; }
  setEyes(m.eyes); autoSigs = false; lastZone.clear(); S.crowd = null;
  locator.reset(S.players.map((p) => p.id), undefined, S.eyes); colorOnly.reset(S.players.map((p) => p.id)); meters = 0;
  weights = zoneWeights(S.players);
  S.phase = 'lineup';
  enterGame(); resetRound(); banner();
  if (!S.locating) { startCountdown(); return; }
  askLineup(S.eyes.length > 0);
}
/** 整列の案内。toCam: 監視カメラの前に並んでもらう。 */
function askLineup(toCam) {
  if (S.phase !== 'lineup') return;
  locator.reset(S.players.map((p) => p.id), undefined, S.eyes); aligned.clear();
  $('lineup').hidden = false; $('aligned').disabled = false; $('aligned').textContent = '向きを合わせた'; $('alignedCount').textContent = '';
  $('lineText').textContent = toCam ? 'カメラ役のスマホの正面に、全員で横一列に並んでください。自分から見て左から、下の順番です。スマホのカメラをカメラ役のスマホに向けて押してください。' : '全員で横一列に並び、同じ方向の同じ目印にスマホのカメラを向けて押してください。ここを基準に、全員の位置を計算します。';
  $('lineOrder').hidden = !toCam; $('lineOrder').replaceChildren(...S.players.map((p) => { const li = document.createElement('li'); li.textContent = p.name; if (p.id === S.myId) li.className = 'me'; return li; }));
}
let autoSigs = false; // カメラが整列のときに読んだ服の色を使っているか
/** 整列のときに監視カメラが見た場所に、全員とカメラを置く。 */
function placeAll(m, to = locator) {
  if (Array.isArray(m.place)) for (const p of m.place.slice(0, MAX_PLAYERS + MAX_CAMS)) if (p) to.place(p.id, p);
  let added = false;
  for (const p of S.players) { const sig = !p.sigs.length && m.sigs?.[p.id] && cleanSignature(m.sigs[p.id]); if (sig) { p.sigs = [sig]; added = true; } }
  if (added) { autoSigs = true; weights = zoneWeights(S.players); }
}
const aligned = new Set();
$('aligned').onclick = () => {
  yawZero = yaw.at(performance.now()); locator.reset(S.players.map((p) => p.id), undefined, S.eyes);
  $('aligned').disabled = true; $('aligned').textContent = '全員を待っています';
  toHost({ t: 'aligned' });
};
let lining = false, lineSince = 0, lineTimer = 0;
function checkAligned() {
  if (S.role !== 'host' || S.phase !== 'lineup' || !S.locating) return;
  const n = S.players.filter((p) => aligned.has(p.id)).length;
  announce({ t: 'alignedCount', n, seen: lining && eyes.ids.length ? eyes.count : null });
  if (n < S.players.length) return;
  if (!lining || !eyes.ids.length) { announce({ t: 'go' }); return; }
  const r = eyes.line(S.players.map((p) => p.id)), now = performance.now();
  if (r) { const sigs = Object.fromEntries(S.players.filter((p) => !p.sigs.length && r.sigs[p.id]).map((p) => [p.id, r.sigs[p.id]])); announce({ t: 'go', place: [r.cam, ...r.people], sigs }); return; }
  // 全員がきれいに映るまで少し待ち、だめなら、ふつうの整列に切り替える
  lineSince ||= now;
  if (now - lineSince > 12000) { lining = false; aligned.clear(); announce({ t: 'relineup' }); return; }
  clearTimeout(lineTimer); lineTimer = setTimeout(checkAligned, 500);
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
  const count = (x) => (S.tally[x] ??= { kills: 0, deaths: 0 }); count(id).deaths++; if (by && by !== id) count(by).kills++;
  addFeed(`${player(by)?.name ?? '?'} ▶ ${p.name}`);
  if (by === S.myId && id !== S.myId) { hype.onKill(p.name, lastZone.get(id) === 'head'); earn(REWARD.kill); }
  if (id === S.myId) hype.onDeath();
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
  S.score = safeScore(m.score); training.drill?.finish?.(m.winner);
  S.phase = 'result'; S.firing = false; cancelOpening(); setAim(false); renderHud();
  const won = m.winner === sideOf(me(), S.mode);
  const sides = [...new Set(S.players.map((p) => sideOf(p, S.mode)))].sort((a, b) => (S.score[b] ?? 0) - (S.score[a] ?? 0));
  const table = sides.slice(0, 4).map((x) => `${sideName(x)} ${S.score[x] ?? 0}`).join(' ・ ');
  const mini = S.game !== 'battle', pay = mini ? MINI_REWARD : REWARD, text = m.note ? String(m.note).slice(0, 200) : table;
  if (m.winner === null) banner(mini ? '引き分け' : '相打ち', text);
  else banner(m.matchOver ? (won ? '勝利' : '敗北') : won ? '1本取った' : `${sideName(m.winner)}が1本`, text);
  if (m.winner !== null) { (won ? sfx.win : sfx.lose)(); haptic(won ? 'win' : 'lose'); }
  if (m.matchOver) { earn(pay.match + (won ? pay.win : 0)); hype.gain(mini ? pay.match * 2 + (won ? pay.win * 2 : 0) : XP.match + (won ? XP.win : 0)); hype.mission('match'); }
  if (m.matchOver && mini) {
    const rows = S.players.map((p) => ({ name: p.name, me: p.id === S.myId, n: S.score[p.id] ?? 0, text: `${S.score[p.id] ?? 0}本` })).sort((a, b) => b.n - a.n); if (rows[0]?.n) rows[0].mvp = true;
    later(() => showOver(won ? '勝ち!' : `${sideName(m.winner)}の勝ち`, won, rows, party.stats(pay.match + (won ? pay.win : 0))), 4500); return;
  }
  if (m.matchOver) later(() => {
    S.phase = 'over'; vision.stop(); stopView(); show('lobby'); restCamera();
    $('lobbyTitle').textContent = won ? '勝ち!' : `${sideName(m.winner)}の勝ち`;
    const rows = S.players.map((p) => ({ name: p.name, me: p.id === S.myId, kills: 0, deaths: 0, ...S.tally[p.id] })).sort((a, b) => b.kills - a.kills || a.deaths - b.deaths); if (rows[0]?.kills) rows[0].mvp = true;
    hype.showReport(won, rows); renderLobby(); scrollTo(0, 0);
    if (S.role === 'host') admitWaiting();
  }, 4000);
}

/* ---------- 撃ち合い ---------- */
function enterGame() {
  show(null);
  gunView.mount($('gun'));
  gunView.prepare([...S.slots, ...deck()].map((id) => [id, skinOf(id)]));
  vision.setWide(false); vision.readColors = S.players.length > 2;
  if (!S.drill) { wakeCamera(); startView(); vision.start(); } // 的やゾンビには人物検出を使わない
  startLoop();
}
function resetRound() {
  S.armor = S.opening = S.boostUntil = S.rapidUntil = S.steadyUntil = S.vampUntil = S.radarUntil = S.regen = S.combo = 0; S.kick.x = S.kick.y = 0; $('radar').hidden = true; gunView.closeChest();
  S.hp = S.foeHp = MAX_HP; S.firing = false; S.reloading = 0; S.nextShot = 0; S.burstLeft = 0;
  for (const id of S.slots) S.ammo[id] = WEAPONS[id].mag;
  S.special = null;
  if (WEAPONS[S.weapon].limited) S.weapon = S.baseWeapon;
  setAim(false); gunView.setWeapon(S.weapon, skinOf(S.weapon)); renderHud();
}
/** 弾数や武器の違いがない遊びか。 */
const fixedGun = () => S.drill === 'range' || S.drill === 'duel';
function setAim(on) {
  S.aiming = on;
  const w = fixedGun() ? { zoom: 2 } : WEAPONS[S.weapon]; // エイム練習は、どの銃でも同じ条件
  vision.zoom = on ? w.zoom : 1;
  $('cam').style.transform = on ? `scale(${w.zoom})` : ''; training.backdrop.zoom = vision.zoom;
  document.body.classList.toggle('scoped', on && !!w.scope);
  $('aim').classList.toggle('on', on);
}
const pace = () => (performance.now() < S.rapidUntil ? 0.75 : 1);
const canAct = () => S.phase === 'fight' && S.hp > 0;
function reload() {
  const w = WEAPONS[S.weapon];
  if (fixedGun() || w.limited || S.reloading || S.opening || S.ammo[S.weapon] === w.mag || !['fight', 'countdown'].includes(S.phase)) return;
  const ms = w.reload * pace();
  S.reloading = performance.now() + ms;
  if (!w.auto) { S.firing = false; S.burstLeft = 0; }
  setAim(false); sfx.reload(ms); gunView.reload(ms); renderHud();
}
function swapWeapon() {
  if (fixedGun() || S.opening || !['fight', 'countdown'].includes(S.phase)) return;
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
  if (S.drill === 'duel') {
    S.firing = false; S.burstLeft = 0; const r = training.drill.fire(S.pressedAt, training.pose.actual); if (!r) return;
    if (r === 'home') { sfx.tick(); haptic('tap'); return; }
    sfx.battle(); gunView.fire(); haptic('battle'); if (r === 'hit') hitMark('body'); return;
  }
  if (S.drill === 'range') { S.firing = false; S.burstLeft = 0; S.nextShot = now + SHOT_EVERY; sfx.pistol(); gunView.fire(); haptic('pistol'); hype.stats.shots++; drillShot(); return; }
  if (w.burst) { S.burstLeft = (S.burstLeft || w.burst) - 1; if (!S.burstLeft) S.firing = false; }
  else if (!w.auto || S.released) S.firing = false;
  if (w.limited && S.ammo[S.weapon] === 0) return; // 消えるのを待っている
  if (S.ammo[S.weapon] === 0) { S.firing = false; S.burstLeft = 0; sfx.empty(); reload(); return; }
  S.nextShot = now + (w.burst && !S.burstLeft ? w.rest : w.interval) * pace();
  S.ammo[S.weapon]--;
  hype.stats.shots++;
  sfx[w.sound](); gunView.fire(); haptic(w.sound); if (w.recoil[0] > 0.02) shake([$('cam'), $('view')], Math.min(9, 2 + w.recoil[0] * 60), 160);
  $('cross').animate([{ transform: 'scale(1.7)' }, { transform: 'none' }], 130);
  // 飛ぶ弾は、届いたときに照準の先にいる人へ当たる
  const id = S.weapon, boost = now < S.boostUntil;
  if (w.flight) later(() => { if (S.phase === 'fight') land(id, boost); }, w.flight); else land(id, boost);
  addRecoil(S.kick, id, Math.random, (S.aiming ? 0.72 : 1) * (now < S.steadyUntil ? 0.1 : 1));
  if (S.ammo[S.weapon] === 0) {
    if (w.limited) { const used = S.weapon; later(() => { if (S.special !== used) return; S.special = null; if (S.weapon === used) equip(S.baseWeapon); else renderHud(); }, 350); }
    else { const emptied = S.weapon; later(() => { if (S.weapon === emptied && !S.ammo[emptied]) reload(); }, 250); }
  }
  renderHud();
}
/** 弾が届いた。狙った相手と、爆風が届く人に当てる。 */
function land(id, boost) {
  const w = WEAPONS[id];
  if (w.blast) { const [x, y] = kickPx(); gunView.explode((x * 2) / innerWidth, (-y * 2) / innerHeight, w.blast * 1.1); sfx.boom(); haptic('boom'); shake([$('cam'), $('view')], 6 + w.blast * 5, 420); }
  else if (w.flight) { const [x, y] = kickPx(); gunView.explode((x * 2) / innerWidth, (-y * 2) / innerHeight, 0.45, 0x8fe6ff); }
  if (S.drill) { drillShot(id); return; }
  const target = acquire(id), hits = target?.enemy ? [target] : [];
  if (w.blast) for (const box of inBlast(people(), w.blast, target?.box, aimPoint())) { const p = identify(box); if (foe(p) && !hits.some((h) => h.id === p.id)) hits.push({ id: p.id, zone: 'blast', size: Math.min(1, box.h / vision.zoom), box }); }
  S.combo = hits.length ? S.combo + 1 : 0;
  for (const h of hits) {
    const hit = { t: 'hit', to: h.id, weapon: id, zone: h.zone, size: h.size, boost, b: h.box.b, d: h.box.d };
    if (S.role !== 'solo' || S.foeHp > 0) hitMark(h.zone); // 相手の返事を待たずに、当たった手応えを出す
    lastZone.set(h.id, h.zone);
    if (S.role === 'solo') practiceHit(hit); else toHost(hit);
  }
}
const lastZone = new Map(); // 相手ごとの、最後に当てた場所
/* 反動: 撃つと照準がはね上がり、少しずつ戻る。当たるのは、ずれた照準の先 */
const kickPx = () => { const m = Math.min(innerWidth, innerHeight); return [S.kick.x * m, -S.kick.y * m]; };
/** 照準の位置を、検出枠の座標で表したもの。 */
const aimPoint = () => { const [x, y] = kickPx(), side = vision.toScreen({ x: 0, y: 0, w: 1, h: 1 }, innerWidth, innerHeight).w || 1; return [0.5 + x / side, 0.5 + y / side]; };
let kickAt = 0, kickText = '';
function tickKick(now) {
  easeRecoil(S.kick, Math.min(0.1, Math.max(0, (now - kickAt) / 1000))); kickAt = now;
  const [x, y] = kickPx(), text = `${x.toFixed(1)}px ${y.toFixed(1)}px`, k = (Math.tan((25 * Math.PI) / 180) * 14 * 2) / innerHeight;
  if (text !== kickText) { kickText = text; for (const id of ['cross', 'marker', 'damage', 'scope']) $(id).style.translate = text; }
  gunView.aimAt = [x * k, -y * k]; gunView.calm = now < S.steadyUntil; if (S.drill) training.kick = [Math.atan(x / drillFocal), Math.atan(-y / drillFocal)];
}
/* 誰が誰か: 自分の検出結果と、ほかの端末から届く向き・見えている人を合わせて推定する */
const locator = new Locator();
const yaw = watchYaw();
let yawZero = 0, weights = [], seenAt = 0, meters = 0, posedAt = 0;
const others = () => S.players.filter((p) => p.id !== S.myId);

function recognize() {
  const r = vision.result;
  if ((S.players.length < 3 && !S.locating) || r.time === seenAt) return;
  seenAt = r.time;
  const all = others(), dressed = all.every((p) => p.sigs.length);
  const seen = [];
  for (const box of r.boxes) {
    let color = dressed && box.sig ? compare(box.sig, all, weights) : undefined;
    if (autoSigs) color = color ? Object.fromEntries(Object.entries(color).map(([k, v]) => [k, v * 0.5])) : undefined; // 別のカメラで読んだ色なので控えめに使う
    const s = sight(box, r.zoom);
    seen.push({ box, color, dist: s.dist, offset: s.offset });
  }
  const heading = S.locating ? wrap((yaw.at(r.time) ?? 0) - yawZero) : null;
  for (const s of seen) s.bearing = (heading ?? 0) + s.offset;
  // 監視カメラの追跡と照らし合わせる。参加者より多く映っていれば、だれの場所とも合わない人を外す
  const crowd = S.locating ? S.crowd : null, known = [];
  crowd?.advance(performance.now());
  for (const s of seen) {
    if (crowd) { const g = crowd.guess(S.myId, s.bearing, s.dist); s.prior = g.p; s.none = g.none; }
    if (s.color === null) { s.none = 1; s.color = undefined; } // 登録した服の誰にも似ていない
    s.box.b = round(s.bearing, 1e3); s.box.d = round(s.dist, 1e2);
  }
  faceMemory.match(seen, r.time).forEach((f, i) => { if (!f) return; const s = seen[i]; if (f.id === null) s.none = 1; else { s.none = 0; s.color = blend(s.color, f, all.map((p) => p.id)); } });
  readFace(seen, r.time);
  const out = strangers(seen.map((s) => s.none ?? 0), all.length);
  seen.forEach((s, i) => { s.box.verdict = out.includes(i) ? 'stranger' : 'ok'; if (s.box.verdict === 'ok') known.push(s); });
  (S.locating ? locator : colorOnly).observe(S.myId, known, heading, r.time);
  for (const s of known) if (S.locating || s.color) { s.box.who = s.who; if (crowd && all.length > 1 && s.sure < SURE) s.box.verdict = 'unsure'; }
  if (!S.locating || r.time - posedAt < 180) return;
  posedAt = r.time;
  toHost({ t: 'pose', h: heading, w: meters, s: seen.slice(0, 10).map((s) => [round(s.bearing, 1e3), round(s.dist, 1e2), s.color ? Object.fromEntries(Object.entries(s.color).map(([k, v]) => [k, round(v, 1e2)])) : null]) });
  meters = 0;
}
// センサーがない部屋では服装だけで見分ける
const colorOnly = new Locator({ geometry: false, mutual: false });

function hearPose({ from, h, w, s }, to = locator) {
  if (!S.locating || !Number.isFinite(h) || !Array.isArray(s) || !(player(from) || S.eyes.includes(from))) return;
  to.walked(from, Math.min(Number(w) || 0, 5));
  const ids = S.players.map((p) => p.id);
  const boxes = s.slice(0, 14).filter((b) => Array.isArray(b) && Number.isFinite(b[0]) && b[1] > 0 && b[1] < 100)
    .map(([bearing, dist, c]) => ({ bearing, dist, color: c && ids.every((id) => id === from || Number.isFinite(c[id])) ? c : undefined }));
  to.observe(from, boxes, h, performance.now());
}

/** スマホから届いた「見えた人」の並びを、確かめて読む。 */
const sightings = (s) => (Array.isArray(s) ? s : []).slice(0, 14).filter((v) => Array.isArray(v) && Number.isFinite(v[0]) && v[1] > 0 && v[1] < 60).map(([b, d]) => ({ b, d }));
/** 監視カメラ全部を合わせた、全員の追跡。見分ける手がかりと地図にだけ使い、映っていない人を撃つことには使わない。 */
function hearCrowd(m, to = locator) {
  const now = performance.now(), crowd = S.locating && Crowd.open(m, now); if (!crowd || !crowd.ids.every((id) => S.players.some((p) => p.id === id))) return;
  S.crowd = crowd;
  for (const [id, c] of crowd.cams) if (S.eyes.includes(id)) to.place(id, c);
  for (const [id, w] of crowd.who()) if (w.sure > 0.55) to.fix(id, w.x, w.y, w.sd + 0.15 + (1 - w.sure) * 3);
}
/** 索敵レーダーの間と、倒されて観戦している間の地図。 */
let mapAt = 0;
function tickMap(now) {
  const dead = S.phase === 'fight' && S.hp === 0, on = S.locating && (dead || (now < S.radarUntil && S.phase === 'fight')), c = $('radar');
  if (c.hidden === on) c.hidden = !on; c.classList.toggle('wide', dead);
  if (!on || now - mapAt < 90) return;
  mapAt = now;
  drawMap(c, locator, { center: dead ? null : S.myId, color: (id) => (!player(id)?.alive ? '#666' : id === S.myId ? '#fff' : colorOf(S.players, S.mode, id)), name: (id) => (id === S.myId ? '' : player(id)?.name ?? ''), skip: (id) => !dead && !player(id)?.alive });
}

/* 対戦中の映像と、人の位置。検出が届くまでの間に振った分と、相手が動いた分を補う */
const eye = training.pose, backdrop = training.backdrop, tracker = new Tracker();
let tracked = null, trackedBySensor = false, viewAt = 0, boxKey = 0;
/** 枠を映像の模様に貼り付ける。端末が遅くて負担になるときは使わない。 */
const follower = new Follower(), small = { at: -Infinity, cost: 0, n: 0, ctx: null };
const flat = (b, z) => ({ x: 0.5 + (b.x - 0.5) / z, y: 0.5 + (b.y - 0.5) / z, w: b.w / z, h: b.h / z });
function grabSmall() {
  const image = vision.source() ?? $('cam'), w = image.videoWidth ?? image.width, h = image.videoHeight ?? image.height, side = Math.min(w, h), shown = eye.shown;
  if (!side || shown - small.at < 30 || small.cost > 5 || !vision.result.boxes.length || performance.now() - vision.result.time > 1500) return false; // だれも見えていない間は読まない
  const t = performance.now(); small.at = shown;
  small.ctx ??= Object.assign(document.createElement('canvas'), { width: SIZE, height: SIZE }).getContext('2d', { willReadFrequently: true });
  small.ctx.drawImage(image, (w - side) / 2, (h - side) / 2, side, side, 0, 0, SIZE, SIZE); follower.push(gray(small.ctx.getImageData(0, 0, SIZE, SIZE).data), shown);
  if (small.n++ > 5) small.cost += (performance.now() - t - small.cost) * 0.1; // 初回は準備で遅い
  return true;
}
function stick(fresh) {
  if (!grabSmall() && !fresh) return;
  for (const b of tracker.now(eye.shotAt(eye.shown), eye.focal * vision.zoom, eye.shown)) {
    if (!b.mark || Math.abs(b.x + b.w / 2 - 0.5) > 0.3 + b.w / 2) continue; // 照準から離れた人は追わない
    const p = flat(b, vision.zoom), f = follower.find(b.mark.look, p.x - b.mark.x, p.y - b.mark.y, 0.06);
    if (f?.ok) b.mark.fix = [f.dx - (p.x - b.mark.x), f.dy - (p.y - b.mark.y)];
  }
}
function startView() {
  eye.start(); tracker.reset(); follower.reset(); small.at = -Infinity; tracked = null; vision.clock = () => eye.shown; vision.source = () => backdrop.image;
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
  if (r !== tracked && Number.isFinite(r.shown)) { tracked = r; tracker.see(r.boxes, eye.shotAt(r.shown), eye.focal * r.zoom, r.shown); for (const b of r.boxes) { const f = flat(b, r.zoom), look = follower.cut(f, r.shown); b.key = ++boxKey; b.mark = look && { look, x: f.x, y: f.y, fix: [0, 0] }; } stick(true); } else stick(false);
  if (!vision.fresh().length) return [];
  return tracker.now(eye.view, eye.focal * vision.zoom, eye.shown).map((b) => { if (b.mark) { b.x += b.mark.fix[0] * vision.zoom; b.y += b.mark.fix[1] * vision.zoom; } return b; });
}

/** 照準の先にいる人と、それが誰か。2人のときは必ず相手、3人以上は位置と服装から決める。 */
const identify = (box) => { const rivals = others(); if (box.verdict && box.verdict !== 'ok') return null; return rivals.length === 1 ? rivals[0] : player(box.who); };
const foe = (p) => !!p?.alive && sideOf(p, S.mode) !== sideOf(me(), S.mode);
function acquire(id = S.weapon) {
  const target = findTarget(people(), WEAPONS[id].tolerance, vision.zoom, aimPoint());
  if (!target) { S.aimedId = null; return null; }
  const p = identify(target.box);
  S.aimedId = p?.id ?? null;
  target.id = p?.id;
  target.enemy = foe(p);
  target.label = target.box.verdict === 'stranger' ? '参加者以外' : !p ? '判別中' : !p.alive ? `${p.name} 退場` : !target.enemy ? `${p.name} 味方` : target.zone === 'head' ? `${p.name} HEAD` : p.name;
  return target;
}
function practiceHit(m) {
  if (S.foeHp <= 0) return;
  const dmg = S.oneHead && m.zone === 'head' ? S.foeHp : damageFor(m.weapon, m.zone, m.size, m.boost), hp = Math.max(0, S.foeHp - dmg);
  onFoeHp({ hp, zone: m.zone, dmg });
  if (hp === 0) { S.score.p0 = (S.score.p0 ?? 0) + 1; earn(REWARD.practiceKill); hype.onKill('練習相手', m.zone === 'head'); renderHud(); later(() => { S.foeHp = MAX_HP; }, 1200); }
}
function hitMark(zone) {
  const head = zone === 'head', el = $('marker'); el.className = head ? 'head' : ''; void el.offsetWidth; el.classList.add('show');
  (head ? sfx.head : sfx.hit)(S.combo); haptic(head ? 'head' : 'hit'); hype.onHit(head);
}
function onFoeHp(m) {
  S.foeHp = Math.min(MAX_HP, Math.max(0, Number(m.hp) || 0));
  const dmg = Math.min(200, Math.max(0, Number(m.dmg) || 0)); hype.stats.dmg += Math.round(dmg); showDamage(m);
  if (performance.now() < S.vampUntil && S.hp > 0 && S.hp < MAX_HP) { S.hp = Math.min(MAX_HP, S.hp + Math.round(dmg * 0.3)); renderHud(); }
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
  const one = S.oneHead && m.zone === 'head', plain = damageFor(m.weapon, m.zone, m.size, m.boost === true), dmg = plain && one ? S.armor || S.hp : plain;
  if (!dmg) return;
  const armored = S.armor > 0;
  ({ hp: S.hp, armor: S.armor } = one ? headshot(S.hp, S.armor) : applyDamage(S.hp, S.armor, dmg));
  toHost({ t: 'hp', to: m.from, hp: S.hp, dmg, armored, zone: ['head', 'blast'].includes(m.zone) ? m.zone : 'body' });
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
const motion = watchSteps(() => {
  if (S.drill === 'zombie' && S.phase === 'fight' && S.hp > 0) { const go = training.walk(STEP_METERS); if (go) { party.walked(); walkMission(); } }
  if (!moving() || S.drill) return; locator.walked(S.myId, STEP_METERS); meters += STEP_METERS; walkMission(); addProgress(STEP_METERS / CHEST_METERS); });
const walkMission = () => { walked += STEP_METERS; if (walked >= 10) { walked -= 10; hype.mission('walk', 10); } };
let walked = 0, chestTick = 0, sensorShown = false;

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
  const now = performance.now(), until = now + EFFECT_MS, all = id === 'legend';
  if (all) S.hp = MAX_HP; else if (id === 'medkit') S.hp = Math.min(MAX_HP, S.hp + 40);
  if (all || id === 'armor') S.armor = 50;
  if (all || id === 'boost') S.boostUntil = until;
  if (id === 'rapid') S.rapidUntil = until;
  if (id === 'regen') { S.regen = 60; S.regenAt = now; }
  if (id === 'steady') S.steadyUntil = now + 20000;
  if (id === 'vamp') S.vampUntil = until;
  if (id === 'radar') S.radarUntil = now + 12000;
  if (id === 'refill') { for (const w of [...S.slots, S.special].filter(Boolean)) S.ammo[w] = WEAPONS[w].mag; S.reloading = 0; }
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
  if (S.opening && now >= S.opening) { S.opening = 0; if (canAct()) { applyLoot(drawLoot(Math.random, { hp: S.hp, armor: S.armor, special: S.special, radar: S.locating }, deck(), items())); hype.mission('chest'); } }
  if (S.regen && S.phase === 'fight' && S.hp > 0 && now - S.regenAt > 500) { S.regenAt = now; const n = Math.min(3, S.regen); S.regen -= n; if (S.hp < MAX_HP) { S.hp = Math.min(MAX_HP, S.hp + n); renderHud(); } }
  const left = (t) => Math.ceil((t - now) / 1000);
  const text = [now < S.boostUntil && `強化弾 ${left(S.boostUntil)}秒`, now < S.rapidUntil && `速射 ${left(S.rapidUntil)}秒`, now < S.steadyUntil && `安定 ${left(S.steadyUntil)}秒`, now < S.vampUntil && `吸血 ${left(S.vampUntil)}秒`, now < S.radarUntil && `索敵 ${left(S.radarUntil)}秒`, S.regen > 0 && S.hp > 0 && `再生 +${S.regen}`].filter(Boolean).join('  ');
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
    if (S.role !== 'solo' && d.kind !== 'zombie') {
      const r = range ? party.rival : S.players.filter((p) => p.id !== S.myId).map((p) => ({ name: p.name, score: S.score[p.id] ?? 0 })).sort((a, b) => b.score - a.score)[0] ?? { name: '', score: 0 };
      $('myName').textContent = S.myName; $('myScore').textContent = range ? Math.round(d.score) : S.score[S.myId] ?? 0; $('foeName').textContent = r.name; $('foeScore').textContent = r.score; return;
    }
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
let loopedAt = 0;
function loop() {
  if (S.phase !== 'scan' && $('hud').hidden) { looping = false; return; }
  requestAnimationFrame(loop); // 先に予約する。途中で失敗しても画面が固まらない
  if (S.phase === 'scan') { tickScan(); return; }
  const now = performance.now(); if (now - loopedAt < 10) return; loopedAt = now; // 120Hzの画面でも60回まで
  if (S.reloading && now >= S.reloading) { S.reloading = 0; S.ammo[S.weapon] = WEAPONS[S.weapon].mag; haptic('reload'); renderHud(); }
  if (S.drill) tickDrill(now); else tickChest(now);
  if (S.role) tickKick(now);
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
  recognize(); tickMap(now);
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
$('quit').onclick = () => { if (S.drill && S.role === 'solo') leaveDrill(); else if (S.role === 'solo' || confirm(S.role === 'host' ? '部屋を閉じると全員の対戦が終わります。閉じますか?' : '対戦をやめて部屋を出ますか?')) backHome(); };
for (const t of ['touchmove', 'gesturestart', 'dblclick', 'contextmenu']) document.addEventListener(t, (e) => { if (document.body.classList.contains('live')) e.preventDefault(); }, { passive: false });
addEventListener('resize', () => { if (!$('hud').hidden) gunView?.resize(); });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { S.firing = false; S.burstLeft = 0; return; }
  if (!S.role && !stopQr) return;
  if (S.role !== 'cam' && !stopQr && !vision.stream) { voice.revive().catch(() => {}); unlockAudio(); keepAwake(); return; } // 休ませている間は開かない
  voice.revive().catch(() => {});
  unlockAudio(); keepAwake(); // 電話などから戻ると、音もカメラも止まっていることがある
  vision.openCamera(prefs.camera).then(() => $('cam').play()).catch((e) => { if (!$('lobby').hidden) message(e.message); });
});
openHome(); hype.renderRank();
setupInstall();
if (params.has('debug')) window.__game = { small, S, faces, faceMemory, people, eyes, watch, hype, hearEye, relay, vision, net, locator, voice, training };
