import { $, canvasBlob, compare, esc, exportFiles, fitWithin, progressPanel, readPanel, segmented, slider, toCanvas, toast, toggle } from './dom.js';
import { maxPixels, cancel, engineInfo, isMobile, rest, run, stayAwake } from './engine.js';
import { guarded } from './guard.js';
import { aiSeconds, formatTime, MODELS, photoModel, planSize } from './plan.js';
import { applyTone, measureTone } from './tone.js';
import { saveItem } from './db.js';
import { keepsLibrary } from './offline.js';
import { settings } from './settings.js';

const VIEW = 2048;

export const decodePhoto = (file) => guarded(() => openPhoto(file));

async function openPhoto(file) {
  let source, link;
  try {
    // Phones go through <img>: it can shrink a 48-megapixel photo while opening it.
    if (isMobile) throw 0;
    source = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    // Safari also opens HEIC through <img> only.
    source = new Image();
    link = source.src = URL.createObjectURL(file);
    try { await new Promise((res, rej) => { source.onload = res; source.onerror = rej; }); } catch {
      URL.revokeObjectURL(link);
      throw new Error(`"${file.name}" could not be opened as a photo.`);
    }
  }
  const w = source.naturalWidth ?? source.width, h = source.naturalHeight ?? source.height;
  const s = Math.min(1, Math.sqrt(maxPixels() / (w * h)));
  const canvas = toCanvas(source, Math.floor(w * s) || 1, Math.floor(h * s) || 1);
  source.close?.();
  if (link) { source.src = ''; URL.revokeObjectURL(link); }
  return { canvas, w, h };
}

function hasAlpha(file, canvas) {
  if (!/png|webp|avif|gif/.test(file.type)) return false;
  const [w, h] = fitWithin(canvas.width, canvas.height, 256);
  const d = toCanvas(canvas, w, h).getContext('2d').getImageData(0, 0, w, h).data;
  for (let i = 3; i < d.length; i += 4) if (d[i] < 250) return true;
  return false;
}

/** Lays the original back over the AI result, then colour, then transparency. */
function compose(src, ai, w, h, { strength, color, tone, alpha }) {
  const out = toCanvas(ai, w, h, color), c = out.getContext('2d');
  if (strength < 1) {
    c.globalAlpha = 1 - strength;
    c.drawImage(src, 0, 0, w, h);
    c.globalAlpha = 1;
  }
  if (color) {
    for (let y = 0; y < h; y += 512) { // in strips, to keep memory low on phones
      const d = c.getImageData(0, y, w, Math.min(512, h - y));
      applyTone(d.data, tone);
      c.putImageData(d, 0, y);
    }
  }
  if (alpha) {
    c.globalCompositeOperation = 'destination-in';
    c.drawImage(src, 0, 0, w, h);
  }
  return out;
}

const outName = (file, ext) => `${file.name.replace(/\.[^.]+$/, '')}-enhanced.${ext}`;
const toneOf = (canvas) => {
  const [w, h] = fitWithin(canvas.width, canvas.height, 512);
  return measureTone(toCanvas(canvas, w, h).getContext('2d').getImageData(0, 0, w, h).data);
};

async function encode(canvas, file, alpha) {
  const png = alpha || settings.format === 'png';
  const blob = await canvasBlob(canvas, png ? 'image/png' : 'image/jpeg', 0.94);
  return new File([blob], outName(file, png ? 'png' : 'jpg'), { type: blob.type });
}

async function remember(id, file, canvas) {
  if (!keepsLibrary) return;
  const [w, h] = fitWithin(canvas.width, canvas.height, 480);
  const thumb = await canvasBlob(toCanvas(canvas, w, h), 'image/jpeg', 0.8);
  await saveItem({ id, kind: 'photo', name: file.name, w: canvas.width, h: canvas.height, size: file.size, thumb, at: Date.now() }, file);
}

/** On phones this empties `canvas`: the original is opened again if it is needed later. */
const aiPass = async (canvas, o, onProgress) => {
  const bitmap = await createImageBitmap(canvas);
  if (isMobile) canvas.width = canvas.height = 0;
  const r = await run('photo', { bitmap, scale: o.scale, quality: o.level, model: o.model, maxPixels: maxPixels() }, { onProgress, transfer: [bitmap] });
  if (isMobile) { // building the finished photo needs the memory more than the engine does
    rest();
    await new Promise((res) => { setTimeout(res, 100); });
  }
  return Object.assign(r.bitmap, { outW: r.w, outH: r.h });
};

