// 第 18 步进阶：在浏览器里训练卷积网络（CNN）甄别真缺陷 / 伪缺陷。
//
// 分成两半：
//   · 数据部分（裁图块、拼高度通道、增强、划分验证集、指标）是纯函数，Node 可测、结果确定；
//   · 模型部分（建网、训练、显著图）接收注入的 tf 对象，在浏览器里走 WebGL，不支持时退到 CPU。
//
// 铁律不变：网络只回答"这个亮点是不是缺陷"，合不合格仍由企业规范的确定性规则判定。
// CNN 是对照实验，不替换第 19–26 步使用的逻辑回归集成，也不改变第 18 步的计分（仍按逻辑回归的验证准确率）。
// 原因：GPU 浮点在不同显卡上不逐位一致，计分必须可复算。

import { UM_PER_PX } from './inspect.js';

export const PATCH = 28; // 28 px × 5.5 µm ≈ 154 µm，与第 17 步标注图块一致

// 与界面显示同一套亮度映射（平方根压缩），保证学生看到的就是网络看到的
const tone = (v) => Math.sqrt(Math.min(1, Math.max(0, v) * 2.2));

// 以亮点质心为中心裁一个 PATCH×PATCH 的图块，越界补 0
export function extractPatch(render, b, size = PATCH) {
  const { img, N } = render;
  const out = new Float32Array(size * size);
  const x0 = Math.round(b.cx) - (size >> 1), y0 = Math.round(b.cy) - (size >> 1);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const sx = x0 + x, sy = y0 + y;
    out[y * size + x] = sx >= 0 && sy >= 0 && sx < N && sy < N ? tone(img[sy * N + sx]) : 0;
  }
  return out;
}

// 第一幕测高接入：把相对表面高度（µm）压成 [-1, 1]，作为整张常值平面的第二通道
export const heightPlaneValue = (hUm) => Math.max(-1, Math.min(1, (hUm ?? 0) / 5)); // 麻点 -0.5～-5 µm，灰尘 +4 µm 以上

// 8 种二面体变换（旋转 0/90/180/270 × 是否翻转）。缺陷没有方向性，所以这些都是“同一个样本”
export function dihedral(p, size, k) {
  const out = new Float32Array(size * size);
  const flip = k >= 4, rot = k % 4;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let u = flip ? size - 1 - x : x, v = y;
    for (let r = 0; r < rot; r++) { const t = u; u = size - 1 - v; v = t; }
    out[v * size + u] = p[y * size + x];
  }
  return out;
}

// 验证集按工件划分（同一工件的亮点不会一半在训练、一半在验证，否则会“偷看”）
export const isValPiece = (pi) => pi % 5 === 0;

// 组织数据集
//   source: 'manual' 只用第 17 步亲手标注；'library' 再加上产线历史标注库（非验证工件的全部候选，带金标准）
//   samples: [{ pi, bi, patch, h, y }]，y 为 1=真缺陷 0=伪缺陷
export function buildSplit(samples, labels, { source = 'manual' } = {}) {
  const train = [], val = [];
  let droppedManual = 0;
  for (const s of samples) {
    const key = `${s.pi}:${s.bi}`;
    if (isValPiece(s.pi)) {
      val.push(s);
      if (key in labels) droppedManual++;
      continue;
    }
    if (source === 'manual') {
      if (key in labels) train.push({ ...s, y: labels[key] ? 1 : 0 }); // 用学生自己的标注（可能标错）
    } else {
      train.push(key in labels ? { ...s, y: labels[key] ? 1 : 0 } : s);
    }
  }
  return { train, val, droppedManual };
}

// 打包成张量所需的扁平数组。channels=1 只用图像，channels=2 再加高度平面
export function pack(list, { channels = 2, augment = false, size = PATCH } = {}) {
  const reps = augment ? 8 : 1;
  const n = list.length * reps;
  const x = new Float32Array(n * size * size * channels);
  const y = new Float32Array(n);
  let k = 0;
  for (const s of list) {
    for (let r = 0; r < reps; r++) {
      const p = r ? dihedral(s.patch, size, r) : s.patch;
      const hv = heightPlaneValue(s.h);
      const base = k * size * size * channels;
      for (let i = 0; i < size * size; i++) {
        x[base + i * channels] = p[i];
        if (channels === 2) x[base + i * channels + 1] = hv;
      }
      y[k++] = s.y;
    }
  }
  return { x, y, n, shape: [n, size, size, channels] };
}

// 类别权重：让少数类在损失里“说话声音一样大”
export function classWeights(ys) {
  let pos = 0; for (const v of ys) pos += v;
  const neg = ys.length - pos;
  if (!pos || !neg) return { 0: 1, 1: 1 };
  return { 0: ys.length / (2 * neg), 1: ys.length / (2 * pos) };
}

// 指标：真缺陷召回（漏检的反面）、伪缺陷误报率（过杀的来源）、准确率
export function metrics(yTrue, prob, thr = 0.5) {
  let tp = 0, fp = 0, tn = 0, fn = 0;
  for (let i = 0; i < yTrue.length; i++) {
    const p = prob[i] >= thr;
    if (yTrue[i] && p) tp++; else if (!yTrue[i] && p) fp++; else if (!yTrue[i] && !p) tn++; else fn++;
  }
  const n = yTrue.length || 1;
  return { tp, fp, tn, fn, acc: (tp + tn) / n, recall: tp / Math.max(1, tp + fn), fpr: fp / Math.max(1, fp + tn) };
}

