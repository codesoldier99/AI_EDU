// 光学工作台内核：二维非序列光线追迹。
// 纯函数、无 DOM 依赖，可在 Node 中单测。几何单位 mm，波长 nm，角度在场景里用度。
//
// 扩展方式：在 TYPES 里注册一个新零件（segments + interact），追迹主循环不改。
// 场景格式（v1）：{ version: 1, elements: [{ id, type, x, y, angle, ...params }] }

import { refractiveIndex } from './optics.js';

export const KERNEL_VERSION = 'bench-1.0.0';
export const SCENE_VERSION = 1;

const EPS = 1e-7;
const rad = (d) => (d * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;

// 白光离散成 31 条谱线（400–700 nm，步长 10）
export const LAM_STEP = 10;
export const WHITE = Array.from({ length: 31 }, (_, i) => 400 + i * LAM_STEP);

// ---------- 零件抽屉：只能选规格，不能任意改焦距（真实实验室就是这样） ----------
export const PARTS = {
  'L-25':  { type: 'lens', label: '透镜 f=25',  glass: 'N-BK7', f0: 25,  D: 25 },
  'L-50':  { type: 'lens', label: '透镜 f=50',  glass: 'N-BK7', f0: 50,  D: 25 },
  'L-75':  { type: 'lens', label: '透镜 f=75',  glass: 'N-BK7', f0: 75,  D: 25 },
  'L-100': { type: 'lens', label: '透镜 f=100', glass: 'N-BK7', f0: 100, D: 25 },
  'L-N50': { type: 'lens', label: '凹透镜 f=−50', glass: 'N-BK7', f0: -50, D: 25 },
  'CL-SF11': { type: 'lens', label: '色散物镜 N-SF11 f=40', glass: 'N-SF11', f0: 40, D: 20 },
  'PR-60': { type: 'prism', label: '60° 棱镜 N-SF11', glass: 'N-SF11', side: 30 },
  'M-25':  { type: 'mirror', label: '平面镜', L: 25 },
  'AP-2':  { type: 'aperture', label: '光阑 Φ2', L: 30, a: 2 },
  'PH-02': { type: 'aperture', label: '针孔 Φ0.2', L: 30, a: 0.2 },
  'DET':   { type: 'detector', label: '探测器/屏', L: 30 },
  'PD-02': { type: 'detector', label: '针孔探测器 Φ0.2', L: 0.2 },
  'SRC-W': { type: 'beam', label: '白光平行光', width: 6, n: 13, lams: 'white' },
  'SRC-G': { type: 'beam', label: '532 nm 激光', width: 6, n: 13, lams: [532] },
  'SRC-P': { type: 'point', label: '白光点光源', spread: 8, n: 401, lams: 'white' },
};

// ---------- 几何工具 ----------
const dirOf = (angleDeg) => [Math.cos(rad(angleDeg)), Math.sin(rad(angleDeg))];
// 零件局部坐标：angle 是零件光轴（法线）方向，0° 指向 +x；u 沿零件表面（镜面/透镜面）
function frame(el) {
  const [c, s] = dirOf(el.angle || 0);
  return { nrm: [c, s], u: [-s, c] };
}
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const norm = (a) => { const l = Math.hypot(a[0], a[1]) || 1; return [a[0] / l, a[1] / l]; };

function segAlongU(el, from, to) {
  const { u } = frame(el);
  const c = [el.x, el.y];
  return [add(c, u, from), add(c, u, to)];
}

// 射线与线段求交：返回参数 t（沿射线）与 s（0..1 沿线段），无交点返回 null
function intersect(p, d, a, b) {
  const e = [b[0] - a[0], b[1] - a[1]];
  const den = d[0] * e[1] - d[1] * e[0];
  if (Math.abs(den) < 1e-12) return null;
  const w = [a[0] - p[0], a[1] - p[1]];
  const t = (w[0] * e[1] - w[1] * e[0]) / den;
  const s = (w[0] * d[1] - w[1] * d[0]) / den;
  if (t <= EPS || s < 0 || s > 1) return null;
  return { t, s };
}

function reflect(d, n) { const k = 2 * dot(d, n); return [d[0] - k * n[0], d[1] - k * n[1]]; }

// Snell 折射；N 为界面法线（任意朝向）。返回新方向，或 null 表示全反射
export function refract(d, N, n1, n2) {
  let n = N;
  let cosi = -dot(d, n);
  if (cosi < 0) { n = [-n[0], -n[1]]; cosi = -cosi; }
  const eta = n1 / n2;
  const k = 1 - eta * eta * (1 - cosi * cosi);
  if (k < 0) return null;
  return norm([eta * d[0] + (eta * cosi - Math.sqrt(k)) * n[0], eta * d[1] + (eta * cosi - Math.sqrt(k)) * n[1]]);
}

// 薄透镜在波长 λ 下的焦距：f(λ) = f0·(nd−1)/(n(λ)−1)
export function lensFocal(el, lam) {
  const nd = refractiveIndex(el.glass || 'N-BK7', 587.56);
  return (el.f0 * (nd - 1)) / (refractiveIndex(el.glass || 'N-BK7', lam) - 1);
}

function prismVertices(el) {
  // 等边三角形，底边平行于零件 u 轴，顶点朝 −nrm 之外的一侧（angle=0 时顶点朝上）
  const s = el.side || 30;
  const h = (s * Math.sqrt(3)) / 2;
  const { u, nrm } = frame(el);
  const c = [el.x, el.y];
  // 局部坐标 (a 沿 u, b 沿 nrm)；以三角形形心为原点
  const local = [[-s / 2, -h / 3], [s / 2, -h / 3], [0, (2 * h) / 3]];
  return local.map(([a, b]) => [c[0] + u[0] * a + nrm[0] * b, c[1] + u[1] * a + nrm[1] * b]);
}

// ---------- 零件类型注册表 ----------
export const TYPES = {
  lens: {
    segments: (el) => [segAlongU(el, -el.D / 2, el.D / 2)],
    interact(el, ray, hit) {
      const { u, nrm } = frame(el);
      const h = (hit.s - 0.5) * el.D;
      const dn = dot(ray.d, nrm), dt = dot(ray.d, u);
      const f = lensFocal(el, ray.lam);
      const slope = dt / Math.abs(dn) - h / f;
      const sg = dn >= 0 ? 1 : -1;
      return [{ ...ray, d: norm([nrm[0] * sg + u[0] * slope, nrm[1] * sg + u[1] * slope]) }];
    },
  },
  mirror: {
    segments: (el) => [segAlongU(el, -el.L / 2, el.L / 2)],
    interact(el, ray) { return [{ ...ray, d: reflect(ray.d, frame(el).nrm) }]; },
  },
  aperture: {
    // 两片挡板，中间开口 a：光线打到挡板即被吸收，从开口穿过时不相交
    segments: (el) => [segAlongU(el, -el.L / 2, -el.a / 2), segAlongU(el, el.a / 2, el.L / 2)],
    interact() { return []; },
  },
  detector: {
    segments: (el) => [segAlongU(el, -el.L / 2, el.L / 2)],
    interact(el, ray, hit, out) {
      const { u, nrm } = frame(el);
      (out.hits[el.id] ||= []).push({
        pos: (hit.s - 0.5) * el.L, lam: ray.lam, p: ray.p,
        angle: deg(Math.atan2(dot(ray.d, u), Math.abs(dot(ray.d, nrm)))),
      });
      return [];
    },
  },
  prism: {
    segments: (el) => { const v = prismVertices(el); return [[v[0], v[1]], [v[1], v[2]], [v[2], v[0]]]; },
    interact(el, ray, hit) {
      const [a, b] = hit.seg;
      const N = norm([-(b[1] - a[1]), b[0] - a[0]]);
      const n = refractiveIndex(el.glass, ray.lam);
      const inside = ray.inside === el.id;
      const d2 = inside ? refract(ray.d, N, n, 1) : refract(ray.d, N, 1, n);
      if (!d2) return [{ ...ray, d: reflect(ray.d, N) }]; // 全反射：留在玻璃内
      return [{ ...ray, d: d2, inside: inside ? null : el.id }];
    },
  },
  beam: { segments: () => [], emit(el) {
    const { u, nrm } = frame(el);
    const lams = el.lams === 'white' ? WHITE : el.lams;
    const out = [];
    for (const lam of lams) for (let i = 0; i < el.n; i++) {
      const off = el.n === 1 ? 0 : -el.width / 2 + (el.width * i) / (el.n - 1);
      out.push({ o: add([el.x, el.y], u, off), d: nrm, lam, p: 1 / (el.n * lams.length) });
    }
    return out;
  } },
  point: { segments: () => [], emit(el) {
    const lams = el.lams === 'white' ? WHITE : el.lams;
    const out = [];
    for (const lam of lams) for (let i = 0; i < el.n; i++) {
      const a = (el.angle || 0) - el.spread + (2 * el.spread * i) / Math.max(1, el.n - 1);
      out.push({ o: [el.x, el.y], d: dirOf(a), lam, p: 1 / (el.n * lams.length) });
    }
    return out;
  } },
};

export const isSource = (el) => !!TYPES[el.type]?.emit;

// 用零件抽屉的规格生成一个场景元素
export function makeElement(partKey, id, x, y, angle = 0) {
  const p = PARTS[partKey];
  if (!p) throw new Error(`未知零件: ${partKey}`);
  const { label, ...params } = p;
  return { id, part: partKey, x, y, angle, ...params };
}

// ---------- 追迹主循环 ----------
export function trace(scene, { maxBounces = 60, maxLen = 2000 } = {}) {
  const els = scene.elements.filter((e) => TYPES[e.type]);
  const segs = [];
  for (const el of els) TYPES[el.type].segments(el).forEach((seg) => segs.push({ el, seg }));
  const out = { paths: [], hits: {}, kernel: KERNEL_VERSION };
  for (const src of els.filter(isSource)) {
    for (const r0 of TYPES[src.type].emit(src)) {
      let ray = { ...r0, inside: null };
      const pts = [ray.o];
      let alive = true;
      for (let k = 0; k < maxBounces && alive; k++) {
        let best = null;
        for (const s of segs) {
          const h = intersect(ray.o, ray.d, s.seg[0], s.seg[1]);
          if (h && (!best || h.t < best.t)) best = { ...h, el: s.el, seg: s.seg };
        }
        if (!best) { pts.push(add(ray.o, ray.d, maxLen)); break; }
        const P = add(ray.o, ray.d, best.t);
        pts.push(P);
        const next = TYPES[best.el.type].interact(best.el, { ...ray, o: P }, best, out);
        if (!next.length) { alive = false; break; }
        ray = { ...next[0], o: P };
      }
      out.paths.push({ lam: ray.lam, p: ray.p, pts });
    }
  }
  return out;
}

// ---------- 探测器读数（确定性） ----------
export function detectorStats(hits = []) {
  if (!hits.length) return { power: 0, n: 0, centroid: null, rms: null, width: null, spreadDeg: null, meanAngle: null };
  const P = hits.reduce((s, h) => s + h.p, 0);
  const c = hits.reduce((s, h) => s + h.p * h.pos, 0) / P;
  const rms = Math.sqrt(hits.reduce((s, h) => s + h.p * (h.pos - c) ** 2, 0) / P);
  const pos = hits.map((h) => h.pos), ang = hits.map((h) => h.angle);
  return {
    power: P, n: hits.length, centroid: c, rms,
    width: Math.max(...pos) - Math.min(...pos),
    spreadDeg: Math.max(...ang) - Math.min(...ang),
    meanAngle: hits.reduce((s, h) => s + h.p * h.angle, 0) / P,
  };
}

// 探测器光谱：按谱线累计功率；返回峰值波长与半高宽。光谱平坦（无明显峰）时 peak 为 null
export function detectorSpectrum(hits = []) {
  const bins = WHITE.map((lam) => ({ lam, p: 0 }));
  for (const h of hits) { const b = bins.find((x) => x.lam === h.lam); if (b) b.p += h.p; }
  const max = Math.max(...bins.map((b) => b.p));
  if (max <= 0) return { bins, peak: null, fwhm: null };
  const lit = bins.filter((b) => b.p > 0);
  const min = lit.length === bins.length ? Math.min(...bins.map((b) => b.p)) : 0;
  if (max < 2 * min) return { bins, peak: null, fwhm: null };
  // 峰值取功率加权质心（最大值附近 ±半高），避免离散谱线的并列
  const above = bins.filter((b) => b.p >= max / 2);
  const P = above.reduce((s, b) => s + b.p, 0);
  const peak = Math.round(above.reduce((s, b) => s + b.p * b.lam, 0) / P);
  return { bins, peak, fwhm: Math.max(...above.map((b) => b.lam)) - Math.min(...above.map((b) => b.lam)) + LAM_STEP };
}

// 场景序列化：只存零件规格与摆放，不存任何渲染状态
export function serialize(scene) {
  return JSON.stringify({ version: SCENE_VERSION, kernel: KERNEL_VERSION, elements: scene.elements.map((e) => ({ ...e, x: +e.x.toFixed(2), y: +e.y.toFixed(2), angle: +(e.angle || 0).toFixed(2) })) });
}
// 导入的场景来自他人分享，逐字段清洗：只保留已知类型与数值参数，数量与范围有上限
const NUM_KEYS = { x: [-5000, 5000], y: [-5000, 5000], angle: [-3600, 3600], f0: [-1000, 1000], D: [0.1, 200], L: [0.05, 500], a: [0.01, 200], side: [1, 200], width: [0, 100], spread: [0, 60], n: [1, 401] };
const GLASSES = ['N-BK7', 'N-F2', 'N-SF11', 'F-SILICA'];
function clean(e, i) {
  const out = { id: String(e.id ?? `e${i}`).slice(0, 24), type: e.type };
  if (typeof e.part === 'string') out.part = e.part.slice(0, 16);
  for (const [k, [lo, hi]] of Object.entries(NUM_KEYS)) {
    if (e[k] === undefined) continue;
    const v = Number(e[k]);
    if (!Number.isFinite(v)) throw new Error(`参数 ${k} 不是数字`);
    out[k] = Math.min(hi, Math.max(lo, k === 'n' ? Math.round(v) : v));
  }
  if (e.glass !== undefined) { if (!GLASSES.includes(e.glass)) throw new Error(`未知玻璃 ${e.glass}`); out.glass = e.glass; }
  if (e.lams !== undefined) out.lams = e.lams === 'white' ? 'white' : (Array.isArray(e.lams) ? e.lams.slice(0, 31).map(Number).filter((l) => l >= 380 && l <= 780) : [550]);
  return out;
}
export function deserialize(text) {
  const s = JSON.parse(text);
  if (!s || !Array.isArray(s.elements)) throw new Error('不是工作台场景文件');
  if ((s.version || 1) > SCENE_VERSION) throw new Error('场景版本过新，请升级平台');
  const ids = new Set();
  const elements = s.elements.filter((e) => e && TYPES[e.type]).slice(0, 60).map(clean).filter((e) => !ids.has(e.id) && ids.add(e.id));
  return { version: SCENE_VERSION, elements };
}

export { rad, deg };
