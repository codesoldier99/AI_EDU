// 第四幕 · 案例一：AI 算力中心 800G 光模块（计算内核，纯函数，Node 可测）
//
//   1. 主动耦合对准：高斯光束模场重叠 → 耦合效率；三种对准策略比步数
//   2. 光纤端面判定：按 IEC 61300-3-35 单模 PC 端面分区规则（教学简化版）判合格 / 清洁后复检 / 报废
//   3. 链路眼图：耦合损耗 + 端面损耗 + 回波反射噪声 → PAM4 眼图张开度与误码率
//
// 所有判定由本文件的确定性规则给出；界面上的“AI 搜索”只是一种对准策略，结果同样可复算。

import { rng as makeRng } from '../rng.js';

export const dB = (eta) => -10 * Math.log10(Math.max(1e-12, eta));
export const fromDb = (d) => Math.pow(10, -d / 10);

// ---------------- 1. 耦合效率 ----------------
// 单模光纤 1310 nm 模场直径约 9.2 µm（模场半径 w ≈ 4.6 µm）
export const FIBER = { lambdaUm: 1.31, wUm: 4.6 };

// 两束高斯光的功率耦合效率（近似把横向、轴向、角度三项相乘）
//   横向偏移 d：η = (2w1w2/(w1²+w2²))² · exp(−2d²/(w1²+w2²))
//   轴向间距 z：等效为模场失配，η = 1 / (1 + (λz / (2π w²))²)   （同腰斑时的解析式）
//   角度 θ：    η = exp(−(π w θ / λ)²)
export function coupling({ dx = 0, dy = 0, dz = 0, tx = 0, ty = 0 }, { w1 = FIBER.wUm, w2 = FIBER.wUm, lambdaUm = FIBER.lambdaUm } = {}) {
  const s2 = w1 * w1 + w2 * w2;
  const mis = ((2 * w1 * w2) / s2) ** 2;
  const lat = Math.exp((-2 * (dx * dx + dy * dy)) / s2);
  const w = Math.sqrt(w1 * w2);
  const ax = 1 / (1 + ((lambdaUm * dz) / (2 * Math.PI * w * w)) ** 2);
  const th = Math.hypot(tx, ty) * 1e-3; // mrad → rad
  const ang = Math.exp(-(((Math.PI * w * th) / lambdaUm) ** 2));
  return mis * lat * ax * ang;
}

// 对准实验：隐藏的最佳位置（每个学生不同，按种子确定），功率计读数带噪声
export function makeAlignTask(seed = 1) {
  const r = makeRng(seed * 977 + 13);
  return { seed, ox: (r() - 0.5) * 24, oy: (r() - 0.5) * 24, noise: 0.004 };
}
export function readPower(task, x, y, k = 0) {
  const eta = coupling({ dx: x - task.ox, dy: y - task.oy });
  // 噪声按读数序号确定，保证同一策略可复算
  const r = makeRng(task.seed * 7919 + k * 31 + 1);
  return Math.max(0, eta + (r() - 0.5) * 2 * task.noise);
}

// 三种策略：都从 (0,0) 出发，直到读数 ≥ 目标（默认 0.9，即损耗 < 0.46 dB）
// 返回 { path:[{x,y,p}], steps, found }
export function alignRaster(task, { range = 16, step = 1, target = 0.9, maxSteps = 2000 } = {}) {
  const path = []; let k = 0;
  for (let y = -range; y <= range; y += step) {
    const row = [];
    for (let x = -range; x <= range; x += step) row.push(x);
    if (Math.round((y + range) / step) % 2) row.reverse(); // 蛇形扫描
    for (const x of row) {
      const p = readPower(task, x, y, k++); path.push({ x, y, p });
      if (p >= target) return { path, steps: k, found: true };
      if (k >= maxSteps) return { path, steps: k, found: false };
    }
  }
  return { path, steps: k, found: false };
}

