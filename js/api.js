// In-browser stand-in for the lab server: the same requests the local app sends to jiglab/app/server.py, answered by
// the JavaScript lab. Runs execute in web workers and are kept in the browser's IndexedDB.
import { LAB } from "./lab-data.js";
import * as R from "./core/runner.js";
import * as scn from "./core/scenario.js";

const YAML = () => globalThis.jsyaml;
const MAX_PARALLEL = Math.max(1, Math.min(2, (navigator.hardwareConcurrency || 2) - 1));

/* ------------------------------------------------------------------ run store (IndexedDB, memory fallback) */
const mem = new Map(); let dbp = null;
function db() {
  if (dbp) return dbp;
  dbp = new Promise(res => { try { const r = indexedDB.open("jiglab", 1); r.onupgradeneeded = () => r.result.createObjectStore("runs", { keyPath: "name" });
    r.onsuccess = () => res(r.result); r.onerror = () => res(null); } catch (e) { res(null); } });
  return dbp;
}
async function tx(mode, fn) { const d = await db(); if (!d) return fn(null); return new Promise((res, rej) => { const t = d.transaction("runs", mode), st = t.objectStore("runs"); const out = fn(st);
  t.oncomplete = () => res(out && out.result !== undefined ? out.result : out); t.onerror = () => rej(t.error); }); }
export const store = {
  async put(run) { mem.set(run.name, run); try { await tx("readwrite", st => st && st.put(run)); } catch (e) { console.warn("run kept in memory only", e); } },
  async all() { try { const r = await tx("readonly", st => st && st.getAll()); if (r) r.forEach(x => mem.set(x.name, x)); } catch (e) { /* memory only */ } return [...mem.values()]; },
  async get(name) { if (mem.has(name)) return mem.get(name); try { return await tx("readonly", st => st && st.get(name)); } catch (e) { return null; } },
  async del(name) { mem.delete(name); try { await tx("readwrite", st => st && st.delete(name)); } catch (e) { /* ignore */ } },
};

/* ------------------------------------------------------------------ user scenarios (localStorage) */
const userScenarios = () => { try { return JSON.parse(localStorage.getItem("jiglab-scenarios") || "{}"); } catch (e) { return {}; } };
const saveUserScenarios = o => { try { localStorage.setItem("jiglab-scenarios", JSON.stringify(o)); } catch (e) { /* private mode */ } };

