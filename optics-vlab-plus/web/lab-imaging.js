// 成像选型台的界面壳：选参数 → 调 core/imaging.js 重算 → 画图、列指标；AI 问答拿当前配置做讲解。

import * as IM from './core/imaging.js';
import * as api from './api.js';
import { mountChat } from './ai-chat.js';

const $ = (id) => document.getElementById(id);
const by = (arr, id) => arr.find((x) => x.id === id);

// 推荐起点：本产线主力配置
const DEFAULT = { cam: 'imx250', lens: 'ob10', light: 'darkring', nm: 525, exposureMs: 2, intensity: 0.6, speed: 0, defocusUm: 0 };

const S = {
  sid: null,
  sample: 'defects',   // defects | target | edge
  scale: 'same',       // same：同尺度（固定视野）| native：相机原始像素
  sel: { ...DEFAULT },
  ov: {},              // 学生对预设参数的改动（像素、分辨率、倍率、NA、F 数、入射角……）
  B: null,             // 固定下来的对比配置 { sel, ov }
};

// 预设 + 改动 → 计算用的完整配置
function build(sel, ov) {
  const cp = by(IM.CAMERAS, sel.cam), lp = by(IM.LENSES, sel.lens), li = by(IM.LIGHTS, sel.light);
  const cam = { ...cp, pix: ov.pix ?? cp.pix, w: ov.w ?? cp.w, h: ov.h ?? cp.h, shutter: ov.shutter ?? cp.shutter, mono: ov.mono ?? cp.mono, bits: ov.bits ?? cp.bits };
  const lens = { ...lp };
  const M = ov.M ?? lp.M;
  const fno = ov.fno ?? lp.fno;
  const NA = lp.fno ? IM.effectiveNA({ ...lp, M }, fno) : (ov.NA ?? lp.NA);
  return { cam, lens, light: li, nm: sel.nm, exposureMs: sel.exposureMs, intensity: sel.intensity, speed: sel.speed, defocusUm: sel.defocusUm,
    M, NA, fno, lightAngle: ov.angle ?? li.angle ?? 0 };
}

// ---------------- 左栏：参数面板 ----------------
const opt = (arr, cur, label = (x) => x.name) => arr.map((x) => `<option value="${x.id}" ${x.id === cur ? 'selected' : ''}>${label(x)}</option>`).join('');
const fmt = (v, d = 2) => (Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(d));
const logSlider = (id, lab, v, lo, hi, unit, d = 2) => `<div class="ctl"><label>${lab}<b id="${id}V">${fmt(v, d)} ${unit}</b></label><input type="range" id="${id}" min="0" max="1000" value="${Math.round((1000 * Math.log(v / lo)) / Math.log(hi / lo))}" data-lo="${lo}" data-hi="${hi}" data-log="1"></div>`;
const linSlider = (id, lab, v, lo, hi, step, unit, d = 2) => `<div class="ctl"><label>${lab}<b id="${id}V">${fmt(v, d)} ${unit}</b></label><input type="range" id="${id}" min="${lo}" max="${hi}" step="${step}" value="${v}"></div>`;
const sliderVal = (el) => (el.dataset.log ? +el.dataset.lo * (+el.dataset.hi / +el.dataset.lo) ** (+el.value / 1000) : +el.value);

const RES = [[1280, 1024], [1920, 1200], [2448, 2048], [4096, 3000], [5472, 3648]];

