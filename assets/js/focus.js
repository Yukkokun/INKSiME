// focus.js — 今日页的专注计时。
//
// 一轮 15 / 25 / 45 分钟，选一条待办开跑；结束（或提前结束）时把真正过的分钟数
// 写进那条待办的「实际用时」，统计页就能拿它和「预计」对比。
// 计时状态存在 localStorage，换页面、重渲染、刷新都不会把这一轮弄丢。

import { list, find, put } from './store.js';
import { icon } from './icons.js';
import { toast, uiSelect, mountSelects } from './ui.js';
import { todayISO } from './utils.js';
import * as SND from './audio.js';

const FC_KEY = 'inksime.focus.v1';
const FC_DURS = [15, 25, 45];

const fcBlank = () => ({ taskId: '', minutes: 25, left: 25 * 60000, endAt: 0, running: false, spent: 0 });

function fcLoad() {
  try {
    const raw = JSON.parse(localStorage.getItem(FC_KEY) || 'null');
    if (raw && typeof raw === 'object' && Number(raw.minutes) > 0) return { ...fcBlank(), ...raw };
  } catch { /* 存坏了就从零开始 */ }
  return fcBlank();
}

let fc = fcLoad();
let fcTimer = 0;

const fcPersist = () => { try { localStorage.setItem(FC_KEY, JSON.stringify(fc)); } catch { /* ignore */ } };
const fcRemain = () => (fc.running ? Math.max(0, fc.endAt - Date.now()) : Math.max(0, fc.left));

