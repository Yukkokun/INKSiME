// insights.js — 全局日历与统计：把所有模块的时间汇到一起看
import { list, visibleNotes, isSealed, isRest, toggleHabitToday, whenMs, capsuleList, put, todoProgress } from './store.js';
import { icon } from './icons.js';
import { esc, todayISO, isoOf, parseISO, addDays, WEEK_CN, fmtDateCN, fmtClock, money, num, sum, pad, stripMd } from './utils.js';
import { openSheet, closeSheet, finishTodo, toast } from './ui.js';
import { noteHtml, downloadHtmlFile, printDoc } from './exportdoc.js';
import { buildShareHtml, downloadShare } from './share.js';
import * as SND from './audio.js';

function insightHead(eyebrow, title, actions = '') {
  return `<div class="page-head"><div class="ph-main"><div class="eyebrow">${esc(eyebrow)}</div>`
    + `<h1 class="page-title">${esc(title)}</h1></div>${actions ? `<div class="ph-act">${actions}</div>` : ''}</div>`;
}

/* ---------- one index of everything that happened on a given day ---------- */
function dayIndex() {
  const map = new Map();
  const at = (iso) => {
    if (!iso || iso.length < 10) return null;
    if (!map.has(iso)) map.set(iso, { journal: null, todos: [], ledger: [], habits: [], notes: [], capsules: [] });
    return map.get(iso);
  };

  for (const j of list('journal')) if ((j.body || '').trim()) { const b = at(j.date); if (b) b.journal = j; }
  for (const t of list('todos')) {
    const iso = t.status === 'done' && t.doneAt ? isoOf(new Date(t.doneAt)) : t.due;
    const b = at(iso); if (b) b.todos.push(t);
  }
  for (const e of list('ledger')) { const b = at(e.date); if (b) b.ledger.push(e); }
  for (const h of list('habits')) for (const d of Object.keys(h.history || {})) { const b = at(d); if (b) b.habits.push(h.name); }
  for (const n of visibleNotes()) {
    const iso = n.at ? n.at.slice(0, 10) : isoOf(new Date(n.updatedAt || n.createdAt || Date.now()));
    const b = at(iso); if (b) b.notes.push(n);
  }
  // 胶囊按"哪一天开启"落点；封存中的不显示标题，只留一个标记
  for (const n of list('notes')) {
    if (!n.sealedUntil) continue;
    const b = at(String(n.sealedUntil).slice(0, 10));
    if (b) b.capsules.push(n);
  }
  return map;
}

const weight = (b) => (b ? (b.journal ? 1 : 0) + b.todos.length + b.ledger.length + b.habits.length + b.notes.length : 0);

function monthCells(y, m) {
  const first = new Date(y, m, 1);
  const cells = [];
  for (let i = 0; i < first.getDay(); i++) cells.push(null);
  const days = new Date(y, m + 1, 0).getDate();
  for (let d = 1; d <= days; d++) cells.push(isoOf(new Date(y, m, d)));
  while (cells.length % 7) cells.push(null);
  return cells;
}

/* ============================== 全局日历 ============================== */
let calCursor = null;
let calView = 'month';
let weekCursor = null;