function renderCfg() {
  const c = build(S.sel, S.ov);
  const lp = by(IM.LENSES, S.sel.lens);
  const isRing = S.sel.light === 'darkring' || S.sel.light === 'ring';
  $('cfg').innerHTML = `
    <h3>① 相机</h3>
    <select id="cam">${opt(IM.CAMERAS, S.sel.cam)}</select>
    <div class="note">${c.cam.note}</div>
    ${linSlider('pix', '像素尺寸', c.cam.pix, 1.5, 10, 0.05, 'µm')}
    <div class="ctl"><label>分辨率<b>${c.cam.w}×${c.cam.h}</b></label><select id="res">${RES.map(([w, h]) => `<option value="${w}x${h}" ${w === c.cam.w && h === c.cam.h ? 'selected' : ''}>${w}×${h}（${((w * h) / 1e6).toFixed(1)} MP）</option>`).join('')}${RES.some(([w, h]) => w === c.cam.w && h === c.cam.h) ? '' : `<option selected>${c.cam.w}×${c.cam.h}</option>`}</select></div>
    <div class="ctl"><label>快门 / 色彩 / 位深</label><div class="seg">
      <button data-ov="shutter" data-v="global" class="${c.cam.shutter === 'global' ? 'on' : ''}">全局</button><button data-ov="shutter" data-v="rolling" class="${c.cam.shutter === 'rolling' ? 'on' : ''}">卷帘</button>
      <button data-ov="mono" data-v="1" class="${c.cam.mono ? 'on' : ''}">黑白</button><button data-ov="mono" data-v="0" class="${!c.cam.mono ? 'on' : ''}">彩色</button>
      <button data-ov="bits" data-v="8" class="${c.cam.bits === 8 ? 'on' : ''}">8 bit</button><button data-ov="bits" data-v="12" class="${c.cam.bits === 12 ? 'on' : ''}">12 bit</button></div></div>

    <h3>② 镜头</h3>
    <select id="lens">${IM.LENSES.map((x) => `<option value="${x.id}" ${x.id === S.sel.lens ? 'selected' : ''}>${x.kind} · ${x.name}</option>`).join('')}</select>
    <div class="note">${lp.note || `工作距离 ${lp.wd} mm`}</div>
    ${logSlider('M', '放大倍率 M', c.M, lp.fno ? 0.05 : 0.3, lp.fno ? 1 : 150, '×')}
    ${lp.fno ? logSlider('fno', '光圈 F 数', c.fno, 1.4, 16, '', 1) + `<div class="note">FA 镜头的 NA 由 F 数和倍率决定：NA ≈ M / (2F(1+M)) = <b>${c.NA.toFixed(3)}</b></div>`
      : logSlider('NA', '数值孔径 NA', c.NA, 0.01, 0.95, '', 3)}
    <div class="kv"><span>焦距</span><b>${lp.fno ? lp.f + ' mm' : (200 / c.M).toFixed(1) + ' mm（配 f200 镜筒）'}</b><span>工作距离</span><b>${lp.wd} mm</b></div>

    <h3>③ 光源</h3>
    <select id="light">${opt(IM.LIGHTS, S.sel.light)}</select>
    <div class="note">${by(IM.LIGHTS, S.sel.light).note}</div>
    ${isRing ? linSlider('angle', '入射角（离光轴）', c.lightAngle, 5, 85, 1, '°', 0) : ''}
    <div class="ctl"><label>波长</label><div class="seg">${IM.WAVELENGTHS.map((w) => `<button data-nm="${w.nm}" class="${w.nm === S.sel.nm ? 'on' : ''}">${w.name}</button>`).join('')}</div></div>
    ${linSlider('intensity', '光强', S.sel.intensity * 100, 0, 100, 1, '%', 0)}

    <h3>④ 采集</h3>
    ${logSlider('exposureMs', '曝光时间', S.sel.exposureMs, 0.02, 50, 'ms')}
    ${linSlider('speed', '扫描速度', S.sel.speed, 0, 50, 1, 'mm/s', 0)}
    ${linSlider('defocusUm', '离焦量', S.sel.defocusUm, -60, 60, 0.5, 'µm', 1)}

    <div class="btns">
      <button class="btn" id="auto">自动曝光</button>
      <button class="btn primary" id="pin">📌 固定为 B</button>
      <button class="btn ghost" id="reset">恢复推荐</button>
    </div>
    <p class="muted">推荐起点：500 万 IMX250 + 10×/0.28 + 低角度环形暗场 525 nm。先把一个参数拉到极端，看图像怎么变，再问右边的 AI 为什么。</p>`;
  bindCfg();
}

