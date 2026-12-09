// mentions.js — 行内引用（@ / /n /d /c /s）与富文本小编辑器。
//
// 正文里存的是一种可读的 token：
//   @[显示文字](note:笔记id@1699999999999)
//   @[显示文字](journal:2026-12-07@1699999999999)
//   @[显示文字](shelf:收藏id@1699999999999)
//   @[显示文字](sticker:板子id/贴纸id@1699999999999)
// 末尾的 @毫秒 是"什么时候引用的"，可以没有（老数据就没有）。
// 行首多一个 ! 就是「整段引用」：@![显示](note:id@ms)，独占一段。
// 编辑时 token 变成一枚不可拆的 chip（@ 自动消失），预览与导出仍是普通文本。

import { list, visibleNotes, boardList, loadBoard, find } from './store.js';
import { esc, stripMd } from './utils.js';
import { icon } from './icons.js';
import { openInstant } from './preview.js';
import { sanitizeTag, richTagName, cleanRichStyle, fontStyleOf, richAlignOf } from './richtags.js';

const KIND_LABEL = { note: '笔记', journal: '日记', shelf: '收藏', sticker: '贴纸' };
const TOKEN_RE = /@\[([^\]\n]{0,160})\]\((note|journal|shelf|sticker):([^)@\n]+)(?:@(\d{10,}))?\)/g;

export function mentionToken(kind, id, display, at) {
  const d = String(display || '').replace(/[\]\n\r]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  const stamp = Number(at) > 0 ? `@${Math.round(Number(at))}` : '';
  return `@[${d || KIND_LABEL[kind] || '引用'}](${kind}:${id}${stamp})`;
}

export function parseMentions(text) {
  const out = [];
  const src = String(text || '');
  let m;
  TOKEN_RE.lastIndex = 0;
  while ((m = TOKEN_RE.exec(src))) out.push({ raw: m[0], display: m[1], kind: m[2], id: m[3], at: Number(m[4]) || 0, index: m.index });
  return out;
}

export function mentionDisplay(kind, id) {
  if (kind === 'note') return (find('notes', id) || {}).title || '一则笔记';
  if (kind === 'journal') return `${id} 的日记`;
  if (kind === 'shelf') {
    const s = find('shelf', id);
    return s ? (s.title || '一条收藏') : '一条收藏';
  }
  if (kind === 'sticker') {
    const [bid] = String(id).split('/');
    return (boardList().find((b) => b.id === bid) || {}).name || '一张贴纸';
  }
  return '引用';
}

/** 整段引用要摘的那一段：能同步拿到的就给，拿不到（贴纸要解密）就留空。 */
export function quoteTextOf(kind, id, max = 240) {
  let text = '';
  if (kind === 'note') text = (find('notes', id) || {}).body || '';
  else if (kind === 'journal') {
    const j = list('journal').find((x) => x.date === id);
    text = (j || {}).body || '';
  } else if (kind === 'shelf') text = (find('shelf', id) || {}).note || '';
  return stripMd(text).replace(/\s+/g, ' ').trim().slice(0, max);
}

/* ---------- 富文本：token <-> DOM ---------- */
function mentionEl(kind, id, display, at) {
  const span = document.createElement('span');
  span.className = 'mention';
  span.contentEditable = 'false';
  span.dataset.mk = kind;
  span.dataset.mid = id;
  span.dataset.display = display;
  if (Number(at) > 0) span.dataset.at = String(Math.round(Number(at)));
  span.textContent = display;
  // 不用原生 title：那个白底黑框的提示既丑又只有一个词，悬停卡片在 preview.js 里
  span.setAttribute('role', 'link');
  span.setAttribute('tabindex', '0');
  return span;
}

