// 双语翻译层单测：词典完整、模板匹配（含相邻占位符与空值）、拼接文本切段。
// 在 Node 里用最小桩代替浏览器环境加载 web/i18n-en.js 与 web/i18n.js。
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const ROOT = new URL('..', import.meta.url).pathname;
const ctx = {
  location: { search: '?lang=en', pathname: '/lab.html', hash: '' },
  localStorage: { getItem: () => null, setItem: () => {} },
  document: { documentElement: { lang: '' }, readyState: 'complete', title: '', head: { appendChild() {} }, body: { appendChild() {} },
    getElementById: () => null, createElement: () => ({ classList: { add() {} }, dataset: {}, setAttribute() {}, style: {} }), addEventListener() {} },
  MutationObserver: class { observe() {} },
  setTimeout,
};
ctx.window = ctx;
vm.createContext(ctx);
vm.runInContext(readFileSync(ROOT + 'web/i18n-en.js', 'utf8'), ctx);
vm.runInContext(readFileSync(ROOT + 'web/i18n.js', 'utf8'), ctx);
const T = ctx.vlabT;
let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('✓', name); };

ok('语言取自 ?lang=en', () => assert.equal(ctx.VLAB_LANG, 'en'));
ok('整句精确匹配', () => assert.equal(T('全反射'), 'Total internal reflection'));
ok('保留首尾空白', () => assert.equal(T(' 全反射 '), ' Total internal reflection '));
ok('模板：程序插入的数值原样带入', () => assert.equal(T('峰值 512.3 nm'), 'Peak 512.3 nm'));
ok('模板：条件片段为空也能匹配', () => assert.ok(!/[㐀-鿿]/.test(T('本步还没做完。可以先往后做，回头再补，未完成的部分不计分。'))));
ok('相邻占位符：合并后递归翻译', () => assert.ok(!/[㐀-鿿]/.test(T('第四幕应用案例：自动驾驶 · 激光雷达 · 主动耦合对准'))));
ok('拼接文本按 · 切段', () => assert.ok(!/[㐀-鿿]/.test(T('已连接 · 网络约 100+ Mbps：良好'))));
ok('非中文原样返回', () => assert.equal(T('NA 0.95'), 'NA 0.95'));

// 词典覆盖：源码里每条界面文字都有译文、占位符一致
const keys = JSON.parse(readFileSync(ROOT + 'tools/i18n-keys.json', 'utf8')).map((x) => x.key);
const D = ctx.VLAB_I18N_EN;
ok('词典覆盖全部界面文字', () => assert.deepEqual(keys.filter((k) => !(k in D)), []));
ok('占位符集合一致', () => {
  const ph = (s) => (s.match(/\{\d+\}/g) || []).sort().join();
  assert.deepEqual(Object.keys(D).filter((k) => ph(k) !== ph(D[k])), []);
});
console.log(`\n${n} passed`);
