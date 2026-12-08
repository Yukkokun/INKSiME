// ui.js — toasts, confirmations, the editor sheet.
import { $, esc } from './utils.js';
import { icon } from './icons.js';
import { completeTodo } from './store.js';
import * as SND from './audio.js';

export function toast(msg, kind = 'ok', ms = 2800) {
  const host = $('#toasts');
  if (!host) return;
  // never stack identical messages
  const last = host.lastElementChild;
  if (last && last.textContent === msg && last.dataset.kind === kind) return;
  const el = document.createElement('div');
  el.dataset.kind = kind;
  el.className = 'toast ' + kind;
  el.textContent = msg;
  host.appendChild(el);
  setTimeout(() => {
    el.style.transition = 'opacity .25s, transform .25s';
    el.style.opacity = '0';
    el.style.transform = 'translateY(6px)';
    setTimeout(() => el.remove(), 260);
  }, ms);
}

/**
 * 一条可以点回去的提示。用于"删了但还能反悔"这类操作。
 * 返回一个 { close } 句柄。
 */
export function actionToast(msg, { label = '撤销', ms = 6000, onClick } = {}) {
  const host = $('#toasts');
  if (!host) return { close: () => {} };
  const el = document.createElement('div');
  el.dataset.kind = 'action';
  el.className = 'toast action';
  el.innerHTML = `<span class="toast-msg">${esc(msg)}</span>` +
    `<button class="toast-act" type="button">${esc(label)}</button>`;
  host.appendChild(el);
  let dead = false;
  const close = () => {
    if (dead) return;
    dead = true;
    el.style.transition = 'opacity .22s, transform .22s';
    el.style.opacity = '0';
    el.style.transform = 'translateY(6px)';
    setTimeout(() => el.remove(), 240);
  };
  el.querySelector('.toast-act').onclick = () => {
    close();
    try { onClick?.(); } catch (e) { console.error(e); }
  };
  setTimeout(close, ms);
  return { close };
}

export function confirmDialog({ title, body = '', confirmText = '确认', cancelText = '取消', danger = false }) {
  return new Promise((resolve) => {
    const bg = document.createElement('div');
    bg.className = 'dlg-bg';
    bg.innerHTML = `
      <div class="dlg" role="dialog" aria-modal="true">
        <div class="dlg-body">
          <h3>${esc(title)}</h3>
          ${body ? `<p>${body}</p>` : ''}
        </div>
        <div class="dlg-foot">
          <button class="btn ghost sm" data-no>${esc(cancelText)}</button>
          <button class="btn sm ${danger ? 'danger' : ''}" data-yes>${esc(confirmText)}</button>
        </div>
      </div>`;
    document.body.appendChild(bg);
    const done = (v) => {
      bg.remove();
      document.removeEventListener('keydown', onKey);
      resolve(v);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); done(false); }
      if (e.key === 'Enter') { e.stopPropagation(); done(true); }
    };
    bg.querySelector('[data-no]').onclick = () => done(false);
    bg.querySelector('[data-yes]').onclick = () => done(true);
    bg.addEventListener('click', (e) => { if (e.target === bg) done(false); });
    document.addEventListener('keydown', onKey);
    setTimeout(() => bg.querySelector('[data-yes]')?.focus(), 30);
  });
}

/* ---------- sheet ---------- */
let onCloseHook = null;

export function sheetOpen() {
  return $('#overlay')?.classList.contains('open');
}

export function openSheet({ title, sub = '', body, footer = '', narrow = false, wide = false, silent = false, onMount, onClose }) {
  const ov = $('#overlay');
  if (!ov) return;
  onCloseHook = onClose || null;
  ov.innerHTML = `
    <div class="sheet-bg" data-sheet-close></div>
    <section class="sheet ${narrow ? 'narrow' : ''} ${wide ? 'wide' : ''}" role="dialog" aria-modal="true">
      <header class="sheet-head">
        <h2>${esc(title)}</h2>
        ${sub ? `<span class="hint" style="margin-left:2px">${esc(sub)}</span>` : ''}
        <div class="sh-actions">
          <button class="btn quiet icon" data-sheet-close aria-label="关闭">${icon('x', 17)}</button>
        </div>
      </header>
      <div class="sheet-body">${body}</div>
      ${footer ? `<footer class="sheet-foot">${footer}</footer>` : ''}
    </section>`;
  ov.classList.add('open');
  document.body.classList.add('sheet-open');
  // 从信纸"长"出来的抽屉不算滑入，不放滑入的声音
  if (!silent) SND.drawerOpen();
  ov.querySelectorAll('[data-sheet-close]').forEach((b) => b.addEventListener('click', () => closeSheet()));
  const sheet = ov.querySelector('.sheet');
  onMount?.(sheet);
  // focus synchronously, and never steal focus from something the user already touched
  const ae = document.activeElement;
  if (!ae || !sheet.contains(ae)) {
    const target = sheet.querySelector('[data-autofocus]') ||
      sheet.querySelector('input:not([type="hidden"]):not([type="checkbox"]), textarea, select');
    target?.focus();
  }
}

