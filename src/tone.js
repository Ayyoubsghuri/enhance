// Auto light & color: a gentle levels stretch plus vibrance, measured per photo.

export function measureTone(data) {
  const hist = new Uint32Array(256);
  const step = 4 * Math.max(1, Math.floor(data.length / 4 / 200000));
  let n = 0;
  for (let i = 0; i < data.length; i += step) {
    if (data[i + 3] < 128) continue;
    hist[(data[i] * 54 + data[i + 1] * 183 + data[i + 2] * 19) >> 8]++;
    n++;
  }
  if (!n) return { lo: 0, hi: 255, gamma: 1 };
  const at = (q) => {
    let sum = 0;
    for (let v = 0; v < 256; v++) if ((sum += hist[v]) >= n * q) return v;
    return 255;
  };
  // Never stretch by more than a little: a foggy or low-key photo should stay one.
  const lo = Math.min(at(0.005), 28);
  const hi = Math.max(at(0.995), 210);
  const mid = Math.min(0.95, Math.max(0.05, (at(0.5) - lo) / (hi - lo)));
  const gamma = Math.min(1.15, Math.max(0.78, Math.log(0.46) / Math.log(mid)));
  return { lo, hi, gamma: 1 + (gamma - 1) * 0.6 };
}

export function applyTone(data, { lo, hi, gamma }) {
  const lut = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) {
    lut[v] = 255 * Math.pow(Math.min(1, Math.max(0, (v - lo) / (hi - lo))), gamma);
  }
  for (let i = 0; i < data.length; i += 4) {
    const r = lut[data[i]], g = lut[data[i + 1]], b = lut[data[i + 2]];
    const max = r > g ? (r > b ? r : b) : g > b ? g : b;
    const min = r < g ? (r < b ? r : b) : g < b ? g : b;
    const k = 1 + 0.14 * (1 - (max - min) / 255); // muted colors get more
    const y = (r * 54 + g * 183 + b * 19) / 256;
    data[i] = y + (r - y) * k;
    data[i + 1] = y + (g - y) * k;
    data[i + 2] = y + (b - y) * k;
  }
}
