// utils.js — small, dependency-free helpers
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
export const pad = (n) => String(n).padStart(2, '0');

export function debounce(fn, ms = 300) {
  let t;
  const wrapped = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  wrapped.flush = (...a) => { clearTimeout(t); fn(...a); };
  wrapped.cancel = () => clearTimeout(t);
  return wrapped;
}

export const clamp = (n, a, b) => Math.min(b, Math.max(a, n));

/* ---------- dates (all local, no timezone drift) ---------- */
export const isoOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const todayISO = () => isoOf(new Date());
export const parseISO = (s) => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, m - 1, d); };
export const addDays = (iso, n) => { const d = parseISO(iso); d.setDate(d.getDate() + n); return isoOf(d); };
export const diffDays = (a, b) => Math.round((parseISO(b) - parseISO(a)) / 86400000);
export const WEEK_CN = ['日', '一', '二', '三', '四', '五', '六'];
export const WEEK_FULL = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

export function fmtDateCN(iso) {
  if (!iso) return '';
  const d = parseISO(iso);
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}
export function fmtDateShort(iso) {
  if (!iso) return '';
  const d = parseISO(iso);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}
const WEEK_SHORT = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

/** 'YYYY-MM-DDTHH:mm[:ss]' (local) -> '12月1日 19:30' / '19:30:07' */
export function fmtWhen(at) {
  if (!at) return '';
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return String(at);
  const secs = /T\d{2}:\d{2}:\d{2}/.test(String(at));
  return `${d.getMonth() + 1}月${d.getDate()}日 ${pad(d.getHours())}:${pad(d.getMinutes())}`
    + (secs ? `:${pad(d.getSeconds())}` : '');
}

/** 只显示时刻，秒可选 */
export function fmtClock(at) {
  if (!at) return '';
  const secs = /T?\d{1,2}:\d{2}:\d{2}/.test(String(at)) || /^\d{2}:\d{2}:\d{2}$/.test(String(at));
  const d = String(at).includes('T') || String(at).includes('-') ? new Date(at) : null;
  if (d && !Number.isNaN(d.getTime())) {
    return `${pad(d.getHours())}:${pad(d.getMinutes())}${secs ? ':' + pad(d.getSeconds()) : ''}`;
  }
  return String(at).slice(0, secs ? 8 : 5);
}

/** value for <input type="datetime-local"> right now; seconds=true 时精确到秒 */
export function nowLocalValue(seconds = false) {
  const d = new Date();
  const base = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return seconds ? `${base}:${pad(d.getSeconds())}` : base;
}

/**
 * 封存时间的毫秒值。兼容只有日期的旧数据：只有日期时按那天的 00:00 算，
 * 和旧版 `sealedUntil > todayISO()` 的判断保持一致。
 */
export function sealMs(v) {
  if (!v) return 0;
  const s = String(v);
  if (s.length <= 10) {
    const d = parseISO(s.slice(0, 10));
    return Number.isNaN(d.getTime()) ? 0 : d.getTime();
  }
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? 0 : d.getTime();
}

/** 毫秒差 -> '3 天 04:12:33' / '04:12:33' */
export function countdown(ms) {
  const n = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(n / 86400);
  const h = Math.floor((n % 86400) / 3600);
  const m = Math.floor((n % 3600) / 60);
  const s = n % 60;
  return (d ? `${d} 天 ` : '') + `${pad(h)}:${pad(m)}:${pad(s)}`;
}

export function relTime(ts) {
  if (!ts) return '';
  const diff = Date.now() - ts;
  if (diff < 60000) return '刚刚';
  if (diff < 3600000) return `${Math.floor(diff / 60000)} 分钟前`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)} 小时前`;
  if (diff < 86400000 * 7) return `${Math.floor(diff / 86400000)} 天前`;
  return fmtDateShort(isoOf(new Date(ts)));
}
export function relDay(iso) {
  const d = diffDays(todayISO(), iso);
  if (d === 0) return '今天';
  if (d === 1) return '明天';
  if (d === -1) return '昨天';
  if (d < -1) return `逾期 ${-d} 天`;
  if (d < 7) return `${d} 天后`;
  return fmtDateShort(iso);
}

/* ---------- numbers ---------- */
const cny = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
export const num = (n) => cny.format(Number(n) || 0);
export const money = (n) => (Number(n) < 0 ? '-¥' : '¥') + num(Math.abs(Number(n) || 0));
export const sum = (arr, f) => arr.reduce((a, x) => a + (Number(f(x)) || 0), 0);

/* ---------- misc ---------- */
export function groupBy(arr, key) {
  const m = new Map();
  for (const x of arr) {
    const k = typeof key === 'function' ? key(x) : x[key];
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(x);
  }
  return m;
}
export function stripMd(s) {
  return String(s || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/<\/?(?:b|strong|i|em|u|s|del|strike|mark|sub|sup|code|blockquote|span|font|div|p|h[1-6]|br)\b[^>]*>/gi, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/@\[([^\]]*)\]\((?:note|journal|shelf|sticker):[^)]*\)/g, '$1')
    .replace(/\[\[([^\]]*)\]\]/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_~`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
export const initial = (s) => (String(s || '?').trim()[0] || '?').toUpperCase();

/** 只接受内联图片，防止有人把属性塞进 src 里。 */
export const isDataImage = (v) =>
  typeof v === 'string' && /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(v);

/** Resolve with `fallback` if `promise` takes longer than `ms`. Never rejects. */
export function withTimeout(promise, ms, fallback) {
  return Promise.race([
    Promise.resolve(promise).catch(() => fallback),
    new Promise((res) => setTimeout(() => res(fallback), ms)),
  ]);
}

export function safe(fn, fallback = '') {
  try { return fn(); } catch { return fallback; }
}