// 爬山法：轴向交替试探，步长逐级减半（产线常用的“坐标上升”）
export function alignHill(task, { step0 = 4, target = 0.9, maxSteps = 600 } = {}) {
  const path = []; let k = 0; let x = 0, y = 0, step = step0;
  let p = readPower(task, x, y, k++); path.push({ x, y, p });
  // 起点在光斑之外时读数几乎为 0，梯度看不见：先做螺旋粗搜，直到见到光
  let a = 0, rad = 0;
  while (p < 0.02 && k < maxSteps) {
    a += 0.9; rad = 1.2 * a / (2 * Math.PI) * step0;
    x = rad * Math.cos(a); y = rad * Math.sin(a);
    p = readPower(task, x, y, k++); path.push({ x, y, p });
  }
  while (k < maxSteps && p < target && step > 0.05) {
    let moved = false;
    for (const [ux, uy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + ux * step, ny = y + uy * step;
      const np = readPower(task, nx, ny, k++); path.push({ x: nx, y: ny, p: np });
      if (np > p) { x = nx; y = ny; p = np; moved = true; break; }
      if (k >= maxSteps) break;
    }
    if (!moved) step /= 2;
  }
  return { path, steps: k, found: p >= target };
}

// AI 搜索（模型拟合）：先在稀疏点上读数，用“对数读数是二次曲面”拟合出高斯峰的中心，直接跳过去；
// 再在新中心附近补点重拟合。这是贝叶斯优化 / 代理模型思想的最小可解释版本。
export function alignModel(task, { target = 0.9, maxSteps = 200 } = {}) {
  const path = []; let k = 0;
  const probe = (x, y) => { const p = readPower(task, x, y, k++); path.push({ x, y, p }); return p; };
  // 第 1 轮：按六边形取 7 个点（间距≈模场直径，保证总有点“看见光”），找最亮点
  let best = { x: 0, y: 0, p: -1 };
  for (const ring of [0, 7, 14]) {
    const n = ring ? 6 * (ring / 7) : 1;
    for (let i = 0; i < n; i++) { const a = (i / n) * 2 * Math.PI; const x = ring * Math.cos(a), y = ring * Math.sin(a); const p = probe(x, y); if (p > best.p) best = { x, y, p }; }
    if (best.p > 0.05) break; // 已经看见光，不必铺满
  }
  let span = 4;
  for (let round = 0; round < 6 && k < maxSteps; round++) {
    // 在当前最亮点附近取 3×3，拟合 ln p = a + b x + c y + d (x²+y²)（等宽高斯）
    const pts = [];
    for (const dy of [-span, 0, span]) for (const dx of [-span, 0, span]) {
      const x = best.x + dx, y = best.y + dy; const p = probe(x, y); pts.push({ x, y, p });
      if (p > best.p) best = { x, y, p };
    }
    const fit = fitGaussian(pts.filter((q) => q.p > 0.01));
    if (fit) {
      const p = probe(fit.cx, fit.cy);
      if (p > best.p) best = { x: fit.cx, y: fit.cy, p };
    }
    if (best.p >= target) return { path, steps: k, found: true, best };
    span = Math.max(0.5, span / 2);
  }
  return { path, steps: k, found: best.p >= target, best };
}

// 最小二乘：ln p = a + b x + c y + d (x² + y²)，中心 = (−b/2d, −c/2d)
export function fitGaussian(pts) {
  if (pts.length < 4) return null;
  const A = [], B = [];
  for (const q of pts) { A.push([1, q.x, q.y, q.x * q.x + q.y * q.y]); B.push(Math.log(q.p)); }
  const sol = lstsq(A, B);
  if (!sol || sol[3] >= 0) return null; // 不是开口向下的峰
  return { cx: -sol[1] / (2 * sol[3]), cy: -sol[2] / (2 * sol[3]), w: Math.sqrt(-2 / sol[3]) };
}
function lstsq(A, b) {
  const n = A[0].length;
  const M = Array.from({ length: n }, () => new Array(n + 1).fill(0));
  for (let i = 0; i < A.length; i++) for (let r = 0; r < n; r++) { for (let c = 0; c < n; c++) M[r][c] += A[i][r] * A[i][c]; M[r][n] += A[i][r] * b[i]; }
  for (let c = 0; c < n; c++) {
    let piv = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    if (Math.abs(M[piv][c]) < 1e-12) return null;
    [M[c], M[piv]] = [M[piv], M[c]];
    for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  return M.map((row, i) => row[n] / row[i]);
}

// ---------------- 2. 光纤端面判定 ----------------
// 单模 PC 端面分区（直径，µm）：A 纤芯 0–25，B 包层 25–120，C 胶层 120–130，D 接触区 130–250
export const ZONES = [
  { key: 'A', name: '纤芯区', d0: 0, d1: 25 },
  { key: 'B', name: '包层区', d0: 25, d1: 120 },
  { key: 'C', name: '胶层区', d0: 120, d1: 130 },
  { key: 'D', name: '接触区', d0: 130, d1: 250 },
];
export function zoneAt(rUm) {
  const d = 2 * rUm;
  return ZONES.find((z) => d >= z.d0 && d < z.d1)?.key || 'out';
}

// 端面上的对象：scratch（划痕，宽 w、长 L）、pit（凹坑/缺陷，直径 d）、dust（可清洁的颗粒/油污，直径 d）
export function makeEndface(seed, { severity = 0.5 } = {}) {
  const r = makeRng(seed * 4241 + 5);
  const objs = [];
  const nDust = Math.max(0, Math.floor(r() * 3.2 + severity * 3) - 2);
  const nPit = Math.max(0, Math.floor(r() * 3 + severity * 3) - 1);
  const nScr = Math.max(0, Math.floor(r() * 1.6 + severity * 1.4) - 1);
  const place = (rmax) => { const a = r() * Math.PI * 2, rr = Math.sqrt(r()) * rmax; return { x: rr * Math.cos(a), y: rr * Math.sin(a) }; };
  for (let i = 0; i < nDust; i++) objs.push({ cls: 'dust', ...place(125), d: 2 + r() * 14 });
  for (let i = 0; i < nPit; i++) objs.push({ cls: 'pit', ...place(110), d: 0.8 + r() * r() * 9 });
  for (let i = 0; i < nScr; i++) {
    const p = place(90), ang = r() * Math.PI;
    objs.push({ cls: 'scratch', ...p, ang, L: 20 + r() * 90, w: 0.6 + r() * r() * 5 });
  }
  return { seed, objs };
}

// 划痕穿过哪些区：沿线段采样
function scratchZones(o) {
  const out = new Set();
  for (let t = -0.5; t <= 0.5; t += 0.02) out.add(zoneAt(Math.hypot(o.x + Math.cos(o.ang) * o.L * t, o.y + Math.sin(o.ang) * o.L * t)));
  return out;
}

// 判定：先看可清洁的污染（任何区出现都要求“清洁后复检”，污染不是缺陷，不能直接报废），
// 再按损伤（划痕、凹坑）逐区核对。返回 { verdict: 'pass'|'clean'|'fail', reasons:[] }
export function gradeEndface(face) {
  const reasons = [];
  const dmg = face.objs.filter((o) => o.cls !== 'dust');
  const dirt = face.objs.filter((o) => o.cls === 'dust' && zoneAt(Math.hypot(o.x, o.y)) !== 'out');
  let fail = false;
  const pitsB2to5 = dmg.filter((o) => o.cls === 'pit' && zoneAt(Math.hypot(o.x, o.y)) === 'B' && o.d >= 2 && o.d <= 5).length;
  for (const o of dmg) {
    if (o.cls === 'scratch') {
      const zs = scratchZones(o);
      if (zs.has('A')) { fail = true; reasons.push(`纤芯区有划痕（宽 ${o.w.toFixed(1)} µm）：A 区不允许任何划痕`); }
      else if (zs.has('B') && o.w > 3) { fail = true; reasons.push(`包层区划痕宽 ${o.w.toFixed(1)} µm > 3 µm`); }
    } else {
      const z = zoneAt(Math.hypot(o.x, o.y));
      if (z === 'A') { fail = true; reasons.push(`纤芯区有缺陷（Φ${o.d.toFixed(1)} µm）：A 区不允许任何缺陷`); }
      else if (z === 'B' && o.d > 5) { fail = true; reasons.push(`包层区缺陷 Φ${o.d.toFixed(1)} µm > 5 µm`); }
      else if (z === 'D' && o.d >= 10) { fail = true; reasons.push(`接触区缺陷 Φ${o.d.toFixed(1)} µm ≥ 10 µm`); }
    }
  }
  if (pitsB2to5 > 5) { fail = true; reasons.push(`包层区 2–5 µm 缺陷 ${pitsB2to5} 个 > 5 个`); }
  if (fail) return { verdict: 'fail', reasons };
  if (dirt.length) return { verdict: 'clean', reasons: [`端面有 ${dirt.length} 处可清洁污染：先清洁再复检，不能直接判废（污染≠损伤）`] };
  return { verdict: 'pass', reasons: ['各区均满足要求'] };
}
export const cleanFace = (face) => ({ ...face, objs: face.objs.filter((o) => o.cls !== 'dust') });

// 端面对链路的影响：落在模场内的散射体按面积比例造成插损与回波
export function endfaceOptics(face) {
  const w = FIBER.wUm;
  let block = 0;
  for (const o of face.objs) {
    if (o.cls === 'scratch') {
      for (let t = -0.5; t <= 0.5; t += 0.01) {
        const x = o.x + Math.cos(o.ang) * o.L * t, y = o.y + Math.sin(o.ang) * o.L * t;
        block += (o.w * o.L * 0.01) * (2 / (Math.PI * w * w)) * Math.exp((-2 * (x * x + y * y)) / (w * w));
      }
    } else {
      const area = (Math.PI * o.d * o.d) / 4;
      block += area * (2 / (Math.PI * w * w)) * Math.exp((-2 * (o.x * o.x + o.y * o.y)) / (w * w)) * (o.cls === 'dust' ? 1 : 0.6);
    }
  }
  block = Math.min(0.95, block);
  const ilDb = dB(1 - block);
  // 回波损耗：干净 PC 端面反射约 1e-5（50 dB）；挡光部分约有 2% 被散射回纤芯
  const rlDb = 10 * Math.log10(1 / (1e-5 + block * 0.02));
  return { block, ilDb, rlDb };
}

// ---------------- 3. PAM4 眼图 ----------------
// 100G/通道 PAM4（53.125 GBd）。接收光功率 = 发射 − 耦合损耗 − 端面损耗 − 链路余量；
// 噪声 = 接收机热噪声（与光功率无关）+ 回波多径干扰（随回波损耗增大）。
export const LINK = { txDbm: 2.0, fiberDb: 1.5, sensDbm: -6.5, baud: 53.125e9, fecBer: 2.4e-4 };

export function linkBudget({ couplingEta = 1, ilDb = 0, rlDb = 50 } = {}) {
  const rx = LINK.txDbm - LINK.fiberDb - dB(couplingEta) - ilDb;
  const rxMw = Math.pow(10, rx / 10);
  const sigTh = 0.022;                       // 热噪声（归一化到 1 mW 时的眼高）
  const mpi = Math.pow(10, -rlDb / 20) * 1.8; // 反射多径干扰，正比于反射场幅度
  const sigma = Math.sqrt((sigTh / rxMw) ** 2 + mpi ** 2);
  // 4 电平均匀间隔，相邻电平间距 1/3；每个判决门限的 Q = (1/6)/σ
  const Q = 1 / 6 / sigma;
  const ser = 1.5 * erfc(Q / Math.SQRT2);    // PAM4：3/4 × 2 × Q 函数
  const ber = ser / 2;                        // 格雷码：一个符号错大多只错 1 比特
  return { rxDbm: rx, sigma, Q, ber, ok: ber < LINK.fecBer, eyeOpen: Math.max(0, 1 / 3 - 6 * sigma) * 3 };
}

// 生成眼图轨迹（每条 2 个符号周期，32 点/符号），带宽受限 + 噪声
export function eyeTraces(budget, seed = 3, n = 160) {
  const r = makeRng(seed * 61 + 9);
  const g = () => { let u = 0; for (let i = 0; i < 6; i++) u += r(); return (u - 3) / Math.sqrt(0.5); };
  const S = 32, out = [];
  let prev = Math.floor(r() * 4), y = prev / 3;
  for (let k = 0; k < n; k++) {
    const syms = [Math.floor(r() * 4), Math.floor(r() * 4), Math.floor(r() * 4)];
    const pts = [];
    for (let s = 0; s < 3; s++) {
      for (let i = 0; i < S; i++) {
        y += (syms[s] / 3 - y) * 0.16; // 一阶低通（发射机 + 接收机带宽）
        if (s >= 1) pts.push(y + g() * budget.sigma * 0.6);
      }
    }
    prev = syms[2];
    out.push(pts.slice(S / 2, S / 2 + 2 * S));
  }
  return out;
}

export function erfc(x) {
  // Abramowitz–Stegun 7.1.26，误差 < 1.5e-7
  const z = Math.abs(x), t = 1 / (1 + 0.5 * z);
  const r = t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
  return x >= 0 ? r : 2 - r;
}
