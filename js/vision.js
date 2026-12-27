// カメラと人物検出。
import { freshFor } from './judge.js';
import { standalone, isApple, browserName } from './browser.js';
import { readSignature } from './identity.js';
import { mergeBoxes } from './field.js';
import { choose, shrink, wantsCloser, CLOSER } from './boxes.js';

const INPUT = 448; // 検出に渡す画像の大きさ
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
    this.closer = false; // 次は、照準のまわりを拡大して調べる
    this.before = { boxes: [], time: -Infinity, zoom: 1 }; // 直前まで見えていた人
    this.wide = false; // 監視カメラ用。映像の全体を2つの区画に分けて調べる
    this.running = null;
    this.grow = 1; // 映像を広げて表示している倍率
    this.clock = () => performance.now(); // 画面に出ているコマの時刻
    this.shown = 0;
    this.gap = () => 48; // 次に人を探すまでの間隔(ms)
    this.fps = 30; // カメラのコマ数
    this.source = () => null; // 表示中のコマを描いたキャンバス。あれば、videoの代わりに使う
  }

  /** 続けて呼ばれても、カメラを二重に開かない。 */
  openCamera(quality) { return (this.opening = (this.opening ?? Promise.resolve()).catch(() => {}).then(() => this.#open(quality))); }
  /** カメラのコマ数を変える。対応しない端末ではそのまま。 */
  setRate(fps) {
    this.fps = fps; this.video.dataset.fps = fps; const track = this.stream?.getVideoTracks()[0]; if (!track || this.rate === fps) return;
    this.rate = fps; const [width, height] = this.size;
    track.applyConstraints({ width: { ideal: width }, height: { ideal: height }, frameRate: { ideal: fps }, ...this.auto }).catch(() => { /* そのまま使う */ });
  }
  /** 待っている間、カメラを休ませる。止めても許可を聞き直さない端末でだけ止め、ほかではコマ数を下げる。 */
  async rest(fps, still) {
    let free = false; try { free = (await navigator.permissions.query({ name: 'camera' })).state === 'granted'; } catch { /* 分からない端末 */ }
    if (!still()) return;
    if (free) this.closeCamera(); else this.setRate(fps);
  }
  async #open(quality = 'high') {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('このブラウザではカメラを使えません。SafariかChromeで、https:// のページを開いてください。');
    if (this.stream?.getVideoTracks()[0]?.readyState === 'live' && this.quality === quality) return;
    this.closeCamera();
    try {
      const ask = ([width, height, rate]) => { this.size = [width, height]; this.rate = this.fps = Math.min(rate, this.fps); this.video.dataset.fps = this.rate; return navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: width }, height: { ideal: height }, frameRate: { ideal: this.rate } } }); };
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
    this.auto = Object.keys(advanced).length ? { advanced: [advanced] } : {};
    if (this.auto.advanced) track.applyConstraints({ width: { ideal: this.size[0] }, height: { ideal: this.size[1] }, frameRate: { ideal: this.rate }, ...this.auto }).catch(() => { /* 自動のまま使う */ });
    this.video.srcObject = this.stream;
    // まれに映像が始まらないまま止まる。待たせ続けずに、やり直せるようにする
    let timer; const slow = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('カメラの映像が始まりませんでした。もう一度押してください。')), 12000); });
    try { await Promise.race([this.video.play(), slow]); } catch (e) { this.closeCamera(); throw e; } finally { clearTimeout(timer); }
  }

  /** 監視カメラ用に切り替える。使うモデルが違うので、読み込み済みなら捨てる。 */
  setWide(on) { if (this.wide === on) return; this.stop(); this.worker?.terminate(); this.worker = this.ready = null; this.busy = false; this.wide = on; this.result = { boxes: [], time: -Infinity, zoom: 1 }; }
  loadModel(cpu, far = false) {
    if (this.ready && this.far !== far && !this.running && !this.wide) { this.worker?.terminate(); this.worker = this.ready = null; this.busy = false; } // 設定で精度を変えた
    this.far = far;
    this.ready ??= new Promise((resolve, reject) => {
      const fail = (m) => { this.ready = null; reject(new Error(`人物検出を読み込めませんでした。通信状況を確認してページを再読み込みしてください。(${m})`)); };
      this.worker = new Worker(new URL('./detector.worker.js', import.meta.url), { type: 'module' });
      this.worker.onerror = (e) => fail(e.message ?? 'worker');
      this.worker.onmessage = ({ data }) => {
        if (data.type === 'ready') resolve(data.delegate);
        else if (data.type === 'error') fail(data.message);
        else {
          if (data.tiles) { this.#join(data); return; }
          // canvasには判定に使った画像がまだ残っているので、同じ瞬間の服の色を読める
          this.latency += (performance.now() - data.time - this.latency) * 0.3; this.busy = false;
          const { closer } = data, old = this.before.zoom === data.zoom && data.time - this.before.time < 700 ? this.before.boxes : [];
          const boxes = choose(closer ? shrink(data.boxes) : data.boxes, old), at = (b) => (closer ? { x: 0.5 + (b.x - 0.5) / CLOSER, y: 0.5 + (b.y - 0.5) / CLOSER, w: b.w / CLOSER, h: b.h / CLOSER } : b);
          this.closer = !closer && data.zoom === 1 && wantsCloser(boxes);
          if (closer && !boxes.length) return; // 拡大しても見つからなければ、直前の結果のままにする
          if (this.ctx === this.ctxs.read) for (const b of boxes) b.sig = readSignature(this.ctx, at(b));
          if (boxes.length || data.time - this.before.time > 700) this.before = { boxes, time: data.time, zoom: data.zoom };
          this.result = { ...data, boxes, shown: this.shown };
        }
      };
      this.worker.postMessage({ type: 'init', cpu, far, wide: this.wide });
    });
    return this.ready;
  }

  /** 区画ごとの結果を1つにまとめる。座標は短い辺を1、中央を0.5とし、長い辺の側は0〜1の外まで続く。 */
  #join(data) {
    const [ex, ey] = this.reach = this.cut.map((c) => c.at).reduce((m, a) => [Math.max(m[0], Math.abs(a[0])), Math.max(m[1], Math.abs(a[1]))], [0, 0]), all = [];
    data.tiles.forEach((boxes, i) => { const { at: [ax, ay], ctx } = this.cut[i]; for (const b of boxes) { b.sig = this.readColors ? readSignature(ctx, b) : null; const edge = (v, w, a, e) => (v < 0.012 && a > -e + 1e-6) || (v + w > 0.988 && a < e - 1e-6); all.push({ ...b, x: b.x + ax, y: b.y + ay, cut: edge(b.x, b.w, ax, ex) || edge(b.y, b.h, ay, ey) }); } });
    this.result = { boxes: mergeBoxes(all), time: data.time, zoom: 1, shown: data.time }; this.busy = false; this.latency += (performance.now() - data.time - this.latency) * 0.3;
    this.onResult?.(this.result);
  }
  async #grabWide(video) {
    const vw = video.videoWidth, vh = video.videoHeight, side = Math.min(vw, vh), over = [(vw / side - 1) / 2, (vh / side - 1) / 2], time = performance.now();
    this.wideCtx ??= [0, 1].map(() => Object.assign(document.createElement('canvas'), { width: INPUT, height: INPUT }).getContext('2d', { willReadFrequently: true }));
    this.cut = (over[0] + over[1] < 0.05 ? [0] : [-1, 1]).map((s, i) => ({ at: [s * over[0], s * over[1]], ctx: this.wideCtx[i] }));
    for (const { at, ctx } of this.cut) ctx.drawImage(video, vw / 2 + (at[0] - 0.5) * side, vh / 2 + (at[1] - 0.5) * side, side, side, 0, 0, INPUT, INPUT);
    const bitmaps = await Promise.all(this.cut.map((c) => createImageBitmap(c.ctx.canvas)));
    this.worker.postMessage({ type: 'frame', bitmaps, time, zoom: 1 }, bitmaps);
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
      if (!this.busy && performance.now() - last > this.gap() && video.videoWidth && !document.hidden) {
        this.busy = true;
        if (this.wide) { last = performance.now(); try { await this.#grabWide(video); } catch { this.busy = false; } setTimeout(tick, 12); return; }
        const zoom = this.zoom, closer = this.closer && zoom === 1;
        const time = last = performance.now();
        const image = this.source() ?? video, iw = image.videoWidth ?? image.width, ih = image.videoHeight ?? image.height, side = (Math.min(iw, ih) / zoom) * (closer ? CLOSER : 1);
        try {
          this.ctx = this.readColors ? this.ctxs.read : this.ctxs.plain;
          this.shown = this.clock();
          this.ctx.drawImage(image, (iw - side) / 2, (ih - side) / 2, side, side, 0, 0, INPUT, INPUT);
          const bitmap = await createImageBitmap(this.ctx.canvas);
          this.worker.postMessage({ type: 'frame', bitmap, time, zoom, closer }, [bitmap]);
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
    return performance.now() - r.time < freshFor(this.latency) && r.zoom === this.zoom ? r.boxes : [];
  }

  /** 検出枠(切り出し座標)を画面座標に直す。 */
  toScreen(b, W, H) {
    const { videoWidth: vw, videoHeight: vh } = this.video;
    const side = Math.min(vw, vh) * Math.max(W / vw, H / vh) * this.grow;
    return { x: W / 2 + (b.x - 0.5) * side, y: H / 2 + (b.y - 0.5) * side, w: b.w * side, h: b.h * side };
  }
}
