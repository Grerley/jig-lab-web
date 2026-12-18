/* Jig Lab Studio: front end for the jig simulation lab. Talks to the local server in jiglab/app/server.py. */
import { request, fileUrl, newWorker } from "./api.js";
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const clone = o => JSON.parse(JSON.stringify(o));
const fmt = (v, d = 3) => v == null || !isFinite(v) ? "–" : (+v).toFixed(d);
const pct = (v, d = 1) => v == null || !isFinite(v) ? "–" : (100 * v).toFixed(d) + "%";

const api = { get: p => request("GET", p), post: (p, b) => request("POST", p, b || {}), del: p => request("DELETE", p) };
function toast(msg, ms = 2600) { const t = $("#toast"); t.textContent = msg; t.style.display = "block"; clearTimeout(t._h); t._h = setTimeout(() => t.style.display = "none", ms); }
function debounce(fn, ms) { let h; return (...a) => { clearTimeout(h); h = setTimeout(() => fn(...a), ms); }; }
function getPath(o, p) { return p.split(".").reduce((a, k) => a == null ? undefined : a[Array.isArray(a) ? +k : k], o); }
function setPath(o, p, v) { const ks = p.split("."); let c = o; ks.slice(0, -1).forEach(k => { const kk = Array.isArray(c) ? +k : k; if (c[kk] == null || typeof c[kk] !== "object") c[kk] = {}; c = c[kk]; }); c[Array.isArray(c) ? +ks.at(-1) : ks.at(-1)] = v; }

/* colours: light to dark with density, IFC purple (same palette as the videos) */
const RAMP = ["#f4f1de", "#e9c46a", "#f4a261", "#e76f51", "#c44536", "#7b2d26", "#264653"];
const IFC_COL = "#7b3fa0";
function rampColour(t) { t = Math.max(0, Math.min(1, t)) * (RAMP.length - 1); const i = Math.min(RAMP.length - 2, Math.floor(t)), f = t - i;
  const a = RAMP[i].match(/\w\w/g).map(h => parseInt(h, 16)), b = RAMP[i + 1].match(/\w\w/g).map(h => parseInt(h, 16));
  return "rgb(" + a.map((v, k) => Math.round(v + (b[k] - v) * f)).join(",") + ")"; }
function compColours(comps) {
  const feed = comps.filter(c => c.feed !== false && c.name !== "IFC"); const ds = feed.map(c => c.density); const lo = Math.min(...ds), hi = Math.max(...ds);
  return comps.map(c => (c.feed === false || c.name === "IFC") ? IFC_COL : rampColour((c.density - lo) / Math.max(hi - lo, 1e-9)));
}
const LINE_COLS = ["#b23a48", "#2e6f9e", "#2f7d4f", "#b7791f", "#7b3fa0", "#555", "#d1495b", "#00798c", "#8d6a9f", "#6a994e"];

const S = { info: null, tests: [], scenarios: [], jobs: [], runs: [], page: "explore" };

/* ============================================================== navigation */
function show(page, arg) {
  S.page = page; $$("#nav a").forEach(a => a.classList.toggle("on", a.dataset.page === page));
  $$(".page").forEach(p => p.classList.toggle("on", p.id === "page-" + page));
  const h = "#" + page + (arg ? "/" + encodeURIComponent(arg) : ""); if (location.hash !== h) history.replaceState(null, "", h);
  if (page === "explore") Explore.redraw();
  if (page === "runs") { Runs.refresh(); if (arg) Runs.open(arg); }
  if (page === "data") Data.render();
  if (page === "magnets") Magnets.update();
  if (page === "build") Build.sync();
  if (page === "live") Live.show();
}
$$("#nav a").forEach(a => a.onclick = () => show(a.dataset.page));
addEventListener("hashchange", () => { const [pg, arg] = location.hash.slice(1).split("/"); if (pg && $("#page-" + pg) && (pg !== S.page || (arg && arg !== Runs.current))) show(pg, arg ? decodeURIComponent(arg) : undefined); });
addEventListener("resize", debounce(() => { if (S.page === "live") Live.resize(); if (S.page === "explore") Explore.redraw(); if (S.page === "magnets") Magnets.draw(); if (S.page === "runs") Runs.redrawCharts(); }, 150));

/* ============================================================== small UI helpers */
function slider(parent, { label, min, max, step, value, fmt: f = v => v, log = false, onInput, note }) {
  const el = document.createElement("div"); el.className = "slider";
  const toPos = v => log ? Math.log(v) : v, fromPos = p => log ? Math.exp(p) : p;
  el.innerHTML = `<div class="lab"><span>${label}</span><b></b></div><input type="range">` + (note ? `<div class="muted" style="font-size:11px">${note}</div>` : "");
  const inp = $("input", el), out = $("b", el);
  inp.min = toPos(min); inp.max = toPos(max); inp.step = log ? (toPos(max) - toPos(min)) / 400 : step;
  const set = v => { inp.value = toPos(v); out.textContent = f(v); };
  set(value); inp.oninput = () => { const v = fromPos(+inp.value); const vv = log ? v : +(+v).toFixed(6); out.textContent = f(vv); onInput(vv); };
  parent.appendChild(el); return { el, set, get: () => fromPos(+inp.value) };
}
function seg(el, options, value, onChange) {
  el.innerHTML = options.map(([v, l]) => `<button data-v="${v}" class="${v === value ? "on" : ""}">${l}</button>`).join("");
  $$("button", el).forEach(b => b.onclick = () => { $$("button", el).forEach(x => x.classList.toggle("on", x === b)); onChange(b.dataset.v); });
}
function metric(label, value, cls = "", sub = "") { return `<div class="metric ${cls}"><b>${value}${sub}</b><span>${label}</span></div>`; }

