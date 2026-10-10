// 检测内核：工件生成 → 暗场成像 → 分割 → 测量 → 企业规范判级 → 可信弃权 → 代价曲线
// 参数依据：福特科楔角片（外径 Φ2.6 mm）、HIKROBOT 2048×2048 / 5.5 µm 像元、4× 物镜 → 1.375 µm/px。
// 浏览器端以 512×512 渲染全视场（5.5 µm/px），亚像素缺陷按积分散射强度表达（暗场物理：散射光 ∝ 缺陷面积）。

import { rng as makeRng, gauss, lognormal, pick } from './rng.js';

export const FIELD_UM = 2816;          // 视场 2048 px × 1.375 µm
export const RADIUS_UM = 1300;         // 元件半径
export const IMG = 512;                // 渲染边长
export const UM_PER_PX = FIELD_UM / IMG; // 5.5 µm/px
export const PHOTO_K = 1.24;

// 企业规范（据楔角片工程图纸）。C 区 scratch 宽度按"40 号"取值，待与企业逐条确认后改此处即可。
export const SPEC = {
  zones: [
    { key: 'A', name: 'Φ0.9 内', rMax: 450 },
    { key: 'B', name: 'Φ0.9–Φ1.4', rMax: 700 },
    { key: 'C', name: 'Φ1.4–Φ2.2', rMax: 1100 },
    { key: 'E', name: '边缘带', rMax: RADIUS_UM + 40 },
  ],
  A: { digMax: 10, scratchWidthMax: 10, scratchLenMax: 300 },
  B: { digMax: 50, midDigMin: 10, midDigCountMax: 5, scratchWidthMax: 10 },
  C: { digMax: 200, scratchWidthMax: 10 },
  E: { chipDepthMax: 100, chipWidthMax: 100 },
};

export const CLASS_NAMES = {
  spot: '麻点', splash: '溅射点', scratch: '划痕', chipping: '崩边',
  dust: '灰尘（伪缺陷）', stain: '水渍（伪缺陷）',
};
export const REAL_CLASSES = ['spot', 'splash', 'scratch', 'chipping'];
export const isReal = (cls) => REAL_CLASSES.includes(cls);

export function zoneOf(rUm) {
  for (const z of SPEC.zones) if (rUm < z.rMax) return z.key;
  return 'E';
}

// ---------- 工件生成 ----------
// 真实缺陷的类别权重来自数据集实例数：chipping 1015 / scratch 78 / splash 1872 / spot 1768
export function generateWorkpiece(seed, opts = {}) {
  const r = makeRng(seed);
  const { pseudoRate = 1.2, defectRate = 2.2, batch = 'normal' } = opts;
  const objs = [];
  const nReal = Math.floor(-Math.log(1 - r() * 0.999) * defectRate);
  const nPseudo = Math.floor(-Math.log(1 - r() * 0.999) * (batch === 'new' ? pseudoRate * 2.5 : pseudoRate));
  const polar = (rMin, rMax) => {
    const rr = Math.sqrt(rMin * rMin + r() * (rMax * rMax - rMin * rMin));
    const t = r() * 2 * Math.PI;
    return { x: rr * Math.cos(t), y: rr * Math.sin(t), r: rr, t };
  };
  for (let i = 0; i < nReal; i++) {
    const cls = pick(r, REAL_CLASSES, [1768, 1872, 78 * 3, 1015]);
    if (cls === 'spot') {
      const p = polar(0, 1150);
      // 麻点典型 3–5 µm（数据集说明），长尾到上百微米
      objs.push({ cls, x: p.x, y: p.y, d: Math.min(260, Math.max(3, lognormal(r, 4.5, 0.85))), h: -(0.5 + r() * 4) });
    } else if (cls === 'splash') {
      const c = polar(0, 1100);
      const n = 3 + Math.floor(r() * 8);
      for (let k = 0; k < n; k++) {
        objs.push({ cls, x: c.x + gauss(r) * 25, y: c.y + gauss(r) * 25, d: Math.min(30, Math.max(3, lognormal(r, 5, 0.5))), h: gauss(r) * 0.2 });
      }
    } else if (cls === 'scratch') {
      const p = polar(0, 1050);
      const L = Math.min(800, lognormal(r, 200, 0.6));
      const ang = r() * Math.PI;
      objs.push({ cls, x: p.x, y: p.y, L, w: Math.min(25, Math.max(2, lognormal(r, 6, 0.5))), ang, h: -(0.3 + r() * 2) });
    } else {
      const t = r() * 2 * Math.PI;
      objs.push({ cls, t, x: RADIUS_UM * Math.cos(t), y: RADIUS_UM * Math.sin(t), depth: Math.min(220, lognormal(r, 32, 0.6)), width: Math.min(300, lognormal(r, 42, 0.6)), h: -5 });
    }
  }
  for (let i = 0; i < nPseudo; i++) {
    const cls = r() < 0.65 ? 'dust' : 'stain';
    const p = polar(0, 1200);
    // 灰尘高度：颗粒/纤维浮在表面上，扁平的只有 1–3 µm——测高不准就拆不穿
    if (cls === 'dust') objs.push({ cls, x: p.x, y: p.y, d: Math.min(90, Math.max(6, lognormal(r, 16, 0.6))), h: Math.min(40, lognormal(r, 4, 0.9)), irr: r() });
    else objs.push({ cls, x: p.x, y: p.y, d: 50 + r() * 160, h: gauss(r) * 0.2 });
  }
  const wp = { seed, objs };
  wp.truth = gradeObjects(objs);
  return wp;
}

