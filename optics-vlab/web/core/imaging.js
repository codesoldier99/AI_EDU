// 成像选型台的计算内核：相机 × 镜头 × 光源 → 指标 + 仿真图像。纯函数，无 DOM，Node 可测。
// 学生换一个参数，指标和图像都由这里确定性地重算；大模型只负责解释，不参与任何数值。
//
// 模型（工程上够用、课堂上讲得清）：
//   物方像素      p_obj = p_sensor / M
//   视场          FOV = 传感器尺寸 / M
//   光学分辨率    r = 0.61 λ / NA（瑞利判据）
//   采样          奈奎斯特：p_obj ≤ r / 2，否则像素成为瓶颈
//   系统分辨率    r_sys ≈ √(r² + (2 p_obj)²)
//   景深          DOF = λ / NA² + p_obj / NA（Shillaber 式，n = 1）
//   像面照度      ∝ (NA / M)²  ——放大倍率越高，同样 NA 下越暗
//   暗场条件      光源入射角（离轴）的正弦 > NA，否则直射反光进入物镜，暗场变亮场
//   运动拖影      v · t_exp / p_obj（像素）

import { rng as mulberry32, gauss } from './rng.js';

export const CAMERAS = [
  { id: 'imx174', name: '230 万 · IMX174', w: 1920, h: 1200, pix: 5.86, fullWell: 32000, readNoise: 6.5, bits: 12, fps: 164, shutter: 'global', mono: true, note: '大像素、满阱深、高帧率；适合快速扫描' },
  { id: 'imx250', name: '500 万 · IMX250', w: 2448, h: 2048, pix: 3.45, fullWell: 10500, readNoise: 2.4, bits: 12, fps: 75, shutter: 'global', mono: true, note: '工业视觉主力型号，像素与噪声均衡' },
  { id: 'imx304', name: '1200 万 · IMX304', w: 4096, h: 3000, pix: 3.45, fullWell: 10500, readNoise: 2.4, bits: 12, fps: 23, shutter: 'global', mono: true, note: '同像素、大靶面：视场更大，帧率更低' },
  { id: 'imx183', name: '2000 万 · IMX183', w: 5472, h: 3648, pix: 2.4, fullWell: 15000, readNoise: 2.2, bits: 12, fps: 19, shutter: 'rolling', mono: true, note: '小像素高分辨率，但卷帘快门，运动时会斜切' },
  { id: 'imx183c', name: '2000 万 · IMX183 彩色', w: 5472, h: 3648, pix: 2.4, fullWell: 15000, readNoise: 2.2, bits: 12, fps: 19, shutter: 'rolling', mono: false, note: '彩色 Bayer：每个颜色只采 1/4 像素，有效分辨率下降约一半' },
  { id: 'imx990', name: '130 万 · IMX990 短波红外', w: 1296, h: 1032, pix: 5.0, fullWell: 120000, readNoise: 70, bits: 12, fps: 130, shutter: 'global', mono: true, swir: true, note: 'InGaAs，400–1700 nm；读出噪声大，可见光下量子效率低' },
];

