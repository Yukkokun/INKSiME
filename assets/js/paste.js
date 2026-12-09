// paste.js — 粘贴时给两个选择：只留文字，或者保留（并清洗）格式。
// 从网页 / Word 粘进来的 HTML 先过一遍白名单，再决定是塞回富文本还是转成 Markdown。

import { esc } from './utils.js';
import { icon } from './icons.js';
import { sanitizeTag, cleanRichStyle } from './richtags.js';
import { insertRichHtml } from './mentions.js';

const BLOCK = new Set(['P', 'DIV', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'BLOCKQUOTE', 'UL', 'OL', 'LI', 'TABLE', 'THEAD', 'TBODY', 'TR', 'PRE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HR', 'FIGURE', 'FIGCAPTION']);

function attr(el, name) {
  return el.getAttribute ? (el.getAttribute(name) || '') : '';
}

function cleanUrl(u) {
  const s = String(u || '').trim();
  if (/^(https?:\/\/|mailto:)/i.test(s)) return s;
  if (/^data:image\//i.test(s)) return s;
  if (/^\/(?!\/)/.test(s) || /^#/.test(s)) return s;
  return '';
}

function styleOf(el) {
  return el.style || {};
}

/** Word 常用 <span style="font-weight:700"> 而不是 <b>，这里补回来。 */
function inlineWrap(el, html) {
  if (!html) return '';
  let out = html;
  const st = styleOf(el);
  const weight = String(st.fontWeight || '').toLowerCase();
  if (weight === 'bold' || Number(weight) >= 600) out = `<b>${out}</b>`;
  if (String(st.fontStyle || '').toLowerCase() === 'italic') out = `<i>${out}</i>`;
  if (/underline/.test(String(st.textDecoration || st.textDecorationLine || ''))) out = `<u>${out}</u>`;
  return out;
}

function isBold(el) {
  const st = styleOf(el);
  const weight = String(st.fontWeight || '').toLowerCase();
  return weight === 'bold' || Number(weight) >= 600;
}

/* ---------- HTML -> 混合富文本 ---------- */

function hybridWalk(node, ctx) {
  let out = '';
  for (const child of node.childNodes) {
    if (child.nodeType === 3) {
      out += esc(child.nodeValue.replace(/\u00a0/g, ' '));
      continue;
    }
    if (child.nodeType !== 1) continue;
    const el = child;
    const tag = el.tagName;
    if (tag === 'BR') { out += '<br>'; continue; }
    if (tag === 'IMG') {
      const src = cleanUrl(attr(el, 'src'));
      if (src) {
        const w = Math.round(Number(attr(el, 'width')) || 0);
        out += `<img class="rich-img" src="${esc(src)}" alt=""${w > 0 ? ` data-w="${Math.min(2000, w)}" style="width:${Math.min(2000, w)}px"` : ''}>`;
      }
      continue;
    }
    const inner = hybridWalk(el, ctx);
    if (/^H[1-6]$/.test(tag)) {
      out += `\n<h${tag[1]}>${inner}</h${tag[1]}>\n`;
      continue;
    }
    if (tag === 'BLOCKQUOTE') { out += `\n<blockquote>${inner}</blockquote>\n`; continue; }
    if (tag === 'UL' || tag === 'OL') {
      const start = tag === 'OL' ? Number(attr(el, 'start')) || 1 : 0;
      let list = `<${tag.toLowerCase()}${start > 1 ? ` start="${start}"` : ''}>`;
      for (const li of el.children) {
        if (li.tagName !== 'LI') continue;
        list += `<li>${hybridWalk(li, ctx)}</li>`;
      }
      out += `\n${list}</${tag.toLowerCase()}>\n`;
      continue;
    }
    if (tag === 'TABLE') {
      out += `\n\n${tableToMd(el)}\n\n`;
      continue;
    }
    if (tag === 'PRE') {
      const code = el.textContent.replace(/\n+$/, '');
      out += `\n<pre>${esc(code)}</pre>\n`;
      continue;
    }
    if (tag === 'HR') { out += '\n---\n'; continue; }
    if (/^(B|STRONG)$/.test(tag)) { out += `<b>${inner}</b>`; continue; }
    if (/^(I|EM)$/.test(tag)) { out += `<i>${inner}</i>`; continue; }
    if (tag === 'U') { out += `<u>${inner}</u>`; continue; }
    if (/^(S|DEL|STRIKE)$/.test(tag)) { out += `<s>${inner}</s>`; continue; }
    if (tag === 'MARK') { out += `<mark>${inner}</mark>`; continue; }
    if (tag === 'CODE') { out += `<code>${inner}</code>`; continue; }
    if (tag === 'SUP') { out += `<sup>${inner}</sup>`; continue; }
    if (tag === 'SUB') { out += `<sub>${inner}</sub>`; continue; }
    if (tag === 'A') {
      const href = cleanUrl(attr(el, 'href'));
      out += href ? `<a href="${esc(href)}">${inner}</a>` : inner;
      continue;
    }
    if (tag === 'FONT') {
      const st = cleanRichStyle('', {
        color: attr(el, 'color') || '',
        'font-size': attr(el, 'size') ? '' : '',
      });
      out += st ? `<span style="${st}">${inner}</span>` : inner;
      continue;
    }
    if (tag === 'SPAN') {
      const st = cleanRichStyle(attr(el, 'style') || '');
      const wrapped = inlineWrap(el, inner);
      out += st && !isBold(el) ? `<span style="${st}">${wrapped}</span>` : wrapped;
      continue;
    }
    if (BLOCK.has(tag)) {
      out += `${/^(P|DIV|LI|SECTION|ARTICLE|HEADER|FOOTER|FIGURE|FIGCAPTION)$/.test(tag) ? '<br>' : ''}${inner}`;
      continue;
    }
    out += inner;
  }
  return out;
}

function tableToMd(table) {
  const rows = [...table.querySelectorAll('tr')];
  if (!rows.length) return '';
  const cells = (tr) => [...tr.children].filter((c) => /^(TD|TH)$/.test(c.tagName))
    .map((c) => c.textContent.replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim());
  const head = cells(rows[0]);
  const width = Math.max(head.length, ...rows.map((r) => cells(r).length));
  const pad = (arr) => arr.concat(Array(Math.max(0, width - arr.length)).fill(''));
  const line = (arr) => `| ${pad(arr).join(' | ')} |`;
  const body = rows.slice(1).map((r) => line(cells(r))).join('\n');
  return `${line(head)}\n| ${Array(width).fill('---').join(' | ')} |${body ? `\n${body}` : ''}`;
}

/* ---------- HTML -> Markdown ---------- */

function mdEscape(s) {
  return String(s || '').replace(/[\\`*_[\]<>]/g, (c) => `\\${c}`);
}

function mdWalk(node, ctx) {
  let out = '';
  for (const child of node.childNodes) {
    if (child.nodeType === 3) {
      const t = child.nodeValue.replace(/\u00a0/g, ' ').replace(/[ \t\r\n]+/g, ' ');
      if (t.trim() || out.endsWith(' ')) out += mdEscape(t);
      else if (t && !out.endsWith(' ')) out += ' ';
      continue;
    }
    if (child.nodeType !== 1) continue;
    const el = child;
    const tag = el.tagName;
    if (tag === 'BR') { out += '  \n'; continue; }
    if (tag === 'IMG') {
      const src = cleanUrl(attr(el, 'src'));
      if (src) out += `![${mdEscape(attr(el, 'alt'))}](${src})`;
      continue;
    }
    if (/^H[1-6]$/.test(tag)) {
      out += `\n\n${'#'.repeat(Number(tag[1]))} ${mdWalk(el, ctx).trim()}\n\n`;
      continue;
    }
    if (tag === 'BLOCKQUOTE') {
      const inner = mdWalk(el, ctx).trim().split('\n').map((l) => `> ${l}`).join('\n');
      out += `\n\n${inner}\n\n`;
      continue;
    }
    if (tag === 'UL' || tag === 'OL') {
      const ordered = tag === 'OL';
      let n = ordered ? Number(attr(el, 'start')) || 1 : 1;
      let block = '';
      for (const li of el.children) {
        if (li.tagName !== 'LI') continue;
        const body = mdWalk(li, ctx).trim().replace(/\n{2,}/g, '\n');
        block += `${ordered ? `${n}.` : '-'} ${body.replace(/\n/g, '\n   ')}\n`;
        n++;
      }
      out += `\n\n${block}\n`;
      continue;
    }
    if (tag === 'TABLE') { out += `\n\n${tableToMd(el)}\n\n`; continue; }
    if (tag === 'PRE') { out += `\n\n\`\`\`\n${el.textContent.replace(/\n+$/, '')}\n\`\`\`\n\n`; continue; }
    if (tag === 'HR') { out += '\n\n---\n\n'; continue; }
    if (tag === 'CODE') { out += `\`${el.textContent.replace(/`/g, '\\`')}\``; continue; }
    if (/^(B|STRONG)$/.test(tag)) { out += `**${mdWalk(el, ctx)}**`; continue; }
    if (/^(I|EM)$/.test(tag)) { out += `*${mdWalk(el, ctx)}*`; continue; }
    if (tag === 'U') { out += `<u>${mdWalk(el, ctx)}</u>`; continue; }
    if (/^(S|DEL|STRIKE)$/.test(tag)) { out += `~~${mdWalk(el, ctx)}~~`; continue; }
    if (tag === 'MARK') { out += `==${mdWalk(el, ctx)}==`; continue; }
    if (tag === 'SUP') { out += `^${mdWalk(el, ctx)}^`; continue; }
    if (tag === 'SUB') { out += `~${mdWalk(el, ctx)}~`; continue; }
    if (tag === 'A') {
      const href = cleanUrl(attr(el, 'href'));
      const text = mdWalk(el, ctx).trim();
      out += href ? `[${text || href}](${href})` : text;
      continue;
    }
    if (tag === 'SPAN') {
      const st = styleOf(el);
      const weight = String(st.fontWeight || '').toLowerCase();
      let inner = mdWalk(el, ctx);
      if (weight === 'bold' || Number(weight) >= 600) inner = `**${inner}**`;
      if (String(st.fontStyle || '').toLowerCase() === 'italic') inner = `*${inner}*`;
      if (/underline/.test(String(st.textDecoration || ''))) inner = `<u>${inner}</u>`;
      out += inner;
      continue;
    }
    if (/^(P|DIV|SECTION|ARTICLE|HEADER|FOOTER|FIGURE|FIGCAPTION|LI)$/.test(tag)) {
      out += `\n${mdWalk(el, ctx).trim()}\n`;
      continue;
    }
    out += mdWalk(el, ctx);
  }
  return out;
}

