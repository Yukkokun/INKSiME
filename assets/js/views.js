// views.js — every screen in INKSiME.
import {
  S, list, find, put, remove, makeRecord, byRev, touch,
  journalFor, upsertJournal, toggleHabitToday, habitStreak, habitLongest, habitMonthCount, todayHabitRate,
  saveSettings, exportPayload, importPayload, exportAll, importAll, exportBundle, importBundle,
  sync, changePassword, deleteRemote, boardList,
  visibleNotes, sealedNotes, isSealed, isRest, toggleRest, setAvatar,
  capsuleList, readyCapsules, whenMs, habitWeekCount, skipOf, setHabitSkip,
  todoProgress, toggleSubtask, habitMode, habitTarget, habitCountOn, habitDoneOn, habitDueOn, habitNextDue,
  bumpHabitToday, activeAccounts, accountBalance, accountName, reconcileAccount,
  recurringList, recurringDueList, recurringNext, recordRecurring, loadBoard,
  checkinsOn, addCheckin, removeCheckin, checkinNameStats,
} from './store.js';
import { icon } from './icons.js';
import {
  esc, todayISO, isoOf, parseISO, addDays, diffDays, WEEK_CN, WEEK_FULL,
  fmtDateCN, fmtDateShort, fmtWhen, fmtClock, nowLocalValue, sealMs, countdown,
  relTime, relDay, num, money, sum, groupBy, stripMd, initial, debounce, isDataImage,
} from './utils.js';
import { md, outlineOf } from './markdown.js';
import { renderBoards, renderBoard, focusStickerOnBoard } from './board.js';
import { renderCalendar, renderStats, renderBooklet, renderYear, renderWeek } from './insights.js';
import { buildShareHtml, downloadShare } from './share.js';
import { pickImage, pickAvatar, pickCover } from './media.js';
import { lunarLabel, monthTerms } from './lunar.js';
import { fillRich, richToText, insertRichMention, insertRichImage, attachRichTyping, bindMentionClicks, flashText } from './mentions.js';
import { attachRichFormat, mountMdPane } from './mdedit.js';
import { attachImageResize } from './imgresize.js';
import { attachRichPaste } from './paste.js';
import { openFindBar, closeFindBars } from './findbar.js';
import { revOpts, setRevOpts, pushRev, saveRev, noteRevs, revDelta, clearRevs, wordsOf } from './revs.js';
import { noteHtml, downloadHtmlFile, printDoc } from './exportdoc.js';
import { setMomentInsertHandler } from './moment.js';
import { focusCard, bindFocus } from './focus.js';
import { pickBoardAt, quoteToBoard } from './bridge.js';
import { openRelationGraph } from './relgraph.js';
import { openSheet, closeSheet, toast, confirmDialog, uiSelect, mountSelects, setSelectOptions, finishTodo, contextMenu } from './ui.js';
import * as SND from './audio.js';

/* ============================== shared bits ============================== */
function head(eyebrow, title, actions = '') {
  return `<div class="page-head">
    <div class="ph-main">
      <div class="eyebrow">${esc(eyebrow)}</div>
      <h1 class="page-title">${title}</h1>
    </div>
    ${actions ? `<div class="ph-act">${actions}</div>` : ''}
  </div>`;
}

function emptyState(quote, action = '') {
  return `<div class="empty"><div class="q">${esc(quote)}</div>${action ? `<div class="e-act">${action}</div>` : ''}</div>`;
}

/** 这张纸在等谁：返回那个还没做完的待办（没有就 null）。 */
function todoWaiting(t) {
  if (!t || !t.after) return null;
  const dep = find('todos', t.after);
  if (!dep) return null;
  return dep.status === 'done' ? null : dep;
}
function wouldLoop(todoId, afterId) {
  let cur = afterId;
  const seen = new Set();
  while (cur && !seen.has(cur)) {
    if (cur === todoId) return true;
    seen.add(cur);
    const t = find('todos', cur);
    cur = t && t.after;
  }
  return false;
}

function priDot(p) {
  return `<span class="pri ${p === 2 ? 'p1' : p === 1 ? 'p2' : ''}"></span>`;
}

function fmtMins(mins) {
  const n = Math.max(0, Math.round(Number(mins) || 0));
  if (n < 60) return `${n}m`;
  const h = Math.floor(n / 60);
  const r = n % 60;
  return r ? `${h}h${r}` : `${h}h`;
}

/* ---------- 记录的可选元信息：时间 / 地点 / 和谁 ----------
   这四样以前只有笔记有，现在所有记录都能填，而且都是可选的。
   地点和"和谁"带历史建议：填过一次，下次一点就来。
   ------------------------------------------------------------ */
const PEOPLE_PRESETS = ['独自', '家人', '朋友', '同事', '伴侣'];
const WEATHERS = [
  { value: '', label: '未记' },
  { value: '晴', label: '晴' }, { value: '多云', label: '多云' }, { value: '阴', label: '阴' },
  { value: '雨', label: '雨' }, { value: '雪', label: '雪' }, { value: '雾', label: '雾' },
];

function recentOf(field, limit = 8) {
  const m = new Map();
  for (const c of ['notes', 'todos', 'journal', 'ledger', 'shelf']) {
    for (const r of list(c)) {
      const v = String(r[field] || '').trim();
      if (v) m.set(v, (m.get(v) || 0) + 1);
    }
  }
  return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([v]) => v);
}

function metaGrid(cur, opts = {}) {
  const { seal = false, timeLabel = '时间', seconds = true } = opts;
  const places = recentOf('place', 4);
  const people = recentOf('people', 6);
  return `<div class="meta-grid">
    <div class="meta-field">
      <div class="meta-lab"><span class="lab">${esc(timeLabel)}</span>
        <button type="button" class="mini" data-now="at">此刻</button></div>
      <input class="input" type="datetime-local" step="${seconds ? 1 : 60}" id="mAt"
        value="${esc(cur.at || '')}">
    </div>
    <label class="meta-field">
      <div class="meta-lab"><span class="lab">地点</span></div>
      <input class="input" id="mPlace" value="${esc(cur.place || '')}" placeholder="在哪">
      ${places.length ? `<div class="meta-sug">${places.map((v) =>
        `<button type="button" data-sug="place" data-v="${esc(v)}">${esc(v)}</button>`).join('')}</div>` : ''}
    </label>
    <label class="meta-field">
      <div class="meta-lab"><span class="lab">和谁</span></div>
      <input class="input" id="mPeople" value="${esc(cur.people || '')}" placeholder="一个人也行">
      ${people.length ? `<div class="meta-sug">${people.slice(0, 4).map((v) =>
        `<button type="button" data-sug="people" data-v="${esc(v)}">${esc(v)}</button>`).join('')}</div>`
        : `<div class="meta-sug">${PEOPLE_PRESETS.slice(0, 4).map((v) =>
          `<button type="button" data-sug="people" data-v="${esc(v)}">${esc(v)}</button>`).join('')}</div>`}
    </label>
    ${seal ? `<div class="meta-field">
      <div class="meta-lab"><span class="lab">封存至</span><span class="hint" style="font-size:9px">精确到秒</span></div>
      <input class="input" type="datetime-local" step="1" id="mSeal" value="${esc(cur.sealedUntil || '')}">
    </div>` : ''}
  </div>`;
}

/** 把 metaGrid 里的输入接好，返回一个读取器。 */
function bindMeta(root, cur, onChange) {
  const atEl = root.querySelector('#mAt');
  const placeEl = root.querySelector('#mPlace');
  const peopleEl = root.querySelector('#mPeople');
  const sealEl = root.querySelector('#mSeal');
  const nowBtn = root.querySelector('[data-now="at"]');
  if (nowBtn && atEl) nowBtn.onclick = () => { atEl.value = nowLocalValue(true); onChange?.(); };
  root.querySelectorAll('[data-sug]').forEach((b) => {
    b.onclick = () => {
      const el = b.dataset.sug === 'place' ? placeEl : peopleEl;
      if (!el) return;
      el.value = b.dataset.v;
      onChange?.();
    };
  });
  [atEl, placeEl, peopleEl, sealEl].forEach((el) => {
    if (el) el.addEventListener('change', () => onChange?.());
  });
  return () => ({
    at: atEl ? atEl.value : '',
    place: placeEl ? placeEl.value.trim() : '',
    people: peopleEl ? peopleEl.value.trim() : '',
    ...(sealEl ? { sealedUntil: sealEl.value || '' } : {}),
  });
}

/** 一行小小的元信息，用在列表里。 */
function metaLine(r, { place = true, people = true, when = '' } = {}) {
  const bits = [];
  if (when) bits.push(esc(when));
  else if (r.at) bits.push(esc(fmtWhen(r.at)));
  if (place && r.place) bits.push(esc(r.place));
  if (people && r.people) bits.push(`与 ${esc(r.people)}`);
  return bits.join(' · ');
}

const MOODS = ['', '一', '二', '三', '四', '五'];
const MOOD_TITLE = ['', '低落', '平淡', '还行', '不错', '雀跃'];

/* ============================== TODAY ============================== */
function greeting() {
  const h = new Date().getHours();
  if (h < 5) return '夜深了';
  if (h < 9) return '早上好';
  if (h < 12) return '上午好';
  if (h < 14) return '午安';
  if (h < 18) return '下午好';
  if (h < 23) return '晚上好';
  return '夜深了';
}

function countAll() {
  return ['notes', 'todos', 'journal', 'habits', 'ledger', 'shelf'].reduce((n, c) => n + list(c).length, 0);
}

function writingStreak() {
  const dates = new Set(list('journal').filter((j) => (j.body || '').trim()).map((j) => j.date));
  const kept = (d) => dates.has(d) || isRest(d);
  let n = 0;
  let d = todayISO();
  if (!kept(d)) d = addDays(d, -1);
  while (kept(d)) { n++; d = addDays(d, -1); }
  return n;
}

export function renderToday(ctx) {
  const v = S.vault;
  const name = (v.profile.displayName || v.profile.username || '').trim();
  const d = new Date();
  const todos = list('todos').filter((t) => t.status !== 'done');
  const dueToday = todos
    .filter((t) => t.due && t.due <= todayISO())
    .sort((a, b) => (b.priority || 0) - (a.priority || 0) || (a.due < b.due ? -1 : 1));
  const later = todos.filter((t) => !t.due || t.due > todayISO())
    .sort((a, b) => (b.priority || 0) - (a.priority || 0))
    .slice(0, 4);
  const taskList = [...dueToday, ...later].slice(0, 6);

  const jr = journalFor(todayISO());
  const habits = list('habits').filter((h) => habitDueOn(h) || habitDoneOn(h));
  const adhocToday = checkinsOn(todayISO());
  const rate = todayHabitRate();
  const recent = [...visibleNotes()].sort(byRev).slice(0, 3);
  const weekNew = ['notes', 'todos', 'journal', 'ledger', 'shelf']
    .flatMap((c) => list(c))
    .filter((r) => (r.createdAt || 0) >= Date.now() - 7 * 86400000).length;

  const thisMonth = todayISO().slice(0, 7);
  const monthExp = sum(list('ledger').filter((e) => e.type === 'expense' && (e.date || '').startsWith(thisMonth)), (e) => e.amount);
  const recDue = recurringDueList();

  const html = `
    ${head(`${fmtDateCN(todayISO())} · ${WEEK_FULL[d.getDay()]}`,
      `${greeting()}${name ? '，' + esc(name) : ''}`,
      `<button class="btn ghost sm" data-act="new-note">${icon('plus', 15)} 笔记</button>
       <button class="btn sm" data-act="new-journal">${icon('journal', 15)} 写日记</button>`)}

    <div class="capture split">
      <input id="capInput" placeholder="随手记一条… 回车保存" aria-label="快速记录">
      <div class="seg" id="capSeg">
        <button data-kind="note" class="on">笔记</button>
        <button data-kind="todo">待办</button>
        <button data-kind="journal">日记</button>
      </div>
      <button class="btn sm" id="capGo">记下</button>
    </div>

    ${(() => {
      const today = todayISO();
      const doneToday = list('todos').filter((t) => t.status === 'done' && t.doneAt && isoOf(new Date(t.doneAt)) === today).length;
      const dueTodayAll = list('todos').filter((t) => t.due === today || (t.status === 'done' && t.doneAt && isoOf(new Date(t.doneAt)) === today)).length;
      const chars = (jr?.body || '').length;
      const spend = sum(list('ledger').filter((e) => e.type === 'expense' && e.date === today), (e) => e.amount);
      return `<div class="today-strip">
        <span>待办 <b>${doneToday}</b>/${dueTodayAll || 0}</span>
        <span>打卡 <b>${rate.done}</b>/${rate.total || 0}</span>
        <span>日记 <b>${chars}</b> 字</span>
        <span>支出 <b class="mono">${money(spend)}</b></span>
      </div>`;
    })()}

    ${focusCard()}

    <div class="stats">
      <div class="stat"><b>${countAll()}</b><span>全部记录</span></div>
      <div class="stat"><b>${weekNew}</b><span>近七日新增</span></div>
      <div class="stat"><b>${writingStreak()}<small>天</small></b><span>连续记录</span></div>
      <div class="stat"><b>${money(monthExp).replace('¥', '¥')}</b><span>本月支出</span></div>
    </div>

    <div class="grid cols-2">
      ${resurfaceCard()}
      ${digestCard(todayISO())}
      ${recDue.length ? `<section class="card">
        <div class="card-head"><h3>定期账单</h3>
          <span class="more" data-act="go-ledger">账目 ${icon('chevR', 13)}</span></div>
        ${recDue.map((r) => {
          const left = diffDays(todayISO(), r.next);
          return `<div class="li">
            <div class="li-main">
              <span class="li-title">${esc(r.name)}</span>
              <span class="li-sub">${left > 0 ? `还有 ${left} 天` : left === 0 ? '今天到期' : `已过期 ${-left} 天`} · ${money(r.amount)}</span>
            </div>
            <button class="btn ghost sm" data-rec="${r.id}">记一笔</button>
          </div>`;
        }).join('')}
      </section>` : ''}
      <section class="card">
        <div class="card-head"><h3>待办</h3>
          <span class="more" data-act="go-todos">全部 ${icon('chevR', 13)}</span></div>
        ${taskList.length ? `<div class="list">${taskList.map((t) => {
          const prog = todoProgress(t);
          const locked = !!(prog && prog.done < prog.total);
          return `
          <div class="li" data-todo="${t.id}">
            <span class="check ${locked ? 'locked' : ''}" ${locked ? 'title="先把子任务做完"' : `data-toggle="${t.id}"`}>${icon('check', 10)}</span>
            ${t.priority ? priDot(t.priority) : ''}
            <div class="li-main">
              <span class="li-title">${esc(t.title || '未命名')}${prog ? `<span class="subprog">${prog.done}/${prog.total}</span>` : ''}</span>
              ${t.due ? `<span class="li-sub">${esc(relDay(t.due))}${t.due < todayISO() ? ' · <span class="accent">已逾期</span>' : ''}</span>` : ''}
            </div>
            ${t.est ? `<span class="est">${fmtMins(t.est)}</span>` : ''}
          </div>`;
        }).join('')}</div>`
          : emptyState('今天没有待办，很好。')}
      </section>

      <section class="card">
        <div class="card-head"><h3>今日打卡</h3>
          <span class="more">${rate.total ? `${rate.done}/${rate.total}` : ''}</span></div>
        ${habits.length ? habits.slice(0, 6).map((h) => {
          const on = habitDoneOn(h);
          const mode = habitMode(h);
          const extra = mode === 'count'
            ? `${habitCountOn(h, todayISO())}/${habitTarget(h)}`
            : mode === 'interval'
              ? (habitDueOn(h) ? '今天到期' : `下次 ${habitNextDue(h).slice(5)}`)
              : `连续 ${habitStreak(h)} 天`;
          return `<div class="li">
            <span class="check ${on ? 'on' : ''}" data-habit="${h.id}">${icon('check', 10)}</span>
            <div class="li-main"><span class="li-title">${esc(h.name)}</span>
              <span class="li-sub">${esc(extra)}</span></div>
          </div>`;
        }).join('') : (list('habits').length
          ? emptyState('今天没有到期的打卡。')
          : emptyState('还没有习惯，去添加一个。', `<span class="more" data-act="go-habits">添加 ${icon('chevR', 12)}</span>`))}
        ${adhocToday.length ? `<div class="adhoc-line">主动做了 ${adhocToday.map((c) => esc(c.name)).join('、')}</div>` : ''}
      </section>

      <section class="card">
        <div class="card-head"><h3>今日日记</h3>
          <span class="more" id="restBtn" style="margin-right:10px">${isRest() ? '休息日中' : '今天不想记'}</span>
          <span class="more" data-act="new-journal">${jr && jr.body ? '继续' : '去写'} ${icon('chevR', 13)}</span></div>
        ${jr && jr.body
          ? `<div class="md" style="font-size:13.5px;max-height:190px;overflow:hidden">${md(jr.body.slice(0, 420))}</div>`
          : `<div class="empty" style="padding:24px 0"><div class="q">空白的一天，也值得一句。</div>
             <button class="btn ghost sm" data-act="new-journal">写点什么</button></div>`}
      </section>

      <section class="card">
        <div class="card-head"><h3>最近笔记</h3>
          <span class="more" data-act="go-notes">全部 ${icon('chevR', 13)}</span></div>
        ${recent.length ? `<div class="list">${recent.map((n) => `
          <div class="li" data-note="${n.id}" style="cursor:pointer">
            <div class="li-main">
              <span class="li-title">${n.pinned ? `<span class="pin-mini">${icon('pin', 11)}</span>` : ''}${esc(n.title || '无标题')}</span>
              <span class="li-sub">${esc(relTime(n.updatedAt))}${n.place ? ' · ' + esc(n.place) : ''}</span>
            </div>
            ${icon('chevR', 13)}
          </div>`).join('')}</div>` : emptyState('还没有笔记。')}
      </section>
    </div>`;

  return {
    html,
    bind(root) {
      let kind = 'note';
      const input = root.querySelector('#capInput');
      const seg = root.querySelector('#capSeg');
      seg.querySelectorAll('button').forEach((b) => {
        b.onclick = () => {
          kind = b.dataset.kind;
          seg.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
          input.focus();
        };
      });
      const submit = () => {
        const text = input.value.trim();
        if (!text) { input.focus(); return; }
        input.value = '';
        if (kind === 'todo') {
          put('todos', makeRecord('todos', { title: text, status: 'todo', priority: 0, due: '', note: '' }));
          toast('已加入待办');
          ctx.rerender();
        } else if (kind === 'journal') {
          const cur = journalFor(todayISO());
          const body = (cur?.body ? cur.body + '\n' : '') + text;
          upsertJournal(todayISO(), { body });
          toast('已写入今天的日记');
          ctx.rerender();
        } else {
          openNoteEditor(makeRecord('notes', { title: text, body: '', tags: [], pinned: false }), ctx, true);
        }
      };
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
      root.querySelector('#capGo').onclick = submit;

      root.querySelectorAll('[data-act="new-note"]').forEach((b) => b.onclick = () => openNoteEditor(null, ctx));
      root.querySelectorAll('[data-act="new-journal"]').forEach((b) => b.onclick = () => ctx.go('#/journal'));
      root.querySelectorAll('[data-act="go-todos"]').forEach((b) => b.onclick = () => ctx.go('#/todos'));
      root.querySelectorAll('[data-act="go-notes"]').forEach((b) => b.onclick = () => ctx.go('#/notes'));
      root.querySelectorAll('[data-act="go-habits"]').forEach((b) => b.onclick = () => ctx.go('#/habits'));
      root.querySelectorAll('[data-act="go-ledger"]').forEach((b) => b.onclick = () => ctx.go('#/ledger'));
      root.querySelectorAll('[data-rec]').forEach((b) => b.onclick = () => {
        const r = find('recurring', b.dataset.rec);
        const e = recordRecurring(r);
        if (!e) return toast('这笔金额是 0，先去账目改一下', 'err');
        toast(`已记一笔 · ${money(e.amount)}`);
        ctx.rerender();
      });

      bindFocus(root);

      const rb = root.querySelector('#restBtn');
      if (rb) rb.onclick = () => { toggleRest(); ctx.rerender(); };

      const rsOpen = root.querySelector('#rsOpen');
      if (rsOpen) rsOpen.onclick = () => { markSeen(rsOpen.dataset.id); openNoteEditor(find('notes', rsOpen.dataset.id), ctx); };
      const rsNext = root.querySelector('#rsNext');
      if (rsNext) rsNext.onclick = () => { bumpResurface(); ctx.rerender(); };
      const dgEdit = root.querySelector('#dgEdit');
      if (dgEdit) dgEdit.onclick = () => editDigest(todayISO(), ctx);

      root.querySelectorAll('[data-toggle]').forEach((c) => c.onclick = async () => {
        await finishTodo(find('todos', c.dataset.toggle), { onDone: () => ctx.rerender() });
      });
      root.querySelectorAll('[data-habit]').forEach((c) => c.onclick = () => {
        toggleHabitToday(c.dataset.habit);
        ctx.rerender();
      });
      root.querySelectorAll('[data-note]').forEach((c) => c.onclick = () => openNoteEditor(find('notes', c.dataset.note), ctx));
    },
  };
}

/* ---------- 重逢队列 ---------- */
const SEEN_KEY = 'inksime.seen';
function seenMap() {
  try { return JSON.parse(localStorage.getItem(SEEN_KEY) || '{}') || {}; } catch { return {}; }
}
function markSeen(id) {
  const m = seenMap();
  m[id] = Date.now();
  try { localStorage.setItem(SEEN_KEY, JSON.stringify(m)); } catch { /* ignore */ }
}
function bumpResurface() {
  const key = 'inksime.resurface.' + todayISO();
  const cur = Number(localStorage.getItem(key) || 0);
  try { localStorage.setItem(key, String(cur + 1)); } catch { /* ignore */ }
}
function pickResurface() {
  const seen = seenMap();
  const cands = visibleNotes().filter((n) => {
    const age = (Date.now() - (n.createdAt || 0)) / 86400000;
    if (age < 3) return false;
    return Date.now() - (seen[n.id] || 0) > 3 * 86400000;
  });
  if (!cands.length) return null;
  cands.sort((a, b) => (seen[a.id] || 0) - (seen[b.id] || 0));
  const off = Number(localStorage.getItem('inksime.resurface.' + todayISO()) || 0);
  return cands[off % cands.length];
}

function resurfaceCard() {
  const n = pickResurface();
  if (!n) return '';
  return `<section class="card">
    <div class="card-head"><h3>重逢</h3>
      <span class="more" id="rsNext">换一条</span></div>
    <div class="rs-title">${esc(n.title || '无标题')}</div>
    <p class="rs-body">${esc(stripMd(n.body).slice(0, 110))}${stripMd(n.body).length > 110 ? '…' : ''}</p>
    <div style="display:flex;align-items:center;gap:10px;margin-top:auto;padding-top:10px">
      <button class="btn ghost sm" id="rsOpen" data-id="${n.id}">去看看</button>
      <span class="hint">${esc(relTime(n.createdAt))}写的</span>
    </div>
  </section>`;
}

/* ---------- 四行摘要 ---------- */
function buildDigest(date) {
  const lines = [];
  const j = journalFor(date);
  if (j && (j.body || '').trim()) {
    const first = j.body.trim().split(/[。！？\n]/)[0].trim();
    if (first) lines.push(first + '。');
  }
  const done = list('todos').filter((t) => t.status === 'done' && t.doneAt && isoOf(new Date(t.doneAt)) === date);
  if (done.length) lines.push(`做完了「${done[0].title}」${done.length > 1 ? ` 等 ${done.length} 件` : ''}。`);
  const led = list('ledger').filter((e) => e.date === date);
  if (led.length) {
    const exp = sum(led.filter((e) => e.type === 'expense'), (e) => e.amount);
    const inc = sum(led.filter((e) => e.type === 'income'), (e) => e.amount);
    lines.push(inc ? `收 ${money(inc)}、支 ${money(exp)}。` : `支出 ${money(exp)}。`);
  }
  const hs = list('habits').filter((h) => (h.history || {})[date]);
  if (hs.length) lines.push(`打卡 ${hs.length} 项：${hs.slice(0, 3).map((h) => h.name).join('、')}。`);
  return lines.slice(0, 4);
}

function digestFor(date) {
  const custom = S.vault.digests?.[date];
  return custom ? String(custom).split('\n').filter(Boolean) : buildDigest(date);
}

function digestCard(date) {
  const lines = digestFor(date);
  return `<section class="card">
    <div class="card-head"><h3>四行</h3>
      <span class="more" id="dgEdit">${S.vault.digests?.[date] ? '改' : '编辑'}</span></div>
    ${lines.length
      ? `<div class="digest">${lines.map((l) => `<p>${esc(l)}</p>`).join('')}</div>`
      : '<div class="empty" style="padding:18px 0"><div class="q">今天还没什么可总结的。</div></div>'}
  </section>`;
}

function editDigest(date, ctx) {
  const lines = digestFor(date);
  openSheet({
    title: '今天的四行',
    sub: '一行一句，最多四行',
    narrow: true,
    body: `<label class="field" style="margin:0"><span class="lab">${esc(fmtDateCN(date))}</span>
      <textarea class="textarea" id="dgText" rows="5" data-autofocus>${esc(lines.join('\n'))}</textarea></label>
      <p class="hint" style="margin-top:10px">默认是按当天日记、待办、账目、打卡自动拼的，改过就按你写的来。</p>`,
    footer: `<button class="btn ghost sm" id="dgReset">恢复自动</button>
      <button class="btn sm" id="dgSave" style="margin-left:auto">保存</button>`,
    onMount(sheet) {
      sheet.querySelector('#dgSave').onclick = () => {
        const text = sheet.querySelector('#dgText').value.trim();
        S.vault.digests = S.vault.digests || {};
        if (text) S.vault.digests[date] = text; else delete S.vault.digests[date];
        touch();
        closeSheet(true);
        ctx.rerender();
      };
      sheet.querySelector('#dgReset').onclick = () => {
        if (S.vault.digests) delete S.vault.digests[date];
        touch();
        closeSheet(true);
        ctx.rerender();
      };
    },
  });
}

