// moment.js — 「此刻」暂存箱（One Moment）
//
// 设计成一个"什么都能先放进来"的托盘：引用、贴纸、以后还可以是复制/摘录/链接。
// 引用只是一类 item，数据形状留了 kind / ref / text / display / source，方便继续长。
//
// 存储放 localStorage：它是"此刻正在做的事"，不是长期档案；固定（pinned）的也在这里，
// 换设备不同步是有意的——换设备时你手上的"此刻"本来就不同。

import { boardList, find } from './store.js';
import { esc, stripMd } from './utils.js';
import { icon } from './icons.js';
import { toast } from './ui.js';
import * as SND from './audio.js';
import { mentionDisplay, openMentionTarget } from './mentions.js';

const KEY = 'inksime.moment.v1';
const MOMENT_KIND_LABEL = { note: '笔记', journal: '日记', shelf: '收藏', sticker: '贴纸', text: '文字' };
const MOMENT_KIND_ICON = { note: 'notes', journal: 'journal', shelf: 'shelf', sticker: 'board', text: 'quote' };

let items = loadMoments();
let ctxRef = null;
let insertHandler = null;
let fab = null;
let panel = null;
let askEl = null;
let menuEl = null;
let inited = false;

function loadMoments() {
  try {
    const arr = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(arr) ? arr.filter((x) => x && x.id && x.kind).slice(0, 60) : [];
  } catch { return []; }
}

function saveMoments() {
  try { localStorage.setItem(KEY, JSON.stringify(items.slice(0, 60))); } catch { /* ignore */ }
}

const momentUid = () => 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

export const momentItems = () => [...items];
export const momentCount = () => items.length;

export function addMoment({ kind, ref, text = '', display = '', source = null }) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 1200);
  if (!kind || !ref || !clean) return null;
  const same = items.find((x) => x.kind === kind && x.ref === ref && x.text === clean);
  if (same) {
    same.at = Date.now();
    saveMoments();
    paintMoment();
    toast('已经在「此刻」里了');
    return same;
  }
  const it = {
    id: momentUid(), kind, ref, text: clean,
    display: String(display || '').trim().slice(0, 80) || clean.slice(0, 60),
    source: source || { kind, ref, title: mentionDisplay(kind, ref) },
    pinned: false, at: Date.now(),
  };
  items.unshift(it);
  items = items.slice(0, 60);
  saveMoments();
  paintMoment();
  toast('已放进「此刻」');
  return it;
}

export function removeMoment(id) {
  items = items.filter((x) => x.id !== id);
  saveMoments();
  paintMoment();
}

export function toggleMomentPin(id) {
  const it = items.find((x) => x.id === id);
  if (!it) return;
  it.pinned = !it.pinned;
  saveMoments();
  paintMoment();
  toast(it.pinned ? '已固定，插入后还会留着' : '已取消固定');
}

export function setMomentInsertHandler(fn) {
  insertHandler = typeof fn === 'function' ? fn : null;
}

/* ---------- 界面 ---------- */
function paintMoment() {
  if (!fab) return;
  fab.hidden = !items.length;
  fab.querySelector('.mf-n').textContent = String(items.length);
  fab.classList.toggle('has', items.length > 0);
  if (panel && !panel.hidden) paintMomentPanel();
}

function paintMomentPanel() {
  if (!panel) return;
  const list = panel.querySelector('.mp-list');
  list.innerHTML = items.length ? items.map((it) => `
    <div class="mp-item" data-mid="${it.id}" title="点击插入 · 右键固定">
      <span class="mp-ico">${icon(MOMENT_KIND_ICON[it.kind] || 'quote', 14)}</span>
      <span class="mp-main">
        <b>${esc(it.display)}</b>
        <small>${esc(MOMENT_KIND_LABEL[it.kind] || '')} · ${esc(it.source?.title || mentionDisplay(it.kind, it.ref))}</small>
      </span>
      ${it.pinned ? '<span class="mp-pin" title="已固定">固定</span>' : ''}
      <button class="btn quiet icon mp-x" data-mdel="${it.id}" title="移出此刻">${icon('x', 12)}</button>
    </div>`).join('')
    : '<p class="mp-empty">此刻是空的。<br>在笔记、日记、收藏或贴纸里选中一句话，右键「引用到此刻」。</p>';
  list.querySelectorAll('[data-mid]').forEach((el) => {
    const it = items.find((x) => x.id === el.dataset.mid);
    if (!it) return;
    el.onclick = (e) => { if (e.target.closest('[data-mdel]')) return; useMomentItem(it); };
    el.oncontextmenu = (e) => { e.preventDefault(); e.stopPropagation(); toggleMomentPin(it.id); };
  });
  list.querySelectorAll('[data-mdel]').forEach((b) => b.onclick = (e) => {
    e.stopPropagation();
    removeMoment(b.dataset.mdel);
  });
}