// 显微物镜（无限远校正，配 f=200 mm 镜筒透镜）+ 远心镜头 + 定焦 FA 镜头
export const LENSES = [
  { id: 'tc05', kind: '远心镜头', name: '0.5× 远心', M: 0.5, NA: 0.023, f: null, wd: 110, note: '视场大、无透视误差，但 NA 小，分辨率有限' },
  { id: 'tc1', kind: '远心镜头', name: '1× 远心', M: 1, NA: 0.04, f: null, wd: 110, note: '尺寸测量常用；看不到微米级缺陷' },
  { id: 'tc2', kind: '远心镜头', name: '2× 远心', M: 2, NA: 0.06, f: null, wd: 65, note: '' },
  { id: 'fa25', kind: '定焦 FA 镜头', name: 'f25 mm · F/2.8', M: 0.14, NA: 0.025, f: 25, wd: 180, fno: 2.8, note: '普通工业镜头：有透视误差，F 数可调' },
  { id: 'fa50', kind: '定焦 FA 镜头', name: 'f50 mm · F/2.8', M: 0.3, NA: 0.045, f: 50, wd: 170, fno: 2.8, note: '' },
  { id: 'ob2', kind: '显微物镜', name: '2× / NA 0.055', M: 2, NA: 0.055, f: 100, wd: 34, note: '' },
  { id: 'ob5', kind: '显微物镜', name: '5× / NA 0.14', M: 5, NA: 0.14, f: 40, wd: 34, note: '整面扫描常用：一次看清 Φ2.6 mm 的大半' },
  { id: 'ob10', kind: '显微物镜', name: '10× / NA 0.28', M: 10, NA: 0.28, f: 20, wd: 33.5, note: '本产线主力：10 µm 点子看得清' },
  { id: 'ob20', kind: '显微物镜', name: '20× / NA 0.42', M: 20, NA: 0.42, f: 10, wd: 20, note: '' },
  { id: 'ob50', kind: '显微物镜', name: '50× / NA 0.55', M: 50, NA: 0.55, f: 4, wd: 13, note: '亚微米分辨，但景深只有约 2 µm、视场很小' },
  { id: 'ob100', kind: '显微物镜', name: '100× / NA 0.9', M: 100, NA: 0.9, f: 2, wd: 1, note: '分辨率极限；工作距离 1 mm，产线上几乎不可用' },
];

export const LIGHTS = [
  { id: 'darkring', name: '低角度环形光（暗场）', angle: 70, note: '光从侧面斜射，光滑表面把光反射走，只有缺陷把光散射进镜头——缺陷发亮' },
  { id: 'coax', name: '同轴光（明场）', angle: 0, note: '光沿光轴照下来，光滑表面反光进镜头——背景亮、缺陷暗' },
  { id: 'ring', name: '高角度环形光', angle: 25, note: '入射角小：容易被大 NA 物镜“接住”，暗场退化成亮场' },
  { id: 'dome', name: '穹顶漫射光', angle: null, note: '各方向均匀照明，消除反光但缺陷对比度也低' },
  { id: 'back', name: '背光', angle: null, note: '光从工件背后穿过来：透明玻璃上只看得到不透光的异物和崩边' },
];

export const WAVELENGTHS = [
  { nm: 405, name: '405 紫' }, { nm: 460, name: '460 蓝' }, { nm: 525, name: '525 绿' },
  { nm: 630, name: '630 红' }, { nm: 850, name: '850 近红外' }, { nm: 550, name: '白光' },
];

// 规范要求（来自福特科楔角片判级：Φ0.9 内点子 <10 µm、划痕宽 <10 µm）
export const REQ = { digUm: 10, scratchUm: 2, apertureMm: 2.6 };

// 传感器量子效率（随波长）：硅基 / InGaAs
export function qe(cam, nm) {
  if (cam.swir) return nm < 900 ? 0.15 : 0.8;
  const pts = [[405, 0.55], [460, 0.68], [525, 0.72], [550, 0.7], [630, 0.6], [850, 0.28]];
  let q = pts[0][1];
  for (const [l, v] of pts) if (nm >= l) q = v;
  return cam.mono ? q : q * 0.6; // 彩色滤光片吸收
}

// 有效 NA：FA 镜头由 F 数决定物方 NA ≈ M / (2 F (1+M))，显微物镜由标称值决定
export function effectiveNA(lens, fno) {
  if (lens.fno && fno) return Math.min(0.2, lens.M / (2 * fno * (1 + lens.M)));
  return lens.NA;
}

/**
 * 计算整套配置的指标。
 * cfg: { cam, lens, light, nm, NA?, M?, fno?, exposureMs, intensity(0–1), speed(mm/s), lightAngle?, defocusUm }
 */
