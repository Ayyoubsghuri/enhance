import gpuWasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url';
import gpuMjs from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url';
import cpuWasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import cpuMjs from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url';
import {
  ALL_FORMATS, BlobSource, BufferTarget, Conversion, Input, Mp4OutputFormat, Output,
  QUALITY_HIGH, StreamTarget, VideoSampleSink, WebMOutputFormat, canEncodeAudio, getFirstEncodableVideoCodec,
} from 'mediabunny';
import { MODELS, gameShort, gameSize, fitTile, planSize, tileAxis } from './plan.js';
import { FastEnhancer } from './fastgl.js';
import { LiteGL } from './litegl.js';
import { GameLook } from './gamegl.js';

let modelBase, mobile, webkit, single, gentle, testTile, testGL, engine;
let cancelled = false;
let conversion = null;

class Cancelled extends Error {}
/** The engine itself broke: start it afresh next time. */
function broken(e) {
  console.warn('[engine] stopped:', e);
  engine = null;
  return Object.assign(new Error('The AI stopped, most likely for lack of memory. Please try again: it will now use less.'), { memory: true });
}
const absolute = (u) => new URL(u, self.location.href).href;

/* ---------- AI engine ---------- */

async function openSession(backend, model) {
  const direct = backend === 'gl' && model === 'lite';
  if (!direct) await (runtime ??= loadRuntime(backend.startsWith('gpu')).catch((e) => { runtime = null; throw e; }));
  const file = direct ? 'lite-gl.bin' : `${model}-${backend === 'gpu16' ? 'fp16' : 'fp32'}.onnx`;
  const res = await fetch(modelBase + file);
  if (!res.ok) throw new Error('The AI model could not be loaded. Connect to the internet once and try again.');
  if (direct) return new LiteGL(await res.arrayBuffer());
  return ort.InferenceSession.create(new Uint8Array(await res.arrayBuffer()), {
    executionProviders: [backend.startsWith('gpu') ? 'webgpu' : 'wasm'],
    graphOptimizationLevel: 'all',
  });
}

/** Runs a colour ramp through the network. Some phone GPUs accept the model but
 *  return black or garbage, so a backend is only used if the picture survives. */
async function selfTest(session, tile) {
  const n = tile * tile, input = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    input[i] = (i % tile) / tile;
    input[n + i] = Math.floor(i / tile) / tile;
    input[2 * n + i] = 0.5;
  }
  const bytes = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) bytes[i * 4 + c] = input[c * n + i] * 255;
  const direct = async () => {
    const d = session.run(bytes, tile, tile, false), W = tile * 2;
    for (let y = 16; y < W; y += 61) for (let x = 16; x < W; x += 53) {
      const i = (y * W + x) * 4;
      if (!(Math.abs(d[i] / 255 - x / W) < 0.15 && Math.abs(d[i + 1] / 255 - y / W) < 0.15)) throw new Error('WebGL self-test failed');
    }
  };
  const once = session instanceof LiteGL ? direct : async () => {
    const { output } = await session.run({ input: new ort.Tensor('float32', input, [1, 3, tile, tile]) });
    const d = output.data, W = tile * 2;
    for (let y = 16; y < W; y += 61) for (let x = 16; x < W; x += 53) {
      const i = y * W + x;
      if (!(Math.abs(d[i] - x / W) < 0.15 && Math.abs(d[W * W + i] - y / W) < 0.15)) throw new Error('GPU self-test failed');
    }
    output.dispose();
  };
  await once(); // includes shader compilation
  const t = performance.now();
  await once();
  return performance.now() - t;
}

