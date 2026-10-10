// 光学内核：色散、棱镜偏折、色散物镜焦移、共聚焦轴向响应、回光光谱与峰值提取
// 纯函数、无 DOM 依赖，可在 Node 中单测。长度单位：波长用 nm，几何用 µm（除非注明）。

import { rng as makeRng, gauss } from './rng.js';

// Sellmeier 系数（λ 以 µm 计）。均为公开玻璃库数据。
export const GLASS = {
  'N-BK7':  { name: 'N-BK7（冕牌）',   B: [1.03961212, 0.231792344, 1.01046945], C: [0.00600069867, 0.0200179144, 103.560653] },
  'N-F2':   { name: 'N-F2（火石）',    B: [1.39757037, 0.159201403, 1.2686543],  C: [0.00995906143, 0.0546931752, 119.248346] },
  'N-SF11': { name: 'N-SF11（重火石）', B: [1.73759695, 0.313747346, 1.89878101], C: [0.013188707, 0.0623068142, 155.23629] },
  'F-SILICA': { name: '熔融石英',      B: [0.6961663, 0.4079426, 0.8974794],     C: [0.0684043 ** 2, 0.1162414 ** 2, 9.896161 ** 2] },
};

export const LAMBDA_MIN = 400;
export const LAMBDA_MAX = 700;

// 折射率 n(λ)，λ 单位 nm
export function refractiveIndex(glassKey, lambdaNm) {
  const g = GLASS[glassKey];
  if (!g) throw new Error(`未知玻璃: ${glassKey}`);
  const l2 = (lambdaNm / 1000) ** 2;
  let s = 1;
  for (let i = 0; i < 3; i++) s += (g.B[i] * l2) / (l2 - g.C[i]);
  return Math.sqrt(s);
}

// 阿贝数 Vd = (nd − 1)/(nF − nC)
export function abbeNumber(glassKey) {
  const nd = refractiveIndex(glassKey, 587.56);
  const nF = refractiveIndex(glassKey, 486.13);
  const nC = refractiveIndex(glassKey, 656.27);
  return (nd - 1) / (nF - nC);
}

const deg = (r) => (r * 180) / Math.PI;
const rad = (d) => (d * Math.PI) / 180;

// 棱镜偏折：顶角 apexDeg，入射角 incDeg（相对第一面法线）
// 返回偏向角（度）；发生全反射时返回 null
export function prismDeviation(glassKey, lambdaNm, incDeg, apexDeg = 60) {
  const n = refractiveIndex(glassKey, lambdaNm);
  const t1 = rad(incDeg);
  const t2 = Math.asin(Math.sin(t1) / n);
  const t3 = rad(apexDeg) - t2;
  const s4 = n * Math.sin(t3);
  if (Math.abs(s4) > 1) return null;
  return deg(t1 + Math.asin(s4) - rad(apexDeg));
}

// 色散角：400 nm 与 700 nm 的偏向角之差
export function prismSpread(glassKey, incDeg, apexDeg = 60) {
  const a = prismDeviation(glassKey, LAMBDA_MIN, incDeg, apexDeg);
  const b = prismDeviation(glassKey, LAMBDA_MAX, incDeg, apexDeg);
  if (a == null || b == null) return null;
  return a - b;
}

// 色散物镜：薄透镜，设计焦距 fdMm 在 d 线（587.56 nm）
// f(λ) = fd · (nd − 1)/(n(λ) − 1)，返回 µm
export function focalLengthUm(glassKey, lambdaNm, fdMm) {
  const nd = refractiveIndex(glassKey, 587.56);
  return (fdMm * 1000 * (nd - 1)) / (refractiveIndex(glassKey, lambdaNm) - 1);
}

// 焦面相对 550 nm 的轴向位置（µm）。蓝光焦距短 → 焦点更靠近物镜。
// 约定 z 轴向上为正、样品表面高度 h：焦面高度 = −(f(λ) − f(550))，即蓝光焦面最高。
export function focalPlaneZ(glassKey, lambdaNm, fdMm) {
  return -(focalLengthUm(glassKey, lambdaNm, fdMm) - focalLengthUm(glassKey, 550, fdMm));
}