export function renderCalendar(ctx) {
  const today = todayISO();
  if (!calCursor) {
    const d = parseISO(today);
    calCursor = { y: d.getFullYear(), m: d.getMonth() };
  }
  const idx = dayIndex();
  const cells = monthCells(calCursor.y, calCursor.m);
  if (!weekCursor) weekCursor = today;
  const wStart = addDays(weekCursor, -parseISO(weekCursor).getDay());
  const wDays = Array.from({ length: 7 }, (_, i) => addDays(wStart, i));
  const wLabel = `${wStart.slice(2, 4)}.${wStart.slice(5).replace('-', '.')} – ${wDays[6].slice(2, 4)}.${wDays[6].slice(5).replace('-', '.')}`;

  const ym = `${calCursor.y}-${pad(calCursor.m + 1)}`;
  let daysWithJournal = 0;
  let monthSpend = 0;
  let monthDone = 0;
  let monthHabits = 0;
  for (const [iso, b] of idx) {
    if (!iso.startsWith(ym)) continue;
    if (b.journal) daysWithJournal++;
    monthSpend += sum(b.ledger.filter((e) => e.type === 'expense'), (e) => e.amount);
    monthDone += b.todos.filter((t) => t.status === 'done').length;
    monthHabits += b.habits.length;
  }

  const cell = (iso) => {
    if (!iso) return '<div class="cb-cell out"></div>';
    const b = idx.get(iso);
    const w = weight(b);
    const spend = b ? sum(b.ledger.filter((e) => e.type === 'expense'), (e) => e.amount) : 0;
    const dots = b ? [
      b.journal ? '<i class="d-j"></i>' : '',
      b.todos.length ? '<i class="d-t"></i>' : '',
      b.ledger.length ? '<i class="d-l"></i>' : '',
      b.habits.length ? '<i class="d-h"></i>' : '',
      b.notes.length ? '<i class="d-n"></i>' : '',
      b.capsules.length ? '<i class="d-c" title="有胶囊在这天开启"></i>' : '',
    ].join('') : '';
    const tip = `${iso} · ${w ? `${w} 条记录` : '空白'}${spend ? ` · 支出 ¥${Math.round(spend)}` : ''}${isRest(iso) ? ' · 休息日' : ''}`;
    const any = w || (b && b.capsules && b.capsules.length);
    return `<button class="cb-cell${any ? ' has' : ''}${iso === today ? ' today' : ''}" data-day="${iso}" title="${esc(tip)}" aria-label="${esc(tip)}">
      <span class="cb-num">${Number(iso.slice(-2))}</span>
      ${spend ? `<span class="cb-spend">−${num(Math.round(spend))}</span>` : ''}
      <span class="cb-dots">${dots}${isRest(iso) ? '<i class="d-rest" title="休息日"></i>' : ''}</span>
    </button>`;
  };

  const html = `
    ${insightHead('Calendar · 一天里发生的所有事', '日历')}
    <div class="card" style="margin-bottom:18px">
      <div class="cal-head">
        <button class="btn quiet icon" id="calPrev" aria-label="${calView === 'week' ? '上一周' : '上个月'}">${icon('chevL', 15)}</button>
        <span class="m">${calView === 'week' ? `本周 · ${wLabel}` : `${calCursor.y} 年 ${calCursor.m + 1} 月`}</span>
        <button class="btn ghost sm" id="calToday" style="margin-left:8px">回到今天</button>
        <div class="seg cal-view" id="calView">
          <button data-cv="month" class="${calView === 'month' ? 'on' : ''}">月</button>
          <button data-cv="week" class="${calView === 'week' ? 'on' : ''}">周</button>
        </div>
        <button class="btn quiet icon" id="calNext" style="margin-left:auto" aria-label="${calView === 'week' ? '下一周' : '下个月'}">${icon('chevR', 15)}</button>
      </div>
      ${calView === 'week' ? `<div class="week-grid">
        ${wDays.map((iso) => {
          const b = idx.get(iso);
          const dayTodos = (() => {
            const m = new Map();
            for (const t of list('todos')) {
              const doneIso = t.status === 'done' && t.doneAt ? isoOf(new Date(t.doneAt)) : '';
              if (t.due === iso || doneIso === iso) m.set(t.id, t);
            }
            return [...m.values()].sort((a, b2) => (b2.priority || 0) - (a.priority || 0));
          })();
          const spend = b ? sum(b.ledger.filter((e) => e.type === 'expense'), (e) => e.amount) : 0;
          const dd = parseISO(iso);
          return `<div class="wk-col ${iso === today ? 'today' : ''}" data-wk="${iso}">
            <button class="wk-head" data-day="${iso}">
              <b>${dd.getDate()}</b><span>周${WEEK_CN[dd.getDay()]}</span>
            </button>
            <div class="wk-body">
              ${b && b.journal ? '<span class="wk-pill j">日记</span>' : ''}
              ${spend ? `<span class="wk-pill l">−${num(Math.round(spend))}</span>` : ''}
              ${b && b.habits.length ? `<span class="wk-pill h">${b.habits.length} 次打卡</span>` : ''}
              ${dayTodos.map((t) => `<div class="wk-todo ${t.status === 'done' ? 'done' : ''}" draggable="true" data-wt="${t.id}" title="拖到别的日子改期">${esc(t.title || '未命名')}</div>`).join('')}
              ${!dayTodos.length && !(b && (b.journal || b.ledger.length)) ? '<span class="wk-empty">—</span>' : ''}
            </div>
          </div>`;
        }).join('')}
      </div>
      <p class="hint" style="margin:10px 2px 0">把一条待办拖到另一天，截止日期就跟着改；点日期头上的数字看那天的全部记录。</p>`
      : `<div class="cb-head">${WEEK_CN.map((w) => `<span>${w}</span>`).join('')}</div>
      <div class="calbig">${cells.map(cell).join('')}</div>
      <div class="cb-legend">
        <span><i class="d-j"></i>日记</span>
        <span><i class="d-t"></i>待办</span>
        <span><i class="d-l"></i>账目</span>
        <span><i class="d-h"></i>打卡</span>
        <span><i class="d-n"></i>笔记</span>
        <span><i class="d-c"></i>胶囊</span>
        <span><i class="d-rest"></i>休息日</span>
      </div>`}
    </div>

    <div class="stats">
      <div class="stat"><b>${daysWithJournal}<small>天</small></b><span>本月写日记</span></div>
      <div class="stat"><b>${monthDone}</b><span>本月完成待办</span></div>
      <div class="stat"><b>${monthHabits}</b><span>本月打卡</span></div>
      <div class="stat"><b>${money(monthSpend)}</b><span>本月支出</span></div>
    </div>`;

  return {
    html,
    bind(root) {
      root.querySelector('#calPrev').onclick = () => {
        if (calView === 'week') weekCursor = addDays(weekCursor, -7);
        else calCursor = calCursor.m === 0 ? { y: calCursor.y - 1, m: 11 } : { y: calCursor.y, m: calCursor.m - 1 };
        SND.pageTurn();
        ctx.rerender();
      };
      root.querySelector('#calNext').onclick = () => {
        if (calView === 'week') weekCursor = addDays(weekCursor, 7);
        else calCursor = calCursor.m === 11 ? { y: calCursor.y + 1, m: 0 } : { y: calCursor.y, m: calCursor.m + 1 };
        SND.pageTurn();
        ctx.rerender();
      };
      root.querySelector('#calToday').onclick = () => {
        const d = parseISO(todayISO());
        calCursor = { y: d.getFullYear(), m: d.getMonth() };
        weekCursor = todayISO();
        ctx.rerender();
      };
      root.querySelectorAll('#calView [data-cv]').forEach((b) => b.onclick = () => {
        calView = b.dataset.cv;
        weekCursor = weekCursor || todayISO();
        ctx.rerender();
      });
      root.querySelectorAll('[data-day]').forEach((b) => b.onclick = () => openDay(b.dataset.day, idx, ctx));

      // 周视图：拖一条待办到另一天 = 改 due
      let dragId = '';
      root.querySelectorAll('[data-wt]').forEach((el) => {
        el.addEventListener('dragstart', (e) => {
          dragId = el.dataset.wt;
          el.classList.add('dragging');
          try { e.dataTransfer.setData('text/plain', dragId); e.dataTransfer.effectAllowed = 'move'; } catch { /* ignore */ }
        });
        el.addEventListener('dragend', () => { el.classList.remove('dragging'); root.querySelectorAll('.wk-col').forEach((c) => c.classList.remove('over')); });
      });
      root.querySelectorAll('.wk-col').forEach((col) => {
        col.addEventListener('dragover', (e) => { e.preventDefault(); col.classList.add('over'); });
        col.addEventListener('dragleave', (e) => { if (!col.contains(e.relatedTarget)) col.classList.remove('over'); });
        col.addEventListener('drop', (e) => {
          e.preventDefault();
          col.classList.remove('over');
          const id = dragId || e.dataTransfer.getData('text/plain');
          const t = list('todos').find((x) => x.id === id);
          dragId = '';
          if (!t) return;
          if (t.due === col.dataset.wk) return;
          put('todos', { ...t, due: col.dataset.wk });
          SND.tick(0.03);
          toast(`已挪到 ${col.dataset.wk.slice(5).replace('-', '.')}`);
          ctx.rerender();
        });
      });
    },
  };
}

