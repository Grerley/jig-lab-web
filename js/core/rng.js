// Seeded random numbers for the web lab (xoshiro128**). Not the same stream as NumPy: runs are reproducible within
// the web lab, and statistically equivalent to the Python lab.
export class Rng {
  constructor(seed = 1) {
    let z = (seed >>> 0) ^ 0x9e3779b9; const s = new Uint32Array(4);
    for (let i = 0; i < 4; i++) { z = (z + 0x6d2b79f5) >>> 0; let t = z; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); s[i] = (t ^ (t >>> 14)) >>> 0; }
    this.s = s; this.spare = null;
  }
  nextU32() { const s = this.s, r = Math.imul(((s[1] * 5) << 7) | ((s[1] * 5) >>> 25), 9) >>> 0, t = s[1] << 9;
    s[2] ^= s[0]; s[3] ^= s[1]; s[1] ^= s[2]; s[0] ^= s[3]; s[2] ^= t; s[3] = (s[3] << 11) | (s[3] >>> 21); return r; }
  uniformUnit() { return ((this.nextU32() >>> 5) * 67108864 + (this.nextU32() >>> 6)) / 9007199254740992; }
  uniform(a = 0, b = 1) { return a + (b - a) * this.uniformUnit(); }
  normal() {
    if (this.spare != null) { const v = this.spare; this.spare = null; return v; }
    let u, v, s; do { u = 2 * this.uniformUnit() - 1; v = 2 * this.uniformUnit() - 1; s = u * u + v * v; } while (s >= 1 || s === 0);
    const f = Math.sqrt(-2 * Math.log(s) / s); this.spare = v * f; return u * f;
  }
  gamma(a) {   // Marsaglia and Tsang
    if (a < 1) return this.gamma(a + 1) * Math.pow(this.uniformUnit(), 1 / a);
    const d = a - 1 / 3, c = 1 / Math.sqrt(9 * d);
    for (;;) { let x, v; do { x = this.normal(); v = 1 + c * x; } while (v <= 0); v = v * v * v; const u = this.uniformUnit();
      if (u < 1 - 0.0331 * x ** 4 || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v; }
  }
  dirichlet(alpha) { const g = alpha.map(a => this.gamma(Math.max(a, 1e-9))), s = g.reduce((a, b) => a + b, 0); return g.map(v => v / s); }
  multinomial(n, p) {
    const s = p.reduce((a, b) => a + b, 0), cum = []; let acc = 0; for (const v of p) { acc += v / s; cum.push(acc); }
    const out = new Array(p.length).fill(0);
    for (let i = 0; i < n; i++) { const u = this.uniformUnit(); let k = 0; while (k < cum.length - 1 && u > cum[k]) k++; out[k]++; }
    return out;
  }
  permutation(n) { const a = Array.from({ length: n }, (_, i) => i); for (let i = n - 1; i > 0; i--) { const j = Math.floor(this.uniformUnit() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
}
