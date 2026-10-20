// 与后端的全部通信。后端不可用时实验照常进行（离线模式），事件暂存在本地、恢复后补传。

// 相对路径：部署在子路径（如 /vlab/）下也能找到自己的后端，而不会打到同域的其他系统
const BASE = (window.VLAB_API_BASE || '.') + '/api';
const pending = [];
let online = true;

async function post(path, body, timeoutMs = 8000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctl.signal });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error || r.statusText); e.status = r.status; e.body = j; throw e; }
    online = true;
    return j;
  } finally { clearTimeout(t); }
}

export async function startSession() {
  const q = new URLSearchParams(location.search);
  // ticket 是 Base64，可能含 "+"；URLSearchParams 会把 "+" 解成空格，所以从原始查询串里取，只做百分号解码
  const m = /(?:^|[?&])ticket=([^&#]*)/.exec(location.search);
  let ticket = null;
  if (m) { try { ticket = decodeURIComponent(m[1]); } catch { ticket = m[1]; } }
  const body = { ticket, name: q.get('name') || null };
  try {
    return await post('/session', body);
  } catch (e) {
    if (e.status === 503) return { queued: true, ...e.body };
    online = false;
    return { sid: 'local-' + Math.random().toString(36).slice(2, 10), user: { name: '访客（离线）' }, offline: true };
  }
}

export function logEvent(sid, type, payload) {
  pending.push({ sid, type, payload, at: new Date().toISOString() });
  flush();
}

let flushing = false;
async function flush() {
  if (flushing || !pending.length || String(pending[0].sid).startsWith('local-')) return;
  flushing = true;
  try {
    while (pending.length) {
      await post('/event', pending[0]);
      pending.shift();
    }
  } catch { online = false; setTimeout(flush, 15000); }
  finally { flushing = false; }
}

export async function askAI(payload) {
  try { return await post('/ai', { ...payload, context: { ...(payload.context || {}), lang: window.VLAB_LANG === 'en' ? 'en' : 'zh' } }, 150000); } catch { return null; }
}

export async function submitReport(payload) {
  return post('/report', payload, 30000);
}

export const isOnline = () => online;