export function metrics(cfg) {
  const { cam, lens } = cfg;
  const M = cfg.M ?? lens.M;
  const NA = cfg.NA ?? effectiveNA(lens, cfg.fno);
  const lam = (cfg.nm || 550) / 1000; // µm
  const bayer = cam.mono ? 1 : 2;
  const pObj = (cam.pix / M) * bayer;                 // 物方有效像素 µm
  const fovW = (cam.w * cam.pix) / M / 1000, fovH = (cam.h * cam.pix) / M / 1000; // mm
  const rOpt = (0.61 * lam) / NA;                     // µm
  const rSys = Math.sqrt(rOpt * rOpt + (2 * pObj) ** 2);
  const nyquistOk = pObj <= rOpt / 2;
  const dof = lam / (NA * NA) + pObj / NA;            // µm
  const fImg = M / (2 * NA);                          // 像方 F 数
  // 曝光量（电子数）：亮场背景的满阱占比，暗场按散射信号另算
  const irr = (NA / Math.max(M, 0.05)) ** 2 / (0.28 / 10) ** 2; // 以 10×/0.28 为 1
  const e0 = 6000 * irr * (cfg.intensity ?? 0.6) * (cfg.exposureMs ?? 2) * qe(cam, cfg.nm || 550) / 0.72;
  const blurPx = ((cfg.speed || 0) * 1000 * (cfg.exposureMs ?? 2) / 1000) / pObj;
  const lightAngle = cfg.lightAngle ?? cfg.light.angle;
  const darkfieldOk = cfg.light.id === 'darkring' || cfg.light.id === 'ring'
    ? Math.sin((lightAngle * Math.PI) / 180) > NA : null;
  const shots = Math.ceil(REQ.apertureMm / fovW) * Math.ceil(REQ.apertureMm / fovH);
  const defocusBlur = Math.max(0, Math.abs(cfg.defocusUm || 0) - dof / 2) * NA; // 离焦弥散半径 µm
  return {
    M, NA, lam, pObj, fovW, fovH, rOpt, rSys, nyquistOk, dof, fImg, e0, blurPx, darkfieldOk, shots, defocusBlur,
    wd: lens.wd, fps: cam.fps,
    canDig: rSys <= REQ.digUm / 2 && defocusBlur < REQ.digUm / 2,
    canScratch: rSys <= REQ.scratchUm * 2 && defocusBlur < REQ.scratchUm,
    limitedBy: nyquistOk ? 'optics' : 'pixel',
  };
}

// ---------------- 样品（物方坐标 µm，原点在工件中心） ----------------
// 缺陷样片：一块楔角片表面，含各尺度的真缺陷与伪缺陷
export function sampleDefects(seed = 7) {
  const rnd = mulberry32(seed);
  const d = [];
  d.push({ t: 'scratch', x0: -160, y0: -40, x1: 140, y1: 10, w: 2 });          // 2 µm 细划痕
  d.push({ t: 'scratch', x0: -120, y0: 90, x1: 60, y1: 150, w: 6 });           // 6 µm 划痕
  d.push({ t: 'dig', x: -60, y: -120, r: 1.5 });                                // 3 µm 麻点
  d.push({ t: 'dig', x: 20, y: -110, r: 5 });                                   // 10 µm 麻点（判级临界）
  d.push({ t: 'dig', x: 110, y: -100, r: 12 });                                 // 24 µm 麻点
  d.push({ t: 'dust', x: 120, y: 80, r: 14, seed: Math.floor(rnd() * 1e6) });  // 灰尘：浮在表面上 ~8 µm
  d.push({ t: 'stain', x: -40, y: 40, r: 30 });                                 // 水渍：淡环
  for (let i = 0; i < 6; i++) d.push({ t: 'dig', x: -180 + rnd() * 360, y: -180 + rnd() * 360, r: 0.6 + rnd() * 0.8 }); // 亚微米麻点
  return d;
}

// 分辨率板：一组从 1 µm 到 32 µm 周期的线对
export const TARGET_PERIODS = [1, 2, 4, 8, 16, 32];

/**
 * 物方真值：给定照明，点 (x,y) 处的反射/散射亮度（0–1），以及该点相对表面的高度（µm，用于离焦）。
 * 返回 [亮度, 高度]
 */