/* ------------------------------------------------------------------ jobs (web workers) */
const jobs = new Map(); let seq = 0;
const stamp = () => { const d = new Date(), p = n => String(n).padStart(2, "0"); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`; };
export function newWorker() { return new Worker(new URL("./worker.js", import.meta.url), { type: "module" }); }
function schedule() {
  const running = [...jobs.values()].filter(j => j.state === "running").length; let free = MAX_PARALLEL - running;
  for (const j of [...jobs.values()].filter(j => j.state === "queued").sort((a, b) => a.created - b.created)) { if (free-- <= 0) break; start(j); }
}
function start(j) {
  j.state = "running"; j.started = Date.now(); const w = newWorker(); j.worker = w;
  w.onmessage = async ev => { const m = ev.data;
    if (m.type === "progress") { Object.assign(j, { point: m.point, points: m.points, cycle: m.cycle, cycles: m.cycles }); if (m.row) (j.rows = j.rows || []).push(...m.row); }
    else if (m.type === "done") {
      if (j.kind === "run") { await store.put({ name: j.run, created: Date.now(), summary: m.summary, scenario: m.scenario, scenario_yaml: dumpYaml(m.scenario), viewers: m.viewers }); }
      else j.checks = m.checks;
      j.state = "done"; j.finished = Date.now(); w.terminate(); j.worker = null; schedule(); }
    else if (m.type === "error") { j.state = "error"; j.error = m.error; j.log = m.stack || m.error; w.terminate(); j.worker = null; schedule(); } };
  w.onerror = e => { j.state = "error"; j.error = e.message || "worker failed"; j.worker = null; schedule(); };
  w.postMessage(j.kind === "run" ? { cmd: "run", scenario: j.scenario } : { cmd: "selftest" });
}
function submit(kind, label, extra) { const id = stamp() + "-" + (++seq); const j = { id, kind, label, state: "queued", created: Date.now(), ...extra }; jobs.set(id, j); schedule(); return j; }
const publicJob = j => { const { worker, scenario, ...rest } = j; return { ...rest, log_tail: j.log || "" }; };

/* ------------------------------------------------------------------ YAML */
export function dumpYaml(sc) { const y = YAML(); return y ? (y.dump || y.safeDump)(JSON.parse(JSON.stringify(sc)), { sortKeys: false, lineWidth: 110 }) : JSON.stringify(sc, null, 2); }   // js-yaml 4 or 3
function parseYaml(text) { const y = YAML(); return y ? ((y.load || y.safeLoad)(text) || {}) : JSON.parse(text); }

/* ------------------------------------------------------------------ the request router */
export const blobUrls = new Map();
export async function request(method, path, body) {
  const [p, qs] = path.split("?"), q = new URLSearchParams(qs || ""); let m;
  if (method === "GET") {
    if (p === "/api/info") return { version: LAB.version, root: "your browser", defaults: scn.DEFAULTS, levels: ["L0", "L1", "L2", "L3", "lab", "control"], coal_classes: LAB.coal_classes, max_parallel: MAX_PARALLEL, cpu: navigator.hardwareConcurrency };
    if (p === "/api/scenarios") { const u = userScenarios(); return [...LAB.scenarios.map(s => ({ name: s.name, level: s.level, description: s.description })),
      ...Object.entries(u).map(([n, s]) => ({ name: n, level: (s.raw && s.raw.level) || "L0", description: ((s.raw && s.raw.description) || "").trim(), user: true }))]; }
    if ((m = p.match(/^\/api\/scenarios\/(.+)$/))) { const name = decodeURIComponent(m[1]), u = userScenarios()[name], s = u || LAB.scenarios.find(x => x.name === name);
      if (!s) throw httpError(404, "no scenario " + name); return { name, yaml: s.yaml, scenario: scn.load(s.raw) }; }
    if (p === "/api/tests") return R.testsList();
    if ((m = p.match(/^\/api\/tests\/(.+)$/))) return R.testDetail(decodeURIComponent(m[1]), q.get("law"));
    if (p === "/api/jobs") return [...jobs.values()].sort((a, b) => b.created - a.created).map(publicJob);
    if ((m = p.match(/^\/api\/jobs\/(.+)$/))) { const j = jobs.get(m[1]); if (!j) throw httpError(404, "no job"); return publicJob(j); }
    if (p === "/api/runs") return (await store.all()).map(r => ({ name: r.name, scenario: r.summary.name, level: r.summary.level, description: r.summary.description,
      complete: true, points: r.summary.results.length, modified: (r.created || 0) / 1000, videos: 0, viewers: (r.viewers || []).length })).sort((a, b) => b.modified - a.modified);
    if ((m = p.match(/^\/api\/runs\/([^/]+)$/))) { const r = await store.get(decodeURIComponent(m[1])); if (!r) throw httpError(404, "no run");
      const files = ["results.json", "scenario.yaml", ...(r.viewers || []).map(v => v.name)];
      return { name: r.name, results: r.summary, files, scenario_yaml: r.scenario_yaml, viewers: (r.viewers || []).map(v => v.name) }; }
    throw httpError(404, "not found " + p);
  }
  if (method === "POST") {
    if (p === "/api/equilibrium") return R.equilibriumView(body);
    if (p === "/api/kinetics") return R.kineticsView(body);
    if (p === "/api/waveform") return R.waveformView(body);
    if (p === "/api/magnet") return R.magnetView(body);
    if (p === "/api/yaml/dump") return { yaml: dumpYaml(scn.load(body)) };
    if (p === "/api/yaml/parse") { const raw = parseYaml(body.yaml || ""); return { raw, scenario: scn.load(raw) }; }
    if (p === "/api/check") return R.check(body);
    if (p === "/api/scenarios") { const name = String(body.name).replace(/[^\w-]/g, "_") || "scenario", u = userScenarios();
      if ((u[name] || LAB.scenarios.some(s => s.name === name)) && !body.overwrite) throw httpError(409, `${name} exists`);
      const raw = parseYaml(body.yaml); scn.load(raw); u[name] = { raw, yaml: body.yaml }; saveUserScenarios(u); return { saved: name }; }
    if (p === "/api/runs") { const sc = scn.load(body.scenario), name = String(body.name || sc.name).replace(/[^\w-]/g, "_") + "_" + stamp();
      const j = submit("run", `${sc.name} (${sc.level})`, { scenario: sc, run: name }); return { job: j.id, run: name }; }
    if (p === "/api/validate") { const j = submit("selftest", "self-test against the Python lab", {}); return { job: j.id }; }
    if ((m = p.match(/^\/api\/jobs\/(.+)\/cancel$/))) { const j = jobs.get(m[1]); if (!j) return { cancelled: false }; if (j.worker) j.worker.terminate(); j.worker = null; j.state = "cancelled"; schedule(); return { cancelled: true }; }
    if (p === "/api/runs/save") { await store.put({ name: body.name, created: Date.now(), summary: body.summary, scenario: body.scenario, scenario_yaml: dumpYaml(body.scenario), viewers: body.viewers }); return { saved: body.name }; }
    throw httpError(404, "not found " + p);
  }
  if (method === "DELETE") { if ((m = p.match(/^\/api\/runs\/(.+)$/))) { await store.del(decodeURIComponent(m[1])); return { deleted: m[1] }; } }
  throw httpError(404, "not found");
}
function httpError(status, msg) { const e = new Error(msg); e.status = status; return e; }

/* files of a run as object URLs (results, scenario, viewer data) */
export async function fileUrl(run, file) {
  const key = run + "/" + file; if (blobUrls.has(key)) return blobUrls.get(key);
  const r = await store.get(run); if (!r) return null; let blob;
  if (file === "results.json") blob = new Blob([JSON.stringify(r.summary, null, 1)], { type: "application/json" });
  else if (file === "scenario.yaml") blob = new Blob([r.scenario_yaml], { type: "text/yaml" });
  else { const v = (r.viewers || []).find(x => x.name === file); if (!v) return null; blob = new Blob([JSON.stringify(v.data)], { type: "application/json" }); }
  const u = URL.createObjectURL(blob); blobUrls.set(key, u); return u;
}
