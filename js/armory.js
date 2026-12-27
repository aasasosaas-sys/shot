// ホームの展示台と、武器庫(装備・見た目・宝箱・ガチャ)。
import { WEAPONS, BASE_WEAPONS, LOOT, ITEMS, ITEMS_MIN, weaponStats } from './rules.js';
import { SKINS, CHEST_WEAPONS, RARITY, PRICE, PRICE_TEN, PITY, DECK_MAX, restore, draw, toggleDeck, toggleItem, equipSlot } from './collection.js';
import { setThumbnail, thumbUrl } from './thumbs.js';
import { sfx, unlockAudio } from './audio.js';

const $ = (id) => document.getElementById(id);
const KEY = 'arsabage.collection';
let data = restore((() => { try { return localStorage.getItem(KEY); } catch { return null; } })());
let view = null, loading = null; // 3Dの銃。画面が出てから読み込む
let staged = null, busy = false, shown = data.loadout[0], slot = 0, tab = 'gear';

function save(next) {
  data = next;
  try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { /* プライベートモード */ }
  for (const el of document.querySelectorAll('.coins')) el.textContent = data.coins.toLocaleString('ja-JP');
}
export const deck = () => data.deck;
export const items = () => data.items;
export const loadout = () => data.loadout;
export const skinOf = (weapon) => data.skins[weapon] ?? 'standard';
export const earn = (coins) => save({ ...data, coins: data.coins + coins });

const el = (tag, cls = '', text = '') => { const x = document.createElement(tag); if (cls) x.className = cls; if (text !== '') x.textContent = text; return x; };

/** 武器や見た目のカード。 */
function card({ name, weapon, skin, rarity, sub, on = false, locked = false, badge, click }) {
  const b = el('button', `card${rarity ? ` r-${rarity}` : ''}`), img = el('img');
  b.type = 'button'; b.disabled = locked; b.setAttribute('aria-pressed', on);
  setThumbnail(img, weapon, skin); b.append(img, el('b', '', name));
  b.append(el('small', '', locked ? '未入手' : sub ?? ''));
  if (rarity) b.append(el('i', 'rarity', rarity));
  if (badge) b.append(el('i', 'badge', badge));
  b.onclick = click;
  return b;
}

/* ---------- 展示台 ---------- */
/** 3Dの表示器を読み込む。1つだけ作り、画面の間で移して使う(スマホではWebGLを複数持つと重い)。 */
export const loadGun = () => (loading ??= Promise.all([import('./gun.js'), document.fonts?.load('600 40px "Saira Condensed"').catch(() => {})]).then(async ([m]) => { const v = m.gunView(); await v.ready; v.setWeapon(...current); await v.compile(); return (view = v); })
  .catch((e) => { loading = null; console.error(e); throw new Error('銃の表示を読み込めませんでした。通信状況を確認して、もう一度お試しください。'); }));
/** 3Dの準備ができるまでは、焼いてある画像を見せる。 */
function display(weapon, skin) { $('stageStill').src = thumbUrl(weapon, skin); view?.setWeapon(weapon, skin); current = [weapon, skin]; }
let current = ['rifle', 'standard'];
function showStats(id) {
  $('stageStats').replaceChildren(...Object.entries(weaponStats(id)).map(([k, v]) => { const d = el('div'), bar = el('i'); bar.style.setProperty('--v', v); d.append(el('span', '', k), bar); return d; }));
}
function showOnStage() {
  const w = WEAPONS[shown], skin = SKINS[skinOf(shown)];
  display(shown, skinOf(shown));
  $('stageName').textContent = w.name; $('stageSkin').textContent = skin.name;
  showStats(shown);
}
let touchedAt = 0;
for (const t of ['pointerdown', 'scroll', 'keydown']) addEventListener(t, () => { touchedAt = performance.now(); }, { passive: true, capture: true });
export function openStage() {
  touchedAt = performance.now();
  if (staged) return;
  const run = staged = {};
  const begin = () => loadGun().then((v) => {
    if (staged !== run) return;
    v.mount($('stage')); v.setWeapon(...current);
    let first = true;
    const frame = () => {
      if (staged !== run) return;
      requestAnimationFrame(frame);
      if (performance.now() - touchedAt > 20000 && !v.chestAt) return; // 触っていなければ止めて、電池を節約する
      if ($('stage').getBoundingClientRect().bottom < 0) return; // 画面の外に送られている間は描かない
      v.renderStage();
      if (first) { first = false; $('stageWrap').classList.add('ready'); }
    };
    requestAnimationFrame(frame);
  }, () => { /* 画像のまま使える */ });
  if (view) begin(); else setTimeout(begin, 150); // 先に画面を出す
}
export const closeStage = () => { staged = null; };
{
  let x = null; const s = $('stage');
  s.addEventListener('pointerdown', (e) => { x = e.clientX; if (view) view.held = true; try { s.setPointerCapture(e.pointerId); } catch { /* 合成イベント */ } });
  s.addEventListener('pointermove', (e) => { if (x === null || !view) return; const d = (e.clientX - x) * 0.011; x = e.clientX; view.turn -= d; view.drag = -d * 30; });
  for (const t of ['pointerup', 'pointercancel']) s.addEventListener(t, () => { x = null; if (view) view.held = false; });
}