function bindCfg() {
  const root = $('cfg');
  $('cam').onchange = (e) => { S.sel.cam = e.target.value; for (const k of ['pix', 'w', 'h', 'shutter', 'mono', 'bits']) delete S.ov[k]; changed(true); };
  $('lens').onchange = (e) => { S.sel.lens = e.target.value; for (const k of ['M', 'NA', 'fno']) delete S.ov[k]; changed(true); };
  $('light').onchange = (e) => { S.sel.light = e.target.value; delete S.ov.angle; changed(true); };
  $('res').onchange = (e) => { const [w, h] = e.target.value.split('x').map(Number); if (w && h) { S.ov.w = w; S.ov.h = h; changed(true); } };
  root.querySelectorAll('[data-ov]').forEach((b) => { b.onclick = () => { const k = b.dataset.ov; S.ov[k] = k === 'shutter' ? b.dataset.v : k === 'mono' ? b.dataset.v === '1' : +b.dataset.v; changed(true); }; });
  root.querySelectorAll('[data-nm]').forEach((b) => { b.onclick = () => { S.sel.nm = +b.dataset.nm; changed(true); }; });
  root.querySelectorAll('input[type=range]').forEach((el) => {
    el.oninput = () => {
      const v = sliderVal(el), id = el.id;
      if (['pix', 'M', 'NA', 'fno', 'angle'].includes(id)) S.ov[id] = v;
      else if (id === 'intensity') S.sel.intensity = v / 100;
      else S.sel[id] = v;
      const unit = { pix: 'µm', M: '×', exposureMs: 'ms', speed: 'mm/s', defocusUm: 'µm', angle: '°', intensity: '%' }[id] || '';
      $(id + 'V').textContent = `${fmt(v, id === 'NA' ? 3 : id === 'angle' || id === 'intensity' || id === 'speed' ? 0 : 2)} ${unit}`;
      changed(false);
    };
    el.onchange = () => renderCfg(); // 松手后刷新依赖量（焦距、FA 镜头的 NA 等）
  });
  $('auto').onclick = () => { autoExposure(); changed(true); };
  $('pin').onclick = () => { S.B = { sel: { ...S.sel }, ov: { ...S.ov } }; log('imaging_pin', snapshot(build(S.sel, S.ov))); draw(); };
  $('reset').onclick = () => { S.sel = { ...DEFAULT }; S.ov = {}; changed(true); };
}

// 自动曝光：让最亮的有效信号落在满阱的 70%
function autoExposure() {
  const c = build(S.sel, S.ov);
  const m = IM.metrics(c);
  const peak = S.sel.light === 'coax' || S.sel.light === 'back' ? 0.75 : S.sel.light === 'dome' ? 0.5 : m.darkfieldOk === false ? 0.65 : 0.9;
  const perMs = m.e0 / (S.sel.exposureMs || 1);
  S.sel.exposureMs = Math.min(50, Math.max(0.02, (0.7 * c.cam.fullWell) / (peak * perMs)));
}

// ---------------- 中栏：图像 ----------------
const WINDOW_UM = 420;

function windowFor(c, m) {
  // 同尺度：尽量看同样 420 µm 的区域（受相机视场限制）；原始：160 个相机像素
  const fovUm = Math.min(m.fovW, m.fovH) * 1000;
  if (S.scale === 'native') return { n: 160, um: 160 * m.pObj };
  const um = Math.min(WINDOW_UM, fovUm);
  return { n: Math.max(8, Math.min(1100, Math.round(um / m.pObj))), um };
}

function center() {
  return S.sample === 'edge' ? { cx: 1250, cy: 0, kind: 'defects' } : S.sample === 'target' ? { cx: 0, cy: 0, kind: 'target' } : { cx: 0, cy: 0, kind: 'defects' };
}

