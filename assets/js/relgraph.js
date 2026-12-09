// relgraph.js — 一条记录的关系图。
//
// 只画"这一条的周围"：同一天发生的事、同一标签的笔记、互相引用的两条、
// 同一地点或同一拨人的待办。不做全局大图，也不假装有 AI 推断——
// 每条连线都能用一句话说清"为什么连着"。

import { list, find, visibleNotes } from './store.js';
import { icon } from './icons.js';
import { esc, isoOf } from './utils.js';

const RG_LABEL = { note: '笔记', todo: '待办', journal: '日记', ledger: '账目', shelf: '收藏' };
const RG_ROUTE = { note: '#/notes', todo: '#/todos', journal: '#/journal', ledger: '#/ledger', shelf: '#/shelf' };
const RG_WHY = ['互相引用', '同标签', '同一地点', '同一天'];
const RG_COLL = { note: 'notes', todo: 'todos', journal: 'journal', ledger: 'ledger', shelf: 'shelf' };

const rgDay = (kind, r) => {
  if (!r) return '';
  if (kind === 'journal') return r.date || '';
  if (kind === 'ledger') return r.date || '';
  if (kind === 'todo') return r.status === 'done' && r.doneAt ? isoOf(new Date(r.doneAt)) : (r.due || '');
  if (kind === 'note') return r.at ? String(r.at).slice(0, 10) : isoOf(new Date(r.createdAt || r.updatedAt || 0));
  return isoOf(new Date(r.createdAt || r.updatedAt || 0));
};

const rgTags = (r) => (Array.isArray(r && r.tags) ? r.tags : []).map((t) => String(t).toLowerCase());
const rgText = (r) => String((r && (r.body || r.note || r.title)) || '').trim();
const rgTitle = (kind, r) => {
  if (kind === 'journal') return r.date ? `${r.date.slice(5, 7)}/${r.date.slice(8)} 的日记` : '一篇日记';
  if (kind === 'ledger') return `${r.category || '一笔'} ${r.type === 'income' ? '+' : '-'}${r.amount}`;
  return String(r.title || r.name || rgText(r).slice(0, 20) || '未命名').slice(0, 26);
};

/** 算出以某条记录为中心的关系（去重、按亲疏排序）。 */
export function relationsOf(kind, id) {
  const center = find(RG_COLL[kind] || kind, id);
  if (!center) return null;
  const cday = rgDay(kind, center);
  const ctags = new Set(rgTags(center));
  const ctitle = String(center.title || '').trim();
  const ctext = rgText(center);
  const cplace = String(center.place || '').trim();
  const cpeople = String(center.people || '').trim();

  const hit = new Map();
  const add = (k, r, why, extra = '') => {
    if (!r || !r.id) return;
    if (k === kind && r.id === id) return;
    const key = `${k}:${r.id}`;
    const prev = hit.get(key);
    const rank = (w) => RG_WHY.indexOf(w);
    if (prev && rank(prev.why) <= rank(why)) return;
    hit.set(key, { kind: k, id: r.id, title: rgTitle(k, r), why, note: extra, day: rgDay(k, r) });
  };

  for (const n of visibleNotes()) {
    if (kind === 'note' && n.id === id) continue;
    const title = String(n.title || '').trim();
    const refOut = ctitle && String(n.body || '').includes(`[[${ctitle}]]`);
    const refIn = title && ctext.includes(`[[${title}]]`);
    const tag = rgTags(n).find((t) => ctags.has(t));
    if (refOut || refIn) add('note', n, '互相引用');
    else if (tag) add('note', n, '同标签', `#${tag}`);
    else if (cday && rgDay('note', n) === cday) add('note', n, '同一天');
  }

  for (const t of list('todos')) {
    if (kind === 'todo' && t.id === id) continue;
    if (cplace && t.place && String(t.place).trim() === cplace) { add('todo', t, '同一地点', cplace); continue; }
    if (cpeople && t.people && String(t.people).trim() === cpeople) { add('todo', t, '同一地点', `与 ${cpeople}`); continue; }
    if (cday && rgDay('todo', t) === cday) add('todo', t, '同一天');
  }

  if (cday) {
    for (const j of list('journal')) {
      if (kind === 'journal' && j.id === id) continue;
      if (j.date === cday) add('journal', j, '同一天');
    }
    for (const e of list('ledger')) {
      if (kind === 'ledger' && e.id === id) continue;
      if (e.date === cday) add('ledger', e, '同一天');
    }
  }

  for (const s of list('shelf')) {
    if (kind === 'shelf' && s.id === id) continue;
    const tag = rgTags(s).find((t) => ctags.has(t));
    if (tag) add('shelf', s, '同标签', `#${tag}`);
    else if (cday && rgDay('shelf', s) === cday) add('shelf', s, '同一天');
  }

  const items = [...hit.values()].sort((a, b) => RG_WHY.indexOf(a.why) - RG_WHY.indexOf(b.why) || a.kind.localeCompare(b.kind));
  return {
    center: { kind, id, title: rgTitle(kind, center), day: cday },
    items: items.slice(0, 26),
    all: items.length,
  };
}

function rgNodeClick(ctx, kind, id) {
  if (kind === 'note') {
    ctx.go('#/notes');
    setTimeout(() => document.querySelector(`[data-note="${id}"]`)?.click(), 80);
    return;
  }
  if (kind === 'shelf') {
    ctx.go('#/shelf');
    setTimeout(() => document.querySelector(`[data-s="${id}"]`)?.click(), 80);
    return;
  }
  ctx.go(RG_ROUTE[kind] || '#/');
}

