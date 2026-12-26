// Renders the app icons. Needs Playwright: node scripts/icons.mjs
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const art = (r, s) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="100%" height="100%"><defs>
<linearGradient id="a" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#4f9d8d"/><stop offset=".5" stop-color="#2f5f56"/><stop offset="1" stop-color="#1b1c1c"/></linearGradient>
<radialGradient id="b" cx=".78" cy=".74" r=".55"><stop stop-color="#e0674a"/><stop offset="1" stop-color="#e0674a" stop-opacity="0"/></radialGradient></defs>
<rect width="512" height="512" rx="${r}" fill="url(#a)"/><rect width="512" height="512" rx="${r}" fill="url(#b)"/>
<g transform="translate(256 256) scale(${s})" fill="#fff"><path d="M-22-150C-8-52 32-12 130 2 32 16-8 56-22 154-36 56-76 16-174 2-76-12-36-52-22-150z"/><path d="M112-166c5 34 19 48 53 53-34 5-48 19-53 53-5-34-19-48-53-53 34-5 48-19 53-53z" fill="#a8f0de"/></g></svg>`;
const b = await chromium.launch();
for (const [name, px, r, s] of [['icon-192', 192, 116, 1], ['icon-512', 512, 116, 1], ['maskable-512', 512, 0, 0.78], ['apple-touch-icon', 180, 0, 0.95]]) {
  const p = await b.newPage({ viewport: { width: px, height: px } });
  await p.setContent(`<style>body{margin:0}svg{display:block}</style>${art(r, s)}`);
  await p.screenshot({ path: `public/icons/${name}.png`, omitBackground: true });
}
await b.close();
