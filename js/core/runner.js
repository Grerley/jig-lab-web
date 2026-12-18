// Runs a scenario at any level in the browser (port of jiglab/runner.py) and computes the views the pages show.
import { LAB } from "../lab-data.js";
import { withIfc, HeightLaw, interp } from "./equilibrium.js";
import { Kinetics, bestMisplacedState, misplacedAtGate } from "./kinetics.js";
import { fitKing, misplacedLayers, bayesTwoGroup, brent } from "./analysis.js";
import { fieldProfile, isodynamicDesign } from "./magnetics.js";
import { virtualTest } from "./vlab.js";
import { runControl } from "./control.js";
import { simulateParticles, particleMisplaced } from "./particles.js";
import { JigBed } from "./dem.js";
import { Waveform } from "./waveform.js";
import { Rng } from "./rng.js";
import * as scn from "./scenario.js";

const lawOf = feed => feed.law ? new HeightLaw(...feed.law) : null;
const linspace = (a, b, n) => Array.from({ length: n }, (_, i) => a + (b - a) * i / (n - 1));

export function profileFor(sc, feed, n = 801) {
  const fp = fieldProfile(sc.field), ifc = sc.ifc;
  return withIfc(feed.densities, feed.fractions, ifc.phi, ifc.density, { alpha: feed.law ? null : feed.alpha, law: lawOf(feed), sdIfc: ifc.sd || 0,
    shiftIfc: fp ? linspace(0, 1, n).map(fp) : null, names: feed.names, n });
}
function gateFor(prof, sc) {
  const g = sc.gate ?? "best";
  if (g === "best" || g === "" || g == null) return prof.bestGate(sc.target_cut)[0];
  if (g === "ifc") { if (prof.feedMask.every(v => v)) return prof.bestGate(sc.target_cut)[0]; const c = prof.nonFeedTotal(); let k = 0; c.forEach((v, i) => { if (v > c[k]) k = i; }); return prof.h[k]; }
  return Math.min(0.999, Math.max(0.001, +g));
}