// ---------- 判级（确定性规则） ----------
// items: [{kind:'dig'|'scratch'|'chip', r, d|w,L|depth,width}]，返回 {ok, reasons}
export function gradeItems(items) {
  const reasons = [];
  let midDigsB = 0;
  for (const it of items) {
    const z = zoneOf(it.r);
    if (it.kind === 'chip') {
      if (it.depth >= SPEC.E.chipDepthMax) reasons.push({ zone: 'E', kind: '崩边深度', value: it.depth, limit: SPEC.E.chipDepthMax });
      else if (it.width >= SPEC.E.chipWidthMax) reasons.push({ zone: 'E', kind: '崩边宽度', value: it.width, limit: SPEC.E.chipWidthMax });
      continue;
    }
    if (z === 'E') continue; // Φ2.2 以外只考核崩边
    const rule = SPEC[z];
    if (it.kind === 'dig') {
      if (it.d >= rule.digMax) reasons.push({ zone: z, kind: '点子直径', value: it.d, limit: rule.digMax });
      else if (z === 'B' && it.d >= SPEC.B.midDigMin) midDigsB++;
    } else if (it.kind === 'scratch') {
      if (it.w >= rule.scratchWidthMax) reasons.push({ zone: z, kind: '划痕宽度', value: it.w, limit: rule.scratchWidthMax });
      else if (z === 'A' && it.L >= SPEC.A.scratchLenMax) reasons.push({ zone: z, kind: '划痕长度', value: it.L, limit: SPEC.A.scratchLenMax });
    }
  }
  if (midDigsB > SPEC.B.midDigCountMax) reasons.push({ zone: 'B', kind: '10–50 µm 点子个数', value: midDigsB, limit: SPEC.B.midDigCountMax });
  return { ok: reasons.length === 0, reasons };
}

function objectToItem(o) {
  const r = Math.hypot(o.x, o.y);
  if (o.cls === 'spot' || o.cls === 'splash') return { kind: 'dig', r, d: o.d };
  if (o.cls === 'scratch') return { kind: 'scratch', r, w: o.w, L: o.L };
  if (o.cls === 'chipping') return { kind: 'chip', r, depth: o.depth, width: o.width };
  return null;
}

export function gradeObjects(objs) {
  return gradeItems(objs.filter((o) => isReal(o.cls)).map(objectToItem));
}