function openDay(iso, idx, ctx) {
  const d = parseISO(iso);
  const isToday = iso === todayISO();

  const build = () => {
    const b = idx.get(iso) || { journal: null, todos: [], ledger: [], habits: [], notes: [] };
    const spend = sum(b.ledger.filter((e) => e.type === 'expense'), (e) => e.amount);
    const income = sum(b.ledger.filter((e) => e.type === 'income'), (e) => e.amount);
    const habits = list('habits');
    const j = b.journal;

    const metaBits = [];
    if (j?.time) metaBits.push(fmtClock(j.time));
    if (j?.weather) metaBits.push(j.weather);
    if (j?.place) metaBits.push(j.place);
    if (j?.people) metaBits.push(`与 ${j.people}`);

    const body = `
      ${metaBits.length ? `<div class="meta-sug" style="margin:-6px 0 14px">
        ${metaBits.map((x) => `<span class="chip tag" style="pointer-events:none">${esc(x)}</span>`).join('')}
      </div>` : ''}

      ${j && (j.body || '').trim() ? `<div class="day-sec"><h4>日记 <span class="cnt">${(j.body || '').length} 字</span></h4>
        <p class="day-text">${esc((j.body || '').slice(0, 220))}${(j.body || '').length > 220 ? '…' : ''}</p>
        <button class="mini" data-open-journal>打开这天的日记</button></div>`
        : `<div class="day-sec"><h4>日记</h4>
          <button class="mini" data-open-journal>这天还是空白，去写一句</button></div>`}

      <div class="day-sec"><h4>待办 <span class="cnt" data-count="todos">${b.todos.filter((t) => t.status === 'done').length}/${b.todos.length}</span></h4>
        ${b.todos.length ? b.todos.map((t) => {
          const p = todoProgress(t);
          const dep = t.after ? list('todos').find((x) => x.id === t.after) : null;
          const waiting = !!(dep && dep.status !== 'done');
          const locked = !!(p && p.done < p.total && t.status !== 'done') || waiting;
          return `<button type="button" class="li day-todo${t.status === 'done' ? ' done' : ''}"
          data-tday="${t.id}" role="checkbox" aria-checked="${t.status === 'done' ? 'true' : 'false'}"
          ${locked ? 'disabled aria-disabled="true"' : ''}
          title="${waiting ? `等《${esc(dep.title || '那一项')}》做完` : locked ? '先把子任务做完' : `点一下${t.status === 'done' ? '取消完成' : '标记完成'}`}">
          <span class="check ${t.status === 'done' ? 'on' : ''} ${locked ? 'locked' : ''}">${icon('check', 10)}</span>
          <div class="li-main"><span class="li-title${t.status === 'done' ? ' strike' : ''}">${esc(t.title)}</span>
          ${(t.place || t.people) ? `<span class="li-sub">${[t.place, t.people ? `与 ${t.people}` : ''].filter(Boolean).map(esc).join(' · ')}</span>` : ''}</div>
          ${t.priority ? `<span class="pri p${t.priority}"></span>` : ''}
        </button>`; }).join('')
          : '<div class="hint">这天没有待办。想加一条？用下面的「加待办」。</div>'}
      </div>

      <div class="day-sec"><h4>打卡 <span class="cnt" data-count="habits">${habits.filter((h) => (h.history || {})[iso]).length}/${habits.length}</span></h4>
        ${habits.length ? `<div class="chip-row">${habits.map((h) => {
          const on = !!(h.history || {})[iso];
          return `<button class="chip habit-chip${on ? ' done' : ''}" data-hday="${h.id}">${on ? '✓ ' : ''}${esc(h.name)}</button>`;
        }).join('')}</div>` : '<div class="hint">还没有打卡项。</div>'}
        <div class="hint" style="margin-top:7px">点一下就能给这天打卡或取消，改完立即保存。</div>
      </div>

      ${b.ledger.length ? `<div class="day-sec"><h4>账目 <span class="cnt">${b.ledger.length}</span></h4>
        ${b.ledger.map((e) => `<div class="li" data-go="#/ledger" style="border:0;padding:5px 0;cursor:pointer">
          <span class="hint mono" style="width:42px;flex:0 0 auto">${esc(e.time ? fmtClock(e.time) : '—')}</span>
          <div class="li-main"><span class="li-title">${esc(e.category || '其他')}${e.note ? ` <span class="dim">· ${esc(e.note)}</span>` : ''}</span>
          ${(e.pay || e.place || e.people) ? `<span class="li-sub">${[e.pay, e.place, e.people ? `与 ${e.people}` : ''].filter(Boolean).map(esc).join(' · ')}</span>` : ''}</div>
          <span class="amt ${e.type === 'income' ? 'inc' : 'exp'}">${e.type === 'income' ? '+' : '−'}${num(e.amount)}</span>
        </div>`).join('')}
        <div class="day-sum">支出 ${money(spend)}${income ? ` · 收入 ${money(income)}` : ''}</div></div>` : ''}

      ${b.capsules && b.capsules.length ? `<div class="day-sec"><h4>时间胶囊 <span class="cnt">${b.capsules.length}</span></h4>
        ${b.capsules.map((n) => {
          const open = !isSealed(n) || n.unsealedAt;
          return `<button type="button" class="li day-cap" data-cap-jump="1">
            <span class="li-ic">${icon('capsule', 15)}</span>
            <div class="li-main">
              <span class="li-title">${open ? esc(n.title || '无标题') : '一封还没到期的信'}</span>
              <span class="li-sub">${open ? '已可拆封' : '封存中 · 到期才能看'}</span>
            </div>
            ${icon('chevR', 12)}
          </button>`;
        }).join('')}
      </div>` : ''}

      ${b.notes.length ? `<div class="day-sec"><h4>笔记 <span class="cnt">${b.notes.length}</span></h4>
        ${b.notes.map((n) => `<div class="li" data-note="${n.id}" style="border:0;padding:5px 0;cursor:pointer">
          <div class="li-main"><span class="li-title">${esc(n.title || '无标题')}</span>
          ${(n.place || n.people) ? `<span class="li-sub">${[n.place, n.people ? `与 ${n.people}` : ''].filter(Boolean).map(esc).join(' · ')}</span>` : ''}</div>
          ${icon('chevR', 12)}
        </div>`).join('')}</div>` : ''}

      <div class="day-quick">
        <button class="btn ghost sm" data-quick="journal">${icon('journal', 14)} 写日记</button>
        <button class="btn ghost sm" data-quick="todo">${icon('todos', 14)} 加待办</button>
        <button class="btn ghost sm" data-quick="ledger">${icon('ledger', 14)} 记一笔</button>
        <button class="btn ghost sm" data-quick="capsule">${icon('capsule', 14)} 封胶囊</button>
      </div>`;
    return body;
  };

  const subFor = () => {
    const base = `${WEEK_CN[d.getDay()] === '日' ? '周日' : `周${WEEK_CN[d.getDay()]}`}${isToday ? ' · 今天' : ''}`;
    const b = idx.get(iso);
    if (!b) return `${base} · 还空着`;
    const spend = sum(b.ledger.filter((e) => e.type === 'expense'), (e) => e.amount);
    const n = (b.journal ? 1 : 0) + b.todos.length + b.ledger.length + b.notes.length + b.habits.length;
    return `${base} · ${n} 条${spend ? ` · ¥${num(spend)}` : ''}`;
  };

  openSheet({
    title: fmtDateCN(iso),
    sub: subFor(),
    narrow: true,
    body: build(),
    footer: `<button class="btn ghost sm" id="dayClose">关闭</button>
             <span class="hint" style="margin-left:auto">${isRest(iso) ? '休息日' : ''}</span>`,
    onMount(sheet) {
      const bodyEl = sheet.querySelector('.sheet-body');
      const mount = () => {
        bodyEl.querySelectorAll('[data-note]').forEach((el) => {
          el.onclick = () => { closeSheet(true); ctx.openNote?.(el.dataset.note); };
        });
        bodyEl.querySelectorAll('[data-go]').forEach((el) => {
          el.onclick = (ev) => { if (ev.target.closest('[data-tday]')) return; closeSheet(true); ctx.go(el.dataset.go); };
        });
        bodyEl.querySelectorAll('[data-cap-jump]').forEach((el) => {
          el.onclick = () => { closeSheet(true); ctx.go('#/capsules'); };
        });
        bodyEl.querySelectorAll('[data-open-journal]').forEach((el) => {
          el.onclick = () => { closeSheet(true); ctx.goJournal?.(iso); };
        });
        bodyEl.querySelectorAll('[data-quick]').forEach((el) => {
          el.onclick = () => {
            const k = el.dataset.quick;
            closeSheet(true);
            if (k === 'journal') ctx.goJournal?.(iso);
            else if (k === 'todo') { ctx.go('#/todos'); setTimeout(() => document.querySelector('#tInput')?.focus(), 120); }
            else if (k === 'ledger') ctx.go('#/ledger');
            else if (k === 'capsule') ctx.go('#/capsules');
          };
        });
        const syncSub = () => {
          const hint = sheet.querySelector('.sheet-head .hint');
          if (hint) hint.textContent = subFor();
        };

        bodyEl.querySelectorAll('[data-tday]').forEach((c) => {
          c.onclick = async (ev) => {
            ev.stopPropagation();
            const t0 = list('todos').find((x) => x.id === c.dataset.tday);
            if (!t0) return;
            let ok = false;
            await finishTodo(t0, { onDone: () => { ok = true; } });
            if (!ok) return;
            SND.tick();
            idx = dayIndex();                       // 数据变了，索引重算
            const t = list('todos').find((x) => x.id === c.dataset.tday);
            const done = !!t && t.status === 'done';
            // 就地改这一行，别重建整个抽屉：那样滚动位置会跳回顶部
            c.classList.toggle('done', done);
            c.setAttribute('aria-checked', String(done));
            c.querySelector('.check')?.classList.toggle('on', done);
            c.querySelector('.li-title')?.classList.toggle('strike', done);
            const b2 = idx.get(iso);
            const cnt = bodyEl.querySelector('[data-count="todos"]');
            if (cnt && b2) cnt.textContent = `${b2.todos.filter((x) => x.status === 'done').length}/${b2.todos.length}`;
            syncSub();
          };
        });

        bodyEl.querySelectorAll('[data-hday]').forEach((c) => {
          c.onclick = () => {
            toggleHabitToday(c.dataset.hday, iso);
            SND.tick();
            idx = dayIndex();
            const h = list('habits').find((x) => x.id === c.dataset.hday);
            const on = !!(h && (h.history || {})[iso]);
            c.classList.toggle('done', on);
            c.textContent = `${on ? '✓ ' : ''}${h ? h.name : ''}`;
            const b2 = idx.get(iso);
            const cnt = bodyEl.querySelector('[data-count="habits"]');
            if (cnt && b2) cnt.textContent = `${b2.habits.length}/${list('habits').length}`;
            syncSub();
          };
        });
      };
      mount();
      sheet.querySelector('#dayClose').onclick = () => closeSheet();
    },
    onClose() { ctx.rerender?.(); },
  });
}