/* ============================================================== EXPLORE */
const Explore = {
  st: { feed: { preset: "coal_test", test: "A4B4-a" }, alpha: null, lawOn: false, c1: 0, c2: 0,
        ifc: { phi: 0.2, density: 1.6, sd: 0 }, field: { kind: "none", shift: 0, slope: 0, h0: 0.3, chi_a: 0.12, B0_mT: 20, decay_mm: 60, gap_mm: 20 },
        target: 1.6, gateMode: "best", gate: 0.35, kin: false },
  last: null, pins: [], ctl: {},
  payload() {
    const s = this.st, bed = this.bedMm();
    const p = { feed: clone(s.feed), ifc: { phi: s.ifc.phi, density: s.ifc.density, sd: s.ifc.sd }, target_cut: s.target,
                gate: s.gateMode === "manual" ? s.gate : s.gateMode, field: { kind: "none" }, stratification: {} };
    const f = s.field;
    if (f.kind === "uniform") p.field = { kind: "uniform", shift: f.shift };
    if (f.kind === "linear") p.field = { kind: "linear", shift: f.shift, slope: f.slope, h0: f.h0 };
    if (f.kind.startsWith("magnet")) p.field = { kind: f.kind, chi_a: f.chi_a, B0_mT: f.B0_mT, decay_mm: f.decay_mm, gap_mm: f.gap_mm, bed_mm: bed };
    const a = s.alpha ?? (this.last && this.last.alpha) ?? null;
    if (s.lawOn) p.stratification.law = [Math.log(a || 96), s.c1, s.c2];
    else if (s.alpha != null) p.stratification.alpha = s.alpha;
    return p;
  },
  bedMm() { const t = S.tests.find(t => t.id === this.st.feed.test); return t ? t.bed_mm : 130; },
  build() {
    const c = $("#exControls"); c.innerHTML = ""; const s = this.st;
    const g = (title, extra = "") => { const d = document.createElement("div"); d.className = "ctl-group"; d.innerHTML = `<h4>${title}${extra}</h4>`; c.appendChild(d); return d; };
    // feed
    const gf = g("Feed");
    gf.insertAdjacentHTML("beforeend", `<div class="row"><label class="grow">Source<select id="exPreset">
      <option value="coal_test">Coal test (Paper 1)</option><option value="coal_typical">Mean of the 16 coal tests</option>
      <option value="tracer_test">Tracer test (Paper 2)</option><option value="custom">Custom feed from Build</option></select></label></div>
      <label id="exTestWrap" style="margin-top:6px">Test<select id="exTest"></select></label><div id="exFeedTable"></div>`);
    $("#exPreset").value = s.feed.preset;
    const fillTests = () => {
      const kind = s.feed.preset === "tracer_test" ? "tracer" : "coal";
      $("#exTestWrap").style.display = (s.feed.preset === "coal_test" || s.feed.preset === "tracer_test") ? "" : "none";
      $("#exTest").innerHTML = S.tests.filter(t => t.kind === kind && (kind === "coal" || t.main)).map(t => `<option value="${esc(t.id)}">${esc(t.id)}${t.alpha ? "  (α " + t.alpha.toFixed(0) + ")" : ""}</option>`).join("");
      if (s.feed.test && S.tests.some(t => t.id === s.feed.test && t.kind === kind)) $("#exTest").value = s.feed.test; else s.feed.test = $("#exTest").value;
    };
    $("#exPreset").onchange = e => { const v = e.target.value;
      if (v === "custom") { const bf = Build.sc && Build.sc.feed; if (!bf || bf.preset !== "custom") { toast("Define a custom feed on the Build page first"); e.target.value = s.feed.preset; return; } s.feed = clone(bf); }
      else s.feed = { preset: v, test: s.feed.test };
      s.alpha = null; s.lawOn = false; fillTests(); this.build(); this.update(); };
    $("#exTest").onchange = e => { s.feed.test = e.target.value; s.alpha = null; this.update(); };
    fillTests();
    // stratification
    const gs = g("Stratification", `<button class="small" id="exAlphaReset" title="use the value fitted to this feed">feed value</button>`);
    this.ctl.alpha = slider(gs, { label: "King index α (cm³/g)", min: 8, max: 400, value: s.alpha || 96, log: true, fmt: v => v.toFixed(0),
      onInput: v => { s.alpha = v; this.update(); }, note: "Well-stratified coal tests: 77 to 112. Poorly stratified: 23 to 54." });
    $("#exAlphaReset").onclick = () => { s.alpha = null; this.update(); };
    gs.insertAdjacentHTML("beforeend", `<label class="check"><input type="checkbox" id="exLaw"> height law (Paper 2): ln α varies with height</label><div id="exLawCtl"></div>`);
    $("#exLaw").checked = s.lawOn; $("#exLaw").onchange = e => { s.lawOn = e.target.checked; this.build(); this.update(); };
    if (s.lawOn) { const lc = $("#exLawCtl");
      slider(lc, { label: "slope c₁", min: -6, max: 6, step: 0.1, value: s.c1, fmt: v => v.toFixed(1), onInput: v => { s.c1 = v; this.update(); } });
      slider(lc, { label: "curvature c₂", min: -15, max: 15, step: 0.25, value: s.c2, fmt: v => v.toFixed(2), onInput: v => { s.c2 = v; this.update(); } }); }
    // IFC
    const gi = g("Intermediate foreign component");
    slider(gi, { label: "volume fraction φ", min: 0, max: 0.6, step: 0.01, value: s.ifc.phi, fmt: v => v.toFixed(2), onInput: v => { s.ifc.phi = v; this.update(); } });
    slider(gi, { label: "density (g/cm³)", min: 1.3, max: 2.0, step: 0.005, value: s.ifc.density, fmt: v => v.toFixed(3), onInput: v => { s.ifc.density = v; this.update(); } });
    slider(gi, { label: "density spread (s.d.)", min: 0, max: 0.08, step: 0.005, value: s.ifc.sd, fmt: v => v.toFixed(3), onInput: v => { s.ifc.sd = v; this.update(); } });
    // field
    const gm = g("Magnetic field on the IFC");
    gm.insertAdjacentHTML("beforeend", `<label>Field<select id="exField"><option value="none">none</option><option value="uniform">uniform (isodynamic)</option>
      <option value="linear">varies linearly with height</option><option value="magnet_below">magnet below the screen</option><option value="magnet_above">magnet above the bed</option></select></label><div id="exFieldCtl"></div>`);
    $("#exField").value = s.field.kind; $("#exField").onchange = e => { s.field.kind = e.target.value; this.build(); this.update(); };
    const fc = $("#exFieldCtl"), f = s.field;
    if (f.kind === "uniform" || f.kind === "linear") slider(fc, { label: "effective density shift (g/cm³)", min: -0.15, max: 0.15, step: 0.005, value: f.shift, fmt: v => (v >= 0 ? "+" : "") + v.toFixed(3), onInput: v => { f.shift = v; this.update(); } });
    if (f.kind === "linear") { slider(fc, { label: "slope with height", min: -0.6, max: 0.6, step: 0.02, value: f.slope, fmt: v => v.toFixed(2), onInput: v => { f.slope = v; this.update(); } });
      slider(fc, { label: "reference height h₀", min: 0, max: 1, step: 0.01, value: f.h0, fmt: v => v.toFixed(2), onInput: v => { f.h0 = v; this.update(); } }); }
    if (f.kind.startsWith("magnet")) {
      slider(fc, { label: "field at the pole face (mT)", min: 0, max: 80, step: 1, value: f.B0_mT, fmt: v => v.toFixed(0), onInput: v => { f.B0_mT = v; this.update(); } });
      slider(fc, { label: "decay length (mm)", min: 10, max: 200, step: 5, value: f.decay_mm, fmt: v => v.toFixed(0), onInput: v => { f.decay_mm = v; this.update(); } });
      slider(fc, { label: "gap to the bed (mm)", min: 0, max: 80, step: 1, value: f.gap_mm, fmt: v => v.toFixed(0), onInput: v => { f.gap_mm = v; this.update(); } });
      slider(fc, { label: "IFC susceptibility χₐ", min: 0.02, max: 0.6, step: 0.01, value: f.chi_a, fmt: v => v.toFixed(2), onInput: v => { f.chi_a = v; this.update(); } }); }
    // separation
    const gc = g("Separation");
    slider(gc, { label: "target cut density (g/cm³)", min: 1.3, max: 2.0, step: 0.005, value: s.target, fmt: v => v.toFixed(3), onInput: v => { s.target = v; this.update(); } });
    gc.insertAdjacentHTML("beforeend", `<div class="seg" id="exGate" style="margin:4px 0 6px"></div><div id="exGateCtl"></div>`);
    seg($("#exGate"), [["best", "best gate"], ["ifc", "at IFC band"], ["manual", "set gate"]], s.gateMode, v => { s.gateMode = v; this.build(); this.update(); });
    if (s.gateMode === "manual") slider($("#exGateCtl"), { label: "gate height (relative)", min: 0.01, max: 0.99, step: 0.005, value: s.gate, fmt: v => v.toFixed(3), onInput: v => { s.gate = v; this.update(); } });
    // actions
    const ga = g("Compare and continue");
    ga.insertAdjacentHTML("beforeend", `<div class="row wrap gap"><button id="exPin">Pin for comparison</button><button id="exUnpin">Clear pins</button>
      <button id="exKin">${s.kin ? "Hide" : "Show"} approach to equilibrium</button><button class="primary" id="exToBuild">Use in Build</button></div>
      <div class="muted" id="exPins" style="margin-top:6px;font-size:12px"></div>`);
    $("#exPin").onclick = () => { if (!this.last) return; this.pins.push({ label: this.describe(), r: this.last }); if (this.pins.length > 3) this.pins.shift(); this.redraw(); };
    $("#exUnpin").onclick = () => { this.pins = []; this.redraw(); };
    $("#exKin").onclick = () => { s.kin = !s.kin; $("#exKin").textContent = (s.kin ? "Hide" : "Show") + " approach to equilibrium"; $("#exKinCard").hidden = !s.kin; if (s.kin) this.kinetics(); };
    $("#exToBuild").onclick = () => { Build.fromExplore(this.payload()); show("build"); };
  },
  describe() { const s = this.st; return `φ ${s.ifc.phi.toFixed(2)}, IFC ${s.ifc.density.toFixed(2)}, α ${(this.last && this.last.alpha || 0).toFixed(0)}` + (s.field.kind !== "none" ? `, field ${s.field.kind}` : ""); },
  update: null,
  async compute() {
    try { const r = await api.post("/api/equilibrium", this.payload()); this.last = r; this.redraw();
      if (this.st.alpha == null && this.ctl.alpha) this.ctl.alpha.set(r.alpha || Math.exp((r.law || [Math.log(96)])[0]));
      if (this.st.kin) this.kinDeb(); }
    catch (e) { toast("Could not compute: " + e.message); }
  },
  redraw() {
    const r = this.last; if (!r || S.page !== "explore") return;
    const cols = compColours(r.components), labels = r.components.map(c => c.name === "IFC" ? `IFC (${c.density.toFixed(2)})` : `${c.name} (${c.density.toFixed(2)})`);
    const base = this.pins[0] && this.pins[0].r;
    const d = (v, b, pctMode) => b == null ? "" : `<span class="delta muted">${(v - b) >= 0 ? "+" : ""}${pctMode ? (100 * (v - b)).toFixed(1) + " pt" : (v - b).toFixed(3)}</span>`;
    $("#exMetrics").innerHTML = [
      metric("cut density ρ₅₀ at the gate", fmt(r.cut.rho50), "", d(r.cut.rho50, base && base.cut.rho50)),
      metric("probable error Eₚ", fmt(r.cut.Ep), "accent", d(r.cut.Ep, base && base.cut.Ep)),
      metric("misplaced feed at the gate", pct(r.misplaced_at_gate), "accent", d(r.misplaced_at_gate, base && base.misplaced_at_gate, true)),
      metric("gate height (relative)", fmt(r.gate)),
      metric(`best gate ${fmt(r.best_gate)}: misplaced`, pct(r.best_misplaced)),
      r.ifc_peak != null ? metric("IFC band peak (height)", fmt(r.ifc_peak), "purple") : metric("IFC", "none"),
      metric(r.law ? "mean King index α" : "King index α", (r.law ? Math.exp(r.law[0]) : r.alpha || 0).toFixed(0)),
      metric("Eₚ floor 1/α · dense-medium 2ln3/α", fmt(r.ep_floor) + " · " + fmt(r.ep_dense_limit)),
    ].join("");
    const ifcIdx = r.components.findIndex(c => c.name === "IFC");
    const gateLine = [{ x: r.gate, color: "#111", label: "gate" }];
    Charts.draw($("#cProfile"), { stacks: { x: r.h, ys: r.C, colors: cols, labels }, xlabel: "relative height h (0 = screen)", ylabel: "volume concentration",
      xlim: [0, 1], ylim: [0, 1], vlines: gateLine, legend: false });
    const ser = [{ x: r.h, y: r.mean_density.map((m, i) => m + r.sd_density[i]), color: "#ccc", width: 1 }, { x: r.h, y: r.mean_density.map((m, i) => m - r.sd_density[i]), color: "#ccc", width: 1 },
                 { x: r.h, y: r.mean_density, color: "#26282b", label: "mean density", width: 2.2 }];
    if (r.field_shift && ifcIdx >= 0) ser.push({ x: r.h, y: r.field_shift.map(v => r.components[ifcIdx].density + v), color: IFC_COL, dash: [4, 3], label: "IFC effective density" });
    this.pins.forEach((p, k) => ser.push({ x: p.r.h, y: p.r.mean_density, color: LINE_COLS[k + 1], dash: [6, 4], label: "pin: " + p.label, width: 1.4 }));
    Charts.draw($("#cDensity"), { series: ser, xlabel: "relative height h", ylabel: "density (g/cm³)", xlim: [0, 1], vlines: gateLine, hlines: [{ y: r.target_cut, color: "#b23a48", label: "target cut" }] });
    const ps = [{ x: r.partition.d, y: r.partition.P, color: "#b23a48", label: "now", width: 2.2 }];
    this.pins.forEach((p, k) => ps.push({ x: p.r.partition.d, y: p.r.partition.P, color: LINE_COLS[k + 1], dash: [6, 4], label: "pin: " + p.label, width: 1.4 }));
    Charts.draw($("#cPartition"), { series: ps, xlabel: "particle density (g/cm³)", ylabel: "fraction to sinks", ylim: [0, 1],
      vlines: [{ x: r.cut.rho50, color: "#888", label: "ρ₅₀" }], hlines: [{ y: 0.25, color: "#ddd" }, { y: 0.75, color: "#ddd" }], legendPos: "bottom-right" });
    const ms = [{ x: r.h, y: r.misplaced.map(v => 100 * v), color: "#b23a48", label: "now", width: 2.2 }];
    this.pins.forEach((p, k) => ms.push({ x: p.r.h, y: p.r.misplaced.map(v => 100 * v), color: LINE_COLS[k + 1], dash: [6, 4], label: "pin: " + p.label, width: 1.4 }));
    Charts.draw($("#cMisplaced"), { series: ms, xlabel: "gate height h", ylabel: "misplaced feed (%)", xlim: [0, 1], yzero: true,
      points: [{ x: r.best_gate, y: 100 * r.best_misplaced, color: "#26282b" }], vlines: gateLine });
    // legend under profile chart
    let leg = $("#exLegend"); if (!leg) { leg = document.createElement("div"); leg.id = "exLegend"; leg.className = "muted"; leg.style.cssText = "font-size:12px;margin-top:6px;display:flex;flex-wrap:wrap;gap:4px 12px"; $("#cProfile").closest(".card").appendChild(leg); }
    leg.innerHTML = labels.map((l, j) => `<span><i class="dot" style="background:${cols[j]}"></i>${esc(l)}</span>`).join("");
    $("#exPins").textContent = this.pins.length ? "Pinned: " + this.pins.map(p => p.label).join("; ") + ". Changes in the cards are against the first pin." : "";
    const ft = $("#exFeedTable"); if (ft) ft.innerHTML = `<table class="feed-table"><tr><th>class</th><th>density</th><th>volume</th></tr>` +
      r.components.map((c, j) => `<tr><td><i class="dot" style="background:${cols[j]}"></i>${esc(c.name)}</td><td>${c.density.toFixed(3)}</td><td>${(100 * c.fraction).toFixed(1)}%</td></tr>`).join("") + `</table><div class="muted" style="font-size:11px;margin-top:4px">${esc(r.feed_source)}</div>`;
    if (this.kin) this.drawKin();
  },
  async kinetics() {
    $("#exKinNote").textContent = "computing...";
    try { this.kin = await api.post("/api/kinetics", this.payload()); $("#exKinNote").textContent = `settles (within 5%) by τ ≈ ${this.kin.settling_tau.toFixed(3)}`; this.drawKin(); }
    catch (e) { $("#exKinNote").textContent = e.message; }
  },
  drawKin() {
    const k = this.kin; if (!k || $("#exKinCard").hidden) return;
    Charts.draw($("#cKinM"), { series: [{ x: k.tau, y: k.misplaced.map(v => 100 * v), color: "#b23a48", label: "misplaced at best gate (%)" }], xlog: true, xlabel: "τ = Dt/H²", ylabel: "misplaced (%)", yzero: true,
      vlines: [{ x: k.settling_tau, color: "#888", label: "settled" }] });
    const comps = k.names.map((n, j) => ({ name: n, density: this.last ? (this.last.components[j] || {}).density : j, feed: n !== "IFC" })); const cols = compColours(comps);
    Charts.draw($("#cKinH"), { series: k.mean_heights.map((y, j) => ({ x: k.tau, y, color: cols[j], label: k.names[j] })), xlog: true, xlabel: "τ", ylabel: "mean relative height", ylim: [0, 1] });
  },
  init() { this.update = debounce(() => this.compute(), 60); this.kinDeb = debounce(() => this.kinetics(), 500); this.build(); this.compute(); },
};

