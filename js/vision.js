// カメラと人物検出。
import { DETECTION_MAX_AGE_MS } from './rules.js';
import { standalone, isApple, browserName } from './browser.js';
import { readSignature } from './identity.js';

const INPUT = 384;
/** カメラに求める大きさ。人の検出は縮めた画像で行うので、上げても判定は重くならない。 */
const CAMERA = { max: [3840, 2160, 30], high: [1920, 1080, 60], light: [1280, 720, 30] };

export class Vision {
  constructor(video) {
    this.video = video;
    this.zoom = 1;
    this.readColors = false; // 3人以上のときだけ服の色を読む
    this.result = { boxes: [], time: -Infinity, zoom: 1 };
    // 色を読むときだけ、読み出しの速いキャンバスを使う。ふだんはGPUに置いたまま渡すほうが軽い
    const surface = (o) => Object.assign(document.createElement('canvas'), { width: INPUT, height: INPUT }).getContext('2d', o);
    this.ctxs = { read: surface({ willReadFrequently: true }), plain: surface() };
    this.ctx = this.ctxs.plain;
    this.latency = 100; // 撮影から検出結果が届くまでの平均(ms)
    this.busy = false;
    this.running = null;
    this.grow = 1; // 映像を広げて表示している倍率
    this.clock = () => performance.now(); // 画面に出ているコマの時刻
    this.shown = 0;
    this.source = () => null; // 表示中のコマを描いたキャンバス。あれば、videoの代わりに使う
  }

  async openCamera(quality = 'high') {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('このブラウザではカメラを使えません。SafariかChromeで、https:// のページを開いてください。');
    if (this.stream?.getVideoTracks()[0]?.readyState === 'live' && this.quality === quality) return;
    this.closeCamera();
    try {
      const ask = ([width, height, rate]) => navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: width }, height: { ideal: height }, frameRate: { ideal: rate } } });
      // 高い画質で開けない端末では、下げて開き直す
      this.stream = await ask(CAMERA[quality] ?? CAMERA.high).catch((e) => { if (e.name === 'NotAllowedError') throw e; return ask(CAMERA.light); });
      this.quality = quality;
    } catch (e) {
      throw new Error(e.name === 'NotAllowedError'
        ? `カメラが許可されていません。${standalone() && !isApple() ? `${browserName()}本体を開き、右上のメニューの「設定」→「サイトの設定」→「カメラ」で許可して` : 'ブラウザのサイト設定でカメラを許可して'}から、もう一度押してください。`
        : 'カメラを開けませんでした。ほかのアプリがカメラを使っていないか確認してください。');
    }
    const track = this.stream.getVideoTracks()[0], can = track.getCapabilities?.() ?? {}, advanced = {};
    for (const k of ['focusMode', 'exposureMode', 'whiteBalanceMode']) if (can[k]?.includes?.('continuous')) advanced[k] = 'continuous';
    if (Object.keys(advanced).length) track.applyConstraints({ advanced: [advanced] }).catch(() => { /* 自動のまま使う */ });
    this.video.srcObject = this.stream;
    // まれに映像が始まらないまま止まる。待たせ続けずに、やり直せるようにする
    let timer; const slow = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('カメラの映像が始まりませんでした。もう一度押してください。')), 12000); });
    try { await Promise.race([this.video.play(), slow]); } catch (e) { this.closeCamera(); throw e; } finally { clearTimeout(timer); }
  }

  loadModel(cpu) {
    this.ready ??= new Promise((resolve, reject) => {
      const fail = (m) => { this.ready = null; reject(new Error(`人物検出を読み込めませんでした。通信状況を確認してページを再読み込みしてください。(${m})`)); };
      this.worker = new Worker(new URL('./detector.worker.js', import.meta.url), { type: 'module' });
      this.worker.onerror = (e) => fail(e.message ?? 'worker');
      this.worker.onmessage = ({ data }) => {
        if (data.type === 'ready') resolve(data.delegate);
        else if (data.type === 'error') fail(data.message);
        else {
          // canvasには判定に使った画像がまだ残っているので、同じ瞬間の服の色を読める
          if (this.ctx === this.ctxs.read) for (const b of data.boxes) b.sig = readSignature(this.ctx, b);
          data.shown = this.shown; this.result = data; this.busy = false;
          this.latency += (performance.now() - data.time - this.latency) * 0.3;
        }
      };
      this.worker.postMessage({ type: 'init', cpu });
    });
    return this.ready;
  }

  /** 使わない間はカメラを止める(電池と、カメラ使用中の表示のため)。 */
  closeCamera() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null; this.video.srcObject = null;
  }

  start() {
    if (this.running) return;
    const run = this.running = {}; // 止めてすぐ始めても、二重に動かない
    let last = 0;
    const tick = async () => {
      if (this.running !== run) return;
      const { video } = this;
      // 速い端末では1秒に約28回、それ以外は20回まで。それ以上は電池と熱の無駄になる
      if (!this.busy && performance.now() - last > (this.latency < 45 ? 34 : 48) && video.videoWidth && !document.hidden) {
        this.busy = true;
        const zoom = this.zoom;
        const time = last = performance.now();
        const image = this.source() ?? video, iw = image.videoWidth ?? image.width, ih = image.videoHeight ?? image.height, side = Math.min(iw, ih) / zoom;
        try {
          this.ctx = this.readColors ? this.ctxs.read : this.ctxs.plain;
          this.shown = this.clock();
          this.ctx.drawImage(image, (iw - side) / 2, (ih - side) / 2, side, side, 0, 0, INPUT, INPUT);
          const bitmap = await createImageBitmap(this.ctx.canvas);
          this.worker.postMessage({ type: 'frame', bitmap, time, zoom }, [bitmap]);
        } catch { this.busy = false; }
      }
      setTimeout(tick, 6);
    };
    tick();
  }
  stop() { this.running = null; }

  /** 直近の検出結果。ズームを切り替えた直後の古い座標は使わない。 */
  fresh() {
    const r = this.result;
    // 遅い端末では次の結果が届くまで有効にする
    const maxAge = Math.min(1500, Math.max(DETECTION_MAX_AGE_MS, this.latency * 2.5));
    return performance.now() - r.time < maxAge && r.zoom === this.zoom ? r.boxes : [];
  }

  /** 検出枠(切り出し座標)を画面座標に直す。 */
  toScreen(b, W, H) {
    const { videoWidth: vw, videoHeight: vh } = this.video;
    const side = Math.min(vw, vh) * Math.max(W / vw, H / vh) * this.grow;
    return { x: W / 2 + (b.x - 0.5) * side, y: H / 2 + (b.y - 0.5) * side, w: b.w * side, h: b.h * side };
  }
}
