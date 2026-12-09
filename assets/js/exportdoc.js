// exportdoc.js — 把一篇笔记导出成自包含 HTML，或者直接打印 / 存 PDF。
// 不联网、不引外部字体；图片是 data URL，跟着文件走。

import { esc, fmtDateCN, isoOf } from './utils.js';
import { md } from './markdown.js';

const PAPER_CSS = `
:root{color-scheme:light}
*{box-sizing:border-box}
html,body{margin:0;padding:0}
body{
  background:#f7f4ed;color:#2a2620;
  font-family:"Noto Serif SC","Songti SC","STSong","SimSun",Georgia,serif;
  font-size:16px;line-height:1.9;-webkit-font-smoothing:antialiased;
}
.wrap{max-width:720px;margin:0 auto;padding:64px 28px 96px}
.kicker{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10px;letter-spacing:.18em;color:#8a8175}
h1.title{font-size:34px;line-height:1.3;font-weight:500;letter-spacing:-.02em;margin:10px 0 0}
.meta{margin-top:12px;padding-bottom:22px;border-bottom:1px solid #ddd5c7;font-size:11.5px;color:#7d7466}
.meta span+span{margin-left:14px}
.md{margin-top:28px}
.md h1,.md h2,.md h3,.md h4,.md h5,.md h6{font-family:inherit;font-weight:500;line-height:1.4;margin:1.5em 0 .5em;color:#1b1813}
.md h1{font-size:26px}.md h2{font-size:21px}.md h3{font-size:18px}.md h4{font-size:16px}.md h5{font-size:15px}.md h6{font-size:14px}
.md p{margin:0 0 .95em}
.md a{color:#a8382a;text-decoration:none;border-bottom:1px solid rgba(168,56,42,.28)}
.md ul,.md ol{padding-left:1.35em;margin:0 0 .95em}
.md li{margin:.2em 0}
.md li.task{list-style:none;margin-left:-1.15em}
.md .tbox{display:inline-block;width:11px;height:11px;border:1px solid #9a9184;border-radius:2px;margin-right:6px;vertical-align:-1px}
.md .tbox.on{background:#a8382a;border-color:#a8382a}
.md blockquote{border-left:2px solid #a8382a;margin:0 0 1em;padding:2px 0 2px 14px;color:#6f675a}
.md code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.88em;background:#efe9dd;padding:1px 5px;border-radius:2px}
.md pre{background:#efe9dd;padding:14px 16px;border-radius:3px;overflow-x:auto;margin:0 0 1em}
.md pre code{background:none;padding:0;font-size:12.5px;line-height:1.7}
.md table{border-collapse:collapse;width:100%;font-size:14px;margin:0 0 1em}
.md th,.md td{border:1px solid #ddd5c7;padding:6px 10px;text-align:left;vertical-align:top}
.md th{background:#efe9dd;font-weight:500}
.md hr{border:0;height:1px;background:#ddd5c7;margin:1.6em 0}
.md mark{background:#ffe9a8;color:inherit;padding:0 1px}
.md del{color:#7d7466}
.md img{max-width:100%;border-radius:2px;display:block;margin:10px 0}
.md .mention{color:#a8382a;border-bottom:1px dashed rgba(168,56,42,.4)}
.md .md-bq{border-left:2px solid #a8382a;padding-left:14px;margin:0 0 1em}
.md .md-bq blockquote{border:0;padding:0;margin:0;font-size:15px}
.md .md-bq cite{display:block;font-style:normal;font-size:12px;color:#7d7466;margin-top:6px}
.md .md-fn{margin-top:40px;padding-top:16px;border-top:1px solid #ddd5c7;font-size:13px;color:#5f574b}
.md .md-fn-h{font-size:10px;letter-spacing:.16em;color:#8a8175;margin-bottom:6px}
.md .md-fn ol{padding-left:1.4em}
.md .md-fnback{color:#8a8175;text-decoration:none}
.md .md-toc{border:1px solid #ddd5c7;border-radius:3px;background:#f0ebdf;padding:12px 16px;margin:0 0 1.4em;font-size:13px}
.md .md-toc-h{font-size:10px;letter-spacing:.16em;color:#8a8175;margin-bottom:4px}
.md .md-toc-i{display:block;color:#2a2620;border:0;padding:1px 0}
.md .md-toc-i.lv-2{padding-left:14px}.md .md-toc-i.lv-3{padding-left:28px}.md .md-toc-i.lv-4{padding-left:42px}
.md .md-callout{border:1px solid #ddd5c7;border-left:3px solid #a8382a;background:#f0ebdf;padding:10px 14px;border-radius:2px;margin:0 0 1em}
.md .md-callout-h{font-size:10px;letter-spacing:.14em;color:#a8382a;margin-bottom:2px}
.md dl{margin:0 0 1em}
.md dt{font-weight:600;color:#1b1813}
.md dd{margin:.2em 0 .8em 1.4em}
.md .md-math{font-family:ui-serif,Georgia,serif;background:#f0ebdf;padding:1px 5px;border-radius:2px}
.md .md-math.block{display:block;padding:14px 16px;margin:0 0 1em;text-align:center;font-size:17px}
.md .frac{display:inline-flex;flex-direction:column;vertical-align:middle;text-align:center;font-size:.9em;line-height:1.1}
.md .frac span:first-child{border-bottom:1px solid currentColor;padding:0 2px}
.md .sqrt{border-top:1px solid currentColor;padding:0 2px}
.md .tk-c{color:#8a8175;font-style:italic}
.md .tk-s{color:#3f6b4a}
.md .tk-n{color:#8a5a2b}
.md .tk-k{color:#2f4f86}
.md .tk-f{color:#7a4a8a}
.md .tk-t{color:#2f4f86}
.md .tk-v{color:#8a5a2b}
.md .tk-key{color:#a8382a}
.foot{margin-top:56px;padding-top:14px;border-top:1px solid #ddd5c7;font-size:10px;letter-spacing:.14em;color:#8a8175;font-family:ui-monospace,Menlo,monospace}
@media print{
  body{background:#fff}
  .wrap{max-width:none;padding:0}
  .md a{color:inherit;border-bottom:0}
  .md pre,.md code,.md .md-toc,.md .md-callout,.md th{background:#f4f1ea !important;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  h1.title{font-size:26px}
  .md h1,.md h2,.md h3{break-after:avoid}
  .md pre,.md table,.md blockquote,.md img{break-inside:avoid}
  @page{margin:20mm 18mm}
}
`;

