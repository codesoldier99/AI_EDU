// 计算内核单测：node tests/core.test.mjs
// 物理量、判级规范、统计口径、评分表必须与申报书一致——这些测试就是"一致"的证据。
import assert from 'node:assert/strict';
import * as O from '../web/core/optics.js';
import * as G from '../web/core/gp.js';
import * as I from '../web/core/inspect.js';
import { trainEnsemble, confusion } from '../web/core/learn.js';
import { clopperPearsonLower, cohenKappa } from '../web/core/stats.js';
import { STEPS, scoreAll, chooseDrift } from '../web/core/steps.js';
import * as B from '../web/core/bench.js';
import { TASKS, runCheck } from '../web/core/bench-tasks.js';
import * as IM from '../web/core/imaging.js';

let passed = 0;
const test = (name, fn) => { try { fn(); passed++; console.log('✓', name); } catch (e) { console.error('✗', name, '\n ', e.message); process.exitCode = 1; } };
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b} (±${tol})`);

// ---------- 光学 ----------
test('Sellmeier：N-BK7 在 d 线折射率 1.5168', () => near(O.refractiveIndex('N-BK7', 587.56), 1.5168, 2e-4, 'nd'));
test('Sellmeier：N-SF11 n(400)=1.8454, n(700)=1.7718', () => { near(O.refractiveIndex('N-SF11', 400), 1.8454, 2e-4, '400'); near(O.refractiveIndex('N-SF11', 700), 1.7718, 2e-4, '700'); });
test('阿贝数：N-SF11 最小、熔融石英最大', () => {
  const v = Object.keys(O.GLASS).map((k) => [k, O.abbeNumber(k)]).sort((a, b) => a[1] - b[1]);
  assert.equal(v[0][0], 'N-SF11'); assert.equal(v[v.length - 1][0], 'F-SILICA');
});
test('棱镜：最小偏向角处对称入射出射', () => {
  let best = 1e9, bestInc = 0;
  for (let i = 40; i <= 85; i += 0.1) { const d = O.prismDeviation('N-BK7', 550, i); if (d != null && d < best) { best = d; bestInc = i; } }
  const n = O.refractiveIndex('N-BK7', 550);
  const theory = 2 * Math.asin(n * Math.sin(Math.PI / 6)) * 180 / Math.PI - 60;
  near(best, theory, 0.01, '最小偏向角');
});
test('棱镜：N-SF11 入射 50° 发生全反射', () => assert.equal(O.prismDeviation('N-SF11', 550, 50), null));
test('色散物镜：蓝光焦面高于红光，量程为正', () => {
  assert.ok(O.focalPlaneZ('N-SF11', 400, 4) > O.focalPlaneZ('N-SF11', 700, 4));
  assert.ok(O.axialRange('N-SF11', 4) > 300 && O.axialRange('N-SF11', 4) < 400);
});
test('横向分辨率：NA0.95@405nm → 0.188 µm（结题文档判据）', () => near(O.lateralResolutionUm(405, 0.95), 0.1876, 1e-3, 'd'));
test('峰值提取：理论高度处峰值误差 < 0.1 nm', () => {
  for (const h of [-50, 0, 120]) near(O.measurePeak(h, O.DEFAULT_PROBE, 3).lambda, O.trueWavelengthAt(h, O.DEFAULT_PROBE), 0.1, `h=${h}`);
});
test('样品升高 → 峰值向蓝移（第 4 步的标准答案）', () => assert.ok(O.trueWavelengthAt(100) < O.trueWavelengthAt(0)));
test('针孔越小 → 轴向响应越窄、透过率越低', () => {
  const a = O.pinholeFactors(0.3), b = O.pinholeFactors(1.5);
  assert.ok(a.broaden < b.broaden && a.throughput < b.throughput);
});

// ---------- 标定（物理先验 + GP） ----------
test('标定：不标定直接用设计公式，台阶示值误差 > 0.3 µm；按 AI 推荐测 6 点后 < 0.1 µm', () => {
  const p = O.DEFAULT_PROBE, real = O.asBuilt(p), L = O.heightLimits(p);
  const measureStep = (gp) => {
    const a = G.invert(gp, O.measurePeak(-20, real, 101, 8).lambda, L.min, L.max).z;
    const b = G.invert(gp, O.measurePeak(-20 + 49.86, real, 102, 8).lambda, L.min, L.max).z;
    return b - a - 49.86;
  };
  const prior = (z) => O.nominalLambda(z, p);
  const none = G.fitGP([], [], { lengthscale: 150, sigmaF: 2, noise: 0.02, priorFn: prior });
  assert.ok(Math.abs(measureStep(none)) > 0.3, '设计公式应有明显误差');
  // 与第 8 步一致：每次采纳 AI 推荐（不确定度最大处）
  const xs = [], ys = [], cands = [];
  for (let z = Math.ceil(L.min + 2); z <= L.max - 2; z += 2) cands.push(z);
  let gp = none;
  for (let i = 0; i < 6; i++) {
    const z = G.suggestNext(gp, cands).x; xs.push(z); ys.push(O.measurePeak(z, real, 1000 + i * 13 + Math.round(z)).lambda);
    gp = G.fitGP(xs, ys, { lengthscale: 150, sigmaF: 2, noise: 0.02, priorFn: prior });
  }
  assert.ok(Math.abs(measureStep(gp)) < 0.1, `标定后误差 ${measureStep(gp)}`);
  assert.ok(G.meanHeightUncertainty(gp, L.min, L.max) < 0.06);
});
test('主动学习：推荐点落在不确定度最大处（无数据时推荐量程端点附近）', () => {
  const p = O.DEFAULT_PROBE, L = O.heightLimits(p);
  const gp = G.fitGP([0], [O.nominalLambda(0, p)], { lengthscale: 150, sigmaF: 2, noise: 0.02, priorFn: (z) => O.nominalLambda(z, p) });
  const cands = []; for (let z = Math.ceil(L.min); z <= L.max; z += 2) cands.push(z);
  const s = G.suggestNext(gp, cands);
  assert.ok(Math.abs(s.x) > 100, `推荐 ${s.x}`);
});

// ---------- 判级规范 ----------
test('规范：A 区 12 µm 点子 NG，8 µm 点子 OK', () => {
  assert.equal(I.gradeItems([{ kind: 'dig', r: 200, d: 12 }]).ok, false);
  assert.equal(I.gradeItems([{ kind: 'dig', r: 200, d: 8 }]).ok, true);
});
test('规范：B 区 6 个 10–50 µm 点子 NG，5 个 OK', () => {
  const mk = (n) => Array.from({ length: n }, () => ({ kind: 'dig', r: 600, d: 20 }));
  assert.equal(I.gradeItems(mk(6)).ok, false);
  assert.equal(I.gradeItems(mk(5)).ok, true);
});
test('规范：C 区 150 µm 点子 OK，崩边深 120 µm NG，Φ2.2 外点子不考核', () => {
  assert.equal(I.gradeItems([{ kind: 'dig', r: 900, d: 150 }]).ok, true);
  assert.equal(I.gradeItems([{ kind: 'chip', r: 1290, depth: 120, width: 40 }]).ok, false);
  assert.equal(I.gradeItems([{ kind: 'dig', r: 1200, d: 300 }]).ok, true);
});
test('临界尺寸：压线测量降低可信度', () => {
  const t1 = I.trustScore(0.95, 0, -2, 0.3, {}, { kind: 'dig', r: 100, d: 10.5 });
  const t2 = I.trustScore(0.95, 0, -2, 0.3, {}, { kind: 'dig', r: 100, d: 4 });
  assert.equal(t1.border, 1); assert.equal(t2.border, 0); assert.ok(t1.score < t2.score);
});
test('物理残差：模型判真缺陷但测高显示浮在表面上 → 矛盾', () => {
  assert.equal(I.trustScore(0.9, 0, 8, 0.5).conflict, 1);
  assert.equal(I.trustScore(0.9, 0, -2, 0.5).conflict, 0);
  assert.equal(I.trustScore(0.1, 0, -4, 0.5).conflict, 1);
});

// ---------- 成像与分割 ----------
test('工件生成可复现（同种子同结果）', () => assert.deepEqual(I.generateWorkpiece(42), I.generateWorkpiece(42)));
test('暗场分割：大缺陷都能检出，孔径外工装盘不产生候选', () => {
  let big = 0, hit = 0, outside = 0;
  for (let s = 1; s <= 40; s++) {
    const w = I.generateWorkpiece(s); const bl = I.segment(I.renderDarkfield(w), { threshold: 0.045 });
    const owners = new Set(bl.map((b) => b.owner));
    w.objs.forEach((o, i) => { if ((o.cls === 'spot' && o.d >= 15) || o.cls === 'scratch') { big++; if (owners.has(i)) hit++; } });
    outside += bl.filter((b) => b.rUm > I.RADIUS_UM + 15).length;
  }
  assert.ok(hit / big >= 0.95, `检出 ${hit}/${big}`);
  assert.equal(outside, 0);
});
test('甄别模型：用真值标注训练，验证准确率 > 85%', () => {
  const rows = [];
  for (let s = 1; s <= 80; s++) { const w = I.generateWorkpiece(s); const bl = I.segment(I.renderDarkfield(w), { threshold: 0.045 }); I.measureHeights(w, bl, 0.4); bl.forEach((b) => rows.push([I.features(b), I.blobTruth(w, b).real ? 1 : 0])); }
  const half = rows.length >> 1;
  const ens = trainEnsemble(rows.slice(0, half).map((r) => r[0]), rows.slice(0, half).map((r) => r[1]), { lr: 0.8, l2: 0.01, epochs: 300 });
  const pred = rows.slice(half).map((r) => (ens.predict(r[0]).p >= 0.5 ? 1 : 0));
  const m = confusion(rows.slice(half).map((r) => r[1]), pred);
  assert.ok(m.acc > 0.85, `acc ${m.acc}`);
});
test('代价曲线：不弃权时复核为 0，全弃权时漏检为 0', () => {
  const batch = [];
  for (let s = 1; s <= 30; s++) { const w = I.generateWorkpiece(s); const bl = I.segment(I.renderDarkfield(w), { threshold: 0.045 }); I.measureHeights(w, bl, 0.4); batch.push({ truth: w.truth, blobs: bl.map((b) => ({ ...b, p: 0.9, trust: I.blobTrust(b, 0.9, 0, 0.4) })) }); }
  const [lo, hi] = I.costCurve(batch, [-99, 99]);
  assert.equal(lo.review, 0);
  assert.equal(hi.escape, 0);
});

// ---------- 统计 ----------
test('Clopper–Pearson：299/299 下限 = 0.05^(1/299) ≈ 0.9900', () => near(clopperPearsonLower(299, 299), Math.pow(0.05, 1 / 299), 1e-9, 'CP'));
test('Clopper–Pearson：298/299 下限 < 0.99（漏一件就不达标）', () => assert.ok(clopperPearsonLower(298, 299) < 0.99));
test('Clopper–Pearson：与精确二项尾概率一致', () => {
  const k = 110, n = 120, L = clopperPearsonLower(k, n);
  let tail = 0; // P(X ≥ k | p=L) 应 ≈ 0.05
  const lc = (a) => { let s = 0; for (let i = 2; i <= a; i++) s += Math.log(i); return s; };
  for (let x = k; x <= n; x++) tail += Math.exp(lc(n) - lc(x) - lc(n - x) + x * Math.log(L) + (n - x) * Math.log(1 - L));
  near(tail, 0.05, 1e-4, '尾概率');
});
test('Kappa：完全一致为 1', () => assert.equal(cohenKappa([1, 0, 1, 0], [1, 0, 1, 0]), 1));

// ---------- 评分表（与申报书 3-6 一致） ----------
test('评分表：26 步、总分 100、三幕 30/45/25、总时长 270 分钟', () => {
  assert.equal(STEPS.length, 26);
  assert.equal(STEPS.reduce((a, s) => a + s.points, 0), 100);
  assert.deepEqual([0, 1, 2].map((a) => STEPS.filter((s) => s.act === a).reduce((x, s) => x + s.points, 0)), [30, 45, 25]);
  assert.equal(STEPS.reduce((a, s) => a + s.minutes, 0), 270);
  STEPS.forEach((s) => assert.equal(s.hints.length, 3, `第 ${s.id} 步三级提示`));
});
test('评分：空记录得 0 分；评分不受提示使用影响（提示依赖度只诊断不计分）', () => {
  assert.equal(scoreAll({}).total, 0);
  const rec = { s1: { angles: [50, 60, 70] } };
  assert.equal(scoreAll(rec).total, scoreAll({ ...rec, hints: { 1: 3 } }).total);
});
test('故障导演：确定性规则（同记录同结果）', () => {
  assert.equal(chooseDrift({}), 'lens');
  assert.equal(chooseDrift({}), chooseDrift({}));
});

// ---------- 光学工作台：每个零件钉在解析解上 ----------
const mono = (x, y, angle, lam, extra = {}) => ({ id: 'src', type: 'point', x, y, angle, spread: 6, n: 41, lams: [lam], ...extra });
test('工作台·薄透镜成像公式：物距 100、f=50 → 像距 100', () => {
  const sc = { elements: [mono(0, 0, 0, 587.56), B.makeElement('L-50', 'l', 100, 0, 0), B.makeElement('DET', 'd', 200, 0, 0)] };
  const st = B.detectorStats(B.trace(sc).hits.d);
  near(st.rms, 0, 1e-9, '像点光斑'); near(st.centroid, 0, 1e-9, '像点在轴上');
});
test('工作台·色散焦移：f(λ)=f0(nd−1)/(n(λ)−1)，N-SF11 蓝短红长', () => {
  const L = B.makeElement('CL-SF11', 'l', 0, 0, 0);
  near(B.lensFocal(L, 587.56), 40, 1e-9, 'd 线焦距');
  assert.ok(B.lensFocal(L, 400) < B.lensFocal(L, 700));
  near(B.lensFocal(L, 400), 40 * (O.refractiveIndex('N-SF11', 587.56) - 1) / (O.refractiveIndex('N-SF11', 400) - 1), 1e-9, 'f(400)');
});
test('工作台·反射定律：45° 平面镜把 +x 光转向 ±y', () => {
  const sc = { elements: [B.makeElement('SRC-G', 's', 0, 0, 0), B.makeElement('M-25', 'm', 50, 0, 135), B.makeElement('DET', 'd', 50, 60, 90)] };
  const st = B.detectorStats(B.trace(sc).hits.d);
  assert.ok(st.n > 0, '探测器收到反射光'); near(st.spreadDeg, 0, 1e-9, '仍为平行光');
});
test('工作台·棱镜最小偏向角与解析解一致（N-BK7, 550 nm）', () => {
  const n = O.refractiveIndex('N-BK7', 550);
  const theory = 2 * Math.asin(n * Math.sin(Math.PI / 6)) * 180 / Math.PI - 60;
  let best = 1e9;
  for (let a = 0; a < 360; a += 0.05) {
    const sc = { elements: [{ id: 's', type: 'beam', x: 0, y: 0, angle: 0, width: 0, n: 1, lams: [550] }, { ...B.makeElement('PR-60', 'p', 60, 0, a), glass: 'N-BK7' }] };
    const pts = B.trace(sc).paths[0].pts;
    if (pts.length !== 4) continue; // 只看"进一次、出一次"的光线
    const [p2, p3] = [pts[2], pts[3]];
    const dev = Math.abs(Math.atan2(p3[1] - p2[1], p3[0] - p2[0])) * 180 / Math.PI;
    if (dev < best) best = dev;
  }
  near(best, theory, 0.02, '最小偏向角');
});
test('工作台·全反射：N-SF11 棱镜正入射水平光在第二面全反射', () => {
  const sc = { elements: [{ id: 's', type: 'beam', x: 0, y: 0, angle: 0, width: 0, n: 1, lams: [550] }, B.makeElement('PR-60', 'p', 50, 0, 90)] };
  const pts = B.trace(sc).paths[0].pts;
  assert.ok(pts.length >= 4, '光线在玻璃内多次反射');
  near(B.refract([1, 0], [-Math.cos(Math.PI / 4), Math.sin(Math.PI / 4)], 1.8, 1) === null ? 1 : 0, 1, 0, '45° 内入射全反射');
});
test('工作台·扩束器：倍率 = f₂/f₁，间距错了就不平行', () => {
  const T = TASKS.find((t) => t.id === 'expander');
  const f1 = B.lensFocal(B.makeElement('L-25', 'x', 0, 0, 0), 532), f2 = B.lensFocal(B.makeElement('L-75', 'x', 0, 0, 0), 532);
  const good = T.setup(); good.elements.push(B.makeElement('L-25', 'a', 50, 0, 0), B.makeElement('L-75', 'b', 50 + f1 + f2, 0, 0));
  assert.equal(runCheck(T, good).pass, true);
  const bad = T.setup(); bad.elements.push(B.makeElement('L-25', 'a', 50, 0, 0), B.makeElement('L-75', 'b', 50 + f1 + f2 + 3, 0, 0));
  assert.equal(runCheck(T, bad).pass, false);
  assert.equal(runCheck(T, T.setup()).pass, false, '初始场景不应通过');
});
test('工作台·颜色即位置：针孔远离透镜，光谱峰值单调红移', () => {
  const T = TASKS.find((t) => t.id === 'confocal');
  const peaks = [];
  for (let x = 149; x <= 163; x += 2) { const sc = T.setup(); sc.elements.find((e) => e.id === 'pd').x = x; peaks.push(B.detectorSpectrum(B.trace(sc).hits.pd).peak); }
  peaks.slice(1).forEach((p, i) => assert.ok(p > peaks[i], `峰值 ${peaks.join(',')}`));
  const sc = T.setup(); sc.elements.find((e) => e.id === 'pd').x = 159;
  assert.equal(runCheck(T, sc, { dir: 'red' }).pass, true);
  assert.equal(runCheck(T, sc, { dir: 'blue' }).pass, false);
});
test('工作台·测焦距：未知透镜因人而异；测到焦点并读对才通过', () => {
  const T = TASKS.find((t) => t.id === 'focal');
  const fs = new Set(['a', 'b', 'c', 'd', 'e', 'f'].map((k) => T.setup(k).elements[1].f0));
  assert.ok(fs.size > 1, '不同学生的透镜不同');
  const sc = T.setup('stu-1'); const L = sc.elements[1]; const f = B.lensFocal(L, 532);
  assert.equal(runCheck(T, sc, { f }).pass, false, '探测器不在焦点：猜对也不算');
  sc.elements[2].x = L.x + f;
  assert.equal(runCheck(T, sc, { f: f * 1.015 }).pass, true);
  assert.equal(runCheck(T, sc, { f: f * 1.05 }).pass, false);
});
test('工作台·场景格式：往返后追迹结果不变；未来版本拒绝打开', () => {
  const sc = TASKS[2].setup(); sc.elements.find((e) => e.id === 'pd').x = 159;
  const back = B.deserialize(B.serialize(sc));
  assert.deepEqual(B.detectorSpectrum(B.trace(back).hits.pd), B.detectorSpectrum(B.trace(sc).hits.pd));
  assert.deepEqual(B.deserialize(B.serialize(back)), back, '二次往返不变');
  assert.throws(() => B.deserialize(JSON.stringify({ version: 99, elements: [] })));
});
test('工作台·导入清洗：未知类型丢弃、数值钳位、非法玻璃拒绝', () => {
  const s = B.deserialize(JSON.stringify({ elements: [
    { id: 'a', type: 'beam', x: 1e9, y: 0, angle: 0, width: 6, n: 99999, lams: [532, 'x', 2000] },
    { id: 'b', type: 'evil', x: 0 }, { id: '<img>', type: 'detector', x: 0, y: 0, L: 30, onclick: 'x' },
  ] }));
  assert.equal(s.elements.length, 2);
  assert.equal(s.elements[0].x, 5000); assert.equal(s.elements[0].n, 401); assert.deepEqual(s.elements[0].lams, [532]);
  assert.equal(s.elements[1].onclick, undefined);
  assert.throws(() => B.deserialize(JSON.stringify({ elements: [{ id: 'l', type: 'lens', glass: 'UNOBTAINIUM', f0: 50, D: 25, x: 0, y: 0 }] })));
});

// ---------- 成像选型台 ----------
const imcfg = (cam, lens, light, extra = {}) => ({ cam: IM.CAMERAS.find((x) => x.id === cam), lens: IM.LENSES.find((x) => x.id === lens), light: IM.LIGHTS.find((x) => x.id === light), nm: 525, exposureMs: 2, intensity: 0.6, speed: 0, defocusUm: 0, ...extra });
test('成像：物方像素 = 像素/倍率，分辨率 0.61λ/NA，NA 越大景深越浅', () => {
  const m = IM.metrics(imcfg('imx250', 'ob10', 'darkring'));
  near(m.pObj, 0.345, 1e-9, '物方像素'); near(m.rOpt, 0.61 * 0.525 / 0.28, 1e-9, '瑞利');
  assert.ok(m.nyquistOk && m.canDig);
  assert.ok(IM.metrics(imcfg('imx250', 'ob50', 'darkring')).dof < m.dof);
});
test('成像：推荐配置判定可用；1× 远心分不清 10 µm 点子；彩色 Bayer 物方像素加倍', () => {
  assert.ok(IM.verdict(IM.metrics(imcfg('imx250', 'ob10', 'darkring')), imcfg('imx250', 'ob10', 'darkring')).ok);
  assert.equal(IM.metrics(imcfg('imx250', 'tc1', 'darkring')).canDig, false);
  near(IM.metrics(imcfg('imx183c', 'ob10', 'coax')).pObj, 2 * IM.metrics(imcfg('imx183', 'ob10', 'coax')).pObj, 1e-9, 'Bayer');
});
test('成像：暗场条件 sin(入射角) > NA，高角度环形光配大 NA 物镜会退化成亮场', () => {
  assert.equal(IM.metrics(imcfg('imx250', 'ob10', 'darkring')).darkfieldOk, true);
  assert.equal(IM.metrics(imcfg('imx250', 'ob50', 'ring')).darkfieldOk, false);
  const ok = IM.renderWindow(imcfg('imx250', 'ob10', 'darkring'), { n: 64 });
  const bad = IM.renderWindow(imcfg('imx250', 'ob10', 'darkring', { lightAngle: 10 }), { n: 64 });
  const mean = (r) => r.img.reduce((a, b) => a + b, 0) / r.img.length;
  assert.ok(mean(bad) > 5 * mean(ok), '暗场失效背景变亮');
});
test('成像：仿真图像可复算（同配置同种子逐像素一致），离焦与拖影让图像变糊', () => {
  const c = imcfg('imx250', 'ob10', 'darkring');
  const a = IM.renderWindow(c, { n: 96 }), b = IM.renderWindow(c, { n: 96 });
  assert.deepEqual(Array.from(a.img), Array.from(b.img));
  const peak = (r) => Math.max(...r.img);
  assert.ok(peak(IM.renderWindow({ ...c, defocusUm: 40 }, { n: 96, cx: 20, cy: -110 })) < peak(IM.renderWindow(c, { n: 96, cx: 20, cy: -110 })));
  assert.ok(IM.metrics({ ...c, speed: 20 }).blurPx > 1);
});

console.log(`\n${passed} 项通过`);