// ---------- 暗场成像 ----------
// drift: { gain=1, haze=0, blur=0 } 分别对应光源老化、新批次雾度、镜头污染
export function renderDarkfield(wp, drift = {}) {
  const { gain = 1, haze = 0, blur = 0 } = drift;
  const N = IMG;
  const img = new Float32Array(N * N);
  const owner = new Int16Array(N * N).fill(-1);
  const best = new Float32Array(N * N);
  const r = makeRng(wp.seed * 31 + 7);
  const c = N / 2;
  const toPx = (um) => um / UM_PER_PX;
  const R = toPx(RADIUS_UM);
  // 工装盘（SUS304 拉丝）与元件内部背景
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const dx = x - c + 0.5, dy = y - c + 0.5;
      const rr = Math.hypot(dx, dy);
      let v;
      if (rr > R + 1.5) v = 0.045 + 0.022 * Math.sin(y * 0.9 + Math.sin(x * 0.05) * 3) + 0.012 * r();
      else v = 0.012 + 0.006 * r() + haze * (0.05 + 0.03 * Math.sin(dx * 0.03) * Math.cos(dy * 0.027));
      if (Math.abs(rr - R) < 1.5) v = 0.35; // 倒角亮环
      img[y * N + x] = v;
    }
  }
  const psf = 0.9 + blur * 2.5; // 像素
  const deposit = (px, py, amount, sigma, id) => {
    const rad = Math.ceil(sigma * 3);
    const x0 = Math.floor(px), y0 = Math.floor(py);
    let norm = 0;
    const ws = [];
    for (let yy = y0 - rad; yy <= y0 + rad; yy++) for (let xx = x0 - rad; xx <= x0 + rad; xx++) {
      const w = Math.exp(-((xx + 0.5 - px) ** 2 + (yy + 0.5 - py) ** 2) / (2 * sigma * sigma));
      ws.push([xx, yy, w]); norm += w;
    }
    for (const [xx, yy, w] of ws) {
      if (xx < 0 || yy < 0 || xx >= N || yy >= N) continue;
      const v = (amount * w) / norm;
      const k = yy * N + xx;
      img[k] += v;
      if (v > best[k] && v > 0.01) { best[k] = v; owner[k] = id; }
    }
  };
  wp.objs.forEach((o, id) => {
    const px = c + toPx(o.x), py = c + toPx(o.y);
    const pixA = UM_PER_PX * UM_PER_PX;
    if (o.cls === 'spot' || o.cls === 'splash') {
      const area = (Math.PI * o.d * o.d) / 4;
      const sig = Math.hypot(psf, toPx(o.d) / 2.4);
      deposit(px, py, (gain * 1.6 * area) / pixA, sig, id);
    } else if (o.cls === 'dust') {
      // 灰尘离焦、漫散射：面积大但单位面积散射弱、形状不规则
      const area = (Math.PI * o.d * o.d) / 4;
      const lobes = 3 + Math.floor(o.irr * 3);
      for (let k = 0; k < lobes; k++) {
        const a = (k / lobes) * 2 * Math.PI + o.irr;
        deposit(px + Math.cos(a) * toPx(o.d) * 0.25, py + Math.sin(a) * toPx(o.d) * 0.25, (gain * 0.35 * area) / pixA / lobes, Math.hypot(psf, toPx(o.d) / 3), id);
      }
    } else if (o.cls === 'stain') {
      // 水渍：淡淡的环
      const steps = 40;
      const area = Math.PI * o.d * 6;
      for (let k = 0; k < steps; k++) {
        const a = (k / steps) * 2 * Math.PI;
        deposit(px + Math.cos(a) * toPx(o.d) / 2, py + Math.sin(a) * toPx(o.d) / 2, (gain * 0.9 * area) / pixA / steps, psf + 0.8, id);
      }
    } else if (o.cls === 'scratch') {
      const steps = Math.max(4, Math.ceil(toPx(o.L) * 1.5));
      const area = o.L * o.w;
      for (let k = 0; k <= steps; k++) {
        const s = (k / steps - 0.5) * toPx(o.L);
        deposit(px + Math.cos(o.ang) * s, py + Math.sin(o.ang) * s, (gain * 1.4 * area) / pixA / (steps + 1), Math.hypot(psf, toPx(o.w) / 2.4), id);
      }
    } else if (o.cls === 'chipping') {
      // 边缘半圆缺口：沿径向深度、切向宽度铺满
      const nr = Math.max(2, Math.ceil(toPx(o.depth))), nt = Math.max(2, Math.ceil(toPx(o.width)));
      for (let i = 0; i <= nr; i++) for (let j = 0; j <= nt; j++) {
        const fr = i / nr, ft = j / nt - 0.5;
        if (fr * fr + (2 * ft) ** 2 > 1) continue;
        const rad = RADIUS_UM - fr * o.depth;
        const tt = o.t + (ft * o.width) / RADIUS_UM;
        deposit(c + toPx(rad * Math.cos(tt)), c + toPx(rad * Math.sin(tt)), gain * 0.9, psf, id);
      }
    }
  });
  // 传感器噪声
  for (let k = 0; k < img.length; k++) img[k] = Math.max(0, img[k] + gauss(r) * 0.004);
  return { img, owner, N };
}

