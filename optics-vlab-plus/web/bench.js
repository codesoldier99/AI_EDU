// 光学工作台渲染壳：拖拽摆放、实时追迹、探测器读数、挑战检查。
// 物理与判据全部在 core/bench.js、core/bench-tasks.js；这里只管画和交互。

import * as B from './core/bench.js';
import { TASKS, runCheck } from './core/bench-tasks.js';
import { wavelengthToRGB } from './core/optics.js';
import * as api from './api.js';

const $ = (id) => document.getElementById(id);
const STORE_KEY = 'optics-vlab:bench:v1';
const MODES = [...TASKS.map((t) => ({ key: t.id, name: t.title.split(' · ')[0], task: t })), { key: 'sandbox', name: '自由搭建', task: null }];
const SANDBOX_PARTS = Object.keys(B.PARTS);

function sandboxScene() {
  return { version: 1, elements: [
    { ...B.makeElement('SRC-W', 'src', 0, -50, 33), width: 4 },
    B.makeElement('PR-60', 'prism', 90, 0, 90),
    { ...B.makeElement('DET', 'det', 175, -70, -37), L: 40 },
  ] };
}

const state = {
  sid: null, seed: null, mode: 'focal', scenes: {}, answers: {}, hints: {}, results: {},
  sel: null, view: null, tr: null,
};
const cur = () => state.scenes[state.mode];
const curTask = () => MODES.find((m) => m.key === state.mode).task;
const partLabel = (el) => (el.part === 'L-X' ? '未知透镜 X' : el.label || B.PARTS[el.part]?.label || el.type);

// ---------- 持久化（每位浏览者本地；丢了也能重来） ----------
function persist() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({
      seed: state.seed, mode: state.mode, answers: state.answers, hints: state.hints,
      scenes: Object.fromEntries(Object.entries(state.scenes).map(([k, s]) => [k, B.serialize(s)])),
    }));
  } catch { /* 隐私模式 */ }
}
function restore() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
    if (!s) return;
    if (s.seed) state.seed = s.seed;
    state.mode = MODES.some((m) => m.key === s.mode) ? s.mode : 'focal';
    state.answers = s.answers || {}; state.hints = s.hints || {};
    for (const [k, txt] of Object.entries(s.scenes || {})) {
      const task = TASKS.find((t) => t.id === k);
      // 挑战场景里的固定件（光源、未知透镜、物镜）以本人种子重建，只恢复学生自己摆的零件
      if (task) {
        const base = task.setup(state.seed);
        const fixed = base.elements.filter(isFixed);
        const ids = new Set(fixed.map((e) => e.id));
        state.scenes[k] = { version: 1, elements: [...fixed, ...B.deserialize(txt).elements.filter((e) => !ids.has(e.id))] };
      } else if (MODES.some((m) => m.key === k)) state.scenes[k] = B.deserialize(txt);
    }
  } catch { /* 损坏的存档直接丢弃 */ }
}
function sceneFor(key) {
  const task = TASKS.find((t) => t.id === key);
  return task ? task.setup(state.seed) : sandboxScene();
}
const isFixed = (el) => el.id === 'src' || el.hidden || el.id === 'obj';
const isLocked = (el) => !!curTask() && isFixed(el);

// ---------- 视图：世界坐标 mm ↔ 屏幕 px ----------
const cv = $('cv');
const ctx = cv.getContext('2d');
function resize() {
  const r = cv.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
  cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (!state.view) fitView();
  draw();
}
function fitView() {
  const r = cv.getBoundingClientRect();
  if (r.width < 10 || r.height < 10) return;
  const xs = cur().elements.map((e) => e.x), ys = cur().elements.map((e) => e.y);
  const x0 = Math.min(...xs) - 30, x1 = Math.max(...xs) + 60, y0 = Math.min(...ys) - 40, y1 = Math.max(...ys) + 40;
  const scale = Math.min(r.width / (x1 - x0), r.height / (y1 - y0), 12);
  state.view = { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, scale };
}
const toScreen = (x, y) => { const r = cv.getBoundingClientRect(), v = state.view; return [r.width / 2 + (x - v.cx) * v.scale, r.height / 2 - (y - v.cy) * v.scale]; };
const toWorld = (sx, sy) => { const r = cv.getBoundingClientRect(), v = state.view; return [v.cx + (sx - r.width / 2) / v.scale, v.cy - (sy - r.height / 2) / v.scale]; };

