// 光学工作台的动手挑战：初始场景 + 可用零件 + 三级提示 + 确定性判据。
// 判据只看场景与追迹结果，不看大模型说了什么。新增挑战 = 在 TASKS 里加一项，内核不动。

import { makeElement, trace, detectorStats, detectorSpectrum, lensFocal } from './bench.js';

// 未知透镜 X：焦距由学生会话种子决定（40–85 mm），每人不同，抄不到别人的答案
export function mysteryF0(seed) {
  let h = 2166136261;
  for (const ch of String(seed)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return 40 + (h % 10) * 5;
}

export const TASKS = [
  {
    id: 'focal',
    title: '挑战一 · 测出未知透镜的焦距',
    concept: '平行光会聚于焦点；焦点处光斑最小',
    goal: '用 532 nm 平行光照射未知透镜 X，移动探测器找到光斑最小的位置，读出焦距并填写。误差 ≤2% 为通过。',
    parts: ['DET', 'AP-2'],
    ask: { key: 'f', label: '你测得的焦距（mm）', type: 'number' },
    hints: [
      '平行光经过会聚透镜后，在哪里会聚成最小的点？',
      '盯住探测器读数里的"光斑 RMS"：沿光轴前后移动探测器，它先变小再变大，最小处就是焦平面。',
      '焦距 = 焦平面到透镜的距离。注意读的是两者 x 坐标之差，而不是探测器的 x 坐标本身。',
    ],
    setup: (seed) => ({ version: 1, elements: [
      makeElement('SRC-G', 'src', 0, 0, 0),
      { ...makeElement('L-50', 'lensX', 60, 0, 0), part: 'L-X', f0: mysteryF0(seed), hidden: true },
      makeElement('DET', 'det', 200, 0, 0),
    ] }),
    check(scene, tr, ans) {
      const lens = scene.elements.find((e) => e.id === 'lensX');
      const det = scene.elements.find((e) => e.id === 'det');
      const fTrue = lensFocal(lens, 532);
      const st = detectorStats(tr.hits.det);
      const atFocus = st.n > 0 && st.rms !== null && st.rms <= 0.15;
      const f = Number(ans?.f);
      const err = Number.isFinite(f) ? Math.abs(f - fTrue) / fTrue : null;
      const ok = err !== null && err <= 0.02;
      return {
        pass: ok && atFocus,
        items: [
          { ok: atFocus, text: atFocus ? `探测器已在焦平面附近（光斑 RMS ${st.rms.toFixed(3)} mm）` : '探测器还不在焦平面：先把光斑调到最小，再读数' },
          { ok, text: err === null ? '还没有填写焦距' : `你的读数误差 ${(err * 100).toFixed(1)}%（≤2% 通过）` },
        ],
        evidence: { fTrue: +fTrue.toFixed(3), f, err, rms: st.rms, detX: det?.x },
      };
    },
  },
  {
    id: 'expander',
    title: '挑战二 · 搭一个 3 倍扩束器',
    concept: '开普勒望远镜：倍率 = f₂/f₁，两镜间距 = f₁+f₂',
    goal: '把 6 mm 宽的激光扩成 18 mm 宽的平行光。从零件抽屉里选两枚透镜，摆在光源和探测器之间。通过条件：输出宽度 18±0.5 mm、发散 ≤0.1°、没有光被挡掉。',
    parts: ['L-25', 'L-50', 'L-75', 'L-100', 'L-N50'],
    ask: null,
    hints: [
      '要让光束"变宽但仍然平行"，第一枚透镜把光会聚到一点，第二枚透镜该放在哪里才能把它重新变平行？',
      '两枚透镜共焦：第二枚放在离第一枚 f₁+f₂ 处。倍率 = f₂/f₁，所以你需要焦距比为 3 的一对透镜。',
      '用 f=25 和 f=75：间距 100 mm。输出发散大说明间距不对，前后微调第二枚透镜。',
    ],
    setup: () => ({ version: 1, elements: [
      makeElement('SRC-G', 'src', 0, 0, 0),
      makeElement('DET', 'det', 320, 0, 0),
    ] }),
    check(scene, tr) {
      const st = detectorStats(tr.hits.det);
      const lenses = scene.elements.filter((e) => e.type === 'lens');
      const emitted = tr.paths.reduce((s, p) => s + p.p, 0);
      const widthOk = st.width !== null && Math.abs(st.width - 18) <= 0.5;
      const collimated = st.spreadDeg !== null && st.spreadDeg <= 0.1;
      const noLoss = st.power >= emitted * 0.999;
      return {
        pass: widthOk && collimated && noLoss && lenses.length >= 2,
        items: [
          { ok: lenses.length >= 2, text: `已放置透镜 ${lenses.length} 枚` },
          { ok: widthOk, text: st.width === null ? '探测器没有收到光' : `输出宽度 ${st.width.toFixed(2)} mm（目标 18±0.5）` },
          { ok: collimated, text: st.spreadDeg === null ? '—' : `输出发散 ${st.spreadDeg.toFixed(3)}°（≤0.1° 才算平行）` },
          { ok: noLoss, text: noLoss ? '没有光被挡掉' : '有光线没到达探测器：透镜口径或位置不对' },
        ],
        evidence: { width: st.width, spreadDeg: st.spreadDeg, power: st.power, lenses: lenses.map((l) => ({ part: l.part, x: l.x })) },
      };
    },
  },
  {
    id: 'confocal',
    title: '挑战三 · 亲手搭出"颜色即位置"',
    concept: '色散物镜让不同颜色聚焦在不同距离；针孔只放行"恰好聚焦在它上面"的颜色',
    goal: '白光点光源经 N-SF11 色散物镜成像。移动针孔探测器，让它只"看见" 560 nm 附近的绿光（光谱峰值 560±20 nm）。然后回答：把针孔再往远离透镜的方向移，峰值会向哪边移动？',
    parts: [],
    ask: { key: 'dir', label: '针孔远离透镜时，峰值移向', type: 'choice', options: [['blue', '蓝（短波）'], ['red', '红（长波）'], ['none', '不变']] },
    hints: [
      '蓝光和红光，谁在 N-SF11 里折射得更厉害？谁的焦距更短？',
      '焦距短 → 像离透镜近。所以离透镜近的位置是蓝光的焦点，远的位置是红光的焦点。',
      '针孔放在约 x≈159 mm 附近试试，看光谱峰值；往远处移，峰值走向长波。这就是主实验第一幕测头的原理。',
    ],
    setup: () => ({ version: 1, elements: [
      makeElement('SRC-P', 'src', 0, 0, 0),
      makeElement('CL-SF11', 'obj', 80, 0, 0),
      makeElement('PD-02', 'pd', 135, 0, 0),
    ] }),
    check(scene, tr, ans) {
      const sp = detectorSpectrum(tr.hits.pd);
      const peakOk = sp.peak !== null && Math.abs(sp.peak - 560) <= 20;
      const dirOk = ans?.dir === 'red';
      return {
        pass: peakOk && dirOk,
        items: [
          { ok: peakOk, text: sp.peak === null ? '针孔探测器没有收到光' : `当前光谱峰值 ${sp.peak} nm（目标 560±20）` },
          { ok: dirOk, text: ans?.dir ? (dirOk ? '方向判断正确' : '方向判断不对：想想哪种颜色焦距更长') : '还没有回答问题' },
        ],
        evidence: { peak: sp.peak, fwhm: sp.fwhm, x: scene.elements.find((e) => e.id === 'pd')?.x, dir: ans?.dir },
      };
    },
  },
];

export function runCheck(task, scene, ans) {
  const tr = trace(scene);
  return { ...task.check(scene, tr, ans), kernel: tr.kernel };
}
