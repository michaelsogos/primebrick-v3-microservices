import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

/**
 * Brain-worker chunk build — the inference worker as a SELF-CONTAINED module
 * asset (`dist/ai-brain-worker.js`), served through the sanctioned
 * module-assets surface at `/svc/ai/api/v1/module-assets/ai-brain-worker.js`.
 *
 * Why a separate build: the remote page/sheet chunks ride the vendor plane —
 * allowlisted imports stay bare and resolve through the host import map at
 * runtime. A Web Worker can never ride that plane: it runs in its own thread
 * with its own module graph, and the host blob-imports the page chunks, so a
 * `?worker`-style relative URL would resolve against a blob: that does not
 * exist on the server. The only honest shape is a fully bundled worker
 * artifact loaded by its real same-origin URL — everything it imports
 * (transformers.js, onnxruntime-web, ext-json) is inlined here, never
 * externalized. Relative asset references inside the bundle (wasm binaries)
 * resolve against the worker URL itself — which the module-assets route
 * serves by construction.
 *
 * `emptyOutDir: false` — this build shares dist/ with the pages/sheets
 * build and must never wipe its siblings.
 */
export default defineConfig({
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    sourcemap: true,
    target: 'es2022',
    minify: 'esbuild',
    // Never inline binary assets as base64 — the 26MB onnx wasm belongs in
    // its own file next to the worker, fetched at runtime through the same
    // module-assets surface (relative URL resolution lines up by construction).
    assetsInlineLimit: 0,
    lib: {
      entry: fileURLToPath(new URL('./src/brain-worker-entry.ts', import.meta.url)),
      formats: ['es'],
      fileName: () => 'ai-brain-worker.js',
    },
  },
});
