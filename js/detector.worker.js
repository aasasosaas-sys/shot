// 人物検出を別スレッドで行い、画面の描画を止めないようにする。
import { ObjectDetector } from '../vendor/mediapipe/vision_bundle.js';

const at = (p) => new URL(p, import.meta.url).href;
const fileset = {
  wasmLoaderPath: at('../vendor/mediapipe/wasm/vision_wasm_module_internal.js'),
  wasmBinaryPath: at('../vendor/mediapipe/wasm/vision_wasm_module_internal.wasm'),
};
let detector = null;
let delegate = 'GPU';

async function create(kind) {
  delegate = kind;
  detector = await ObjectDetector.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: at('../models/efficientdet_lite0.tflite'), delegate: kind },
    runningMode: 'IMAGE',
    scoreThreshold: 0.35,
    maxResults: 5,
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
    try {
      if (data.cpu) await create('CPU');
      else await createFastest();
      self.postMessage({ type: 'ready', delegate });
    } catch (e) {
      self.postMessage({ type: 'error', message: String(e?.message ?? e) });
    }
    return;
  }
  const { bitmap, time, zoom } = data;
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
  self.postMessage({ type: 'boxes', boxes, time, zoom });
};
