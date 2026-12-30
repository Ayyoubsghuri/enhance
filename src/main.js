import '@fontsource-variable/dm-sans';
import './style.css';
import { $, $$, compare, esc, exportFiles, icon, segmented, sheet, slider, toast, toggle } from './dom.js';
import { clearItems, getFile, getItem, listItems, removeItem } from './db.js';
import { engineInfo, isMobile, rest, run } from './engine.js';
import { checkCrash, crashed, gentle, setGentle } from './guard.js';
import { engineFiles, install, isInstalled, keepsLibrary, makeOffline, startServiceWorker } from './offline.js';
import { formatBytes } from './plan.js';
import { photoScreen } from './photo.js';
import { settings } from './settings.js';
import { videoScreen } from './video.js';

const app = $('#app'), nav = $('#nav'), pick = $('#pick');
let leave = null, opened = null, turn = 0, urls = [];
const url = (blob) => { const u = URL.createObjectURL(blob); urls.push(u); return u; };

export function go(name) {
  if (location.hash === `#/${name}`) render(); else location.hash = `#/${name}`;
}

/* ---------- choosing files ---------- */

const isVideo = (f) => f.type.startsWith('video/') || /\.(mov|mp4|m4v|webm|mkv)$/i.test(f.name);
function choose(kind) {
  pick.accept = { photo: 'image/*', denoise: 'image/*', video: 'video/*', game: 'video/*' }[kind] ?? 'image/*,video/*';
  pick.multiple = !['video', 'game'].includes(kind);
  pick.value = '';
  pick.onchange = () => open([...pick.files], kind);
  pick.click();
}
function open(files, preset) {
  if (!files.length) return;
  const video = files.find(isVideo);
  if (video && files.length > 1) toast('Videos are enhanced one at a time. Opening the first one.');
  opened = { files: video ? [video] : files, preset };
  go(video ? 'video' : 'photo');
}
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => {
  e.preventDefault();
  if (['photo', 'video'].includes(location.hash.slice(2)) && $('.progress')) return toast('Wait for this one to finish first.');
  open([...e.dataTransfer.files].filter((f) => isVideo(f) || f.type.startsWith('image/')));
});
addEventListener('paste', (e) => { if (!$('.progress')) open([...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'))); });

const SAMPLES = [['raccoon', 'Raccoon'], ['cat', 'Cat'], ['coffee', 'Coffee']];
const openSample = async (n) => open([new File([await (await fetch(`./samples/${n}.jpg`)).blob()], `${n}.jpg`, { type: 'image/jpeg' })]);

/* ---------- screens ---------- */

const topBar = (title) => `<header class="top"><button class="round" type="button" data-go="home" aria-label="Back">${icon('back')}</button><h1>${title}</h1><span class="round ghosted"></span></header>`;
const image = (src) => Object.assign(new Image(), { src, alt: '', draggable: false });

const tile = (i) => `<button class="tile" type="button" data-open="${i.id}" aria-label="${esc(i.name)}">
  <img src="${url(i.thumb)}" alt="" loading="lazy">${i.kind === 'video' ? `<span class="badge">${icon('video')}</span>` : ''}</button>`;

const screens = {
  welcome(root) {
    root.innerHTML = `<section class="welcome">
      <span class="pill">Welcome to Enhance</span>
      <h1>Bring Photos and Videos Back to Life</h1>
      <p>Sharpen, clean up and enlarge with AI that runs on your own device. Nothing is uploaded.</p>
      <div class="fan" aria-hidden="true"><img src="./samples/raccoon-enhanced.jpg" alt=""><img src="./samples/coffee-enhanced.jpg" alt=""><img src="./samples/cat-enhanced.jpg" alt=""></div>
      <button class="enter" type="button" aria-label="Start">${icon('next')}</button>
    </section>`;
    $('.enter', root).onclick = () => { settings.welcomed = true; go('home'); };
  },

  async home(root) {
    const items = keepsLibrary ? await listItems().catch(() => []) : [];
    root.innerHTML = `
      <header class="brand"><h1>Enhance</h1>
        ${isInstalled() ? '' : `<button class="pill btnlike" type="button" id="install">${icon('install')} Install</button>`}
        <button class="round" type="button" data-go="settings" aria-label="Settings">${icon('gear')}</button></header>
      <div class="tools">
        <button class="card tool" type="button" data-pick="photo"><i>${icon('photo')}</i>Photo</button>
        <button class="card tool" type="button" data-pick="video"><i>${icon('video')}</i>Video</button>
        <button class="card tool" type="button" data-pick="denoise"><i>${icon('grain')}</i>Remove Noise</button>
        <button class="card tool" type="button" data-pick="game"><i>${icon('game')}</i>Game Look</button>
      </div>
      <div class="homegrid">
        <div class="hero" id="hero"></div>
        <section><div class="row"><h2>${items.length ? 'Recent' : 'Try a Sample'}</h2>${items.length ? '<button class="link" type="button" data-go="library">See All</button>' : ''}</div>
        <div class="mosaic">${items.length ? items.slice(0, 5).map(tile).join('') : SAMPLES.map(([n, t]) => `<button class="tile" type="button" data-sample="${n}" aria-label="Try the ${t} sample"><img src="./samples/${n}.jpg" alt=""></button>`).join('')}</div></section>
      </div>`;
    const hero = $('#hero', root);
    compare(hero, { zoomable: false }).set(image('./samples/cat.jpg'), image('./samples/cat-enhanced.jpg'));
    $('#install', root)?.addEventListener('click', install);
  },

  async library(root) {
    const items = await listItems().catch(() => []);
    root.innerHTML = `${topBar('Library')}
      ${items.length ? `<div class="row"><p class="note">${items.length} ${items.length === 1 ? 'file' : 'files'}, kept only on this device</p></div><div class="grid">${items.map(tile).join('')}</div>`
        : `<div class="empty card"><i>${icon('library')}</i><h2>Nothing here yet</h2><p class="note">Photos and videos you enhance are kept here, on this device only.</p><button class="btn" type="button" data-pick="any">Choose a photo or video</button></div>`}`;
  },

  async settings(root) {
    root.innerHTML = `${topBar('Settings')}<div class="stack">
      <section class="card promo"><h2>${isInstalled() ? 'Enhance is installed' : 'Keep Enhance on your device'}</h2>
        <ul><li>${icon('spark')} Works without internet</li><li>${icon('spark')} Photos and videos never leave your device</li><li>${icon('spark')} No account, no ads, no watermark</li></ul>
        <img src="./icons/icon-192.png" alt="" class="gem">
        <p class="note" id="offline">Checking offline files…</p><div class="bar" id="obar" hidden><i></i></div>
        <button class="btn outline" type="button" id="offbtn" hidden>Download for offline use</button></section>
      ${isInstalled() ? '' : '<button class="btn" type="button" id="install">Install the App</button>'}
      <form class="card group" id="prefs"><h2>New edits start with</h2>
        ${slider('strength', 'Strength', settings.strength)}${toggle('color', 'Auto light and color', settings.color)}
        ${segmented('format', 'Save photos as', [['jpg', 'JPEG'], ['png', 'PNG, larger']], settings.format)}</form>
      <section class="card group"><h2>This device</h2>
        <div class="item"><i>${icon('spark')}</i><span>AI runs on</span><small id="gpu">Checking…</small></div>
        <div class="item">${toggle('gentle', 'Low-memory mode (smaller, slower)', gentle > 0)}</div>
        ${keepsLibrary ? `<div class="item"><i>${icon('library')}</i><span>Library</span><small id="used"></small></div>
        <button class="item" type="button" id="clear"><i>${icon('trash')}</i><span>Delete everything in the library</span>${icon('next')}</button>` : `<div class="item"><i>${icon('lock')}</i><span>Finished files</span><small>Not kept in the browser</small></div>`}</section>
      <section class="card group"><h2>About</h2>
        <button class="item" type="button" id="privacy"><i>${icon('lock')}</i><span>Privacy</span>${icon('next')}</button>
        <button class="item" type="button" id="credits"><i>${icon('code')}</i><span>Open-source credits</span>${icon('next')}</button></section></div>`;
    $('#install', root)?.addEventListener('click', install);
    $('#prefs', root).oninput = (e) => {
      const { name, value, checked } = e.target;
      if (name === 'strength') { settings.strength = value / 100; $('output', root).textContent = `${value}%`; }
      if (name === 'color') settings.color = checked;
      if (name === 'format') settings.format = value;
    };
    $('[name=gentle]', root).onchange = (e) => { setGentle(e.target.checked ? 1 : 0); rest(true); };
    $('#privacy', root).onclick = () => sheet(`<h2>Privacy</h2><p>Your photos and videos are opened and enhanced on your device. They are never sent anywhere, and there are no accounts, ads or tracking.</p><p>${keepsLibrary ? 'Finished files are kept in your library on this device. Deleting the app also deletes your library, so save anything you want to keep to Photos.' : 'In the browser, finished files are not kept: save each one before you leave its page. The installed app has a library on your device.'}</p><button class="btn" data-close>Close</button>`);
    $('#credits', root).onclick = () => sheet(`<h2>Credits</h2><p>AI models: <b>NERVE</b> by Philip Hofmann, Apache 2.0, a smaller network trained for this app to copy it, and <b>Real-ESRGAN</b> (noise removal) by Xintao Wang and others, BSD 3-Clause.</p><p>Inspired by <b>NextGenUp</b> by Ripon Chandra Malo, MIT.</p><p>Built with ONNX Runtime Web (MIT), Mediabunny (MPL 2.0) and DM Sans (OFL).</p><p>Sample photos: Chelsea the cat and Coffee from scikit-image, and the SciPy raccoon, all public domain or CC0.</p><button class="btn" data-close>Close</button>`);
    if (keepsLibrary) $('#clear', root).onclick = () => {
      const d = sheet('<h2>Delete everything in the library?</h2><p class="note">This cannot be undone. Files you already saved to Photos or Downloads stay.</p><button class="btn danger" id="yes">Delete all</button><button class="btn ghost" data-close>Keep</button>');
      $('#yes', d).onclick = async () => { await clearItems(); d.close(); toast('Library deleted.'); usage(); };
    };
    const usage = async () => {
      const items = await listItems().catch(() => []);
      if ($('#used', root)) $('#used', root).textContent = items.length ? `${items.length} ${items.length === 1 ? 'file' : 'files'}, ${formatBytes(items.reduce((n, i) => n + i.size, 0))}` : 'Empty';
    };
    if (keepsLibrary) usage();
    engineInfo().then((v) => ({ cpu: 'Processor', gl: 'Graphics chip', gpu16: 'Graphics chip, fast mode', gpu32: 'Graphics chip' })[v.backend], () => 'Not available').then((t) => { if ($('#gpu', root)) $('#gpu', root).textContent = t; });
    const status = async () => {
      const files = await engineFiles().catch(() => null), text = $('#offline', root), btn = $('#offbtn', root), bar = $('#obar', root);
      if (!text) return;
      if (!files) { text.textContent = 'Offline use is not available in this browser.'; return; }
      const missing = files.filter((f) => !f.cached).reduce((n, f) => n + f.size, 0);
      text.textContent = missing ? `${formatBytes(missing)} left to download before it works offline.` : 'Ready to use offline.';
      btn.hidden = !missing || !bar.hidden;
      if (missing && bar.hidden) setTimeout(() => { if (root.contains(text) && bar.hidden) status(); }, 2000); // it also downloads by itself
      btn.onclick = async () => {
        btn.hidden = true; bar.hidden = false;
        try { await makeOffline((v) => { $('i', bar).style.width = `${v * 100}%`; text.textContent = `Downloading, ${Math.floor(v * 100)}%`; }); } catch { toast('The download stopped. Check your connection and try again.'); }
        bar.hidden = true;
        status();
      };
    };
    status();
  },

  photo: (root) => editor(root, 'Enhance Photo', photoScreen),
  video: (root) => editor(root, 'Enhance Video', videoScreen),
};

async function editor(root, title, screen) {
  if (!opened) return void go('home');
  root.innerHTML = `${topBar(opened.files.length > 1 ? `${opened.files.length} Photos` : title)}<div></div>`;
  return screen(root.lastElementChild, opened, go);
}

async function openItem(id) {
  const [item, file] = await Promise.all([getItem(id), getFile(id)]);
  if (!item || !file) return toast('That file is no longer on this device.');
  const src = URL.createObjectURL(file);
  const d = sheet(`<div class="viewer">${item.kind === 'video' ? `<video src="${src}" controls playsinline autoplay muted></video>` : `<img src="${src}" alt="${esc(item.name)}">`}</div>
    <p class="note">${esc(item.name)}<br>${item.w} × ${item.h} · ${formatBytes(item.size)}</p>
    <button class="btn" id="save">${isMobile ? 'Save to Photos' : 'Download'}</button>
    <div class="pair"><button class="btn ghost" id="del">${icon('trash')} Delete</button><button class="btn ghost" data-close>Close</button></div>`);
  d.addEventListener('close', () => { URL.revokeObjectURL(src); d.innerHTML = ''; }, { once: true });
  const named = file instanceof File ? file : new File([file], item.name, { type: file.type });
  $('#save', d).onclick = () => exportFiles([named], isMobile);
  let sure = false;
  $('#del', d).onclick = async (e) => {
    if (!sure) { sure = true; e.currentTarget.textContent = 'Tap again to delete'; return; }
    await removeItem(id);
    d.close();
    render();
  };
}

document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-go],[data-pick],[data-open],[data-sample]');
  if (!t) return;
  const { go: to, pick: kind, open: id, sample } = t.dataset;
  if (to) go(to); else if (kind) choose(kind); else if (id) openItem(id); else openSample(sample);
});

nav.innerHTML = `<div class="bar4">
  <button type="button" data-go="home">${icon('home')}<span>Home</span></button>
  <button type="button" data-pick="photo" aria-label="Enhance a photo">${icon('photo')}</button>
  <button type="button" data-pick="video" aria-label="Enhance a video">${icon('video')}</button>
  ${keepsLibrary ? `<button type="button" data-go="library">${icon('library')}<span>Library</span></button>` : ''}</div>
  <button class="round add" type="button" data-pick="any" aria-label="Choose a photo or video">${icon('plus')}</button>`;

if (!keepsLibrary) delete screens.library;

async function render() {
  const mine = ++turn;
  const name = screens[location.hash.slice(2)] ? location.hash.slice(2) : settings.welcomed ? 'home' : 'welcome';
  leave?.();
  leave = null;
  if (!['photo', 'video'].includes(name)) opened = null;
  const old = urls; urls = [];
  document.body.dataset.screen = name;
  nav.hidden = !['home', 'library'].includes(name);
  for (const b of $$('[data-go]', nav)) { b.toggleAttribute('aria-current', b.dataset.go === name); b.setAttribute('aria-label', b.dataset.go === 'home' ? 'Home' : 'Library'); }
  const root = document.createElement('div');
  root.className = `screen ${name}`;
  app.replaceChildren(root);
  scrollTo(0, 0);
  old.forEach((u) => URL.revokeObjectURL(u));
  const cleanup = await screens[name](root);
  if (mine === turn) leave = cleanup ?? null; else cleanup?.();
}
addEventListener('hashchange', render);
await checkCrash();
startServiceWorker(() => !opened);
render();
if (crashed) toast('Enhance was closed while working, probably for lack of memory. It now uses less. You can change this in Settings.', 9000);
// Clear any temporary video left by a closed tab; an hour spares one still in use.
if (!keepsLibrary && navigator.storage?.getDirectory) setTimeout(() => { if (!opened) run('forget', { before: Date.now() - 3600e3 }).catch(() => {}); }, 3000);
// Quietly finish the offline download, except where the person is saving data.
if (settings.welcomed && !navigator.connection?.saveData) setTimeout(() => makeOffline().catch(() => {}), 1500);