// 结构描述（界面画框图、算参数量用）
export function archSpec({ width = 8, depth = 2, channels = 2, size = PATCH }) {
  const layers = [{ kind: 'input', label: `${size}×${size}×${channels}` }];
  let c = channels, s = size, params = 0;
  for (let d = 0; d < depth; d++) {
    const f = width * 2 ** d;
    params += 9 * c * f + f;
    layers.push({ kind: 'conv', label: `卷积 3×3×${f}`, out: `${s}×${s}×${f}` });
    s = Math.floor(s / 2); c = f;
    layers.push({ kind: 'pool', label: '池化 2×2', out: `${s}×${s}×${f}` });
  }
  const flat = s * s * c;
  params += flat * 32 + 32 + 32 + 1;
  layers.push({ kind: 'dense', label: '全连接 32' }, { kind: 'out', label: 'σ 是缺陷的概率' });
  return { layers, params, fieldUm: Math.round(size * UM_PER_PX) };
}

// ---------------- 以下需要注入 tf ----------------

// 选后端：优先 WebGL（GPU），失败退 CPU。返回实际用上的后端名与显卡描述
export async function pickBackend(tf) {
  for (const be of ['webgl', 'cpu']) {
    try { if (await tf.setBackend(be)) { await tf.ready(); return { backend: tf.getBackend(), gpu: be === 'webgl' ? gpuName() : '' }; } } catch { /* 下一个 */ }
  }
  return { backend: tf.getBackend(), gpu: '' };
}
function gpuName() {
  try {
    const gl = document.createElement('canvas').getContext('webgl2') || document.createElement('canvas').getContext('webgl');
    const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
    return ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)).replace(/ANGLE \(|\)$/g, '').slice(0, 60) : 'WebGL';
  } catch { return 'WebGL'; }
}

export function buildModel(tf, { width = 8, depth = 2, channels = 2, size = PATCH, lr = 0.003, dropout = 0.3, seed = 7 } = {}) {
  const m = tf.sequential();
  for (let d = 0; d < depth; d++) {
    m.add(tf.layers.conv2d({
      ...(d === 0 ? { inputShape: [size, size, channels] } : {}),
      filters: width * 2 ** d, kernelSize: 3, padding: 'same', activation: 'relu',
      kernelInitializer: tf.initializers.heNormal({ seed: seed + d }),
    }));
    m.add(tf.layers.maxPooling2d({ poolSize: 2 }));
  }
  m.add(tf.layers.flatten());
  m.add(tf.layers.dense({ units: 32, activation: 'relu', kernelInitializer: tf.initializers.heNormal({ seed: seed + 10 }) }));
  if (dropout > 0) m.add(tf.layers.dropout({ rate: dropout, seed: seed + 11 }));
  m.add(tf.layers.dense({ units: 1, activation: 'sigmoid', kernelInitializer: tf.initializers.glorotUniform({ seed: seed + 12 }) }));
  m.compile({ optimizer: tf.train.adam(lr), loss: 'binaryCrossentropy', metrics: ['accuracy'] });
  return m;
}

// 训练：每轮回调一次（画曲线、让出主线程）。返回历史与用时
export async function train(tf, model, trainSet, valSet, { epochs = 12, batchSize = 32, balance = true, onEpoch, shouldStop } = {}) {
  const xs = tf.tensor4d(trainSet.x, trainSet.shape), ys = tf.tensor2d(trainSet.y, [trainSet.n, 1]);
  const xv = tf.tensor4d(valSet.x, valSet.shape), yv = tf.tensor2d(valSet.y, [valSet.n, 1]);
  const t0 = performance.now();
  const hist = [];
  try {
    await model.fit(xs, ys, {
      epochs, batchSize, shuffle: true, validationData: [xv, yv],
      classWeight: balance ? classWeights(trainSet.y) : undefined,
      callbacks: {
        onEpochEnd: async (ep, logs) => {
          const row = { ep: ep + 1, loss: logs.loss, valLoss: logs.val_loss, acc: logs.acc ?? logs.accuracy, valAcc: logs.val_acc ?? logs.val_accuracy };
          hist.push(row);
          await onEpoch?.(row);
          if (shouldStop?.()) model.stopTraining = true;
          await tf.nextFrame();
        },
      },
    });
  } finally { tf.dispose([xs, ys, xv, yv]); }
  return { hist, ms: performance.now() - t0 };
}

export function predictProb(tf, model, set) {
  return tf.tidy(() => model.predict(tf.tensor4d(set.x, set.shape)).dataSync().slice());
}

// 显著图：输出对输入图像通道的梯度幅值（“网络在看哪里”）
export function saliency(tf, model, set, idx) {
  const [, s, , c] = set.shape;
  const one = set.x.slice(idx * s * s * c, (idx + 1) * s * s * c);
  return tf.tidy(() => {
    const x = tf.tensor4d(one, [1, s, s, c]);
    const g = tf.grad((inp) => model.predict(inp).sum())(x);
    const img = g.slice([0, 0, 0, 0], [1, s, s, 1]).abs().reshape([s * s]);
    const mx = img.max().dataSync()[0] || 1;
    return img.div(mx).dataSync().slice();
  });
}

// 第一层卷积核（看网络学到了什么样的“边缘/斑点”探测器）
export function firstFilters(tf, model) {
  const w = model.layers[0].getWeights()[0]; // [3,3,C,F]
  const [kh, kw, c, f] = w.shape;
  const data = w.dataSync();
  const out = [];
  for (let j = 0; j < f; j++) {
    const k = new Float32Array(kh * kw);
    for (let y = 0; y < kh; y++) for (let x = 0; x < kw; x++) k[y * kw + x] = data[((y * kw + x) * c + 0) * f + j];
    out.push(k);
  }
  return out;
}
