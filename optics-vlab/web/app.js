// 实验外壳：步骤导航、评分、事件留痕、AI 带教。各幕的具体交互在 act1/act2/act3.js。

import { STEPS, ACTS, scoreAll } from './core/steps.js';
import * as api from './api.js';
import * as act1 from './act1.js';
import * as act2 from './act2.js';
import * as act3 from './act3.js';

const $ = (id) => document.getElementById(id);
const ACT_MODULES = [act1, act2, act3];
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
      const unlocked = s.id <= maxUnlocked();
      d.className = 'step-item' + (s.id === state.cur ? ' cur' : '') + (state.done.has(s.id) ? ' done' : '') + (unlocked ? '' : ' locked');
      d.innerHTML = `<span class="n">${state.done.has(s.id) ? '✓' : s.id}</span><span class="t">${s.title}</span>`;
      if (unlocked) d.onclick = () => go(s.id);
      nav.appendChild(d);
    }
  });
  const acts = $('acts');
  acts.innerHTML = ACTS.map((a, ai) => {
    const ids = STEPS.filter((x) => x.act === ai).map((x) => x.id);
    const cur = STEPS.find((x) => x.id === state.cur).act === ai;
    const done = ids.every((i) => state.done.has(i));
    return `<span class="act-chip ${cur ? 'on' : ''} ${done ? 'done' : ''}">${a.name}</span>`;
  }).join('');
  updateScore();
}
// ?demo=1：教师演示模式，全部步骤可直接跳转（成绩仍只按操作记录计算）
const DEMO = new URLSearchParams(location.search).get('demo') === '1';
const maxUnlocked = () => { if (DEMO) return 26; let m = 1; while (state.done.has(m) && m < 26) m++; return m; };

function updateScore() {
  const sc = scoreAll(state.rec);
  $('score').textContent = `${sc.total} / 100`;
  const s = STEPS.find((x) => x.id === state.cur);
  const got = sc.per.find((p) => p.id === s.id);
  $('stepScore').textContent = `本步 ${got.score} / ${s.points} 分 · 建议 ${s.minutes} 分钟`;
}

// ---------- 交给各幕的上下文 ----------
let onNext = null, onLeave = null;
const ctx = {
  state,
  $,
  rec: () => state.rec,
  save(patch) { Object.assign(state.rec, patch); persist(); updateScore(); },
  log(type, payload = {}) { api.logEvent(state.sid, type, { step: state.cur, ...payload }); },
  ready(ok, msg = '') { const b = $('btnNext'); b.disabled = !ok; b.title = msg; },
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
  $('task').innerHTML = `<div class="crumb">${ACTS[s.act].name} · ${ACTS[s.act].sub}</div><h3>第 ${s.id} 步　${s.title}</h3><p>${s.task}</p>`;
  $('controls').innerHTML = '<p class="muted">加载中…</p>';
  ctx.ready(false);
  renderNav();
  renderTutor();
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
  try { if (onNext) await onNext(); } catch (e) { toast(e.message || String(e)); btn.disabled = false; return; }
  state.done.add(id);
  const sc = scoreAll(state.rec);
  ctx.log('step_done', { id, score: sc.per.find((p) => p.id === id).score, rec: state.rec[`s${id}`] || null });
  persist();
  if (id < 26) go(id + 1); else { renderNav(); toast('全部步骤完成。感谢参与！'); }
}

// ---------- AI 带教 ----------
function renderTutor() {
  const s = STEPS.find((x) => x.id === state.cur);
  const lv = state.hints[s.id] || 0;
  const log = $('tutorLog');
  log.innerHTML = '';
  for (let i = 0; i < lv; i++) addMsg(s.hints[i], false, i + 1);
  if (!lv) addMsg(`这一步要做的是：${s.title}。先自己试一试，卡住了再点“我卡住了”。我只追问和提示，不替你给答案。`, false);
  $('btnHint').disabled = lv >= 3;
  $('btnHint').textContent = lv >= 3 ? '提示已用完' : `我卡住了（${lv}/3）`;
}
function addMsg(text, me = false, level = 0) {
  const d = document.createElement('div');
  d.className = 'msg' + (me ? ' me' : '');
  d.innerHTML = (level ? `<div class="lv">${['', '追问', '提示', '示例'][level]}</div>` : '') + escapeHtml(text);
  $('tutorLog').appendChild(d);
  $('tutorLog').scrollTop = 1e6;
}
const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

$('btnHint').onclick = () => {
  const s = STEPS.find((x) => x.id === state.cur);
  const lv = Math.min(3, (state.hints[s.id] || 0) + 1);
  state.hints[s.id] = lv; persist();
  // 降级留痕：提示依赖度是诊断指标，不扣分、不排名
  ctx.log('hint', { id: s.id, level: lv });
  renderTutor();
};

$('tutorForm').onsubmit = async (e) => {
  e.preventDefault();
  const q = $('tutorInput').value.trim();
  if (!q) return;
  $('tutorInput').value = '';
  addMsg(q, true);
  const s = STEPS.find((x) => x.id === state.cur);
  const lv = state.hints[s.id] || 0;
  ctx.log('ask', { id: s.id, q });
  const r = await api.askTutor({ sid: state.sid, step: s.id, title: s.title, task: s.task, question: q, level: lv, hints: s.hints, record: state.rec[`s${s.id}`] || null });
  if (r && r.answer) { addMsg(r.answer); $('tutorMode').textContent = r.mode === 'llm' ? '大模型' : '离线'; }
  else addMsg(s.hints[Math.min(2, lv)] ? `我先不直接回答，你想想：${s.hints[Math.min(2, lv)]}` : '先回到任务说明，看看缺了哪一步。');
};

$('btnNext').onclick = () => next();

// ---------- 启动 ----------
async function boot() {
  const ov = document.createElement('div');
  ov.className = 'overlay';
  ov.innerHTML = `<div class="box"><h2>精密光学元件表面瑕疵智能检测与三维形貌测量</h2>
    <p>你将在福特科楔角片产线的虚拟环境中，完成 <b>测 → 判 → 签</b> 三幕、26 步实验：</p>
    <ol class="muted" style="font-size:13px;line-height:1.8">
      <li><b>测</b>：从棱镜色散到色散共聚焦，"颜色即高度"，与 AI 一起用最少的测量完成标定；</li>
      <li><b>判</b>：亲手训练 AI 区分真缺陷与灰尘，再规定它"判不了就交给人"；</li>
      <li><b>签</b>：应对产线漂移，按第三方口径盲测验收，为结论签名。</li>
    </ol>
    <p class="muted">所有数值、判级与成绩由确定性程序计算；AI 带教只追问与提示。建议使用 Chrome / Edge 桌面浏览器。</p>
    <div class="row" style="margin-top:12px"><span class="muted" id="bootMsg">正在连接…</span><button class="btn primary" id="bootGo" disabled style="margin-left:auto">进入实验</button></div></div>`;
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
  restore(state.sid);
  $('bootGo').disabled = false;
  $('bootGo').onclick = () => { ov.remove(); const q = +new URLSearchParams(location.search).get('step'); go(DEMO && q >= 1 && q <= 26 ? q : state.cur); };
  window.__vlab = { go, state };
}

window.addEventListener('error', (e) => { try { api.logEvent(state.sid, 'client_error', { msg: String(e.message).slice(0, 300) }); } catch { /* 忽略 */ } });
boot();