/* ============================================================== BUILD */
const LEVEL_HELP = {
  L0: "Level 0, equilibrium: King's model of the stratified bed. Instant; sweep freely.",
  L1: "Level 1, kinetics: how the bed approaches equilibrium (seconds).",
  L2: "Level 2, stochastic particles: thousands of particles following the same physics, with finite-bed fluctuations (seconds).",
  L3: "Level 3, stroke model: every particle in the pulsed water, stroke by stroke. About one second per cycle for 300 to 400 particles; videos and the particle viewer.",
  lab: "Virtual laboratory: replicate batch-jig tests with the noise of real tests, and the Bayesian comparison of two arms (Paper 4).",
  control: "Cut control: fixed gate, gate control, IFC, and IFC with field control under feed drift (Paper 5).",
};
const F = (path, label, type = "num", extra = {}) => ({ path, label, type, ...extra });
const SECTIONS = [
  { title: "General", fields: [F("seed", "random seed", "int"), F("target_cut", "target cut density (g/cm³)", "num", { step: 0.01 }), F("gate", "gate", "gate")] },
  { title: "Feed", custom: "feed" },
  { title: "Stratification", custom: "strat", levels: ["L0", "L1", "L2", "lab", "control"] },
  { title: "Intermediate foreign component", note: "Set the fraction to 0 for no IFC.", fields: [F("ifc.phi", "volume fraction φ", "num", { step: 0.01 }), F("ifc.density", "density (g/cm³)", "num", { step: 0.005 }),
    F("ifc.sd", "density spread (s.d.)", "num", { step: 0.005 }), F("ifc.size_mm", "size (mm), for L3", "range2"), F("ifc.magnetic", "magnetic (feels the field)", "bool"), F("ifc.drag_factor", "drag factor (shape)", "num", { step: 0.05 })] },
  { title: "Magnetic field", custom: "field" },
  { title: "Kinetics", levels: ["L1"], fields: [F("kinetics.times", "output times τ", "list", { cls: "wide" }), F("kinetics.nz", "grid cells", "int"), F("kinetics.probes", "probe densities", "list", { cls: "wide" }), F("kinetics.D_cm2_s", "dispersion D (cm²/s), optional", "optnum")] },
  { title: "Stochastic particles", levels: ["L2"], fields: [F("particles.n", "particles", "int"), F("particles.times", "output times τ", "list", { cls: "wide" }), F("particles.nbin", "mean-field bins", "int"), F("particles.dt", "time step", "num", { step: 1e-6 })] },
  { title: "Stroke model", levels: ["L3"], custom: "dem" },
  { title: "Virtual laboratory", levels: ["lab"], custom: "lab" },
  { title: "Cut control", levels: ["control"], custom: "control" },
  { title: "Sweep", custom: "sweep" },
  { title: "Output", fields: [F("output.video", "render MP4 video (L3)", "bool"), F("output.figures", "write figures", "bool")] },
];
const SWEEP_KEYS = ["ifc.phi", "ifc.density", "ifc.sd", "ifc.size_mm", "target_cut", "seed", "stratification.alpha", "field.shift", "field.slope", "field.B0_mT",
  "feed.heavy_multiplier", "feed.test", "dem.waveform.stroke_mm", "dem.waveform.kind", "dem.width_mm", "dem.friction", "dem.restitution", "dem.drag_mult",
  "dem.contact_time_ms", "dem.suspension_buoyancy", "dem.cycles", "lab.replicates", "particles.n"];

