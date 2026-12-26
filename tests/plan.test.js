import test from 'node:test';
import assert from 'node:assert/strict';
import { gameSize, planSize, tileAxis, videoScale } from '../src/plan.js';
import { applyTone, measureTone } from '../src/tone.js';

test('tiles cover every pixel once and keep their safety margin', () => {
  for (const tile of [128, 256]) for (let len = 1; len < 1500; len += 7) {
    const pad = 14, tiles = tileAxis(len, tile, pad);
    let at = 0;
    for (const [i, t] of tiles.entries()) {
      assert.equal(t.from, at);
      assert.ok(t.to > t.from && t.start >= 0 && t.to <= t.start + tile);
      if (i) assert.ok(t.from - t.start >= pad);
      if (i < tiles.length - 1) assert.ok(t.start + tile - t.to >= pad);
      if (len > tile) assert.ok(t.start + tile <= len);
      at = t.to;
    }
    assert.equal(at, len);
  }
});

test('photo sizes are exact and respect the device limit', () => {
  assert.deepEqual(planSize(1000, 750, 1), { inW: 1000, inH: 750, div: 4, outW: 1000, outH: 750 });
  assert.deepEqual(planSize(1000, 750, 2), { inW: 1000, inH: 750, div: 2, outW: 2000, outH: 1500 });
  assert.deepEqual(planSize(1000, 750, 4), { inW: 1000, inH: 750, div: 1, outW: 4000, outH: 3000 });
  for (const q of ['fast', 'best']) for (const s of [1, 2, 4]) {
    const p = planSize(4032, 3024, s, { quality: q, maxPixels: 4096 * 4096 });
    assert.ok(p.outW * p.outH <= 4096 * 4096);
    assert.ok(Math.abs(p.outW / p.outH - 4 / 3) < 0.01);
  }
});

test('video sizes are even and never above 4K', () => {
  for (const [w, h] of [[1920, 1080], [1080, 1920], [853, 480], [405, 721], [3840, 2160]]) for (const t of ['same', 1080, 2160]) {
    const p = planSize(w, h, videoScale(w, h, t), { quality: 'fast', even: true });
    assert.ok(p.outW % 2 === 0 && p.outH % 2 === 0, `${w}x${h} ${t}: ${p.outW}x${p.outH}`);
    assert.ok(Math.max(p.outW, p.outH) <= 3840);
  }
});

test('game model sizes are multiples of 16 and keep the shape', () => {
  for (const [w, h] of [[1920, 1080], [1080, 1920], [768, 576], [405, 721], [90, 60]]) for (const short of [512, 720]) {
    const { gw, gh } = gameSize(w, h, short);
    assert.ok(gw % 16 === 0 && gh % 16 === 0 && Math.min(gw, gh) <= short);
    assert.ok(Math.abs(gw / gh / (w / h) - 1) < 0.1, `${w}x${h}: ${gw}x${gh}`);
  }
});

test('auto tone lifts a flat grey photo and leaves alpha alone', () => {
  const d = new Uint8ClampedArray(4 * 1000);
  for (let i = 0; i < 1000; i++) d.set([60 + (i % 120), 60 + (i % 120), 60 + (i % 120), 200], i * 4);
  const tone = measureTone(d);
  applyTone(d, tone);
  let lo = 255, hi = 0;
  for (let i = 0; i < d.length; i += 4) { lo = Math.min(lo, d[i]); hi = Math.max(hi, d[i]); assert.equal(d[i + 3], 200); }
  assert.ok(lo < 60 && hi > 179);
});
