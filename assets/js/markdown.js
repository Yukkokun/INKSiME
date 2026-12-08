// markdown.js — 一个小而稳的 Markdown 渲染器。
//
// 除了常用的块级语法（1-6 级标题、setext 标题、列表/任务列表/嵌套列表、引用、
// 代码块、表格、分隔线、整段引用），还放行一小撮白名单内联 HTML：
// 右键排版产生的字号 / 颜色 / 底色 / 对齐 / 标题，靠 richtags.js 统一清洗。
// 别的 HTML 一律当纯文本转义，永远不做完整 HTML 透传。
import { esc, stripMd } from './utils.js';
import { find, list } from './store.js';
import { sanitizeTag } from './richtags.js';

/* 整段引用：@![显示](kind:id@ms)，独占一段。摘一段原文 + 出处，点出处跳转。 */
function blockQuoteHtml(kind, id, display, at) {
  let text = '';
  if (kind === 'note') text = (find('notes', id) || {}).body || '';
  else if (kind === 'journal') text = ((list('journal').find((x) => x.date === id)) || {}).body || '';
  else if (kind === 'shelf') text = (find('shelf', id) || {}).note || '';
  const plain = stripMd(text).replace(/\s+/g, ' ').trim().slice(0, 240);
  return `<div class="md-bq" data-mk="${kind}" data-mid="${esc(id)}">
    ${plain ? `<blockquote>${esc(plain)}${plain.length >= 240 ? '…' : ''}</blockquote>` : ''}
    <cite><a class="mention" data-mk="${kind}" data-mid="${esc(id)}"${at ? ` data-at="${at}"` : ''}>${esc(display)}</a></cite>
  </div>`;
}

/* 白名单标签先换成占位符，等 Markdown 规则处理完再放回去，
   这样 **粗体** 之类的替换不会把标签里的属性改坏。 */
const STASH_RE = /\u0001(\d+)\u0001/g;

function stashTags(src) {
  const saved = [];
  const text = String(src || '').replace(/<\/?[a-zA-Z][a-zA-Z0-9]*(?:"[^"]*"|'[^']*'|[^<>"'])*>/g, (raw) => {
    const safe = sanitizeTag(raw);
    if (!safe) return raw;      // 不合法：原样留着，后面 esc 会把它显示成文字
    saved.push(safe);
    return `\u0001${saved.length - 1}\u0001`;
  });
  return { text, saved };
}

function inline(src) {
  const { text, saved } = stashTags(src);
  let t = esc(text);
  t = t.replace(/`([^`\n]+)`/g, (_, a) => `<code>${a}</code>`);
  t = t.replace(/@\[([^\]\n]{0,160})\]\((note|journal|shelf|sticker):([^)\s@]+)(?:@(\d{10,}))?\)/g,
    (_, txt, kind, id, at) => `<a class="mention" data-mk="${kind}" data-mid="${id}"${at ? ` data-at="${at}"` : ''}>${txt}</a>`);
  t = t.replace(/\[\[([^\]\n]{1,80})\]\]/g, (_, ttl) => `<a class="wiki" data-wiki="${ttl}">${ttl}</a>`);
  t = t.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (m, alt, src2) =>
    /^(data:image\/|https?:\/\/)/i.test(src2) ? `<img src="${src2}" alt="${alt}" loading="lazy">` : m
  );
  t = t.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, txt, href) =>
    /^(https?:\/\/|mailto:|\/|#)/i.test(href) ? `<a href="${href}" target="_blank" rel="noopener noreferrer">${txt}</a>` : m
  );
  t = t.replace(/==([^=\n]+)==/g, '<mark>$1</mark>');
  t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  t = t.replace(/__([^_]+)__/g, '<strong>$1</strong>');
  t = t.replace(/(^|[^*\w])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  t = t.replace(/(^|[^_\w])_([^_\n]+)_/g, '$1<em>$2</em>');
  t = t.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  t = t.replace(STASH_RE, (_, i) => saved[Number(i)] || '');
  return t;
}

/** 给标题/大纲用：去掉标签、引用 token、图片和强调符号，只留可读文字。 */
export function plainInline(src) {
  return String(src || '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/@!?\[([^\]\n]{0,160})\]\((?:note|journal|shelf|sticker):[^)]*\)/g, '$1')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/[*_~`#>|]/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function listCells(line) {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((s) => s.trim());
}

