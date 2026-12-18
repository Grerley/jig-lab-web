// Level 3: the stroke-resolved particle model in the browser (port of jiglab/dem/model.py around the same C kernel,
// compiled to WebAssembly). Units inside are SI; recordings are in mm like the Python lab.
import { Buffers } from "./kernel.js";
import { Waveform, interp } from "./waveform.js";
import { Rng } from "./rng.js";

export const DEFAULT_COLOURS = ["#f4f1de", "#e9c46a", "#f4a261", "#e76f51", "#c44536", "#7b2d26", "#264653", "#2a9d8f", "#8ab17d"];
export const DEM_DEFAULTS = {
  width_mm: 300, bed_depth_mm: 130, periodic: true, hutch_flow_ml_min: 500, jig_area_m2: Math.PI * 0.15 ** 2, rho_w: 1000, mu: 1e-3, g: 9.81,
  restitution: 0.3, friction: 0.4, wall_friction: 0.3, added_mass: 0.5, contact_time_ms: 0.6, steps_per_contact: 20, fluid_every: 10,
  suspension_buoyancy: true, aperture_mm: 0, eps_min: 0.25, drag_mult: 1.0, packing_2d: 0.80, seed: 1,
};

export class JigBed {
  /* components: [{name, density, fraction, size_mm:[lo,hi], drag_factor, magnetic, feed, colour}]
     cfg: DEM_DEFAULTS keys plus waveform: {kind, stroke_mm, ...}; fieldShift: optional function of relative height (g/cm3)
     placement: optional {comp, d_mm, x_mm, y_mm} */
  constructor(kernel, components, cfg = {}, fieldShift = null, placement = null) {
    this.k = kernel; this.components = components; this.cfg = { ...DEM_DEFAULTS, ...cfg };
    const c = this.cfg, rng = new Rng(c.seed), W = c.width_mm / 1000, H = c.bed_depth_mm / 1000;
    const fr = components.map(k => k.fraction), fs = fr.reduce((a, b) => a + b, 0);
    let d = [], comp = [];
    if (!placement) {
      const area = c.packing_2d * W * H;
      components.forEach((k, j) => {
        const [lo, hi] = Array.isArray(k.size_mm) ? k.size_mm : [k.size_mm, k.size_mm];
        const dmean2 = (lo * lo + lo * hi + hi * hi) / 3 / 1e6, n = Math.round(fr[j] / fs * area / (Math.PI * dmean2 / 4));
        for (let i = 0; i < n; i++) { d.push(rng.uniform(lo, hi) / 1000); comp.push(j); }
      });
    } else { d = placement.d_mm.map(v => v / 1000); comp = placement.comp.slice(); }
    const N = d.length; if (!N) throw new Error("no particles: increase the bed size or the component fractions");
    this.N = N; this.comp = Int32Array.from(comp); this.d = Float64Array.from(d);
    const r = d.map(v => v / 2), rho = comp.map(j => components[j].density * 1000);
    const V = d.map(v => Math.PI * v ** 3 / 6), m = V.map((v, i) => v * rho[i]);
    this.m = m; this.V = V; this.r = r;
    const B = this.buf = new Buffers(kernel);
    for (const nm of ["x", "y", "vx", "vy", "om", "r", "m", "V", "magf", "cdf"]) B.alloc(nm, N);
    B.alloc("alive", N, "i32").alloc("t", 1).alloc("fp", 20).alloc("ip", 6, "i32").alloc("diag", 8);
    B.set("r", r).set("m", m).set("V", V).set("magf", comp.map(j => components[j].magnetic || 0)).set("cdf", comp.map(j => components[j].drag_factor || 1));
    B.set("alive", new Array(N).fill(1));
    const dmax = Math.max(...d);
    let x = new Array(N).fill(0), y = new Array(N).fill(0);
    if (!placement) {
      const order = rng.permutation(N); let cur = 0, base = 0, rowH = 0, row = [];
      for (const i of order) { const di = d[i] * 1.03;
        if (cur + di > W && row.length) { for (const j of row) y[j] = base + rowH / 2; base += rowH * 1.02; cur = 0; rowH = 0; row = []; }
        x[i] = cur + di / 2; cur += di; rowH = Math.max(rowH, di); row.push(i); }
      for (const j of row) y[j] = base + rowH / 2; y = y.map(v => v + 0.02 * dmax);
    } else { x = placement.x_mm.map(v => v / 1000); y = placement.y_mm.map(v => v / 1000); }
    B.set("x", x.map(v => ((v % W) + W) % W)).set("y", y);
    const e = c.restitution, ln = Math.log(e); this.beta_n = -ln / Math.sqrt(Math.PI ** 2 + ln ** 2);
    const med = a => { const s = Array.from(a).sort((p, q) => p - q), k = s.length; return k % 2 ? s[(k - 1) / 2] : 0.5 * (s[k / 2 - 1] + s[k / 2]); };
    const dref = med(d), mref = med(m), me = mref / 2, tc = c.contact_time_ms / 1000;
    this.kn = me * (Math.PI ** 2 + ln ** 2) / tc ** 2; this.Rref = dref / 4;
    let imin = 0; d.forEach((v, i) => { if (v < d[imin]) imin = i; });
    const Rs = r[imin] / 2, ks = this.kn * Rs / this.Rref, ms = m[imin] / 2;
    this.dt = Math.PI * Math.sqrt(ms / ks) / c.steps_per_contact;
    this.nyb = Math.ceil(3 * H / dmax) + 2; this.dyb = dmax;
    B.alloc("eps", this.nyb).alloc("uf", this.nyb).alloc("slab_f", this.nyb).alloc("slab_v", this.nyb);
    this.wave = new Waveform(c.waveform || {}); this.still = new Waveform({ kind: "sine", stroke_mm: 0, period_s: this.wave.period_s });
    this.U_bias = c.hutch_flow_ml_min / 6e7 / c.jig_area_m2; this.fieldShift = fieldShift; this.restDepth = H; this.passed = 0;
    const nw = this.wave.U.length; B.alloc("Uw", nw).alloc("Aw", nw).alloc("U0", nw).alloc("A0", nw).alloc("mag", 601);
    B.set("Uw", this.wave.U).set("Aw", this.wave.dU);
    const hasMag = fieldShift && comp.some(j => components[j].magnetic);
    this.nmag = hasMag ? 601 : 0;
    if (hasMag) B.set("mag", Array.from({ length: 601 }, (_, i) => fieldShift(i * 3 / 600) * 1000));
    this.dtUse = this.dt;
  }
  get t() { return this.buf.view("t")[0]; }
  set t(v) { this.buf.view("t")[0] = v; }
  _params(still) {
    const c = this.cfg, B = this.buf;
    B.set("fp", [c.width_mm / 1000, this.nyb * this.dyb, c.g, c.rho_w, c.mu, this.kn, this.Rref, this.beta_n, c.friction, c.wall_friction,
      c.added_mass, c.aperture_mm / 1000, c.eps_min, this.dyb, this.wave.period_s, still ? 0 : this.U_bias, 0, this.restDepth * 3 / 600,
      c.drag_mult, this.dtUse]);
    B.set("ip", [c.periodic ? 1 : 0, this.nyb, this.wave.U.length, this.nmag, c.fluid_every, c.suspension_buoyancy ? 1 : 0]);
  }
  advance(nsteps, still = false) {
    const B = this.buf, p = B.ptr; this._params(still);
    const U = still ? "U0" : "Uw", A = still ? "A0" : "Aw";
    this.passed += this.k.exports.dem_run_w(this.N, p.x, p.y, p.vx, p.vy, p.om, p.r, p.m, p.V, p.magf, p.cdf, p.alive, p.t, nsteps,
      p.fp, p.ip, p[U], p[A], p.mag, p.eps, p.uf, p.diag, p.slab_f, p.slab_v);
  }
  settle(seconds = 1.5) {
    const t0 = this.t; this.dtUse = this.dt; this.advance(Math.round(seconds / this.dt), true); this.t = t0;
    for (const nm of ["vx", "vy", "om"]) this.buf.view(nm).fill(0);
    const y = this.buf.view("y"), al = this.buf.view("alive"), top = [];
    for (let i = 0; i < this.N; i++) if (al[i]) top.push(y[i] + this.r[i]);
    top.sort((a, b) => a - b); const k = Math.max(1, Math.floor(0.05 * top.length));
    this.restDepth = top.slice(-k).reduce((a, b) => a + b, 0) / k; return this.restDepth;
  }
  /* run whole cycles; frames kept for recordCycles; onCycle(k, n, rec) after each cycle (return false to stop) */
  newRecording() {
    return new Recording(this.components, this.comp, Array.from(this.d, v => v * 1000), this.cfg.width_mm, this.restDepth * 1000,
      { ...this.cfg, waveform: this.wave.toDict() });
  }
  prepareCycles(framesPerCycle = 25) {
    const T = this.wave.period_s; this.stepsFrame = Math.max(1, Math.round(T / framesPerCycle / this.dt));
    this.framesPerCycle = framesPerCycle; this.dtUse = T / (this.stepsFrame * framesPerCycle);
  }
  frame(rec) {
    const t = this.t; rec.t.push(t); rec.x.push(Float32Array.from(this.buf.view("x"), v => v * 1000)); rec.y.push(Float32Array.from(this.buf.view("y"), v => v * 1000));
    rec.alive.push(Uint8Array.from(this.buf.view("alive"))); rec.U.push(this.wave.velocityAt(t)); rec.water.push(this.wave.displacementAt(t) * 1000);
  }
  strobe(rec) {
    rec.strobeT.push(this.t); rec.strobeX.push(Float32Array.from(this.buf.view("x"), v => v * 1000)); rec.strobeY.push(Float32Array.from(this.buf.view("y"), v => v * 1000));
    rec.strobeAlive.push(Uint8Array.from(this.buf.view("alive")));
  }
  snapshot() {   // positions in mm for live drawing
    return { t: this.t, x: Float32Array.from(this.buf.view("x"), v => v * 1000), y: Float32Array.from(this.buf.view("y"), v => v * 1000),
             alive: Uint8Array.from(this.buf.view("alive")), U: this.wave.velocityAt(this.t), water: this.wave.displacementAt(this.t) * 1000,
             diag: this.buf.get("diag") };
  }
  run(cycles, { framesPerCycle = 25, recordCycles = null, onCycle = null } = {}) {
    const n = Math.ceil(cycles); if (!recordCycles) recordCycles = [...new Set([0, 1, 2, n - 2, n - 1].filter(k => k >= 0 && k < n))];
    const rc = new Set(recordCycles); this.prepareCycles(framesPerCycle); const rec = this.newRecording(); this.strobe(rec);
    for (let k = 0; k < n; k++) {
      if (rc.has(k)) for (let f = 0; f < framesPerCycle; f++) { this.frame(rec); this.advance(this.stepsFrame); }
      else this.advance(this.stepsFrame * framesPerCycle);
      this.strobe(rec); rec.diag.push(this.buf.get("diag"));
      if (onCycle && onCycle(k + 1, n, rec) === false) break;
    }
    if (rc.has(n - 1)) this.frame(rec);
    return rec;
  }
  summary() {
    const per = {}; this.components.forEach((k, j) => { per[k.name] = 0; }); this.comp.forEach(j => { per[this.components[j].name]++; });
    return { particles: this.N, per_component: per, dt_ms: this.dt * 1000, stiffness_N_per_m: this.kn, rest_depth_mm: this.restDepth * 1000,
             peak_water_velocity_m_s: this.wave.peakVelocity, hutch_velocity_mm_s: this.U_bias * 1000 };
  }
}

