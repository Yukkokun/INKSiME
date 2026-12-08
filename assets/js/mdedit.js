// mdedit.js — 笔记 / 日记的两套编辑方式。
//
// 1) 右键排版：像 Word 那样的基础文字编辑（粗斜体、字号、颜色、高亮、对齐、标题），
//    结果存成小撮白名单内联 HTML，和 Markdown 共用一份正文。
// 2) Markdown 面板：左边写源码、右边实时成稿；点"退出编辑"就把源码收起来看效果。

import { esc, debounce } from './utils.js';
import { icon } from './icons.js';
import { contextMenu, pickColorAt, toast } from './ui.js';
import { md, outlineOf } from './markdown.js';
import { bindMentionClicks } from './mentions.js';
import { addMoment, quoteTarget } from './moment.js';

const MDE_SIZES = [13, 14, 15, 16, 17, 18, 20, 22, 24, 28, 32, 40];
const MDE_COLORS = ['#1b1813', '#a8382a', '#2f4f86', '#3f6b4a', '#8a5a2b', '#7a6a8a', '#c9765a', '#4f7a7a', '#b8a06a', '#6b6259'];

/* ============================== 右键排版 ============================== */

let fmtRange = null;

function mdeRestoreRange(el) {
  if (!el) return false;
  const sel = window.getSelection();
  const ok = fmtRange && el.contains(fmtRange.startContainer) && el.contains(fmtRange.endContainer);
  el.focus();
  if (!sel) return false;
  sel.removeAllRanges();
  if (ok) sel.addRange(fmtRange);
  else {
    const r = document.createRange();
    r.selectNodeContents(el);
    r.collapse(false);
    sel.addRange(r);
  }
  return true;
}

function mdeSaveRange(el) {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return;
  const r = sel.getRangeAt(0);
  if (el.contains(r.startContainer) && el.contains(r.endContainer)) fmtRange = r.cloneRange();
}

function mdeFireInput(el, onChange) {
  mdeSaveRange(el);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  onChange?.();
}

function mdeExec(el, cmd, val, onChange) {
  mdeRestoreRange(el);
  document.execCommand('styleWithCSS', false, false);
  document.execCommand(cmd, false, val ?? null);
  mdeFireInput(el, onChange);
}