export function openHome() {
  view?.closeChest(); shown = data.loadout[0]; openStage(); showOnStage();
  $('slots').replaceChildren(...data.loadout.map((w, i) => {
    const b = card({ name: WEAPONS[w].name, weapon: w, skin: skinOf(w), sub: i ? 'サブ' : 'メイン' });
    b.onclick = () => $('toArmory').dispatchEvent(new CustomEvent('open', { detail: i }));
    return b;
  }));
}

/* ---------- 武器庫 ---------- */
export function openArmory(at = 0, which = 'gear') { slot = at; shown = data.loadout[at]; tab = which; $('prizes').replaceChildren(); openStage(); render(); }

function render() {
  for (const b of document.querySelectorAll('[data-tab]')) b.setAttribute('aria-selected', b.dataset.tab === tab);
  for (const p of document.querySelectorAll('[data-pane]')) p.hidden = p.dataset.pane !== tab;
  showOnStage();
  if (tab === 'gear') {
    $('slotPick').replaceChildren(...['メイン', 'サブ'].map((t, i) => { const b = el('button', '', t); b.type = 'button'; b.append(el('small', '', WEAPONS[data.loadout[i]].name)); b.setAttribute('aria-pressed', slot === i); b.onclick = () => { slot = i; shown = data.loadout[i]; render(); }; return b; }));
    $('gearList').replaceChildren(...BASE_WEAPONS.map((id) => card({ name: WEAPONS[id].name, weapon: id, skin: skinOf(id), sub: `弾${WEAPONS[id].mag} 威力${WEAPONS[id].body}`, on: data.loadout[slot] === id, badge: data.loadout[1 - slot] === id ? (slot ? 'メイン' : 'サブ') : '', click: () => { save(equipSlot(data, slot, id)); shown = id; render(); } })));
  } else if (tab === 'skin') {
    const mine = Object.keys(WEAPONS).filter((id) => !WEAPONS[id].limited || data.owned.includes(`weapon:${id}`)), sel = $('skinWeapon');
    sel.replaceChildren(...mine.map((id) => new Option(WEAPONS[id].name, id, false, id === shown)));
    sel.onchange = () => { shown = sel.value; render(); };
    $('skinList').replaceChildren(...Object.entries(SKINS).map(([id, s]) => card({ name: s.name, weapon: shown, skin: id, rarity: s.rarity, on: skinOf(shown) === id, locked: !!s.rarity && !data.owned.includes(`skin:${id}`), click: () => { save({ ...data, skins: { ...data.skins, [shown]: id } }); render(); } })));
    const all = Object.keys(SKINS).length, have = Object.entries(SKINS).filter(([id, s]) => !s.rarity || data.owned.includes(`skin:${id}`)).length;
    $('skinCount').textContent = `${have} / ${all}`;
  } else if (tab === 'chest') {
    $('deckCount').textContent = `${data.deck.length} / ${DECK_MAX}`; $('itemCount').textContent = `${data.items.length} / ${ITEMS.length}`;
    $('itemList').replaceChildren(...ITEMS.map((id) => { const b = el('button', 'item'), on = data.items.includes(id); b.type = 'button'; b.setAttribute('aria-pressed', on); b.append(el('b', '', LOOT[id].name), el('small', '', LOOT[id].note)); b.onclick = () => { const next = toggleItem(data, id); $('itemNote').textContent = next === data ? `最低${ITEMS_MIN}種類は残してください。` : ''; save(next); render(); }; return b; }));
    $('deckList').replaceChildren(...Object.entries(CHEST_WEAPONS).map(([id, rarity]) => {
      const on = data.deck.includes(id), owned = data.owned.includes(`weapon:${id}`), w = WEAPONS[id];
      return card({ name: w.name, weapon: id, skin: skinOf(id), rarity, sub: `弾${w.mag} 威力${w.body}`, on, locked: !owned, badge: on ? '投入中' : '', click: () => { shown = id; const next = toggleDeck(data, id); $('deckNote').textContent = next === data ? `入れられるのは${DECK_MAX}つまでです。先にどれかを外してください。` : ''; save(next); render(); } });
    }));
  } else {
    $('draw1').disabled = busy || data.coins < PRICE; $('draw10').disabled = busy || data.coins < PRICE_TEN;
    $('pity').textContent = `あと${PITY - data.sinceSSR}回以内にSSR確定`;
  }
}
for (const b of document.querySelectorAll('[data-tab]')) b.onclick = () => { if (busy) return; tab = b.dataset.tab; if (tab !== 'skin' && tab !== 'gear') shown = tab === 'chest' ? data.deck[0] ?? shown : shown; if (tab === 'gear') shown = data.loadout[slot]; $('deckNote').textContent = $('itemNote').textContent = ''; render(); };

