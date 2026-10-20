// 第四幕 · 案例三：低轨星座星间激光通信（计算内核，纯函数，Node 可测）
//
//   1. 星座几何：Walker 星座（P 个轨道面 × S 颗/面），圆轨道，求任意时刻位置与速度、星间距离、是否被地球遮挡
//   2. 链路预算：发射/接收口径增益、自由空间损耗、高斯光束指向损耗 → 接收功率、误码率
//   3. 超前瞄准角：光飞过去的这段时间里对方已经移动了，必须“瞄准对方将要到的位置”，θ = 2·v⊥ / c
//   4. 平台抖动：反作用轮谐波 + 宽带噪声；快反镜闭环抑制低频，AI（自回归预测）补偿控制延迟

import { rng as makeRng } from '../rng.js';

export const RE = 6371;          // 地球半径 km
export const MU = 398600.4418;   // km³/s²
export const C = 299792.458;     // km/s
const D2R = Math.PI / 180;

// ---------------- 1. 星座几何 ----------------
export const DEFAULT_CONST = { planes: 8, perPlane: 12, altKm: 550, incDeg: 53, phasing: 1 };

export function period(altKm) { const a = RE + altKm; return 2 * Math.PI * Math.sqrt((a * a * a) / MU); }

// 第 p 个轨道面第 s 颗星在 t 秒时的位置 / 速度（地心惯性系，km、km/s）
export function satState(p, s, t, c = DEFAULT_CONST) {
  const a = RE + c.altKm;
  const n = Math.sqrt(MU / (a * a * a));
  const raan = (2 * Math.PI * p) / c.planes;
  const u = (2 * Math.PI * s) / c.perPlane + (2 * Math.PI * c.phasing * p) / (c.planes * c.perPlane) + n * t;
  const inc = c.incDeg * D2R;
  const cu = Math.cos(u), su = Math.sin(u), cO = Math.cos(raan), sO = Math.sin(raan), ci = Math.cos(inc), si = Math.sin(inc);
  const pos = [a * (cO * cu - sO * su * ci), a * (sO * cu + cO * su * ci), a * su * si];
  const v = a * n;
  const vel = [v * (-cO * su - sO * cu * ci), v * (-sO * su + cO * cu * ci), v * cu * si];
  return { pos, vel };
}

export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const norm = (a) => Math.sqrt(dot(a, a));

// 视线是否擦过大气层（地表 + 80 km 以内视为遮挡）
export function lineOfSight(p1, p2, marginKm = 80) {
  const d = sub(p2, p1); const L2 = dot(d, d);
  const t = Math.max(0, Math.min(1, -dot(p1, d) / L2));
  const closest = [p1[0] + d[0] * t, p1[1] + d[1] * t, p1[2] + d[2] * t];
  return norm(closest) > RE + marginKm;
}

// 每颗星的 4 条典型链路：同轨前后 2 条 + 左右相邻轨道面各 1 条
export function linkPairs(c = DEFAULT_CONST) {
  const out = [];
  for (let p = 0; p < c.planes; p++) for (let s = 0; s < c.perPlane; s++) {
    out.push({ a: [p, s], b: [p, (s + 1) % c.perPlane], kind: 'intra' });
    if (p + 1 < c.planes) out.push({ a: [p, s], b: [p + 1, s], kind: 'cross' });
  }
  return out;
}

// 两星之间的几何：距离、相对横向速度、超前瞄准角
export function linkGeometry(a, b, t, c = DEFAULT_CONST) {
  const A = satState(a[0], a[1], t, c), B = satState(b[0], b[1], t, c);
  const r = sub(B.pos, A.pos); const R = norm(r); const u = r.map((x) => x / R);
  const vRel = sub(B.vel, A.vel);
  const vPerp = sub(vRel, u.map((x) => x * dot(vRel, u)));
  const pointAheadUrad = ((2 * norm(vPerp)) / C) * 1e6;
  return { R, vPerpKms: norm(vPerp), pointAheadUrad, los: lineOfSight(A.pos, B.pos) };
}

// ---------------- 2. 链路预算 ----------------
// 高斯光束：腰斑 w0 = D/2 → 远场发散半角 θ = λ/(π w0)，轴上增益 G = 8/θ²（相对各向同性）
export const DEFAULT_TERM = { ptW: 1.0, dTxMm: 80, dRxMm: 80, lambdaNm: 1550, etaTx: 0.7, etaRx: 0.6, sensDbm: -45, rateGbps: 10 };

export function divergenceUrad(dMm, lambdaNm) { const w0 = (dMm / 2) * 1e-3; return ((lambdaNm * 1e-9) / (Math.PI * w0)) * 1e6; }

