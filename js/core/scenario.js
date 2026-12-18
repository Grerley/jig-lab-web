// Scenarios (port of jiglab/scenario.py): defaults, dotted overrides, sweeps and feed resolution.
import { LAB } from "../lab-data.js";
export const DEFAULTS = LAB.defaults;
const clone = o => JSON.parse(JSON.stringify(o ?? null));
export function deepUpdate(base, upd) { for (const [k, v] of Object.entries(upd || {})) {
  if (v && typeof v === "object" && !Array.isArray(v) && base[k] && typeof base[k] === "object" && !Array.isArray(base[k])) deepUpdate(base[k], v); else base[k] = clone(v); } return base; }
const key = (c, p) => Array.isArray(c) ? +p : p;
export function setDotted(d, k, v) { const ps = k.split("."); let c = d; for (const p of ps.slice(0, -1)) { const kk = key(c, p); if (c[kk] == null || typeof c[kk] !== "object") c[kk] = {}; c = c[kk]; } c[key(c, ps.at(-1))] = v; }
export function getDotted(d, k) { return k.split(".").reduce((c, p) => c == null ? undefined : c[key(c, p)], d); }
export function load(raw, overrides = []) { const sc = deepUpdate(clone(DEFAULTS), raw || {}); for (const [k, v] of overrides) setDotted(sc, k, v); return sc; }
export function expandSweep(sc) {
  const sw = sc.sweep; if (!sw || !Object.keys(sw).length) return [[{}, sc]];
  const keys = Object.keys(sw); let pts = [{}];
  for (const k of keys) pts = pts.flatMap(p => sw[k].map(v => ({ ...p, [k]: v })));
  return pts.map(p => { const s = clone(sc); s.sweep = null; for (const [k, v] of Object.entries(p)) setDotted(s, k, v); return [p, s]; });
}
function sizePair(v, dflt) { v = v ?? dflt; if (v == null) return [20, 20]; if (typeof v === "number") return [v, v]; return [+v[0], +v[v.length - 1]]; }
export function equivalentDiameterMm(ml) { return Math.cbrt(6 * ml / Math.PI) * 10; }
export function findTest(id) { const t = LAB.tests.find(x => x.id === id); if (!t) throw new Error("unknown test " + id); return t; }
export function resolveFeed(sc) {
  const fd = sc.feed || {}, preset = fd.preset || "custom", size = fd.size_mm; let out;
  if (preset === "coal_typical") { const T = LAB.typical_feed;
    out = { names: [...LAB.coal_classes], densities: [...T.densities], fractions: [...T.fractions], sizes_mm: T.densities.map(() => sizePair(size, [19, 22.5])),
            drag: T.densities.map(() => fd.drag_factor ?? 1), alpha: T.alpha, law: null, bed_depth_mm: 130, source: "16 coal tests (Paper 1), mean feed" }; }
  else if (preset === "coal_test") { const t = findTest(fd.test);
    out = { names: [...t.names], densities: [...t.densities], fractions: [...t.feed], sizes_mm: t.densities.map(() => sizePair(size, t.size_mm)),
            drag: t.densities.map(() => fd.drag_factor ?? 1), alpha: t.alpha, law: null, bed_depth_mm: t.bed_mm, source: `coal test ${t.id} (Paper 1)` }; }
  else if (preset === "tracer_test") { const t = findTest(fd.test), dd = t.particle_volume_ml.map(equivalentDiameterMm);
    out = { names: t.names.map(n => LAB.tracer_names[n.toUpperCase()] || n), densities: [...t.densities], fractions: [...t.feed], sizes_mm: dd.map(x => [x, x]),
            drag: dd.map(() => fd.drag_factor ?? 1), alpha: t.alpha ?? null, law: t.law ?? null, bed_depth_mm: t.bed_mm, source: `tracer test ${t.id} (Paper 2)` }; }
  else if (preset === "custom") { const cs = fd.components || [];
    out = { names: cs.map(c => c.name), densities: cs.map(c => +c.density), fractions: cs.map(c => +c.fraction), sizes_mm: cs.map(c => sizePair(c.size_mm, size)),
            drag: cs.map(c => c.drag_factor ?? 1), alpha: fd.alpha ?? null, law: fd.law ?? null, bed_depth_mm: fd.bed_depth_mm ?? 130, source: "custom" }; }
  else throw new Error("unknown feed preset " + preset);
  const s = out.fractions.reduce((a, b) => a + b, 0); out.fractions = out.fractions.map(v => v / s);
  if (fd.heavy_multiplier) { out.fractions = out.fractions.map((v, j) => out.densities[j] > sc.target_cut ? v * fd.heavy_multiplier : v); const t = out.fractions.reduce((a, b) => a + b, 0); out.fractions = out.fractions.map(v => v / t); }
  const st = sc.stratification || {}; if (st.alpha) out.alpha = +st.alpha; if (st.law) out.law = st.law.map(Number);
  if (out.alpha == null && out.law == null) out.alpha = 96;
  return out;
}