export class Recording {
  constructor(components, comp, d_mm, width_mm, rest_depth_mm, config) {
    Object.assign(this, { components, comp, d_mm, width_mm, rest_depth_mm, config });
    this.names = components.map(c => c.name); this.density = components.map(c => c.density); this.feed = components.map(c => c.feed !== false);
    this.colours = components.map((c, j) => c.colour || DEFAULT_COLOURS[j % DEFAULT_COLOURS.length]);
    this.vol = d_mm.map(d => Math.PI * d ** 3 / 6);
    for (const k of ["t", "x", "y", "alive", "U", "water", "strobeT", "strobeX", "strobeY", "strobeAlive", "diag"]) this[k] = [];
  }
  bedTop(y, alive) { const top = []; for (let i = 0; i < y.length; i++) if (alive[i]) top.push(y[i] + this.d_mm[i] / 2); top.sort((a, b) => a - b);
    const k = Math.max(1, Math.floor(0.05 * top.length)); return top.slice(-k).reduce((a, b) => a + b, 0) / k; }
  layers(k = -1, nL = 5) {
    const kk = k < 0 ? this.strobeY.length + k : k, y = this.strobeY[kk], al = this.strobeAlive[kk], H = this.bedTop(y, al);
    const out = this.names.map(() => new Array(nL).fill(0));
    for (let i = 0; i < y.length; i++) if (al[i]) out[this.comp[i]][Math.max(0, Math.min(nL - 1, Math.floor(y[i] / H * nL)))] += this.vol[i];
    return out;
  }
  meanHeights() {
    return this.strobeY.map((y, k) => { const al = this.strobeAlive[k], H = this.bedTop(y, al), s = this.names.map(() => 0), w = this.names.map(() => 0);
      for (let i = 0; i < y.length; i++) if (al[i]) { s[this.comp[i]] += y[i] * this.vol[i]; w[this.comp[i]] += this.vol[i]; }
      return s.map((v, j) => w[j] > 0 ? v / w[j] / H : NaN); });
  }
  misplacedAt(y, al, target, hc = null) {
    const H = this.bedTop(y, al), items = [];
    for (let i = 0; i < y.length; i++) if (al[i] && this.feed[this.comp[i]]) items.push([y[i] / H, this.vol[i], this.density[this.comp[i]] < target]);
    items.sort((a, b) => a[0] - b[0]); const tot = items.reduce((a, b) => a + b[1], 0); let heavy = items.reduce((a, b) => a + (b[2] ? 0 : b[1]), 0), light = 0;
    let best = (light + heavy) / tot, atGate = null;
    for (let i = 0; i < items.length; i++) {
      if (hc != null && atGate == null && items[i][0] >= hc) atGate = (light + heavy) / tot;
      if (items[i][2]) light += items[i][1]; else heavy -= items[i][1]; best = Math.min(best, (light + heavy) / tot);
    }
    if (hc != null) return atGate ?? (light + heavy) / tot; return best;
  }
  misplaced(target, hc = null) { return this.strobeY.map((y, k) => this.misplacedAt(y, this.strobeAlive[k], target, hc)); }
  toViewer(target = 1.6, maxStrobes = 400) {
    const q = a => Array.from(a, v => Math.round(v * 10)), K = this.strobeY.length;
    const idx = [...new Set(Array.from({ length: Math.min(K, maxStrobes) }, (_, i) => Math.round(i * (K - 1) / Math.max(1, Math.min(K, maxStrobes) - 1))))];
    const dead = al => { const o = []; al.forEach((v, i) => { if (!v) o.push(i); }); return o; };
    const mh = this.meanHeights(), M = this.misplaced(target);
    return { format: "jiglab-recording-1", width_mm: this.width_mm, rest_depth_mm: this.rest_depth_mm, target_cut: target,
      components: this.names.map((n, j) => ({ name: n, density: this.density[j], feed: this.feed[j], colour: this.colours[j] })),
      particles: { comp: Array.from(this.comp), d: q(this.d_mm) },
      frames: this.t.map((t, i) => ({ t: +t.toFixed(4), x: q(this.x[i]), y: q(this.y[i]), dead: dead(this.alive[i]), U: +this.U[i].toFixed(4), w: +this.water[i].toFixed(2) })),
      strobes: idx.map(k => ({ k, t: +this.strobeT[k].toFixed(3), x: q(this.strobeX[k]), y: q(this.strobeY[k]), dead: dead(this.strobeAlive[k]) })),
      cycle: { t: this.strobeT.map(t => +t.toFixed(3)), misplaced: M.map(v => +v.toFixed(5)), mean_heights: mh.map(r => r.map(v => +v.toFixed(4))) },
      config: this.config };
  }
}