const mmss = (ms) => {
  const total = Math.ceil(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
};

const unfinished = () => list('todos')
  .filter((t) => t.status !== 'done')
  .sort((a, b) => {
    const ad = a.due || '9999-99-99';
    const bd = b.due || '9999-99-99';
    if (ad !== bd) return ad < bd ? -1 : 1;
    return (b.priority || 0) - (a.priority || 0);
  });

const taskName = (id) => {
  const t = find('todos', id);
  return t ? String(t.title || '未命名').slice(0, 18) : '';
};

function fcPaint() {
  const card = document.getElementById('focusCard');
  if (!card) return;
  const left = fcRemain();
  const total = fc.minutes * 60000;
  const timeEl = card.querySelector('#fcTime');
  const barEl = card.querySelector('#fcBar');
  const stateEl = card.querySelector('#fcState');
  const goEl = card.querySelector('#fcGo');
  const endEl = card.querySelector('#fcEnd');
  if (timeEl) timeEl.textContent = mmss(left);
  if (barEl) barEl.style.width = `${Math.max(0, Math.min(100, 100 - (left / total) * 100))}%`;
  card.classList.toggle('running', !!fc.running);
  card.classList.toggle('paused', !fc.running && left < total);
  if (stateEl) {
    if (fc.running) stateEl.textContent = taskName(fc.taskId) ? `专注 · ${taskName(fc.taskId)}` : '专注中';
    else if (left < total) stateEl.textContent = `暂停 · 还剩 ${mmss(left)}`;
    else stateEl.textContent = '选一条待办，开始';
  }
  if (goEl) goEl.textContent = fc.running ? '暂停' : left < total ? '继续' : '开始';
  if (endEl) endEl.hidden = fc.running ? false : left >= total;
}

function logMinutes(taskId, mins) {
  const t = find('todos', taskId);
  if (!t || !mins) return;
  put('todos', { ...t, actual: Number(t.actual || 0) + mins });
}

function complete() {
  const mins = Math.max(1, Math.round(fc.minutes));
  const name = taskName(fc.taskId);
  logMinutes(fc.taskId, mins);
  SND.settle?.();
  toast(name ? `专注完成 · ${mins} 分钟记进「${name}」` : `专注完成 · ${mins} 分钟`);
  fc = { ...fcBlank(), taskId: fc.taskId, minutes: fc.minutes, spent: Number(fc.spent || 0) + mins };
  fcPersist();
  fcPaint();
}

function fcTick() {
  if (fc.running && fcRemain() <= 0) { complete(); return; }
  fcPaint();
}

function ensureTimer() {
  if (fcTimer) return;
  fcTimer = setInterval(() => {
    if (!fc.running) return;
    fcTick();
  }, 250);
}

export function focusStart() {
  if (fc.running) return;
  fc.running = true;
  fc.endAt = Date.now() + Math.max(1000, fc.left);
  fcPersist();
  ensureTimer();
  SND.stick?.('cream');
  fcPaint();
}

export function focusPause() {
  if (!fc.running) return;
  fc.left = fcRemain();
  fc.running = false;
  fcPersist();
  fcPaint();
}

/** 结束这一轮（提前也算），把真正过的分钟数写进待办。 */
export function focusEnd() {
  const total = fc.minutes * 60000;
  const left = fcRemain();
  const past = total - left;
  const mins = past < 60000 ? 0 : Math.round(past / 60000);
  fc.running = false;
  if (mins > 0) {
    logMinutes(fc.taskId, mins);
    toast(taskName(fc.taskId) ? `记下 ${mins} 分钟 · ${taskName(fc.taskId)}` : `记下 ${mins} 分钟`);
  } else {
    toast('还不到一分钟，先不记了');
  }
  fc = { ...fcBlank(), taskId: fc.taskId, minutes: fc.minutes };
  fcPersist();
  fcPaint();
}

export function focusReset() {
  fc = { ...fcBlank(), taskId: fc.taskId, minutes: fc.minutes };
  fcPersist();
  fcPaint();
}

/** 今日页那一块。没有待办时不装作有。 */
export function focusCard() {
  const tasks = unfinished();
  const selected = fc.taskId && tasks.some((t) => t.id === fc.taskId) ? fc.taskId : (tasks[0] ? tasks[0].id : '');
  if (!selected && !fc.taskId) fc.taskId = '';
  const total = fc.minutes * 60000;
  const left = fcRemain();
  return `<section class="card focus-card${fc.running ? ' running' : ''}${!fc.running && left < total ? ' paused' : ''}" id="focusCard">
    <div class="fc-top">
      <span class="fc-k">${icon('clock', 13)} 专注</span>
      <b class="fc-time" id="fcTime">${mmss(left)}</b>
      <span class="fc-state" id="fcState">${fc.running ? (taskName(fc.taskId) ? `专注 · ${taskName(fc.taskId)}` : '专注中') : left < total ? `暂停 · 还剩 ${mmss(left)}` : '选一条待办，开始'}</span>
    </div>
    <div class="fc-bar"><i id="fcBar" style="width:${Math.max(0, Math.min(100, 100 - (left / total) * 100))}%"></i></div>
    ${tasks.length ? `
    <div class="fc-pick">
      ${uiSelect({
        id: 'fcTask',
        value: selected,
        cls: 'sm boxed',
        options: tasks.slice(0, 24).map((t) => ({
          value: t.id,
          label: `${String(t.title || '未命名').slice(0, 22)}${t.due === todayISO() ? ' · 今天' : t.est ? ` · ${fmtMins(t.est)}` : ''}`,
        })),
      })}
      ${uiSelect({
        id: 'fcDur',
        value: String(fc.minutes),
        cls: 'sm boxed fc-dur',
        options: FC_DURS.map((n) => ({ value: String(n), label: `${n} 分钟` })),
      })}
    </div>
    <div class="fc-act">
      <button class="btn sm" id="fcGo">${fc.running ? '暂停' : left < total ? '继续' : '开始'}</button>
      <button class="btn ghost sm" id="fcEnd"${fc.running || left < total ? '' : ' hidden'}>结束并记时</button>
      <span class="fc-hint">结束时会把分钟数写进「实际用时」</span>
    </div>`
    : `<p class="fc-empty">今天没有待办可专注。先去 ${'<span class="more" data-act="go-todos">待办</span>'} 加一条。</p>`}
  </section>`;
}

export function bindFocus(root) {
  mountSelects(root);
  const card = root.querySelector('#focusCard');
  if (!card) return;
  const taskSel = card.querySelector('#fcTask');
  if (taskSel) {
    if (!fc.taskId && taskSel.value) { fc.taskId = taskSel.value; fcPersist(); }
    taskSel.addEventListener('change', () => {
      if (fc.running) { toast('先暂停这一轮，再换待办'); taskSel.value = fc.taskId; return; }
      fc.taskId = taskSel.value;
      fc.left = fc.minutes * 60000;
      fcPersist();
      fcPaint();
    });
  }
  const durSel = card.querySelector('#fcDur');
  if (durSel) {
    durSel.addEventListener('change', () => {
      if (fc.running) { toast('先暂停这一轮，再改时长'); durSel.value = String(fc.minutes); return; }
      fc.minutes = Number(durSel.value) || 25;
      fc.left = fc.minutes * 60000;
      fcPersist();
      fcPaint();
    });
  }
  card.querySelector('#fcGo')?.addEventListener('click', () => {
    if (fc.running) { focusPause(); return; }
    if (!fc.taskId && taskSel?.value) fc.taskId = taskSel.value;
    focusStart();
  });
  card.querySelector('#fcEnd')?.addEventListener('click', () => focusEnd());
  // 双击表盘 = 放弃这一轮
  card.querySelector('.fc-time')?.addEventListener('dblclick', () => focusReset());
  ensureTimer();
  fcPaint();
}
