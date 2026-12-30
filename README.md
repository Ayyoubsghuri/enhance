# Enhance

An installable web app that sharpens, denoises and upscales photos and videos on the device itself. Nothing is uploaded, and it works offline after the first visit.

- **Photos:** AI detail or heavy-noise removal, same size / 2× / 4×, strength, auto light and color, before/after with zoom, several photos at once.
- **Videos:** *Fast* (GPU sharpening, light denoise, upscaling) or *AI detail* (a small AI model on every frame) or *Game look* (early-2000s 3D game style; *Classic* filter or our own small trained *AI model*), up to 4K, trim, sound kept.
- **Library:** the installed app keeps finished files on that device. In a browser tab nothing is kept; people download each result.

## Install on a phone

Open the site, then:

- **iPhone / iPad:** in Safari tap Share, then *Add to Home Screen*. Video needs iOS 17 or later.
- **Android / computer:** tap *Install* in the app.

## Limits

- *AI detail* video is slow on phones. The app shows an estimate first. Use short clips or *Fast*.
- iPhones cannot save pictures above 16.7 megapixels from a browser, so larger results are reduced to that.
- iOS pauses web apps in the background, so keep the app open during a job.

## Develop

```bash
npm install
npm run dev      # development
npm test         # sizing, tiling and tone tests
npm run build    # static site in dist/
npm run preview  # serve the build, including offline support
```

Host `dist/` on any HTTPS static host. `vercel.json` and a GitHub Pages workflow are included. Installing and offline use need HTTPS.

`src/worker.js` holds the AI and video pipeline, `src/plan.js` the sizing and tiling, `public/sw.js` the offline storage. `src/litegl.js` runs the fast model on the graphics chip in Safari. `scripts/build_models.py`, `scripts/build_2x_models.py` and `scripts/build_lite_gl.py` rebuild the models from their weights.
