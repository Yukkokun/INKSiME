// markdown.js — 一份尽量完整的 Markdown 渲染器。
//
// 覆盖 CommonMark 常用块/行内语法，外加 GFM 的表格、任务列表、删除线、自动链接，
// 以及笔记里常用的脚注、定义列表、高亮、上下标、数学公式、提示块、[TOC]。
// 安全边界：所有文字先转义；唯一放行的是 richtags.js 里的白名单排版标签。
import { esc, stripMd } from './utils.js';
import { find, list } from './store.js';
import { sanitizeTag } from './richtags.js';
import { highlightCode } from './codehl.js';

/* ---------- 整段引用 token（应用自己的语法，不是 Markdown） ---------- */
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

/* ---------- 小工具 ---------- */
const URL_OK = /^(https?:\/\/|mailto:|\/|#|\.\/|\.\.\/)/i;

function countRun(s, i, ch) {
  let n = 0;
  while (s[i + n] === ch) n++;
  return n;
}

function findRun(s, from, len, ch) {
  const needle = ch.repeat(len);
  let i = from;
  while (i < s.length) {
    const hit = s.indexOf(needle, i);
    if (hit < 0) return -1;
    if (s[hit - 1] !== '\\' && s[hit + len] !== ch) return hit;
    i = hit + len;
  }
  return -1;
}

function matchBracket(s, i) {
  let depth = 0;
  for (let j = i; j < s.length; j++) {
    if (s[j] === '\\') { j++; continue; }
    if (s[j] === '[') depth++;
    else if (s[j] === ']') { depth--; if (!depth) return j; }
  }
  return -1;
}

function matchParen(s, i) {
  let depth = 0;
  for (let j = i; j < s.length; j++) {
    if (s[j] === '\\') { j++; continue; }
    if (s[j] === '(') depth++;
    else if (s[j] === ')') { depth--; if (!depth) return j; }
  }
  return -1;
}

function parseUrlTitle(raw) {
  let body = String(raw || '').trim();
  let title = '';
  const tm = /^(.*?)\s+(?:"([^"]*)"|'([^']*)'|\(([^)]*)\))$/.exec(body);
  if (tm) { body = tm[1].trim(); title = tm[2] ?? tm[3] ?? tm[4] ?? ''; }
  body = body.replace(/^<|>$/g, '');
  return { url: body, title };
}

function mathHtml(tex, display = false) {
  let t = esc(String(tex || '').trim());
  t = t.replace(/\^\{([^}]{1,80})\}/g, '<sup>$1</sup>').replace(/\^([A-Za-z0-9+\-])/g, '<sup>$1</sup>');
  t = t.replace(/_\{([^}]{1,80})\}/g, '<sub>$1</sub>').replace(/_([A-Za-z0-9+\-])/g, '<sub>$1</sub>');
  t = t.replace(/\\frac\{([^}]*)\}\{([^}]*)\}/g, '<span class="frac"><span>$1</span><span>$2</span></span>');
  t = t.replace(/\\sqrt\{([^}]*)\}/g, '√<span class="sqrt">$1</span>');
  t = t.replace(/\\times/g, '×').replace(/\\cdot/g, '·').replace(/\\pm/g, '±')
    .replace(/\\le/g, '≤').replace(/\\ge/g, '≥').replace(/\\neq/g, '≠').replace(/\\infty/g, '∞');
  return display
    ? `<div class="md-math block">${t}</div>`
    : `<span class="md-math">${t}</span>`;
}

