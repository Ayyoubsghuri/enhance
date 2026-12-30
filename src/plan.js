// Pure sizing and tiling maths, shared by the UI (labels, time estimates) and the worker.

/** The bundled networks. `up`: how much each enlarges. `pad`: overlap between
 *  tiles. `cost`: time per pixel compared with `lite`. */
export const MODELS = {
  lite: { up: 2, pad: 24, cost: 1 },
  nerve: { up: 2, pad: 24, cost: 24 },
  denoise: { up: 4, pad: 14, cost: 16 },
};
export const photoModel = (fix, quality) => (fix === 'denoise' ? 'denoise' : quality === 'best' ? 'nerve' : 'lite');
/** Larger video frames are read at half size, or they would take far too long. */
export const videoQuality = (w, h, backend) => (w * h > (backend === 'cpu' ? 0.5e6 : 2.2e6) ? 'fast' : 'best');

/** Network output = input * up / div, where `div` is a whole-number box reduction,
 *  so there is no resampling seam. The network never sees a picture larger than
 *  the source: bigger enlargements are finished by smooth scaling (net -> out). */
export function planSize(srcW, srcH, scale, { up = 2, quality = 'best', maxPixels = Infinity, even = false } = {}) {
  const s = Math.min(scale, Math.sqrt(maxPixels / (srcW * srcH)));
  const enough = quality === 'best' ? 0.9 : 0.45;
  const div = [1, 2, 4].find((d) => d <= up && (s * d) / up >= enough) ?? up;
  const mul = up / div; // output pixels per network-input pixel
  const trim = (n, step) => (even && (n * step) % 2 ? Math.max(2, n - 1) : Math.max(1, n));
  if (s > mul * 1.001) {
    const outW = trim(Math.floor(srcW * s + 1e-6), 1), outH = trim(Math.floor(srcH * s + 1e-6), 1);
    return { inW: srcW, inH: srcH, div, netW: srcW * mul, netH: srcH * mul, outW, outH };
  }
  const fit = (v) => trim(Math.floor((v * s) / mul + 1e-6), mul);
  const inW = fit(srcW), inH = fit(srcH), netW = inW * mul, netH = inH * mul;
  return { inW, inH, div, netW, netH, outW: netW, outH: netH };
}

/** Seconds of AI work for a picture of w x h, from the measured speed of `lite`. */
export const aiSeconds = (w, h, model, { backend, tiles, msPerMP }) => {
  // With WebGL only `lite` runs on the graphics chip; this is a phone processor's typical speed.
  if (backend === 'gl' && model !== 'lite') msPerMP = Math.max(msPerMP, 2500);
  const { pad, cost } = MODELS[model], tw = fitTile(w, tiles[model], pad), th = fitTile(h, tiles[model], pad);
  const count = tileAxis(w, tw, pad).length * tileAxis(h, th, pad).length;
  // Real tiles run faster than the start-up test, which also copies both outputs.
  return (count * tw * th * 1e-6 * msPerMP * cost * 0.65) / 1000;
};

/** Working size for the Game Look model: whole multiples of 16, never enlarged. */
export function gameSize(w, h, short) {
  const s = Math.min(1, short / Math.min(w, h));
  const fit = (v) => Math.max(16, Math.round((v * s) / 16) * 16);
  return { gw: fit(w), gh: fit(h) };
}

/** Working short side: the CPU engine gets a smaller picture to stay usable. */
export const gameShort = (backend) => (backend === 'cpu' || backend === 'gl' ? 512 : 720);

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

/** Smallest tile side, up to `max`, that covers `len` in as few tiles as possible. */
export function fitTile(len, max, pad) {
  const count = len <= max ? 1 : Math.ceil((len - 2 * pad) / (max - 2 * pad));
  const side = count === 1 ? len : Math.ceil((len - 2 * pad) / count) + 2 * pad;
  return Math.min(max, Math.max(32, Math.ceil(side / 8) * 8));
}

/** Output size for a video: short side goes to `target`, long side never above `max`. */
export function videoScale(w, h, target, max = 3840) {
  const s = target === 'same' ? 1 : target / Math.min(w, h);
  return Math.min(s, max / Math.max(w, h));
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
