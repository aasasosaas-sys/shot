// 招待QRコードをアプリの中で読み取る。読むのは部屋コードだけで、書かれたリンクは開かない。
let decoder = null;
async function load() {
  // ブラウザに読み取り機能があれば使い、なければ同梱のものを使う
  try { if ((await window.BarcodeDetector?.getSupportedFormats?.())?.includes('qr_code')) { const d = new BarcodeDetector({ formats: ['qr_code'] }); return async (c) => (await d.detect(c)).map((r) => r.rawValue); } } catch { /* 非対応 */ }
  return local();
}
async function local() { const { default: jsQR } = await import('../vendor/jsqr.js'); return async (c) => { const { width: w, height: h } = c, r = jsQR(c.getContext('2d').getImageData(0, 0, w, h).data, w, h); return r ? [r.data] : []; }; }

/** videoに映ったQRを、use(文字列)がtrueを返すまで読み続ける。戻り値は止める関数。 */
export function scanQr(video, use) {
  let on = true, turn = 0; const canvas = document.createElement('canvas');
  const tick = async () => {
    if (!on) return;
    try {
      decoder ??= await load();
      const { videoWidth: vw, videoHeight: vh } = video;
      if (vw && !document.hidden) {
        // 近くの大きいQRと、離れた小さいQRの両方を拾えるよう、全体と中央の拡大を交互に見る
        const side = Math.min(vw, vh) * (turn++ % 2 ? 0.55 : 1), size = Math.min(640, side); canvas.width = canvas.height = size;
        canvas.getContext('2d', { willReadFrequently: true }).drawImage(video, (vw - side) / 2, (vh - side) / 2, side, side, 0, 0, size, size);
        for (const text of await decoder(canvas)) if (on && use(text)) { on = false; return; }
      }
    } catch { decoder = await local().catch(() => null); }
    setTimeout(tick, 120);
  };
  tick();
  return () => { on = false; };
}
