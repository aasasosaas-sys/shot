// 顔の特徴を128個の数値にする。端末の中だけで計算し、写真はどこにも送らず、残さない。
// だれかが顔を登録した部屋でだけ読み込む。
import * as faceapi from '../vendor/face/face-api.esm.js';

const { env, nets, tf } = faceapi;
env.setEnv({ Canvas: OffscreenCanvas, CanvasRenderingContext2D: OffscreenCanvasRenderingContext2D, Image: class {}, ImageData, Video: class {}, createCanvasElement: () => new OffscreenCanvas(1, 1), createImageElement: () => { throw new Error('image'); }, createVideoElement: () => { throw new Error('video'); }, fetch: (...a) => fetch(...a), readFile: () => { throw new Error('file'); } });
const options = new faceapi.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.4 });

async function read(bitmap) {
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height); canvas.getContext('2d').drawImage(bitmap, 0, 0); bitmap.close();
  const r = await faceapi.detectSingleFace(canvas, options).withFaceLandmarks(true).withFaceDescriptor();
  return r ? { v: Array.from(r.descriptor, (x) => Math.round(x * 1e3) / 1e3), size: r.detection.box.width / canvas.width, x: r.detection.box.x / canvas.width, y: r.detection.box.y / canvas.height } : null;
}
async function load() {
  await tf.setBackend('webgl').catch(() => false) || await tf.setBackend('cpu'); await tf.ready();
  const at = new URL('../vendor/face/', import.meta.url).href;
  await Promise.all([nets.tinyFaceDetector, nets.faceLandmark68TinyNet, nets.faceRecognitionNet].map((n) => n.loadFromUri(at)));
  await read(await createImageBitmap(new ImageData(224, 224))); // 空打ちで初回の遅れをなくす
}
const ready = load().then(() => self.postMessage({ ready: true, backend: tf.getBackend() }), (e) => { self.postMessage({ error: String(e?.message ?? e) }); throw e; });
self.onmessage = async ({ data: { n, bitmap } }) => { let face = null; try { await ready; face = await read(bitmap); } catch { /* 読めなかった */ } self.postMessage({ n, face }); };
