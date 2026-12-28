import { $, compare, canvasBlob, exportFiles, fitWithin, progressPanel, readPanel, segmented, slider, toCanvas, toast, toggle } from './dom.js';
import { cancel, engineInfo, isMobile, maxVideoSide, rest, run, stayAwake } from './engine.js';
import { aiSeconds, formatBytes, formatTime, gameShort, gameSize, MODELS, planSize, videoQuality, videoScale } from './plan.js';
import { getFile, saveItem } from './db.js';
import { keepsLibrary } from './offline.js';
import { settings } from './settings.js';

const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export async function videoScreen(root, { files: [file], preset }, go) {
  let alive = true, busy = false, info = null, resultUrl = null;
  const url = URL.createObjectURL(file);
  root.innerHTML = `
    <div class="editor">
      <div><div class="stage" id="stage"><video src="${url}" controls playsinline muted preload="auto"></video></div><div class="stage" id="cmp" hidden></div></div>
      <form class="card panel" id="panel" onsubmit="return false"><p class="wait">Reading the video…</p></form>
    </div>`;
  const stage = $('#stage', root), cmp = $('#cmp', root), panel = $('#panel', root), video = $('video', stage);
  const done = () => {
    alive = false;
    if (busy) cancel();
    URL.revokeObjectURL(url);
    if (resultUrl) URL.revokeObjectURL(resultUrl);
    if (keepsLibrary || !resultUrl) setTimeout(rest, 500);
    // The minute lets a download that just started finish reading the file.
    const before = Date.now();
    if (!keepsLibrary && resultUrl) setTimeout(() => run('forget', { before }).catch(() => {}).then(rest), 60000);
  };
  if (!('VideoEncoder' in window)) {
    panel.innerHTML = '<p class="note">This browser cannot edit video. On iPhone, update to iOS 17 or later. On a computer, use a current Chrome, Edge or Safari.</p>';
    return done;
  }
  let meta;
  try { meta = await run('probe', { file }); } catch (e) {
    toast(e.message, 6000);
    go('home');
    return done;
  }
  if (!root.contains(stage)) { done(); return done; }
  const short = Math.min(meta.w, meta.h);
  for (const el of [stage, cmp]) { el.style.aspectRatio = `${meta.w}/${meta.h}`; el.style.setProperty('--ratio', meta.w / meta.h); }
  const sizes = [['same', 'Same'], ...[[1080, '1080p'], [1440, '2K'], [2160, '4K']].filter(([v]) => v > short * 1.1 && videoScale(meta.w, meta.h, v, maxVideoSide()) > 1.05)];
  panel.innerHTML = `
    ${segmented('mode', 'Method', [['fast', 'Fast'], ['ai', 'AI detail'], ['game', 'Game look']], preset === 'game' ? 'game' : 'fast')}
    ${segmented('look', 'Style', [['classic', 'Classic'], ['ai', 'AI model']], 'classic')}
    ${segmented('target', 'Size', sizes, sizes[1]?.[0] ?? 'same')}
    ${segmented('model', 'Fix', [['lite', 'Detail'], ['denoise', 'Heavy noise']], 'lite')}
    ${slider('strength', 'Strength', settings.strength)}
    ${toggle('color', 'Boost color', settings.color)}
    ${meta.duration > 2 ? `<fieldset class="field trim"><legend>Part to enhance<output id="cut"></output></legend>
      <input type="range" name="start" aria-label="Start" min="0" max="${meta.duration}" step="0.1" value="0">
      <input type="range" name="end" aria-label="End" min="0" max="${meta.duration}" step="0.1" value="${meta.duration}"></fieldset>` : ''}
    <p class="note" id="note"></p>
    <div id="act" class="act"></div>`;
  const act = $('#act', panel);
  const opts = () => {
    const f = readPanel(panel), target = f.get('target');
    return {
      file, mode: f.get('mode'), look: f.get('look'), model: f.get('model'), strength: f.get('strength') / 100, color: f.has('color'),
      scale: videoScale(meta.w, meta.h, target === 'same' ? 'same' : +target, maxVideoSide()), quality: f.get('model') === 'denoise' ? 'fast' : videoQuality(meta.w, meta.h, info?.backend),
      start: +(f.get('start') ?? 0), end: +(f.get('end') ?? meta.duration),
    };
  };
  const needsAI = (o) => o.mode === 'ai' || (o.mode === 'game' && o.look === 'ai');
  const describe = () => {
    const o = opts(), p = planSize(meta.w, meta.h, o.scale, { up: MODELS[o.model].up, quality: o.quality, even: true }), len = o.end - o.start;
    $('[data-field=model]', panel).hidden = o.mode !== 'ai';
    $('[data-field=look]', panel).hidden = o.mode !== 'game';
    if ($('#cut', panel)) $('#cut', panel).textContent = `${clock(o.start)} to ${clock(o.end)}`;
    let t = `${meta.w} × ${meta.h} to <b>${p.outW} × ${p.outH}</b>, ${clock(len)} long`;
    if (o.mode === 'fast') t += '<br>Sharpens, cleans light noise and enlarges on the graphics chip.';
    else if (o.mode === 'game' && o.look !== 'ai') t += '<br>Turns your video into an early-2000s 3D game: painted textures, hard edges, warm light.';
    else if (!info) t += '<br>Starting the AI…';
    else if (o.mode === 'game') {
      const { gw, gh } = gameSize(meta.w, meta.h, gameShort(info.backend));
      const sec = ((gw * gh * 1e-6 * 0.45 * info.msPerMP) / 1000 + 0.06) * len * meta.fps;
      t += `<br>Our own trained model, softer than Classic: smooth, clean surfaces. <b>About ${formatTime(sec)}</b>.`;
    }
    else {
      const sec = (aiSeconds(p.inW, p.inH, o.model, info) * 1.15 + 0.02) * len * meta.fps;
      t += `<br>Rebuilds every frame with AI: <b>about ${formatTime(sec)}</b>.${sec > 600 ? ' Pick a shorter part, a smaller size, or Fast.' : ''}`;
    }
    if (o.scale < 0.99) t += `<br>Made a little smaller so this ${isMobile ? 'phone' : 'computer'} does not run out of memory.`;
    if (isMobile) t += '<br>Keep the app open and the screen on until it finishes.';
    $('#note', panel).innerHTML = t;
  };
  const lock = (on) => { busy = on; for (const f of panel.querySelectorAll('.field input')) f.disabled = on; };
  const showVideo = (on) => { stage.hidden = !on; cmp.hidden = on; if (!on) video.pause(); };

  const showStart = () => {
    act.innerHTML = `<button class="btn" type="button" id="start">Enhance video</button><button class="btn ghost" type="button" id="peek">Preview this frame</button>`;
    $('#start', act).onclick = start;
    $('#peek', act).onclick = peek;
  };

  async function peek() {
    lock(true);
    act.innerHTML = '<button class="btn" type="button" disabled>Making a preview…</button>';
    try {
      const o = opts(), time = Math.min(Math.max(video.currentTime, o.start), o.end);
      const { before, after } = await run('frame', { ...o, time });
      if (!alive) return;
      const [w, h] = fitWithin(after.width, after.height, 2048);
      showVideo(false);
      scrollTo({ top: 0, behavior: 'smooth' });
      compare(cmp).set(toCanvas(before, w, h), toCanvas(after, w, h));
      before.close(); after.close();
      lock(false);
      showStart();
      $('#peek', act).textContent = 'Back to the video';
      $('#peek', act).onclick = () => { showVideo(true); showStart(); };
    } catch (e) { if (!alive) return; lock(false); showStart(); toast(e.message, 7000); }
  }

  async function start() {
    lock(true);
    video.pause();
    const update = progressPanel(act, 'Enhancing video', cancel);
    try {
      const o = opts();
      const r = await stayAwake(() => run('video', o, { onProgress: (v) => update(v, formatTime) }));
      if (!alive) return;
      const name = `${file.name.replace(/\.[^.]+$/, '')}-${o.mode === 'game' ? 'game' : 'enhanced'}.${r.ext}`;
      let out = new File([r.blob], name, { type: r.blob.type });
      const id = crypto.randomUUID?.() ?? String(Math.random());
      if (keepsLibrary) try {
        await saveItem({ id, kind: 'video', name, w: r.w, h: r.h, size: out.size, thumb: await poster(o), at: Date.now() }, out);
        out = (await getFile(id)) ?? out;
      } catch { toast('Not kept in your library: storage is full. Save it now.', 6000); }
      if (!alive) return;
      if (resultUrl) URL.revokeObjectURL(resultUrl);
      video.src = resultUrl = URL.createObjectURL(out);
      showVideo(true);
      scrollTo({ top: 0, behavior: 'smooth' });
      lock(false);
      act.innerHTML = `<button class="btn" type="button" id="save">${isMobile ? 'Save to Photos' : 'Download'} · ${formatBytes(out.size)}</button><button class="btn ghost" type="button" id="again">Change settings</button>`;
      $('#save', act).onclick = () => exportFiles([out], isMobile);
      $('#again', act).onclick = () => { video.src = url; describe(); showStart(); };
      $('#note', panel).innerHTML = `Done. <b>${r.w} × ${r.h}</b>${keepsLibrary ? ', saved in your library.' : '. The browser keeps no copy: save it before you leave this page.'}`;
      if (r.lostAudio) toast('The sound track could not be kept on this browser.', 7000);
    } catch (e) {
      if (!alive) return;
      lock(false);
      showStart();
      if (!e.cancelled) toast(e.message, 7000);
    }
  }

  async function poster(o) {
    const { before, after } = await run('frame', { ...o, mode: o.mode === 'game' ? 'game' : 'fast', time: o.start });
    before.close();
    const [w, h] = fitWithin(after.width, after.height, 480);
    const blob = await canvasBlob(toCanvas(after, w, h), 'image/jpeg', 0.8);
    after.close();
    return blob;
  }

  panel.oninput = (e) => {
    if (busy) return;
    const { name } = e.target;
    if (name === 'strength') $('[data-field=strength] output', panel).textContent = `${e.target.value}%`;
    if (name === 'start' || name === 'end') {
      const a = panel.elements.start, b = panel.elements.end, gap = Math.min(1, meta.duration);
      if (name === 'start') a.value = Math.min(+a.value, b.value - gap); else b.value = Math.max(+b.value, +a.value + gap);
      if (!resultUrl || video.src === url) video.currentTime = +e.target.value;
    }
    if (video.src !== url) video.src = url;
    if ((name === 'mode' || name === 'look') && !info && needsAI(opts())) {
      engineInfo().then((v) => { info = v; if (alive && !busy) describe(); }, (err) => toast(err.message, 7000));
    }
    if (!cmp.hidden) showVideo(true);
    describe();
    showStart();
  };
  describe();
  showStart();
  return done;
}