export function openRelationGraph(ctx, kind, id) {
  const data = relationsOf(kind, id);
  if (!data) return;
  const items = data.items;
  const W = 660;
  const H = 400;
  const cx = W / 2;
  const cy = H / 2;

  const nodePos = items.map((it, i) => {
    const a = (i / Math.max(1, items.length)) * Math.PI * 2 - Math.PI / 2;
    const r = 138 + (i % 2 ? 26 : 0);
    return { ...it, x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r, a };
  });

  const line = (p) => `<line x1="${cx}" y1="${cy}" x2="${p.x.toFixed(1)}" y2="${p.y.toFixed(1)}" class="rg-line rg-${p.kind}"/>`;
  const node = (p) => {
    const anchor = Math.cos(p.a) >= -0.2 ? 'start' : 'end';
    const dx = anchor === 'start' ? 10 : -10;
    const label = p.title.length > 8 ? `${p.title.slice(0, 8)}…` : p.title;
    return `<g class="rg-node rg-${p.kind}" data-rg="${p.kind}:${p.id}" tabindex="0" role="button">
      <title>${esc(`${RG_LABEL[p.kind]} · ${p.title}\n${p.why}${p.note ? ` · ${p.note}` : ''}`)}</title>
      <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="6"/>
      <text x="${(p.x + dx).toFixed(1)}" y="${(p.y + 3.5).toFixed(1)}" text-anchor="${anchor}">${esc(label)}</text>
    </g>`;
  };

  const groups = [...new Set(items.map((i) => i.kind))];
  const legend = groups.map((k) => `<span class="rg-k rg-${k}"><i></i>${RG_LABEL[k]}</span>`).join('');

  const body = `
    <div class="rg-wrap">
      <div class="rg-canvas">
        ${items.length ? `<svg viewBox="0 0 ${W} ${H}" class="rg-svg" role="img" aria-label="关系图">
          ${nodePos.map(line).join('')}
          ${nodePos.map(node).join('')}
          <circle cx="${cx}" cy="${cy}" r="40" class="rg-hub"/>
          <text x="${cx}" y="${cy - 2}" text-anchor="middle" class="rg-hub-t">${esc(RG_LABEL[kind])}</text>
          <text x="${cx}" y="${cy + 14}" text-anchor="middle" class="rg-hub-s">${esc(data.center.day ? data.center.day.slice(5).replace('-', '/') : '')}</text>
        </svg>` : `<div class="rg-none">旁边还没有能连起来的东西。<br>
          <span>写下同一天的事、给笔记加个标签，或者用 [[标题]] 互相引用。</span></div>`}
      </div>
      <div class="rg-side">
        <div class="rg-legend">${legend}</div>
        <p class="rg-center-t">${esc(data.center.title)}</p>
        <p class="hint">${items.length ? `${items.length} 条相关${data.all > items.length ? `（另有 ${data.all - items.length} 条没画下）` : ''}` : '暂时只有它自己'}</p>
        <div class="rg-list">
          ${RG_WHY.map((why) => {
            const group = items.filter((i) => i.why === why);
            if (!group.length) return '';
            return `<div class="rg-group"><b>${why}</b>${group.map((i) => `
              <button type="button" class="rg-row" data-rg="${i.kind}:${i.id}">
                <span class="rg-dot rg-${i.kind}"></span>
                <span class="rg-t">${esc(i.title)}</span>
                <span class="rg-k2">${RG_LABEL[i.kind]}</span>
              </button>`).join('')}</div>`;
          }).join('')}
        </div>
      </div>
    </div>`;

  const host = document.createElement('div');
  host.className = 'rg-modal';
  host.innerHTML = `
    <div class="rg-bg" data-rgclose></div>
    <section class="rg-card" role="dialog" aria-modal="true" aria-label="关系图">
      <header class="rg-head">
        <span class="rg-eyebrow">RELATIONS · 关系图</span>
        <h3>${esc(data.center.title)}</h3>
        <span class="hint">${RG_LABEL[kind]}${data.center.day ? ` · ${data.center.day}` : ''}</span>
        <button type="button" class="btn quiet icon" data-rgclose aria-label="关闭">${icon('x', 15)}</button>
      </header>
      ${body}
      <footer class="rg-foot-bar">
        <span class="hint">连线只表示「它们的确有这一点关系」，不代表因果</span>
        <span class="rg-rules">同一天 · 同标签 · 同一地点 · 互相引用</span>
        <button class="btn sm" data-rgclose>知道了</button>
      </footer>
    </section>`;
  document.body.appendChild(host);

  const close = () => {
    host.remove();
    document.removeEventListener('keydown', onKey, true);
  };
  const onKey = (e) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    close();
  };
  document.addEventListener('keydown', onKey, true);
  host.querySelectorAll('[data-rgclose]').forEach((b) => { b.onclick = close; });

  const jump = (el) => {
    const [k, rid] = String(el.dataset.rg || '').split(':');
    if (!k || !rid) return;
    close();
    setTimeout(() => rgNodeClick(ctx, k, rid), 90);
  };
  host.querySelectorAll('[data-rg]').forEach((el) => {
    el.addEventListener('click', () => jump(el));
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); jump(el); } });
  });
}