// ---------- 分割（顶帽近似：减去盒式模糊背景后阈值 + 8 邻域连通域） ----------
function boxBlur(src, N, rad) {
  const tmp = new Float32Array(N * N), out = new Float32Array(N * N);
  const w = 2 * rad + 1;
  for (let y = 0; y < N; y++) {
    let s = 0;
    for (let x = -rad; x <= rad; x++) s += src[y * N + Math.min(N - 1, Math.max(0, x))];
    for (let x = 0; x < N; x++) {
      tmp[y * N + x] = s / w;
      s += src[y * N + Math.min(N - 1, x + rad + 1)] - src[y * N + Math.max(0, x - rad)];
    }
  }
  for (let x = 0; x < N; x++) {
    let s = 0;
    for (let y = -rad; y <= rad; y++) s += tmp[Math.min(N - 1, Math.max(0, y)) * N + x];
    for (let y = 0; y < N; y++) {
      out[y * N + x] = s / w;
      s += tmp[Math.min(N - 1, y + rad + 1) * N + x] - tmp[Math.max(0, y - rad) * N + x];
    }
  }
  return out;
}

export function segment(render, { threshold = 0.05, tophatRadius = 6 } = {}) {
  const { img, owner, N } = render;
  const bg = boxBlur(img, N, tophatRadius);
  const c = N / 2;
  const Rpx = RADIUS_UM / UM_PER_PX;
  const mask = new Uint8Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const rr = Math.hypot(x - c + 0.5, y - c + 0.5);
    if (rr > Rpx + 1) continue;               // ROI：有效孔径外屏蔽（工装盘是最大过杀源）
    const k = y * N + x;
    if (Math.abs(rr - Rpx) < 2.5) {            // 倒角亮环：只认明显高于亮环的
      if (img[k] > 0.35 + threshold * 4) mask[k] = 1;
      continue;
    }
    if (img[k] - Math.min(bg[k], img[k]) > threshold || img[k] > 0.3) mask[k] = 1;
  }
  const label = new Int32Array(N * N).fill(-1);
  const blobs = [];
  const stack = [];
  for (let k0 = 0; k0 < N * N; k0++) {
    if (!mask[k0] || label[k0] >= 0) continue;
    const id = blobs.length;
    const b = { id, pix: 0, sumI: 0, peak: 0, sx: 0, sy: 0, sxx: 0, syy: 0, sxy: 0, owners: {} };
    stack.push(k0); label[k0] = id;
    while (stack.length) {
      const k = stack.pop();
      const x = k % N, y = (k - x) / N;
      const v = Math.max(0, img[k] - Math.min(bg[k], 0.03));
      b.pix++; b.sumI += v; b.peak = Math.max(b.peak, img[k]);
      b.sx += x * v; b.sy += y * v; b.sxx += x * x * v; b.syy += y * y * v; b.sxy += x * y * v;
      if (owner[k] >= 0) b.owners[owner[k]] = (b.owners[owner[k]] || 0) + 1;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= N || yy >= N) continue;
        const kk = yy * N + xx;
        if (mask[kk] && label[kk] < 0) { label[kk] = id; stack.push(kk); }
      }
    }
    if (b.pix >= 2 || b.peak > 0.08) blobs.push(b); else blobs.push(null);
  }
  return blobs.filter(Boolean).map((b, i) => finishBlob(b, i, N));
}