// ---------- 追迹（每帧最多一次） ----------
let raf = 0;
function update() {
  if (raf) return;
  raf = requestAnimationFrame(() => { raf = 0; state.tr = B.trace(cur()); draw(); renderReadout(); });
}

// ---------- 绘制 ----------
function draw() {
  if (!state.view) fitView();
  if (!state.view) return;
  const r = cv.getBoundingClientRect();
  ctx.clearRect(0, 0, r.width, r.height);
  drawTable(r);
  if (state.tr) drawRays();
  for (const el of cur().elements) drawElement(el);
}
function drawTable(r) {
  // 光学平台：25 mm 间距的螺纹孔阵
  const v = state.view, step = 25;
  const [wx0, wy1] = toWorld(0, 0), [wx1, wy0] = toWorld(r.width, r.height);
  ctx.fillStyle = '#16202f';
  if (step * v.scale > 10) {
    for (let x = Math.floor(wx0 / step) * step; x <= wx1; x += step)
      for (let y = Math.floor(wy0 / step) * step; y <= wy1; y += step) {
        const [sx, sy] = toScreen(x, y); ctx.beginPath(); ctx.arc(sx, sy, Math.max(1, v.scale * 1.2), 0, Math.PI * 2); ctx.fill();
      }
  }
  const [, ay] = toScreen(0, 0);
  ctx.strokeStyle = 'rgba(94,234,212,.12)'; ctx.setLineDash([6, 6]); ctx.beginPath(); ctx.moveTo(0, ay); ctx.lineTo(r.width, ay); ctx.stroke(); ctx.setLineDash([]);
  // 比例尺
  const bar = [1, 2, 5, 10, 20, 50, 100].find((b) => b * v.scale > 60) || 100;
  ctx.fillStyle = '#6b7a90'; ctx.font = '11px ui-monospace, monospace';
  ctx.fillRect(r.width - 20 - bar * v.scale, r.height - 18, bar * v.scale, 2);
  ctx.fillText(`${bar} mm`, r.width - 20 - bar * v.scale, r.height - 24);
}
function drawRays() {
  const paths = state.tr.paths;
  const k = Math.max(1, Math.ceil(paths.length / 1500));
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineWidth = 1;
  // 叠加混色：画得越多每条越淡，避免密集光束糊成一片白
  const alpha = Math.min(0.9, Math.max(0.025, 50 / (paths.length / k)));
  for (let i = 0; i < paths.length; i += k) {
    const p = paths[i];
    const [r, g, b] = wavelengthToRGB(p.lam);
    ctx.strokeStyle = `rgba(${(r * 255) | 0},${(g * 255) | 0},${(b * 255) | 0},${alpha})`;
    ctx.beginPath();
    p.pts.forEach(([x, y], j) => { const [sx, sy] = toScreen(x, y); j ? ctx.lineTo(sx, sy) : ctx.moveTo(sx, sy); });
    ctx.stroke();
  }
  ctx.globalCompositeOperation = 'source-over';
}
function drawElement(el) {
  const T = B.TYPES[el.type];
  const sel = state.sel === el.id;
  const segs = T.segments(el);
  ctx.lineCap = 'round';
  const line = (a, b, color, w) => { const [x1, y1] = toScreen(...a), [x2, y2] = toScreen(...b); ctx.strokeStyle = color; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); };
  const [sx, sy] = toScreen(el.x, el.y);
  if (el.type === 'lens') {
    const [a, b] = segs[0];
    line(a, b, sel ? '#5eead4' : 'rgba(148,197,255,.85)', 3);
    // 凸透镜画外向箭头、凹透镜画内向箭头
    const ang = Math.atan2(toScreen(...b)[1] - toScreen(...a)[1], toScreen(...b)[0] - toScreen(...a)[0]);
    for (const [p, s] of [[a, -1], [b, 1]]) {
      const [px, py] = toScreen(...p), d = el.f0 > 0 ? 1 : -1;
      ctx.beginPath();
      ctx.moveTo(px + Math.cos(ang + 2.5 * s * d) * 7, py + Math.sin(ang + 2.5 * s * d) * 7); ctx.lineTo(px, py);
      ctx.lineTo(px + Math.cos(ang - 2.5 * s * d) * 7, py + Math.sin(ang - 2.5 * s * d) * 7); ctx.stroke();
    }
  } else if (el.type === 'mirror') {
    line(...segs[0], sel ? '#5eead4' : '#cbd5e1', 4);
  } else if (el.type === 'aperture') {
    segs.forEach((s) => line(...s, sel ? '#5eead4' : '#94a3b8', 5));
  } else if (el.type === 'detector') {
    line(...segs[0], sel ? '#5eead4' : '#fbbf24', el.L < 1 ? 6 : 4);
  } else if (el.type === 'prism') {
    ctx.beginPath();
    segs.forEach(([a], i) => { const [px, py] = toScreen(...a); i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); });
    ctx.closePath(); ctx.fillStyle = 'rgba(148,197,255,.10)'; ctx.fill();
    ctx.strokeStyle = sel ? '#5eead4' : 'rgba(148,197,255,.7)'; ctx.lineWidth = 1.5; ctx.stroke();
  } else if (B.isSource(el)) {
    ctx.save(); ctx.translate(sx, sy); ctx.rotate(-B.rad(el.angle || 0));
    ctx.fillStyle = sel ? '#5eead4' : '#334155'; ctx.strokeStyle = '#94a3b8'; ctx.lineWidth = 1;
    ctx.fillRect(-18, -7, 18, 14); ctx.strokeRect(-18, -7, 18, 14);
    ctx.restore();
  }
  ctx.fillStyle = sel ? '#5eead4' : '#9aa8bd'; ctx.font = '12px "PingFang SC","Microsoft YaHei",sans-serif';
  const label = partLabel(el) + (isLocked(el) ? ' 🔒' : '');
  ctx.fillText(label, sx + 8, sy - Math.max(14, (el.D || el.L || el.side || 10) * state.view.scale / 2) - 4);
}

