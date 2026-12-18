// Virtual laboratory (port of jiglab/vlab.py): layer counts with the noise of real tests.
import { withIfc, HeightLaw } from "./equilibrium.js";
export const NOISE = { beads: { phi_d: 4.4, tau: 0.20 }, coal: { phi_d: 2.0, tau: 0.11 }, none: { phi_d: 1.0, tau: 0.0 } };
export function dmCounts(rng, n, p, phi_d) {
  p = p.map(v => Math.max(v, 1e-12)); const s = p.reduce((a, b) => a + b, 0); p = p.map(v => v / s);
  if (phi_d <= 1.0001 || n <= 1) return rng.multinomial(n, p);
  const a0 = Math.max((n - phi_d) / (phi_d - 1), 1e-3); return rng.multinomial(n, rng.dirichlet(p.map(v => a0 * v)));
}
export function sampleTest(rng, prof, nParticles, nLayers = 5, phi_d = 1, probes = null, nProbe = 50) {
  const b = Array.from({ length: nLayers + 1 }, (_, i) => i / nLayers), P = prof.layers(nLayers, b), vol = P.map(r => r.reduce((a, c) => a + c, 0));
  const rows = [], names = [], dens = []; const fm = prof.feedMask;
  P.forEach((r, j) => { if (!fm[j]) return; rows.push(dmCounts(rng, Math.round(nParticles * vol[j]), r.map(v => v / vol[j]), phi_d)); names.push(prof.names[j]); dens.push(prof.densities[j]); });
  if (fm.some(v => !v)) { const ifc = new Array(nLayers).fill(0); let tv = 0, td = 0;
    P.forEach((r, j) => { if (fm[j]) return; r.forEach((v, l) => ifc[l] += v); tv += vol[j]; td += prof.densities[j] * vol[j]; });
    rows.push(dmCounts(rng, Math.round(nParticles * tv), ifc.map(v => v / tv), phi_d)); names.push("IFC"); dens.push(td / tv); }
  return { names, densities: dens, counts: rows };
}
export function virtualTest(rng, densities, feed, alpha, { phi = 0, rhoIfc = 1.6, sdIfc = 0, shiftIfc = null, law = null, nParticles = 4000, nLayers = 5, noise = "coal" } = {}) {
  const nz = NOISE[noise], a = alpha * Math.exp(nz.tau * rng.normal());
  const lw = law ? new HeightLaw(law.c0 + Math.log(a / alpha), law.c1, law.c2) : null;
  const prof = withIfc(densities, feed, phi, rhoIfc, { alpha: lw ? null : a, law: lw, sdIfc, shiftIfc, n: 401 });
  const r = sampleTest(rng, prof, nParticles, nLayers, nz.phi_d); r.alpha_test = a; return r;
}
