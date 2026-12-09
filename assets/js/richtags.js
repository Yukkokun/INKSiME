// richtags.js — 富文本排版的白名单。
//
// 笔记和日记里的正文是一份"混合 Markdown"：正文还是纯文本 + 引用 token，
// 右键改的字号 / 颜色 / 高亮 / 对齐 / 标题则存成一小撮内联 HTML，比如
//   ## 标题                    Markdown 写法
//   <span style="color:#a8382a">红字</span>
//   <div style="text-align:center">居中一行</div>
//   <h2 style="text-align:left">小标题</h2>
// 只认下面这几种标签和声明，别的（脚本、事件、url()、外链样式）一律不认。
// 这样 Markdown 预览、导出和编辑器装回去用的是同一套规则。

const SIZE_ATTR = { 1: 11, 2: 13, 3: 16, 4: 19, 5: 24, 6: 32, 7: 48 };
const SIMPLE = {
  b: 'b', strong: 'b', i: 'i', em: 'i', u: 'u', s: 's', del: 's', strike: 's',
  mark: 'mark', sub: 'sub', sup: 'sup', code: 'code', blockquote: 'blockquote',
};
const HEADING = /^h[1-6]$/;
const HEX = /^#[0-9a-f]{3,8}$/i;
const RGB = /^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(?:,\s*(?:0|1|0?\.\d+)\s*)?\)$/i;

/** 浏览器常常把 #1b1813 写成 rgb(27, 24, 19)，存回十六进制更短也更稳定。 */
function rgbToHex(v) {
  const m = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*(0|1|0?\.\d+)\s*)?\)$/i.exec(v);
  if (!m) return v;
  if (m[4] && Number(m[4]) < 1) return v;      // 半透明保留 rgba，别抹掉透明度
  const hex2 = (n) => Math.min(255, Number(n)).toString(16).padStart(2, '0');
  return `#${hex2(m[1])}${hex2(m[2])}${hex2(m[3])}`;
}

/** 只留下真正允许的声明，值也做一次范围/格式检查。 */
export function cleanRichStyle(raw, extra = null) {
  const keep = new Map();
  const eat = (part) => {
    const i = String(part).indexOf(':');
    if (i < 0) return;
    const k = part.slice(0, i).trim().toLowerCase();
    const v = part.slice(i + 1).trim().toLowerCase();
    if (!v || v.length > 48) return;
    if (k === 'font-size') {
      const m = /^(\d{1,2}(?:\.\d)?)px$/.exec(v);
      if (!m) return;
      const n = Math.round(Number(m[1]));
      if (n < 9 || n > 72) return;
      keep.set('font-size', `${n}px`);
    } else if (k === 'color' || k === 'background-color') {
      if (!HEX.test(v) && !RGB.test(v)) return;
      keep.set(k, rgbToHex(v));
    } else if (k === 'text-align') {
      if (!/^(left|center|right|justify)$/.test(v)) return;
      keep.set('text-align', v);
    } else if (k === 'font-weight') {
      if (!/^(bold|600|700|800|900)$/.test(v)) return;
      keep.set('font-weight', 'bold');
    }
  };
  String(raw || '').split(';').forEach(eat);
  Object.entries(extra || {}).forEach(([k, v]) => eat(`${k}:${v}`));
  return [...keep.entries()].map(([k, v]) => `${k}:${v}`).join(';');
}

export function richAlignOf(el) {
  if (!el) return '';
  const a = (el.getAttribute('align') || '').toLowerCase();
  if (/^(left|center|right|justify)$/.test(a)) return a;
  const st = cleanRichStyle(el.getAttribute('style') || '');
  const m = /(?:^|;)text-align:([a-z]+)/.exec(st);
  return m ? m[1] : '';
}

/** <font color size> 这种 execCommand 留下的老写法，换成等价的内联样式。 */
export function fontStyleOf(el) {
  if (!el || el.tagName !== 'FONT') return '';
  const extra = {};
  const c = (el.getAttribute('color') || '').trim();
  if (HEX.test(c) || RGB.test(c)) extra.color = c;
  const s = Number(el.getAttribute('size'));
  if (SIZE_ATTR[s]) extra['font-size'] = `${SIZE_ATTR[s]}px`;
  return cleanRichStyle('', extra);
}

function attrsOf(raw) {
  const out = {};
  String(raw || '').replace(/([a-z-]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/gi, (_, k, _v, dq, sq, bare) => {
    out[k.toLowerCase()] = dq ?? sq ?? bare ?? '';
    return '';
  });
  return out;
}

/**
 * 把一段标签原文做成安全的 HTML 片段；不合法就返回 ''（调用方按纯文本处理）。
 * 支持开标签与闭标签，p 统一成 div，font 统一成 span。
 */
export function sanitizeTag(raw) {
  const m = /^<\s*(\/?)\s*([a-z][a-z0-9]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>$/i.exec(String(raw || '').trim());
  if (!m) return '';
  const closing = !!m[1];
  const name = m[2].toLowerCase();
  const attr = attrsOf(m[3]);

  if (name === 'br') return closing ? '' : '<br>';
  if (SIMPLE[name]) return closing ? `</${SIMPLE[name]}>` : `<${SIMPLE[name]}>`;
  if (HEADING.test(name)) {
    if (closing) return `</${name}>`;
    const align = attrsOf(m[3]).align || '';
    const st = cleanRichStyle(attr.style || '', /^(left|center|right|justify)$/.test(align) ? { 'text-align': align } : null);
    return `<${name}${st ? ` style="${st}"` : ''}>`;
  }
  if (name === 'div' || name === 'p') {
    if (closing) return '</div>';
    const align = /^(left|center|right|justify)$/i.test(attr.align || '') ? attr.align.toLowerCase() : '';
    const st = cleanRichStyle(attr.style || '', align ? { 'text-align': align } : null);
    return `<div${st ? ` style="${st}"` : ''}>`;
  }
  if (name === 'ul' || name === 'ol' || name === 'li') {
    if (closing) return `</${name}>`;
    if (name === 'ol') {
      const st = Number(attr.start);
      return `<ol${Number.isFinite(st) && st > 1 ? ` start="${Math.min(9999, Math.round(st))}"` : ''}>`;
    }
    return `<${name}>`;
  }
  if (name === 'span' || name === 'font') {
    if (closing) return '</span>';
    const base = cleanRichStyle(attr.style || '');
    const extra = {};
    if (name === 'font') {
      const c = (attr.color || '').trim();
      if (HEX.test(c) || RGB.test(c)) extra.color = c;
      const s = Number(attr.size);
      if (SIZE_ATTR[s]) extra['font-size'] = `${SIZE_ATTR[s]}px`;
    }
    const st = cleanRichStyle(base, extra);
    if (!st) return '<span>';
    return `<span style="${st}">`;
  }
  return '';
}

/** 标签名 -> 归一化后的标签名，供 DOM 侧判断用。 */
export function richTagName(raw) {
  const m = /^<\s*(\/?)\s*([a-z][a-z0-9]*)/i.exec(String(raw || '').trim());
  if (!m) return '';
  const name = m[2].toLowerCase();
  if (name === 'p') return 'div';
  if (name === 'font') return 'span';
  return SIMPLE[name] || name;
}

export const RICH_STYLE_TAGS = new Set(['SPAN', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6']);
