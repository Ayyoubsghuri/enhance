const P = {
  photo: '<rect x="3" y="4" width="18" height="16" rx="4"/><circle cx="8.5" cy="9.5" r="1.6"/><path d="m4 17 4.5-4 3.5 3 4-4.5L21 16"/>',
  video: '<rect x="3" y="5" width="18" height="14" rx="4"/><path d="m10 9 5 3-5 3z"/>',
  grain: '<path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1"/><circle cx="12" cy="12" r="3"/>',
  game: '<path d="M7.5 7h9a5 5 0 0 1 4.9 4l.8 4.2a2.6 2.6 0 0 1-4.6 2L16 15H8l-1.6 2.2a2.6 2.6 0 0 1-4.6-2L2.6 11a5 5 0 0 1 4.9-4zM8 9.5v3M6.5 11h3M15 11h.01M17.5 11h.01"/>',
  home: '<path d="M4 11.2 12 4l8 7.2V19a1.5 1.5 0 0 1-1.5 1.5H15V15H9v5.5H5.5A1.5 1.5 0 0 1 4 19z" fill="currentColor"/>',
  library: '<rect x="4" y="4" width="7" height="7" rx="2"/><rect x="13" y="4" width="7" height="7" rx="2"/><rect x="4" y="13" width="7" height="7" rx="2"/><rect x="13" y="13" width="7" height="7" rx="2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 3.5 14 6l3.2-.4.4 3.2 2.4 2.2v2l-2.4 2.2-.4 3.2L14 18l-2 2.5L10 18l-3.2.4-.4-3.2L4 13v-2l2.4-2.2.4-3.2L10 6z"/>',
  back: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  next: '<path d="m9 5 7 7-7 7"/>',
  split: '<path d="m9 7-5 5 5 5M15 7l5 5-5 5"/>',
  spark: '<path d="M11 4c.6 4.4 2.6 6.4 7 7-4.4.6-6.4 2.6-7 7-.6-4.4-2.6-6.4-7-7 4.4-.6 6.4-2.6 7-7zM18.5 3v4M16.5 5h4"/>',
  install: '<path d="M12 4v10M8 10.500l4 4 4-4M5 19h14"/>',
  share: '<path d="M12 15V4M8.5 7 12 3.5 15.5 7M7 11H6a1.5 1.5 0 0 0-1.5 1.5v6A1.5 1.5 0 0 0 6 20h12a1.5 1.5 0 0 0 1.5-1.5v-6A1.5 1.5 0 0 0 18 11h-1"/>',
  trash: '<path d="M4.5 7h15M9.5 7V4.500h5V7M6.5 7l.8 12.500h9.400L17.5 7"/>',
  zoom: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.500M11 8.5v5M8.5 11h5"/>',
  lock: '<rect x="5" y="10.5" width="14" height="9.5" rx="3"/><path d="M8 10.500V8a4 4 0 0 1 8 0v2.5"/>',
  code: '<path d="m8.5 7-5 5 5 5M15.5 7l5 5-5 5"/>',
  check: '<path d="m5 12.5 4.5 4.500L19 7.5"/>',
};
export const icon = (n) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[n]}</svg>`;
export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

let timer;
export function toast(text, ms = 3600) {
  const t = $('#toast');
  t.textContent = text;
  t.classList.add('on');
  clearTimeout(timer);
  timer = setTimeout(() => t.classList.remove('on'), ms);
}

export function sheet(html) {
  const d = $('#sheet');
  d.innerHTML = html;
  d.onclick = (e) => { if (e.target === d || e.target.closest('[data-close]')) d.close(); };
  d.showModal();
  return d;
}

export const segmented = (name, label, options, value) => `
  <fieldset class="field" data-field="${name}"><legend>${label}</legend><div class="seg">
    ${options.map(([v, t]) => `<label><input type="radio" name="${name}" value="${v}" ${String(v) === String(value) ? 'checked' : ''}><span>${t}</span></label>`).join('')}
  </div></fieldset>`;
export const slider = (name, label, value) => `
  <label class="field range" data-field="${name}"><span>${label}<output>${Math.round(value * 100)}%</output></span>
    <input type="range" name="${name}" min="0" max="100" value="${Math.round(value * 100)}"></label>`;
export const toggle = (name, label, on) => `
  <label class="field switch" data-field="${name}"><span>${label}</span><input type="checkbox" role="switch" name="${name}" ${on ? 'checked' : ''}></label>`;

/** Reads a panel's controls. FormData would skip them while they are locked. */
export const readPanel = (form) => ({ get: (n) => form.elements[n]?.value ?? null, has: (n) => !!form.elements[n]?.checked });

/** Before/after viewer with a draggable divider, and zoom with drag to pan. */
export function compare(el, { zoomable = true, start = 50 } = {}) {
  el.classList.add('cmp');
  el.innerHTML = `<div class="layer before"></div><div class="layer after"></div>
    <span class="tag l">Before</span><span class="tag r">After</span>
    <div class="line" role="slider" tabindex="0" aria-label="Compare before and after" aria-valuemin="0" aria-valuemax="100"><i>${icon('split')}</i></div>
    ${zoomable ? `<button class="round zoom" type="button" aria-label="Zoom in" aria-pressed="false">${icon('zoom')}</button>` : ''}`;
  const line = $('.line', el);
  let pos = start, zoom = 1, px = 0, py = 0;
  const paint = () => {
    el.style.setProperty('--pos', `${pos}%`);
    line.setAttribute('aria-valuenow', Math.round(pos));
    const { width: w, height: h } = el.getBoundingClientRect(), mx = (w * (zoom - 1)) / 2, my = (h * (zoom - 1)) / 2;
    px = Math.max(-mx, Math.min(mx, px));
    py = Math.max(-my, Math.min(my, py));
    el.style.setProperty('--view', `translate(${px}px,${py}px) scale(${zoom})`);
  };
  const setPos = (p) => { pos = Math.max(0, Math.min(100, p)); paint(); };
  let drag;
  el.onpointerdown = (e) => {
    if (e.target.closest('.zoom')) return;
    const onLine = e.target.closest('.line');
    if (zoom === 1 && !onLine && e.pointerType === 'touch') return; // let the page scroll
    el.setPointerCapture(e.pointerId);
    drag = { line: onLine || zoom === 1, x: e.clientX, y: e.clientY };
    if (drag.line) setPos(((e.clientX - el.getBoundingClientRect().left) / el.clientWidth) * 100);
  };
  el.onpointermove = (e) => {
    if (!drag) return;
    if (drag.line) return setPos(((e.clientX - el.getBoundingClientRect().left) / el.clientWidth) * 100);
    px += e.clientX - drag.x; py += e.clientY - drag.y;
    drag.x = e.clientX; drag.y = e.clientY;
    paint();
  };
  el.onpointerup = el.onpointercancel = () => { drag = null; };
  line.onkeydown = (e) => {
    const d = { ArrowLeft: -4, ArrowRight: 4 }[e.key];
    if (d) { e.preventDefault(); setPos(pos + d); }
  };
  const zb = $('.zoom', el);
  if (zb) zb.onclick = () => {
    zoom = zoom === 1 ? 3 : 1;
    px = py = 0;
    el.classList.toggle('zoomed', zoom > 1);
    zb.setAttribute('aria-pressed', zoom > 1);
    paint();
  };
  paint();
  return {
    set(before, after) {
      if (before) $('.before', el).replaceChildren(before);
      $('.after', el).replaceChildren(...(after ? [after] : []));
      el.classList.toggle('single', !after);
    },
  };
}

export function toCanvas(source, w, h, read = false) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const x = c.getContext('2d', { willReadFrequently: read });
  if (!x) throw new Error('This device ran out of memory. Try a smaller size.');
  x.imageSmoothingQuality = 'high';
  if (source) x.drawImage(source, 0, 0, w, h);
  return c;
}
export const canvasBlob = (c, type, q) => new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('The picture could not be saved. Try a smaller size.'))), type, q));

export function fitWithin(w, h, max) {
  const s = Math.min(1, max / Math.max(w, h));
  return [Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s))];
}

/** Share sheet on phones (gives "Save Image / Save Video"), download elsewhere. */
export async function exportFiles(files, preferShare) {
  if (preferShare && navigator.canShare?.({ files })) {
    try { await navigator.share({ files }); return true; } catch (e) {
      if (e.name === 'AbortError') return false;
      if (e.name === 'NotAllowedError') { toast('Tap the button once more to save.'); return false; }
    }
  }
  for (const f of files) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(f);
    a.download = f.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }
  return true;
}

/** Progress panel with time left. Returns an update function. */
export function progressPanel(el, label, onCancel) {
  el.innerHTML = `<div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100"><b>${label}</b><small>Getting ready…</small><div class="bar"><i></i></div></div>
    <button class="btn ghost" type="button">Cancel</button>`;
  $('button', el).onclick = (e) => { e.target.disabled = true; e.target.textContent = 'Stopping…'; onCancel(); };
  let t0;
  return (v, text) => {
    t0 ??= [performance.now(), v];
    $('.bar i', el).style.width = `${v * 100}%`;
    $('.progress', el).setAttribute('aria-valuenow', Math.round(v * 100));
    const sec = (performance.now() - t0[0]) / 1000, left = v > t0[1] ? (sec / (v - t0[1])) * (1 - v) : null;
    $('small', el).textContent = `${Math.floor(v * 100)}%${sec > 2 && left > 1 ? ` · ${text(left)} left` : ''}`;
  };
}
