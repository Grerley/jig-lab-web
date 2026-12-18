// Background worker: runs scenarios, the live jig and the self-test without blocking the page.
import { loadKernel } from "./core/kernel.js";
import { runScenario, demBed, alphaEquivalent } from "./core/runner.js";
import * as scn from "./core/scenario.js";
import { selfTest } from "./selftest.js";

let kernel = null, live = null;
const send = (m, transfer) => self.postMessage(m, transfer || []);

self.onmessage = async ev => {
  const m = ev.data;
  try {
    if (!kernel) kernel = await loadKernel();
    if (m.cmd === "run") {
      let pt = { i: 1, n: 1 }, last = 0;
      const res = await runScenario(m.scenario, { kernel,
        onPoint: (i, n, p) => { pt = { i, n }; send({ type: "progress", point: i, points: n, point_values: p, cycle: 0, cycles: null }); },
        onProgress: (k, n) => { const now = Date.now(); if (now - last > 250 || k === n) { last = now; send({ type: "progress", point: pt.i, points: pt.n, cycle: k, cycles: n }); } } });
      const viewers = res.objects.map((o, i) => o.recording ? { name: "viewer" + (res.objects.length > 1 ? "_" + i : "") + ".json", data: o.recording.toViewer(res.scenario.target_cut) } : null).filter(Boolean);
      send({ type: "done", summary: res.summary, scenario: res.scenario, viewers });
    }
    else if (m.cmd === "selftest") {
      const out = await selfTest(kernel, (k, n, row) => send({ type: "progress", point: k, points: n, row }));
      send({ type: "done", checks: out });
    }
    else if (m.cmd === "live-start") startLive(m);
    else if (m.cmd === "live-pause") { if (live) live.paused = true; }
    else if (m.cmd === "live-resume") { if (live) { live.paused = false; loop(); } }
    else if (m.cmd === "live-stop") { live = null; }
    else if (m.cmd === "live-save") { if (live) send({ type: "live-saved", ...saveLive() }); }
    else if (m.cmd === "live-speed") { if (live) live.framesPerTick = m.framesPerTick; }
  } catch (e) { send({ type: "error", error: (e && e.message) || String(e), stack: e && e.stack }); }
};

function startLive(m) {
  const sc = scn.load(m.scenario), feed = scn.resolveFeed(sc), bed = demBed(kernel, sc, feed);
  send({ type: "live-status", text: "Settling the loose feed in still water..." });
  bed.settle(sc.dem.settle_s ?? 1.5); bed.prepareCycles(m.framesPerCycle || 25);
  const rec = bed.newRecording(); bed.strobe(rec);
  live = { bed, rec, sc, frame: 0, paused: false, framesPerTick: m.framesPerTick || 1, started: performance.now(), simStart: bed.t, target: sc.target_cut };
  const r = rec, info = { components: r.names.map((n, j) => ({ name: n, density: r.density[j], feed: r.feed[j], colour: r.colours[j] })),
    comp: Array.from(bed.comp), d: r.d_mm, width_mm: r.width_mm, rest_depth_mm: r.rest_depth_mm, summary: bed.summary(), waveform: bed.wave.toDict(), target: sc.target_cut };
  send({ type: "live-init", info });
  sendCycle(); loop();
}
function saveLive() {
  const { rec, sc, bed } = live, tg = sc.target_cut, M = rec.misplaced(tg), late = Math.max(1, Math.min(sc.dem.late_cycles ?? 10, M.length - 1)), mh = rec.meanHeights(), heights = {};
  rec.names.forEach((n, j) => heights[n] = mh.map(r => r[j]));
  const feed = scn.resolveFeed(sc), s2 = JSON.parse(JSON.stringify(sc)); s2.dem.cycles = M.length - 1; s2.name = (sc.name || "live") + "_live";
  const result = { point: {}, feed: { names: feed.names, densities: feed.densities, fractions: feed.fractions, sizes_mm: feed.sizes_mm, alpha: feed.alpha, law: feed.law, bed_depth_mm: feed.bed_depth_mm, source: feed.source },
    summary: bed.summary(), cycles: M.length - 1, misplaced: M, passed_screen: bed.passed, mean_heights: heights, alpha_equivalent: M.length > 3 ? alphaEquivalent(rec, tg, late).alpha : null,
    misplaced_late: M.slice(-late).reduce((a, b) => a + b, 0) / late, max_overlap: rec.diag.length ? Math.max(...rec.diag.map(d => d[0])) : null, wall_time_s: (performance.now() - live.started) / 1000 };
  return { summary: { name: s2.name, level: "L3", description: "Saved from the live jig. " + (sc.description || ""), results: [result] }, scenario: s2,
           viewers: [{ name: "viewer.json", data: rec.toViewer(tg) }] };
}
function sendCycle() {
  const { rec, target } = live, k = rec.strobeY.length - 1;
  const M = rec.misplacedAt(rec.strobeY[k], rec.strobeAlive[k], target), mh = rec.meanHeights()[k];
  let aEq = null; if (k >= 5 && k % 5 === 0) { try { aEq = alphaEquivalent(rec, target, Math.min(5, k)).alpha; } catch (e) { aEq = null; } }
  send({ type: "live-cycle", cycle: k, misplaced: M, mean_heights: mh, alpha_equivalent: aEq });
}
function loop() {
  if (!live || live.paused) return;
  const L = live, b = L.bed;
  for (let f = 0; f < L.framesPerTick; f++) {
    b.advance(b.stepsFrame); L.frame++;
    if (L.frame % b.framesPerCycle === 0) { b.strobe(L.rec); L.rec.diag.push(b.buf.get("diag")); sendCycle(); }
  }
  const s = b.snapshot(), wall = (performance.now() - L.started) / 1000;
  send({ type: "live-frame", t: s.t, x: s.x, y: s.y, alive: s.alive, U: s.U, water: s.water, phase: b.wave.phaseName(s.t), passed: b.passed,
         speed: (s.t - L.simStart) / Math.max(wall, 1e-3), overlap: s.diag[0] }, [s.x.buffer, s.y.buffer, s.alive.buffer]);
  setTimeout(loop, 0);
}
