// 人物検出を別スレッドで行い、画面の描画を止めないようにする。
import { ObjectDetector } from '../vendor/mediapipe/vision_bundle.js';
import { KEEP } from './boxes.js';

const at = (p) => new URL(p, import.meta.url).href;
const fileset = {
  wasmLoaderPath: at('../vendor/mediapipe/wasm/vision_wasm_module_internal.js'),
};
// GPUとCPUを比べるときや作り直すときに、同じものを何度も取り寄せない
const kept = new Map();
function keep(path, type) {
  if (!kept.has(path)) kept.set(path, fetch(at(path)).then(async (r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return new Blob([await r.arrayBuffer()], { type }); }).catch((e) => { kept.delete(path); throw e; }));
  return kept.get(path);
}
let detector = null;
let delegate = 'GPU';
let wide = false; // 監視カメラ用
let large = false; // 遅いが、遠くの小さな人まで見つかる大きいモデルを使う

let factory = null;
async function create(kind) {
  delegate = kind;
  const [wasm, model] = await Promise.all([keep('../vendor/mediapipe/wasm/vision_wasm_module_internal.wasm', 'application/wasm'), keep(`../models/efficientdet_lite${large ? 2 : 0}.tflite`)]);
  fileset.wasmBinaryPath ??= URL.createObjectURL(wasm);
  // 読み込みは2回目から省かれるのに、中身は使うたびに消される。作り直せるよう、控えておいて渡す
  if (!factory) { await import(fileset.wasmLoaderPath); factory = self.ModuleFactory; }
  self.ModuleFactory = factory;
  detector = await ObjectDetector.createFromOptions(fileset, {
    baseOptions: { modelAssetBuffer: new Uint8Array(await model.arrayBuffer()), delegate: kind },
    runningMode: 'IMAGE',
    scoreThreshold: wide ? 0.3 : KEEP, // 撃つ人のスマホでは、弱い枠も返して受け取る側で選ぶ
    maxResults: wide ? 14 : 8,
    categoryAllowlist: ['person'],
  });
  // 空打ちで初回の遅れをなくし、ついでに速度を測る
  const blank = new ImageData(320, 320);
  detector.detect(blank);
  const t = performance.now();
  detector.detect(blank); detector.detect(blank);
  return (performance.now() - t) / 2;
}

/** GPUを試し、使えないか遅ければCPUと比べて速いほうを使う。 */
async function createFastest() {
  let gpu;
  try { gpu = await create('GPU'); } catch { return create('CPU'); }
  if (gpu < 90) return gpu;
  const gpuDetector = detector;
  try {
    const cpu = await create('CPU');
    if (cpu < gpu) { gpuDetector.close(); return cpu; }
    detector.close();
  } catch { /* GPUのまま使う */ }
  detector = gpuDetector; delegate = 'GPU';
  return gpu;
}

self.onmessage = async ({ data }) => {
  if (data.type === 'init') {
    wide = data.wide === true; large = wide || data.far === true;
    try {
      const start = () => (data.cpu ? create('CPU') : createFastest());
      // 撃つ人のスマホでは速さも大事なので、遅い端末では小さいモデルに戻す
      if ((await start()) > 70 && large && !wide) { large = false; detector.close(); await start(); }
      self.postMessage({ type: 'ready', delegate });
    } catch (e) {
      self.postMessage({ type: 'error', message: String(e?.message ?? e) });
    }
    return;
  }
  const { bitmap, bitmaps, time, zoom, closer } = data;
  if (bitmaps) { const tiles = []; for (const b of bitmaps) tiles.push(await find(b)); self.postMessage({ type: 'boxes', tiles, time, zoom }); return; }
  self.postMessage({ type: 'boxes', boxes: await find(bitmap), time, zoom, closer });
};
async function find(bitmap) {
  const { width, height } = bitmap;
  let boxes = [];
  try {
    boxes = detector.detect(bitmap).detections.map((d) => ({
      x: d.boundingBox.originX / width, y: d.boundingBox.originY / height,
      w: d.boundingBox.width / width, h: d.boundingBox.height / height,
      score: d.categories[0]?.score ?? 0,
    }));
  } catch (e) {
    if (delegate === 'GPU') await create('CPU').catch(() => {});
  }
  bitmap.close();
  return boxes;
}