// ---------- 命中测试 ----------
function distToSeg(p, a, b) {
  const e = [b[0] - a[0], b[1] - a[1]], w = [p[0] - a[0], p[1] - a[1]];
  const t = Math.max(0, Math.min(1, (w[0] * e[0] + w[1] * e[1]) / (e[0] ** 2 + e[1] ** 2 || 1)));
  return Math.hypot(p[0] - a[0] - t * e[0], p[1] - a[1] - t * e[1]);
}
function pick(sx, sy) {
  const p = toWorld(sx, sy), tol = 8 / state.view.scale;
  let best = null, bd = Infinity;
  for (const el of cur().elements) {
    let d = Math.hypot(p[0] - el.x, p[1] - el.y) - (B.isSource(el) ? 12 / state.view.scale : 0);
    for (const s of B.TYPES[el.type].segments(el)) d = Math.min(d, distToSeg(p, ...s));
    if (el.type === 'aperture') d = Math.min(d, distToSeg(p, ...B.TYPES.aperture.segments(el)[0].slice(0, 1).concat([B.TYPES.aperture.segments(el)[1][1]])));
    if (d < tol && d < bd) { bd = d; best = el; }
  }
  return best;
}

// ---------- 指针交互 ----------
let drag = null;
cv.addEventListener('pointerdown', (ev) => {
  try { cv.setPointerCapture(ev.pointerId); } catch { /* 合成事件或指针已释放 */ }
  const r = cv.getBoundingClientRect(), sx = ev.clientX - r.left, sy = ev.clientY - r.top;
  const el = pick(sx, sy);
  state.sel = el ? el.id : null;
  if (el && !isLocked(el)) { const [wx, wy] = toWorld(sx, sy); drag = { kind: 'el', el, dx: el.x - wx, dy: el.y - wy }; }
  else drag = { kind: 'pan', sx, sy, cx: state.view.cx, cy: state.view.cy };
  cv.classList.add('dragging');
  renderProps(); draw();
});
cv.addEventListener('pointermove', (ev) => {
  if (!drag) return;
  const r = cv.getBoundingClientRect(), sx = ev.clientX - r.left, sy = ev.clientY - r.top;
  if (drag.kind === 'el') {
    const [wx, wy] = toWorld(sx, sy), snap = ev.shiftKey ? 0.05 : 0.5;
    drag.el.x = Math.round((wx + drag.dx) / snap) * snap;
    drag.el.y = Math.abs(wy + drag.dy) < 1.5 && !ev.shiftKey ? 0 : Math.round((wy + drag.dy) / snap) * snap; // 靠近光轴自动吸附
    renderProps(); update();
  } else {
    state.view.cx = drag.cx - (sx - drag.sx) / state.view.scale;
    state.view.cy = drag.cy + (sy - drag.sy) / state.view.scale;
    draw();
  }
});
const endDrag = () => { if (drag?.kind === 'el') persist(); drag = null; cv.classList.remove('dragging'); };
cv.addEventListener('pointerup', endDrag);
cv.addEventListener('pointercancel', endDrag);
cv.addEventListener('wheel', (ev) => {
  ev.preventDefault();
  const r = cv.getBoundingClientRect(), sx = ev.clientX - r.left, sy = ev.clientY - r.top;
  const [wx, wy] = toWorld(sx, sy);
  state.view.scale = Math.min(200, Math.max(0.5, state.view.scale * Math.exp(-ev.deltaY * 0.0015)));
  const [wx2, wy2] = toWorld(sx, sy);
  state.view.cx += wx - wx2; state.view.cy += wy - wy2;
  draw();
}, { passive: false });