/** 给贴纸这种一次性渲染 HTML 的地方用：把 token 直接拼成带 chip 的字符串。 */
export function richHtml(text) {
  const src = String(text || '');
  const re = /@(!?)\[([^\]\n]{0,160})\]\((note|journal|shelf|sticker):([^)@\n]+)(?:@(\d{10,}))?\)|!\[[^\]]*\]\((data:image\/[^)\s]+)\)/g;
  let out = '';
  let last = 0;
  let m;
  while ((m = re.exec(src))) {
    if (m.index > last) out += esc(src.slice(last, m.index)).replace(/\n/g, '<br>');
    if (m[0].startsWith('![')) {
      out += `<img class="rich-img" src="${m[6]}" alt="">`;
    } else if (m[1]) {
      const body = quoteTextOf(m[3], m[4]);
      out += `<div class="mention-bq" contenteditable="false" data-mk="${m[3]}" data-mid="${esc(m[4])}"${m[5] ? ` data-at="${m[5]}"` : ''} data-display="${esc(m[2] || KIND_LABEL[m[3]])}">
        ${body ? `<blockquote>${esc(body)}${body.length >= 240 ? '…' : ''}</blockquote>` : ''}
        <cite>${esc(m[2] || KIND_LABEL[m[3]])}</cite></div>`;
    } else {
      const atAttr = m[5] ? ` data-at="${m[5]}"` : '';
      out += `<span class="mention" contenteditable="false" role="link" tabindex="0" data-mk="${m[3]}" data-mid="${esc(m[4])}"${atAttr} data-display="${esc(m[2] || KIND_LABEL[m[3]])}">${esc(m[2] || KIND_LABEL[m[3]])}</span>`;
    }
    last = re.lastIndex;
  }
  if (last < src.length) out += esc(src.slice(last)).replace(/\n/g, '<br>');
  return out;
}

/** 整段引用：一小段原文 + 出处。和 chip 一样不可编辑，但独占一块。 */
function mentionBlockEl(kind, id, display, at) {
  const el = document.createElement('div');
  el.className = 'mention-bq';
  el.contentEditable = 'false';
  el.dataset.mk = kind;
  el.dataset.mid = id;
  el.dataset.display = display;
  if (Number(at) > 0) el.dataset.at = String(Math.round(Number(at)));
  const body = quoteTextOf(kind, id);
  el.innerHTML = `${body ? `<blockquote>${esc(body)}${body.length >= 240 ? '…' : ''}</blockquote>` : ''}
    <cite>${esc(display || KIND_LABEL[kind] || '引用')}</cite>`;
  return el;
}

function appendText(root, text) {
  const parts = String(text).split('\n');
  parts.forEach((part, i) => {
    if (i) root.appendChild(document.createElement('br'));
    if (part) root.appendChild(document.createTextNode(part));
  });
}

/* ---------- 富文本排版：白名单标签 <-> DOM ---------- */

function elFromTag(tag) {
  const tpl = document.createElement('template');
  tpl.innerHTML = tag;
  return tpl.content.firstChild;
}

/** 把存储用的混合文本灌进 contenteditable：引用 token、图片、白名单排版标签。 */
export function fillRich(root, text) {
  if (!root) return;
  root.innerHTML = '';
  const src = String(text || '');
  const re = /@(!?)\[([^\]\n]{0,160})\]\((note|journal|shelf|sticker):([^)@\n]+)(?:@(\d{10,}))?\)|!\[[^\]]*\]\((data:image\/[^)\s]+)\)|<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g;
  const stack = [root];
  const cur = () => stack[stack.length - 1];
  let last = 0;
  let m;
  while ((m = re.exec(src))) {
    if (m.index > last) appendText(cur(), src.slice(last, m.index));
    if (m[0].startsWith('![')) {
      const img = document.createElement('img');
      img.src = m[6];
      img.alt = '';
      img.className = 'rich-img';
      const alt = /^!\[([^\]]*)\]/.exec(m[0]);
      const wm = /^\|(\d{1,4})$/.exec((alt?.[1] || '').trim());
      if (wm) { img.dataset.w = wm[1]; img.style.width = `${Math.min(2000, Number(wm[1]))}px`; }
      cur().appendChild(img);
    } else if (m[3]) {                       // 引用 token
      if (m[1]) {
        const blk = mentionBlockEl(m[3], m[4], m[2] || KIND_LABEL[m[3]], m[5]);
        const parent = cur();
        if (parent.lastChild && parent.lastChild.nodeName === 'BR') parent.lastChild.remove();
        parent.appendChild(blk);
        parent.appendChild(document.createElement('br'));
      } else {
        cur().appendChild(mentionEl(m[3], m[4], m[2] || KIND_LABEL[m[3]], m[5]));
      }
    } else {                                 // 排版标签
      const closing = !!m[7];
      if (closing) {
        const want = richTagName(m[0]);
        let k = stack.length - 1;
        while (k > 0 && stack[k].tagName.toLowerCase() !== want) k--;
        if (k > 0) stack.length = k;
      } else {
        const safe = sanitizeTag(m[0]);
        if (!safe) { appendText(cur(), m[0]); }
        else {
          const node = elFromTag(safe);
          if (!node) appendText(cur(), m[0]);
          else {
            cur().appendChild(node);
            if (node.tagName !== 'BR') stack.push(node);
          }
        }
      }
    }
    last = re.lastIndex;
  }
  if (last < src.length) appendText(cur(), src.slice(last));
}