const Build = {
  sc: null,
  init() {
    this.sc = clone(S.info.defaults); this.sc.name = "my_scenario"; this.sc.feed = { preset: "coal_test", test: "A4B4-a" };
    $("#bLibrary").innerHTML = `<option value="">a blank scenario</option>` + S.scenarios.map(s => `<option value="${esc(s.name)}">${esc(s.name)} (${s.level})</option>`).join("");
    $("#bLibrary").onchange = async e => { if (!e.target.value) { this.sc = clone(S.info.defaults); this.sc.name = "my_scenario"; this.render(); return; }
      const r = await api.get("/api/scenarios/" + e.target.value); this.sc = r.scenario; this.render(); toast("Loaded " + e.target.value); };
    $("#bName").oninput = e => { this.sc.name = e.target.value; this.sync(); };
    $("#bDesc").oninput = e => { this.sc.description = e.target.value; this.sync(); };
    $("#bRun").onclick = () => this.run(); $("#bSave").onclick = () => this.save(); $("#bDownload").onclick = () => this.download();
    $("#bApplyYaml").onclick = () => this.applyYaml(); $("#bToExplore").onclick = () => this.toExplore();
    $("#bToLive").onclick = () => { Live.fromScenario(this.sc); show("live"); };
    this.render();
  },
  render() {
    const sc = this.sc; $("#bName").value = sc.name || ""; $("#bDesc").value = (sc.description || "").trim();
    seg($("#bLevel"), [["L0", "L0 equilibrium"], ["L1", "L1 kinetics"], ["L2", "L2 particles"], ["L3", "L3 stroke model"], ["lab", "virtual lab"], ["control", "control"]], sc.level,
      v => { sc.level = v; this.render(); });
    $("#bLevelHelp").textContent = LEVEL_HELP[sc.level] || "";
    const host = $("#bSections"); host.innerHTML = "";
    SECTIONS.forEach(sec => {
      if (sec.levels && !sec.levels.includes(sc.level)) return;
      const card = document.createElement("div"); card.className = "card"; card.innerHTML = `<h3>${sec.title}</h3>` + (sec.note ? `<div class="section-note">${sec.note}</div>` : "");
      const body = document.createElement("div"); card.appendChild(body); host.appendChild(card);
      if (sec.fields) this.fields(body, sec.fields);
      if (sec.custom) this["c_" + sec.custom](body);
    });
    this.sync();
  },
  fields(host, list) {
    const wrap = document.createElement("div"); wrap.className = "fields"; host.appendChild(wrap);
    list.forEach(f => {
      const v = getPath(this.sc, f.path); const lab = document.createElement("label"); if (f.cls) lab.className = f.cls;
      if (f.type === "bool") { lab.className = "check"; lab.innerHTML = `<input type="checkbox"> ${esc(f.label)}`; const i = $("input", lab); i.checked = !!v; i.onchange = () => { setPath(this.sc, f.path, i.checked); this.sync(); }; wrap.appendChild(lab); return; }
      lab.innerHTML = esc(f.label);
      let inp;
      if (f.type === "select") { inp = document.createElement("select"); inp.innerHTML = f.options.map(o => `<option value="${o[0]}">${o[1]}</option>`).join(""); inp.value = v ?? f.options[0][0]; }
      else if (f.type === "gate") { inp = document.createElement("input"); inp.setAttribute("list", "gateOpts"); inp.value = v ?? "best"; if (!$("#gateOpts")) document.body.insertAdjacentHTML("beforeend", `<datalist id="gateOpts"><option value="best"><option value="ifc"><option value="0.35"></datalist>`); }
      else { inp = document.createElement("input"); if (f.type === "num" || f.type === "int" || f.type === "optnum") { inp.type = "number"; inp.step = f.step || (f.type === "int" ? 1 : "any"); }
        inp.value = v == null ? "" : Array.isArray(v) ? v.join(", ") : v; }
      inp.oninput = inp.onchange = () => { setPath(this.sc, f.path, this.parse(f, inp.value)); this.sync(); };
      lab.appendChild(inp); wrap.appendChild(lab);
    });
    return wrap;
  },
  parse(f, s) {
    s = String(s).trim();
    if (f.type === "num") return s === "" ? getPath(S.info.defaults, f.path) : +s;          // empty: back to the default
    if (f.type === "int") return s === "" ? getPath(S.info.defaults, f.path) : Math.round(+s);
    if (f.type === "optnum") return s === "" ? null : +s;
    if (f.type === "list") return s === "" ? [] : s.split(/[,\s]+/).filter(Boolean).map(Number);
    if (f.type === "range2") { if (s === "") return null; const p = s.split(/[,\s]+/).filter(Boolean).map(Number); return p.length === 1 ? [p[0], p[0]] : p.slice(0, 2); }
    if (f.type === "gate") return s === "best" || s === "ifc" || s === "" ? (s || "best") : +s;
    return s;
  },
  c_feed(host) {
    const fd = this.sc.feed; const kind = fd.preset === "tracer_test" ? "tracer" : "coal";
    host.innerHTML = `<div class="fields"><label>Source<select id="bfPreset"><option value="coal_test">coal test (Paper 1)</option><option value="coal_typical">mean of the 16 coal tests</option>
      <option value="tracer_test">tracer test (Paper 2)</option><option value="custom">custom components</option></select></label>
      <label id="bfTestWrap" class="wide">Test<select id="bfTest"></select></label></div><div id="bfMore"></div>`;
    $("#bfPreset").value = fd.preset || "custom";
    $("#bfTestWrap").style.display = (fd.preset === "coal_test" || fd.preset === "tracer_test") ? "" : "none";
    $("#bfTest").innerHTML = S.tests.filter(t => t.kind === kind && (kind === "coal" || t.main)).map(t => `<option>${esc(t.id)}</option>`).join("");
    const needsTest = fd.preset === "coal_test" || fd.preset === "tracer_test";
    if (!needsTest) delete fd.test; else if (fd.test) $("#bfTest").value = fd.test; else fd.test = $("#bfTest").value;
    $("#bfPreset").onchange = e => { const v = e.target.value;
      if (v === "custom") this.sc.feed = { preset: "custom", alpha: 96, bed_depth_mm: 120, components: [
        { name: "clean coal", density: 1.30, fraction: 0.45, size_mm: [8, 10] }, { name: "middlings", density: 1.55, fraction: 0.25, size_mm: [8, 10] },
        { name: "discard", density: 1.95, fraction: 0.30, size_mm: [8, 10] }] };
      else this.sc.feed = { preset: v, test: v === "coal_typical" ? undefined : (v === "tracer_test" ? S.tests.find(t => t.kind === "tracer" && t.main).id : "A4B4-a") };
      this.render(); };
    $("#bfTest").onchange = e => { fd.test = e.target.value; this.sync(); };
    const more = $("#bfMore");
    const common = [F("feed.size_mm", "particle size range (mm), for L3", "range2"), F("feed.heavy_multiplier", "multiply classes above the cut (feed drift)", "optnum", { step: 0.05 }),
                    F("feed.drag_factor", "drag factor (shape), for L3", "optnum", { step: 0.05 })];
    if (fd.preset === "custom") {
      this.fields(more, [F("feed.alpha", "King index α for this feed", "num"), F("feed.bed_depth_mm", "bed depth (mm)", "num"), ...common.slice(1)]);
      const t = document.createElement("table"); t.className = "edit"; more.appendChild(t);
      const draw = () => {
        t.innerHTML = `<tr><th>name</th><th>density</th><th>volume fraction</th><th>size from (mm)</th><th>to (mm)</th><th>drag factor</th><th></th></tr>` +
          fd.components.map((c, i) => { const sz = Array.isArray(c.size_mm) ? c.size_mm : [c.size_mm ?? 10, c.size_mm ?? 10];
            return `<tr data-i="${i}"><td><input data-k="name" value="${esc(c.name)}"></td><td><input data-k="density" type="number" step="0.01" value="${c.density}"></td>
            <td><input data-k="fraction" type="number" step="0.01" value="${c.fraction}"></td><td><input data-k="s0" type="number" step="0.1" value="${sz[0]}"></td>
            <td><input data-k="s1" type="number" step="0.1" value="${sz[1]}"></td><td><input data-k="drag_factor" type="number" step="0.05" value="${c.drag_factor ?? 1}"></td>
            <td><button class="small danger" data-del="${i}">remove</button></td></tr>`; }).join("") +
          `<tr><td colspan="7"><button class="small" id="bfAdd">Add component</button> <span class="muted">Fractions are normalised to one.</span></td></tr>`;
        $$("input", t).forEach(inp => inp.oninput = () => { const c = fd.components[+inp.closest("tr").dataset.i], k = inp.dataset.k;
          if (k === "name") c.name = inp.value; else if (k === "s0" || k === "s1") { const sz = Array.isArray(c.size_mm) ? c.size_mm : [10, 10]; sz[k === "s0" ? 0 : 1] = +inp.value; c.size_mm = sz; } else c[k] = +inp.value; this.sync(); });
        $$("[data-del]", t).forEach(b => b.onclick = () => { fd.components.splice(+b.dataset.del, 1); draw(); this.sync(); });
        $("#bfAdd").onclick = () => { fd.components.push({ name: "new", density: 1.6, fraction: 0.1, size_mm: [8, 10] }); draw(); this.sync(); };
      };
      draw();
    } else this.fields(more, common);
  },
  c_strat(host) {
    const st = this.sc.stratification || (this.sc.stratification = {});
    const mode = st.law ? "law" : st.alpha ? "alpha" : "feed";
    host.innerHTML = `<div class="seg" id="bsMode"></div><div id="bsBody" style="margin-top:8px"></div>`;
    seg($("#bsMode"), [["feed", "use the feed's fitted value"], ["alpha", "set King index α"], ["law", "set height law"]], mode, v => {
      this.sc.stratification = v === "alpha" ? { alpha: 96 } : v === "law" ? { law: [Math.log(96), 0, 0] } : {}; this.render(); });
    const b = $("#bsBody");
    if (mode === "alpha") this.fields(b, [F("stratification.alpha", "King index α (cm³/g)", "num")]);
    if (mode === "law") this.fields(b, [F("stratification.law.0", "c₀ (ln α at mid-height)", "num", { step: 0.05 }), F("stratification.law.1", "c₁ (slope)", "num", { step: 0.1 }), F("stratification.law.2", "c₂ (curvature)", "num", { step: 0.25 })]);
    if (mode === "feed") b.innerHTML = `<div class="muted">The index fitted to the chosen test (Papers 1 and 2), or the custom feed's α. The stroke model does not use it: its stratification comes from the particle mechanics.</div>`;
  },
  c_field(host) {
    const f = this.sc.field || (this.sc.field = { kind: "none" });
    const kinds = [["none", "none"], ["uniform", "uniform (isodynamic)"], ["linear", "linear with height"], ["magnet_below", "magnet below the screen"], ["magnet_above", "magnet above the bed"]];
    const w = this.fields(host, [F("field.kind", "field", "select", { options: kinds })]);
    $("select", w).onchange = e => { this.sc.field = { kind: e.target.value, shift: 0, slope: 0, h0: 0.3, chi_a: 0.12, B0_mT: 20, decay_mm: 60, gap_mm: 20, bed_mm: 120 };
      if (e.target.value === "none") this.sc.field = { kind: "none" }; this.render(); };
    if (f.kind === "uniform") this.fields(host, [F("field.shift", "effective density shift (g/cm³)", "num", { step: 0.005 })]);
    if (f.kind === "linear") this.fields(host, [F("field.shift", "shift at h₀", "num", { step: 0.005 }), F("field.slope", "slope with height", "num", { step: 0.02 }), F("field.h0", "h₀", "num", { step: 0.01 })]);
    if (f.kind && f.kind.startsWith("magnet")) this.fields(host, [F("field.B0_mT", "field at pole face (mT)", "num"), F("field.decay_mm", "decay length (mm)", "num"), F("field.gap_mm", "gap to bed (mm)", "num"),
      F("field.chi_a", "IFC susceptibility χₐ", "num", { step: 0.01 }), F("field.bed_mm", "bed depth (mm)", "num")]);
  },
  c_dem(host) {
    host.insertAdjacentHTML("beforeend", `<div class="section-note">The bed is a vertical slice of the jig. Particles: the feed's size range (Feed section) or the IFC size.</div>`);
    this.fields(host, [F("dem.cycles", "jig cycles", "int"), F("dem.width_mm", "slice width (mm)", "num"), F("dem.bed_depth_mm", "bed depth (mm), blank: feed's", "optnum"),
      F("dem.frames_per_cycle", "frames per recorded cycle", "int"), F("dem.record_cycles", "cycles recorded frame by frame (blank: first 3, last 2)", "list", { cls: "wide" }),
      F("dem.late_cycles", "cycles averaged for the King fit", "int"), F("dem.settle_s", "settling before jigging (s)", "num", { step: 0.1 })]);
    const wh = document.createElement("div"); wh.innerHTML = `<h3 class="mt">Water pulsation</h3>`; host.appendChild(wh);
    const kinds = [["mintek4", "air-pulsed, four phases (Mintek)"], ["sine", "sine"], ["sawtooth", "sawtooth"], ["table", "table"]];
    const w = this.fields(host, [F("dem.waveform.kind", "waveform", "select", { options: kinds }), F("dem.waveform.stroke_mm", "stroke, peak to peak (mm)", "num"),
      F("dem.waveform.period_s", "period (s), sine and sawtooth", "num", { step: 0.05 }), F("dem.waveform.phases_ms", "phases (ms): inlet, expansion, exhaust, delay", "list", { cls: "wide" }),
      F("dem.waveform.rise", "rise fraction (sawtooth)", "num", { step: 0.05 }), F("dem.hutch_flow_ml_min", "hutch water (ml/min)", "num")]);
    host.insertAdjacentHTML("beforeend", `<div class="chart-wrap" style="height:190px;margin-top:8px"><canvas id="bWave"></canvas></div><div class="muted" id="bWaveNote" style="font-size:12px"></div>`);
    const wh2 = document.createElement("div"); wh2.innerHTML = `<h3 class="mt">Particle and fluid physics</h3>`; host.appendChild(wh2);
    this.fields(host, [F("dem.restitution", "restitution", "num", { step: 0.05 }), F("dem.friction", "friction, particles", "num", { step: 0.05 }), F("dem.wall_friction", "friction, walls and screen", "num", { step: 0.05 }),
      F("dem.added_mass", "added-mass coefficient", "num", { step: 0.05 }), F("dem.contact_time_ms", "contact time (ms): stiffness", "num", { step: 0.05 }),
      F("dem.drag_mult", "drag multiplier", "num", { step: 0.05 }), F("dem.aperture_mm", "screen aperture (mm)", "num", { step: 0.1 }), F("dem.eps_min", "minimum voidage", "num", { step: 0.01 }),
      F("dem.periodic", "periodic sides (off: walls)", "bool"), F("dem.suspension_buoyancy", "suspension buoyancy (dense-medium action)", "bool")]);
    $$("input, select", w).forEach(i => i.addEventListener("input", () => this.waveDeb()));
    this.waveDeb = this.waveDeb || debounce(() => this.wave(), 250); this.wave();
  },
  async wave() {
    const c = $("#bWave"); if (!c) return; const w = clone(getPath(this.sc, "dem.waveform") || {});
    try { const r = await api.post("/api/waveform", w);
      Charts.draw(c, { series: [{ x: r.t, y: r.U.map(v => 1000 * v), color: "#2e6f9e", label: "water velocity (mm/s)" }, { x: r.t, y: r.z, color: "#b23a48", label: "water level (mm)" }],
        xlabel: "time in cycle (s)", ylabel: "mm/s and mm", hlines: [{ y: 0, color: "#ccc" }] });
      $("#bWaveNote").textContent = `Period ${r.period_s.toFixed(2)} s, peak water velocity ${(1000 * r.peak_velocity).toFixed(0)} mm/s.`; }
    catch (e) { $("#bWaveNote").textContent = e.message; }
  },
  c_lab(host) {
    this.fields(host, [F("lab.replicates", "tests per arm", "int"), F("lab.n_particles", "particles per test", "int"), F("lab.layers", "layers", "int"),
      F("lab.noise", "noise model", "select", { options: [["coal", "coal (Paper 4)"], ["beads", "tracer beads"], ["none", "sampling only"]] }), F("lab.probes", "probe densities", "list", { cls: "wide" })]);
    host.insertAdjacentHTML("beforeend", `<h3 class="mt">Arms</h3><div class="section-note">Each arm is a set of changes to this scenario, for example <code>ifc.phi=0</code>. With two arms the result includes the Bayesian comparison.</div>`);
    const lab = this.sc.lab; if (!lab.arms) lab.arms = [{ label: "no IFC", ifc: { phi: 0 } }, { label: "IFC 0.2", ifc: { phi: 0.2 } }];
    const flat = (o, pre = "") => Object.entries(o).flatMap(([k, v]) => k === "label" && !pre ? [] : (v && typeof v === "object" && !Array.isArray(v)) ? flat(v, pre + k + ".") : [`${pre}${k}=${JSON.stringify(v)}`]);
    const t = document.createElement("table"); t.className = "edit"; host.appendChild(t);
    const draw = () => { t.innerHTML = `<tr><th style="width:25%">label</th><th>changes (key=value, comma separated)</th><th></th></tr>` + lab.arms.map((a, i) =>
      `<tr data-i="${i}"><td><input data-k="label" value="${esc(a.label)}"></td><td><input data-k="ch" value="${esc(flat(a).join(", "))}"></td><td><button class="small danger" data-del="${i}">remove</button></td></tr>`).join("") +
      `<tr><td colspan="3"><button class="small" id="blAdd">Add arm</button></td></tr>`;
      $$("input", t).forEach(inp => inp.onchange = () => { const i = +inp.closest("tr").dataset.i;
        if (inp.dataset.k === "label") lab.arms[i].label = inp.value;
        else { const a = { label: lab.arms[i].label }; inp.value.split(/,(?![^\[]*\])/).map(x => x.trim()).filter(Boolean).forEach(kv => { const [k, v] = kv.split("="); let val; try { val = JSON.parse(v); } catch { val = v; } setPath(a, k.trim(), val); }); lab.arms[i] = a; }
        this.sync(); });
      $$("[data-del]", t).forEach(b => b.onclick = () => { lab.arms.splice(+b.dataset.del, 1); draw(); this.sync(); });
      $("#blAdd").onclick = () => { lab.arms.push({ label: "arm " + (lab.arms.length + 1), ifc: { phi: 0.1 } }); draw(); this.sync(); }; };
    draw();
  },
  c_control(host) {
    const c = this.sc.control; ["drift_ar", "drift_sd", "meas_sd", "gain_gate", "gain_field"].forEach(k => { if (c[k] == null) c[k] = { drift_ar: 0.9, drift_sd: 0.2, meas_sd: 0.01, gain_gate: 0.6, gain_field: 0.6 }[k]; });
    this.fields(host, [F("control.periods", "control periods", "int"), F("control.drift_ar", "feed drift persistence (AR coefficient)", "num", { step: 0.05 }), F("control.drift_sd", "feed drift size (s.d. of ln)", "num", { step: 0.05 }),
      F("control.meas_sd", "cut measurement noise", "num", { step: 0.005 }), F("control.gain_gate", "gate controller gain", "num", { step: 0.05 }), F("control.gain_field", "field controller gain", "num", { step: 0.05 })]);
    const lab = document.createElement("label"); lab.className = "full"; lab.innerHTML = `Target cut schedule (period:cut, ...)<input>`; host.appendChild(lab);
    const inp = $("input", lab); inp.value = (c.targets || []).map(t => `${t[0]}:${t[1]}`).join(", ");
    inp.oninput = () => { c.targets = inp.value.split(",").map(x => x.trim()).filter(Boolean).map(x => x.split(":").map(Number)); this.sync(); };
  },
  c_sweep(host) {
    host.innerHTML = `<div class="section-note">Every combination of the values is run. Values are comma separated; use [a, b] for a size range.</div><table class="edit" id="bsw"></table>`;
    if (!$("#sweepKeys")) document.body.insertAdjacentHTML("beforeend", `<datalist id="sweepKeys">${SWEEP_KEYS.map(k => `<option value="${k}">`).join("")}</datalist>`);
    const t = $("#bsw"); const rows = Object.entries(this.sc.sweep || {});
    const draw = () => { t.innerHTML = `<tr><th style="width:38%">parameter</th><th>values</th><th></th></tr>` + rows.map(([k, v], i) =>
      `<tr data-i="${i}"><td><input list="sweepKeys" data-k="k" value="${esc(k)}"></td><td><input data-k="v" value="${esc(v.map(x => JSON.stringify(x)).join(", "))}"></td><td><button class="small danger" data-del="${i}">remove</button></td></tr>`).join("") +
      `<tr><td colspan="3"><button class="small" id="bswAdd">Add parameter</button></td></tr>`;
      const commit = () => { const o = {}; rows.forEach(([k, v]) => { if (k && v.length) o[k] = v; }); this.sc.sweep = Object.keys(o).length ? o : null; this.sync(); };
      $$("input", t).forEach(inp => inp.onchange = () => { const i = +inp.closest("tr").dataset.i;
        if (inp.dataset.k === "k") rows[i][0] = inp.value.trim();
        else { let vals; try { vals = JSON.parse("[" + inp.value + "]"); } catch { vals = inp.value.split(",").map(x => x.trim()).filter(Boolean); } rows[i][1] = vals; }
        commit(); });
      $$("[data-del]", t).forEach(b => b.onclick = () => { rows.splice(+b.dataset.del, 1); draw(); commit(); });
      $("#bswAdd").onclick = () => { rows.push(["ifc.phi", [0, 0.1, 0.2]]); draw(); commit(); }; };
    draw();
  },
  sync: null,
  async doSync() {
    try { const r = await api.post("/api/yaml/dump", this.sc); if (document.activeElement !== $("#bYaml")) $("#bYaml").value = r.yaml; $("#bYamlMsg").textContent = ""; } catch (e) { $("#bYamlMsg").textContent = e.message; }
    try { const c = await api.post("/api/check", this.sc);
      let est = ""; if (c.level === "L3") { const cyc = getPath(this.sc, "dem.cycles") || 60; est = ` Roughly ${Math.max(1, Math.round(c.points * cyc * 1.1 / 60))} minute(s) at 300 to 400 particles per run.`; }
      $("#bCheck").innerHTML = `<b>${c.points}</b> run${c.points > 1 ? "s" : ""} at level <b>${esc(c.level)}</b>. Feed: ${esc(c.feed.source)}, ${c.feed.names.length} components` + (c.feed.alpha ? `, α ${c.feed.alpha.toFixed(0)}` : "") + "." + est;
      $("#bRun").disabled = false; }
    catch (e) { $("#bCheck").innerHTML = `<span style="color:var(--accent)">${esc(e.message)}</span>`; $("#bRun").disabled = true; }
  },
  async applyYaml() {
    try { const r = await api.post("/api/yaml/parse", { yaml: $("#bYaml").value }); this.sc = r.scenario; this.render(); toast("Scenario updated from the YAML"); }
    catch (e) { $("#bYamlMsg").textContent = e.message; }
  },
  async run() {
    try { const r = await api.post("/api/runs", { scenario: this.sc, name: this.sc.name }); toast("Started " + r.run); Runs.pending = r.run; show("runs"); Jobs.poll(); }
    catch (e) { toast("Could not start: " + e.message); }
  },
  async save() {
    const name = (this.sc.name || "my_scenario").trim(), b = $("#bSave"), y = (await api.post("/api/yaml/dump", { ...this.sc, name })).yaml;
    const over = b.dataset.confirm === name;
    try { await api.post("/api/scenarios", { name, yaml: y, overwrite: over }); }
    catch (e) { if (e.status === 409) { b.dataset.confirm = name; b.textContent = `Replace ${name}?`; toast(`${name} exists. Press again to replace it, or change the name.`); return; } return toast(e.message); }
    delete b.dataset.confirm; b.textContent = "Save to library";
    toast("Saved " + name + " to the library"); S.scenarios = await api.get("/api/scenarios");
    $("#bLibrary").innerHTML = `<option value="">a blank scenario</option>` + S.scenarios.map(s => `<option value="${esc(s.name)}">${esc(s.name)} (${s.level})</option>`).join("");
  },
  download() { const b = new Blob([$("#bYaml").value], { type: "text/yaml" }); const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = (this.sc.name || "scenario") + ".yaml"; a.click(); },
  fromExplore(p) {
    this.sc = clone(S.info.defaults); Object.assign(this.sc, { name: "from_explore", level: "L0", feed: p.feed, ifc: { ...this.sc.ifc, ...p.ifc }, field: p.field,
      stratification: p.stratification, target_cut: p.target_cut, gate: p.gate }); this.render();
  },
  toExplore() {
    const s = Explore.st, sc = this.sc; s.feed = clone(sc.feed); s.ifc = { phi: sc.ifc.phi, density: sc.ifc.density, sd: sc.ifc.sd || 0 };
    s.target = sc.target_cut; const g = sc.gate; s.gateMode = g === "ifc" ? "ifc" : g === "best" ? "best" : "manual"; if (s.gateMode === "manual") s.gate = +g;
    s.field = { ...s.field, ...(sc.field || { kind: "none" }) }; s.alpha = sc.stratification && sc.stratification.alpha ? sc.stratification.alpha : null;
    s.lawOn = !!(sc.stratification && sc.stratification.law); if (s.lawOn) { s.alpha = Math.exp(sc.stratification.law[0]); s.c1 = sc.stratification.law[1]; s.c2 = sc.stratification.law[2]; }
    Explore.build(); Explore.compute(); show("explore");
  },
};