function scene(kind, defects, dx, x, y) {
  // 比采样格还细的缺陷按能量守恒加粗：宽度补到一个格、亮度按面积折算，保证积分到像素后总光量不变
  const minR = dx / 2;
  if (kind === 'target') {
    // 6 组线对，每组 6 条亮线：横向排布
    const gx = Math.floor((x + 192) / 64);
    if (gx < 0 || gx >= TARGET_PERIODS.length || Math.abs(y) > 60) return [0, 0];
    const p = TARGET_PERIODS[gx];
    const lx = (x + 192) - gx * 64 - 4;
    if (lx < 0 || lx > p * 6) return [0, 0];
    const on = (lx % p) < p / 2 ? 1 : 0;
    return [on, 0];
  }
  let v = 0, h = 0;
  if (x * x + y * y > 1300 * 1300) return [0.3 + 0.25 * Math.sin(y * 0.9 + Math.sin(x * 0.013) * 3) ** 8, 0]; // Φ2.6 孔径外：SUS304 工装盘拉丝纹
  for (const d of defects) {
    const pad = (d.r || d.w || 0) * 1.7 + minR + 4; // 包围盒快速剔除
    if (d.t === 'scratch') {
      if (x < Math.min(d.x0, d.x1) - pad || x > Math.max(d.x0, d.x1) + pad || y < Math.min(d.y0, d.y1) - pad || y > Math.max(d.y0, d.y1) + pad) continue;
      const dx = d.x1 - d.x0, dy = d.y1 - d.y0, L2 = dx * dx + dy * dy;
      const u = Math.max(0, Math.min(1, ((x - d.x0) * dx + (y - d.y0) * dy) / L2));
      const px = d.x0 + u * dx - x, py = d.y0 + u * dy - y;
      const dist = Math.sqrt(px * px + py * py);
      const hw = Math.max(d.w / 2, minR);
      if (dist < hw) { v = Math.max(v, (d.w / 2) / hw); h = -1; }
    } else if (Math.abs(x - d.x) > pad || Math.abs(y - d.y) > pad) {
      continue;
    } else if (d.t === 'dig') {
      const r = Math.hypot(x - d.x, y - d.y);
      const rr = Math.max(d.r, minR);
      if (r < rr) { v = Math.max(v, (d.r / rr) ** 2); h = -d.r * 0.4; }
    } else if (d.t === 'dust') {
      const a = Math.atan2(y - d.y, x - d.x);
      const rr = d.r * (1 + 0.35 * Math.sin(3 * a + d.seed) + 0.2 * Math.sin(5 * a));
      if (Math.hypot(x - d.x, y - d.y) < rr) { v = Math.max(v, 0.9); h = 8; }
    } else if (d.t === 'stain') {
      const r = Math.hypot(x - d.x, y - d.y);
      const ring = Math.exp(-(((r - d.r) / Math.max(3, minR)) ** 2)) * Math.min(1, 3 / Math.max(3, minR));
      if (ring > 0.05) v = Math.max(v, 0.25 * ring);
    }
  }
  return [v, h];
}

// 把“缺陷强度”按照明方式映射成相机看到的亮度
function illuminate(lightId, darkOk, defectV, isDust, isStain, nm) {
  const scatterBoost = Math.min(1.6, (550 / nm) ** 1.2); // 短波散射更强
  switch (lightId) {
    case 'darkring':
    case 'ring': {
      const bg = darkOk ? 0.015 : 0.62;               // 暗场失效时直射反光进入
      const sig = defectV * 0.85 * scatterBoost;
      return darkOk ? bg + sig : bg + sig * 0.25;      // 失效时缺陷淹没在亮背景里
    }
    case 'coax': return 0.7 - defectV * (isStain ? 0.15 : 0.55);
    case 'dome': return 0.5 - defectV * (isStain ? 0.05 : 0.18);
    case 'back': return 0.75 - (isDust ? 0.65 * defectV : isStain ? 0 : 0.06 * defectV);
    default: return 0;
  }
}

/**
 * 仿真相机图像：渲染一块 n×n 传感器像素的窗口。
 * cfg 同 metrics；opts: { kind: 'defects'|'target', n, cx, cy, seed }
 * 返回 { img: Float32Array(n*n)（0–1，已含噪声与量化）, n, pObj, saturated(比例), snr }
 */