export function linkBudget(Rkm, pointErrUrad = 0, term = DEFAULT_TERM) {
  const lam = term.lambdaNm * 1e-9, R = Rkm * 1e3;
  const th = divergenceUrad(term.dTxMm, term.lambdaNm) * 1e-6;
  const Gt = 8 / (th * th);
  const Gr = ((Math.PI * term.dRxMm * 1e-3) / lam) ** 2;
  const fspl = (lam / (4 * Math.PI * R)) ** 2;
  const Lp = Math.exp((-2 * (pointErrUrad * 1e-6) ** 2) / (th * th)); // 高斯光束偏离轴线的强度衰减
  const prW = term.ptW * term.etaTx * term.etaRx * Gt * Gr * fspl * Lp;
  const prDbm = 10 * Math.log10(prW * 1e3);
  const marginDb = prDbm - term.sensDbm;
  // 灵敏度处 BER = 1e-9（Q = 6）；Q 与接收功率近似成正比（热噪声受限）
  const Q = 6 * Math.pow(10, marginDb / 10);
  const ber = 0.5 * erfc(Q / Math.SQRT2);
  const spotM = 2 * th * R; // 到达对方时的光斑直径（1/e²）
  return { thetaUrad: th * 1e6, GtDb: 10 * Math.log10(Gt), GrDb: 10 * Math.log10(Gr), fsplDb: 10 * Math.log10(fspl), LpDb: 10 * Math.log10(Lp), prDbm, marginDb, ber, spotM };
}

// ---------------- 4. 平台抖动与指向控制 ----------------
// 生成 duration 秒、采样率 fs 的抖动（µrad）：反作用轮 37 Hz 与 74 Hz 谐波 + 低频漂移 + 白噪声
export function jitterSeries({ rmsUrad = 8, fs = 1000, duration = 2, seed = 5 } = {}) {
  const r = makeRng(seed * 911 + 3);
  const n = Math.round(fs * duration);
  const g = () => { let u = 0; for (let i = 0; i < 6; i++) u += r(); return (u - 3) * Math.SQRT2; };
  const x = new Float64Array(n);
  let drift = 0;
  const ph1 = r() * 6.28, ph2 = r() * 6.28;
  for (let i = 0; i < n; i++) {
    const t = i / fs;
    drift = 0.995 * drift + g() * 0.25;
    x[i] = 0.7 * Math.sin(2 * Math.PI * 37 * t + ph1) + 0.35 * Math.sin(2 * Math.PI * 74 * t + ph2) + 0.12 * drift + 0.12 * g();
  }
  const rms = Math.sqrt(x.reduce((s, v) => s + v * v, 0) / n);
  for (let i = 0; i < n; i++) x[i] *= rmsUrad / rms;
  return x;
}

// 快反镜（FSM）闭环：测量有 delay 个采样的延迟，按带宽 bwHz 的一阶跟踪去抵消抖动。
// 残差 = 抖动 − 镜子位置。predictor 可选：用过去 order 个“延迟后的测量”预测当前抖动（AI 前馈）
export function fsmResidual(x, { fs = 1000, bwHz = 40, delay = 3, predictor = null } = {}) {
  const n = x.length; const res = new Float64Array(n);
  const k = 1 - Math.exp((-2 * Math.PI * bwHz) / fs);
  let mirror = 0;
  for (let i = 0; i < n; i++) {
    let target;
    if (i - delay < 0) target = 0;
    else if (predictor && i - delay - predictor.order >= 0) {
      // 用到 i−delay 为止的历史，递推预测 delay 步之后（即“现在”）的抖动
      const hist = Array.from(x.subarray(i - delay - predictor.order + 1, i - delay + 1));
      for (let s = 0; s < delay; s++) hist.push(arPredict(predictor, hist));
      target = hist[hist.length - 1];
    } else target = x[i - delay];
    mirror += k * (target - mirror);
    res[i] = x[i] - mirror;
  }
  return res;
}

// 自回归 AR(p) 模型最小二乘拟合：x[t] ≈ Σ a_j · x[t−j]
export function fitAR(x, order = 12, n = 600) {
  const rows = [], b = [];
  for (let t = order; t < Math.min(x.length, n + order); t++) { rows.push(Array.from({ length: order }, (_, j) => x[t - 1 - j])); b.push(x[t]); }
  const A = Array.from({ length: order }, () => new Array(order + 1).fill(0));
  for (let i = 0; i < rows.length; i++) for (let r = 0; r < order; r++) { for (let c = 0; c < order; c++) A[r][c] += rows[i][r] * rows[i][c]; A[r][order] += rows[i][r] * b[i]; }
  for (let r = 0; r < order; r++) A[r][r] += 1e-6; // 轻微正则，防病态
  for (let c = 0; c < order; c++) {
    let piv = c; for (let r = c + 1; r < order; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
    [A[c], A[piv]] = [A[piv], A[c]];
    for (let r = 0; r < order; r++) if (r !== c) { const f = A[r][c] / A[c][c]; for (let k = c; k <= order; k++) A[r][k] -= f * A[c][k]; }
  }
  return { order, a: A.map((row, i) => row[order] / row[i]) };
}
export function arPredict(m, hist) {
  let s = 0; for (let j = 0; j < m.order; j++) s += m.a[j] * hist[hist.length - 1 - j];
  return s;
}

export const rmsOf = (x, from = 0) => { let s = 0; for (let i = from; i < x.length; i++) s += x[i] * x[i]; return Math.sqrt(s / Math.max(1, x.length - from)); };

// 中断比例：指向误差导致接收功率低于灵敏度的时间占比
export function outageFraction(residual, Rkm, term = DEFAULT_TERM, biasUrad = 0, from = 0) {
  let bad = 0;
  for (let i = from; i < residual.length; i++) if (linkBudget(Rkm, Math.abs(residual[i]) + biasUrad, term).marginDb < 0) bad++;
  return bad / Math.max(1, residual.length - from);
}

export function erfc(x) {
  const z = Math.abs(x), t = 1 / (1 + 0.5 * z);
  const r = t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
  return x >= 0 ? r : 2 - r;
}
