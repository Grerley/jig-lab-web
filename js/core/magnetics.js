// Magnetic IFC (port of jiglab/magnetics.py): bead design, field profiles and the effective density shift.
export const MU0 = 4e-7 * Math.PI, G = 9.81, RHO_MAGNETITE = 5180, MS_MAGNETITE = 92 * 5180, RHO_POLYMER = 910, RHO_BARITE = 4480;

export function bead(rhoIfc, x_m = null) {
  let x_b = 0;
  if (x_m == null) x_m = (rhoIfc * 1000 - RHO_POLYMER) / (RHO_MAGNETITE - RHO_POLYMER);
  else x_b = (rhoIfc * 1000 - RHO_POLYMER - x_m * (RHO_MAGNETITE - RHO_POLYMER)) / (RHO_BARITE - RHO_POLYMER);
  if (x_b < 0 || x_m <= 0 || x_m + x_b >= 1) throw new Error("bead composition not feasible for this density");
  const chi_c = 3 * x_m / (1 - x_m), chi_a = chi_c / (1 + chi_c / 3);
  return { x_m, x_b, chi_a, Msat: x_m * MS_MAGNETITE };
}

/* effective density shift (g/cm3) of the magnetic IFC at relative height h */
export function fieldProfile(f = {}) {
  const kind = f.kind || "none";
  if (kind === "none") return null;
  if (kind === "uniform") return () => f.shift || 0;
  if (kind === "linear") return h => (f.shift || 0) + (f.slope || 0) * (h - (f.h0 ?? 0.5));
  if (kind === "magnet_below" || kind === "magnet_above") {
    const lam = (f.decay_mm ?? 50) / 1000, B0 = (f.B0_mT || 0) / 1000, bed = (f.bed_mm ?? 130) / 1000, gap = (f.gap_mm || 0) / 1000, chi = f.chi_a || 0;
    return h => { const z = h * bed, dist = (kind === "magnet_below" ? z : bed - z) + gap, B2 = B0 * B0 * Math.exp(-2 * dist / lam);
      const dB2 = -2 * B2 / lam * (kind === "magnet_below" ? 1 : -1); return -chi * dB2 / (2 * MU0 * G) / 1000; };
  }
  throw new Error("unknown field " + kind);
}

export function isodynamicDesign(alpha, bed_mm, rhoIfc, shift, x_m = null) {
  const b = bead(rhoIfc, x_m), H = bed_mm / 1000, a_si = alpha / 1000, d_si = Math.abs(shift) * 1000;
  const k = 2 * MU0 * G * d_si / b.chi_a, Btop = Math.sqrt(k * H), Gtop = k / (2 * Btop), Mtop = b.chi_a * Btop / MU0;
  const lam = MU0 * Mtop ** 2 * a_si / (24 * G * H);
  return { ...b, dB2_dz: k, B_top_mT: 1e3 * Btop, gradient_T_per_m: Gtop, M_over_Msat: Mtop / b.Msat, chaining_lambda: lam,
           chaining_bound: alpha * b.chi_a * Math.abs(shift) / 12, max_shift_lambda1: 12 / (alpha * b.chi_a) };
}
