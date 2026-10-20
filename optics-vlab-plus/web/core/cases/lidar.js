// 第四幕 · 案例二：自动驾驶激光雷达（计算内核，纯函数，Node 可测）
//
//   1. 旋转双楔棱镜（Risley 棱镜）扫描：两片楔形片各自偏折一个小角度，转起来后两个偏折矢量相加，
//      光束扫出花瓣形、不重复的轨迹。积分时间越长，视场覆盖越满。
//   2. 视窗瑕疵：划痕散射让一部分发射光直接打回接收器 → 近距离“幽灵点”；同时透过率下降 → 最远探测距离缩短。
//   3. 点云：把扫描方向投射到一个简化街景（地面 + 若干长方体）上求交，得到每个点的距离。

import { refractiveIndex } from '../optics.js';
import { rng as makeRng } from '../rng.js';

const D2R = Math.PI / 180;
export const LIDAR_NM = 905;

// 薄楔偏向角（小角度近似）δ = (n − 1)·α，单位度
export function wedgeDeviation(alphaDeg, glass = 'N-BK7', lambdaNm = LIDAR_NM) {
  return (refractiveIndex(glass, lambdaNm) - 1) * alphaDeg;
}

// 扫描方向（相对光轴的二维角，度）：δ1 (cos θ1, sin θ1) + δ2 (cos θ2, sin θ2)
// f1、f2 为两片棱镜转速（转/秒），反向旋转时 f2 取负
export function risleyPoint(t, { d1, d2, f1, f2, phase = 0 }) {
  const a1 = 2 * Math.PI * f1 * t, a2 = 2 * Math.PI * f2 * t + phase;
  return [d1 * Math.cos(a1) + d2 * Math.cos(a2), d1 * Math.sin(a1) + d2 * Math.sin(a2)];
}

// 转速比 −0.913：化简后分母 1000，轨迹 10 秒才重复一次，短时间内可视为“非重复扫描”
export const DEFAULT_SCAN = { alpha1: 18, alpha2: 18, glass: 'N-BK7', f1: 100, ratio: -0.913, prf: 100000 };

export function scanParams(s = DEFAULT_SCAN) {
  const d1 = wedgeDeviation(s.alpha1, s.glass), d2 = wedgeDeviation(s.alpha2, s.glass);
  return { d1, d2, f1: s.f1, f2: s.f1 * s.ratio, fovDeg: 2 * (d1 + d2), holeDeg: 2 * Math.abs(d1 - d2) };
}

// 生成 T 秒内的全部扫描点（按激光重复频率 prf 采样）
export function scanPoints(s = DEFAULT_SCAN, T = 0.1, maxPts = 200000) {
  const p = scanParams(s);
  const n = Math.min(maxPts, Math.round(s.prf * T));
  const out = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { const [x, y] = risleyPoint(i / s.prf, p); out[i * 2] = x; out[i * 2 + 1] = y; }
  return out;
}

// 视场覆盖率：把视场圆盘（半径 = 外圈偏向角）切成 cellDeg 的方格，统计被扫到过的格子比例
export function coverage(s = DEFAULT_SCAN, T = 0.1, cellDeg = 0.4) {
  const p = scanParams(s);
  const R = p.d1 + p.d2;
  const n = Math.ceil((2 * R) / cellDeg);
  const hit = new Uint8Array(n * n);
  let inside = 0;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = -R + (i + 0.5) * cellDeg, y = -R + (j + 0.5) * cellDeg;
    if (Math.hypot(x, y) <= R) inside++;
  }
  const pts = scanPoints(s, T);
  let got = 0;
  for (let k = 0; k < pts.length; k += 2) {
    const i = Math.floor((pts[k] + R) / cellDeg), j = Math.floor((pts[k + 1] + R) / cellDeg);
    if (i < 0 || j < 0 || i >= n || j >= n) continue;
    const id = j * n + i;
    if (!hit[id]) { hit[id] = 1; got++; }
  }
  return { frac: inside ? got / inside : 0, cells: inside, hit: got };
}

// 两片棱镜转速比是有理数 p/q 时轨迹会闭合重复：重复周期 = q / f1（化简后）。
// 返回重复周期（秒），无理数近似时给 null（超过 10 秒视为“非重复”）
export function repeatPeriod(f1, ratio) {
  for (let q = 1; q <= 1000; q++) {
    const p = ratio * q;
    if (Math.abs(p - Math.round(p)) < 1e-9) return q / f1;
  }
  return null;
}

