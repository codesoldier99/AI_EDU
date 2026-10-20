// AI 问答面板（主实验、成像选型台共用）：问答 / 讲解本步 / 画示意图 / 生成动画 / 学习资源。
// 助手只解释，不进成绩；每次提问都留痕（诊断用，不扣分、不排名）。

import { askAI } from './api.js';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// 极简 Markdown：先转义再替换，杜绝注入
export function md(text) {
  // 英文界面：内置中文文案（问候语、离线讲解）先整段查词典再排版；英文或已译文本原样通过
  if (window.vlabT) text = window.vlabT(text);
  const lines = esc(text).split(/\n/);
  let html = '', list = null;
  const inline = (s) => s.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>');
  for (const ln of lines) {
    const m = ln.match(/^\s*(?:[-*•]|(\d+)[.、)])\s+(.*)$/);
    if (m) {
      const tag = m[1] ? 'ol' : 'ul';
      if (list !== tag) { if (list) html += `</${list}>`; html += `<${tag}>`; list = tag; }
      html += `<li>${inline(m[2])}</li>`;
      continue;
    }
    if (list) { html += `</${list}>`; list = null; }
    const h = ln.match(/^#{1,4}\s+(.*)$/);
    if (h) html += `<p><b>${inline(h[1])}</b></p>`;
    else if (ln.trim()) html += `<p>${inline(ln)}</p>`;
  }
  if (list) html += `</${list}>`;
  return html;
}

const svgUrl = (svg) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);

/**
 * 挂载 AI 问答面板。
 * root：容器元素；opts.getSid()、opts.getContext() → {page, step, title, task, extra}、opts.log(type, payload)
 */
export function mountChat(root, opts) {
  root.classList.add('ai-chat');
  root.innerHTML = `
    <div class="head"><span class="dot"></span><b>AI 问答</b><span class="tag ai" data-r="mode">就绪</span>
      <button class="btn ghost mini" data-r="clear" title="清空对话" style="margin-left:auto">清空</button>
      <button class="btn ghost mini" data-r="big" title="放大 / 还原">⤢</button></div>
    <div class="quick">
      <button class="btn mini" data-k="explain">📖 讲解本步</button>
      <button class="btn mini" data-k="image">🖼 画示意图</button>
      <button class="btn mini" data-k="animate">🎬 生成动画</button>
      <button class="btn mini" data-k="resources">🔗 学习资源</button>
    </div>
    <div class="log" data-r="log"></div>
    <form data-r="form"><textarea data-r="in" rows="1" placeholder="随便问：比如“NA 越大为什么分辨率越高？”（Enter 发送，Shift+Enter 换行）"></textarea><button class="btn primary">发送</button></form>`;
  const $ = (r) => root.querySelector(`[data-r="${r}"]`);
  const log = $('log');
  const history = [];
  let busy = false;

  function add(html, cls = '') {
    const d = document.createElement('div');
    d.className = 'msg ' + cls;
    d.innerHTML = html;
    log.appendChild(d);
    log.scrollTop = 1e7;
    return d;
  }

  function renderAnswer(r, kind) {
    const ans = r.mode === 'offline' && window.vlabT ? window.vlabT(r.answer || '') : r.answer;
    // 大模型的回答按界面语言生成，不再过翻译层（避免把其中夹带的中文术语逐词替换）
    let html = ans ? (r.mode === 'llm' ? `<div data-i18n-skip>${md(ans)}</div>` : md(ans)) : '';
    if (r.svg) {
      html += `<figure class="ai-fig"><img alt="AI 生成的${kind === 'animate' ? '动画' : '示意图'}" src="${svgUrl(r.svg)}"><figcaption>${kind === 'animate' ? '动画（自动循环播放）' : '示意图'} · 点击放大 · <a href="#" data-dl>下载 SVG</a></figcaption></figure>`;
    }
    if (r.resources?.length) {
      html += `<div class="res"><div class="muted">延伸学习</div>${r.resources.map((x) => `<a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer"><span class="tag">${esc(x.src)}</span> ${esc(x.title)}</a>`).join('')}</div>`;
    }
    const d = add(html || '（没有内容）', 'ai');
    const img = d.querySelector('.ai-fig img');
    if (img) {
      img.onclick = () => zoom(r.svg);
      d.querySelector('[data-dl]').onclick = (e) => {
        e.preventDefault();
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([r.svg], { type: 'image/svg+xml' }));
        a.download = `AI-${kind}-${Date.now()}.svg`; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      };
    }
    $('mode').textContent = r.mode === 'llm' ? '大模型' : '离线知识库';
  }

  async function send(kind, question = '') {
    if (busy) return;
    const ctx = opts.getContext();
    const label = { explain: `讲解：${ctx.title || '本步'}`, image: `画示意图${question ? '：' + question : ''}`, animate: `生成动画${question ? '：' + question : ''}`, resources: '推荐学习资源' }[kind] || question;
    const me = add(esc(label), 'me');
    if (kind === 'chat') me.setAttribute('data-i18n-skip', ''); // 学生自己打的字原样显示
    busy = true;
    root.classList.add('busy');
    const wait = add(kind === 'image' || kind === 'animate' ? '正在绘制，约需 20–60 秒…' : '思考中…', 'ai wait');
    opts.log?.('ai_ask', { kind, q: question.slice(0, 200) });
    const r = await askAI({ sid: opts.getSid(), kind, question, context: ctx, history: history.slice(-6) });
    wait.remove();
    busy = false;
    root.classList.remove('busy');
    if (!r) { add('网络不通，暂时无法连接 AI。可以先看任务说明，稍后再试。', 'ai'); return; }
    renderAnswer(r, kind);
    if (kind === 'chat' || kind === 'explain') {
      history.push({ role: 'user', content: question || label }, { role: 'assistant', content: r.answer || '' });
    }
  }

  root.querySelectorAll('.quick button').forEach((b) => {
    b.onclick = () => {
      const k = b.dataset.k;
      // 画图 / 动画：输入框里有字就画那个，没有就画本步
      const q = $('in').value.trim();
      if ((k === 'image' || k === 'animate') && q) $('in').value = '';
      send(k, k === 'image' || k === 'animate' ? q : '');
    };
  });
  $('form').onsubmit = (e) => { e.preventDefault(); const q = $('in').value.trim(); if (!q) return; $('in').value = ''; send('chat', q); };
  $('in').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('form').requestSubmit(); } });
  $('clear').onclick = () => { log.innerHTML = ''; history.length = 0; greet(); };
  $('big').onclick = () => root.classList.toggle('big');

  function greet() {
    const c = opts.getContext();
    add(md(`我是 AI 讲解助手。${c.title ? `你现在在「${c.title}」。` : ''}有什么不懂的直接问；也可以点上面的按钮让我**讲解本步**、**画示意图**、**生成动画**，或给你**学习资源**。\n\n画图前可以先在输入框写想看什么（例如“暗场和明场光路对比”），再点画图。`), 'ai');
  }
  greet();

  return {
    // 切换步骤时提示一句，不清空对话
    onContextChange() { const c = opts.getContext(); add(`<span class="muted">— 已切换到：${esc(c.title || '')} —</span>`, 'sys'); },
    ask: send,
  };
}

function zoom(svg) {
  const ov = document.createElement('div');
  ov.className = 'overlay';
  ov.innerHTML = `<div class="zoom"><img alt="放大" src="${svgUrl(svg)}"><p class="muted">点击任意处关闭</p></div>`;
  ov.onclick = () => ov.remove();
  document.body.appendChild(ov);
}
