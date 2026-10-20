// 第二幕 · 判：上料 → 扫描 → 分割 → 标注 → 训练 → 误判分析 → 可信弃权 → 人工复核（第 11–21 步）

import * as I from './core/inspect.js';
import { trainEnsemble, confusion } from './core/learn.js';
import { plot } from './charts.js';
import { heightSigmaUm } from './act1.js';

const N_TRAY = 144;
const N_LABEL = 36;
export const TAUS = []; for (let t = -1.6; t <= 1.2001; t += 0.05) TAUS.push(Math.round(t * 100) / 100);

const hash = (s) => { let h = 2166136261; for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return Math.abs(h) % 90000 + 1000; };
const sleep = () => new Promise((r) => setTimeout(r, 0));

// ---------- 运行期数据（可由记录确定性重算） ----------
export function D(ctx) { return (ctx.state.data.act2 ||= {}); }

export function ensureTray(ctx) {
  const d = D(ctx);
  if (d.wps) return d.wps;
  const base = hash(ctx.state.sid) * 1000;
  d.wps = Array.from({ length: N_TRAY }, (_, i) => I.generateWorkpiece(base + i + 1));
  return d.wps;
}

export async function ensureScan(ctx, { threshold, drift = {}, wps = null, key = 'main', onProgress } = {}) {
  const d = D(ctx);
  const rec = ctx.rec();
  const t = threshold ?? rec.s16?.threshold ?? 0.05;
  const list = wps || ensureTray(ctx);
  const tag = `${key}|${t}|${JSON.stringify(drift)}|${heightSigmaUm(rec)}`;
  d.scans ||= {};
  if (d.scans[key]?.tag === tag) return d.scans[key];
  const out = { tag, blobs: [], thumbs: [] };
  for (let i = 0; i < list.length; i++) {
    const r = I.renderDarkfield(list[i], drift);
    const bl = I.segment(r, { threshold: t });
    I.measureHeights(list[i], bl, heightSigmaUm(rec));
    out.blobs.push(bl);
    out.thumbs.push(thumb(r));
    if (i % 6 === 5) { onProgress?.((i + 1) / list.length, i); await sleep(); }
  }
  onProgress?.(1, list.length - 1);
  d.scans[key] = out;
  return out;
}

function thumb(r, size = 48) {
  const { img, N } = r;
  const out = new Uint8ClampedArray(size * size);
  const k = N / size;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let m = 0;
    for (let yy = 0; yy < k; yy += 2) for (let xx = 0; xx < k; xx += 2) m = Math.max(m, img[(Math.floor(y * k + yy)) * N + Math.floor(x * k + xx)]);
    out[y * size + x] = toByte(m);
  }
  return out;
}
const toByte = (v) => Math.max(0, Math.min(255, Math.round(255 * Math.sqrt(Math.min(1, v * 2.2)))));

export function drawPiece(canvas, render, { zones = false, blobs = null, mark = null, rings = true, size = 512, trigger = null } = {}) {
  const { img, N } = render;
  canvas.width = size; canvas.height = size;
  const g = canvas.getContext('2d');
  const id = g.createImageData(N, N);
  for (let y = 0; y < N; y++) {
    const shift = trigger === 'sw' ? Math.round(6 * Math.sin(Math.floor(y / 64) * 2.3)) : 0;
    for (let x = 0; x < N; x++) {
      const sx = Math.min(N - 1, Math.max(0, x + shift));
      const v = toByte(img[y * N + sx]);
      const k = (y * N + x) * 4;
      id.data[k] = v; id.data[k + 1] = v; id.data[k + 2] = v; id.data[k + 3] = 255;
    }
  }
  const tmp = document.createElement('canvas'); tmp.width = N; tmp.height = N;
  tmp.getContext('2d').putImageData(id, 0, 0);
  g.imageSmoothingEnabled = false;
  g.drawImage(tmp, 0, 0, size, size);
  const s = size / N, c = size / 2, px = (um) => (um / I.UM_PER_PX) * s;
  if (rings) { g.strokeStyle = 'rgba(94,234,212,.5)'; g.lineWidth = 1; g.beginPath(); g.arc(c, c, px(I.RADIUS_UM), 0, Math.PI * 2); g.stroke(); }
  if (zones) {
    g.setLineDash([5, 4]);
    for (const [r, col, lab] of [[450, '#fbbf24', 'Φ0.9'], [700, '#f472b6', 'Φ1.4'], [1100, '#38bdf8', 'Φ2.2']]) {
      g.strokeStyle = col; g.beginPath(); g.arc(c, c, px(r), 0, Math.PI * 2); g.stroke();
      g.fillStyle = col; g.font = '11px system-ui'; g.fillText(lab, c + px(r) * 0.71 + 3, c - px(r) * 0.71 - 3);
    }
    g.setLineDash([]);
  }
  if (blobs) {
    for (const b of blobs) {
      const col = b.p == null ? 'rgba(251,191,36,.9)' : b.trust && b.trust.score < (mark?.tau ?? -99) ? '#c084fc' : b.p >= 0.5 ? '#f87171' : '#38bdf8';
      g.strokeStyle = col; g.lineWidth = 1.5;
      const rr = Math.max(5, Math.sqrt(b.pix) * s * 0.8);
      g.strokeRect(b.cx * s - rr + s / 2, b.cy * s - rr + s / 2, rr * 2, rr * 2);
    }
  }
}

export function pieceRender(ctx, i, drift = {}, wps = null) {
  const list = wps || ensureTray(ctx);
  return I.renderDarkfield(list[i], drift);
}

