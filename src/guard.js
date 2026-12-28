// Notices when the system closed the app in the middle of a job (almost always
// for lack of memory) and makes the next start gentler.
const get = (k) => { try { return localStorage[k]; } catch { return undefined; } };
const set = (k, v) => { try { if (v === undefined) delete localStorage[k]; else localStorage[k] = v; } catch { /* private mode */ } };

let jobs = 0;
/** True while photos or videos are being processed. */
export const working = () => jobs > 0;
// Leaving the app is not a crash, even if the system then closes it in the background.
const mark = () => set('running', jobs && document.visibilityState === 'visible' ? '1' : undefined);
document.addEventListener('visibilitychange', () => jobs && mark());
addEventListener('pagehide', () => jobs && set('running'));

/** 0 = normal, 1 and 2 = smaller sizes and less memory each time. */
export let gentle = Math.min(2, +get('gentle') || 0);
export let crashed = false;
export function setGentle(level) { set('gentle', level || undefined); gentle = level; }

/** Call once at start-up, before any job. */
export async function checkCrash() {
  if (!get('running')) return;
  // Another open tab may simply be busy.
  const held = await navigator.locks?.query().then((q) => q.held.some((l) => l.name === 'job')).catch(() => false);
  if (held) return;
  set('running');
  crashed = true;
  setGentle(Math.min(2, gentle + 1));
}

export async function guarded(job) {
  let free, done = false;
  navigator.locks?.request('job', { mode: 'shared' }, () => new Promise((res) => { free = res; if (done) res(); })).catch(() => {});
  jobs++;
  mark();
  try { return await job(); } finally { jobs--; done = true; mark(); free?.(); }
}