export function closeSheet(silent = false) {
  const ov = $('#overlay');
  if (!ov || !ov.classList.contains('open')) return;
  ov.classList.remove('open');
  document.body.classList.remove('sheet-open');
  ov.innerHTML = '';
  // 只有"你自己关的"才有抽屉声：动作完成后的程序化关闭是静默的，
  // 否则保存的收尾音会和抽屉声叠在一起。
  if (!silent) SND.drawerClose();
  const hook = onCloseHook;
  onCloseHook = null;
  if (!silent && hook) hook();
}

export function syncPill(state, text, title) {
  return `<div class="sync-pill" data-state="${state}" title="${esc(title || '')}"><span class="dot"></span><span>${esc(text)}</span></div>`;
}

/* ---------- 下拉选择 ----------
   原生的 <select> 在暗色下是一块系统灰，跟纸感完全不搭，所以全部换掉。
   要点：面板挂在 body 上（正文里有 overflow，挂在原地会被裁掉），
   用 fixed 定位贴着触发按钮，下面放不下就翻到上方。
   ------------------------------------------------------------------------- */
const SEL_OPTS = new Map();
let selEl = null;
let selOff = null;

const escAttr = (v) => esc(v == null ? '' : v);

/**
 * 一个自定义下拉。用法：
 *   uiSelect({ id: 'dPri', value: '1', options: [{ value: '1', label: '重要' }] })
 * 生成一个 hidden input#id，所以 old code 里 `querySelector('#dPri').value` 照常可用。
 */
export function uiSelect({ id, value = '', options = [], cls = '', placeholder = '—' }) {
  SEL_OPTS.set(id, options);
  const cur = options.find((o) => String(o.value) === String(value));
  return `<div class="selwrap ${cls}" data-sel="${escAttr(id)}">
    <button type="button" class="selbtn" aria-haspopup="listbox" aria-expanded="false">
      <span class="selval${cur ? '' : ' ph'}">${esc(cur ? cur.label : placeholder)}</span>
      <span class="selchev">${icon('chevD', 12)}</span>
    </button>
    <input type="hidden" id="${escAttr(id)}" value="${escAttr(value)}">
  </div>`;
}

export function setSelectOptions(id, options, value) {
  SEL_OPTS.set(id, options);
  const wrap = document.querySelector(`[data-sel="${CSS.escape(id)}"]`);
  if (!wrap) return;
  const input = wrap.querySelector('input');
  const v = value !== undefined ? value : input.value;
  const cur = options.find((o) => String(o.value) === String(v)) || options[0];
  input.value = cur ? cur.value : '';
  const lab = wrap.querySelector('.selval');
  lab.textContent = cur ? cur.label : '—';
  lab.classList.toggle('ph', !cur);
}

export function closeSelect() {
  if (!selEl) return;
  const el = selEl;
  el.classList.add('out');
  selEl = null;
  selOff?.();
  selOff = null;
  setTimeout(() => el.remove(), 120);
  document.querySelectorAll('.selwrap.open').forEach((w) => w.classList.remove('open'));
}

