// 实验外壳：步骤导航、评分、事件留痕、AI 问答。各幕的具体交互在 act1/act2/act3.js。

import { STEPS, ACTS, scoreAll } from './core/steps.js';
import * as api from './api.js';
import * as act1 from './act1.js';
import * as act2 from './act2.js';
import * as act3 from './act3.js';
import { mountChat } from './ai-chat.js';
import { sfx, wireGlobalSfx, muteButton } from './sfx.js';

const $ = (id) => document.getElementById(id);
const ACT_MODULES = [act1, act2, act3];
// 这些步骤与相机、镜头、光源选型直接相关，任务说明里给出成像选型台入口
const IMAGING_STEPS = new Set([5, 6, 12, 13, 14, 15, 16, 22, 23]);
const STORE_KEY = 'optics-vlab:v1';

const state = {
  sid: null, user: null, cur: 1, done: new Set(), rec: {}, hints: {}, startedAt: Date.now(),
  data: {}, // 各幕运行期数据（可由 rec 确定性重算，不持久化）
};

// ---------- 持久化（每位浏览者本地的断点续做，丢了也能从头做） ----------
function persist() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify({ sid: state.sid, cur: state.cur, done: [...state.done], rec: state.rec, hints: state.hints, startedAt: state.startedAt })); } catch { /* 隐私模式 */ }
}
function restore(sid) {
  try {
    const s = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
    if (s && s.sid === sid) { state.cur = s.cur; state.done = new Set(s.done); state.rec = s.rec || {}; state.hints = s.hints || {}; state.startedAt = s.startedAt || Date.now(); }
  } catch { /* 忽略 */ }
}

// ---------- 渲染：导航 ----------
function renderNav() {
  const nav = $('steps');
  nav.innerHTML = '';
  ACTS.forEach((a, ai) => {
    const h = document.createElement('h4'); h.textContent = a.name; nav.appendChild(h);
    for (const s of STEPS.filter((x) => x.act === ai)) {
      const d = document.createElement('div');
      // 任何一步都可以直接进入：学生从哪里开始、跳着做都行；成绩只按每步实际完成的操作计算
      d.className = 'step-item' + (s.id === state.cur ? ' cur' : '') + (state.done.has(s.id) ? ' done' : '');
      d.innerHTML = `<span class="n">${state.done.has(s.id) ? '✓' : s.id}</span><span class="t">${s.title}</span>`;
      d.onclick = () => go(s.id);
      nav.appendChild(d);
    }
  });
  // 第四幕 · 用：应用案例（拓展，不计入 26 步成绩）
  const cn = document.createElement('div');
  cn.className = 'case-nav';
  cn.innerHTML = `<h4>第四幕 · 用（应用案例）</h4>
    <a href="cases.html#dc" data-sfx="whoosh">▣ AI 算力中心 · 光模块</a>
    <a href="cases.html#car" data-sfx="whoosh">◈ 自动驾驶 · 激光雷达</a>
    <a href="cases.html#sat" data-sfx="whoosh">✦ 空间光通信 · 星间链路</a>
    <p class="muted" style="margin:6px 6px 0">拓展实验，不计入 26 步成绩</p>`;
  nav.appendChild(cn);
  const acts = $('acts');
  acts.innerHTML = ACTS.map((a, ai) => {
    const ids = STEPS.filter((x) => x.act === ai).map((x) => x.id);
    const cur = STEPS.find((x) => x.id === state.cur).act === ai;
    const done = ids.every((i) => state.done.has(i));
    return `<span class="act-chip ${cur ? 'on' : ''} ${done ? 'done' : ''}">${a.name}</span>`;
  }).join('');
  updateScore();
}

function updateScore() {
  const sc = scoreAll(state.rec);
  $('score').textContent = `${sc.total} / 100`;
  const s = STEPS.find((x) => x.id === state.cur);
  const got = sc.per.find((p) => p.id === s.id);
  $('stepScore').textContent = `本步 ${got.score} / ${s.points} 分 · 建议 ${s.minutes} 分钟`;
}

// ---------- 交给各幕的上下文 ----------
let onNext = null, onLeave = null;
// 本步是否已完成（各幕通过 ctx.ready 报告）。不再拦着学生往下走，只如实提示还差什么
let stepOk = false;
let enteredAt = 0;
function showStatus(ok, msg) {
  if (ok && !stepOk && performance.now() - enteredAt > 600) sfx.ok(); // 刚进入步骤时恢复的“已完成”不出声
  stepOk = ok;
  const el = $('stepStatus');
  el.className = 'step-status ' + (ok ? 'ok' : 'todo');
  el.textContent = ok ? '✓ 本步操作已完成' : `本步还没做完${msg ? '：' + msg : ''}。可以先往后做，回头再补，未完成的部分不计分。`;
}
const ctx = {
  state,
  $,
  rec: () => state.rec,
  save(patch) { Object.assign(state.rec, patch); persist(); updateScore(); },
  log(type, payload = {}) { api.logEvent(state.sid, type, { step: state.cur, ...payload }); },
  ready(ok, msg = '') { showStatus(!!ok, msg); },
  onNext(fn) { onNext = fn; },
  onLeave(fn) { onLeave = fn; },
  controls(html) { $('controls').innerHTML = html; return $('controls'); },
  hud(html) { $('hud').innerHTML = html || ''; },
  view(mode) {
    $('view3d').style.display = mode === '3d' ? 'block' : 'none';
    $('view2d').style.display = mode === '2d' ? 'block' : 'none';
    if (mode !== '3d') $('hud').innerHTML = '';
    return mode === '2d' ? $('view2d') : $('view3d');
  },
  inst(show) { $('inst').style.display = show ? 'block' : 'none'; const c = $('instCanvas'); fitCanvas(c); return c; },
  toast,
  goNext: () => next(),
};