let ort, runtime;
/** Without a usable GPU the plain engine is enough: half the size, and faster. */
async function loadRuntime(gpu) {
  if (webkit && !WebAssembly.Memory.capped) {
    // The engine reserves 4 GB of shared memory, which iPhones may refuse: 1 GB is plenty.
    const Memory = WebAssembly.Memory;
    WebAssembly.Memory = function (d) { return new Memory(d.shared && d.maximum > 16384 ? { ...d, maximum: 16384 } : d); };
    WebAssembly.Memory.prototype = Memory.prototype; // keeps instanceof working
    WebAssembly.Memory.capped = true;
  }
  ort = gpu ? await import('onnxruntime-web/webgpu') : await import('onnxruntime-web/wasm');
  ort.env.logLevel = 'error';
  ort.env.wasm.wasmPaths = gpu ? { wasm: absolute(gpuWasm), mjs: absolute(gpuMjs) } : { wasm: absolute(cpuWasm), mjs: absolute(cpuMjs) };
  ort.env.wasm.numThreads = self.crossOriginIsolated && !single && !gentle ? Math.min(webkit && mobile ? 1 : mobile ? 3 : 8, Math.max(1, (navigator.hardwareConcurrency || 2) - 1)) : 1;
  ort.env.wasm.initTimeout = 60000;
}

async function startEngine() {
  const order = webkit && gentle < 2 || testGL ? ['gl', 'cpu'] : ['cpu'];
  try {
    const adapter = webkit && !testTile ? null : await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
    // A software-emulated GPU is far slower than the CPU engine.
    const emulated = adapter?.info?.isFallbackAdapter || /swiftshader/i.test(adapter?.info?.architecture ?? '');
    if (adapter && gentle < 2 && (!emulated || testTile)) order.unshift(...(adapter.features.has('shader-f16') ? ['gpu16', 'gpu32'] : ['gpu32']));
  } catch { /* no usable GPU */ }
  runtime = order[0].startsWith('gpu') ? loadRuntime(true) : null;
  await runtime;
  let last;
  for (const backend of order) {
    // Large tiles waste less on overlap; slow networks get smaller ones so Cancel stays quick.
    const tiles = testTile ? { lite: testTile, nerve: testTile, denoise: testTile }
      : gentle ? { lite: 256, nerve: 128, denoise: 128 }
        : !backend.startsWith('gpu') ? { lite: mobile ? 512 : 768, nerve: 192, denoise: 192 }
          : mobile ? { lite: 512, nerve: 256, denoise: 192 } : { lite: 768, nerve: 384, denoise: 256 };
    const probe = Math.min(backend === 'gl' ? 256 : 384, tiles.lite);
    let session;
    try {
      session = await openSession(backend, 'lite');
      const ms = await selfTest(session, probe), msPerMP = ms / (probe ** 2 * 1e-6);
      if (backend === 'gl' && msPerMP > 4000 && !testGL) throw new Error('No real graphics chip');
      return { backend, runtime: order[0].startsWith('gpu') ? 'gpu' : 'cpu', tiles, msPerMP, sessions: { lite: session } };
    } catch (e) {
      console.warn(`[engine] ${backend} unavailable:`, e);
      last = e;
      await session?.release().catch(() => {});
    }
  }
  throw last;
}

function getEngine() {
  engine ??= startEngine().catch((e) => { engine = null; throw e; });
  return engine;
}

async function getSession(eng, model) {
  if (mobile) for (const other of Object.keys(eng.sessions)) if (other !== model) { // one at a time on phones
    await eng.sessions[other].release().catch(() => {});
    delete eng.sessions[other];
  }
  return (eng.sessions[model] ??= await openSession(eng.backend, model));
}

/** Lets a waiting "cancel" message in; the CPU engine never yields by itself. */
const { port1, port2 } = new MessageChannel();
const breathe = () => new Promise((res) => { port1.onmessage = res; port2.postMessage(0); });

/** Runs the network over `source` (canvas or bitmap, read as w x h) tile by tile, so
 *  the pixels of the whole picture are never copied at once. Every finished piece
 *  is handed to `emit(ImageData, x, y)` in network-output coordinates. */