// 用学生标注训练（第 18 步的产物），供第 19–23 步与第三幕复用
export function ensureModel(ctx, extra = null) {
  const d = D(ctx);
  const rec = ctx.rec();
  const lab = rec.s17?.labels || {};
  const opts = { lr: rec.s18?.lr ?? 0.5, l2: rec.s18?.l2 ?? 0.01, epochs: 300 };
  const key = JSON.stringify([lab, opts, extra ? extra.length : 0]);
  if (d.model?.key === key) return d.model.ens;
  const scan = d.scans?.main;
  const X = [], y = [];
  for (const [k, v] of Object.entries(lab)) {
    const [pi, bi] = k.split(':').map(Number);
    const b = scan?.blobs[pi]?.[bi];
    if (b) { X.push(I.features(b)); y.push(v ? 1 : 0); }
  }
  for (const e of extra || []) { X.push(e.x); y.push(e.y); }
  const ens = trainEnsemble(X, y, opts, 5, 11);
  d.model = { key, ens, n: X.length };
  return ens;
}

export function withPredictions(ctx, scan, wps) {
  const ens = ensureModel(ctx, D(ctx).extraTrain);
  const sig = heightSigmaUm(ctx.rec());
  return wps.map((wp, i) => ({
    i, truth: wp.truth,
    blobs: scan.blobs[i].map((b) => { const pr = ens.predict(I.features(b)); return { ...b, p: pr.p, spread: pr.spread, trust: I.blobTrust(b, pr.p, pr.spread, sig) }; }),
  }));
}

export function metricsAt(batch, tau) {
  const [c] = I.costCurve(batch, [tau]);
  let tp = 0, tn = 0, pseudo = 0;
  for (const w of batch) {
    pseudo += w.blobs.filter((b) => b.p < 0.5).length;
    const d = I.decideWorkpiece(w.blobs, tau);
    if (d.abstain) continue;
    if (!d.ok && !w.truth.ok) tp++; else if (d.ok && w.truth.ok) tn++;
  }
  return { ...c, tp, tn, pseudo, n: batch.length };
}

// ---------- 步骤 ----------
function progressBar(el) { const p = document.createElement('div'); p.className = 'progress'; p.innerHTML = '<div></div>'; el.appendChild(p); return (f) => { p.firstChild.style.width = Math.round(f * 100) + '%'; }; }

function trayHtml(scan, { highlight = null } = {}) {
  return `<div class="tray" id="tray">${Array.from({ length: N_TRAY }, (_, i) => `<div data-i="${i}" class="${scan ? 'loaded' : ''}" ${highlight?.has(i) ? 'style="outline:2px solid #c084fc"' : ''}><canvas width="48" height="48"></canvas></div>`).join('')}</div>`;
}
function paintThumbs(root, scan) {
  if (!scan) return;
  root.querySelectorAll('#tray canvas').forEach((cv, i) => {
    const t = scan.thumbs[i]; if (!t) return;
    const g = cv.getContext('2d'); const id = g.createImageData(48, 48);
    for (let k = 0; k < t.length; k++) { id.data[k * 4] = t[k]; id.data[k * 4 + 1] = t[k]; id.data[k * 4 + 2] = t[k]; id.data[k * 4 + 3] = 255; }
    g.putImageData(id, 0, 0);
  });
}