function paint(canvas, r, sbEl, win) {
  const { img, n } = r;
  const off = document.createElement('canvas'); off.width = n; off.height = n;
  const g0 = off.getContext('2d'); const id = g0.createImageData(n, n);
  const red = $('satRed').checked;
  for (let k = 0; k < n * n; k++) {
    const v = img[k], b = Math.round(255 * Math.sqrt(Math.min(1, v))); // γ=0.5 显示，暗部细节看得到
    const sat = red && v >= 0.999;
    id.data[k * 4] = sat ? 255 : b; id.data[k * 4 + 1] = sat ? 40 : b; id.data[k * 4 + 2] = sat ? 40 : b; id.data[k * 4 + 3] = 255;
  }
  g0.putImageData(id, 0, 0);
  const g = canvas.getContext('2d');
  g.imageSmoothingEnabled = false;
  g.fillStyle = '#000'; g.fillRect(0, 0, canvas.width, canvas.height);
  g.drawImage(off, 0, 0, canvas.width, canvas.height);
  // 比例尺
  const nice = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];
  const target = win.um / 5;
  const L = nice.reduce((a, b) => (Math.abs(b - target) < Math.abs(a - target) ? b : a));
  sbEl.innerHTML = `<i style="width:${(L / win.um) * canvas.getBoundingClientRect().width}px"></i>${L} µm`;
}

function drawFov(c, m) {
  const cv = $('cvFov'), g = cv.getContext('2d'), W = cv.width, s = W / 3200; // 画 3.2 mm 见方
  g.fillStyle = '#1b2434'; g.fillRect(0, 0, W, W);
  g.fillStyle = '#05070b'; g.beginPath(); g.arc(W / 2, W / 2, 1300 * s, 0, Math.PI * 2); g.fill();
  g.strokeStyle = 'rgba(94,234,212,.6)'; g.stroke();
  g.fillStyle = '#fbbf24'; for (const d of IM.sampleDefects()) { const x = d.x ?? (d.x0 + d.x1) / 2, y = d.y ?? (d.y0 + d.y1) / 2; g.fillRect(W / 2 + x * s - 1, W / 2 + y * s - 1, 2, 2); }
  const { cx } = center();
  const fw = m.fovW * 1000 * s, fh = m.fovH * 1000 * s;
  g.strokeStyle = '#38bdf8'; g.lineWidth = 1.5; g.strokeRect(W / 2 + cx * s - fw / 2, W / 2 - fh / 2, fw, fh);
  $('fovTxt').innerHTML = `视场 ${fmt(m.fovW, 2)} × ${fmt(m.fovH, 2)} mm<br>覆盖整个 Φ2.6 孔径需 <b>${m.shots}</b> 张`;
}

let pending = 0;
function changed(full) {
  if (full) renderCfg();
  cancelAnimationFrame(pending);
  pending = requestAnimationFrame(() => { draw(); logChange(); });
}

let lastA = null;
function draw() {
  const cA = build(S.sel, S.ov);
  const mA = IM.metrics(cA);
  const { cx, cy, kind } = center();
  const winA = windowFor(cA, mA);
  const rA = IM.renderWindow(cA, { n: winA.n, cx, cy, kind });
  lastA = { c: cA, m: mA, r: rA };
  paint($('cvA'), rA, $('sbA'), winA);
  $('capA').textContent = `${cA.cam.name} · ${cA.lens.name} · ${cA.light.name}`;
  drawFov(cA, mA);
  let rowsB = null;
  if (S.B) {
    const cB = build(S.B.sel, S.B.ov);
    const mB = IM.metrics(cB);
    const winB = windowFor(cB, mB);
    const rB = IM.renderWindow(cB, { n: winB.n, cx, cy, kind });
    paint($('cvB'), rB, $('sbB'), winB);
    $('capB').textContent = `${cB.cam.name} · ${cB.lens.name} · ${cB.light.name}`;
    $('figB').classList.remove('off');
    rowsB = { c: cB, m: mB, r: rB };
  } else $('figB').classList.add('off');
  renderTable(lastA, rowsB);
  const v = IM.verdict(mA, cA);
  $('verdict').className = 'card verdict ' + (v.ok ? 'ok' : 'bad');
  $('verdict').innerHTML = v.ok
    ? `<b style="color:var(--good)">✓ 这套配置能用于楔角片产线：</b>10 µm 判级临界点子的尺寸量得准，景深、视场、信号都在合理范围。试试把某个参数拉到极端，看它怎么失效。`
    : `<b style="color:var(--warn)">这套配置在产线上会遇到的问题：</b><ul>${v.issues.map((x) => `<li>${x}</li>`).join('')}</ul>`;
}