/* ============================== NOTES ============================== */
export function renderNotes(ctx, params) {
  const all = [...visibleNotes()].sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || byRev(a, b));
  const tags = [...new Set(all.flatMap((n) => n.tags || []))].slice(0, 12);

  const card = (n) => `
    <article class="note-card ${n.pinned ? 'pinned' : ''}" data-note="${n.id}" data-search="${esc(((n.title || '') + ' ' + (n.body || '') + ' ' + (n.tags || []).join(' ') + ' ' + (n.place || '')).toLowerCase())}">
      <span class="nc-check" aria-hidden="true">${icon('check', 11)}</span>
      ${n.pinned ? `<span class="pin-mark">${icon('pin', 13)}</span>` : ''}
      <div class="nc-title">${esc(n.title || '无标题')}</div>
      <div class="nc-body">${esc(stripMd(n.body).slice(0, 150)) || '<span class="dim">（空）</span>'}</div>
      <div class="nc-foot">
        ${n.at
          ? `<span class="meta-bit">${icon('clock', 11)}${esc(fmtWhen(n.at))}</span>`
          : `<span class="meta-bit">${esc(fmtDateShort(isoOf(new Date(n.updatedAt || n.createdAt || Date.now()))))}</span>`}
        ${n.place ? `<span class="meta-bit">${icon('place', 11)}${esc(n.place)}</span>` : ''}
        <span class="meta-bit dim">${stripMd(n.body).length} 字</span>
        ${(n.tags || []).slice(0, 2).map((t) => `<span class="chip tag">#${esc(t)}</span>`).join('')}
      </div>
    </article>`;

  const html = `
    ${head('Notes · 思考与碎片', '笔记',
      `<button class="btn ghost sm" id="noteSelBtn">${icon('check', 14)} 选择</button>
       <button class="btn sm" data-act="new">${icon('plus', 15)} 新建</button>`)}
    <div class="searchbar">
      ${icon('search', 16, 'dim')}
      <input id="noteQ" placeholder="搜索标题、正文或标签" aria-label="搜索笔记">
    </div>
    ${tags.length ? `<div class="chip-row" style="margin-bottom:16px">
      <button class="chip on" data-tag="">全部</button>
      ${tags.map((t) => `<button class="chip" data-tag="${esc(t)}">#${esc(t)}</button>`).join('')}
    </div>` : ''}
    ${all.length ? `<div class="notes-grid" id="noteGrid">${all.map(card).join('')}</div>
      <div class="note-selbar" id="noteSelBar" hidden>
        <span class="nsb-n" id="nsbCount">0 篇</span>
        <button class="btn ghost sm" id="nsbTag">加标签</button>
        <button class="btn ghost sm" id="nsbMerge">合并</button>
        <button class="btn danger sm" id="nsbDel">删除</button>
        <button class="btn quiet icon" id="nsbCancel" title="退出选择">${icon('x', 15)}</button>
      </div>`
      : emptyState('还没有笔记。第一句往往最难，也最值得。', `<button class="btn sm" data-act="new">写第一则</button>`)}`;

  return {
    html,
    bind(root) {
      root.querySelectorAll('[data-act="new"]').forEach((b) => b.onclick = () => openNoteTemplates(ctx));
      const grid = root.querySelector('#noteGrid');
      const bar = root.querySelector('#noteSelBar');
      const count = root.querySelector('#nsbCount');
      const selBtn = root.querySelector('#noteSelBtn');
      const picked = new Set();
      let selecting = false;

      const syncBar = () => {
        if (!bar || !count) return;
        count.textContent = `${picked.size} 篇`;
        bar.hidden = !selecting;
        root.querySelectorAll('.note-card').forEach((c) => c.classList.toggle('picked', picked.has(c.dataset.note)));
        if (grid) grid.classList.toggle('selecting', selecting);
        selBtn?.classList.toggle('on', selecting);
      };

      const toggle = (id) => {
        if (picked.has(id)) picked.delete(id); else picked.add(id);
        syncBar();
      };

      root.querySelectorAll('[data-note]').forEach((c) => c.onclick = () => {
        if (selecting) return toggle(c.dataset.note);
        openNoteEditor(find('notes', c.dataset.note), ctx);
      });

      if (selBtn) selBtn.onclick = () => {
        selecting = !selecting;
        if (!selecting) picked.clear();
        syncBar();
      };
      if (root.querySelector('#nsbCancel')) root.querySelector('#nsbCancel').onclick = () => {
        selecting = false; picked.clear(); syncBar();
      };

      // 批量加标签
      if (root.querySelector('#nsbTag')) root.querySelector('#nsbTag').onclick = () => {
        if (!picked.size) return toast('先选几篇', 'err');
        openSheet({
          title: '加一个标签',
          sub: `${picked.size} 篇`,
          narrow: true,
          body: `<label class="field" style="margin:0"><span class="lab">标签</span>
            <input class="input" id="btTag" placeholder="比如 读书 / 工作" data-autofocus></label>`,
          footer: `<button class="btn ghost sm" data-close>取消</button>
            <button class="btn sm" id="btGo" style="margin-left:auto">加到这些笔记</button>`,
          onMount(sheet) {
            sheet.querySelector('[data-close]').onclick = () => closeSheet();
            const go = () => {
              const t = sheet.querySelector('#btTag').value.trim().replace(/^#/, '');
              if (!t) return;
              picked.forEach((id) => {
                const n = find('notes', id);
                if (!n) return;
                const tags2 = [...new Set([...(n.tags || []), t])];
                put('notes', { ...n, tags: tags2 });
              });
              closeSheet(true);
              toast(`已加到 ${picked.size} 篇`);
              ctx.rerender();
            };
            sheet.querySelector('#btGo').onclick = go;
            sheet.querySelector('#btTag').addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
          },
        });
      };

      // 合并：保留第一篇，正文按时间拼，指向旧标题的 [[ ]] 一起改写
      if (root.querySelector('#nsbMerge')) root.querySelector('#nsbMerge').onclick = async () => {
        const arr = all.filter((n) => picked.has(n.id)).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
        if (arr.length < 2) return toast('至少选两篇才能合并', 'err');
        const ok = await confirmDialog({
          title: `合并这 ${arr.length} 篇？`,
          body: '保留最早那篇的标题，其余正文按时间接在后面；指向旧标题的双链会改成新标题，原始记录不另存。',
          confirmText: '合并',
        });
        if (!ok) return;
        const first = arr[0];
        const keepTitle = (arr.find((n) => (n.title || '').trim())?.title || '').trim();
        const parts = arr.map((n, i) => {
          const t = (n.title || '').trim();
          const body = n.body || '';
          if (!i) return body;
          return (t ? `## ${t}\n\n` : '') + body;
        }).filter((x) => x.trim());
        const tags2 = [...new Set(arr.flatMap((n) => n.tags || []))];
        const merged = put('notes', {
          ...first,
          title: keepTitle,
          body: parts.join('\n\n---\n\n'),
          tags: tags2,
          pinned: arr.some((n) => n.pinned),
        });
        const gone = arr.slice(1);
        const oldTitles = gone.map((n) => (n.title || '').trim()).filter((t) => t && t !== keepTitle);
        if (keepTitle && oldTitles.length) {
          for (const n of list('notes')) {
            let b = n.body || '';
            oldTitles.forEach((t) => { b = b.split(`[[${t}]]`).join(`[[${keepTitle}]]`); });
            if (b !== n.body) put('notes', { ...n, body: b });
          }
        }
        gone.forEach((n) => remove('notes', n.id));
        selecting = false; picked.clear();
        toast(`已合并 ${arr.length} 篇`);
        openNoteEditor(find('notes', merged.id), ctx);
      };

      if (root.querySelector('#nsbDel')) root.querySelector('#nsbDel').onclick = async () => {
        if (!picked.size) return toast('先选几篇', 'err');
        const ok = await confirmDialog({
          title: `删除这 ${picked.size} 篇？`,
          body: '删除后可以从备份里找回来，但这里不保留副本。',
          confirmText: '删除', danger: true,
        });
        if (!ok) return;
        picked.forEach((id) => remove('notes', id));
        selecting = false; picked.clear();
        toast('已删除');
        ctx.rerender();
      };

      const q = root.querySelector('#noteQ');
      let activeTag = '';
      const apply = () => {
        const s = (q.value || '').trim().toLowerCase();
        root.querySelectorAll('.note-card').forEach((c) => {
          const okText = !s || (c.dataset.search || '').includes(s);
          const okTag = !activeTag || (c.querySelector('.nc-foot')?.textContent || '').includes('#' + activeTag);
          c.hidden = !(okText && okTag);
        });
      };
      q.addEventListener('input', debounce(apply, 120));
      root.querySelectorAll('[data-tag]').forEach((b) => b.onclick = () => {
        activeTag = b.dataset.tag;
        root.querySelectorAll('[data-tag]').forEach((x) => x.classList.toggle('on', x === b));
        apply();
      });
      syncBar();
    },
  };
}

function askPassphrase(opts = {}) {
  const o = {
    title: '加密分享',
    sub: '对方需要这个口令才能打开',
    min: 4,
    hint: '导出的文件里只有密文，没有口令谁也读不出来。口令请通过另一个渠道发给对方。',
    okText: '生成文件',
    ...opts,
  };
  return new Promise((resolve) => {
    let settled = false;
    const done = (v) => { if (settled) return; settled = true; closeSheet(true); resolve(v); };
    openSheet({
      title: o.title,
      sub: o.sub,
      narrow: true,
      body: `<label class="field" style="margin:0"><span class="lab">口令</span>
          <input class="input" id="shPw" type="password" placeholder="至少 ${o.min} 位" data-autofocus></label>
        <p class="hint" style="margin-top:12px">${esc(o.hint)}</p>`,
      footer: `<button class="btn ghost sm" id="shCancel">取消</button>
        <button class="btn sm" id="shGo" style="margin-left:auto">${esc(o.okText)}</button>`,
      onMount(sheet) {
        const go = () => {
          const v = sheet.querySelector('#shPw').value;
          if (v.length < o.min) return toast(`口令至少 ${o.min} 位`, 'err');
          done(v);
        };
        sheet.querySelector('#shGo').onclick = go;
        sheet.querySelector('#shPw').addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
        sheet.querySelector('#shCancel').onclick = () => done(null);
      },
      onClose() { if (!settled) { settled = true; resolve(null); } },
    });
  });
}

function askRestore() {
  return new Promise((resolve) => {
    let settled = false;
    const done = (v) => { if (settled) return; settled = true; closeSheet(true); resolve(v); };
    openSheet({
      title: '恢复备份',
      sub: '从 .inksime 文件恢复',
      narrow: true,
      body: `<label class="field"><span class="lab">备份口令</span>
          <input class="input" id="rsPw" type="password" data-autofocus></label>
        <label style="display:flex;gap:8px;align-items:center;font-size:12.5px;color:var(--ink-3)">
          <input type="checkbox" id="rsWipe"> 先清空现有内容（覆盖，不留旧记录）
        </label>
        <p class="hint" style="margin-top:12px">不勾选时会与现在的记录合并，重复的按时间取较新的。</p>`,
      footer: `<button class="btn ghost sm" id="rsCancel">取消</button>
        <button class="btn sm" id="rsGo" style="margin-left:auto">开始恢复</button>`,
      onMount(sheet) {
        sheet.querySelector('#rsCancel').onclick = () => done(null);
        sheet.querySelector('#rsGo').onclick = () => {
          const p = sheet.querySelector('#rsPw').value;
          if (!p) return toast('请输入备份口令', 'err');
          done({ pass: p, replace: sheet.querySelector('#rsWipe').checked });
        };
      },
      onClose() { if (!settled) { settled = true; resolve(null); } },
    });
  });
}

function downloadText(text, name, mime = 'application/octet-stream') {
  const blob = new Blob([text], { type: mime });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}

/* ---------- 记录体检 ---------- */
function runCheckup() {
  const notes = visibleNotes();
  const seen = seenMap();
  const t = todayISO();
  const issues = [];

  const empty = notes.filter((n) => !(n.title || '').trim() && !(n.body || '').trim());
  if (empty.length) {
    issues.push({
      id: 'empty', title: '空笔记', count: empty.length,
      detail: '没有标题也没有正文，大概率是误点「新建」留下的',
      action: '清理', run: async () => {
        const ok = await confirmDialog({ title: `删掉 ${empty.length} 条空笔记？`, body: '它们没有任何内容，删除不影响别的记录。', confirmText: '删除', danger: true });
        if (!ok) return false;
        empty.forEach((n) => remove('notes', n.id));
        return true;
      },
    });
  }

  const cold = notes.filter((n) => (Date.now() - (n.updatedAt || 0)) > 180 * 86400000 && !seen[n.id]);
  if (cold.length) {
    issues.push({ id: 'cold', title: '半年没动过的笔记', count: cold.length, detail: '既没改过也没看过，可以考虑删掉或归档', go: '#/notes' });
  }

  const emptyBoards = boardList().filter((b) => !b.count);
  if (emptyBoards.length) {
    issues.push({ id: 'eb', title: '空剪贴板', count: emptyBoards.length, detail: '建了但一张贴纸都没放过', go: '#/boards' });
  }

  const heavy = boardList().filter((b) => (b.count || 0) > 60);
  if (heavy.length) {
    issues.push({ id: 'heavy', title: '贴纸过多的剪贴板', count: heavy.length, detail: '超过 60 张，打开和保存都会变慢', go: '#/boards' });
  }

  const undated = list('todos').filter((x) => x.status !== 'done' && !x.due);
  if (undated.length) {
    issues.push({
      id: 'undated', title: '没有截止日期的待办', count: undated.length,
      detail: '它们会一直留在「随时」里，容易被忘掉', go: '#/todos',
    });
  }

  const year = t.slice(0, 4);
  const noTime = [...notes, ...list('todos'), ...list('journal'), ...list('ledger')]
    .filter((r) => {
      const ms = whenMs(r);
      return ms && new Date(ms).getFullYear() === Number(year) && !r.at && !r.time;
    });
  if (noTime.length) {
    issues.push({
      id: 'notime', title: '没有时刻的记录', count: noTime.length,
      detail: `补上时间，它们才会出现在「记录时段」和当天的顺序里`, go: '#/stats',
    });
  }

  const backlog = list('todos').filter((x) => x.status !== 'done' && x.due && x.due < addDays(t, -14));
  if (backlog.length) {
    issues.push({ id: 'backlog', title: '积压的待办', count: backlog.length, detail: '逾期超过两周，大概已经不想做了', go: '#/todos' });
  }

  const tagMap = new Map();
  notes.forEach((n) => (n.tags || []).forEach((tag) => {
    const k = String(tag).trim().toLowerCase();
    if (!tagMap.has(k)) tagMap.set(k, new Set());
    tagMap.get(k).add(String(tag));
  }));
  /* 指向已删内容的引用（断链） */
  const noteIds = new Set(list('notes').map((n) => n.id));
  const shelfIds = new Set(list('shelf').map((x) => x.id));
  const jDates = new Set(list('journal').map((j) => j.date));
  const broken = [];
  const scanRefs = (text, where) => {
    const re = /@!?\[[^\]\n]*\]\((note|journal|shelf):([^)@\n]+)/g;
    let m;
    while ((m = re.exec(String(text || '')))) {
      const ok = m[1] === 'note' ? noteIds.has(m[2]) : m[1] === 'shelf' ? shelfIds.has(m[2]) : jDates.has(m[2]);
      if (!ok) broken.push({ where, kind: m[1], id: m[2] });
    }
  };
  list('notes').forEach((n) => scanRefs(n.body, '笔记'));
  list('journal').forEach((j) => scanRefs(j.body, '日记'));
  list('shelf').forEach((x) => scanRefs(x.note, '收藏'));
  if (broken.length) {
    issues.push({
      id: 'broken', title: '指向已删内容的引用', count: broken.length,
      detail: `${broken.slice(0, 2).map((b) => `${b.where}里的 ${b.kind}:${b.id}`).join('；')} 等，点开会是空的`,
      go: '#/search',
    });
  }

  /* 重复的记录：同一类型、同一天、同标题 */
  const dupKey = (r, dateKey) => `${(r.title || r.name || '').trim()}|${r[dateKey] || ''}`;
  const dupGroups = (arr, dateKey, label, go) => {
    const m = new Map();
    arr.forEach((r) => {
      const k = dupKey(r, dateKey);
      if (!k.split('|')[0]) return;
      m.set(k, (m.get(k) || []).concat(r));
    });
    const dups = [...m.values()].filter((g) => g.length > 1);
    if (!dups.length) return;
    const extra = dups.reduce((n, g) => n + g.length - 1, 0);
    issues.push({
      id: 'dup' + label, title: `重复的${label}`, count: extra,
      detail: `${dups.slice(0, 2).map((g) => `「${g[0].title || g[0].name}」${g.length} 条`).join('；')} 等`,
      go,
    });
  };
  dupGroups(list('notes'), 'updatedAt', '笔记', '#/notes');
  dupGroups(list('shelf'), 'finishedAt', '收藏', '#/shelf');

  /* 太大的图片：单张超过 900KB 的照片会拖慢同步 */
  const bigImgs = list('shelf').filter((x) => String(x.cover || '').length > 900000)
    .concat(list('notes').filter((n) => String(n.body || '').length > 1200000).map((n) => ({ ...n, cover: n.body })));
  if (bigImgs.length) {
    issues.push({
      id: 'bigimg', title: '体积过大的图片 / 正文', count: bigImgs.length,
      detail: '单条超过约 1MB，同步和打开都会变慢；可以换一张小一点的图',
      go: '#/shelf',
    });
  }

  const dupTags = [...tagMap.values()].filter((s) => s.size > 1);
  if (dupTags.length) {
    issues.push({ id: 'tags', title: '重复的标签', count: dupTags.length, detail: `${dupTags.slice(0, 3).map((s) => [...s].join(' / ')).join('；')} 这类只差大小写或空格`, go: '#/search' });
  }

  return issues;
}

function openCheckup(ctx) {
  const issues = runCheckup();
  const bytes = new Blob([JSON.stringify(S.vault)]).size;
  openSheet({
    title: '记录体检',
    sub: issues.length ? `发现 ${issues.length} 类可以收拾一下的地方` : '没发现问题',
    body: `${issues.length ? issues.map((it) => `
        <div class="li" data-ck="${it.id}">
          <div class="li-main">
            <span class="li-title">${esc(it.title)} <span class="dim">· ${it.count}</span></span>
            <span class="li-sub">${esc(it.detail)}</span>
          </div>
          <button class="btn ghost sm" data-act2="${it.id}">${it.action === '清理' ? '清理' : '去看看'}</button>
        </div>`).join('')
      : '<div class="empty" style="padding:26px 10px"><div class="q">干净得很，没什么要收拾的。</div></div>'}
      <p class="hint" style="margin-top:14px;line-height:1.9">
        主库 ${(bytes / 1024).toFixed(0)} KB · ${boardList().length} 块剪贴板 · ${list('todos').filter((x) => x.status !== 'done').length} 项未完成
      </p>`,
    onMount(sheet) {
      sheet.querySelectorAll('[data-act2]').forEach((b) => {
        const it = issues.find((x) => x.id === b.dataset.act2);
        b.onclick = async () => {
          if (it.go) { closeSheet(true); ctx.go(it.go); return; }
          if (it.run) {
            const changed = await it.run();
            if (changed) { closeSheet(true); toast('收拾好了'); ctx.rerender(); }
          }
        };
      });
    },
  });
}

/** Follow a [[wiki]] link: open the note, or create it on the spot. */
/** 给日历/统计这类跨模块的地方用：按 id 打开一条笔记。 */
export function openNoteById(id, ctx, opts = {}) {
  const n = find('notes', id);
  if (!n) return toast('这条笔记不在了', 'err');
  if (isSealed(n)) return toast('这条还封存着', 'err');
  openNoteEditor(n, ctx, false, opts);
}

function openNoteByTitle(title, ctx) {
  const t = String(title || '').trim();
  if (!t) return;
  const found = visibleNotes().find((n) => (n.title || '').trim().toLowerCase() === t.toLowerCase());
  if (found) {
    closeSheet(true);
    openNoteEditor(found, ctx);
    return;
  }
  const created = put('notes', makeRecord('notes', { title: t, body: '', tags: [], pinned: false }));
  closeSheet(true);
  openNoteEditor(created, ctx);
  toast(`新建了「${t}」`);
}

/**
 * 时间胶囊拆封。
 * 只在到期后**第一次**打开时出现一次（记在 unsealedAt 上）。
 */
/* ---------- 拆封：拆信刀划过蜡封，信从信封中间长出来 ----------
   · 光标是一把拆信刀（32×32 PNG，热点在刀尖）
   · 在蜡封上按下、横向划过才累积进度；松手会合回去，得重划
   · 蜡封不是"画一条白线"：刀尖走过的地方真的裂开——
     一道有厚度的暗缝（上缘带一点蜡的高光）、碎蜡屑掉下来；
     划满之后上下两瓣错开，封盖才掀起来
   · 信纸从信封正中间长出来（macOS 缩放的反向），落定之后可以拖、可以点
   · 点信 = 进入笔记：信纸原地长成右侧抽屉（FLIP），而不是从侧边滑进来
   ------------------------------------------------------------------ */
const WAX_CRACK = 'M0 51 L12 47.4 L25 53.2 L38 48.6 L50 52.1 L63 47.6 L76 52.4 L88 48.2 L100 50.4';

function playUnseal(note, done, onCut) {
  if (document.querySelector('.unseal')) return;    // 已经在拆了
  const ritual = !(S.vault && S.vault.settings && S.vault.settings.unsealRitual === false);

  const title = note.title || '一封没有标题的信';
  const plain = stripMd(note.body || '').replace(/\s+/g, ' ').trim();
  const text = plain.length > 300 ? `${plain.slice(0, 300)}…` : plain;
  const bits = [];
  if (fmtWhen(note.sealedUntil)) bits.push(`封于 ${fmtWhen(note.sealedUntil)}`);
  if (note.place) bits.push(note.place);
  if (note.people) bits.push(`和 ${note.people}`);
  const days = note.createdAt && note.sealedUntil
    ? Math.max(0, Math.round((sealMs(note.sealedUntil) - note.createdAt) / 864e5)) : 0;

  const el = document.createElement('div');
  el.className = `unseal${ritual ? ' armed' : ' auto'}`;
  el.tabIndex = 0;
  el.innerHTML = `
    <div class="unseal-env">
      <div class="unseal-body"></div>
      <div class="unseal-hole"></div>
      <div class="unseal-flap"></div>
      <div class="unseal-seal">
        <span class="wax-top"></span><span class="wax-bot"></span>
        <svg class="wax-crack" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <path class="wax-gap" pathLength="100" d="${WAX_CRACK}"/>
          <path class="wax-lip" pathLength="100" d="${WAX_CRACK}"/>
        </svg>
      </div>
      <div class="unseal-tip">
        <b>按住左键，沿蜡缝划开</b>
        <span>从一边划到另一边，松手会合回去 · Esc 退出</span>
        <span class="unseal-cutbar"><i></i></span>
      </div>
    </div>
    <article class="unseal-card" tabindex="-1" aria-hidden="true">
      <div class="un-card-top"><span>时间胶囊</span>${days ? `<em>封了 ${days} 天</em>` : ''}</div>
      <h3>${esc(title)}</h3>
      <p>${text ? esc(text) : '这封信里一个字也没写。'}</p>
      <div class="un-card-meta"><span>${esc(bits.join(' · '))}</span><span class="un-card-hint">点击展开</span></div>
    </article>
    <button class="unseal-skip" type="button" hidden>跳过</button>`;
  document.body.appendChild(el);
  requestAnimationFrame(() => el.focus({ preventScroll: true }));

  const seal = el.querySelector('.unseal-seal');
  const crack = el.querySelector('.wax-crack');
  const card = el.querySelector('.unseal-card');
  const bar = el.querySelector('.unseal-cutbar i');
  const tip = el.querySelector('.unseal-tip');
  const skip = el.querySelector('.unseal-skip');
  const gap = el.querySelector('.wax-gap');
  const lip = el.querySelector('.wax-lip');

  gap.style.strokeDasharray = '100 100';
  lip.style.strokeDasharray = '100 100';
  gap.style.strokeDashoffset = '100';
  lip.style.strokeDashoffset = '100';

  let phase = 'arm';      // arm（等着划）→ cut（正在开）→ pop（信出来了，可以玩）
  let cut = 0;
  let cutting = false;
  let startX = 0;
  let dir = 1;
  let sealW = 40;
  let beeped = 0;
  let drag = null;
  let skipTimer = 0;

  const sealBox = () => {
    const r = seal.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width };
  };

  /* 划过的地方掉一点碎蜡 */
  const crumb = () => {
    const b = document.createElement('i');
    b.className = 'wax-bit';
    b.style.left = `${((dir > 0 ? cut : 1 - cut) * 100).toFixed(1)}%`;
    b.style.top = `${(48 + Math.random() * 7).toFixed(1)}%`;
    b.style.setProperty('--dx', `${(Math.random() * 16 - 8).toFixed(1)}px`);
    b.style.setProperty('--dy', `${(7 + Math.random() * 9).toFixed(1)}px`);
    b.style.setProperty('--rot', `${Math.round(Math.random() * 200 - 100)}deg`);
    seal.appendChild(b);
    setTimeout(() => b.remove(), 780);
  };

  const paint = (v) => {
    cut = Math.max(0, Math.min(1, v));
    el.style.setProperty('--cut', cut.toFixed(3));
    bar.style.width = `${(cut * 100).toFixed(1)}%`;
    el.classList.toggle('is-cut', cut > 0.02);
    gap.style.strokeDashoffset = String(100 - cut * 100);
    lip.style.strokeDashoffset = String(100 - cut * 100);
    gap.style.strokeWidth = `${(0.9 + cut * 1.2).toFixed(2)}px`;
    // 每划过约 18% 一声很轻的摩擦 + 一点蜡屑，像刀尖压过蜡
    if (cut > beeped + 0.18) { beeped = cut; SND.tick(); crumb(); }
    if (cut >= 1) openEnvelope();
  };

  const openEnvelope = () => {
    if (phase !== 'arm') return;
    phase = 'cut';
    unbindCut();
    clearTimeout(skipTimer);
    el.classList.remove('armed', 'cutting', 'is-cut', 'nudge');
    el.classList.add('run');
    SND.unseal();
    onCut?.();
    tip.hidden = true;
    setTimeout(() => el.classList.add('open'), 90);                        // 封盖掀开
    setTimeout(() => { SND.pageTurn(); el.classList.add('pop'); }, 560);   // 信慢慢长出来
    setTimeout(() => {
      if (phase !== 'cut') return;
      phase = 'pop';
      el.classList.add('popped');
      card.setAttribute('aria-hidden', 'false');
      card.focus({ preventScroll: true });
      skip.hidden = false;
      skip.textContent = '展开笔记';
      bindCard();
      if (!ritual) setTimeout(() => { if (phase === 'pop') openLetter(); }, 420);
    }, 1320);
  };

  /* ---------- 信出来以后：跟着鼠标轻轻转、可以拖、点一下展开 ---------- */
  const lift = (e) => {
    const r = card.getBoundingClientRect();
    const cx = Math.max(-1, Math.min(1, (e.clientX - (r.left + r.width / 2)) / (r.width / 2)));
    const cy = Math.max(-1, Math.min(1, (e.clientY - (r.top + r.height / 2)) / (r.height / 2)));
    card.style.transform =
      `translateX(-50%) perspective(900px) rotateY(${(cx * 2.6).toFixed(2)}deg) rotateX(${(-cy * 2).toFixed(2)}deg)`;
  };

  const cardDown = (e) => {
    if (phase !== 'pop' || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    drag = { x: e.clientX, y: e.clientY, dx: 0, dy: 0, moved: false };
    try { card.setPointerCapture(e.pointerId); } catch { /* 老浏览器 */ }
    card.classList.add('grabbing');
  };

  const cardMove = (e) => {
    if (!drag) return;
    drag.dx = e.clientX - drag.x;
    drag.dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(drag.dx, drag.dy) > 6) {
      drag.moved = true;
      card.classList.add('dragging');
    }
    if (!drag.moved) return;
    const lx = drag.dx * 0.5;
    const ly = drag.dy * 0.5;
    card.style.transform =
      `translate(calc(-50% + ${lx.toFixed(1)}px), ${ly.toFixed(1)}px) rotate(${(lx * 0.03).toFixed(2)}deg)`;
  };

  const cardUp = () => {
    if (!drag) return;
    const moved = drag.moved;
    drag = null;
    card.classList.remove('grabbing', 'dragging');
    if (moved) { card.style.transform = ''; return; }
    openLetter();
  };

  const bindCard = () => {
    card.addEventListener('pointerdown', cardDown);
    card.addEventListener('pointermove', cardMove);
    card.addEventListener('pointerup', cardUp);
    card.addEventListener('pointercancel', cardUp);
  };

  /* 信纸原地长成右侧抽屉：位置、比例都接着上一帧，中间不横着滑 */
  const openLetter = () => {
    if (phase !== 'pop') return;
    phase = 'gone';
    const from = card.getBoundingClientRect();
    el.classList.add('handoff');
    card.style.transition = 'opacity .12s linear';
    card.style.opacity = '0';
    document.removeEventListener('keydown', onKey, true);
    done(from);
    setTimeout(() => el.remove(), 320);
  };

  const teardown = () => {
    phase = 'gone';
    unbindCut();
    clearTimeout(skipTimer);
    document.removeEventListener('keydown', onKey, true);
    el.remove();
  };

  const down = (e) => {
    if (phase !== 'arm' || e.target.closest('button')) return;
    const c = sealBox();
    if (Math.hypot(e.clientX - c.x, e.clientY - c.y) > 92) {
      el.classList.add('nudge');
      setTimeout(() => el.classList.remove('nudge'), 460);
      return;
    }
    SND.unlock();
    cutting = true;
    startX = e.clientX;
    dir = e.clientX <= c.x ? 1 : -1;
    sealW = c.w;
    crack.style.transform = dir > 0 ? '' : 'scaleX(-1)';
    el.classList.add('cutting');
    try { el.setPointerCapture(e.pointerId); } catch { /* 老浏览器 */ }
    e.preventDefault();
  };

  const move = (e) => {
    if (!cutting || phase !== 'arm') return;
    const c = sealBox();
    if (Math.abs(e.clientY - c.y) > 62) return;   // 只认沿着封口那一条
    const dx = (e.clientX - startX) * dir;
    if (dx <= 0) { paint(0); return; }
    // 分母用按下时的宽度：刀划过时信封会微微缩小，实时量会永远差一点
    paint(dx / (sealW + 26));
  };

  const up = () => {
    if (!cutting || phase !== 'arm') return;
    cutting = false;
    el.classList.remove('cutting');
    if (cut < 1) {
      // 松手没划完：蜡会合回去，得重新来
      setTimeout(() => { if (!cutting && phase === 'arm') { beeped = 0; paint(0); } }, 160);
    }
  };

  const unbindCut = () => {
    el.removeEventListener('pointerdown', down);
    el.removeEventListener('pointermove', move);
    el.removeEventListener('pointerup', up);
    el.removeEventListener('pointercancel', up);
  };

  function onKey(e) {
    if (phase === 'pop') {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); teardown(); }
      else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); openLetter(); }
      return;
    }
    if (phase !== 'arm') return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); teardown(); return; }
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); paint(cut + 0.12); }
  }

  el.addEventListener('pointerdown', down);
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('pointermove', (e) => { if (phase === 'pop' && !drag) lift(e); });
  el.addEventListener('pointerleave', () => { if (phase === 'pop' && !drag) card.style.transform = ''; });
  document.addEventListener('keydown', onKey, true);

  skip.onclick = () => {
    if (phase === 'arm') openEnvelope();
    else if (phase === 'pop') openLetter();
  };
  skipTimer = setTimeout(() => { if (phase === 'arm') skip.hidden = false; }, 7000);

  if (!ritual) requestAnimationFrame(() => setTimeout(openEnvelope, 200));
}

/**
 * 到期胶囊：先拆，拆完（或点开信）再进笔记。
 * 划开的那一刻就记下 unsealedAt —— 看完用 Esc 关掉，也算拆过了。
 */
function unsealThenOpen(note, ctx) {
  if (!note) return;
  const id = note.id;
  const mark = () => {
    const fresh = find('notes', id);
    if (fresh && !fresh.unsealedAt) put('notes', { ...fresh, unsealedAt: Date.now() });
  };
  playUnseal(note, (from) => {
    mark();
    openNoteEditor(find('notes', id), ctx, false, { from });
  }, mark);
}

/**
 * 抽屉从一块纸长出来（FLIP）：起始矩形 = 刚被点开的信纸，
 * 结束矩形 = 右侧抽屉。位置和比例都接着算，所以不会"从侧边冒出来"。
 */
function flyFromCard(from) {
  const ov = document.getElementById('overlay');
  const sheet = ov && ov.querySelector('.sheet');
  if (!sheet || !from || !from.width) return;
  const to = sheet.getBoundingClientRect();
  if (!to.width || !to.height) return;
  sheet.classList.add('from-card');
  sheet.style.transformOrigin = '0 0';
  sheet.style.transform = `translate(${(from.left - to.left).toFixed(1)}px,${(from.top - to.top).toFixed(1)}px) scale(${(from.width / to.width).toFixed(4)},${(from.height / to.height).toFixed(4)})`;
  sheet.style.boxShadow = '0 16px 34px -20px rgba(25,23,19,.5)';
  void sheet.offsetWidth;
  requestAnimationFrame(() => {
    if (!sheet.isConnected) return;
    sheet.classList.add('from-card-run');
    sheet.style.transition = 'transform .52s cubic-bezier(.2,.86,.2,1), box-shadow .46s ease';
    sheet.style.transform = 'none';
    sheet.style.boxShadow = '';
  });
  setTimeout(() => {
    if (!sheet.isConnected) return;
    sheet.classList.remove('from-card', 'from-card-run');
    sheet.style.transform = '';
    sheet.style.transition = '';
    sheet.style.transformOrigin = '';
    sheet.style.boxShadow = '';
  }, 580);
}

