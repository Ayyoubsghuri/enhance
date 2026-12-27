import test from 'node:test';
import assert from 'node:assert/strict';
import { fitTile, gameSize, planSize, tileAxis, videoScale } from '../src/plan.js';
import { applyTone, measureTone } from '../src/tone.js';

test('tiles cover every pixel once and keep their safety margin', () => {
  for (const max of [192, 768]) for (const pad of [14, 24]) for (let len = 1; len < 2500; len += 7) {
    const tile = fitTile(len, max, pad), tiles = tileAxis(len, tile, pad);
    let at = 0;
    assert.ok(tile <= max && tile % 8 === 0);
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
  const pick = (p) => [p.inW, p.inH, p.div, p.netW, p.outW, p.outH];
  assert.deepEqual(pick(planSize(1000, 750, 1)), [1000, 750, 2, 1000, 1000, 750]);
  assert.deepEqual(pick(planSize(1000, 750, 2)), [1000, 750, 1, 2000, 2000, 1500]);
  assert.deepEqual(pick(planSize(1000, 750, 4)), [1000, 750, 1, 2000, 4000, 3000]);
  assert.deepEqual(pick(planSize(1000, 750, 4, { up: 4 })), [1000, 750, 1, 4000, 4000, 3000]);
  assert.deepEqual(pick(planSize(1000, 750, 1, { up: 4 })), [1000, 750, 4, 1000, 1000, 750]);
  for (const up of [2, 4]) for (const q of ['fast', 'best']) for (const s of [1, 2, 4]) {
    const p = planSize(4032, 3024, s, { up, quality: q, maxPixels: 4096 * 4096 });
    assert.ok(p.outW * p.outH <= 4096 * 4096 && p.inW <= 4032);
    assert.ok(Math.abs(p.outW / p.outH - 4 / 3) < 0.01);
  }
});

test('video sizes are even, never above 4K, and never enlarge what the AI reads', () => {
  for (const [w, h] of [[1920, 1080], [1080, 1920], [853, 480], [405, 721], [3840, 2160]]) for (const t of ['same', 1080, 2160]) for (const up of [2, 4]) for (const quality of ['fast', 'best']) {
    const p = planSize(w, h, videoScale(w, h, t), { up, quality, even: true });
    assert.ok(p.outW % 2 === 0 && p.outH % 2 === 0, `${w}x${h} ${t}: ${p.outW}x${p.outH}`);
    assert.ok(Math.max(p.outW, p.outH) <= 3840 && p.inW <= w && p.inH <= h);
    assert.equal(p.netW, (p.inW * up) / p.div);
    assert.ok(Math.abs(p.outW / p.outH / (w / h) - 1) < 0.02);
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
