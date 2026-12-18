// Level 0: King's equilibrium with height law, IFC and field shift (port of jiglab/equilibrium.py).
import { LAB } from "../lab-data.js";

export function grid(n = 801) {
  const h = Float64Array.from({ length: n }, (_, i) => i / (n - 1)), w = new Float64Array(n).fill(1 / (n - 1));
  w[0] = w[n - 1] = 0.5 / (n - 1); return { h, w };
}
export function cumtrapz(y, h) { const o = new Float64Array(y.length); for (let i = 1; i < y.length; i++) o[i] = o[i - 1] + 0.5 * (y[i] + y[i - 1]) * (h[i] - h[i - 1]); return o; }
export function interp(x, xs, ys) {
  const n = xs.length; if (x <= xs[0]) return ys[0]; if (x >= xs[n - 1]) return ys[n - 1];
  let lo = 0, hi = n - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (xs[m] <= x) lo = m; else hi = m; }
  return ys[lo] + (x - xs[lo]) / (xs[hi] - xs[lo]) * (ys[hi] - ys[lo]);
}

export class HeightLaw {
  constructor(c0, c1 = 0, c2 = 0) { this.c0 = c0; this.c1 = c1; this.c2 = c2; }
  static uniform(alpha) { return new HeightLaw(Math.log(alpha)); }
  alpha(h) { const s = h - 0.5; return Math.exp(this.c0 + this.c1 * s + this.c2 * s * s); }
  get isUniform() { return this.c1 === 0 && this.c2 === 0; }
}

function solveLinear(A, b) {   // Gaussian elimination with partial pivoting (A is J x J, small)
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]]; const d = M[c][c] || 1e-300;
    for (let r = c + 1; r < n; r++) { const f = M[r][c] / d; if (f) for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) { let s = M[r][n]; for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k]; x[r] = s / (M[r][r] || 1e-300); }
  return x;
}

/* C_j = exp(u_j + E_j(h)) / sum_k exp(u_k + E_k(h)) with int C_j = f_j: Newton on the convex dual with line search, and
   continuation in the scale of E when the direct attempt fails. The Hessian has the null vector 1, so (H + 11') is
   solved instead, which gives the step with zero mean. */
export function solveWeights(E, f, w, tol = 1e-12, maxit = 400) {
  const J = f.length, n = w.length;
  const attempt = (lam, u0) => {
    const u = u0 ? u0.slice() : f.map(Math.log), C = E.map(() => new Float64Array(n));
    const ev = uu => { let psi = 0; const lse = new Float64Array(n);
      for (let i = 0; i < n; i++) { let m = -Infinity; for (let j = 0; j < J; j++) m = Math.max(m, uu[j] + lam * E[j][i]);
        let S = 0; for (let j = 0; j < J; j++) { const e = Math.exp(uu[j] + lam * E[j][i] - m); C[j][i] = e; S += e; }
        for (let j = 0; j < J; j++) C[j][i] /= S; lse[i] = Math.log(S) + m; psi += lse[i] * w[i]; }
      for (let j = 0; j < J; j++) psi -= f[j] * uu[j]; return psi; };
    let psi = ev(u);
    for (let it = 0; it < maxit; it++) {
      const I = C.map(row => { let s = 0; for (let i = 0; i < n; i++) s += row[i] * w[i]; return s; }), g = I.map((v, j) => v - f[j]);
      if (Math.max(...g.map(Math.abs)) < tol) return { C, u, ok: true };
      const H = []; for (let a = 0; a < J; a++) { H.push([]); for (let b = 0; b < J; b++) { let s = 0; const ca = C[a], cb = C[b]; for (let i = 0; i < n; i++) s += ca[i] * cb[i] * w[i]; H[a].push((a === b ? I[a] : 0) - s + 1); } }
      let step = solveLinear(H, g.map(v => -v)); const mean = step.reduce((p, q) => p + q, 0) / J; step = step.map(v => v - mean);
      const gs = g.reduce((p, v, j) => p + v * step[j], 0); let t = 1, ok = false, un;
      const Csave = C.map(r => r.slice());
      for (;;) { un = u.map((v, j) => v + t * step[j]); const pn = ev(un);
        if (pn <= psi + 1e-4 * t * gs + 1e-13 * Math.abs(psi)) { psi = pn; ok = true; break; }   // slack for summation rounding
        if (t < 1e-12) break; t *= 0.5; }
      if (!ok) { Csave.forEach((r, j) => C[j].set(r)); return { C, u, ok: Math.max(...g.map(Math.abs)) < 1e-8 }; }   // rounding limit reached
      for (let j = 0; j < J; j++) u[j] = un[j];
    }
    const I = C.map(row => { let s = 0; for (let i = 0; i < n; i++) s += row[i] * w[i]; return s; });
    return { C, u, ok: Math.max(...I.map((v, j) => Math.abs(v - f[j]))) < 1e-8 };
  };
  let r = attempt(1, null);
  if (!r.ok) { let u = null; const L = 30;
    for (let k = 0; k < L; k++) { const lam = Math.pow(10, -3 + 3 * k / (L - 1)); r = attempt(lam, u); if (!r.ok) break; u = r.u; } }
  if (!r.ok) throw new Error("equilibrium solver did not converge");
  return r.C;
}