// ------------------------------------------------------------------------------------------------ levels
export function runL0(sc, feed) {
  const prof = profileFor(sc, feed), hc = gateFor(prof, sc), c = prof.cut(hc), M = interp(hc, prof.h, prof.misplaced(sc.target_cut));
  const out = { gate: hc, rho50: c.rho50, Ep: c.Ep, misplaced: M, alpha: feed.alpha, law: feed.law, mean_density_at_gate: prof.at(prof.meanDensity, hc) };
  if (prof.feedMask.some(v => !v)) { const ci = prof.nonFeedTotal(); let k = 0; ci.forEach((v, i) => { if (v > ci[k]) k = i; }); out.ifc_peak = prof.h[k]; out.ifc_peak_concentration = ci[k]; }
  return out;
}
export function runL1(sc, feed, progress) {
  const prof = profileFor(sc, feed), kc = sc.kinetics, nz = kc.nz, fp = fieldProfile(sc.field);
  let shift = null; if (fp) shift = prof.densities.map((_, j) => prof.feedMask[j] ? 0 : Array.from({ length: nz }, (_, i) => fp((i + 0.5) / nz)));
  const k = new Kinetics(prof.densities, prof.fractions, { law: prof.law, nz, names: prof.names, shift, feedMask: prof.feedMask });
  const times = kc.times.map(Number), r = k.run(times, kc.probes || null), hc = gateFor(prof, sc), tg = sc.target_cut;
  const M = r.C.map(C => misplacedAtGate(C, prof.densities, tg, prof.feedMask, hc));
  const zc = k.zc, mh = {}; prof.names.forEach((n, j) => { mh[n] = r.C.map(C => { let s = 0, w = 0; C[j].forEach((v, i) => { s += v * zc[i]; w += v; }); return s / w; }); });
  if (progress) progress(1, 1);
  return { gate: hc, times, misplaced: M, misplaced_equilibrium: interp(hc, prof.h, prof.misplaced(tg)), mean_heights: mh, free_energy: r.F };
}
export function runL2(sc, feed, kernel, progress) {
  const prof = profileFor(sc, feed), pc = sc.particles, n = +pc.n, counts = prof.fractions.map(f => Math.max(0, Math.round(f * n)));
  const fp = fieldProfile(sc.field), mag = sc.ifc.magnetic !== false ? prof.feedMask.map(m => m ? 0 : 1) : null;
  const run = simulateParticles(kernel, prof.densities, counts, pc.times.map(Number), { law: prof.law, magnetic: mag, shift: fp ? linspace(0, 1, 401).map(fp) : null,
    feedMask: prof.feedMask, nbin: pc.nbin, dt: pc.dt, seed: sc.seed, onProgress: progress });
  const hc = gateFor(prof, sc);
  return { gate: hc, times: run.times, particles: counts.reduce((a, b) => a + b, 0), misplaced: particleMisplaced(run, hc, sc.target_cut),
           misplaced_equilibrium: interp(hc, prof.h, prof.misplaced(sc.target_cut)), _run: run };
}
export function demComponents(sc, feed) {
  const ifc = sc.ifc, comps = feed.names.map((n, j) => ({ name: n, density: feed.densities[j], fraction: feed.fractions[j] * (1 - ifc.phi), size_mm: feed.sizes_mm[j], drag_factor: feed.drag[j], feed: true }));
  if (ifc.phi > 0) { let s = ifc.size_mm ?? feed.sizes_mm[Math.floor(feed.sizes_mm.length / 2)]; if (typeof s === "number") s = [s, s];
    comps.push({ name: "IFC", density: ifc.density, fraction: ifc.phi, size_mm: s, drag_factor: ifc.drag_factor ?? 1, magnetic: ifc.magnetic !== false ? 1 : 0, feed: false, colour: "#7b3fa0" }); }
  return comps;
}
export function demBed(kernel, sc, feed) {
  const dc = { ...sc.dem }, wf = dc.waveform; const cfg = {};
  for (const k of ["width_mm", "periodic", "hutch_flow_ml_min", "restitution", "friction", "wall_friction", "added_mass", "contact_time_ms", "suspension_buoyancy",
                   "aperture_mm", "eps_min", "drag_mult"]) if (dc[k] != null) cfg[k] = dc[k];
  cfg.bed_depth_mm = dc.bed_depth_mm ?? feed.bed_depth_mm; cfg.waveform = wf; cfg.seed = sc.seed;
  return new JigBed(kernel, demComponents(sc, feed), cfg, fieldProfile(sc.field));
}
export function lateAlpha(rec, late = 20, nL = 10) {
  const K = rec.strobeY.length; late = Math.max(1, Math.min(late, K - 1)); const acc = rec.names.map(() => new Array(nL).fill(0));
  for (let k = K - late; k < K; k++) rec.layers(k, nL).forEach((r, j) => r.forEach((v, l) => acc[j][l] += v / late));
  const mv = rec.vol.reduce((a, b) => a + b, 0) / rec.vol.length, fm = rec.feed;
  return fitKing(acc.filter((_, j) => fm[j]).map(r => r.map(v => v / mv)), rec.density.filter((_, j) => fm[j]));
}
export function alphaEquivalent(rec, target = 1.6, late = 20) {
  const Ms = rec.misplaced(target).slice(-late), M = Ms.reduce((a, b) => a + b, 0) / Ms.length, fm = rec.feed, f = rec.names.map(() => 0);
  rec.comp.forEach((j, i) => f[j] += rec.vol[i]); const ff = f.filter((_, j) => fm[j]), s = ff.reduce((a, b) => a + b, 0), rho = rec.density.filter((_, j) => fm[j]);
  const g = la => withIfc(rho, ff.map(v => v / s), 0, 1.6, { alpha: Math.exp(la), n: 401 }).bestGate(target)[1] - M;
  let lo = Math.log(3), hi = Math.log(3000); if (g(lo) < 0) return { alpha: 3, misplaced: M }; if (g(hi) > 0) return { alpha: 3000, misplaced: M };
  for (let i = 0; i < 40; i++) { const m = 0.5 * (lo + hi); if (g(m) > 0) lo = m; else hi = m; }
  return { alpha: Math.exp(0.5 * (lo + hi)), misplaced: M };
}
export function runL3(sc, feed, kernel, progress) {
  const t0 = performance.now(), dc = sc.dem, bed = demBed(kernel, sc, feed); bed.settle(dc.settle_s ?? 1.5);
  const rec = bed.run(dc.cycles, { framesPerCycle: dc.frames_per_cycle || 25, recordCycles: dc.record_cycles && dc.record_cycles.length ? dc.record_cycles : null,
                                    onCycle: (k, n) => progress && progress(k, n) });
  const tg = sc.target_cut, M = rec.misplaced(tg), late = Math.min(dc.late_cycles ?? 10, M.length - 1), mh = rec.meanHeights(), heights = {};
  rec.names.forEach((n, j) => heights[n] = mh.map(r => r[j]));
  const fit = rec.feed.filter(Boolean).length > 1 ? lateAlpha(rec, late) : {};
  return { summary: bed.summary(), wall_time_s: (performance.now() - t0) / 1000, cycles: dc.cycles, misplaced: M, passed_screen: bed.passed, mean_heights: heights,
           king_fit_late: { alpha: fit.alpha, alpha_ci: fit.alpha_ci, phi: fit.phi }, alpha_equivalent: alphaEquivalent(rec, tg, late).alpha,
           misplaced_late: M.slice(-late).reduce((a, b) => a + b, 0) / late, max_overlap: Math.max(...rec.diag.map(d => d[0])), _recording: rec };
}
export function runLab(sc, feed, progress) {
  const lc = sc.lab, rng = new Rng(sc.seed), arms = lc.arms && lc.arms.length ? lc.arms : [{ label: "as specified" }], fp = fieldProfile(sc.field), res = {};
  let done = 0; const total = arms.length * lc.replicates;
  for (const arm of arms) {
    const s = scn.deepUpdate(JSON.parse(JSON.stringify(sc)), Object.fromEntries(Object.entries(arm).filter(([k]) => k !== "label"))), f2 = scn.resolveFeed(s), ifc = s.ifc, rows = [];
    for (let r = 0; r < lc.replicates; r++) {
      const t = virtualTest(rng, f2.densities, f2.fractions, f2.alpha, { phi: ifc.phi, rhoIfc: ifc.density, sdIfc: ifc.sd || 0, shiftIfc: fp ? linspace(0, 1, 401).map(fp) : null,
        law: lawOf(f2), nParticles: lc.n_particles, nLayers: lc.layers, noise: lc.noise });
      const mask = t.names.map(n => n !== "IFC"), [M, k] = misplacedLayers(t.counts, t.densities, s.target_cut, mask);
      const fk = fitKing(t.counts.filter((_, j) => mask[j]), t.densities.filter((_, j) => mask[j]), { ci: false });
      rows.push({ misplaced: M, boundary: k, alpha_test: t.alpha_test, alpha_fit: fk.alpha, counts: t.counts, names: t.names });
      if (progress) progress(++done, total);
    }
    res[arm.label || "arm"] = rows;
  }
  const out = { arms: Object.fromEntries(Object.entries(res).map(([k, v]) => [k, { misplaced: v.map(r => r.misplaced), alpha_fit: v.map(r => r.alpha_fit) }])) };
  const names = Object.keys(res);
  if (names.length === 2) { const [a, b] = names; out.comparison = { arms: [a, b], ...bayesTwoGroup(res[a].map(r => Math.log(r.misplaced)), res[b].map(r => Math.log(r.misplaced))), meaning: "posterior of log(M_b / M_a)" }; }
  return out;
}
export function runControlLevel(sc, feed, progress) {
  const cc = { ...sc.control }; cc.targets = (cc.targets || [[0, sc.target_cut]]).map(t => t.map(Number));
  return runControl(feed.densities, feed.fractions, feed.alpha, { ...cc, phi: sc.ifc.phi || 0.2, rho_ifc: sc.ifc.density, seed: sc.seed }, progress);
}

