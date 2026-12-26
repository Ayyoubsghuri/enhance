// Pure sizing and tiling maths, shared by the UI (labels, time estimates) and the worker.

/** The network always outputs 4x its input. `div` is the whole-number box
 *  reduction applied afterwards, so output = input * 4 / div with no resampling
 *  seams. Returns the network input size and the exact output size. */
export function planSize(srcW, srcH, scale, { quality = 'best', maxPixels = Infinity, even = false } = {}) {
  let s = Math.min(scale, Math.sqrt(maxPixels / (srcW * srcH)));
  const enough = quality === 'best' ? 0.9 : 0.45;
  const div = [1, 2, 4].find((d) => (s * d) / 4 >= enough) ?? 4;
  const mul = 4 / div; // output pixels per network-input pixel
  const fit = (v) => {
    let n = Math.max(1, Math.floor((v * s) / mul + 1e-6));
    if (even && (n * mul) % 2) n = Math.max(2, n - 1);
    return n;
  };
  const inW = fit(srcW), inH = fit(srcH);
  return { inW, inH, div, outW: inW * mul, outH: inH * mul };
}

/** Working size for the Game Look model: whole multiples of 16, never enlarged. */
export function gameSize(w, h, short) {
  const s = Math.min(1, short / Math.min(w, h));
  const fit = (v) => Math.max(16, Math.round((v * s) / 16) * 16);
  return { gw: fit(w), gh: fit(h) };
}

/** Working short side: the CPU engine gets a smaller picture to stay usable. */
export const gameShort = (backend) => (backend === 'cpu' ? 512 : 720);

/** Splits one axis into fixed-size tiles that overlap by at least 2*pad.
 *  Each entry: where the tile starts, and which part of it is kept. */
export function tileAxis(len, tile, pad) {
  if (len <= tile) return [{ start: 0, from: 0, to: len }];
  const step = tile - 2 * pad;
  const count = Math.ceil((len - 2 * pad) / step);
  const out = [];
  for (let i = 0, kept = 0; i < count; i++) {
    const start = Math.min(i * step, len - tile);
    const to = i === count - 1 ? len : start + tile - pad;
    out.push({ start, from: kept, to });
    kept = to;
  }
  return out;
}

export function tileCount(w, h, tile, pad) {
  return tileAxis(w, tile, pad).length * tileAxis(h, tile, pad).length;
}

/** Output size for a video: short side goes to `target`, never above 4K. */
export function videoScale(w, h, target) {
  const s = target === 'same' ? 1 : target / Math.min(w, h);
  return Math.min(s, 3840 / Math.max(w, h));
}

export function formatTime(sec) {
  if (sec < 5) return 'a few seconds';
  if (sec < 90) return `${Math.round(sec / 5) * 5} sec`;
  if (sec < 5400) return `${Math.round(sec / 60)} min`;
  return `${(sec / 3600).toFixed(1)} hours`;
}

export function formatBytes(n) {
  if (n < 1e3) return `${n} B`;
  if (n < 1e6) return `${Math.round(n / 1e3)} KB`;
  if (n < 1e9) return `${(n / 1e6).toFixed(1)} MB`;
  return `${(n / 1e9).toFixed(2)} GB`;
}
