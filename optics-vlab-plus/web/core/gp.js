// 一维高斯过程回归（RBF 核）+ 主动学习选点
// 用于 λ–z 标定：输入为台面高度 z（µm），输出为峰值波长 λ（nm）。
// 先减去一条直线趋势再做 GP，残差小、外推稳。

function cholesky(A) {
  const n = A.length;
  const L = A.map(() => new Array(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let s = A[i][j];
      for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
      if (i === j) {
        if (s <= 0) s = 1e-12;
        L[i][j] = Math.sqrt(s);
      } else L[i][j] = s / L[j][j];
    }
  }
  return L;
}

function solveL(L, b) { // L y = b
  const y = [];
  for (let i = 0; i < L.length; i++) {
    let s = b[i];
    for (let k = 0; k < i; k++) s -= L[i][k] * y[k];
    y.push(s / L[i][i]);
  }
  return y;
}

function solveLT(L, y) { // Lᵀ x = y
  const n = L.length;
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = y[i];
    for (let k = i + 1; k < n; k++) s -= L[k][i] * x[k];
    x[i] = s / L[i][i];
  }
  return x;
}

function linfit(xs, ys) {
  const n = xs.length;
  if (n < 2) return { a: n ? ys[0] : 0, b: 0 };
  const mx = xs.reduce((s, v) => s + v, 0) / n;
  const my = ys.reduce((s, v) => s + v, 0) / n;
  let sxx = 0, sxy = 0;
  for (let i = 0; i < n; i++) { sxx += (xs[i] - mx) ** 2; sxy += (xs[i] - mx) * (ys[i] - my); }
  const b = sxx > 0 ? sxy / sxx : 0;
  return { a: my - b * mx, b };
}

export function fitGP(xs, ys, { lengthscale = 120, sigmaF = 3, noise = 0.05, prior = null, priorFn = null } = {}) {
  // priorFn: 物理先验曲线 z → λ（设计值），GP 只学"真机偏离设计"的残差——物理先验 + 数据
  // prior: 先验趋势 {a,b}；都没有时，趋势用一条直线
  const base = priorFn || null;
  const trend = base ? { a: 0, b: 0 } : prior || linfit(xs, ys);
  const mu = (x) => (base ? base(x) : trend.a + trend.b * x);
  const r = ys.map((y, i) => y - mu(xs[i]));
  const k = (a, b) => sigmaF * sigmaF * Math.exp(-0.5 * ((a - b) / lengthscale) ** 2);
  const K = xs.map((a) => xs.map((b) => k(a, b)));
  for (let i = 0; i < xs.length; i++) K[i][i] += noise * noise;
  const L = xs.length ? cholesky(K) : [];
  const alpha = xs.length ? solveLT(L, solveL(L, r)) : [];
  return {
    xs, ys, trend, L, alpha, k, sigmaF, noise,
    predict(x) {
      const ks = xs.map((a) => k(a, x));
      let mean = mu(x);
      for (let i = 0; i < ks.length; i++) mean += ks[i] * alpha[i];
      let v = sigmaF * sigmaF;
      if (xs.length) {
        const w = solveL(L, ks);
        v -= w.reduce((s, t) => s + t * t, 0);
      }
      // 没有先验趋势时，趋势斜率本身也不确定：两端外推额外加方差
      if (!prior && !base && xs.length < 2) v += sigmaF * sigmaF * 4;
      return { mean, sd: Math.sqrt(Math.max(v, 1e-12)) };
    },
  };
}

// 主动学习：在候选高度里选预测不确定度最大的点（排除已测点附近）
export function suggestNext(gp, candidates) {
  let best = null, bestSd = -1;
  for (const c of candidates) {
    if (gp.xs.some((x) => Math.abs(x - c) < 1e-6)) continue;
    const { sd } = gp.predict(c);
    if (sd > bestSd) { bestSd = sd; best = c; }
  }
  return { x: best, sd: bestSd };
}

// 反解：已知 λ，求高度 z（λ(z) 随 z 单调递减），返回均值与 1σ 高度不确定度
export function invert(gp, lambda, zMin, zMax) {
  let lo = zMin, hi = zMax;
  const f = (z) => gp.predict(z).mean - lambda;
  for (let k = 0; k < 80; k++) {
    const mid = (lo + hi) / 2;
    if (f(mid) > 0) lo = mid; else hi = mid;
  }
  const z = (lo + hi) / 2;
  const h = (zMax - zMin) * 1e-4;
  const slope = (gp.predict(z + h).mean - gp.predict(z - h).mean) / (2 * h);
  const { sd } = gp.predict(z);
  return { z, sdZ: Math.abs(sd / (slope || 1e-9)) };
}

// 整个量程上的平均不确定度（µm），用于"不确定度带收窄"指标
export function meanHeightUncertainty(gp, zMin, zMax, n = 40) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const z = zMin + ((i + 0.5) / n) * (zMax - zMin);
    const h = (zMax - zMin) * 1e-4;
    const slope = (gp.predict(z + h).mean - gp.predict(z - h).mean) / (2 * h);
    s += gp.predict(z).sd / Math.abs(slope || 1e-9);
  }
  return s / n;
}