const RICH_SIMPLE = { B: 'b', STRONG: 'b', I: 'i', EM: 'i', U: 'u', S: 's', DEL: 's', STRIKE: 's', MARK: 'mark', SUB: 'sub', SUP: 'sup', CODE: 'code' };

/** contenteditable -> 存储文本。保留换行、图片、引用 token 和排版标签。 */
export function richToText(root) {
  if (!root) return '';
  const ser = (node) => {
    let s = '';
    const nl = () => { if (s && !s.endsWith('\n')) s += '\n'; };
    for (const child of node.childNodes) {
      if (child.nodeType === 3) { s += child.nodeValue.replace(/\u00a0/g, ' '); continue; }
      if (child.nodeType !== 1) continue;
      const el = child;
      const cls = el.classList;
      if (cls && cls.contains('mention-bq')) {
        const tok = mentionToken(el.dataset.mk, el.dataset.mid, el.dataset.display || '', el.dataset.at);
        s = `${s.replace(/\s*$/, '')}${s.trim() ? '\n\n' : ''}${tok.replace('@[', '@![')}\n\n`;
        continue;
      }
      if (cls && cls.contains('mention')) {
        s += mentionToken(el.dataset.mk, el.dataset.mid, el.dataset.display || el.textContent, el.dataset.at);
        continue;
      }
      if (el.tagName === 'BR') { s += '\n'; continue; }
      if (el.tagName === 'IMG') {
        const src = el.getAttribute('src') || '';
        if (src) {
          const w = Math.round(Number(el.dataset.w) || parseFloat(el.style.width) || 0);
          s += `\n\n![${w > 0 ? `|${w}` : ''}](${src})\n\n`;
        }
        continue;
      }
      const tag = el.tagName;
      if (/^H[1-6]$/.test(tag)) {
        const st = cleanRichStyle(el.getAttribute('style') || '', richAlignOf(el) ? { 'text-align': richAlignOf(el) } : null);
        const inner = ser(el).replace(/\n+$/, '').replace(/\n/g, '<br>');
        nl();
        s += `<${tag.toLowerCase()}${st ? ` style="${st}"` : ''}>${inner}</${tag.toLowerCase()}>\n`;
        continue;
      }
      if (tag === 'UL' || tag === 'OL') {
        const lower = tag.toLowerCase();
        const start = tag === 'OL' ? Number(el.getAttribute('start')) || 1 : 0;
        nl();
        s += `<${lower}${start > 1 ? ` start="${Math.min(9999, start)}"` : ''}>`;
        for (const li of el.children) {
          if (li.tagName !== 'LI') continue;
          const task = li.classList.contains('task') ? (li.querySelector('.tbox.on') ? '[x] ' : '[ ] ') : '';
          s += `<li>${task}${ser(li).replace(/\n+$/, '').replace(/\n/g, '<br>')}</li>`;
        }
        s += `</${lower}>\n`;
        continue;
      }
      if (tag === 'BLOCKQUOTE') {
        const inner = ser(el).replace(/\n+$/, '').replace(/\n/g, '<br>');
        nl();
        s += `<blockquote>${inner}</blockquote>\n`;
        continue;
      }
      if (tag === 'DIV' || tag === 'P') {
        const align = richAlignOf(el);
        const st = cleanRichStyle(el.getAttribute('style') || '', align ? { 'text-align': align } : null);
        const inner = ser(el);
        nl();
        if (/text-align:/.test(st)) s += `<div style="${st}">${inner.replace(/\n+$/, '').replace(/\n/g, '<br>')}</div>`;
        else s += inner;
        if (s && !s.endsWith('\n')) s += '\n';
        continue;
      }
      if (RICH_SIMPLE[tag]) {
        s += `<${RICH_SIMPLE[tag]}>${ser(el)}</${RICH_SIMPLE[tag]}>`;
        continue;
      }
      if (tag === 'SPAN' || tag === 'FONT') {
        const st = cleanRichStyle(el.getAttribute('style') || '') || fontStyleOf(el);
        const deco = (el.style && el.style.textDecoration) || '';
        const inner = ser(el);
        if (/underline/.test(deco)) s += `<u>${inner}</u>`;
        else if (/line-through/.test(deco)) s += `<s>${inner}</s>`;
        else if (st) s += `<span style="${st}">${inner}</span>`;
        else s += inner;
        continue;
      }
      s += ser(el);
    }
    return s;
  };
  return ser(root)
    .replace(/\u200b/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n+$/, '');
}

/* ---------- 插入 ---------- */
let savedRange = null;