window.addEventListener('keydown', (ev) => {
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
  const el = cur().elements.find((e) => e.id === state.sel);
  if (!el || isLocked(el)) return;
  const st = ev.shiftKey ? 1 : 0.1, rot = ev.shiftKey ? 15 : 1;
  const moves = { ArrowLeft: [-st, 0], ArrowRight: [st, 0], ArrowUp: [0, st], ArrowDown: [0, -st] };
  if (moves[ev.key]) { el.x = +(el.x + moves[ev.key][0]).toFixed(3); el.y = +(el.y + moves[ev.key][1]).toFixed(3); }
  else if (ev.key === 'q' || ev.key === 'Q') el.angle = ((el.angle || 0) + rot) % 360;
  else if (ev.key === 'e' || ev.key === 'E') el.angle = ((el.angle || 0) - rot) % 360;
  else if (ev.key === 'Delete' || ev.key === 'Backspace') { removeEl(el); return; }
  else return;
  ev.preventDefault(); renderProps(); update(); persist();
});

// ---------- 零件抽屉 ----------
const ICON = { lens: '⟷', mirror: '▍', aperture: '⋮', detector: '▮', prism: '△', beam: '➜', point: '✺' };
function renderParts() {
  const task = curTask();
  const keys = task ? task.parts : SANDBOX_PARTS;
  const box = $('parts');
  box.innerHTML = '';
  if (!keys.length) { box.innerHTML = '<span class="muted">本挑战不需要额外零件，只需移动台上已有的。</span>'; return; }
  for (const k of keys) {
    const b = document.createElement('button');
    b.className = 'part';
    b.innerHTML = `<i>${ICON[B.PARTS[k].type]}</i><span></span>`;
    b.querySelector('span').textContent = B.PARTS[k].label;
    b.onclick = () => addPart(k);
    box.appendChild(b);
  }
}
function addPart(k) {
  const sc = cur();
  let i = 1; while (sc.elements.some((e) => e.id === `${k}-${i}`)) i++;
  const xs = sc.elements.map((e) => e.x);
  const x = Math.round(state.view ? state.view.cx : (Math.min(...xs) + Math.max(...xs)) / 2);
  const angle = B.PARTS[k].type === 'prism' ? 90 : 0;
  sc.elements.push(B.makeElement(k, `${k}-${i}`, x, 0, angle));
  state.sel = `${k}-${i}`;
  renderProps(); update(); persist();
}
function removeEl(el) {
  const sc = cur();
  if (curTask() && (el.id === 'det' || el.id === 'pd')) { toast('这个探测器是挑战的一部分，不能移除'); return; }
  sc.elements = sc.elements.filter((e) => e !== el);
  state.sel = null; renderProps(); update(); persist();
}

