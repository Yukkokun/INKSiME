// share.js — 把一条记录导出成自包含的 HTML，对方用口令打开
// 注意：本文件会被内联进单文件版，源码里不能出现「闭合 script 标签」的字面量，
// 否则整个内联脚本会被浏览器提前截断。所以用 CLOSE 拼接。
import { deriveKey, encryptJSON, randomB64, ITER } from './crypto.js';
import { esc } from './utils.js';

const CLOSE = '<' + '/script>';

const VIEWER_JS = `
const qs = (s) => document.querySelector(s);
function b64d(s) {
  const bin = atob(s); const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function xesc(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}
async function xderive(pw, salt, iters) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: b64d(salt), iterations: iters, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']
  );
}
async function xopen(pw) {
  const key = await xderive(pw, XDATA.salt, XDATA.iters);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64d(XDATA.payload.iv) }, key, b64d(XDATA.payload.ct));
  return JSON.parse(new TextDecoder().decode(pt));
}
function xrender(doc) {
  const body = String(doc.body || '')
    .split(/\\n{2,}/)
    .map((p) => '<p>' + xesc(p).replace(/\\n/g, '<br>') + '</p>')
    .join('');
  qs('#lock').hidden = true;
  qs('#doc').hidden = false;
  qs('#doc').innerHTML =
    '<h1>' + xesc(doc.title || '一条记录') + '</h1>' +
    '<div class="meta">' + new Date(doc.at || Date.now()).toLocaleDateString('zh-CN') + ' · 来自 INKSiME</div>' +
    body;
}
qs('#go').onclick = async () => {
  const pw = qs('#pw').value;
  if (!pw) return;
  qs('#err').textContent = '';
  qs('#go').disabled = true;
  qs('#go').textContent = '解开中…';
  try {
    xrender(await xopen(pw));
  } catch (e) {
    qs('#err').textContent = '口令不对，或者文件被改过。';
    qs('#go').disabled = false;
    qs('#go').textContent = '打开';
  }
};
qs('#pw').addEventListener('keydown', (e) => { if (e.key === 'Enter') qs('#go').click(); });
`;

/** Build a standalone HTML file whose content is encrypted with `passphrase`. */
export async function buildShareHtml({ title, body, passphrase, at }) {
  const salt = randomB64(16);
  const key = await deriveKey(passphrase, salt, ITER);
  const payload = await encryptJSON(key, { title: title || '一条记录', body: body || '', at: at || Date.now() });
  const data = { v: 1, salt, iters: ITER, payload };

  return `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<meta name="robots" content="noindex"/>
<title>${esc(title || '一条记录')} · INKSiME</title>
<style>
  :root{--paper:#f7f4ed;--ink:#191713;--ink2:#4c463c;--ink3:#8b8477;--line:#e0d9cc;--accent:#a8422a}
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;background:var(--paper);color:var(--ink);
    font-family:"Newsreader","Noto Serif SC","Songti SC",Georgia,serif;display:flex;align-items:center;justify-content:center;padding:32px 20px}
  .wrap{width:100%;max-width:620px}
  .brand{font-size:20px;letter-spacing:.02em;margin-bottom:28px}
  .dot{display:inline-block;width:.115em;height:.115em;border-radius:50%;background:var(--accent);
    vertical-align:.62em;margin-left:-.145em}
  #lock{background:#fffdf8;border:1px solid var(--line);padding:26px 24px;border-radius:3px}
  h2{font-size:20px;font-weight:400;margin:0 0 6px}
  p.hint{font-size:12.5px;color:var(--ink3);margin:0 0 18px;line-height:1.7}
  input{width:100%;border:0;border-bottom:1px solid var(--line);background:none;padding:8px 0;font:inherit;font-size:15px;outline:none}
  input:focus{border-color:var(--ink)}
  button{margin-top:18px;height:36px;padding:0 18px;border:1px solid var(--ink);background:var(--ink);color:var(--paper);
    border-radius:3px;font:inherit;font-size:13px;cursor:pointer}
  button:disabled{opacity:.6}
  #err{color:var(--accent);font-size:12.5px;margin-top:12px;min-height:1em}
  #doc h1{font-size:26px;font-weight:400;line-height:1.35;margin:0 0 8px;letter-spacing:-.01em}
  #doc .meta{font-size:11.5px;color:var(--ink3);letter-spacing:.06em;margin-bottom:22px;padding-bottom:14px;border-bottom:1px solid var(--line)}
  #doc p{font-size:15.5px;line-height:1.9;color:var(--ink2);margin:0 0 14px}
  footer{margin-top:34px;font-size:11px;color:var(--ink3);letter-spacing:.08em}
</style>
</head><body>
<div class="wrap">
  <div class="brand">INKS<span class="dot"></span>ME</div>

  <div id="lock">
    <h2>这是一条加密的记录</h2>
    <p class="hint">输入分享者给你的口令。文件本身已经加密，没有口令谁也读不出来。</p>
    <input id="pw" type="password" placeholder="口令" autocomplete="off" autofocus/>
    <button id="go">打开</button>
    <div id="err"></div>
  </div>

  <div id="doc" hidden></div>
  <footer>端到端加密 · 不经过任何服务器</footer>
</div>
<script>
const XDATA = ${JSON.stringify(data)};
${VIEWER_JS}
${CLOSE}
</body></html>`;
}

/** Trigger a download of the share file. */
export function downloadShare(html, name) {
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${(name || '分享').replace(/[\\/:*?"<>|]/g, '_')}.html`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}
