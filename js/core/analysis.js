// Analysis of layer data (port of jiglab/analysis.py): King and height-law fits, misplacement, Bayesian rule.
import { equilibrium, HeightLaw } from "./equilibrium.js";

function layerProbs(rho, f, law, L, bounds) {
  const P = equilibrium(rho, f, { law, n: 401 }).layers(L, bounds);
  return P.map(r => { const s = r.reduce((a, b) => a + b, 0); return r.map(v => Math.min(1, Math.max(1e-12, v / s))); });
}
function deviance(n, p) { let d = 0; n.forEach((r, j) => { const N = r.reduce((a, b) => a + b, 0); r.forEach((v, l) => { if (v > 0) d += v * Math.log(v / (N * p[j][l])); }); }); return 2 * d; }
export function brent(f, a, b, tol = 1e-6) {   // golden-section with parabolic steps (minimise f on [a, b])
  const g = 0.3819660112501051; let x = a + g * (b - a), w = x, v = x, fx = f(x), fw = fx, fv = fx, d = 0, e = 0;
  for (let it = 0; it < 200; it++) { const m = 0.5 * (a + b), tol1 = tol * Math.abs(x) + 1e-10, tol2 = 2 * tol1;
    if (Math.abs(x - m) <= tol2 - 0.5 * (b - a)) break; let par = false;
    if (Math.abs(e) > tol1) { const r = (x - w) * (fx - fv); let q = (x - v) * (fx - fw), p = (x - v) * q - (x - w) * r; q = 2 * (q - r); if (q > 0) p = -p; else q = -q;
      if (Math.abs(p) < Math.abs(0.5 * q * e) && p > q * (a - x) && p < q * (b - x)) { e = d; d = p / q; par = true; const u = x + d; if (u - a < tol2 || b - u < tol2) d = x < m ? tol1 : -tol1; } }
    if (!par) { e = (x < m ? b : a) - x; d = g * e; }
    const u = Math.abs(d) >= tol1 ? x + d : x + (d > 0 ? tol1 : -tol1), fu = f(u);
    if (fu <= fx) { if (u < x) b = x; else a = x; v = w; fv = fw; w = x; fw = fx; x = u; fx = fu; }
    else { if (u < x) a = u; else b = u; if (fu <= fw || w === x) { v = w; fv = fw; w = u; fw = fu; } else if (fu <= fv || v === x || v === w) { v = u; fv = fu; } } }
  return [x, fx];
}
function bisect(f, a, b, it = 60) { let fa = f(a); for (let k = 0; k < it; k++) { const m = 0.5 * (a + b), fm = f(m); if ((fm > 0) === (fa > 0)) { a = m; fa = fm; } else b = m; } return 0.5 * (a + b); }
export function nelderMead(f, x0, { step = 0.3, iters = 1500, tol = 1e-8 } = {}) {
  const n = x0.length; let S = [x0.slice(), ...x0.map((_, i) => { const p = x0.slice(); p[i] += step; return p; })], F = S.map(f);
  for (let it = 0; it < iters; it++) { const o = S.map((_, i) => i).sort((a, b) => F[a] - F[b]); S = o.map(i => S[i]); F = o.map(i => F[i]);
    if (Math.abs(F[n] - F[0]) < tol) break; const c = S.slice(0, n).reduce((a, p) => a.map((v, k) => v + p[k] / n), new Array(n).fill(0));
    const xr = c.map((v, k) => v + (v - S[n][k])), fr = f(xr);
    if (fr < F[0]) { const xe = c.map((v, k) => v + 2 * (v - S[n][k])), fe = f(xe); if (fe < fr) { S[n] = xe; F[n] = fe; } else { S[n] = xr; F[n] = fr; } }
    else if (fr < F[n - 1]) { S[n] = xr; F[n] = fr; }
    else { const xc = c.map((v, k) => v + 0.5 * (S[n][k] - v)), fc = f(xc); if (fc < F[n]) { S[n] = xc; F[n] = fc; }
      else for (let i = 1; i <= n; i++) { S[i] = S[i].map((v, k) => S[0][k] + 0.5 * (v - S[0][k])); F[i] = f(S[i]); } } }
  return [S[0], F[0]];
}
export function chi2_95_1() { return 3.841458820694124; }

