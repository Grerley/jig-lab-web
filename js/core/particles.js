// Level 2: stochastic particles, running the lab's C kernel in WebAssembly.
import { Buffers } from "./kernel.js";
import { Rng } from "./rng.js";
export function simulateParticles(kernel, densities, counts, times, { law, magnetic = null, shift = null, feedMask = null, nbin = 40, dt = 5e-6, seed = 0, onProgress = null } = {}) {
  const rng = new Rng(seed), lab = []; counts.forEach((n, j) => { for (let i = 0; i < n; i++) lab.push(j); }); const N = lab.length;
  const B = new Buffers(kernel); B.alloc("h", N).alloc("rho", N).alloc("mag", N).alloc("rb", nbin).alloc("sh", Math.max(2, shift ? shift.length : 2));
  B.set("h", lab.map(() => rng.uniformUnit())).set("rho", lab.map(j => densities[j])).set("mag", lab.map(j => magnetic ? magnetic[j] : 0));
  if (shift) B.set("sh", shift);
  const p = B.ptr; times = [...times].sort((a, b) => a - b); const heights = []; let t = 0, s = seed * 7919 + 1;
  times.forEach((tt, k) => { const n = Math.round((tt - t) / dt);
    if (n > 0) { kernel.exports.sde_run_w(N, p.h, p.rho, p.mag, law.c0, law.c1, law.c2, shift ? shift.length : 0, p.sh, nbin, dt, n, s, p.rb); s++; t += n * dt; }
    heights.push(Float64Array.from(B.view("h"))); if (onProgress) onProgress(k + 1, times.length); });
  return { times, labels: lab, heights, densities, feedMask: feedMask || densities.map(() => true) };
}
export function particleMisplaced(run, hc, target) {
  return run.heights.map(h => { let mis = 0, n = 0; h.forEach((v, i) => { const j = run.labels[i]; if (!run.feedMask[j]) return; n++; const light = run.densities[j] < target; if ((light && v < hc) || (!light && v >= hc)) mis++; }); return mis / n; });
}