export class Profile {
  constructor({ names, densities, fractions, law, h, w, C, shift, feedMask, A }) { Object.assign(this, { names, densities, fractions, law, h, w, C, shift, feedMask, A }); }
  get J() { return this.densities.length; }
  effDensity(j, i) { return this.densities[j] + this.shift[j][i]; }
  get meanDensity() { if (!this._md) { const n = this.h.length; this._md = new Float64Array(n);
      for (let i = 0; i < n; i++) { let s = 0; for (let j = 0; j < this.J; j++) s += this.effDensity(j, i) * this.C[j][i]; this._md[i] = s; } } return this._md; }
  get variance() { const md = this.meanDensity, n = this.h.length, v = new Float64Array(n);
    for (let i = 0; i < n; i++) { let s = 0; for (let j = 0; j < this.J; j++) s += (this.effDensity(j, i) - md[i]) ** 2 * this.C[j][i]; v[i] = s; } return v; }
  at(arr, h) { return interp(h, this.h, arr); }
  cumulative() { return this.C.map(r => cumtrapz(r, this.h)); }
  phi() { if (!this._phi) { const n = this.h.length, dA = new Float64Array(n), md = this.meanDensity;
      for (let i = 0; i < n; i++) { const a = i === 0 ? 0 : i - 1, b = i === n - 1 ? n - 1 : i + 1; dA[i] = (this.A[b] - this.A[a]) / (this.h[b] - this.h[a]); }
      this._phi = cumtrapz(md.map((m, i) => m * dA[i]), this.h); } return this._phi; }
  particle(rho) { const P = this.phi(), n = this.h.length, lw = new Float64Array(n); let m = -Infinity;
    for (let i = 0; i < n; i++) { lw[i] = -(rho * this.A[i] - P[i]); m = Math.max(m, lw[i]); }
    let s = 0; const p = new Float64Array(n); for (let i = 0; i < n; i++) { p[i] = Math.exp(lw[i] - m); s += p[i] * this.w[i]; }
    for (let i = 0; i < n; i++) p[i] /= s; return p; }
  partition(rhos, hc) {
    const P = this.phi(), h = this.h, n = h.length; let i = 1; while (i < n - 1 && h[i] < hc) i++; const t = (hc - h[i - 1]) / (h[i] - h[i - 1]);
    return rhos.map(rho => { let m = -Infinity; const lw = new Float64Array(n);
      for (let k = 0; k < n; k++) { lw[k] = -(rho * this.A[k] - P[k]); if (lw[k] > m) m = lw[k]; }
      let c = 0, cPrev = 0, cAt = 0, prev = Math.exp(lw[0] - m);
      for (let k = 1; k < n; k++) { const cur = Math.exp(lw[k] - m); cPrev = c; c += 0.5 * (cur + prev) * (h[k] - h[k - 1]); prev = cur; if (k === i) cAt = (1 - t) * cPrev + t * c; }
      return cAt / c; });
  }
  cut(hc, lo = 0.9, hi = 2.6, n = 1701) {
    const d = Array.from({ length: n }, (_, i) => lo + (hi - lo) * i / (n - 1)), P = this.partition(d, hc);
    const q = p => interp(p, P, d); return { rho50: q(0.5), Ep: (q(0.75) - q(0.25)) / 2, rho25: q(0.25), rho75: q(0.75) };
  }
  misplaced(target) {
    const F = this.cumulative(), n = this.h.length, out = new Float64Array(n); let tot = 0;
    const rows = []; for (let j = 0; j < this.J; j++) if (this.feedMask[j]) { rows.push(j); tot += F[j][n - 1]; }
    for (let i = 0; i < n; i++) { let s = 0; for (const j of rows) s += this.densities[j] < target ? F[j][i] : F[j][n - 1] - F[j][i]; out[i] = s / tot; }
    return out;
  }
  bestGate(target) { const M = this.misplaced(target); let k = 0; for (let i = 1; i < M.length; i++) if (M[i] < M[k]) k = i; return [this.h[k], M[k]]; }
  layers(nL = 5, bounds = null) {
    const b = bounds || Array.from({ length: nL + 1 }, (_, i) => i / nL), F = this.cumulative();
    return F.map(Fj => { const v = b.map(x => interp(x, this.h, Fj)); return v.slice(1).map((x, i) => x - v[i]); });
  }
  peak(name) { const j = this.names.indexOf(name), r = this.C[j]; let k = 0; for (let i = 1; i < r.length; i++) if (r[i] > r[k]) k = i; return this.h[k]; }
  nonFeedTotal() { const n = this.h.length, s = new Float64Array(n); for (let j = 0; j < this.J; j++) if (!this.feedMask[j]) for (let i = 0; i < n; i++) s[i] += this.C[j][i]; return s; }
}

