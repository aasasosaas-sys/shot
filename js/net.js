// スマホ同士を直接つなぐ(WebRTC)。部屋を作った人が中継役になる星形の接続。
// 接続相手を探すところだけPeerJSの公開サーバーを使う。
/* global Peer */
const PREFIX = 'arsabage-v6-';

function options() {
  // 開発用: ?broker=9000 で手元のPeerServerを使う(localhost限定)
  const port = Number(new URLSearchParams(location.search).get('broker'));
  if (port) return { host: 'localhost', port, path: '/', secure: false };
  // 別々の回線どうしでは、まず直接つなぎ、だめならPeerJSの公開中継サーバーを通す。UDPが塞がれた回線のためにTCPも試す
  const relay = ['eu-0', 'us-0'].flatMap((s) => [`turn:${s}.turn.peerjs.com:3478`, `turn:${s}.turn.peerjs.com:3478?transport=tcp`]);
  return { config: { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }, { urls: relay, username: 'peerjs', credential: 'peerjsp' }], sdpSemantics: 'unified-plan' } };
}

const MESSAGES = {
  'peer-unavailable': '部屋が見つかりません。コードと、相手が部屋を開いたままかを確認してください。',
  'unavailable-id': '部屋コードが重なりました。もう一度お試しください。',
  'browser-incompatible': 'このブラウザは通信対戦に対応していません。',
};
const toError = (e) => new Error(MESSAGES[e?.type] ?? '接続サーバーにつながりませんでした。通信状況を確認してください。');

/** イベント: joined / left / message / call(音声の呼び出し)。detail.idは相手の番号(参加者から見た部屋主は'p0')。 */
export class Net extends EventTarget {
  conns = new Map();
  peer = null;
  nextId = 1;
  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }

  open(id) {
    this.close();
    return new Promise((resolve, reject) => {
      const peer = this.peer = id ? new Peer(id, options()) : new Peer(options());
      peer.on('open', () => resolve(peer));
      peer.on('call', (call) => this.emit('call', call));
      // 中継サーバーが無反応のまま待たせ続けない
      const timer = setTimeout(() => { reject(new Error('接続用のサーバーから返事がありません。通信状況を確認して、もう一度押してください。')); if (!peer.open) peer.destroy(); }, 15000);
      peer.on('open', () => clearTimeout(timer)); peer.on('error', () => clearTimeout(timer));
      peer.on('error', (e) => { reject(toError(e)); this.emit('peererror', toError(e)); });
      // 紹介サーバーだけ切れても対戦は続く。後から参加できるよう繋ぎ直す
      peer.on('disconnected', () => setTimeout(() => { if (this.peer === peer && !peer.destroyed && peer.disconnected) peer.reconnect(); }, 1500));
    });
  }

  /** refuse() は受け入れられないとき理由を返す。 */
  async host(code, refuse) {
    const peer = await this.open(PREFIX + code);
    this.nextId = 1;
    peer.on('connection', (conn) => {
      const reason = refuse(this.conns.size, conn.metadata?.cam === true);
      if (reason) {
        conn.on('open', () => { conn.send({ t: 'refused', reason }); setTimeout(() => conn.close(), 500); });
        return;
      }
      this.attach(conn, `p${this.nextId++}`);
    });
  }

  /** cam: 監視カメラ役として入る。 */
  async join(code, cam = false) {
    const peer = await this.open();
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('相手のスマホにつながりませんでした。Wi-Fiとモバイル通信を切り替えて、もう一度お試しください。同じ場所にいるなら、全員を同じWi-Fiにつなぐと確実です。')), 25000);
      this.addEventListener('peererror', (e) => { clearTimeout(timer); reject(e.detail); }, { once: true });
      const conn = peer.connect(PREFIX + code, { reliable: true, metadata: { cam } });
      this.attach(conn, 'p0');
      conn.on('open', () => { clearTimeout(timer); resolve(); });
    });
  }

  attach(conn, id) {
    this.conns.set(id, conn);
    let last = performance.now(), lastBeat = last;
    const drop = () => {
      clearInterval(beat);
      if (this.conns.get(id) !== conn) return;
      this.conns.delete(id);
      conn.close();
      this.emit('left', { id });
    };
    const beat = setInterval(() => {
      const now = performance.now();
      if (now - lastBeat > 4500) last = now; // 自分の画面が止まっていただけなら、相手のせいにしない
      lastBeat = now;
      if (conn.open) conn.send({ t: 'ping' });
      if (now - last > (conn.open ? 9000 : 20000)) drop();
    }, 2000);
    conn.on('open', () => { last = performance.now(); this.emit('joined', { id }); });
    conn.on('data', (m) => {
      last = performance.now();
      if (m && typeof m === 'object' && m.t !== 'ping' && this.conns.get(id) === conn) this.emit('message', { id, m });
    });
    conn.on('close', drop);
    conn.on('error', drop);
  }

  /** 接続から分かる、相手の接続番号。 */
  peerOf(id) { return this.conns.get(id)?.peer ?? ''; }

  send(id, m) { const c = this.conns.get(id); if (c?.open) c.send(m); }
  broadcast(m) { for (const id of this.conns.keys()) this.send(id, m); }

  close() {
    const { conns, peer } = this;
    this.conns = new Map(); this.peer = null;
    for (const c of conns.values()) c.close();
    peer?.destroy();
  }
}