function openSelect(wrap) {
  const id = wrap.dataset.sel;
  const options = SEL_OPTS.get(id) || [];
  if (!options.length) return;
  closeSelect();

  const btn = wrap.querySelector('.selbtn');
  const input = wrap.querySelector('input');
  wrap.classList.add('open');
  btn.setAttribute('aria-expanded', 'true');

  const el = document.createElement('div');
  el.className = 'sel-pop';
  el.setAttribute('role', 'listbox');
  el.innerHTML = options.map((o) => {
    const on = String(o.value) === String(input.value);
    return `<button class="sel-opt${on ? ' on' : ''}" type="button" role="option"
      aria-selected="${on ? 'true' : 'false'}" data-v="${escAttr(o.value)}">
      <span class="sel-lab">${esc(o.label)}</span>
      ${o.hint ? `<span class="sel-hint">${esc(o.hint)}</span>` : ''}
      <span class="tick">${icon('check', 12)}</span></button>`;
  }).join('');
  document.body.appendChild(el);

  const r = btn.getBoundingClientRect();
  const pad = 8;
  const w = Math.max(Math.round(r.width), 148);
  el.style.minWidth = w + 'px';
  el.style.width = w + 'px';
  const h = el.getBoundingClientRect().height;
  let top = r.bottom + 5;
  let flip = false;
  if (top + h > window.innerHeight - pad) {
    top = Math.max(pad, r.top - h - 5);
    flip = true;
  }
  el.style.left = Math.round(Math.min(Math.max(pad, r.left), window.innerWidth - w - pad)) + 'px';
  el.style.top = Math.round(top) + 'px';
  el.style.transformOrigin = `${flip ? 'bottom' : 'top'} center`;

  const opts = [...el.querySelectorAll('.sel-opt')];
  const pick = (b) => {
    input.value = b.dataset.v;
    const lab = wrap.querySelector('.selval');
    const o = options.find((x) => String(x.value) === String(b.dataset.v));
    lab.textContent = o ? o.label : b.dataset.v;
    lab.classList.toggle('ph', !o);
    closeSelect();
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  opts.forEach((b) => { b.onclick = () => pick(b); });

  // 键盘
  let idx = Math.max(0, opts.findIndex((b) => b.classList.contains('on')));
  const mark = () => opts.forEach((b, i) => b.classList.toggle('focus', i === idx));
  mark();
  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeSelect(); btn.focus(); return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); idx = (idx + 1) % opts.length; mark(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); idx = (idx - 1 + opts.length) % opts.length; mark(); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (opts[idx]) pick(opts[idx]); }
    else if (e.key === 'Tab') { closeSelect(); }
  };
  document.addEventListener('keydown', onKey, true);

  const onDown = (e) => {
    if (el.contains(e.target) || wrap.contains(e.target)) return;
    closeSelect();
  };
  const onScroll = (e) => { if (!el.contains(e.target)) closeSelect(); };
  document.addEventListener('pointerdown', onDown, true);
  window.addEventListener('scroll', onScroll, true);
  window.addEventListener('resize', onScroll);
  window.addEventListener('blur', closeSelect);

  selEl = el;
  selOff = () => {
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('pointerdown', onDown, true);
    window.removeEventListener('scroll', onScroll, true);
    window.removeEventListener('resize', onScroll);
    window.removeEventListener('blur', closeSelect);
    btn.setAttribute('aria-expanded', 'false');
  };
}

/** 把 root 里所有自定义下拉接上（每次渲染或重绘后调一次即可）。 */
export function mountSelects(root = document) {
  root.querySelectorAll('.selwrap[data-sel]').forEach((w) => {
    if (w.__selBound) return;
    w.__selBound = true;
    const btn = w.querySelector('.selbtn');
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (w.classList.contains('open')) closeSelect();
      else openSelect(w);
    });
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openSelect(w);
      }
    });
  });
}

/* ---------- 右键菜单 ----------
   items 里每一项可以是：
     { label, icon, key, danger, disabled, onClick }   普通条目
     { head: '纸张' }                                   分组标题
     { swatches: { value, options:[{id,color,label}], onPick } }
     { label, icon, submenu:[...] }                     悬停展开子菜单
     '-'                                                分隔线
   返回 { close }。
*/
let ctEl = null;      // 根菜单
let ctOff = null;     // 根菜单的事件解绑
let ctSub = null;     // 当前展开的子菜单
let ctSubFor = null;  // 子菜单挂在哪个父条目上
let ctSubTimer = 0;
let ctOnClose = null;

export function contextMenuOpen() {
  return !!ctEl;
}

/** 只关子菜单，不动根菜单 */
function closeSub(immediate = false) {
  clearTimeout(ctSubTimer);
  ctSubTimer = 0;
  if (!ctSub) return;
  const el = ctSub;
  ctSub = null;
  ctSubFor?.classList.remove('open');
  ctSubFor = null;
  el.classList.add('out');
  setTimeout(() => el.remove(), immediate ? 0 : 110);
}

/** 鼠标移出父条目 / 子菜单时延迟收起来，留出"斜着走过去"的时间 */
function scheduleCloseSub(ms = 280) {
  clearTimeout(ctSubTimer);
  ctSubTimer = setTimeout(() => { ctSubTimer = 0; closeSub(); }, ms);
}