async function runTiles(source, w, h, div, model, emit, onTile) {
  const eng = await getEngine();
  const session = await getSession(eng, model);
  const { up, pad } = MODELS[model], max = eng.tiles[model];
  const tw = fitTile(w, max, pad), th = fitTile(h, max, pad), n = tw * th;
  const xs = tileAxis(w, tw, pad), ys = tileAxis(h, th, pad);
  // The 2x networks can return the box-reduced picture themselves: 4x less to copy.
  const reduced = up === 2 && div === 2, name = reduced ? 'same' : 'output';
  const mul = up / div, box = reduced ? 1 : div, W = tw * mul * box, plane = W * th * mul * box, norm = 255 / (box * box);

  const reader = context(new OffscreenCanvas(tw, th), true), fx = source.width / w, fy = source.height / h;
  const direct = session instanceof LiteGL, input = direct ? new Uint8ClampedArray(n * 4) : new Float32Array(n * 3);
  const infer = async ({ tx, ty }) => {
    const rw = Math.min(tw, w - tx.start), rh = Math.min(th, h - ty.start);
    reader.clearRect(0, 0, tw, th);
    reader.drawImage(source, tx.start * fx, ty.start * fy, rw * fx, rh * fy, 0, 0, rw, rh);
    const { data } = reader.getImageData(0, 0, tw, th);
    for (let y = 0, i = 0; y < th; y++) {
      const row = Math.min(rh - 1, y) * tw;
      for (let x = 0; x < tw; x++, i++) {
        const p = (row + Math.min(rw - 1, x)) * 4;
        if (direct) {
          for (let c = 0; c < 4; c++) input[i * 4 + c] = data[p + c];
          continue;
        }
        input[i] = data[p] / 255;
        input[n + i] = data[p + 1] / 255;
        input[2 * n + i] = data[p + 2] / 255;
      }
    }
    if (direct) try { return { data: session.run(input, tw, th, reduced), dispose() {} }; } catch (e) { throw broken(e); }
    try { return (await session.run({ input: new ort.Tensor('float32', input, [1, 3, th, tw]) }, [name]))[name]; } catch (e) { throw broken(e); }
  };
  const finish = ({ tx, ty }, output) => {
    if (direct) { // already finished pixels: cut the overlap off
      const f = reduced ? 1 : 2, W = tw * f;
      if (f !== mul) throw new Error('Unsupported size');
      const pw = (tx.to - tx.from) * f, ph = (ty.to - ty.from) * f, piece = new ImageData(pw, ph);
      for (let y = 0; y < ph; y++) {
        const k = (((ty.from - ty.start) * f + y) * W + (tx.from - tx.start) * f) * 4;
        piece.data.set(output.data.subarray(k, k + pw * 4), y * pw * 4);
      }
      return emit(piece, tx.from * mul, ty.from * mul);
    }
    const o = output.data, pw = (tx.to - tx.from) * mul, ph = (ty.to - ty.from) * mul;
    const piece = new ImageData(pw, ph), out = piece.data;
    const ox = (tx.from - tx.start) * mul * box, oy = (ty.from - ty.start) * mul * box;
    for (let y = 0, q = 0; y < ph; y++) for (let x = 0; x < pw; x++, q += 4) {
      let r = 0, g = 0, b = 0;
      for (let j = 0; j < box; j++) {
        let k = (oy + y * box + j) * W + ox + x * box;
        for (let i = 0; i < box; i++, k++) { r += o[k]; g += o[plane + k]; b += o[2 * plane + k]; }
      }
      out[q] = r * norm; out[q + 1] = g * norm; out[q + 2] = b * norm; out[q + 3] = 255;
    }
    output.dispose();
    emit(piece, tx.from * mul, ty.from * mul);
  };

  const todo = ys.flatMap((ty) => xs.map((tx) => ({ tx, ty })));
  let ready = null;
  for (const [i, job] of todo.entries()) {
    await breathe();
    if (cancelled) { ready?.output.dispose(); throw new Cancelled(); }
    // While the graphics chip works on this tile, the previous one is written out.
    const running = infer(job);
    running.catch(() => {});
    if (ready) finish(ready.job, ready.output);
    ready = { job, output: await running };
    onTile?.((i + 1) / todo.length);
  }
  finish(ready.job, ready.output);
}

