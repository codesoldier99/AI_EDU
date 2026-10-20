// 第四幕外壳：案例切换（#dc / #car / #sat）、左右面板收缩、仪器窗、AI 问答、事件留痕。
// 每个案例的三维场景与交互在 cases/scene-*.js，计算在 core/cases/*.js。

import * as api from './api.js';
import { mountChat } from './ai-chat.js';
import { sfx, wireGlobalSfx, muteButton } from './sfx.js';

const $ = (id) => document.getElementById(id);
const CASES = {
  dc: { title: 'AI 算力中心 · 800G 光模块', load: () => import('./cases/scene-dc.js') },
  car: { title: '自动驾驶 · 激光雷达', load: () => import('./cases/scene-car.js') },
  sat: { title: '空间光通信 · 低轨星座星间链路', load: () => import('./cases/scene-sat.js') },
};

let cur = null, scene = null, token = 0;

wireGlobalSfx();
$('muteSlot').appendChild(muteButton());

// 回到实验时带上原始查询串（实验空间的 ticket 含 “+”，不能经 URLSearchParams 往返）
const rawQuery = location.search.replace(/^\?/, '');
if (rawQuery) $('backLab').href = 'lab.html?' + rawQuery;

// ---------- 会话：沿用主实验的会话；没有就新开一个（只用于记事件） ----------
let sid = null;
try { sid = JSON.parse(localStorage.getItem('optics-vlab:v1') || 'null')?.sid || null; } catch { /* 忽略 */ }
const ready = sid ? Promise.resolve() : api.startSession().then((s) => { sid = s.sid; }).catch(() => {});
const log = (type, payload = {}) => ready.then(() => api.logEvent(sid, type, { page: 'cases', case: cur, ...payload }));

// ---------- 布局收缩（与实验页同一套偏好） ----------
const LAYOUT_KEY = 'optics-vlab:layout';
(function setupLayout() {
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
    if (e.key === '[') flip('l'); else if (e.key === ']') flip('r'); else if (e.key === 'f' || e.key === 'F') $('tglF').click();
    else if (e.key === '1') go('dc'); else if (e.key === '2') go('car'); else if (e.key === '3') go('sat');
  });
  addEventListener('resize', apply);
  apply();
})();

// ---------- 仪器窗 ----------
const inst = {
  win: $('instWin'), canvas: $('instCanvas'),
  show(title, sub = '') { $('instTitle').textContent = title; $('instSub').textContent = sub; this.win.classList.add('on'); return this.fit(); },
  hide() { this.win.classList.remove('on'); },
  fit() {
    const c = this.canvas; const r = c.getBoundingClientRect(); const dpr = Math.min(2, devicePixelRatio || 1);
    if (r.width && (c.width !== Math.round(r.width * dpr) || c.height !== Math.round(r.height * dpr))) { c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr); }
    return c;
  },
  onResize: null,
};
$('instBig').onclick = () => { inst.win.classList.toggle('big'); setTimeout(() => { inst.fit(); inst.onResize?.(); }, 320); };
new ResizeObserver(() => { inst.fit(); inst.onResize?.(); }).observe(inst.canvas);

// ---------- 右侧：模式按钮 + 控件 ----------
let modeHandler = null;
const ui = {
  task(html) { $('task').innerHTML = html; },
  side(html) { $('side').innerHTML = html; },
  hud(html) { $('hud').innerHTML = html || ''; },
  controls(html) { $('controls').innerHTML = html; return $('controls'); },
  modes(list, onPick, initial) {
    const el = $('modes');
    el.innerHTML = list.map((m) => `<button data-m="${m.key}" data-sfx="toggle">${m.label}</button>`).join('');
    modeHandler = (k) => { el.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.m === k)); onPick(k); chat?.onContextChange(); log('case_mode', { mode: k }); };
    el.querySelectorAll('button').forEach((b) => { b.onclick = () => modeHandler(b.dataset.m); });
    modeHandler(initial || list[0].key);
  },
  setContext(c) { ctxInfo = c; },
  inst, log, sfx,
  loading(on) { $('loading').classList.toggle('off', !on); },
};
let ctxInfo = {};

// ---------- AI 问答 ----------
const chat = mountChat($('tutor'), {
  getSid: () => sid,
  getContext: () => ({ page: 'cases', title: `第四幕应用案例：${CASES[cur]?.title || ''}${ctxInfo.mode ? ' · ' + ctxInfo.mode : ''}`, task: ctxInfo.task || '', extra: ctxInfo.extra ? JSON.stringify(ctxInfo.extra).slice(0, 600) : '' }),
  log: (t, p) => log(t, p),
});

// ---------- 案例切换 ----------
async function go(key) {
  if (!CASES[key]) key = 'dc';
  if (key === cur) return;
  const my = ++token;
  cur = key;
  history.replaceState(null, '', '#' + key + (rawQuery ? '' : ''));
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.case === key));
  try { scene?.dispose(); } catch { /* 忽略 */ }
  scene = null;
  $('view3d').innerHTML = ''; ui.hud(''); inst.hide(); inst.onResize = null; ctxInfo = {};
  document.querySelectorAll('.tag3d').forEach((t) => t.remove());
  ui.loading(true);
  try {
    const mod = await CASES[key].load();
    if (my !== token) return;
    scene = await mod.mount($('view3d'), ui);
    log('case_enter', {});
  } catch (e) {
    console.error(e);
    ui.controls(`<p class="fb bad">场景加载出错：${e.message}。请刷新页面重试（需要支持 WebGL 2.0 的浏览器）。</p>`);
  } finally { if (my === token) ui.loading(false); }
}
document.querySelectorAll('#tabs button').forEach((b) => { b.onclick = () => go(b.dataset.case); });
addEventListener('hashchange', () => go(location.hash.slice(1)));
go(location.hash.slice(1) || 'dc');
window.__cases = { go, get scene() { return scene; } };