export function closeContextMenu() {
  closeSub(true);
  if (!ctEl) return;
  const el = ctEl;
  ctEl = null;
  el.classList.add('out');
  ctOff?.();
  ctOff = null;
  const done = ctOnClose;
  ctOnClose = null;
  setTimeout(() => el.remove(), 130);
  return done;
}

function menuRows(items) {
  const rows = [];
  (items || []).forEach((it, k) => {
    if (it === '-') {
      rows.push('<div class="ct-sep" role="separator"></div>');
    } else if (it && it.head) {
      rows.push(`<div class="ct-head">${esc(it.head)}</div>`);
    } else if (it && it.chips) {
      const cp = it.chips;
      rows.push(`<div class="ct-chips">${(cp.options || []).map((o) =>
        `<button class="ct-chip${o.id === cp.value ? ' on' : ''}" type="button" data-chip="${esc(o.id)}" data-i="${k}">${esc(o.label || o.id)}</button>`
      ).join('')}</div>`);
    } else if (it && it.swatches) {
      const sw = it.swatches;
      rows.push(`<div class="ct-swatches">${(sw.options || []).map((o) =>
        `<button class="ct-sw${o.id === sw.value ? ' on' : ''}" type="button" data-sw="${esc(o.id)}" data-i="${k}" title="${esc(o.label || o.id)}" style="background:${esc(o.color)}"></button>`
      ).join('')}</div>`);
    } else if (it) {
      // desc：在标题下面加一行小字解释。冷门操作光看名字猜不出是干什么的，
      // 子菜单里能写清楚，就不用先点开一层才知道。
      const cls = `ct-item${it.danger ? ' danger' : ''}${it.submenu ? ' has-sub' : ''}`
        + `${it.desc ? ' has-desc' : ''}`;
      rows.push(`<button class="${cls}" type="button" role="menuitem" data-i="${k}"${it.disabled ? ' disabled' : ''}>` +
        `<span class="ct-ic">${it.icon ? icon(it.icon, 15) : ''}</span>` +
        `<span class="ct-lab">${esc(it.label)}` +
        (it.desc ? `<span class="ct-desc">${esc(it.desc)}</span>` : '') + '</span>' +
        `${it.submenu ? '<span class="ct-caret" aria-hidden="true">›</span>'
          : it.key ? `<span class="ct-key">${esc(it.key)}</span>` : ''}</button>`);
    }
  });
  return rows.join('');
}

function buildMenu(items, { sub = false } = {}) {
  const el = document.createElement('div');
  el.className = sub ? 'ct ct-sub' : 'ct';
  // 带说明的子菜单要更宽一点，否则那行小字会挤成三行
  if ((items || []).some((x) => x && x.desc)) el.classList.add('wide');
  el.setAttribute('role', 'menu');
  el.innerHTML = menuRows(items);
  return el;
}