function snapshot(c) {
  const m = IM.metrics(c);
  return { cam: c.cam.id, pix: c.cam.pix, res: `${c.cam.w}x${c.cam.h}`, lens: c.lens.id, M: +m.M.toFixed(3), NA: +m.NA.toFixed(3), light: c.light.id, angle: c.lightAngle, nm: c.nm, exp: +c.exposureMs.toFixed(3), I: c.intensity, v: c.speed, dz: c.defocusUm };
}

function renderTable(A, B) {
  const row = (name, fa, cls = () => '') => {
    const a = fa(A), b = B ? fa(B) : '—';
    return `<tr><td>${name}</td><td class="${cls(A)}">${a}</td><td class="${B ? cls(B) : ''}">${b}</td></tr>`;
  };
  const g = (ok) => (ok ? 'good' : 'bad');
  $('cmp').innerHTML = `<tr><th>指标</th><th>A 当前</th><th>B 对比</th></tr>
    ${row('物方像素', (x) => fmt(x.m.pObj, 3) + ' µm')}
    ${row('视场', (x) => `${fmt(x.m.fovW, 2)}×${fmt(x.m.fovH, 2)} mm`)}
    ${row('光学分辨率 0.61λ/NA', (x) => fmt(x.m.rOpt, 2) + ' µm')}
    ${row('系统分辨率（含像素）', (x) => fmt(x.m.rSys, 2) + ' µm', (x) => g(x.m.canDig))}
    ${row('瓶颈', (x) => (x.m.nyquistOk ? '光学（像素够细）' : '像素（欠采样）'), (x) => (x.m.nyquistOk ? 'good' : 'warn'))}
    ${row('景深', (x) => fmt(x.m.dof, 1) + ' µm', (x) => (x.m.dof < 5 ? 'warn' : ''))}
    ${row('工作距离', (x) => x.m.wd + ' mm', (x) => (x.m.wd < 5 ? 'warn' : ''))}
    ${row('像方 F 数', (x) => 'F/' + fmt(x.m.fImg, 1))}
    ${row('满亮度信号', (x) => Math.round(x.m.e0).toLocaleString() + ' e⁻')}
    ${row('饱和像素', (x) => (x.r.saturated * 100).toFixed(1) + '%', (x) => (x.r.saturated > 0.02 ? 'bad' : ''))}
    ${row('运动拖影', (x) => fmt(x.m.blurPx, 2) + ' px', (x) => (x.m.blurPx > 1 ? 'bad' : ''))}
    ${row('暗场条件 sin(入射角) > NA', (x) => (x.m.darkfieldOk == null ? '—（非环形光）' : x.m.darkfieldOk ? '满足' : '不满足'), (x) => (x.m.darkfieldOk === false ? 'bad' : x.m.darkfieldOk ? 'good' : ''))}
    ${row('10 µm 点子（判级临界）尺寸', (x) => (x.m.canDig ? '量得准' : '量不准'), (x) => g(x.m.canDig))}
    ${row('2 µm 细划痕宽度', (x) => (x.m.canScratch ? '分辨得出' : '分辨不出'), (x) => g(x.m.canScratch))}
    ${row('拍完 Φ2.6 孔径', (x) => x.m.shots + ' 张', (x) => (x.m.shots > 20 ? 'bad' : ''))}`;
}

