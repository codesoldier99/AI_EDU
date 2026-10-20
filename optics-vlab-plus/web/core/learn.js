// 学生亲手训练的甄别模型：L2 正则逻辑回归 + Bootstrap 集成（用集成分歧度量"模型自己有多不确定"）

import { rng as makeRng } from './rng.js';

const sigmoid = (z) => 1 / (1 + Math.exp(-z));

export function trainLogistic(X, y, { lr = 0.5, l2 = 0.01, epochs = 300 } = {}) {
  const d = X[0]?.length || 0;
  const w = new Array(d).fill(0);
  let b = 0;
  const n = X.length;
  const history = [];
  if (!n) return { w, b, history };
  for (let e = 0; e < epochs; e++) {
    if (e % 10 === 0) history.push(logLoss({ w, b }, X, y));
    const gw = new Array(d).fill(0);
    let gb = 0;
    for (let i = 0; i < n; i++) {
      let z = b;
      for (let j = 0; j < d; j++) z += w[j] * X[i][j];
      const err = sigmoid(z) - y[i];
      for (let j = 0; j < d; j++) gw[j] += err * X[i][j];
      gb += err;
    }
    for (let j = 0; j < d; j++) w[j] -= lr * (gw[j] / n + l2 * w[j]);
    b -= (lr * gb) / n;
  }
  history.push(logLoss({ w, b }, X, y));
  return { w, b, history };
}

export function predict(model, x) {
  let z = model.b;
  for (let j = 0; j < x.length; j++) z += model.w[j] * x[j];
  return sigmoid(z);
}

export function logLoss(model, X, y) {
  let s = 0;
  for (let i = 0; i < X.length; i++) {
    const p = Math.min(1 - 1e-9, Math.max(1e-9, predict(model, X[i])));
    s -= y[i] * Math.log(p) + (1 - y[i]) * Math.log(1 - p);
  }
  return X.length ? s / X.length : 0;
}

export function trainEnsemble(X, y, opts = {}, k = 5, seed = 11) {
  const r = makeRng(seed);
  const main = trainLogistic(X, y, opts);
  const members = [];
  for (let m = 0; m < k; m++) {
    const Xi = [], yi = [];
    for (let i = 0; i < X.length; i++) {
      const j = Math.floor(r() * X.length);
      Xi.push(X[j]); yi.push(y[j]);
    }
    members.push(trainLogistic(Xi, yi, opts));
  }
  return {
    main, members,
    predict(x) {
      const p = predict(main, x);
      const ps = members.map((m) => predict(m, x));
      const mean = ps.reduce((s, v) => s + v, 0) / ps.length;
      const sd = Math.sqrt(ps.reduce((s, v) => s + (v - mean) ** 2, 0) / ps.length);
      return { p, spread: sd };
    },
  };
}

export function confusion(yTrue, yPred) {
  const m = { tp: 0, fp: 0, tn: 0, fn: 0 };
  for (let i = 0; i < yTrue.length; i++) {
    if (yTrue[i] && yPred[i]) m.tp++;
    else if (!yTrue[i] && yPred[i]) m.fp++;
    else if (!yTrue[i] && !yPred[i]) m.tn++;
    else m.fn++;
  }
  const n = yTrue.length || 1;
  return { ...m, acc: (m.tp + m.tn) / n, recall: m.tp / Math.max(1, m.tp + m.fn), precision: m.tp / Math.max(1, m.tp + m.fp) };
}