export function contextMenu({ x, y, items, onClose } = {}) {
  closeContextMenu();
  ctOnClose = onClose || null;
  // 菜单刚出现时，光标可能正好压在某一项上——那不是"我要展开子菜单"，
  // 只有指针真的动过之后，悬停才展开。否则菜单会在你还没反应过来时自己打开一层。
  let pointerMoved = false;
  const onAnyMove = () => { pointerMoved = true; };
  window.addEventListener('pointermove', onAnyMove, { passive: true });

  const el = buildMenu(items);
  document.body.appendChild(el);

  const subOf = (btn) => {
    const it = items[Number(btn.dataset.i)];
    return it && it.submenu ? (typeof it.submenu === 'function' ? it.submenu() : it.submenu) : null;
  };

  /* 展开子菜单：贴在根菜单右侧，右边放不下就翻到左侧；上下夹在视口里 */
  const openSub = (btn, { focus = false } = {}) => {
    if (!btn || ctSubFor === btn) return;
    closeSub(true);
    const subItems = subOf(btn);
    if (!subItems) return;
    const sEl = buildMenu(subItems, { sub: true });
    document.body.appendChild(sEl);

    const rr = el.getBoundingClientRect();
    const br = btn.getBoundingClientRect();
    const sr = sEl.getBoundingClientRect();
    const pad = 8;
    let left = rr.right + 3;
    if (left + sr.width > window.innerWidth - pad) left = Math.max(pad, rr.left - sr.width - 3);
    let top = br.top - 6;
    const maxTop = window.innerHeight - sr.height - pad;
    if (top > maxTop) top = Math.max(pad, maxTop);
    if (top < pad) top = pad;
    sEl.style.left = `${Math.round(left)}px`;
    sEl.style.top = `${Math.round(top)}px`;
    sEl.style.transformOrigin = `${top < br.top ? 'bottom' : 'top'} ${left < rr.left ? 'right' : 'left'}`;

    sEl.querySelectorAll('[data-chip]').forEach((b) => {
      b.onclick = () => {
        const cp = subItems[Number(b.dataset.i)]?.chips;
        sEl.querySelectorAll(`[data-chip][data-i="${b.dataset.i}"]`).forEach((x) => x.classList.toggle('on', x === b));
        cp?.onPick?.(b.dataset.chip);
      };
    });
    sEl.querySelectorAll('[data-sw]').forEach((b) => {
      b.onclick = () => {
        const it = subItems[Number(b.dataset.i)];
        // stay: 换颜色这类操作不该把菜单关掉（还要接着选形状、接着盖）
        if (!it?.swatches?.stay) closeContextMenu();
        it?.swatches?.onPick?.(b.dataset.sw);
        sEl.querySelectorAll(`[data-sw][data-i="${b.dataset.i}"]`).forEach((x) => x.classList.toggle('on', x === b));
      };
    });
    sEl.querySelectorAll('.ct-item:not([disabled])').forEach((b) => {
      const it = subItems[Number(b.dataset.i)];
      b.onclick = () => {
        if (it?.submenu) { openSub(b, { focus }); return; }
        closeContextMenu();
        it?.onClick?.();
      };
      b.addEventListener('pointerenter', () => { clearTimeout(ctSubTimer); ctSubTimer = 0; });
      b.addEventListener('pointerleave', () => scheduleCloseSub());
    });
    // 指针进到子菜单里就别收了；离开再延迟收
    sEl.addEventListener('pointerenter', () => { clearTimeout(ctSubTimer); ctSubTimer = 0; });
    sEl.addEventListener('pointerleave', () => scheduleCloseSub());

    ctSub = sEl;
    ctSubFor = btn;
    btn.classList.add('open');
    if (focus) sEl.querySelector('.ct-item:not([disabled])')?.focus();
  };

  // 先量再摆，贴边时翻转
  const pad = 8;
  const r = el.getBoundingClientRect();
  let left = x;
  let top = y;
  let flipY = false;
  if (left + r.width > window.innerWidth - pad) left = Math.max(pad, x - r.width);
  if (top + r.height > window.innerHeight - pad) {
    top = Math.max(pad, y - r.height);
    flipY = true;
  }
  el.style.left = Math.round(left) + 'px';
  el.style.top = Math.round(top) + 'px';
  el.style.transformOrigin = `${flipY ? 'bottom' : 'top'} ${x - left > r.width / 2 ? 'right' : 'left'}`;

  const entries = [...el.querySelectorAll('.ct-item:not([disabled])')];
  entries.forEach((b) => {
    const it = items[Number(b.dataset.i)];
    b.onclick = () => {
      if (it?.submenu) { openSub(b); return; }
      closeContextMenu();
      it?.onClick?.();
    };
    // 悬停：有子菜单的展开，没有的把上一个收起来
    b.addEventListener('pointerenter', () => {
      if (!pointerMoved) return;
      if (it?.submenu) openSub(b);
      else if (ctSub) scheduleCloseSub(200);
    });
    if (it?.submenu) b.addEventListener('pointerleave', () => scheduleCloseSub());
  });
  el.querySelectorAll('[data-sw]').forEach((b) => {
    b.onclick = () => {
      const sw = items[Number(b.dataset.i)]?.swatches;
      closeContextMenu();
      sw?.onPick?.(b.dataset.sw);
    };
  });
  el.querySelectorAll('[data-chip]').forEach((b) => {
    b.onclick = () => {
      const cp = items[Number(b.dataset.i)]?.chips;
      // 分段选择不关菜单：连着换几项很常见
      el.querySelectorAll(`[data-chip][data-i="${b.dataset.i}"]`).forEach((x) => x.classList.toggle('on', x === b));
      cp?.onPick?.(b.dataset.chip);
    };
  });
  // 指针离开整块菜单：子菜单也收起来
  el.addEventListener('pointerleave', () => { if (ctSub) scheduleCloseSub(360); });

  // 键盘：上下移动、回车、→ 展开子菜单、← / Esc 收起
  let idx = -1;
  const visible = () => (ctSub ? [...ctSub.querySelectorAll('.ct-item:not([disabled])')]
    : [...el.querySelectorAll('.ct-item:not([disabled])')]);
  const focusAt = (host, n) => {
    const list = [...host.querySelectorAll('.ct-item:not([disabled])')];
    if (!list.length) return;
    idx = (n + list.length) % list.length;
    list.forEach((b, i) => b.classList.toggle('focus', i === idx));
    list[idx].focus();
  };
  const onKey = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (ctSub) { const back = ctSubFor; closeSub(); back?.focus(); return; }
      closeContextMenu();
      return;
    }
    if (e.key === 'ArrowRight') {
      const cur = (ctSub || el).querySelector('.ct-item.focus');
      if (cur && subOf(cur)) { e.preventDefault(); openSub(cur, { focus: true }); }
      return;
    }
    if (e.key === 'ArrowLeft' && ctSub) {
      e.preventDefault();
      const back = ctSubFor;
      closeSub();
      back?.focus();
      return;
    }
    if (e.key === 'ArrowDown') { e.preventDefault(); focusAt(ctSub || el, idx + 1); return; }
    if (e.key === 'ArrowUp') { e.preventDefault(); focusAt(ctSub || el, idx - 1); return; }
    if (e.key === 'Enter' || e.key === ' ') {
      if (idx < 0) return;
      e.preventDefault();
      (ctSub || el).querySelector('.ct-item.focus')?.click();
    }
  };
  document.addEventListener('keydown', onKey, true);

  // 点别处关闭。用 pointerdown 捕获阶段，菜单项自己的 click 仍会先被触发
  const onDown = (e) => {
    if (el.contains(e.target)) return;
    if (ctSub && ctSub.contains(e.target)) return;
    closeContextMenu();
  };
  /* 菜单自己可以滚（条目多的时候）：在里面滚、拖它自己的滚动条，都不该把菜单关掉。
     只有"页面/画布"在滚，菜单才会飘走——那时候才关。 */
  const onScroll = (e) => {
    const t = e && e.target;
    if (t && t.nodeType === 1 && (el.contains(t) || (ctSub && ctSub.contains(t)))) return;
    closeContextMenu();
  };
  // 滚轮落在菜单里、菜单又滚不动时，别让页面跟着滚（否则菜单会被"外面的滚动"带走）
  const onWheel = (e) => {
    if (!e.target || !(el.contains(e.target) || (ctSub && ctSub.contains(e.target)))) return;
    const host = ctSub && ctSub.contains(e.target) ? ctSub : el;
    if (host.scrollHeight > host.clientHeight + 1) return;   // 里面能滚，交给它自己
    e.preventDefault();
  };
  document.addEventListener('pointerdown', onDown, true);
  window.addEventListener('scroll', onScroll, true);
  el.addEventListener('wheel', onWheel, { passive: false });
  window.addEventListener('resize', onScroll);
  window.addEventListener('blur', onScroll);

  ctEl = el;
  ctOff = () => {
    window.removeEventListener('pointermove', onAnyMove);
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('pointerdown', onDown, true);
    window.removeEventListener('scroll', onScroll, true);
    el.removeEventListener('wheel', onWheel);
    window.removeEventListener('resize', onScroll);
    window.removeEventListener('blur', onScroll);
  };

  return { close: closeContextMenu };
}