function slugOf(text) {
  return String(text || '').toLowerCase()
    .replace(/<[^>]+>/g, '')
    .replace(/[^\w\u4e00-\u9fa5]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'h';
}

/* ---------- 行内 ---------- */
function renderInline(src, ctx, depth = 0) {
  const s = String(src ?? '');
  if (!s) return '';
  if (depth > 8) return esc(s);
  let out = '';
  let buf = '';
  const flush = () => {
    if (!buf) return;
    out += esc(buf).replace(/\n/g, '<br>');
    buf = '';
  };

  let i = 0;
  while (i < s.length) {
    const ch = s[i];

    // 反斜杠转义
    if (ch === '\\' && i + 1 < s.length && /[\\`*_{}\[\]()#+\-.!>|~^$=<]/.test(s[i + 1])) {
      buf += s[i + 1];
      i += 2;
      continue;
    }

    // 行内代码
    if (ch === '`') {
      const n = countRun(s, i, '`');
      const close = findRun(s, i + n, n, '`');
      if (close > i) {
        flush();
        out += `<code>${esc(s.slice(i + n, close))}</code>`;
        i = close + n;
        continue;
      }
    }

    // 图片
    if (ch === '!' && s[i + 1] === '[') {
      const end = matchBracket(s, i + 1);
      if (end > 0) {
        const altRaw = s.slice(i + 2, end);
        let ref = null;
        let next = 0;
        if (s[end + 1] === '(') {
          const pEnd = matchParen(s, end + 1);
          if (pEnd > 0) { ref = parseUrlTitle(s.slice(end + 2, pEnd)); next = pEnd + 1; }
        } else if (s[end + 1] === '[') {
          const e2 = matchBracket(s, end + 1);
          if (e2 > 0) {
            const id = s.slice(end + 2, e2) || altRaw;
            ref = ctx.refs.get(String(id).trim().toLowerCase()) || null;
            next = e2 + 1;
          }
        }
        if (ref) {
          flush();
          const wm = /^\|(\d{1,4})$/.exec(altRaw.trim());
          const alt = wm ? '' : altRaw;
          if (ref.url && (/^data:image\//i.test(ref.url) || /^https?:\/\//i.test(ref.url))) {
            out += `<img src="${esc(ref.url)}" alt="${esc(alt)}"${ref.title ? ` title="${esc(ref.title)}"` : ''}${wm ? ` width="${Math.min(2000, Number(wm[1]))}"` : ''} loading="lazy">`;
            i = next;
            continue;
          }
        }
      }
    }

    // 脚注 / 链接 / 双链
    if (ch === '[') {
      const fn = /^\[\^([^\]\s]{1,40})\]/.exec(s.slice(i));
      if (fn && ctx.fn.has(fn[1])) {
        const id = fn[1];
        let n = ctx.fnNum.get(id);
        if (!n) {
          n = ctx.fnNum.size + 1;
          ctx.fnNum.set(id, n);
          ctx.fnUsed.push(id);
        }
        flush();
        out += `<sup class="md-fnref" id="fnref-${esc(slugOf(id))}"><a href="#fn-${esc(slugOf(id))}">${n}</a></sup>`;
        i += fn[0].length;
        continue;
      }

      const end = matchBracket(s, i);
      if (end > 0) {
        const label = s.slice(i + 1, end);
        if (s[end + 1] === '(') {
          const pEnd = matchParen(s, end + 1);
          if (pEnd > 0) {
            const { url, title } = parseUrlTitle(s.slice(end + 2, pEnd));
            if (URL_OK.test(url)) {
              flush();
              out += `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer"${title ? ` title="${esc(title)}"` : ''}>${renderInline(label, ctx, depth + 1)}</a>`;
              i = pEnd + 1;
              continue;
            }
          }
        }
        let refId = null;
        let next = end + 1;
        if (s[end + 1] === '[') {
          const e2 = matchBracket(s, end + 1);
          if (e2 > 0) {
            refId = s.slice(end + 2, e2) || label;
            next = e2 + 1;
          }
        } else {
          refId = label;
        }
        const ref = refId ? ctx.refs.get(refId.toLowerCase()) : null;
        if (ref) {
          flush();
          out += `<a href="${esc(ref.url)}" target="_blank" rel="noopener noreferrer"${ref.title ? ` title="${esc(ref.title)}"` : ''}>${renderInline(label, ctx, depth + 1)}</a>`;
          i = next;
          continue;
        }
      }

      const wiki = /^\[\[([^[\]\n]{1,80})\]\]/.exec(s.slice(i));
      if (wiki) {
        flush();
        out += `<a class="wiki" data-wiki="${esc(wiki[1])}">${esc(wiki[1])}</a>`;
        i += wiki[0].length;
        continue;
      }
    }

    // 引用 token（应用自己的语法）
    if (ch === '@' && s[i + 1] === '[') {
      const tok = /^@(!?)\[([^\]\n]{0,160})\]\((note|journal|shelf|sticker):([^)\s@]+)(?:@(\d{10,}))?\)/.exec(s.slice(i));
      if (tok) {
        flush();
        if (tok[1]) out += blockQuoteHtml(tok[3], tok[4], tok[2], tok[5]);
        else out += `<a class="mention" data-mk="${tok[3]}" data-mid="${esc(tok[4])}"${tok[5] ? ` data-at="${tok[5]}"` : ''}>${esc(tok[2])}</a>`;
        i += tok[0].length;
        continue;
      }
    }

    // 数学
    if (ch === '$' && s[i + 1] !== '$') {
      const close = s.indexOf('$', i + 1);
      if (close > i + 1 && !/\n/.test(s.slice(i + 1, close)) && s[close - 1] !== '\\') {
        flush();
        out += mathHtml(s.slice(i + 1, close));
        i = close + 1;
        continue;
      }
    }

    // 自动链接 / 白名单 HTML
    if (ch === '<') {
      const close = s.indexOf('>', i);
      if (close > i) {
        const raw = s.slice(i, close + 1);
        const inner = s.slice(i + 1, close);
        if (/^(https?:\/\/|mailto:)[^\s<>]+$/i.test(inner)) {
          flush();
          out += `<a href="${esc(inner)}" target="_blank" rel="noopener noreferrer">${esc(inner.replace(/^mailto:/, ''))}</a>`;
          i = close + 1;
          continue;
        }
        if (/^[\w.+-]+@[\w.-]+\.[a-z]{2,}$/i.test(inner)) {
          flush();
          out += `<a href="mailto:${esc(inner)}">${esc(inner)}</a>`;
          i = close + 1;
          continue;
        }
        const safe = sanitizeTag(raw);
        if (safe) {
          flush();
          out += safe;
          i = close + 1;
          continue;
        }
      }
    }

    // 裸链接（GFM）
    if ((ch === 'h' || ch === 'H' || ch === 'w' || ch === 'W')
        && (i === 0 || /\s|[([{>"'，。；：！？]/.test(s[i - 1]))) {
      const m = /^(?:https?:\/\/|www\.)[^\s<>"'）)，。；：！？\]]+/.exec(s.slice(i));
      if (m) {
        const url = m[0].replace(/[.,;:!?]+$/, '');
        flush();
        const href = url.startsWith('www.') ? `https://${url}` : url;
        out += `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(url)}</a>`;
        i += url.length;
        continue;
      }
    }

    // 强调
    if (ch === '*' || ch === '_') {
      const dbl = s[i + 1] === ch;
      const mark = dbl ? ch + ch : ch;
      const beforeOk = ch !== '_' || i === 0 || !/[\w\u4e00-\u9fa5]/.test(s[i - 1]);
      const close = beforeOk ? findRun(s, i + mark.length, mark.length, ch) : -1;
      if (close > i) {
        const inner = s.slice(i + mark.length, close);
        const after = s[close + mark.length] || '';
        if (inner.trim() && (ch !== '_' || !/[\w\u4e00-\u9fa5]/.test(after))) {
          flush();
          out += dbl
            ? `<strong>${renderInline(inner, ctx, depth + 1)}</strong>`
            : `<em>${renderInline(inner, ctx, depth + 1)}</em>`;
          i = close + mark.length;
          continue;
        }
      }
    }

    // 删除线 / 高亮
    if ((ch === '~' || ch === '=') && s[i + 1] === ch) {
      const close = findRun(s, i + 2, 2, ch);
      if (close > i) {
        const inner = s.slice(i + 2, close);
        if (inner.trim()) {
          flush();
          out += ch === '~' ? `<del>${renderInline(inner, ctx, depth + 1)}</del>` : `<mark>${renderInline(inner, ctx, depth + 1)}</mark>`;
          i = close + 2;
          continue;
        }
      }
    }

    // 上标 / 下标
    if (ch === '^') {
      const m = /^\^([^\s^]{1,40})\^/.exec(s.slice(i));
      if (m) { flush(); out += `<sup>${esc(m[1])}</sup>`; i += m[0].length; continue; }
    }
    if (ch === '~' && s[i + 1] !== '~') {
      const m = /^~([^\s~]{1,40})~/.exec(s.slice(i));
      if (m) { flush(); out += `<sub>${esc(m[1])}</sub>`; i += m[0].length; continue; }
    }

    buf += ch;
    i++;
  }
  flush();
  return out;
}

/* ---------- 预扫描：链接定义 / 脚注定义 / 注释 ---------- */
function preprocessMd(src, ctx) {
  const lines = String(src).replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*<!--/.test(line)) {
      while (i < lines.length && !/-->/.test(lines[i])) i++;
      i++;
      continue;
    }
    const ref = /^\s{0,3}\[([^\]^][^\]]*)\]:\s*(\S+)(?:\s+(?:"([^"]*)"|'([^']*)'|\(([^)]*)\)))?\s*$/.exec(line);
    if (ref) {
      ctx.refs.set(ref[1].trim().toLowerCase(), {
        url: ref[2].replace(/^<|>$/g, ''),
        title: ref[3] ?? ref[4] ?? ref[5] ?? '',
      });
      continue;
    }
    const fn = /^\s{0,3}\[\^([^\]\s]{1,40})\]:\s*(.*)$/.exec(line);
    if (fn) {
      const body = [fn[2]];
      while (i + 1 < lines.length) {
        if (/^\s{2,}\S/.test(lines[i + 1])) { i++; body.push(lines[i].replace(/^\s{2,}/, '')); continue; }
        if (/^\s*$/.test(lines[i + 1]) && i + 2 < lines.length && /^\s{2,}\S/.test(lines[i + 2])) { i++; body.push(''); continue; }
        break;
      }
      if (!ctx.fn.has(fn[1])) { ctx.fn.set(fn[1], body.join('\n')); ctx.fnOrder.push(fn[1]); }
      continue;
    }
    out.push(line);
  }
  return out;
}

/* ---------- 表格 ---------- */
function splitRow(line) {
  const s = line.trim().replace(/^\|/, '').replace(/\|$/, '').replace(/\\\|/g, '\u0002');
  return s.split('|').map((c) => c.replace(/\u0002/g, '|').trim());
}

/* ---------- 列表 ---------- */
function buildList(items) {
  const build = (from, indent) => {
    const type = items[from].type;
    let html = `<${type}${type === 'ol' && items[from].num > 1 ? ` start="${items[from].num}"` : ''}>`;
    let i = from;
    while (i < items.length && items[i].indent >= indent) {
      const it = items[i];
      if (it.indent > indent || it.type !== type) break;
      const inner = it.task === null
        ? renderInline(it.text, it.ctx)
        : `<span class="tbox${it.task ? ' on' : ''}" aria-hidden="true"></span>${renderInline(it.text, it.ctx)}`;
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

/* ---------- 块 ---------- */
function blockStart(line) {
  return /^\s*(?:```|#{1,6}\s|>|[-*+]\s|\d+[.)]\s|<h[1-6]|<div|<blockquote|<ul|<ol|\$\$|\[\^[^\]]+\]:|\[TOC\]|\|)/.test(line);
}

function renderBlocks(lines, ctx) {
  const out = [];
  let i = 0;
  let para = [];

  const flushP = () => {
    if (!para.length) return;
    out.push(`<p>${renderInline(para.join('\n'), ctx)}</p>`);
    para = [];
  };

  while (i < lines.length) {
    const line = lines[i];

    // 代码围栏
    if (/^\s*```/.test(line)) {
      flushP();
      const info = line.replace(/^\s*```/, '').trim().slice(0, 24);
      const lang = info.split(/\s+/)[0] || '';
      const code = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) { code.push(lines[i]); i++; }
      i++;
      out.push(`<pre class="md-code"${lang ? ` data-lang="${esc(lang)}"` : ''}><code>${highlightCode(code.join('\n'), lang)}</code></pre>`);
      continue;
    }

    // 4 空格缩进代码
    if (/^ {4}\S/.test(line)) {
      flushP();
      const code = [];
      while (i < lines.length && (/^ {4}/.test(lines[i]) || /^\s*$/.test(lines[i]))) {
        code.push(lines[i].replace(/^ {4}/, ''));
        i++;
      }
      while (code.length && !code[code.length - 1].trim()) code.pop();
      out.push(`<pre class="md-code"><code>${highlightCode(code.join('\n'), '')}</code></pre>`);
      continue;
    }

    if (/^\s*$/.test(line)) { flushP(); i++; continue; }

    // 数学块
    if (/^\s*\$\$/.test(line)) {
      flushP();
      const body = [];
      if (/^\s*\$\$.+\$\$\s*$/.test(line)) body.push(line.trim().replace(/^\$\$/, '').replace(/\$\$$/, ''));
      else {
        i++;
        while (i < lines.length && !/^\s*\$\$/.test(lines[i])) { body.push(lines[i]); i++; }
      }
      i++;
      out.push(mathHtml(body.join('\n'), true));
      continue;
    }

    // [TOC]
    if (/^\s*\[TOC\]\s*$/i.test(line)) {
      flushP();
      const heads = outlineOf(ctx.src);
      out.push(heads.length
        ? `<nav class="md-toc"><div class="md-toc-h">目录</div>${heads.map((h, k) => `<a class="md-toc-i lv-${h.level}" href="#mdh-${k}">${esc(h.text)}</a>`).join('')}</nav>`
        : '<p class="md-toc-empty">（这篇还没有标题）</p>');
      i++; continue;
    }

    // HTML 标题（右键排版存的）
    const hTag = /^\s*<h([1-6])(?:\s[^>]*)?>(.*?)<\/h\1>\s*$/i.exec(line);
    if (hTag) {
      flushP();
      const n = Number(hTag[1]);
      out.push(`<h${n} id="mdh-${ctx.headSeq++}">${renderInline(hTag[2], ctx)}</h${n}>`);
      i++; continue;
    }

    // HTML 引用块 / 列表 / 对齐 div
    const blockTag = /^\s*<(blockquote|div|p|ul|ol)(?:\s[^>]*)?>/i.exec(line);
    if (blockTag) {
      flushP();
      const rawTag = blockTag[1].toLowerCase();
      const tag = rawTag === 'p' ? 'div' : rawTag;
      const open = blockTag[0];
      const buf = [line.slice(open.length)];
      const closeRe = new RegExp(`</${tag}>\\s*$`, 'i');
      while (!closeRe.test(buf[buf.length - 1]) && i + 1 < lines.length) {
        i++;
        buf.push(lines[i]);
      }
      const inner = buf.join('\n').replace(closeRe, '');
      if (tag === 'ul' || tag === 'ol') {
        out.push(`<${tag}>${renderInline(inner.replace(/\n+/g, ''), ctx)}</${tag}>`);
      } else if (tag === 'div') {
        const am = /text-align: *(left|center|right|justify)/i.exec(open)
          || /align\s*=\s*["']?(left|center|right|justify)/i.exec(open);
        const align = am ? am[1].toLowerCase() : '';
        out.push(`<div class="md-al"${align ? ` style="text-align:${align}"` : ''}>${renderInline(inner.replace(/\n/g, ' '), ctx)}</div>`);
      } else {
        out.push(`<blockquote>${renderInline(inner.replace(/\n/g, ' '), ctx)}</blockquote>`);
      }
      i++; continue;
    }

    // ATX 标题
    const atx = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (atx) {
      flushP();
      const n = atx[1].length;
      out.push(`<h${n} id="mdh-${ctx.headSeq++}">${renderInline(atx[2], ctx)}</h${n}>`);
      i++; continue;
    }

    // setext
    if (line.trim() && i + 1 < lines.length && /^\s*(=+|-{2,})\s*$/.test(lines[i + 1])
        && !blockStart(line)) {
      flushP();
      const n = /^\s*=/.test(lines[i + 1]) ? 1 : 2;
      out.push(`<h${n} id="mdh-${ctx.headSeq++}">${renderInline(line.trim(), ctx)}</h${n}>`);
      i += 2; continue;
    }

    // 引用 / 提示块
    if (/^\s*>\s?/.test(line)) {
      flushP();
      const inner = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        inner.push(lines[i].replace(/^\s*>\s?/, ''));
        i++;
      }
      const alert = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/i.exec((inner[0] || '').trim());
      if (alert) {
        const kind = alert[1].toLowerCase();
        const head = { note: '说明', tip: '提示', important: '重要', warning: '注意', caution: '当心' }[kind];
        inner[0] = alert[2] || '';
        out.push(`<div class="md-callout ${kind}"><div class="md-callout-h">${esc(head)}</div>${renderBlocks(inner, ctx)}</div>`);
      } else {
        out.push(`<blockquote>${renderBlocks(inner, ctx)}</blockquote>`);
      }
      continue;
    }

    // 表格
    if (/\|/.test(line) && i + 1 < lines.length) {
      const head = splitRow(line);
      const sep = splitRow(lines[i + 1]);
      if (head.length > 1 && sep.length >= head.length && sep.every((c) => /^:?-{2,}:?$/.test(c))) {
        flushP();
        const full = sep.length === head.length ? sep : head.map((_, k) => sep[k] || '---');
        const align = full.map((c) => (c.startsWith(':') && c.endsWith(':') ? 'center'
          : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : ''));
        const cell = (tagName, txt, k) => `<${tagName}${align[k] ? ` style="text-align:${align[k]}"` : ''}>${renderInline(txt, ctx)}</${tagName}>`;
        i += 2;
        const rows = [];
        while (i < lines.length && /\|/.test(lines[i]) && lines[i].trim()) {
          const cells = splitRow(lines[i]);
          rows.push(`<tr>${head.map((_, k) => cell('td', cells[k] || '', k)).join('')}</tr>`);
          i++;
        }
        out.push(`<div class="md-table-wrap"><table><thead><tr>${head.map((c, k) => cell('th', c, k)).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`);
        continue;
      }
    }

    // 定义列表
    if (line.trim() && i + 1 < lines.length && /^\s*:\s+\S/.test(lines[i + 1])) {
      flushP();
      const parts = [];
      while (i < lines.length && lines[i].trim()) {
        const term = lines[i].trim();
        i++;
        const defs = [];
        while (i < lines.length && /^\s*:\s+/.test(lines[i])) {
          defs.push(lines[i].replace(/^\s*:\s+/, ''));
          i++;
        }
        if (!defs.length) break;
        parts.push(`<dt>${renderInline(term, ctx)}</dt>${defs.map((d) => `<dd>${renderInline(d, ctx)}</dd>`).join('')}`);
      }
      out.push(`<dl>${parts.join('')}</dl>`);
      continue;
    }

    // 列表
    if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
      flushP();
      const items = [];
      while (i < lines.length) {
        const m = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(lines[i]);
        if (!m) break;
        const task = /^\[([ xX])\]\s+(.*)$/.exec(m[3]);
        const num = /^\d/.test(m[2]) ? Number(m[2].replace(/[.)]$/, '')) : 0;
        items.push({
          indent: m[1].replace(/\t/g, '    ').length,
          type: /^[-*+]$/.test(m[2]) ? 'ul' : 'ol',
          num,
          task: task ? task[1].toLowerCase() === 'x' : null,
          text: task ? task[2] : m[3],
          ctx,
        });
        i++;
      }
      out.push(buildList(items));
      continue;
    }

    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { flushP(); out.push('<hr/>'); i++; continue; }

    const bq = /^\s*@!\[([^\]\n]{0,160})\]\((note|journal|shelf|sticker):([^)@\s]+)(?:@(\d{10,}))?\)\s*$/.exec(line);
    if (bq) { flushP(); out.push(blockQuoteHtml(bq[2], bq[3], bq[1], bq[4])); i++; continue; }

    // 段落：一行接一行，直到空行或另一个块的开始
    para.push(line);
    i++;
    while (i < lines.length && lines[i].trim()
      && !blockStart(lines[i])
      && !/^\s*(?:=+|-{2,})\s*$/.test(lines[i])
      && !/^\s*:\s+\S/.test(lines[i])) { para.push(lines[i]); i++; }
    flushP();
  }
  flushP();
  return out.join('\n');
}

/* ---------- 脚注 ---------- */
function footnotesHtml(ctx) {
  if (!ctx.fnUsed.length) return '';
  const items = ctx.fnUsed.map((id) => {
    const body = ctx.fn.get(id) || '';
    return `<li id="fn-${esc(slugOf(id))}">${renderInline(body, ctx)} <a class="md-fnback" href="#fnref-${esc(slugOf(id))}" aria-label="回到正文">↩</a></li>`;
  }).join('');
  return `<section class="md-fn"><div class="md-fn-h">脚注</div><ol>${items}</ol></section>`;
}

/* ---------- 对外 ---------- */
export function md(src) {
  if (!src) return '';
  const ctx = {
    src: String(src).replace(/\r\n?/g, '\n'),
    refs: new Map(),
    fn: new Map(),
    fnOrder: [],
    fnNum: new Map(),
    fnUsed: [],
    headSeq: 0,
  };
  const lines = preprocessMd(ctx.src, ctx);
  return renderBlocks(lines, ctx) + footnotesHtml(ctx);
}

/** 给标题/大纲用：去掉标签、引用 token、图片和强调符号，只留可读文字。 */
export function plainInline(src) {
  return String(src || '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/@!?\[([^\]\n]{0,160})\]\((?:note|journal|shelf|sticker):[^)]*\)/g, '$1')
    .replace(/\[\^[^\]]+\]/g, '')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/[*_~`#>|]/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * 大纲：从正文里找出所有标题，返回 [{ level, text, index }]。
 * 支持 1-6 级 # 标题、setext 标题、右键排版存下来的 <h1>-<h6>；
 * 代码块 / 脚注 / 链接定义里的内容不算标题。
 */
export function outlineOf(src) {
  const lines = String(src || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let fence = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```/.test(line)) { fence = !fence; continue; }
    if (fence) continue;
    if (/^\s*<!--/.test(line)) { while (i < lines.length && !/-->/.test(lines[i])) i++; continue; }
    if (/^\s*(?:\[\^[^\]]+\]:|\[[^\]]+\]:)/.test(line)) continue;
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
