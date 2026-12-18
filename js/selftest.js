// Self-test: the web lab against values computed by the Python lab (web/build_data.py) and the native C kernels.
import { LAB } from "./lab-data.js";
import * as scn from "./core/scenario.js";
import { runL0 } from "./core/runner.js";
import { withIfc } from "./core/equilibrium.js";
import { Kinetics, stateLayers } from "./core/kinetics.js";
import { fitKing, bayesTwoGroup } from "./core/analysis.js";
import { isodynamicDesign } from "./core/magnetics.js";
import { Waveform } from "./core/waveform.js";
import { Buffers } from "./core/kernel.js";
import { JigBed } from "./core/dem.js";

export async function selfTest(kernel, progress = null) {
  const R = LAB.reference, rows = [], jobs = [];
  const add = (group, name, value, reference, tol, rel = false) => { const diff = rel ? Math.abs(value / reference - 1) : Math.abs(value - reference);
    rows.push({ group, name, value, reference, diff, tol, rel, pass: isFinite(diff) && diff <= tol }); };
  for (const e of R.equilibrium) jobs.push(() => { const sc = scn.load(e.scenario), r = runL0(sc, scn.resolveFeed(sc));
    add("Equilibrium (L0)", e.label + ": misplaced at gate", r.misplaced, e.misplaced_at_gate, 1e-6);
    add("Equilibrium (L0)", e.label + ": Ep", r.Ep, e.Ep, 1e-6);
    add("Equilibrium (L0)", e.label + ": cut density", r.rho50, e.rho50, 1e-6);
    if (e.ifc_peak != null) add("Equilibrium (L0)", e.label + ": IFC peak", r.ifc_peak, e.ifc_peak, 1e-6); });
  jobs.push(() => { const k = R.kinetics, t = LAB.tests.find(x => x.id === "A4B4-a"), P = withIfc(t.densities, t.feed, 0.2, 1.6, { alpha: k.alpha });
    const r = new Kinetics(P.densities, P.fractions, { alpha: k.alpha, nz: k.nz, feedMask: P.feedMask }).run(k.taus);
    r.C.forEach((C, i) => { let d = 0; stateLayers(C, 5).forEach((row, j) => row.forEach((v, l) => d = Math.max(d, Math.abs(v - k.layers5[i][j][l]))));
      add("Kinetics (L1)", `layers at τ = ${k.taus[i]} (largest difference)`, d, 0, 1e-8); });
    add("Kinetics (L1)", "free energy at τ = 0.2", r.F[3], k.free_energy[3], 1e-8, true); });
  for (const f of R.fits.king) jobs.push(() => { const t = LAB.tests.find(x => x.id === f.id);
    add(t.kind === "coal" ? "King fits, Paper 1" : "King fits, Paper 2", `${f.id}: α`, fitKing(t.counts, t.densities, { feed: t.feed, bounds: t.bounds, ci: false }).alpha, f.alpha, 2e-4, true); });
  for (const f of R.fits.law) jobs.push(() => { const t = LAB.tests.find(x => x.id === f.id), q = fitKing(t.counts, t.densities, { feed: t.feed, bounds: t.bounds, law: "quadratic", ci: false });
    add("Height-law fits, Paper 2", `${f.id}: deviance`, q.deviance_law, f.deviance_law, 1e-3, true); });
  jobs.push(() => { const b = bayesTwoGroup(R.bayes.y0, R.bayes.y1);
    add("Bayesian rule (Paper 4)", "posterior location", b.delta, R.bayes.out.delta, 1e-9); add("Bayesian rule (Paper 4)", "95% lower bound", b.ci95[0], R.bayes.out.ci95[0], 1e-6);
    add("Bayesian rule (Paper 4)", "probability of reduction", b.p_below, R.bayes.out.p_below, 1e-6); });
  for (const m of R.magnet) jobs.push(() => { const o = isodynamicDesign(...m.args);
    add("Magnet design (Paper 5)", `α ${m.args[0]}, shift ${m.args[3]}: field at top (mT)`, o.B_top_mT, m.out.B_top_mT, 1e-9, true);
    add("Magnet design (Paper 5)", `α ${m.args[0]}, shift ${m.args[3]}: chaining λ`, o.chaining_lambda, m.out.chaining_lambda, 1e-9, true); });
  for (const w of R.waveform) jobs.push(() => add("Water pulsation", `${w.args.kind}: peak velocity`, new Waveform(w.args).peakVelocity, w.peak, 1e-9, true));
  jobs.push(() => { const D = R.kernels.dem, s = D.state0, comps = [{ name: "light", density: 1.35, fraction: 0.5, size_mm: [8, 10] }, { name: "heavy", density: 1.85, fraction: 0.4, size_mm: [8, 10] },
      { name: "IFC", density: 1.6, fraction: 0.1, size_mm: [8, 9], magnetic: 1, feed: false }];
    const bed = new JigBed(kernel, comps, { ...D.cfg }, () => 0.05, { comp: D.comp, d_mm: D.d.map(v => v * 1000), x_mm: s.x.map(v => v * 1000), y_mm: s.y.map(v => v * 1000) });
    bed.restDepth = D.rest_depth; bed.buf.set("vx", s.vx).set("vy", s.vy).set("om", s.om).set("slab_f", s.slab_f).set("slab_v", s.slab_v); bed.nmag = 601; bed.buf.set("mag", D.mag_tab);
    bed.t = 0; bed.dtUse = bed.dt; bed.advance(D.steps); const x = bed.buf.get("x"), y = bed.buf.get("y"); let d = 0;
    x.forEach((v, i) => { d = Math.max(d, Math.abs(v - D.after.x[i]), Math.abs(y[i] - D.after.y[i])); });
    add("C kernels in WebAssembly", `stroke model, ${D.N} particles, ${D.steps} steps: largest position difference (m)`, d, 0, 1e-9); });
  jobs.push(() => { const S = R.kernels.sde, N = S.h0.length, B = new Buffers(kernel); B.alloc("h", N).alloc("rho", N).alloc("mag", N).alloc("rb", S.nbin).alloc("sh", 2);
    B.set("h", S.h0).set("rho", S.rho); const p = B.ptr; kernel.exports.sde_run_w(N, p.h, p.rho, p.mag, S.c0, 0, 0, 0, p.sh, S.nbin, S.dt, S.steps, S.seed, p.rb);
    let d = 0; B.get("h").forEach((v, i) => d = Math.max(d, Math.abs(v - S.after[i])));
    add("C kernels in WebAssembly", `stochastic particles, ${N} particles, ${S.steps} steps: largest height difference`, d, 0, 1e-9); });
  for (let i = 0; i < jobs.length; i++) { const n0 = rows.length; try { jobs[i](); } catch (e) { rows.push({ group: "error", name: String(e.message || e), pass: false }); }
    if (progress) progress(i + 1, jobs.length, rows.slice(n0)); await new Promise(r => setTimeout(r, 0)); }
  return rows;
}
