// Closed-loop cut control under feed drift (port of jiglab/control.py), quasi-static.
import { equilibrium, withIfc, interp } from "./equilibrium.js";
import { Rng } from "./rng.js";
export function runControl(densities, feed, alpha, s = {}, onProgress = null) {
  s = { periods: 200, targets: [[0, 1.6], [100, 1.5]], drift_ar: 0.9, drift_sd: 0.2, meas_sd: 0.01, gain_gate: 0.6, gain_field: 0.6, phi: 0.2, rho_ifc: 1.6,
        shift_limits: [-0.2, 0.2], seed: 0, ...s };
  const rng = new Rng(s.seed), N = s.periods, target = i => { let v = s.targets[0][1]; for (const [t0, x] of s.targets) if (i >= t0) v = x; return v; };
  const z = new Array(N).fill(0); for (let i = 1; i < N; i++) z[i] = s.drift_ar * z[i - 1] + rng.normal() * s.drift_sd * Math.sqrt(1 - s.drift_ar ** 2);
  const m = z.map(Math.exp), noise = [0, 1, 2, 3].map(() => Array.from({ length: N }, () => rng.normal() * s.meas_sd));
  const feedAt = (mm, rt) => { const f = feed.map((v, j) => densities[j] > rt ? v * mm : v), t = f.reduce((a, b) => a + b, 0); return f.map(v => v / t); };
  const opt = { n: 401 }, hfix = equilibrium(densities, feed, { alpha, ...opt }).bestGate(target(0))[0];
  const out = { S0: { cut: [], M: [], Ep: [], u: [] }, S1: { cut: [], M: [], Ep: [], u: [] }, S2: { cut: [], M: [], Ep: [], u: [] }, S3: { cut: [], M: [], Ep: [], u: [] } };
  const st = { h: hfix, D: 0 };
  const rec = (k, p, h, u, tg) => { const c = p.cut(h, 0.9, 2.6, 681), M = interp(h, p.h, p.misplaced(tg)); out[k].cut.push(c.rho50); out[k].Ep.push(c.Ep); out[k].M.push(M); out[k].u.push(u); return c.rho50; };
  for (let i = 0; i < N; i++) {
    const tg = target(i), f = feedAt(m[i], tg), b = equilibrium(densities, f, { alpha, ...opt });
    rec("S0", b, hfix, hfix, tg); let d = rec("S1", b, st.h, st.h, tg); st.h = Math.min(0.98, Math.max(0.02, st.h + s.gain_gate * (d + noise[1][i] - tg)));
    const b2 = withIfc(densities, f, s.phi, s.rho_ifc, { alpha, ...opt }); rec("S2", b2, b2.peak("IFC"), 0, tg);
    const b3 = withIfc(densities, f, s.phi, s.rho_ifc, { alpha, shiftIfc: st.D, ...opt }); d = rec("S3", b3, b3.peak("IFC"), st.D, tg);
    st.D = Math.min(s.shift_limits[1], Math.max(s.shift_limits[0], st.D - s.gain_field * (d + noise[3][i] - tg)));
    if (onProgress) onProgress(i + 1, N);
  }
  const T = Array.from({ length: N }, (_, i) => target(i)), mean = a => a.reduce((x, y) => x + y, 0) / a.length;
  const summary = {}; for (const [k, v] of Object.entries(out)) summary[k] = { rms_cut_error: Math.sqrt(mean(v.cut.map((c, i) => (c - T[i]) ** 2))), mean_misplaced: mean(v.M), mean_Ep: mean(v.Ep) };
  return { drift: m, target: T, series: out, summary };
}