export function htmlToMarkdown(html) {
  const host = document.createElement('div');
  host.innerHTML = String(html || '');
  host.querySelectorAll('style,script,meta,link,title,o\\:p').forEach((n) => n.remove());
  const body = host.querySelector('body') || host;
  return mdWalk(body, {})
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function htmlToHybrid(html) {
  const host = document.createElement('div');
  host.innerHTML = String(html || '');
  host.querySelectorAll('style,script,meta,link,title,o\\:p').forEach((n) => n.remove());
  const body = host.querySelector('body') || host;
  let out = hybridWalk(body, {});
  out = out.replace(/(<br>\s*){3,}/g, '<br><br>').replace(/^(<br>\s*)+|<br>\s*$/g, '');
  // 再过一遍白名单：粘贴来源不可信
  const tpl = document.createElement('template');
  tpl.innerHTML = out;
  const clean = (node) => {
    [...node.childNodes].forEach((n) => {
      if (n.nodeType !== 1) return;
      if (n.tagName === 'IMG') {
        if (!cleanUrl(n.getAttribute('src'))) n.remove();
        return;
      }
      const tag = n.tagName === 'P' ? 'DIV' : n.tagName;
      if (tag === 'HR') return;
      const open = `<${tag.toLowerCase()}${n.getAttribute('style') ? ` style="${n.getAttribute('style')}"` : ''}>`;
      const safeOpen = sanitizeTag(open);
      if (!safeOpen) {
        // 不认识的标签：拆掉标签留文字
        const frag = document.createDocumentFragment();
        while (n.firstChild) frag.appendChild(n.firstChild);
        n.replaceWith(frag);
        clean(node);
        return;
      }
      clean(n);
    });
  };
  clean(tpl.content);
  return tpl.innerHTML;
}

/* ---------- 小选择框 ---------- */

let ppPop = null;

function closePpPop() {
  if (ppPop) { ppPop.remove(); ppPop = null; }
}

export function askPasteMode(x, y, { markdown = false } = {}) {
  closePpPop();
  return new Promise((resolve) => {
    ppPop = document.createElement('div');
    ppPop.className = 'paste-pop';
    ppPop.innerHTML = `
      <div class="pp-h">${icon('paste', 12)}<span>粘贴</span></div>
      <button type="button" data-p="text">${icon('notes', 13)}<b>只留文字</b><em>丢掉字体和标题</em></button>
      <button type="button" data-p="format">${icon('mark', 13)}<b>${markdown ? '转成 Markdown' : '保留格式'}</b><em>${markdown ? '标题、列表、粗体变成 md 语法' : '标题、粗体、列表、引用'}</em></button>
      <button type="button" class="pp-x" aria-label="取消">取消</button>`;
    document.body.appendChild(ppPop);
    const w = ppPop.offsetWidth || 240;
    const h = ppPop.offsetHeight || 160;
    ppPop.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, x))}px`;
    ppPop.style.top = `${Math.max(8, Math.min(window.innerHeight - h - 8, y))}px`;
    const done = (v) => {
      document.removeEventListener('keydown', onKey, true);
      closePpPop();
      resolve(v);
    };
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); done(''); } };
    document.addEventListener('keydown', onKey, true);
    ppPop.querySelectorAll('[data-p]').forEach((b) => { b.onclick = () => done(b.dataset.p); });
    ppPop.querySelector('.pp-x').onclick = () => done('');
  });
}

function caretPoint() {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return { x: window.innerWidth / 2, y: 120 };
  const r = sel.getRangeAt(0).cloneRange();
  r.collapse(false);
  const rect = r.getBoundingClientRect();
  if (!rect || (!rect.width && !rect.height)) return { x: window.innerWidth / 2, y: 120 };
  return { x: rect.left, y: rect.bottom + 8 };
}

/* ---------- 绑定 ---------- */

export function attachRichPaste(el, { onChange } = {}) {
  el.addEventListener('paste', async (e) => {
    const cd = e.clipboardData;
    if (!cd) return;
    const html = cd.getData('text/html');
    const text = cd.getData('text/plain');
    if (!html || !text) {
      if (text != null) {
        e.preventDefault();
        el.focus();
        document.execCommand('insertText', false, text);
        onChange?.();
      }
      return;
    }
    e.preventDefault();
    const rich = /<(h[1-6]|p|div|ul|ol|li|table|blockquote|b|strong|i|em|pre)\b/i.test(html);
    if (!rich) {
      el.focus();
      document.execCommand('insertText', false, text);
      onChange?.();
      return;
    }
    const p = caretPoint();
    const mode = await askPasteMode(p.x, p.y);
    if (!mode) return;
    el.focus();
    if (mode === 'text') {
      document.execCommand('insertText', false, text);
    } else {
      const clean = htmlToHybrid(html);
      if (clean) insertRichHtml(el, clean);
      else document.execCommand('insertText', false, text);
    }
    onChange?.();
  });
}

export function attachMdPaste(ta, { onChange } = {}) {
  ta.addEventListener('paste', async (e) => {
    const cd = e.clipboardData;
    if (!cd) return;
    const html = cd.getData('text/html');
    const text = cd.getData('text/plain');
    if (!html || !text) return;
    const rich = /<(h[1-6]|p|div|ul|ol|li|table|blockquote|b|strong|i|em|pre)\b/i.test(html);
    if (!rich) return;
    e.preventDefault();
    const p = caretPoint();
    const mode = await askPasteMode(p.x, p.y, { markdown: true });
    if (!mode) return;
    const insert = mode === 'format' ? htmlToMarkdown(html) : text;
    const s = ta.selectionStart;
    const t = ta.selectionEnd;
    ta.setRangeText(insert, s, t, 'end');
    onChange?.();
  });
}