function saveRange(el) {
  const sel = window.getSelection();
  if (sel && sel.rangeCount) {
    const r = sel.getRangeAt(0);
    if (el.contains(r.startContainer)) savedRange = r.cloneRange();
  }
}

function restoreRange(el) {
  el.focus();
  const sel = window.getSelection();
  if (!sel) return;
  sel.removeAllRanges();
  if (savedRange && el.contains(savedRange.startContainer)) sel.addRange(savedRange);
  else {
    const r = document.createRange();
    r.selectNodeContents(el);
    r.collapse(false);
    sel.addRange(r);
  }
}

function caretAfter(el) {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return;
  const r = sel.getRangeAt(0);
  r.collapse(false);
  sel.removeAllRanges();
  sel.addRange(r);
}

export function insertRichMention(el, { kind, id, display }, { range = null, ask = false } = {}) {
  if (!el) return null;
  el.focus();
  const sel = window.getSelection();
  let use = range || savedRange;
  if (!use && sel && sel.rangeCount) {
    const cur = sel.getRangeAt(0);
    if (el.contains(cur.startContainer)) use = cur.cloneRange();
  }
  if (use) {
    sel.removeAllRanges();
    sel.addRange(use);
  }
  // 光标可能还停在上一份（已经被换掉的）编辑器里：那种 range 插进去等于插到虚空，
  // 所以只认落在这个容器里的 range，否则老老实实追加到末尾。
  const cur = sel.rangeCount ? sel.getRangeAt(0) : null;
  const r = cur && el.contains(cur.startContainer) ? cur : null;
  if (r) r.deleteContents();
  const chip = mentionEl(kind, id, display || mentionDisplay(kind, id), Date.now());
  const space = document.createTextNode(' ');
  if (r) {
    r.insertNode(chip);
    r.insertNode(space);
    r.setStartAfter(space);
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
  } else {
    el.appendChild(chip);
    el.appendChild(space);
  }
  savedRange = null;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  // 刚插进来的这一枚，旁边挂一个小小的「改显示」：
  // 不抢焦点、不打断写字，想改再点它（双击 chip 也可以）
  if (ask) setTimeout(() => { if (chip.isConnected) showRenameHint(chip); }, 30);
  return chip;
}

/** 插入一整段引用（独占一段）。 */
export function insertRichBlock(el, { kind, id, display }) {
  if (!el) return null;
  el.focus();
  const sel = window.getSelection();
  const cur = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
  const use = savedRange && el.contains(savedRange.startContainer) ? savedRange
    : (cur && el.contains(cur.startContainer) ? cur : null);
  const r = use || null;
  if (r) {
    sel.removeAllRanges();
    sel.addRange(r);
    r.deleteContents();
  }
  const blk = mentionBlockEl(kind, id, display || mentionDisplay(kind, id), Date.now());
  const br = document.createElement('br');
  if (r) {
    r.insertNode(br);
    r.insertNode(blk);
    r.setStartAfter(br);
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
  } else {
    el.appendChild(blk);
    el.appendChild(br);
  }
  savedRange = null;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  return blk;
}

