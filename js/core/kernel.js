// The lab's C kernels (src/jiglab/native/jigcore.c) compiled to WebAssembly (web/wasm/build.sh).
// Buffers live in the module's memory; views are recreated after every call because memory may grow.
let instance = null;

export async function loadKernel(source) {
  if (instance) return instance;
  const env = { exp: Math.exp, log: Math.log, log10: Math.log10, pow: Math.pow, acos: Math.acos, fmin: Math.min };
  let bytes;
  if (source) bytes = source;
  else if (typeof window === "undefined" && typeof process !== "undefined" && process.versions && process.versions.node && typeof self === "undefined") {
    const fs = await import("node:fs"); bytes = fs.readFileSync(new URL("../jigcore.wasm", import.meta.url));
  } else bytes = await (await fetch(new URL("../jigcore.wasm", import.meta.url))).arrayBuffer();
  const { instance: inst } = await WebAssembly.instantiate(bytes, { env });
  instance = inst; return inst;
}

export class Buffers {
  /* named Float64 / Int32 arrays inside wasm memory */
  constructor(inst) { this.inst = inst; this.ptr = {}; this.len = {}; this.kind = {}; }
  alloc(name, n, kind = "f64") {
    const bytes = Math.max(1, n) * (kind === "f64" ? 8 : 4);
    this.ptr[name] = this.inst.exports.jl_alloc(bytes); this.len[name] = n; this.kind[name] = kind; return this;
  }
  view(name) {
    const buf = this.inst.exports.memory.buffer;
    return this.kind[name] === "f64" ? new Float64Array(buf, this.ptr[name], this.len[name]) : new Int32Array(buf, this.ptr[name], this.len[name]);
  }
  set(name, arr) { this.view(name).set(arr); return this; }
  get(name) { return Array.from(this.view(name)); }
}

export function resetKernelMemory() { if (instance) instance.exports.jl_reset(); }
