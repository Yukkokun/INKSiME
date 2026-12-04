// insights.js — 全局日历与统计：把所有模块的时间汇到一起看
import { list, visibleNotes, isSealed, isRest, completeTodo, toggleHabitToday, whenMs, capsuleList } from './store.js';
import { icon } from './icons.js';
import { esc, todayISO, isoOf, parseISO, addDays, WEEK_CN, fmtDateCN, fmtClock, money, num, sum, pad } from './utils.js';
import { openSheet, closeSheet } from './ui.js';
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

export function renderCalendar(ctx) {
  const today = todayISO();
  if (!calCursor) {
    const d = parseISO(today);
    calCursor = { y: d.getFullYear(), m: d.getMonth() };
  }
  const idx = dayIndex();
  const cells = monthCells(calCursor.y, calCursor.m);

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
        <button class="btn quiet icon" id="calPrev" aria-label="上个月">${icon('chevL', 15)}</button>
        <span class="m">${calCursor.y} 年 ${calCursor.m + 1} 月</span>
        <button class="btn ghost sm" id="calToday" style="margin-left:8px">回到今天</button>
        <button class="btn quiet icon" id="calNext" style="margin-left:auto" aria-label="下个月">${icon('chevR', 15)}</button>
      </div>
      <div class="cb-head">${WEEK_CN.map((w) => `<span>${w}</span>`).join('')}</div>
      <div class="calbig">${cells.map(cell).join('')}</div>
      <div class="cb-legend">
        <span><i class="d-j"></i>日记</span>
        <span><i class="d-t"></i>待办</span>
        <span><i class="d-l"></i>账目</span>
        <span><i class="d-h"></i>打卡</span>
        <span><i class="d-n"></i>笔记</span>
        <span><i class="d-c"></i>胶囊</span>
        <span><i class="d-rest"></i>休息日</span>
      </div>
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
        calCursor = calCursor.m === 0 ? { y: calCursor.y - 1, m: 11 } : { y: calCursor.y, m: calCursor.m - 1 };
        SND.pageTurn();
        ctx.rerender();
      };
      root.querySelector('#calNext').onclick = () => {
        calCursor = calCursor.m === 11 ? { y: calCursor.y + 1, m: 0 } : { y: calCursor.y, m: calCursor.m + 1 };
        SND.pageTurn();
        ctx.rerender();
      };
      root.querySelector('#calToday').onclick = () => {
        const d = parseISO(todayISO());
        calCursor = { y: d.getFullYear(), m: d.getMonth() };
        ctx.rerender();
      };
      root.querySelectorAll('[data-day]').forEach((b) => b.onclick = () => openDay(b.dataset.day, idx, ctx));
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
        ${b.todos.length ? b.todos.map((t) => `<button type="button" class="li day-todo${t.status === 'done' ? ' done' : ''}"
          data-tday="${t.id}" role="checkbox" aria-checked="${t.status === 'done' ? 'true' : 'false'}"
          title="点一下${t.status === 'done' ? '取消完成' : '标记完成'}">
          <span class="check ${t.status === 'done' ? 'on' : ''}">${icon('check', 10)}</span>
          <div class="li-main"><span class="li-title${t.status === 'done' ? ' strike' : ''}">${esc(t.title)}</span>
          ${(t.place || t.people) ? `<span class="li-sub">${[t.place, t.people ? `与 ${t.people}` : ''].filter(Boolean).map(esc).join(' · ')}</span>` : ''}</div>
          ${t.priority ? `<span class="pri p${t.priority}"></span>` : ''}
        </button>`).join('')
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
          c.onclick = (ev) => {
            ev.stopPropagation();
            completeTodo(c.dataset.tday);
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

  // 待办 / 收藏 / 胶囊
  const doneTodos = yTodos.filter((t) => t.status === 'done').length;
  const todoRate = yTodos.length ? Math.round((doneTodos / yTodos.length) * 100) : 0;
  const shelf = list('shelf');
  const shelfDone = shelf.filter((x) => x.status === 'done').length;
  const caps = capsuleList();

  const html = `
    ${insightHead('Stats · 回头看看', '统计',
      `<div style="display:flex;align-items:center;gap:4px">
        <button class="btn quiet icon" id="yrPrev">${icon('chevL', 15)}</button>
        <span class="mono" style="font-size:12.5px">${statYear}</span>
        <button class="btn quiet icon" id="yrNext">${icon('chevR', 15)}</button>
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
      <div class="card-head"><h3>这一年里</h3><span class="more">${statYear}</span></div>
      <div class="stat-grid">
        <div><b>${chars.toLocaleString('zh-CN')}</b><span>日记字数</span></div>
        <div><b>${doneTodos}<small>/${yTodos.length}</small></b><span>待办完成 · ${todoRate}%</span></div>
        <div><b>${yHabits.reduce((n, h) => n + Object.keys(h.history || {}).filter((d) => d.startsWith(String(statYear))).length, 0)}</b><span>打卡次数</span></div>
        <div><b>${money(exp)}</b><span>这一年支出</span></div>
        <div><b>${shelfDone}<small>/${shelf.length}</small></b><span>收藏完成</span></div>
        <div><b>${caps.filter((c) => c.sealedUntil && new Date(c.sealedUntil).getFullYear() === statYear).length}</b><span>时间胶囊</span></div>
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