export function insertRichImage(el, src) {
  if (!el || !src) return;
  el.focus();
  const sel = window.getSelection();
  if (savedRange) { sel.removeAllRanges(); sel.addRange(savedRange); }
  const cur = sel.rangeCount ? sel.getRangeAt(0) : null;
  const r = cur && el.contains(cur.startContainer) ? cur : null;
  const img = document.createElement('img');
  img.src = src;
  img.alt = '';
  img.className = 'rich-img';
  if (r) {
    r.deleteContents();
    r.insertNode(img);
    r.setStartAfter(img);
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
  } else el.appendChild(img);
  savedRange = null;
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

/* ---------- 选择器 ---------- */
let popEl = null;
let popKey = null;

function closePop() {
  if (popKey) document.removeEventListener('keydown', popKey, true);
  popKey = null;
  if (popEl) { popEl.remove(); popEl = null; }
}

function popShell(title, placeholder) {
  closePop();
  popEl = document.createElement('div');
  popEl.className = 'ref-pop';
  popEl.innerHTML = `
    <div class="ref-bg"></div>
    <div class="ref-card" role="dialog" aria-label="${esc(title)}">
      <div class="ref-head">${esc(title)}
        <button type="button" class="ref-block" data-refblock title="整段引用：把原文摘一小段嵌进来">整段</button>
        <button class="btn quiet icon" data-refclose aria-label="关闭">${icon('x', 14)}</button></div>
      <input class="ref-input" placeholder="${esc(placeholder)}" aria-label="搜索">
      <div class="ref-list"></div>
      <div class="ref-foot">↑↓ 选择 · ↵ 插入 · esc 取消</div>
    </div>`;
  document.body.appendChild(popEl);
  popEl.querySelector('.ref-bg').onclick = closePop;
  popEl.querySelector('[data-refclose]').onclick = closePop;
  return popEl;
}

function paintList(host, items, onPick, active = 0) {
  const listEl = host.querySelector('.ref-list');
  if (!items.length) {
    listEl.innerHTML = '<p class="ref-empty">没有找到。换个词试试。</p>';
    return;
  }
  listEl.innerHTML = items.map((it, i) => `
    <button class="ref-item ${i === active ? 'on' : ''}" data-i="${i}">
      <span class="ref-kind">${esc(KIND_LABEL[it.kind] || '')}</span>
      <span class="ref-main"><b>${esc(it.display)}</b><small>${esc(it.sub || '')}</small></span>
      ${it.pinned ? '<span class="ref-pin">固定</span>' : ''}
    </button>`).join('');
  listEl.querySelectorAll('[data-i]').forEach((b) => b.onclick = () => onPick(items[Number(b.dataset.i)]));
  listEl.querySelector('.ref-item.on')?.scrollIntoView({ block: 'nearest' });
}

function wireKeys(host, getItems, onPick) {
  let active = 0;
  const input = host.querySelector('.ref-input');
  const refresh = () => {
    const q = input.value.trim().toLowerCase();
    const items = getItems().filter((it) => !q || `${it.display} ${it.sub || ''}`.toLowerCase().includes(q));
    active = 0;
    paintList(host, items, onPick, active);
    return items;
  };
  input.addEventListener('input', refresh);
  input.addEventListener('keydown', (e) => {
    const items = getItems().filter((it) => !input.value.trim() || `${it.display} ${it.sub || ''}`.toLowerCase().includes(input.value.trim().toLowerCase()));
    if (e.key === 'ArrowDown') { e.preventDefault(); active = Math.min(items.length - 1, active + 1); paintList(host, items, onPick, active); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(0, active - 1); paintList(host, items, onPick, active); }
    else if (e.key === 'Enter') { e.preventDefault(); if (items[active]) onPick(items[active]); }
    else if (e.key === 'Escape') { e.preventDefault(); closePop(); }
  });
  popKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); closePop(); } };
  document.addEventListener('keydown', popKey, true);
  refresh();
  setTimeout(() => input.focus(), 20);
}

function noteItems(exclude = '') {
  return visibleNotes().filter((n) => n.id !== exclude).map((n) => ({
    kind: 'note', id: n.id, display: n.title || '无标题',
    sub: stripMd(n.body || '').slice(0, 54),
  }));
}

function journalItems() {
  return list('journal').filter((j) => (j.body || '').trim())
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .map((j) => ({
      kind: 'journal', id: j.date, display: `${j.date} 的日记`,
      sub: stripMd(j.body).slice(0, 54),
    }));
}

function shelfItems() {
  return list('shelf').map((s) => ({
    kind: 'shelf', id: s.id, display: s.title || '未命名',
    sub: [s.creator, s.kind === 'book' ? '书' : s.kind === 'film' ? '影' : s.kind === 'music' ? '音' : '摘录'].filter(Boolean).join(' · '),
  }));
}

async function stickerItems() {
  const out = [];
  for (const b of boardList()) {
    let data;
    try { data = await loadBoard(b.id); } catch { continue; }
    for (const st of data.stickers || []) {
      const text = String(st.text || (st.items || []).map((i) => (typeof i === 'string' ? i : i.text)).filter(Boolean).join(' · ') || '').replace(/\s+/g, ' ').trim();
      if (!text) continue;
      out.push({ kind: 'sticker', id: `${b.id}/${st.id}`, display: b.name || '贴纸', sub: text.slice(0, 54) });
      if (out.length >= 160) return out;
    }
  }
  return out;
}

