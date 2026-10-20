// 界面音效：全部用 WebAudio 现场合成，不加载任何音频文件（零依赖、离线可用）。
// 浏览器要求"用户先交互才能出声"，所以第一次点击时才创建 AudioContext。
// 静音偏好存在 localStorage，读写失败（隐私模式）就按默认开声处理。

const KEY = 'optics-vlab:sfx-muted';
let ac = null, master = null;
let muted = false;
try { muted = localStorage.getItem(KEY) === '1'; } catch { /* 隐私模式 */ }

function ctx() {
  if (!ac) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ac = new AC();
    master = ac.createGain();
    master.gain.value = 0.32;
    // 轻微压缩，避免多个音效叠加时爆音
    const comp = ac.createDynamicsCompressor();
    comp.threshold.value = -18; comp.ratio.value = 6;
    master.connect(comp).connect(ac.destination);
  }
  if (ac.state === 'suspended') ac.resume();
  return ac;
}

// 一个带包络的振荡音
function tone({ f = 880, f2 = null, type = 'sine', dur = 0.08, gain = 0.5, delay = 0, q = null }) {
  const a = ctx(); if (!a || muted) return;
  const t = a.currentTime + delay;
  const o = a.createOscillator(); const g = a.createGain();
  o.type = type; o.frequency.setValueAtTime(f, t);
  if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  let node = o;
  if (q) { const bq = a.createBiquadFilter(); bq.type = 'bandpass'; bq.frequency.value = f; bq.Q.value = q; o.connect(bq); node = bq; }
  node.connect(g).connect(master);
  o.start(t); o.stop(t + dur + 0.02);
}

// 一段滤波噪声（"嗖"的风声）
function noise({ dur = 0.5, from = 400, to = 4000, gain = 0.25, delay = 0 }) {
  const a = ctx(); if (!a || muted) return;
  const t = a.currentTime + delay;
  const len = Math.ceil(a.sampleRate * dur);
  const buf = a.createBuffer(1, len, a.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  const src = a.createBufferSource(); src.buffer = buf;
  const bq = a.createBiquadFilter(); bq.type = 'bandpass'; bq.Q.value = 1.4;
  bq.frequency.setValueAtTime(from, t); bq.frequency.exponentialRampToValueAtTime(to, t + dur);
  const g = a.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + dur * 0.35);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(bq).connect(g).connect(master);
  src.start(t); src.stop(t + dur + 0.02);
}

export const sfx = {
  click() { tone({ f: 1320, f2: 880, type: 'triangle', dur: 0.06, gain: 0.35 }); tone({ f: 2640, type: 'sine', dur: 0.03, gain: 0.08 }); },
  hover() { tone({ f: 2200, type: 'sine', dur: 0.025, gain: 0.05 }); },
  toggle(on) { tone({ f: on ? 660 : 990, f2: on ? 990 : 660, type: 'square', dur: 0.07, gain: 0.08, q: 6 }); },
  tick() { tone({ f: 3200, type: 'square', dur: 0.012, gain: 0.03 }); },
  ok() { [784, 988, 1319].forEach((f, i) => tone({ f, type: 'triangle', dur: 0.18, gain: 0.22, delay: i * 0.07 })); },
  bad() { tone({ f: 220, f2: 150, type: 'sawtooth', dur: 0.22, gain: 0.12, q: 3 }); },
  whoosh() { noise({ dur: 0.7, from: 300, to: 5200, gain: 0.3 }); tone({ f: 110, f2: 440, type: 'sine', dur: 0.7, gain: 0.25 }); },
  scan() { tone({ f: 520, f2: 1560, type: 'sine', dur: 0.35, gain: 0.12 }); },
  boot() {
    noise({ dur: 1.4, from: 120, to: 2600, gain: 0.18 });
    [130.8, 196, 261.6, 392].forEach((f, i) => tone({ f, type: 'sine', dur: 1.6, gain: 0.12, delay: 0.1 + i * 0.12 }));
    tone({ f: 1568, type: 'triangle', dur: 0.4, gain: 0.12, delay: 0.75 });
  },
  get muted() { return muted; },
  setMuted(m) { muted = !!m; try { localStorage.setItem(KEY, muted ? '1' : '0'); } catch { /* 忽略 */ } },
  unlock() { ctx(); },
};

// 全局挂接：所有按钮、分段选择、步骤项点击出声；滑块拖动出细碎的"刻度声"（节流）
export function wireGlobalSfx(root = document) {
  let lastTick = 0;
  root.addEventListener('pointerdown', () => sfx.unlock(), { once: true, capture: true });
  root.addEventListener('click', (e) => {
    const el = e.target.closest('button, .step-item, .seg button, a.bench-link, .card-link, [data-sfx]');
    if (!el || el.disabled) return;
    const kind = el.dataset?.sfx;
    if (kind === 'none') return;
    if (kind && sfx[kind]) sfx[kind](); else sfx.click();
  }, true);
  root.addEventListener('input', (e) => {
    if (e.target.type !== 'range') return;
    const now = performance.now();
    if (now - lastTick > 45) { lastTick = now; sfx.tick(); }
  }, true);
  root.addEventListener('pointerover', (e) => {
    const el = e.target.closest('[data-hover-sfx]');
    if (el && !el.contains(e.relatedTarget)) sfx.hover();
  }, true);
}

// 静音按钮：插入到指定容器
export function muteButton() {
  const b = document.createElement('button');
  b.className = 'mute-btn'; b.type = 'button'; b.dataset.sfx = 'none';
  const paint = () => { b.textContent = sfx.muted ? '🔇' : '🔊'; b.title = sfx.muted ? '音效已关闭，点击开启' : '音效已开启，点击关闭'; };
  b.onclick = () => { sfx.setMuted(!sfx.muted); paint(); if (!sfx.muted) sfx.toggle(true); };
  paint();
  return b;
}