export function renderWindow(cfg, opts = {}) {
  const m = metrics(cfg);
  const n = opts.n || 160;
  const kind = opts.kind || 'defects';
  const defects = opts.defects || sampleDefects();
  const cx = opts.cx || 0, cy = opts.cy || 0;
  const light = cfg.light;
  const nm = cfg.nm || 550;
  // 细网格：每像素 ss×ss 个子样点，保证 PSF 与细缺陷都被采到
  const sigmaUm = Math.max(0.21 * m.lam / m.NA, 0.05);
  const step = Math.min(m.pObj / 2, sigmaUm / 1.5, 0.5);
  const ss = Math.max(1, Math.min(8, Math.floor(1280 / n), Math.ceil(m.pObj / step)));
  const N = n * ss, dx = m.pObj / ss;
  const x0 = cx - (n * m.pObj) / 2, y0 = cy - (n * m.pObj) / 2;
  const fine = new Float32Array(N * N);
  const heights = new Float32Array(N * N);
  for (let j = 0; j < N; j++) {
    const y = y0 + (j + 0.5) * dx;
    for (let i = 0; i < N; i++) {
      const x = x0 + (i + 0.5) * dx;
      const [v, h] = scene(kind, defects, dx, x, y);
      const isDust = h > 4, isStain = v > 0 && v < 0.3 && h === 0 && kind !== 'target';
      fine[j * N + i] = illuminate(light.id, m.darkfieldOk !== false, v, isDust, isStain, nm);
      heights[j * N + i] = h;
    }
  }
  // 点扩散：衍射 σ + 整体离焦弥散 + 灰尘自身离焦（浮在表面上方 8 µm）
  const defocus = Math.max(0, Math.abs(cfg.defocusUm || 0) - m.dof / 2) * m.NA;
  const sig = Math.sqrt(sigmaUm ** 2 + (defocus / 1.5) ** 2) / dx;
  let blurred = gaussBlur(fine, N, sig);
  const dustDefocus = Math.max(0, 8 - m.dof / 2) * m.NA / 1.5 / dx;
  if (dustDefocus > 0.5 && kind === 'defects') {
    const dustBlur = gaussBlur(fine, N, Math.sqrt(sig * sig + dustDefocus * dustDefocus));
    // 灰尘区域用更模糊的版本：先找灰尘掩膜再扩张
    const mask = gaussBlur(Float32Array.from(heights, (h) => (h > 4 ? 1 : 0)), N, dustDefocus);
    for (let k = 0; k < blurred.length; k++) blurred[k] = blurred[k] * (1 - Math.min(1, mask[k] * 1.5)) + dustBlur[k] * Math.min(1, mask[k] * 1.5);
  }
  // 运动拖影（沿 x）
  const motion = m.blurPx * ss;
  if (motion > 0.5) blurred = boxX(blurred, N, Math.round(motion));
  // 卷帘快门：每行时间差导致斜切
  const shear = cam_isRolling(cfg) ? (cfg.speed || 0) * 1000 * (1 / cfg.cam.fps) / cfg.cam.h / m.pObj : 0;
  // 积分到像素 + 噪声 + 量化
  const rnd = mulberry32(opts.seed ?? 11);
  const img = new Float32Array(n * n);
  const fw = cfg.cam.fullWell, rn = cfg.cam.readNoise, levels = 2 ** cfg.cam.bits - 1;
  let sat = 0, sumS = 0, sumN = 0;
  for (let y = 0; y < n; y++) {
    const sh = Math.round(shear * y * ss);
    for (let x = 0; x < n; x++) {
      let s = 0;
      for (let j = 0; j < ss; j++) for (let i = 0; i < ss; i++) {
        const xx = Math.min(N - 1, Math.max(0, x * ss + i + sh));
        s += blurred[(y * ss + j) * N + xx];
      }
      s /= ss * ss;
      const e = s * m.e0;                                   // 电子数
      const noise = Math.sqrt(Math.max(e, 0) + rn * rn) * gauss(rnd);
      let v = Math.min(fw, Math.max(0, e + noise)) / fw;
      if (v >= 0.999) sat++;
      v = Math.round(v * levels) / levels;
      img[y * n + x] = v;
      sumS += e; sumN += e + rn * rn;
    }
  }
  const meanE = sumS / (n * n);
  return { img, n, pObj: m.pObj, saturated: sat / (n * n), snr: meanE / Math.sqrt(sumN / (n * n) || 1), metrics: m };
}