/** The trained Game Look model over one whole picture (RGBA in, RGBA out). */
async function runGame({ width: w, height: h, data }) {
  const eng = await getEngine();
  await breathe();
  if (cancelled) throw new Cancelled();
  const n = w * h, input = new Float32Array(n * 3);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    input[i] = data[p] / 255;
    input[n + i] = data[p + 1] / 255;
    input[2 * n + i] = data[p + 2] / 255;
  }
  const infer = async (session) => {
    const { output } = await session.run({ input: new ort.Tensor('float32', input, [1, 3, h, w]) });
    const o = output.data, image = new ImageData(w, h), out = image.data;
    let off = 0;
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      out[p] = o[i] * 255; out[p + 1] = o[n + i] * 255; out[p + 2] = o[2 * n + i] * 255; out[p + 3] = 255;
      off += Math.abs(o[n + i] - input[n + i]);
    }
    output.dispose();
    // The look stays close to the footage, so a large shift means a broken GPU result.
    if (!(off / n < 0.25)) throw new Error('Game Look self-test failed');
    return image;
  };
  try {
    return await infer(await getSession(eng, 'game'));
  } catch (e) {
    if (!eng.backend.startsWith('gpu') || eng.gameOnCpu) throw e;
    console.warn('[engine] Game Look moves to the CPU:', e);
    eng.gameOnCpu = true;
    await eng.sessions.game?.release().catch(() => {});
    eng.sessions.game = await openSession('cpu', 'game');
    return infer(eng.sessions.game);
  }
}

const context = (canvas, read) => {
  const c = canvas.getContext('2d', { willReadFrequently: read });
  if (!c) throw new Error('This device ran out of memory. Try a smaller size.');
  c.imageSmoothingQuality = 'high';
  return c;
};

/* ---------- jobs ---------- */