// ---------------- 留痕（诊断用，不计分） ----------------
let logT = 0;
function logChange() { clearTimeout(logT); logT = setTimeout(() => log('imaging_cfg', snapshot(build(S.sel, S.ov))), 1500); }
function log(type, payload) { if (S.sid) api.logEvent(S.sid, type, payload); }

// ---------------- AI 问答的上下文 ----------------
function context() {
  if (!lastA) return { page: 'imaging', title: '成像选型台' };
  const { c, m } = lastA;
  const v = IM.verdict(m, c);
  const extra = `相机 ${c.cam.name}（像素 ${c.cam.pix} µm，${c.cam.w}×${c.cam.h}，${c.cam.shutter === 'global' ? '全局' : '卷帘'}快门，${c.cam.mono ? '黑白' : '彩色'}）；`
    + `镜头 ${c.lens.kind} ${c.lens.name}，M=${fmt(m.M, 2)}×，NA=${m.NA.toFixed(3)}，工作距离 ${m.wd} mm；光源 ${c.light.name}${c.light.angle != null ? `，入射角 ${Math.round(c.lightAngle)}°` : ''}，波长 ${c.nm} nm，光强 ${Math.round(c.intensity * 100)}%；`
    + `曝光 ${fmt(c.exposureMs, 2)} ms，扫描速度 ${c.speed} mm/s，离焦 ${c.defocusUm} µm。`
    + `计算结果：物方像素 ${fmt(m.pObj, 3)} µm，光学分辨率 ${fmt(m.rOpt, 2)} µm，系统分辨率 ${fmt(m.rSys, 2)} µm，景深 ${fmt(m.dof, 1)} µm，视场 ${fmt(m.fovW, 2)}×${fmt(m.fovH, 2)} mm，饱和 ${(lastA.r.saturated * 100).toFixed(1)}%，拖影 ${fmt(m.blurPx, 2)} px。`
    + (v.ok ? '系统判定：可用于产线。' : `系统判定的问题：${v.issues.join('；')}`);
  return { page: 'imaging', title: '成像选型台：相机 × 镜头 × 光源', task: '为楔角片表面瑕疵检测（Φ2.6 mm 孔径，判级临界：10 µm 点子、细划痕）选择相机、镜头与光源，理解各参数对图像的影响。', extra };
}

// ---------------- 启动 ----------------
function viewbar() {
  $('sample').innerHTML = [['defects', '缺陷样片'], ['target', '分辨率板'], ['edge', '孔径边缘 / 工装盘']].map(([k, n]) => `<button data-s="${k}" class="${S.sample === k ? 'on' : ''}">${n}</button>`).join('');
  $('scale').innerHTML = [['same', '同尺度对比'], ['native', '相机原始像素']].map(([k, n]) => `<button data-sc="${k}" class="${S.scale === k ? 'on' : ''}">${n}</button>`).join('');
  $('sample').querySelectorAll('button').forEach((b) => { b.onclick = () => { S.sample = b.dataset.s; viewbar(); draw(); }; });
  $('scale').querySelectorAll('button').forEach((b) => { b.onclick = () => { S.scale = b.dataset.sc; viewbar(); draw(); }; });
}

async function boot() {
  viewbar();
  renderCfg();
  $('satRed').onchange = () => draw();
  draw();
  mountChat($('tutor'), { getSid: () => S.sid, getContext: context, log });
  window.addEventListener('resize', () => draw());
  const sess = await api.startSession().catch(() => null);
  S.sid = sess && !sess.queued ? sess.sid : null;
  log('imaging_open', {});
  window.__imaging = { S, draw, build };
}
boot();
