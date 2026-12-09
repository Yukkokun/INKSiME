// findbar.js — 笔记内查找 / 替换（富文本与 Markdown 两种编辑面）。
// 支持区分大小写、全词、正则；替换支持 $1 这类分组引用。

import { icon } from './icons.js';
import { toast } from './ui.js';
import { debounce } from './utils.js';

const FIND_CLOSERS = new Set();

/** 关掉页面上所有的查找条（换笔记、进全屏前用）。 */
export function closeFindBars() {
  [...FIND_CLOSERS].forEach((fn) => fn());
}

const HILITE = 'note-find';
const HILITE_CUR = 'note-find-cur';

function clearHighlights() {
  try {
    if (window.CSS && CSS.highlights) { CSS.highlights.delete(HILITE); CSS.highlights.delete(HILITE_CUR); }
  } catch { /* ignore */ }
}

function textNodes(root) {
  const nodes = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let n;
  while ((n = walker.nextNode())) {
    if (!n.nodeValue) continue;
    const p = n.parentElement;
    if (p && p.closest('.mention, .mention-bq, .mde, .md-hint, .note-toc, .findbar')) continue;
    nodes.push(n);
  }
  return nodes;
}

function buildRe(q, opts) {
  if (!q) return null;
  const flags = opts.caseSensitive ? 'g' : 'gi';
  const src = opts.regex ? q : q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const finalSrc = opts.wholeWord ? `\\b(?:${src})\\b` : src;
  try { return new RegExp(finalSrc, flags); } catch { return null; }
}

