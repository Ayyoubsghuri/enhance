// Keeps the whole app on the device. `shell` is stored at install; the AI engine
// (large) is stored when the page asks, so it can show progress.
const VERSION = '__VERSION__';
const SHELL = '__SHELL__';
const ENGINE = '__ENGINE__';
const SHELL_CACHE = `shell-${VERSION}`;
const ENGINE_CACHE = 'engine';
const base = new URL('./', self.location).href;
// The hash in the key means an unchanged 30 MB file survives app updates.
const engineKey = (e) => `${base}${e.url}?h=${e.hash}`;
const engineByUrl = new Map(Array.isArray(ENGINE) ? ENGINE.map((e) => [base + e.url, e]) : []);

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    await cache.addAll([base, ...SHELL.map((e) => base + e.url)].map((u) => new Request(u, { cache: 'reload' })));
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('shell-') && k !== SHELL_CACHE) await caches.delete(k);
    const cache = await caches.open(ENGINE_CACHE), keep = new Set(ENGINE.map(engineKey));
    for (const r of await cache.keys()) if (!keep.has(r.url)) await cache.delete(r);
    await self.clients.claim();
  })());
});

function isolate(res) {
  if (!res || res.status === 0 || res.type === 'opaqueredirect') return res;
  const headers = new Headers(res.headers);
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
  headers.set('Cross-Origin-Resource-Policy', 'same-origin');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

const inflight = new Map();

async function respond(event) {
  const { request } = event;
  const url = request.url.split(/[?#]/)[0];
  const heavy = engineByUrl.get(url);
  if (heavy) {
    const cache = await caches.open(ENGINE_CACHE), key = engineKey(heavy);
    // The page and the engine may ask at the same moment: download only once.
    await inflight.get(key);
    const hit = await cache.match(key);
    if (hit) return isolate(hit);
    const res = await fetch(url);
    if (!res.ok) return res;
    const stored = cache.put(key, res.clone()).catch(() => {}).finally(() => inflight.delete(key));
    inflight.set(key, stored);
    event.waitUntil(stored);
    return isolate(res);
  }
  const cache = await caches.open(SHELL_CACHE);
  const hit = await cache.match(request.mode === 'navigate' ? base : url);
  return isolate(hit ?? await fetch(request));
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method === 'GET' && request.url.startsWith(base)) event.respondWith(respond(event));
});

self.addEventListener('message', (event) => {
  const port = event.ports[0];
  if (event.data === 'activate') self.skipWaiting();
  if (event.data === 'engine-list') {
    event.waitUntil((async () => {
      const cache = await caches.open(ENGINE_CACHE);
      port.postMessage(await Promise.all(ENGINE.map(async (e) => ({ url: base + e.url, size: e.size, cached: !!(await cache.match(engineKey(e))) }))));
    })());
  }
});
