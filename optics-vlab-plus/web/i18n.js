// 中英双语切换（运行时翻译层）。
//
// 做法：页面照常用中文渲染；英文模式下，本脚本监听 DOM 变化，把文本节点与 title/placeholder 等属性
// 按词典换成英文，画布上的 fillText 也一起换。只改文字、不重建元素，事件绑定与实验逻辑一概不碰。
// 词典 i18n-en.js 由 tools/i18n-extract.mjs 从源码抽取、人工翻译后生成；键的规范化规则与抽取器一致：
// 空白折叠为单个空格、首尾去空白，模板里程序插入的值记作 {0}{1}…
// 语言：?lang=en|zh 优先，其次 localStorage，默认中文。
(function () {
  'use strict';
  var KEY = 'optics-vlab:lang';
  var lang = 'zh';
  try {
    var m = /[?&]lang=(en|zh)\b/.exec(location.search);
    if (m) { lang = m[1]; localStorage.setItem(KEY, lang); } else lang = localStorage.getItem(KEY) === 'en' ? 'en' : 'zh';
  } catch (e) { /* 隐私模式下 localStorage 可能不可用，按中文 */ }
  window.VLAB_LANG = lang;
  document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';

  window.vlabSetLang = function (l) {
    try { localStorage.setItem(KEY, l); } catch (e) { /* 忽略 */ }
    // 去掉地址栏里的 lang 参数再刷新，其余参数（含实验空间 ticket）原样保留
    var s = location.search.replace(/([?&])lang=(en|zh)(&|$)/, function (_, a, b, c) { return c ? a : ''; }).replace(/[?&]$/, '');
    location.replace(location.pathname + s + location.hash);
  };

  // ---------- 切换按钮 ----------
  function mountToggle() {
    if (document.getElementById('langToggle')) return;
    var b = document.createElement('button');
    b.id = 'langToggle'; b.type = 'button'; b.className = 'lang-toggle'; b.dataset.sfx = 'click';
    b.setAttribute('data-i18n-skip', '');
    b.textContent = lang === 'en' ? '中文' : 'EN';
    b.title = lang === 'en' ? '切换为中文' : 'Switch to English';
    b.onclick = function () { window.vlabSetLang(lang === 'en' ? 'zh' : 'en'); };
    var slot = document.getElementById('muteSlot');
    if (slot) { slot.insertBefore(b, slot.firstChild); b.classList.add('in-slot'); } else { b.classList.add('floating'); document.body.appendChild(b); }
  }
  var css = '.lang-toggle{font:600 12px/1 system-ui,sans-serif;letter-spacing:.06em;padding:7px 10px;border-radius:999px;border:1px solid rgba(94,234,212,.45);background:rgba(15,23,42,.55);color:#cffafe;cursor:pointer;backdrop-filter:blur(6px)}' +
    '.lang-toggle:hover{border-color:#5eead4;color:#fff}.lang-toggle.in-slot{margin-right:8px;vertical-align:middle}' +
    '.lang-toggle.floating{position:fixed;left:14px;bottom:14px;z-index:9999}' +
    // 英文比中文长：顶栏标题与副标题省略号截断，右侧按钮不被挤出屏幕
    'html[lang=en] header.top{flex-wrap:wrap;row-gap:6px}html[lang=en] header.top .brand{flex:1 1 calc(100% - 60px);min-width:0}' +
    'html[lang=en] header.top .brand b,html[lang=en] header.top .brand small{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    'html[lang=en] .bench-link{white-space:nowrap}' +
    'html[lang=en] .title .l1{font-size:clamp(34px,4.4vw,62px)}html[lang=en] .title .l2{font-size:clamp(20px,2.4vw,34px)}';
  function addCss() { var s = document.createElement('style'); s.textContent = css; document.head.appendChild(s); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { addCss(); mountToggle(); setTimeout(mountToggle, 400); });
  else { addCss(); mountToggle(); }

  window.vlabT = function (s) { return s; };
  if (lang !== 'en') return;

  // ---------- 词典 ----------
  var D = window.VLAB_I18N_EN || {};
  var HAN = /[㐀-鿿]/;
  var norm = function (s) { return s.replace(/\s+/g, ' ').trim(); };
  var esc = function (s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); };
  var exact = Object.create(null), tpls = [], phrases = [];
  Object.keys(D).forEach(function (k) {
    var v = D[k];
    if (typeof v !== 'string' || !v) return;
    if (/\{\d+\}/.test(k)) {
      var parts = k.split(/\{(\d+)\}/), src = '^', order = [], anchor = '';
      for (var i = 0; i < parts.length; i++) {
        if (i % 2) {
          // 相邻占位符（{0}{1}）无法从文本里切开：合成一组交给第一个，其余置空，合并值再递归翻译
          if (i > 1 && parts[i - 1] === '') { order.push(-1 - +parts[i]); continue; }
          src += '([\\s\\S]*?)'; order.push(+parts[i]); // 允许空值：条件拼接的片段可能为空
        } else { src += esc(parts[i]); if (parts[i].length > anchor.length) anchor = parts[i]; }
      }
      tpls.push({ re: new RegExp(src + '$'), order: order, en: v, anchor: anchor.trim() });
    } else {
      exact[k] = v;
      if (k.length >= 2) phrases.push(k);
    }
  });
  tpls.sort(function (a, b) { return b.anchor.length - a.anchor.length; });
  phrases.sort(function (a, b) { return b.length - a.length; });

  var cache = new Map();
  function tr(s, depth) {
    if (!s || !HAN.test(s)) return s;
    var n = norm(s);
    if (!n) return s;
    var hit = cache.get(n);
    if (hit === undefined) {
      hit = lookup(n, depth || 0);
      if (cache.size > 5000) cache.clear();
      cache.set(n, hit);
    }
    // 保留原文首尾空白（行内标签之间靠它分词）
    return /^\s*/.exec(s)[0] + hit + /\s*$/.exec(s)[0];
  }
  function lookup(n, depth) {
    if (n in exact) return exact[n];
    for (var i = 0; i < tpls.length; i++) {
      var t = tpls[i];
      if (t.anchor && n.indexOf(t.anchor) < 0) continue;
      var m = t.re.exec(n);
      if (!m) continue;
      var vals = [], g = 1;
      for (var j = 0; j < t.order.length; j++) { if (t.order[j] < 0) vals[-1 - t.order[j]] = ''; else vals[t.order[j]] = m[g++]; }
      return t.en.replace(/\{(\d+)\}/g, function (_, d) { var v = vals[+d] || ''; return depth < 3 && HAN.test(v) ? tr(v, depth + 1).trim() : v; });
    }
    // 拼接文本：按「 · 」「 — 」「｜」等分隔符切段，各段分别翻译
    if (depth < 3) {
      var segs = n.split(/(\s*[·｜|]\s*|\s+—\s+|\s*[；;]\s*)/);
      if (segs.length > 1) {
        var joined = segs.map(function (x, i) { return i % 2 ? x.replace('｜', ' | ').replace('；', '; ') : tr(x, depth + 1); }).join('');
        if (joined !== n) return joined;
      }
    }
    // 兜底：按已知短语逐段替换（字符串拼接产生的文本走这里）
    var out = n;
    for (var p = 0; p < phrases.length && HAN.test(out); p++) {
      if (out.indexOf(phrases[p]) >= 0) out = out.split(phrases[p]).join(' ' + exact[phrases[p]] + ' ');
    }
    return out === n ? n : norm(out.replace(/ ([,.;:!?)])/g, '$1'));
  }
  window.vlabT = function (s) { return typeof s === 'string' ? tr(s) : s; };

  // ---------- DOM ----------
  var SKIP = { SCRIPT: 1, STYLE: 1, TEXTAREA: 1, CODE: 1, PRE: 1, NOSCRIPT: 1 };
  var ATTRS = ['title', 'placeholder', 'aria-label', 'alt', 'data-text', 'data-tip', 'label'];
  function skipped(el) {
    for (var e = el; e && e.nodeType === 1; e = e.parentNode) {
      if (SKIP[e.tagName] || e.hasAttribute('data-i18n-skip') || e.isContentEditable) return true;
    }
    return false;
  }
  function doText(node) {
    var v = node.nodeValue;
    if (!v || !HAN.test(v) || skipped(node.parentNode)) return;
    var t = tr(v);
    if (t !== v) node.nodeValue = t;
  }
  function doAttrs(el) {
    for (var i = 0; i < ATTRS.length; i++) {
      var a = el.getAttribute && el.getAttribute(ATTRS[i]);
      if (a && HAN.test(a)) el.setAttribute(ATTRS[i], tr(a));
    }
    if (el.tagName === 'INPUT' && /^(button|submit|reset)$/i.test(el.type) && HAN.test(el.value)) el.value = tr(el.value);
  }
  function walk(root) {
    if (root.nodeType === 3) { doText(root); return; }
    if (root.nodeType !== 1) return;
    if (skipped(root)) { if (root.tagName === 'TEXTAREA' && !root.hasAttribute('data-i18n-skip')) doAttrs(root); return; }
    doAttrs(root);
    var w = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, null);
    var n;
    while ((n = w.nextNode())) {
      if (n.nodeType === 3) doText(n);
      else if (n.hasAttribute('data-i18n-skip') || n.tagName === 'SCRIPT' || n.tagName === 'STYLE') { /* 子树跳过：交给 skipped() 判断 */ } else doAttrs(n); // textarea 的内容不译，placeholder 要译
    }
  }
  var mo = new MutationObserver(function (list) {
    for (var i = 0; i < list.length; i++) {
      var r = list[i];
      if (r.type === 'characterData') doText(r.target);
      else if (r.type === 'attributes') { if (r.target.nodeType === 1) doAttrs(r.target); }
      else for (var j = 0; j < r.addedNodes.length; j++) walk(r.addedNodes[j]);
    }
    if (HAN.test(document.title)) document.title = tr(document.title);
  });
  mo.observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS.concat(['value']) });
  document.addEventListener('DOMContentLoaded', function () { walk(document.body); document.title = tr(document.title); });

  // ---------- 画布、对话框 ----------
  var C2 = window.CanvasRenderingContext2D && CanvasRenderingContext2D.prototype;
  if (C2) ['fillText', 'strokeText', 'measureText'].forEach(function (fn) {
    var orig = C2[fn];
    C2[fn] = function (text) { var a = Array.prototype.slice.call(arguments); if (typeof text === 'string') a[0] = tr(text); return orig.apply(this, a); };
  });
  ['alert', 'confirm', 'prompt'].forEach(function (fn) {
    var orig = window[fn];
    if (orig) window[fn] = function (msg) { var a = Array.prototype.slice.call(arguments); if (typeof msg === 'string') a[0] = tr(msg); return orig.apply(window, a); };
  });
})();