function useMomentItem(it) {
  if (!insertHandler) {
    openMentionTarget(it.kind, it.ref, ctxRef, null, it.display);
    closeMomentPanel();
    return;
  }
  askMomentDisplay(it).then((display) => {
    if (display == null) return;
    // 插入方可以拒绝（比如贴纸已经退出编辑）：那就退回"先看一眼"
    const ok = insertHandler(it, display);
    if (ok === false) {
      openMentionTarget(it.kind, it.ref, ctxRef, null, it.display);
      closeMomentPanel();
      return;
    }
    if (!it.pinned) removeMoment(it.id);
    else paintMoment();
    closeMomentPanel();
    toast('已引用');
  });
}

function askMomentDisplay(it) {
  return new Promise((resolve) => {
    closeMomentAsk();
    askEl = document.createElement('div');
    askEl.className = 'moment-ask';
    askEl.innerHTML = `
      <div class="ma-head">插入引用</div>
      <p class="ma-sub">${esc(it.source?.title || mentionDisplay(it.kind, it.ref))}</p>
      <label class="ma-lab">显示为</label>
      <input class="ma-input" value="${esc(it.display)}" maxlength="80">
      <div class="ma-foot">
        <button class="btn ghost sm" data-macancel>取消</button>
        <button class="btn ghost sm" data-madefault>用默认</button>
        <button class="btn sm" data-maok>插入</button>
      </div>`;
    document.body.appendChild(askEl);
    const input = askEl.querySelector('.ma-input');
    const done = (v) => { closeMomentAsk(); resolve(v); };
    askEl.querySelector('[data-macancel]').onclick = () => done(null);
    askEl.querySelector('[data-madefault]').onclick = () => done(it.display);
    askEl.querySelector('[data-maok]').onclick = () => done(input.value.trim() || it.display);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); done(input.value.trim() || it.display); }
      if (e.key === 'Escape') { e.preventDefault(); done(null); }
    });
    setTimeout(() => { input.focus(); input.select(); }, 30);
  });
}

function closeMomentAsk() {
  if (askEl) { askEl.remove(); askEl = null; }
}

function closeMomentPanel() {
  if (panel) panel.hidden = true;
}

function openMomentPanel() {
  if (!panel) return;
  paintMomentPanel();
  panel.hidden = false;
}

/* ---------- 右键引用 ---------- */
function scopeOf(node) {
  const el = node && node.nodeType === 3 ? node.parentElement : node;
  return el && el.closest ? el.closest('[data-moment-kind]') : null;
}

function selectionInfo() {
  const ae = document.activeElement;
  if (ae && (ae.tagName === 'TEXTAREA' || ae.tagName === 'INPUT') && typeof ae.selectionStart === 'number') {
    const text = String(ae.value || '').slice(ae.selectionStart, ae.selectionEnd).trim();
    if (text) return { text, host: ae };
  }
  const sel = window.getSelection();
  if (sel && sel.rangeCount && !sel.isCollapsed) {
    const text = String(sel.toString() || '').trim();
    if (text) return { text, host: sel.anchorNode?.parentElement || null };
  }
  return null;
}