/* ============================== 统计 ============================== */
let statYear = null;

export function renderStats(ctx) {
  const today = todayISO();
  const thisYear = Number(today.slice(0, 4));
  if (!statYear) statYear = thisYear;

  const idx = dayIndex();
  const notes = visibleNotes();   // 封存中的胶囊不进统计，连数量都不该露出
  const journals = list('journal');
  const todos = list('todos');
  const ledger = list('ledger');
  const habits = list('habits');

  // year heatmap: 53 weeks × 7
  const start = `${statYear}-01-01`;
  const end = `${statYear}-12-31`;
  const startDow = parseISO(start).getDay();
  const days = Math.round((parseISO(end) - parseISO(start)) / 86400000) + 1;
  const heat = [];
  for (let i = 0; i < startDow; i++) heat.push(null);
  let total = 0;
  let activeDays = 0;
  for (let i = 0; i < days; i++) {
    const iso = addDays(start, i);
    const w = weight(idx.get(iso));
    if (w) { activeDays++; total += w; }
    heat.push({ iso, w });
  }
  while (heat.length % 7) heat.push(null);

  const maxW = Math.max(1, ...heat.filter(Boolean).map((x) => x.w));
  const cellsHtml = heat.map((x) => {
    if (!x) return '<i class="hm-cell out"></i>';
    const lvl = x.w === 0 ? 0 : x.w <= 1 ? 1 : x.w <= 3 ? 2 : x.w <= 6 ? 3 : 4;
    return `<i class="hm-cell l${lvl}" title="${x.iso} · ${x.w || 0} 条"></i>`;
  }).join('');

  // streaks
  const activeSet = new Set([...idx.keys()].filter((k) => weight(idx.get(k)) > 0));
  let streak = 0;
  let d = today;
  if (!activeSet.has(d)) d = addDays(d, -1);
  while (activeSet.has(d)) { streak++; d = addDays(d, -1); }
  let longest = 0;
  let run = 0;
  let prev = null;
  for (const k of [...activeSet].sort()) {
    run = prev && addDays(prev, 1) === k ? run + 1 : 1;
    longest = Math.max(longest, run);
    prev = k;
  }

  // monthly record counts
  const months = Array.from({ length: 12 }, (_, i) => `${statYear}-${pad(i + 1)}`);
  const perMonth = months.map((m) => [...idx.entries()].filter(([k]) => k.startsWith(m)).reduce((n, [, b]) => n + weight(b), 0));
  const maxM = Math.max(1, ...perMonth);

  // ledger for the year
  const yearLedger = ledger.filter((e) => (e.date || '').startsWith(String(statYear)));
  const inc = sum(yearLedger.filter((e) => e.type === 'income'), (e) => e.amount);
  const exp = sum(yearLedger.filter((e) => e.type === 'expense'), (e) => e.amount);

  // tags
  const tagMap = new Map();
  notes.forEach((n) => (n.tags || []).forEach((t) => tagMap.set(t, (tagMap.get(t) || 0) + 1)));
  const tags = [...tagMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
  const maxTag = tags.length ? tags[0][1] : 1;

  /* ---------- 这一年里更细的几层 ---------- */
  const inYear = (r) => new Date(whenMs(r) || 0).getFullYear() === statYear;
  const yJournals = journals.filter(inYear);
  const yNotes = notes.filter(inYear);
  const yTodos = todos.filter(inYear);
  const yLedger = ledger.filter(inYear);
  const yHabits = habits;

  // 心情分布
  const moodCount = [1, 2, 3, 4, 5].map((n) => yJournals.filter((j) => j.mood === n).length);
  const moodMax = Math.max(1, ...moodCount);
  const moodTotal = moodCount.reduce((a, b) => a + b, 0);

  // 记录时段：只统计"有明确时刻"的记录。
  // 只有日期的账目会被 new Date() 补成 00:00，直接统计会伪造出一根 0 点的假高峰。
  const hours = Array.from({ length: 24 }, () => 0);
  let timedCount = 0;
  const hourOf = (r) => {
    if (r.at) {
      const d = new Date(r.at);
      if (!Number.isNaN(d.getTime())) return d.getHours();
    }
    if (r.time) {
      const h = Number(String(r.time).slice(0, 2));
      if (Number.isFinite(h) && h >= 0 && h < 24) return h;
    }
    return null;
  };
  for (const r of [...yJournals, ...yNotes, ...yTodos, ...yLedger]) {
    const h = hourOf(r);
    if (h == null) continue;
    hours[h]++;
    timedCount++;
  }
  const hourMax = Math.max(1, ...hours);
  const peak = hours.indexOf(hourMax);

  // 地点 / 和谁
  const tally = (field) => {
    const m = new Map();
    for (const r of [...yJournals, ...yNotes, ...yTodos, ...yLedger]) {
      const v = String(r[field] || '').trim();
      if (v) m.set(v, (m.get(v) || 0) + 1);
    }
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
  };
  const places = tally('place');
  const people = tally('people');

  // 文字量
  const chars = yJournals.reduce((n, j) => n + (j.body || '').length, 0);
  const longestEntry = yJournals.reduce((best, j) => ((j.body || '').length > (best.body || '').length ? j : best), { body: '' });

  /* 预计 vs 实际：只有两边都记了才算，免得一堆 0 把平均拉平 */
  const estCmp = yTodos.filter((t) => t.status === 'done' && Number(t.est) > 0 && Number(t.actual) > 0);
  const sumEst = estCmp.reduce((n, t) => n + Number(t.est), 0);
  const sumAct = estCmp.reduce((n, t) => n + Number(t.actual), 0);
  const accurate = estCmp.filter((t) => Math.abs(Number(t.actual) - Number(t.est)) <= Number(t.est) * 0.25).length;
  const worstEst = [...estCmp].sort((a, b) => (Number(b.actual) / Number(b.est)) - (Number(a.actual) / Number(a.est))).slice(0, 3);
  const hm = (mins) => {
    const n = Math.max(0, Math.round(Number(mins) || 0));
    if (n < 60) return `${n} 分`;
    const h = Math.floor(n / 60);
    const r = n % 60;
    return r ? `${h} 小时 ${r} 分` : `${h} 小时`;
  };

  // 待办 / 收藏 / 胶囊
  const doneTodos = yTodos.filter((t) => t.status === 'done').length;
  const todoRate = yTodos.length ? Math.round((doneTodos / yTodos.length) * 100) : 0;
  const shelf = list('shelf');
  const shelfDone = shelf.filter((x) => x.status === 'done').length;
  const caps = capsuleList();
  const yCheckins = list('checkins').filter((c) => (c.date || '').startsWith(String(statYear))).length;

  const html = `
    ${insightHead('Stats · 回头看看', '统计',
      `<button class="btn ghost sm" id="wkOpen" style="margin-right:6px">这周 ${icon('chevR', 13)}</button>
       <div style="display:flex;align-items:center;gap:4px">
        <button class="btn quiet icon" id="yrPrev">${icon('chevL', 15)}</button>
        <span class="mono" style="font-size:12.5px">${statYear}</span>
        <button class="btn quiet icon" id="yrNext">${icon('chevR', 15)}</button>
        <button class="btn ghost sm" id="yrOpen" style="margin-left:8px">这一年 ${icon('chevR', 13)}</button>
      </div>`)}

    <div class="stats">
      <div class="stat"><b>${total}</b><span>${statYear} 年记录</span></div>
      <div class="stat"><b>${activeDays}<small>天</small></b><span>有记录的天数</span></div>
      <div class="stat"><b>${streak}<small>天</small></b><span>当前连续</span></div>
      <div class="stat"><b>${longest}<small>天</small></b><span>最长连续</span></div>
    </div>

    <section class="card" style="margin-bottom:18px">
      <div class="card-head"><h3>这一年</h3><span class="more mono">${money(inc)} 收 · ${money(exp)} 支</span></div>
      <div class="heat">${cellsHtml}</div>
      <div class="hm-legend"><span>少</span><i class="hm-cell l0"></i><i class="hm-cell l1"></i><i class="hm-cell l2"></i><i class="hm-cell l3"></i><i class="hm-cell l4"></i><span>多</span></div>
    </section>

    <div class="grid cols-2">
      <section class="card">
        <div class="card-head"><h3>每月记录</h3><span class="more">${perMonth.reduce((a, b) => a + b, 0)}</span></div>
        <div class="bars">
          ${perMonth.map((v, i) => `<div class="bar"><i style="height:${Math.max(3, (v / maxM) * 100)}%"></i><span>${i + 1}</span></div>`).join('')}
        </div>
      </section>

      <section class="card">
        <div class="card-head"><h3>常用标签</h3><span class="more">${tags.length}</span></div>
        ${tags.length ? tags.map(([t, n]) => `
          <div class="cat-bar">
            <span class="cb-name">#${esc(t)}</span>
            <span class="cb-track"><span class="cb-fill" style="width:${Math.max(5, (n / Math.max(maxTag, 4)) * 100)}%"></span></span>
            <span class="cb-val">${n}</span>
          </div>`).join('') : '<div class="empty" style="padding:20px"><div class="q">还没有标签。</div></div>'}
      </section>
    </div>

    <div class="grid cols-2" style="margin-top:18px">
      <section class="card">
        <div class="card-head"><h3>心情分布</h3><span class="more">${moodTotal} 天有心情</span></div>
        ${moodTotal ? `<div class="mood-bars">
          ${moodCount.map((n, i) => `<div class="mb">
            <i style="height:${Math.max(2, (n / moodMax) * 100)}%"></i>
            <b>${'一二三四五'[i]}</b><span>${n}</span></div>`).join('')}
        </div>` : '<div class="empty" style="padding:24px 0"><div class="q">还没有标记过心情。</div></div>'}
      </section>

      <section class="card">
        <div class="card-head"><h3>记录时段</h3><span class="more">${timedCount ? `最常在 ${peak} 点 · ${timedCount} 条` : '还没有带时间的记录'}</span></div>
        ${timedCount ? `<div class="hour-bars">
          ${hours.map((n, i) => `<i class="${n === hourMax && n ? 'hot' : ''}" style="height:${Math.max(2, (n / hourMax) * 100)}%" title="${i} 点 · ${n} 条"></i>`).join('')}
        </div>
        <div class="hour-axis"><span>0</span><span>6</span><span>12</span><span>18</span><span>23</span></div>`
          : '<div class="empty" style="padding:26px 0"><div class="q">给记录填上时间，就能看到自己一天里什么时候最常动笔。</div></div>'}
      </section>
    </div>

    <div class="grid cols-2" style="margin-top:18px">
      <section class="card">
        <div class="card-head"><h3>常去的地方</h3><span class="more">${places.length}</span></div>
        ${places.length ? places.map(([v, n]) => `<div class="kv-row"><span class="kv-n">${esc(v)}</span><span class="kv-v">${n}</span></div>`).join('')
          : '<div class="empty" style="padding:22px 0"><div class="q">还没有记过地点。</div></div>'}
      </section>
      <section class="card">
        <div class="card-head"><h3>经常一起的人</h3><span class="more">${people.length}</span></div>
        ${people.length ? people.map(([v, n]) => `<div class="kv-row"><span class="kv-n">${esc(v)}</span><span class="kv-v">${n}</span></div>`).join('')
          : '<div class="empty" style="padding:22px 0"><div class="q">还没有记过和谁。</div></div>'}
      </section>
    </div>

    <section class="card" style="margin-top:18px">
      <div class="card-head"><h3>预估 vs 实际</h3>
        <span class="more">${estCmp.length ? `${estCmp.length} 件都记了时间` : '还没有同时记下预计和实际'}</span></div>
      ${estCmp.length ? `
        <div class="ec-sum">
          <span>预计 <b class="mono">${hm(sumEst)}</b></span>
          <span>实际 <b class="mono">${hm(sumAct)}</b></span>
          <span class="${sumAct > sumEst ? 'accent' : ''}">${sumAct > sumEst ? '多花' : '省下'} <b class="mono">${hm(Math.abs(sumAct - sumEst))}</b></span>
          <span>估得准 <b>${accurate}</b>/${estCmp.length}（±25%）</span>
        </div>
        <div class="ec-bars">
          <div class="ec-row"><span>预计</span><i class="ec-track"><b style="width:${Math.max(4, (sumEst / Math.max(sumEst, sumAct)) * 100)}%"></b></i></div>
          <div class="ec-row act"><span>实际</span><i class="ec-track"><b style="width:${Math.max(4, (sumAct / Math.max(sumEst, sumAct)) * 100)}%"></b></i></div>
        </div>
        ${worstEst.length ? `<div class="ec-worst">
          <span class="hint">最容易估错的</span>
          ${worstEst.map((t) => `<div class="ec-item"><span>${esc(t.title || '未命名')}</span>
            <i>${hm(t.est)} → ${hm(t.actual)}</i></div>`).join('')}
        </div>` : ''}`
        : '<p class="hint" style="margin:8px 2px 0">给待办填一个「预计用时」，完成时记下实际用了多久，这里就会出现偏差。</p>'}
    </section>

    <section class="card" style="margin-top:18px">
      <div class="card-head"><h3>这一年里</h3><span class="more">${statYear}</span></div>
      <div class="stat-grid">
        <div><b>${chars.toLocaleString('zh-CN')}</b><span>日记字数</span></div>
        <div><b>${doneTodos}<small>/${yTodos.length}</small></b><span>待办完成 · ${todoRate}%</span></div>
        <div><b>${yHabits.reduce((n, h) => n + Object.keys(h.history || {}).filter((d) => d.startsWith(String(statYear))).length, 0)}</b><span>打卡次数</span></div>
        <div><b>${money(exp)}</b><span>这一年支出</span></div>
        <div><b>${shelfDone}<small>/${shelf.length}</small></b><span>收藏完成</span></div>
        <div><b>${caps.filter((c) => c.sealedUntil && new Date(c.sealedUntil).getFullYear() === statYear).length}</b><span>时间胶囊</span></div>
        <div><b>${yCheckins}</b><span>主动打卡</span></div>
      </div>
      ${longestEntry.body ? `<p class="hint" style="margin:12px 2px 0">最长的一篇：${esc(longestEntry.title || '无标题')} · ${(longestEntry.body || '').length} 字</p>` : ''}
    </section>

    <section class="card" style="margin-top:18px">
      <div class="card-head"><h3>累计</h3></div>
      <div class="stat-grid">
        <div><b>${notes.length}</b><span>笔记</span></div>
        <div><b>${journals.length}</b><span>日记</span></div>
        <div><b>${todos.filter((t) => t.status === 'done').length}</b><span>待办完成</span></div>
        <div><b>${habits.length}</b><span>打卡项</span></div>
        <div><b>${ledger.length}</b><span>账目</span></div>
        <div><b>${shelf.length}</b><span>收藏</span></div>
      </div>
    </section>`;

  return {
    html,
    bind(root) {
      root.querySelector('#yrPrev').onclick = () => { statYear -= 1; ctx.rerender(); };
      root.querySelector('#yrNext').onclick = () => { statYear += 1; ctx.rerender(); };
      root.querySelector('#yrOpen').onclick = () => ctx.go('#/year/' + statYear);
      root.querySelector('#wkOpen')?.addEventListener('click', () => ctx.go('#/week'));
    },
  };
}


/* ============================== 装订成册 ============================== */
let bookCursor = null;

export function renderBooklet(ctx) {
  const today = todayISO();
  if (!bookCursor) {
    const d = parseISO(today);
    bookCursor = { y: d.getFullYear(), m: d.getMonth() };
  }
  const ym = `${bookCursor.y}-${pad(bookCursor.m + 1)}`;
  const entries = list('journal')
    .filter((j) => (j.body || '').trim() && j.date.startsWith(ym))
    .sort((a, b) => (a.date < b.date ? -1 : 1));

  const shift = (n) => {
    const d = new Date(bookCursor.y, bookCursor.m + n, 1);
    bookCursor = { y: d.getFullYear(), m: d.getMonth() };
    SND.pageTurn();
    ctx.rerender();
  };

  const body = entries.map((j) => {
    const d = parseISO(j.date);
    const paras = String(j.body).split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('');
    const mood = j.mood ? `<span class="bk-mood">心情 ${'一二三四五'[j.mood - 1] || ''}</span>` : '';
    return `<section class="bk-day">
      <div class="bk-date"><b>${d.getMonth() + 1} 月 ${d.getDate()} 日</b><span>周${WEEK_CN[d.getDay()]}${mood ? ' · ' : ''}${mood}</span></div>
      <div class="bk-body">${paras}</div>
    </section>`;
  }).join('');

  const html = `
    ${insightHead('Booklet · 装订成册', '装订',
      `<div style="display:flex;align-items:center;gap:4px">
        <button class="btn quiet icon" id="bkPrev">${icon('chevL', 15)}</button>
        <span class="mono" style="font-size:12.5px;min-width:78px;text-align:center">${bookCursor.y} 年 ${bookCursor.m + 1} 月</span>
        <button class="btn quiet icon" id="bkNext">${icon('chevR', 15)}</button>
        <button class="btn sm" id="bkPrint" style="margin-left:8px">打印 / 存为 PDF</button>
      </div>`)}

    <article class="booklet">
      <header class="bk-cover">
        <div class="bk-brand">INKS<span class="bi">ı<span class="idot"></span></span>ME</div>
        <h2>${bookCursor.y} 年 ${bookCursor.m + 1} 月</h2>
        <p>${entries.length} 篇日记${entries.length ? ' · ' + entries[0].date + ' 起' : ''}</p>
      </header>
      ${entries.length ? body : '<div class="empty" style="padding:40px 0"><div class="q">这个月还没有日记。</div></div>'}
    </article>`;

  return {
    html,
    bind(root) {
      root.querySelector('#bkPrev').onclick = () => shift(-1);
      root.querySelector('#bkNext').onclick = () => shift(1);
      root.querySelector('#bkPrint').onclick = () => window.print();
    },
  };
}

/* ============================== 年度回顾 ============================== */
const YR_MONTHS = ['一月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '冬月', '腊月'];

function askYearPass() {
  return new Promise((resolve) => {
    let settled = false;
    const done = (v) => { if (settled) return; settled = true; closeSheet(true); resolve(v); };
    openSheet({
      title: '加密分享这一年',
      sub: '对方需要这个口令才能打开',
      narrow: true,
      body: `<label class="field" style="margin:0"><span class="lab">口令</span>
          <input class="input" id="ypPw" type="password" placeholder="至少 4 位" data-autofocus></label>
        <p class="hint" style="margin-top:12px">导出的文件里只有密文。口令请通过另一个渠道发给对方。</p>`,
      footer: `<button class="btn ghost sm" id="ypCancel">取消</button>
        <button class="btn sm" id="ypGo" style="margin-left:auto">生成文件</button>`,
      onMount(sheet) {
        const go = () => {
          const v = sheet.querySelector('#ypPw').value;
          if (v.length < 4) return toast('口令至少 4 位', 'err');
          done(v);
        };
        sheet.querySelector('#ypGo').onclick = go;
        sheet.querySelector('#ypPw').addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
        sheet.querySelector('#ypCancel').onclick = () => done(null);
      },
      onClose() { if (!settled) { settled = true; resolve(null); } },
    });
  });
}

/* ============================== 这周 ============================== */

/** 那一周从周一开始。 */
function weekStartOf(iso) {
  const dow = parseISO(iso).getDay();
  return addDays(iso, dow === 0 ? -6 : 1 - dow);
}

/** ISO 周号，用来在标题右侧标一句「第 N 周」。 */
function isoWeekNo(iso) {
  const d = parseISO(iso);
  const t = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const day = (t.getDay() + 6) % 7;          // 周一 = 0
  t.setDate(t.getDate() - day + 3);          // 那一周的周四
  const firstThu = new Date(t.getFullYear(), 0, 4);
  const fday = (firstThu.getDay() + 6) % 7;
  firstThu.setDate(firstThu.getDate() - fday + 3);
  return 1 + Math.round((t - firstThu) / (7 * 86400000));
}

function weekTextOf(rows, label, active, doneAll, spendAll, chars) {
  const out = [`${label} · 这周`, '',
    `记录 ${active} 天 · 待办完成 ${doneAll.length} 件 · 支出 ${money(spendAll)} · 日记 ${chars} 字`, ''];
  for (const r of rows) {
    const bits = [];
    if (r.done.length) bits.push(`完成 ${r.done.length} 件：${r.done.slice(0, 4).map((t) => t.title || '未命名').join('、')}`);
    if (r.spend) bits.push(`支出 ${money(r.spend)}`);
    if (r.habits) bits.push(`打卡 ${r.habits} 次`);
    if (r.notes) bits.push(`笔记 ${r.notes} 条`);
    if (!r.quote && !bits.length) continue;
    out.push(`## 周${WEEK_CN[r.dow]} ${r.iso.slice(5).replace('-', '/')}`);
    out.push('');
    if (r.quote) out.push(`> ${r.quote}${(r.journal && r.journal.body || '').length > 92 ? '…' : ''}`, '');
    if (bits.length) out.push(bits.join(' · '), '');
  }
  out.push('来自 INKSiME');
  return out.join('\n');
}

export function renderWeek(ctx) {
  const base = /^\d{4}-\d{2}-\d{2}$/.test(String(ctx.week || '')) ? ctx.week : todayISO();
  const start = weekStartOf(base);
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const end = days[6];
  const idx = dayIndex();

  const rows = days.map((iso) => {
    const b = idx.get(iso) || { journal: null, todos: [], ledger: [], habits: [], notes: [] };
    const body = (b.journal && b.journal.body) || '';
    const done = b.todos.filter((t) => t.status === 'done' && t.doneAt && isoOf(new Date(t.doneAt)) === iso);
    const spend = sum(b.ledger.filter((e) => e.type === 'expense'), (e) => e.amount);
    return {
      iso,
      dow: parseISO(iso).getDay(),
      journal: b.journal,
      quote: body ? stripMd(body).replace(/\s+/g, ' ').trim().slice(0, 92) : '',
      more: body.length > 92,
      done,
      spend,
      habits: b.habits.length,
      notes: b.notes.length,
      isToday: iso === todayISO(),
      has: !!(body || done.length || spend || b.habits.length || b.notes.length),
    };
  });

  const doneAll = rows.flatMap((r) => r.done);
  const spendAll = sum(rows, (r) => r.spend);
  const chars = rows.reduce((n, r) => n + ((r.journal && r.journal.body) || '').length, 0);
  const active = rows.filter((r) => r.has).length;
  const y = start.slice(0, 4);
  const label = `${Number(start.slice(5, 7))}月${Number(start.slice(8))}日 – ${Number(end.slice(5, 7))}月${Number(end.slice(8))}日`;
  const weekNo = isoWeekNo(start);
  const thisWeek = start === weekStartOf(todayISO());

  const makeDoc = () => noteHtml({
    title: `${y} 年第 ${weekNo} 周 · 这周`,
    body: weekTextOf(rows, `${y} 年 ${label}`, active, doneAll, spendAll, chars),
    tags: ['这周'],
    updated: Date.now(),
  });

  const html = `
    ${insightHead('Week · 一周一页', '这周',
      `<button class="btn quiet icon" data-wknav="-7" title="上一周">${icon('chevL', 15)}</button>
       <button class="btn ghost sm" data-wk="today"${thisWeek ? ' hidden' : ''}>回到这周</button>
       <button class="btn quiet icon" data-wknav="7" title="下一周">${icon('chevR', 15)}</button>
       <button class="btn ghost sm" data-wk="html" style="margin-left:6px">导出</button>
       <button class="btn ghost sm" data-wk="print">打印</button>`)}

    <div class="wk-range">
      <b>${esc(label)}</b>
      <span class="hint">${y} 年第 ${weekNo} 周${thisWeek ? ' · 就是这周' : ''}</span>
    </div>

    <div class="stats">
      <div class="stat"><b>${active}<small>/7</small></b><span>有记录的天</span></div>
      <div class="stat"><b>${doneAll.length}</b><span>完成的事</span></div>
      <div class="stat"><b class="mono">${money(spendAll)}</b><span>支出</span></div>
      <div class="stat"><b>${chars}</b><span>日记字数</span></div>
    </div>

    <div class="wk-days">
      ${rows.map((r) => `
        <article class="wk-day${r.isToday ? ' today' : ''}${r.has ? '' : ' blank'}">
          <div class="wk-date"><b>周${WEEK_CN[r.dow]}</b><span>${Number(r.iso.slice(8))}</span></div>
          <div class="wk-main">
            ${r.quote ? `<p class="wk-q">${esc(r.quote)}${r.more ? '…' : ''}</p>` : '<p class="wk-q wk-none">这一天没有留下字。</p>'}
            <div class="wk-meta">
              ${r.done.length ? `<span class="wk-tag">完成 ${r.done.length}</span>` : ''}
              ${r.done.slice(0, 2).map((t) => `<span class="wk-item">${esc(String(t.title || '').slice(0, 18))}</span>`).join('')}
              ${r.spend ? `<span class="wk-tag mono">${money(r.spend)}</span>` : ''}
              ${r.habits ? `<span class="wk-tag">打卡 ${r.habits}</span>` : ''}
              ${r.notes ? `<span class="wk-tag">笔记 ${r.notes}</span>` : ''}
            </div>
          </div>
        </article>`).join('')}
    </div>

    <div class="grid cols-2" style="margin-top:18px">
      <section class="card">
        <div class="card-head"><h3>这周做完的</h3><span class="more">${doneAll.length}</span></div>
        ${doneAll.length ? `<div class="list">${doneAll.slice(0, 12).map((t) => `
          <div class="li">
            <span class="check on">${icon('check', 10)}</span>
            <div class="li-main"><span class="li-title">${esc(t.title || '未命名')}</span>
              <span class="li-sub">${t.doneAt ? `周${WEEK_CN[new Date(t.doneAt).getDay()]}` : ''}${t.actual ? ` · 用了 ${t.actual} 分钟` : ''}</span></div>
          </div>`).join('')}</div>` : '<div class="empty" style="padding:22px 0"><div class="q">这周还没勾掉什么事。</div></div>'}
      </section>
      <section class="card">
        <div class="card-head"><h3>下周已排上的</h3><span class="more" id="wkNextGo">去待办 ${icon('chevR', 13)}</span></div>
        ${(() => {
          const nextStart = addDays(start, 7);
          const nextEnd = addDays(start, 13);
          const next = list('todos')
            .filter((t) => t.status !== 'done' && t.due && t.due >= nextStart && t.due <= nextEnd)
            .sort((a, b) => (a.due < b.due ? -1 : 1));
          return next.length
            ? `<div class="list">${next.slice(0, 8).map((t) => `
              <div class="li"><div class="li-main"><span class="li-title">${esc(t.title || '未命名')}</span>
                <span class="li-sub">${Number(t.due.slice(5, 7))}/${Number(t.due.slice(8))} · 周${WEEK_CN[parseISO(t.due).getDay()]}</span></div>
                ${t.est ? `<span class="est">${t.est}m</span>` : ''}</div>`).join('')}</div>`
            : '<div class="empty" style="padding:22px 0"><div class="q">下周还是空的。</div></div>';
        })()}
      </section>
    </div>`;

  return {
    html,
    bind(root) {
      root.querySelectorAll('[data-wknav]').forEach((b) => b.onclick = () => {
        ctx.go(`#/week/${addDays(start, Number(b.dataset.wknav) || 0)}`);
      });
      root.querySelector('[data-wk="today"]')?.addEventListener('click', () => ctx.go('#/week'));
      root.querySelector('[data-wk="print"]')?.addEventListener('click', () => {
        printDoc(makeDoc());
        toast('正在准备打印');
      });
      root.querySelector('[data-wk="html"]')?.addEventListener('click', () => {
        downloadHtmlFile(makeDoc(), `${y}-W${weekNo}-这周`);
        toast('已导出这一周');
      });
      root.querySelector('#wkNextGo')?.addEventListener('click', () => ctx.go('#/todos'));
    },
  };
}

export function renderYear(ctx) {
  const year = Number(ctx.year) || Number(todayISO().slice(0, 4));
  const ystr = String(year);
  const inYear = (r) => new Date(whenMs(r) || 0).getFullYear() === year;

  const journals = list('journal').filter((j) => (j.date || '').startsWith(ystr) && (j.body || '').trim());
  const notes = visibleNotes().filter((n) => new Date(n.createdAt || n.updatedAt || 0).getFullYear() === year);
  const todos = list('todos').filter(inYear);
  const doneTodos = todos.filter((t) => t.status === 'done');
  const ledger = list('ledger').filter((e) => (e.date || '').startsWith(ystr));
  const spend = sum(ledger.filter((e) => e.type === 'expense'), (e) => e.amount);
  const income = sum(ledger.filter((e) => e.type === 'income'), (e) => e.amount);
  const chars = journals.reduce((n, j) => n + (j.body || '').length, 0);
  const books = list('shelf').filter((s) => s.status === 'done' && String(s.finishedAt || '').slice(0, 4) === ystr);
  const yCheckins = list('checkins').filter((c) => (c.date || '').startsWith(ystr)).length;

  const active = new Set();
  journals.forEach((j) => active.add(j.date));
  doneTodos.forEach((t) => { if (t.doneAt) active.add(isoOf(new Date(t.doneAt))); });
  ledger.forEach((e) => { if (e.date) active.add(e.date); });
  notes.forEach((n) => { if (n.at) active.add(n.at.slice(0, 10)); else active.add(isoOf(new Date(n.updatedAt || n.createdAt || 0))); });
  list('habits').forEach((h) => Object.keys(h.history || {}).filter((d) => d.startsWith(ystr)).forEach((d) => active.add(d)));
  const activeDays = [...active].filter((d) => d.startsWith(ystr)).sort();
  let longest = 0;
  let run = 0;
  let prev = null;
  for (const d of activeDays) {
    run = prev && addDays(prev, 1) === d ? run + 1 : 1;
    if (run > longest) longest = run;
    prev = d;
  }

  const months = Array.from({ length: 12 }, (_, i) => {
    const mm = `${ystr}-${pad(i + 1)}`;
    const js = journals.filter((j) => j.date.startsWith(mm));
    const longestEntry = js.reduce((best, j) => ((j.body || '').length > (best.body || '').length ? j : best), { body: '' });
    const led = ledger.filter((e) => (e.date || '').startsWith(mm));
    const done = doneTodos.filter((t) => t.doneAt && isoOf(new Date(t.doneAt)).startsWith(mm));
    return {
      i: i + 1,
      js: js.length,
      done: done.length,
      spend: sum(led.filter((e) => e.type === 'expense'), (e) => e.amount),
      quote: longestEntry.body ? stripMd(longestEntry.body).replace(/\s+/g, ' ').trim().slice(0, 88) : '',
      title: longestEntry.title || '',
    };
  });

  const tagMap = new Map();
  notes.forEach((n) => (n.tags || []).forEach((t) => tagMap.set(t, (tagMap.get(t) || 0) + 1)));
  const tags = [...tagMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);

  /* 当年的热力图：和统计页同一套 weight，只是放在年度页上 */
  const yIdx = dayIndex();
  const heatStart = `${year}-01-01`;
  const heatDays = Math.round((parseISO(`${year}-12-31`) - parseISO(heatStart)) / 86400000) + 1;
  const heatCells = [];
  for (let i = 0; i < parseISO(heatStart).getDay(); i++) heatCells.push('<i class="hm-cell out"></i>');
  for (let i = 0; i < heatDays; i++) {
    const iso = addDays(heatStart, i);
    const w = weight(yIdx.get(iso));
    const lvl = w === 0 ? 0 : w <= 1 ? 1 : w <= 3 ? 2 : w <= 6 ? 3 : 4;
    heatCells.push(`<i class="hm-cell l${lvl}" title="${iso} · ${w || 0} 条"></i>`);
  }
  while (heatCells.length % 7) heatCells.push('<i class="hm-cell out"></i>');

  const yearText = () => {
    const lines = [`${year} · 这一年`, '', `记录 ${activeDays.length} 天 · 日记 ${journals.length} 篇 · ${chars} 字`,
      `待办完成 ${doneTodos.length}/${todos.length} · 收支 ${money(income)} / ${money(spend)}`, ''];
    for (const m of months) {
      if (!m.js && !m.done && !m.spend) continue;
      lines.push(`${YR_MONTHS[m.i - 1]}${m.quote ? `：${m.quote}` : `：${m.js} 篇日记${m.done ? `，完成 ${m.done} 件事` : ''}`}`);
    }
    lines.push('', '来自 INKSiME');
    return lines.join('\n');
  };

  const html = `
    <div class="yr-head">
      <button class="btn ghost sm" id="yrBack">${icon('chevL', 14)} 统计</button>
      <div class="yr-actions">
        <button class="btn ghost sm" id="yrCopy">复制文字</button>
        <button class="btn sm" id="yrShare">加密分享</button>
      </div>
    </div>

    <article class="year-sheet">
      <header class="yr-hero">
        <div class="yr-kicker">THE YEAR IN INK</div>
        <h1>${year}</h1>
        <p>这一年，你在 ${activeDays.length} 天里留下过字。<br>
          共 ${journals.length} 篇日记、${notes.length} 则笔记、${doneTodos.length} 件做完的事。</p>
      </header>

      <div class="yr-stats">
        <div><b>${chars.toLocaleString('zh-CN')}</b><span>日记字数</span></div>
        <div><b>${journals.length}</b><span>篇日记</span></div>
        <div><b>${doneTodos.length}<small>/${todos.length}</small></b><span>待办完成</span></div>
        <div><b>${longest}<small>天</small></b><span>最长连续</span></div>
        <div><b>${books.length}</b><span>读完的书影</span></div>
        <div><b class="mono">${money(spend)}</b><span>这一年支出</span></div>
      </div>

      <div class="yr-heat">
        <div class="heat">${heatCells.join('')}</div>
        <div class="hm-legend"><span>少</span><i class="hm-cell l0"></i><i class="hm-cell l1"></i><i class="hm-cell l2"></i><i class="hm-cell l3"></i><i class="hm-cell l4"></i><span>多</span></div>
      </div>

      <div class="yr-months">
        ${months.map((m) => `<section class="yr-m ${m.quote ? '' : 'empty'}">
          <div class="yr-mh"><b>${pad(m.i)}</b><span>${YR_MONTHS[m.i - 1]}</span>
            <i>${m.js ? `${m.js} 篇` : ''}${m.done ? ` · ${m.done} 件` : ''}${m.spend ? ` · ${money(m.spend)}` : ''}</i></div>
          <p class="yr-q">${m.quote ? `「${esc(m.quote)}${m.quote.length >= 88 ? '…' : ''}」` : '<span class="dim">这个月没有留下字。</span>'}</p>
        </section>`).join('')}
      </div>

      ${tags.length ? `<div class="yr-tags">
        <span class="yr-tag-h">这一年想得最多的是</span>
        ${tags.map(([t, n]) => `<span class="yr-tag">#${esc(t)}<i>${n}</i></span>`).join('')}
      </div>` : ''}

      <footer class="yr-foot">
        <span>INKS<span class="bi">ı<span class="idot"></span></span>ME</span>
        <i>${year} · 私人记录馆</i>
      </footer>
    </article>`;

  return {
    html,
    bind(root) {
      root.querySelector('#yrBack').onclick = () => ctx.go('#/stats');
      root.querySelector('#yrCopy').onclick = async () => {
        const text = yearText();
        try {
          await navigator.clipboard.writeText(text);
          toast('已复制这一年的文字');
        } catch {
          const ta = document.createElement('textarea');
          ta.value = text;
          document.body.appendChild(ta);
          ta.select();
          try { document.execCommand('copy'); toast('已复制'); } catch { toast('复制失败', 'err'); }
          ta.remove();
        }
      };
      root.querySelector('#yrShare').onclick = async () => {
        const pw = await askYearPass();
        if (!pw) return;
        const html2 = await buildShareHtml({ title: `${year} 年 · 这一年`, body: yearText(), passphrase: pw });
        downloadShare(html2, `INKSiME-${year}`);
        toast('已生成加密文件');
      };
    },
  };
}
