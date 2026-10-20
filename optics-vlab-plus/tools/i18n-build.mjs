// 合并译文 → web/i18n-en.js，并检查：键是否都已翻译、占位符是否一致。
//   node tools/i18n-extract.mjs > tools/i18n-keys.json && node tools/i18n-build.mjs
// 译文唯一来源：tools/i18n-en.json（{中文键: 英文}）。新增界面文字后，跑一遍会列出缺译的键。
import { readFileSync, writeFileSync } from 'node:fs';
const ROOT = new URL('..', import.meta.url).pathname;
const keys = JSON.parse(readFileSync(ROOT + 'tools/i18n-keys.json', 'utf8')).map((x) => x.key);
const en = JSON.parse(readFileSync(ROOT + 'tools/i18n-en.json', 'utf8'));
// 手工补充：运行时拼出来、源码里不成整句的文本（扫描英文页面时发现的残留）
const extra = JSON.parse(readFileSync(ROOT + 'tools/i18n-extra.json', 'utf8'));
const ph = (s) => (s.match(/\{\d+\}/g) || []).sort().join();
const missing = keys.filter((k) => !(k in en) && !(k in extra));
const bad = Object.keys(en).filter((k) => ph(k) !== ph(en[k]));
const han = Object.keys(en).filter((k) => /[㐀-鿿]/.test(en[k]));
const out = {};
for (const k of keys) if (k in en && !bad.includes(k)) out[k] = en[k];
Object.assign(out, extra);
writeFileSync(ROOT + 'web/i18n-en.js', '// 由 tools/i18n-build.mjs 生成，勿手改；译文改 tools/i18n-en.json\nwindow.VLAB_I18N_EN = ' + JSON.stringify(out) + ';\n');
console.log(`键 ${keys.length}，已译 ${Object.keys(out).length}，缺译 ${missing.length}，占位符不一致 ${bad.length}，译文残留中文 ${han.length}`);
for (const k of missing.slice(0, 20)) console.log('  缺译:', k);
for (const k of bad.slice(0, 20)) console.log('  占位符:', k, '→', en[k]);
for (const k of han.slice(0, 20)) console.log('  残留中文:', k, '→', en[k]);
if (missing.length || bad.length) process.exitCode = 1;