export function openRefPicker(kind, { onPick, title, exclude = '' } = {}) {
  const host = popShell(title || `引用${KIND_LABEL[kind] || ''}`, '搜索标题或内容');
  let items = [];
  let ready = false;
  let blockMode = false;
  const blockBtn = host.querySelector('[data-refblock]');
  blockBtn.onclick = (e) => {
    e.preventDefault();
    blockMode = !blockMode;
    blockBtn.classList.toggle('on', blockMode);
  };
  const pick = (it) => { if (!it) return; closePop(); onPick?.({ ...it, block: blockMode }); };
  let active = 0;
  const hitsNow = () => {
    const q = host.querySelector('.ref-input').value.trim().toLowerCase();
    return items.filter((it) => !q || `${it.display} ${it.sub || ''}`.toLowerCase().includes(q));
  };
  const refresh = () => {
    active = 0;
    paintList(host, hitsNow(), pick, active);
  };
  const input = host.querySelector('.ref-input');
  input.addEventListener('input', refresh);
  input.addEventListener('keydown', (e) => {
    const hits = hitsNow();
    if (e.key === 'ArrowDown') { e.preventDefault(); active = Math.min(hits.length - 1, active + 1); paintList(host, hits, pick, active); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(0, active - 1); paintList(host, hits, pick, active); }
    else if (e.key === 'Enter') { e.preventDefault(); if (hits[active]) pick(hits[active]); }
    else if (e.key === 'Escape') { e.preventDefault(); closePop(); }
  });
  popKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); closePop(); } };
  document.addEventListener('keydown', popKey, true);

  if (kind === 'sticker') {
    host.querySelector('.ref-list').innerHTML = '<p class="ref-empty">正在翻剪贴板…</p>';
    stickerItems().then((arr) => {
      if (!popEl || popEl !== host) return;
      items = arr;
      ready = true;
      refresh();
    });
  } else {
    items = kind === 'journal' ? journalItems() : kind === 'shelf' ? shelfItems() : noteItems(exclude);
    ready = true;
    refresh();
  }
  setTimeout(() => input.focus(), 20);
  return { close: closePop, ready: () => ready };
}

export function openSlashPalette({ onPick } = {}) {
  const opts = [
    { key: 'n', kind: 'note', label: '笔记', sub: '引用一则笔记' },
    { key: 'd', kind: 'journal', label: '日记', sub: '引用某一天的日记' },
    { key: 'c', kind: 'shelf', label: '收藏', sub: '引用一本书 / 一部电影' },
    { key: 's', kind: 'sticker', label: '贴纸', sub: '引用剪贴板里的一张纸' },
  ];
  const host = popShell('插入引用', '输入 n / d / c / s');
  const input = host.querySelector('.ref-input');
  let hits = opts;
  const paint = () => {
    const q = input.value.trim().toLowerCase();
    hits = opts.filter((o) => !q || o.key === q || (q.length > 1 && o.kind.includes(q)));
    host.querySelector('.ref-list').innerHTML = hits.map((o, i) => `
      <button class="ref-item ${i === 0 ? 'on' : ''}" data-k="${o.kind}">
        <span class="ref-kind">/${o.key}</span>
        <span class="ref-main"><b>${esc(o.label)}</b><small>${esc(o.sub)}</small></span>
      </button>`).join('');
    host.querySelectorAll('[data-k]').forEach((b) => b.onclick = () => {
      const k = b.dataset.k;
      closePop();
      onPick?.(k);
    });
  };
  input.addEventListener('input', paint);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const k = hits[0]?.kind;
      if (k) { closePop(); onPick?.(k); }
    } else if (e.key === 'Escape') { e.preventDefault(); closePop(); }
  });
  popKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); closePop(); } };
  document.addEventListener('keydown', popKey, true);
  paint();
  setTimeout(() => input.focus(), 20);
}

/** 跳到被引用的笔记后，把显示文字所在的那一段轻轻亮一下。 */
export function flashText(root, text) {
  const needle = String(text || '').trim().slice(0, 80);
  if (!root || !needle) return false;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    const i = String(node.nodeValue || '').indexOf(needle);
    if (i < 0) continue;
    try {
      const r = document.createRange();
      r.setStart(node, i);
      r.setEnd(node, i + needle.length);
      if (window.CSS && CSS.highlights && typeof Highlight === 'function') {
        const h = new Highlight(r);
        CSS.highlights.set('mention-hit', h);
        setTimeout(() => { try { CSS.highlights.delete('mention-hit'); } catch { /* ignore */ } }, 2400);
      } else {
        const el = node.parentElement;
        el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
        el?.classList.add('mention-flash');
        setTimeout(() => el?.classList.remove('mention-flash'), 2000);
      }
      return true;
    } catch { return false; }
  }
  return false;
}

/* ---------- 插入后的「改显示」小提示 ---------- */
let hintEl = null;
let hintTimer = 0;
let hintOff = null;
function closeRenameHint() {
  clearTimeout(hintTimer);
  if (hintOff) { document.removeEventListener('pointerdown', hintOff, true); hintOff = null; }
  if (hintEl) { hintEl.remove(); hintEl = null; }
}

