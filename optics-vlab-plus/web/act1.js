// 第一幕 · 测：棱镜色散 → 色散共聚焦 → 主动学习标定 → 台阶反测（第 1–10 步）

import * as O from './core/optics.js';
import * as G from './core/gp.js';
import { plot } from './charts.js';

let scene = null;
async function ensureScene(ctx) {
  if (scene) return scene;
  const { createScene } = await import('./scene3d.js');
  const lowEnd = (navigator.hardwareConcurrency || 4) <= 2;
  scene = createScene(ctx.$('view3d'), { quality: lowEnd ? 'low' : 'high' });
  return scene;
}

const CERT_STEP_UM = 49.86;      // 标准台阶片证书值（实验中隐藏）
const BUDGET = 6;
const GP_OPTS = { lengthscale: 150, sigmaF: 2, noise: 0.02 };

const probeOf = (rec) => ({ ...O.DEFAULT_PROBE, pinholeAU: rec.s5?.chosen ?? O.DEFAULT_PROBE.pinholeAU });
const real = (rec) => O.asBuilt(probeOf(rec));
const limits = (rec) => O.heightLimits(probeOf(rec));

// 由记录重建标定 GP（标定是第 8 步的产物，第 9、10 步与第二幕测高都要用）
export function calibrationGP(rec) {
  const pts = rec.s8?.pts || [];
  const p = probeOf(rec);
  return G.fitGP(pts.map((q) => q.z), pts.map((q) => q.lambda), { ...GP_OPTS, priorFn: (z) => O.nominalLambda(z, p) });
}
export function heightSigmaUm(rec) {
  // 第二幕测高的噪声 = 学生标定质量的函数（标定越好，越能拆穿灰尘）
  const u = rec.s8?.meanUnc;
  if (u == null) return 2.5;
  return Math.max(0.3, Math.min(4, u * 10));
}

function hudPrism(ctx, glass, inc) {
  const dev = O.prismDeviation(glass, 550, inc);
  const spread = O.prismSpread(glass, inc);
  const n4 = O.refractiveIndex(glass, 400), n7 = O.refractiveIndex(glass, 700);
  ctx.hud(`<div class="k">Where white light splits</div><h2>棱镜室</h2>
    <div class="vals"><div class="val"><small>入射角</small><b>${inc.toFixed(1)}°</b></div>
    <div class="val"><small>偏向角 @550nm</small><b>${dev == null ? '全反射' : dev.toFixed(2) + '°'}</b></div>
    <div class="val"><small>色散角 400–700</small><b>${spread == null ? '—' : spread.toFixed(2) + '°'}</b></div></div>
    <div class="note">${O.GLASS[glass].name}：n(400nm)=${n4.toFixed(4)}，n(700nm)=${n7.toFixed(4)}，阿贝数 V<sub>d</sub>=${O.abbeNumber(glass).toFixed(1)}。紫光折射率更大，偏折更多。</div>`);
}

function spectrumWidthNm(spec, probe) {
  const norm = spec.counts.map((c, i) => c / Math.max(0.05, O.sourceSpectrum(spec.lambdas[i], probe.aging || 0)));
  let im = 0; for (let i = 1; i < norm.length; i++) if (norm[i] > norm[im]) im = i;
  const base = Math.min(...norm), half = base + (norm[im] - base) / 2;
  let a = im, b = im;
  while (a > 0 && norm[a] > half) a--;
  while (b < norm.length - 1 && norm[b] > half) b++;
  return spec.lambdas[b] - spec.lambdas[a];
}

function drawSpectrum(ctx, spec, peak) {
  const c = ctx.inst(true);
  const maxC = Math.max(200, ...spec.counts);
  plot(c, {
    title: '回光光谱（光谱仪）', x: [400, 700], y: [0, maxC * 1.1], xlabel: '波长 / nm',
    series: [{ pts: spec.lambdas.map((l, i) => [l, spec.counts[i]]), color: '#e6ecf5', width: 1.2, gradientFill: (l) => { const [r, g, b] = O.wavelengthToRGB(l); return `rgba(${r * 255 | 0},${g * 255 | 0},${b * 255 | 0},.55)`; } }],
    vlines: peak ? [{ x: peak, label: `峰值 ${peak.toFixed(2)} nm` }] : [],
  });
}

