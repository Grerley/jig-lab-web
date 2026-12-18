// Level 1: drift-diffusion kinetics of stratification (port of jiglab/kinetics.py), finite volumes, exact conservation.
import { HeightLaw } from "./equilibrium.js";

export class Kinetics {
  constructor(densities, fractions, { alpha = null, law = null, nz = 200, names = null, shift = null, feedMask = null, cfl = 0.4 } = {}) {
    this.rho = Array.from(densities); const s = fractions.reduce((a, b) => a + b, 0); this.f = fractions.map(v => v / s);
    this.law = law || HeightLaw.uniform(alpha); this.nz = nz; this.dx = 1 / nz; const J = this.rho.length;
    this.zc = Array.from({ length: nz }, (_, i) => (i + 0.5) / nz);
    this.af = Array.from({ length: nz - 1 }, (_, i) => this.law.alpha((i + 1) / nz));
    this.re = this.rho.map((r, j) => Array.from({ length: nz }, (_, i) => r + (shift ? (typeof shift[j] === "number" ? shift[j] : shift[j][i]) : 0)));
    this.ref = this.re.map(row => Float64Array.from(row.slice(1), (v, i) => 0.5 * (v + row[i])));
    this.af = Float64Array.from(this.af);
    this.feedMask = feedMask || this.rho.map(() => true); this.names = names || this.rho.map((_, j) => "c" + j);
    let rmax = -Infinity, rmin = Infinity; this.re.forEach(r => r.forEach(v => { rmax = Math.max(rmax, v); rmin = Math.min(rmin, v); }));
    this.dt = cfl * this.dx ** 2 / (1 + 0.5 * Math.max(...this.af) * (rmax - rmin) * this.dx);
  }
  freeEnergy(C) {
    const a = this.zc.map(z => this.law.alpha(z)); let F = 0;
    C.forEach((row, j) => { let Phi = 0; row.forEach((c, i) => { Phi += a[i] * this.re[j][i] * this.dx; F += (c > 0 ? c * Math.log(c) : 0) + c * Phi; }); });
    return F * this.dx;
  }
  step(C, P, pr, dt) {   // in place: C and P are arrays of Float64Array rows
    const J = C.length, nz = this.nz, dx = this.dx, rf = this._rf || (this._rf = new Float64Array(nz - 1)), F = this._F || (this._F = new Float64Array(nz + 1));
    for (let i = 0; i < nz - 1; i++) { let s = 0, w = 0; for (let j = 0; j < J; j++) { const cf = 0.5 * (C[j][i] + C[j][i + 1]); s += this.ref[j][i] * cf; w += cf; } rf[i] = s / w; }
    const upd = (row, dens, refj) => { F[0] = 0; F[nz] = 0;
      for (let i = 0; i < nz - 1; i++) F[i + 1] = -(row[i + 1] - row[i]) / dx - this.af[i] * ((dens != null ? dens : refj[i]) - rf[i]) * 0.5 * (row[i] + row[i + 1]);
      for (let i = 0; i < nz; i++) row[i] -= dt * (F[i + 1] - F[i]) / dx; };
    for (let j = 0; j < J; j++) upd(C[j], null, this.ref[j]);
    if (P) for (let p = 0; p < P.length; p++) upd(P[p], pr[p], null);
    return [C, P];
  }
  run(times, probes = null, C0 = null) {
    times = [...times].sort((a, b) => a - b); let C = C0 ? C0.map(r => Float64Array.from(r)) : this.f.map(v => new Float64Array(this.nz).fill(v));
    let P = probes ? probes.map(() => new Float64Array(this.nz).fill(1)) : null; const out = { times, C: [], P: [], F: [] }; let t = 0, k = 0;
    while (k < times.length) {
      if (t + this.dt >= times[k] - 1e-15) { this.step(C, P, probes, times[k] - t); t = times[k]; out.C.push(C.map(r => r.slice())); out.P.push(P ? P.map(r => r.slice()) : null); out.F.push(this.freeEnergy(C)); k++; continue; }
      this.step(C, P, probes, this.dt); t += this.dt;
    }
    return out;
  }
}
/* volumes of each component below hc, layer volumes, misplacement at the best gate (feed only) from a kinetics state */
export function cumulativeCells(row, dx) { const c = new Float64Array(row.length + 1); for (let i = 0; i < row.length; i++) c[i + 1] = c[i] + row[i] * dx; return c; }
export function stateLayers(C, nL) { const nz = C[0].length, dx = 1 / nz; return C.map(r => { const c = cumulativeCells(r, dx);
  const at = x => { const u = x * nz, i = Math.min(nz - 1, Math.floor(u)); return c[i] + (u - i) * (c[i + 1] - c[i]); };
  return Array.from({ length: nL }, (_, l) => at((l + 1) / nL) - at(l / nL)); }); }
export function bestMisplacedState(C, rho, target, feedMask) {
  const nz = C[0].length, dx = 1 / nz, cs = C.map(r => cumulativeCells(r, dx)); let tot = 0; cs.forEach((c, j) => { if (feedMask[j]) tot += c[nz]; });
  let best = Infinity; for (let i = 0; i <= nz; i++) { let s = 0; cs.forEach((c, j) => { if (!feedMask[j]) return; s += rho[j] < target ? c[i] : c[nz] - c[i]; }); best = Math.min(best, s / tot); }
  return best;
}
export function misplacedAtGate(C, rho, target, feedMask, hc) {
  const nz = C[0].length, dx = 1 / nz, u = hc * nz, i0 = Math.min(nz - 1, Math.floor(u)), f = u - i0; let s = 0, tot = 0;
  C.forEach((r, j) => { if (!feedMask[j]) return; const c = cumulativeCells(r, dx), below = c[i0] + f * (c[i0 + 1] - c[i0]); tot += c[nz]; s += rho[j] < target ? below : c[nz] - below; });
  return s / tot;
}
