// 从前端源码与离线知识库抽取全部含中文的界面文本片段，生成待翻译清单。
//   node tools/i18n-extract.mjs > tools/i18n-keys.json
// 规则：模板字符串里的 ${…} 记作 {0}{1}…；HTML 在标签处切成文本片段；
// 属性 title/placeholder/aria-label/alt/value/data-text/content 单独成条。
// 键与运行时 web/i18n.js 的 norm() 必须同一套规范化。
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const CJK = /[㐀-鿿＀-￯　-〿]/;
const HAS_HAN = /[㐀-鿿]/;
export const norm = (s) => s.replace(/\s+/g, ' ').trim();

function walk(d, out = []) {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (f === 'vendor' || f === 'node_modules' || f === 'i18n.js' || f === 'i18n-en.js') continue;
    if (statSync(p).isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}

// JS 扫描：跳过注释、正则字面量（粗判）；返回字符串字面量（模板里 ${} → \u0001序号\u0002）
function jsLiterals(src) {
  const out = [];
  let i = 0;
  const n = src.length;
  function readTemplate() { // i 指向反引号后
    let s = '', k = 0;
    while (i < n) {
      const c = src[i];
      if (c === '\\') { s += src.slice(i, i + 2); i += 2; continue; }
      if (c === '`') { i++; return s; }
      if (c === '$' && src[i + 1] === '{') {
        i += 2; let depth = 1;
        while (i < n && depth > 0) {
          const d = src[i];
          if (d === '{') depth++;
          else if (d === '}') { depth--; if (!depth) break; }
          else if (d === '`') { i++; const inner = readTemplate(); out.push(inner); continue; }
          else if (d === "'" || d === '"') { i++; out.push(readQuoted(d)); continue; }
          i++;
        }
        i++; s += `\u0001${k++}\u0002`; continue;
      }
      s += c; i++;
    }
    return s;
  }
  function readQuoted(q) {
    let s = '';
    while (i < n) {
      const c = src[i];
      if (c === '\\') { s += src.slice(i, i + 2); i += 2; continue; }
      if (c === q || c === '\n') { i++; return s; }
      s += c; i++;
    }
    return s;
  }
  let prevSig = '';
  while (i < n) {
    const c = src[i];
    if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i + 2); i = i < 0 ? n : i + 2; continue; }
    if (c === '/' && /[(,=:[!&|?{};]|^$/.test(prevSig)) { // 正则字面量
      i++; let cls = false;
      while (i < n) { const d = src[i]; if (d === '\\') { i += 2; continue; } if (d === '[') cls = true; else if (d === ']') cls = false; else if (d === '/' && !cls) break; else if (d === '\n') break; i++; }
      i++; prevSig = 'r'; continue;
    }
    if (c === '`') { i++; out.push(readTemplate()); prevSig = 's'; continue; }
    if (c === "'" || c === '"') { i++; out.push(readQuoted(c)); prevSig = 's'; continue; }
    if (!/\s/.test(c)) prevSig = c;
    i++;
  }
  return out;
}

// Python：只抽字符串字面量（三引号与普通引号），跳过 # 注释
function pyLiterals(src) {
  const out = [];
  const re = /#[^\n]*|[rbfu]*("""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')/gi;
  let m;
  while ((m = re.exec(src))) {
    if (m[0].startsWith('#')) continue;
    let s = m[1];
    s = s.startsWith('"""') || s.startsWith("'''") ? s.slice(3, -3) : s.slice(1, -1);
    let k = 0;
    s = s.replace(/\{[^{}]*\}/g, () => `\u0001${k++}\u0002`); // f-string / format 占位
    out.push(s);
  }
  return out;
}

const unesc = (s) => s.replace(/\\n/g, '\n').replace(/\\t/g, ' ').replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\(.)/g, '$1');

// 把一个字面量切成文本片段 + 属性值
function pieces(lit) {
  const res = [];
  const s = unesc(lit);
  if (s.includes('<') && /<\/?[a-zA-Z][^>]*>/.test(s)) {
    for (const tag of s.match(/<[a-zA-Z][^>]*>/g) || []) {
      for (const am of tag.matchAll(/\b(title|placeholder|aria-label|alt|value|data-text|content|data-tip|label)\s*=\s*(["'])(.*?)\2/g)) res.push(am[3]);
    }
    for (const t of s.split(/<\/?[a-zA-Z!][^>]*>/)) res.push(t);
  } else res.push(s);
  return res;
}

// 片段 → 键：\u0001k\u0002 重新编号为 {0}{1}…（按出现顺序）
function toKey(t) {
  let k = 0;
  const key = norm(t.replace(/\u0001\d+\u0002/g, () => `{${k++}}`));
  if (!HAS_HAN.test(key)) return null;
  if (key.replace(/\{\d+\}/g, '').trim() === '') return null;
  return key;
}

const files = walk(join(ROOT, 'web')).filter((f) => /\.(js|html|mjs)$/.test(f)).concat(['server/kb.py', 'server/app.py', 'server/tutor.py'].map((f) => join(ROOT, f)));
const seen = new Map();
for (const f of files) {
  const src = readFileSync(f, 'utf8');
  let lits;
  if (f.endsWith('.py')) lits = pyLiterals(src);
  else if (f.endsWith('.html')) {
    const body = src.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, (m) => { jsLiterals(m.replace(/^<script[^>]*>|<\/script>$/g, '')).forEach((x) => extra.push(x)); return ''; }).replace(/<style\b[\s\S]*?<\/style>/g, '').replace(/<!--[\s\S]*?-->/g, '');
    var extra = extra || [];
    lits = [body, ...extra];
  } else lits = jsLiterals(src);
  for (const lit of lits) {
    if (!CJK.test(lit)) continue;
    const ctx = norm(unesc(lit).replace(/\u0001\d+\u0002/g, '{…}')).slice(0, 400);
    for (const p of pieces(lit)) {
      const key = toKey(p);
      if (!key) continue;
      if (!seen.has(key)) seen.set(key, { key, file: relative(ROOT, f), ctx: f.endsWith('.html') ? '' : ctx });
    }
  }
}
process.stdout.write(JSON.stringify([...seen.values()], null, 1));