async function pull(count) {
  unlockAudio();
  const result = draw(data, count);
  if (!result || busy) return;
  busy = true;
  save(result.collection); // 演出の途中で閉じても失われないよう、先に保存する
  $('prizes').replaceChildren(); render();
  const order = ['N', 'R', 'SR', 'SSR'], best = result.results.reduce((a, r) => (order.indexOf(r.rarity) > order.indexOf(a.rarity) ? r : a));
  $('menu').dataset.reveal = best.rarity; // 一番良いものの色で展示台が光る
  sfx.open(); view?.openChest(1500);
  await new Promise((r) => setTimeout(r, 1750));
  busy = false;
  if ($('armory').hidden) return; // 演出の途中で戻った
  view?.closeChest();
  (order.indexOf(best.rarity) > 1 ? sfx.win : sfx.loot)();
  const show = (r) => { const [kind, name] = r.id.split(':'); return kind === 'skin' ? { weapon: data.loadout[0], skin: name, name: SKINS[name].name } : { weapon: name, skin: skinOf(name), name: WEAPONS[name].name }; };
  $('prizes').replaceChildren(...result.results.map((r, i) => {
    const c = card({ ...show(r), rarity: r.rarity, sub: r.isNew ? (r.id.startsWith('skin') ? '見た目' : '限定武器') : `重複 +${r.refund}`, badge: r.isNew ? 'NEW' : '' });
    c.style.setProperty('--i', i); c.onclick = () => stageItem(show(r));
    return c;
  }));
  render(); stageItem(show(best));
  setTimeout(() => { if (!busy) delete $('menu').dataset.reveal; }, 1600);
}
/** 当たったものを展示台に飾る(装備は変えない)。 */
function stageItem({ weapon, skin, name }) { showStats(weapon); display(weapon, skin); $('stageName').textContent = name; $('stageSkin').textContent = weapon === 'rifle' || SKINS[skin].name !== name ? SKINS[skin].name : WEAPONS[weapon].name; }

$('draw1').onclick = () => pull(1);
$('draw10').onclick = () => pull(10);
$('odds').replaceChildren(...Object.entries(RARITY).map(([r, { odds }]) => { const s = el('span', `r-${r}`); s.append(el('b', '', r), `${odds}%`); return s; }));
addEventListener('resize', () => { if (staged) view?.resize(); });
save(data);