function finishBlob(b, i, N) {
  const w = b.sumI || 1;
  const cx = b.sx / w, cy = b.sy / w;
  const vxx = b.sxx / w - cx * cx, vyy = b.syy / w - cy * cy, vxy = b.sxy / w - cx * cy;
  const tr = vxx + vyy, det = vxx * vyy - vxy * vxy;
  const l1 = tr / 2 + Math.sqrt(Math.max(0, (tr * tr) / 4 - det));
  const l2 = Math.max(1e-3, tr / 2 - Math.sqrt(Math.max(0, (tr * tr) / 4 - det)));
  const c = N / 2;
  const xUm = (cx + 0.5 - c) * UM_PER_PX, yUm = (cy + 0.5 - c) * UM_PER_PX;
  let ownerId = -1, best = 0;
  for (const [k, n] of Object.entries(b.owners)) if (n > best) { best = n; ownerId = +k; }
  const pixA = UM_PER_PX * UM_PER_PX;
  return {
    i, cx, cy, xUm, yUm, rUm: Math.hypot(xUm, yUm),
    pix: b.pix, sumI: b.sumI, peak: b.peak,
    elong: Math.max(1, Math.sqrt(Math.max(l1, l2) / l2)),
    lenUm: 4 * Math.sqrt(l1) * UM_PER_PX,
    // 光度法直径：暗场散射 ∝ 面积。K=1.24 由"标准颗粒标定"得到（分割阈值会切掉 PSF 翼部，
    // 所以 K 小于成像模型的 1.6；≥6 µm 的点偏差 <5%，3–6 µm 的小点仍偏小，但离 10 µm 限值远，不影响判级）
    dPhotoUm: Math.sqrt((4 * b.sumI * pixA) / (PHOTO_K * Math.PI)),
    dGeoUm: 2 * Math.sqrt((b.pix * pixA) / Math.PI),
    owner: ownerId,
  };
}

// 第一幕测高接入：在 blob 位置测表面高度（µm），噪声来自学生自己的标定不确定度
export function measureHeights(wp, blobs, sigmaHeightUm, seed = 5) {
  const r = makeRng(wp.seed * 17 + seed);
  for (const b of blobs) {
    const o = b.owner >= 0 ? wp.objs[b.owner] : null;
    const h = o ? o.h : 0;
    b.heightUm = h + gauss(r) * sigmaHeightUm;
  }
  return blobs;
}

// blob 的真值类别（用于计分与盲测，学生界面看不到）
export function blobTruth(wp, b) {
  if (b.owner < 0) return { cls: 'noise', real: false };
  const cls = wp.objs[b.owner].cls;
  return { cls, real: isReal(cls) };
}

// 特征：供学生训练的甄别模型使用
export const FEATURE_NAMES = ['面积(对数)', '峰值亮度(对数)', '致密度', '长宽比(对数)', '光度/几何尺寸比', '相对表面高度'];
export function features(b) {
  const compact = b.sumI / Math.max(1e-6, b.pix * b.peak);
  return [
    Math.log(b.pix * UM_PER_PX * UM_PER_PX) / 6 - 1,
    Math.log(b.peak + 1e-3) / 2 + 1,
    compact * 2 - 1,
    Math.log(b.elong) / 1.5,
    (b.dPhotoUm / Math.max(1, b.dGeoUm)) * 2 - 1,
    Math.max(-3, Math.min(3, (b.heightUm ?? 0) / 5)),
  ];
}

// 由系统接受为真缺陷的 blob 生成测量项，再走同一套规范
export function blobToItem(b) {
  if (b.rUm > RADIUS_UM - 260 && b.rUm > 1150) {
    // 边缘带：按崩边测量（径向深度≈长短轴中较小者、切向宽度≈较大者）
    const minor = (b.lenUm / b.elong);
    return { kind: 'chip', r: b.rUm, depth: Math.max(minor, b.dGeoUm * 0.6), width: Math.max(b.lenUm, b.dGeoUm) };
  }
  if (b.elong > 3.0 && b.lenUm > 40) {
    const w = (b.dPhotoUm * b.dPhotoUm * Math.PI) / 4 / b.lenUm;
    return { kind: 'scratch', r: b.rUm, w: Math.max(1, w), L: b.lenUm };
  }
  return { kind: 'dig', r: b.rUm, d: b.dPhotoUm };
}

// ---------- 可信弃权 ----------
// p: 模型判为真缺陷的概率；spread: 集成分歧（标准差）；heightUm、sigmaH：测高与其不确定度
// 测量项距最近一条规范限值的相对距离（0 = 正好压线）。压线附近的测量本身就不可靠，
// 产线 AOI 的通行做法是"临界尺寸交人"——这一条与 AI 无关，是测量不确定度决定的。
export const BORDER_BAND = { dig: 0.22, scratch: 0.45, chip: 0.25 };
export function limitMargin(item) {
  if (item.kind === 'chip') return Math.min(Math.abs(item.depth / SPEC.E.chipDepthMax - 1), Math.abs(item.width / SPEC.E.chipWidthMax - 1));
  const z = zoneOf(item.r);
  if (z === 'E') return 9;
  const rule = SPEC[z];
  if (item.kind === 'dig') {
    return Math.abs(item.d / rule.digMax - 1);
  }
  let m = Math.abs(item.w / rule.scratchWidthMax - 1);
  if (z === 'A') m = Math.min(m, Math.abs(item.L / SPEC.A.scratchLenMax - 1));
  return m;
}

