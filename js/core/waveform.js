// Water pulsation of the jig (port of jiglab/dem/waveform.py). Stroke = peak-to-peak water displacement.
export class Waveform {
  constructor({ kind = "mintek4", stroke_mm = 60, period_s = 1.0, phases_ms = [180, 250, 250, 320], rise = 0.5, table = null, n = 4000 } = {}) {
    Object.assign(this, { kind, stroke_mm, period_s, phases_ms, rise, table, n });
    if (kind === "mintek4") this.period_s = phases_ms.reduce((a, b) => a + b, 0) / 1000;
    this.t = Array.from({ length: n }, (_, i) => i * this.period_s / n);
    this.U = this.t.map(t => this.velocity(t));
    const dt = this.t[1] - this.t[0];
    this.dU = this.U.map((_, i) => (this.U[(i + 1) % n] - this.U[(i - 1 + n) % n]) / (2 * dt));
    if (kind === "table") { const m = this.U.reduce((a, b) => a + b, 0) / n; this.U = this.U.map(u => u - m); }
  }
  velocity(t) {
    const S = this.stroke_mm / 1000, T = this.period_s, ph = ((t % T) + T) % T;
    if (this.kind === "sine") return Math.PI * S / T * Math.sin(2 * Math.PI * ph / T);
    if (this.kind === "sawtooth") { const Tr = this.rise * T, Tf = T - Tr;
      return ph < Tr ? Math.PI * S / (2 * Tr) * Math.sin(Math.PI * ph / Tr) : -Math.PI * S / (2 * Tf) * Math.sin(Math.PI * (ph - Tr) / Tf); }
    if (this.kind === "mintek4") { const [T1, T2, T3] = this.phases_ms.map(p => p / 1000);
      const U1 = Math.PI * S / (2 * (T1 + T2)), U3 = Math.PI * S / (2 * T3);
      if (ph < T1) return U1 * Math.sin(0.5 * Math.PI * ph / T1);
      if (ph < T1 + T2) return U1 * Math.cos(0.5 * Math.PI * (ph - T1) / T2);
      if (ph < T1 + T2 + T3) return -U3 * Math.sin(Math.PI * (ph - T1 - T2) / T3);
      return 0; }
    if (this.kind === "table") { const tt = this.table.map(r => r[0]), uu = this.table.map(r => r[1]); return interp(ph, tt, uu); }
    throw new Error("unknown waveform " + this.kind);
  }
  displacement() {   // water level above its lowest point (m) at the sample times
    const z = [0]; for (let i = 1; i < this.n; i++) z.push(z[i - 1] + 0.5 * (this.U[i] + this.U[i - 1]) * (this.t[i] - this.t[i - 1]));
    const mn = Math.min(...z); return z.map(v => v - mn);
  }
  displacementAt(t) { if (!this._z) this._z = this.displacement(); const ph = ((t % this.period_s) + this.period_s) % this.period_s; return interp(ph, this.t, this._z); }
  velocityAt(t) { const ph = ((t % this.period_s) + this.period_s) % this.period_s; return interp(ph, this.t, this.U); }
  phaseName(t) {
    if (this.kind !== "mintek4") return this.velocityAt(t) >= 0 ? "up" : "down";
    const ph = (((t % this.period_s) + this.period_s) % this.period_s) * 1000; let acc = 0;
    const names = ["air inlet", "expansion", "exhaust", "delay"];
    for (let i = 0; i < 4; i++) { acc += this.phases_ms[i]; if (ph < acc) return names[i]; } return "delay";
  }
  get peakVelocity() { return Math.max(...this.U.map(Math.abs)); }
  toDict() { return { kind: this.kind, stroke_mm: this.stroke_mm, period_s: this.period_s, phases_ms: this.phases_ms, rise: this.rise, table: this.table }; }
}
export function interp(x, xs, ys) {
  if (x <= xs[0]) return ys[0]; const n = xs.length; if (x >= xs[n - 1]) return ys[n - 1];
  let lo = 0, hi = n - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (xs[m] <= x) lo = m; else hi = m; }
  const f = (x - xs[lo]) / (xs[hi] - xs[lo]); return ys[lo] + f * (ys[hi] - ys[lo]);
}