function showRenameHint(chip) {
  closeRenameHint();
  const r = chip.getBoundingClientRect();
  hintEl = document.createElement('button');
  hintEl.type = 'button';
  hintEl.className = 'mention-hint';
  hintEl.innerHTML = `${icon('edit', 10)}<span>改显示</span>`;
  document.body.appendChild(hintEl);
  const w = hintEl.offsetWidth || 74;
  const h = hintEl.offsetHeight || 22;
  let left = r.right + 6;
  if (left + w > window.innerWidth - 8) left = Math.max(8, r.left - w - 6);
  let top = r.top + (r.height - h) / 2;
  top = Math.max(8, Math.min(window.innerHeight - h - 8, top));
  hintEl.style.left = `${Math.round(left)}px`;
  hintEl.style.top = `${Math.round(top)}px`;
  hintEl.onclick = () => { closeRenameHint(); editMentionDisplay(chip, { fresh: true }); };
  hintOff = (ev) => { if (!hintEl || !hintEl.contains(ev.target)) closeRenameHint(); };
  setTimeout(() => document.addEventListener('pointerdown', hintOff, true), 0);
  hintTimer = setTimeout(closeRenameHint, 6000);
}

/* ---------- 绑定 ---------- */
let mentionEditEl = null;
let mentionEditOff = null;
function closeMentionEdit() {
  if (mentionEditOff) { document.removeEventListener('pointerdown', mentionEditOff, true); mentionEditOff = null; }
  if (mentionEditEl) { mentionEditEl.remove(); mentionEditEl = null; }
}

function editMentionDisplay(chip, { fresh = false } = {}) {
  closeMentionEdit();
  const kind = chip.dataset.mk;
  const id = chip.dataset.mid;
  const old = chip.dataset.display || chip.textContent || '';
  const base = mentionDisplay(kind, id);
  const r = chip.getBoundingClientRect();
  mentionEditEl = document.createElement('div');
  mentionEditEl.className = 'mention-edit';
  mentionEditEl.style.left = `${Math.min(window.innerWidth - 258, Math.max(8, r.left - 4))}px`;
  mentionEditEl.style.top = `${Math.min(window.innerHeight - 168, r.bottom + 8)}px`;
  mentionEditEl.innerHTML = `
    <div class="me-h"><span class="me-k">${esc(KIND_LABEL[kind] || '引用')}</span>
      <button type="button" class="me-x" aria-label="关闭">${icon('x', 11)}</button></div>
    <label class="me-lab">显示为</label>
    <input class="me-input" value="${esc(old)}" maxlength="80" spellcheck="false">
    <div class="me-hint">回车就好；也可以写成一个短句，读起来更顺</div>
    <div class="me-foot">
      <button type="button" class="btn ghost sm" data-mebase>用原标题</button>
      <button type="button" class="btn sm" data-meok>好了</button>
    </div>`;
  document.body.appendChild(mentionEditEl);
  const input = mentionEditEl.querySelector('.me-input');
  const apply = (v) => {
    const val = String(v || '').trim();
    if (!val) return;
    chip.dataset.display = val;
    chip.textContent = val;
    chip.closest('[contenteditable="true"]')?.dispatchEvent(new Event('input', { bubbles: true }));
    if (chip.classList.contains('mention') && chip.closest('.stk-text')) {
      chip.closest('.stk-text')?.dispatchEvent(new Event('input', { bubbles: true }));
    }
  };
  const done = (save, val) => {
    if (save) apply(val ?? input.value);
    closeMentionEdit();
    if (fresh) {
      // 插完就改的，把光标送回正文末尾，接着写
      const host = chip.closest('[contenteditable="true"]');
      if (host) {
        host.focus();
        const sel = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(host);
        range.collapse(false);
        sel.removeAllRanges();
        sel.addRange(range);
      }
    }
  };
  mentionEditEl.querySelector('.me-x').onclick = () => done(false);
  mentionEditEl.querySelector('[data-meok]').onclick = () => done(true);
  mentionEditEl.querySelector('[data-mebase]').onclick = () => done(true, base);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); done(true); }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(false); }
  });
  mentionEditOff = (ev) => {
    if (mentionEditEl && mentionEditEl.contains(ev.target)) return;
    done(false);
  };
  setTimeout(() => document.addEventListener('pointerdown', mentionEditOff, true), 0);
  setTimeout(() => { input.focus(); input.select(); }, 20);
}