// ---------------- 视窗瑕疵 ----------------
// grade 0–1：0 = 光洁，1 = 严重划伤。散射比例 s 与划痕总面积近似成正比
export function windowEffect(grade, { R0 = 200 } = {}) {
  const scatter = 0.002 + 0.25 * grade * grade; // 被划痕散射掉的发射光比例（严重划伤 + 积污时可达 25%）
  const T = 1 - scatter;
  // 激光雷达方程：回波功率 ∝ T² / R²（发射、接收各过一次视窗） → 最远距离 ∝ T
  const rMax = R0 * T;
  // 近距离串扰：散射光有一部分直接进接收器，超过阈值就触发一个“幽灵点”
  const ghostRate = Math.min(0.35, Math.max(0, (scatter - 0.004) * 2.2));
  return { scatter, T, rMax, ghostRate };
}

// ---------------- 简化街景求交 ----------------
// 坐标：x 向前、y 向左、z 向上（米）；激光雷达装在车顶 (0, 0, h)
// boxes: [{x0,x1,y0,y1,z0,z1}]
export function makeStreet(seed = 3) {
  const r = makeRng(seed * 131 + 7);
  const boxes = [];
  // 两侧楼房
  for (let i = 0; i < 9; i++) {
    const x0 = 6 + i * 14 + r() * 4, w = 8 + r() * 6;
    boxes.push({ kind: 'building', x0, x1: x0 + w, y0: 9 + r() * 2, y1: 20, z0: 0, z1: 8 + r() * 22 });
    boxes.push({ kind: 'building', x0: x0 + 3, x1: x0 + 3 + w, y0: -20, y1: -9 - r() * 2, z0: 0, z1: 8 + r() * 22 });
  }
  // 前方与对向车辆
  const cars = [[14, 1.7], [28, -1.8], [45, 1.6], [62, -1.7], [8, -5.2]];
  for (const [x, y] of cars) boxes.push({ kind: 'car', x0: x, x1: x + 4.6, y0: y - 0.9, y1: y + 0.9, z0: 0, z1: 1.5 });
  // 行人（细长方体）
  for (const [x, y] of [[11, 6.5], [19, -6.8], [33, 6.9], [24, 6.2]]) boxes.push({ kind: 'ped', x0: x, x1: x + 0.5, y0: y - 0.25, y1: y + 0.25, z0: 0, z1: 1.75 });
  // 路边树干
  for (let i = 0; i < 10; i++) boxes.push({ kind: 'tree', x0: 5 + i * 9, x1: 5.4 + i * 9, y0: 7.6, y1: 8.0, z0: 0, z1: 3.5 });
  return { boxes };
}

function rayBox(o, d, b) {
  let t0 = 0, t1 = Infinity;
  for (const [oi, di, lo, hi] of [[o[0], d[0], b.x0, b.x1], [o[1], d[1], b.y0, b.y1], [o[2], d[2], b.z0, b.z1]]) {
    if (Math.abs(di) < 1e-12) { if (oi < lo || oi > hi) return Infinity; continue; }
    let a = (lo - oi) / di, c = (hi - oi) / di;
    if (a > c) [a, c] = [c, a];
    t0 = Math.max(t0, a); t1 = Math.min(t1, c);
    if (t0 > t1) return Infinity;
  }
  return t0 > 1e-6 ? t0 : Infinity;
}

// 扫描方向（光轴朝前、略向下俯 tiltDeg）→ 单位向量
export function dirOf(ax, ay, tiltDeg = 6) {
  // ax：水平偏角（向左为正），ay：俯仰偏角（向上为正）
  const yaw = ax * D2R, pitch = (ay - tiltDeg) * D2R;
  return [Math.cos(pitch) * Math.cos(yaw), Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch)];
}

// 生成点云：返回 [{x,y,z,r,kind}]，含幽灵点（kind='ghost'）
export function pointCloud(street, s = DEFAULT_SCAN, { T = 0.05, h = 1.9, grade = 0, maxPts = 6000, seed = 1 } = {}) {
  const pts = scanPoints(s, T);
  const w = windowEffect(grade);
  const r = makeRng(seed * 17 + 3);
  const step = Math.max(1, Math.floor(pts.length / 2 / maxPts));
  const o = [0, 0, h];
  const out = [];
  for (let k = 0; k < pts.length / 2; k += step) {
    const d = dirOf(pts[k * 2], pts[k * 2 + 1]);
    if (r() < w.ghostRate) {
      // 幽灵点：0.3–1.2 m 处、沿发射方向（接收器以为前方很近有物体）
      const rr = 0.3 + r() * 0.9;
      out.push({ x: o[0] + d[0] * rr, y: o[1] + d[1] * rr, z: o[2] + d[2] * rr, r: rr, kind: 'ghost' });
      continue;
    }
    let best = Infinity, kind = 'ground';
    if (d[2] < 0) best = -h / d[2];
    for (const b of street.boxes) { const t = rayBox(o, d, b); if (t < best) { best = t; kind = b.kind; } }
    if (!Number.isFinite(best) || best > w.rMax) continue;
    out.push({ x: o[0] + d[0] * best, y: o[1] + d[1] * best, z: o[2] + d[2] * best, r: best, kind });
  }
  return out;
}
