// 第 18 步进阶面板：卷积网络对照实验（TensorFlow.js，WebGL 加速，CPU 兜底）。
// 渲染壳：数据与指标在 core/cnn.js，本文件只管界面、曲线和调度。
// 不改计分：第 18 步成绩仍按逻辑回归的验证准确率；这里的结果只记事件、写进 rec.s18.cnn 供报告引用。

import * as C from './core/cnn.js';
import * as I from './core/inspect.js';
import { plot } from './charts.js';
import { sfx } from './sfx.js';

let tfPromise = null;
function loadTf() {
  if (window.tf) return Promise.resolve(window.tf);
  tfPromise ||= new Promise((res, rej) => {
    // tf.min.js 内置的 regenerator 运行时会先尝试给全局 regeneratorRuntime 赋值，严格模式下变量未声明就会退回
    // Function("…") 构造——被本站 CSP（禁止 eval，等保要求）拦下，整个库初始化失败。预先声明即可走正常分支。
    if (!('regeneratorRuntime' in window)) window.regeneratorRuntime = undefined;
    const s = document.createElement('script');
    s.src = './vendor/tfjs/tf.min.js';
    s.onload = () => (window.tf ? res(window.tf) : rej(new Error('TensorFlow.js 加载失败')));
    s.onerror = () => rej(new Error('TensorFlow.js 加载失败'));
    document.head.appendChild(s);
  });
  return tfPromise;
}

const sleep = () => new Promise((r) => setTimeout(r, 0));

// 准备全部候选亮点的图块（按扫描结果缓存；重新渲染每片工件的暗场图，带进度）
async function ensurePatches(cache, scan, wps, renderPiece, onProgress) {
  if (cache.patches?.tag === scan.tag) return cache.patches.list;
  const list = [];
  for (let pi = 0; pi < wps.length; pi++) {
    const r = renderPiece(pi);
    scan.blobs[pi].forEach((b, bi) => list.push({ pi, bi, patch: C.extractPatch(r, b), h: b.heightUm, y: I.blobTruth(wps[pi], b).real ? 1 : 0 }));
    if (pi % 8 === 7) { onProgress?.((pi + 1) / wps.length); await sleep(); }
  }
  cache.patches = { tag: scan.tag, list };
  return list;
}

function drawPatch(cv, p, size, sal = null) {
  cv.width = size; cv.height = size;
  const g = cv.getContext('2d'); const im = g.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const v = Math.round(p[i] * 255);
    if (sal) {
      // 灰度底图 + 显著性热度（品红→黄）叠加
      const s = sal[i];
      im.data[i * 4] = Math.min(255, v * 0.55 + s * 255);
      im.data[i * 4 + 1] = Math.min(255, v * 0.55 + s * s * 200);
      im.data[i * 4 + 2] = Math.min(255, v * 0.55 + s * 90);
    } else { im.data[i * 4] = v; im.data[i * 4 + 1] = v; im.data[i * 4 + 2] = v; }
    im.data[i * 4 + 3] = 255;
  }
  g.putImageData(im, 0, 0);
}