function listHtml(items) {
  const build = (start, indent) => {
    const type = items[start].type;
    let html = `<${type}>`;
    let i = start;
    while (i < items.length && items[i].indent >= indent) {
      const it = items[i];
      if (it.indent > indent || it.type !== type) break;
      const inner = it.task === null ? inline(it.text)
        : `<span class="tbox${it.task ? ' on' : ''}" aria-hidden="true"></span>${inline(it.text)}`;
      let body = inner;
      i++;
      if (i < items.length && items[i].indent > indent) {
        const [sub, ni] = build(i, items[i].indent);
        body += sub;
        i = ni;
      }
      html += `<li${it.task === null ? '' : ' class="task"'}>${body}</li>`;
    }
    return [html + `</${type}>`, i];
  };
  return build(0, items[0].indent)[0];
}

export function md(src) {
  if (!src) return '';
  const lines = String(src).replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let i = 0;
  const buf = [];

  const flushP = () => {
    if (buf.length) { out.push(`<p>${inline(buf.join(' '))}</p>`); buf.length = 0; }
  };

  while (i < lines.length) {
    const line = lines[i];

    if (/^\s*```/.test(line)) {
      flushP();
      const lang = (line.replace(/^\s*```/, '').trim() || '').slice(0, 14);
      const code = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) { code.push(lines[i]); i++; }
      i++;
      out.push(`<pre class="md-code"${lang ? ` data-lang="${esc(lang)}"` : ''}><code>${esc(code.join('\n'))}</code></pre>`);
      continue;
    }

    if (/^\s*$/.test(line)) { flushP(); i++; continue; }

    // 写成 HTML 的标题（右键"标题"会存成这种）
    const hTag = /^\s*<h([1-6])(?:\s[^>]*)?>(.*?)<\/h\1>\s*$/i.exec(line);
    if (hTag) {
      flushP();
      out.push(`<h${hTag[1]}>${inline(hTag[2])}</h${hTag[1]}>`);
      i++; continue;
    }

    // 排版存下来的引用块：<blockquote>…</blockquote>，可能占多行
    if (/^\s*<blockquote(?:\s[^>]*)?>/i.test(line)) {
      flushP();
      const open = line.match(/^\s*<blockquote(?:\s[^>]*)?>/i)[0];
      const inner = [line.slice(open.length)];
      while (!/<\/blockquote>\s*$/i.test(inner[inner.length - 1]) && i + 1 < lines.length) {
        i++;
        inner.push(lines[i]);
      }
      const bodyTxt = inner.join('\n').replace(/<\/blockquote>\s*$/i, '');
      out.push(`<blockquote>${inline(bodyTxt).replace(/\n/g, '<br>')}</blockquote>`);
      i++; continue;
    }

    // 对齐段落：<div style="text-align:center">…</div>，可能占多行
    if (/^\s*<div(?:\s[^>]*)?>/i.test(line)) {
      flushP();
      const open = line.match(/^\s*<div(\s[^>]*)?>/i)[0];
      const alignM = /text-align:\s*(left|center|right|justify)/i.exec(open)
        || /align\s*=\s*["']?(left|center|right|justify)/i.exec(open);
      const align = alignM ? alignM[1].toLowerCase() : '';
      const inner = [line.slice(open.length)];
      while (!/<\/div>\s*$/i.test(inner[inner.length - 1]) && i + 1 < lines.length) {
        i++;
        inner.push(lines[i]);
      }
      const bodyTxt = inner.join('\n').replace(/<\/div>\s*$/i, '');
      out.push(`<div class="md-al" style="text-align:${align || 'left'}">${inline(bodyTxt).replace(/\n/g, '<br>')}</div>`);
      i++; continue;
    }

    const atx = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (atx) {
      flushP();
      const n = atx[1].length;
      out.push(`<h${n}>${inline(atx[2])}</h${n}>`);
      i++; continue;
    }

    // setext：下一行是 === 或 ---
    if (line.trim() && i + 1 < lines.length && /^\s*(=+|-{2,})\s*$/.test(lines[i + 1])
        && !/^\s*([-*+]|\d+[.)]|\||>|<)/.test(line)) {
      flushP();
      const n = /^\s*=/.test(lines[i + 1]) ? 1 : 2;
      out.push(`<h${n}>${inline(line.trim())}</h${n}>`);
      i += 2; continue;
    }

    if (/^\s*>\s?/.test(line)) {
      flushP();
      const q = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) { q.push(lines[i].replace(/^\s*>\s?/, '')); i++; }
      out.push(`<blockquote>${md(q.join('\n'))}</blockquote>`);
      continue;
    }

    // 表格：表头 + |---| 分隔行
    if (/\|/.test(line) && i + 1 < lines.length) {
      const head = listCells(line);
      const sep = listCells(lines[i + 1]);
      if (head.length > 1 && sep.length >= head.length && sep.every((c) => /^:?-{2,}:?$/.test(c))) {
        flushP();
        const full = sep.length === head.length ? sep : head.map((_, k) => sep[k] || '---');
        const align = full.map((c) => (c.startsWith(':') && c.endsWith(':') ? 'center'
          : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : ''));
        const cell = (tag, txt, k) => `<${tag}${align[k] ? ` style="text-align:${align[k]}"` : ''}>${inline(txt)}</${tag}>`;
        i += 2;
        const rows = [];
        while (i < lines.length && /\|/.test(lines[i]) && lines[i].trim()) {
          const cells = listCells(lines[i]);
          rows.push(`<tr>${head.map((_, k) => cell('td', cells[k] || '', k)).join('')}</tr>`);
          i++;
        }
        out.push(`<div class="md-table-wrap"><table><thead><tr>${head.map((c, k) => cell('th', c, k)).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`);
        continue;
      }
    }

    if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
      flushP();
      const items = [];
      while (i < lines.length) {
        const m = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(lines[i]);
        if (!m) break;
        const task = /^\[([ xX])\]\s+(.*)$/.exec(m[3]);
        items.push({
          indent: m[1].replace(/\t/g, '    ').length,
          type: /^[-*+]$/.test(m[2]) ? 'ul' : 'ol',
          task: task ? task[1].toLowerCase() === 'x' : null,
          text: task ? task[2] : m[3],
        });
        i++;
      }
      out.push(listHtml(items));
      continue;
    }

    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { flushP(); out.push('<hr/>'); i++; continue; }

    const bq = /^\s*@!\[([^\]\n]{0,160})\]\((note|journal|shelf|sticker):([^)@\s]+)(?:@(\d{10,}))?\)\s*$/.exec(line);
    if (bq) {
      flushP();
      out.push(blockQuoteHtml(bq[2], bq[3], bq[1], bq[4]));
      i++; continue;
    }

    buf.push(line.trim());
    i++;
  }
  flushP();
  return out.join('\n');
}

