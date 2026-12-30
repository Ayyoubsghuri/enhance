// Page-side handle on the worker. One job runs at a time.
import { gentle, guarded, setGentle } from './guard.js';

export const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isMobile = isIOS || /Android/.test(navigator.userAgent);
// Safari, and every browser on iPhone and iPad. The GPU build of the AI engine makes
// it leak memory until the page is closed (microsoft/onnxruntime#26827), so it gets
// the plain processor build.
export const isWebKit = isIOS || (/AppleWebKit/.test(navigator.userAgent) && !/Chrome|Chromium|Android/.test(navigator.userAgent));
// Phones close a page that uses much memory (and Safari refuses canvases above
// 16.7 megapixels), so sizes are capped: 4096 x 3072 is a full phone photo.
export const maxPixels = () => (isMobile ? [4096 * 3072, 8e6, 4e6] : [50e6, 16e6, 8e6])[gentle];
export const maxVideoSide = () => (isMobile ? [2560, 1920, 1280] : [3840, 2560, 1920])[gentle];

let worker, seq = 0, single = false;
const pending = new Map();

const lighter = () => setGentle(Math.min(2, gentle + 1));

function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  worker.postMessage({ type: 'init', args: { modelBase: new URL('models/', document.baseURI).href, mobile: isMobile, webkit: isWebKit, single, gentle, testTile: +new URLSearchParams(location.search).get('gputile') || 0, testGL: new URLSearchParams(location.search).has('gl') } });
  worker.onmessage = ({ data }) => {
    const job = pending.get(data.id);
    if (!job) return;
    if ('progress' in data) return job.onProgress?.(data.progress);
    pending.delete(data.id);
    if (data.memory) { lighter(); rest(true); }
    if (data.error) job.reject(Object.assign(new Error(data.error), { cancelled: data.error === 'cancelled' }));
    else job.resolve(data.value);
  };
  worker.onerror = (e) => {
    e.preventDefault?.();
    for (const job of pending.values()) job.reject(new Error('The enhancer stopped, most likely out of memory. Try a smaller size.'));
    pending.clear();
    lighter();
    rest(true);
  };
  return worker;
}

const HEAVY = new Set(['engine', 'photo', 'frame', 'video']);
export const run = (type, args, options) => (HEAVY.has(type) ? guarded(() => send(type, args, options)) : send(type, args, options));

function send(type, args = {}, { onProgress, transfer = [] } = {}) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject, onProgress });
    getWorker().postMessage({ id, type, args }, transfer);
  });
}

export const cancel = () => worker?.postMessage({ type: 'cancel' });

let info;
/** Gives the engine's memory back to a phone once nothing needs it. */
export function rest(always = false) {
  if (!worker || pending.size || !(isMobile || always)) return;
  worker.terminate();
  worker = null;
  info = null;
}

/** { backend, tiles, msPerMP } — loads the AI on first call. */
export const engineInfo = () => (info ??= run('engine').then((v) => {
  try { localStorage.models = v.runtime === 'cpu' ? 'cpu' : !v.backend.startsWith('gpu') ? 'gpu32' : v.backend; } catch { /* private mode */ }
  return v;
}).catch((e) => {
  if (single || !self.crossOriginIsolated || pending.size) throw e;
  // Some phones cannot give the engine shared memory: start over on one thread.
  single = true;
  worker?.terminate();
  worker = null;
  return run('engine');
}).catch((e) => { info = null; throw e; }));

// ?gputile=64 lets an emulated GPU run the WebGPU path in tests.

/** Keeps the screen on during a job; phones suspend the app when it locks. */
export async function stayAwake(job) {
  let lock;
  const get = async () => { try { lock = await navigator.wakeLock?.request('screen'); } catch { /* not allowed */ } };
  const again = () => document.visibilityState === 'visible' && get();
  const warn = (e) => e.preventDefault();
  await get();
  document.addEventListener('visibilitychange', again);
  addEventListener('beforeunload', warn);
  try { return await job(); } finally {
    document.removeEventListener('visibilitychange', again);
    removeEventListener('beforeunload', warn);
    lock?.release().catch(() => {});
  }
}