export async function runScenario(raw, { kernel = null, onPoint = null, onProgress = null } = {}) {
  const sc = scn.load(raw), lvl = sc.level, pts = scn.expandSweep(sc), results = [], objects = [];
  for (let i = 0; i < pts.length; i++) {
    const [pt, s] = pts[i]; if (onPoint) onPoint(i + 1, pts.length, pt); const feed = scn.resolveFeed(s); let r;
    if (lvl === "L0") r = runL0(s, feed); else if (lvl === "L1") r = runL1(s, feed, onProgress); else if (lvl === "L2") r = runL2(s, feed, kernel, onProgress);
    else if (lvl === "L3") r = runL3(s, feed, kernel, onProgress); else if (lvl === "lab") r = runLab(s, feed, onProgress); else if (lvl === "control") r = runControlLevel(s, feed, onProgress);
    else throw new Error("unknown level " + lvl);
    const obj = { recording: r._recording || null }; delete r._recording; delete r._run;
    results.push({ point: pt, feed: { names: feed.names, densities: feed.densities, fractions: feed.fractions, sizes_mm: feed.sizes_mm, alpha: feed.alpha, law: feed.law, bed_depth_mm: feed.bed_depth_mm, source: feed.source }, ...r });
    objects.push(obj);
  }
  return { summary: { name: sc.name, level: lvl, description: sc.description || "", results }, scenario: sc, objects };
}