/**
 * 大纲：从正文里找出所有标题，返回 [{ level, text, index }]。
 * index 是行号，Markdown 模式下点大纲可以直接把光标送到那一行。
 * 支持 1-6 级 # 标题、setext 标题、以及右键排版存下来的 <h1>-<h6>；
 * 代码块里的 # 不算标题。
 */
export function outlineOf(src) {
  const lines = String(src || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let fence = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```/.test(line)) { fence = !fence; continue; }
    if (fence) continue;
    const hTag = /^\s*<h([1-6])(?:\s[^>]*)?>(.*?)<\/h\1>\s*$/i.exec(line);
    if (hTag) {
      const text = plainInline(hTag[2]);
      if (text) out.push({ level: Number(hTag[1]), text, index: i });
      continue;
    }
    const atx = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (atx) {
      const text = plainInline(atx[2]);
      if (text) out.push({ level: atx[1].length, text, index: i });
      continue;
    }
    if (line.trim() && i + 1 < lines.length && /^\s*(=+|-{2,})\s*$/.test(lines[i + 1])
        && !/^\s*([-*+]|\d+[.)]|\||>|<)/.test(line)) {
      const text = plainInline(line);
      if (text) out.push({ level: /^\s*=/.test(lines[i + 1]) ? 1 : 2, text, index: i });
      i++;
    }
  }
  return out;
}