// ---------- 右栏：挑战与属性 ----------
function renderModes() {
  $('modes').innerHTML = '';
  for (const m of MODES) {
    const b = document.createElement('button');
    b.className = 'act-chip' + (m.key === state.mode ? ' on' : '') + (state.results[m.key]?.pass ? ' done' : '');
    b.textContent = m.name;
    b.onclick = () => switchMode(m.key);
    $('modes').appendChild(b);
  }
}
function switchMode(key) {
  state.mode = key; state.sel = null;
  if (!state.scenes[key]) state.scenes[key] = sceneFor(key);
  state.view = null; fitView();
  renderAll(); persist();
}
function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

function renderTask() {
  const box = $('taskBox');
  const task = curTask();
  if (!task) {
    box.innerHTML = `<div class="card task"><h3>自由搭建</h3><div class="concept">零件抽屉里的东西全部可用</div>
      <p>试试：白光进棱镜看色散；两块透镜搭望远镜；平面镜折叠光路；针孔加透镜做空间滤波。</p>
      <p class="muted">搭好的光路可以“复制分享链接”发给同学，对方打开就是你的布置。</p></div>`;
    return;
  }
  const ans = state.answers[task.id] || {};
  const level = state.hints[task.id] || 0;
  const res = state.results[task.id];
  let askHtml = '';
  if (task.ask?.type === 'number') askHtml = `<label class="ask" for="ans">${esc(task.ask.label)}</label><input type="number" step="0.01" id="ans" value="${esc(ans[task.ask.key] ?? '')}">`;
  if (task.ask?.type === 'choice') askHtml = `<p style="margin-bottom:4px">${esc(task.ask.label)}</p><div class="choice">${task.ask.options.map(([v, t]) => `<label><input type="radio" name="ans" value="${v}" ${ans[task.ask.key] === v ? 'checked' : ''}><span>${esc(t)}</span></label>`).join('')}</div>`;
  box.innerHTML = `<div class="card task">
    <h3>${esc(task.title)}</h3><div class="concept">核心概念：${esc(task.concept)}</div>
    <p>${esc(task.goal)}</p>${askHtml}
    <div class="row" style="margin-top:10px"><button class="btn primary" id="btnCheck">检查</button><button class="btn ghost" id="btnHint">${level >= 3 ? '提示已全部给出' : '我卡住了'}</button></div>
    ${task.hints.slice(0, level).map((h, i) => `<div class="hint"><b>提示 ${i + 1}</b> · ${esc(h)}</div>`).join('')}
    ${res ? `<ul class="checks">${res.items.map((it) => `<li class="${it.ok ? 'ok' : 'no'}"><b>${it.ok ? '✓' : '✗'}</b><span>${esc(it.text)}</span></li>`).join('')}</ul>${res.pass ? '<div class="pass-banner">通过！这一步是你亲手搭出来的。</div>' : ''}` : ''}
  </div>`;
  const a = $('ans');
  if (a) a.oninput = () => { (state.answers[task.id] ||= {})[task.ask.key] = a.value; persist(); };
  box.querySelectorAll('input[name=ans]').forEach((r) => (r.onchange = () => { (state.answers[task.id] ||= {})[task.ask.key] = r.value; persist(); }));
  $('btnCheck').onclick = () => doCheck(task);
  $('btnHint').onclick = () => {
    if (level >= 3) return;
    state.hints[task.id] = level + 1;
    api.logEvent(state.sid, 'bench_hint', { task: task.id, level: level + 1 });
    persist(); renderTask();
  };
}
function doCheck(task) {
  const res = runCheck(task, cur(), state.answers[task.id]);
  state.results[task.id] = res;
  api.logEvent(state.sid, 'bench_check', { task: task.id, seed: state.seed, pass: res.pass, evidence: res.evidence, hints: state.hints[task.id] || 0, kernel: res.kernel, scene: B.serialize(cur()) });
  renderTask(); renderModes();
}