const cam_isRolling = (cfg) => cfg.cam.shutter === 'rolling' && (cfg.speed || 0) > 0;


// 高斯模糊：三次盒式模糊近似（O(N²)，与 σ 无关——大离焦时也不会卡）
export function gaussBlur(src, N, sigma) {
  if (sigma < 0.3) return Float32Array.from(src);
  const r = Math.max(1, Math.min(Math.round((Math.sqrt(sigma * sigma * 4 + 1) - 1) / 2), N)); // 3 次盒宽 2r+1 的方差 = σ²
  let a = Float32Array.from(src), b = new Float32Array(N * N);
  for (let pass = 0; pass < 3; pass++) {
    boxLine(a, b, N, r, true); boxLine(b, a, N, r, false);
  }
  return a;
}

// 一维滑动平均（边界外延），horiz=true 沿 x
function boxLine(src, dst, N, r, horiz) {
  const L = 2 * r + 1;
  for (let line = 0; line < N; line++) {
    const at = (i) => { const c = Math.min(N - 1, Math.max(0, i)); return horiz ? src[line * N + c] : src[c * N + line]; };
    let s = 0;
    for (let i = -r; i <= r; i++) s += at(i);
    for (let i = 0; i < N; i++) {
      if (horiz) dst[line * N + i] = s / L; else dst[i * N + line] = s / L;
      s += at(i + r + 1) - at(i - r);
    }
  }
}

function boxX(src, N, L) {
  const out = new Float32Array(N * N);
  for (let y = 0; y < N; y++) {
    let s = 0;
    for (let i = 0; i < L; i++) s += src[y * N + Math.min(N - 1, i)];
    for (let x = 0; x < N; x++) {
      out[y * N + x] = s / L;
      s += src[y * N + Math.min(N - 1, x + L)] - src[y * N + x];
    }
  }
  return out;
}

/**
 * 一句话结论：这套配置能不能用在楔角片产线上，卡在哪里。确定性规则。
 */
export function verdict(m, cfg) {
  const issues = [];
  if (m.darkfieldOk === false) issues.push(`光源入射角 ${cfg.lightAngle ?? cfg.light.angle}° 的正弦 ${Math.sin(((cfg.lightAngle ?? cfg.light.angle) * Math.PI) / 180).toFixed(2)} ≤ NA ${m.NA.toFixed(2)}：直射反光进了物镜，暗场退化成亮场`);
  if (!m.canDig) issues.push(`系统分辨率 ${m.rSys.toFixed(1)} µm：暗场里能看到亮点，但量不准 10 µm 判级临界点子的大小，压线件会判错`);
  if (!m.nyquistOk) issues.push(`物方像素 ${m.pObj.toFixed(2)} µm > 光学分辨率的一半（${(m.rOpt / 2).toFixed(2)} µm）：像素是瓶颈，换更高倍率或更小像素`);
  if (m.dof < 5) issues.push(`景深只有 ${m.dof.toFixed(1)} µm：工件在托盘孔里稍一倾斜就离焦，灰尘（浮在表面上 ~8 µm）会糊成一团`);
  if (m.shots > 20) issues.push(`视场 ${m.fovW.toFixed(2)}×${m.fovH.toFixed(2)} mm，一个 Φ2.6 mm 孔径要拍 ${m.shots} 张，节拍不够`);
  if (m.blurPx > 1) issues.push(`扫描拖影 ${m.blurPx.toFixed(1)} 像素：缩短曝光或降速`);
  if (m.wd < 5) issues.push(`工作距离 ${m.wd} mm，托盘上料时容易撞镜头`);
  if (m.e0 < 300) issues.push('信号太弱（不足 300 电子），噪声明显：加大光强或曝光');
  return { ok: issues.length === 0, issues };
}