export function fitCanvas(c) {
  const r = c.getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  if (r.width && (c.width !== Math.round(r.width * dpr) || c.height !== Math.round(r.height * dpr))) {
    c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr);
  }
  return c;
}

function toast(msg, ms = 2600) {
  const t = document.createElement('div');
  t.className = 'toast'; t.textContent = msg; document.body.appendChild(t);
  setTimeout(() => { t.style.opacity = '0'; setTimeout(() => t.remove(), 400); }, ms);
}

// ---------- 步骤切换 ----------
async function go(id) {
  if (onLeave) { try { onLeave(); } catch { /* 忽略 */ } }
  onNext = null; onLeave = null;
  state.cur = id; persist();
  const s = STEPS.find((x) => x.id === id);
  $('task').innerHTML = `<div class="crumb">${ACTS[s.act].name} · ${ACTS[s.act].sub}</div><h3>第 ${s.id} 步　${s.title}</h3><p>${s.task}</p>${IMAGING_STEPS.has(s.id) ? '<p class="lab-link"><a href="imaging.html" target="_blank" rel="noopener">🔬 打开成像选型台：换相机、镜头（NA、倍率、焦距）、光源，直观对比成像效果 ↗</a></p>' : ''}`;
  $('controls').innerHTML = '<p class="muted">加载中…</p>';
  stepOk = false; enteredAt = performance.now(); showStatus(false, '');
  renderNav();
  $('btnPrev').disabled = id <= 1;
  $('btnNext').textContent = id >= 26 ? '完成实验' : '下一步 →';
  chat?.onContextChange();
  try {
    await ACT_MODULES[s.act].mount(id, ctx);
  } catch (e) {
    console.error(e);
    $('controls').innerHTML = `<p class="fb bad">本步加载出错：${e.message}。请刷新页面重试。</p>`;
  }
  ctx.log('step_enter', { id });
}

async function next() {
  const id = state.cur;
  const btn = $('btnNext');
  btn.disabled = true;
  if (stepOk) {
    try { if (onNext) await onNext(); } catch (e) { toast(e.message || String(e)); }
    state.done.add(id);
    const sc = scoreAll(state.rec);
    ctx.log('step_done', { id, score: sc.per.find((p) => p.id === id).score, rec: state.rec[`s${id}`] || null });
  } else {
    ctx.log('step_skip', { id });
  }
  btn.disabled = false;
  persist();
  if (id < 26) go(id + 1);
  else {
    renderNav();
    const left = STEPS.filter((x) => !state.done.has(x.id)).map((x) => x.id);
    toast(left.length ? `已到最后一步。还有 ${left.length} 步未完成（${left.slice(0, 8).join('、')}${left.length > 8 ? '…' : ''}），可从左侧直接进入补做。` : '全部步骤完成。感谢参与！', 5000);
  }
}

// ---------- AI 问答 ----------
let chat = null;
function stepContext() {
  const s = STEPS.find((x) => x.id === state.cur);
  const r = state.rec[`s${s.id}`];
  return { page: 'main', step: s.id, title: s.title, task: s.task, extra: r ? JSON.stringify(r).slice(0, 600) : '' };
}

$('btnPrev').onclick = () => { if (state.cur > 1) go(state.cur - 1); };
$('btnNext').onclick = () => next();

// ---------- 带宽自检：读取 3D 引擎文件的前 256 KB 估算下行带宽（不缓存，读够即停） ----------
async function bandwidthCheck() {
  const LIMIT = 256 * 1024;
  try {
    const t0 = performance.now();
    const r = await fetch(`./vendor/three.module.min.js?bw=${Date.now()}`, { cache: 'no-store' });
    const reader = r.body.getReader();
    let got = 0;
    while (got < LIMIT) { const { done, value } = await reader.read(); if (done) break; got += value.length; }
    reader.cancel().catch(() => {});
    const sec = (performance.now() - t0) / 1000;
    const mbps = (got * 8) / 1e6 / Math.max(sec, 0.001);
    const verdict = mbps >= 2 ? '良好' : mbps >= 1 ? '可用，加载会稍慢' : '偏慢，建议更换网络（至少 1 Mbps）';
    return { mbps, text: `网络约 ${mbps >= 100 ? '100+' : mbps.toFixed(1)} Mbps：${verdict}` };
  } catch { return null; }
}