function drawCalibration(ctx, rec, { residual = true } = {}) {
  const c = ctx.inst(true);
  const lim = limits(rec), p = probeOf(rec);
  const gp = calibrationGP(rec);
  const N = 80, band = [], mean = [], design = [];
  for (let i = 0; i <= N; i++) {
    const z = lim.min + ((lim.max - lim.min) * i) / N;
    const pr = gp.predict(z), d = O.nominalLambda(z, p);
    const off = residual ? d : 0;
    band.push([z, pr.mean - 2 * pr.sd - off, pr.mean + 2 * pr.sd - off]);
    mean.push([z, pr.mean - off]);
    design.push([z, d - off]);
  }
  const pts = (rec.s8?.pts || []).map((q) => ({ x: q.z, y: q.lambda - (residual ? O.nominalLambda(q.z, p) : 0), color: q.ai ? '#38bdf8' : '#fbbf24' }));
  const ys = band.flatMap((b) => [b[1], b[2]]).concat(design.map((d) => d[1]));
  let y0 = Math.min(...ys), y1 = Math.max(...ys);
  if (residual) { y0 = Math.max(y0, -8); y1 = Math.min(y1, 8); }
  plot(c, {
    title: residual ? '标定残差：实测 λ − 设计 λ（蓝带 = ±2σ 不确定度）' : 'λ–z 标定曲线',
    x: [lim.min, lim.max], y: [y0 - 0.2, y1 + 0.2], xlabel: '台面高度 z / µm', ylabel: residual ? 'Δλ / nm' : 'λ / nm',
    bands: [{ pts: band }],
    series: [{ pts: design, color: '#6b7a90', dash: [5, 4], width: 1.2 }, { pts: mean, color: '#5eead4', width: 2 }],
    points: pts, legend: [['设计曲线', '#6b7a90'], ['标定曲线', '#5eead4'], ['手选点', '#fbbf24'], ['AI 推荐点', '#38bdf8']],
  });
  return gp;
}