/* ---------- 完成待办时问一句：实际用了多久 ----------
   用独立的浮层而不是 openSheet：日历的"当天"抽屉本身就是一个 sheet，
   再开一个会把底下那个直接冲掉。 */
function askActual(todo) {
  return new Promise((resolve) => {
    const est = Math.max(1, Math.round(Number(todo.est) || 0));
    const presets = [...new Set([est, Math.round(est / 2), Math.round(est * 1.5), 15, 30, 60, 90]
      .filter((n) => n >= 1))].slice(0, 5);
    const host = document.createElement('div');
    host.className = 'tp-wrap';
    host.innerHTML = `
      <div class="tp-bg"></div>
      <div class="tp-card" role="dialog" aria-modal="true" aria-label="实际用时">
        <div class="tp-head">${icon('clock', 14)}<span>做完了，实际用了多久？</span></div>
        <p class="tp-sub">预计 ${est} 分钟 · 记下来，统计里才看得出你估得准不准</p>
        <div class="tp-chips">${presets.map((n) => `<button type="button" data-min="${n}">${n} 分</button>`).join('')}</div>
        <label class="tp-input"><input type="number" min="0" max="1440" step="1" inputmode="numeric" value="${est}" aria-label="实际分钟"><span>分钟</span></label>
        <div class="tp-foot">
          <button type="button" class="btn ghost sm" data-skip>不记时间</button>
          <button type="button" class="btn sm" data-ok>完成</button>
        </div>
      </div>`;
    document.body.appendChild(host);
    const input = host.querySelector('input');
    let settled = false;
    const done = (v) => {
      if (settled) return;
      settled = true;
      host.remove();
      document.removeEventListener('keydown', onKey, true);
      SND.tick(0.02);
      resolve(v);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); done(null); }
      if (e.key === 'Enter' && document.activeElement === input) { e.preventDefault(); done(Math.max(0, Number(input.value) || 0)); }
    };
    host.querySelectorAll('[data-min]').forEach((b) => b.onclick = () => { input.value = b.dataset.min; input.focus(); });
    host.querySelector('[data-ok]').onclick = () => done(Math.max(0, Number(input.value) || 0));
    host.querySelector('[data-skip]').onclick = () => done('skip');
    host.querySelector('.tp-bg').onclick = () => done(null);
    document.addEventListener('keydown', onKey, true);
    setTimeout(() => { input.focus(); input.select(); }, 30);
  });
}

