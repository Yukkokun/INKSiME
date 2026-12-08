// markdown.js — a deliberately small renderer (no HTML passthrough, ever)
import { esc } from './utils.js';

function inline(s) {
  let t = esc(s);
  t = t.replace(/`([^`]+)`/g, (_, a) => `<code>${a}</code>`);
  t = t.replace(/@\[([^\]\n]{0,160})\]\((note|journal|shelf|sticker):([^)\s@]+)(?:@(\d{10,}))?\)/g,
    (_, txt, kind, id, at) => `<a class="mention" data-mk="${kind}" data-mid="${id}"${at ? ` data-at="${at}"` : ''}>${txt}</a>`);
  t = t.replace(/\[\[([^\]\n]{1,80})\]\]/g, (_, ttl) => `<a class="wiki" data-wiki="${ttl}">${ttl}</a>`);
  t = t.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (m, alt, src) =>
    /^(data:image\/|https?:\/\/)/i.test(src) ? `<img src="${src}" alt="${alt}" loading="lazy">` : m
  );
  t = t.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, txt, href) =>
    /^(https?:\/\/|mailto:|\/|#)/i.test(href) ? `<a href="${href}" target="_blank" rel="noopener noreferrer">${txt}</a>` : m
  );
  t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  t = t.replace(/(^|[^*\w])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  t = t.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  return t;
}

export function md(src) {
  if (!src) return '';
  const lines = String(src).replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let i = 0;
  let list = null;
  let buf = [];

  const flushP = () => {
    if (buf.length) { out.push(`<p>${inline(buf.join(' '))}</p>`); buf = []; }
  };
  const closeList = () => { if (list) { out.push(`</${list}>`); list = null; } };

  while (i < lines.length) {
    const line = lines[i];

    if (/^\s*```/.test(line)) {
      flushP(); closeList();
      const code = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) { code.push(lines[i]); i++; }
      i++;
      out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`);
      continue;
    }

    if (/^\s*$/.test(line)) { flushP(); closeList(); i++; continue; }

    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) {
      flushP(); closeList();
      const n = h[1].length;
      out.push(`<h${n}>${inline(h[2].trim())}</h${n}>`);
      i++; continue;
    }

    if (/^\s*>\s?/.test(line)) {
      flushP(); closeList();
      const q = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) { q.push(lines[i].replace(/^\s*>\s?/, '')); i++; }
      out.push(`<blockquote>${md(q.join('\n'))}</blockquote>`);
      continue;
    }

    if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
      flushP();
      const ordered = /^\s*\d+[.)]\s+/.test(line);
      const type = ordered ? 'ol' : 'ul';
      if (list && list !== type) closeList();
      if (!list) { out.push(`<${type}>`); list = type; }
      out.push(`<li>${inline(line.replace(/^\s*([-*+]|\d+[.)])\s+/, ''))}</li>`);
      i++; continue;
    }

    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { flushP(); closeList(); out.push('<hr/>'); i++; continue; }

    buf.push(line.trim());
    i++;
  }
  flushP(); closeList();
  return out.join('\n');
}
