/* global importScripts, VidenBiopharmaMC */
/**
 * Dedicated Web Worker for non-blocking 10,000-simulation Monte Carlo runs on mobile & desktop.
 */
importScripts('/capital/biopharma-mc.js?v=20261228a');

self.onmessage = function (ev) {
  const { id, franchises, opts } = ev.data || {};
  try {
    const t0 = Date.now();
    const result = self.VidenBiopharmaMC.runMonteCarloSimulation(franchises, opts);
    self.postMessage({ id, ok: true, durationMs: Date.now() - t0, result });
  } catch (err) {
    self.postMessage({ id, ok: false, error: err && err.message ? err.message : 'Simulation failed' });
  }
};
