// Page-side handle on the worker. One job runs at a time.
export const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isMobile = isIOS || /Android/.test(navigator.userAgent);
// Safari on iPhone refuses canvases above 16.7 megapixels.
export const MAX_PIXELS = isIOS ? 4096 * 4096 : isMobile ? 25e6 : 50e6;

let worker, seq = 0, single = false;
const pending = new Map();

function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  worker.postMessage({ type: 'init', args: { modelBase: new URL('models/', document.baseURI).href, mobile: isMobile, single, testTile: +new URLSearchParams(location.search).get('gputile') || 0 } });
  worker.onmessage = ({ data }) => {
    const job = pending.get(data.id);
    if (!job) return;
    if ('progress' in data) return job.onProgress?.(data.progress);
    pending.delete(data.id);
    if (data.error) job.reject(Object.assign(new Error(data.error), { cancelled: data.error === 'cancelled' }));
    else job.resolve(data.value);
  };
  worker.onerror = (e) => {
    e.preventDefault?.();
    for (const job of pending.values()) job.reject(new Error('The enhancer stopped, most likely out of memory. Try a smaller size.'));
    pending.clear();
    worker.terminate();
    worker = null;
  };
  return worker;
}

export function run(type, args = {}, { onProgress, transfer = [] } = {}) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject, onProgress });
    getWorker().postMessage({ id, type, args }, transfer);
  });
}

export const cancel = () => worker?.postMessage({ type: 'cancel' });

let info;
/** { backend, tile, tileMs, pad } — loads the AI on first call. */
export const engineInfo = () => (info ??= run('engine').catch((e) => {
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