function renderProps() {
  const box = $('propBox');
  const el = cur().elements.find((e) => e.id === state.sel);
  if (!el) { box.innerHTML = '<div class="card"><h4>零件属性</h4><span class="muted">点选台上的零件查看和微调位置。像真实平台一样：粗调用手拖，精调用方向键或直接输入。</span></div>'; return; }
  const lock = isLocked(el);
  const spec = el.type === 'lens' ? (el.hidden ? '焦距未知（这正是要你测的）' : `f = ${el.f0} mm @ 587.6 nm · ${el.glass} · 口径 ${el.D} mm`)
    : el.type === 'prism' ? `${el.glass} · 边长 ${el.side} mm` : el.type === 'aperture' ? `开口 ${el.a} mm` : el.type === 'detector' ? `长度 ${el.L} mm` : B.isSource(el) ? (el.lams === 'white' ? '白光 400–700 nm' : `${el.lams.join(', ')} nm`) : '';
  box.innerHTML = `<div class="card"><h4>零件属性 · ${esc(partLabel(el))}${lock ? ' 🔒' : ''}</h4>
    <div class="muted" style="margin-bottom:8px">${esc(spec)}${lock ? '<br>固定在光学平台上，不能移动。' : ''}</div>
    <div class="props">
      <label>x (mm)</label><input type="number" step="0.01" data-k="x" value="${+el.x.toFixed(3)}" ${lock ? 'disabled' : ''}>
      <label>y (mm)</label><input type="number" step="0.01" data-k="y" value="${+el.y.toFixed(3)}" ${lock ? 'disabled' : ''}>
      <label>角度 (°)</label><input type="number" step="0.1" data-k="angle" value="${+(el.angle || 0).toFixed(2)}" ${lock ? 'disabled' : ''}>
    </div>
    ${lock ? '' : '<div class="row" style="margin-top:8px"><button class="btn ghost" id="btnRemove">移除</button></div>'}</div>`;
  box.querySelectorAll('input[data-k]').forEach((inp) => (inp.onchange = () => {
    const v = Number(inp.value); if (!Number.isFinite(v)) return;
    el[inp.dataset.k] = v; update(); persist();
  }));
  const rm = $('btnRemove'); if (rm) rm.onclick = () => removeEl(el);
}

// ---------- 读数：所有探测器 ----------
function renderReadout() {
  const box = $('readout');
  const dets = cur().elements.filter((e) => e.type === 'detector');
  box.innerHTML = '';
  for (const d of dets) {
    const hits = state.tr?.hits[d.id] || [];
    const st = B.detectorStats(hits);
    const sp = B.detectorSpectrum(hits);
    const white = cur().elements.some((e) => B.isSource(e) && e.lams === 'white');
    const card = document.createElement('div');
    card.className = 'card';
    const f = (v, n = 3) => (v === null || v === undefined ? '—' : v.toFixed(n));
    card.innerHTML = `<h4>${esc(partLabel(d))}</h4><dl>
      <dt>接收功率</dt><dd>${(st.power * 100).toFixed(1)}%</dd>
      <dt>光斑质心</dt><dd>${f(st.centroid)} mm</dd>
      <dt>光斑 RMS</dt><dd>${f(st.rms)} mm</dd>
      <dt>光斑全宽</dt><dd>${f(st.width, 2)} mm</dd>
      <dt>发散角差</dt><dd>${f(st.spreadDeg)}°</dd>
      ${white ? `<dt>光谱峰值</dt><dd>${sp.peak ?? '—'} nm</dd>` : ''}</dl>${white ? '<canvas></canvas>' : ''}`;
    box.appendChild(card);
    if (white) drawSpectrum(card.querySelector('canvas'), sp);
  }
}
function drawSpectrum(c, sp) {
  const dpr = window.devicePixelRatio || 1, w = c.clientWidth || 248, h = c.clientHeight || 80;
  c.width = w * dpr; c.height = h * dpr;
  const g = c.getContext('2d'); g.scale(dpr, dpr);
  const max = Math.max(...sp.bins.map((b) => b.p)) || 1;
  const bw = w / sp.bins.length;
  sp.bins.forEach((b, i) => {
    const [r, gg, bb] = wavelengthToRGB(b.lam);
    g.fillStyle = `rgb(${(r * 255) | 0},${(gg * 255) | 0},${(bb * 255) | 0})`;
    const bh = (b.p / max) * (h - 14);
    g.fillRect(i * bw + 0.5, h - 12 - bh, bw - 1, bh);
  });
  g.fillStyle = '#6b7a90'; g.font = '10px ui-monospace, monospace';
  g.fillText('400', 0, h - 1); g.fillText('550', w / 2 - 8, h - 1); g.fillText('700 nm', w - 34, h - 1);
}

