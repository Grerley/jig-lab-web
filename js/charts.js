/* Minimal canvas charts for Jig Lab Studio: line, stacked area and bar charts with axes, legend and hover readout.
   No dependencies, so the app works offline. */
"use strict";
const Charts = (() => {
  const INK = "#26282b", MUTED = "#6b6f76", GRID = "#ece8e0", FONT = "11px system-ui, -apple-system, Segoe UI, sans-serif";

  function niceTicks(lo, hi, n = 5) {
    if (!(isFinite(lo) && isFinite(hi))) return [];
    if (hi === lo) { hi = lo + 1; }
    const span = hi - lo, step0 = span / n, mag = Math.pow(10, Math.floor(Math.log10(step0)));
    const err = step0 / mag, step = (err >= 7.5 ? 10 : err >= 3.5 ? 5 : err >= 1.5 ? 2 : 1) * mag;
    const out = []; for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(+v.toPrecision(12));
    return out;
  }
  function logTicks(lo, hi) {
    const out = []; for (let e = Math.floor(Math.log10(lo)); e <= Math.ceil(Math.log10(hi)); e++) { const v = Math.pow(10, e); if (v >= lo * 0.999 && v <= hi * 1.001) out.push(v); }
    return out;
  }
  function fmt(v) {
    if (v === 0) return "0"; const a = Math.abs(v);
    if (a >= 1000 || a < 0.001) return v.toExponential(0);
    return +v.toPrecision(4) + "";
  }

  function setup(canvas) {
    const r = canvas.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    const w = Math.max(50, r.width), h = Math.max(50, r.height);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    const ctx = canvas.getContext("2d"); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h); ctx.font = FONT;
    return { ctx, w, h };
  }

  /* opts: {series:[{x,y,color,label,width,dash,fill}], stacks:{x, ys, colors, labels}, xlabel, ylabel, xlim, ylim,
           xlog, vlines:[{x,color,label,dash}], hlines:[{y,...}], points:[{x,y,color,r,label}], legend:true, title} */
  function draw(canvas, opts) {
    const { ctx, w, h } = setup(canvas);
    const pad = { l: 52, r: 12, t: opts.title ? 22 : 10, b: 34 };
    const xs = [], ys = [];
    (opts.series || []).forEach(s => s.x.forEach((v, i) => { if (s.y[i] != null && isFinite(s.y[i])) { xs.push(v); ys.push(s.y[i]); } }));
    if (opts.stacks) { xs.push(...opts.stacks.x); ys.push(0, 1); }
    (opts.points || []).forEach(p => { xs.push(p.x); ys.push(p.y); });
    let [x0, x1] = opts.xlim || [Math.min(...xs), Math.max(...xs)];
    let [y0, y1] = opts.ylim || [Math.min(...ys), Math.max(...ys)];
    if (!opts.ylim) { const m = (y1 - y0) * 0.06 || Math.abs(y1) * 0.1 || 1; y0 -= m; y1 += m; if (opts.yzero && y0 > 0 && Math.min(...ys) >= 0) y0 = 0; }
    if (!isFinite(x0) || !isFinite(x1)) { x0 = 0; x1 = 1; } if (!isFinite(y0) || !isFinite(y1)) { y0 = 0; y1 = 1; }
    if (x1 === x0) x1 = x0 + 1; if (y1 === y0) y1 = y0 + 1;
    const lx = v => opts.xlog ? Math.log10(Math.max(v, 1e-300)) : v;
    const X = v => pad.l + (w - pad.l - pad.r) * (lx(v) - lx(x0)) / (lx(x1) - lx(x0));
    const Y = v => h - pad.b - (h - pad.t - pad.b) * (v - y0) / (y1 - y0);
    // grid and axes
    ctx.strokeStyle = GRID; ctx.lineWidth = 1; ctx.fillStyle = MUTED; ctx.textAlign = "center";
    const xt = opts.xlog ? logTicks(x0, x1) : niceTicks(x0, x1, Math.max(3, Math.floor(w / 90)));
    xt.forEach(v => { const px = X(v); ctx.beginPath(); ctx.moveTo(px, pad.t); ctx.lineTo(px, h - pad.b); ctx.stroke(); ctx.fillText(fmt(v), px, h - pad.b + 14); });
    ctx.textAlign = "right";
    niceTicks(y0, y1, Math.max(3, Math.floor(h / 45))).forEach(v => { const py = Y(v); ctx.beginPath(); ctx.moveTo(pad.l, py); ctx.lineTo(w - pad.r, py); ctx.stroke(); ctx.fillText(fmt(v), pad.l - 6, py + 4); });
    ctx.strokeStyle = "#bdb8ae"; ctx.beginPath(); ctx.moveTo(pad.l, pad.t); ctx.lineTo(pad.l, h - pad.b); ctx.lineTo(w - pad.r, h - pad.b); ctx.stroke();
    ctx.fillStyle = MUTED; ctx.textAlign = "center"; if (opts.xlabel) ctx.fillText(opts.xlabel, pad.l + (w - pad.l - pad.r) / 2, h - 4);
    if (opts.ylabel) { ctx.save(); ctx.translate(12, pad.t + (h - pad.t - pad.b) / 2); ctx.rotate(-Math.PI / 2); ctx.fillText(opts.ylabel, 0, 0); ctx.restore(); }
    if (opts.title) { ctx.fillStyle = INK; ctx.textAlign = "left"; ctx.font = "600 12px system-ui, sans-serif"; ctx.fillText(opts.title, pad.l, 14); ctx.font = FONT; }
    ctx.save(); ctx.beginPath(); ctx.rect(pad.l, pad.t, w - pad.l - pad.r, h - pad.t - pad.b); ctx.clip();
    // stacked areas
    if (opts.stacks) {
      const { x, ys: Ys, colors } = opts.stacks; let base = x.map(() => 0);
      Ys.forEach((yv, j) => {
        const top = base.map((b, i) => b + yv[i]); ctx.beginPath();
        x.forEach((v, i) => i ? ctx.lineTo(X(v), Y(top[i])) : ctx.moveTo(X(v), Y(top[i])));
        for (let i = x.length - 1; i >= 0; i--) ctx.lineTo(X(x[i]), Y(base[i]));
        ctx.closePath(); ctx.fillStyle = colors[j]; ctx.fill(); base = top;
      });
    }
    // series
    (opts.series || []).forEach(s => {
      ctx.beginPath(); let pen = false;
      s.x.forEach((v, i) => { const yv = s.y[i]; if (yv == null || !isFinite(yv)) { pen = false; return; } pen ? ctx.lineTo(X(v), Y(yv)) : ctx.moveTo(X(v), Y(yv)); pen = true; });
      if (s.fill) { ctx.lineTo(X(s.x[s.x.length - 1]), Y(Math.max(y0, 0))); ctx.lineTo(X(s.x[0]), Y(Math.max(y0, 0))); ctx.closePath(); ctx.fillStyle = s.fill; ctx.fill(); }
      else { ctx.strokeStyle = s.color || INK; ctx.lineWidth = s.width || 1.8; ctx.setLineDash(s.dash || []); ctx.globalAlpha = s.alpha || 1; ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1; }
      if (s.markers) s.x.forEach((v, i) => { if (s.y[i] == null) return; ctx.beginPath(); ctx.arc(X(v), Y(s.y[i]), 3, 0, 7); ctx.fillStyle = s.color || INK; ctx.fill(); });
    });
    (opts.vlines || []).forEach(l => { ctx.strokeStyle = l.color || INK; ctx.lineWidth = l.width || 1.2; ctx.setLineDash(l.dash || [5, 4]); ctx.beginPath(); ctx.moveTo(X(l.x), pad.t); ctx.lineTo(X(l.x), h - pad.b); ctx.stroke(); ctx.setLineDash([]);
      if (l.label) { ctx.fillStyle = l.color || INK; ctx.textAlign = "left"; ctx.fillText(l.label, X(l.x) + 4, pad.t + 11); } });
    (opts.hlines || []).forEach(l => { ctx.strokeStyle = l.color || INK; ctx.lineWidth = 1; ctx.setLineDash(l.dash || [3, 3]); ctx.beginPath(); ctx.moveTo(pad.l, Y(l.y)); ctx.lineTo(w - pad.r, Y(l.y)); ctx.stroke(); ctx.setLineDash([]);
      if (l.label) { ctx.fillStyle = l.color || INK; ctx.textAlign = "right"; ctx.fillText(l.label, w - pad.r - 4, Y(l.y) - 4); } });
    (opts.points || []).forEach(p => { ctx.beginPath(); ctx.arc(X(p.x), Y(p.y), p.r || 4.5, 0, 7); ctx.fillStyle = p.color || INK; ctx.fill(); ctx.strokeStyle = "#fff"; ctx.lineWidth = 1.5; ctx.stroke(); });
    ctx.restore();
    // legend
    const leg = opts.legend === false ? [] : [...(opts.series || []).filter(s => s.label), ...(opts.stacks && opts.stacks.labels ? opts.stacks.labels.map((l, j) => ({ label: l, color: opts.stacks.colors[j] })) : [])];
    if (leg.length && opts.legend !== false) {
      ctx.textAlign = "left"; let lxp = pad.l + 8, lyp = pad.t + 12; const maxw = w - pad.r - 8;
      const pos = opts.legendPos === "bottom-right";
      if (pos) { lyp = h - pad.b - 8 - 14 * Math.ceil(leg.length / 2); }
      leg.forEach(s => { const tw = ctx.measureText(s.label).width + 26; if (lxp + tw > maxw) { lxp = pad.l + 8; lyp += 14; }
        ctx.fillStyle = "rgba(255,255,255,.75)"; ctx.fillRect(lxp - 2, lyp - 9, tw, 13); ctx.fillStyle = s.color || INK; ctx.fillRect(lxp, lyp - 5, 14, 4);
        ctx.fillStyle = INK; ctx.fillText(s.label, lxp + 18, lyp); lxp += tw + 6; });
    }
    canvas._chart = { opts, X, Y, x0, x1, y0, y1, pad, w, h, lx };
    attachHover(canvas);
  }

  function attachHover(canvas) {
    if (canvas._hover) return; canvas._hover = true;
    let tip = canvas.parentElement.querySelector(".chart-tip");
    if (!tip) { tip = document.createElement("div"); tip.className = "chart-tip"; canvas.parentElement.appendChild(tip); }
    canvas.addEventListener("mousemove", e => {
      const c = canvas._chart; if (!c) return; const r = canvas.getBoundingClientRect(), mx = e.clientX - r.left;
      if (mx < c.pad.l || mx > c.w - c.pad.r) { tip.style.display = "none"; return; }
      const f = (mx - c.pad.l) / (c.w - c.pad.l - c.pad.r);
      const xv = c.opts.xlog ? Math.pow(10, c.lx(c.x0) + f * (c.lx(c.x1) - c.lx(c.x0))) : c.x0 + f * (c.x1 - c.x0);
      const lines = [`<b>${c.opts.xlabel || "x"}: ${fmt(xv)}</b>`];
      (c.opts.series || []).forEach(s => { if (!s.x.length) return; let k = 0, best = Infinity; s.x.forEach((v, i) => { const d = Math.abs(v - xv); if (d < best) { best = d; k = i; } });
        if (s.y[k] != null && (s.label || (c.opts.series.length === 1))) lines.push(`<span style="color:${s.color || INK}">●</span> ${s.label || c.opts.ylabel || "y"}: ${fmt(s.y[k])}`); });
      if (c.opts.stacks) { const { x, ys, labels, colors } = c.opts.stacks; let k = 0, best = Infinity; x.forEach((v, i) => { const d = Math.abs(v - xv); if (d < best) { best = d; k = i; } });
        ys.forEach((yv, j) => { if (yv[k] > 0.004) lines.push(`<span style="color:${colors[j]}">■</span> ${labels ? labels[j] : j}: ${(100 * yv[k]).toFixed(1)}%`); }); }
      tip.innerHTML = lines.slice(0, 12).join("<br>"); tip.style.display = "block";
      const left = Math.min(mx + 14, r.width - 170); tip.style.left = left + "px"; tip.style.top = "8px";
    });
    canvas.addEventListener("mouseleave", () => { tip.style.display = "none"; });
  }

  /* grouped/stacked bars: opts {categories, stacks:[{values, color, label}], ylabel, ylim, normalise} */
  function bars(canvas, opts) {
    const { ctx, w, h } = setup(canvas); const pad = { l: 46, r: 10, t: 10, b: 34 };
    const n = opts.categories.length, bw = (w - pad.l - pad.r) / n;
    const tot = opts.categories.map((_, i) => opts.stacks.reduce((a, s) => a + (s.values[i] || 0), 0));
    const ymax = opts.normalise ? 1 : (opts.ylim ? opts.ylim[1] : Math.max(...tot) * 1.08 || 1);
    const Y = v => h - pad.b - (h - pad.t - pad.b) * v / ymax;
    ctx.strokeStyle = GRID; ctx.fillStyle = MUTED; ctx.textAlign = "right";
    niceTicks(0, ymax, 4).forEach(v => { ctx.beginPath(); ctx.moveTo(pad.l, Y(v)); ctx.lineTo(w - pad.r, Y(v)); ctx.stroke(); ctx.fillText(opts.normalise ? Math.round(v * 100) + "%" : fmt(v), pad.l - 5, Y(v) + 4); });
    opts.categories.forEach((cat, i) => { let base = 0; opts.stacks.forEach(s => { let v = s.values[i] || 0; if (opts.normalise) v = tot[i] ? v / tot[i] : 0;
        ctx.fillStyle = s.color; ctx.fillRect(pad.l + i * bw + bw * 0.12, Y(base + v), bw * 0.76, Y(base) - Y(base + v)); base += v; });
      ctx.fillStyle = MUTED; ctx.textAlign = "center"; ctx.fillText(cat, pad.l + (i + 0.5) * bw, h - pad.b + 14); });
    if (opts.xlabel) { ctx.fillText(opts.xlabel, pad.l + (w - pad.l - pad.r) / 2, h - 4); }
    if (opts.ylabel) { ctx.save(); ctx.translate(12, pad.t + (h - pad.t - pad.b) / 2); ctx.rotate(-Math.PI / 2); ctx.fillText(opts.ylabel, 0, 0); ctx.restore(); }
  }

  return { draw, bars, fmt, niceTicks };
})();