export function equilibrium(densities, fractions, { alpha = null, law = null, names = null, shift = null, feedMask = null, n = 801 } = {}) {
  const J = densities.length, fs = fractions.reduce((a, b) => a + b, 0), f = fractions.map(v => v / fs);
  law = law || HeightLaw.uniform(alpha); const { h, w } = grid(n);
  const a = Float64Array.from(h, x => law.alpha(x)), A = cumtrapz(a, h);
  const S = densities.map((_, j) => { if (!shift) return new Float64Array(n); const s = shift[j]; return typeof s === "number" ? new Float64Array(n).fill(s) : Float64Array.from(s); });
  const E = densities.map((rho, j) => { const Psi = cumtrapz(Float64Array.from(S[j], (v, i) => v * a[i]), h); return Float64Array.from(A, (Ai, i) => -(rho * Ai + Psi[i])); });
  const C = solveWeights(E, f, w);
  return new Profile({ names: names || densities.map((_, j) => "c" + j), densities: Array.from(densities), fractions: f, law, h, w, C, shift: S,
                       feedMask: feedMask || densities.map(() => true), A });
}

export function withIfc(feedDensities, feedFractions, phi, rhoIfc, { alpha = null, law = null, sdIfc = 0, shiftIfc = null, names = null, n = 801 } = {}) {
  const fs = feedFractions.reduce((a, b) => a + b, 0), ff = feedFractions.map(v => v / fs);
  names = names || feedDensities.map(d => d.toFixed(3));
  if (phi <= 0) return equilibrium(feedDensities, ff, { alpha, law, names, n });
  let ri, wq;
  if (sdIfc > 0) { ri = LAB.hermite.x.map(x => rhoIfc + sdIfc * x); wq = LAB.hermite.w; } else { ri = [rhoIfc]; wq = [1]; }
  const dens = [...feedDensities, ...ri], frac = [...ff.map(v => (1 - phi) * v), ...wq.map(v => phi * v)];
  const nm = [...names, ...ri.map((_, k) => ri.length > 1 ? "IFC" + k : "IFC")], mask = [...feedDensities.map(() => true), ...ri.map(() => false)];
  let shift = null;
  if (shiftIfc != null) { const { h } = grid(n); const s = typeof shiftIfc === "function" ? Float64Array.from(h, shiftIfc) : typeof shiftIfc === "number" ? new Float64Array(n).fill(shiftIfc) : Float64Array.from(shiftIfc);
    shift = dens.map((_, j) => j < feedDensities.length ? 0 : s); }
  return equilibrium(dens, frac, { alpha, law, names: nm, shift, feedMask: mask, n });
}
