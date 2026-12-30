// Installing, going offline and updating.
import { sheet, toast, icon } from './dom.js';
import { isIOS, isWebKit } from './engine.js';
import { working } from './guard.js';

export const isInstalled = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

/** Only the installed app keeps finished files. In a browser tab people download them. */
export const keepsLibrary = isInstalled();

let prompt = null;
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); prompt = e; });

export async function install() {
  if (prompt) {
    prompt.prompt();
    const { outcome } = await prompt.userChoice;
    prompt = null;
    if (outcome === 'accepted') toast('Installed. Open Enhance from your home screen or apps.');
    return;
  }
  const steps = isIOS
    ? [`Tap the Share button ${icon('share')}. On newer iPhones it is under the ••• button.`, 'Scroll down and tap <b>Add to Home Screen</b>.', 'Tap <b>Add</b>, then open Enhance from your Home Screen.']
    : ['Open your browser’s menu.', 'Choose <b>Install app</b> or <b>Add to Home screen</b>. In Safari on Mac it is File, then Add to Dock.', 'Open Enhance like any other app.'];
  sheet(`<h2>Put Enhance on your device</h2><ol>${steps.map((s) => `<li><span>${s}</span></li>`).join('')}</ol>
    <p class="note">It opens full screen and works without internet.</p><button class="btn" data-close>Got it</button>`);
}

const askWorker = (sw, msg) => new Promise((res) => {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = (e) => res(e.data);
  sw.postMessage(msg, [port2]);
});

export async function engineFiles() {
  if (!('serviceWorker' in navigator) || import.meta.env.DEV) return null;
  const reg = await navigator.serviceWorker.ready;
  const files = await askWorker(reg.active, 'engine-list');
  // A device needs one of the two engines, and either the 16-bit or the 32-bit models.
  let gpu = null, kind = null;
  if (!isWebKit) try { gpu = await navigator.gpu?.requestAdapter(); } catch { /* no GPU */ }
  try { kind = localStorage.models; } catch { /* private mode */ }
  if (isWebKit || !['cpu', 'gpu16', 'gpu32'].includes(kind)) kind = !gpu ? 'cpu' : gpu.features.has('shader-f16') ? 'gpu16' : 'gpu32';
  const engine = kind.startsWith('gpu');
  return files.filter((f) => !f.url.endsWith(`-${kind === 'gpu16' ? 'fp32' : 'fp16'}.onnx`)
    && (f.url.endsWith('.onnx') || f.url.includes('asyncify') === engine));
}

let downloading;
/** Stores the AI engine for offline use. onProgress gets 0..1. */
export function makeOffline(onProgress) {
  downloading ??= { listeners: new Set() };
  if (onProgress) downloading.listeners.add(onProgress);
  downloading.job ??= (async () => {
    const files = await engineFiles();
    if (!files) return false;
    const total = files.reduce((n, f) => n + f.size, 0);
    let got = files.filter((f) => f.cached).reduce((n, f) => n + f.size, 0);
    const tell = () => { for (const l of downloading.listeners) l(Math.min(1, got / total)); };
    tell();
    for (const f of files.filter((x) => !x.cached)) {
      while (working()) await new Promise((res) => { setTimeout(res, 1000); });
      const res = await fetch(f.url);
      if (!res.ok) throw new Error('Download failed');
      const reader = res.body.getReader();
      for (let r; !(r = await reader.read()).done;) { got += r.value.length; tell(); }
    }
    navigator.storage?.persist?.().catch(() => {});
    return true;
  })().finally(() => { downloading = null; });
  return downloading.job;
}

export function startServiceWorker(canReload) {
  if (!('serviceWorker' in navigator) || import.meta.env.DEV) return;
  const first = !navigator.serviceWorker.controller;
  navigator.serviceWorker.register('./sw.js').then((reg) => {
    const offer = () => {
      if (!reg.waiting || !navigator.serviceWorker.controller) return;
      const d = sheet(`<h2>An update is ready</h2><p class="note">It takes a second.${keepsLibrary ? ' Your library stays as it is.' : ''}</p><button class="btn" id="up">Update now</button><button class="btn ghost" data-close>Later</button>`);
      d.querySelector('#up').onclick = () => reg.waiting.postMessage('activate');
    };
    if (canReload()) offer();
    reg.addEventListener('updatefound', () => {
      const sw = reg.installing;
      sw?.addEventListener('statechange', () => { if (sw.state === 'installed' && canReload()) offer(); });
    });
  }).catch(() => {});
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // First visit: one reload turns on multi-threading on hosts that cannot send
    // the isolation headers themselves (GitHub Pages).
    if (reloaded || (first && (self.crossOriginIsolated || !canReload()))) return;
    reloaded = true;
    location.reload();
  });
}
