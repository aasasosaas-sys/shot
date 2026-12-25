// ボイスチャット。参加した人どうしを1対1の音声でつなぐ(声は部屋主を経由しない)。
import { silentTrack } from './audio.js';
import { prefs } from './prefs.js';

const RETRY_MS = 12000; // つながらない呼び出しをやり直すまで

export class Voice {
  constructor(net) {
    this.net = net;
    this.on = false; this.muted = false; this.listenOnly = false;
    this.track = null;
    this.links = new Map();   // 相手のpeer番号 → {call, track, audio, since, live}
    this.waiting = new Map(); // 名簿が届く前に来た呼び出し
    net.addEventListener('call', ({ detail: call }) => {
      if (!this.on) { call.close(); return; }
      this.waiting.set(call.peer, { call, since: performance.now() });
      this.sync(this.members);
    });
    // 自動再生を止められたときは、次に画面を触ったときに鳴らす
    addEventListener('pointerdown', () => { for (const l of this.links.values()) if (l.audio.srcObject && l.audio.paused) l.audio.play().catch(() => {}); });
  }
  members = [];

  /** 必ずボタン操作の中から呼ぶ。マイクを使えなければ、聞くだけで参加する。 */
  async start() {
    const ticket = this.ticket = {};
    const mic = await this.#microphone();
    if (this.ticket !== ticket) { mic?.stop(); return false; } // 待つ間に部屋を出た
    this.listenOnly = !mic; this.track = mic ?? silentTrack();
    if (!this.track) throw new Error('このブラウザではボイスチャットを使えません。');
    this.muted = false; this.on = true;
    return true;
  }
  async #microphone() {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: false, audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      return s.getAudioTracks()[0] ?? null;
    } catch { return null; }
  }
  stop() {
    this.ticket = null; this.on = false; this.members = [];
    for (const peer of [...this.links.keys()]) this.#drop(peer);
    for (const { call } of this.waiting.values()) call.close();
    this.waiting.clear();
    this.track?.stop(); this.track = null;
  }
  /** 電話などでマイクが止められていたら、取り直して差し替える。 */
  async revive() {
    if (!this.on || this.listenOnly || this.track?.readyState === 'live') return;
    const ticket = this.ticket, mic = await this.#microphone();
    if (!mic) return;
    if (this.ticket !== ticket || !this.on) { mic.stop(); return; }
    this.track = mic;
    for (const l of this.links.values()) {
      const old = l.track; l.track = mic.clone(); l.track.enabled = old.enabled; old.stop();
      l.call.peerConnection?.getSenders().find((s) => s.track === old || s.track?.kind === 'audio')?.replaceTrack(l.track).catch(() => {});
    }
  }

  /** つなぐ相手を名簿に合わせる。members: [{id, peer, heard}]。heardは自分の声を届けてよい相手か。 */
  sync(members) {
    this.members = members;
    const mine = this.net.peer?.id, now = performance.now();
    if (!this.on || !mine) return;
    for (const [peer, l] of this.links) if (!members.some((m) => m.peer === peer) || (!l.live && now - l.since > RETRY_MS)) this.#drop(peer);
    for (const [peer, w] of this.waiting) {
      if (members.some((m) => m.peer === peer)) { this.waiting.delete(peer); this.#drop(peer); this.#link(peer, w.call, true); }
      else if (now - w.since > RETRY_MS) { this.waiting.delete(peer); w.call.close(); }
    }
    for (const { peer, heard } of members) {
      // 同時にかけ合わないよう、番号の小さいほうからかける
      if (!this.links.has(peer) && mine < peer && !this.net.peer.disconnected) this.#link(peer);
      const l = this.links.get(peer);
      if (l) { l.track.enabled = heard && !this.muted; l.audio.volume = prefs.voice; }
    }
  }
  #link(peer, call = null, answer = false) {
    const track = this.track.clone(), stream = new MediaStream([track]);
    track.enabled = false; // 届けてよい相手か確かめてから声を流す
    if (answer) call.answer(stream); else call = this.net.peer.call(peer, stream);
    if (!call) { track.stop(); return; }
    const audio = new Audio(); audio.autoplay = true; audio.setAttribute('playsinline', '');
    const link = { call, track, audio, since: performance.now(), live: false };
    this.links.set(peer, link);
    call.on('stream', (s) => { if (audio.srcObject === s) return; audio.srcObject = s; audio.play().catch(() => {}); });
    const lost = () => { if (this.links.get(peer) === link) this.#drop(peer); };
    call.on('close', lost); call.on('error', lost);
  }
  #drop(peer) {
    const l = this.links.get(peer);
    if (!l) return;
    this.links.delete(peer);
    l.audio.srcObject = null; l.track.stop(); l.call.close();
  }

  /** いま声が届いている相手のpeer番号。ついでに接続の生死も確かめる。 */
  speaking() {
    const out = [];
    for (const [peer, l] of this.links) {
      const pc = l.call.peerConnection, state = pc?.iceConnectionState;
      if (state === 'connected' || state === 'completed') l.live = true;
      else if (l.live) { l.live = false; l.since = performance.now(); } // 切れたら、しばらく待ってかけ直す
      const level = pc?.getReceivers?.()[0]?.getSynchronizationSources?.()[0]?.audioLevel ?? 0;
      if (l.live && level > 0.02) out.push(peer);
    }
    return out;
  }
  connected(peer) { return this.links.get(peer)?.live === true; }
}