/* ============================================================== JOBS (polling) */
const Jobs = {
  async poll() {
    try { S.jobs = await api.get("/api/jobs"); } catch { return; }
    const active = S.jobs.filter(j => j.state === "running" || j.state === "queued");
    $("#jobBadge").hidden = !active.length; $("#jobBadge").textContent = active.length;
    $("#jobsMini").innerHTML = active.slice(0, 2).map(j => `<span>${esc(j.label)}</span><div class="bar"><i style="width:${100 * Jobs.frac(j)}%"></i></div>`).join("");
    if (S.page === "runs") Runs.drawJobs();
    if (S.page === "validate") Validate.poll();
    const justDone = S.jobs.filter(j => ["done", "error", "failed", "cancelled"].includes(j.state) && !Jobs.seen.has(j.id) && Jobs.started.has(j.id));
    justDone.forEach(j => { Jobs.seen.add(j.id); toast(`${j.label}: ${j.state}`); if (S.page === "runs") { Runs.refresh(); if (j.run && Runs.current === j.run) Runs.open(j.run); } });
    active.forEach(j => Jobs.started.add(j.id));
    clearTimeout(Jobs.h); Jobs.h = setTimeout(() => Jobs.poll(), active.length ? 1200 : 5000);
  },
  frac(j) { if (j.state !== "running") return j.state === "done" ? 1 : 0; const p = j.points || 1, i = (j.point || 1) - 1, c = j.cycles ? (j.cycle || 0) / j.cycles : 0; return Math.min(1, (i + c) / p); },
  seen: new Set(), started: new Set(),
};

