/**
 * brain-worker-entry — the bundling entry for the module-assets worker
 * artifact. Side-effect-only: the worker script installs its own message
 * listeners at module scope. Everything it pulls (transformers.js vendored,
 * resumable-fetch, ext-json) is inlined into this one self-contained bundle
 * by the dedicated worker config — the vendor plane does not apply here,
 * a worker thread can never ride the host import map.
 */
import '@primebrick/ui/ai/ai-worker';