// 轴向测量量程（µm）：400 与 700 nm 焦面之距
export function axialRange(glassKey, fdMm) {
  return focalPlaneZ(glassKey, LAMBDA_MIN, fdMm) - focalPlaneZ(glassKey, LAMBDA_MAX, fdMm);
}

// 横向分辨率（共聚焦判据）d = 0.44 λ / NA，返回 µm
export function lateralResolutionUm(lambdaNm, na) {
  return (0.44 * lambdaNm) / 1000 / na;
}

// 理想点针孔的轴向半高全宽（µm）。I(u)=[sin(u/4)/(u/4)]²，半高处 u/4≈1.3916
export function axialFwhmUm(lambdaNm, na) {
  const alpha = Math.asin(Math.min(na, 0.999));
  const s = Math.sin(alpha / 2) ** 2;
  const uHalf = 4 * 1.39156;
  return (2 * uHalf * (lambdaNm / 1000)) / (8 * Math.PI * s);
}

// 有限针孔（以艾里单位 AU 计）的近似：响应展宽 √(1+p²)，透过率 1−exp(−2p²)
// 这是教学用近似模型：小针孔逼近理想共聚焦，大针孔失去层析能力但信号强。
export function pinholeFactors(pinholeAU) {
  const p = Math.max(0.05, pinholeAU);
  return { broaden: Math.sqrt(1 + p * p), throughput: 1 - Math.exp(-2 * p * p) };
}

// 共聚焦轴向响应：离焦量 dzUm
export function axialResponse(dzUm, lambdaNm, na, pinholeAU = 0.5) {
  const fwhm = axialFwhmUm(lambdaNm, na) * pinholeFactors(pinholeAU).broaden;
  // 以 sinc² 形状、按展宽后的 FWHM 缩放
  const x = (1.39156 * 2 * dzUm) / fwhm;
  if (Math.abs(x) < 1e-9) return 1;
  const v = Math.sin(x) / x;
  return v * v;
}

// 白光 LED 光谱（蓝光芯片 + 荧光粉），归一化到峰值 1
export function sourceSpectrum(lambdaNm, aging = 0) {
  const blue = Math.exp(-0.5 * ((lambdaNm - 450) / 11) ** 2);
  const phos = 0.85 * Math.exp(-0.5 * ((lambdaNm - 565) / 55) ** 2);
  // 老化：荧光粉衰减、蓝峰红移
  const blueAged = Math.exp(-0.5 * ((lambdaNm - 450 - 2 * aging) / 11) ** 2);
  return (1 - aging) * (blue + phos) + aging * (0.8 * blueAged + 0.5 * phos);
}

export const DEFAULT_PROBE = { glass: 'N-SF11', fdMm: 4, na: 0.5, pinholeAU: 0.5, exposure: 1, aging: 0, driftUm: 0 };

// "真机"与设计值的偏差：焦距制造公差 +1.2%、装调零点偏移 3.5 µm。学生看不到，标定要把它找出来。
// 这正是"为什么出厂必须标定"：按设计公式直接换算，会差出几个微米。
export function asBuilt(probe) {
  return { ...probe, fdMm: probe.fdMm * 1.012, driftUm: (probe.driftUm || 0) + 3.5 };
}

// 设计先验：按名义参数，台面高度 z 处理论峰值波长（超量程时夹到端点）
export function nominalLambda(zUm, probe = DEFAULT_PROBE) {
  const nominal = { ...probe, driftUm: 0 };
  const lim = heightLimits(nominal);
  const zc = Math.min(lim.max - 1e-6, Math.max(lim.min + 1e-6, zUm));
  return trueWavelengthAt(zc, nominal);
}