/* ============================================================== RUNS */
const Runs = {
  current: null, data: null, tab: "summary", pending: null,
  async refresh() { try { S.runs = await api.get("/api/runs"); } catch { return; } this.drawList(); this.drawJobs(); if (this.pending) { const p = this.pending; this.pending = null; this.current = p; this.drawList(); this.waiting(p); } },
  drawJobs() {
    const act = S.jobs.filter(j => j.state === "running" || j.state === "queued"), recent = S.jobs.filter(j => !(j.state === "running" || j.state === "queued")).slice(0, 4);
    $("#jobsList").innerHTML = (act.length ? "" : `<div class="muted">Nothing running.</div>`) + [...act, ...recent].map(j => {
      const prog = j.state === "running" ? `${j.points > 1 ? `run ${j.point || 1} of ${j.points}` : ""}${j.cycles ? ` · cycle ${j.cycle} of ${j.cycles}` : ""}` : "";
      return `<div class="item" data-job="${j.id}"><div class="t"><span>${esc(j.label)}</span><span class="tag ${j.state}">${j.state}</span></div>
        <div class="s">${prog || (j.error ? esc(j.error) : esc(j.run || ""))}</div>${j.state === "running" || j.state === "queued" ? `<div class="bar"><i style="width:${100 * Jobs.frac(j)}%"></i></div><button class="small danger" data-cancel="${j.id}" style="margin-top:6px">Cancel</button>` : ""}</div>`; }).join("");
    $$("[data-cancel]").forEach(b => b.onclick = async e => { e.stopPropagation(); await api.post(`/api/jobs/${b.dataset.cancel}/cancel`); toast("Cancelled"); Jobs.poll(); });
    $$("[data-job]").forEach(el => el.onclick = () => { const j = S.jobs.find(x => x.id === el.dataset.job); if (j && j.run && S.runs.some(r => r.name === j.run && r.complete)) this.open(j.run); else this.showLog(j); });
  },
  drawList() {
    const q = ($("#rFilter").value || "").toLowerCase();
    $("#runsList").innerHTML = S.runs.filter(r => !q || (r.name + " " + r.level).toLowerCase().includes(q)).map(r => `<div class="item ${r.name === this.current ? "on" : ""}" data-run="${esc(r.name)}">
      <div class="t"><span>${esc(r.scenario || r.name)}</span><span class="tag ${r.level}">${esc(r.level || "?")}</span></div>
      <div class="s">${new Date(r.modified * 1000).toLocaleString()} · ${r.points + " run" + (r.points > 1 ? "s" : "")}${r.viewers ? " · particles" : ""}</div></div>`).join("") || `<div class="muted">No runs yet. Runs are kept in this browser.</div>`;
    $$("[data-run]").forEach(el => el.onclick = () => this.open(el.dataset.run));
  },
  waiting(name) { $("#runDetail").innerHTML = `<div class="empty">Running <b>${esc(name)}</b>. Results appear here when it finishes; progress is in the list on the left.</div>`; },
  showLog(j) { if (!j) return; api.get("/api/jobs/" + j.id).then(d => { $("#runDetail").innerHTML = `<div class="card"><h3>${esc(j.label)}: ${esc(j.state)}</h3>${j.error ? `<p style="color:var(--accent)">${esc(j.error)}</p>` : ""}<pre class="log">${esc(d.log || d.pytest || "(no output yet)")}</pre></div>`; }); },
  async open(name) {
    this.current = name; this.drawList(); history.replaceState(null, "", "#runs/" + encodeURIComponent(name));
    let d; try { d = await api.get("/api/runs/" + encodeURIComponent(name)); } catch (e) { $("#runDetail").innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
    if (!d.results || !d.results.results) { const j = S.jobs.find(x => x.run === name); if (j && (j.state === "running" || j.state === "queued")) return this.waiting(name); if (j) return this.showLog(j); }
    this.data = d; this.render();
  },
  render() {
    const d = this.data, res = d.results || {}, lvl = res.level, pts = res.results || [];
    const tabs = [["summary", "Summary"], ["charts", "Charts"]];
    const viewers = d.viewers || [];
    if (viewers.length) tabs.push(["particles", "Particles"]); tabs.push(["scenario", "Scenario"], ["raw", "Raw results"]);
    if (!tabs.some(t => t[0] === this.tab)) this.tab = "summary";
    $("#runDetail").innerHTML = `<div class="detail-head"><div><h2>${esc(res.name || d.name)} <span class="tag ${lvl}">${esc(lvl || "")}</span></h2><div class="muted">${esc(d.name)}</div>
      <div class="muted" style="max-width:820px;margin-top:4px">${esc(res.description || "")}</div></div>
      <div class="row gap"><button id="rdBuild">Open in Build</button><button id="rdDl">Download results</button>${viewers.length ? `<button id="rdDlV">Download particle file</button>` : ""}<button class="danger" id="rdDel">Delete</button></div></div>
      <div class="tabs">${tabs.map(([k, l]) => `<a data-tab="${k}" class="${k === this.tab ? "on" : ""}">${l}</a>`).join("")}</div><div id="rdBody"></div>`;
    $$(".tabs a").forEach(a => a.onclick = () => { this.tab = a.dataset.tab; this.render(); });
    $("#rdBuild").onclick = async () => { const r = await api.post("/api/yaml/parse", { yaml: d.scenario_yaml }); Build.sc = r.scenario; Build.render(); show("build"); };
    $("#rdDel").onclick = async e => { if (!e.target.dataset.armed) { e.target.dataset.armed = "1"; e.target.textContent = "Press again to delete"; return; } await api.del("/api/runs/" + encodeURIComponent(d.name)); this.current = null; $("#runDetail").innerHTML = `<div class="empty">Deleted.</div>`; this.refresh(); };
    const dl = async (f, as) => { const u = await fileUrl(d.name, f); const a = document.createElement("a"); a.href = u; a.download = as; a.click(); };
    $("#rdDl").onclick = () => dl("results.json", d.name + "_results.json");
    if ($("#rdDlV")) $("#rdDlV").onclick = () => dl(viewers[0], d.name + "_" + viewers[0]);
    const body = $("#rdBody");
    if (this.tab === "summary") body.innerHTML = this.summary(res);
    if (this.tab === "charts") { body.innerHTML = this.chartsHtml(res); this.charts(res); }
    if (this.tab === "particles") { body.innerHTML = `${viewers.length > 1 ? `<label style="max-width:360px;margin-bottom:8px">Run<select id="rdViewer">${viewers.map(f => `<option>${esc(f)}</option>`).join("")}</select></label>` : ""}<iframe class="viewer-frame" id="rdFrame"></iframe>`;
      const set = async f => { $("#rdFrame").src = `viewer.html?embed=1&src=${encodeURIComponent(await fileUrl(d.name, f))}`; }; set(viewers[0]); if ($("#rdViewer")) $("#rdViewer").onchange = e => set(e.target.value); }
    if (this.tab === "scenario") body.innerHTML = `<pre class="log">${esc(d.scenario_yaml)}</pre>`;
    if (this.tab === "raw") body.innerHTML = `<pre class="log">${esc(JSON.stringify(res, null, 1).slice(0, 200000))}</pre>`;
  },
  pointLabel(p) { const e = Object.entries(p.point || {}); return e.length ? e.map(([k, v]) => `${k.split(".").slice(-1)[0]}=${JSON.stringify(v)}`).join(", ") : "run"; },
  summary(res) {
    const pts = res.results || [], lvl = res.level; let cols = [], rows = [];
    const last = v => Array.isArray(v) ? v[v.length - 1] : v;
    if (lvl === "L0") { cols = ["gate", "cut ρ₅₀", "Eₚ", "misplaced", "IFC peak", "α"]; rows = pts.map(p => [fmt(p.gate), fmt(p.rho50), fmt(p.Ep, 4), pct(p.misplaced, 2), fmt(p.ifc_peak), fmt(p.alpha, 1)]); }
    if (lvl === "L1" || lvl === "L2") { cols = ["gate", "misplaced at last time", "at equilibrium", lvl === "L2" ? "particles" : "last τ"]; rows = pts.map(p => [fmt(p.gate), pct(last(p.misplaced), 2), pct(p.misplaced_equilibrium, 2), lvl === "L2" ? p.particles : fmt(last(p.times), 3)]); }
    if (lvl === "L3") { cols = ["particles", "misplaced (last cycles)", "equivalent King α", "King fit α", "overdispersion", "max overlap", "minutes"];
      rows = pts.map(p => [p.summary ? p.summary.particles : "–", pct(p.misplaced_late ?? last(p.misplaced), 2), fmt(p.alpha_equivalent, 0), fmt(p.king_fit_late && p.king_fit_late.alpha, 0), fmt(p.king_fit_late && p.king_fit_late.phi, 2), pct(p.max_overlap, 1), fmt((p.wall_time_s || 0) / 60, 1)]); }
    let extra = "";
    if (lvl === "lab") { const p = pts[0] || {}; cols = ["arm", "tests", "misplaced (geometric mean)", "fitted α (mean)"];
      rows = Object.entries(p.arms || {}).map(([k, v]) => [k, v.misplaced.length, pct(Math.exp(v.misplaced.reduce((a, x) => a + Math.log(x), 0) / v.misplaced.length), 2), fmt(v.alpha_fit.reduce((a, x) => a + x, 0) / v.alpha_fit.length, 1)]);
      if (p.comparison) { const c = p.comparison; extra = `<div class="card"><h3>Bayesian comparison</h3><p>Posterior of log(M<sub>${esc(c.arms[1])}</sub> / M<sub>${esc(c.arms[0])}</sub>): <b>${fmt(c.delta)}</b>, 95% interval ${fmt(c.ci95[0])} to ${fmt(c.ci95[1])}. Probability that the second arm lowers misplacement: <b>${pct(c.p_below, 1)}</b>.</p></div>`; }
      return this.table(["arm", ...cols.slice(1)], rows) + extra; }
    if (lvl === "control") { const p = pts[0] || {}; cols = ["strategy", "rms cut error", "mean misplaced", "mean Eₚ"];
      const names = { S0: "S0 fixed gate, no IFC", S1: "S1 gate control, no IFC", S2: "S2 IFC, no field", S3: "S3 IFC with field control" };
      rows = Object.entries(p.summary || {}).map(([k, v]) => [names[k] || k, fmt(v.rms_cut_error, 4), pct(v.mean_misplaced, 2), fmt(v.mean_Ep, 4)]); return this.table(cols, rows); }
    const hasPts = pts.some(p => Object.keys(p.point || {}).length);
    return this.table(hasPts ? ["point", ...cols] : cols, rows.map((r, i) => hasPts ? [this.pointLabel(pts[i]), ...r] : r)) + `<div class="muted" style="margin-top:8px">Feed: ${esc((pts[0] && pts[0].feed && pts[0].feed.source) || "")}</div>`;
  },
  table(cols, rows) { return `<div class="card table-scroll"><table class="res"><tr>${cols.map(c => `<th>${c}</th>`).join("")}</tr>${rows.map(r => `<tr>${r.map(v => `<td>${esc(v)}</td>`).join("")}</tr>`).join("")}</table></div>`; },
  chartsHtml(res) {
    const lvl = res.level, pts = res.results || [];
    const pointSel = pts.length > 1 ? `<label style="max-width:420px">Run<select id="rcPoint">${pts.map((p, i) => `<option value="${i}">${esc(this.pointLabel(p))}</option>`).join("")}</select></label>` : "";
    if (lvl === "L0") { if (pts.length < 2) return `<div class="empty">A single equilibrium. Use a sweep to get charts here, or open it in Explore.</div>`;
      const keys = Object.keys(pts[0].point);
      return `<div class="card"><div class="row wrap"><label>x axis<select id="rcX">${keys.map(k => `<option>${k}</option>`).join("")}</select></label>
        <label>measure<select id="rcY"><option value="misplaced">misplaced</option><option value="Ep">Eₚ</option><option value="rho50">cut ρ₅₀</option><option value="gate">gate</option><option value="ifc_peak">IFC peak</option></select></label></div>
        <div class="chart-wrap tall" style="margin-top:8px"><canvas id="rc1"></canvas></div></div>`; }
    if (lvl === "L1" || lvl === "L2" || lvl === "L3") return `<div class="card"><h3>Misplaced feed</h3><div class="chart-wrap tall"><canvas id="rc1"></canvas></div></div>` +
      (lvl !== "L2" ? `<div class="card"><h3>Component mean heights</h3>${pointSel}<div class="chart-wrap tall"><canvas id="rc2"></canvas></div></div>` : "");
    if (lvl === "lab") return `<div class="card"><h3>Misplaced at the best layer boundary, every virtual test</h3><div class="chart-wrap"><canvas id="rc1"></canvas></div></div>`;
    if (lvl === "control") return `<div class="card"><h3>Cut density</h3><div class="chart-wrap tall"><canvas id="rc1"></canvas></div></div><div class="card"><h3>Misplaced feed</h3><div class="chart-wrap"><canvas id="rc2"></canvas></div></div>`;
    return "";
  },
  redrawCharts() { if (this.data && this.tab === "charts") this.charts(this.data.results); },
  charts(res) {
    const lvl = res.level, pts = res.results || []; if (!$("#rc1")) return;
    if (lvl === "L0") {
      const draw = () => { const x = $("#rcX").value, y = $("#rcY").value, others = Object.keys(pts[0].point).filter(k => k !== x), groups = {};
        pts.forEach(p => { const g = others.map(k => `${k.split(".").pop()}=${JSON.stringify(p.point[k])}`).join(", "); (groups[g] = groups[g] || []).push(p); });
        const ser = Object.entries(groups).map(([g, ps], i) => { ps.sort((a, b) => a.point[x] - b.point[x]); return { x: ps.map(p => +p.point[x]), y: ps.map(p => y === "misplaced" ? 100 * p[y] : p[y]), color: LINE_COLS[i % 10], label: g || undefined, markers: true }; });
        Charts.draw($("#rc1"), { series: ser, xlabel: x, ylabel: y === "misplaced" ? "misplaced (%)" : y }); };
      $("#rcX").onchange = draw; $("#rcY").onchange = draw; draw(); return; }
    if (lvl === "L1" || lvl === "L2") {
      Charts.draw($("#rc1"), { series: pts.map((p, i) => ({ x: p.times, y: p.misplaced.map(v => 100 * v), color: LINE_COLS[i % 10], label: this.pointLabel(p), markers: true })), xlog: lvl === "L1", xlabel: "τ = Dt/H²", ylabel: "misplaced (%)", yzero: true,
        hlines: pts.map((p, i) => ({ y: 100 * p.misplaced_equilibrium, color: LINE_COLS[i % 10], dash: [2, 3] })) });
      if (lvl === "L1") { const drawH = () => { const p = pts[$("#rcPoint") ? +$("#rcPoint").value : 0]; const names = Object.keys(p.mean_heights);
          const comps = names.map((n, j) => ({ name: n, density: p.feed.densities[j] ?? 1.6, feed: !n.startsWith("IFC") })); const cols = compColours(comps);
          Charts.draw($("#rc2"), { series: names.map((n, j) => ({ x: p.times, y: p.mean_heights[n], color: cols[j], label: n })), xlog: true, xlabel: "τ", ylabel: "mean relative height", ylim: [0, 1] }); };
        if ($("#rcPoint")) $("#rcPoint").onchange = drawH; drawH(); }
      return; }
    if (lvl === "L3") {
      Charts.draw($("#rc1"), { series: pts.map((p, i) => ({ x: p.misplaced.map((_, k) => k), y: p.misplaced.map(v => 100 * v), color: LINE_COLS[i % 10], label: this.pointLabel(p) })), xlabel: "jig cycle", ylabel: "misplaced at best gate (%)", yzero: true });
      const drawH = () => { const p = pts[$("#rcPoint") ? +$("#rcPoint").value : 0]; const names = Object.keys(p.mean_heights);
        const dens = names.map((n, j) => n === "IFC" ? 1.6 : (p.feed.densities[j] ?? 1.5)); const cols = compColours(names.map((n, j) => ({ name: n, density: dens[j], feed: n !== "IFC" })));
        Charts.draw($("#rc2"), { series: names.map((n, j) => ({ x: p.mean_heights[n].map((_, k) => k), y: p.mean_heights[n], color: cols[j], label: n })), xlabel: "jig cycle", ylabel: "mean relative height", ylim: [0, 1] }); };
      if ($("#rcPoint")) $("#rcPoint").onchange = drawH; drawH(); return; }
    if (lvl === "lab") { const arms = Object.entries(pts[0].arms || {});
      Charts.draw($("#rc1"), { series: arms.map(([k, v], i) => ({ x: v.misplaced.map((_, j) => i + 1 + (j - (v.misplaced.length - 1) / 2) * 0.06), y: v.misplaced.map(m => 100 * m), color: LINE_COLS[i], label: k, width: 0, markers: true })),
        xlim: [0.5, arms.length + 0.5], xlabel: "arm", ylabel: "misplaced (%)", yzero: true }); return; }
    if (lvl === "control") { const p = pts[0], t = p.target.map((_, i) => i), names = Object.keys(p.series);
      const nice = { S0: "S0 fixed gate", S1: "S1 gate control", S2: "S2 IFC, no field", S3: "S3 IFC with field control" };
      Charts.draw($("#rc1"), { series: [...names.map((k, i) => ({ x: t, y: p.series[k].cut, color: LINE_COLS[i], label: nice[k] || k, width: 1.3 })), { x: t, y: p.target, color: "#111", dash: [5, 4], label: "target" }], xlabel: "control period", ylabel: "cut ρ₅₀" });
      Charts.draw($("#rc2"), { series: names.map((k, i) => ({ x: t, y: p.series[k].M.map(v => 100 * v), color: LINE_COLS[i], label: nice[k] || k, width: 1.3 })), xlabel: "control period", ylabel: "misplaced (%)", yzero: true }); }
  },
};
$("#rFilter").oninput = () => Runs.drawList(); $("#rRefresh").onclick = () => Runs.refresh();

/* ============================================================== DATA */
const Data = {
  kind: "coal", current: null,
  init() { seg($("#dKind"), [["coal", "Coal tests"], ["tracer", "Tracer tests"]], "coal", v => { this.kind = v; this.render(); }); $("#dMain").onchange = () => this.render(); },
  render() {
    const main = $("#dMain").checked;
    $("#testsList").innerHTML = S.tests.filter(t => t.kind === this.kind && (this.kind === "coal" || !main || t.main)).map(t => `<div class="item ${t.id === this.current ? "on" : ""}" data-test="${esc(t.id)}">
      <div class="t"><span>${esc(t.id)}</span><span class="muted">${t.alpha ? "α " + t.alpha.toFixed(0) : ""}</span></div>
      <div class="s">${t.kind === "coal" ? `${t.size_mm[0]} to ${t.size_mm[1]} mm · ` : `${t.particles} beads · `}bed ${t.bed_mm.toFixed(0)} mm · ${t.layers} layers${t.exclusion && t.exclusion.length ? " · " + esc(t.exclusion.join(", ")) : ""}</div></div>`).join("");
    $$("[data-test]").forEach(el => el.onclick = () => this.open(el.dataset.test));
  },
  async open(id, law) {
    this.current = id; this.render(); const d = await api.get("/api/tests/" + encodeURIComponent(id) + (law ? "?law=" + law : ""));
    const comps = d.names.map((n, j) => ({ name: n, density: d.densities[j], feed: true })), cols = compColours(comps), L = d.layers[0].length;
    const lay = [...Array(L).keys()].map(l => "L" + (l + 1));
    const tbl = `<table class="res"><tr><th>component</th><th>density</th>${lay.map(l => `<th>${l}</th>`).join("")}<th>total</th></tr>` + d.names.map((n, j) =>
      `<tr><td><i class="dot" style="background:${cols[j]}"></i>${esc(n)}</td><td>${d.densities[j].toFixed(3)}</td>${d.layers[j].map(v => `<td>${(+v).toFixed(0)}</td>`).join("")}<td>${d.layers[j].reduce((a, b) => a + b, 0).toFixed(0)}</td></tr>`).join("") + "</table>";
    let fit = "";
    if (d.fit) { const f = d.fit; fit = `<div class="card"><h3>${f.law_used === "quadratic" ? "Height-law" : "King"} fit</h3><div class="metrics">` +
      metric("King index α", fmt(f.alpha, 1)) + metric("95% interval", f.alpha_ci ? `${fmt(f.alpha_ci[0], 0)} to ${fmt(f.alpha_ci[1], 0)}` : "–") + metric("deviance / df", `${fmt(f.deviance, 1)} / ${f.df}`) + metric("overdispersion", fmt(f.phi, 2)) +
      (f.law ? metric("height law c₀, c₁, c₂", f.law.map(v => v.toFixed(2)).join(", ")) + metric("deviance drop vs King", fmt(f.lr_law_vs_king, 1)) : "") +
      `</div><div class="section-note">Each component's distribution over the layers: dots are measured, the line is the fitted model.</div><div class="grid3" id="dFitGrid"></div></div>`; }
    $("#testDetail").innerHTML = `<div class="detail-head"><div><h2>${esc(d.id)}</h2><div class="muted">${d.kind === "coal" ? "Coal test (Paper 1), masses in grams" : "Tracer test (Paper 2), bead counts"} · bed ${(+d.bed_mm).toFixed(1)} mm${d.size_mm ? ` · ${d.size_mm[0]} to ${d.size_mm[1]} mm` : ""}</div></div>
      <div class="row gap"><button id="dKing">Fit King</button><button id="dLaw">Fit height law</button><button class="primary" id="dExplore">Explore this feed</button><button id="dBuild">Use in Build</button></div></div>
      <div class="grid2" style="margin-top:12px"><div class="card table-scroll">${tbl}</div><div class="card"><h3>Composition by layer (volume)</h3><div class="chart-wrap"><canvas id="dBars"></canvas></div></div></div>${fit}`;
    Charts.bars($("#dBars"), { categories: lay, stacks: d.names.map((n, j) => ({ values: d.volumes[j], color: cols[j], label: n })), normalise: true, xlabel: "layer (bottom first)" });
    if (d.fit) { const g = $("#dFitGrid"); d.names.forEach((n, j) => { const w = document.createElement("div"); w.innerHTML = `<div class="muted" style="font-size:12px">${esc(n)} (${d.densities[j].toFixed(2)})</div><div class="chart-wrap" style="height:150px"><canvas></canvas></div>`; g.appendChild(w);
        Charts.draw($("canvas", w), { series: [{ x: lay.map((_, l) => l + 1), y: d.fit.observed[j], color: cols[j], markers: true, width: 0, label: "measured" }, { x: lay.map((_, l) => l + 1), y: d.fit.predicted[j], color: "#26282b", label: "model", width: 1.6 }],
          xlim: [0.5, L + 0.5], ylim: [0, 1], xlabel: "layer", ylabel: "share", legend: false }); }); }
    const busy = (b, law) => { b.textContent = "Fitting..."; $$(".detail-head button").forEach(x => x.disabled = true); this.open(id, law); };
    $("#dKing").onclick = e => busy(e.target, "uniform"); $("#dLaw").onclick = e => busy(e.target, "quadratic");
    const preset = d.kind === "coal" ? "coal_test" : "tracer_test";
    $("#dExplore").onclick = () => { Explore.st.feed = { preset, test: id }; Explore.st.alpha = null; Explore.st.lawOn = false; Explore.build(); Explore.compute(); show("explore"); };
    $("#dBuild").onclick = () => { Build.sc.feed = { preset, test: id }; Build.render(); show("build"); };
  },
};

/* ============================================================== MAGNETS */
const Magnets = {
  st: { alpha: 96, bed_mm: 104, rho_ifc: 1.6, shift: 0.05, x_m: "auto" }, curves: null,
  init() {
    const c = $("#mControls"), s = this.st; c.innerHTML = `<div class="ctl-group"><h4>Bed</h4></div>`; const g = $(".ctl-group", c);
    slider(g, { label: "King index α", min: 20, max: 300, value: s.alpha, log: true, fmt: v => v.toFixed(0), onInput: v => { s.alpha = v; this.update(); } });
    slider(g, { label: "bed depth (mm)", min: 40, max: 400, step: 1, value: s.bed_mm, fmt: v => v.toFixed(0), onInput: v => { s.bed_mm = v; this.update(); } });
    c.insertAdjacentHTML("beforeend", `<div class="ctl-group"><h4>IFC bead and shift</h4></div>`); const g2 = $$(".ctl-group", c)[1];
    slider(g2, { label: "IFC density (g/cm³)", min: 1.3, max: 2.2, step: 0.01, value: s.rho_ifc, fmt: v => v.toFixed(2), onInput: v => { s.rho_ifc = v; this.update(); } });
    slider(g2, { label: "density shift wanted (g/cm³)", min: 0.005, max: 0.2, step: 0.005, value: s.shift, fmt: v => v.toFixed(3), onInput: v => { s.shift = v; this.update(); } });
    g2.insertAdjacentHTML("beforeend", `<label>Magnetite volume fraction<select id="mXm"><option value="auto">magnetite alone sets the density</option><option>0.02</option><option>0.04</option><option>0.08</option><option>0.12</option><option>0.16</option></select></label>`);
    $("#mXm").onchange = e => { s.x_m = e.target.value; this.update(); };
    this.update = debounce(() => this.compute(), 80);
  },
  update() {},
  async compute() {
    const s = this.st; const r = await api.post("/api/magnet", { ...s, x_m: s.x_m === "auto" ? null : +s.x_m });
    $("#mMetrics").innerHTML = r.error ? `<div class="card" style="color:var(--accent)">${esc(r.error)}</div>` : [
      metric("field at the bed top (mT)", fmt(r.B_top_mT, 1), "accent"), metric("gradient at the top (T/m)", fmt(r.gradient_T_per_m, 3)), metric("d(B²)/dz (T²/m)", fmt(r.dB2_dz, 4)),
      metric("apparent susceptibility χₐ", fmt(r.chi_a, 3), "purple"), metric("magnetite / barite (volume)", `${pct(r.x_m, 1)} / ${pct(r.x_b, 1)}`), metric("magnetisation / saturation", pct(r.M_over_Msat, 1)),
      metric("chaining λ", fmt(r.chaining_lambda, 3)), metric("largest shift with λ < 1", fmt(r.max_shift_lambda1, 3))].join("");
    const shifts = [...Array(20).keys()].map(i => 0.01 + i * 0.01), opts = ["auto", 0.04, 0.08];
    const calls = opts.flatMap(x => shifts.map(d => api.post("/api/magnet", { ...s, shift: d, x_m: x === "auto" ? null : x })));
    const out = await Promise.all(calls); this.curves = opts.map((x, k) => ({ x, rows: out.slice(k * shifts.length, (k + 1) * shifts.length), shifts })); this.draw();
  },
  draw() {
    if (!this.curves) return; const lab = x => x === "auto" ? "magnetite alone" : `magnetite ${x}`;
    Charts.draw($("#cMagB"), { series: this.curves.map((c, i) => ({ x: c.shifts, y: c.rows.map(r => r.B_top_mT ?? null), color: LINE_COLS[i], label: lab(c.x) })), xlabel: "density shift (g/cm³)", ylabel: "B at bed top (mT)", yzero: true, vlines: [{ x: this.st.shift, color: "#888" }] });
    Charts.draw($("#cMagL"), { series: this.curves.map((c, i) => ({ x: c.shifts, y: c.rows.map(r => r.chaining_lambda ?? null), color: LINE_COLS[i], label: lab(c.x) })), xlabel: "density shift (g/cm³)", ylabel: "λ", yzero: true, hlines: [{ y: 1, color: "#b23a48", label: "λ = 1" }] });
  },
};

/* ============================================================== VALIDATE (self-test against the Python lab) */
const Validate = {
  job: null,
  init() { $("#vQuick").onclick = () => this.start(); },
  async start() { const r = await api.post("/api/validate", {}); this.job = r.job; Jobs.started.add(r.job); $("#vSummary").innerHTML = `<p class="muted">Running...</p>`; $("#vOut").innerHTML = ""; Jobs.poll(); },
  async poll() {
    if (!this.job) return; const d = await api.get("/api/jobs/" + this.job), rows = d.checks || d.rows || [];
    const groups = {}; rows.forEach(r => (groups[r.group] = groups[r.group] || []).push(r));
    $("#vOut").innerHTML = Object.entries(groups).map(([g, rs]) => `<h3 class="mt">${esc(g)}</h3><table class="res"><tr><th>check</th><th>web lab</th><th>Python lab</th><th>difference</th><th>tolerance</th><th></th></tr>` +
      rs.map(r => `<tr><td>${esc(r.name)}</td><td>${r.value != null ? (+r.value).toPrecision(8) : ""}</td><td>${r.reference != null ? (+r.reference).toPrecision(8) : ""}</td><td>${r.diff != null ? (+r.diff).toExponential(1) : ""}${r.rel ? " (relative)" : ""}</td><td>${r.tol != null ? r.tol.toExponential(0) : ""}</td><td style="color:${r.pass ? "var(--ok)" : "var(--accent)"}">${r.pass ? "pass" : "FAIL"}</td></tr>`).join("") + `</table>`).join("");
    const nf = rows.filter(r => !r.pass).length;
    $("#vSummary").innerHTML = d.state === "running" || d.state === "queued" ? `<p class="muted">Running... ${rows.length} checks so far</p>` :
      `<div class="metrics">${metric("checks", rows.length)}${metric("passed", rows.length - nf)}${metric("failed", nf, nf ? "accent" : "")}${metric("result", nf ? "see failures" : "all passed", nf ? "accent" : "")}</div>`;
  },
};

/* ============================================================== start */
(async function start() {
  try { [S.info, S.tests, S.scenarios] = await Promise.all([api.get("/api/info"), api.get("/api/tests"), api.get("/api/scenarios")]); }
  catch (e) { document.body.innerHTML = `<div class="empty">The lab could not start: ${esc(e.message)}</div>`; return; }
  $("#ver").textContent = `jiglab ${S.info.version} · runs in your browser`;
  Build.sync = debounce(() => Build.doSync(), 250);
  $$("aside.controls").forEach(p => { const b = document.createElement("button"); b.className = "panel-toggle"; b.textContent = "Settings";
    b.onclick = () => { const open = p.classList.toggle("open"); b.classList.toggle("on", open); b.textContent = open ? "Hide settings" : "Settings"; if (!open) b.scrollIntoView({ block: "nearest" }); };
    p.parentNode.insertBefore(b, p); });
  Explore.init(); Build.init(); Data.init(); Magnets.init(); Validate.init(); Live.init(); Jobs.poll();
  const [page, arg] = location.hash.slice(1).split("/"); show(page && $("#page-" + page) ? page : "explore", arg ? decodeURIComponent(arg) : undefined);
})();

/* ============================================================== LIVE JIG (stroke model running in this browser) */
const Live = {
  sc: null, w: null, info: null, frame: null, cycles: [], heights: [], running: false, paused: false, rec: null, chunks: [],
  init() {
    const raw = { name: "live_jig", level: "L3", feed: { preset: "coal_typical", size_mm: [6.7, 9.5] }, ifc: { phi: 0, density: 1.6, size_mm: [7.5, 8.5] },
      dem: { width_mm: 200, bed_depth_mm: 110, waveform: { kind: "mintek4", stroke_mm: 60 } } };
    this.sc = JSON.parse(JSON.stringify(S.info.defaults)); deepAssign(this.sc, raw); this.build();
    $("#lvStart").onclick = () => this.start(); $("#lvPause").onclick = () => this.togglePause(); $("#lvRec").onclick = () => this.toggleRecord();
    $("#lvSave").onclick = () => this.save(); $("#lvBuild").onclick = () => { Build.sc = JSON.parse(JSON.stringify(this.sc)); Build.render(); show("build"); };
  },
  fromScenario(sc) { this.sc = JSON.parse(JSON.stringify(sc)); this.sc.level = "L3"; this.build(); setTimeout(() => this.start(), 50); },
  show() { this.resize(); },
  build() {
    const c = $("#lvControls"), sc = this.sc; c.innerHTML = "";
    const g = t => { const d = document.createElement("div"); d.className = "ctl-group"; d.innerHTML = `<h4>${t}</h4>`; c.appendChild(d); return d; };
    const sl = (grp, label, path, min, max, step, f = v => v, log = false) => slider(grp, { label, min, max, step, log, value: getPath(sc, path) ?? min, fmt: f, onInput: v => { setPath(sc, path, v); this.estimate(); this.dirty(); } });
    const gf = g("Feed");
    gf.insertAdjacentHTML("beforeend", `<label>Source<select id="lvPreset"><option value="coal_typical">mean of the 16 coal tests</option><option value="coal_test">coal test (Paper 1)</option>
      <option value="tracer_test">tracer test (Paper 2)</option><option value="custom">custom feed from Build</option></select></label><label id="lvTestW" style="margin-top:6px">Test<select id="lvTest"></select></label>`);
    const fd = sc.feed; $("#lvPreset").value = fd.preset;
    const kind = fd.preset === "tracer_test" ? "tracer" : "coal"; $("#lvTestW").style.display = fd.preset === "coal_test" || fd.preset === "tracer_test" ? "" : "none";
    $("#lvTest").innerHTML = S.tests.filter(t => t.kind === kind && (kind === "coal" || t.main)).map(t => `<option>${esc(t.id)}</option>`).join("");
    if (fd.test && (fd.preset === "coal_test" || fd.preset === "tracer_test")) $("#lvTest").value = fd.test;
    $("#lvPreset").onchange = e => { const v = e.target.value;
      if (v === "custom") { if (!Build.sc || Build.sc.feed.preset !== "custom") { toast("Define a custom feed on the Build page first"); e.target.value = fd.preset; return; } sc.feed = JSON.parse(JSON.stringify(Build.sc.feed)); }
      else sc.feed = { preset: v, test: v === "coal_test" ? "A4B4-a" : v === "tracer_test" ? S.tests.find(t => t.kind === "tracer" && t.main).id : undefined, size_mm: v === "tracer_test" ? undefined : [6.7, 9.5] };
      this.build(); this.dirty(); };
    $("#lvTest").onchange = e => { sc.feed.test = e.target.value; this.estimate(); this.dirty(); };
    if (fd.preset !== "tracer_test") { if (!fd.size_mm) fd.size_mm = [6.7, 9.5];
      sl(gf, "smallest particle (mm)", "feed.size_mm.0", 2, 25, 0.1, v => v.toFixed(1)); sl(gf, "largest particle (mm)", "feed.size_mm.1", 2, 25, 0.1, v => v.toFixed(1)); }
    const gb = g("Bed slice");
    sl(gb, "slice width (mm)", "dem.width_mm", 60, 400, 5, v => v.toFixed(0)); sl(gb, "bed depth (mm)", "dem.bed_depth_mm", 40, 200, 5, v => v.toFixed(0));
    gb.insertAdjacentHTML("beforeend", `<div class="muted" id="lvEst" style="font-size:12px"></div>`);
    const gi = g("IFC");
    sl(gi, "volume fraction φ", "ifc.phi", 0, 0.4, 0.01, v => v.toFixed(2)); sl(gi, "density (g/cm³)", "ifc.density", 1.3, 2.0, 0.01, v => v.toFixed(2));
    if (!Array.isArray(sc.ifc.size_mm)) sc.ifc.size_mm = [7.5, 8.5];
    sl(gi, "size, smallest (mm)", "ifc.size_mm.0", 2, 25, 0.1, v => v.toFixed(1)); sl(gi, "size, largest (mm)", "ifc.size_mm.1", 2, 25, 0.1, v => v.toFixed(1));
    if (!sc.field || sc.field.kind !== "uniform") sc.field = { kind: "uniform", shift: sc.field && sc.field.shift || 0 };
    sl(gi, "field: effective density shift", "field.shift", -0.1, 0.1, 0.005, v => (v >= 0 ? "+" : "") + v.toFixed(3));
    const gw = g("Water pulsation");
    gw.insertAdjacentHTML("beforeend", `<label>Waveform<select id="lvWave"><option value="mintek4">air-pulsed, four phases (Mintek)</option><option value="sine">sine</option><option value="sawtooth">sawtooth, fast rise</option></select></label>`);
    $("#lvWave").value = sc.dem.waveform.kind; $("#lvWave").onchange = e => { sc.dem.waveform.kind = e.target.value; if (e.target.value === "sawtooth") sc.dem.waveform.rise = 0.3; this.dirty(); };
    sl(gw, "stroke (mm)", "dem.waveform.stroke_mm", 10, 120, 1, v => v.toFixed(0));
    const gp = g("Particle physics");
    sl(gp, "friction", "dem.friction", 0, 0.8, 0.05, v => v.toFixed(2)); sl(gp, "restitution", "dem.restitution", 0.05, 0.9, 0.05, v => v.toFixed(2));
    sl(gp, "drag multiplier", "dem.drag_mult", 0.3, 3, 0.05, v => v.toFixed(2)); sl(gp, "random seed", "seed", 1, 50, 1, v => v.toFixed(0));
    gp.insertAdjacentHTML("beforeend", `<label class="check"><input type="checkbox" id="lvSusp"> suspension buoyancy (dense-medium action)</label>`);
    $("#lvSusp").checked = sc.dem.suspension_buoyancy !== false; $("#lvSusp").onchange = e => { sc.dem.suspension_buoyancy = e.target.checked; this.dirty(); };
    this.estimate();
  },
  estimate() {
    try { const feed = this.sc.feed, sz = feed.preset === "tracer_test" ? [15, 15] : feed.size_mm || [6.7, 9.5], d = (sz[0] + sz[1]) / 2;
      const n = Math.round(0.8 * this.sc.dem.width_mm * (this.sc.dem.bed_depth_mm || 110) / (Math.PI * d * d / 4));
      $("#lvEst").innerHTML = `About <b>${n}</b> particles.` + (n > 700 ? ` <span style="color:var(--accent)">Large beds run slowly in a browser; try a narrower slice or coarser particles.</span>` : ""); } catch (e) { /* ignore */ }
  },
  dirty() { if (this.running) $("#lvStart").textContent = "Restart with these settings"; },
  start() {
    if (this.w) this.w.terminate(); this.stopRecord(false);
    this.cycles = []; this.heights = []; this.aeq = []; this.frame = null; this.info = null; this.running = true; this.paused = false;
    $("#lvStart").textContent = "Restart"; $("#lvPause").textContent = "Pause"; $("#lvPause").disabled = false; $("#lvSave").disabled = false; $("#lvRec").disabled = false;
    $("#lvStatus").textContent = "Building the bed...";
    const w = this.w = newWorker();
    w.onmessage = ev => { const m = ev.data;
      if (m.type === "live-status") $("#lvStatus").textContent = m.text;
      else if (m.type === "live-init") { this.info = m.info; $("#lvStatus").textContent = `Jigging ${m.info.summary.particles} particles.`; this.legend(); }
      else if (m.type === "live-frame") { this.frame = m; this.draw(); }
      else if (m.type === "live-cycle") { this.cycles.push(m.misplaced); this.heights.push(m.mean_heights); if (m.alpha_equivalent) this.aeq.push([m.cycle, m.alpha_equivalent]); this.charts(); }
      else if (m.type === "live-saved") this.saved(m);
      else if (m.type === "error") { $("#lvStatus").innerHTML = `<span style="color:var(--accent)">${esc(m.error)}</span>`; this.running = false; } };
    w.postMessage({ cmd: "live-start", scenario: JSON.parse(JSON.stringify(this.sc)), framesPerTick: +$("#lvSpeed").value });
    $("#lvSpeed").oninput = e => { w.postMessage({ cmd: "live-speed", framesPerTick: +e.target.value }); $("#lvSpeedV").textContent = e.target.value + " frame" + (+e.target.value > 1 ? "s" : "") + " per step"; };
  },
  togglePause() { if (!this.w) return; this.paused = !this.paused; this.w.postMessage({ cmd: this.paused ? "live-pause" : "live-resume" }); $("#lvPause").textContent = this.paused ? "Resume" : "Pause"; },
  save() { if (this.w) { this.w.postMessage({ cmd: "live-save" }); toast("Saving..."); } },
  async saved(m) { const name = m.summary.name + "_" + new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "");
    await api.post("/api/runs/save", { name, summary: m.summary, scenario: m.scenario, viewers: m.viewers }); toast("Saved to Runs as " + name); Runs.pending = null; },
  toggleRecord() {
    if (this.rec) { this.stopRecord(true); return; }
    const cv = $("#lvCanvas"); if (!cv.captureStream || typeof MediaRecorder === "undefined") { toast("This browser cannot record the canvas"); return; }
    const type = ["video/webm;codecs=vp9", "video/webm", "video/mp4"].find(t => MediaRecorder.isTypeSupported(t)); if (!type) { toast("No video format available"); return; }
    this.chunks = []; this.rec = new MediaRecorder(cv.captureStream(30), { mimeType: type, videoBitsPerSecond: 4e6 });
    this.rec.ondataavailable = e => { if (e.data.size) this.chunks.push(e.data); };
    this.rec.onstop = () => { if (!this.keep) return; const b = new Blob(this.chunks, { type }), a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = "live_jig." + (type.includes("mp4") ? "mp4" : "webm"); a.click(); };
    this.keep = true; this.rec.start(500); $("#lvRec").textContent = "Stop and download video"; $("#lvRec").classList.add("primary");
  },
  stopRecord(keep) { if (!this.rec) return; this.keep = keep; this.rec.stop(); this.rec = null; $("#lvRec").textContent = "Record video"; $("#lvRec").classList.remove("primary"); },
  legend() { const i = this.info; $("#lvLegend").innerHTML = i.components.map(c => `<span><i class="dot" style="background:${c.colour}"></i>${esc(c.name)} (${c.density.toFixed(2)})</span>`).join(""); },
  resize() { const cv = $("#lvCanvas"); if (!cv) return; const r = cv.getBoundingClientRect(), dpr = window.devicePixelRatio || 1; cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr); this.draw(); this.charts(); },
  draw() {
    const cv = $("#lvCanvas"), f = this.frame, i = this.info; if (!cv || !f || !i || S.page !== "live") return;
    const ctx = cv.getContext("2d"), W = cv.width, H = cv.height, pad = 22 * (window.devicePixelRatio || 1);
    const view = Math.max(i.rest_depth_mm * 2, i.rest_depth_mm + 120), sc = Math.min((W - 2 * pad) / i.width_mm, (H - 2 * pad) / view);
    const cw = i.width_mm * sc, x0 = (W - cw) / 2, yb = H - pad, Y = mm => yb - mm * sc;
    ctx.fillStyle = "#f6f4ef"; ctx.fillRect(0, 0, W, H);
    const wl = i.rest_depth_mm + 60 + f.water; ctx.fillStyle = "#d7e6f2"; ctx.fillRect(x0, Y(wl), cw, wl * sc);
    ctx.strokeStyle = "#5b8db8"; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x0, Y(wl)); ctx.lineTo(x0 + cw, Y(wl)); ctx.stroke();
    ctx.save(); ctx.beginPath(); ctx.rect(x0, 0, cw, H); ctx.clip();
    const cols = i.components.map(c => c.colour), N = i.comp.length;
    if (!this.order) this.order = [...Array(N).keys()].sort((a, b) => i.d[b] - i.d[a]);
    if (this.order.length !== N) this.order = [...Array(N).keys()].sort((a, b) => i.d[b] - i.d[a]);
    for (const k of this.order) { if (!f.alive[k]) continue; const r = i.d[k] / 2 * sc;
      for (const dx of [0, -i.width_mm, i.width_mm]) { const cx = x0 + (f.x[k] + dx) * sc; if (cx + r < x0 || cx - r > x0 + cw) continue;
        ctx.beginPath(); ctx.arc(cx, Y(f.y[k]), r, 0, 6.2832); ctx.fillStyle = cols[i.comp[k]]; ctx.fill(); ctx.lineWidth = 0.8; ctx.strokeStyle = "rgba(0,0,0,.35)"; ctx.stroke(); } }
    ctx.restore(); ctx.strokeStyle = "#777"; ctx.lineWidth = 2; ctx.strokeRect(x0 - 2, pad, cw + 4, yb - pad + 3);
    ctx.strokeStyle = "#555"; ctx.lineWidth = 1; for (let xx = x0; xx < x0 + cw; xx += 6) { ctx.beginPath(); ctx.moveTo(xx, yb + 1); ctx.lineTo(xx + 4, yb + 5); ctx.stroke(); }
    ctx.fillStyle = "#26282b"; ctx.font = `${13 * (window.devicePixelRatio || 1)}px system-ui`; ctx.fillText(`t = ${f.t.toFixed(2)} s   ${f.phase}   water ${(1000 * f.U).toFixed(0)} mm/s`, x0, pad - 6);
    const k = this.cycles.length - 1;
    $("#lvMetrics").innerHTML = [metric("cycle", Math.max(0, k)), metric("particles", i.summary.particles), metric("misplaced at best gate", pct(this.cycles[k]), "accent"),
      metric("equivalent King α", this.aeq.length ? this.aeq[this.aeq.length - 1][1].toFixed(0) : "–"), metric("speed (× real time)", f.speed.toFixed(2)),
      metric("largest overlap", pct(f.overlap, 1)), metric("passed the screen", f.passed), metric("peak water velocity (mm/s)", (1000 * i.summary.peak_water_velocity_m_s).toFixed(0))].join("");
  },
  charts() {
    if (S.page !== "live" || !this.info || !this.cycles.length) return; const x = this.cycles.map((_, k) => k);
    Charts.draw($("#lvM"), { series: [{ x, y: this.cycles.map(v => 100 * v), color: "#b23a48" }], xlabel: "jig cycle", ylabel: "misplaced (%)", yzero: true, legend: false });
    Charts.draw($("#lvH"), { series: this.info.components.map((c, j) => ({ x, y: this.heights.map(r => r[j]), color: c.colour === "#f4f1de" ? "#c9c3a6" : c.colour, label: c.name })), xlabel: "jig cycle", ylabel: "mean relative height", ylim: [0, 1], legend: false });
  },
};
function deepAssign(a, b) { for (const [k, v] of Object.entries(b)) { if (v && typeof v === "object" && !Array.isArray(v) && a[k] && typeof a[k] === "object") deepAssign(a[k], v); else a[k] = v; } return a; }