// ---------- 场景：重置 / 导出 / 导入 / 分享 ----------
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('on'); setTimeout(() => t.classList.remove('on'), 2200); }
$('btnReset').onclick = () => {
  if (!confirm('把当前挑战的光学平台恢复到初始布置？你摆的零件会被清空。')) return;
  state.scenes[state.mode] = sceneFor(state.mode); delete state.results[state.mode];
  state.sel = null; state.view = null; fitView(); renderAll(); persist();
};
$('btnExport').onclick = () => {
  const blob = new Blob([B.serialize(cur())], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `光学工作台-${state.mode}.json`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
$('fileImport').onchange = async (ev) => {
  const file = ev.target.files[0]; if (!file) return;
  try { loadIntoSandbox(B.deserialize(await file.text())); toast('已导入到“自由搭建”'); } catch (e) { toast('导入失败：' + e.message); }
  ev.target.value = '';
};
const b64e = (s) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64d = (s) => decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/'))));
$('btnShare').onclick = async () => {
  // 未知透镜的焦距不进分享链接：分享的是布置，不是答案
  const sc = { ...cur(), elements: cur().elements.map((e) => (e.hidden ? { ...e, f0: 50 } : e)) };
  const url = `${location.origin}${location.pathname}#s=${b64e(B.serialize(sc))}`;
  try { await navigator.clipboard.writeText(url); toast('分享链接已复制'); } catch { prompt('复制这个链接：', url); }
};
function loadIntoSandbox(scene) {
  state.scenes.sandbox = scene; state.mode = 'sandbox'; state.sel = null; state.view = null; fitView(); renderAll(); persist();
}

function renderAll() { renderModes(); renderParts(); renderTask(); renderProps(); update(); }

// ---------- 启动 ----------
(async function main() {
  const s = await api.startSession();
  state.sid = s.sid || 'local-anon';
  $('who').textContent = s.queued ? '服务器繁忙，离线练习中' : (s.user?.name || '访客');
  restore();
  // 种子决定未知透镜的焦距：首次进入时生成并本地保存，刷新页面不会换透镜
  if (!state.seed) state.seed = (s.user?.name && s.user.name !== '访客' ? s.user.name + ':' : '') + state.sid;
  for (const m of MODES) if (!state.scenes[m.key]) state.scenes[m.key] = sceneFor(m.key);
  // ?mode=confocal 之类：教师或主实验可以直接链接到某个挑战
  const qm = new URLSearchParams(location.search).get('mode');
  if (MODES.some((m) => m.key === qm)) state.mode = qm;
  const h = location.hash.match(/^#s=([\w-]+)/);
  if (h) {
    try { state.scenes.sandbox = B.deserialize(b64d(h[1])); state.mode = 'sandbox'; toast('已打开分享的光路'); } catch { toast('分享链接已损坏'); }
    history.replaceState(null, '', location.pathname + location.search);
  }
  new ResizeObserver(resize).observe(cv);
  renderAll(); persist();
})();
