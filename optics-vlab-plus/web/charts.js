// 极简绘图：仪表曲线、标定带、损失曲线、代价曲线共用。只画，不算。

export function plot(canvas, opt) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  const dpr = W / Math.max(1, canvas.getBoundingClientRect().width || W);
  const f = (px) => px * dpr;
  ctx.clearRect(0, 0, W, H);
  const pad = { l: f(46), r: f(14), t: f(opt.title ? 26 : 12), b: f(30) };
  const [x0, x1] = opt.x, [y0, y1] = opt.y;
  const X = (x) => pad.l + ((x - x0) / (x1 - x0)) * (W - pad.l - pad.r);
  const Y = (y) => H - pad.b - ((y - y0) / (y1 - y0)) * (H - pad.t - pad.b);
  ctx.font = `${f(11)}px ui-monospace, Menlo, monospace`;
  // 网格
  ctx.strokeStyle = 'rgba(148,163,184,.14)'; ctx.lineWidth = 1; ctx.fillStyle = '#6b7a90';
  const nt = 5;
  for (let i = 0; i <= nt; i++) {
    const xv = x0 + ((x1 - x0) * i) / nt, yv = y0 + ((y1 - y0) * i) / nt;
    ctx.beginPath(); ctx.moveTo(X(xv), pad.t); ctx.lineTo(X(xv), H - pad.b); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(pad.l, Y(yv)); ctx.lineTo(W - pad.r, Y(yv)); ctx.stroke();
    ctx.textAlign = 'center'; ctx.fillText(fmt(xv), X(xv), H - pad.b + f(14));
    ctx.textAlign = 'right'; ctx.fillText(fmt(yv), pad.l - f(5), Y(yv) + f(4));
  }
  if (opt.title) { ctx.textAlign = 'left'; ctx.fillStyle = '#9aa8bd'; ctx.font = `${f(12)}px system-ui, sans-serif`; ctx.fillText(opt.title, pad.l, f(16)); }
  if (opt.xlabel) { ctx.textAlign = 'right'; ctx.fillStyle = '#6b7a90'; ctx.font = `${f(11)}px system-ui, sans-serif`; ctx.fillText(opt.xlabel, W - pad.r, H - f(4)); }
  if (opt.ylabel) { ctx.textAlign = 'left'; ctx.fillStyle = '#6b7a90'; ctx.font = `${f(11)}px system-ui, sans-serif`; ctx.fillText(opt.ylabel, f(4), pad.t - f(4) > f(10) ? pad.t - f(4) : f(10)); }
  ctx.save();
  ctx.beginPath(); ctx.rect(pad.l, pad.t, W - pad.l - pad.r, H - pad.t - pad.b); ctx.clip();
  for (const b of opt.bands || []) {
    ctx.fillStyle = b.color || 'rgba(56,189,248,.18)';
    ctx.beginPath();
    b.pts.forEach(([x, lo], i) => (i ? ctx.lineTo(X(x), Y(lo)) : ctx.moveTo(X(x), Y(lo))));
    for (let i = b.pts.length - 1; i >= 0; i--) ctx.lineTo(X(b.pts[i][0]), Y(b.pts[i][2]));
    ctx.closePath(); ctx.fill();
  }
  for (const s of opt.series || []) {
    if (s.gradientFill) {
      // 光谱填充：按 x（波长）上色
      for (let i = 1; i < s.pts.length; i++) {
        const [xa, ya] = s.pts[i - 1], [xb, yb] = s.pts[i];
        ctx.fillStyle = s.gradientFill((xa + xb) / 2);
        ctx.beginPath(); ctx.moveTo(X(xa), Y(y0)); ctx.lineTo(X(xa), Y(ya)); ctx.lineTo(X(xb), Y(yb)); ctx.lineTo(X(xb), Y(y0)); ctx.closePath(); ctx.fill();
      }
    }
    ctx.strokeStyle = s.color || '#5eead4'; ctx.lineWidth = f(s.width || 1.6);
    ctx.setLineDash(s.dash ? s.dash.map(f) : []);
    ctx.beginPath();
    s.pts.forEach(([x, y], i) => (i ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y))));
    ctx.stroke();
    ctx.setLineDash([]);
  }
  for (const m of opt.points || []) {
    ctx.fillStyle = m.color || '#fbbf24';
    ctx.beginPath(); ctx.arc(X(m.x), Y(m.y), f(m.r || 4), 0, Math.PI * 2); ctx.fill();
  }
  for (const v of opt.vlines || []) {
    ctx.strokeStyle = v.color || '#fbbf24'; ctx.lineWidth = f(1.2); ctx.setLineDash(v.dash ? v.dash.map(f) : [f(4), f(3)]);
    ctx.beginPath(); ctx.moveTo(X(v.x), pad.t); ctx.lineTo(X(v.x), H - pad.b); ctx.stroke(); ctx.setLineDash([]);
    if (v.label) { ctx.fillStyle = v.color || '#fbbf24'; ctx.textAlign = 'left'; ctx.font = `${f(11)}px system-ui, sans-serif`; ctx.fillText(v.label, X(v.x) + f(4), pad.t + f(12)); }
  }
  ctx.restore();
  if (opt.legend) {
    let lx = W - pad.r; ctx.font = `${f(11)}px system-ui, sans-serif`; ctx.textAlign = 'right';
    for (const [label, color] of opt.legend.slice().reverse()) {
      ctx.fillStyle = color; ctx.fillText('● ' + label, lx, f(16));
      lx -= ctx.measureText('● ' + label).width + f(12);
    }
  }
  return { X, Y };
}

function fmt(v) {
  const a = Math.abs(v);
  if (a >= 1000) return v.toFixed(0);
  if (a >= 100) return v.toFixed(0);
  if (a >= 10) return v.toFixed(1);
  if (a >= 1) return v.toFixed(2);
  return v.toFixed(3);
}
