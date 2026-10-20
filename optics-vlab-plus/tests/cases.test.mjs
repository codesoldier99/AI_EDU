// 第四幕应用案例的计算内核单测：node tests/cases.test.mjs
// 物理量对得上教科书公式、判定规则按规范、结果可复算——这些是“仿真可信”的证据。
import assert from 'node:assert/strict';
import * as D from '../web/core/cases/dc.js';
import * as L from '../web/core/cases/lidar.js';
import * as F from '../web/core/cases/fso.js';

let passed = 0;
const test = (name, fn) => { try { fn(); passed++; console.log('✓', name); } catch (e) { console.error('✗', name, '\n ', e.message); process.exitCode = 1; } };
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b} (±${tol})`);

// ---------- 算力中心 · 光模块 ----------
test('耦合：对准时效率为 1', () => near(D.coupling({}), 1, 1e-12, 'eta'));
test('耦合：横向偏移 1 µm 损耗约 0.2 dB（模场半径 4.6 µm）', () => near(D.dB(D.coupling({ dx: 1 })), 10 * Math.log10(Math.E) * (1 / 4.6) ** 2, 1e-9, 'dB'));
test('耦合：模场失配 w1≠w2 时效率 < 1 且对称', () => {
  const a = D.coupling({}, { w1: 3, w2: 5 }), b = D.coupling({}, { w1: 5, w2: 3 });
  near(a, b, 1e-12, '对称'); near(a, (2 * 15 / 34) ** 2, 1e-12, '公式');
});
test('对准：三种策略都能找到光，模型拟合最终位置最接近真峰', () => {
  const t = { ...D.makeAlignTask(7), noise: 0.02 };
  const res = ['alignRaster', 'alignHill', 'alignModel'].map((f) => D[f](t));
  res.forEach((r) => assert.ok(r.found));
  const trueEta = (r) => { const q = r.best || r.path.reduce((a, b) => (b.p > a.p ? b : a)); return D.coupling({ dx: q.x - t.ox, dy: q.y - t.oy }); };
  assert.ok(trueEta(res[2]) >= trueEta(res[1]) - 1e-9 && trueEta(res[2]) > 0.97);
  assert.ok(res[0].steps > 10 * res[2].steps, '逐点扫描远慢于模型法');
});
test('对准：同一种子结果完全可复算', () => assert.deepEqual(D.alignModel(D.makeAlignTask(3)).path, D.alignModel(D.makeAlignTask(3)).path));
test('高斯拟合：无噪声数据精确还原中心', () => {
  const pts = []; for (const x of [-2, 0, 2]) for (const y of [-2, 0, 2]) pts.push({ x, y, p: D.coupling({ dx: x - 0.7, dy: y + 1.1 }) });
  const f = D.fitGaussian(pts); near(f.cx, 0.7, 1e-6, 'cx'); near(f.cy, -1.1, 1e-6, 'cy');
});
test('端面分区：直径 25 / 120 / 130 / 250 µm 为界', () => {
  assert.equal(D.zoneAt(10), 'A'); assert.equal(D.zoneAt(12.6), 'B'); assert.equal(D.zoneAt(61), 'C'); assert.equal(D.zoneAt(100), 'D'); assert.equal(D.zoneAt(130), 'out');
});
test('端面判定：纤芯区任何缺陷判废；包层划痕 >3 µm 判废；污染要求清洁而非判废', () => {
  assert.equal(D.gradeEndface({ objs: [{ cls: 'pit', x: 2, y: 0, d: 0.5 }] }).verdict, 'fail');
  assert.equal(D.gradeEndface({ objs: [{ cls: 'scratch', x: 40, y: 0, ang: Math.PI / 2, L: 10, w: 3.5 }] }).verdict, 'fail');
  assert.equal(D.gradeEndface({ objs: [{ cls: 'scratch', x: 40, y: 0, ang: Math.PI / 2, L: 10, w: 2 }] }).verdict, 'pass');
  assert.equal(D.gradeEndface({ objs: [{ cls: 'dust', x: 3, y: 0, d: 8 }] }).verdict, 'clean');
  assert.equal(D.gradeEndface(D.cleanFace({ objs: [{ cls: 'dust', x: 3, y: 0, d: 8 }] })).verdict, 'pass');
  assert.equal(D.gradeEndface({ objs: Array.from({ length: 6 }, (_, i) => ({ cls: 'pit', x: 30, y: i, d: 3 })) }).verdict, 'fail');
});
test('端面：纤芯上的污染比包层上的同尺寸污染插损大得多', () => {
  const core = D.endfaceOptics({ objs: [{ cls: 'dust', x: 0, y: 0, d: 4 }] }), clad = D.endfaceOptics({ objs: [{ cls: 'dust', x: 30, y: 0, d: 4 }] });
  assert.ok(core.ilDb > 100 * clad.ilDb); assert.ok(core.rlDb < clad.rlDb);
});
test('眼图：干净链路满足 FEC 门限，耦合差 + 回波强时超限', () => {
  assert.ok(D.linkBudget({}).ok);
  assert.ok(!D.linkBudget({ couplingEta: 0.4, ilDb: 1, rlDb: 28 }).ok);
});
test('erfc：erfc(0)=1、erfc(1)=0.157299', () => { near(D.erfc(0), 1, 1e-7, '0'); near(D.erfc(1), 0.157299, 1e-6, '1'); });

// ---------- 自动驾驶 · 激光雷达 ----------
test('楔形片：偏向角 = (n−1)α，N-BK7 在 905 nm', () => near(L.wedgeDeviation(10), (1.50855 - 1) * 10, 0.01, 'δ'));
test('双楔：两片相同时视场中心无盲区，不同时出现中心盲区', () => {
  assert.equal(L.scanParams().holeDeg, 0);
  near(L.scanParams({ ...L.DEFAULT_SCAN, alpha2: 10 }).holeDeg, 2 * (L.wedgeDeviation(18) - L.wedgeDeviation(10)), 1e-9, '盲区');
});
test('双楔：扫描点始终落在视场圆内', () => {
  const p = L.scanParams(); const pts = L.scanPoints(L.DEFAULT_SCAN, 0.02);
  for (let k = 0; k < pts.length; k += 2) assert.ok(Math.hypot(pts[k], pts[k + 1]) <= p.d1 + p.d2 + 1e-4); // 点存在 Float32Array 里，留单精度余量
});
test('非重复扫描：覆盖率随积分时间上升；转速比 −1 时轨迹闭合、覆盖率不再增长', () => {
  const a = L.coverage(L.DEFAULT_SCAN, 0.1).frac, b = L.coverage(L.DEFAULT_SCAN, 1).frac;
  assert.ok(b > a * 1.8);
  const s = { ...L.DEFAULT_SCAN, ratio: -1 };
  near(L.coverage(s, 1).frac, L.coverage(s, 0.1).frac, 1e-9, '闭合轨迹');
  near(L.repeatPeriod(100, -1), 0.01, 1e-12, '周期');
});
test('视窗：划伤越重，探测距离越短、幽灵点越多', () => {
  const a = L.windowEffect(0), b = L.windowEffect(0.8);
  assert.ok(b.rMax < a.rMax && b.ghostRate > a.ghostRate); assert.equal(a.ghostRate, 0);
});
test('点云：幽灵点只出现在 1.2 m 以内，真实点距离 ≤ 最远探测距离', () => {
  const pc = L.pointCloud(L.makeStreet(), L.DEFAULT_SCAN, { grade: 0.7 });
  const w = L.windowEffect(0.7);
  assert.ok(pc.some((p) => p.kind === 'ghost'));
  pc.forEach((p) => assert.ok(p.kind === 'ghost' ? p.r <= 1.2 : p.r <= w.rMax + 1e-9));
});

// ---------- 空间光通信 ----------
test('轨道：550 km 圆轨道周期约 95.6 分钟', () => near(F.period(550) / 60, 95.6, 0.2, 'T'));
test('轨道：速度垂直于位置矢量，大小 = √(μ/a)', () => {
  const { pos, vel } = F.satState(3, 5, 1234);
  near(F.dot(pos, vel), 0, 1e-6, '正交'); near(F.norm(vel), Math.sqrt(F.MU / (F.RE + 550)), 1e-9, '速度');
});
test('同轨相邻星距离 = 2a·sin(π/S)，且恒定', () => {
  const a = F.RE + 550, expect = 2 * a * Math.sin(Math.PI / 12);
  near(F.linkGeometry([0, 0], [0, 1], 0).R, expect, 1e-6, 't=0'); near(F.linkGeometry([0, 0], [0, 1], 900).R, expect, 1e-6, 't=900');
});
test('发散角：θ = λ/(π w0)，80 mm 口径 1550 nm 约 12.3 µrad', () => near(F.divergenceUrad(80, 1550), 12.33, 0.01, 'θ'));
test('链路：距离翻倍接收功率降 6 dB；指向误差 = 发散角时损失 8.69 dB', () => {
  near(F.linkBudget(2000).prDbm - F.linkBudget(4000).prDbm, 20 * Math.log10(2), 1e-9, '6 dB');
  const th = F.divergenceUrad(80, 1550);
  near(F.linkBudget(3000, th).LpDb, -20 / Math.log(10), 1e-9, '指向损耗');
});
test('超前瞄准角量级：几十 µrad，大于光束发散角——不补偿就断链', () => {
  const g = F.linkGeometry([0, 0], [0, 1], 0);
  assert.ok(g.pointAheadUrad > 20 && g.pointAheadUrad < 60);
  assert.ok(F.linkBudget(g.R, g.pointAheadUrad).marginDb < 0 && F.linkBudget(g.R, 0).marginDb > 0);
});
test('抖动：控制延迟大时 AI 预测前馈显著降低残差', () => {
  const x = F.jitterSeries({ rmsUrad: 8 }); const ar = F.fitAR(x.subarray(0, 1000), 16);
  const r0 = F.rmsOf(F.fsmResidual(x, { bwHz: 120, delay: 5 }), 1000), r1 = F.rmsOf(F.fsmResidual(x, { bwHz: 120, delay: 5, predictor: ar }), 1000);
  assert.ok(r1 < r0 * 0.75, `${r1} vs ${r0}`);
});

console.log(`\n${passed} passed`);
