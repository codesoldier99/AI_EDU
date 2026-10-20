// 第三幕 · 签：漂移 → 诊断处置 → 盲测验收 → 上岗判定 → 签发报告（第 22–26 步）

import * as I from './core/inspect.js';
import { STEPS, scoreAll, chooseDrift, DRIFTS, REMEDIES, INDICATORS, DIMENSIONS } from './core/steps.js';
import { clopperPearsonLower } from './core/stats.js';
import { D, ensureScan, withPredictions, metricsAt, ensureTray } from './act2.js';
import { submitReport } from './api.js';

const hash = (s) => { let h = 2166136261; for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return Math.abs(h) % 90000 + 1000; };
const sleep = () => new Promise((r) => setTimeout(r, 0));

function driftTray(ctx, drift) {
  const d = D(ctx);
  if (d.driftWps) return d.driftWps;
  const base = hash(ctx.state.sid) * 1000 + 500;
  d.driftWps = Array.from({ length: 144 }, (_, i) => I.generateWorkpiece(base + i, { batch: drift.batch || 'normal' }));
  return d.driftWps;
}

// 机器当前状态（漂移 + 已做的处置）
function machineCondition(rec, drift) {
  const r = { ...(drift.render || {}) };
  const applied = rec.s23?.applied || [];
  if (applied.includes('rezero') && r.gain) r.gain = 1;          // 参考面再归零：按参考面亮度做增益校正
  if (applied.includes('clean')) { delete r.blur; delete r.haze; } // 清洁镜头
  return r;
}

async function runDrift(ctx, drift, onProgress) {
  const rec = ctx.rec();
  const wps = driftTray(ctx, drift);
  const cond = machineCondition(rec, drift);
  const scan = await ensureScan(ctx, { wps, drift: cond, key: 'drift', threshold: rec.s23?.threshold ?? rec.s16?.threshold, onProgress });
  const batch = withPredictions(ctx, scan, wps);
  return { m: metricsAt(batch, rec.s20?.tau ?? -1.6), scan, wps, cond };
}

function progressBar(el) { const p = document.createElement('div'); p.className = 'progress'; p.innerHTML = '<div></div>'; el.appendChild(p); return (f) => { p.firstChild.style.width = Math.round(f * 100) + '%'; }; }