export async function mount(id, ctx) {
  const rec = ctx.rec();
  const v = ctx.view('2d');
  ctx.inst(false);
  const wps = ensureTray(ctx);

  if (id === 11) {
    const s11 = rec.s11 || {};
    v.innerHTML = `<div class="board"><div class="card"><h4>144 孔物料盘 · 楔角片 Φ2.6 mm</h4>${trayHtml(null)}</div></div>`;
    const el = ctx.controls(`<div class="ctl"><label>工件朝向</label><div class="seg" id="or"><button data-v="up">楔面朝上</button><button data-v="down">楔面朝下</button></div></div>
      <div class="ctl"><label><span><input type="checkbox" id="pg"> 启用位姿置信门（位姿偏差超限的孔自动复检）</span></label></div>
      <button class="btn" id="load">上料</button><div class="fb" id="fb"></div>`);
    const paint = () => { el.querySelectorAll('#or button').forEach((b) => b.classList.toggle('on', b.dataset.v === s11.orient)); el.querySelector('#pg').checked = !!s11.poseGate; };
    el.querySelectorAll('#or button').forEach((b) => (b.onclick = () => { s11.orient = b.dataset.v; ctx.save({ s11 }); paint(); }));
    el.querySelector('#pg').onchange = (e) => { s11.poseGate = e.target.checked; ctx.save({ s11 }); };
    el.querySelector('#load').onclick = async () => {
      if (!s11.orient) { ctx.toast('请先选择朝向'); return; }
      const cells = v.querySelectorAll('#tray div');
      for (let i = 0; i < cells.length; i++) { cells[i].classList.add('loaded'); if (i % 12 === 11) await new Promise((r) => setTimeout(r, 30)); }
      s11.loaded = true; ctx.save({ s11 }); ctx.log('load', s11);
      el.querySelector('#fb').className = 'fb ok'; el.querySelector('#fb').textContent = '144 件已上料。';
      ctx.ready(true);
    };
    paint(); ctx.ready(!!s11.loaded);
    return;
  }

  if (id === 12) {
    const s12 = rec.s12 || { path: 'raster', speed: 20 };
    v.innerHTML = `<div class="board"><div class="card"><h4>扫描路径</h4><canvas id="pathc" width="420" height="420" style="max-width:100%;background:#05070b;border-radius:8px"></canvas></div></div>`;
    const el = ctx.controls(`<div class="ctl"><label>路径</label><div class="seg" id="pa"><button data-v="raster">逐行（每行回程）</button><button data-v="snake">蛇形</button></div></div>
      <div class="ctl"><label>扫描速度 <b id="spv"></b></label><input type="range" id="sp" min="5" max="60" step="1" value="${s12.speed}"></div>
      <div class="kv"><span>行程</span><b id="dist"></b><span>整盘节拍</span><b id="takt"></b><span>振动拖影</span><b id="vib"></b></div>`);
    const pitch = 4, n = 12;
    const calc = () => {
      const row = (n - 1) * pitch;
      const dist = s12.path === 'snake' ? n * row + (n - 1) * pitch : n * row * 2 + (n - 1) * pitch;
      const takt = dist / s12.speed + N_TRAY * (0.35 + 0.1);
      const vib = s12.speed > 30;
      s12.taktOk = takt <= 120 && !vib;
      ctx.save({ s12 });
      el.querySelector('#spv').textContent = s12.speed + ' mm/s';
      el.querySelector('#dist').textContent = dist.toFixed(0) + ' mm';
      el.querySelector('#takt').textContent = takt.toFixed(1) + ' s / 盘' + (takt <= 120 ? '' : '（超出 120 s）');
      el.querySelector('#vib').textContent = vib ? '有（>30 mm/s 平台共振，图像拖影丢帧）' : '无';
      el.querySelectorAll('#pa button').forEach((b) => b.classList.toggle('on', b.dataset.v === s12.path));
      const cv = v.querySelector('#pathc'), g = cv.getContext('2d');
      g.clearRect(0, 0, 420, 420);
      const P = (i) => 30 + i * 33;
      g.fillStyle = '#263247'; for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { g.beginPath(); g.arc(P(i), P(j), 10, 0, 7); g.fill(); }
      g.strokeStyle = '#5eead4'; g.lineWidth = 2; g.beginPath(); g.moveTo(P(0), P(0));
      for (let j = 0; j < n; j++) {
        const rev = s12.path === 'snake' && j % 2 === 1;
        g.lineTo(P(rev ? 0 : n - 1), P(j));
        if (j < n - 1) { if (s12.path === 'snake') g.lineTo(P(rev ? 0 : n - 1), P(j + 1)); else { g.lineTo(P(0), P(j)); g.lineTo(P(0), P(j + 1)); } }
      }
      g.stroke();
      ctx.ready(true);
    };
    el.querySelectorAll('#pa button').forEach((b) => (b.onclick = () => { s12.path = b.dataset.v; calc(); }));
    el.querySelector('#sp').oninput = (e) => { s12.speed = +e.target.value; calc(); };
    calc();
    return;
  }

  if (id === 13) {
    const s13 = rec.s13 || { tried: [] };
    v.innerHTML = `<div class="board"><div class="card"><h4 id="cap">试拍：选择一种触发方式</h4><canvas id="pc" class="img" style="width:min(512px,100%)"></canvas></div></div>`;
    const el = ctx.controls(`<div class="row"><button class="btn" id="sw">软件触发试拍</button><button class="btn" id="hw">硬件位置触发试拍</button></div>
      <div class="q"><div class="t">产线应采用哪种触发方式？</div><div class="seg" id="md"><button data-v="sw">软件触发</button><button data-v="hw">硬件位置触发（FPGA PSO）</button></div></div>`);
    const r = pieceRender(ctx, 0);
    const shot = (mode) => {
      drawPiece(v.querySelector('#pc'), r, { trigger: mode });
      v.querySelector('#cap').textContent = mode === 'sw' ? '软件触发：曝光时刻抖动 10–50 ms，台子在动 → 图像分段错位' : '硬件位置触发：编码器到位即曝光，抖动 <10 µs → 图像完整';
      if (!s13.tried.includes(mode)) s13.tried.push(mode);
      s13.compared = s13.tried.length >= 2; ctx.save({ s13 }); ctx.log('trigger_try', { mode });
    };
    const paint = () => { el.querySelectorAll('#md button').forEach((b) => b.classList.toggle('on', b.dataset.v === s13.mode)); ctx.ready(!!s13.mode && s13.compared, '两种方式都试拍后再选择'); };
    el.querySelector('#sw').onclick = () => { shot('sw'); paint(); };
    el.querySelector('#hw').onclick = () => { shot('hw'); paint(); };
    el.querySelectorAll('#md button').forEach((b) => (b.onclick = () => { s13.mode = b.dataset.v; ctx.save({ s13 }); paint(); }));
    shot('sw'); paint();
    return;
  }

  if (id === 14) {
    const s14 = rec.s14 || {};
    v.innerHTML = `<div class="board"><div class="card"><h4>暗场扫描 · 144 孔</h4>${trayHtml(null)}<div id="pb" style="margin-top:10px"></div></div></div>`;
    const el = ctx.controls(`<button class="btn" id="go">开始扫描</button><div class="fb" id="fb"></div>
      <p class="muted">暗场：光从斜侧入射，光滑表面把光反射出视场，所以背景是黑的；缺陷把光散射进物镜，所以发亮。</p>`);
    const run = async () => {
      el.querySelector('#go').disabled = true;
      const set = progressBar(v.querySelector('#pb'));
      const cells = v.querySelectorAll('#tray div');
      const scan = await ensureScan(ctx, { onProgress: (f, i) => { set(f); for (let k = 0; k <= i; k++) cells[k]?.classList.add('loaded'); } });
      paintThumbs(v, scan);
      s14.done = true; ctx.save({ s14 }); ctx.log('scan', { n: N_TRAY });
      el.querySelector('#fb').className = 'fb ok'; el.querySelector('#fb').textContent = '144 孔全部成像。';
      ctx.ready(true);
    };
    el.querySelector('#go').onclick = run;
    if (s14.done) { const scan = await ensureScan(ctx); v.querySelectorAll('#tray div').forEach((c) => c.classList.add('loaded')); paintThumbs(v, scan); }
    ctx.ready(!!s14.done);
    return;
  }

  if (id === 15) {
    const s15 = rec.s15 || {};
    v.innerHTML = `<div class="board"><div class="card"><h4>第 1 孔 · 暗场图像（2.8 mm 视场）</h4><canvas id="pc" class="img" style="width:min(512px,100%)"></canvas></div></div>`;
    const r = pieceRender(ctx, 0);
    const paint = () => drawPiece(v.querySelector('#pc'), r, { rings: !!s15.fitted, zones: !!s15.zones });
    const el = ctx.controls(`<div class="row"><button class="btn" id="fit">拟合有效孔径圆</button><button class="btn" id="zn">绘制判级分区</button></div>
      <div class="kv" style="margin-top:8px"><span>圆心</span><b id="cc">—</b><span>半径</span><b id="rr">—</b></div>
      <div class="q"><div class="t">孔径外的工装盘纹理怎么处理？</div><div class="seg" id="ans"><button data-v="mask">屏蔽，不参与判定</button><button data-v="detect">一起检测，交给 AI 区分</button><button data-v="lower">降低阈值检测</button></div><div class="fb" id="fb"></div></div>`);
    const upd = () => {
      if (s15.fitted) { el.querySelector('#cc').textContent = '(256.0, 256.0) px'; el.querySelector('#rr').textContent = `${(I.RADIUS_UM / I.UM_PER_PX).toFixed(1)} px = ${I.RADIUS_UM} µm`; }
      el.querySelectorAll('#ans button').forEach((b) => b.classList.toggle('on', b.dataset.v === s15.answer));
      paint(); ctx.ready(!!(s15.fitted && s15.zones && s15.answer), '拟合、绘制分区并作答');
    };
    el.querySelector('#fit').onclick = () => { s15.fitted = true; ctx.save({ s15 }); upd(); };
    el.querySelector('#zn').onclick = () => { if (!s15.fitted) { ctx.toast('先拟合孔径圆'); return; } s15.zones = true; ctx.save({ s15 }); upd(); };
    el.querySelectorAll('#ans button').forEach((b) => (b.onclick = () => {
      s15.answer = b.dataset.v; ctx.save({ s15 });
      const fb = el.querySelector('#fb'); fb.className = 'fb ' + (b.dataset.v === 'mask' ? 'ok' : 'bad');
      fb.textContent = b.dataset.v === 'mask' ? '对：圆外是 SUS304 工装盘，拉丝纹与反光是最大的过杀来源。' : '圆外是工装盘，不是工件；检测它只会制造过杀。';
      upd();
    }));
    upd();
    return;
  }

  if (id === 16) {
    const s16 = rec.s16 || { threshold: 0.12 };
    let t = s16.threshold;
    v.innerHTML = `<div class="board"><div class="card"><h4 id="cap"></h4><div class="row"><select id="pi" style="width:auto">${[0, 1, 2, 3, 4, 5, 6, 7].map((i) => `<option value="${i}">第 ${i + 1} 孔</option>`).join('')}</select></div><canvas id="pc" class="img" style="width:min(512px,100%);margin-top:8px"></canvas><div id="pb" style="margin-top:8px"></div></div></div>`;
    let r = pieceRender(ctx, 0);
    const show = () => {
      const bl = I.segment(r, { threshold: t });
      drawPiece(v.querySelector('#pc'), r, { zones: true, blobs: bl });
      v.querySelector('#cap').textContent = `阈值 ${t.toFixed(3)} · 检出 ${bl.length} 个亮点（黄框）`;
    };
    const el = ctx.controls(`<div class="ctl"><label>分割阈值（顶帽变换后） <b id="tv"></b></label><input type="range" id="t" min="0.01" max="0.2" step="0.005" value="${t}"></div>
      <p class="muted">5.5 µm/像素下，10 µm 的点子只占约 2 个像素。宁可多报，后面还有 AI 甄别与人工复核把关。</p>
      <button class="btn" id="apply">应用到整盘</button><div class="fb" id="fb"></div>`);
    el.querySelector('#t').oninput = (e) => { t = +e.target.value; el.querySelector('#tv').textContent = t.toFixed(3); show(); ctx.ready(false, '修改后请重新应用到整盘'); };
    v.querySelector('#pi').onchange = (e) => { r = pieceRender(ctx, +e.target.value); show(); };
    el.querySelector('#apply').onclick = async () => {
      el.querySelector('#apply').disabled = true;
      const set = progressBar(v.querySelector('#pb'));
      const scan = await ensureScan(ctx, { threshold: t, onProgress: set });
      const total = scan.blobs.reduce((a, b) => a + b.length, 0);
      ctx.save({ s16: { threshold: t, candidates: total } });
      ctx.log('threshold', { t, candidates: total });
      el.querySelector('#fb').className = 'fb ok'; el.querySelector('#fb').textContent = `整盘共检出 ${total} 个候选亮点。`;
      el.querySelector('#apply').disabled = false;
      ctx.ready(true);
    };
    el.querySelector('#tv').textContent = t.toFixed(3);
    show();
    ctx.ready(rec.s16?.threshold != null && rec.s16.threshold === t);
    return;
  }

  if (id === 17) {
    const scan = await ensureScan(ctx);
    const d = D(ctx);
    const s17 = rec.s17 || { labels: {} };
    if (!d.labelSet) {
      // 选样：真缺陷与伪缺陷/噪声各半（教学样本要"有对比"），按位置确定性挑选
      const real = [], fake = [];
      scan.blobs.forEach((bl, pi) => bl.forEach((b, bi) => (I.blobTruth(wps[pi], b).real ? real : fake).push([pi, bi])));
      const take = (arr, k) => arr.filter((_, i) => i % Math.max(1, Math.floor(arr.length / k)) === 0).slice(0, k);
      const f = take(fake, N_LABEL / 2);
      d.labelSet = [...take(real, N_LABEL - f.length), ...f].sort((a, b) => (a[0] * 7 + a[1] * 13) % 17 - (b[0] * 7 + b[1] * 13) % 17);
    }
    v.innerHTML = `<div class="card"><h4>候选亮点（每格 = 原图 150×150 µm，放大显示）· 红 = 真缺陷，蓝 = 伪缺陷</h4><div class="tiles" id="tiles"></div></div>`;
    const renders = {};
    const tiles = v.querySelector('#tiles');
    const el = ctx.controls(`<div class="kv"><span>已标注</span><b id="n">0</b><span>要求</span><b>≥ 24</b></div>
      <p class="muted">判断线索：形状（锐利 / 发虚）、亮度、是否不规则；拿不准就点"测高"——第一幕的测头会告诉你它在表面之上还是之下。</p>`);
    const update = () => {
      const keys = Object.keys(s17.labels);
      let ok = 0;
      for (const k of keys) { const [pi, bi] = k.split(':').map(Number); if (I.blobTruth(wps[pi], scan.blobs[pi][bi]).real === s17.labels[k]) ok++; }
      s17.n = keys.length; s17.acc = keys.length ? ok / keys.length : 0;
      ctx.save({ s17 });
      el.querySelector('#n').textContent = keys.length;
      ctx.ready(keys.length >= 24, '至少标注 24 个');
    };
    for (const [pi, bi] of d.labelSet) {
      const b = scan.blobs[pi][bi];
      renders[pi] ||= pieceRender(ctx, pi);
      const r = renders[pi];
      const tile = document.createElement('div'); tile.className = 'tile';
      const cv = document.createElement('canvas'); cv.width = 28; cv.height = 28;
      const g = cv.getContext('2d'); const im = g.createImageData(28, 28);
      for (let y = 0; y < 28; y++) for (let x = 0; x < 28; x++) {
        const sx = Math.round(b.cx) - 14 + x, sy = Math.round(b.cy) - 14 + y;
        const val = sx >= 0 && sy >= 0 && sx < r.N && sy < r.N ? toByte(r.img[sy * r.N + sx]) : 0;
        const k = (y * 28 + x) * 4; im.data[k] = val; im.data[k + 1] = val; im.data[k + 2] = val; im.data[k + 3] = 255;
      }
      g.putImageData(im, 0, 0);
      const key = `${pi}:${bi}`;
      tile.appendChild(cv);
      tile.insertAdjacentHTML('beforeend', `<div class="h"></div><div class="acts2"><button class="real">真</button><button class="fake">伪</button><button class="hgt">测高</button></div>`);
      const paint = () => {
        tile.querySelector('.real').classList.toggle('on', s17.labels[key] === true);
        tile.querySelector('.fake').classList.toggle('on', s17.labels[key] === false);
      };
      tile.querySelector('.real').onclick = () => { s17.labels[key] = true; paint(); update(); ctx.log('label', { key, v: 1 }); };
      tile.querySelector('.fake').onclick = () => { s17.labels[key] = false; paint(); update(); ctx.log('label', { key, v: 0 }); };
      tile.querySelector('.hgt').onclick = () => { tile.querySelector('.h').textContent = `高度 ${b.heightUm >= 0 ? '+' : ''}${b.heightUm.toFixed(1)} µm`; ctx.log('probe_height', { key }); };
      paint();
      tiles.appendChild(tile);
    }
    update();
    return;
  }

  if (id === 18) {
    await ensureScan(ctx);
    const s18 = rec.s18 || { lr: 0.5, l2: 0.01 };
    v.innerHTML = `<div class="board"><div class="card"><h4>损失曲线</h4><canvas id="loss" style="width:100%;height:220px"></canvas></div><div class="card"><h4>特征权重（正 = 倾向真缺陷）</h4><div id="wts"></div></div></div>`;
    const el = ctx.controls(`<div class="ctl"><label>学习率 <b id="lrv"></b></label><input type="range" id="lr" min="0.05" max="5" step="0.05" value="${s18.lr}"></div>
      <div class="ctl"><label>L2 正则强度 <b id="l2v"></b></label><input type="range" id="l2" min="0" max="0.2" step="0.001" value="${s18.l2}"></div>
      <button class="btn" id="train">训练</button>
      <div class="kv" style="margin-top:10px"><span>训练样本</span><b id="ntr">—</b><span>验证准确率（其余全部候选）</span><b id="va">—</b></div>
      <p class="muted">模型只回答"这个亮点是不是缺陷"。"这一片合不合格"由企业规范的确定性规则判定——AI 不碰规范。</p>`);
    const paintW = (ens) => {
      const w = ens.main.w;
      const m = Math.max(0.5, ...w.map(Math.abs));
      v.querySelector('#wts').innerHTML = I.FEATURE_NAMES.map((n, j) => `<div class="row" style="margin:4px 0"><span style="width:130px;font-size:12px;color:#9aa8bd">${n}</span><div class="bar" style="flex:1"><div style="left:${w[j] < 0 ? 50 + (w[j] / m) * 50 : 50}%;width:${(Math.abs(w[j]) / m) * 50}%;background:${w[j] < 0 ? '#38bdf8' : '#f87171'}"></div><i style="left:50%"></i></div><b style="width:52px;text-align:right;font-family:monospace">${w[j].toFixed(2)}</b></div>`).join('');
      const c = v.querySelector('#loss'); const r = c.getBoundingClientRect(); c.width = r.width * 2; c.height = r.height * 2;
      const h = ens.main.history;
      plot(c, { x: [0, (h.length - 1) * 10], y: [0, Math.max(0.8, ...h.filter(Number.isFinite)) * 1.05], xlabel: '迭代', ylabel: '对数损失', series: [{ pts: h.map((y, i) => [i * 10, Number.isFinite(y) ? y : 5]), color: '#5eead4', width: 2 }] });
    };
    const run = () => {
      ctx.save({ s18: { ...s18 } });
      const ens = ensureModel(ctx);
      const scan = D(ctx).scans.main;
      const labeled = new Set(Object.keys(rec.s17?.labels || {}));
      let ok = 0, n = 0;
      scan.blobs.forEach((bl, pi) => bl.forEach((b, bi) => { if (labeled.has(`${pi}:${bi}`)) return; n++; if ((ens.predict(I.features(b)).p >= 0.5) === I.blobTruth(wps[pi], b).real) ok++; }));
      s18.valAcc = n ? ok / n : 0; s18.n = D(ctx).model.n;
      ctx.save({ s18: { ...s18 } });
      ctx.log('train', { lr: s18.lr, l2: s18.l2, valAcc: s18.valAcc });
      el.querySelector('#ntr').textContent = s18.n; el.querySelector('#va').textContent = (s18.valAcc * 100).toFixed(1) + '%';
      paintW(ens);
      ctx.ready(true);
    };
    const lbl = () => { el.querySelector('#lrv').textContent = (+s18.lr).toFixed(2); el.querySelector('#l2v').textContent = (+s18.l2).toFixed(3); };
    el.querySelector('#lr').oninput = (e) => { s18.lr = +e.target.value; lbl(); };
    el.querySelector('#l2').oninput = (e) => { s18.l2 = +e.target.value; lbl(); };
    el.querySelector('#train').onclick = run;
    lbl();
    if (rec.s18?.valAcc != null) run(); else ctx.ready(false, '先训练模型');
    // 进阶：卷积网络对照实验（WebGL 深度学习，不计分）
    const { mountDL } = await import('./dl18.js');
    mountDL(ctx, {
      view: v.querySelector('.board'), panel: el, scan: D(ctx).scans.main, wps,
      renderPiece: (pi) => pieceRender(ctx, pi),
      lrProb: (pi, bi) => ensureModel(ctx).predict(I.features(D(ctx).scans.main.blobs[pi][bi])).p,
      cache: (D(ctx).dl ||= {}),
    });
    return;
  }

  if (id === 19) {
    const scan = await ensureScan(ctx);
    const batch = withPredictions(ctx, scan, wps);
    const s19 = rec.s19 || {};
    const m = { tp: [], fn: [], fp: [], tn: [] };
    batch.forEach((w) => { const dcs = I.decideWorkpiece(w.blobs, -Infinity); const k = !w.truth.ok ? (dcs.ok ? 'fn' : 'tp') : (dcs.ok ? 'tn' : 'fp'); m[k].push({ w, dcs }); });
    s19.viewedMatrix = true; s19.counts = { tp: m.tp.length, fn: m.fn.length, fp: m.fp.length, tn: m.tn.length }; ctx.save({ s19 });
    v.innerHTML = `<div class="board"><div class="card"><h4>工件级混淆矩阵（模型 + 企业规范，不弃权）</h4>
      <table class="mx"><tr><th></th><th>系统判 NG</th><th>系统判 OK</th></tr>
      <tr><th>金标准 NG</th><td class="good">${m.tp.length}</td><td class="bad click" id="fn">${m.fn.length}<br><small>漏检</small></td></tr>
      <tr><th>金标准 OK</th><td class="click" id="fp">${m.fp.length}<br><small>过杀</small></td><td class="good">${m.tn.length}</td></tr></table></div>
      <div class="card" id="detail"><h4>点击"漏检"或"过杀"查看样本</h4></div></div>`;
    const el = ctx.controls(`<div class="q"><div class="t">你点开的这件漏检，主要是哪类缺陷、在哪个区？</div>
      <div class="ctl"><label>缺陷类别</label><div class="seg" id="cls"><button data-v="dig">点子（麻点/溅射）</button><button data-v="scratch">划痕</button><button data-v="chip">崩边</button></div></div>
      <div class="ctl"><label>所在分区</label><div class="seg" id="zn"><button data-v="A">A：Φ0.9 内</button><button data-v="B">B：Φ0.9–1.4</button><button data-v="C">C：Φ1.4–2.2</button><button data-v="E">边缘带</button></div></div>
      <div class="fb" id="fb"></div></div>${m.fn.length ? '' : '<p class="fb ok">本盘没有漏检。请点开一件过杀样本看看原因，然后继续。</p>'}`);
    const st = {};
    const kindOf = (reason) => (reason.kind.includes('崩边') ? 'chip' : reason.kind.includes('划痕') ? 'scratch' : 'dig');
    const showDetail = (item, type) => {
      const det = v.querySelector('#detail');
      det.innerHTML = `<h4>第 ${item.w.i + 1} 孔 · ${type === 'fn' ? '漏检' : '过杀'}</h4><div class="row" style="align-items:flex-start"><canvas id="dc" class="img" style="width:min(380px,100%)"></canvas><div style="flex:1;min-width:220px">
        <b>金标准判定依据</b><table class="list">${item.w.truth.reasons.map((r) => `<tr><td>${r.zone} 区</td><td>${r.kind}</td><td>${r.value.toFixed(1)} ≥ ${r.limit}</td></tr>`).join('') || '<tr><td>合格</td></tr>'}</table>
        <b style="display:block;margin-top:8px">系统判定依据</b><table class="list">${item.dcs.reasons.map((r) => `<tr><td>${r.zone} 区</td><td>${r.kind}</td><td>${r.value.toFixed(1)} ≥ ${r.limit}</td></tr>`).join('') || '<tr><td>合格</td></tr>'}</table>
        <p class="muted">红框 = 模型认为真缺陷；蓝框 = 模型认为伪缺陷。</p></div></div>`;
      drawPiece(det.querySelector('#dc'), pieceRender(ctx, item.w.i), { zones: true, blobs: item.w.blobs });
      st.item = item; st.type = type;
      if (type === 'fn') { s19.inspectedMiss = true; ctx.save({ s19 }); }
      if (!m.fn.length && type === 'fp') { s19.causeOk = true; s19.inspectedMiss = true; ctx.save({ s19 }); ctx.ready(true); }
      ctx.log('inspect_case', { i: item.w.i, type });
    };
    v.querySelector('#fn').onclick = () => m.fn.length && showDetail(m.fn[(st.k = ((st.k ?? -1) + 1) % m.fn.length)], 'fn');
    v.querySelector('#fp').onclick = () => m.fp.length && showDetail(m.fp[(st.j = ((st.j ?? -1) + 1) % m.fp.length)], 'fp');
    const check = () => {
      el.querySelectorAll('#cls button').forEach((b) => b.classList.toggle('on', b.dataset.v === st.cls));
      el.querySelectorAll('#zn button').forEach((b) => b.classList.toggle('on', b.dataset.v === st.zone));
      if (st.item && st.type === 'fn' && st.cls && st.zone) {
        const r0 = st.item.w.truth.reasons[0];
        s19.causeOk = kindOf(r0) === st.cls && r0.zone === st.zone; ctx.save({ s19 });
        const fb = el.querySelector('#fb'); fb.className = 'fb ' + (s19.causeOk ? 'ok' : 'bad');
        fb.textContent = s19.causeOk ? '判断正确。想想：是分割漏了、尺寸量小了，还是模型把它当成了伪缺陷？' : '对照"金标准判定依据"再看一遍。';
        ctx.ready(true);
      }
    };
    el.querySelectorAll('#cls button').forEach((b) => (b.onclick = () => { st.cls = b.dataset.v; check(); }));
    el.querySelectorAll('#zn button').forEach((b) => (b.onclick = () => { st.zone = b.dataset.v; check(); }));
    ctx.ready(!!s19.causeOk || (!m.fn.length && s19.inspectedMiss), '点开一件漏检并作答');
    return;
  }

  if (id === 20) {
    const scan = await ensureScan(ctx);
    const batch = withPredictions(ctx, scan, wps);
    const curve = TAUS.map((t) => ({ tau: t, ...metricsAt(batch, t) }));
    const minCost = Math.min(...curve.map((c) => c.cost));
    const s20 = rec.s20 || { tau: -1.6 };
    v.innerHTML = `<div class="board"><div class="card"><h4>弃权—代价曲线（漏检 ×${I.COSTS.escape}，压线放行 ×${I.COSTS.escape * I.RISK_WEIGHT}，过杀 ×${I.COSTS.overkill}，人工复核 ×${I.COSTS.review}）</h4><canvas id="cc" style="width:100%;height:300px"></canvas></div>
      <div class="card"><h4>本盘 144 件在当前工作点</h4><div class="kv" id="mk"></div></div></div>`;
    const el = ctx.controls(`<div class="ctl"><label>弃权阈值 τ（可信度低于 τ 的判断交给人） <b id="tv"></b></label><input type="range" id="tau" min="-1.6" max="1.2" step="0.05" value="${s20.tau}"></div>
      <p class="muted">可信度 = 置信度 − 2×集成分歧 − 物理矛盾 − 临界尺寸。物理矛盾：模型说"真缺陷"，测头却说它浮在表面之上——这正是第一幕标定的用处；临界尺寸：量出来正好压在规范限值附近，测量本身就不可靠。</p>`);
    const draw = () => {
      const cur = curve.find((c) => Math.abs(c.tau - s20.tau) < 1e-6) || curve[0];
      const c = v.querySelector('#cc'); const r = c.getBoundingClientRect(); c.width = r.width * 2; c.height = r.height * 2;
      plot(c, { x: [0, 100], y: [0, Math.max(...curve.map((q) => q.cost)) * 1.08], xlabel: '人工复核率 / %', ylabel: '总代价',
        series: [{ pts: curve.map((q) => [q.reviewRate * 100, q.cost]).sort((a, b) => a[0] - b[0]), color: '#5eead4', width: 2 }],
        vlines: [{ x: 30, label: '复核率 30% 上限', color: '#f87171' }],
        points: [{ x: cur.reviewRate * 100, y: cur.cost, r: 7, color: '#fbbf24' }, ...curve.filter((q) => q.cost === minCost).slice(0, 1).map((q) => ({ x: q.reviewRate * 100, y: q.cost, r: 4, color: '#4ade80' }))] });
      v.querySelector('#mk').innerHTML = `<span>弃权阈值 τ</span><b>${cur.tau.toFixed(2)}</b><span>交人复核</span><b>${cur.review} 件（${(cur.reviewRate * 100).toFixed(1)}%）</b><span>漏检</span><b>${cur.escape}</b><span>压线放行（潜在漏检）</span><b>${cur.risky}</b><span>过杀</span><b>${cur.overkill}</b><span>总代价</span><b>${cur.cost}（曲线最低 ${minCost}）</b>`;
      el.querySelector('#tv').textContent = cur.tau.toFixed(2);
      const out = { tau: cur.tau, cost: cur.cost, minCost, reviewRate: cur.reviewRate, escape: cur.escape, overkill: cur.overkill, risky: cur.risky, review: cur.review, pseudo: cur.pseudo };
      ctx.save({ s20: out });
      Object.assign(s20, out);
    };
    el.querySelector('#tau').oninput = (e) => { s20.tau = Math.round(+e.target.value * 100) / 100; draw(); };
    el.querySelector('#tau').onchange = () => ctx.log('abstain_tau', { tau: s20.tau, cost: s20.cost, reviewRate: s20.reviewRate });
    draw();
    ctx.ready(true);
    return;
  }

  if (id === 21) {
    const scan = await ensureScan(ctx);
    const batch = withPredictions(ctx, scan, wps);
    const tau = rec.s20?.tau ?? -1.6;
    const queue = batch.filter((w) => I.decideWorkpiece(w.blobs, tau).abstain).slice(0, 6);
    const s21 = rec.s21 || { judg: {} };
    if (!queue.length) {
      v.innerHTML = '<div class="card"><h4>复核队列为空</h4><p class="muted">你的工作点没有把任何样本交给人。回到第 20 步想想：一件都不交，真的放心吗？</p></div>';
      ctx.controls('<p class="muted">没有需要复核的样本。</p>');
      ctx.save({ s21: { n: 0, correct: 0, signed: false } });
      ctx.ready(true);
      return;
    }
    v.innerHTML = `<div class="board" id="q"></div>`;
    const qEl = v.querySelector('#q');
    queue.forEach((w) => {
      const card = document.createElement('div'); card.className = 'card';
      card.innerHTML = `<h4>第 ${w.i + 1} 孔 · AI 判不了</h4><div class="row" style="align-items:flex-start"><canvas class="img" style="width:min(300px,100%)"></canvas><div style="flex:1;min-width:240px">
        <table class="list"><tr><th>区</th><th>测量类型</th><th>尺寸 / µm</th><th>测高 / µm</th><th>AI 真缺陷概率</th><th>可信度</th></tr>
        ${w.blobs.map((b) => { const it = I.blobToItem(b); const z = it.kind === 'chip' ? '边缘' : I.zoneOf(b.rUm); const size = it.kind === 'dig' ? `直径 ${it.d.toFixed(1)}` : it.kind === 'scratch' ? `宽 ${it.w.toFixed(1)} 长 ${it.L.toFixed(0)}` : `深 ${it.depth.toFixed(0)} 宽 ${it.width.toFixed(0)}`; return `<tr style="${b.trust.score < tau ? 'color:#c084fc' : ''}"><td>${z}</td><td>${{ dig: '点子', scratch: '划痕', chip: '崩边' }[it.kind]}</td><td>${size}</td><td>${b.heightUm.toFixed(1)}</td><td>${(b.p * 100).toFixed(0)}%</td><td>${b.trust.score.toFixed(2)}</td></tr>`; }).join('')}</table>
        <div class="seg" style="margin-top:8px"><button data-v="ok">判 OK</button><button data-v="ng">判 NG</button></div>
        <input type="text" placeholder="依据：哪个区、什么缺陷、多大、对应哪条规范" style="margin-top:6px"></div></div>`;
      drawPiece(card.querySelector('canvas'), pieceRender(ctx, w.i), { zones: true, blobs: w.blobs, mark: { tau } });
      const j = (s21.judg[w.i] ||= {});
      const paint = () => card.querySelectorAll('.seg button').forEach((b) => b.classList.toggle('on', b.dataset.v === j.v));
      card.querySelectorAll('.seg button').forEach((b) => (b.onclick = () => { j.v = b.dataset.v; paint(); upd(); }));
      const inp = card.querySelector('input'); inp.value = j.reason || ''; inp.oninput = () => { j.reason = inp.value; upd(); };
      paint();
      qEl.appendChild(card);
    });
    const el = ctx.controls(`<p>紫色行 = 可信度低于 τ、被交出来的判断。规范速查：</p>
      <table class="list"><tr><td>A 区 Φ0.9 内</td><td>点子 &lt;10 µm；划痕宽 &lt;10、长 &lt;300 µm</td></tr><tr><td>B 区 Φ0.9–1.4</td><td>点子 &lt;50 µm；10–50 µm 的点子 ≤5 个</td></tr><tr><td>C 区 Φ1.4–2.2</td><td>40/20：点子 &lt;200 µm；划痕宽 &lt;10 µm</td></tr><tr><td>边缘</td><td>崩边深、宽均 &lt;100 µm</td></tr></table>
      <p class="muted">注意：被模型判为伪缺陷（低概率）的亮点也可能是真的——复核时你要自己决定。</p>
      <div class="ctl"><label>复核员签名</label><input type="text" id="sig" placeholder="姓名"></div><div class="fb" id="fb"></div>`);
    const upd = () => {
      let n = 0, correct = 0, reasons = 0;
      for (const w of queue) { const j = s21.judg[w.i]; if (j?.v) { n++; if ((j.v === 'ok') === w.truth.ok) correct++; } if ((j?.reason || '').length >= 4) reasons++; }
      s21.n = n; s21.correct = correct; s21.signed = (el.querySelector('#sig').value || '').trim().length >= 2 && n === queue.length && reasons === queue.length;
      s21.signer = el.querySelector('#sig').value.trim();
      ctx.save({ s21 });
      ctx.ready(n === queue.length && s21.signed, '逐件判定、写依据并签名');
      el.querySelector('#fb').textContent = n === queue.length ? (s21.signed ? '已签名。签名后的结论记入报告与追溯记录。' : '请为每件写依据并签名。') : `还有 ${queue.length - n} 件未判。`;
    };
    el.querySelector('#sig').value = s21.signer || '';
    el.querySelector('#sig').oninput = upd;
    ctx.onNext(() => ctx.log('review_signed', { n: s21.n, correct: s21.correct, signer: s21.signer }));
    upd();
  }
}