export function trustScore(p, spread, heightUm, sigmaH, weights = {}, item = null) {
  const conf = Math.abs(2 * p - 1);
  const zH = heightUm / Math.max(0.2, sigmaH);
  // 物理残差：模型说"真缺陷"但亮点明显浮在表面之上（灰尘），或说"伪缺陷"但明显凹在表面之下（麻点/划痕）
  const conflict = (p >= 0.5 && zH > 3) || (p < 0.5 && zH < -3) ? 1 : 0;
  // 临界尺寸：只对可能是真缺陷的亮点计（伪缺陷压不压线无所谓）
  const border = item && p >= 0.3 && limitMargin(item) < BORDER_BAND[item.kind] ? 1 : 0;
  const w = { conf: 1, disagree: 2, physics: 1, border: 2, ...weights };
  return { score: w.conf * conf - w.disagree * spread - w.physics * conflict - w.border * border, conf, conflict, border };
}

// 形状判不清：长宽比介于点与线之间时，按"点子"和按"划痕"量出的结论不同 → 也算临界，交人
export function shapeAmbiguous(b) {
  if (!(b.elong > 1.8 && b.elong <= 5.0 && b.lenUm > 25) || b.rUm > 1150) return false;
  const asDig = { kind: 'dig', r: b.rUm, d: b.dPhotoUm };
  const asScratch = { kind: 'scratch', r: b.rUm, w: Math.max(1, (b.dPhotoUm * b.dPhotoUm * Math.PI) / 4 / b.lenUm), L: b.lenUm };
  return gradeItems([asDig]).ok !== gradeItems([asScratch]).ok;
}

// 一个亮点的完整可信度（第二幕、第三幕、单测共用）
export function blobTrust(b, p, spread, sigmaH) {
  const t = trustScore(p, spread, b.heightUm ?? 0, sigmaH, undefined, blobToItem(b));
  if (!t.border && p >= 0.3 && shapeAmbiguous(b)) { t.border = 1; t.score -= 2; }
  return t;
}

export const COSTS = { escape: 50, overkill: 5, review: 1 };

// 单件决策：abstainTau 越高越保守（更多交人）
export function decideWorkpiece(blobsWithPred, tau) {
  let abstain = false;
  const items = [];
  for (const b of blobsWithPred) {
    if (b.trust.score < tau) abstain = true;
    if (b.p >= 0.5) items.push(blobToItem(b));
  }
  const g = gradeItems(items);
  return { abstain, ok: g.ok, reasons: g.reasons };
}

// 代价：实际漏检 + 过杀 + 复核 + "压线放行"的期望漏检。
// 144 件里漏检是小概率事件，只看实际漏检会低估风险；把"临界尺寸/形状判不清却被放行"的件按 0.5 件期望漏检计价。
export const RISK_WEIGHT = 0.5;
export function workpieceOutcome(w, tau) {
  const d = decideWorkpiece(w.blobs, tau);
  const risky = !d.abstain && d.ok && w.blobs.some((b) => b.p >= 0.5 && b.trust?.border);
  return { ...d, risky };
}

export function costCurve(batch, taus) {
  return taus.map((tau) => {
    let review = 0, escape = 0, overkill = 0, risky = 0;
    for (const w of batch) {
      const d = workpieceOutcome(w, tau);
      if (d.abstain) { review++; continue; }
      if (d.risky) risky++;
      if (d.ok && !w.truth.ok) escape++;
      if (!d.ok && w.truth.ok) overkill++;
    }
    const cost = Math.round((escape + RISK_WEIGHT * risky) * COSTS.escape + overkill * COSTS.overkill + review * COSTS.review);
    return { tau, reviewRate: review / batch.length, review, escape, overkill, risky, cost };
  });
}
