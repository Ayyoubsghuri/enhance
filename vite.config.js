import { defineConfig } from 'vite';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

// Cross-origin isolation lets the CPU engine use several threads.
const headers = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' };

/** Writes the list of files to keep offline into the service worker. */
const offline = () => ({
  name: 'offline',
  apply: 'build',
  closeBundle() {
    const root = 'dist';
    const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : join(d, e.name)));
    const files = walk(root).map((f) => relative(root, f).replaceAll('\\', '/')).filter((f) => f !== 'sw.js' && !f.startsWith('.'));
    const hash = createHash('sha256');
    const entry = (f) => {
      const h = createHash('sha256').update(readFileSync(join(root, f))).digest('hex').slice(0, 10);
      hash.update(f + h);
      return { url: f, hash: h, size: statSync(join(root, f)).size };
    };
    const heavy = (f) => /\.(wasm|onnx|bin)$/.test(f) || /ort-wasm.*\.mjs$/.test(f);
    const shell = files.filter((f) => !heavy(f)).map(entry);
    const engine = files.filter(heavy).map(entry);
    const sw = readFileSync(join(root, 'sw.js'), 'utf8')
      .replace("'__VERSION__'", JSON.stringify(hash.digest('hex').slice(0, 10)))
      .replace("'__SHELL__'", JSON.stringify(shell))
      .replace("'__ENGINE__'", JSON.stringify(engine));
    writeFileSync(join(root, 'sw.js'), sw);
  },
});

export default defineConfig({
  base: './',
  build: { target: 'es2022', assetsInlineLimit: 0 },
  worker: { format: 'es' },
  resolve: { conditions: ['onnxruntime-web-use-extern-wasm', 'module', 'browser', 'development|production'] },
  optimizeDeps: { exclude: ['onnxruntime-web'] },
  server: { headers },
  preview: { headers },
  plugins: [offline()],
});