/** Builds and encodes the finished photo; `original` is only asked for when it shows through. */
const finish = (original, ai, o, file) => guarded(async () => {
  const src = o.strength < 1 || o.alpha ? await original() : null;
  const full = compose(src, ai, ai.outW, ai.outH, o);
  return { full, file: await encode(full, file, o.alpha) };
});

export async function photoScreen(root, { files, preset }, go) {
  let alive = true, busy = false, ai = null, ready = null, timer, stamp = 0;
  const id = crypto.randomUUID?.() ?? String(Math.random());
  const batch = files.length > 1;
  root.innerHTML = `
    <div class="editor">
      <div class="stage" id="stage"><p class="wait">Opening…</p></div>
      <form class="card panel" id="panel" onsubmit="return false"></form>
    </div>`;
  const stage = $('#stage', root), panel = $('#panel', root);
  let photo;
  try { photo = await decodePhoto(files[0]); } catch (e) {
    toast(e.message);
    if (alive) go('home');
    return () => { alive = false; };
  }
  if (!root.contains(stage)) return () => {};
  const src = photo.canvas, alpha = hasAlpha(files[0], src), tone = toneOf(src);
  const original = async () => {
    if (!src.width) {
      const { canvas } = await decodePhoto(files[0]);
      size = { w: src.width = canvas.width, h: src.height = canvas.height };
      src.getContext('2d').drawImage(canvas, 0, 0);
      canvas.width = 0;
    }
    return src;
  };
  let size = { w: src.width, h: src.height };
  const [vw, vh] = fitWithin(src.width, src.height, VIEW);
  const small = src.width * src.height < 2.5e6;
  panel.innerHTML = `
    ${segmented('model', 'Fix', [['detail', 'Detail'], ['denoise', 'Heavy noise']], preset === 'denoise' ? 'denoise' : 'detail')}
    ${segmented('scale', 'Size', [[1, 'Same'], [2, '2×'], [4, '4×']], small && preset !== 'denoise' ? 2 : 1)}
    ${segmented('quality', 'Quality', [['fast', 'Fast'], ['best', 'Best']], 'fast')}
    ${slider('strength', 'AI strength', settings.strength)}
    ${toggle('color', 'Auto light and color', settings.color)}
    <p class="note" id="note"></p>
    <div id="act" class="act"></div>`;
  stage.innerHTML = '';
  stage.style.setProperty('--ratio', vw / vh);
  stage.style.aspectRatio = `${vw}/${vh}`;
  const view = compare(stage), before = toCanvas(src, vw, vh);
  view.set(before, null);

  const opts = () => {
    const f = readPanel(panel);
    const model = photoModel(f.get('model'), f.get('quality'));
    // Only the noise remover works at reduced size in Fast; the others keep every pixel.
    const level = model === 'denoise' ? f.get('quality') : 'best';
    return { model, level, scale: +f.get('scale'), strength: f.get('strength') / 100, color: f.has('color'), tone, alpha };
  };
  let info = null;
  const describe = () => {
    const o = opts(), p = planSize(size.w, size.h, o.scale, { up: MODELS[o.model].up, quality: o.level, maxPixels: maxPixels() });
    const capped = p.outW < photo.w * o.scale * 0.97;
    let t = `${photo.w} × ${photo.h} to <b>${p.outW} × ${p.outH}</b>`;
    if (capped) t += `. That is the largest picture this ${isMobile ? 'phone' : 'browser'} can save.`;
    if (info) t += `<br>${batch ? `First of ${files.length} photos: a` : 'A'}bout ${formatTime(aiSeconds(p.inW, p.inH, o.model, info) * 1.1)}${info.backend === 'cpu' && o.model !== 'lite' ? '. This browser has no graphics acceleration for AI, so Fast is recommended.' : ''}`;
    else t += '<br>Starting the AI…';
    if (!keepsLibrary && (ai || batch)) t += '<br>The browser keeps no copy: save before you leave this page.';
    $('#note', panel).innerHTML = t;
  };
  const act = $('#act', panel);
  const lock = (on) => { busy = on; for (const f of panel.querySelectorAll('.field input')) f.disabled = on; };

  const showStart = () => {
    act.innerHTML = `<button class="btn" type="button" id="start">${batch ? `Enhance ${files.length} photos` : ai ? 'Enhance again' : 'Enhance'}</button>`;
    $('#start', act).onclick = () => (batch ? startBatch() : start());
  };

  // The finished file is prepared before the tap: phones only open the share
  // sheet directly from a tap, not after a long wait.
  const prepare = (delay) => {
    const mine = ++stamp;
    ready = null;
    act.innerHTML = `<button class="btn" type="button" disabled>Preparing…</button>`;
    clearTimeout(timer);
    timer = setTimeout(async () => {
      try {
        const { full, file } = await finish(original, ai, opts(), files[0]);
        if (isMobile) src.width = src.height = 0;
        if (mine !== stamp || !alive) { full.width = 0; return; }
        ready = file;
        act.innerHTML = `<button class="btn" type="button" id="save">${isMobile ? 'Save to Photos' : 'Download'}</button>`;
        $('#save', act).onclick = () => exportFiles([ready], isMobile);
        await remember(id, file, full).catch(() => toast('Not kept in your library: storage is full. You can still save it.'));
        full.width = 0;
      } catch (e) { toast(e.message); if (alive) showStart(); }
    }, delay);
  };
  const refresh = () => view.set(null, compose(before, ai, vw, vh, opts()));

  async function start() {
    lock(true);
    const update = progressPanel(act, 'Enhancing', cancel);
    try {
      if (isMobile) { ai?.close(); ai = null; }
      const result = await stayAwake(async () => aiPass(await original(), opts(), (v) => update(v, formatTime)));
      if (!alive) { result.close(); return; }
      ai?.close();
      ai = result;
      refresh();
      describe();
      scrollTo({ top: 0, behavior: 'smooth' });
      lock(false);
      prepare(0);
    } catch (e) {
      if (!alive) return;
      lock(false);
      showStart();
      if (!e.cancelled) toast(e.message, 7000);
    }
  }

  async function startBatch() {
    lock(true);
    let i = 0, stop = false, failed = 0;
    const finished = [];
    const update = progressPanel(act, 'Enhancing', () => { stop = true; cancel(); });
    await stayAwake(async () => {
      for (; i < files.length && !stop && alive; i++) {
        $('.progress b', act).textContent = `Photo ${i + 1} of ${files.length}`;
        try {
          const open = i ? async () => (await decodePhoto(files[i])).canvas : original;
          const canvas = await open(), a = hasAlpha(files[i], canvas), o = { ...opts(), tone: toneOf(canvas), alpha: a };
          const bmp = await aiPass(canvas, opts(), (v) => update((i + v) / files.length, formatTime));
          const { full, file } = await finish(async () => (canvas.width ? canvas : open()), bmp, o, files[i]);
          bmp.close();
          await remember(crypto.randomUUID?.() ?? `${id}-${i}`, file, full);
          finished.push(file);
          full.width = 0;
          if (i || isMobile) canvas.width = 0;
        } catch (e) { if (!e.cancelled) { failed++; toast(`${esc(files[i].name)}: ${e.message}`, 6000); } }
      }
    });
    lock(false);
    if (!alive) return;
    if (failed) toast(`${failed} of ${files.length} photos could not be enhanced.`, 6000);
    if (keepsLibrary) { if (stop) showStart(); else go('library'); return; }
    if (!finished.length) return showStart();
    act.innerHTML = `<button class="btn" type="button" id="save">${isMobile ? 'Save' : 'Download'} ${finished.length} ${finished.length === 1 ? 'photo' : 'photos'}</button>`;
    $('#save', act).onclick = () => exportFiles(finished, isMobile);
  }

  panel.oninput = (e) => {
    if (busy) return;
    if (e.target.name === 'strength') $('output', panel).textContent = `${e.target.value}%`;
    describe();
    if (['strength', 'color'].includes(e.target.name)) { if (ai) { refresh(); prepare(500); } }
    else { stamp++; clearTimeout(timer); showStart(); }
  };
  describe();
  showStart();
  engineInfo().then((v) => {
    if (!alive) return;
    info = v;
    describe();
  }, (e) => { if (alive) $('#note', panel).textContent = e.message; });

  return () => {
    alive = false;
    clearTimeout(timer);
    if (busy) cancel();
    ai?.close();
    src.width = before.width = 0;
    setTimeout(rest, 500);
  };
}