export function bindMentionClicks(root, ctx, fromNote = null) {
  if (!root) return;
  let clickTimer = null;
  root.addEventListener('click', (e) => {
    const a = e.target.closest('.mention');
    if (!a) return;
    e.preventDefault();
    e.stopPropagation();
    clearTimeout(clickTimer);
    clickTimer = setTimeout(() => openMentionTarget(a.dataset.mk, a.dataset.mid, ctx, fromNote, a.dataset.display || a.textContent), 210);
  });
  // 键盘：tab 到 chip 上按回车，等于点它
  root.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const a = e.target.closest?.('.mention');
    if (!a || !root.contains(a)) return;
    e.preventDefault();
    e.stopPropagation();
    openMentionTarget(a.dataset.mk, a.dataset.mid, ctx, fromNote, a.dataset.display || a.textContent);
  });
  root.addEventListener('dblclick', (e) => {
    const a = e.target.closest('.mention');
    if (!a) return;
    if (!a.closest('[contenteditable="true"]')) return;
    e.preventDefault();
    e.stopPropagation();
    clearTimeout(clickTimer);
    editMentionDisplay(a);
  });
}

/** 点引用：不再直接换页，先开一扇"即看即走"的小窗。 */
export function openMentionTarget(kind, id, ctx, fromNote = null, hitText = '') {
  if (!kind || !id) return;
  openInstant(kind, id, ctx, { hitText });
}

/** 在 contenteditable 里接住 @ 与 /：@ 只选同类，/ 先选类型。 */
function insertTextAt(el, text) {
  el.focus();
  const sel = window.getSelection();
  if (savedRange && el.contains(savedRange.startContainer)) {
    sel.removeAllRanges();
    sel.addRange(savedRange);
  }
  document.execCommand('insertText', false, text);
  savedRange = null;
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

export function insertRichHtml(el, html) {
  if (!el || !html) return;
  el.focus();
  const sel = window.getSelection();
  if (savedRange && el.contains(savedRange.startContainer)) {
    sel.removeAllRanges();
    sel.addRange(savedRange);
  }
  const cur = sel.rangeCount ? sel.getRangeAt(0) : null;
  if (cur && el.contains(cur.startContainer)) {
    cur.deleteContents();
    const frag = cur.createContextualFragment(html);
    cur.insertNode(frag);
    cur.collapse(false);
  } else {
    el.insertAdjacentHTML('beforeend', html);
  }
  savedRange = null;
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

export function attachRichTyping(el, { onChange, excludeNote = '', atKind = 'note', paste = true } = {}) {
  if (!el) return;
  const onSel = () => {
    if (!el.isConnected) { document.removeEventListener('selectionchange', onSel); return; }
    const sel = window.getSelection();
    if (sel && sel.rangeCount && el.contains(sel.anchorNode)) savedRange = sel.getRangeAt(0).cloneRange();
  };
  document.addEventListener('selectionchange', onSel);
  el.addEventListener('keydown', (e) => {
    if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === '@') {
      e.preventDefault();
      saveRange(el);
      openRefPicker(atKind, {
        exclude: excludeNote,
        onPick: (it) => {
          if (it.block) insertRichBlock(el, it);
          else insertRichMention(el, it, { ask: true });
          onChange?.();
        },
      });
    } else if (e.key === '[') {
      // 自动补全双链：已经打了一个 [ 时再打一个，就把前一个吞掉换成 [[标题]]
      const sel = window.getSelection();
      if (!sel || !sel.rangeCount) return;
      const r = sel.getRangeAt(0);
      if (!r.collapsed || r.startContainer.nodeType !== 3) return;
      const before = String(r.startContainer.nodeValue || '').slice(0, r.startOffset);
      if (!before.endsWith('[')) return;
      e.preventDefault();
      const nr = r.cloneRange();
      nr.setStart(r.startContainer, r.startOffset - 1);
      nr.deleteContents();
      saveRange(el);
      openRefPicker('note', {
        exclude: excludeNote,
        onPick: (it) => {
          insertTextAt(el, `[[${it.display}]]`);
          onChange?.();
        },
      });
    } else if (e.key === '/') {
      e.preventDefault();
      saveRange(el);
      openSlashPalette({
        onPick: (kind) => openRefPicker(kind, {
          onPick: (it) => {
            if (it.block) insertRichBlock(el, it);
            else insertRichMention(el, it, { ask: true });
            onChange?.();
          },
        }),
      });
    }
  });
  if (!paste) return;
  el.addEventListener('paste', (e) => {
    const text = e.clipboardData?.getData('text/plain');
    if (text == null) return;
    e.preventDefault();
    saveRange(el);
    el.focus();
    document.execCommand('insertText', false, text);
    onChange?.();
  });
}