export function fitKing(layers, densities, { nEff = null, law = "uniform", feed = null, bounds = null, ci = true } = {}) {
  let n = layers.map(r => r.slice()); const L = n[0].length;
  if (nEff != null) { const s = n.flat().reduce((a, b) => a + b, 0); n = n.map(r => r.map(v => v * nEff / s)); }
  let f = feed ? feed.slice() : n.map(r => r.reduce((a, b) => a + b, 0)); const fs = f.reduce((a, b) => a + b, 0); f = f.map(v => v / fs);
  const keep = f.map(v => v > 0); n = n.filter((_, j) => keep[j]); const rho = densities.filter((_, j) => keep[j]); f = f.filter((_, j) => keep[j]);
  const safe = fn => (...a) => { try { return fn(...a); } catch (e) { return 1e12; } };       // an extreme index the solver cannot reach is a poor fit
  const J = rho.length, dev = safe(la => deviance(n, layerProbs(rho, f, new HeightLaw(la), L, bounds)));
  const [la, dmin] = brent(dev, Math.log(2), Math.log(2000)); const df = J * (L - 1) - 1, phi = dmin / Math.max(df, 1);
  const out = { alpha: Math.exp(la), deviance: dmin, df, phi };
  if (ci) { const crit = chi2_95_1() * Math.max(phi, 1), g = x => dev(x) - dmin - crit;
    const lo = g(Math.log(2)) > 0 ? bisect(g, Math.log(2), la, 40) : Math.log(2), hi = g(Math.log(2000)) > 0 ? bisect(x => -g(x), la, Math.log(2000), 40) : Math.log(2000);
    out.alpha_ci = [Math.exp(lo), Math.exp(hi)]; }
  if (law === "quadratic") { let best = null; const obj = safe(c => deviance(n, layerProbs(rho, f, new HeightLaw(...c), L, bounds)));
    for (const c1 of [-1, 0, 1]) for (const c2 of [0, 3]) { const r = nelderMead(obj, [la, c1, c2], { tol: 1e-7 }); if (!best || r[1] < best[1]) best = r; }
    Object.assign(out, { law: best[0], deviance_law: best[1], df_law: df - 2, lr_law_vs_king: dmin - best[1] }); }
  return out;
}
export function misplacedLayers(layers, densities, target, feedMask = null) {
  let n = layers, rho = densities; if (feedMask) { n = n.filter((_, j) => feedMask[j]); rho = rho.filter((_, j) => feedMask[j]); }
  const L = n[0].length, tot = n.map(r => r.reduce((a, b) => a + b, 0)), all = tot.reduce((a, b) => a + b, 0); let best = Infinity, bk = 0;
  for (let k = 0; k < L - 1; k++) { let s = 0; n.forEach((r, j) => { const cs = r.slice(0, k + 1).reduce((a, b) => a + b, 0); s += rho[j] < target ? cs : tot[j] - cs; }); if (s / all < best) { best = s / all; bk = k; } }
  return [best, bk];
}
/* Student t distribution via the regularised incomplete beta function */
function lgamma(x) { const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let y = x, t = x + 5.5; t -= (x + 0.5) * Math.log(t); let s = 1.000000000190015; for (const v of c) s += v / ++y; return -t + Math.log(2.5066282746310005 * s / x); }
function betacf(a, b, x) { let qab = a + b, qap = a + 1, qam = a - 1, c = 1, d = 1 - qab * x / qap; if (Math.abs(d) < 1e-300) d = 1e-300; d = 1 / d; let h = d;
  for (let m = 1; m <= 300; m++) { const m2 = 2 * m; let aa = m * (b - m) * x / ((qam + m2) * (a + m2)); d = 1 + aa * d; if (Math.abs(d) < 1e-300) d = 1e-300; c = 1 + aa / c; if (Math.abs(c) < 1e-300) c = 1e-300; d = 1 / d; h *= d * c;
    aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2)); d = 1 + aa * d; if (Math.abs(d) < 1e-300) d = 1e-300; c = 1 + aa / c; if (Math.abs(c) < 1e-300) c = 1e-300; d = 1 / d; const del = d * c; h *= del; if (Math.abs(del - 1) < 3e-16) break; }
  return h; }
function ibeta(a, b, x) { if (x <= 0) return 0; if (x >= 1) return 1; const bt = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2) ? bt * betacf(a, b, x) / a : 1 - bt * betacf(b, a, 1 - x) / b; }
export function tCdf(t, df) { const x = df / (df + t * t), p = 0.5 * ibeta(df / 2, 0.5, x); return t > 0 ? 1 - p : p; }
export function tPpf(p, df) { return bisect(t => tCdf(t, df) - p, -200, 200, 100); }
export function bayesTwoGroup(y0, y1, threshold = 0) {
  const mean = a => a.reduce((s, v) => s + v, 0) / a.length, vr = a => { const m = mean(a); return a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - 1); };
  const n0 = y0.length, n1 = y1.length, df = n0 + n1 - 2, sp = Math.sqrt(((n0 - 1) * vr(y0) + (n1 - 1) * vr(y1)) / df), sc = sp * Math.sqrt(1 / n0 + 1 / n1);
  const loc = mean(y1) - mean(y0);
  return { delta: loc, scale: sc, df, ci95: [loc + sc * tPpf(0.025, df), loc + sc * tPpf(0.975, df)], p_below: tCdf((threshold - loc) / sc, df) };
}