export function openFindBar({ mode = 'rich', el, pane, onChange } = {}) {
  const already = document.querySelector('.findbar');
  if (already) { already.querySelector('.fb-q')?.focus(); already.querySelector('.fb-q')?.select(); return null; }

  const bar = document.createElement('div');
  bar.className = 'findbar';
  bar.innerHTML = `
    <div class="fb-row">
      <input class="fb-q" placeholder="在正文里找…" aria-label="查找" spellcheck="false">
      <span class="fb-n">0/0</span>
      <button type="button" class="fb-ic" data-fb="prev" title="上一个 ⇧↵">${icon('arrowUp', 13)}</button>
      <button type="button" class="fb-ic" data-fb="next" title="下一个 ↵">${icon('arrowDown', 13)}</button>
      <span class="fb-sep"></span>
      <button type="button" class="fb-tog" data-fb="case" title="区分大小写">Aa</button>
      <button type="button" class="fb-tog" data-fb="word" title="全词匹配"><span class="fb-w">ab</span></button>
      <button type="button" class="fb-tog" data-fb="regex" title="正则表达式">.*</button>
      <button type="button" class="fb-ic fb-close" data-fb="close" title="关闭 esc">${icon('x', 13)}</button>
    </div>
    <div class="fb-row fb-rep">
      <input class="fb-r" placeholder="替换为…" aria-label="替换" spellcheck="false">
      <button type="button" class="fb-btn" data-fb="rep1">替换</button>
      <button type="button" class="fb-btn" data-fb="repAll">全部替换</button>
    </div>`;
  document.body.appendChild(bar);

  const qEl = bar.querySelector('.fb-q');
  const rEl = bar.querySelector('.fb-r');
  const nEl = bar.querySelector('.fb-n');
  const opts = { caseSensitive: false, wholeWord: false, regex: false };
  let matches = [];
  let cur = 0;
  let invalid = false;

  const hls = () => !!(window.CSS && CSS.highlights && typeof Highlight === 'function');

  const paintRich = () => {
    clearHighlights();
    if (!matches.length || !hls() || mode !== 'rich') return;
    const ranges = matches.slice(0, 800).map((m) => {
      const r = document.createRange();
      try { r.setStart(m.node, m.start); r.setEnd(m.node, m.end); } catch { return null; }
      return r;
    }).filter(Boolean);
    if (ranges.length) CSS.highlights.set(HILITE, new Highlight(...ranges));
    const m = matches[cur];
    if (m) {
      const r = document.createRange();
      try { r.setStart(m.node, m.start); r.setEnd(m.node, m.end); CSS.highlights.set(HILITE_CUR, new Highlight(r)); } catch { /* ignore */ }
    }
  };

  const paintMd = () => {
    clearHighlights();
    if (!matches.length) return;
    const m = matches[cur];
    if (m) { pane?.selectRange?.(m.start, m.end); }
    if (!hls() || !pane?.previewEl) return;
    const q = qEl.value;
    if (opts.regex) return;
    const nodes = textNodes(pane.previewEl);
    const ranges = [];
    const needle = opts.caseSensitive ? q : q.toLowerCase();
    nodes.forEach((n) => {
      const hay = opts.caseSensitive ? n.nodeValue : n.nodeValue.toLowerCase();
      let at = hay.indexOf(needle);
      while (at >= 0 && ranges.length < 600) {
        const r = document.createRange();
        r.setStart(n, at);
        r.setEnd(n, at + needle.length);
        ranges.push(r);
        at = hay.indexOf(needle, at + needle.length);
      }
    });
    if (ranges.length) CSS.highlights.set(HILITE, new Highlight(...ranges));
  };

  const paintCount = () => {
    nEl.textContent = invalid ? '!' : `${matches.length ? cur + 1 : 0}/${matches.length}`;
    nEl.classList.toggle('bad', invalid);
  };

  const searchRich = () => {
    matches = [];
    const re = buildRe(qEl.value, opts);
    invalid = !!qEl.value && !re;
    if (re) {
      textNodes(el).forEach((node) => {
        const s = node.nodeValue;
        re.lastIndex = 0;
        let m;
        while ((m = re.exec(s))) {
          if (!m[0]) { re.lastIndex++; continue; }
          matches.push({ node, start: m.index, end: m.index + m[0].length });
          if (matches.length > 1500) break;
        }
      });
    }
    cur = Math.min(cur, Math.max(0, matches.length - 1));
    paintRich();
    paintCount();
  };

  const searchMd = () => {
    matches = [];
    const re = buildRe(qEl.value, opts);
    invalid = !!qEl.value && !re;
    if (re) {
      const s = pane ? pane.text() : '';
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(s))) {
        if (!m[0]) { re.lastIndex++; continue; }
        matches.push({ start: m.index, end: m.index + m[0].length });
        if (matches.length > 1500) break;
      }
    }
    cur = Math.min(cur, Math.max(0, matches.length - 1));
    paintMd();
    paintCount();
  };

  const search = () => (mode === 'rich' ? searchRich() : searchMd());

  const step = (d) => {
    if (!matches.length) return;
    cur = (cur + d + matches.length) % matches.length;
    if (mode === 'rich') {
      paintRich();
      const m = matches[cur];
      const box = m.node.parentElement;
      box?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      box?.classList.add('toc-hit');
      setTimeout(() => box?.classList.remove('toc-hit'), 1200);
    } else {
      paintMd();
    }
    paintCount();
  };

  const replaceCurrent = () => {
    if (!matches.length) { toast('没有可替换的命中'); return; }
    const m = matches[cur];
    const rep = rEl.value;
    if (mode === 'rich') {
      const node = m.node;
      const s = node.nodeValue;
      let next;
      if (opts.regex) {
        const re = buildRe(qEl.value, { ...opts });
        if (!re) return;
        re.lastIndex = 0;
        const one = new RegExp(re.source, re.flags.replace('g', ''));
        next = s.slice(0, m.start) + s.slice(m.start, m.end).replace(one, rep) + s.slice(m.end);
      } else {
        next = s.slice(0, m.start) + rep + s.slice(m.end);
      }
      node.nodeValue = next;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    } else {
      const s = pane.text();
      const re = buildRe(qEl.value, { ...opts });
      const one = re ? new RegExp(re.source, re.flags.replace('g', '')) : null;
      const mid = one ? s.slice(m.start, m.end).replace(one, rep) : rep;
      pane.setText(s.slice(0, m.start) + mid + s.slice(m.end));
    }
    onChange?.();
    search();
    paintCount();
  };

  const replaceAll = () => {
    if (!qEl.value) return;
    const re = buildRe(qEl.value, opts);
    if (!re) return;
    let n = 0;
    if (mode === 'rich') {
      textNodes(el).forEach((node) => {
        const s = node.nodeValue;
        re.lastIndex = 0;
        if (!re.test(s)) return;
        re.lastIndex = 0;
        const next = s.replace(re, (...args) => { n++; return rEl.value.replace(/\$(\d)/g, (_, k) => args[Number(k)] || ''); });
        if (next !== s) node.nodeValue = next;
      });
      el.dispatchEvent(new Event('input', { bubbles: true }));
    } else {
      const s = pane.text();
      pane.setText(s.replace(re, (...args) => { n++; return rEl.value.replace(/\$(\d)/g, (_, k) => args[Number(k)] || ''); }));
    }
    onChange?.();
    search();
    toast(`替换了 ${n} 处`);
  };

  const refresh = debounce(() => { cur = 0; search(); }, 120);

  qEl.addEventListener('input', refresh);
  rEl.addEventListener('input', () => { /* 只影响替换按钮 */ });
  qEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); if (e.shiftKey) step(-1); else step(1); }
  });
  bar.querySelectorAll('[data-fb]').forEach((b) => {
    const k = b.dataset.fb;
    b.onclick = () => {
      if (k === 'next') step(1);
      else if (k === 'prev') step(-1);
      else if (k === 'close') close();
      else if (k === 'rep1') replaceCurrent();
      else if (k === 'repAll') replaceAll();
      else if (k === 'case' || k === 'word' || k === 'regex') {
        const map = { case: 'caseSensitive', word: 'wholeWord', regex: 'regex' };
        opts[map[k]] = !opts[map[k]];
        b.classList.toggle('on', opts[map[k]]);
        search();
      }
    };
  });

  const onKey = (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); qEl.focus(); qEl.select(); }
  };
  document.addEventListener('keydown', onKey, true);

  function close() {
    document.removeEventListener('keydown', onKey, true);
    clearHighlights();
    bar.remove();
    FIND_CLOSERS.delete(close);
  }

  FIND_CLOSERS.add(close);
  setTimeout(() => qEl.focus(), 30);
  return { el: bar, close, search };
}