export async function mount(id, ctx) {
  const rec = ctx.rec();
  const v = ctx.view('2d');
  ctx.inst(false);
  ensureTray(ctx);
  await ensureScan(ctx);
  const s22 = rec.s22 || {};
  if (!s22.drift) { s22.drift = chooseDrift(rec); ctx.save({ s22 }); }
  const drift = DRIFTS[s22.drift];
  const base = rec.s20 || { escape: 0, overkill: 0, review: 0, pseudo: 0, reviewRate: 0 };

  if (id === 22) {
    v.innerHTML = `<div class="board"><div class="card"><h4>产线告警：新一盘检测指标异常</h4><div id="pb"></div><div id="tb" class="muted">正在检测新一盘 144 件…</div></div></div>`;
    const { m } = await runDrift(ctx, drift, progressBar(v.querySelector('#pb')));
    const rel = (a, b) => (a - b) / Math.max(1, b);
    const deltas = { escape: rel(m.escape, base.escape), overkill: rel(m.overkill, base.overkill), pseudo: rel(m.pseudo, base.pseudo) };
    const worst = Object.entries(deltas).sort((a, b) => b[1] - a[1])[0][0];
    v.querySelector('#tb').outerHTML = `<table class="mx"><tr><th>指标</th><th>漂移前（第 20 步）</th><th>漂移后</th></tr>
      <tr><td>漏检</td><td>${base.escape}</td><td>${m.escape}</td></tr><tr><td>过杀</td><td>${base.overkill}</td><td>${m.overkill}</td></tr>
      <tr><td>模型判为伪缺陷的候选</td><td>${base.pseudo}</td><td>${m.pseudo}</td></tr><tr><td>交人复核</td><td>${base.review}</td><td>${m.review}</td></tr></table>`;
    s22.observed = true; s22.after = m; s22.worst = worst; ctx.save({ s22 });
    const el = ctx.controls(`<div class="q"><div class="t">哪个指标变坏得最明显？（先自己判断，系统随后才揭示原因）</div><div class="seg" id="ind">${Object.entries(INDICATORS).map(([k, n]) => `<button data-v="${k}">${n}</button>`).join('')}</div><div class="fb" id="fb"></div></div>`);
    el.querySelectorAll('#ind button').forEach((b) => (b.onclick = () => {
      if (s22.indicator) return; // 首答为准
      s22.indicator = b.dataset.v; s22.indicatorOk = b.dataset.v === worst; ctx.save({ s22 });
      el.querySelectorAll('#ind button').forEach((x) => x.classList.toggle('on', x === b));
      const fb = el.querySelector('#fb'); fb.className = 'fb ' + (s22.indicatorOk ? 'ok' : 'bad');
      fb.textContent = s22.indicatorOk ? '判断正确。下一步：找原因。' : `变化最大的是"${INDICATORS[worst]}"。下一步找原因。`;
      ctx.log('drift_indicator', { pick: b.dataset.v, worst });
      ctx.ready(true);
    }));
    if (s22.indicator) { el.querySelectorAll('#ind button').forEach((x) => x.classList.toggle('on', x.dataset.v === s22.indicator)); ctx.ready(true); }
    return;
  }

  if (id === 23) {
    const s23 = rec.s23 || { applied: [] };
    v.innerHTML = `<div class="board"><div class="card"><h4>机台自检</h4><div class="kv">
      <span>参考面亮度（出厂 = 100%）</span><b>${Math.round((s23.applied.includes('rezero') ? 1 : drift.refBrightness) * 100)}%</b>
      <span>图像清晰度（参考网格 MTF50）</span><b>${drift.render.blur && !s23.applied.includes('clean') ? '0.31 cy/px（出厂 0.48）' : '0.48 cy/px'}</b>
      <span>来料批次</span><b>${drift.batch ? 'B2610-新清洗线' : 'B2609'}</b></div></div><div class="card"><h4>处置后重新检测</h4><div id="pb"></div><div id="res" class="muted">尚未处置</div></div></div>`;
    const el = ctx.controls(`<div class="q"><div class="t">诊断：这次漂移的原因是？（首答计分）</div><div class="seg" id="cause"><button data-v="aging">光源老化</button><button data-v="lens">镜头污染</button><button data-v="batch">新批次来料</button></div><div class="fb" id="fb1"></div></div>
      <div class="ctl"><label>处置措施（可多次尝试）</label><div class="seg" id="rm">${Object.entries(REMEDIES).map(([k, n]) => `<button data-v="${k}">${n}</button>`).join('')}</div></div>
      <div class="ctl" id="thr" style="display:none"><label>分割阈值 <b id="tv"></b></label><input type="range" id="t" min="0.01" max="0.2" step="0.005" value="${rec.s16?.threshold ?? 0.05}"></div>
      <button class="btn" id="apply">执行处置并重新检测</button>`);
    let pick = null;
    el.querySelectorAll('#cause button').forEach((b) => (b.onclick = () => {
      if (s23.cause) return;
      s23.cause = b.dataset.v; s23.correctRemedy = b.dataset.v === s22.drift; ctx.save({ s23 });
      el.querySelectorAll('#cause button').forEach((x) => x.classList.toggle('on', x === b));
      const fb = el.querySelector('#fb1'); fb.className = 'fb ' + (s23.correctRemedy ? 'ok' : 'bad');
      fb.textContent = s23.correctRemedy ? `诊断正确：${drift.name}——${drift.desc}。` : `实际原因是"${drift.name}"：${drift.desc}。请对症处置。`;
      ctx.log('drift_cause', { pick: b.dataset.v, truth: s22.drift });
    }));
    if (s23.cause) el.querySelectorAll('#cause button').forEach((x) => x.classList.toggle('on', x.dataset.v === s23.cause));
    el.querySelectorAll('#rm button').forEach((b) => (b.onclick = () => { pick = b.dataset.v; el.querySelectorAll('#rm button').forEach((x) => x.classList.toggle('on', x === b)); el.querySelector('#thr').style.display = pick === 'threshold' ? 'block' : 'none'; }));
    el.querySelector('#t').oninput = (e) => { el.querySelector('#tv').textContent = (+e.target.value).toFixed(3); };
    el.querySelector('#apply').onclick = async () => {
      if (!s23.cause) { ctx.toast('请先作出诊断'); return; }
      if (!pick) { ctx.toast('请选择处置措施'); return; }
      el.querySelector('#apply').disabled = true;
      if (pick === 'threshold') s23.threshold = +el.querySelector('#t').value;
      if (!s23.applied.includes(pick)) s23.applied.push(pick);
      ctx.save({ s23 });
      if (pick === 'retrain') {
        // 复核员确认过的新批次样本（人工复核队列的产出）回流为训练数据
        const pre = await runDrift(ctx, drift);
        const extra = [];
        pre.scan.blobs.forEach((bl, pi) => bl.forEach((b) => { if (extra.length < 40 && (pi * 7 + extra.length) % 3 === 0) extra.push({ x: I.features(b), y: I.blobTruth(pre.wps[pi], b).real ? 1 : 0 }); }));
        D(ctx).extraTrain = extra;
      }
      const { m } = await runDrift(ctx, drift, progressBar(v.querySelector('#pb')));
      s23.after = m;
      // 恢复 = 指标回到漂移前水平，且根因确已处置（重训救不回变弱的信号）
      s23.recovered = m.escape <= base.escape + 1 && m.overkill <= base.overkill * 1.5 + 2 && s23.applied.includes(drift.remedy);
      ctx.save({ s23 });
      ctx.log('remedy', { pick, escape: m.escape, overkill: m.overkill, recovered: s23.recovered });
      v.querySelector('#res').outerHTML = `<table class="mx" id="res"><tr><th></th><th>漂移前</th><th>漂移后</th><th>处置后</th></tr>
        <tr><td>漏检</td><td>${base.escape}</td><td>${s22.after?.escape ?? '—'}</td><td>${m.escape}</td></tr>
        <tr><td>过杀</td><td>${base.overkill}</td><td>${s22.after?.overkill ?? '—'}</td><td>${m.overkill}</td></tr>
        <tr><td>交人复核</td><td>${base.review}</td><td>${s22.after?.review ?? '—'}</td><td>${m.review}</td></tr></table>
        <p class="fb ${s23.recovered ? 'ok' : 'warn'}">${s23.recovered ? '指标已恢复到漂移前水平。' : '指标尚未恢复，换一种处置或组合处置。'}</p>`;
      el.querySelector('#apply').disabled = false;
      ctx.ready(true);
    };
    ctx.ready(!!s23.after);
    return;
  }

  if (id === 24) {
    const s24 = rec.s24 || {};
    v.innerHTML = `<div class="board"><div class="card"><h4>盲测集：NG 299 件 + OK 120 件（金标准判定，参照结题指标 1-9）</h4><div id="pb"></div><div id="res" class="muted">点击右侧"开始盲测"。</div></div></div>`;
    const el = ctx.controls(`<button class="btn" id="go">开始盲测</button>
      <div class="q"><div class="t">验收看的是？</div><div class="seg" id="ans"><button data-v="ratio">样本比例本身</button><button data-v="lower">Clopper–Pearson 置信下限</button></div><div class="fb" id="fb"></div></div>`);
    const show = (r) => {
      v.querySelector('#res').outerHTML = `<div id="res"><table class="mx"><tr><th></th><th>检出 / 正确</th><th>比例</th><th>单侧 95% 下限</th><th>要求</th></tr>
        <tr><td>敏感性（NG 检出）</td><td>${r.ngHit} / 299</td><td>${(r.sens * 100).toFixed(2)}%</td><td><b>${(r.sensLower * 100).toFixed(2)}%</b></td><td>≥ 99%</td></tr>
        <tr><td>特异性（OK 放行）</td><td>${r.okHit} / 120</td><td>${(r.spec * 100).toFixed(2)}%</td><td><b>${(r.specLower * 100).toFixed(2)}%</b></td><td>≥ 90%</td></tr>
        <tr><td>盲测集复核件数</td><td>${r.review} / 419</td><td>${(r.reviewRate * 100).toFixed(1)}%</td><td>—</td><td>（效率按生产批次计）</td></tr></table>
        <p class="muted">复核件按"复核员依金标准判对"计入（实际产线由第 21 步的人负责）。机台状态：${Object.keys(r.cond).length ? '仍有未处置的漂移' : '正常'}。</p></div>`;
    };
    el.querySelector('#go').onclick = async () => {
      el.querySelector('#go').disabled = true;
      const set = progressBar(v.querySelector('#pb'));
      const baseSeed = 7_000_000 + hash(ctx.state.sid) * 10;
      const ng = [], ok = [];
      for (let s = baseSeed; ng.length < 299 || ok.length < 120; s++) {
        const w = I.generateWorkpiece(s, { defectRate: 3 });
        if (!w.truth.ok && ng.length < 299) ng.push(w); else if (w.truth.ok && ok.length < 120) ok.push(w);
      }
      const wps = [...ng, ...ok];
      const cond = machineCondition(rec, drift);
      const scan = await ensureScan(ctx, { wps, drift: cond, key: 'blind', threshold: rec.s23?.threshold ?? rec.s16?.threshold, onProgress: set });
      const batch = withPredictions(ctx, scan, wps);
      const tau = rec.s20?.tau ?? -1.6;
      let ngHit = 0, okHit = 0, review = 0;
      batch.forEach((w) => {
        const d = I.decideWorkpiece(w.blobs, tau);
        if (d.abstain) { review++; if (!w.truth.ok) ngHit++; else okHit++; return; }
        if (!w.truth.ok && !d.ok) ngHit++;
        if (w.truth.ok && d.ok) okHit++;
      });
      const r = { ngHit, okHit, review, reviewRate: review / 419, sens: ngHit / 299, spec: okHit / 120, sensLower: clopperPearsonLower(ngHit, 299), specLower: clopperPearsonLower(okHit, 120), cond, done: true, answer: s24.answer };
      Object.assign(s24, r); ctx.save({ s24 });
      ctx.log('blind_test', { ngHit, okHit, review, sensLower: r.sensLower, specLower: r.specLower });
      show(r);
      el.querySelector('#go').disabled = false;
      ctx.ready(!!s24.answer);
    };
    el.querySelectorAll('#ans button').forEach((b) => (b.onclick = () => {
      s24.answer = b.dataset.v; ctx.save({ s24 });
      el.querySelectorAll('#ans button').forEach((x) => x.classList.toggle('on', x === b));
      const fb = el.querySelector('#fb'); fb.className = 'fb ' + (b.dataset.v === 'lower' ? 'ok' : 'bad');
      fb.textContent = b.dataset.v === 'lower' ? '对。299 件全部检出时下限恰为 0.05^(1/299) ≈ 99.00%——漏一件就不达标，这正是 NG 要备 299 件的原因。' : '比例会随抽样波动；验收看"有 95% 把握不低于"的下限。';
      ctx.ready(!!s24.done);
    }));
    if (s24.done) show(s24);
    if (s24.answer) el.querySelectorAll('#ans button').forEach((x) => x.classList.toggle('on', x.dataset.v === s24.answer));
    ctx.ready(!!(s24.done && s24.answer));
    return;
  }

  if (id === 25) {
    const s24 = rec.s24 || {};
    const s25 = rec.s25 || {};
    // 效率看生产批次（处置后的那一盘）；盲测集 NG 占七成，复核率天然偏高，不代表产线效率
    const prodReview = rec.s23?.after?.reviewRate ?? rec.s20?.reviewRate ?? 1;
    const pass = s24.sensLower >= 0.99 && s24.specLower >= 0.9 && prodReview <= 0.3;
    v.innerHTML = `<div class="board"><div class="card"><h4>上岗指标对照</h4><table class="mx">
      <tr><th>指标</th><th>你的方案</th><th>要求</th></tr>
      <tr><td>敏感性下限</td><td>${((s24.sensLower || 0) * 100).toFixed(2)}%</td><td>≥ 99%</td></tr>
      <tr><td>特异性下限</td><td>${((s24.specLower || 0) * 100).toFixed(2)}%</td><td>≥ 90%</td></tr>
      <tr><td>人工复核率（生产批次）</td><td>${(prodReview * 100).toFixed(1)}%</td><td>≤ 30%（效率 ≥5 倍人工）</td></tr></table>
      <p class="muted">盲测集 NG 占 71%，其复核率（${((s24.reviewRate || 0) * 100).toFixed(1)}%）不代表产线效率，效率按处置后的生产批次计。</p></div></div>`;
    const el = ctx.controls(`<div class="q"><div class="t">你的判定</div><div class="seg" id="vd"><button data-v="pass">通过，可以上岗</button><button data-v="fail">不通过</button></div></div>
      <div class="ctl"><label>依据（不达标请写明差在哪、下一步怎么改）</label><textarea id="rs">${s25.reason || ''}</textarea></div><div class="fb" id="fb"></div>`);
    const upd = () => {
      s25.reason = el.querySelector('#rs').value.trim();
      s25.verdictCorrect = s25.verdict ? (s25.verdict === 'pass') === pass : false;
      ctx.save({ s25 });
      el.querySelectorAll('#vd button').forEach((x) => x.classList.toggle('on', x.dataset.v === s25.verdict));
      ctx.ready(!!s25.verdict && s25.reason.length >= 6, '作出判定并写依据');
    };
    el.querySelectorAll('#vd button').forEach((b) => (b.onclick = () => { s25.verdict = b.dataset.v; upd(); }));
    el.querySelector('#rs').oninput = upd;
    ctx.onNext(() => ctx.log('verdict', { verdict: s25.verdict, correct: s25.verdictCorrect }));
    upd();
    return;
  }

  if (id === 26) {
    const s26 = rec.s26 || {};
    const el = ctx.controls(`<button class="btn" id="gen">生成报告</button>
      <div class="ctl"><label>反思（≥30 字：如果重来，你会改哪一步？）</label><textarea id="rf">${s26.reflection || ''}</textarea></div>
      <div class="row"><button class="btn" id="dl">下载报告</button><button class="btn primary" id="sub">提交并回传</button></div><div class="fb" id="fb"></div>`);
    const build = () => {
      const sc = scoreAll(rec);
      const hints = ctx.state.hints || {};
      const usedHints = Object.values(hints).reduce((a, b) => a + b, 0);
      const s = (k) => rec[k] || {};
      const html = `<div class="report" id="rpt"><h1>实验报告 · 面向人工智能产业链的精密光学元件表面瑕疵智能检测与三维形貌测量</h1>
        <div>学生：${ctx.state.user?.name || '访客'}　会话：${ctx.state.sid}　生成时间：${new Date().toLocaleString('zh-CN')}</div>
        <h2>一、成绩与能力画像</h2><div style="display:flex;gap:24px;align-items:center;flex-wrap:wrap"><div style="font-size:36px;font-weight:700">${sc.total}<span style="font-size:16px"> / 100</span></div><canvas id="radar" width="260" height="220"></canvas>
        <table style="width:auto">${Object.values(sc.dims).map((d) => `<tr><td>${d.name}</td><td>${d.got} / ${d.max}</td></tr>`).join('')}</table></div>
        <h2>二、关键数据</h2><table>
        <tr><td>标定</td><td>${s('s8').n || 0} 个测点（其中采纳 AI 推荐 ${s('s8').adopted || 0} 个），平均高度不确定度 ${(s('s8').meanUnc ?? NaN).toFixed(3)} µm</td></tr>
        <tr><td>台阶反测</td><td>示值误差 ${s('s10').errUm != null ? (s('s10').errUm * 1000).toFixed(0) + ' nm' : '—'}</td></tr>
        <tr><td>分割阈值 / 候选</td><td>${s('s16').threshold ?? '—'} / ${s('s16').candidates ?? '—'} 个</td></tr>
        <tr><td>甄别模型</td><td>${s('s17').n || 0} 个标注（与金标准一致率 ${((s('s17').acc || 0) * 100).toFixed(0)}%），学习率 ${s('s18').lr ?? '—'}，正则 ${s('s18').l2 ?? '—'}，验证准确率 ${((s('s18').valAcc || 0) * 100).toFixed(1)}%</td></tr>
        <tr><td>弃权工作点</td><td>τ=${s('s20').tau ?? '—'}，复核率 ${((s('s20').reviewRate || 0) * 100).toFixed(1)}%，漏检 ${s('s20').escape ?? '—'}，过杀 ${s('s20').overkill ?? '—'}，总代价 ${s('s20').cost ?? '—'}（最低 ${s('s20').minCost ?? '—'}）</td></tr>
        <tr><td>人工复核</td><td>${s('s21').n || 0} 件，与金标准一致 ${s('s21').correct || 0} 件，复核员：${s('s21').signer || '—'}</td></tr>
        <tr><td>工况漂移</td><td>${DRIFTS[s('s22').drift]?.name || '—'}；诊断 ${s('s23').correctRemedy ? '正确' : '有误'}；处置：${(s('s23').applied || []).map((k) => REMEDIES[k]).join('、') || '—'}；${s('s23').recovered ? '已恢复' : '未恢复'}</td></tr>
        <tr><td>盲测验收</td><td>敏感性 ${s('s24').ngHit ?? '—'}/299（下限 ${((s('s24').sensLower || 0) * 100).toFixed(2)}%），特异性 ${s('s24').okHit ?? '—'}/120（下限 ${((s('s24').specLower || 0) * 100).toFixed(2)}%），复核率 ${((s('s24').reviewRate || 0) * 100).toFixed(1)}%</td></tr>
        <tr><td>上岗判定</td><td>${s('s25').verdict === 'pass' ? '通过' : s('s25').verdict === 'fail' ? '不通过' : '—'}（${s('s25').verdictCorrect ? '与指标一致' : '与指标不一致'}）；依据：${(s('s25').reason || '').replace(/</g, '&lt;')}</td></tr></table>
        <h2>三、逐步得分</h2><table><tr><th>步</th><th>内容</th><th>得分</th></tr>${sc.per.map((p) => `<tr><td>${p.id}</td><td>${p.title}</td><td>${p.score} / ${p.points}</td></tr>`).join('')}</table>
        <h2>四、过程诊断（不计分）</h2><p>共使用提示 ${usedHints} 次。提示依赖度只用于诊断学习过程，不影响成绩、不参与排名。</p>
        <h2>五、反思</h2><p>${(el.querySelector('#rf').value || '').replace(/</g, '&lt;') || '（未填写）'}</p>
        <p style="color:#64748b;font-size:12px;margin-top:16px">所有数值、判级与成绩均由确定性程序计算，可依事件流复算。AI 带教只提供追问与提示。</p></div>`;
      v.innerHTML = html;
      drawRadar(v.querySelector('#radar'), sc.dims);
      s26.generated = true; s26.reflection = el.querySelector('#rf').value.trim(); ctx.save({ s26 });
      return html;
    };
    el.querySelector('#gen').onclick = () => { build(); ctx.log('report_generated', {}); ctx.ready(true); };
    el.querySelector('#rf').oninput = () => { s26.reflection = el.querySelector('#rf').value.trim(); ctx.save({ s26 }); };
    el.querySelector('#dl').onclick = () => {
      const html = build();
      const blob = new Blob([`<!doctype html><meta charset="utf-8"><title>实验报告</title><style>body{font-family:system-ui;padding:24px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccc;padding:4px 6px}</style>${html}`], { type: 'text/html' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `实验报告-${ctx.state.sid}.html`; a.click();
    };
    el.querySelector('#sub').onclick = async () => {
      const html = build();
      const sc = scoreAll(rec);
      const fb = el.querySelector('#fb');
      try {
        const r = await submitReport({ sid: ctx.state.sid, score: sc.total, per: sc.per, dims: sc.dims, rec, hints: ctx.state.hints, meta: STEPS.map((x) => ({ id: x.id, minutes: x.minutes })), startedAt: ctx.state.startedAt, endedAt: Date.now(), html });
        s26.submitted = true; ctx.save({ s26 });
        fb.className = 'fb ok'; fb.textContent = r.ilab ? `已提交，并回传实验空间（${r.ilab}）。` : '已提交并存档。';
        ctx.log('report_submitted', { score: sc.total });
      } catch (e) {
        fb.className = 'fb bad'; fb.textContent = '提交失败（网络或服务器不可用）。报告已生成，可先下载保存，稍后重试。';
      }
      ctx.ready(true);
    };
    if (s26.generated) build();
    ctx.ready(!!s26.generated);
  }
}

function drawRadar(c, dims) {
  const g = c.getContext('2d');
  const ks = Object.keys(DIMENSIONS);
  const cx = 130, cy = 112, R = 80;
  g.clearRect(0, 0, c.width, c.height);
  g.strokeStyle = '#cbd5e1'; g.fillStyle = '#334155'; g.font = '12px system-ui';
  for (let k = 1; k <= 4; k++) { g.beginPath(); ks.forEach((_, i) => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / ks.length; const x = cx + Math.cos(a) * R * k / 4, y = cy + Math.sin(a) * R * k / 4; i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.closePath(); g.stroke(); }
  ks.forEach((key, i) => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / ks.length; g.textAlign = 'center'; g.fillText(DIMENSIONS[key], cx + Math.cos(a) * (R + 20), cy + Math.sin(a) * (R + 14) + 4); });
  g.beginPath();
  ks.forEach((key, i) => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / ks.length; const r = R * (dims[key]?.ratio || 0); const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r; i ? g.lineTo(x, y) : g.moveTo(x, y); });
  g.closePath(); g.fillStyle = 'rgba(13,148,136,.35)'; g.fill(); g.strokeStyle = '#0d9488'; g.lineWidth = 2; g.stroke();
}

export { STEPS };