export function mountDL(ctx, { view, panel, scan, wps, renderPiece, lrProb, cache }) {
  const rec = ctx.rec();
  const prev = rec.s18?.cnn || {};
  const cfg = { source: prev.source || 'library', channels: prev.channels || 2, augment: prev.augment ?? true, balance: prev.balance ?? true, width: prev.width || 8, depth: prev.depth || 2, lr: prev.lr || 0.003, epochs: prev.epochs || 12 };
  const runs = cache.runs ||= [];

  const box = document.createElement('div');
  box.className = 'dl';
  box.innerHTML = `<h5>进阶 · 卷积网络（深度学习）<span class="be" id="be">未加载</span></h5>
    <p class="muted" style="margin:0 0 6px">在你自己的显卡上训练（WebGL）。不计入本步成绩，是和左边逻辑回归的<b>对照实验</b>：数据多少、输入什么、怎么增强，各自换来什么。</p>
    <div class="ctl"><label>训练数据</label><div class="seg" data-k="source"><button data-v="manual">只用我标注的</button><button data-v="library">+ 产线历史标注库</button></div></div>
    <div class="ctl"><label>网络输入</label><div class="seg" data-k="channels"><button data-v="1">仅暗场图像</button><button data-v="2">图像 + 第一幕测高</button></div></div>
    <div class="ctl"><label>数据处理</label><div class="seg"><button data-t="augment">旋转翻转增强 ×8</button><button data-t="balance">类别加权</button></div></div>
    <div class="ctl"><label>网络规模</label><div class="seg" data-k="width"><button data-v="8">窄 8</button><button data-v="16">宽 16</button></div><div class="seg" data-k="depth" style="margin-top:6px"><button data-v="2">2 层卷积</button><button data-v="3">3 层卷积</button></div></div>
    <div class="ctl"><label>学习率</label><div class="seg" data-k="lr"><button data-v="0.001">0.001</button><button data-v="0.003">0.003</button><button data-v="0.01">0.01</button><button data-v="0.05">0.05</button></div></div>
    <div class="ctl"><label>训练轮数 <b id="epv"></b></label><input type="range" id="ep" min="2" max="30" step="1" value="${cfg.epochs}"></div>
    <div class="row"><button class="btn primary" id="dlTrain">▶ 训练卷积网络</button><button class="btn" id="dlStop" disabled>■ 停止</button></div>
    <div class="progress" id="dlProg" style="margin-top:8px"><div></div></div>
    <p class="muted" id="dlMsg" style="margin:6px 0 0"></p>`;
  panel.appendChild(box);

  const board = document.createElement('div');
  board.className = 'nn-board';
  board.style.marginTop = '14px';
  board.innerHTML = `<div class="card wide"><h4>网络结构 · 感受野 ${C.archSpec(cfg).fieldUm} µm 见方</h4><div class="nn-arch" id="arch"></div></div>
    <div class="card"><h4>训练曲线（实线 = 训练，虚线 = 验证）</h4><canvas id="nnLoss" style="width:100%;height:200px"></canvas></div>
    <div class="card"><h4>验证集表现（按工件留出 1/5，从未参与训练）</h4><div id="nnMet" class="muted">训练后显示</div><h4 style="margin-top:10px">第一层卷积核</h4><div class="filters" id="nnFil"></div></div>
    <div class="card wide"><h4>显著图：网络在看哪里（红 = 网络判“真缺陷”，蓝 = 判“伪缺陷”；❌ = 判错）</h4><div class="sal-grid" id="nnSal"><p class="muted">训练后显示</p></div></div>
    <div class="card wide"><h4>对照记录（同一验证集）</h4><div id="nnCmp"></div></div>`;
  view.appendChild(board);

  const $ = (s) => box.querySelector(s) || board.querySelector(s);
  const paintCfg = () => {
    box.querySelectorAll('.seg[data-k]').forEach((sg) => sg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', String(cfg[sg.dataset.k]) === b.dataset.v)));
    box.querySelectorAll('button[data-t]').forEach((b) => b.classList.toggle('on', !!cfg[b.dataset.t]));
    $('#epv').textContent = cfg.epochs;
    const a = C.archSpec(cfg);
    $('#arch').innerHTML = a.layers.map((l, i) => `${i ? '<span class="arr">→</span>' : ''}<div class="blk" data-i="${i}"><b>${l.label}</b>${l.out || ''}</div>`).join('') + `<span class="muted" style="margin-left:8px">参数 ${a.params.toLocaleString()} 个</span>`;
  };
  box.querySelectorAll('.seg[data-k] button').forEach((b) => { b.onclick = () => { const k = b.parentElement.dataset.k; cfg[k] = k === 'source' ? b.dataset.v : +b.dataset.v; paintCfg(); }; });
  box.querySelectorAll('button[data-t]').forEach((b) => { b.onclick = () => { cfg[b.dataset.t] = !cfg[b.dataset.t]; paintCfg(); }; });
  $('#ep').oninput = (e) => { cfg.epochs = +e.target.value; paintCfg(); };
  paintCfg();

  const prog = (f) => { $('#dlProg').firstChild.style.width = Math.round(f * 100) + '%'; };
  const msg = (t) => { $('#dlMsg').textContent = t; };

  const paintCmp = () => {
    if (!runs.length) { $('#nnCmp').innerHTML = '<p class="muted">每训练一次记一行。试试：只用 24 个标注 vs 加历史库；有无测高通道；有无增强。</p>'; return; }
    const best = Math.max(...runs.map((r) => r.met.acc));
    $('#nnCmp').innerHTML = `<table class="cmp"><tr><th>模型</th><th>训练样本</th><th>参数</th><th>准确率</th><th>真缺陷召回</th><th>伪缺陷误报</th><th>用时</th></tr>${runs.map((r) => `<tr class="${r.met.acc === best ? 'best' : ''}"><td>${r.name}</td><td>${r.n}</td><td>${r.params}</td><td>${(r.met.acc * 100).toFixed(1)}%</td><td>${(r.met.recall * 100).toFixed(1)}%</td><td>${(r.met.fpr * 100).toFixed(1)}%</td><td>${r.sec}</td></tr>`).join('')}</table>`;
  };
  paintCmp();

  let stop = false, busy = false;
  $('#dlStop').onclick = () => { stop = true; msg('将在本轮结束后停止…'); };
  $('#dlTrain').onclick = async () => {
    if (busy) return;
    busy = true; stop = false;
    $('#dlTrain').disabled = true; $('#dlStop').disabled = false;
    let model = null;
    try {
      msg('加载 TensorFlow.js…'); prog(0.02);
      const tf = await loadTf();
      const be = await C.pickBackend(tf);
      const isGpu = be.backend === 'webgl';
      const beEl = $('#be'); beEl.textContent = isGpu ? `WebGL · ${be.gpu}` : 'CPU（较慢）'; beEl.classList.toggle('cpu', !isGpu);

      msg('从 144 片工件的暗场图里裁候选图块…');
      const samples = await ensurePatches(cache, scan, wps, renderPiece, (f) => prog(0.05 + f * 0.25));
      const labels = rec.s17?.labels || {};
      const sp = C.buildSplit(samples, labels, { source: cfg.source });
      if (sp.train.length < 8) throw new Error(cfg.source === 'manual' ? '你标注的样本太少（验证工件上的标注不能用于训练），请先回第 17 步多标几个，或改用“产线历史标注库”。' : '训练样本不足');
      // CPU 兜底：增强改为 ×2、轮数封顶 6，保证几分钟内能跑完
      const cpuCap = !isGpu && (cfg.augment || cfg.epochs > 6);
      const trainList = !isGpu && cfg.augment ? sp.train.slice(0, 600) : sp.train;
      const trS = C.pack(trainList, { channels: cfg.channels, augment: cfg.augment && isGpu });
      const vaS = C.pack(sp.val, { channels: cfg.channels });
      const epochs = isGpu ? cfg.epochs : Math.min(6, cfg.epochs);
      if (cpuCap) msg('当前浏览器不支持 WebGL 加速，已自动缩小规模（不增强、最多 6 轮）。');

      model = C.buildModel(tf, cfg);
      const hist = [];
      board.querySelectorAll('.nn-arch .blk').forEach((b) => b.classList.add('on'));
      const lossCv = $('#nnLoss');
      const drawCurves = () => {
        const r = lossCv.getBoundingClientRect(); lossCv.width = r.width * 2; lossCv.height = r.height * 2;
        const ymax = Math.max(0.8, ...hist.flatMap((h) => [h.loss, h.valLoss]).filter(Number.isFinite)) * 1.05;
        plot(lossCv, { x: [1, Math.max(2, epochs)], y: [0, ymax], xlabel: '轮', ylabel: '损失 / 准确率', series: [
          { pts: hist.map((h) => [h.ep, h.loss]), color: '#5eead4', width: 2 },
          { pts: hist.map((h) => [h.ep, h.valLoss]), color: '#5eead4', width: 1.5, dash: [5, 4] },
          { pts: hist.map((h) => [h.ep, h.valAcc * ymax]), color: '#c4b5fd', width: 1.5, dash: [2, 3] },
        ] });
      };
      msg(`训练中：${trS.n} 个样本（${sp.train.length} 个原始${cfg.augment && isGpu ? ' × 8 增强' : ''}），验证 ${vaS.n} 个…`);
      sfx.scan();
      const { ms } = await C.train(tf, model, trS, vaS, {
        epochs, balance: cfg.balance, shouldStop: () => stop,
        onEpoch: (row) => { hist.push(row); prog(0.3 + 0.7 * (row.ep / epochs)); drawCurves(); sfx.tick(); msg(`第 ${row.ep}/${epochs} 轮 · 训练损失 ${row.loss.toFixed(3)} · 验证准确率 ${(row.valAcc * 100).toFixed(1)}%`); },
      });
      board.querySelectorAll('.nn-arch .blk').forEach((b) => b.classList.remove('on'));

      // 指标与逻辑回归基线（同一验证集）
      const prob = C.predictProb(tf, model, vaS);
      const met = C.metrics(vaS.y, prob);
      const lrP = sp.val.map((s) => lrProb(s.pi, s.bi));
      const lrMet = C.metrics(vaS.y, lrP);
      const overfit = hist.length > 3 && hist.at(-1).valLoss > Math.min(...hist.map((h) => h.valLoss)) * 1.25 && hist.at(-1).loss < hist.at(-1).valLoss * 0.6;
      $('#nnMet').innerHTML = `<div class="kv"><span>卷积网络 准确率</span><b>${(met.acc * 100).toFixed(1)}%</b><span>真缺陷召回</span><b>${(met.recall * 100).toFixed(1)}%（漏 ${met.fn} 个）</b><span>伪缺陷误报</span><b>${(met.fpr * 100).toFixed(1)}%（${met.fp} 个）</b>
        ${(ctx.rec().s18?.n || 0) > 0 ? `<span>逻辑回归 准确率</span><b>${(lrMet.acc * 100).toFixed(1)}%</b><span>逻辑回归 召回 / 误报</span><b>${(lrMet.recall * 100).toFixed(1)}% / ${(lrMet.fpr * 100).toFixed(1)}%</b>` : '<span>逻辑回归</span><b>尚未训练（先完成第 17 步标注、再点上方“训练”）</b>'}</div>
        ${overfit ? '<p class="fb warn">验证损失在后几轮回升、训练损失继续下降：过拟合了。少训几轮、加增强或加数据。</p>' : ''}
        ${cfg.source === 'manual' ? `<p class="fb warn">只有 ${sp.train.length} 个训练样本，${(C.archSpec(cfg).params / Math.max(1, trS.n)).toFixed(0)} 倍于样本数的参数——深度学习“吃数据”，小样本时往往不如手工特征 + 逻辑回归。</p>` : ''}
        ${sp.droppedManual ? `<p class="muted">你有 ${sp.droppedManual} 个标注落在验证工件上，为防止“偷看”未用于训练。</p>` : ''}`;
      // 第一层卷积核
      const fil = C.firstFilters(tf, model);
      $('#nnFil').innerHTML = '';
      for (const k of fil) {
        const mx = Math.max(1e-6, ...k.map(Math.abs));
        const cv = document.createElement('canvas'); cv.width = 3; cv.height = 3;
        const g = cv.getContext('2d'); const im = g.createImageData(3, 3);
        k.forEach((v, i) => { const t = v / mx; im.data[i * 4] = t > 0 ? 255 * t : 0; im.data[i * 4 + 1] = Math.abs(t) * 60; im.data[i * 4 + 2] = t < 0 ? -255 * t : 0; im.data[i * 4 + 3] = 255; });
        g.putImageData(im, 0, 0); $('#nnFil').appendChild(cv);
      }
      // 显著图：优先展示判错的，再补齐真/伪各几个
      const order = Array.from(vaS.y, (y, i) => ({ i, y, p: prob[i], wrong: (prob[i] >= 0.5) !== !!y })); // Float32Array.map 装不下对象
      const pickN = [...order.filter((o) => o.wrong), ...order.filter((o) => !o.wrong && o.y).slice(0, 6), ...order.filter((o) => !o.wrong && !o.y).slice(0, 6)].slice(0, 16);
      const sg = $('#nnSal'); sg.innerHTML = '';
      for (const o of pickN) {
        const s = sp.val[o.i];
        const sal = C.saliency(tf, model, vaS, o.i);
        const f = document.createElement('figure');
        const cv = document.createElement('canvas'); drawPatch(cv, s.patch, C.PATCH, sal);
        f.appendChild(cv);
        f.insertAdjacentHTML('beforeend', `<figcaption><b class="${o.p >= 0.5 ? 'r' : 'f'}">${o.p >= 0.5 ? '真' : '伪'} ${(o.p * 100).toFixed(0)}%</b><span>${o.wrong ? '❌' : '✓'} 高 ${s.h >= 0 ? '+' : ''}${s.h.toFixed(1)}µm</span></figcaption>`);
        sg.appendChild(f);
      }

      const a = C.archSpec(cfg);
      const name = `CNN ${cfg.depth}层×${cfg.width} · ${cfg.channels === 2 ? '图+高' : '仅图'} · ${cfg.source === 'manual' ? '我的标注' : '+历史库'}${cfg.augment && isGpu ? ' · 增强' : ''}${cfg.balance ? ' · 加权' : ''}`;
      const lrReady = (ctx.rec().s18?.n || 0) > 0;
      if (lrReady && !runs.some((r) => r.name === '逻辑回归（第 18 步主模型）')) runs.unshift({ name: '逻辑回归（第 18 步主模型）', n: ctx.rec().s18.n, params: I.FEATURE_NAMES.length + 1, met: lrMet, sec: '<0.1 s' });
      runs.push({ name, n: trS.n, params: a.params.toLocaleString(), met, sec: (ms / 1000).toFixed(1) + ' s' });
      paintCmp();
      prog(1);
      msg(`完成：${hist.length} 轮，用时 ${(ms / 1000).toFixed(1)} 秒（${isGpu ? 'GPU' : 'CPU'}）。`);
      ctx.save({ s18: { ...(ctx.rec().s18 || {}), cnn: { ...cfg, backend: be.backend, acc: +met.acc.toFixed(4), recall: +met.recall.toFixed(4), fpr: +met.fpr.toFixed(4), n: trS.n, sec: +(ms / 1000).toFixed(1) } } });
      ctx.log('cnn_train', { ...cfg, backend: be.backend, gpu: be.gpu, epochs: hist.length, n: trS.n, nVal: vaS.n, acc: met.acc, recall: met.recall, fpr: met.fpr, lrAcc: lrMet.acc, ms: Math.round(ms) });
      sfx.ok();
    } catch (e) {
      console.error(e);
      msg('训练出错：' + (e.message || e));
      sfx.bad();
    } finally {
      try { model?.dispose(); } catch { /* 忽略 */ }
      busy = false; $('#dlTrain').disabled = false; $('#dlStop').disabled = true;
    }
  };
}