export async function mount(id, ctx) {
  const rec = ctx.rec();
  ctx.view('3d');
  ctx.inst(false);
  const sc = await ensureScene(ctx);

  if (id === 1 || id === 2) {
    sc.setMode('prism');
    const st = { glass: id === 1 ? 'N-SF11' : rec.s2?.glasses?.slice(-1)[0] || 'N-SF11', inc: 60 };
    const s1 = rec.s1 || { angles: [] };
    const s2 = rec.s2 || { glasses: [] };
    const update = () => { sc.setPrism({ glassKey: st.glass, incDeg: st.inc }); hudPrism(ctx, st.glass, st.inc); };
    if (id === 1) {
      const el = ctx.controls(`<div class="ctl"><label>入射角 <b id="incv">60.0°</b></label><input type="range" id="inc" min="30" max="85" step="0.5" value="60"></div>
        <div class="q"><div class="t">已尝试的角度（相差 ≥3° 才算新角度）：</div><div id="tried" class="muted">—</div></div>
        <p class="muted">提示：拖动时留意偏向角先减小后增大——转折处就是最小偏向角。也可以拖动画面换个视角看光路。</p>`);
      const show = () => { el.querySelector('#tried').textContent = s1.angles.length ? s1.angles.map((a) => a + '°').join('、') : '—'; ctx.ready(s1.angles.length >= 3, '至少尝试 3 个角度'); };
      el.querySelector('#inc').oninput = (e) => { st.inc = +e.target.value; el.querySelector('#incv').textContent = st.inc.toFixed(1) + '°'; update(); };
      el.querySelector('#inc').onchange = () => {
        const a = Math.round(st.inc);
        if (!s1.angles.some((x) => Math.abs(x - a) < 3)) { s1.angles.push(a); ctx.log('prism_angle', { a, dev: O.prismDeviation(st.glass, 550, st.inc) }); }
        ctx.save({ s1 }); show();
      };
      update(); show();
    } else {
      const el = ctx.controls(`<div class="ctl"><label>玻璃材料</label><div class="seg" id="gl">${Object.keys(O.GLASS).map((k) => `<button data-k="${k}">${O.GLASS[k].name}</button>`).join('')}</div></div>
        <div class="ctl"><label>入射角 <b id="incv">60.0°</b></label><input type="range" id="inc" min="30" max="85" step="0.5" value="60"></div>
        <table class="list" id="cmp"><tr><th>玻璃</th><th>阿贝数</th><th>色散角@50°</th></tr></table>
        <div class="q"><div class="t">哪种玻璃最适合做"颜色即高度"的色散物镜？</div><div class="seg" id="ans">${Object.keys(O.GLASS).map((k) => `<button data-k="${k}">${O.GLASS[k].name}</button>`).join('')}</div><div class="fb" id="fb"></div></div>`);
      const paint = () => {
        el.querySelectorAll('#gl button').forEach((b) => b.classList.toggle('on', b.dataset.k === st.glass));
        el.querySelectorAll('#ans button').forEach((b) => b.classList.toggle('on', b.dataset.k === s2.answer));
        el.querySelector('#cmp').innerHTML = '<tr><th>玻璃</th><th>阿贝数</th><th>色散角@50°</th></tr>' + s2.glasses.map((g) => `<tr><td>${O.GLASS[g].name}</td><td>${O.abbeNumber(g).toFixed(1)}</td><td>${(O.prismSpread(g, 50) ?? 0).toFixed(2)}°</td></tr>`).join('');
        ctx.ready(s2.glasses.length >= 2 && !!s2.answer, '至少比较 2 种玻璃并作答');
      };
      el.querySelectorAll('#gl button').forEach((b) => (b.onclick = () => { st.glass = b.dataset.k; if (!s2.glasses.includes(st.glass)) s2.glasses.push(st.glass); ctx.save({ s2 }); ctx.log('glass', { g: st.glass }); update(); paint(); }));
      el.querySelector('#inc').oninput = (e) => { st.inc = +e.target.value; el.querySelector('#incv').textContent = st.inc.toFixed(1) + '°'; update(); };
      el.querySelectorAll('#ans button').forEach((b) => (b.onclick = () => { s2.answer = b.dataset.k; ctx.save({ s2 }); paint(); el.querySelector('#fb').textContent = '已作答。'; }));
      if (!s2.glasses.includes(st.glass)) { s2.glasses.push(st.glass); ctx.save({ s2 }); }
      update(); paint();
    }
    return;
  }

  // ---------- 测头相关（3–10） ----------
  sc.setMode('probe');
  const p = probeOf(rec);
  const lim = limits(rec);
  const hudProbe = (extra = '') => {
    ctx.hud(`<div class="k">Color is height</div><h2>色散共聚焦测头</h2>
      <div class="vals"><div class="val"><small>物镜玻璃</small><b>${p.glass}</b></div><div class="val"><small>焦距 f<sub>d</sub></small><b>${p.fdMm} mm</b></div>
      <div class="val"><small>测头 NA</small><b>${p.na}</b></div><div class="val"><small>针孔</small><b>${(p.pinholeAU).toFixed(1)} AU</b></div></div>${extra}`);
  };

  if (id === 3) {
    sc.setProbe({ ...p, h: 0 });
    const range = O.axialRange(p.glass, p.fdMm);
    const opts = [range, range * 0.1, range * 3.2, range * 0.42].map((v) => Math.round(v));
    const order = [2, 0, 3, 1].map((i) => opts[i]);
    const s3 = rec.s3 || {};
    s3.viewed = true; ctx.save({ s3 });
    hudProbe(`<div class="note">白光经色散物镜后，紫光焦距最短、聚焦最高；红光聚焦最低。不同颜色的焦面沿 Z 轴排成一叠"彩虹"。只有恰好聚焦在样品表面的那种颜色，才能穿过针孔回到光谱仪。</div>`);
    const spec = O.returnSpectrum(0, real(rec), 3);
    drawSpectrum(ctx, spec, O.peakWavelength(spec, p).lambda);
    const el = ctx.controls(`<div class="kv"><span>400 nm 焦面</span><b>${O.focalPlaneZ(p.glass, 400, p.fdMm).toFixed(1)} µm</b><span>550 nm 焦面</span><b>0.0 µm（参考）</b><span>700 nm 焦面</span><b>${O.focalPlaneZ(p.glass, 700, p.fdMm).toFixed(1)} µm</b></div>
      <div class="q"><div class="t">根据焦面位置，测头的轴向量程约为多少 µm？</div><div class="seg" id="rg">${order.map((v) => `<button data-v="${v}">${v} µm</button>`).join('')}</div><div class="fb" id="fb"></div></div>`);
    el.querySelectorAll('#rg button').forEach((b) => (b.onclick = () => {
      el.querySelectorAll('#rg button').forEach((x) => x.classList.toggle('on', x === b));
      s3.rangeAnswered = +b.dataset.v === Math.round(range); s3.rangeTried = (s3.rangeTried || 0) + 1;
      ctx.save({ s3 }); ctx.log('range_answer', { v: +b.dataset.v, ok: s3.rangeAnswered });
      el.querySelector('#fb').className = 'fb ' + (s3.rangeAnswered ? 'ok' : 'bad');
      el.querySelector('#fb').textContent = s3.rangeAnswered ? '正确：量程 = 400 nm 与 700 nm 焦面之差。' : '不对。量程是最高焦面与最低焦面之间的距离。';
      ctx.ready(true);
    }));
    ctx.ready(!!s3.rangeTried);
    return;
  }

  if (id === 4 || id === 5) {
    const s = id === 4 ? rec.s4 || { moves: 0, hs: [] } : rec.s5 || { sizes: [] };
    const st = { h: 0, pin: rec.s5?.chosen ?? 0.5 };
    const render = () => {
      const pr = { ...real(rec), pinholeAU: st.pin };
      const geo = sc.setProbe({ ...pr, h: st.h });
      const spec = O.returnSpectrum(st.h, pr, 11);
      const pk = O.peakWavelength(spec, pr);
      drawSpectrum(ctx, spec, pk.lambda);
      const w = spectrumWidthNm(spec, pr);
      hudProbe(`<div class="note">${geo.inRange ? `表面高度 ${st.h.toFixed(1)} µm → 峰值 <b>${pk.lambda.toFixed(2)} nm</b>${id === 5 ? `，半高宽 <b>${w.toFixed(1)} nm</b>，信噪比 <b>${pk.snr.toFixed(0)}</b>` : ''}` : '<b style="color:#fbbf24">超出量程：没有颜色聚焦在表面上</b>'}</div>`);
      return { pk, w };
    };
    if (id === 4) {
      const el = ctx.controls(`<div class="ctl"><label>样品台高度 <b id="hv">0.0 µm</b></label><input type="range" id="h" min="${Math.floor(lim.min - 20)}" max="${Math.ceil(lim.max + 20)}" step="0.5" value="0"></div>
        <table class="list" id="tb"><tr><th>高度 / µm</th><th>峰值 / nm</th></tr></table>
        <div class="q"><div class="t">样品升高时，峰值波长向哪个方向移动？</div><div class="seg" id="ans"><button data-v="blue">向蓝（短波）</button><button data-v="red">向红（长波）</button><button data-v="none">不变</button></div></div>`);
      const paint = () => {
        el.querySelector('#tb').innerHTML = '<tr><th>高度 / µm</th><th>峰值 / nm</th></tr>' + s.hs.map(([h, l]) => `<tr><td>${h.toFixed(1)}</td><td>${l.toFixed(2)}</td></tr>`).join('');
        el.querySelectorAll('#ans button').forEach((b) => b.classList.toggle('on', b.dataset.v === s.answer));
        ctx.ready(s.moves >= 3 && !!s.answer, '在 3 个高度读数并作答');
      };
      el.querySelector('#h').oninput = (e) => { st.h = +e.target.value; el.querySelector('#hv').textContent = st.h.toFixed(1) + ' µm'; render(); };
      el.querySelector('#h').onchange = () => {
        const { pk } = render();
        if (st.h >= lim.min && st.h <= lim.max && !s.hs.some(([h]) => Math.abs(h - st.h) < 5)) { s.hs.push([st.h, pk.lambda]); s.moves = s.hs.length; ctx.save({ s4: s }); ctx.log('height_read', { h: st.h, l: pk.lambda }); }
        paint();
      };
      el.querySelectorAll('#ans button').forEach((b) => (b.onclick = () => { s.answer = b.dataset.v; ctx.save({ s4: s }); paint(); }));
      render(); paint();
    } else {
      const el = ctx.controls(`<div class="ctl"><label>针孔直径 <b id="pv">${st.pin.toFixed(1)} AU</b></label><input type="range" id="pin" min="0.2" max="2.0" step="0.1" value="${st.pin}"></div>
        <table class="list" id="tb"><tr><th>针孔 / AU</th><th>半高宽 / nm</th><th>信噪比</th></tr></table>
        <p class="muted">AU（艾里单位）= 艾里斑直径。点"选定此针孔"后，后续所有测量都用它。</p>
        <div class="row"><button class="btn" id="pick">选定此针孔</button><span id="picked" class="muted"></span></div>`);
      const paint = () => {
        el.querySelector('#tb').innerHTML = '<tr><th>针孔 / AU</th><th>半高宽 / nm</th><th>信噪比</th></tr>' + s.sizes.map(([a, w, n]) => `<tr><td>${a.toFixed(1)}</td><td>${w.toFixed(1)}</td><td>${n.toFixed(0)}</td></tr>`).join('');
        el.querySelector('#picked').textContent = s.chosen != null ? `已选定 ${s.chosen.toFixed(1)} AU` : '';
        ctx.ready(s.sizes.length >= 3 && s.chosen != null, '至少比较 3 个针孔并选定一个');
      };
      el.querySelector('#pin').oninput = (e) => { st.pin = +e.target.value; el.querySelector('#pv').textContent = st.pin.toFixed(1) + ' AU'; render(); };
      el.querySelector('#pin').onchange = () => { const { pk, w } = render(); if (!s.sizes.some(([a]) => Math.abs(a - st.pin) < 0.05)) { s.sizes.push([st.pin, w, pk.snr]); ctx.save({ s5: s }); } paint(); };
      el.querySelector('#pick').onclick = () => { s.chosen = st.pin; ctx.save({ s5: s }); ctx.log('pinhole', { au: st.pin }); paint(); };
      render(); paint();
    }
    return;
  }

  if (id === 6) {
    const s6 = rec.s6 || {};
    sc.setProbe({ ...real(rec), h: 0 });
    hudProbe('<div class="note">测高靠轴向色散；看清缺陷的横向细节靠成像物镜的 NA。共聚焦横向分辨率判据：d = 0.44 λ / NA。</div>');
    const el = ctx.controls(`<div class="ctl"><label>成像物镜数值孔径 NA（照明 405 nm）</label><div class="seg" id="na">${[0.3, 0.5, 0.75, 0.9, 0.95].map((v) => `<button data-v="${v}">${v}</button>`).join('')}</div></div>
      <div class="ctl"><label>你算出的横向分辨率 d（µm）</label><input type="number" id="d" step="0.001" placeholder="例如 0.300"></div>
      <div class="q"><div class="t">该 NA 能否满足"横向分辨率优于 0.2 µm"？</div><div class="seg" id="vd"><button data-v="yes">能</button><button data-v="no">不能</button></div><div class="fb" id="fb"></div></div>`);
    const st = { na: s6.na, d: s6.d, v: s6.v };
    const check = () => {
      el.querySelectorAll('#na button').forEach((b) => b.classList.toggle('on', +b.dataset.v === st.na));
      el.querySelectorAll('#vd button').forEach((b) => b.classList.toggle('on', b.dataset.v === st.v));
      if (st.na && st.d && st.v) {
        const truth = O.lateralResolutionUm(405, st.na);
        const out = { na: st.na, d: st.d, v: st.v, calcOk: Math.abs(st.d - truth) / truth <= 0.05, verdictOk: (st.v === 'yes') === (truth < 0.2) };
        ctx.save({ s6: out });
        const fb = el.querySelector('#fb');
        fb.className = 'fb ' + (out.calcOk && out.verdictOk ? 'ok' : 'warn');
        fb.textContent = `${out.calcOk ? '计算正确' : '计算有偏差'}；${out.verdictOk ? '判断正确' : '判断有误'}。（可修改后重新作答）`;
        ctx.ready(true);
      } else ctx.ready(false, '选择 NA、填写计算值并作答');
    };
    el.querySelectorAll('#na button').forEach((b) => (b.onclick = () => { st.na = +b.dataset.v; check(); }));
    el.querySelector('#d').oninput = (e) => { st.d = +e.target.value || null; check(); };
    el.querySelectorAll('#vd button').forEach((b) => (b.onclick = () => { st.v = b.dataset.v; check(); }));
    if (st.d) el.querySelector('#d').value = st.d;
    check();
    return;
  }

  if (id === 7) {
    const s7 = rec.s7 || {};
    const st = { sample: s7.placed ? 'step' : 'mirror', h: s7.h ?? lim.max + 60 };
    const el = ctx.controls(`<div class="ctl"><label>样品库</label><div class="seg" id="sm"><button data-v="mirror">平面反射镜</button><button data-v="step">标准台阶片 SHS-50</button></div></div>
      <div class="ctl"><label>样品台高度 <b id="hv"></b></label><input type="range" id="h" min="${Math.floor(lim.min - 100)}" max="${Math.ceil(lim.max + 100)}" step="1" value="${st.h}"></div>
      <div class="row"><button class="btn" id="place">放置</button></div><div class="fb" id="fb"></div>`);
    const render = () => {
      const geo = sc.setProbe({ ...real(rec), h: st.h, stepUm: st.sample === 'step' ? CERT_STEP_UM : 0 });
      el.querySelector('#hv').textContent = st.h.toFixed(0) + ' µm';
      hudProbe(`<div class="note">${geo.inRange ? '样品表面在量程内' : '<b style="color:#fbbf24">样品表面在量程外</b>——把样品台移进量程（看彩虹焦面）'}</div>`);
      el.querySelectorAll('#sm button').forEach((b) => b.classList.toggle('on', b.dataset.v === st.sample));
      return geo;
    };
    el.querySelectorAll('#sm button').forEach((b) => (b.onclick = () => { st.sample = b.dataset.v; render(); }));
    el.querySelector('#h').oninput = (e) => { st.h = +e.target.value; render(); };
    el.querySelector('#place').onclick = () => {
      const geo = render();
      const fb = el.querySelector('#fb');
      const ok = st.sample === 'step' && geo.inRange && st.h + CERT_STEP_UM <= lim.max;
      ctx.save({ s7: { placed: ok, sample: st.sample, h: st.h } });
      fb.className = 'fb ' + (ok ? 'ok' : 'bad');
      fb.textContent = ok ? '台阶片已就位，上下两个表面都在量程内。' : st.sample !== 'step' ? '标定要用已知量的标准件。' : '台阶的上下表面都要落在量程内，请调整高度。';
      ctx.log('place', { sample: st.sample, h: st.h, ok });
      ctx.ready(ok);
    };
    render();
    ctx.ready(!!s7.placed);
    return;
  }

  if (id === 8) {
    const s8 = rec.s8 || { pts: [], n: 0, adopted: 0 };
    const st = { z: Math.round((lim.min + lim.max) / 2) };
    const cands = []; for (let z = Math.ceil(lim.min + 2); z <= lim.max - 2; z += 2) cands.push(z);
    const el = ctx.controls(`<div class="ctl"><label>台面高度（光栅尺读数） <b id="zv"></b></label><input type="range" id="z" min="${Math.ceil(lim.min + 2)}" max="${Math.floor(lim.max - 2)}" step="1" value="${st.z}"></div>
      <div class="row"><button class="btn" id="meas">在此高度测量</button><button class="btn" id="ai">采纳 AI 推荐</button></div>
      <div class="kv" style="margin-top:10px"><span>剩余测量次数</span><b id="left"></b><span>平均高度不确定度</span><b id="unc"></b><span>AI 推荐高度</span><b id="sug"></b></div>
      <table class="list" id="tb" style="margin-top:8px"></table>
      <p class="muted">每次测量都要占用真机机时并等待热稳定——这就是"预算"的意义。AI 用高斯过程估计哪里最不确定；采不采纳由你决定。</p>`);
    const refresh = () => {
      const gp = drawCalibration(ctx, { ...rec, s8 });
      const u = G.meanHeightUncertainty(gp, lim.min, lim.max);
      const sug = G.suggestNext(gp, cands);
      st.sug = sug.x;
      el.querySelector('#zv').textContent = st.z + ' µm';
      el.querySelector('#left').textContent = BUDGET - s8.pts.length;
      el.querySelector('#unc').textContent = s8.pts.length ? u.toFixed(3) + ' µm' : '—（尚无数据）';
      el.querySelector('#sug').textContent = sug.x != null ? sug.x + ' µm' : '—';
      el.querySelector('#tb').innerHTML = '<tr><th>#</th><th>z / µm</th><th>峰值 / nm</th><th>来源</th></tr>' + s8.pts.map((q, i) => `<tr><td>${i + 1}</td><td>${q.z}</td><td>${q.lambda.toFixed(3)}</td><td>${q.ai ? '<span class="tag ai">AI</span>' : '手选'}</td></tr>`).join('');
      const full = s8.pts.length >= BUDGET;
      el.querySelector('#meas').disabled = full; el.querySelector('#ai').disabled = full || sug.x == null;
      sc.setProbe({ ...real(rec), h: st.z });
      hudProbe(`<div class="note">设计公式与真机之间有制造公差和装调偏移，必须用标准件实测标定。</div>`);
      ctx.ready(s8.pts.length >= 3, '至少测量 3 个点');
      return u;
    };
    const measure = (z, ai) => {
      if (s8.pts.length >= BUDGET || s8.pts.some((q) => q.z === z)) return;
      const m = O.measurePeak(z, real(rec), 1000 + s8.pts.length * 13 + Math.round(z));
      s8.pts.push({ z, lambda: m.lambda, ai: !!ai });
      if (ai) s8.adopted++;
      s8.n = s8.pts.length;
      const u = G.meanHeightUncertainty(calibrationGP({ ...rec, s8 }), lim.min, lim.max);
      s8.meanUnc = u;
      ctx.save({ s8 });
      ctx.log('calib_point', { z, lambda: m.lambda, ai: !!ai, meanUnc: u });
      refresh();
    };
    el.querySelector('#z').oninput = (e) => { st.z = +e.target.value; el.querySelector('#zv').textContent = st.z + ' µm'; sc.setProbe({ ...real(rec), h: st.z }); };
    el.querySelector('#meas').onclick = () => measure(st.z, false);
    el.querySelector('#ai').onclick = () => { if (st.sug != null) { st.z = st.sug; el.querySelector('#z').value = st.z; measure(st.z, true); } };
    refresh();
    return;
  }

  if (id === 9) {
    const s9 = rec.s9 || {};
    const gp = drawCalibration(ctx, rec);
    // 不确定度最大的位置
    let zMax = lim.min, sMax = -1;
    for (let i = 0; i <= 100; i++) { const z = lim.min + ((lim.max - lim.min) * i) / 100; const sd = gp.predict(z).sd; if (sd > sMax) { sMax = sd; zMax = z; } }
    const edge = (zMax - lim.min) / (lim.max - lim.min) < 0.08 || (lim.max - zMax) / (lim.max - lim.min) < 0.08;
    const truth = edge ? 'ends' : 'between';
    const offset = O.nominalLambda(0, probeOf(rec)) - gp.predict(0).mean;
    sc.setProbe({ ...real(rec), h: 0 });
    hudProbe(`<div class="note">在 z=0 处，按设计公式换算会差 <b>${Math.abs(offset).toFixed(2)} nm</b> 的峰值波长——折合约 ${Math.abs(offset * (O.axialRange(probeOf(rec).glass, probeOf(rec).fdMm) / 300)).toFixed(1)} µm 的高度误差。标定就是把这条"真机曲线"找出来。</div>`);
    s9.fitted = true; ctx.save({ s9 });
    const el = ctx.controls(`<p>右下仪表画的是<b>残差</b>（实测减设计），这样才看得见真机偏离设计多少。灰色虚线 = 设计，青线 = 你的标定，蓝带 = ±2σ。</p>
      <div class="q"><div class="t">不确定度带在哪里最宽？</div><div class="seg" id="ans"><button data-v="ends">量程两端（外推区）</button><button data-v="between">测点之间的大空隙</button><button data-v="uniform">处处一样宽</button></div><div class="fb" id="fb"></div></div>`);
    el.querySelectorAll('#ans button').forEach((b) => (b.onclick = () => {
      el.querySelectorAll('#ans button').forEach((x) => x.classList.toggle('on', x === b));
      s9.answer = b.dataset.v; s9.answerOk = b.dataset.v === truth; ctx.save({ s9 });
      const fb = el.querySelector('#fb'); fb.className = 'fb ' + (s9.answerOk ? 'ok' : 'bad');
      fb.textContent = s9.answerOk ? '正确。没有数据的地方，模型只能靠先验，最不确定。' : `再看看蓝带：它在 z≈${zMax.toFixed(0)} µm 处最宽。`;
      ctx.ready(true);
    }));
    ctx.ready(!!s9.answer);
    return;
  }

  if (id === 10) {
    const s10 = rec.s10 || {};
    const gp = drawCalibration(ctx, rec);
    const z0 = Math.max(lim.min + 10, (rec.s7?.h ?? -20));
    const zLow = Math.min(z0, lim.max - CERT_STEP_UM - 10);
    const meas = { low: s10.low, high: s10.high };
    const el = ctx.controls(`<div class="row"><button class="btn" id="mLow">测量下表面</button><button class="btn" id="mHigh">测量上表面</button></div>
      <div class="kv" style="margin-top:10px"><span>下表面</span><b id="lo">—</b><span>上表面</span><b id="hi">—</b></div>
      <div class="ctl"><label>你计算的台阶高度（µm，保留 3 位小数）</label><input type="number" id="ans" step="0.001"></div><div class="fb" id="fb"></div>`);
    const show = () => {
      const f = (m) => (m ? `${m.z.toFixed(3)} ± ${m.sd.toFixed(3)} µm（峰值 ${m.lambda.toFixed(3)} nm）` : '—');
      el.querySelector('#lo').textContent = f(meas.low); el.querySelector('#hi').textContent = f(meas.high);
    };
    const doMeas = (which) => {
      const zTrue = which === 'low' ? zLow : zLow + CERT_STEP_UM;
      sc.setProbe({ ...real(rec), h: zLow, stepUm: CERT_STEP_UM, onHigh: which === 'high' });
      const m = O.measurePeak(zTrue, real(rec), which === 'low' ? 7001 : 7002, 8);
      const inv = G.invert(gp, m.lambda, lim.min, lim.max);
      meas[which] = { z: inv.z, sd: inv.sdZ, lambda: m.lambda };
      ctx.log('step_measure', { which, lambda: m.lambda, z: inv.z });
      show(); check();
    };
    const check = () => {
      const v = parseFloat(el.querySelector('#ans').value);
      if (!meas.low || !meas.high || !Number.isFinite(v)) { ctx.ready(false, '测量上下表面并填写台阶高度'); return; }
      const measured = meas.high.z - meas.low.z;
      const out = { low: meas.low, high: meas.high, answer: v, calcOk: Math.abs(v - measured) <= 0.0015, errUm: measured - CERT_STEP_UM };
      ctx.save({ s10: out });
      const fb = el.querySelector('#fb');
      fb.className = 'fb ' + (out.calcOk ? (Math.abs(out.errUm) <= 0.1 ? 'ok' : 'warn') : 'bad');
      fb.textContent = out.calcOk ? `证书值 ${CERT_STEP_UM.toFixed(3)} µm，示值误差 ${(out.errUm * 1000).toFixed(0)} nm${Math.abs(out.errUm) <= 0.1 ? '，合格。' : '，超出 0.1 µm——回第 8 步看看标定点够不够。'}` : '计算与两次读数不一致，请再算一遍（上表面 − 下表面）。';
      ctx.ready(true);
    };
    sc.setProbe({ ...real(rec), h: zLow, stepUm: CERT_STEP_UM });
    hudProbe('<div class="note">标准台阶片：上下两个表面各测一次，相减即台阶高度。零点偏移会相减抵消，斜率误差不会。</div>');
    el.querySelector('#mLow').onclick = () => doMeas('low');
    el.querySelector('#mHigh').onclick = () => doMeas('high');
    el.querySelector('#ans').oninput = check;
    if (s10.answer != null) el.querySelector('#ans').value = s10.answer;
    show(); check();
  }
}