// ---------- 左右面板收缩：突出中间实验区 ----------
const LAYOUT_KEY = 'optics-vlab:layout';
function setupLayout() {
  const work = $('work');
  const wide = () => innerWidth > 1100;
  let st = { l: false, r: false };
  try { st = { ...st, ...JSON.parse(localStorage.getItem(LAYOUT_KEY) || '{}') }; } catch { /* 忽略 */ }
  const apply = () => {
    work.classList.toggle('hide-l', wide() && st.l);
    work.classList.toggle('hide-r', wide() && st.r);
    $('tglL').textContent = st.l ? '›' : '‹';
    $('tglR').textContent = st.r ? '‹' : '›';
    $('tglF').classList.toggle('on', st.l && st.r);
    try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(st)); } catch { /* 忽略 */ }
  };
  const flip = (k) => { st[k] = !st[k]; sfx.toggle(!st[k]); apply(); };
  $('tglL').onclick = () => flip('l');
  $('tglR').onclick = () => flip('r');
  $('tglF').onclick = () => { const both = !(st.l && st.r); st.l = both; st.r = both; sfx.whoosh(); apply(); };
  addEventListener('keydown', (e) => {
    if (e.target.closest('input, textarea, select, [contenteditable]') || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === '[') flip('l');
    else if (e.key === ']') flip('r');
    else if (e.key === 'f' || e.key === 'F') $('tglF').click();
  });
  addEventListener('resize', apply);
  apply();
}

// ---------- 启动 ----------
async function boot() {
  wireGlobalSfx();
  $('muteSlot').appendChild(muteButton());
  setupLayout();
  const ov = document.createElement('div');
  ov.className = 'overlay';
  ov.innerHTML = `<div class="box"><h2>面向人工智能产业链的精密光学元件表面瑕疵智能检测与三维形貌测量</h2>
    <p>你将在福特科楔角片产线的虚拟环境中，完成 <b>测 → 判 → 签</b> 三幕、26 步实验，并在第四幕看到它的产业应用：</p>
    <ol class="muted" style="font-size:13px;line-height:1.8">
      <li><b>测</b>：从棱镜色散到色散共聚焦，"颜色即高度"，与 AI 一起用最少的测量完成标定；</li>
      <li><b>判</b>：亲手训练 AI 区分真缺陷与灰尘，再规定它"判不了就交给人"；</li>
      <li><b>签</b>：应对产线漂移，按第三方口径盲测验收，为结论签名；</li>
      <li><b>用</b>（拓展）：把同一片元件放进算力中心、自动驾驶、星间激光通信三个场景。</li>
    </ol>
    <p class="muted">左右两侧面板可以收起（快捷键 [ 和 ]，F 为专注模式），把舞台留给实验。可以从任意一步开始，左侧步骤栏随时跳转；右下角 AI 问答随时讲解原理、画示意图与动画、推荐学习资源。顶栏“成像选型台”可自由组合相机、镜头、光源并对比成像效果。</p>
    <p class="muted">所有数值、判级与成绩由确定性程序计算，AI 只负责讲解。建议使用 Chrome / Edge 桌面浏览器。</p>
    <div class="row" style="margin-top:12px"><span class="muted" id="bootMsg">正在连接…</span><button class="btn primary" id="bootGo" data-sfx="whoosh" disabled style="margin-left:auto">进入实验</button></div></div>`;
  document.body.appendChild(ov);
  let sess = await api.startSession();
  while (sess.queued) {
    $('bootMsg').textContent = `当前在线人数已满，您前面还有 ${sess.position ?? '若干'} 人，系统将自动为您排队…`;
    await new Promise((r) => setTimeout(r, 5000));
    sess = await api.startSession();
  }
  state.sid = sess.sid; state.user = sess.user;
  $('who').textContent = sess.user?.name || '访客';
  $('bootMsg').textContent = sess.offline ? '离线模式（成绩保存在本机）' : '已连接';
  bandwidthCheck().then((bw) => {
    if (!bw) return;
    $('bootMsg').textContent += ' · ' + bw.text;
    api.logEvent(state.sid, 'bandwidth', { mbps: +bw.mbps.toFixed(2) });
  });
  restore(state.sid);
  chat = mountChat($('tutor'), { getSid: () => state.sid, getContext: stepContext, log: (t, p) => ctx.log(t, p) });
  $('bootGo').disabled = false;
  $('bootGo').onclick = () => { ov.remove(); const q = +new URLSearchParams(location.search).get('step'); go(q >= 1 && q <= 26 ? q : state.cur); };
  window.__vlab = { go, state };
}

window.addEventListener('error', (e) => { try { api.logEvent(state.sid, 'client_error', { msg: String(e.message).slice(0, 300) }); } catch { /* 忽略 */ } });
boot();