/** 勾一条待办：有预计时间就先问实际，没有就直接完成。取消问询 = 不完成。 */
let finishingTodo = false;

export async function finishTodo(todo, { onDone } = {}) {
  if (!todo || finishingTodo) return null;
  finishingTodo = true;
  try {
    if (todo.status === 'done') {
      const r = completeTodo(todo.id);
      onDone?.(r);
      return r;
    }
    let actual = null;
    if (Number(todo.est) > 0) {
      const v = await askActual(todo);
      if (v == null) return null;
      if (v !== 'skip') actual = v;
    }
    const r = completeTodo(todo.id, { actual });
    onDone?.(r);
    return r;
  } finally {
    finishingTodo = false;
  }
}

/* ---------- 取色器 ----------
   以前用的是隐藏的 <input type="color"> 再 .click()：Chrome 把系统调色板锚在元素位置，
   而元素被放在 left:-120px，弹出来就贴在网页左上角、还会溢出屏幕。
   这里自己画一个：锚在触发它的按钮旁边，饱和/明度方块 + 色相条 + 十六进制 + 常用色。 */
function cpRgb(hex) {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(String(hex || '').trim());
  return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : null;
}
function cpHsv(hex) {
  const rgb = cpRgb(hex) || [168, 56, 42];
  const r = rgb[0] / 255, g = rgb[1] / 255, b = rgb[2] / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d) {
    if (mx === r) h = ((g - b) / d) % 6;
    else if (mx === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
  }
  return { h: (h * 60 + 360) % 360, s: mx ? d / mx : 0, v: mx };
}
function cpHex(h, s, v) {
  const c = v * s;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  const rgb = hp < 1 ? [c, x, 0]
    : hp < 2 ? [x, c, 0]
      : hp < 3 ? [0, c, x]
        : hp < 4 ? [0, x, c]
          : hp < 5 ? [x, 0, c]
            : [c, 0, x];
  const m = v - c;
  return '#' + rgb.map((n) => Math.round((n + m) * 255).toString(16).padStart(2, '0')).join('');
}