function chips(tags) {
  return (tags || []).filter(Boolean).map((t) => `<span>#${esc(t)}</span>`).join('');
}

export function noteHtml({ title = '', body = '', tags = [], updated = Date.now(), created = 0 } = {}) {
  const when = fmtDateCN(isoOf(new Date(updated || Date.now())));
  const createdTxt = created ? fmtDateCN(isoOf(new Date(created))) : '';
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title || '一则笔记')}</title>
<style>${PAPER_CSS}</style></head><body>
<div class="wrap">
  <div class="kicker">INKSiME · NOTE</div>
  <h1 class="title">${esc(title || '无标题')}</h1>
  <div class="meta"><span>${esc(when)}</span>${createdTxt && createdTxt !== when ? `<span>始于 ${esc(createdTxt)}</span>` : ''}${chips(tags)}</div>
  <article class="md">${md(body)}</article>
  <div class="foot">INKSiME · ${esc(when)}</div>
</div>
</body></html>`;
}

export function downloadHtmlFile(html, name = 'note') {
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${String(name).replace(/[\\/:*?"<>|]/g, '_') || 'note'}.html`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}

/** 用隐藏 iframe 打印：不会把整个应用一起打进纸里。 */
export function printDoc(html) {
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none';
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  doc.open();
  doc.write(html);
  doc.close();
  const go = () => {
    try {
      frame.contentWindow.focus();
      frame.contentWindow.print();
    } catch { /* ignore */ }
    setTimeout(() => frame.remove(), 60000);
  };
  if (frame.contentWindow.document.readyState === 'complete') setTimeout(go, 120);
  else frame.onload = () => setTimeout(go, 120);
}