const jobs = {
  async engine() {
    const { backend, runtime, tiles, msPerMP } = await getEngine();
    return { backend, runtime, tiles, msPerMP };
  },

  /** AI pass over one photo. Strength and colour are applied later by the page. */
  async photo({ bitmap, scale, quality, maxPixels, model }, progress) {
    const p = planSize(bitmap.width, bitmap.height, scale, { up: MODELS[model].up, quality, maxPixels });
    const canvas = new OffscreenCanvas(p.netW, p.netH), c = context(canvas);
    await runTiles(bitmap, p.inW, p.inH, p.div, model, (piece, x, y) => c.putImageData(piece, x, y), progress);
    bitmap.close();
    return { bitmap: canvas.transferToImageBitmap(), w: p.outW, h: p.outH };
  },

  async forget({ before }) {
    await dropRenders(await navigator.storage.getDirectory(), before);
    return {};
  },

  async probe({ file }) {
    const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
    try {
      const track = await input.getPrimaryVideoTrack();
      if (!track) throw new Error('No picture was found in that video.');
      const codec = await track.getCodec();
      if (!(await track.canDecode())) throw new Error(`This browser cannot open ${codec ? codec.toUpperCase() : 'this kind of'} video.`);
      const [w, h, duration, stats, audio] = await Promise.all([
        track.getDisplayWidth(), track.getDisplayHeight(), input.computeDuration(),
        track.computePacketStats(120), input.getPrimaryAudioTrack(),
      ]);
      return { w, h, duration, fps: Math.round(stats.averagePacketRate * 100) / 100 || 30, hasAudio: !!audio };
    } finally { input.dispose(); }
  },

  /** One enhanced frame, for the before/after preview. */
  async frame(opts) {
    const input = new Input({ source: new BlobSource(opts.file), formats: ALL_FORMATS });
    let enhance;
    try {
      const track = await input.getPrimaryVideoTrack();
      const sample = await new VideoSampleSink(track).getSample(opts.time) ?? await new VideoSampleSink(track).getSample(await track.getFirstTimestamp());
      if (!sample) throw new Error('That moment of the video could not be read.');
      enhance = frameEnhancer(opts, await track.getDisplayWidth(), await track.getDisplayHeight());
      const after = await enhance(sample);
      const before = enhance.source;
      sample.close();
      return { before: await createImageBitmap(before), after: await createImageBitmap(after) };
    } finally { enhance?.dispose(); input.dispose(); }
  },

  async video(opts, progress) {
    const input = new Input({ source: new BlobSource(opts.file), formats: ALL_FORMATS });
    let enhance, sink;
    try {
      const track = await input.getPrimaryVideoTrack();
      const w = await track.getDisplayWidth(), h = await track.getDisplayHeight();
      enhance = frameEnhancer(opts, w, h);
      const { outW, outH } = enhance;
      const encode = { width: outW, height: outH, quality: QUALITY_HIGH };
      let codec = await getFirstEncodableVideoCodec(['avc', 'hevc'], encode);
      const webm = !codec;
      codec ??= await getFirstEncodableVideoCodec(['vp9', 'av1', 'vp8'], encode);
      if (!codec) throw new Error('This device cannot save video at that size. Choose a smaller one.');
      // Photos on iPhone only takes AAC sound inside an MP4.
      const sound = await (await input.getPrimaryAudioTrack())?.getCodec();
      const toAac = !webm && sound && sound !== 'aac' && await canEncodeAudio('aac');
      sink = await openSink(webm ? 'webm' : 'mp4');
      const output = new Output({
        format: webm ? new WebMOutputFormat() : new Mp4OutputFormat({ fastStart: sink.stream ? false : 'in-memory' }),
        target: sink.target,
      });
      conversion = await Conversion.init({
        input, output, tracks: 'primary',
        trim: { start: opts.start, end: opts.end },
        audio: toAac ? { codec: 'aac' } : {},
        video: {
          codec, quality: QUALITY_HIGH, forceTranscode: true, allowTransformationMetadata: false,
          processedWidth: outW, processedHeight: outH, keyFrameInterval: 2,
          process: async (sample) => {
            if (cancelled) throw new Cancelled();
            return enhance(sample);
          },
        },
      });
      if (!conversion.isValid || !conversion.utilizedTracks.some((t) => t.type === 'video')) {
        throw new Error('This video cannot be processed on this device.');
      }
      const lostAudio = conversion.discardedTracks.some((d) => d.track.type === 'audio' && d.reason !== 'discarded_by_user');
      conversion.onProgress = (v) => progress(v);
      if (cancelled) throw new Cancelled();
      await conversion.execute();
      return { blob: await sink.finish(), w: outW, h: outH, ext: webm ? 'webm' : 'mp4', lostAudio };
    } catch (e) {
      await sink?.abort();
      if (cancelled) throw new Cancelled();
      throw e;
    } finally {
      conversion = null;
      enhance?.dispose();
      input.dispose();
    }
  },
};

/** Deletes temporary video files started before that moment. */
async function dropRenders(dir, before = Infinity) {
  const names = [];
  for await (const name of dir.keys()) if (name.startsWith('render-') && parseInt(name.slice(7), 10) < before) names.push(name);
  for (const name of names) await dir.removeEntry(name).catch(() => {});
}

/** Streams the result to private on-device storage where the browser can, so a
 *  long 4K video does not have to fit in memory. */
async function openSink(ext) {
  const type = `video/${ext}`;
  try {
    const dir = await navigator.storage.getDirectory();
    await dropRenders(dir);
    const name = `render-${Date.now()}.${ext}`;
    const handle = await dir.getFileHandle(name, { create: true });
    // Safari before 26 has no createWritable, only this older way to write a file.
    const sync = handle.createWritable ? null : await handle.createSyncAccessHandle();
    const writable = sync ? new WritableStream({
      write({ data, position }) { sync.write(data, { at: position }); },
      close() { sync.flush(); sync.close(); },
      abort() { sync.close(); },
    }) : await handle.createWritable();
    return {
      stream: true,
      target: new StreamTarget(writable, { chunked: true, chunkSize: mobile ? 2 ** 22 : 2 ** 24 }),
      finish: async () => new Blob([await handle.getFile()], { type }),
      abort: async () => { await writable.abort().catch(() => {}); await dir.removeEntry(name).catch(() => {}); },
    };
  } catch {
    const target = new BufferTarget();
    return { target, finish: async () => new Blob([target.buffer], { type }), abort: async () => {} };
  }
}