export function quoteTarget(e) {
  const sel = selectionInfo();
  if (sel) {
    let scope = scopeOf(sel.host);
    if (!scope) {
      const stk = sel.host?.closest?.('.stk[data-stk]');
      if (stk) {
        const bid = (location.hash.match(/^#\/board\/(.+)$/) || [])[1];
        if (bid) {
          const board = boardList().find((b) => b.id === decodeURIComponent(bid));
          return {
            kind: 'sticker', ref: `${decodeURIComponent(bid)}/${stk.dataset.stk}`,
            text: sel.text, display: sel.text.slice(0, 60),
            source: { kind: 'sticker', ref: `${decodeURIComponent(bid)}/${stk.dataset.stk}`, title: board?.name || '一张贴纸' },
          };
        }
      }
      return null;
    }
    const kind = scope.dataset.momentKind;
    const ref = scope.dataset.momentRef;
    if (!kind || !ref) return null;
    const title = scope.dataset.momentDisplay || mentionDisplay(kind, ref);
    return {
      kind, ref, text: sel.text,
      display: kind === 'shelf' ? title : sel.text.slice(0, 60),
      source: { kind, ref, title },
    };
  }

  const target = e.target;
  const noteCard = target.closest?.('.note-card[data-note]');
  if (noteCard) {
    const n = find('notes', noteCard.dataset.note);
    if (n) {
      return {
        kind: 'note', ref: n.id, text: n.title || stripMd(n.body || '').slice(0, 80),
        display: n.title || '一则笔记', source: { kind: 'note', ref: n.id, title: n.title || '一则笔记' },
      };
    }
  }
  const shelfCard = target.closest?.('[data-moment-shelf]');
  if (shelfCard) {
    const s = find('shelf', shelfCard.dataset.momentShelf);
    if (s) {
      return {
        kind: 'shelf', ref: s.id, text: [s.title, s.creator].filter(Boolean).join(' · ') || s.title,
        display: s.title || '一条收藏', source: { kind: 'shelf', ref: s.id, title: s.title || '一条收藏' },
      };
    }
  }
  return null;
}

function showQuoteMenu(x, y, target) {
  closeQuoteMenu();
  menuEl = document.createElement('div');
  menuEl.className = 'quote-menu';
  menuEl.style.left = `${Math.min(window.innerWidth - 190, Math.max(8, x))}px`;
  menuEl.style.top = `${Math.min(window.innerHeight - 60, Math.max(8, y))}px`;
  menuEl.innerHTML = `<button data-qadd>${icon('quote', 13)} 引用到「此刻」</button>`;
  document.body.appendChild(menuEl);
  menuEl.querySelector('[data-qadd]').onclick = () => {
    addMoment(target);
    closeQuoteMenu();
  };
  const off = (ev) => { if (!menuEl?.contains(ev.target)) closeQuoteMenu(); };
  setTimeout(() => document.addEventListener('pointerdown', off, true), 0);
  menuEl._off = off;
  SND.tick(0.02);
}

function closeQuoteMenu() {
  if (!menuEl) return;
  if (menuEl._off) document.removeEventListener('pointerdown', menuEl._off, true);
  menuEl.remove();
  menuEl = null;
}

function onContextMenu(e) {
  // 笔记 / 日记正文的右键现在是排版菜单（菜单里保留"引用到此刻"），别抢
  if (e.target.closest && e.target.closest('.note-body-input, .j-input')) return;
  const target = quoteTarget(e);
  if (!target) return;
  e.preventDefault();
  e.stopPropagation();
  showQuoteMenu(e.clientX, e.clientY, target);
}

/* ---------- 启动 ---------- */
export function initMoment(ctx) {
  ctxRef = ctx;
  if (inited) return;
  inited = true;

  fab = document.createElement('button');
  fab.id = 'momentFab';
  fab.className = 'moment-fab';
  fab.hidden = true;
  fab.innerHTML = `${icon('spark', 17)}<span class="mf-label">此刻</span><b class="mf-n">0</b>`;
  fab.title = '此刻 · 暂存箱';
  document.body.appendChild(fab);

  panel = document.createElement('div');
  panel.id = 'momentPanel';
  panel.className = 'moment-panel';
  panel.hidden = true;
  panel.innerHTML = `
    <div class="mp-head"><span>此刻</span><i>ONE MOMENT</i>
      <button class="btn quiet icon" data-mpclose aria-label="关闭">${icon('x', 13)}</button></div>
    <div class="mp-list"></div>
    <div class="mp-foot">点击插入 · 右键固定 · 插入后自动移出</div>`;
  document.body.appendChild(panel);
  panel.querySelector('[data-mpclose]').onclick = closeMomentPanel;
  panel.addEventListener('pointerdown', (e) => {
    if (e.button === 0 && e.target.closest('.mp-item')) e.preventDefault();   // 左键别把光标从正文上抢走
  });

  fab.onclick = () => { if (panel.hidden) openMomentPanel(); else closeMomentPanel(); };
  document.addEventListener('contextmenu', onContextMenu, true);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { closeQuoteMenu(); closeMomentAsk(); closeMomentPanel(); }
  }, true);
  window.addEventListener('scroll', () => { closeQuoteMenu(); }, true);
  paintMoment();
}

export function toggleMomentPanel() {
  if (!panel) return;
  if (panel.hidden) openMomentPanel(); else closeMomentPanel();
}