export function pickColorAt(init = '#a8382a', anchor = null) {
  return new Promise((resolve) => {
    document.querySelector('.cp-pop')?.remove();
    document.querySelector('.cp-bg')?.remove();
    let hsv = cpHsv(init);
    let hex = (cpRgb(init) ? String(init) : '#a8382a').toLowerCase();

    const bg = document.createElement('div');
    bg.className = 'cp-bg';
    const host = document.createElement('div');
    host.className = 'cp-pop';
    host.innerHTML = `
      <div class="cp-sv"><canvas width="196" height="126"></canvas><i class="cp-dot"></i></div>
      <div class="cp-hue"><i class="cp-dot hue"></i></div>
      <div class="cp-row">
        <span class="cp-chip" style="--c:${hex}"></span>
        <input class="cp-hex" value="${hex.replace('#', '').toUpperCase()}" maxlength="7" spellcheck="false" aria-label="十六进制颜色">
        <button type="button" class="btn sm" data-cpok>用这个</button>
      </div>
      <div class="cp-presets">
        ${['#1b1813', '#a8382a', '#2f4f86', '#3f6b4a', '#8a5a2b', '#e0b64a', '#f4efe0', '#7a6a8a', '#c9765a', '#4f7a7a', '#b8a06a', '#d8d2c4']
          .map((c) => `<button type="button" class="cp-sw" data-cp="${c}" style="--c:${c}" title="${c}"></button>`).join('')}
      </div>`;
    document.body.append(bg, host);

    const cv = host.querySelector('canvas');
    const ctx = cv.getContext('2d');
    const dot = host.querySelector('.cp-sv .cp-dot');
    const hueDot = host.querySelector('.cp-hue .cp-dot');
    const chip = host.querySelector('.cp-chip');
    const hexInput = host.querySelector('.cp-hex');

    const drawSv = () => {
      const w = cv.width, h = cv.height;
      ctx.fillStyle = `hsl(${hsv.h},100%,50%)`;
      ctx.fillRect(0, 0, w, h);
      const gx = ctx.createLinearGradient(0, 0, w, 0);
      gx.addColorStop(0, '#fff'); gx.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = gx; ctx.fillRect(0, 0, w, h);
      const gy = ctx.createLinearGradient(0, 0, 0, h);
      gy.addColorStop(0, 'rgba(0,0,0,0)'); gy.addColorStop(1, '#000');
      ctx.fillStyle = gy; ctx.fillRect(0, 0, w, h);
      dot.style.left = `${hsv.s * w}px`;
      dot.style.top = `${(1 - hsv.v) * h}px`;
      hueDot.style.left = `${(hsv.h / 360) * 100}%`;
      hex = cpHex(hsv.h, hsv.s, hsv.v);
      chip.style.setProperty('--c', hex);
      if (document.activeElement !== hexInput) hexInput.value = hex.replace('#', '').toUpperCase();
    };

    const place = () => {
      const r = anchor?.getBoundingClientRect?.();
      const w = host.offsetWidth || 216;
      const h = host.offsetHeight || 240;
      const pad = 8;
      let left = r ? r.left : (window.innerWidth - w) / 2;
      let top = r ? r.bottom + 8 : (window.innerHeight - h) / 2;
      if (left + w > window.innerWidth - pad) left = window.innerWidth - w - pad;
      if (top + h > window.innerHeight - pad) top = r ? Math.max(pad, r.top - h - 8) : window.innerHeight - h - pad;
      host.style.left = `${Math.max(pad, Math.round(left))}px`;
      host.style.top = `${Math.max(pad, Math.round(top))}px`;
    };

    const grab = (el, onMove) => {
      let on = false;
      const set = (ev) => {
        const r = el.getBoundingClientRect();
        onMove((ev.clientX - r.left) / r.width, (ev.clientY - r.top) / r.height);
      };
      el.addEventListener('pointerdown', (ev) => {
        on = true;
        el.setPointerCapture?.(ev.pointerId);
        set(ev);
        ev.preventDefault();
        ev.stopPropagation();
      });
      el.addEventListener('pointermove', (ev) => { if (on) set(ev); });
      el.addEventListener('pointerup', () => { on = false; });
      el.addEventListener('pointercancel', () => { on = false; });
    };

    grab(host.querySelector('.cp-sv'), (px, py) => {
      hsv = { ...hsv, s: Math.max(0, Math.min(1, px)), v: 1 - Math.max(0, Math.min(1, py)) };
      drawSv();
    });
    grab(host.querySelector('.cp-hue'), (px) => {
      hsv = { ...hsv, h: Math.max(0, Math.min(0.999, px)) * 360 };
      drawSv();
    });

    hexInput.addEventListener('input', () => {
      const v = hexInput.value.trim();
      if (!/^#?[0-9a-f]{6}$/i.test(v)) return;
      hsv = cpHsv(v.startsWith('#') ? v : `#${v}`);
      drawSv();
    });
    host.querySelectorAll('[data-cp]').forEach((b) => b.onclick = () => {
      hsv = cpHsv(b.dataset.cp);
      drawSv();
    });

    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      document.removeEventListener('keydown', onKey, true);
      bg.remove(); host.remove();
      resolve(v);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); finish(null); }
      if (e.key === 'Enter' && document.activeElement === hexInput) { e.preventDefault(); finish(hex); }
    };
    document.addEventListener('keydown', onKey, true);
    bg.onclick = () => finish(null);
    host.querySelector('[data-cpok]').onclick = () => finish(hex);

    drawSv();
    place();
  });
}