function frameEnhancer({ mode, look, scale, strength, color, model, quality }, w, h) {
  if (scale < 1) { // never hold a frame larger than the result
    w = Math.round(w * scale); h = Math.round(h * scale); scale = 1;
  }
  if (mode === 'game' && look === 'ai') return gameEnhancer({ scale, strength, color, quality }, w, h);
  const p = planSize(w, h, scale, { up: MODELS[model].up, quality, even: true });
  const { outW, outH, netW, netH } = p;
  const srcCanvas = new OffscreenCanvas(w, h), sc = context(srcCanvas);
  const gl = mode === 'game' ? new GameLook(w, h, outW, outH) : mode === 'fast' || color || netW !== outW ? new FastEnhancer(outW, outH) : null;
  let ai, ac;
  if (mode === 'ai') { ai = new OffscreenCanvas(netW, netH); ac = context(ai); }
  const run = async (sample) => {
    sample.draw(sc, 0, 0, w, h); // applies rotation
    if (mode !== 'ai') return gl.render(srcCanvas, w, h, { strength, color });
    ac.globalAlpha = 1;
    await runTiles(srcCanvas, p.inW, p.inH, p.div, model, (piece, x, y) => ac.putImageData(piece, x, y));
    if (strength < 1) {
      ac.globalAlpha = 1 - strength;
      ac.drawImage(srcCanvas, 0, 0, netW, netH);
    }
    return gl ? gl.render(ai, netW, netH, { strength: 0, color }) : ai;
  };
  return Object.assign(run, { source: srcCanvas, outW, outH, dispose: () => gl?.dispose() });
}

/** Game Look by the trained model, then enlarged on the graphics chip. */
function gameEnhancer({ scale, strength, color, quality }, w, h) {
  const { outW, outH } = planSize(w, h, scale, { quality, even: true });
  const srcCanvas = new OffscreenCanvas(w, h), sc = context(srcCanvas);
  const gl = new FastEnhancer(outW, outH);
  let work, wc;
  const run = async (sample) => {
    sample.draw(sc, 0, 0, w, h);
    if (!work) {
      const { gw, gh } = gameSize(w, h, gameShort((await getEngine()).backend));
      work = new OffscreenCanvas(gw, gh);
      wc = context(work, true);
    }
    wc.globalAlpha = 1;
    wc.drawImage(srcCanvas, 0, 0, work.width, work.height);
    wc.putImageData(await runGame(wc.getImageData(0, 0, work.width, work.height)), 0, 0);
    if (strength < 1) {
      wc.globalAlpha = 1 - strength;
      wc.drawImage(srcCanvas, 0, 0, work.width, work.height);
    }
    return gl.render(work, work.width, work.height, { strength: 0.4, color });
  };
  return Object.assign(run, { source: srcCanvas, outW, outH, dispose: () => gl.dispose() });
}

self.onmessage = async ({ data: { id, type, args } }) => {
  if (type === 'init') { ({ modelBase, mobile, webkit, single, gentle, testTile, testGL } = args); return; }
  if (type === 'cancel') { cancelled = true; conversion?.cancel().catch(() => {}); return; }
  if (type !== 'forget') cancelled = false;
  try {
    const value = await jobs[type](args, (v) => self.postMessage({ id, progress: v }));
    const transfer = Object.values(value).filter((v) => v instanceof ImageBitmap);
    self.postMessage({ id, value }, transfer);
  } catch (e) {
    self.postMessage({ id, error: e instanceof Cancelled ? 'cancelled' : e?.message || String(e), memory: e?.memory || e instanceof RangeError });
  }
};
