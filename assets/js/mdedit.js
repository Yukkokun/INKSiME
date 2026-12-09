// mdedit.js — 笔记 / 日记的两套编辑方式。
//
// 1) 右键排版：像 Word 那样的基础文字编辑（粗斜体、字号、颜色、高亮、对齐、标题），
//    结果存成小撮白名单内联 HTML，和 Markdown 共用一份正文。
// 2) Markdown 面板：左边写源码、右边实时成稿；点"退出编辑"就把源码收起来看效果。

import { esc, debounce } from './utils.js';
import { icon } from './icons.js';
import { contextMenu, pickColorAt, toast } from './ui.js';
import { md, outlineOf } from './markdown.js';
import { bindMentionClicks, openRefPicker } from './mentions.js';
import { attachMdPaste } from './paste.js';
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

/* 给"不会 Markdown"的人一张速查表：左边写法，右边说人话。 */
function openMdHelp() {
  const rows = [
    ['标题', '# 一级\n## 二级\n### 三级（一直到 ######）'],
    ['粗体 / 斜体', '**粗**　*斜*　~~删除~~　==高亮=='],
    ['代码', '`行内`　```js 代码块 ```'],
    ['链接 / 图片', '[文字](https://…)　![](图片地址)'],
    ['列表', '- 无序　1. 有序　- [ ] 待办'],
    ['引用 / 提示', '> 引用　> [!NOTE] 提示块'],
    ['表格', '| 列 | 列 |\n| --- | --- |\n| 值 | 值 |'],
    ['分隔线', '---'],
    ['脚注', '正文[^1]　[^1]: 注释写在文末'],
    ['目录 / 数学', '[TOC]　$E=mc^2$　$$ 块级公式 $$'],
  ];
  const host = document.createElement('div');
  host.className = 'md-cheat';
  host.innerHTML = `
    <div class="mc-bg" data-mcclose></div>
    <section class="mc-card" role="dialog" aria-label="Markdown 速查">
      <header class="mc-head"><h3>Markdown 速查</h3><span class="hint">工具栏上都有对应的按钮，不用记</span>
        <button class="btn quiet icon" type="button" data-mcclose aria-label="关闭">${icon('x', 15)}</button></header>
      <div class="mc-list">
        ${rows.map(([name, sample]) => `<div class="mc-row"><b>${esc(name)}</b><code>${esc(sample)}</code></div>`).join('')}
      </div>
      <footer class="mc-foot"><span class="hint">写完点「退出编辑」，右边就能看到效果</span>
        <button class="btn sm" type="button" data-mcclose>知道了</button></footer>
    </section>`;
  document.body.appendChild(host);
  const close = () => { host.remove(); document.removeEventListener('keydown', onKey, true); };
  const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  document.addEventListener('keydown', onKey, true);
  host.querySelectorAll('[data-mcclose]').forEach((b) => { b.onclick = close; });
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
export function mountMdPane(host, { text = '', onChange, ctx = null, onWiki = null, pickImage = null } = {}) {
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
        <div class="mde-tg">
          <button type="button" class="mde-head" data-mde="head" title="标题级别：H1–H6 / 正文"><b>正文</b>${icon('chevD', 9)}</button>
        </div>
        <div class="mde-tg">
          <button type="button" data-inline="bold" title="粗体（⌘B）">${icon('bold', 15)}</button>
          <button type="button" data-inline="italic" title="斜体（⌘I）">${icon('italic', 15)}</button>
          <button type="button" data-inline="strike" title="删除线">${icon('strike', 15)}</button>
        </div>
        <div class="mde-tg">
          <button type="button" data-ins="ul" title="无序列表">${icon('list', 15)}</button>
          <button type="button" data-ins="ol" title="有序列表">${icon('listOl', 15)}</button>
          <button type="button" data-ins="task" title="任务清单">${icon('todos', 15)}</button>
        </div>
        <div class="mde-tg">
          <button type="button" data-ins="quote" title="引用">${icon('quote', 15)}</button>
          <button type="button" data-ins="fence" title="代码块">${icon('code', 15)}</button>
          <button type="button" data-ins="table" title="表格">${icon('table', 15)}</button>
          <button type="button" data-ins="hr" title="分隔线">${icon('hr', 15)}</button>
        </div>
        <div class="mde-tg mde-more-tg">
          <button type="button" data-mde="more" title="更多：链接、图片、高亮、数学、脚注、目录、提示块">${icon('more', 15)}</button>
        </div>
        <div class="mde-tg mde-x" data-mx hidden>
          <button type="button" data-xact="link" title="链接（⌘K）">${icon('ref', 15)}</button>
          <button type="button" data-xact="image" title="图片">${icon('image', 15)}</button>
          <button type="button" data-inline="mark" title="高亮">${icon('mark', 15)}</button>
          <button type="button" data-inline="codein" title="行内代码">${icon('code', 15)}</button>
          <button type="button" data-ins="math" title="数学块">${icon('fontSize', 15)}</button>
          <button type="button" data-xact="foot" title="脚注">${icon('notes', 15)}</button>
          <button type="button" data-ins="toc" title="目录">${icon('list', 15)}</button>
          <button type="button" data-ins="callout" title="提示块">${icon('quote', 15)}</button>
          <button type="button" data-xact="help" title="Markdown 速查">${icon('book', 15)}</button>
        </div>
        <div class="mde-sp"></div>
        <div class="mde-tg mde-view">
          <button type="button" data-stage="float" title="浮窗编辑（背景模糊）">${icon('window', 15)}</button>
          <button type="button" data-stage="full" title="占满整个窗口">${icon('expand', 15)}</button>
          <button type="button" data-stage="inline" title="还原到笔记里">${icon('collapse', 15)}</button>
        </div>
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
  let stage = 'inline';

  /* 浮窗 / 全屏：把面板整个挪到 body 下，背景用一层模糊的纱。
     还原时放回 host，输入内容和光标都不动。 */
  const veil = document.createElement('div');
  veil.className = 'mde-veil';
  veil.hidden = true;
  document.body.appendChild(veil);
  const stageBtns = [...root.querySelectorAll('[data-stage]')];
  const syncStageBtns = () => {
    stageBtns.forEach((b) => {
      // 还原在已经在原位时没有意义；浮窗/全屏在舞台上仍留着，方便直接互相切换
      b.classList.toggle('on', b.dataset.stage === stage);
      b.hidden = stage === 'inline' && b.dataset.stage === 'inline';
    });
  };
  const reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  let closing = false;

  /* ---------- 工具的“展开” ----------
     原位编辑时宽度不够，链接/图片/高亮/脚注这些只能塞进「⋯」；
     到了浮窗或全屏，位置够了就让它们自己长出来。长出来的过程跟着窗口的变形走：
     从「⋯」右侧依次滑出、同时变宽变亮，收起时倒着缩回去。 */
  const xWrap = root.querySelector('[data-mx]');
  const xBtns = xWrap ? [...xWrap.querySelectorAll('button')] : [];
  const moreBtn = root.querySelector('[data-mde="more"]');
  const moreTg = root.querySelector('.mde-more-tg');
  let xOpen = false;
  const roomForX = () => !!xWrap && root.clientWidth >= 700;

  const dimMore = (on) => {
    if (!moreBtn) return;
    moreBtn.title = on ? '这些工具已经展开了' : '更多：链接、图片、高亮、数学、脚注、目录、提示块';
  };

  const paintX = (open, startDelay = 0) => {
    if (!xWrap || open === xOpen) return;
    xOpen = open;
    xBtns.forEach((b) => b.getAnimations().forEach((a) => a.cancel()));
    dimMore(open);
    if (reduceMotion) {
      xWrap.hidden = !open;
      xWrap.classList.toggle('is-open', open);
      return;
    }
    if (open) {                                   // 长出来
      xWrap.hidden = false;
      xWrap.classList.add('is-open');
      if (moreTg) moreTg.classList.add('is-faded');
      xBtns.forEach((b, i) => {
        b.animate([
          { width: '0px', opacity: 0, transform: 'translateX(-9px) scale(.84)' },
          { width: '0px', opacity: .35, transform: 'translateX(-5px) scale(.9)', offset: .45 },
          { width: '28px', opacity: 1, transform: 'none' },
        ], {
          duration: 300,
          delay: startDelay + i * 24,
          easing: 'cubic-bezier(.16,.72,.2,1)',
          fill: 'backwards',
        });
      });
      return;
    }
    const last = xBtns.length ? (xBtns.length - 1) * 11 : 0;   // 收回去
    xBtns.forEach((b, i) => {
      b.animate([
        { width: '28px', opacity: 1, transform: 'none' },
        { width: '0px', opacity: 0, transform: 'translateX(-7px) scale(.88)' },
      ], {
        duration: 170,
        delay: i * 11,
        easing: 'cubic-bezier(.45,0,.25,1)',
        fill: 'forwards',
      });
    });
    setTimeout(() => {
      if (xOpen) return;
      xWrap.hidden = true;
      xWrap.classList.remove('is-open');
      if (moreTg) moreTg.classList.remove('is-faded');
    }, last + 190);
  };

  const syncX = (next, startDelay = 0) => {
    paintX(next !== 'inline' && roomForX(), startDelay);
  };

  const onResize = () => {
    if (stage === 'inline') return;
    paintX(roomForX(), 0);
  };
  window.addEventListener('resize', onResize);

  const applyStage = (next) => {
    if (next === 'inline') {
      root.classList.remove('is-float', 'is-full');
      if (host.isConnected) host.appendChild(root);
      document.body.classList.remove('mde-staged');
    } else {
      if (stage === 'inline') document.body.appendChild(root);
      root.classList.toggle('is-float', next === 'float');
      root.classList.toggle('is-full', next === 'full');
      document.body.classList.add('mde-staged');
    }
    stage = next;
    syncStageBtns();
    syncX(next, 90);
  };

  const veilTo = (on) => {
    if (on) {
      veil.hidden = false;
      veil.getAnimations().forEach((a) => a.cancel());
      if (!reduceMotion) {
        veil.animate([{ opacity: 0 }, { opacity: 1 }], {
          duration: 340, easing: 'cubic-bezier(.2,.9,.2,1)', fill: 'both',
        });
      }
    } else {
      const done = () => { veil.hidden = true; veil.getAnimations().forEach((a) => a.cancel()); };
      if (reduceMotion) { done(); return; }
      const a = veil.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: 280, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards',
      });
      a.finished.then(done).catch(done);
    }
  };

  // 从旧的位置/大小长到新位置：用 FLIP（先量、再改、再反向补间）
  const morphIn = (from, radius) => {
    if (reduceMotion) return;
    const to = root.getBoundingClientRect();
    if (!to.width || !from.width) return;
    const fc = { x: from.left + from.width / 2, y: from.top + from.height / 2 };
    const tc = { x: to.left + to.width / 2, y: to.top + to.height / 2 };
    const s = Math.max(0.28, Math.min(1, Math.sqrt((from.width / to.width) * (from.height / to.height))));
    root.getAnimations().forEach((a) => a.cancel());
    root.animate([
      {
        transform: `translate(${fc.x - tc.x}px,${fc.y - tc.y}px) scale(${s})`,
        opacity: 0.35, borderRadius: '10px',
        boxShadow: '0 8px 26px -14px rgba(16,13,10,.22)',
      },
      {
        transform: 'translate(0,0) scale(1.003)', opacity: 1, offset: 0.82,
        borderRadius: `${radius}px`,
        boxShadow: radius ? '0 40px 100px -36px rgba(16,13,10,.55)' : 'none',
      },
      { transform: 'none', opacity: 1, borderRadius: `${radius}px` },
    ], { duration: 420, easing: 'cubic-bezier(.22,.55,.28,1)' });
  };

  const morphOut = (finish) => {
    if (reduceMotion) { finish(); return; }
    const from = root.getBoundingClientRect();
    const hr = host.isConnected ? host.getBoundingClientRect() : null;
    const tw = Math.max(220, (hr && hr.width) || from.width * 0.5);
    const th = Math.max(150, Math.min(from.height * 0.55, 320));
    const fc = { x: from.left + from.width / 2, y: from.top + from.height / 2 };
    const tc = hr ? { x: hr.left + tw / 2, y: hr.top + th / 2 } : { x: fc.x, y: fc.y + 60 };
    const s = Math.max(0.2, Math.min(1, Math.sqrt((tw / from.width) * (th / from.height))));
    const a = root.animate([
      {
        transform: 'none', opacity: 1, borderRadius: '5px',
        boxShadow: '0 40px 100px -36px rgba(16,13,10,.55)',
      },
      {
        transform: `translate(${tc.x - fc.x}px,${tc.y - fc.y}px) scale(${s})`,
        opacity: 0.3, borderRadius: '12px',
        boxShadow: '0 10px 28px -16px rgba(16,13,10,.25)',
      },
    ], { duration: 300, easing: 'cubic-bezier(.45,0,.25,1)', fill: 'forwards' });
    a.finished.then(finish).catch(finish);
  };

  const setStage = (next) => {
    if (next === stage) return;
    if (closing) return;
    if (next === 'inline') {
      closing = true;
      paintX(false, 0);
      veilTo(false);
      morphOut(() => {
        applyStage('inline');
        root.getAnimations().forEach((a) => a.cancel());
        // 落回页面时轻轻亮起来，别从透明直接跳成不透明
        if (!reduceMotion) {
          root.animate([{ opacity: 0.3 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' });
        }
        closing = false;
        if (mode === 'split') ta.focus({ preventScroll: true });
      });
      return;
    }
    const opening = stage === 'inline';
    const from = root.getBoundingClientRect();
    applyStage(next);
    if (opening) veilTo(true);
    else veil.hidden = false;
    if (mode === 'read') setMode('split');
    ta.focus({ preventScroll: true });
    const n = ta.value.length;
    ta.setSelectionRange(Math.min(savedSel || n, n), Math.min(savedSel || n, n));
    morphIn(from, next === 'full' ? 0 : 5);
  };
  syncStageBtns();
  veil.onclick = () => setStage('inline');
  const stageKey = (e) => {
    if (stage === 'inline') return;
    // 上面还有别的浮层（查找条 / 速查 / 粘贴选择 / 右键菜单 / 时光机 / 写作目标）就先让它关
    if (document.querySelector('.findbar,.mc-card,.paste-pop,.ct,.rev-modal,.goal-pop')) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setStage('inline');
    }
  };
  document.addEventListener('keydown', stageKey, true);
  root.addEventListener('mde-dispose', () => {
    document.removeEventListener('keydown', stageKey, true);
    window.removeEventListener('resize', onResize);
    root.getAnimations().forEach((a) => a.cancel());
    xBtns.forEach((b) => b.getAnimations().forEach((a) => a.cancel()));
    veil.getAnimations().forEach((a) => a.cancel());
    veil.remove();
    document.body.classList.remove('mde-staged');
  });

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
    // 给这一栏里的锚点（标题 / 脚注 / [TOC]）加上本面板的前缀，避免和预览、阅读模式撞 id
    pv.querySelectorAll('[id^="mdh-"],[id^="fn-"],[id^="fnref-"]').forEach((el) => { el.id = `${uid}-${el.id}`; });
    pv.querySelectorAll('a[href^="#mdh-"],a[href^="#fn-"],a[href^="#fnref-"]').forEach((a) => {
      a.setAttribute('href', `#${uid}-${a.getAttribute('href').slice(1)}`);
    });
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
      syncHead();
    }
  };

  const MDE_SNIPPETS = {
    ul: '- 第一项\n- 第二项\n',
    ol: '1. 第一项\n2. 第二项\n',
    task: '- [ ] 待办\n- [ ] 再一件\n',
    quote: '> 引用一段话\n',
    fence: '```js\n在这里写代码\n```\n',
    code: '```js\n在这里写代码\n```\n',
    table: '| 列一 | 列二 |\n| --- | --- |\n| 内容 | 内容 |\n',
    hr: '---\n',
    math: '$$\n\\frac{a}{b}\n$$\n',
    toc: '[TOC]\n',
    callout: '> [!NOTE] 提示\n> 在这里写内容\n',
  };

  const ensureEdit = () => { if (mode === 'read') setMode('split'); };

  const replaceRange = (startPos, endPos, text, selectFrom, selectTo) => {
    ta.value = `${ta.value.slice(0, startPos)}${text}${ta.value.slice(endPos)}`;
    ta.focus({ preventScroll: true });
    const a = selectFrom ?? startPos + text.length;
    const b = selectTo ?? a;
    ta.setSelectionRange(a, b);
    onInput();
  };

  const insertSnippet = (kind) => {
    ensureEdit();
    const snip = MDE_SNIPPETS[kind];
    if (!snip) return;
    const pos = ta.selectionStart;
    const head = ta.value.slice(0, pos);
    const pad = head && !head.endsWith('\n') ? '\n' : '';
    replaceRange(pos, ta.selectionEnd, `${pad}${snip}`);
  };

  const wrapInline = (before, after, placeholder) => {
    ensureEdit();
    const s = ta.selectionStart;
    const e = ta.selectionEnd;
    const text = ta.value.slice(s, e) || placeholder;
    replaceRange(s, e, `${before}${text}${after}`, s + before.length, s + before.length + text.length);
  };

  const lineInfo = () => {
    const pos = ta.selectionStart;
    const start = ta.value.lastIndexOf('\n', Math.max(0, pos - 1)) + 1;
    let end = ta.value.indexOf('\n', pos);
    if (end < 0) end = ta.value.length;
    const line = ta.value.slice(start, end);
    const m = /^\s{0,3}(#{1,6})\s+/.exec(line);
    return { start, end, line, level: m ? m[1].length : 0, marker: m ? m[0].length : 0 };
  };

  const headBtn = root.querySelector('[data-mde="head"]');
  const syncHead = () => {
    const info = lineInfo();
    const label = info.level ? `H${info.level}` : '正文';
    if (headBtn && headBtn.querySelector('b').textContent !== label) headBtn.querySelector('b').textContent = label;
  };

  const setHeading = (level) => {
    ensureEdit();
    const info = lineInfo();
    const body = info.line.replace(/^\s{0,3}#{1,6}\s+/, '');
    const prefix = level ? `${'#'.repeat(level)} ` : '';
    const caret = ta.selectionStart - info.start - info.marker;
    const next = `${prefix}${body}`;
    ta.value = `${ta.value.slice(0, info.start)}${next}${ta.value.slice(info.end)}`;
    const at = info.start + prefix.length + Math.max(0, caret);
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(at, at);
    syncHead();
    onInput();
  };

  const insertLink = () => {
    ensureEdit();
    const s = ta.selectionStart;
    const e = ta.selectionEnd;
    const label = ta.value.slice(s, e) || '链接文字';
    const text = `[${label}](https://)`;
    replaceRange(s, e, text, s + label.length + 3, s + label.length + 3 + 8);
  };

  const insertImage = async () => {
    ensureEdit();
    if (!pickImage) { toast('这里不能选图片，写 ![]() 也可以'); return; }
    let data = '';
    try { data = await pickImage(); } catch { data = ''; }
    if (!data) return;
    const s = ta.selectionStart;
    const pad = ta.value.slice(0, s) && !ta.value.slice(0, s).endsWith('\n') ? '\n\n' : '';
    replaceRange(s, ta.selectionEnd, `${pad}![](${data})\n`);
    toast('图片已插入');
  };

  const insertFootnote = () => {
    ensureEdit();
    const used = [...ta.value.matchAll(/\[\^([^\]\s]{1,20})\]/g)].map((m) => m[1]);
    let n = 1;
    while (used.includes(String(n))) n++;
    const s = ta.selectionStart;
    const ref = `[^${n}]`;
    const def = `\n\n[^${n}]: 脚注内容`;
    replaceRange(s, ta.selectionEnd, ref);
    ta.value += def;
    const at = s + ref.length;
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(at, at);
    onInput();
  };

  const openHeadingMenu = (btn) => {
    const r = btn.getBoundingClientRect();
    const names = ['一', '二', '三', '四', '五', '六'];
    contextMenu({
      x: r.left,
      y: r.bottom + 4,
      items: [
        { head: '标题级别' },
        ...names.map((name, i) => ({
          label: `${name}级标题`,
          desc: `H${i + 1} · ${'#'.repeat(i + 1)} 开头`,
          onClick: () => setHeading(i + 1),
        })),
        '-',
        { label: '正文（去掉标题）', desc: '清掉行首的 #', onClick: () => setHeading(0) },
      ],
    });
  };

  const openMoreMenu = (btn) => {
    const r = btn.getBoundingClientRect();
    contextMenu({
      x: Math.max(8, r.left - 80),
      y: r.bottom + 4,
      items: [
        { head: '插入' },
        { label: '链接', icon: 'ref', key: '⌘K', onClick: insertLink },
        { label: '图片', icon: 'image', desc: '从本地选一张，压到 1100px', onClick: insertImage },
        { label: '高亮', icon: 'mark', desc: '==这样==', onClick: () => wrapInline('==', '==', '高亮') },
        { label: '行内代码', icon: 'code', desc: '`这样`', onClick: () => wrapInline('`', '`', '代码') },
        '-',
        { label: '数学块', icon: 'fontSize', desc: '$$ … $$', onClick: () => insertSnippet('math') },
        { label: '脚注', icon: 'notes', desc: '正文标号 + 文末注释', onClick: insertFootnote },
        { label: '目录', icon: 'list', desc: '[TOC] 按标题自动生成', onClick: () => insertSnippet('toc') },
        { label: '提示块', icon: 'quote', desc: '> [!NOTE] 这样的提示', onClick: () => insertSnippet('callout') },
        '-',
        { label: 'Markdown 速查', icon: 'book', desc: '忘了语法时看一眼', onClick: openMdHelp },
      ],
    });
  };

  root.querySelectorAll('[data-ins]').forEach((b) => {
    b.onclick = () => { insertSnippet(b.dataset.ins); };
  });
  const INLINE_MAP = {
    bold: ['**', '**', '加粗'],
    italic: ['*', '*', '斜体'],
    strike: ['~~', '~~', '删除'],
    mark: ['==', '==', '高亮'],
    codein: ['`', '`', '代码'],
  };
  root.querySelectorAll('[data-inline]').forEach((b) => {
    b.onclick = () => { const [a, z, ph] = INLINE_MAP[b.dataset.inline] || ['', '', '']; wrapInline(a, z, ph); };
  });
  const XACT = {
    link: insertLink,
    image: insertImage,
    foot: insertFootnote,
    help: openMdHelp,
  };
  root.querySelectorAll('[data-xact]').forEach((b) => {
    b.onclick = () => { XACT[b.dataset.xact]?.(); };
  });
  headBtn.onclick = () => openHeadingMenu(headBtn);
  root.querySelector('[data-mde="more"]').onclick = (e) => openMoreMenu(e.currentTarget);
  stageBtns.forEach((b) => { b.onclick = () => setStage(b.dataset.stage); });

  syncHead();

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
  ta.addEventListener('input', syncHead);
  ta.addEventListener('keyup', syncHead);
  ta.addEventListener('click', syncHead);
  attachMdPaste(ta, { onChange: onInput });
  ta.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key === '[') {
      const pos = ta.selectionStart;
      if (pos > 0 && ta.value[pos - 1] === '[') {
        e.preventDefault();
        openRefPicker('note', {
          onPick: (it) => {
            const v = ta.value;
            const at = ta.selectionStart;
            ta.value = `${v.slice(0, at - 1)}[[${it.display}]]${v.slice(at)}`;
            const caret = at - 1 + 2 + it.display.length + 2;
            ta.focus({ preventScroll: true });
            ta.setSelectionRange(caret, caret);
            onInput();
          },
        });
      }
      return;
    }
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
    if (k === 'k') { e.preventDefault(); insertLink(); return; }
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
    previewEl: pv,
    text: () => ta.value,
    stage: () => stage,
    setStage,
    setText: (v) => { current = String(v || ''); ta.value = current; syncHead(); render(); },
    focus: () => {
      if (mode !== 'split') return;
      ta.focus({ preventScroll: true });
      ta.setSelectionRange(savedSel, savedSel);
      syncHead();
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
    selectRange: (a, b) => {
      if (mode === 'read') setMode('split');
      ta.focus({ preventScroll: true });
      ta.setSelectionRange(a, b);
      const before = ta.value.slice(0, a).split('\n').length - 1;
      ta.scrollTop = Math.max(0, (before - 3) * (1.85 * 12.5));
    },
    gotoHeading: (want) => {
      const heads = outlineOf(ta.value);
      const hit = heads.find((h) => h.text === want);
      if (hit) api.gotoLine(hit.index);
      else toast('这一行标题刚被改掉了');
    },
    dispose: () => {
      document.removeEventListener('keydown', stageKey, true);
      window.removeEventListener('resize', onResize);
      root.getAnimations().forEach((a) => a.cancel());
      xBtns.forEach((b) => b.getAnimations().forEach((a) => a.cancel()));
      veil.getAnimations().forEach((a) => a.cancel());
      if (stage !== 'inline') {
        root.classList.remove('is-float', 'is-full');
        if (host.isConnected) host.appendChild(root);
        veil.hidden = true;
        document.body.classList.remove('mde-staged');
        stage = 'inline';
      }
      veil.remove();
    },
    destroy: () => {
      if (timer) clearTimeout(timer);
      document.removeEventListener('keydown', stageKey, true);
      veil.remove();
      host.innerHTML = '';
    },
  };
  render();
  return api;
}