/** 推理浏览器留下的 <font color>，换成干净的 span，存起来更稳定。 */
function mdeNormalizeFonts(el) {
  el.querySelectorAll('font[color]').forEach((f) => {
    const span = document.createElement('span');
    const color = f.getAttribute('color') || '';
    if (/^#|^rgb/i.test(color)) span.style.color = color;
    while (f.firstChild) span.appendChild(f.firstChild);
    f.replaceWith(span);
  });
}

export function mdeApplySize(el, px, onChange) {
  mdeRestoreRange(el);
  document.execCommand('styleWithCSS', false, false);
  document.execCommand('fontSize', false, '7');
  const hit = [...el.querySelectorAll('font[size="7"]')];
  hit.forEach((f) => {
    const span = document.createElement('span');
    span.style.fontSize = `${px}px`;
    while (f.firstChild) span.appendChild(f.firstChild);
    f.replaceWith(span);
  });
  if (!hit.length) {
    // 没有选中文字：字号只对"接着写的字"生效，这里给个提示，别让人以为坏了
    toast('先选中要改的字，再调字号');
  }
  mdeFireInput(el, onChange);
}

export function mdeApplyColor(el, hex, onChange, background = false) {
  mdeRestoreRange(el);
  document.execCommand('styleWithCSS', false, false);
  if (background) document.execCommand('hiliteColor', false, hex);
  else document.execCommand('foreColor', false, hex);
  if (!background) mdeNormalizeFonts(el);
  mdeFireInput(el, onChange);
}

export function mdeApplyBlock(el, tag, onChange) {
  mdeRestoreRange(el);
  document.execCommand('styleWithCSS', false, false);
  document.execCommand('formatBlock', false, tag);
  mdeFireInput(el, onChange);
}

export function mdeClearFormat(el, onChange) {
  mdeRestoreRange(el);
  document.execCommand('styleWithCSS', false, false);
  document.execCommand('removeFormat');
  document.execCommand('formatBlock', false, '<div>');
  mdeFireInput(el, onChange);
}

function mdeWrapTag(el, tag, onChange) {
  if (!mdeRestoreRange(el)) return;
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return;
  const r = sel.getRangeAt(0);
  if (r.collapsed) { toast('先选中要改的字'); return; }
  const box = document.createElement(tag);
  box.appendChild(r.extractContents());
  r.insertNode(box);
  sel.removeAllRanges();
  const nr = document.createRange();
  nr.selectNodeContents(box);
  sel.addRange(nr);
  mdeFireInput(el, onChange);
}

function mdeOpenFormatMenu(x, y, el, onChange) {
  const act = (fn) => () => { mdeRestoreRange(el); fn(); };
  contextMenu({
    x,
    y,
    items: [
      { head: '文字' },
      { label: '粗体', icon: 'bold', key: '⌘B', onClick: act(() => mdeExec(el, 'bold', null, onChange)) },
      { label: '斜体', icon: 'italic', key: '⌘I', onClick: act(() => mdeExec(el, 'italic', null, onChange)) },
      { label: '下划线', icon: 'under', key: '⌘U', onClick: act(() => mdeExec(el, 'underline', null, onChange)) },
      { label: '删除线', icon: 'strike', onClick: act(() => mdeExec(el, 'strikeThrough', null, onChange)) },
      { label: '高亮', icon: 'highlighter', onClick: act(() => mdeApplyColor(el, '#ffe9a8', onChange, true)) },
      '-',
      {
        label: '字号',
        icon: 'fontSize',
        submenu: () => [
          { head: '字号（选中文字后点）' },
          {
            chips: {
              value: '16',
              options: MDE_SIZES.map((n) => ({ id: String(n), label: `${n}` })),
              onPick: (id) => mdeApplySize(el, Number(id), onChange),
            },
          },
        ],
      },
      {
        label: '颜色',
        icon: 'palette',
        submenu: () => [
          { head: '文字颜色' },
          {
            swatches: {
              value: '',
              stay: true,
              options: MDE_COLORS.map((c) => ({ id: c, color: c, label: c })),
              onPick: (c) => mdeApplyColor(el, c, onChange),
            },
          },
          {
            label: '自定义颜色…',
            icon: 'palette',
            onClick: () => {
              pickColorAt('#a8382a', null).then((hex) => { if (hex) mdeApplyColor(el, hex, onChange); });
            },
          },
        ],
      },
      {
        label: '对齐',
        icon: 'alignL',
        submenu: () => [
          { label: '左对齐', icon: 'alignL', onClick: act(() => mdeExec(el, 'justifyLeft', null, onChange)) },
          { label: '居中', icon: 'alignC', onClick: act(() => mdeExec(el, 'justifyCenter', null, onChange)) },
          { label: '右对齐', icon: 'alignR', onClick: act(() => mdeExec(el, 'justifyRight', null, onChange)) },
          { label: '两端对齐', icon: 'alignV', onClick: act(() => mdeExec(el, 'justifyFull', null, onChange)) },
        ],
      },
      {
        label: '标题',
        icon: 'heading',
        submenu: () => [
          { label: '大标题 H1', onClick: act(() => mdeApplyBlock(el, '<h1>', onChange)) },
          { label: '标题 H2', onClick: act(() => mdeApplyBlock(el, '<h2>', onChange)) },
          { label: '小标题 H3', onClick: act(() => mdeApplyBlock(el, '<h3>', onChange)) },
          '-',
          { label: '正文', onClick: act(() => mdeApplyBlock(el, '<div>', onChange)) },
        ],
      },
      {
        label: '段落样式',
        icon: 'quote',
        submenu: () => [
          { label: '引用块', desc: '独立成段的摘录，左边一条竖线', onClick: act(() => mdeApplyBlock(el, '<blockquote>', onChange)) },
          { label: '行内代码', desc: '等宽小字，适合命令、文件名', onClick: act(() => mdeWrapTag(el, 'code', onChange)) },
        ],
      },
      '-',
      { label: '剪切', icon: 'scissors', key: '⌘X', onClick: act(() => mdeExec(el, 'cut', null, onChange)) },
      { label: '复制', icon: 'copy', key: '⌘C', onClick: act(() => mdeExec(el, 'copy', null, onChange)) },
      {
        label: '粘贴',
        icon: 'paste',
        key: '⌘V',
        onClick: act(async () => {
          try {
            const text = await navigator.clipboard.readText();
            mdeRestoreRange(el);
            document.execCommand('insertText', false, text);
            mdeFireInput(el, onChange);
          } catch { toast('浏览器没允许读剪贴板，按 Ctrl/⌘+V 吧'); }
        }),
      },
      { label: '全选', onClick: act(() => mdeExec(el, 'selectAll', null, onChange)) },
      '-',
      { label: '清除格式', icon: 'eraser', desc: '字色、字号、标题一并回到正文', onClick: act(() => mdeClearFormat(el, onChange)) },
      '-',
      {
        label: '引用到「此刻」',
        icon: 'spark',
        desc: '把选中的字放进 One Moment 暂存箱',
        onClick: act(() => {
          const t = quoteTarget({ target: el });
          if (!t) { toast('先选中一段文字'); return; }
          addMoment(t);
          toast('已放进「此刻」');
        }),
      },
    ],
  });
}

/** 让一块 contenteditable 支持右键排版。返回解绑函数。 */
export function attachRichFormat(el, { onChange } = {}) {
  if (!el) return () => {};
  const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
  const onCtx = (e) => {
    if (coarse) return;                       // 触屏长按还是用系统菜单（粘贴/选择更顺手）
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return;
    const r = sel.getRangeAt(0);
    if (!el.contains(r.startContainer)) return;
    e.preventDefault();
    fmtRange = r.cloneRange();
    mdeOpenFormatMenu(e.clientX, e.clientY, el, onChange);
  };
  el.addEventListener('contextmenu', onCtx);
  return () => el.removeEventListener('contextmenu', onCtx);
}

/* ============================== Markdown 面板 ============================== */

let mdeSeq = 0;

function mdeOffsetOf(text, line) {
  const lines = String(text).split('\n');
  let n = 0;
  for (let i = 0; i < Math.min(line, lines.length); i++) n += lines[i].length + 1;
  return n;
}

/**
 * 在一个容器里装出 Markdown 编辑面板。
 *   mountMdPane(host, { text, onChange, ctx, onWiki })
 * 返回 { text(), setText(), focus(), gotoLine(), gotoHeading(), setMode(), render(), destroy() }
 */
export function mountMdPane(host, { text = '', onChange, ctx = null, onWiki = null } = {}) {
  if (!host) return null;
  const uid = `mde${++mdeSeq}`;
  const startRead = host.dataset.mdeMode === 'read';
  host.innerHTML = `
    <div class="mde" data-mode="${startRead ? 'read' : 'split'}">
      <div class="mde-bar">
        <span class="mde-tag">MD</span>
        <span class="mde-note">左边写 Markdown，右边实时成稿</span>
        <button type="button" class="mde-btn" data-mde="toggle">${startRead ? '继续编辑' : '退出编辑'}</button>
      </div>
      <div class="mde-tools">
        <button type="button" data-ins="h2" title="二级标题">H2</button>
        <button type="button" data-ins="ul" title="无序列表">列表</button>
        <button type="button" data-ins="task" title="任务清单">待办</button>
        <button type="button" data-ins="quote" title="引用">引用</button>
        <button type="button" data-ins="code" title="代码块">代码</button>
        <button type="button" data-ins="table" title="表格">表格</button>
        <button type="button" data-ins="hr" title="分隔线">—</button>
      </div>
      <div class="mde-body">
        <div class="mde-src"><textarea spellcheck="false" aria-label="Markdown 源码"></textarea></div>
        <article class="mde-pv md" aria-label="成稿预览"></article>
      </div>
      <div class="mde-foot">
        <span class="mde-count"></span>
        <span class="mde-help">Tab 缩进 · ⌘B 加粗 · ⌘↩ 退出编辑</span>
      </div>
    </div>`;
  const root = host.querySelector('.mde');
  const ta = host.querySelector('.mde-src textarea');
  const pv = host.querySelector('.mde-pv');
  const toggle = host.querySelector('[data-mde="toggle"]');
  const count = host.querySelector('.mde-count');
  const note = host.querySelector('.mde-note');
  let mode = startRead ? 'read' : 'split';
  let current = String(text || '');
  let timer = 0;
  let savedSel = 0;

  ta.value = current;
  if (ctx) bindMentionClicks(pv, ctx, null);   // 委派在容器上，只绑一次

  const bindWiki = () => {
    if (!onWiki) return;
    pv.querySelectorAll('[data-wiki]').forEach((a) => {
      a.addEventListener('click', (e) => {
        e.preventDefault();
        onWiki(a.dataset.wiki);
      });
    });
  };

  const render = () => {
    const heads = outlineOf(current);
    pv.innerHTML = md(current) || '<p class="mde-empty">左边写点什么，右边就会成稿。</p>';
    [...pv.querySelectorAll('h1,h2,h3,h4,h5,h6')].forEach((h, i) => { h.id = `${uid}-h${i}`; });
    bindWiki();
    const n = current.replace(/\s+/g, '').length;
    count.textContent = `${n} 字 · ${heads.length} 个标题${n ? ` · 约 ${Math.max(1, Math.round(n / 300))} 分钟` : ''}`;
    note.textContent = heads.length
      ? `${heads.length} 个标题：${heads.slice(0, 3).map((h) => h.text).join(' / ')}${heads.length > 3 ? ' …' : ''}`
      : '左边写 Markdown，右边实时成稿';
  };

  const setMode = (m) => {
    mode = m;
    root.dataset.mode = m;
    host.dataset.mdeMode = m;
    toggle.textContent = m === 'read' ? '继续编辑' : '退出编辑';
    if (m === 'read') {
      if (timer) { clearTimeout(timer); timer = 0; }
      savedSel = ta.selectionStart;
      current = ta.value;
      render();
      onChange?.(current);
      pv.scrollTop = 0;
    } else {
      ta.focus({ preventScroll: true });
      ta.setSelectionRange(savedSel, savedSel);
    }
  };

  const MDE_SNIPPETS = {
    h2: '## 小标题\n\n',
    ul: '- 第一项\n- 第二项\n',
    task: '- [ ] 待办\n- [ ] 再一件\n',
    quote: '> 引用一段话\n',
    code: '```\n在这里写代码\n```\n',
    table: '| 列一 | 列二 |\n| --- | --- |\n| 内容 | 内容 |\n',
    hr: '---\n',
  };
  const insertSnippet = (kind) => {
    if (mode === 'read') setMode('split');
    const snip = MDE_SNIPPETS[kind];
    if (!snip) return;
    const pos = ta.selectionStart;
    const head = ta.value.slice(0, pos);
    const tail = ta.value.slice(pos);
    const pad = head && !head.endsWith('\n') ? '\n' : '';
    ta.value = `${head}${pad}${snip}${tail}`;
    const at = head.length + pad.length + snip.length;
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(at, at);
    onInput();
  };
  host.querySelectorAll('[data-ins]').forEach((b) => {
    b.onclick = () => { insertSnippet(b.dataset.ins); };
  });

  const onInput = () => {
    current = ta.value;
    clearTimeout(timer);
    timer = setTimeout(() => { timer = 0; render(); onChange?.(current); }, 150);
  };

  toggle.onclick = () => {
    if (mode === 'read') { setMode('split'); return; }
    setMode('read');
  };

  ta.addEventListener('input', onInput);
  ta.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key === 'Tab') {
      e.preventDefault();
      const s = ta.selectionStart;
      ta.setRangeText('  ', s, ta.selectionEnd, 'end');
      onInput();
      return;
    }
    if (!(e.metaKey || e.ctrlKey)) return;
    const k = e.key.toLowerCase();
    if (k === 'enter') { e.preventDefault(); setMode(mode === 'read' ? 'split' : 'read'); return; }
    if (k === 'b' || k === 'i') {
      e.preventDefault();
      const mark = k === 'b' ? '**' : '*';
      const s = ta.selectionStart;
      const t = ta.selectionEnd;
      const sel = ta.value.slice(s, t) || (k === 'b' ? '加粗' : '斜体');
      const next = `${ta.value.slice(0, s)}${mark}${sel}${mark}${ta.value.slice(t)}`;
      ta.value = next;
      ta.setSelectionRange(s + mark.length, s + mark.length + sel.length);
      onInput();
    }
  });

  const api = {
    el: root,
    text: () => ta.value,
    setText: (v) => { current = String(v || ''); ta.value = current; render(); },
    focus: () => {
      if (mode !== 'split') return;
      ta.focus({ preventScroll: true });
      ta.setSelectionRange(savedSel, savedSel);
      ta.scrollTop = 0;
      pv.scrollTop = 0;
    },
    mode: () => mode,
    setMode,
    render,
    gotoLine: (line) => {
      if (mode === 'read') setMode('split');
      const off = mdeOffsetOf(ta.value, Number(line) || 0);
      ta.focus();
      ta.setSelectionRange(off, off);
      const lh = 1.85 * 12.5;
      ta.scrollTop = Math.max(0, off > 0 ? (ta.value.slice(0, off).split('\n').length - 3) * lh : 0);
    },
    gotoHeading: (want) => {
      const heads = outlineOf(ta.value);
      const hit = heads.find((h) => h.text === want);
      if (hit) api.gotoLine(hit.index);
      else toast('这一行标题刚被改掉了');
    },
    destroy: () => {
      if (timer) clearTimeout(timer);
      host.innerHTML = '';
    },
  };
  render();
  return api;
}