function openNoteEditor(note, ctx, isNewFromCapture = false, opts = {}) {
  // 上一个编辑器可能正浮在窗口上：换笔记前先把舞台收掉，别把旧窗留在页面上
  document.querySelectorAll('.mde.is-float,.mde.is-full').forEach((el) => {
    el.dispatchEvent(new Event('mde-dispose'));
    el.remove();
  });
  document.querySelectorAll('.mde-veil').forEach((v) => v.remove());
  closeFindBars();
  document.body.classList.remove('mde-staged');
  // 封存到期、还没拆过：先拆封
  if (note && note.sealedUntil && sealMs(note.sealedUntil) <= Date.now() && !note.unsealedAt && !isNewFromCapture) {
    unsealThenOpen(note, ctx);
    return;
  }
  let current = note || makeRecord('notes', { title: '', body: '', tags: [], pinned: false });
  let tags = [...(current.tags || [])];
  let dirtyNew = !note;
  let previewOn = false;
  let mdOn = false;       // 是否处在 Markdown 源码模式
  let mdPane = null;
  let editorCleanup = () => {};   // onMount 里装配；onClose 时统一收尾

  const body = `
    ${opts.fromNote ? `<button class="note-return" id="nReturn">${icon('chevL', 13)} 回到《${esc(opts.fromNote.title || '上一则笔记')}》</button>` : ''}
    <input class="note-title-input" id="nTitle" placeholder="标题" value="${esc(current.title || '')}" data-autofocus>
    ${metaGrid(current, { seal: true })}
    <div class="note-split" data-moment-kind="note" data-moment-ref="${current.id}" data-moment-display="${esc(current.title || '一则笔记')}">
      <div class="note-main">
        <div class="tag-input" id="nTagRow" style="margin-top:0;padding-top:12px;border-top:0;border-bottom:1px solid var(--line-2);padding-bottom:12px">
          <span class="hint">标签</span>
        </div>
        <div class="note-back" id="nBack" hidden></div>
        <div class="md-hint" id="nMdHint" hidden>
          <span class="mh-dot"></span>
          <span class="mh-txt">这篇正文里有 Markdown 语法</span>
          <button type="button" class="mh-go" id="nMdHintGo">写成稿 →</button>
          <button type="button" class="mh-x" id="nMdHintX" aria-label="知道了">×</button>
        </div>
        <div style="padding-top:14px">
          <div class="note-body-input rich-input" id="nBody" contenteditable="true" role="textbox" aria-multiline="true"
            data-placeholder="开始写。输入 @ 引用一篇笔记，/ 引用日记、收藏或贴纸；右键改字号颜色，或点工具栏的 </> 写 Markdown。"></div>
          <div class="md" id="nPreview" hidden style="min-height:44vh"></div>
          <div class="mde-host" id="nMdHost" hidden></div>
        </div>
      </div>
      <aside class="note-side">
        <div class="ns-tabs" role="tablist">
          <button type="button" class="ns-tab on" data-nstab="rel">关系</button>
          <button type="button" class="ns-tab" data-nstab="toc">大纲</button>
        </div>
        <div class="note-rel" id="nRel" aria-label="关系"></div>
        <div class="note-toc" id="nToc" hidden aria-label="大纲"></div>
      </aside>
    </div>`;

  const footer = `
    <span class="hint" id="nStatus">${note ? '已保存' : '尚未保存'}</span>
    <span class="hint" id="nWords" style="margin-left:10px" title="点一下设置写作目标"></span>
    <div style="margin-left:auto;display:flex;gap:7px;align-items:center">
      <button class="btn quiet icon" id="nPin" title="置顶">${icon('pin', 16)}</button>
      <button class="btn quiet icon" id="nFind" title="在正文里查找 / 替换（⌘F）">${icon('search', 16)}</button>
      <button class="btn quiet icon" id="nHist" title="版本时光机">${icon('history', 16)}</button>
      <button class="btn quiet icon" id="nGraph" title="关系图">${icon('share', 16)}</button>
      <button class="btn quiet icon" id="nImg" title="插入图片">${icon('image', 16)}</button>
      <button class="btn quiet icon" id="nMdSrc" title="Markdown 源码（⌘/Ctrl+↩ 看效果）">${icon('code', 16)}</button>
      <button class="btn quiet icon" id="nMd" title="导出 / 打印">${icon('download', 16)}</button>
      <button class="btn quiet icon" id="nShare" title="加密分享">${icon('upload', 16)}</button>
      <button class="btn quiet icon" id="nRead" title="阅读模式">${icon('book', 16)}</button>
      <button class="btn ghost sm" id="nPrev">预览</button>
      ${note ? `<button class="btn quiet icon" id="nDel" title="删除">${icon('trash', 16)}</button>` : ''}
      <button class="btn sm" id="nDone">完成</button>
    </div>`;

  openSheet({
    title: note ? '编辑笔记' : '新建笔记',
    sub: note ? esc(relTime(note.updatedAt)) : '',
    body,
    footer,
    wide: true,
    silent: !!opts.from,
    onMount(sheet) {
      const tEl = sheet.querySelector('#nTitle');
      const bEl = sheet.querySelector('#nBody');
      const pEl = sheet.querySelector('#nPreview');
      const st = sheet.querySelector('#nStatus');
      const tagRow = sheet.querySelector('#nTagRow');
      fillRich(bEl, current.body || '');
      if (opts.highlight) {
        setTimeout(() => {
          if (!flashText(bEl, opts.highlight)) {
            tEl.classList.add('mention-flash');
            setTimeout(() => tEl.classList.remove('mention-flash'), 2000);
          }
        }, 60);
      }
      const mdHost = sheet.querySelector('#nMdHost');
      const mdBtn = sheet.querySelector('#nMdSrc');
      const mdHintEl = sheet.querySelector('#nMdHint');
      let mdHintOff = false;
      // 正文里出现 Markdown 块语法时，给一条"写成稿"的小提示，不用自己猜那个 </> 是干什么的
      const checkMdHint = debounce(() => {
        if (!mdHintEl) return;
        if (mdOn || mdHintOff) { mdHintEl.hidden = true; return; }
        const t = richToText(bEl);
        mdHintEl.hidden = !/(?:^|\n)\s{0,3}(?:#{1,6}\s|[-*+]\s|>\s|\d+[.)]\s)|\n\s*```/.test(t);
      }, 350);
      const getBody = () => (mdOn && mdPane ? mdPane.text() : richToText(bEl));
      const readMeta = bindMeta(sheet, current, () => onChange());
      const sealEl = sheet.querySelector('#mSeal');
      const pinBtn = sheet.querySelector('#nPin');
      pinBtn.style.color = current.pinned ? 'var(--accent)' : '';

      const renderTags = () => {
        tagRow.querySelectorAll('.chip, input').forEach((x) => x.remove());
        tags.forEach((t) => {
          const c = document.createElement('span');
          c.className = 'chip';
          c.style.height = '22px';
          c.innerHTML = `#${esc(t)} <span style="opacity:.5;margin-left:2px">×</span>`;
          c.style.cursor = 'pointer';
          c.onclick = () => { tags = tags.filter((x) => x !== t); renderTags(); save(); };
          tagRow.appendChild(c);
        });
        const inp = document.createElement('input');
        inp.placeholder = '添加标签，回车';
        inp.setAttribute('data-tag-input', '1');
        inp.onkeydown = (e) => {
          if (e.key === 'Enter' || e.key === ',') {
            e.preventDefault();
            const v = inp.value.trim().replace(/^#/, '');
            if (v && !tags.includes(v)) { tags.push(v); renderTags(); save(); }
            else inp.value = '';
            setTimeout(() => sheet.querySelector('[data-tag-input]')?.focus(), 0);
          }
        };
        tagRow.appendChild(inp);
      };
      renderTags();

      let refreshRel = () => {};
      const save = () => {
        const title = tEl.value.trim();
        const text = getBody();
        const m = readMeta();
        if (!title && !text.trim() && !tags.length && !m.at && !m.place && !m.people
            && !m.sealedUntil && !current.pinned) {
          if (!dirtyNew) { st.textContent = '空笔记'; }
          return;
        }
        current = put('notes', { ...current, title, body: text, tags, ...m });
        sheet.querySelector('.note-split')?.setAttribute('data-moment-display', title || '一则笔记');
        dirtyNew = false;
      };
      // persist on every keystroke (sync itself is debounced) so nothing is ever lost
      let refreshBack = () => {};
      const showSaved = debounce(() => {
        st.textContent = '已保存 · ' + new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
      }, 700);
      const words = sheet.querySelector('#nWords');
      const goalNow = () => Math.max(0, Number(current.goal) || 0);
      const countWords = () => {
        const n = getBody().replace(/\s+/g, '').length;
        const goal = goalNow();
        if (!n) { words.textContent = '0 字'; return; }
        if (!goal) {
          words.textContent = `${n} 字 · 约 ${Math.max(1, Math.round(n / 300))} 分钟`;
          return;
        }
        const pct = Math.min(100, Math.round((n / goal) * 100));
        words.innerHTML = `<span class="wgoal${n >= goal ? ' wgoal-done' : ''}"><span>${n} / ${goal} 字</span><span class="wgoal-bar"><i style="width:${pct}%"></i></span></span>`;
      };
      countWords();

      /* ---------- 版本时光机 ---------- */
      let lastRevAt = Date.now();
      let baseWords = wordsOf(getBody());
      let revTimer = 0;
      const takeRev = (why, force = false) => {
        save();
        const next = saveRev(current, why, { force });
        if (next && next !== current) current = next;
        lastRevAt = Date.now();
        baseWords = wordsOf(getBody());
      };
      const revAuto = debounce(() => {
        if (!bEl.isConnected) return;
        const o = revOpts();
        if (!o.enabled) return;
        const n = wordsOf(getBody());
        if (Date.now() - lastRevAt >= o.minutes * 60000 || Math.abs(n - baseWords) >= o.chars) takeRev('自动');
      }, 900);
      revTimer = setInterval(() => {
        if (!bEl.isConnected) { clearInterval(revTimer); return; }
        const o = revOpts();
        if (!o.enabled) return;
        if (Date.now() - lastRevAt >= o.minutes * 60000) takeRev('自动');
      }, 20000);

      const refreshPreview = debounce(() => {
        if (!previewOn) return;
        pEl.innerHTML = md(getBody());
      }, 220);
      const onChange = () => { save(); st.textContent = '…'; showSaved(); countWords(); refreshRel(); refreshToc(); refreshPreview(); checkMdHint(); revAuto(); };

      attachRichTyping(bEl, { onChange, excludeNote: current.id, paste: false });
      attachRichPaste(bEl, { onChange });
      attachRichFormat(bEl, { onChange });
      const imgResizeOff = attachImageResize(bEl, { onChange });
      let findHandle = null;
      bindMentionClicks(bEl, ctx, current);
      bindMentionClicks(pEl, ctx, current);
      setMomentInsertHandler((item, display) => {
        insertRichMention(bEl, { kind: item.kind, id: item.ref, display });
        onChange();
      });

      tEl.addEventListener('input', onChange);
      bEl.addEventListener('input', onChange);
      if (sealEl) sealEl.addEventListener('change', () => {
        onChange();
        if (sealEl.value && sealMs(sealEl.value) > Date.now()) {
          toast(`封存到 ${fmtWhen(sealEl.value)}，到期前不会出现在任何地方`);
        }
      });
      mountSelects(sheet);

      sheet.querySelector('#nReturn')?.addEventListener('click', () => {
        // 不能拿打开这一页时的那份快照回去：中间可能刚插了引用，
        // 快照里没有，一回去就"刚引用的东西没了"。按 id 重新读一次。
        const back = opts.fromNote && find('notes', opts.fromNote.id);
        handoff();
        if (back) openNoteEditor(back, ctx);
        else closeSheet(true);
      });

      pinBtn.onclick = () => {
        current = put('notes', { ...current, pinned: !current.pinned });
        dirtyNew = false;
        pinBtn.style.color = current.pinned ? 'var(--accent)' : '';
        st.textContent = current.pinned ? '已置顶' : '已取消置顶';
      };

      sheet.querySelector('#nPrev').onclick = () => {
        if (mdOn) return;
        previewOn = !previewOn;
        save();
        pEl.innerHTML = md(getBody());
        pEl.hidden = !previewOn;
        bEl.hidden = previewOn;
        sheet.querySelector('#nPrev').textContent = previewOn ? '编辑' : '预览';
        if (previewOn) mdHintEl.hidden = true;
        else { checkMdHint(); bEl.focus(); }
      };

      /* ---------- Markdown 源码模式 ----------
         一个按钮在"富文本（右键排版）"和"Markdown 源码 + 成稿"之间来回切。
         两边存的是同一份正文，切回来不会丢。 */
      const setMd = (on) => {
        if (on === mdOn) return;
        findHandle?.close(); findHandle = null;
        const prevBtn = sheet.querySelector('#nPrev');
        if (on) {
          save();
          mdOn = true;
          if (!mdPane) {
            mdPane = mountMdPane(mdHost, {
              text: current.body || '',
              ctx,
              pickImage,
              onChange,
              onWiki: (ttl) => {
                mdPane?.dispose();
                closeSheet(true);
                openNoteByTitle(ttl, ctx);
              },
            });
          } else mdPane.setText(current.body || '');
          mdHost.hidden = false;
          bEl.hidden = true;
          pEl.hidden = true;
          previewOn = false;
          prevBtn.hidden = true;
          mdBtn.classList.add('on');
          mdBtn.title = '回到富文本（右键排版）';
          if (!tocEl.hidden) renderToc();
          mdPane.focus();
        } else {
          const text = mdPane ? mdPane.text() : (current.body || '');
          mdOn = false;
          if (mdPane) {
            if (mdPane.stage() !== 'inline') mdPane.setStage('inline');
            fillRich(bEl, text);
          }
          current = put('notes', { ...current, body: text });
          mdHost.hidden = true;
          bEl.hidden = false;
          pEl.hidden = true;
          mdBtn.classList.remove('on');
          mdBtn.title = 'Markdown 源码（⌘/Ctrl+↩ 看效果）';
          prevBtn.hidden = false;
          prevBtn.textContent = '预览';
          countWords();
          refreshRel();
          renderToc();
          bEl.focus();
        }
        st.textContent = '已保存';
        checkMdHint();
      };
      mdBtn.onclick = () => setMd(!mdOn);
      sheet.querySelector('#nMdHintGo').onclick = () => setMd(true);
      sheet.querySelector('#nMdHintX').onclick = () => { mdHintOff = true; mdHintEl.hidden = true; };

      /* ---------- 查找替换 ---------- */
      const openFind = () => {
        if (mdOn && !mdPane) return;
        const exist = document.querySelector('.findbar .fb-q');
        if (exist) { exist.focus(); exist.select(); return; }
        findHandle = openFindBar({ mode: mdOn ? 'md' : 'rich', el: bEl, pane: mdPane, onChange });
      };
      sheet.querySelector('#nFind').onclick = openFind;

      /* ---------- 写作目标 ---------- */
      let goalPop = null;
      const closeGoal = () => { if (goalPop) { goalPop.remove(); goalPop = null; document.removeEventListener('pointerdown', goalOff, true); } };
      const goalOff = (e) => { if (goalPop && !goalPop.contains(e.target) && !words.contains(e.target)) closeGoal(); };
      words.onclick = () => {
        if (goalPop) { closeGoal(); return; }
        const r = words.getBoundingClientRect();
        goalPop = document.createElement('div');
        goalPop.className = 'goal-pop';
        goalPop.innerHTML = `
          <label>写满 <input type="number" min="0" max="1000000" step="50" value="${goalNow() || ''}" placeholder="800"> 字</label>
          <div class="gp-foot"><button type="button" data-gclear>清除</button><button type="button" data-gok class="btn sm">好了</button></div>`;
        document.body.appendChild(goalPop);
        goalPop.style.left = `${Math.max(8, Math.min(window.innerWidth - 220, r.left - 60))}px`;
        goalPop.style.top = `${Math.max(8, r.top - goalPop.offsetHeight - 8)}px`;
        const input = goalPop.querySelector('input');
        const apply = (v) => {
          current = put('notes', { ...current, goal: Math.max(0, Math.round(Number(v) || 0)) });
          countWords();
          closeGoal();
          toast(current.goal ? `写作目标 ${current.goal} 字` : '已清除写作目标');
        };
        goalPop.querySelector('[data-gok]').onclick = () => apply(input.value);
        goalPop.querySelector('[data-gclear]').onclick = () => apply(0);
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') { e.preventDefault(); apply(input.value); }
          if (e.key === 'Escape') { e.stopPropagation(); closeGoal(); }
        });
        setTimeout(() => { document.addEventListener('pointerdown', goalOff, true); input.focus(); input.select(); }, 0);
      };

      /* ---------- 版本时光机 ---------- */
      const openHistory = () => {
        if (mdOn && mdPane) current = put('notes', { ...current, body: mdPane.text() });
        else save();
        let opts = revOpts();
        let revs = noteRevs(current);
        let sel = revs[0] ? revs[0].id : '';
        const host = document.createElement('div');
        host.className = 'rev-modal';
        host.innerHTML = `
          <div class="rev-bg" data-rvclose></div>
          <section class="rev-card" role="dialog" aria-label="版本时光机">
            <header class="rev-head">
              <h3>时光机</h3>
              <span class="hint">${revs.length} 份快照 · 跟着这篇笔记一起存</span>
              <button class="btn quiet icon" data-rvclose aria-label="关闭">${icon('x', 15)}</button>
            </header>
            <div class="rev-wrap">
              <div class="rev-list"></div>
              <div class="rev-pv md"></div>
            </div>
            <div class="rev-opts">
              <label><input type="checkbox" id="rvOn"${opts.enabled ? ' checked' : ''}> 自动保存</label>
              <label>每 <input type="number" id="rvMin" min="1" max="240" value="${opts.minutes}"> 分钟</label>
              <label>或每 <input type="number" id="rvCh" min="20" max="10000" value="${opts.chars}"> 字</label>
              <label>最多 <input type="number" id="rvLim" min="3" max="200" value="${opts.limit}"> 份</label>
            </div>
            <div class="rev-foot">
              <button class="btn ghost sm" type="button" id="rvClear">清空历史</button>
              <button class="btn ghost sm" type="button" id="rvNow">立即存一份</button>
              <span class="hint" style="margin-left:auto">恢复前会先替当前内容存一份</span>
              <button class="btn sm" type="button" id="rvRestore" disabled>恢复这一份</button>
            </div>
          </section>`;
        document.body.appendChild(host);
        const listEl = host.querySelector('.rev-list');
        const pvEl = host.querySelector('.rev-pv');
        const restoreBtn = host.querySelector('#rvRestore');
        const stamp = (at) => new Date(at).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

        const paint = () => {
          restoreBtn.disabled = !revs.length;
          if (!revs.length) {
            listEl.innerHTML = '<p class="rev-empty">还没有快照。点「完成」时会存一份，写满设定字数也会自动存。</p>';
            pvEl.innerHTML = '<p class="rev-empty">左边选一份，这里看成稿。</p>';
            return;
          }
          listEl.innerHTML = revs.map((r) => {
            const d = revDelta(current, r);
            const delta = d > 0 ? `+${d}` : d < 0 ? `${d}` : '±0';
            return `<button class="rev-row${r.id === sel ? ' on' : ''}" type="button" data-rv="${r.id}">
              <b>${stamp(r.at)}</b>
              <small>${esc(r.why || '自动')} · ${r.words} 字 · 比现在 ${delta} 字</small>
              <em>${esc(r.title || '无标题')}</em>
            </button>`;
          }).join('');
          const one = revs.find((r) => r.id === sel) || revs[0];
          sel = one.id;
          pvEl.innerHTML = md(one.body) || '<p class="rev-empty">（这一份是空的）</p>';
        };

        listEl.addEventListener('click', (e) => {
          const b = e.target.closest('[data-rv]');
          if (!b) return;
          sel = b.dataset.rv;
          paint();
        });

        restoreBtn.onclick = () => {
          const one = revs.find((r) => r.id === sel);
          if (!one) return;
          save();
          const revsNext = pushRev(current, '恢复前') || current.revs || [];
          current = put('notes', { ...current, revs: revsNext, body: one.body, title: one.title || current.title || '' });
          tEl.value = current.title || '';
          if (mdOn && mdPane) mdPane.setText(one.body);
          else fillRich(bEl, one.body);
          lastRevAt = Date.now();
          baseWords = wordsOf(one.body);
          countWords();
          refreshToc();
          refreshRel();
          st.textContent = '已恢复';
          toast('已恢复这一份');
          host.remove();
          document.removeEventListener('keydown', onRevKey, true);
        };

        host.querySelector('#rvNow').onclick = () => {
          takeRev('手动');
          revs = noteRevs(current);
          if (revs[0]) sel = revs[0].id;
          paint();
          toast(revs.length ? '已存一份快照' : '内容没变化，不用重复存');
        };

        host.querySelector('#rvClear').onclick = async () => {
          const ok = await confirmDialog({ title: '清空这篇的历史？', body: '只删快照，不动当前正文。', confirmText: '清空', danger: true });
          if (!ok) return;
          current = clearRevs(current);
          revs = [];
          sel = '';
          paint();
          toast('历史已清空');
        };

        const syncOpts = () => {
          const o = {
            enabled: host.querySelector('#rvOn').checked,
            minutes: Number(host.querySelector('#rvMin').value) || 5,
            chars: Number(host.querySelector('#rvCh').value) || 300,
            limit: Number(host.querySelector('#rvLim').value) || 20,
          };
          setRevOpts(o);
          opts = revOpts();
        };
        ['#rvOn', '#rvMin', '#rvCh', '#rvLim'].forEach((q) => {
          host.querySelector(q).addEventListener('change', syncOpts);
        });

        const close = () => { host.remove(); document.removeEventListener('keydown', onRevKey, true); };
        const onRevKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
        document.addEventListener('keydown', onRevKey, true);
        host.querySelectorAll('[data-rvclose]').forEach((b) => { b.onclick = close; });
        paint();
      };
      sheet.querySelector('#nHist').onclick = openHistory;
      sheet.querySelector('#nGraph').onclick = () => {
        save();
        closeSheet(true);
        setTimeout(() => openRelationGraph(ctx, 'note', current.id), 140);
      };

      /* ---------- 导出 / 打印 ---------- */
      const exportBody = () => {
        if (mdOn && mdPane) return mdPane.text();
        return richToText(bEl);
      };
      const exportMd = () => {
        save();
        const text = `# ${tEl.value.trim() || '无标题'}\n\n${exportBody()}`;
        const blob = new Blob([text], { type: 'text/markdown' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `${(tEl.value.trim() || 'note').replace(/[\\/:*?"<>|]/g, '_')}.md`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
        toast('已导出 Markdown');
      };
      const makeDoc = () => noteHtml({
        title: tEl.value.trim(),
        body: exportBody(),
        tags,
        updated: current.updatedAt || Date.now(),
        created: current.createdAt || 0,
      });
      const exportHtml = () => {
        save();
        downloadHtmlFile(makeDoc(), tEl.value.trim() || 'note');
        toast('已导出自包含 HTML');
      };
      const printNow = () => {
        save();
        printDoc(makeDoc());
        toast('正在准备打印');
      };
      sheet.querySelector('#nMd').onclick = (e) => {
        const r = e.currentTarget.getBoundingClientRect();
        contextMenu({
          x: r.left - 40,
          y: Math.max(8, r.top - 8),
          items: [
            { head: '导出' },
            { label: 'Markdown 文件', icon: 'download', desc: '纯文本，带着引用 token', onClick: exportMd },
            { label: '自包含 HTML', icon: 'open', desc: '图片和样式一起打包，双击就能看', onClick: exportHtml },
            '-',
            { label: '打印 / 存为 PDF', icon: 'print', desc: '只打这一篇，不打整个应用', onClick: printNow },
          ],
        });
      };

      sheet.addEventListener('keydown', (e) => {
        if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'f') {
          e.preventDefault();
          openFind();
        }
      });

      const del = sheet.querySelector('#nDel');
      if (del) del.onclick = async () => {
        const ok = await confirmDialog({ title: '删除这则笔记？', body: '删除会立即同步到云端，无法撤销。', confirmText: '删除', danger: true });
        if (!ok) return;
        remove('notes', current.id);
        closeSheet(true);
        toast('已删除');
        ctx.rerender();
      };

      const backEl = sheet.querySelector('#nBack');
      const renderBack = () => {
        const title = (current.title || '').trim();
        const needle = title ? `[[${title}]]` : '';
        const hits = needle
          ? visibleNotes().filter((n) => n.id !== current.id && (n.body || '').includes(needle))
          : [];
        backEl.hidden = !hits.length;
        if (!hits.length) { backEl.innerHTML = ''; return; }
        backEl.innerHTML = `<span class="nb-label">${icon('notes', 12)} 被 ${hits.length} 篇提到</span>`
          + hits.slice(0, 6).map((n) => `<button class="nb-chip" data-back="${n.id}">${esc(n.title || '无标题')}</button>`).join('');
        backEl.querySelectorAll('[data-back]').forEach((b) => b.onclick = () => {
          const target = find('notes', b.dataset.back);
          if (!target) return;
          handoff();
          closeSheet(true);
          openNoteEditor(target, ctx);
        });
      };
      refreshBack = renderBack;
      renderBack();

      /* 关系侧栏：链出 / 被引 / 未链接提及 / 同标签。
         以前只有"被 [[标题]] 提到"这一种，而且藏在正文上方一行小 chips 里。 */
      const relEl = sheet.querySelector('#nRel');
      const renderRel = () => {
        const title = (current.title || '').trim();
        const bodyText = current.body || '';
        const linkTitles = [...new Set([...bodyText.matchAll(/\[\[([^[\]\n]+)\]\]/g)].map((m) => m[1].trim()).filter(Boolean))];
        const linkIds = [...new Set([...bodyText.matchAll(/@\[[^\]\n]*\]\(note:([^)@\n]+)/g)].map((m) => m[1].trim()).filter(Boolean))];
        const others = visibleNotes().filter((n) => n.id !== current.id);
        const byTitle = new Map(others.map((n) => [(n.title || '').trim(), n]));
        const byId = new Map(others.map((n) => [n.id, n]));
        const outs = [
          ...linkIds.map((id) => ({ title: (byId.get(id) || {}).title || '', note: byId.get(id) || null })),
          ...linkTitles.map((t) => ({ title: t, note: byTitle.get(t) || null })),
        ];
        const backs = title ? others.filter((n) => {
          const b = n.body || '';
          return b.includes(`[[${title}]]`) || b.includes(`(note:${current.id})`);
        }) : [];
        const mentions = title.length >= 2
          ? others.filter((n) => {
            const b = n.body || '';
            return b.includes(title) && !b.includes(`[[${title}]]`);
          })
          : [];
        const mine = new Set(current.tags || []);
        const same = mine.size
          ? others.map((n) => ({ n, shared: (n.tags || []).filter((t) => mine.has(t)) }))
            .filter((x) => x.shared.length)
            .sort((a, b) => b.shared.length - a.shared.length)
            .slice(0, 6)
          : [];

        const item = (n, meta = '') => {
          if (!n) return '';
          const excerpt = stripMd(n.body || '').replace(/\s+/g, ' ').slice(0, 38);
          return `<button class="rel-item" data-relnote="${n.id}">
            <b>${esc(n.title || '无标题')}</b>
            <small>${esc(meta || excerpt || '（空）')}</small>
          </button>`;
        };
        const outItems = outs.map(({ title: t, note }) => {
          if (note) return item(note, '已连接');
          if (!t) return '<button class="rel-item missing" disabled><b>（引用已失效）</b><small>这篇笔记不在了</small></button>';
          return `<button class="rel-item missing" data-relmake="${esc(t)}">
            <b>${esc(t)}</b><small>还没有这篇 · 点一下创建</small></button>`;
        }).join('');
        const group = (label, items, hint = '') => items
          ? `<div class="rel-group"><h4>${label}<span>${items.split('</button>').length - 1}</span></h4>${items}</div>`
          : (hint ? `<div class="rel-group"><h4>${label}<span>0</span></h4><p class="rel-none">${hint}</p></div>` : '');

        const html = `
          <div class="rel-head">${icon('notes', 13)}<span>关系</span></div>
          ${group('链出', outItems, linkTitles.length || linkIds.length ? '' : '输入 @ 选一篇笔记，或写 [[标题]]')}
          ${group('被引', backs.slice(0, 6).map((n) => item(n, '提到这篇')).join(''), '')}
          ${group('未链接提及', mentions.slice(0, 5).map((n) => item(n, '正文出现标题，但没加双链')).join(''), '')}
          ${group('同标签', same.map((x) => item(x.n, x.shared.map((t) => '#' + t).join(' '))).join(''), mine.size ? '' : '先给这篇加个标签')}
          ${!outs.length && !backs.length && !mentions.length && !same.length
            ? '<p class="rel-empty">还没有关联。<br>在正文里写 [[另一篇的标题]]，或者给它加个标签。</p>' : ''}`;
        relEl.innerHTML = html;
        relEl.querySelectorAll('[data-relnote]').forEach((b) => b.onclick = () => {
          const target = find('notes', b.dataset.relnote);
          if (!target) return;
          handoff();
          openNoteEditor(target, ctx, false, { fromNote: current });
        });
        relEl.querySelectorAll('[data-relmake]').forEach((b) => b.onclick = () => {
          handoff();
          closeSheet(true);
          openNoteByTitle(b.dataset.relmake, ctx);
        });
      };
      refreshRel = debounce(renderRel, 240);
      renderRel();

      /* ---------- 大纲 ----------
         1-6 级 # 标题、setext 标题、右键存的 <h1>-<h6> 都认；
         打字时自己刷新，点一条就把光标送到那一段，滚动时高亮当前所在标题。 */
      const tocEl = sheet.querySelector('#nToc');
      const sideTabs = [...sheet.querySelectorAll('[data-nstab]')];
      const tocTab = sheet.querySelector('[data-nstab="toc"]');
      const scroller = sheet.querySelector('.sheet-body');
      const norm = (s) => String(s || '').replace(/[*_~`#>]/g, '').replace(/\s+/g, ' ').trim();
      let tocEls = [];

      const locate = (want, nth) => {
        const hs = [...bEl.querySelectorAll('h1,h2,h3,h4,h5,h6')].filter((h) => norm(h.textContent) === want);
        if (hs[nth]) return { el: hs[nth], node: null, idx: 0 };
        let seen = 0;
        const walker = document.createTreeWalker(bEl, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode())) {
          const t = String(node.nodeValue || '');
          let at = t.indexOf(want);
          while (at >= 0) {
            if (seen === nth) return { el: node.parentElement || bEl, node, idx: at };
            seen++;
            at = t.indexOf(want, at + Math.max(1, want.length));
          }
        }
        return null;
      };

      const gotoHeading = (text, nth = 0) => {
        if (mdOn && mdPane) { mdPane.gotoHeading(text); return true; }
        const hit = locate(text, nth);
        if (!hit) { bEl.scrollIntoView({ block: 'start', behavior: 'smooth' }); return false; }
        if (hit.node) {
          const r = document.createRange();
          r.setStart(hit.node, hit.idx);
          r.collapse(true);
          const sel = window.getSelection();
          sel.removeAllRanges();
          sel.addRange(r);
          bEl.focus();
        }
        hit.el.scrollIntoView({ block: 'center', behavior: 'smooth' });
        hit.el.classList.add('toc-hit');
        setTimeout(() => hit.el.classList.remove('toc-hit'), 1500);
        return true;
      };

      const renderToc = () => {
        const hs = outlineOf(getBody());
        tocEl.innerHTML = hs.length
          ? `<div class="rel-head">${icon('notes', 13)}<span>大纲</span><em class="rel-num">${hs.length}</em></div>`
            + hs.map((h, i) => `<button class="toc-row lv-${h.level}" data-h="${esc(h.text)}" data-i="${i}" title="${esc(h.text)}">${esc(h.text)}</button>`).join('')
          : `<p class="rel-none">在正文里写 <b>## 小标题</b>（或 <b>#</b>、<b>######</b>），这里就会自动列出来。也可以在右键菜单里把一行改成"标题"。</p>`;
        tocEl.querySelectorAll('[data-h]').forEach((b) => b.onclick = () => {
          const i = Number(b.dataset.i) || 0;
          const nth = hs.slice(0, i).filter((h) => h.text === b.dataset.h).length;
          gotoHeading(b.dataset.h, nth);
          tocEl.querySelectorAll('.toc-row').forEach((x) => x.classList.toggle('on', x === b));
        });
        const pvHeads = mdOn ? [...mdHost.querySelectorAll('.mde-pv h1,.mde-pv h2,.mde-pv h3,.mde-pv h4,.mde-pv h5,.mde-pv h6')] : [];
        tocEls = hs.map((h, i) => {
          if (pvHeads.length === hs.length) return pvHeads[i];
          const nth = hs.slice(0, i).filter((x) => x.text === h.text).length;
          return locate(h.text, nth)?.el || null;
        });
        if (tocTab) {
          tocTab.innerHTML = `大纲${hs.length ? ` <i class="ns-num">${hs.length}</i>` : ''}`;
        }
      };

      const refreshToc = debounce(() => {
        const n = outlineOf(getBody()).length;
        if (tocTab) tocTab.innerHTML = `大纲${n ? ` <i class="ns-num">${n}</i>` : ''}`;
        if (!tocEl.hidden) renderToc();
      }, 320);
      refreshToc();

      sideTabs.forEach((b) => b.onclick = () => {
        sideTabs.forEach((x) => x.classList.toggle('on', x === b));
        const toc = b.dataset.nstab === 'toc';
        tocEl.hidden = !toc;
        relEl.hidden = toc;
        if (toc) renderToc();
      });

      // 滚动时点亮当前标题（Markdown 模式下也看预览那一栏）
      let spyT = 0;
      scroller?.addEventListener('scroll', () => {
        if (tocEl.hidden || !tocEls.length) return;
        clearTimeout(spyT);
        spyT = setTimeout(() => {
          const top = scroller.getBoundingClientRect().top + 90;
          let hit = -1;
          tocEls.forEach((el, i) => { if (el && el.getBoundingClientRect().top <= top) hit = i; });
          tocEl.querySelectorAll('.toc-row').forEach((row, i) => row.classList.toggle('on', i === hit));
        }, 110);
      }, { passive: true });

      /* ---------- 阅读模式 ---------- */
      const READ_KEY = 'inksime.read';
      const readOpt = () => {
        try { return { fs: 17, lw: 660, ...(JSON.parse(localStorage.getItem(READ_KEY) || '{}') || {}) }; }
        catch { return { fs: 17, lw: 660 }; }
      };
      const openReader = () => {
        save();
        const opt = readOpt();
        const host = document.createElement('div');
        host.className = 'read-wrap';
        host.innerHTML = `
          <div class="read-bg"></div>
          <article class="read-paper" style="--rfs:${opt.fs}px;--rlw:${opt.lw}px">
            <header class="read-head">
              <div class="read-kicker">${esc(fmtDateCN(isoOf(new Date(current.updatedAt || Date.now()))))}</div>
              <h1>${esc(current.title || '无标题')}</h1>
              <div class="read-meta">${(current.tags || []).map((t) => `#${esc(t)}`).join('　')}</div>
            </header>
            <div class="md read-body">${md(current.body || '')}</div>
          </article>
          <div class="read-bar">
            <button type="button" data-r="fs-">A−</button>
            <button type="button" data-r="fs+">A+</button>
            <span class="read-sep"></span>
            <button type="button" data-r="lw-">窄</button>
            <button type="button" data-r="lw+">宽</button>
            <span class="read-sep"></span>
            <button type="button" data-r="close">合上</button>
          </div>`;
        document.body.appendChild(host);
        document.body.classList.add('reading');
        const paper = host.querySelector('.read-paper');
        const saveOpt = () => {
          paper.style.setProperty('--rfs', `${opt.fs}px`);
          paper.style.setProperty('--rlw', `${opt.lw}px`);
          try { localStorage.setItem(READ_KEY, JSON.stringify(opt)); } catch { /* ignore */ }
        };
        const close = () => {
          document.removeEventListener('keydown', onKey, true);
          document.body.classList.remove('reading');
          host.remove();
        };
        const onKey = (e) => {
          if (e.key === 'Escape') { e.stopPropagation(); close(); }
        };
        document.addEventListener('keydown', onKey, true);
        host.querySelectorAll('[data-r]').forEach((b) => b.onclick = () => {
          const k = b.dataset.r;
          if (k === 'close') return close();
          if (k === 'fs-') opt.fs = Math.max(13, opt.fs - 1);
          if (k === 'fs+') opt.fs = Math.min(24, opt.fs + 1);
          if (k === 'lw-') opt.lw = Math.max(480, opt.lw - 60);
          if (k === 'lw+') opt.lw = Math.min(860, opt.lw + 60);
          saveOpt();
          SND.tick(0.015);
        });
        host.querySelector('.read-bg').onclick = close;
      };
      sheet.querySelector('#nRead').onclick = openReader;
      sheet.querySelector('#nToc')?.setAttribute('data-ready', '1');

      pEl.addEventListener('click', (e) => {
        const a = e.target.closest('[data-wiki]');
        if (!a) return;
        e.preventDefault();
        openNoteByTitle(a.dataset.wiki, ctx);
      });

      sheet.querySelector('#nImg').onclick = async () => {
        const data = await pickImage();
        if (!data) return;
        insertRichImage(bEl, data);
        onChange();
        toast('图片已插入（已压缩到约 1100px 宽）');
      };

      sheet.querySelector('#nShare').onclick = async () => {
        save();
        const pass = await askPassphrase();
        if (!pass) return;
        const tEl2 = sheet.querySelector('#nTitle');
        const bEl2 = sheet.querySelector('#nBody');
        const html = await buildShareHtml({
          title: tEl2.value.trim() || '一条记录',
          body: getBody(),
          passphrase: pass,
        });
        downloadShare(html, tEl2.value.trim() || '一条记录');
        toast('已生成分享文件，口令请另外发给对方');
      };

      // 换到另一篇之前：走一遍和关闭一样的收尾（存快照、停计时器、收浮窗与查找条）
      const handoff = () => { editorCleanup(); };

      editorCleanup = () => {
        clearInterval(revTimer);
        findHandle?.close();
        closeGoal();
        imgResizeOff?.();
        try { takeRev('关闭时'); } catch { /* 正文已经拿不到了就算了 */ }
        mdPane?.dispose();
      };

      sheet.querySelector('#nDone').onclick = () => {
        save();
        editorCleanup();
        SND.saveDone();          // 扣上笔帽，把本子合起来
        closeSheet(true);
        ctx.rerender();
      };

      sheet._commit = save;
      sheet.addEventListener('keydown', (e) => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
          e.preventDefault();
          save();
          SND.saveDone();
          st.textContent = '已保存 · ' + new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
        }
      });
      setTimeout(checkMdHint, 60);
      if (isNewFromCapture) {
        bEl.focus();
        const r = document.createRange();
        r.selectNodeContents(bEl);
        r.collapse(false);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(r);
      }
    },
    onClose() {
      setMomentInsertHandler(null);
      editorCleanup();
      if (!current.title && !(current.body || '').trim() && !(current.tags || []).length && !current.pinned) {
        // opened, typed nothing, closed — don't leave a ghost record behind
        remove('notes', current.id);
      }
      ctx.rerender();
    },
  });

  // 从一颗信里点开的：让抽屉从信纸那一块长出来，而不是从右边滑进来
  if (opts.from) flyFromCard(opts.from);
}

const NOTE_TPL = [
  { id: 'blank', name: '空白', hint: '', body: '' },
  { id: 'meeting', name: '会议记录', hint: '议题 · 结论 · 待办', body: '## 议题\n\n- \n\n## 结论\n\n\n## 待办\n\n- [ ] ' },
  { id: 'weekly', name: '周报', hint: '完成 · 问题 · 下周', body: '## 本周完成\n\n- \n\n## 遇到的问题\n\n- \n\n## 下周计划\n\n- ' },
  { id: 'book', name: '读书笔记', hint: '摘录 · 想法', body: '## 书名 / 作者\n\n\n## 一句话总结\n\n\n## 摘录\n\n> \n\n## 我的想法\n\n' },
  { id: 'retro', name: '复盘', hint: '发生了什么 · 下次怎么做', body: '## 发生了什么\n\n\n## 做得好的\n\n- \n\n## 可以更好\n\n- \n\n## 下次怎么做\n\n- ' },
  { id: 'idea', name: '点子', hint: '问题 · 想法 · 下一步', body: '## 问题\n\n\n## 想法\n\n\n## 下一步\n\n- ' },
];

function openNoteTemplates(ctx) {
  openSheet({
    title: '新建笔记',
    sub: '先选个骨架，或者从空白开始',
    body: `<div class="ntpl-grid">
      ${NOTE_TPL.map((t, i) => `
        <button class="ntpl" data-t="${t.id}"${i === 0 ? ' data-autofocus' : ''}>
          <b>${t.name}</b>
          <small>${t.hint || '一张白纸'}</small>
        </button>`).join('')}
    </div>`,
    onMount(sheet) {
      sheet.querySelectorAll('[data-t]').forEach((b) => b.onclick = () => {
        const tpl = NOTE_TPL.find((t) => t.id === b.dataset.t) || NOTE_TPL[0];
        closeSheet(true);
        const rec = put('notes', makeRecord('notes', { title: '', body: tpl.body, tags: [], pinned: false }));
        openNoteEditor(rec, ctx);
      });
    },
  });
}

/* ============================== TODOS ============================== */
/** 一句话快记：前缀 ! / !! 定优先级，结尾带「明天」「下周三」定日期。 */
const DOW_CN = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0 };

function parseTodoInput(raw) {
  let text = String(raw || '').trim();
  let priority = 0;
  if (text.startsWith('!!')) { priority = 1; text = text.slice(2).trim(); }
  else if (text.startsWith('!')) { priority = 2; text = text.slice(1).trim(); }

  const today = todayISO();
  let due = '';
  let label = '';

  const rel = text.match(/(今天|今日|明天|明日|后天|大后天)$/);
  if (rel) {
    const w = rel[1];
    due = w.includes('今') ? today
      : (w === '明天' || w === '明日') ? addDays(today, 1)
        : w === '后天' ? addDays(today, 2) : addDays(today, 3);
    label = w;
    text = text.slice(0, -w.length).trim();
  } else {
    const wk = text.match(/(下)?(?:周|星期)([一二三四五六日天])$/);
    const target = wk && DOW_CN[wk[2]];
    if (wk && target != null) {
      const cur = parseISO(today).getDay();
      let delta = (target - cur + 7) % 7;
      if (wk[1]) delta += 7;
      due = addDays(today, delta);
      label = `${wk[1] || ''}周${wk[2]}`;
      text = text.slice(0, -wk[0].length).trim();
    }
  }
  return { title: text, due, priority, label };
}

let doneExpanded = false;

export function renderTodos(ctx) {
  const all = list('todos');
  const open = all.filter((t) => t.status !== 'done');
  const today = todayISO();
  const sink = (arr) => arr.slice().sort((a, b) => (todoWaiting(a) ? 1 : 0) - (todoWaiting(b) ? 1 : 0));
  const overdue = sink(open.filter((t) => t.due && t.due < today).sort((a, b) => (a.due < b.due ? -1 : 1)));
  const dueToday = sink(open.filter((t) => t.due === today).sort((a, b) => (b.priority || 0) - (a.priority || 0)));
  const upcoming = sink(open.filter((t) => t.due && t.due > today).sort((a, b) => (a.due < b.due ? -1 : 1)));
  const someday = sink(open.filter((t) => !t.due).sort((a, b) => (b.priority || 0) - (a.priority || 0)));
  const done = all.filter((t) => t.status === 'done').sort((a, b) => (b.doneAt || b.updatedAt || 0) - (a.doneAt || a.updatedAt || 0));

  const row = (t) => {
    const prog = todoProgress(t);
    const wait = todoWaiting(t);
    const locked = !!(prog && prog.done < prog.total && t.status !== 'done') || !!wait;
    return `
    <div class="todo-item ${t.status === 'done' ? 'done' : ''}">
      <div class="li" data-row="${t.id}">
        <span class="check ${t.status === 'done' ? 'on' : ''} ${locked ? 'locked' : ''}" ${locked ? `title="${wait ? `等《${esc(wait.title)}》做完` : '先把子任务做完'}"` : `data-toggle="${t.id}"`}>${icon('check', 10)}</span>
        ${t.priority ? priDot(t.priority) : ''}
        ${t.repeat ? `<span class="rep" title="${t.repeat === 'daily' ? '每天' : t.repeat === 'weekly' ? '每周' : '每月'}重复">↻</span>` : ''}
        <div class="li-main">
          <span class="li-title">${esc(t.title || '未命名')}${prog ? `<span class="subprog" title="${prog.done}/${prog.total} 个子任务">${prog.done}/${prog.total}</span>` : ''}${wait ? `<span class="subprog wait" title="等《${esc(wait.title)}》做完">等《${esc(wait.title.slice(0, 10))}》</span>` : ''}</span>
          ${(t.due || t.at || t.note || t.place || t.people || t.est) ? `<span class="li-sub">${t.due ? `<span class="${t.due < today && t.status !== 'done' ? 'accent' : ''}">${esc(relDay(t.due))}</span>` : ''}${t.at ? `${t.due ? ' · ' : ''}${esc(fmtWhen(t.at))}` : ''}${t.place ? ` · ${esc(t.place)}` : ''}${t.people ? ` · 与 ${esc(t.people)}` : ''}${t.note ? ` · ${esc(t.note.slice(0, 32))}` : ''}</span>` : ''}
        </div>
        ${t.est ? `<span class="est" title="预计 ${t.est} 分钟">${fmtMins(t.est)}</span>` : ''}
        ${t.actual ? `<span class="actual" title="实际 ${t.actual} 分钟">${fmtMins(t.actual)}</span>` : ''}
        <button class="btn quiet icon" data-edit="${t.id}" title="编辑">${icon('edit', 15)}</button>
      </div>
      ${prog ? `<div class="subs">${t.subtasks.map((s) => `
        <div class="sub-row ${s.done ? 'done' : ''}" data-sub="${s.id}">
          <span class="check sm ${s.done ? 'on' : ''}" data-parent="${t.id}" data-subtoggle="${s.id}">${icon('check', 8)}</span>
          <span class="sub-text">${esc(s.text)}</span>
        </div>`).join('')}
        ${prog.done < prog.total ? `<button class="sub-all" data-suball="${t.id}">全部完成子任务</button>` : ''}
      </div>` : ''}
    </div>`;
  };

  const section = (title, items, hint) => items.length ? `
    <section class="card" style="margin-bottom:16px">
      <div class="card-head"><h3>${esc(title)}</h3><span class="more">${items.length}</span></div>
      <div class="list">${items.map(row).join('')}</div>
    </section>` : (hint ? '' : '');

  const html = `
    ${head('Tasks · 把事做完', '待办',
      `<div class="seg" style="margin-right:6px">
         <button type="button" data-tv="list" class="${todoView === 'list' ? 'on' : ''}">列表</button>
         <button type="button" data-tv="quad" class="${todoView === 'quad' ? 'on' : ''}">四象限</button>
       </div>
       <span class="hint">${open.length} 项未完成 · ${done.length} 项已归档</span>
       <button class="btn sm" data-act="new">${icon('plus', 15)} 新待办</button>`)}

    <div class="capture split">
      <input id="tInput" placeholder="要做的事… 回车添加" data-autofocus aria-label="新待办">
      <input type="date" id="tDue" class="boxed" style="width:132px;height:32px;font-size:12px;border-color:var(--line);border-bottom:1px solid var(--line)" aria-label="截止日期">
      <div style="width:92px;flex:0 0 auto">${uiSelect({
        id: 'tPri', value: '0', cls: 'sm boxed',
        options: [{ value: '0', label: '普通' }, { value: '1', label: '重要' }, { value: '2', label: '紧急' }],
      })}</div>
      <button class="btn sm" id="tGo">添加</button>
    </div>
    <div class="hint capture-hint" id="tHint" aria-live="polite"></div>

    ${todoView === 'quad' ? (() => {
      const qOf = (t) => {
        const urgent = !!t.due && t.due <= addDays(today, 1);
        const important = (t.priority || 0) >= 1;
        return `${important ? 'i' : ''}${urgent ? 'u' : ''}` || 'n';
      };
      const groups = { iu: [], i: [], u: [], n: [] };
      open.forEach((t) => groups[qOf(t)].push(t));
      const Q = [
        { k: 'iu', h: '重要 · 紧急', sub: '现在做', hint: '拖到这里：优先级变紧急，截止今天' },
        { k: 'i', h: '重要 · 不紧急', sub: '排进日程', hint: '拖到这里：重要，截止一周后' },
        { k: 'u', h: '紧急 · 不重要', sub: '快点处理', hint: '拖到这里：普通优先级，截止今天' },
        { k: 'n', h: '都不', sub: '可以扔掉', hint: '拖到这里：普通优先级，去掉截止' },
      ];
      return `<div class="quad">${Q.map((q) => `<section class="quad-cell q-${q.k}" data-q="${q.k}">
        <header><b>${q.h}</b><span>${q.sub}</span><i>${groups[q.k].length}</i></header>
        <div class="quad-list" data-qdrop="${q.k}">
          ${groups[q.k].map((t) => `<button type="button" class="quad-card" draggable="true" data-qid="${t.id}">
            <span>${esc(t.title || '未命名')}</span>
            ${t.due ? `<em>${esc(String(t.due).slice(5))}</em>` : ''}
          </button>`).join('') || `<p class="quad-empty">${q.hint}</p>`}
        </div>
      </section>`).join('')}</div>`;
    })() : `
    ${section('已逾期', overdue)}
    ${section('今天', dueToday)}
    ${section('接下来', upcoming)}
    ${section('随时', someday)}
    ${!open.length ? emptyState('清单是空的。享受这一刻。', `<button class="btn sm" data-act="new">添加第一项</button>`) : ''}`}

    ${done.length ? `<section class="card" style="margin-top:16px">
      <div class="card-head"><h3>已完成</h3>
        <span class="more">${done.length}</span>
        ${done.length > 8 ? `<button class="more" id="doneMore" style="margin-left:12px;background:none;border:0;font:inherit">${doneExpanded ? '收起' : '展开全部'}</button>` : ''}
      </div>
      <div class="list">${(doneExpanded ? done : done.slice(0, 8)).map(row).join('')}</div>
    </section>` : ''}`;

  return {
    html,
    bind(root) {
      root.querySelectorAll('[data-tv]').forEach((b) => b.onclick = () => {
        todoView = b.dataset.tv;
        ctx.rerender();
      });
      /* 四象限：拖一张到别的格子，就等于改它的优先级和截止 */
      let qid = '';
      root.querySelectorAll('[data-qid]').forEach((card) => {
        card.addEventListener('dragstart', (e) => {
          qid = card.dataset.qid;
          e.dataTransfer.effectAllowed = 'move';
          try { e.dataTransfer.setData('text/plain', qid); } catch { /* ignore */ }
          card.classList.add('dragging');
        });
        card.addEventListener('dragend', () => { card.classList.remove('dragging'); qid = ''; });
        card.onclick = () => {
          const t = find('todos', card.dataset.qid);
          if (t) openTodoEditor(t, ctx);
        };
      });
      root.querySelectorAll('[data-qdrop]').forEach((zone) => {
        zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('over'); });
        zone.addEventListener('dragleave', () => zone.classList.remove('over'));
        zone.addEventListener('drop', (e) => {
          e.preventDefault();
          zone.classList.remove('over');
          const t = find('todos', qid || e.dataTransfer.getData('text/plain'));
          if (!t) return;
          const q = zone.dataset.qdrop;
          const due = q === 'iu' || q === 'u' ? todayISO() : q === 'i' ? addDays(todayISO(), 7) : '';
          put('todos', { ...t, priority: q === 'iu' || q === 'i' ? 2 : 0, due });
          SND.tick();
          ctx.rerender();
        });
      });

      const input = root.querySelector('#tInput');
      const hint = root.querySelector('#tHint');
      const showHint = () => {
        const p = parseTodoInput(input.value);
        const bits = [];
        if (p.label) bits.push(p.label);
        if (p.priority === 2) bits.push('紧急');
        if (p.priority === 1) bits.push('重要');
        hint.textContent = bits.length ? `会被记成：${bits.join(' · ')}` : '';
        hint.classList.toggle('on', bits.length > 0);
      };
      const add = () => {
        const raw = input.value.trim();
        if (!raw) return input.focus();
        const p = parseTodoInput(raw);
        const title = p.title || raw;
        put('todos', makeRecord('todos', {
          title,
          status: 'todo',
          priority: p.priority || Number(root.querySelector('#tPri').value) || 0,
          due: p.due || root.querySelector('#tDue').value || '',
          note: '',
        }));
        ctx.rerender();
        root.querySelector('#tInput')?.focus();
      };
      mountSelects(root);
      root.querySelector('#tGo').onclick = add;
      input.addEventListener('input', showHint);
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
      const more = root.querySelector('#doneMore');
      if (more) more.onclick = () => { doneExpanded = !doneExpanded; ctx.rerender(); };

      root.querySelectorAll('[data-toggle]').forEach((c) => c.onclick = async (e) => {
        e.stopPropagation();
        await finishTodo(find('todos', c.dataset.toggle), { onDone: () => ctx.rerender() });
      });
      root.querySelectorAll('[data-subtoggle]').forEach((c) => c.onclick = async (e) => {
        e.stopPropagation();
        const updated = toggleSubtask(c.dataset.parent, c.dataset.subtoggle);
        if (!updated) return;
        const prog = todoProgress(updated);
        if (!prog) return ctx.rerender();
        if (prog.done < prog.total && updated.status === 'done') {
          put('todos', { ...updated, status: 'todo', doneAt: null });
          ctx.rerender();
          return;
        }
        if (prog.done === prog.total && updated.status !== 'done') {
          const r = await finishTodo(updated, { onDone: () => ctx.rerender() });
          if (!r) ctx.rerender();
          return;
        }
        ctx.rerender();
      });
      root.querySelectorAll('[data-suball]').forEach((b) => b.onclick = async (e) => {
        e.stopPropagation();
        const t = find('todos', b.dataset.suball);
        if (!t) return;
        const updated = put('todos', { ...t, subtasks: (t.subtasks || []).map((s) => ({ ...s, done: true })) });
        const r = await finishTodo(updated, { onDone: () => ctx.rerender() });
        if (!r) ctx.rerender();
      });
      root.querySelectorAll('[data-edit]').forEach((b) => {
        b.onclick = (e) => { e.stopPropagation(); openTodoEditor(find('todos', b.dataset.edit), ctx); };
      });
      root.querySelector('[data-act="new"]')?.addEventListener('click', () => openTodoEditor(null, ctx));
    },
  };
}

let todoView = 'list';

function openTodoEditor(todo, ctx) {
  const cur = todo || makeRecord('todos', { title: '', status: 'todo', priority: 0, due: '', note: '' });
  let subs = (cur.subtasks || []).map((s) => ({ ...s }));
  const subId = () => 'sub' + Math.random().toString(36).slice(2, 9);
  openSheet({
    title: todo ? '编辑待办' : '新待办',
    body: `
      <label class="field"><span class="lab">内容</span>
        <input class="input" id="dTitle" value="${esc(cur.title || '')}" data-autofocus placeholder="要做的事"></label>
      <div class="grid cols-2" style="gap:0 16px">
        <div class="field"><span class="lab">截止日期</span>
          <input class="input" type="date" id="dDue" value="${esc(cur.due || '')}"></div>
        <div class="field"><span class="lab">重复</span>
          ${uiSelect({ id: 'dRepeat', value: cur.repeat || '', options: [
            { value: '', label: '不重复' }, { value: 'daily', label: '每天' },
            { value: 'weekly', label: '每周' }, { value: 'monthly', label: '每月' },
          ] })}</div>
        <div class="field"><span class="lab">优先级</span>
          ${uiSelect({ id: 'dPri', value: String(cur.priority || 0), options: [
            { value: '0', label: '普通' }, { value: '1', label: '重要' }, { value: '2', label: '紧急' },
          ] })}</div>
        <label class="field"><span class="lab">预计用时（分钟）</span>
          <input class="input" id="dEst" type="number" min="0" step="5" value="${cur.est || ''}" placeholder="比如 30"></label>
        <div class="field"><span class="lab">等谁做完</span>
          ${uiSelect({ id: 'dAfter', value: cur.after || '', options: [
            { value: '', label: '不等，随时能做' },
            ...list('todos').filter((t) => t.id !== cur.id && t.status !== 'done' && !wouldLoop(cur.id, t.id))
              .map((t) => ({ value: t.id, label: String(t.title || '未命名').slice(0, 18) })),
          ] })}</div>
        ${todo && (todo.status === 'done' || todo.actual) ? `<label class="field"><span class="lab">实际用时（分钟）</span>
          <input class="input" id="dActual" type="number" min="0" step="5" value="${cur.actual || ''}" placeholder="完成时记的"></label>` : ''}
      </div>
      <div class="field"><span class="lab">子任务 <span class="dim" id="dSubCount"></span></span>
        <div class="sub-edit" id="dSubs"></div>
        <input class="input" id="dSubNew" placeholder="加一条子任务，回车（比如：查资料）">
      </div>
      ${metaGrid(cur)}
      <label class="field"><span class="lab">备注</span>
        <textarea class="textarea" id="dNote" rows="3">${esc(cur.note || '')}</textarea></label>`,
    footer: `${todo ? `<button class="btn quiet icon" id="dDel" title="删除">${icon('trash', 16)}</button>
        <button class="btn quiet icon" id="dGraph" title="关系图">${icon('share', 16)}</button>` : '<span></span>'}
      <button class="btn sm" id="dSave" style="margin-left:auto">保存</button>`,
    onMount(sheet) {
      const readMeta = bindMeta(sheet, cur);
      mountSelects(sheet);
      const listEl = sheet.querySelector('#dSubs');
      const countEl = sheet.querySelector('#dSubCount');

      const renderSubs = () => {
        countEl.textContent = subs.length ? `${subs.filter((s) => s.done).length}/${subs.length}` : '';
        listEl.innerHTML = subs.length ? subs.map((s) => `
          <div class="sub-edit-row" data-sid="${s.id}">
            <span class="check sm ${s.done ? 'on' : ''}" data-sdone>${icon('check', 8)}</span>
            <input class="sub-edit-text" value="${esc(s.text)}" aria-label="子任务">
            <button class="btn quiet icon" data-sdel title="删掉">${icon('x', 12)}</button>
          </div>`).join('') : '<p class="hint" style="margin:4px 0 8px">还没有子任务。拆小一点，完成率会高很多。</p>';
        listEl.querySelectorAll('[data-sid]').forEach((r) => {
          const s = subs.find((x) => x.id === r.dataset.sid);
          if (!s) return;
          r.querySelector('[data-sdone]').onclick = () => {
            s.done = !s.done;
            renderSubs();
          };
          r.querySelector('.sub-edit-text').oninput = (e) => { s.text = e.target.value; };
          r.querySelector('[data-sdel]').onclick = () => {
            subs = subs.filter((x) => x.id !== s.id);
            renderSubs();
          };
        });
      };
      renderSubs();

      const newEl = sheet.querySelector('#dSubNew');
      const addSub = () => {
        const v = newEl.value.trim();
        if (!v) return;
        subs.push({ id: subId(), text: v, done: false });
        newEl.value = '';
        renderSubs();
        newEl.focus();
      };
      newEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addSub(); } });

      sheet.querySelector('#dSave').onclick = () => {
        const title = sheet.querySelector('#dTitle').value.trim();
        if (!title) return toast('内容不能为空', 'err');
        const est = Math.max(0, Math.round(Number(sheet.querySelector('#dEst').value) || 0));
        const actualEl = sheet.querySelector('#dActual');
        const actual = actualEl ? Math.max(0, Math.round(Number(actualEl.value) || 0)) : (cur.actual || 0);
        const nextSubs = subs.filter((s) => s.text.trim()).map((s) => ({ ...s, text: s.text.trim() }));
        const reopen = cur.status === 'done' && nextSubs.some((s) => !s.done);
        put('todos', {
          ...cur,
          title,
          due: sheet.querySelector('#dDue').value || '',
          priority: Number(sheet.querySelector('#dPri').value) || 0,
          after: sheet.querySelector('#dAfter')?.value || '',
          repeat: sheet.querySelector('#dRepeat').value || '',
          note: sheet.querySelector('#dNote').value,
          est,
          actual,
          subtasks: nextSubs,
          ...(reopen ? { status: 'todo', doneAt: null } : {}),
          ...readMeta(),
        });
        closeSheet(true); ctx.rerender();
      };
      sheet.querySelector('#dGraph')?.addEventListener('click', () => {
        sheet.querySelector('#dSave')?.click();
        setTimeout(() => openRelationGraph(ctx, 'todo', cur.id), 220);
      });
      const del = sheet.querySelector('#dDel');
      if (del) del.onclick = async () => {
        if (!await confirmDialog({ title: '删除这项待办？', confirmText: '删除', danger: true })) return;
        remove('todos', cur.id); closeSheet(true); ctx.rerender();
      };
    },
  });
}

/* ============================== JOURNAL ============================== */
let jDate = null;
let jCursor = null;
let jKeyHandler = null;   // 每次重绘会重新绑定，必须先摘掉旧的，否则一次按键会跳好几天

function monthMatrix(y, m) {
  const first = new Date(y, m, 1);
  const cells = [];
  for (let i = 0; i < first.getDay(); i++) cells.push(null);
  const days = new Date(y, m + 1, 0).getDate();
  for (let d = 1; d <= days; d++) cells.push(isoOf(new Date(y, m, d)));
  while (cells.length % 7) cells.push(null);
  return cells;
}

export function renderJournal(ctx) {
  if (!jDate) jDate = todayISO();
  if (!jCursor) { const d = parseISO(jDate); jCursor = { y: d.getFullYear(), m: d.getMonth() }; }
  const entry = journalFor(jDate);
  const cells = monthMatrix(jCursor.y, jCursor.m);
  const byDate = new Map(list('journal').map((j) => [j.date, j]));
  const d = parseISO(jDate);
  const daysWithEntries = list('journal').filter((j) => (j.body || '').trim()).length;
  const lunar = lunarLabel(jDate);
  const terms = monthTerms(jCursor.y, jCursor.m + 1);
  const past = [];
  for (let k = 1; k <= 4; k++) {
    const y = Number(jDate.slice(0, 4)) - k;
    let iso = `${y}${jDate.slice(4)}`;
    if (iso.slice(5) === '02-29' && new Date(y, 1, 29).getMonth() !== 1) iso = `${y}-02-28`;
    const e = journalFor(iso);
    if (e && (e.body || '').trim()) past.push({ iso, y, e });
  }

  const html = `
    ${head('Journal · 一天一页', '日记',
      `<span class="hint">共 ${daysWithEntries} 天 · 连续 ${writingStreak()} 天</span>
       <button class="btn ghost sm" id="bookletBtn">装订</button>
       <button class="btn ghost sm" data-act="today">回到今天</button>`)}

    <div class="journal-grid">
      <div class="panel" style="padding:16px">
        <div class="cal-head">
          <button class="btn quiet icon" id="prevM" aria-label="上个月">${icon('chevL', 15)}</button>
          <span class="m">${jCursor.y} 年 ${jCursor.m + 1} 月</span>
          <button class="btn quiet icon" id="nextM" style="margin-left:auto" aria-label="下个月">${icon('chevR', 15)}</button>
        </div>
        ${terms.length ? `<div class="cal-terms">${terms.map((t) => `${t.name} ${jCursor.m + 1}/${t.day}`).join('　·　')}</div>` : ''}
        <div class="cal" id="cal">
          ${WEEK_CN.map((w) => `<div class="dow">${w}</div>`).join('')}
          ${cells.map((iso) => {
            const e = iso && byDate.get(iso);
            const has = e && (e.body || '').trim();
            const lp = iso ? lunarLabel(iso) : null;
            return `<div class="cal-cell ${!iso ? 'out' : ''} ${iso === jDate ? 'sel' : ''} ${iso === todayISO() ? 'today' : ''}" ${iso ? `data-iso="${iso}" title="${esc(lp.text)}"` : ''}>
              ${iso ? Number(iso.slice(-2)) : ''}
              ${has ? `<span class="dot ${e.mood ? 'm' + e.mood : ''}"></span>` : ''}
            </div>`;
          }).join('')}
        </div>
        <div class="hint" style="margin-top:14px;padding-top:12px;border-top:1px solid var(--line-2);display:flex;gap:10px;align-items:center">
          <span class="dot" style="width:4px;height:4px;border-radius:50%;background:var(--accent);display:inline-block"></span>
          有记录的日子会留下一个点
        </div>
      </div>

      <div class="panel" style="padding:20px 22px">
        <div class="j-meta">
          <span class="j-date">${fmtDateCN(jDate)}</span>
          <span class="hint">${WEEK_FULL[d.getDay()]}</span>
          ${lunar ? `<span class="j-lunar" title="${esc(lunar.text)}">${esc(lunar.text)}</span>` : ''}
          ${(() => {
            const diff = diffDays(todayISO(), jDate);
            const word = diff === 0 ? '今天' : diff === -1 ? '昨天' : diff === 1 ? '明天' : '';
            return word ? `<span class="j-rel">${word}</span>` : '';
          })()}
          <div class="moods" style="margin-left:auto">
            ${[1, 2, 3, 4, 5].map((n) => `<button class="mood ${entry?.mood === n ? 'on' : ''}" data-mood="${n}" title="${MOOD_TITLE[n]}">${MOODS[n]}</button>`).join('')}
          </div>
        </div>
        <div class="j-extra">
          <div class="fx"><span class="lab">时间</span>
            <input class="input" type="time" step="1" id="jTime" value="${esc(entry?.time || '')}"></div>
          <div class="fx"><span class="lab">天气</span>
            ${uiSelect({ id: 'jWeather', value: entry?.weather || '', options: WEATHERS, cls: 'sm' })}</div>
          <div class="fx"><span class="lab">地点</span>
            <input class="input" id="jPlace" value="${esc(entry?.place || '')}" placeholder="在哪"></div>
          <div class="fx"><span class="lab">和谁</span>
            <input class="input" id="jPeople" value="${esc(entry?.people || '')}" placeholder="和谁"></div>
        </div>
        <div class="j-prompt">
          <span class="jp-q">${esc(S.vault.settings?.journalPrompt || dailyPrompt(jDate))}</span>
          <button class="mini" id="jpEdit">改</button>
        </div>
        <div class="j-tools">
          <button class="mini" id="jMd">${icon('code', 12)} Markdown</button>
          <span class="hint">右键可改字号颜色；Markdown 左边写、右边实时成稿</span>
        </div>
        <div class="j-input rich-input" id="jBody" contenteditable="true" role="textbox" aria-multiline="true" data-placeholder="从这里往下写… 输入 /n 引用笔记" data-moment-kind="journal" data-moment-ref="${jDate}" data-moment-display="${esc(jDate)} 的日记"></div>
        <div class="mde-host" id="jMdHost" hidden></div>
        ${past.length ? `<div class="j-past">
          <div class="jp-head">往年今日 <span>${past.length}</span></div>
          ${past.map(({ iso, y, e }) => `<div class="jp-row">
            <b>${y}</b>
            <span class="jp-text">${esc(stripMd(e.body).replace(/\s+/g, ' ').slice(0, 76))}${stripMd(e.body).length > 76 ? '…' : ''}</span>
            <button class="mini" data-past="${iso}">读</button>
            <button class="mini" data-quote="${iso}">引用</button>
          </div>`).join('')}
        </div>` : ''}
        <div style="display:flex;align-items:center;gap:10px;margin-top:14px;padding-top:12px;border-top:1px solid var(--line-2)">
          <span class="hint" id="jCount">${(entry?.body || '').length} 字</span>
          <span class="hint" style="opacity:.7">← → 换一天</span>
          <span class="hint" id="jSaved" style="margin-left:auto"></span>
        </div>
      </div>
    </div>`;

  return {
    html,
    bind(root) {
      root.querySelectorAll('.cal-cell[data-iso]').forEach((c) => c.onclick = () => {
        jDate = c.dataset.iso;
        const dd = parseISO(jDate);
        jCursor = { y: dd.getFullYear(), m: dd.getMonth() };
        ctx.rerender();
      });
      root.querySelectorAll('[data-past]').forEach((b) => b.onclick = () => {
        jDate = b.dataset.past;
        const dd = parseISO(jDate);
        jCursor = { y: dd.getFullYear(), m: dd.getMonth() };
        ctx.rerender();
      });
      root.querySelectorAll('[data-quote]').forEach((b) => b.onclick = () => {
        const src = journalFor(b.dataset.quote);
        if (!src || !(src.body || '').trim()) return;
        const snip = stripMd(src.body).replace(/\s+/g, ' ').trim().slice(0, 90);
        const cur = journalFor(jDate);
        const body = `${(cur?.body || '').replace(/\s+$/, '')}${cur?.body ? '\n\n' : ''}> ${b.dataset.quote.slice(0, 4)} 年的今天：${snip}`;
        upsertJournal(jDate, { body });
        toast('已引用到这一天');
        ctx.rerender();
      });
      root.querySelector('#prevM').onclick = () => {
        jCursor = jCursor.m === 0 ? { y: jCursor.y - 1, m: 11 } : { y: jCursor.y, m: jCursor.m - 1 };
        ctx.rerender();
      };
      root.querySelector('#nextM').onclick = () => {
        jCursor = jCursor.m === 11 ? { y: jCursor.y + 1, m: 0 } : { y: jCursor.y, m: jCursor.m + 1 };
        ctx.rerender();
      };
      root.querySelector('#bookletBtn').onclick = () => ctx.go('#/booklet');
      root.querySelector('[data-act="today"]').onclick = () => {
        jDate = todayISO();
        const dd = parseISO(jDate);
        jCursor = { y: dd.getFullYear(), m: dd.getMonth() };
        ctx.rerender();
      };
      root.querySelector('#jpEdit').onclick = () => {
        openSheet({
          title: '日记提示语',
          narrow: true,
          sub: '留空就每天自动换一句',
          body: `<label class="field" style="margin:0"><span class="lab">每天写日记时问自己</span>
            <input class="input" id="jpInput" value="${esc(S.vault.settings?.journalPrompt || '')}"
              placeholder="${esc(dailyPrompt(todayISO()))}" data-autofocus></label>`,
          footer: `<span class="hint">固定一句能帮你想起来要写什么</span>
            <button class="btn sm" id="jpSave" style="margin-left:auto">保存</button>`,
          onMount(sheet) {
            sheet.querySelector('#jpSave').onclick = () => {
              saveSettings({ journalPrompt: sheet.querySelector('#jpInput').value.trim() });
              closeSheet(true);
              ctx.rerender();
            };
          },
        });
      };

      root.querySelectorAll('[data-mood]').forEach((b) => b.onclick = () => {
        const n = Number(b.dataset.mood);
        const cur = journalFor(jDate);
        upsertJournal(jDate, { mood: cur?.mood === n ? 0 : n });
        ctx.rerender();
      });

      mountSelects(root);
      const jTime = root.querySelector('#jTime');
      const jWeather = root.querySelector('#jWeather');
      const jPlace = root.querySelector('#jPlace');
      const jPeople = root.querySelector('#jPeople');
      const saveMeta = () => upsertJournal(jDate, {
        time: jTime.value || '',
        weather: jWeather.value || '',
        place: jPlace.value.trim(),
        people: jPeople.value.trim(),
      });
      [jTime, jWeather, jPlace, jPeople].forEach((el) => el.addEventListener('change', saveMeta));

      // ← / → 换一天：只在没有输入焦点时生效，免得抢走光标
      if (jKeyHandler) document.removeEventListener('keydown', jKeyHandler);
      const onKey = (e) => {
        const el = document.activeElement;
        if (!document.querySelector('#jBody')) {
          document.removeEventListener('keydown', onKey);
          if (jKeyHandler === onKey) jKeyHandler = null;
          return;
        }
        if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable) return;
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        if (document.querySelector('#overlay.open')) return;   // 抽屉开着时不抢方向键
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        jDate = addDays(jDate, e.key === 'ArrowLeft' ? -1 : 1);
        const dd = parseISO(jDate);
        jCursor = { y: dd.getFullYear(), m: dd.getMonth() };
        SND.tick(0.02);
        ctx.rerender();
      };
      jKeyHandler = onKey;
      document.addEventListener('keydown', onKey);

      const ta = root.querySelector('#jBody');
      const count = root.querySelector('#jCount');
      const saved = root.querySelector('#jSaved');
      const jMdHost = root.querySelector('#jMdHost');
      const jMdBtn = root.querySelector('#jMd');
      let jMdOn = false;
      let jPane = null;
      fillRich(ta, entry?.body || '');
      const getBody = () => (jMdOn && jPane ? jPane.text() : richToText(ta));
      const markSaved = debounce(() => { saved.textContent = '已保存'; }, 700);
      const onBody = () => {
        const text = getBody();
        count.textContent = `${text.length} 字`;
        saved.textContent = '…';
        // write through immediately: a mood click or a re-render must never swallow text
        upsertJournal(jDate, { body: text });
        markSaved();
        const cell = document.querySelector(`.cal-cell[data-iso="${jDate}"]`);
        if (cell && text.trim() && !cell.querySelector('.dot')) {
          const dot = document.createElement('span');
          dot.className = 'dot';
          cell.appendChild(dot);
        }
      };

      /* 日记也支持 Markdown 源码 / 右键排版，和笔记用同一套面板。 */
      const setJournalMd = (on) => {
        if (on === jMdOn) return;
        if (on) {
          onBody();
          const text = journalFor(jDate)?.body || entry?.body || '';
          jMdOn = true;
          if (!jPane) {
            jPane = mountMdPane(jMdHost, {
              text,
              ctx,
              onChange: onBody,
              onWiki: (ttl) => { ctx.go('#/notes'); setTimeout(() => openNoteByTitle(ttl, ctx), 90); },
            });
          } else jPane.setText(text);
          jMdHost.hidden = false;
          ta.hidden = true;
          jMdBtn.classList.add('on');
          jMdBtn.innerHTML = `${icon('book', 12)} 富文本`;
          jPane.focus();
        } else {
          const text = jPane ? jPane.text() : getBody();
          jMdOn = false;
          fillRich(ta, text);
          jMdHost.hidden = true;
          ta.hidden = false;
          jMdBtn.classList.remove('on');
          jMdBtn.innerHTML = `${icon('code', 12)} Markdown`;
          ta.focus();
          onBody();
        }
      };
      jMdBtn.onclick = () => setJournalMd(!jMdOn);

      ta.addEventListener('input', onBody);
      attachRichTyping(ta, { onChange: onBody, atKind: 'journal', paste: false });
      attachRichPaste(ta, { onChange: onBody });
      attachRichFormat(ta, { onChange: onBody });
      attachImageResize(ta, { onChange: onBody });
      bindMentionClicks(ta, ctx);
      setMomentInsertHandler((item, display) => {
        insertRichMention(ta, { kind: item.kind, id: item.ref, display });
      });
    },
  };
}

/* ============================== HABITS / CHECK-IN ============================== */
const JOURNAL_PROMPTS = [
  '今天最好的一件事是什么？',
  '今天有什么让你停顿了一下？',
  '有什么话没来得及说？',
  '今天你注意到的一个细节？',
  '如果今天重来一次，你会改什么？',
  '今天谁帮了你？',
  '身体今天怎么样？',
  '你在为什么事分心？',
  '今天学到的一点新东西？',
  '此刻最想记住的画面？',
];

function dailyPrompt(date) {
  const d = parseISO(date);
  const start = new Date(d.getFullYear(), 0, 0);
  const idx = Math.floor((d - start) / 86400000) % JOURNAL_PROMPTS.length;
  return JOURNAL_PROMPTS[idx];
}

const HABIT_DAYS = 14;

export function renderHabits(ctx) {
  const habits = list('habits');
  const rate = todayHabitRate();
  const days = Array.from({ length: HABIT_DAYS }, (_, i) => addDays(todayISO(), i - (HABIT_DAYS - 1)));
  const pct = rate.total ? rate.done / rate.total : 0;
  const circ = 2 * Math.PI * 18;
  const yesterday = addDays(todayISO(), -1);
  const dueYesterday = habits.filter((h) => habitDueOn(h, yesterday)).length;
  const doneYesterday = habits.filter((h) => habitDoneOn(h, yesterday)).length;
  const monthDays = habits.reduce((n, h) => n + habitMonthCount(h, todayISO().slice(0, 7)), 0);
  const todayCheckins = checkinsOn(todayISO());
  const streakLabel = (h) => (habitMode(h) === 'interval' ? `连续 ${habitStreak(h)} 次` : `连续 ${habitStreak(h)} 天`);
  const dotClass = (h, iso) => {
    if (habitMode(h) === 'count') {
      const n = habitCountOn(h, iso);
      if (!n) return '';
      const t = habitTarget(h);
      if (n >= t) return 'on';
      return 'part p' + Math.min(3, Math.max(1, Math.ceil((n / t) * 3)));
    }
    return (h.history || {})[iso] ? 'on' : '';
  };

  const html = `
    ${head('Habits · 每日打卡', '习惯打卡',
      `<button class="btn ghost sm" data-act="adhoc">${icon('spark', 14)} 主动打卡</button>
       <button class="btn sm" data-act="new">${icon('plus', 15)} 新打卡项</button>`)}

    <div class="card" style="margin-bottom:18px">
      <div class="habit-progress">
        <div class="ring">
          <svg width="44" height="44" viewBox="0 0 44 44">
            <circle cx="22" cy="22" r="18" fill="none" stroke="var(--line)" stroke-width="2"/>
            <circle cx="22" cy="22" r="18" fill="none" stroke="var(--accent)" stroke-width="2"
              style="--c:${circ.toFixed(1)};--o:${(circ * (1 - pct)).toFixed(1)}"
              stroke-dasharray="${circ}" stroke-dashoffset="${circ * (1 - pct)}" stroke-linecap="round"/>
          </svg>
          <span class="rv">${Math.round(pct * 100)}%</span>
        </div>
        <div style="flex:1;min-width:0">
          <div style="font-size:13.5px">今日打卡 <b>${rate.done}</b> / ${rate.total || 0}</div>
          <div class="hint">${rate.total
            ? (rate.done === rate.total ? '今天全勤，漂亮。' : '坚持的本质是不要连续断两次。')
            : (habits.length ? '今天没有到期的打卡，休息也是习惯的一部分。' : '先加一件最想坚持的小事。')}</div>
          ${(() => {
            const g = habits.filter((h) => h.goal > 0);
            if (!g.length) return '';
            const hit = g.filter((h) => habitWeekCount(h) >= h.goal).length;
            return `<div class="hint" style="margin-top:3px">本周达标 <b>${hit}</b> / ${g.length} 项</div>`;
          })()}
        </div>
        <div class="hint mono" style="text-align:right;flex:0 0 auto">
          昨日 ${doneYesterday}/${dueYesterday || 0}<br>本月 ${monthDays} 次
        </div>
      </div>

      ${habits.length ? habits.map((h) => {
        const hist = h.history || {};
        const mode = habitMode(h);
        const isCount = mode === 'count';
        const isInterval = mode === 'interval';
        const n = habitCountOn(h, todayISO());
        const t = habitTarget(h);
        const due = habitDueOn(h);
        const next = habitNextDue(h);
        return `<div class="habit-row mode-${mode}">
          <div class="habit-name" data-open="${h.id}" title="查看打卡日历">
            <b>${esc(h.name)}${h.goal ? `<span class="hint mono" style="margin-left:6px;font-size:10px">${habitWeekCount(h)}/${h.goal}</span>` : ''}</b>
            <small>${streakLabel(h)} · 累计 ${Object.keys(hist).length} 天${isCount ? ` · 目标 ${t}/天` : isInterval ? ` · 每 ${Math.max(1, Number(h.every) || 3)} 天` : ''}${(() => {
              const v = hist[todayISO()];
              return v && v.at ? ` · 今天 ${fmtClock(new Date(v.at).toTimeString().slice(0, 8))} 打卡` : '';
            })()}${h.note ? ` · ${esc(h.note.slice(0, 18))}` : ''}</small>
          </div>
          <div class="habit-side">
            ${isCount ? `<div class="habit-num">
              <button data-bump="-1" data-h="${h.id}" title="少一次">−</button>
              <span><b>${n}</b>/${t}</span>
              <button data-bump="1" data-h="${h.id}" title="多一次">+</button>
            </div>` : ''}
            ${isInterval ? `<span class="habit-due ${due ? 'now' : ''}">${due ? '今天该做' : `下次 ${next.slice(5).replace('-', '.')}`}</span>` : ''}
            <div class="habit-dots">
              ${days.map((iso) => `<button class="hd ${dotClass(h, iso)} ${iso === todayISO() ? 'today' : ''}" data-h="${h.id}" data-d="${iso}" title="${esc(iso)}"></button>`).join('')}
            </div>
          </div>
          <button class="btn quiet icon" data-edit="${h.id}" title="设置">${icon('settings', 14)}</button>
        </div>`;
      }).join('') : emptyState('还没有打卡项。从最小的一件开始：喝水、读书、早睡。', `<button class="btn sm" data-act="new">添加打卡项</button>`)}
    </div>

    <section class="card adhoc-card">
      <div class="card-head"><h3>主动打卡</h3>
        <span class="more" id="adhocAdd">＋ 记一件</span></div>
      <p class="hint" style="margin:2px 2px 6px">不是计划里的习惯，只是今天刚好做了。不计连续、不用每天做。</p>
      ${todayCheckins.length ? todayCheckins.map((c) => `<div class="adhoc-row">
        <span class="adhoc-dot"></span>
        <div class="li-main"><b>${esc(c.name)}</b>${c.note ? `<small>${esc(c.note)}</small>` : ''}</div>
        <span class="hint mono">${esc(c.date.slice(5))}</span>
        <button class="btn quiet icon" data-del-checkin="${c.id}" title="删掉这条">${icon('x', 12)}</button>
      </div>`).join('') : ''}
    </section>

    <div class="capture">
      <input id="hInput" placeholder="新的打卡项… 回车添加" data-autofocus aria-label="新打卡项">
      <button class="btn sm" id="hGo">添加</button>
    </div>`;

  return {
    html,
    bind(root) {
      root.querySelectorAll('.hd').forEach((b) => b.onclick = () => {
        toggleHabitToday(b.dataset.h, b.dataset.d);
        ctx.rerender();
      });
      root.querySelectorAll('[data-bump]').forEach((b) => b.onclick = (e) => {
        e.stopPropagation();
        bumpHabitToday(b.dataset.h, Number(b.dataset.bump));
        ctx.rerender();
      });
      root.querySelectorAll('[data-open]').forEach((b) => b.onclick = () => {
        const h = find('habits', b.dataset.open);
        if (h) openHabitDetail(h, ctx);
      });
      const add = () => {
        const el = root.querySelector('#hInput');
        const name = el.value.trim();
        if (!name) return el.focus();
        put('habits', makeRecord('habits', { name, history: {} }));
        ctx.rerender();
      };
      root.querySelector('#hGo').onclick = add;
      root.querySelector('#hInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') add(); });
      root.querySelectorAll('[data-act="new"]').forEach((b) => b.onclick = () => { root.querySelector('#hInput').focus(); });
      root.querySelectorAll('[data-act="adhoc"], #adhocAdd').forEach((b) => b.onclick = () => openAdhocCheckin(ctx));
      root.querySelectorAll('[data-del-checkin]').forEach((b) => b.onclick = async () => {
        if (!await confirmDialog({ title: '删掉这条主动打卡？', confirmText: '删除', danger: true })) return;
        removeCheckin(b.dataset.delCheckin);
        ctx.rerender();
      });
      root.querySelectorAll('[data-edit]').forEach((b) => b.onclick = () => {
        const h = find('habits', b.dataset.edit);
        if (h) openHabitSettings(h, ctx);
      });
    },
  };
}

function openAdhocCheckin(ctx) {
  const stats = checkinNameStats();
  const habits = list('habits');
  const names = [...new Set([...habits.map((h) => h.name), ...stats.map((s) => s.name)])].slice(0, 12);
  openSheet({
    title: '主动打卡',
    sub: '今天刚好做了，不在计划里',
    narrow: true,
    body: `
      <label class="field"><span class="lab">做了什么</span>
        <input class="input" id="adName" placeholder="比如：跑了 3 公里 / 修好了台灯" data-autofocus></label>
      ${names.length ? `<div class="adhoc-sug" id="adSug">
        ${names.map((n) => {
          const c = stats.find((x) => x.name === n);
          return `<button type="button" class="chip" data-adname="${esc(n)}">${esc(n)}${c && c.count > 1 ? `<i>${c.count}</i>` : ''}</button>`;
        }).join('')}
      </div>` : ''}
      <label class="field"><span class="lab">备注（可选）</span>
        <input class="input" id="adNote" placeholder="一句话，比如：绕湖一圈"></label>
      <label class="adhoc-habit" id="adHabitWrap" hidden>
        <input type="checkbox" id="adHabit"> 这也是习惯「<span id="adHabitName"></span>」，顺便记到习惯上
      </label>
      <p class="hint" style="margin:2px 0 0">主动打卡只记这一次，不进入连续天数，也不要求明天再做。</p>`,
    footer: '<button class="btn ghost sm" data-close>取消</button><button class="btn sm" id="adGo" style="margin-left:auto">记下</button>',
    onMount(sheet) {
      const nameEl = sheet.querySelector('#adName');
      const wrap = sheet.querySelector('#adHabitWrap');
      const check = sheet.querySelector('#adHabit');
      const syncHabit = () => {
        const h = habits.find((x) => x.name === nameEl.value.trim());
        wrap.hidden = !h;
        if (h) sheet.querySelector('#adHabitName').textContent = h.name;
        if (!h) check.checked = false;
      };
      const sugChips = [...sheet.querySelectorAll('[data-adname]')];
      const syncSug = () => {
        const q = nameEl.value.trim();
        sugChips.forEach((b) => { b.hidden = !!q && !b.dataset.adname.includes(q); });
      };
      nameEl.addEventListener('input', () => { syncHabit(); syncSug(); });
      sheet.querySelectorAll('[data-adname]').forEach((b) => b.onclick = () => {
        nameEl.value = b.dataset.adname;
        syncHabit();
        nameEl.focus();
      });
      sheet.querySelector('[data-close]').onclick = () => closeSheet();
      sheet.querySelector('#adGo').onclick = () => {
        const name = nameEl.value.trim();
        if (!name) return toast('写一句做了什么', 'err');
        addCheckin(name, { date: todayISO(), note: sheet.querySelector('#adNote').value.trim() });
        if (!wrap.hidden && check.checked) {
          const h = habits.find((x) => x.name === name);
          if (h && !habitDoneOn(h, todayISO())) toggleHabitToday(h.id);
        }
        closeSheet(true);
        toast('记下了 · 今天这件事');
        ctx.rerender();
      };
      nameEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') sheet.querySelector('#adGo').click(); });
    },
  });
}

/** Month-by-month check-in grid, with backfilling. */
function openHabitDetail(habit, ctx) {
  let cur = habit;
  const today = todayISO();
  const now = new Date();
  let cursor = { y: now.getFullYear(), m: now.getMonth() };
  // if this month has no check-ins yet, open on the month that actually has data
  const marks = Object.keys(habit.history || {}).sort();
  const thisMonth = today.slice(0, 7);
  if (marks.length && !marks.some((d) => d.startsWith(thisMonth))) {
    const d = parseISO(marks[marks.length - 1]);
    cursor = { y: d.getFullYear(), m: d.getMonth() };
  }

  const view = () => {
    const hist = cur.history || {};
    const ym = `${cursor.y}-${String(cursor.m + 1).padStart(2, '0')}`;
    const total = new Date(cursor.y, cursor.m + 1, 0).getDate();
    const inMonth = habitMonthCount(cur, ym);
    const mode = habitMode(cur);
    const unit = mode === 'interval' ? '次' : '天';
    const cells = monthMatrix(cursor.y, cursor.m);
    return `
      <div class="hd-stats">
        <div><b>${habitStreak(cur)}</b><span>当前连续${unit}</span></div>
        <div><b>${habitLongest(cur)}</b><span>最长连续${unit}</span></div>
        <div><b>${inMonth}</b><span>本月达标</span></div>
        <div><b>${Object.keys(hist).length}</b><span>累计记录</span></div>
      </div>

      <div class="cal-head" style="margin:20px 0 12px">
        <button class="btn quiet icon" data-nav="-1" aria-label="上个月">${icon('chevL', 15)}</button>
        <span class="m">${cursor.y} 年 ${cursor.m + 1} 月</span>
        <span class="hint mono" style="margin-left:8px">${inMonth}/${total}</span>
        <button class="btn quiet icon" data-nav="1" style="margin-left:auto" aria-label="下个月">${icon('chevR', 15)}</button>
      </div>

      <div class="cal">
        ${WEEK_CN.map((w) => `<div class="dow">${w}</div>`).join('')}
        ${cells.map((iso) => {
          if (!iso) return `<div class="cal-cell out"></div>`;
          const n = habitCountOn(cur, iso);
          const done = habitDoneOn(cur, iso);
          const future = iso > today;
          const lvl = mode === 'count' && n ? Math.min(4, Math.max(1, Math.ceil((n / habitTarget(cur)) * 4))) : 0;
          const skip = skipOf(cur, iso);
          const SKIP_MARK = { sick: '病', travel: '差', forgot: '忘' };
          return `<button class="cal-cell hdcell ${done ? 'done' : ''} ${n && !done ? 'part l' + lvl : ''} ${skip ? 'skipped' : ''} ${future ? 'future' : ''} ${iso === today ? 'today' : ''}"
            data-day="${iso}" ${future ? 'disabled' : ''} title="${skip ? `这天写了原因：${SKIP_MARK[skip] || skip}` : ''}">${Number(iso.slice(-2))}${mode === 'count' && n ? `<i class="hcn">${n}</i>` : ''}${skip ? `<i class="hsk">${SKIP_MARK[skip] || '·'}</i>` : ''}</button>`;
        }).join('')}
      </div>
      <p class="hint" style="margin-top:16px">点任意一天补记或取消，改完立即保存；右键某一天可以写一句「为什么断」。${mode === 'count' ? '计数型点一下记满，行里的 + / − 可以逐次加。' : ''}</p>`;
  };

  openSheet({
    title: cur.name,
    sub: '打卡日历',
    narrow: true,
    body: `<div id="hdWrap">${view()}</div>`,
    footer: `<span class="hint" id="hdSaved"></span>
      <button class="btn ghost sm" id="hdSet" style="margin-left:auto">${icon('edit', 14)} 设置</button>`,
    onMount(sheet) {
      const wrap = sheet.querySelector('#hdWrap');
      wrap.addEventListener('contextmenu', (e) => {
        const cell = e.target.closest('[data-day]');
        if (!cell) return;
        e.preventDefault();
        const iso = cell.dataset.day;
        const curSkip = skipOf(cur, iso);
        contextMenu({
          x: e.clientX, y: e.clientY,
          items: [
            { head: `${iso.slice(5)} · 这天为什么没打` },
            ...['sick', 'travel', 'forgot'].map((k) => ({
              label: { sick: '生病', travel: '出差 / 出门', forgot: '就是忘了' }[k],
              icon: 'spark',
              onClick: () => {
                setHabitSkip(cur.id, iso, curSkip === k ? '' : k);
                cur = find('habits', cur.id) || cur;
                wrap.innerHTML = view();
                sheet.querySelector('#hdSaved').textContent = '已记下';
              },
            })),
            ...(curSkip ? [{ label: '清掉这个说明', icon: 'x', onClick: () => {
              setHabitSkip(cur.id, iso, '');
              cur = find('habits', cur.id) || cur;
              wrap.innerHTML = view();
              sheet.querySelector('#hdSaved').textContent = '已清掉';
            } }] : []),
          ],
        });
      });
      wrap.addEventListener('click', (e) => {
        const nav = e.target.closest('[data-nav]');
        if (nav) {
          const delta = Number(nav.dataset.nav);
          const d = new Date(cursor.y, cursor.m + delta, 1);
          cursor = { y: d.getFullYear(), m: d.getMonth() };
          wrap.innerHTML = view();
          return;
        }
        const cell = e.target.closest('[data-day]');
        if (cell) {
          toggleHabitToday(cur.id, cell.dataset.day);
          cur = find('habits', cur.id) || cur;
          wrap.innerHTML = view();
          sheet.querySelector('#hdSaved').textContent = '已保存';
        }
      });
      sheet.querySelector('#hdSet').onclick = () => {
        closeSheet(true);
        openHabitSettings(find('habits', cur.id) || cur, ctx);
      };
    },
    onClose() { ctx.rerender(); },
  });
}

function openHabitSettings(h, ctx) {
  openSheet({
    title: '打卡项设置',
    narrow: true,
    body: `
      <label class="field"><span class="lab">名称</span>
        <input class="input" id="heName" value="${esc(h.name)}" data-autofocus></label>
      <div class="field"><span class="lab">类型</span>
        ${uiSelect({ id: 'heMode', value: habitMode(h), options: [
          { value: 'daily', label: '每天一次' },
          { value: 'count', label: '一天要计数（比如喝水 8 杯）' },
          { value: 'interval', label: '每隔几天一次（比如理发）' },
        ] })}</div>
      <div class="grid cols-2" style="gap:0 16px">
        <div class="field" id="heTargetWrap"><span class="lab">每天目标次数</span>
          <input class="input" id="heTarget" type="number" min="1" max="99" step="1" value="${habitTarget(h)}"></div>
        <div class="field" id="heEveryWrap"><span class="lab">每隔几天</span>
          <input class="input" id="heEvery" type="number" min="1" max="365" step="1" value="${Math.max(1, Number(h.every) || 3)}"></div>
        <div class="field"><span class="lab">每周目标</span>
          ${uiSelect({ id: 'heGoal', value: String(h.goal || 0), options: [
            { value: '0', label: '不设目标' }, { value: '1', label: '每周 1 次' },
            { value: '2', label: '每周 2 次' }, { value: '3', label: '每周 3 次' },
            { value: '4', label: '每周 4 次' }, { value: '5', label: '每周 5 次' },
            { value: '6', label: '每周 6 次' }, { value: '7', label: '每天' },
          ] })}</div>
        <div class="field"><span class="lab">本周</span>
          <div class="mono" style="padding:8px 1px;font-size:13px">${habitWeekCount(h)} 次</div></div>
      </div>
      <label class="field"><span class="lab">为什么想坚持</span>
        <input class="input" id="heNote" value="${esc(h.note || '')}" placeholder="一句话，断更的时候用得上"></label>
      <p class="hint" style="margin:2px 0 0">连续 ${habitStreak(h)} ${habitMode(h) === 'interval' ? '次' : '天'} · 最长 ${habitLongest(h)} ${habitMode(h) === 'interval' ? '次' : '天'} · 累计 ${Object.keys(h.history || {}).length} 天</p>`,
    footer: `<button class="btn danger sm" id="heDel">删除</button>
             <button class="btn sm" id="heSave" style="margin-left:auto">保存</button>`,
    onMount(sheet) {
      mountSelects(sheet);
      const modeEl = sheet.querySelector('#heMode');
      const targetWrap = sheet.querySelector('#heTargetWrap');
      const everyWrap = sheet.querySelector('#heEveryWrap');
      const syncMode = () => {
        targetWrap.hidden = modeEl.value !== 'count';
        everyWrap.hidden = modeEl.value !== 'interval';
      };
      modeEl.addEventListener('change', syncMode);
      syncMode();
      sheet.querySelector('#heSave').onclick = () => {
        const n = sheet.querySelector('#heName').value.trim();
        if (!n) return toast('名字不能为空', 'err');
        put('habits', {
          ...h, name: n,
          mode: modeEl.value,
          target: Math.max(1, Math.round(Number(sheet.querySelector('#heTarget').value) || 1)),
          every: Math.max(1, Math.round(Number(sheet.querySelector('#heEvery').value) || 3)),
          goal: Number(sheet.querySelector('#heGoal').value) || 0,
          note: sheet.querySelector('#heNote').value.trim(),
        });
        closeSheet(true); ctx.rerender();
      };
      sheet.querySelector('#heDel').onclick = async () => {
        if (!await confirmDialog({ title: '删除这个打卡项？', body: '全部打卡记录会一起删除。', confirmText: '删除', danger: true })) return;
        remove('habits', h.id); closeSheet(true); ctx.rerender();
      };
    },
  });
}

/* ============================== LEDGER ============================== */
const EXP_CATS = ['餐饮', '交通', '购物', '居住', '娱乐', '医疗', '学习', '人情', '宠物', '旅行', '订阅', '其他'];
const INC_CATS = ['工资', '奖金', '投资', '红包', '报销', '副业', '其他'];
const PAYS = ['微信', '支付宝', '现金', '银行卡', '信用卡', '其他'];
let ledMonth = null;
let ledType = 'expense';

export function renderLedger(ctx) {
  if (!ledMonth) ledMonth = todayISO().slice(0, 7);
  const all = list('ledger');
  const rows = all.filter((e) => (e.date || '').startsWith(ledMonth)).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (b.createdAt || 0) - (a.createdAt || 0)));
  const inc = sum(rows.filter((e) => e.type === 'income'), (e) => e.amount);
  const exp = sum(rows.filter((e) => e.type === 'expense'), (e) => e.amount);
  const catMap = new Map();
  rows.filter((e) => e.type === 'expense').forEach((e) => catMap.set(e.category || '其他', (catMap.get(e.category || '其他') || 0) + Number(e.amount || 0)));
  const cats = [...catMap.entries()].sort((a, b) => b[1] - a[1]);
  const maxCat = cats.length ? cats[0][1] : 1;

  /* ---------- 账户与定期 ---------- */
  const accounts = activeAccounts();
  const balances = accounts.map((a) => ({ a, bal: accountBalance(a) }));
  const totalBal = balances.reduce((n, x) => n + x.bal, 0);
  const recs = recurringList().sort((a, b) => ((a.next || '') < (b.next || '') ? -1 : 1));
  const freqLabel = (r) => (r.freq === 'yearly' ? `每年 ${r.month || 1} 月 ${r.day} 日` : `每月 ${r.day} 日`);
  const lastAcc = (() => { try { return localStorage.getItem('inksime.ledger.account') || ''; } catch { return ''; } })();

  // last 6 months sparkline
  const months = Array.from({ length: 6 }, (_, i) => {
    const d = new Date();
    d.setDate(1);
    d.setMonth(d.getMonth() - (5 - i));
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });
  const series = months.map((m) => sum(all.filter((e) => e.type === 'expense' && (e.date || '').startsWith(m)), (e) => e.amount));
  const maxS = Math.max(...series, 1);
  const W = 260, H = 46;
  const px = (i) => 3 + (i / (series.length - 1)) * (W - 6);
  const py = (v) => H - 4 - (v / maxS) * (H - 12);
  const pts = series.map((v, i) => `${px(i)},${py(v)}`).join(' ');

  const [y, m] = ledMonth.split('-').map(Number);
  const shift = (n) => {
    const d = new Date(y, m - 1 + n, 1);
    ledMonth = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    ctx.rerender();
  };

  const html = `
    ${head('Ledger · 钱的去向', '账目',
      `<div style="display:flex;align-items:center;gap:4px">
        <button class="btn quiet icon" id="prevMo">${icon('chevL', 15)}</button>
        <span class="mono" style="font-size:12.5px;min-width:76px;text-align:center">${y} 年 ${m} 月</span>
        <button class="btn quiet icon" id="nextMo">${icon('chevR', 15)}</button>
      </div>`)}

    <section class="card" style="margin-bottom:18px">
      <div class="card-head"><h3>账户</h3>
        <span class="more" id="accAdd">＋ 新建</span>
        ${accounts.length ? `<span class="more" id="accMng" style="margin-left:14px">管理</span>` : ''}
      </div>
      ${balances.length ? `<div class="acc-row">
        ${balances.map(({ a, bal }) => `<div class="acc-chip ${bal < 0 ? 'neg' : ''}">
          <small>${esc(a.name)}</small><b class="mono">${money(bal)}</b></div>`).join('')}
        <div class="acc-total"><small>合计</small><b class="mono">${money(totalBal)}</b></div>
      </div>` : '<p class="hint" style="margin:6px 2px 2px">把现金、微信、银行卡分开记，余额会自己算；也能记账户之间的转账。</p>'}
    </section>

    <section class="card" style="margin-bottom:18px">
      <div class="card-head"><h3>定期账单</h3>
        <span class="more" id="recAdd">＋ 添加</span>
        ${recs.length ? `<span class="more" id="recMng" style="margin-left:14px">管理</span>` : ''}
      </div>
      ${recs.length ? recs.map((r) => `<div class="rec-row">
        <div class="rec-main">
          <b>${esc(r.name)}</b>
          <small>${freqLabel(r)} · 下次 ${esc(r.next || '—')}${r.account ? ' · ' + esc(accountName(r.account)) : ''}</small>
        </div>
        <span class="mono ${r.type === 'income' ? 'inc' : ''}">${money(r.amount)}</span>
        <button class="btn sm" data-rec="${r.id}">记一笔</button>
      </div>`).join('') : '<p class="hint" style="margin:6px 2px 2px">房租、会员、还款可以设成定期：到期前 3 天会进今日页，一键记账后会自己排下一次。</p>'}
    </section>

    ${(() => {
      const budgets = S.vault.settings?.budgets || {};
      const rows2 = Object.entries(budgets).filter(([, v]) => Number(v) > 0);
      if (!rows2.length) return '';
      const totalBudget = rows2.reduce((n, [, v]) => n + Number(v), 0);
      const usedBudget = rows2.reduce((n, [cat]) => n + (catMap.get(cat) || 0), 0);
      const leftBudget = totalBudget - usedBudget;
      const now = new Date();
      const daysLeft = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate() - now.getDate() + 1;
      return `<section class="card" style="margin-bottom:18px">
        <div class="card-head"><h3>本月预算</h3>
          <span class="more" id="bSet">设置 ${icon('settings', 13)}</span></div>
        <div class="bud-sum">
          <span>合计 <b class="mono">${money(totalBudget)}</b></span>
          <span>已用 <b class="mono">${money(usedBudget)}</b></span>
          <span class="${leftBudget < 0 ? 'accent' : ''}">${leftBudget < 0 ? '超支' : '还剩'} <b class="mono">${money(Math.abs(leftBudget))}</b></span>
          ${leftBudget > 0 ? `<span class="dim">余下 ${daysLeft} 天，日均可用 <b class="mono">${money(leftBudget / Math.max(1, daysLeft))}</b></span>` : ''}
        </div>
        ${rows2.map(([cat, total]) => {
          const used = catMap.get(cat) || 0;
          const pct = Math.min(100, (used / Number(total)) * 100);
          const over = used > Number(total);
          return `<div class="bud-row${over ? ' over' : ''}">
            <span class="bud-name">${esc(cat)}</span>
            <span class="bud-track"><span class="bud-fill" style="width:${Math.max(1.5, pct)}%"></span></span>
            <span class="bud-val">${Math.round(used)} / ${Math.round(Number(total))}</span>
          </div>`;
        }).join('')}
      </section>`;
    })()}

    <div class="led-sum">
      <div class="led-cell inc"><span>收入</span><b>${money(inc)}</b></div>
      <div class="led-cell exp"><span>支出</span><b>${money(exp)}</b></div>
      <div class="led-cell"><span>结余</span><b>${money(inc - exp)}</b></div>
    </div>

    ${(() => {
      const days = new Set(rows.map((e) => e.date)).size || 1;
      const biggest = rows.filter((e) => e.type === 'expense').sort((a, b) => b.amount - a.amount)[0];
      const avg = exp / days;
      return `<div class="stat-grid" style="margin-bottom:18px">
        <div><b>${rows.length}</b><span>本月笔数</span></div>
        <div><b>${money(avg)}</b><span>有记账的日子日均</span></div>
        <div><b>${biggest ? money(biggest.amount) : '—'}</b><span>最大一笔${biggest ? ' · ' + esc(biggest.category || '') : ''}</span></div>
        <div><b>${days}<small>天</small></b><span>有记账的天数</span></div>
      </div>`;
    })()}

    <div class="grid cols-2" style="margin-bottom:18px">
      <section class="card">
        <div class="card-head"><h3>近六个月支出</h3><span class="more mono">${money(sum(series, (x) => x))}</span></div>
        <svg viewBox="0 0 ${W} ${H}" width="100%" height="52" preserveAspectRatio="none" style="overflow:visible">
          <polyline points="${pts}" fill="none" stroke="var(--accent)" stroke-width="1.4" stroke-linejoin="round"/>
          ${series.map((v, i) => `<circle cx="${px(i)}" cy="${py(v)}" r="2" fill="var(--accent)"/>`).join('')}
        </svg>
        <div style="display:flex;justify-content:space-between;margin-top:6px">
          ${months.map((mm) => `<span class="hint mono" style="font-size:9.5px">${Number(mm.slice(5))}月</span>`).join('')}
        </div>
      </section>

      <section class="card">
        <div class="card-head"><h3>支出构成</h3><span class="more">${cats.length} 类</span></div>
        ${cats.length ? cats.slice(0, 6).map(([c, v]) => `
          <div class="cat-bar">
            <span class="cb-name">${esc(c)}</span>
            <span class="cb-track"><span class="cb-fill" style="width:${Math.max(2, (v / maxCat) * 100)}%"></span></span>
            <span class="cb-val">${money(v)}</span>
          </div>`).join('') : emptyState('这个月还没有支出记录。')}
      </section>
    </div>

    <section class="card">
      <div class="card-head"><h3>明细</h3>
        <span class="more" id="lMore" title="付款方式 / 时间 / 地点 / 和谁">细节 +</span>
        <span class="more" id="bSet2" style="margin-left:14px">设预算</span>
        <span class="more" style="margin-left:14px">${rows.length} 笔</span></div>
      <div class="led-form">
        <div class="seg" id="lSeg">
          <button data-t="expense" class="${ledType === 'expense' ? 'on' : ''}">支出</button>
          <button data-t="income" class="${ledType === 'income' ? 'on' : ''}">收入</button>
        </div>
        <input class="input" id="lAmt" type="number" inputmode="decimal" step="0.01" placeholder="金额" style="font-family:var(--f-mono)">
        <div>${uiSelect({
          id: 'lCat', value: (ledType === 'expense' ? EXP_CATS : INC_CATS)[0],
          cls: 'sm', options: (ledType === 'expense' ? EXP_CATS : INC_CATS).map((c) => ({ value: c, label: c })),
        })}</div>
        ${accounts.length ? `<div style="flex:0 0 auto">${uiSelect({
          id: 'lAcc', value: lastAcc && accounts.some((a) => a.id === lastAcc) ? lastAcc : accounts[0].id,
          cls: 'sm', options: accounts.map((a) => ({ value: a.id, label: a.name })),
        })}</div>` : ''}
        <input class="input" id="lNote" placeholder="备注（可选）">
        <input class="input" id="lDate" type="date" value="${todayISO()}" style="font-size:12.5px">
        <button class="btn sm" id="lGo">记下</button>
      </div>
      <div class="led-extra" id="lExtra" hidden>
        <div class="fx"><span class="lab">付款方式</span>
          ${uiSelect({ id: 'lPay', value: PAYS[0], options: PAYS.map((c) => ({ value: c, label: c })), cls: 'sm' })}</div>
        <div class="fx"><span class="lab">时间</span>
          <input class="input" type="time" step="1" id="lTime"></div>
        <div class="fx"><span class="lab">地点</span>
          <input class="input" id="lPlace" placeholder="在哪"></div>
        <div class="fx"><span class="lab">和谁</span>
          <input class="input" id="lPeople" placeholder="和谁"></div>
      </div>
      ${rows.length ? `<div class="list">${(() => {
        let out = '';
        let day = '';
        for (const e of rows) {
          if (e.date !== day) {
            day = e.date;
            const same = rows.filter((x) => x.date === day);
            const de = sum(same.filter((x) => x.type === 'expense'), (x) => x.amount);
            const di = sum(same.filter((x) => x.type === 'income'), (x) => x.amount);
            const bits = [de ? `−${num(de)}` : '', di ? `+${num(di)}` : ''].filter(Boolean).join(' · ');
            out += `<div class="led-day"><span>${esc(day)}</span><i></i>${bits ? `<span class="led-day-sum">${bits}</span>` : ''}</div>`;
          }
          const isTrans = e.type === 'transfer';
          out += `<div class="li ${isTrans ? 'trans' : ''}" data-e="${e.id}" style="cursor:pointer">
            <div class="li-main">
              <span class="li-title">${e.time ? `<span class="led-t">${esc(fmtClock(e.time))}</span>` : ''}${isTrans ? `转账 <span class="dim">${esc(accountName(e.from) || '—')} → ${esc(accountName(e.to) || '—')}</span>` : `${esc(e.category || '其他')}${e.note ? ` <span class="dim">· ${esc(e.note)}</span>` : ''}`}</span>
              <span class="li-sub">${[isTrans ? '' : accountName(e.account), e.pay, e.place, e.people ? `与 ${e.people}` : '', isTrans ? e.note : ''].filter(Boolean).map(esc).join(' · ') || '&nbsp;'}</span>
            </div>
            <span class="amt ${isTrans ? 'trans' : e.type === 'income' ? 'inc' : 'exp'}">${isTrans ? '' : e.type === 'income' ? '+' : '−'}${num(e.amount)}</span>
            <button class="btn quiet icon" data-del="${e.id}" title="删除">${icon('x', 13)}</button>
          </div>`;
        }
        return out;
      })()}</div>` : emptyState('这个月还是一张白纸。')}
    </section>`;

  return {
    html,
    bind(root) {
      const openBudgets = () => openBudgetEditor(ctx);
      if (root.querySelector('#bSet')) root.querySelector('#bSet').onclick = openBudgets;
      if (root.querySelector('#bSet2')) root.querySelector('#bSet2').onclick = openBudgets;
      root.querySelector('#accAdd').onclick = () => openAccountEditor(null, ctx);
      if (root.querySelector('#accMng')) root.querySelector('#accMng').onclick = () => openAccountsSheet(ctx);
      root.querySelector('#recAdd').onclick = () => openRecurringEditor(null, ctx);
      if (root.querySelector('#recMng')) root.querySelector('#recMng').onclick = () => openRecurringSheet(ctx);
      root.querySelectorAll('[data-rec]').forEach((b) => b.onclick = () => {
        const r = find('recurring', b.dataset.rec);
        const e = recordRecurring(r);
        if (!e) return toast('这笔金额是 0，先改一下', 'err');
        toast(`已记一笔 · ${money(e.amount)}`);
        ctx.rerender();
      });
      root.querySelector('#prevMo').onclick = () => shift(-1);
      root.querySelector('#nextMo').onclick = () => shift(1);
      mountSelects(root);
      root.querySelectorAll('#lSeg button').forEach((b) => b.onclick = () => {
        ledType = b.dataset.t;
        root.querySelectorAll('#lSeg button').forEach((x) => x.classList.toggle('on', x === b));
        const cats = ledType === 'expense' ? EXP_CATS : INC_CATS;
        setSelectOptions('lCat', cats.map((c) => ({ value: c, label: c })), cats[0]);
      });
      const more = root.querySelector('#lMore');
      const extra = root.querySelector('#lExtra');
      more.onclick = () => {
        const open = extra.hidden;
        extra.hidden = !open;
        more.textContent = open ? '细节 −' : '细节 +';
        if (open) extra.querySelector('input')?.focus();
      };
      root.querySelector('#lGo').onclick = () => {
        const amt = Number(root.querySelector('#lAmt').value);
        if (!amt || amt <= 0) return toast('请输入金额', 'err');
        const date = root.querySelector('#lDate').value || todayISO();
        const accEl = root.querySelector('#lAcc');
        const account = accEl ? accEl.value : '';
        if (account) { try { localStorage.setItem('inksime.ledger.account', account); } catch { /* ignore */ } }
        put('ledger', makeRecord('ledger', {
          date, type: ledType, amount: amt,
          category: root.querySelector('#lCat').value,
          note: root.querySelector('#lNote').value.trim(),
          pay: root.querySelector('#lPay').value || '',
          time: root.querySelector('#lTime').value || '',
          place: root.querySelector('#lPlace').value.trim(),
          people: root.querySelector('#lPeople').value.trim(),
          account,
        }));
        if (!date.startsWith(ledMonth)) ledMonth = date.slice(0, 7);
        toast('已记账');
        ctx.rerender();
      };
      root.querySelectorAll('[data-del]').forEach((b) => b.onclick = async (ev) => {
        ev.stopPropagation();
        if (!await confirmDialog({ title: '删除这笔记账？', confirmText: '删除', danger: true })) return;
        remove('ledger', b.dataset.del);
        ctx.rerender();
      });
      root.querySelectorAll('[data-e]').forEach((row) => row.onclick = () => {
        const e = find('ledger', row.dataset.e);
        if (e) openLedgerEditor(e, ctx);
      });
    },
  };
}

function openLedgerEditor(e, ctx) {
  openSheet({
    title: '改这一笔',
    sub: `${e.date}${e.time ? ' ' + fmtClock(e.time) : ''}`,
    narrow: true,
    body: `
      <div class="grid cols-2" style="gap:0 16px">
        <div class="field"><span class="lab">方向</span>
          ${uiSelect({ id: 'leType', value: e.type, options: [
            { value: 'expense', label: '支出' }, { value: 'income', label: '收入' }, { value: 'transfer', label: '账户间转账' },
          ] })}</div>
        <label class="field"><span class="lab">金额</span>
          <input class="input" id="leAmt" type="number" inputmode="decimal" step="0.01" value="${e.amount}" style="font-family:var(--f-mono)"></label>
        <div class="field" id="leCatWrap"><span class="lab">分类</span>
          ${uiSelect({ id: 'leCat', value: e.category || '其他',
            options: (e.type === 'income' ? INC_CATS : EXP_CATS).map((c) => ({ value: c, label: c })) })}</div>
        <div class="field" id="leAccWrap"><span class="lab">账户</span>
          ${uiSelect({ id: 'leAcc', value: e.account || '', options: [{ value: '', label: '不指定' }, ...activeAccounts().map((a) => ({ value: a.id, label: a.name }))] })}</div>
        <label class="field"><span class="lab">日期</span>
          <input class="input" type="date" id="leDate" value="${esc(e.date || todayISO())}"></label>
      </div>
      <div id="leTransWrap" ${e.type === 'transfer' ? '' : 'hidden'}>
        <div class="grid cols-2" style="gap:0 16px">
          <div class="field"><span class="lab">从</span>
            ${uiSelect({ id: 'leFrom', value: e.from || '', options: activeAccounts().map((a) => ({ value: a.id, label: a.name })) })}</div>
          <div class="field"><span class="lab">到</span>
            ${uiSelect({ id: 'leTo', value: e.to || '', options: activeAccounts().map((a) => ({ value: a.id, label: a.name })) })}</div>
        </div>
      </div>
      <label class="field"><span class="lab">备注</span>
        <input class="input" id="leNote" value="${esc(e.note || '')}"></label>
      <div class="grid cols-2" style="gap:0 16px">
        <div class="field"><span class="lab">付款方式</span>
          ${uiSelect({ id: 'lePay', value: e.pay || PAYS[0], options: PAYS.map((c) => ({ value: c, label: c })) })}</div>
        <label class="field"><span class="lab">时间</span>
          <input class="input" type="time" step="1" id="leTime" value="${esc(e.time || '')}"></label>
        <label class="field"><span class="lab">地点</span>
          <input class="input" id="lePlace" value="${esc(e.place || '')}"></label>
        <label class="field"><span class="lab">和谁</span>
          <input class="input" id="lePeople" value="${esc(e.people || '')}"></label>
      </div>`,
    footer: `<button class="btn quiet icon" id="leDel" title="删除">${icon('trash', 16)}</button>
      ${e ? `<button class="btn quiet icon" id="leGraph" title="关系图">${icon('share', 16)}</button>` : ''}
      <button class="btn sm" id="leSave" style="margin-left:auto">保存</button>`,
    onMount(sheet) {
      mountSelects(sheet);
      const typeEl = sheet.querySelector('#leType');
      const catWrap = sheet.querySelector('#leCatWrap');
      const accWrap = sheet.querySelector('#leAccWrap');
      const transWrap = sheet.querySelector('#leTransWrap');
      const syncType = () => {
        const tr = typeEl.value === 'transfer';
        catWrap.hidden = tr;
        accWrap.hidden = tr;
        transWrap.hidden = !tr;
      };
      typeEl.addEventListener('change', () => {
        syncType();
        if (typeEl.value !== 'transfer') {
          const cats = typeEl.value === 'income' ? INC_CATS : EXP_CATS;
          setSelectOptions('leCat', cats.map((c) => ({ value: c, label: c })), cats[0]);
        }
      });
      syncType();
      sheet.querySelector('#leSave').onclick = () => {
        const amt = Number(sheet.querySelector('#leAmt').value);
        if (!amt || amt <= 0) return toast('金额不对', 'err');
        const tr = typeEl.value === 'transfer';
        const from = sheet.querySelector('#leFrom').value;
        const to = sheet.querySelector('#leTo').value;
        if (tr && from === to) return toast('转出和转入不能是同一个账户', 'err');
        put('ledger', {
          ...e,
          type: typeEl.value,
          amount: amt,
          category: tr ? '转账' : sheet.querySelector('#leCat').value,
          date: sheet.querySelector('#leDate').value || e.date,
          note: sheet.querySelector('#leNote').value.trim(),
          pay: sheet.querySelector('#lePay').value || '',
          time: sheet.querySelector('#leTime').value || '',
          place: sheet.querySelector('#lePlace').value.trim(),
          people: sheet.querySelector('#lePeople').value.trim(),
          account: tr ? '' : (sheet.querySelector('#leAcc').value || ''),
          from: tr ? from : '',
          to: tr ? to : '',
        });
        closeSheet(true); ctx.rerender();
      };
      sheet.querySelector('#leGraph')?.addEventListener('click', () => {
        sheet.querySelector('#leSave')?.click();
        setTimeout(() => openRelationGraph(ctx, 'ledger', e.id), 220);
      });
      sheet.querySelector('#leDel').onclick = async () => {
        if (!await confirmDialog({ title: '删除这笔记账？', confirmText: '删除', danger: true })) return;
        remove('ledger', e.id); closeSheet(true); ctx.rerender();
      };
    },
  });
}

function openBudgetEditor(ctx) {
  const budgets = S.vault.settings?.budgets || {};
  openSheet({
    title: '月度预算',
    sub: '留空表示不限制',
    narrow: true,
    body: EXP_CATS.map((c) => `
      <label class="field" style="margin-bottom:12px">
        <span class="lab">${c}</span>
        <input class="input money-in" type="number" inputmode="decimal" min="0" step="10"
          data-cat="${c}" value="${budgets[c] ? Number(budgets[c]) : ''}" placeholder="不限">
      </label>`).join(''),
    footer: `<span class="hint">按自然月统计，超支会标红</span>
      <button class="btn sm" id="bSave" style="margin-left:auto">保存</button>`,
    onMount(sheet) {
      sheet.querySelector('#bSave').onclick = () => {
        const next = {};
        sheet.querySelectorAll('[data-cat]').forEach((inp) => {
          const v = Number(inp.value);
          if (v > 0) next[inp.dataset.cat] = v;
        });
        saveSettings({ budgets: next });
        closeSheet(true);
        toast('预算已保存');
        ctx.rerender();
      };
    },
  });
}

/* ---------- 账户 ---------- */
const ACC_KINDS = ['现金', '微信', '支付宝', '银行卡', '信用卡', '其他'];

function openAccountsSheet(ctx) {
  const accounts = list('accounts');
  openSheet({
    title: '账户',
    sub: '余额 = 起始余额 + 之后记的收支',
    body: `<div class="acc-manage">
      ${accounts.length ? accounts.map((a) => `<div class="acc-manage-row ${a.archived ? 'off' : ''}">
        <div class="am-main"><b>${esc(a.name)}</b>
          <small>${esc(a.kind || '')} · 从 ${esc(a.start || '—')} 起算${a.archived ? ' · 已归档' : ''}</small></div>
        <span class="mono">${money(accountBalance(a))}</span>
        <button class="btn ghost sm" data-ae="${a.id}">改</button>
        <button class="btn ghost sm" data-ar="${a.id}">对账</button>
      </div>`).join('') : '<p class="hint" style="margin:4px 2px 12px">还没有账户。先建一个「现金」或「微信」，以后记账就能看见余额。</p>'}
    </div>
    <div style="display:flex;gap:8px;margin-top:16px">
      <button class="btn ghost sm" id="accNew">＋ 新建账户</button>
      ${accounts.length >= 2 ? '<button class="btn ghost sm" id="accTrans">账户间转账</button>' : ''}
    </div>`,
    footer: '<button class="btn sm" id="accDone" style="margin-left:auto">完成</button>',
    onMount(sheet) {
      sheet.querySelector('#accDone').onclick = () => { closeSheet(true); ctx.rerender(); };
      sheet.querySelector('#accNew').onclick = () => openAccountEditor(null, ctx);
      const trans = sheet.querySelector('#accTrans');
      if (trans) trans.onclick = () => openTransferSheet(ctx);
      sheet.querySelectorAll('[data-ae]').forEach((b) => b.onclick = () => openAccountEditor(find('accounts', b.dataset.ae), ctx));
      sheet.querySelectorAll('[data-ar]').forEach((b) => b.onclick = () => openReconcileSheet(find('accounts', b.dataset.ar), ctx));
    },
    onClose() { ctx.rerender(); },
  });
}

function openAccountEditor(a, ctx) {
  const cur = a || makeRecord('accounts', { name: '', kind: '现金', initial: 0, start: todayISO(), archived: false });
  openSheet({
    title: a ? '改账户' : '新建账户',
    sub: a ? '起始余额改大改小都不会动历史流水' : '先填一个现在的余额',
    narrow: true,
    body: `
      <label class="field"><span class="lab">名称</span>
        <input class="input" id="aName" value="${esc(cur.name || '')}" placeholder="现金 / 微信 / 工资卡" data-autofocus></label>
      <div class="grid cols-2" style="gap:0 14px">
        <div class="field"><span class="lab">类型</span>
          ${uiSelect({ id: 'aKind', value: cur.kind || '现金', options: ACC_KINDS.map((k) => ({ value: k, label: k })) })}</div>
        <label class="field"><span class="lab">起始余额</span>
          <input class="input" id="aInit" type="number" step="0.01" value="${cur.initial ?? 0}"></label>
        <label class="field"><span class="lab">从哪天开始算</span>
          <input class="input" type="date" id="aStart" value="${esc(cur.start || todayISO())}"></label>
        <div class="field"><span class="lab">当前余额</span>
          <div class="mono" style="padding:8px 1px;font-size:13px">${a ? money(accountBalance(cur)) : '—'}</div></div>
      </div>
      <p class="hint" style="margin:2px 0 0">起始日之前的流水不算进这个账户，避免把旧账重复算一遍。</p>`,
    footer: `${a ? `<button class="btn ghost sm" id="aArch">${cur.archived ? '取消归档' : '归档'}</button>` : '<span></span>'}
      <button class="btn sm" id="aSave" style="margin-left:auto">保存</button>`,
    onMount(sheet) {
      mountSelects(sheet);
      const arch = sheet.querySelector('#aArch');
      if (arch) arch.onclick = () => { put('accounts', { ...cur, archived: !cur.archived }); closeSheet(true); ctx.rerender(); };
      sheet.querySelector('#aSave').onclick = () => {
        const name = sheet.querySelector('#aName').value.trim();
        if (!name) return toast('给账户起个名字', 'err');
        put('accounts', {
          ...cur,
          name,
          kind: sheet.querySelector('#aKind').value,
          initial: Number(sheet.querySelector('#aInit').value) || 0,
          start: sheet.querySelector('#aStart').value || todayISO(),
        });
        closeSheet(true); ctx.rerender();
      };
    },
  });
}

function openReconcileSheet(a, ctx) {
  if (!a) return;
  const now = accountBalance(a);
  openSheet({
    title: '对账',
    sub: a.name,
    narrow: true,
    body: `<p class="hint" style="margin:0 0 14px">账上算出来 <b class="mono">${money(now)}</b>。填实际有多少，差额会记成一笔「对账」，原来的流水一条都不改。</p>
      <div class="grid cols-2" style="gap:0 14px">
        <label class="field"><span class="lab">实际余额</span>
          <input class="input" id="rcVal" type="number" step="0.01" value="${now}" data-autofocus></label>
        <label class="field"><span class="lab">日期</span>
          <input class="input" type="date" id="rcDate" value="${todayISO()}"></label>
      </div>`,
    footer: '<button class="btn ghost sm" data-close>取消</button><button class="btn sm" id="rcGo" style="margin-left:auto">记差额</button>',
    onMount(sheet) {
      sheet.querySelector('[data-close]').onclick = () => closeSheet();
      sheet.querySelector('#rcGo').onclick = () => {
        const v = Number(sheet.querySelector('#rcVal').value);
        const d = sheet.querySelector('#rcDate').value || todayISO();
        const r = reconcileAccount(a.id, v, d);
        closeSheet(true);
        toast(r ? `已记一笔对账 · ${money(Math.abs(Number(r.amount)))}` : '账是对的，不用调');
        ctx.rerender();
      };
    },
  });
}

function openTransferSheet(ctx) {
  const accs = activeAccounts();
  if (accs.length < 2) return toast('至少要有两个账户才能转账', 'err');
  openSheet({
    title: '账户间转账',
    sub: '不算收入也不算支出',
    narrow: true,
    body: `<div class="grid cols-2" style="gap:0 14px">
        <div class="field"><span class="lab">从</span>
          ${uiSelect({ id: 'trFrom', value: accs[0].id, options: accs.map((a) => ({ value: a.id, label: a.name })) })}</div>
        <div class="field"><span class="lab">到</span>
          ${uiSelect({ id: 'trTo', value: accs[1].id, options: accs.map((a) => ({ value: a.id, label: a.name })) })}</div>
        <label class="field"><span class="lab">金额</span>
          <input class="input" id="trAmt" type="number" step="0.01" min="0" data-autofocus></label>
        <label class="field"><span class="lab">日期</span>
          <input class="input" type="date" id="trDate" value="${todayISO()}"></label>
      </div>
      <label class="field"><span class="lab">备注</span>
        <input class="input" id="trNote" placeholder="比如：取现 / 还信用卡"></label>`,
    footer: '<button class="btn ghost sm" data-close>取消</button><button class="btn sm" id="trGo" style="margin-left:auto">转账</button>',
    onMount(sheet) {
      mountSelects(sheet);
      sheet.querySelector('[data-close]').onclick = () => closeSheet();
      sheet.querySelector('#trGo').onclick = () => {
        const from = sheet.querySelector('#trFrom').value;
        const to = sheet.querySelector('#trTo').value;
        const amt = Number(sheet.querySelector('#trAmt').value);
        if (!amt || amt <= 0) return toast('金额不对', 'err');
        if (from === to) return toast('转出和转入不能是同一个账户', 'err');
        put('ledger', makeRecord('ledger', {
          date: sheet.querySelector('#trDate').value || todayISO(),
          type: 'transfer', amount: amt, category: '转账',
          note: sheet.querySelector('#trNote').value.trim(), from, to, account: '',
        }));
        closeSheet(true);
        toast('已转账');
        ctx.rerender();
      };
    },
  });
}

/* ---------- 定期账单 ---------- */
function nextOccurrence(freq, day, month) {
  const now = new Date();
  const mk = (y, mth) => {
    const last = new Date(y, mth + 1, 0).getDate();
    return new Date(y, mth, Math.min(Math.max(1, Number(day) || 1), last));
  };
  const mth = freq === 'yearly' ? (Math.max(1, Number(month) || 1) - 1) : now.getMonth();
  let d = mk(now.getFullYear(), mth);
  if (isoOf(d) < todayISO()) {
    d = freq === 'yearly' ? mk(now.getFullYear() + 1, mth) : mk(now.getFullYear(), now.getMonth() + 1);
  }
  return isoOf(d);
}

function openRecurringEditor(r, ctx) {
  const cur = r || makeRecord('recurring', {
    name: '', type: 'expense', amount: 0, category: '居住', account: '',
    pay: '', freq: 'monthly', day: new Date().getDate(), month: new Date().getMonth() + 1,
  });
  openSheet({
    title: r ? '改定期账单' : '新的定期账单',
    sub: '到期前 3 天会在今日页提醒',
    narrow: true,
    body: `
      <label class="field"><span class="lab">名称</span>
        <input class="input" id="reName" value="${esc(cur.name || '')}" placeholder="房租 / 视频会员 / 还信用卡" data-autofocus></label>
      <div class="grid cols-2" style="gap:0 14px">
        <div class="field"><span class="lab">方向</span>
          ${uiSelect({ id: 'reType', value: cur.type || 'expense', options: [
            { value: 'expense', label: '支出' }, { value: 'income', label: '收入' },
          ] })}</div>
        <label class="field"><span class="lab">金额</span>
          <input class="input" id="reAmt" type="number" step="0.01" min="0" value="${cur.amount || ''}"></label>
        <div class="field"><span class="lab">分类</span>
          ${uiSelect({ id: 'reCat', value: cur.category || '居住', options: EXP_CATS.map((c) => ({ value: c, label: c })) })}</div>
        <div class="field"><span class="lab">账户</span>
          ${uiSelect({ id: 'reAcc', value: cur.account || '', options: [{ value: '', label: '不指定' }, ...activeAccounts().map((a) => ({ value: a.id, label: a.name }))] })}</div>
        <div class="field"><span class="lab">周期</span>
          ${uiSelect({ id: 'reFreq', value: cur.freq || 'monthly', options: [
            { value: 'monthly', label: '每月' }, { value: 'yearly', label: '每年' },
          ] })}</div>
        <label class="field"><span class="lab">几号</span>
          <input class="input" id="reDay" type="number" min="1" max="31" value="${cur.day || 1}"></label>
        <label class="field" id="reMonthWrap"><span class="lab">几月</span>
          <input class="input" id="reMonth" type="number" min="1" max="12" value="${cur.month || 1}"></label>
        <label class="field"><span class="lab">下次</span>
          <input class="input" id="reNext" type="date" value="${esc(cur.next || nextOccurrence(cur.freq || 'monthly', cur.day, cur.month))}"></label>
      </div>`,
    footer: `${r ? '<button class="btn danger sm" id="reDel">删除</button>' : '<span></span>'}
      <button class="btn sm" id="reSave" style="margin-left:auto">保存</button>`,
    onMount(sheet) {
      mountSelects(sheet);
      const freq = sheet.querySelector('#reFreq');
      const monthWrap = sheet.querySelector('#reMonthWrap');
      const typeEl = sheet.querySelector('#reType');
      typeEl.addEventListener('change', () => {
        const cats = typeEl.value === 'income' ? INC_CATS : EXP_CATS;
        setSelectOptions('reCat', cats.map((c) => ({ value: c, label: c })), cats[0]);
      });
      const sync = () => { monthWrap.hidden = freq.value !== 'yearly'; };
      freq.addEventListener('change', sync);
      sync();
      sheet.querySelector('#reSave').onclick = () => {
        const name = sheet.querySelector('#reName').value.trim();
        const amount = Number(sheet.querySelector('#reAmt').value);
        if (!name) return toast('给它起个名字', 'err');
        if (!amount || amount <= 0) return toast('金额不对', 'err');
        const freq2 = freq.value;
        const day = Math.max(1, Math.min(31, Number(sheet.querySelector('#reDay').value) || 1));
        const month = Math.max(1, Math.min(12, Number(sheet.querySelector('#reMonth').value) || 1));
        const next = sheet.querySelector('#reNext').value || nextOccurrence(freq2, day, month);
        put('recurring', {
          ...cur, name, amount, freq: freq2, day, month, next,
          type: sheet.querySelector('#reType').value,
          category: sheet.querySelector('#reCat').value,
          account: sheet.querySelector('#reAcc').value,
        });
        closeSheet(true); ctx.rerender();
      };
      const del = sheet.querySelector('#reDel');
      if (del) del.onclick = async () => {
        if (!await confirmDialog({ title: '删掉这条定期？', body: '已经记下的账不会删。', confirmText: '删除', danger: true })) return;
        remove('recurring', cur.id); closeSheet(true); ctx.rerender();
      };
    },
  });
}

function openRecurringSheet(ctx) {
  const rows = recurringList().sort((a, b) => ((a.next || '') < (b.next || '') ? -1 : 1));
  openSheet({
    title: '定期账单',
    sub: '到期前 3 天出现在今日',
    body: `<div class="acc-manage">
      ${rows.length ? rows.map((r) => `<div class="acc-manage-row">
        <div class="am-main"><b>${esc(r.name)}</b>
          <small>${r.freq === 'yearly' ? `每年 ${r.month} 月 ${r.day} 日` : `每月 ${r.day} 日`} · 下次 ${esc(r.next || '—')}${r.account ? ' · ' + esc(accountName(r.account)) : ''}</small></div>
        <span class="mono">${money(r.amount)}</span>
        <button class="btn ghost sm" data-re="${r.id}">改</button>
      </div>`).join('') : '<p class="hint" style="margin:4px 2px 14px">还没有定期账单。</p>'}
    </div>
    <button class="btn ghost sm" id="reNew" style="margin-top:16px">＋ 新的定期账单</button>`,
    footer: '<button class="btn sm" id="reDone" style="margin-left:auto">完成</button>',
    onMount(sheet) {
      sheet.querySelector('#reDone').onclick = () => { closeSheet(true); ctx.rerender(); };
      sheet.querySelector('#reNew').onclick = () => openRecurringEditor(null, ctx);
      sheet.querySelectorAll('[data-re]').forEach((b) => b.onclick = () => openRecurringEditor(find('recurring', b.dataset.re), ctx));
    },
    onClose() { ctx.rerender(); },
  });
}

/* ============================== SHELF ============================== */
const KINDS = { book: '书', film: '影', music: '音', link: '链', quote: '句' };
/* 全局筛选用的一套泛称；单条记录用下面按类型分的说法 */
const STATUS = { doing: '在读/看', done: '已完成', wish: '想读/看' };
const STATUS_KEYS = ['wish', 'doing', 'done'];

/* 书 / 影 / 音 / 链 / 句，说的是不同的事：读、看、听、存一句。
   表单、卡片、小窗里的措辞都从这张表取，换类型就整套换掉。 */
const SHELF_META = {
  book: {
    title: '书名', tPh: '比如：禅与摩托车维修艺术',
    by: '作者', byPh: '谁写的',
    prog: '读到哪了', progPh: '比如 62',
    start: '开始读', end: '读完',
    note: '笔记 / 摘录', notePh: '抄一句，或者写两句想法',
    logHint: '每读一次记一句，日后能看见这本书陪你走了多久。',
    status: ['想读', '在读', '读完'], verb: '读到',
  },
  film: {
    title: '片名', tPh: '比如：海上钢琴师',
    by: '导演 / 主演', byPh: '谁拍的',
    prog: '看到哪了', progPh: '比如 40',
    start: '开始看', end: '看完',
    note: '短评 / 台词', notePh: '记一句台词，或者一句短评',
    logHint: '每看一次记一句：看到哪、想到什么。',
    status: ['想看', '在看', '看完'], verb: '看到',
  },
  music: {
    title: '专辑 / 曲名', tPh: '比如：Kind of Blue',
    by: '音乐人', byPh: '谁做的',
    prog: '听到哪了', progPh: '比如 30',
    start: '开始听', end: '听完',
    note: '听后感 / 歌词', notePh: '哪一段最好听',
    logHint: '每听一遍记一句：听到哪首、什么感觉。',
    status: ['想听', '在听', '听完'], verb: '听到',
  },
  link: {
    title: '标题', tPh: '这篇文章叫什么',
    by: '站点 / 作者', byPh: '哪里看到的',
    prog: '读到哪了', progPh: '比如 70',
    start: '开始读', end: '读完',
    note: '摘录 / 想法', notePh: '存一句，日后能找回来',
    logHint: '每次回来读一点，就记一句。',
    status: ['待读', '在读', '读完'], verb: '读到',
  },
  quote: {
    title: '这句话', tPh: '把那句话抄在这里',
    by: '出自', byPh: '谁说的 / 哪本书',
    prog: '', progPh: '',
    start: '记于', end: '用上',
    note: '为什么记它', notePh: '它让你想到了什么',
    logHint: '后来又想起它的时候，记一笔。',
    status: ['想记', '记下', '用过'], verb: '',
  },
};
const shelfMeta = (kind) => SHELF_META[kind] || SHELF_META.book;
const shelfStatusText = (s) => shelfMeta(s.kind).status[Math.max(0, STATUS_KEYS.indexOf(s.status || 'wish'))];
let shelfKind = '';
let shelfStatus = '';

export function renderShelf(ctx) {
  const all = [...list('shelf')].sort(byRev);
  const items = all
    .filter((s) => !shelfKind || s.kind === shelfKind)
    .filter((s) => !shelfStatus || (s.status || 'wish') === shelfStatus);
  const counts = Object.keys(KINDS).map((k) => [k, all.filter((s) => s.kind === k).length]);
  const statusCounts = Object.keys(STATUS).map((k) => [k, all.filter((s) => (s.status || 'wish') === k).length]);

  const hueOf = (str) => {
    let h = 17;
    for (const ch of String(str || '')) h = (h * 31 + (ch.codePointAt(0) || 0)) % 360;
    return h;
  };

  const html = `
    ${head('Shelf · 书影音与摘录', '收藏',
      `<button class="btn ghost sm" data-act="year">${icon('chart', 14)} 这一年</button>
       <button class="btn sm" data-act="new">${icon('plus', 15)} 添加</button>`)}
    <div class="chip-row" style="margin-bottom:8px">
      <button class="chip ${!shelfKind ? 'on' : ''}" data-k="">全部 ${all.length}</button>
      ${counts.filter(([, n]) => n).map(([k, n]) => `<button class="chip ${shelfKind === k ? 'on' : ''}" data-k="${k}">${KINDS[k]} ${n}</button>`).join('')}
    </div>
    <div class="chip-row" style="margin-bottom:18px">
      <button class="chip ${!shelfStatus ? 'on' : ''}" data-st="">所有状态</button>
      ${statusCounts.filter(([, n]) => n).map(([k, n]) => `<button class="chip ${shelfStatus === k ? 'on' : ''}" data-st="${k}">${STATUS[k]} ${n}</button>`).join('')}
    </div>
    ${items.length ? `<div class="shelf-grid">${items.map((s) => {
      const first = (s.title || '?').trim().slice(0, 1) || '?';
      const logs = Array.isArray(s.log) ? s.log : [];
      return `
      <article class="shelf-card ${s.cover ? 'has-cover' : ''}" data-s="${s.id}" data-moment-shelf="${s.id}">
        <div class="sh-cover" style="--cv-h:${hueOf(s.title)}">
          ${s.cover ? `<img src="${s.cover}" alt="">` : `<span class="sh-glyph">${esc(first)}</span>`}
          <span class="sh-kind">${KINDS[s.kind] || '书'} · ${shelfStatusText(s)}</span>
          ${s.progress ? `<span class="sh-prog"><i style="width:${Math.min(100, Number(s.progress))}%"></i></span>` : ''}
        </div>
        <div class="sh-body">
          <div class="st">${esc(s.title || '未命名')}</div>
          <div class="cr">${esc(s.creator || '')}</div>
          <div class="foot">
            ${s.rating ? `<span class="rate">${[1, 2, 3, 4, 5].map((i) => `<i class="${i <= s.rating ? 'on' : ''}"></i>`).join('')}</span>` : ''}
            ${s.progress ? `<span class="sp-n">${Number(s.progress)}%</span>` : ''}
            ${logs.length ? `<span class="sp-n dim">读了 ${new Set(logs.map((l) => l.date)).size} 天</span>` : ''}
            ${(s.status === 'done' && s.finishedAt) ? `<span class="sp-n">完成于 ${esc(String(s.finishedAt).slice(5))}</span>` : ''}
            ${s.note ? `<span class="sh-note">${esc(s.note.slice(0, 30))}</span>` : ''}
          </div>
        </div>
      </article>`;
    }).join('')}</div>`
      : emptyState('书架还是空的。记下正在读的书、想看的电影。', `<button class="btn sm" data-act="new">添加第一条</button>`)}`;

  return {
    html,
    bind(root) {
      root.querySelectorAll('[data-k]').forEach((b) => b.onclick = () => { shelfKind = b.dataset.k; ctx.rerender(); });
      root.querySelectorAll('[data-st]').forEach((b) => b.onclick = () => { shelfStatus = b.dataset.st; ctx.rerender(); });
      root.querySelectorAll('[data-s]').forEach((c) => c.onclick = () => openShelfEditor(find('shelf', c.dataset.s), ctx));
      root.querySelector('[data-act="new"]')?.addEventListener('click', () => openShelfEditor(null, ctx));
      root.querySelector('[data-act="year"]')?.addEventListener('click', () => openShelfYear(ctx));
      let pending = '';
      try { pending = sessionStorage.getItem('inksime.openShelf') || ''; } catch { /* ignore */ }
      if (pending) {
        try { sessionStorage.removeItem('inksime.openShelf'); } catch { /* ignore */ }
        setTimeout(() => { const s = find('shelf', pending); if (s) openShelfEditor(s, ctx); }, 60);
      }
    },
  };
}

/* 收藏的「这一年」：读完几本、最高分、最勤的月份 */
function openShelfYear(ctx) {
  const year = Number(todayISO().slice(0, 4));
  const inYear = (x) => Number(String(x.finishedAt || '').slice(0, 4)) === year;
  const doneList = list('shelf').filter((x) => x.status === 'done' && inYear(x));
  const all = list('shelf').filter(inYear);
  const byKind = (k) => doneList.filter((x) => (x.kind || 'book') === k);
  const rated = doneList.filter((x) => Number(x.rating) > 0);
  const avg = rated.length ? (rated.reduce((n, x) => n + Number(x.rating), 0) / rated.length) : 0;
  const top = rated.slice().sort((a, b) => (b.rating - a.rating) || String(b.finishedAt).localeCompare(String(a.finishedAt))).slice(0, 5);
  const months = Array.from({ length: 12 }, (_, i) => {
    const mm = `${year}-${String(i + 1).padStart(2, '0')}`;
    return doneList.filter((x) => String(x.finishedAt || '').startsWith(mm)).length;
  });
  const peak = months.indexOf(Math.max(...months));
  const tagMap = new Map();
  doneList.forEach((x) => (x.tags || []).forEach((t) => tagMap.set(t, (tagMap.get(t) || 0) + 1)));
  const tags = [...tagMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  const text = () => {
    const lines = [`${year} · 书影音`, '', `读完 ${byKind('book').length} 本 · 看完 ${byKind('film').length} 部 · 听完 ${byKind('music').length} 张`,
      avg ? `平均 ${avg.toFixed(1)} 分` : '', ...top.map((x) => `${'★'.repeat(x.rating)} ${x.title}`), '', '来自 INKSiME'];
    return lines.filter(Boolean).join('\n');
  };

  openSheet({
    title: `${year} · 书影音`,
    sub: doneList.length ? `这一年完成 ${doneList.length} 条` : '今年还没有完成的收藏',
    body: `
      <div class="yr-shelf-stats">
        <div><b>${byKind('book').length}</b><span>本书</span></div>
        <div><b>${byKind('film').length}</b><span>部电影</span></div>
        <div><b>${byKind('music').length}</b><span>张专辑</span></div>
        <div><b>${avg ? avg.toFixed(1) : '—'}</b><span>平均分</span></div>
      </div>
      ${peak >= 0 && months[peak] ? `<p class="hint" style="margin:2px 0 16px">最勤的是 ${peak + 1} 月，完成了 ${months[peak]} 条。</p>` : ''}
      <div class="yr-bars">${months.map((n, i) => `<div class="yr-bar" title="${i + 1} 月 · ${n} 条">
        <i style="height:${n ? Math.max(8, Math.round((n / Math.max(1, ...months)) * 100)) : 2}%"></i><span>${i + 1}</span></div>`).join('')}</div>
      ${top.length ? `<div class="field" style="margin-top:18px"><span class="lab">最高分的几条</span>
        ${top.map((x) => `<div class="yr-top"><span>${'★'.repeat(x.rating)}</span><b>${esc(x.title)}</b><i>${esc(x.creator || '')}</i></div>`).join('')}</div>` : ''}
      ${tags.length ? `<div class="field"><span class="lab">今年的标签</span>
        <div class="chip-row" style="margin:0">${tags.map(([t, n]) => `<span class="chip">#${esc(t)} ${n}</span>`).join('')}</div></div>` : ''}`,
    footer: `<button class="btn ghost sm" id="syCopy">复制文字</button>
      <button class="btn ghost sm" id="syShare">加密分享</button>
      <button class="btn sm" id="syOk" style="margin-left:auto">好了</button>`,
    onMount(sheet) {
      sheet.querySelector('#syOk').onclick = () => closeSheet();
      sheet.querySelector('#syCopy').onclick = async () => {
        try { await navigator.clipboard.writeText(text()); toast('已复制'); }
        catch { toast('复制失败', 'err'); }
      };
      sheet.querySelector('#syShare').onclick = async () => {
        const pass = await askPassphrase();
        if (!pass) return;
        const html = await buildShareHtml({ title: `${year} 年 · 书影音`, body: text(), passphrase: pass });
        downloadShare(html, `INKSiME-${year}-书影音`);
        toast('已生成分享文件');
      };
    },
  });
}

function openShelfEditor(item, ctx) {
  const cur = item || makeRecord('shelf', { kind: 'book', title: '', creator: '', status: 'wish', rating: 0, note: '', url: '' });
  let cover = cur.cover || '';
  let logs = Array.isArray(cur.log) ? [...cur.log] : [];
  let logDirty = false;
  openSheet({
    title: item ? '编辑收藏' : '添加收藏',
    body: `
      <div class="cover-pick" id="kCoverWrap">
        <div class="cp-img" id="kCover">${cover ? `<img src="${cover}" alt="">` : '<span>还没有封面</span>'}</div>
        <div class="cp-side">
          <button class="btn ghost sm" id="kCoverPick">${icon('image', 14)} 选一张封面</button>
          <button class="btn quiet sm" id="kCoverDel" ${cover ? '' : 'hidden'}>移除</button>
          <p class="hint">2:3，压到 400×600 存在本机，不上传。</p>
        </div>
      </div>
      <div class="grid cols-2" style="gap:0 14px">
        <div class="field"><span class="lab">类型</span>
          ${uiSelect({ id: 'kKind', value: cur.kind || 'book',
            options: Object.entries(KINDS).map(([k, n]) => ({ value: k, label: n })) })}</div>
        <div class="field"><span class="lab">状态</span>
          ${uiSelect({ id: 'kStatus', value: cur.status || 'wish',
            options: STATUS_KEYS.map((k, i) => ({ value: k, label: shelfMeta(cur.kind).status[i] })) })}</div>
      </div>
      <label class="field"><span class="lab" id="kTitleLab">${shelfMeta(cur.kind).title}</span>
        <input class="input" id="kTitle" value="${esc(cur.title || '')}" data-autofocus placeholder="${esc(shelfMeta(cur.kind).tPh)}"></label>
      <label class="field"><span class="lab" id="kByLab">${shelfMeta(cur.kind).by}</span>
        <input class="input" id="kCreator" value="${esc(cur.creator || '')}" placeholder="${esc(shelfMeta(cur.kind).byPh)}"></label>
      <div class="grid cols-2" style="gap:0 14px">
        <div class="field"><span class="lab">评分</span>
          ${uiSelect({ id: 'kRating', value: String(cur.rating || 0), options: [
            { value: '0', label: '未评分' },
            ...([1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: '★'.repeat(n) }))),
          ] })}</div>
        <label class="field" id="kProgField"><span class="lab" id="kProgLab">${shelfMeta(cur.kind).prog ? `${shelfMeta(cur.kind).prog} %` : ''}</span>
          <input class="input" id="kProg" type="number" min="0" max="100" step="5" value="${cur.progress || ''}" placeholder="${esc(shelfMeta(cur.kind).progPh)}"></label>
        <label class="field"><span class="lab" id="kStartLab">${shelfMeta(cur.kind).start}</span>
          <input class="input" type="date" id="kStart" value="${esc(cur.startedAt || '')}"></label>
        <label class="field"><span class="lab" id="kEndLab">${shelfMeta(cur.kind).end}</span>
          <input class="input" type="date" id="kEnd" value="${esc(cur.finishedAt || '')}"></label>
      </div>
      <label class="field"><span class="lab" id="kNoteLab">${shelfMeta(cur.kind).note}</span>
        <textarea class="textarea" id="kNote" rows="4" placeholder="${esc(shelfMeta(cur.kind).notePh)}" data-moment-kind="shelf" data-moment-ref="${cur.id}" data-moment-display="${esc(cur.title || '一条收藏')}">${esc(cur.note || '')}</textarea></label>

      <div class="field"><span class="lab">日志 <span class="dim" id="kLogN"></span></span>
        <div class="rd-log" id="kLogList"></div>
        <div class="rd-add">
          <input class="input" id="kLogNote" placeholder="${esc(shelfMeta(cur.kind).logHint)}">
          <input class="input" id="kLogProg" type="number" min="0" max="100" placeholder="%" style="width:64px;flex:0 0 auto">
          <button class="btn ghost sm" id="kLogAdd">记一笔</button>
        </div>
        <p class="hint" id="kLogHint">点「记一笔」先攒着，保存时一起写进这条记录。</p>
      </div>

      <div class="grid cols-2" style="gap:0 14px">
        <label class="field"><span class="lab">标签</span>
          <input class="input" id="kTags" value="${esc((cur.tags || []).join(' '))}" placeholder="空格分隔"></label>
        <label class="field"><span class="lab">链接</span>
          <input class="input" id="kUrl" value="${esc(cur.url || '')}" placeholder="https://"></label>
      </div>`,
    footer: `<button class="btn quiet icon" id="kToBoard" title="贴到剪贴板">${icon('board', 16)}</button>
      ${item ? `<button class="btn quiet icon" id="kDel" title="删除">${icon('trash', 16)}</button>
        <button class="btn quiet icon" id="kGraph" title="关系图">${icon('share', 16)}</button>` : ''}
      <button class="btn sm" id="kSave" style="margin-left:auto">保存</button>`,
    onMount(sheet) {
      mountSelects(sheet);
      const coverEl = sheet.querySelector('#kCover');
      const delCover = sheet.querySelector('#kCoverDel');
      const renderCover = () => {
        coverEl.innerHTML = cover ? `<img src="${cover}" alt="">` : '<span>还没有封面</span>';
        delCover.hidden = !cover;
      };
      renderCover();
      sheet.querySelector('#kCoverPick').onclick = async () => {
        const data = await pickCover();
        if (!data) return;
        cover = data;
        renderCover();
      };
      delCover.onclick = () => { cover = ''; renderCover(); };
      sheet.querySelector('#kToBoard').onclick = (ev) => {
        const t = sheet.querySelector('#kTitle').value.trim();
        const note = sheet.querySelector('#kNote').value.trim();
        const by = sheet.querySelector('#kCreator').value.trim();
        if (!t && !note) { toast('先写一句，再贴到剪贴板'); return; }
        pickBoardAt(ev.currentTarget.getBoundingClientRect(), async (bid, name) => {
          await quoteToBoard({ title: t || note.slice(0, 24), creator: by, note: t ? note : '' }, bid);
          toast(`已贴到「${name}」`);
        });
      };
      sheet.querySelector('#kGraph')?.addEventListener('click', () => {
        sheet.querySelector('#kSave')?.click();
        setTimeout(() => openRelationGraph(ctx, 'shelf', cur.id), 220);
      });

      const logList = sheet.querySelector('#kLogList');
      const logN = sheet.querySelector('#kLogN');
      const renderLogs = () => {
        logN.textContent = logs.length ? `${logs.length} 条 · ${new Set(logs.map((l) => l.date)).size} 天` : '';
        logList.innerHTML = logs.length
          ? logs.slice(-5).reverse().map((l) => `<div class="rd-row">
              <span class="mono">${esc(l.date || '')}</span>
              ${l.progress != null ? `<span class="rd-p">${Number(l.progress)}%</span>` : ''}
              <span class="rd-t">${esc(l.note || '')}</span>
            </div>`).join('')
          : `<p class="hint" style="margin:2px 0 8px">还没有日志。${esc(shelfMeta(sheet.querySelector('#kKind').value).logHint)}</p>`;
      };
      renderLogs();

      const statusEl = sheet.querySelector('#kStatus');
      const kindEl = sheet.querySelector('#kKind');
      const progEl = sheet.querySelector('#kProg');
      const endEl = sheet.querySelector('#kEnd');
      const progField = sheet.querySelector('#kProgField');
      const statusOptions = (kind) => STATUS_KEYS.map((k, i) => ({ value: k, label: shelfMeta(kind).status[i] }));

      /* 换类型 = 换一整套说法：读 / 看 / 听 / 存一句，不是只换个字 */
      const syncKind = () => {
        const k = kindEl.value;
        const meta = shelfMeta(k);
        sheet.querySelector('#kTitleLab').textContent = meta.title;
        sheet.querySelector('#kTitle').placeholder = meta.tPh;
        sheet.querySelector('#kByLab').textContent = meta.by;
        sheet.querySelector('#kCreator').placeholder = meta.byPh;
        progField.hidden = !meta.prog;
        sheet.querySelector('#kProgLab').textContent = meta.prog ? `${meta.prog} %` : '';
        progEl.placeholder = meta.progPh;
        sheet.querySelector('#kStartLab').textContent = meta.start;
        sheet.querySelector('#kEndLab').textContent = meta.end;
        sheet.querySelector('#kNoteLab').textContent = meta.note;
        sheet.querySelector('#kNote').placeholder = meta.notePh;
        sheet.querySelector('#kLogNote').placeholder = meta.logHint;
        sheet.querySelector('#kLogProg').hidden = !meta.prog;
        if (!logs.length) renderLogs();
        // 一句话不需要封面；书影音需要
        sheet.querySelector('#kCoverWrap').hidden = k === 'quote';
        const keep = statusEl.value || 'wish';
        setSelectOptions('kStatus', statusOptions(k), keep);
      };
      kindEl.addEventListener('change', syncKind);

      const syncProgress = () => {
        if (statusEl.value === 'done') {
          progEl.value = '100';
          if (!endEl.value) endEl.value = todayISO();
        }
      };
      statusEl.addEventListener('change', syncProgress);
      progEl.addEventListener('change', () => {
        const v = Number(progEl.value);
        if (v >= 100 && statusEl.value !== 'done') {
          setSelectOptions('kStatus', statusOptions(kindEl.value), 'done');
        }
      });

      const addLog = () => {
        const note = sheet.querySelector('#kLogNote').value.trim();
        const prog = Number(sheet.querySelector('#kLogProg').value);
        if (!note && !prog) return toast('写一句，或者填个进度', 'err');
        logs.push({ date: todayISO(), progress: Number.isFinite(prog) && prog > 0 ? Math.min(100, prog) : (Number(progEl.value) || 0), note, at: Date.now() });
        logDirty = true;
        sheet.querySelector('#kLogNote').value = '';
        sheet.querySelector('#kLogProg').value = '';
        renderLogs();
      };
      sheet.querySelector('#kLogAdd').onclick = addLog;
      sheet.querySelector('#kLogNote').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addLog(); } });

      sheet.querySelector('#kSave').onclick = () => {
        const title = sheet.querySelector('#kTitle').value.trim();
        if (!title) return toast('标题不能为空', 'err');
        const status = sheet.querySelector('#kStatus').value;
        const progress = Math.max(0, Math.min(100, Number(progEl.value) || 0));
        const pendingNote = sheet.querySelector('#kLogNote').value.trim();
        if (!logDirty && (pendingNote || (item && progress !== (Number(cur.progress) || 0)))) {
          logs.push({ date: todayISO(), progress, note: pendingNote, at: Date.now() });
        }
        put('shelf', {
          ...cur, title,
          kind: sheet.querySelector('#kKind').value,
          status,
          creator: sheet.querySelector('#kCreator').value.trim(),
          rating: Number(sheet.querySelector('#kRating').value) || 0,
          progress,
          startedAt: sheet.querySelector('#kStart').value || '',
          finishedAt: sheet.querySelector('#kEnd').value || '',
          tags: sheet.querySelector('#kTags').value.split(/[\s,，]+/).map((x) => x.trim()).filter(Boolean).slice(0, 8),
          note: sheet.querySelector('#kNote').value,
          url: sheet.querySelector('#kUrl').value.trim(),
          cover,
          log: logs.slice(-200),
        });
        closeSheet(true); ctx.rerender();
      };
      const del = sheet.querySelector('#kDel');
      if (del) del.onclick = async () => {
        if (!await confirmDialog({ title: '从收藏中移除？', confirmText: '删除', danger: true })) return;
        remove('shelf', cur.id); closeSheet(true); ctx.rerender();
      };
    },
  });
}

/* ============================== 时间胶囊（独立模块） ==============================
   以前它藏在笔记的「封存至」里，用户根本不知道有这回事。现在是一等公民：
   自己的入口、自己的列表、自己的倒计时（精确到秒）。
   ==================================================================== */
let capTimer = null;

export function renderCapsules(ctx) {
  const all = capsuleList();
  const sealed = all.filter((n) => isSealed(n));
  const ready = all.filter((n) => !isSealed(n) && !n.unsealedAt);
  const opened = all.filter((n) => !isSealed(n) && n.unsealedAt)
    .sort((a, b) => (b.unsealedAt || 0) - (a.unsealedAt || 0));

  const next = sealed[0];
  const nextMs = next ? sealMs(next.sealedUntil) : 0;

  const row = (n, mode) => {
    const target = sealMs(n.sealedUntil);
    const born = n.createdAt || target - 86400000;
    const pct = Math.max(2, Math.min(100, ((Date.now() - born) / Math.max(1, target - born)) * 100));
    const isReady = mode === 'ready';
    const left = target - Date.now();
    return `<div class="cap-row${isReady ? ' ready' : ''}">
      <span class="cap-seal"></span>
      <div class="cap-main">
        <b>${esc(n.title || '无标题')}</b>
        <i>${esc(fmtWhen(n.sealedUntil))} ${isReady ? '到期' : '开启'}${(() => {
          const days = n.createdAt ? Math.floor((Date.now() - n.createdAt) / 86400000) : 0;
          if (days >= 1) return ` · 已封存 ${days} 天`;
          return String(n.sealedUntil).slice(0, 10) === todayISO() ? ' · 今天' : '';
        })()}${n.place ? ' · ' + esc(n.place) : ''}${n.people ? ' · 与 ' + esc(n.people) : ''}</i>
        ${isReady ? '' : `<div class="cap-track"><i style="width:${pct}%"></i></div>`}
      </div>
      <span class="cap-cd${isReady ? ' ready' : ''}" ${isReady ? '' : `data-cd="${target}"`}>${isReady ? '可以拆了' : countdown(left)}</span>
      ${isReady
        ? `<button class="btn sm" data-open-cap="${n.id}" ${S.vault?.settings?.unsealRitual !== false ? 'title="按住左键，划过蜡封"' : ''}>拆封</button>`
        : `<button class="btn ghost sm" data-edit-cap="${n.id}">${icon('edit', 13)} 调整</button>`}
    </div>`;
  };

  const html = `
    ${head('Capsules · 写给以后', '时间胶囊',
      `<span class="hint">${sealed.length} 封在等 · ${ready.length} 封可以拆</span>
       <button class="btn sm" data-act="new">${icon('plus', 15)} 封一封</button>`)}

    <section class="cap-hero">
      <div class="ch-l">
        <h2>${next ? '还有一封信在等你' : (ready.length ? '有信到了' : '现在没有封存中的胶囊')}</h2>
        <p>${next
          ? `「${esc(next.title || '无标题')}」会在 ${esc(fmtWhen(next.sealedUntil))} 打开。<br>到期之前，它不会出现在笔记、搜索和日历里。`
          : (ready.length
            ? '到期的那几封已经在下面了，拆开就不会再合上。'
            : '写下此刻的想法，定一个未来的时刻。到期之前，连你自己也看不到。')}</p>
        ${!next && !ready.length ? `<button class="btn sm" style="margin-top:16px" data-act="new">${icon('plus', 14)} 写第一封</button>` : ''}
      </div>
      ${next ? `<div class="ch-clock">
        <b data-cd="${nextMs}">${countdown(nextMs - Date.now())}</b>
        <span>距离拆封</span>
      </div>` : ''}
    </section>

    ${ready.length ? `<section class="card" style="margin-bottom:18px">
      <div class="card-head"><h3>可以拆封了</h3><span class="more">${ready.length}</span></div>
      ${ready.map((n) => row(n, 'ready')).join('')}
    </section>` : ''}

    <section class="card" style="margin-bottom:18px">
      <div class="card-head"><h3>封存中</h3><span class="more">${sealed.length}</span></div>
      ${sealed.length ? sealed.map((n) => row(n, 'sealed')).join('')
        : '<div class="hint" style="padding:20px 2px">还没有封存中的胶囊。封一封，到期之前它不会出现在任何地方。</div>'}
    </section>

    ${opened.length ? `<section class="card">
      <div class="card-head"><h3>已经拆开的</h3><span class="more">${opened.length}</span></div>
      ${opened.slice(0, 8).map((n) => `<div class="cap-row">
        <span class="cap-seal" style="opacity:.45"></span>
        <div class="cap-main"><b>${esc(n.title || '无标题')}</b>
          <i>${esc(fmtWhen(n.sealedUntil))} 封 · ${esc(relTime(n.unsealedAt))}拆</i></div>
        <button class="btn ghost sm" data-read-cap="${n.id}">重读</button>
      </div>`).join('')}
    </section>` : ''}`;

  return {
    html,
    bind(root) {
      clearInterval(capTimer);
      let crossed = false;
      capTimer = setInterval(() => {
        if (!root.isConnected) { clearInterval(capTimer); return; }
        const now = Date.now();
        root.querySelectorAll('[data-cd]').forEach((el) => {
          const left = Number(el.dataset.cd) - now;
          el.textContent = left > 0 ? countdown(left) : '可以拆了';
          el.classList.toggle('hot', left > 0 && left < 3600e3);
          if (left <= 0) {
            el.classList.add('ready');
            if (el.tagName !== 'B') crossed = true;
          }
        });
        if (crossed) { crossed = false; ctx.rerender(); }
      }, 1000);

      const unseal = (n) => { if (n) unsealThenOpen(n, ctx); };

      root.querySelectorAll('[data-open-cap]').forEach((b) => b.onclick = () => {
        unseal(find('notes', b.dataset.openCap));
      });
      root.querySelectorAll('[data-read-cap]').forEach((b) => b.onclick = () => {
        const n = find('notes', b.dataset.readCap);
        if (n) openNoteEditor(n, ctx);
      });
      root.querySelectorAll('[data-edit-cap]').forEach((b) => b.onclick = () => {
        const n = find('notes', b.dataset.editCap);
        if (n) openCapsuleEditor(n, ctx);
      });
      root.querySelectorAll('[data-act="new"]').forEach((b) => b.onclick = () => openCapsuleEditor(null, ctx));
    },
  };
}

const SEAL_PRESETS = [
  ['1 小时后', 3600e3], ['明天此刻', 86400e3], ['一周后', 7 * 86400e3],
  ['一个月后', 30 * 86400e3], ['一年后', 365 * 86400e3],
];

function openCapsuleEditor(note, ctx) {
  const cur = note || makeRecord('notes', { title: '', body: '', tags: [], pinned: false });
  const body = `
    <label class="field"><span class="lab">标题</span>
      <input class="input" id="cTitle" value="${esc(cur.title || '')}" data-autofocus
        placeholder="给未来的自己一句话"></label>
    <label class="field"><span class="lab">内容</span>
      <textarea class="textarea" id="cBody" rows="7" placeholder="现在就写。到期之前，它不会出现在任何地方。">${esc(cur.body || '')}</textarea></label>
    <label class="field"><span class="lab">封存至</span>
      <input class="input" type="datetime-local" step="1" id="cSeal"
        value="${esc(cur.sealedUntil || '')}"></label>
    <div class="meta-sug" style="margin:-6px 0 14px">
      ${SEAL_PRESETS.map(([label, ms]) => `<button type="button" data-preset="${ms}">${label}</button>`).join('')}
    </div>
    <div class="grid cols-2" style="gap:0 16px">
      <label class="field"><span class="lab">地点</span>
        <input class="input" id="cPlace" value="${esc(cur.place || '')}" placeholder="在哪写的"></label>
      <label class="field"><span class="lab">和谁</span>
        <input class="input" id="cPeople" value="${esc(cur.people || '')}" placeholder="和谁"></label>
    </div>
    <p class="hint" style="margin-top:4px">封存之后，到期之前它不会出现在笔记、搜索、日历或统计里。</p>`;

  openSheet({
    title: note ? '改这封胶囊' : '封一封新的',
    sub: '精确到秒',
    narrow: true,
    body,
    footer: `<span class="hint" id="cHint"></span>
      <button class="btn sm" id="cSave" style="margin-left:auto">封存</button>`,
    onMount(sheet) {
      const sealEl = sheet.querySelector('#cSeal');
      const hint = sheet.querySelector('#cHint');
      const update = () => {
        const ms = sealEl.value ? sealMs(sealEl.value) - Date.now() : 0;
        hint.textContent = sealEl.value && ms > 0
          ? `还有 ${countdown(ms)}`
          : (sealEl.value ? '这个时间已经过去了' : '选一个未来的时刻');
      };
      const presetAt = (ms) => {
        const d = new Date(Date.now() + ms);
        const p = (n) => String(n).padStart(2, '0');
        sealEl.value = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
        update();
      };
      sheet.querySelectorAll('[data-preset]').forEach((b) => b.onclick = () => presetAt(Number(b.dataset.preset)));
      sealEl.addEventListener('change', update);
      update();

      sheet.querySelector('#cSave').onclick = () => {
        const title = sheet.querySelector('#cTitle').value.trim();
        const text = sheet.querySelector('#cBody').value;
        const sealedUntil = sealEl.value;
        if (!sealedUntil) return toast('请选一个封存时间', 'err');
        if (sealMs(sealedUntil) <= Date.now()) return toast('封存时间要在未来', 'err');
        if (!title && !text.trim()) return toast('至少写一句', 'err');
        put('notes', {
          ...cur, title, body: text, sealedUntil,
          unsealedAt: null,
          place: sheet.querySelector('#cPlace').value.trim(),
          people: sheet.querySelector('#cPeople').value.trim(),
        });
        closeSheet(true);
        toast(`已封存，${fmtWhen(sealedUntil)} 见`);
        ctx.rerender();
      };
    },
  });
}

/* ============================== SEARCH ============================== */
let sq = '';
let sTag = '';
const HIST_KEY = 'inksime.search.history';

function searchHistory() {
  try { return JSON.parse(localStorage.getItem(HIST_KEY) || '[]'); } catch { return []; }
}
function rememberSearch(q) {
  const v = String(q || '').trim();
  if (!v) return;
  const h = searchHistory().filter((x) => x !== v);
  h.unshift(v);
  try { localStorage.setItem(HIST_KEY, JSON.stringify(h.slice(0, 8))); } catch { /* ignore */ }
}

function hl(text, q) {
  const src = String(text || '');
  if (!q) return esc(src);
  const i = src.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return esc(src);
  return `${esc(src.slice(0, i))}<mark class="hl">${esc(src.slice(i, i + q.length))}</mark>${esc(src.slice(i + q.length))}`;
}

/* ---------- 搜索语法 ----------
   类型:待办  标签:工作  早于:2026-01  晚于:2025-06  含:某个词
   不写类型的词照旧当普通关键词。 */
const SMART_KEY = 'inksime.smart';
const TYPE_ALIAS = {
  笔记: 'note', note: 'note', notes: 'note',
  待办: 'todo', todo: 'todo', todos: 'todo',
  日记: 'journal', journal: 'journal',
  收藏: 'shelf', shelf: 'shelf',
  账目: 'ledger', ledger: 'ledger',
  打卡: 'habit', habit: 'habit',
  剪贴板: 'board', board: 'board',
  贴纸: 'sticker', sticker: 'sticker',
};
function parseQuery(raw) {
  const out = { text: [], types: [], tags: [], before: '', after: '' };
  for (const part of String(raw || '').trim().split(/\s+/).filter(Boolean)) {
    const m = /^(类型|type|标签|tag|早于|before|晚于|after|含|in):(.+)$/i.exec(part);
    if (!m) { out.text.push(part); continue; }
    const k = m[1].toLowerCase();
    const v = m[2];
    if (k === '类型' || k === 'type') {
      const t = TYPE_ALIAS[v.toLowerCase()] || TYPE_ALIAS[v];
      if (t) out.types.push(t);
    } else if (k === '标签' || k === 'tag') out.tags.push(v.replace(/^#/, ''));
    else if (k === '早于' || k === 'before') out.before = v;
    else if (k === '晚于' || k === 'after') out.after = v;
    else out.text.push(v);
  }
  out.q = out.text.join(' ').toLowerCase();
  out.active = !!(out.types.length || out.tags.length || out.before || out.after);
  return out;
}
export function smartLists() {
  try { return JSON.parse(localStorage.getItem(SMART_KEY) || '[]') || []; } catch { return []; }
}
export function addSmartList(name, query) {
  const list = smartLists();
  const it = { id: 's' + Date.now().toString(36), name: String(name || '').slice(0, 24), q: String(query || '').slice(0, 120) };
  list.unshift(it);
  try { localStorage.setItem(SMART_KEY, JSON.stringify(list.slice(0, 12))); } catch { /* ignore */ }
  return it;
}
export function removeSmartList(id) {
  const list = smartLists().filter((x) => x.id !== id);
  try { localStorage.setItem(SMART_KEY, JSON.stringify(list)); } catch { /* ignore */ }
}

async function collectItems(rawQ, tag) {
  const P = parseQuery(rawQ);
  const q = P.q;
  const items = [];
  const hit = (s2) => !q || String(s2 || '').toLowerCase().includes(q);
  const want = (t) => !P.types.length || P.types.includes(t);
  const dateOk = (d) => {
    if (!P.before && !P.after) return true;
    if (!d) return false;
    if (P.before && d >= P.before) return false;
    if (P.after && d <= P.after) return false;
    return true;
  };
  const tagOk = (tags) => !P.tags.length || P.tags.every((t) => (tags || []).includes(t));
  const noteRow = (n) => ({
    kind: '笔记',
    title: n.title || '无标题',
    sub: [n.place, fmtDateShort(isoOf(new Date(n.updatedAt)))].filter(Boolean).join(' · '),
    raw: stripMd(n.body).slice(0, 70),
    run: null,
    note: n,
  });

  if (tag) {
    visibleNotes().forEach((n) => {
      if (!(n.tags || []).includes(tag)) return;
      if (!hit(n.title) && !hit(n.body)) return;
      items.push(noteRow(n));
    });
    return items;
  }
  if (!q && !P.active) return items;

  if (want('note')) visibleNotes().forEach((n) => {
    if (!tagOk(n.tags)) return;
    if (!dateOk(isoOf(new Date(n.updatedAt || n.createdAt || Date.now())))) return;
    if (hit(n.title) || hit(n.body) || (n.tags || []).some(hit) || hit(n.place)) items.push(noteRow(n));
  });
  if (want('todo')) list('todos').forEach((t) => {
    if (!tagOk(t.tags)) return;
    if (!dateOk(t.due || (t.doneAt ? isoOf(new Date(t.doneAt)) : ''))) return;
    if (hit(t.title) || hit(t.note)) items.push({ kind: '待办', title: t.title, sub: t.status === 'done' ? '已完成' : t.due ? relDay(t.due) : '未排期', raw: t.note || '', href: '#/todos' });
  });
  if (want('journal')) list('journal').forEach((j) => {
    if (!dateOk(j.date)) return;
    if (hit(j.body)) items.push({ kind: '日记', title: `${j.date} 的日记`, sub: fmtDateShort(j.date), raw: j.body.slice(0, 70), journal: j.date });
  });
  if (want('shelf')) list('shelf').forEach((x) => {
    if (!tagOk(x.tags)) return;
    if (!dateOk(x.finishedAt || x.startedAt || '')) return;
    if (hit(x.title) || hit(x.creator) || hit(x.note)) items.push({ kind: '收藏', title: x.title, sub: x.creator || '', raw: x.note || '', shelf: x });
  });
  if (want('ledger')) list('ledger').forEach((e) => {
    if (!dateOk(e.date)) return;
    if (hit(e.note) || hit(e.category)) items.push({ kind: '账目', title: `${e.category} ${money(e.amount)}`, sub: e.date, raw: e.note || '', href: '#/ledger' });
  });
  if (want('habit')) list('habits').forEach((h) => {
    if (hit(h.name)) items.push({ kind: '打卡', title: h.name, sub: `连续 ${habitStreak(h)} 天`, raw: '', href: '#/habits' });
  });
  if (want('board')) boardList().forEach((b) => {
    if (hit(b.name)) items.push({ kind: '剪贴板', title: b.name, sub: `${b.count || 0} 张贴纸`, raw: '', href: '#/board/' + b.id });
  });

  /* 贴纸里的字：板子列表只存名字，这里按需解密，命中即止。 */
  if (q && q.length >= 2 && !tag && want('sticker')) {
    let n = 0;
    for (const b of boardList()) {
      if (n >= 30) break;
      let data;
      try { data = await loadBoard(b.id); } catch { continue; }
      for (const st of data.stickers || []) {
        if (n >= 30) break;
        const text = [st.text, st.sub, st.title, st.creator,
          ...(st.items || []).map((i) => (typeof i === 'string' ? i : i.text))]
          .filter(Boolean).join(' ');
        if (!hit(text)) continue;
        items.push({
          kind: '贴纸',
          title: b.name,
          sub: `剪贴板 · 点开定位到这张纸`,
          raw: String(text).replace(/\s+/g, ' ').slice(0, 70),
          board: b.id,
          sticker: st.id,
        });
        n++;
      }
    }
  }
  return items;
}

function searchPanel(items, q, tag, hist) {
  if (!q && !tag) {
    return `${hist.length ? `<div class="chip-row" style="margin-bottom:16px">
        <span class="hint" style="align-self:center">最近</span>
        ${hist.map((h) => `<button class="chip" data-hist="${esc(h)}">${esc(h)}</button>`).join('')}
        <button class="chip" data-clear-hist style="border-style:dashed">清除</button>
      </div>` : ''}
      <div class="empty" style="padding:34px 20px"><div class="q">搜点什么。标题、正文、地点、标签、账目备注都能找。</div></div>`;
  }
  if (!items.length) {
    return `<div class="empty" style="padding:40px 20px"><div class="q">没有找到「${esc(tag || q)}」</div></div>`;
  }
  const groups = new Map();
  for (const it of items) {
    if (!groups.has(it.kind)) groups.set(it.kind, []);
    groups.get(it.kind).push(it);
  }
  return [...groups.entries()].map(([kind, arr]) => `
    <section style="margin-bottom:20px">
      <div class="card-head"><h3>${esc(kind)}</h3><span class="more">${arr.length}</span></div>
      <div class="list">
        ${arr.slice(0, 20).map((it) => {
          const idx = items.indexOf(it);
          return `
          <div class="li" data-run data-idx="${idx}" style="cursor:pointer">
            <div class="li-main">
              <span class="li-title">${hl(it.title, q)}</span>
              <span class="li-sub">${esc(it.sub || '')}${it.raw ? ` · ${hl(it.raw, q)}` : ''}</span>
            </div>
            ${icon('chevR', 13)}
          </div>`;
        }).join('')}
      </div>
    </section>`).join('');
}

export function renderSearch(ctx) {
  const tags = [...new Set(visibleNotes().flatMap((n) => n.tags || []))];
  const hist = searchHistory();

  const html = `
    ${head('Search · 全部记录', '搜索')}
    <div class="searchbar">
      ${icon('search', 17, 'dim')}
      <input id="sq" value="${esc(sq)}" placeholder="搜点什么；也可以用 类型:待办 标签:工作 早于:2026-01" data-autofocus aria-label="搜索">
    </div>
    <div class="smart-row" id="smartRow"></div>

    ${tags.length ? `<div class="chip-row" style="margin-bottom:18px">
      <span class="hint" style="align-self:center">标签</span>
      ${tags.slice(0, 14).map((t) => `<button class="chip ${sTag === t ? 'on' : ''}" data-tag="${esc(t)}">#${esc(t)}</button>`).join('')}
    </div>` : ''}

    <div id="sr"></div>
    ${sealedNotes().length ? `<p class="hint" style="margin-top:16px;text-align:center">
      另有 ${sealedNotes().length} 条封存中的胶囊，到期前不参与搜索。</p>` : ''}`;

  return {
    html,
    bind(root) {
      const input = root.querySelector('#sq');
      const sr = root.querySelector('#sr');

      /* 智能清单：把带语法的查询存下来，侧栏里点一下就能用 */
      const smartRow = root.querySelector('#smartRow');
      const paintSmart = () => {
        const lists = smartLists();
        const hasSyntax = /(类型|type|标签|tag|早于|before|晚于|after|含|in):/i.test(sq);
        smartRow.innerHTML = (lists.length || hasSyntax)
          ? `${lists.map((l) => `<button class="chip smart-chip" data-smartq="${esc(l.q)}" title="${esc(l.q)}">${icon('filter', 10)}${esc(l.name)}<i data-sdel="${l.id}">×</i></button>`).join('')}
             ${hasSyntax ? `<button class="chip" data-smartsave style="border-style:dashed">＋ 存为清单</button>` : ''}`
          : '';
        smartRow.querySelectorAll('[data-smartq]').forEach((b) => b.onclick = (e) => {
          if (e.target.closest('[data-sdel]')) return;
          sq = b.dataset.smartq;
          input.value = sq;
          paint();
        });
        smartRow.querySelectorAll('[data-sdel]').forEach((x) => x.onclick = (e) => {
          e.stopPropagation();
          removeSmartList(x.dataset.sdel);
          paintSmart();
          ctx.refreshShell?.();
        });
        smartRow.querySelector('[data-smartsave]')?.addEventListener('click', () => {
          openSheet({
            title: '存为智能清单',
            sub: esc(sq),
            narrow: true,
            body: `<label class="field" style="margin:0"><span class="lab">叫什么</span>
              <input class="input" id="smName" maxlength="24" placeholder="比如：这个月没做完的" data-autofocus></label>`,
            footer: '<button class="btn ghost sm" data-close>取消</button><button class="btn sm" id="smOk" style="margin-left:auto">存下来</button>',
            onMount(sheet) {
              sheet.querySelector('[data-close]').onclick = () => closeSheet();
              const ok = () => {
                const name = sheet.querySelector('#smName').value.trim() || sq.slice(0, 16);
                addSmartList(name, sq);
                closeSheet(true);
                paintSmart();
                ctx.refreshShell?.();
                toast('已存进侧栏的「智能清单」');
              };
              sheet.querySelector('#smOk').onclick = ok;
              sheet.querySelector('#smName').addEventListener('keydown', (e) => { if (e.key === 'Enter') ok(); });
            },
          });
        });
      };

      let seq = 0;
      const paint = async () => {
        const my = ++seq;
        const q = sq.trim().toLowerCase();
        if (q.length >= 2) sr.innerHTML = '<div class="hint" style="padding:22px 4px">正在翻剪贴板里的字…</div>';
        const items = await collectItems(q, sTag);
        if (my !== seq) return;
        sr.innerHTML = searchPanel(items, q, sTag, searchHistory());
        sr.querySelectorAll('[data-hist]').forEach((b) => b.onclick = () => {
          sq = b.dataset.hist;
          input.value = sq;
          paint();
        });
        sr.querySelector('[data-clear-hist]')?.addEventListener('click', () => {
          try { localStorage.removeItem(HIST_KEY); } catch { /* ignore */ }
          paint();
        });
        sr.querySelectorAll('[data-run]').forEach((el) => {
          el.onclick = () => {
            rememberSearch(sq);
            const it = items[Number(el.dataset.idx)];
            if (!it) return;
            if (it.note) openNoteEditor(it.note, ctx);
            else if (it.shelf) openShelfEditor(it.shelf, ctx);
            else if (it.board) { focusStickerOnBoard(it.sticker); ctx.go('#/board/' + it.board); }
            else if (it.journal) ctx.goJournal?.(it.journal);
            else if (it.href) ctx.go(it.href);
          };
        });
      };
      // 从侧栏的智能清单点进来：带着查询词
      let boot = '';
      try { boot = sessionStorage.getItem('inksime.search.q') || ''; sessionStorage.removeItem('inksime.search.q'); } catch { /* ignore */ }
      if (boot) { sq = boot; input.value = boot; }
      paintSmart();
      paint();

      input.addEventListener('input', debounce(() => { sq = input.value; paint(); paintSmart(); }, 140));
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { rememberSearch(sq); paint(); } });

      root.querySelectorAll('[data-tag]').forEach((b) => b.onclick = () => {
        sTag = sTag === b.dataset.tag ? '' : b.dataset.tag;
        sq = ''; input.value = '';
        paint();
        root.querySelectorAll('[data-tag]').forEach((x) => x.classList.toggle('on', x.dataset.tag === sTag));
      });
    },
  };
}

function openCapsules(ctx) {
  const list2 = sealedNotes();
  const ready = readyCapsules();
  openSheet({
    title: '时间胶囊',
    sub: `${list2.length} 条封存中${ready.length ? ` · ${ready.length} 条可以拆了` : ''}`,
    body: (ready.length ? `<div class="cap-ready">
        <div class="cap-ready-h">可以拆封了</div>
        ${ready.map((n) => `<div class="li">
          <div class="li-main">
            <span class="li-title">${esc(n.title || '无标题')}</span>
            <span class="li-sub">${esc(n.sealedUntil)} 到期</span>
          </div>
          <button class="btn sm" data-open-cap="${n.id}">拆封</button>
        </div>`).join('')}
      </div>` : '') + (list2.length
      ? list2.map((n) => `<div class="li">
          <div class="li-main">
            <span class="li-title">${esc(n.title || '无标题')}</span>
            <span class="li-sub">${esc(n.sealedUntil)} 开箱</span>
          </div>
          <button class="btn ghost sm" data-unseal="${n.id}">取消封存</button>
        </div>`).join('')
      : (ready.length ? '' : '<div class="empty" style="padding:26px 10px"><div class="q">还没有封存的记录。<br>在笔记里填「封存至」就会藏起来。</div></div>')),
    onMount(sheet) {
      sheet.querySelectorAll('[data-open-cap]').forEach((b) => b.onclick = () => {
        const n = find('notes', b.dataset.openCap);
        if (!n) return;
        closeSheet(true);
        unsealThenOpen(n, ctx);
      });
      sheet.querySelectorAll('[data-unseal]').forEach((b) => b.onclick = () => {
        const n = find('notes', b.dataset.unseal);
        if (!n) return;
        put('notes', { ...n, sealedUntil: '' });
        closeSheet(true);
        toast('已取消封存，这条记录回来了');
        ctx.rerender();
      });
    },
  });
}

/* ============================== SETTINGS ============================== */
export function renderSettings(ctx) {
  const acc = S.account || {};
  const be = S.backend;
  const guest = !!S.guest;
  const total = countAll();
  const bytes = new Blob([JSON.stringify(S.vault)]).size;
  const sndOn = S.vault?.settings?.sound !== false;
  const sndVol = typeof S.vault?.settings?.soundVol === 'number' ? S.vault.settings.soundVol : 0.75;

  const html = `
    ${head('Settings · 设置', '设置')}

    ${guest ? `<div class="gate-error" style="margin:0 0 18px;background:var(--paper-3);border-left-color:var(--accent);color:var(--ink-2);display:flex;align-items:center;gap:12px;flex-wrap:wrap">
      <span style="flex:1;min-width:220px">你正在<b>游客模式</b>：可以随意体验所有功能，但<b>不会保存任何东西</b>，刷新即清空。</span>
      <button class="btn sm" id="setSignup">创建我的记录馆</button>
    </div>` : ''}

    <section class="card" style="margin-bottom:16px">
      <div class="card-head"><h3>账户</h3></div>
      <div style="display:flex;align-items:center;gap:14px">
        <button class="avatar av-edit" id="setAvatar" title="点这里换头像" style="width:44px;height:44px;font-size:19px">
          ${isDataImage(S.vault?.profile?.avatar)
            ? `<img src="${S.vault.profile.avatar}" alt="">`
            : esc(initial(acc.displayName || acc.username))}
        </button>
        <div style="flex:1;min-width:0">
          <div style="font-family:var(--f-serif);font-size:19px">${esc(acc.displayName || acc.username || '')}</div>
          <div class="hint">${guest
            ? '游客 · 数据不落盘，也不需要密码'
            : `@${esc(acc.username || '')} · 创建于 ${acc.createdAt ? fmtDateCN(isoOf(new Date(acc.createdAt))) : '—'}`}</div>
        </div>
        ${guest
          ? `<span class="chip" style="pointer-events:none">体验中</span>`
          : `<button class="btn ghost sm" id="setPw">${icon('key', 14)} 更换密码</button>`}
      </div>
      <hr class="rule" style="margin:16px 0">
      <div class="grid cols-3" style="gap:12px">
        <div><div class="hint">记录总数</div><div class="mono" style="font-size:16px">${total}</div></div>
        <div><div class="hint">封存中</div><div class="mono" style="font-size:16px">${sealedNotes().length}</div></div>
        <div><div class="hint">数据体积</div><div class="mono" style="font-size:16px">${(bytes / 1024).toFixed(1)} KB</div></div>
        <div><div class="hint">加密方案</div><div class="mono" style="font-size:12px;line-height:1.5">AES-256-GCM<br>PBKDF2 · 310k</div></div>
      </div>
    </section>

    <section class="card" style="margin-bottom:16px">
      <div class="card-head"><h3>存储</h3>
        <span class="more">${guest ? '游客模式' : be?.mode === 'github' ? 'GitHub 仓库' : '本机浏览器'}</span></div>
      <div class="li" style="border-bottom:1px solid var(--line-2)">
        <div class="li-main">
          <span class="li-title mono" style="font-size:13px">${esc(be?.label || '')}</span>
          <span class="li-sub">${esc(be?.detail || '')}${guest ? '' : ` · 上次同步 ${S.lastSyncAt ? relTime(S.lastSyncAt) : '从未'}`}</span>
        </div>
        ${guest ? '' : '<button class="btn ghost sm" id="setSync">立即同步</button>'}
      </div>
      ${guest ? `<div class="gate-error" style="margin:14px 0 0;background:var(--paper-3);border-left-color:var(--ink-4);color:var(--ink-2)">
        这份示例数据只存在当前标签页的内存里，关闭或刷新就没了。想真正保存，需要连接一个 GitHub 私有仓库。
      </div>` : ''}
      ${guest ? '' : `<div class="li">
        <div class="li-main">
          <span class="li-title">导出 / 导入</span>
          <span class="li-sub">导出为明文 JSON 备份，请妥善保管</span>
        </div>
        <div style="display:flex;gap:6px">
          <button class="btn ghost sm" id="setExport">${icon('download', 14)} 导出</button>
          <button class="btn ghost sm" id="setImport">${icon('upload', 14)} 导入</button>
        </div>
      </div>
      <div class="li">
        <div class="li-main">
          <span class="li-title">离线备份包</span>
          <span class="li-sub">整库打成一个加密文件（独立口令），可放 U 盘或网盘</span>
        </div>
        <div style="display:flex;gap:6px">
          <button class="btn ghost sm" id="setBundle">导出</button>
          <button class="btn ghost sm" id="setRestore">恢复</button>
        </div>
      </div>
      <div class="li">
        <div class="li-main">
          <span class="li-title">更换存储位置</span>
          <span class="li-sub">换仓库、换令牌或切回本机模式</span>
        </div>
        <button class="btn ghost sm" id="setRepo">配置</button>
      </div>`}
    </section>

    ${guest ? '' : `<section class="card" style="margin-bottom:16px;border-color:color-mix(in srgb,var(--accent) 26%,var(--line))">
      <div class="card-head"><h3 style="color:var(--accent)">安全</h3>
        <span class="more">先看这一段</span></div>
      <div class="li">
        <div class="li-main"><span class="li-title">加密</span>
          <span class="li-sub">AES-256-GCM · PBKDF2 310k 次 · 密钥不可导出</span></div>
        <span class="chip">端到端</span>
      </div>
      <div class="li">
        <div class="li-main"><span class="li-title">闲置自动锁定</span>
          <span class="li-sub">离开电脑时自动清掉内存里的密钥</span></div>
        <div style="width:118px;flex:0 0 auto">${uiSelect({
          id: 'setLockMins', cls: 'sm', value: String(Number(S.vault.settings?.autoLock || 0)),
          options: [[0, '不锁'], [5, '5 分钟'], [15, '15 分钟'], [30, '30 分钟']]
            .map(([v, n]) => ({ value: String(v), label: n })),
        })}</div>
      </div>
      <div class="li">
        <div class="li-main"><span class="li-title">访问令牌</span>
          <span class="li-sub">只存在这台设备的 localStorage，随时可在 GitHub 吊销</span></div>
        <span class="chip">${be?.mode === 'github' ? '已存本机' : '本机模式'}</span>
      </div>
      <div class="li">
        <div class="li-main"><span class="li-title">现在锁定</span>
          <span class="li-sub">清空内存中的密钥，需要重新输入主密码</span></div>
        <button class="btn ghost sm" id="setLockNow">${icon('lock', 14)} 锁定</button>
      </div>
      <p class="hint" style="padding:12px 0 2px;line-height:1.8">
        主密码即密钥，忘了就打不开；令牌在浏览器里，任何 XSS 都可能读到它——所以这里给页面加了 CSP，
        并限制所有用户输入只走转义。分享出去的文件是另一个口令，和主密码无关。
      </p>
    </section>`}

    <section class="card" style="margin-bottom:16px">
      <div class="card-head"><h3>声音</h3><span class="more">多模态</span></div>
      <div class="li">
        <div class="li-main"><span class="li-title">书写与操作音</span>
          <span class="li-sub">贴纸、撕纸、入桶这些"动手"的声音</span></div>
        <button class="btn ghost sm" id="setSound">${sndOn ? '已开启 · 关闭' : '开启'}</button>
      </div>
      <div class="li">
        <div class="li-main"><span class="li-title">音量</span>
          <span class="li-sub" id="setVolLab">${Math.round(sndVol * 100)}%</span></div>
        <input id="setVol" type="range" min="0" max="100" step="1" value="${Math.round(sndVol * 100)}"
          style="width:150px;accent-color:var(--accent)">
      </div>
      <div class="li">
        <div class="li-main"><span class="li-title">书写音</span>
          <span class="li-sub">写字、打字时出不出声。默认关闭，只留动手的声音</span></div>
        <button class="btn ghost sm" id="setWrite">${S.vault?.settings?.soundWrite === true ? '已开启 · 关闭' : '关闭中 · 开启'}</button>
      </div>
      <div class="li">
        <div class="li-main"><span class="li-title">书写质感</span>
          <span class="li-sub">只在书写音开启时生效</span></div>
        <div class="seg" id="sndTouch">
          ${[['soft', '轻'], ['std', '标准'], ['crisp', '清脆']]
            .map(([v, n]) => `<button data-touch="${v}" class="${(S.vault?.settings?.soundTouch || 'std') === v ? 'on' : ''}">${n}</button>`).join('')}
        </div>
      </div>
      <div class="li" style="display:block">
        <div class="li-main" style="margin-bottom:10px">
          <span class="li-title">试听</span>
          <span class="li-sub">点一下听听看，都是真实录音</span>
        </div>
        <div class="seg" id="sndDemo" style="width:max-content">
          <button data-demo="lift">拿起</button>
          <button data-demo="settle">放下</button>
          <button data-demo="stick">贴一张</button>
          <button data-demo="tear">撕掉</button>
          <button data-demo="drop">入桶</button>
        </div>
      </div>
      <p class="hint" style="padding:10px 0 2px;line-height:1.75">
        书写与贴纸用的是 CC0 / 公有领域的真实录音（出处见 assets/audio/CREDITS.md），
        撕纸和入桶是实时合成的。声音在本地播放，不联网、不上传；不想听就整个关掉。
      </p>
    </section>

    <section class="card" style="margin-bottom:16px">
      <div class="card-head"><h3>外观与提醒</h3></div>
      <div class="li">
        <div class="li-main"><span class="li-title">深色模式</span>
          <span class="li-sub">跟随你的阅读习惯</span></div>
        <button class="btn ghost sm" id="setTheme">${document.documentElement.dataset.theme === 'dark' ? '切换到浅色' : '切换到深色'}</button>
      </div>
      <div class="li">
        <div class="li-main"><span class="li-title">强调色</span>
          <span class="li-sub">按钮、日期、统计里的那一点颜色</span></div>
        <div class="look-swatches">
          ${Object.entries(ctx.looks || {}).map(([k, v]) => `<button class="look-sw${(ctx.readLook?.().accent || 'zhu') === k ? ' on' : ''}" data-look="${k}" title="${esc(v.name)}" style="background:${v.light[0]}"></button>`).join('')}
        </div>
      </div>
      <div class="li">
        <div class="li-main"><span class="li-title">阅读字号</span>
          <span class="li-sub">影响笔记正文、日记与贴纸里的字</span></div>
        <div class="seg" id="setScale">
          ${[[0.92, '小'], [1, '标准'], [1.08, '大']].map(([v, n]) => `<button data-scale="${v}" class="${(ctx.readLook?.().scale || 1) === v ? 'on' : ''}">${n}</button>`).join('')}
        </div>
      </div>
      <div class="li">
        <div class="li-main"><span class="li-title">到期提醒</span>
          <span class="li-sub">有待办到期时发一条浏览器通知（仅在页面开着时）</span></div>
        <button class="btn ghost sm" id="setRemind">${localStorage.getItem('inksime.remind') === 'on' ? '已开启 · 关闭' : '开启'}</button>
      </div>
      <div class="li">
        <div class="li-main"><span class="li-title">拆封方式</span>
          <span class="li-sub">到期之后，怎么打开一封胶囊</span></div>
        <div class="seg" id="setRitual">
          <button data-ritual="1" class="${S.vault?.settings?.unsealRitual !== false ? 'on' : ''}">划蜡</button>
          <button data-ritual="0" class="${S.vault?.settings?.unsealRitual === false ? 'on' : ''}">直接打开</button>
        </div>
      </div>
      <div class="li">
        <div class="li-main"><span class="li-title">时间胶囊</span>
          <span class="li-sub">${sealedNotes().length ? `${sealedNotes().length} 条封存中，到期才会出现` : '给未来的自己写一封，到期才能拆'}</span></div>
        <button class="btn ghost sm" id="setCapsules">打开</button>
      </div>
      <div class="li">
        <div class="li-main"><span class="li-title">记录体检</span>
          <span class="li-sub">空笔记、半年没动的、积压的待办、重复标签</span></div>
        <button class="btn ghost sm" id="setCheckup">体检</button>
      </div>
      <div class="li">
        <div class="li-main"><span class="li-title">使用说明</span>
          <span class="li-sub">它是怎么工作的、数据存在哪、各模块能做什么</span></div>
        <button class="btn ghost sm" id="setHelp">查看</button>
      </div>
    </section>

    <section class="card" style="border-color:color-mix(in srgb,var(--accent) 30%,var(--line))">
      <div class="card-head"><h3 style="color:var(--accent)">${guest ? '退出' : '危险操作'}</h3></div>
      ${guest ? `<div class="li">
        <div class="li-main"><span class="li-title">退出游客模式</span>
          <span class="li-sub">示例数据会被丢弃，回到连接 / 登录页</span></div>
        <button class="btn ghost sm" id="setExitGuest">退出</button>
      </div>` : `
      <div class="li">
        <div class="li-main"><span class="li-title">断开此设备</span>
          <span class="li-sub">同时清除本机保存的令牌与密钥</span></div>
        <button class="btn ghost sm" id="setDisconnect">断开</button>
      </div>
      ${be?.mode === 'github' ? `<div class="li">
        <div class="li-main"><span class="li-title">删除云端数据</span>
          <span class="li-sub">从仓库中移除账号与加密数据，不可恢复</span></div>
        <button class="btn danger sm" id="setWipe">删除</button>
      </div>` : ''}`}
    </section>

    <p class="hint" style="margin-top:22px;text-align:center">
      ${guest ? '游客模式不会写入任何存储。' : 'INKSiME · 密码即密钥，服务器永不接触明文。忘记密码 = 数据无法恢复。'}
    </p>

    <input type="file" id="importFile" accept="application/json,.json" hidden>
    <input type="file" id="bundleFile" accept=".inksime,application/json" hidden>`;

  return {
    html,
    bind(root) {
      const on = (sel, fn) => { const el = root.querySelector(sel); if (el) el.onclick = fn; };
      mountSelects(root);

      on('#setSignup', () => location.reload());

      root.querySelectorAll('[data-look]').forEach((b) => b.onclick = () => {
        ctx.setLook({ accent: b.dataset.look });
        root.querySelectorAll('[data-look]').forEach((x) => x.classList.toggle('on', x === b));
      });
      root.querySelectorAll('[data-scale]').forEach((b) => b.onclick = () => {
        ctx.setLook({ scale: Number(b.dataset.scale) });
        root.querySelectorAll('[data-scale]').forEach((x) => x.classList.toggle('on', x === b));
      });
      on('#setRemind', async () => {
        const on = localStorage.getItem('inksime.remind') === 'on';
        const btn = root.querySelector('#setRemind');
        if (on) {
          localStorage.removeItem('inksime.remind');
          btn.textContent = '开启';
          toast('已关闭到期提醒');
          return;
        }
        if (!('Notification' in window)) return toast('这个浏览器不支持通知', 'err');
        const p = await Notification.requestPermission();
        if (p !== 'granted') return toast('没有拿到通知权限', 'err');
        localStorage.setItem('inksime.remind', 'on');
        btn.textContent = '已开启 · 关闭';
        toast('已开启：有待办到期时会提醒你');
      });
      on('#setExitGuest', () => (ctx.exitGuest ? ctx.exitGuest() : location.reload()));
      on('#setHelp', () => ctx.openHelp());
      on('#setWrite', () => {
        const next = !(S.vault?.settings?.soundWrite === true);
        saveSettings({ soundWrite: next });
        SND.configure({ write: next });
        root.querySelector('#setWrite').textContent = next ? '已开启 · 关闭' : '关闭中 · 开启';
        if (next) {
          let i = 0;
          const iv = setInterval(() => { SND.key('journal'); if (++i > 6) clearInterval(iv); }, 70);
        }
        toast(next ? '书写音已开启' : '写字时会保持安静');
      });
      on('#setSound', () => {
        const next = !(S.vault?.settings?.sound !== false);
        saveSettings({ sound: next });
        SND.configure({ on: next });
        root.querySelector('#setSound').textContent = next ? '已开启 · 关闭' : '开启';
        if (next) SND.stick('yellow');
        else SND.tap(0);
        toast(next ? '声音已开启' : '声音已关闭，功能不受影响');
      });
      const volEl = root.querySelector('#setVol');
      if (volEl) {
        const lab = root.querySelector('#setVolLab');
        volEl.oninput = () => {
          const v = Number(volEl.value) / 100;
          if (lab) lab.textContent = Math.round(v * 100) + '%';
          SND.configure({ vol: v });          // 拖动时实时生效
          if (v > 0.02) SND.key('journal');
        };
        volEl.onchange = () => saveSettings({ soundVol: Number(volEl.value) / 100 });
      }
      root.querySelectorAll('[data-touch]').forEach((b) => b.onclick = () => {
        saveSettings({ soundTouch: b.dataset.touch });
        SND.configure({ touch: b.dataset.touch });
        root.querySelectorAll('[data-touch]').forEach((x) => x.classList.toggle('on', x === b));
        // 顺手放一小段，立刻听见差别
        let i = 0;
        const iv = setInterval(() => {
          SND.key('journal');
          if (++i > 5) clearInterval(iv);
        }, 70);
      });
      root.querySelectorAll('[data-demo]').forEach((b) => b.onclick = () => {
        const k = b.dataset.demo;
        if (k === 'lift') SND.lift();
        else if (k === 'settle') SND.settle();
        else if (k === 'stick') SND.stick('yellow');
        else if (k === 'tear') SND.tear(0.8);
        else if (k === 'drop') SND.drop();
      });
      on('#setAvatar', async () => {
        const data = await pickAvatar();
        if (!data) return;
        setAvatar(data);
        toast('头像已更新');
        ctx.refreshShell();
        ctx.rerender();
      });
      const lockMins = root.querySelector('#setLockMins');
      if (lockMins) lockMins.onchange = () => {
        saveSettings({ autoLock: Number(lockMins.value) || 0 });
        ctx.resetIdle?.();
        toast(Number(lockMins.value) ? `闲置 ${lockMins.value} 分钟后自动锁定` : '已关闭自动锁定');
      };
      on('#setLockNow', () => ctx.relock(false));
      root.querySelectorAll('[data-ritual]').forEach((b) => b.onclick = () => {
        const on = b.dataset.ritual === '1';
        saveSettings({ unsealRitual: on });
        root.querySelectorAll('[data-ritual]').forEach((x) => x.classList.toggle('on', x === b));
        toast(on ? '拆封时要按住左键，划过蜡封' : '到期后直接打开');
      });
      on('#setCapsules', () => ctx.go('#/capsules'));
      on('#setCheckup', () => openCheckup(ctx));
      on('#setBundle', async () => {
        const pass = await askPassphrase({
          title: '导出备份',
          sub: '给这份备份设一个口令（和主密码无关）',
          min: 6,
          hint: '整库会打成一个 .inksime 文件。口令丢了，这份备份就打不开了——它不依赖你的主密码。',
        });
        if (!pass) return;
        try {
          const text = await exportBundle(pass);
          downloadText(text, `inksime-backup-${todayISO()}.inksime`);
          toast('备份已导出，口令请单独保管');
        } catch (e) { toast(e.message || '导出失败', 'err'); }
      });
      on('#setRestore', () => root.querySelector('#bundleFile').click());

      on('#setSync', async () => {
        const b = root.querySelector('#setSync');
        b.disabled = true; b.textContent = '同步中…';
        await sync({ force: true });
        b.disabled = false; b.textContent = '立即同步';
        toast(S.error ? '同步失败：' + S.error : '已同步到云端', S.error ? 'err' : 'ok');
        ctx.refreshShell();
      });

      on('#setPw', () => {
        openSheet({
          title: '更换主密码', narrow: true, sub: '会用新密钥重新加密全部数据',
          body: `
            <form id="pwForm" autocomplete="off">
              <label class="field"><span class="lab">当前密码</span><input class="input" type="password" id="p0" autocomplete="current-password" data-autofocus></label>
              <label class="field"><span class="lab">新密码</span><input class="input" type="password" id="p1" autocomplete="new-password" placeholder="至少 8 位"></label>
              <label class="field"><span class="lab">确认新密码</span><input class="input" type="password" id="p2" autocomplete="new-password"></label>
              <p class="hint">密码不会被存储。换密码后，其他设备需要用新密码重新登录。</p>
            </form>`,
          footer: `<span class="hint" id="pwMsg"></span><button class="btn sm" id="pwGo" type="submit" form="pwForm" style="margin-left:auto">确认更换</button>`,
          onMount(sheet) {
            sheet.querySelector('#pwForm').onsubmit = async (ev) => {
              ev.preventDefault();
              const p0 = sheet.querySelector('#p0').value;
              const p1 = sheet.querySelector('#p1').value;
              const p2 = sheet.querySelector('#p2').value;
              const msg = sheet.querySelector('#pwMsg');
              if (p1.length < 8) return (msg.textContent = '新密码至少 8 位');
              if (p1 !== p2) return (msg.textContent = '两次输入不一致');
              const btn = sheet.querySelector('#pwGo');
              btn.disabled = true; btn.textContent = '重加密中…';
              try {
                await changePassword(p0, p1);
                closeSheet(true);
                toast('主密码已更换，数据已重新加密');
                ctx.rerender();
              } catch (e) {
                msg.textContent = e.message;
                btn.disabled = false; btn.textContent = '确认更换';
              }
            };
          },
        });
      });

      on('#setExport', async () => {
        const text = await exportAll().catch(() => exportPayload());
        const blob = new Blob([text], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `inksime-${(S.account?.username || 'export')}-${todayISO()}.json`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
        toast('已导出明文备份');
      });

      on('#setImport', () => root.querySelector('#importFile').click());

      const bundleInput = root.querySelector('#bundleFile');
      if (bundleInput) bundleInput.onchange = async (e) => {
        const f = e.target.files?.[0];
        if (!f) return;
        e.target.value = '';
        const text = await f.text();
        const ans = await askRestore();
        if (!ans) return;
        try {
          const r = await importBundle(text, ans.pass, { replace: ans.replace });
          const total = Object.values(r.counts).reduce((a, b) => a + b, 0);
          toast(`已恢复 ${total} 条记录、${r.boards} 块剪贴板`);
          ctx.rerender();
        } catch (err) { toast(err.message || '恢复失败', 'err'); }
      };

      const fileInput = root.querySelector('#importFile');
      if (fileInput) fileInput.onchange = async (e) => {
        const f = e.target.files?.[0];
        if (!f) return;
        const text = await f.text();
        const ok = await confirmDialog({ title: '导入这份备份？', body: '内容会与现有记录合并，重复项按时间保留较新的版本。', confirmText: '导入' });
        if (!ok) return;
        try {
          const r = await importAll(text);
          toast(`已导入 · 共 ${Object.values(r.counts).reduce((a, b) => a + b, 0)} 条`);
          ctx.rerender();
        } catch (err) { toast(err.message, 'err'); }
      };

      on('#setRepo', async () => {
        const ok = await confirmDialog({ title: '重新配置存储？', body: '会清除本机保存的连接信息并返回连接页，云端数据不会被删除。', confirmText: '继续' });
        if (!ok) return;
        ctx.resetBackend();
      });

      on('#setTheme', () => {
        const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
        ctx.setTheme(next);
        root.querySelector('#setTheme').textContent = next === 'dark' ? '切换到浅色' : '切换到深色';
      });

      on('#setLock', () => ctx.relock(false));
      on('#setDisconnect', async () => {
        const ok = await confirmDialog({ title: '断开此设备？', body: '本机保存的令牌与密钥会被清除，需要重新输入令牌和密码。云端数据不受影响。', confirmText: '断开', danger: true });
        if (ok) ctx.relock(true);
      });
      on('#setWipe', async () => {
        const ok = await confirmDialog({ title: '删除云端全部数据？', body: '账号与加密数据会从仓库中移除，<b>无法恢复</b>。请确认你已经导出备份。', confirmText: '永久删除', danger: true });
        if (!ok) return;
        try { await deleteRemote(); toast('云端数据已删除'); ctx.relock(true); }
        catch (e) { toast(e.message, 'err'); }
      });
    },
  };
}

/* ============================== registry ============================== */
export const VIEWS = {
  '#/': { title: '今日', render: renderToday },
  '#/notes': { title: '笔记', render: renderNotes },
  '#/todos': { title: '待办', render: renderTodos },
  '#/journal': { title: '日记', render: renderJournal },
  '#/habits': { title: '打卡', render: renderHabits },
  '#/boards': { title: '剪贴板', render: (ctx) => (ctx.boardId ? renderBoard(ctx) : renderBoards(ctx)) },
  '#/calendar': { title: '日历', render: renderCalendar },
  '#/stats': { title: '统计', render: renderStats },
  '#/year': { title: '年度回顾', render: renderYear },
  '#/week': { title: '这周', render: renderWeek },
  '#/booklet': { title: '装订', render: renderBooklet },
  '#/ledger': { title: '账目', render: renderLedger },
  '#/shelf': { title: '收藏', render: renderShelf },
  '#/capsules': { title: '时间胶囊', render: renderCapsules },
  '#/search': { title: '搜索', render: renderSearch },
  '#/settings': { title: '设置', render: renderSettings },
};

export function setJournalDate(d) { jDate = d; }