// 表面高度 hUm 处的回光光谱。返回 { lambdas, counts }，步长 0.5 nm
export function returnSpectrum(hUm, probe = DEFAULT_PROBE, seed = 1) {
  const r = makeRng(seed);
  const { glass, fdMm, na, pinholeAU, exposure = 1, aging = 0, driftUm = 0 } = probe;
  const { throughput } = pinholeFactors(pinholeAU);
  const lambdas = [];
  const counts = [];
  const full = 4000 * exposure * throughput;
  for (let l = LAMBDA_MIN; l <= LAMBDA_MAX; l += 0.5) {
    const dz = hUm + driftUm - focalPlaneZ(glass, l, fdMm);
    const signal = full * sourceSpectrum(l, aging) * axialResponse(dz, l, na, pinholeAU);
    // 散粒噪声 + 读出噪声 + 杂散光底
    const background = 20 * exposure;
    const mean = signal + background;
    const noisy = mean + gauss(r) * Math.sqrt(mean) + gauss(r) * 6;
    lambdas.push(l);
    counts.push(Math.max(0, noisy));
  }
  return { lambdas, counts };
}

// 峰值波长提取：先扣除光源谱形（参考谱归一），再取峰值附近 50% 以上的质心
export function peakWavelength(spec, probe = DEFAULT_PROBE) {
  const { lambdas, counts } = spec;
  const norm = counts.map((c, i) => c / Math.max(0.05, sourceSpectrum(lambdas[i], probe.aging || 0)));
  let im = 0;
  for (let i = 1; i < norm.length; i++) if (norm[i] > norm[im]) im = i;
  const base = Math.min(...norm);
  const half = base + 0.5 * (norm[im] - base);
  let sw = 0, swl = 0;
  for (let i = im; i >= 0 && norm[i] >= half; i--) { sw += norm[i] - half; swl += (norm[i] - half) * lambdas[i]; }
  for (let i = im + 1; i < norm.length && norm[i] >= half; i++) { sw += norm[i] - half; swl += (norm[i] - half) * lambdas[i]; }
  const snr = (norm[im] - base) / Math.max(1, Math.sqrt(Math.abs(base)) + 1);
  return { lambda: sw > 0 ? swl / sw : lambdas[im], snr, peakIndex: im };
}

// 物理真值：高度 h 处理论峰值波长（二分求解 focalPlaneZ(λ) = h + drift）
export function trueWavelengthAt(hUm, probe = DEFAULT_PROBE) {
  const target = hUm + (probe.driftUm || 0);
  let lo = LAMBDA_MIN, hi = LAMBDA_MAX;
  const f = (l) => focalPlaneZ(probe.glass, l, probe.fdMm) - target; // 随 λ 单调递减
  if (f(lo) < 0 || f(hi) > 0) return null; // 超出量程
  for (let k = 0; k < 60; k++) {
    const mid = (lo + hi) / 2;
    if (f(mid) > 0) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

// 一次"测量"：多次平均后的峰值波长
export function measurePeak(hUm, probe = DEFAULT_PROBE, seed = 1, averages = 4) {
  let s = 0, snr = 0;
  for (let k = 0; k < averages; k++) {
    const p = peakWavelength(returnSpectrum(hUm, probe, seed * 7919 + k), probe);
    s += p.lambda; snr += p.snr;
  }
  return { lambda: s / averages, snr: snr / averages };
}

// 量程内高度区间（µm）
export function heightLimits(probe = DEFAULT_PROBE) {
  return {
    min: focalPlaneZ(probe.glass, LAMBDA_MAX, probe.fdMm),
    max: focalPlaneZ(probe.glass, LAMBDA_MIN, probe.fdMm),
  };
}

// 波长 → 显示色（近似 CIE），用于渲染
export function wavelengthToRGB(l) {
  let r = 0, g = 0, b = 0;
  if (l < 440) { r = -(l - 440) / 60; b = 1; }
  else if (l < 490) { g = (l - 440) / 50; b = 1; }
  else if (l < 510) { g = 1; b = -(l - 510) / 20; }
  else if (l < 580) { r = (l - 510) / 70; g = 1; }
  else if (l < 645) { r = 1; g = -(l - 645) / 65; }
  else { r = 1; }
  let f = 1;
  if (l < 420) f = 0.3 + (0.7 * (l - 400)) / 20;
  else if (l > 680) f = 0.3 + (0.7 * (700 - l)) / 20;
  return [r * f, g * f, b * f];
}