// ------------------------------------------------------------------------------------------------ views (Explore, Data, Magnets)
const r5 = a => Array.from(a, v => +(+v).toFixed(5));
export function equilibriumView(payload) {
  const sc = scn.load(Object.fromEntries(Object.entries(payload).filter(([k]) => k in scn.DEFAULTS))), feed = scn.resolveFeed(sc), prof = profileFor(sc, feed, 401), tg = +sc.target_cut;
  const [bh, bM] = prof.bestGate(tg), fm = prof.feedMask, nonFeed = fm.some(v => !v) ? prof.nonFeedTotal() : null;
  let hc; const g = sc.gate; if (g === "ifc" && nonFeed) { let k = 0; nonFeed.forEach((v, i) => { if (v > nonFeed[k]) k = i; }); hc = prof.h[k]; } else if (g === "best" || g === "ifc" || g == null || g === "") hc = bh; else hc = Math.min(0.999, Math.max(0.001, +g));
  const c = prof.cut(hc, 0.9, 2.6, 851), Mc = prof.misplaced(tg), sel = (_, i) => i % 2 === 0;
  const lo = Math.min(...prof.densities) - 0.15, hi = Math.max(...prof.densities) + 0.15, d = linspace(lo, hi, 241), P = prof.partition(d, hc);
  let comps = prof.names.map((n, j) => ({ name: n, density: prof.densities[j], fraction: prof.fractions[j], feed: fm[j] })), C = prof.C;
  if (fm.filter(v => !v).length > 1) { const keep = fm.map((v, j) => v ? j : -1).filter(j => j >= 0); C = [...keep.map(j => prof.C[j]), nonFeed];
    comps = [...keep.map(j => comps[j]), { name: "IFC", density: +sc.ifc.density, fraction: +sc.ifc.phi, feed: false }]; }
  const ah = Array.from(prof.h, x => prof.law.alpha(x)), am = ah.reduce((a, b) => a + b, 0) / ah.length, sd = Array.from(prof.variance, Math.sqrt);
  const out = { h: r5(Array.from(prof.h).filter(sel)), C: C.map(r => r5(Array.from(r).filter(sel))), components: comps, mean_density: r5(Array.from(prof.meanDensity).filter(sel)),
    sd_density: r5(sd.filter(sel)), misplaced: r5(Array.from(Mc).filter(sel)), gate: hc, best_gate: bh, best_misplaced: bM, misplaced_at_gate: interp(hc, prof.h, Mc), cut: c,
    partition: { d: r5(d), P: r5(P) }, alpha: feed.alpha, law: feed.law, feed_source: feed.source, target_cut: tg, ep_floor: 1 / am, ep_dense_limit: 2 * Math.log(3) / am };
  if (nonFeed) { let k = 0; nonFeed.forEach((v, i) => { if (v > nonFeed[k]) k = i; }); out.ifc_peak = prof.h[k]; out.ifc_peak_concentration = nonFeed[k]; }
  const fp = fieldProfile(sc.field); if (fp) out.field_shift = r5(Array.from(prof.h).filter(sel).map(fp));
  return out;
}
export function kineticsView(payload) {
  const sc = scn.load(Object.fromEntries(Object.entries(payload).filter(([k]) => k in scn.DEFAULTS))), feed = scn.resolveFeed(sc), prof = profileFor(sc, feed, 401), nz = 100, fp = fieldProfile(sc.field);
  let shift = null; if (fp) shift = prof.densities.map((_, j) => prof.feedMask[j] ? 0 : Array.from({ length: nz }, (_, i) => fp((i + 0.5) / nz)));
  const k = new Kinetics(prof.densities, prof.fractions, { law: prof.law, nz, shift, feedMask: prof.feedMask }), t = Array.from({ length: 40 }, (_, i) => 1e-3 * Math.pow(600, i / 39));
  const r = k.run(t), M = r.C.map(C => bestMisplacedState(C, prof.densities, +sc.target_cut, prof.feedMask));
  let names = [...prof.names], mh = r.C.map(C => C.map(row => { let s = 0, w = 0; row.forEach((v, i) => { s += v * k.zc[i]; w += v; }); return s / w; }));
  if (prof.feedMask.filter(v => !v).length > 1) { const keep = prof.feedMask.map((v, j) => v ? j : -1).filter(j => j >= 0);
    mh = r.C.map((C, ti) => [...keep.map(j => mh[ti][j]), (() => { let s = 0, w = 0; C.forEach((row, j) => { if (prof.feedMask[j]) return; row.forEach((v, i) => { s += v * k.zc[i]; w += v; }); }); return s / w; })()]);
    names = [...keep.map(j => names[j]), "IFC"]; }
  const Mf = M[M.length - 1], settle = t[M.findIndex(v => Math.abs(v - Mf) <= 0.05 * Mf)];
  return { tau: t, misplaced: M, mean_heights: names.map((_, j) => mh.map(r => r[j])), names, free_energy: r.F.map(v => v - r.F[r.F.length - 1]), settling_tau: settle };
}
export function waveformView(p) {
  const w = new Waveform(Object.fromEntries(Object.entries(p).filter(([, v]) => v != null))), z = w.displacement(), idx = Array.from({ length: 241 }, (_, i) => Math.round(i * (w.n - 1) / 240));
  return { t: idx.map(i => w.t[i]), U: idx.map(i => w.U[i]), z: idx.map(i => z[i] * 1000), period_s: w.period_s, peak_velocity: w.peakVelocity, kind: w.kind };
}
export function testsList() {
  return LAB.tests.map(t => ({ id: t.id, kind: t.kind, size_mm: t.size_mm, bed_mm: t.bed_mm, layers: t.layers[0].length, components: t.names.length, alpha: t.alpha,
    alpha_ci: t.alpha_ci, law: t.law, residence_s: t.residence_s, main: t.main, particles: t.kind === "tracer" ? Math.round(t.layers.flat().reduce((a, b) => a + b, 0)) : null,
    group: t.meta && t.meta.group, exclusion: t.meta && t.meta.exclusion }));
}
export function testDetail(id, law = null) {
  const t = scn.findTest(id), out = { id: t.id, kind: t.kind, names: t.names, densities: t.densities, layers: t.layers, volumes: t.volumes, feed: t.feed,
    bounds: t.bounds || linspace(0, 1, t.layers[0].length + 1), bed_mm: t.bed_mm, size_mm: t.size_mm, unit: t.kind === "coal" ? "g" : "beads" };
  if (law) { const f = fitKing(t.counts, t.densities, { law, feed: t.feed, bounds: out.bounds }), lw = law === "quadratic" ? new HeightLaw(...f.law) : HeightLaw.uniform(f.alpha);
    const P = withIfc(t.densities, t.feed, 0, 1.6, { law: lw }).layers(0, out.bounds), norm = r => { const s = r.reduce((a, b) => a + b, 0); return r.map(v => v / s); };
    out.fit = { ...f, law_used: law, observed: t.counts.map(norm), predicted: P.map(norm) }; }
  return out;
}
export function magnetView(p) { try { return isodynamicDesign(+p.alpha, +p.bed_mm, +p.rho_ifc, +p.shift, p.x_m == null || p.x_m === "auto" ? null : +p.x_m); } catch (e) { return { error: e.message }; } }
export function check(raw) { const sc = scn.load(raw), pts = scn.expandSweep(sc), f = scn.resolveFeed(pts[0][1]); return { points: pts.length, feed: { names: f.names, alpha: f.alpha, source: f.source }, level: sc.level }; }
