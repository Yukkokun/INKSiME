// relgraph.js — 关系图：一张纸的周围，可以一直往里走。
//
// 两种算法：实时（每换一次中心重算前 N 条）与预计算（先织一张网，换中心时保留骨架）。
// 两种形态：平面（两圈排布 + 轻微视差）与球面（可拖拽旋转、滚轮缩放、带惯性）。
// 网状连线：不相邻的两张纸之间，只要它们自己也有关系，就拉一条更淡的线。
// 右键 / 双击任一张相连的卡片，把它换到中心；球面模式下会先把它转到正前方。

import { list, find, visibleNotes, put, makeRecord } from './store.js';
import { icon } from './icons.js';
import { esc, isoOf, todayISO } from './utils.js';
import { toast, contextMenu } from './ui.js';
import { qrMatrix } from './qr.js';
import * as SND from './audio.js';

const GX_K = { note: '笔记', todo: '待办', journal: '日记', ledger: '账目', shelf: '收藏', tag: '标签' };
const GX_ORDER = ['note', 'todo', 'journal', 'ledger', 'shelf'];
const GX_ROUTE = { note: '#/notes', todo: '#/todos', journal: '#/journal', ledger: '#/ledger', shelf: '#/shelf' };
const GX_COLL = { note: 'notes', todo: 'todos', journal: 'journal', ledger: 'ledger', shelf: 'shelf' };
const GX_LS = 'inksime.graph.v1';
const GX_PERSP = 880;   // 与 .gx-canvas 的 perspective 保持一致
const GX_SZ = 0.86;     // 球面 z 的压缩比：越接近 1 越像真球

const GX_WHY_ORDER = ['互相引用', '同标签', '同一地点', '同一天', '手动连线'];
const GX_W_KEY = { '互相引用': 'ref', '同标签': 'tag', '同一地点': 'place', '同一天': 'day' };
const GX_W_DEF = { ref: 1, tag: 1, place: 1, day: 1 };
// 分团的六种颜色：都是「纸上的彩墨」，不刺眼
const GX_TEAM_COLORS = ['#a8422a', '#5f7350', '#4a6a86', '#96703a', '#7a4a6a', '#3f6b62'];

const gxDay = (kind, r) => {
  if (!r) return '';
  if (kind === 'journal' || kind === 'ledger') return r.date || '';
  if (kind === 'todo') return r.status === 'done' && r.doneAt ? isoOf(new Date(r.doneAt)) : (r.due || '');
  if (kind === 'note') return r.at ? String(r.at).slice(0, 10) : isoOf(new Date(r.createdAt || r.updatedAt || 0));
  return isoOf(new Date(r.createdAt || r.updatedAt || 0));
};
/** 一条记录可能落在不止一天：待办的截止日和完成日都算。 */
const gxDays = (kind, r) => {
  const out = [];
  const push = (d) => { if (d && !out.includes(d)) out.push(d); };
  if (!r) return out;
  if (kind === 'journal' || kind === 'ledger') { push(r.date); return out; }
  if (kind === 'todo') { push(r.due); if (r.doneAt) push(isoOf(new Date(r.doneAt))); return out; }
  if (kind === 'note') { push(r.at ? String(r.at).slice(0, 10) : isoOf(new Date(r.createdAt || r.updatedAt || 0))); return out; }
  push(isoOf(new Date(r.createdAt || r.updatedAt || 0)));
  return out;
};
const gxTags = (r) => (Array.isArray(r && r.tags) ? r.tags : []).map((t) => String(t).toLowerCase());
/**
 * 一条记录「属于哪个月」：时间切片用。
 * 笔记看最后改动，其余看它自己的日期；都没有就拿创建时间兜底。
 */
const gxStamp = (kind, r) => {
  if (!r) return '';
  const day = (v) => (v ? String(v).slice(0, 10) : '');
  if (kind === 'journal' || kind === 'ledger') return day(r.date);
  if (kind === 'todo') return day(r.due || (r.doneAt ? isoOf(new Date(r.doneAt)) : ''));
  if (kind === 'note') return day(r.at ? String(r.at).slice(0, 10) : isoOf(new Date(r.updatedAt || r.createdAt || 0)));
  return day(r.startedAt || isoOf(new Date(r.createdAt || r.updatedAt || 0)));
};
const gxText = (r) => String((r && (r.body || r.note || r.title)) || '').trim();
const gxKey = (kind, id) => `${kind}:${id}`;
const gxPairId = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
const gxMuted = (a, b) => Array.isArray(gx.mute) && gx.mute.includes(gxPairId(a, b));

/** 四种关系的分量（0–2），0 就是「当它不存在」。 */
const gxWeighted = (s, why) => {
  const key = GX_W_KEY[why];
  if (!key) return s;
  const w = gx.weights && Number.isFinite(gx.weights[key]) ? gx.weights[key] : 1;
  return s * w;
};

const GX_W_ORDER = ['ref', 'tag', 'place', 'day'];
const GX_W_LABEL = { ref: '互相引用', tag: '同标签', place: '同一地点', day: '同一天' };

/** 四个分量换算成百分比（整数、和恒为 100，最大余数法）。 */
function gxWeightPct() {
  const raw = GX_W_ORDER.map((k) => Math.max(0, Number(gx.weights && gx.weights[k]) || 0));
  const sum = raw.reduce((a, b) => a + b, 0);
  if (!sum) return [25, 25, 25, 25];
  const exact = raw.map((v) => (v / sum) * 100);
  const out = exact.map((v) => Math.floor(v));
  let left = 100 - out.reduce((a, b) => a + b, 0);
  const order = exact.map((v, i) => ({ i, f: v - Math.floor(v) })).sort((a, b) => b.f - a.f);
  for (let j = 0; left > 0; j++, left--) out[order[j % 4].i] += 1;
  return out;
}

/** 把某一项拉到 pct%，其余三项按原比例吃掉剩下的部分，总和永远是 100。 */
function gxSetWeight(key, pct) {
  const cur = gxWeightPct();
  const i = GX_W_ORDER.indexOf(key);
  if (i < 0) return;
  const v = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
  const others = GX_W_ORDER.filter((k) => k !== key);
  const rest = 100 - v;
  const sumOthers = others.reduce((a, k) => a + cur[GX_W_ORDER.indexOf(k)], 0);
  const next = { [key]: v };
  let acc = 0;
  others.forEach((k, j) => {
    const share = sumOthers ? cur[GX_W_ORDER.indexOf(k)] / sumOthers : 1 / 3;
    const x = j === others.length - 1 ? rest - acc : Math.round(rest * share);
    next[k] = Math.max(0, x);
    acc += next[k];
  });
  GX_W_ORDER.forEach((k) => {
    // 内部刻度仍是「默认 1.0」：25% → 1.0，这样阈值、强度、动画都不用改
    gx.weights[k] = next[k] / 25;
  });
}

const gxTitle = (kind, r) => {
  if (!r) return '';
  if (kind === 'journal') return r.date ? `${r.date.slice(5, 7)}/${r.date.slice(8)} 的日记` : '一篇日记';
  if (kind === 'ledger') return `${r.category || '一笔'} ${r.type === 'income' ? '+' : '-'}${r.amount}`;
  return String(r.title || r.name || gxText(r).slice(0, 20) || '未命名').slice(0, 40);
};

/** 两张纸之间自己有没有关系（网状连线用）。 */
function gxPair(ka, a, kb, b) {
  if (!a || !b) return null;
  let best = { s: 0, why: '' };
  const add = (s, why) => { if (s > best.s) best = { s, why }; };
  if (ka === 'note' && kb === 'note') {
    const ta = String(a.title || '').trim();
    const tb = String(b.title || '').trim();
    if ((ta && String(b.body || '').includes(`[[${ta}]]`)) || (tb && String(a.body || '').includes(`[[${tb}]]`))) add(1, '互相引用');
  }
  const ta = gxTags(a);
  const tb = gxTags(b);
  const shared = ta.filter((t) => tb.includes(t));
  if (shared.length) add(Math.min(0.9, 0.76 + (shared.length - 1) * 0.05), '同标签');
  if (a.place && b.place && String(a.place).trim() === String(b.place).trim()) add(0.72, '同一地点');
  if (a.people && b.people && String(a.people).trim() === String(b.people).trim()) add(0.7, '同一地点');
  const da = gxDays(ka, a);
  const db = gxDays(kb, b);
  if (da.length && db.length && da.some((d) => db.includes(d))) add(0.42, '同一天');
  const ka2 = gxKey(ka, a.id);
  const kb2 = gxKey(kb, b.id);
  if (gxMuted(ka2, kb2)) return null;
  if (Array.isArray(gx.links) && gx.links.some((l) => gxPairId(l.a, l.b) === gxPairId(ka2, kb2))) {
    return { s: 1.05, why: '手动连线' };
  }
  if (!best.s) return null;
  const s2 = gxWeighted(best.s, best.why);
  return s2 >= 0.05 ? { s: s2, why: best.why } : null;
}

/** 全部标签 + 张数（右栏「标签」块用）。 */
function gxAllTags() {
  const map = new Map();
  for (const kind of GX_ORDER) {
    const recs = kind === 'note' ? visibleNotes() : list(GX_COLL[kind]);
    for (const r of recs) for (const t of gxTags(r)) map.set(t, (map.get(t) || 0) + 1);
  }
  return [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

const gxTagHas = (name) => gxAllTags().some(([t]) => t === String(name).toLowerCase());

/** 以标签为中心：周围就是所有挂这个标签的纸；点其中一张进到它，点别的标签往里走第二层。 */
function tagRelations(tag) {
  const t = String(tag).toLowerCase();
  const items = [];
  const seen = new Set();
  const month = 86400000 * 30;
  for (const kind of GX_ORDER) {
    const recs = kind === 'note' ? visibleNotes() : list(GX_COLL[kind]);
    for (const r of recs) {
      if (!r || !r.id) continue;
      if (!gxTags(r).includes(t)) continue;
      const key = gxKey(kind, r.id);
      if (seen.has(key)) continue;
      seen.add(key);
      // 最近一个月里动过的稍微靠前：同一个标签下也有先后
      const fresh = Math.min(1, Math.max(0, (r.updatedAt || 0) - (Date.now() - month)) / month);
      const base = 0.7 + fresh * 0.14;
      items.push({
        kind, id: r.id, title: gxTitle(kind, r), why: '同标签',
        strength: gxWeighted(base, '同标签'), note: `#${t}`,
        reasons: [`#${t}`], day: gxDay(kind, r),
      });
    }
  }
  items.sort((a, b) => b.strength - a.strength
    || (a.day < b.day ? 1 : a.day > b.day ? -1 : 0)
    || a.title.localeCompare(b.title));
  return { center: { kind: 'tag', id: t, title: `#${t}`, day: '', rec: null }, items };
}

/** 以某条记录为中心，算出全部相关项（带强度与理由），已按强弱排序。 */
export function relationsOf(kind, id) {
  if (kind === 'tag') return tagRelations(id);
  const center = find(GX_COLL[kind] || kind, id);
  if (!center) return null;
  const cday = gxDay(kind, center);
  const ctags = new Set(gxTags(center));
  const ctitle = String(center.title || '').trim();
  const ctext = gxText(center);
  const cplace = String(center.place || '').trim();
  const cpeople = String(center.people || '').trim();

  const map = new Map();
  const add = (k, r, why, base, note = '') => {
    if (!r || !r.id) return;
    if (k === kind && r.id === id) return;
    const key = gxKey(k, r.id);
    if (gxMuted(gxKey(kind, id), key)) return;
    const strength = gxWeighted(base, why);
    if (strength < 0.05) return;         // 分量调到 0，就当这种关系不存在
    const prev = map.get(key);
    if (prev && prev.strength >= strength) {
      if (!prev.reasons.includes(why)) prev.reasons.push(why);
      return;
    }
    map.set(key, {
      kind: k, id: r.id, title: gxTitle(k, r), why, strength, note,
      reasons: prev ? [...new Set([...prev.reasons, why])] : [why],
      day: gxDay(k, r),
    });
  };

  for (const n of visibleNotes()) {
    if (kind === 'note' && n.id === id) continue;
    const title = String(n.title || '').trim();
    const refOut = ctitle && String(n.body || '').includes(`[[${ctitle}]]`);
    const refIn = title && ctext.includes(`[[${title}]]`);
    if (refOut || refIn) add('note', n, '互相引用', 1);
    const shared = gxTags(n).filter((t) => ctags.has(t));
    if (shared.length) add('note', n, '同标签', Math.min(0.9, 0.78 + (shared.length - 1) * 0.05), `#${shared[0]}`);
    if (cday && gxDays('note', n).includes(cday)) add('note', n, '同一天', 0.4);
  }

  for (const t of list('todos')) {
    if (kind === 'todo' && t.id === id) continue;
    if (cplace && String(t.place || '').trim() === cplace) add('todo', t, '同一地点', 0.72, cplace);
    if (cpeople && String(t.people || '').trim() === cpeople) add('todo', t, '同一地点', 0.7, `与 ${cpeople}`);
    if (cday && gxDays('todo', t).includes(cday)) add('todo', t, '同一天', 0.4);
  }

  if (cday) {
    for (const j of list('journal')) {
      if (kind === 'journal' && j.id === id) continue;
      if (j.date === cday) add('journal', j, '同一天', 0.44);
    }
    for (const e of list('ledger')) {
      if (kind === 'ledger' && e.id === id) continue;
      if (e.date === cday) add('ledger', e, '同一天', 0.42);
    }
  }

  for (const s of list('shelf')) {
    if (kind === 'shelf' && s.id === id) continue;
    const shared = gxTags(s).filter((t) => ctags.has(t));
    if (shared.length) add('shelf', s, '同标签', Math.min(0.88, 0.76 + (shared.length - 1) * 0.05), `#${shared[0]}`);
    if (cday && gxDays('shelf', s).includes(cday)) add('shelf', s, '同一天', 0.4);
  }

  // 手动连线：自己画的那几条也算关系
  const me = gxKey(kind, id);
  for (const l of (Array.isArray(gx.links) ? gx.links : [])) {
    const other = l.a === me ? l.b : l.b === me ? l.a : null;
    if (!other || gxMuted(me, other)) continue;
    const [ok2, oid2] = String(other).split(':');
    const rec = gxRecord(ok2, oid2);
    if (!rec) continue;
    map.set(other, {
      kind: ok2, id: oid2, title: gxTitle(ok2, rec), why: '手动连线',
      strength: 1.05, note: l.why || '', reasons: ['手动连线'], day: gxDay(ok2, rec),
    });
  }

  const items = [...map.values()].sort((a, b) => b.strength - a.strength
    || (a.day < b.day ? 1 : a.day > b.day ? -1 : 0)
    || a.title.localeCompare(b.title));

  return { center: { kind, id, title: gxTitle(kind, center), day: cday, rec: center }, items };
}

/* ---------- 页面状态 ---------- */
function gxLoad() {
  const def = {
    center: null, limit: 12, kinds: GX_ORDER.slice(), mesh: true, mode: 'live', view: 'plane',
    weights: { ...GX_W_DEF }, cluster: false, mute: [], links: [],
    motion: 'auto', views: [], slice: { on: false, from: '', to: '' },
  };
  try {
    const raw = JSON.parse(localStorage.getItem(GX_LS) || 'null');
    if (!raw || typeof raw !== 'object') return def;
    const sl = raw.slice && typeof raw.slice === 'object' ? raw.slice : {};
    const weights = { ...GX_W_DEF, ...(raw.weights && typeof raw.weights === 'object' ? raw.weights : {}) };
    // 旧版四个滑杆各拉各的（0–2），现在统一归一：和恒为 4（= 百分比 100）
    const wsum = GX_W_ORDER.reduce((a, k) => a + (Number.isFinite(weights[k]) ? Math.max(0, weights[k]) : 1), 0);
    if (wsum > 0) GX_W_ORDER.forEach((k) => { weights[k] = (Math.max(0, weights[k]) / wsum) * 4; });
    else GX_W_ORDER.forEach((k) => { weights[k] = 1; });
    return {
      center: raw.center && raw.center.kind && raw.center.id ? raw.center : null,
      limit: Math.max(4, Math.min(26, Number(raw.limit) || 12)),
      kinds: Array.isArray(raw.kinds) && raw.kinds.length ? raw.kinds.filter((k) => GX_K[k]) : GX_ORDER.slice(),
      mesh: raw.mesh !== false,
      mode: raw.mode === 'mesh' ? 'mesh' : 'live',
      view: raw.view === 'sphere' ? 'sphere' : 'plane',
      weights,
      cluster: raw.cluster === true,
      mute: Array.isArray(raw.mute) ? raw.mute.slice(0, 200) : [],
      links: Array.isArray(raw.links) ? raw.links.filter((l) => l && l.a && l.b).slice(0, 200) : [],
      motion: raw.motion === 'lite' || raw.motion === 'full' ? raw.motion : 'auto',
      views: Array.isArray(raw.views)
        ? raw.views.filter((v) => v && v.center && v.center.kind && v.center.id && Array.isArray(v.rot)).slice(0, 8)
        : [],
      slice: { on: sl.on === true, from: String(sl.from || ''), to: String(sl.to || '') },
    };
  } catch { return def; }
}

const gx = { ...gxLoad(), hist: [] };

function gxSave() {
  try {
    localStorage.setItem(GX_LS, JSON.stringify({
      center: gx.center, limit: gx.limit, kinds: gx.kinds, mesh: gx.mesh, mode: gx.mode, view: gx.view,
      weights: gx.weights, cluster: gx.cluster, mute: gx.mute, links: gx.links,
      motion: gx.motion, views: gx.views, slice: gx.slice,
    }));
  } catch { /* ignore */ }
}

function gxDefaultCenter() {
  const n = [...visibleNotes()].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
  if (n) return { kind: 'note', id: n.id };
  const t = [...list('todos')].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))[0];
  if (t) return { kind: 'todo', id: t.id };
  const s = [...list('shelf')][0];
  if (s) return { kind: 'shelf', id: s.id };
  return null;
}

function gxOpenRecord(ctx, kind, id) {
  if (kind === 'note') {
    ctx.go('#/notes');
    setTimeout(() => document.querySelector(`[data-note="${id}"]`)?.click(), 90);
    return;
  }
  if (kind === 'shelf') {
    ctx.go('#/shelf');
    setTimeout(() => document.querySelector(`[data-s="${id}"]`)?.click(), 90);
    return;
  }
  ctx.go(GX_ROUTE[kind] || '#/');
}

const gxRecord = (kind, id) => find(GX_COLL[kind] || kind, id);

/* ---------- 视图 ---------- */
export function renderGraph(ctx) {
  if (ctx.graphKind && ctx.graphId) {
    gx.center = { kind: ctx.graphKind, id: ctx.graphId };
    gx.hist = [];
    gxSave();
  }
  if (!gx.center || !(
    gx.center.kind === 'tag' ? gxTagHas(gx.center.id) : !!gxRecord(gx.center.kind, gx.center.id)
  )) gx.center = gxDefaultCenter();

  const data = gx.center ? relationsOf(gx.center.kind, gx.center.id) : null;
  const kindsOn = new Set(gx.kinds);
  const usable = data ? data.items.filter((it) => kindsOn.has(it.kind)) : [];
  const shown = usable.slice(0, gx.limit);

  const html = `
    <div class="page-head gx-head">
      <div class="ph-main">
        <div class="eyebrow">Relations · 一张纸的周围</div>
        <h1 class="page-title">关系图</h1>
      </div>
      <div class="ph-act gx-pick">
        <button class="btn quiet icon" id="gxBack" title="回到上一个中心（Esc）">${icon('undo', 15)}</button>
        <button class="btn quiet icon" id="gxRand" title="随便走到一张相连的纸">${icon('spark', 15)}</button>
        <button class="btn quiet icon" id="gxRoam" title="自动漫游：每 4 秒沿最强的一根线走一步">${icon('play', 15)}</button>
        <button class="btn quiet icon" id="gxExport" title="导出这张图（SVG / PNG / 海报）">${icon('download', 15)}</button>
        <button class="btn quiet icon" id="gxCompare" title="和另一张纸比一比">${icon('share', 15)}</button>
        <div class="gx-search">
          ${icon('search', 14)}
          <input id="gxQ" placeholder="换一个中心：搜标题或正文…" autocomplete="off" spellcheck="false">
          <div class="gx-drop" id="gxDrop" hidden></div>
        </div>
      </div>
    </div>

    ${data ? `
    <div class="gx-workspace">
      <section class="gx-canvas${gx.view === 'sphere' ? ' is-sphere' : ''}" id="gxCanvas" aria-label="关系图">
        <div class="gx-floor" id="gxFloor" aria-hidden="true"></div>
        <div class="gx-stage" id="gxStage">
          <div class="gx-globe" id="gxGlobe" aria-hidden="true"></div>
          <svg class="gx-grid-lines" id="gxGridSvg" aria-hidden="true"></svg>
          <svg class="gx-lines" id="gxLines" aria-hidden="true"></svg>
          <div class="gx-world" id="gxWorld">
            <article class="gx-hub" id="gxHub" aria-label="打开这条记录">
              <span class="gx-hub-k">${GX_K[gx.center.kind]}${data.center.day ? ` · ${esc(data.center.day)}` : ''}</span>
              <b class="gx-hub-t">${esc(data.center.title)}</b>
              <span class="gx-hub-n" id="gxHubN">${shown.length} 条相连</span>
            </article>
          </div>
        </div>
        <div class="gx-cap"><span id="gxCount">显示 ${shown.length} / 直接相连 ${usable.length}</span>
          <span class="gx-cap-r" id="gxCapHint">${gx.view === 'sphere' ? '拖拽旋转 · 滚轮缩放 · 右键换中心' : '右键或双击任意卡片，把它换到中心'}</span></div>
        <div class="gx-nil" id="gxNil" hidden>这条记录旁边暂时没有能连起来的东西。<br><span>写下同一天的事、给笔记加个标签，或用 [[标题]] 互相引用。</span></div>
      </section>

      <div class="gx-side">
        <section class="gx-dock" id="gxDock" aria-label="视图控制">
          <div class="gx-dock-segs">
            <div class="seg gx-seg" id="gxModeSeg">
              <button type="button" data-md="live" class="${gx.mode === 'live' ? 'on' : ''}">实时</button>
              <button type="button" data-md="mesh" class="${gx.mode === 'mesh' ? 'on' : ''}">预计算</button>
            </div>
            <div class="seg gx-seg" id="gxViewSeg">
              <button type="button" data-vw="plane" class="${gx.view === 'plane' ? 'on' : ''}">平面</button>
              <button type="button" data-vw="sphere" class="${gx.view === 'sphere' ? 'on' : ''}">球面</button>
            </div>
          </div>
          <div class="gx-dock-types">
            ${GX_ORDER.map((k) => `<button type="button" class="gx-chip${kindsOn.has(k) ? ' on' : ''}" data-gxk="${k}">
              <i class="gx-dot gx-dot-${k}"></i>${GX_K[k]}<em class="mono">${data.items.filter((i) => i.kind === k).length}</em></button>`).join('')}
          </div>
          <div class="gx-dock-row">
            <span class="gx-dock-k">上限</span>
            <input type="range" id="gxLimit" min="4" max="26" step="1" value="${gx.limit}" aria-label="连接上限">
            <b id="gxLimN" class="mono">${gx.limit}</b>
          </div>
          <div class="gx-dock-chips">
            <button type="button" class="gx-chip${gx.mesh ? ' on' : ''}" id="gxMesh" data-gxmesh>网状<em class="mono" id="gxMeshN">0</em></button>
            <button type="button" class="gx-chip${gx.motion === 'lite' ? ' on' : ''}" id="gxMotion" title="关掉惯性、连线生长与呼吸，只求快和稳">低动效</button>
            <button type="button" class="gx-chip" id="gxReset">复位视角</button>
            <span class="gx-mini" id="gxModeHint">${gx.mode === 'mesh' ? '网已织好' : '每次重算'}</span>
          </div>
        </section>

        <section class="gx-deck" id="gxDeck" aria-label="功能卡片">
          <header class="gx-deck-head">
            <b id="gxDeckT">这张纸</b>
            <span class="gx-deck-n mono" id="gxDeckN">1 / 12</span>
            <div class="gx-deck-act">
              <button type="button" class="gx-tiny" id="gxDeckPrev" title="上一张（Shift + 滚轮上）" aria-label="上一张">‹</button>
              <button type="button" class="gx-tiny" id="gxDeckNext" title="下一张（滚轮下）" aria-label="下一张">›</button>
              <button type="button" class="gx-tiny" id="gxDeckAll">目录</button>
            </div>
          </header>
          <div class="gx-stack" id="gxStack">
            <article class="gx-card" data-card="paper" data-title="这张纸">
              <div class="gx-card-in"><section class="gx-block gx-prev" id="gxPrev"></section></div>
              <em class="gx-card-no">1</em>
            </article>

            <article class="gx-card" data-card="dossier" data-title="关系档案">
              <div class="gx-card-in"><section class="gx-block gx-dossier" id="gxDossier"></section></div>
              <em class="gx-card-no">2</em>
            </article>

            <article class="gx-card" data-card="path" data-title="两点之间的路">
              <div class="gx-card-in"><section class="gx-block" id="gxPathBlock"></section></div>
              <em class="gx-card-no">3</em>
            </article>

            <article class="gx-card" data-card="links" data-title="相连的记录">
              <div class="gx-card-in">
                <section class="gx-block gx-list-block">
                  <header><h4>相连的记录</h4><span class="gx-mini">${shown.length} / ${usable.length}</span></header>
                  <div class="gx-list" id="gxList"></div>
                </section>
              </div>
              <em class="gx-card-no">4</em>
            </article>

            <article class="gx-card" data-card="slice" data-title="时间切片">
              <div class="gx-card-in">
                <section class="gx-block">
                  <header><h4>时间切片</h4><span class="gx-mini" id="gxSliceHint">全部时间</span></header>
                  <div class="gx-slice">
                    <label><span>起</span><input type="range" id="gxSliceA" min="0" max="0" step="1" value="0" aria-label="时间切片起点"><b class="mono" id="gxSliceAL">—</b></label>
                    <label><span>止</span><input type="range" id="gxSliceB" min="0" max="0" step="1" value="0" aria-label="时间切片终点"><b class="mono" id="gxSliceBL">—</b></label>
                  </div>
                  <div class="gx-slice-foot">
                    <span>拖到某个月，只看那段时间形成的网</span>
                    <button type="button" class="gx-tiny" id="gxSliceOff">全部</button>
                  </div>
                </section>
              </div>
              <em class="gx-card-no">5</em>
            </article>

            <article class="gx-card" data-card="tags" data-title="标签">
              <div class="gx-card-in">
                <section class="gx-block">
                  <header><h4>标签</h4><span class="gx-mini" id="gxTagHint">点一个进去看看</span></header>
                  <div class="gx-chips" id="gxTagCloud"></div>
                </section>
              </div>
              <em class="gx-card-no">6</em>
            </article>

            <article class="gx-card" data-card="weights" data-title="关系权重">
              <div class="gx-card-in">
                <section class="gx-block">
                  <header><h4>关系权重</h4><button type="button" class="gx-tiny" id="gxWReset">均分</button></header>
                  <div class="gx-weights">
                    ${['ref', 'tag', 'place', 'day'].map((wk, wi) => { const p = gxWeightPct()[wi]; const label = GX_W_LABEL[wk]; return `
                      <label><span>${label}</span>
                        <input type="range" data-w="${wk}" min="0" max="100" step="1" value="${p}" aria-label="${label}占多少">
                        <b class="mono" data-wv="${wk}">${p}%</b></label>`; }).join('')}
                  </div>
                  <div class="gx-wbar" id="gxWBar"></div>
                  <p class="gx-w-note">四项加起来固定 100% —— 拉高一项，其余按比例让位。</p>
                </section>
              </div>
              <em class="gx-card-no">7</em>
            </article>

            <article class="gx-card" data-card="teams" data-title="分团">
              <div class="gx-card-in">
                <section class="gx-block">
                  <header><h4>分团</h4>
                    <button type="button" class="gx-tiny${gx.cluster ? ' on' : ''}" id="gxTeam">${gx.cluster ? '开着' : '关着'}</button>
                  </header>
                  <div class="gx-teams" id="gxTeams"></div>
                </section>
              </div>
              <em class="gx-card-no">8</em>
            </article>

            <article class="gx-card" data-card="health" data-title="体检">
              <div class="gx-card-in">
                <section class="gx-block">
                  <header><h4>体检</h4><span class="gx-mini" id="gxHealthHint">点一下算一遍</span></header>
                  <div class="gx-health" id="gxHealth"></div>
                </section>
              </div>
              <em class="gx-card-no">9</em>
            </article>

            <article class="gx-card" data-card="legend" data-title="关系强弱">
              <div class="gx-card-in">
                <section class="gx-block">
                  <header><h4>关系强弱</h4><span class="gx-mini">墨越浓越近</span></header>
                  <div class="gx-legend">
                    ${GX_WHY_ORDER.map((why, i) => `<span class="gx-lg"><i style="--w:${1 - i * 0.22}"></i>${why}</span>`).join('')}
                  </div>
                  <div class="gx-legend gx-legend-line">
                    <span class="gx-lg"><i class="gx-line-demo gx-line-demo-hub"></i>中心连线</span>
                    <span class="gx-lg"><i class="gx-line-demo gx-line-demo-mesh"></i>网状连线</span>
                  </div>
                  <p class="gx-w-note">线的粗细和浓淡都按强度走，中心线比网线更重。</p>
                </section>
              </div>
              <em class="gx-card-no">10</em>
            </article>

            <article class="gx-card" data-card="trail" data-title="走过的路">
              <div class="gx-card-in">
                <section class="gx-block" id="gxTrailBlock">
                  <header><h4>走过的路</h4><span class="gx-mini">按 ⌫ 一级级回</span></header>
                  <div class="gx-trail" id="gxTrail"></div>
                </section>
              </div>
              <em class="gx-card-no">11</em>
            </article>

            <article class="gx-card" data-card="views" data-title="视角书签">
              <div class="gx-card-in">
                <section class="gx-block">
                  <header><h4>视角书签</h4><button type="button" class="gx-tiny" id="gxViewSave">存下这一屏</button></header>
                  <div class="gx-views" id="gxViews"></div>
                </section>
              </div>
              <em class="gx-card-no">12</em>
            </article>
            <div class="gx-tabrail" id="gxTabRail"></div>
          </div>
          <p class="gx-deck-hint">滚轮切换卡片 · 点露出的卡角 · 「目录」看全部</p>
        </section>
      </div>
    </div>`
    : `<div class="empty"><div class="q">还没有可以当中心的东西。</div>
        <div class="hint">先写一条笔记、待办或收藏，再回来看。</div></div>`}`;

  return {
    html,
    bind(root) {
      if (!data) return;
      mountGraph(root, ctx, data);
    },
  };
}

/* ---------- 交互与动画 ---------- */
function mountGraph(root, ctx, firstData) {
  const canvas = root.querySelector('#gxCanvas');
  const stage = root.querySelector('#gxStage');
  const world = root.querySelector('#gxWorld');
  const svg = root.querySelector('#gxLines');
  const hub = root.querySelector('#gxHub');
  const globe = root.querySelector('#gxGlobe');
  const floorEl = root.querySelector('#gxFloor');
  const gridSvg = root.querySelector('#gxGridSvg');
  const listEl = root.querySelector('#gxList');
  const prevEl = root.querySelector('#gxPrev');
  const countEl = root.querySelector('#gxCount');
  const capHint = root.querySelector('#gxCapHint');
  const hubN = root.querySelector('#gxHubN');
  const limN = root.querySelector('#gxLimN');
  const limEl = root.querySelector('#gxLimit');
  const meshN = root.querySelector('#gxMeshN');
  const meshBtn = root.querySelector('#gxMesh');
  const modeHint = root.querySelector('#gxModeHint');
  const viewHint = root.querySelector('#gxViewHint');
  const backBtn = root.querySelector('#gxBack');
  const randBtn = root.querySelector('#gxRand');
  const resetBtn = root.querySelector('#gxReset');
  const qEl = root.querySelector('#gxQ');
  const dropEl = root.querySelector('#gxDrop');
  const nilEl = root.querySelector('#gxNil');

  const st = {
    W: 0, H: 0, R: 0,
    nodes: new Map(),
    edges: new Map(),
    vis: new Map(),
    hover: '', sel: '',
    tilt: { x: 0, y: 0, tx: 0, ty: 0 },
    data: firstData,
    items: [],
    pool: null,
    slots: new Map(),
    slots3: new Map(),
    slotSeq: 0,
    // 相机姿态用一个 3×3 矩阵，不再用 yaw/pitch：可以任意翻滚，也不会在两极卡住
    rot: [1, 0, 0, 0, 1, 0, 0, 0, 1],
    velX: 0, velY: 0,
    zoom: 1, zoomTo: 1,
    dist: GX_PERSP,
    mix: gx.view === 'sphere' ? 1 : 0,
    mixTo: gx.view === 'sphere' ? 1 : 0,
    aim: null,
    drag: null,
    ptrs: new Map(),
    pinch: null,
    suppress: false,
    gridDirty: true,
    teams: [],
    teamOf: null,
    team: null,
    hood: null,
    hidePairs: new Set(),
    key: '',
    linkFrom: null,
    path: null,
    health: null,
    flyIn: '',
    raf: 0,
    roam: false,
    pathFrom: null,
    pathInfo: null,
    months: null,
    monthOf: null,
    stampOf: null,
    slotValues: null,
    slotUnit: 'month',
    sliceOn: false,
    tagRows: [],
  };

  const ease = (p) => 1 - Math.pow(1 - Math.max(0, Math.min(1, p)), 3);
  const now = () => performance.now();
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const keyOf = (it) => `${it.kind}:${it.id}`;

  /* ---------- 3×3 相机矩阵 ----------
     绕「屏幕」的横/纵轴左乘小旋转，就等于用手在转一个球：
     不会有过不去的极点，斜着拖也会自然带出一点翻滚。 */
  const I3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const matMul = (A, B) => {
    const out = new Array(9);
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        out[r * 3 + c] = A[r * 3] * B[c] + A[r * 3 + 1] * B[3 + c] + A[r * 3 + 2] * B[6 + c];
      }
    }
    return out;
  };
  const rotAxis = (ax, ay, az, ang) => {
    const l = Math.hypot(ax, ay, az) || 1;
    const x = ax / l, y = ay / l, z = az / l;
    const c = Math.cos(ang), sn = Math.sin(ang), t = 1 - c;
    return [
      t * x * x + c, t * x * y - sn * z, t * x * z + sn * y,
      t * x * y + sn * z, t * y * y + c, t * y * z - sn * x,
      t * x * z - sn * y, t * y * z + sn * x, t * z * z + c,
    ];
  };
  const applyM = (M, v) => ({
    x: M[0] * v.x + M[1] * v.y + M[2] * v.z,
    y: M[3] * v.x + M[4] * v.y + M[5] * v.z,
    z: M[6] * v.x + M[7] * v.y + M[8] * v.z,
  });
  const spin = (ax, ay, az, ang) => {
    if (!ang) return;
    st.rot = matMul(rotAxis(ax, ay, az, ang), st.rot);
    st.gridDirty = true;
  };
  // 转久了会积累浮点误差，偶尔正交化一次，球才不会越转越扁
  const orthonormalize = (M) => {
    let a = [M[0], M[3], M[6]];
    let b = [M[1], M[4], M[7]];
    const norm = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
    a = norm(a);
    const d = b[0] * a[0] + b[1] * a[1] + b[2] * a[2];
    b = norm([b[0] - a[0] * d, b[1] - a[1] * d, b[2] - a[2] * d]);
    const c = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    M[0] = a[0]; M[3] = a[1]; M[6] = a[2];
    M[1] = b[0]; M[4] = b[1]; M[7] = b[2];
    M[2] = c[0]; M[5] = c[1]; M[8] = c[2];
    return M;
  };

  const measure = () => {
    st.W = stage.clientWidth;
    st.H = stage.clientHeight;
    svg.setAttribute('viewBox', `0 0 ${st.W} ${st.H}`);
    svg.style.width = `${st.W}px`;
    svg.style.height = `${st.H}px`;
    st.gridDirty = true;
  };

  const baseR = () => {
    const m = Math.min(st.W, st.H);
    // 窄屏按宽度算，留出卡片的半个宽度，别让球滚出画布
    return st.W < 560 ? Math.max(96, Math.min(st.W * 0.5 - 34, st.H * 0.36)) : m * 0.4;
  };
  const radius = () => {
    const cap = st.W < 560
      ? Math.max(90, Math.min(st.W * 0.5 - 30, st.H * 0.36))
      : Math.min(st.W * 0.5 - 60, st.H * 0.5 - 40);
    return Math.max(56, Math.min(baseR() * st.zoom, cap));
  };

  /* ---------- 槽位 ---------- */
  const assignPlaneSlots = (items) => {
    st.slots = new Map();
    const n = items.length;
    const narrow = st.W < 560;
    if (narrow) {
      // 窄屏画不下一内一外两圈，改成单圈，卡片小一点，彼此让开
      items.forEach((it, i) => {
        st.slots.set(keyOf(it), { ring: 0, ang: (i / n) * Math.PI * 2 - Math.PI / 2 });
      });
      return;
    }
    const inner = Math.min(n, Math.max(4, Math.ceil(n * 0.55)));
    items.forEach((it, i) => {
      const ring = i < inner ? 0 : 1;
      const idx = ring === 0 ? i : i - inner;
      const total = ring === 0 ? inner : Math.max(1, n - inner);
      const ang = (idx / total) * Math.PI * 2 - Math.PI / 2 + (ring === 0 ? 0 : Math.PI / total);
      st.slots.set(keyOf(it), { ring, ang });
    });
  };

  const planePos = (key) => {
    const s = st.slots.get(key);
    if (!s) return { x: 0, y: 0 };
    const narrow = st.W < 560;
    const rx = s.ring === 0 ? (narrow ? st.W * 0.38 : Math.min(st.W * 0.26, 250)) : Math.min(st.W * 0.4, 410);
    const ry = s.ring === 0 ? (narrow ? st.H * 0.36 : Math.min(st.H * 0.28, 185)) : Math.min(st.H * 0.42, 300);
    return { x: Math.cos(s.ang) * rx, y: Math.sin(s.ang) * ry };
  };

  const slot3 = (key) => {
    let v = st.slots3.get(key);
    if (v) return v;
    // 黄金角给一批候选，挑「离已有节点最远」的那个：球面才不会挤成一堆。
    // 候选只要正面那半个球：新卡片总落在看得见的一侧，不用先转半天去找。
    const GA = 2.399963229728653;
    const used = [...st.slots3.values()];
    const f = frontVec();
    let best = null;
    let bestD = -1;
    for (let c = 0; c < 40; c++) {
      const i = st.slotSeq + c * 7;
      const y = 1 - ((i % 41) + 0.5) / 41 * 2;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const phi = i * GA;
      const cand = { x: r * Math.cos(phi), y, z: r * Math.sin(phi) };
      if (cand.x * f.x + cand.y * f.y + cand.z * f.z < -0.1) continue;
      let md = 9;
      for (const u of used) md = Math.min(md, 1 - (u.x * cand.x + u.y * cand.y + u.z * cand.z));
      if (md > bestD) { bestD = md; best = cand; }
    }
    if (!best) {
      const y = 1 - (st.slotSeq % 41 + 0.5) / 41 * 2;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const phi = st.slotSeq * GA;
      best = { x: r * Math.cos(phi), y, z: r * Math.sin(phi) };
    }
    st.slotSeq += 1;
    st.slots3.set(key, best);
    return best;
  };

  const rotate3 = (v) => applyM(st.rot, v);

  // 模型空间里「此刻正对着镜头」的那个方向（矩阵第三列）
  const frontVec = () => ({ x: st.rot[2], y: st.rot[5], z: st.rot[8] });

  /** 只有在卡片躲得比较远时才转球：本来就看得见就别无谓地晃一下。 */
  const aimAt = (vec) => {
    if (!vec) return;
    const w = applyM(st.rot, vec);
    const ang = Math.acos(clamp(w.z / (Math.hypot(w.x, w.y, w.z) || 1), -1, 1));
    if (ang < 0.55) return;
    st.velX = 0;
    st.velY = 0;
    st.aim = { vec };
  };

  /* ---------- 节点 ---------- */
  const ensureNode = (it) => {
    const key = keyOf(it);
    let n = st.nodes.get(key);
    if (n) {
      n.item = it;
      const b = n.el.querySelector('b');
      const em = n.el.querySelector('em');
      if (b) b.textContent = it.title;
      if (em) em.textContent = String(Math.round((it.strength || 0) * 100));
      return n;
    }
    const el = document.createElement('button');
    el.type = 'button';
    el.className = `gx-node gx-node-${it.kind}`;
    el.dataset.k = key;
    el.innerHTML = `<i class="gx-dot gx-dot-${it.kind}"></i><b>${esc(it.title)}</b><em class="mono">${Math.round((it.strength || 0) * 100)}</em>`;
    n = {
      el, item: it,
      px: 0, py: 0, pz: 0, ps: 1, po: 0,
      fx: 0, fy: 0, fz: 0, fs: 1, fo: 0,
      tx: 0, ty: 0, tz: 0, ts: 1, to: 1,
      t0: 0, dur: 520, dead: false, dim: 1,
    };
    el.style.opacity = '0';
    world.appendChild(el);
    st.nodes.set(key, n);
    return n;
  };

  const animateTo = (n, t, delay = 0, dur = 520) => {
    if (gx.motion === 'lite') { delay = 0; dur = 1; }
    n.fx = n.px; n.fy = n.py; n.fz = n.pz; n.fs = n.ps; n.fo = n.po;
    n.tx = t.x; n.ty = t.y; n.tz = t.z; n.ts = t.s; n.to = t.o;
    n.t0 = now() + delay;
    n.dur = dur;
    n.dead = !!t.dead;
  };

  /* ---------- 连线 ---------- */
  const ensureEdge = (id, a, b, s, mesh, why = '') => {
    let e = st.edges.get(id);
    if (e) { e.s = s; e.mesh = mesh; e.why = why; return e; }
    const el = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    el.setAttribute('pathLength', '1');
    el.setAttribute('stroke-dasharray', '1');
    el.setAttribute('stroke-dashoffset', '1');
    el.dataset.e = id;
    e = { el, a, b, s, mesh, why, prog: 0, from: 0, t0: now() + (gx.motion === 'lite' ? 0 : 40), dur: gx.motion === 'lite' ? 1 : 420, dead: false, dim: 1 };
    svg.appendChild(el);
    st.edges.set(id, e);
    return e;
  };

  /* ---------- 数据与布局 ---------- */
  const hiddenPair = (key) => st.hidePairs.has(gxPairId(gxKey(gx.center.kind, gx.center.id), key));
  const currentItems = () => {
    const kinds = new Set(gx.kinds);
    let base;
    if (gx.mode === 'mesh' && st.pool) base = st.pool;
    else base = st.data.items;
    if (st.hidePairs.size) base = base.filter((it) => !hiddenPair(keyOf(it)));
    const relMap = new Map(st.data.items.map((it) => [keyOf(it), it]));
    return base
      .filter((it) => kinds.has(it.kind))
      .slice(0, gx.limit)
      .map((it) => {
        const rel = relMap.get(keyOf(it));
        return rel
          ? { ...it, ...rel, direct: true }
          : { ...it, direct: false, strength: it.strength || 0, reasons: it.reasons || [] };
      });
  };

  const buildEdges = () => {
    const want = new Map();
    const items = st.items;
    const hid = (a, b) => st.hidePairs.has(gxPairId(a, b));
    const direct = new Set(items.filter((i) => i.direct).map(keyOf));
    const ck = gxKey(gx.center.kind, gx.center.id);
    for (const it of items) {
      if (!it.direct) continue;
      if (hid(ck, keyOf(it))) continue;
      want.set(`hub|${keyOf(it)}`, { a: 'hub', b: keyOf(it), s: it.strength, mesh: false, why: (it.reasons || [])[0] || '' });
    }
    if (gx.mesh && items.length > 1) {
      const pairs = [];
      for (let i = 0; i < items.length; i++) {
        for (let j = i + 1; j < items.length; j++) {
          const ka = keyOf(items[i]);
          const kb = keyOf(items[j]);
          const ra = gxRecord(items[i].kind, items[i].id);
          const rb = gxRecord(items[j].kind, items[j].id);
          if (hid(ka, kb)) continue;
          const p = gxPair(items[i].kind, ra, items[j].kind, rb);
          if (p && p.s >= 0.4) pairs.push({ a: ka, b: kb, s: p.s, mesh: true, why: p.why });
        }
      }
      pairs.sort((x, y) => y.s - x.s);
      // id 必须只由两端决定：带序号的话，每重排一次 id 就变，线会整片重播生长动画
      pairs.slice(0, 34).forEach((p) => {
        const id = p.a < p.b ? `${p.a}|${p.b}` : `${p.b}|${p.a}`;
        const key = `mesh|${id}`;
        if (!want.has(key)) want.set(key, p);
      });
    }
    // 去掉旧的多余边
    for (const [id, e] of st.edges) {
      if (want.has(id)) continue;
      if (e.dead) continue;
      e.from = e.prog;
      e.t0 = now();
      e.dur = 220;
      e.dead = true;
    }
    let idx = 0;
    for (const [id, w] of want) {
      const existed = st.edges.has(id);
      const e = ensureEdge(id, w.a, w.b, w.s, w.mesh, w.why);
      if (!existed) {
        e.from = 0; e.prog = 0; e.t0 = now() + 30 + Math.min(idx, 12) * 10; e.dur = 360; e.dead = false;
      }
      idx++;
    }
    if (meshN) meshN.textContent = String([...st.edges.values()].filter((e) => e.mesh && !e.dead).length);
  };

  const syncDom = () => {
    measure();
    if (gx.mode === 'mesh' && !st.pool) {
      st.pool = st.data.items.slice(0, gx.limit).map((it) => ({ ...it }));
    }
    const items = currentItems();
    st.items = items;
    // 「旁边什么都没有」只该在真的空着的时候出现 —— 从孤岛换到枢纽时得自己收起来
    if (nilEl) nilEl.hidden = items.length > 0;
    st.stampOf = new Map(items.map((it) => [keyOf(it), gxStamp(it.kind, gxRecord(it.kind, it.id)) || '']));
    if (gx.mode === 'mesh' && st.pool) {
      // 骨架不动，只给新出现的（原中心）补一个位置
      items.forEach((it) => {
        const k = keyOf(it);
        if (!st.slots.has(k)) st.slots.set(k, { ring: 1, ang: Math.random() * 6.28 });
        slot3(k);
      });
    } else {
      assignPlaneSlots(items);
      items.forEach((it) => slot3(keyOf(it)));
    }
    const live = new Set(items.map(keyOf));
    const fly = st.flyIn;
    st.flyIn = '';
    for (const [k, n] of st.nodes) {
      if (live.has(k)) continue;
      if (n.dead) continue;
      if (k === fly) {
        n.el.classList.add('is-flying');
        animateTo(n, { x: 0, y: 0, z: 220, s: 1.12, o: 0, dead: true }, 0, 460);
      } else {
        animateTo(n, { x: 0, y: 0, z: -40, s: 0.8, o: 0, dead: true }, 0, 300);
      }
    }
    const ordered = [...items].sort((a, b) => (a.strength || 0) - (b.strength || 0));
    ordered.forEach((it, i) => {
      const k = keyOf(it);
      const existed = st.nodes.has(k);
      const n = ensureNode(it);
      const p = planePos(k);
      const z = Math.round(-30 + (it.strength || 0) * 120);
      const s = 0.94 + (it.strength || 0) * 0.08;
      animateTo(n, { x: p.x, y: p.y, z, s, o: 1 }, existed ? 0 : 30 + Math.min(i, 10) * 16, existed ? 520 : 520);
      a11y(n, it);
    });
    buildEdges();
    paintRail();
    syncHub();
    refreshHood();
    buildTeams();
    paintTeams();
    paintHealth();
    paintSlice();
    paintTags();
    paintTrail();
    paintViews();
    paintDossier();
    if (!st.raf) st.raf = requestAnimationFrame(step);
  };

  const a11y = (n, it) => {
    n.el.title = `${GX_K[it.kind]} · ${it.title}${it.reasons && it.reasons.length ? `\n${it.reasons.join(' · ')}` : ''}`;
  };

  let lastHub = '';
  const syncHub = () => {
    const d = st.data.center;
    const sig = `${d.kind}|${d.id}`;
    if (sig !== lastHub) {
      lastHub = sig;
      hub.classList.add('swap');
      setTimeout(() => {
        if (!hub.isConnected) return;
        hub.querySelector('.gx-hub-k').textContent = `${GX_K[d.kind]}${d.day ? ` · ${d.day}` : ''}`;
        hub.querySelector('.gx-hub-t').textContent = d.title;
        hub.classList.remove('swap');
      }, 210);
    }
    if (hubN) {
      const shown = st.items.length;
      hubN.textContent = shown ? `${shown} 条相连` : '只有它自己';
    }
  };

  const paintRail = () => {
    const items = st.items;
    const kinds = new Set(gx.kinds);
    const usable = gx.mode === 'mesh' && st.pool
      ? st.pool.filter((it) => kinds.has(it.kind)).length
      : st.data.items.filter((it) => kinds.has(it.kind)).length;
    if (countEl) countEl.textContent = `网点 ${items.length} · 网线 ${[...st.edges.values()].filter((e) => e.mesh && !e.dead).length} · 直接相连 ${items.filter((i) => i.direct).length}`;
    root.querySelectorAll('[data-gxk]').forEach((b) => b.classList.toggle('on', kinds.has(b.dataset.gxk)));
    const mini = root.querySelector('.gx-list-block .gx-mini');
    if (mini) mini.textContent = `${items.length} / ${usable}`;
    if (!listEl) return;
    listEl.innerHTML = items.length ? items.map((it) => `
      <button type="button" class="gx-row${it.direct ? '' : ' is-far'}" data-k="${keyOf(it)}">
        <i class="gx-dot gx-dot-${it.kind}"></i>
        <span class="gx-row-t">${esc(it.title)}</span>
        <span class="gx-bar"><i style="width:${Math.round((it.strength || 0) * 100)}%"></i></span>
        <span class="gx-row-w mono">${Math.round((it.strength || 0) * 100)}</span>
      </button>`).join('') : '<p class="gx-none">没有符合筛选的相连记录。</p>';
  };

  /* ---------- 经纬网 ----------
     没有这张网，球转起来像一堆卡片在平移；有了它，转动是「看得见」的。
     只画朝向自己的那半面（z > 0），所以永远不会有线穿过球心。 */
  const NS = 'http://www.w3.org/2000/svg';
  const gridG = gridSvg ? document.createElementNS(NS, 'g') : null;
  const GRID = [];
  if (gridG) { gridG.setAttribute('class', 'gx-grid'); gridSvg.appendChild(gridG); }
  const unitOf = (lat, lon) => ({
    x: Math.cos(lat) * Math.sin(lon),
    y: Math.sin(lat),
    z: Math.cos(lat) * Math.cos(lon),
  });
  const addGridLine = (pts, cls) => {
    if (!gridG) return;
    const el = document.createElementNS(NS, 'path');
    el.setAttribute('class', cls);
    gridG.appendChild(el);
    GRID.push({ el, pts });
  };
  [0, 30, 60, 90, 120, 150].forEach((deg) => {
    const pts = [];
    for (let k = 0; k <= 40; k++) pts.push(unitOf(-Math.PI / 2 + (Math.PI * k) / 40, (deg * Math.PI) / 180));
    addGridLine(pts, 'gx-grid-m');
  });
  [-60, -30, 0, 30, 60].forEach((deg) => {
    const pts = [];
    for (let k = 0; k <= 56; k++) pts.push(unitOf((deg * Math.PI) / 180, -Math.PI + (Math.PI * 2 * k) / 56));
    addGridLine(pts, deg === 0 ? 'gx-grid-eq' : 'gx-grid-p');
  });

  const paintGrid = (m) => {
    if (!gridG) return;
    gridG.style.display = '';
    gridG.style.opacity = (m * 0.92).toFixed(3);
    const R = st.R;
    if (!R) return;
    for (const g of GRID) {
      let d = '';
      let pen = false;
      for (const p of g.pts) {
        const v = applyM(st.rot, p);
        if (v.z > 0.02) {
          const q = proj({ x: v.x * R, y: v.y * R }, v.z * R * GX_SZ);
          d += `${pen ? 'L' : 'M'}${q.x.toFixed(1)} ${q.y.toFixed(1)}`;
          pen = true;
        } else pen = false;
      }
      g.el.setAttribute('d', d);
    }
  };

  /* ---------- 对准：把某个点转到正前方 ---------- */
  const aimStep = () => {
    if (!st.aim) return;
    if (st.aim.identity) {
      // 从矩阵反解「转了多大角度、绕哪根轴」，再往回转一小段：
      // 直接对矩阵做线性插值在接近 180° 时会塌成一个奇异矩阵。
      const M = st.rot;
      const tr = M[0] + M[4] + M[8];
      const ang = Math.acos(clamp((tr - 1) / 2, -1, 1));
      if (ang < 0.012) { st.rot = I3.slice(); st.aim = null; return; }
      let ax = M[7] - M[5];
      let ay = M[2] - M[6];
      let az = M[3] - M[1];
      if (Math.hypot(ax, ay, az) < 1e-4) {
        // 接近 180°：轴从对称部分取
        ax = Math.sqrt(Math.max(0, (M[0] + 1) / 2));
        ay = Math.sqrt(Math.max(0, (M[4] + 1) / 2)) * (M[3] + M[1] < 0 ? -1 : 1);
        az = Math.sqrt(Math.max(0, (M[8] + 1) / 2)) * (M[6] + M[2] < 0 ? -1 : 1);
      }
      spin(ax, ay, az, -ang * 0.18);
      orthonormalize(st.rot);
      return;
    }
    const w = applyM(st.rot, st.aim.vec);
    const len = Math.hypot(w.x, w.y, w.z) || 1;
    const ang = Math.acos(clamp(w.z / len, -1, 1));
    if (ang < 0.012) { st.aim = null; return; }
    // 最短弧：轴 = w × (0,0,1)，每一帧转过去一小段
    let ax = w.y;
    let ay = -w.x;
    if (Math.hypot(ax, ay) < 1e-5) { ax = 1; ay = 0; }   // 正好在背面：任取一根轴先错开
    spin(ax, ay, 0, Math.min(0.34, ang * 0.2));
  };

  /* ---------- 分团：彼此也有关系的几张，归成一伙 ---------- */
  const teamName = (arr) => {
    const cnt = new Map();
    for (const it of arr) {
      const rec = gxRecord(it.kind, it.id);
      for (const t of gxTags(rec)) cnt.set(t, (cnt.get(t) || 0) + 1);
    }
    let best = '';
    let n = 0;
    for (const [t, c] of cnt) if (c > n) { n = c; best = t; }
    if (best && n >= 2) return `#${best}`;
    return arr.length > 1 ? `${arr[0].title.slice(0, 7)} 那伙` : arr[0].title.slice(0, 8);
  };

  /* 一轮 Louvain：按边的强度把节点并成社区。
     权重平方和会惩罚「一个巨型社区」，所以密网也能分出几伙。 */
  const louvain = (nodes, adj) => {
    const comm = new Map(nodes.map((n) => [n, n]));
    const deg = new Map(nodes.map((n) => [n, 0]));
    let m2 = 0;
    for (const [u, nb] of adj) {
      for (const [, w] of nb) { deg.set(u, (deg.get(u) || 0) + w); m2 += w; }
    }
    if (!m2) return comm;
    const tot = new Map();
    for (const n of nodes) tot.set(comm.get(n), (tot.get(comm.get(n)) || 0) + (deg.get(n) || 0));
    for (let round = 0; round < 12; round++) {
      let moved = false;
      for (const u of nodes) {
        const nb = adj.get(u);
        const ku = deg.get(u) || 0;
        if (!nb || !nb.size || !ku) continue;
        const cu = comm.get(u);
        const kin = new Map();
        for (const [v, w] of nb) {
          const c = comm.get(v);
          kin.set(c, (kin.get(c) || 0) + w);
        }
        tot.set(cu, (tot.get(cu) || 0) - ku);
        let bestC = cu;
        let best = (kin.get(cu) || 0) - (tot.get(cu) || 0) * ku / m2;
        for (const [c, wc] of kin) {
          if (c === cu) continue;
          const gain = wc - (tot.get(c) || 0) * ku / m2;
          if (gain > best + 1e-9) { best = gain; bestC = c; }
        }
        tot.set(bestC, (tot.get(bestC) || 0) + ku);
        if (bestC !== cu) { comm.set(u, bestC); moved = true; }
      }
      if (!moved) break;
    }
    return comm;
  };

  /* 兜底：如果整张网被并成一团，就按「最主要的那个标签」分 ——
     每张纸选一个和邻居共享最多的标签，天然就是几堆。 */
  const tagClusters = (items, adj) => {
    const key2tag = new Map();
    for (const it of items) {
      const k = keyOf(it);
      const rec = gxRecord(it.kind, it.id);
      const own = gxTags(rec);
      const score = new Map();
      for (const [v, w] of (adj.get(k) || new Map())) {
        const other = st.nodes.get(v);
        const orec = other ? gxRecord(other.item.kind, other.item.id) : null;
        for (const t of gxTags(orec)) {
          if (own.length && !own.includes(t)) continue;
          score.set(t, Math.max(score.get(t) || 0, w * 10) + w);
        }
      }
      let best = own[0] || '';
      let bestS = 0;
      for (const [t, sc] of score) if (sc > bestS) { bestS = sc; best = t; }
      key2tag.set(k, best || `单独 ${k}`);
    }
    return key2tag;
  };

  const buildTeams = () => {
    const items = st.items;
    const keys = new Set(items.map(keyOf));
    const adj = new Map(items.map((it) => [keyOf(it), new Map()]));
    const tie = (a, b, sc) => {
      if (!adj.has(a) || !adj.has(b)) return;
      adj.get(a).set(b, Math.max(adj.get(a).get(b) || 0, sc));
      adj.get(b).set(a, Math.max(adj.get(b).get(a) || 0, sc));
    };
    for (const e of st.edges.values()) {
      if (e.dead || !e.mesh || e.s < 0.45) continue;
      if (!keys.has(e.a) || !keys.has(e.b)) continue;
      tie(e.a, e.b, e.s);
    }
    const nodes = [...adj.keys()];
    let groupOf = louvain(nodes, adj);
    const sizeOf = (m) => {
      const c = new Map();
      for (const [, g] of m) c.set(g, (c.get(g) || 0) + 1);
      return c;
    };
    let sizes = sizeOf(groupOf);
    const biggest = Math.max(0, ...sizes.values());
    if (nodes.length >= 4 && biggest / nodes.length >= 0.7) {
      // 全挤成一团：改用「主要标签」
      const tg = tagClusters(items, adj);
      const byTag = new Map();
      for (const [k, t] of tg) {
        if (!byTag.has(t)) byTag.set(t, []);
        byTag.get(t).push(k);
      }
      groupOf = new Map();
      for (const [t, arr] of byTag) for (const k of arr) groupOf.set(k, t);
      sizes = sizeOf(groupOf);
    }
    const groups = new Map();
    for (const [k, g] of groupOf) {
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(k);
    }
    const lookup = new Map(items.map((it) => [keyOf(it), it]));
    st.teams = [...groups.values()]
      .filter((arr) => arr.length > 1)
      .sort((a, b) => b.length - a.length)
      .slice(0, GX_TEAM_COLORS.length)
      .map((keysArr, i) => {
        const list = keysArr.map((k) => lookup.get(k)).filter(Boolean);
        return { i, items: list, color: GX_TEAM_COLORS[i], name: teamName(list) };
      });
    st.teamOf = new Map();
    for (const t of st.teams) for (const it of t.items) st.teamOf.set(keyOf(it), t);
    for (const [k, n] of st.nodes) {
      const t = st.teamOf.get(k);
      if (gx.cluster && t) {
        n.el.style.setProperty('--c', t.color);
        n.el.dataset.team = String(t.i);
      } else {
        n.el.style.removeProperty('--c');
        delete n.el.dataset.team;
      }
    }
    canvas.classList.toggle('is-cluster', !!gx.cluster);
  };

  const paintTeams = () => {
    const box = root.querySelector('#gxTeams');
    if (!box) return;
    if (!gx.cluster) {
      box.innerHTML = '<p class="gx-none">打开后，把「彼此也有关系」的几张纸归成一伙，每伙一种颜色。</p>';
      return;
    }
    const teams = (st.teams || []).filter((t) => t.items.length > 1);
    if (!teams.length) {
      box.innerHTML = '<p class="gx-none">这张网还太散，谁和谁都不同伙。多写点同一天、同标签的东西试试。</p>';
      return;
    }
    box.innerHTML = teams.map((t) => `<button type="button" class="gx-team${st.team === t.i ? ' on' : ''}" data-team="${t.i}" title="${esc(t.items.map((x) => x.title).join('、'))}">
        <i style="background:${t.color}"></i><span>${esc(t.name)}</span><em class="mono">${t.items.length}</em></button>`).join('')
      + ((st.teams || []).length > teams.length ? `<p class="gx-none">另有 ${st.teams.length - teams.length} 张各自独立。</p>` : '');
    box.querySelectorAll('[data-team]').forEach((b) => {
      b.onclick = () => {
        const id = Number(b.dataset.team);
        st.team = st.team === id ? null : id;
        paintTeams();
      };
    });
  };

  /* ---------- 悬停：一级邻居亮、二级微亮 ---------- */
  const refreshHood = () => {
    if (!st.hover || st.hover === 'hub') { st.hood = null; return; }
    // 直接邻居按「和它最强的那条线」排序，只把最近的几张算一级；
    // 网很密的时候（同一批标签谁都连谁），这样才看得出焦点。
    const direct = new Map();
    for (const e of st.edges.values()) {
      if (e.dead) continue;
      let other = '';
      if (e.a === st.hover && e.b !== 'hub') other = e.b;
      else if (e.b === st.hover && e.a !== 'hub') other = e.a;
      if (!other) continue;
      direct.set(other, Math.max(direct.get(other) || 0, e.s || 0));
    }
    const ranked = [...direct.entries()].sort((x, y) => y[1] - x[1]);
    const keep = new Set([st.hover, ...ranked.slice(0, 6).map((x) => x[0])]);
    const l2 = new Set(ranked.slice(6).map((x) => x[0]));
    for (const e of st.edges.values()) {
      if (e.dead) continue;
      if (e.a !== 'hub' && keep.has(e.a) && !keep.has(e.b)) l2.add(e.b);
      if (e.b !== 'hub' && keep.has(e.b) && !keep.has(e.a) && e.a !== 'hub') l2.add(e.a);
    }
    st.hood = { l1: keep, l2 };
  };

  /* ---------- 体检：孤岛、叶子、枢纽 ---------- */
  const runHealth = () => {
    const rows = [];
    const recsOf = (kind) => (kind === 'note' ? visibleNotes() : list(GX_COLL[kind]));
    for (const kind of GX_ORDER) {
      for (const r of recsOf(kind)) {
        if (!r || !r.id) continue;
        const d = relationsOf(kind, r.id);
        rows.push({ kind, id: r.id, title: gxTitle(kind, r), deg: d ? d.items.length : 0 });
      }
    }
    const orphans = rows.filter((x) => x.deg === 0).sort((a, b) => (a.kind === b.kind ? a.title.localeCompare(b.title) : a.kind < b.kind ? -1 : 1));
    const leaves = rows.filter((x) => x.deg === 1);
    const hubs = [...rows].sort((a, b) => b.deg - a.deg).filter((x) => x.deg >= 5).slice(0, 5);
    st.health = { rows: rows.length, orphans, leaves, hubs };
    paintHealth();
  };

  const paintHealth = () => {
    const box = root.querySelector('#gxHealth');
    if (!box) return;
    const h = st.health;
    if (!h) {
      box.innerHTML = '<button type="button" class="gx-tiny gx-health-go" id="gxHealthGo">算一遍（约一秒）</button>';
      box.querySelector('#gxHealthGo').onclick = () => { runHealth(); };
      return;
    }
    const hint = root.querySelector('#gxHealthHint');
    if (hint) hint.textContent = `${h.rows} 条记录`;
    const row = (x) => `<button type="button" class="gx-hrow" data-hk="${x.kind}" data-hid="${x.id}">
        <i class="gx-dot gx-dot-${x.kind}"></i><span>${esc(x.title)}</span><em class="mono">${x.deg}</em></button>`;
    // 孤岛多一个「搭桥」：推荐三个最可能相关的对象，点一下就连上
    const orow = (x) => `<div class="gx-orow">
        <button type="button" class="gx-hrow" data-hk="${x.kind}" data-hid="${x.id}">
          <i class="gx-dot gx-dot-${x.kind}"></i><span>${esc(x.title)}</span><em class="mono">0</em></button>
        <button type="button" class="gx-tiny" data-br="${x.kind}:${x.id}">搭桥</button>
        <div class="gx-bridge" data-brb="${x.kind}:${x.id}" hidden></div>
      </div>`;
    box.innerHTML = `
      <div class="gx-hstat"><b>${h.orphans.length}</b> 孤岛<span>一条关系都没有</span></div>
      <div class="gx-hstat"><b>${h.leaves.length}</b> 叶子<span>只连着一条</span></div>
      <div class="gx-hstat"><b>${h.hubs.length}</b> 枢纽<span>连了 5 条以上</span></div>
      ${h.orphans.length ? `<div class="gx-hgroup"><b>孤岛</b>${h.orphans.slice(0, 6).map(orow).join('')}${h.orphans.length > 6 ? `<p class="gx-none">还有 ${h.orphans.length - 6} 条…</p>` : ''}</div>` : ''}
      ${h.hubs.length ? `<div class="gx-hgroup"><b>枢纽</b>${h.hubs.map(row).join('')}</div>` : ''}
      <button type="button" class="gx-tiny gx-health-go" id="gxHealthGo">再算一遍</button>`;
    box.querySelector('#gxHealthGo').onclick = () => { st.health = null; runHealth(); };
    box.querySelectorAll('[data-hk]').forEach((b) => {
      b.onclick = () => setCenter({ kind: b.dataset.hk, id: b.dataset.hid });
    });
    box.querySelectorAll('[data-br]').forEach((b) => {
      b.onclick = () => {
        const [kind, ...rest] = b.dataset.br.split(':');
        const id = rest.join(':');
        const slot = box.querySelector(`[data-brb="${b.dataset.br}"]`);
        if (!slot) return;
        if (!slot.hidden) { slot.hidden = true; slot.innerHTML = ''; return; }
        const ideas = bridgeIdeas(kind, id);
        slot.hidden = false;
        slot.innerHTML = ideas.length
          ? `<p class="gx-none">这几个最可能和它有关：</p>${ideas.map(bridgeRow).join('')}`
          : '<p class="gx-none">没找到线索。给它加个标签，或者记上地点、日期。</p>';
        slot.querySelectorAll('[data-bgo]').forEach((go) => {
          go.onclick = () => {
            const [ok2, ...r2] = go.dataset.bgo.split(':');
            const oid = r2.join(':');
            gx.links = Array.isArray(gx.links) ? gx.links : [];
            gx.links.push({ a: gxKey(kind, id), b: gxKey(ok2, oid), why: '搭桥推荐' });
            gxSave();
            toast('连上了');
            st.health = null;
            runHealth();
            syncDom();
          };
        });
      };
    });
  };

  /* ==================== 第十二轮 ====================
     时间切片 / 两点找路 / 标签星系 / 自动漫游 / 走过的路 / 视角书签
     关系档案 / 孤岛搭桥 / 低动效 / A3 海报 */
  const roamBtn = root.querySelector('#gxRoam');
  const motionBtn = root.querySelector('#gxMotion');
  const sliceA = root.querySelector('#gxSliceA');
  const sliceB = root.querySelector('#gxSliceB');
  const sliceAL = root.querySelector('#gxSliceAL');
  const sliceBL = root.querySelector('#gxSliceBL');
  const sliceHint = root.querySelector('#gxSliceHint');
  const sliceOff = root.querySelector('#gxSliceOff');
  const tagCloud = root.querySelector('#gxTagCloud');
  const tagHint = root.querySelector('#gxTagHint');
  const trailBlock = root.querySelector('#gxTrailBlock');
  const trailBox = root.querySelector('#gxTrail');
  const viewsBox = root.querySelector('#gxViews');
  const dossierBox = root.querySelector('#gxDossier');
  const pathBlock = root.querySelector('#gxPathBlock');

  const lite = () => gx.motion === 'lite';
  const hintBase = () => (gx.view === 'sphere' ? '按住拖动 · 滚轮缩放 · 右键换中心' : '右键或双击任意卡片，把它换到中心');
  const setHint = (t) => { if (capHint) capHint.textContent = t || hintBase(); };

  /** 不用历史栈的直接换中心（足迹、书签、返回共用）。 */
  const applyCenter = (c) => {
    if (!c) return false;
    const data = relationsOf(c.kind, c.id);
    if (!data) { toast('这条记录找不到了', 'err'); return false; }
    gx.center = { kind: c.kind, id: c.id };
    gxSave();
    st.data = data;
    st.sel = ''; st.key = '';
    st.pathInfo = null; st.pathFrom = null;
    prevEmpty();
    st.pool = null;
    st.slots = new Map();
    st.slots3 = new Map();
    st.slotSeq = 0;
    syncDom();
    return true;
  };

  /* ---------- 右下角真 3D 卡片堆 ---------- */
  const deckEl = root.querySelector('#gxDeck');
  const stackEl = root.querySelector('#gxStack');
  const deckT = root.querySelector('#gxDeckT');
  const deckN = root.querySelector('#gxDeckN');
  const cards = stackEl ? [...stackEl.querySelectorAll('.gx-card')] : [];
  const cardNames = cards.map((c) => c.dataset.title || '');
  let cardAt = 0;

  const paintDeck = () => {
    const n = cards.length;
    if (!n) return;
    cards.forEach((el, i) => {
      const d = (i - cardAt + n) % n;
      const k = Math.min(d, 3);              // 只露三层边；再深靠滚轮 / 目录
      el.style.setProperty('--k', String(k));   // 位移交给 CSS：窄屏换一套步长就行
      el.style.zIndex = String(60 - d);
      el.style.opacity = d === 0 ? '1' : String(Math.max(0.5, 1 - k * 0.13));
      el.classList.toggle('is-front', d === 0);
      el.classList.toggle('is-deep', d > 3);
      el.style.pointerEvents = d > 3 ? 'none' : '';
      const no = el.querySelector('.gx-card-no');
      if (no) no.textContent = String(i + 1);
    });
    if (deckT) deckT.textContent = cardNames[cardAt] || '';
    if (deckN) deckN.textContent = `${cardAt + 1} / ${n}`;
    const rail = root.querySelector('#gxTabRail');
    if (rail) {
      const near = [];
      for (let d = 1; d < n && near.length < 4; d++) near.push({ i: (cardAt + d) % n, d });
      rail.innerHTML = near.map(({ i, d }) => `<button type="button" class="gx-tab" data-ti="${i}" title="切到「${cardNames[i]}」" style="--d:${d}">${cardNames[i]}</button>`).join('');
      rail.querySelectorAll('[data-ti]').forEach((b) => {
        b.onclick = () => setCard(Number(b.dataset.ti));
      });
    }
  };

  const setCard = (i, opts = {}) => {
    const animate = opts.animate !== false;
    const n = cards.length;
    if (!n) return;
    const raw = Math.round(i);
    const next = ((raw % n) + n) % n;
    if (next === cardAt) return;
    const dir = raw >= cardAt ? 1 : -1;     // 往前/往后，决定卡从哪一侧抽出来
    cardAt = next;
    paintDeck();
    if (animate && deckEl) {
      deckEl.style.setProperty('--dir', String(dir));
      deckEl.classList.remove('is-turn');
      void deckEl.offsetWidth;              // 让动画能重新触发
      deckEl.classList.add('is-turn');
      setTimeout(() => deckEl.classList.remove('is-turn'), 600);
    }
    if (animate) SND.pageTurn();            // 翻一张纸的声音，和手账翻页同一个
  };
  const cardIndexOf = (key) => cards.findIndex((c) => c.dataset.card === key);
  /**
   * 右边「自己跳过去」的那两次（选中一张纸 / 找到一条路）不能播 0.5s 的抽卡动画：
   * 卡片飞的时候按钮坐标也在变，人一伸手就点空了。这里直接落位。
   */
  const focusCard = (key) => {
    const i = cardIndexOf(key);
    if (i < 0 || i === cardAt) return;
    if (deckEl) {
      deckEl.classList.add('no-anim');
      setCard(i, { animate: false });
      void deckEl.offsetWidth;
      requestAnimationFrame(() => deckEl?.classList.remove('no-anim'));
    } else setCard(i, { animate: false });
  };

  /* 点露出来的卡角：被压住的部分本来就不属于顶上那张，事件天然落在它身上 */
  stackEl?.addEventListener('click', (e) => {
    const card = e.target.closest('.gx-card');
    if (!card) return;
    const i = cards.indexOf(card);
    if (i < 0 || i === cardAt) return;
    setCard(i);
  });

  /* 滚轮：内容还能滚就让内容滚，滚到头才切卡；带一点阻尼和节流 */
  let wheelAcc = 0;
  let wheelLock = 0;
  deckEl?.addEventListener('wheel', (e) => {
    const inner = e.target.closest('.gx-card-in');
    if (inner && inner.scrollHeight > inner.clientHeight + 4) {
      const atTop = inner.scrollTop <= 0;
      const atBottom = inner.scrollTop + inner.clientHeight >= inner.scrollHeight - 2;
      if ((e.deltaY > 0 && !atBottom) || (e.deltaY < 0 && !atTop)) return;
    }
    e.preventDefault();
    const t = performance.now();
    if (t < wheelLock) return;
    wheelAcc += e.deltaY;
    if (Math.abs(wheelAcc) < 24) return;
    const dir = wheelAcc > 0 ? 1 : -1;
    wheelAcc = 0;
    wheelLock = t + 280;
    setCard(cardAt + dir);
  }, { passive: false });

  root.querySelector('#gxDeckPrev')?.addEventListener('click', () => setCard(cardAt - 1));
  root.querySelector('#gxDeckNext')?.addEventListener('click', () => setCard(cardAt + 1));
  /* 触屏：在卡片上左右划也能翻（滚轮在手机上不存在，得有一条对等的路） */
  let deckSw = null;
  deckEl?.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') return;
    deckSw = { x: e.clientX, y: e.clientY, t: performance.now() };
  }, { passive: true });
  deckEl?.addEventListener('pointerup', (e) => {
    if (!deckSw || e.pointerType === 'mouse') { deckSw = null; return; }
    const dx = e.clientX - deckSw.x;
    const dy = e.clientY - deckSw.y;
    const quick = performance.now() - deckSw.t < 700;
    deckSw = null;
    if (!quick || Math.abs(dx) < 42 || Math.abs(dx) < Math.abs(dy) * 1.2) return;
    setCard(cardAt + (dx < 0 ? 1 : -1));
  });
  root.querySelector('#gxDeckAll')?.addEventListener('click', (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    contextMenu({
      x: Math.max(8, r.right - 210), y: r.bottom + 6,
      items: [
        { head: '全部卡片' },
        ...cardNames.map((t, i) => ({ label: t, desc: i === cardAt ? '现在这张' : '', onClick: () => setCard(i) })),
      ],
    });
  });
  paintDeck();

  const prevEmpty = () => {
    if (!prevEl) return;
    prevEl.hidden = false;
    prevEl.innerHTML = `<header><h4>这张纸</h4><span class="gx-mini">先点左边一张</span></header>
      <p class="gx-none">选中一张纸，这里会出现它的动作：打开、设为中心、写成笔记、从这里连线、从这里找路。</p>`;
  };

  /* ---------- 时间切片 ---------- */
  const sliceSlots = () => {
    const days = new Set();
    for (const kind of GX_ORDER) {
      const recs = kind === 'note' ? visibleNotes() : list(GX_COLL[kind]);
      for (const r of recs) { const s = gxStamp(kind, r); if (s) days.add(s); }
    }
    const sorted = [...days].sort();
    const months = [...new Set(sorted.map((d) => d.slice(0, 7)))].sort();
    // 跨三个月以上就按月切；都挤在几周里就按天切
    // （否则一条滑杆推到底还停在同一个月，等于没得切）
    if (months.length >= 3) return { unit: 'month', values: months };
    if (sorted.length >= 3) return { unit: 'day', values: sorted };
    return { unit: 'month', values: months };
  };

  const slotOf = (k) => {
    const d = (st.stampOf && st.stampOf.get(k)) || '';
    return st.slotUnit === 'day' ? d : d.slice(0, 7);
  };

  const inSlice = (k) => {
    if (!st.sliceOn) return true;
    const v = slotOf(k);
    return !!v && v >= gx.slice.from && v <= gx.slice.to;
  };

  const paintSlice = () => {
    const { unit, values } = sliceSlots();
    st.slotUnit = unit;
    st.slotValues = values;
    if (values.length < 2) gx.slice.on = false;
    if (!values.includes(gx.slice.from)) gx.slice.from = values[0] || '';
    if (!values.includes(gx.slice.to)) gx.slice.to = values[values.length - 1] || '';
    if (gx.slice.from && gx.slice.to && gx.slice.from > gx.slice.to) gx.slice.to = gx.slice.from;
    const ia = Math.max(0, values.indexOf(gx.slice.from));
    const ib = Math.max(0, values.indexOf(gx.slice.to));
    const label = (v) => (unit === 'day' ? v.slice(5) : v);
    if (sliceA) { sliceA.max = String(Math.max(0, values.length - 1)); sliceA.value = String(ia); sliceA.disabled = values.length < 2; }
    if (sliceB) { sliceB.max = String(Math.max(0, values.length - 1)); sliceB.value = String(ib); sliceB.disabled = values.length < 2; }
    if (sliceAL) sliceAL.textContent = gx.slice.from ? label(gx.slice.from) : '—';
    if (sliceBL) sliceBL.textContent = gx.slice.to ? label(gx.slice.to) : '—';
    if (sliceHint) sliceHint.textContent = gx.slice.on ? `${label(gx.slice.from)} → ${label(gx.slice.to)}` : '全部时间';
    const foot = root.querySelector('.gx-slice-foot span');
    if (foot) foot.textContent = unit === 'day' ? '拖到某一天，只看那几天长出来的网' : '拖到某个月，只看那段时间形成的网';
    sliceOff?.classList.toggle('on', gx.slice.on);
    st.sliceOn = gx.slice.on && values.length > 1;
  };

  const onSlice = (which) => {
    const values = st.slotValues || [];
    if (!values.length) return;
    if (which === 'a' && sliceA) gx.slice.from = values[Number(sliceA.value)] || values[0];
    if (which === 'b' && sliceB) gx.slice.to = values[Number(sliceB.value)] || values[values.length - 1];
    if (gx.slice.from > gx.slice.to) {
      if (which === 'a') gx.slice.to = gx.slice.from;
      else gx.slice.from = gx.slice.to;
    }
    gx.slice.on = gx.slice.from !== values[0] || gx.slice.to !== values[values.length - 1];
    gxSave();
    paintSlice();
  };
  sliceA?.addEventListener('input', () => onSlice('a'));
  sliceB?.addEventListener('input', () => onSlice('b'));
  sliceOff?.addEventListener('click', () => {
    const values = st.slotValues || [];
    gx.slice.on = false;
    gx.slice.from = values[0] || '';
    gx.slice.to = values[values.length - 1] || '';
    gxSave();
    paintSlice();
  });

  /* ---------- 标签星系 ---------- */
  const paintTags = () => {
    if (!tagCloud) return;
    const all = gxAllTags();
    const here = gx.center && gx.center.kind === 'tag' ? gx.center.id : '';
    let rows = all.slice(0, 10);
    if (here) {
      const near = new Map();
      for (const it of st.items) {
        const r = gxRecord(it.kind, it.id);
        for (const t of gxTags(r)) if (t !== here) near.set(t, (near.get(t) || 0) + 1);
      }
      const co = [...near.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
      rows = (co.length ? co : all.filter(([t]) => t !== here)).slice(0, 10);
      if (tagHint) tagHint.textContent = `从 #${here} 往里走`;
    } else if (tagHint) tagHint.textContent = '点一个进去看看';
    st.tagRows = rows;
    tagCloud.innerHTML = rows.length
      ? rows.map(([t, n], i) => `<button type="button" class="gx-chip${t === here ? ' on' : ''}" data-gxtag="${i}">#${esc(t)}<em class="mono">${n}</em></button>`).join('')
      : '<p class="gx-none">还没有标签。给笔记加两个标签，这里就长出来了。</p>';
    tagCloud.querySelectorAll('[data-gxtag]').forEach((b) => {
      b.onclick = () => {
        const row = (st.tagRows || [])[Number(b.dataset.gxtag)];
        if (row) setCenter({ kind: 'tag', id: row[0], title: `#${row[0]}` });
      };
    });
  };

  /* ---------- 两点找路 ---------- */
  const edgeBetween = (a, b) => {
    for (const e of st.edges.values()) {
      if (e.dead) continue;
      if ((e.a === a && e.b === b) || (e.a === b && e.b === a)) return e;
    }
    return null;
  };

  const widestPath = (aKey, bKey) => {
    const keys = ['hub', ...st.items.map(keyOf)];
    if (!keys.includes(aKey) || !keys.includes(bKey) || aKey === bKey) return null;
    const adj = new Map(keys.map((k) => [k, []]));
    for (const e of st.edges.values()) {
      if (e.dead) continue;
      if (!keys.includes(e.a) || !keys.includes(e.b)) continue;
      const w = Math.max(0.05, e.s || 0.1);
      adj.get(e.a).push({ to: e.b, w });
      adj.get(e.b).push({ to: e.a, w });
    }
    // 最宽路：让「最弱的那一跳」尽量强 —— 关系的链子断在哪一环，就看这一环
    const best = new Map([[aKey, 1]]);
    const prev = new Map();
    const done = new Set();
    while (done.size < keys.length) {
      let cur = null;
      for (const k of keys) {
        if (done.has(k) || !best.has(k)) continue;
        if (cur === null || best.get(k) > best.get(cur)) cur = k;
      }
      if (cur === null || cur === bKey) break;
      done.add(cur);
      for (const e of adj.get(cur)) {
        const v = Math.min(best.get(cur), e.w);
        if (v > (best.get(e.to) || 0)) { best.set(e.to, v); prev.set(e.to, cur); }
      }
    }
    if (!best.has(bKey)) return null;
    const chain = [bKey];
    let cur = bKey;
    while (cur !== aKey) {
      const p = prev.get(cur);
      if (!p) return null;
      cur = p;
      chain.unshift(cur);
    }
    const hops = [];
    for (let i = 1; i < chain.length; i++) {
      const e = edgeBetween(chain[i - 1], chain[i]);
      const via = chain[i - 1] === 'hub' || chain[i] === 'hub';
      const why = (e && e.why) || '网状连线';
      // 经过中心的那一跳要说清楚：不然「A —同一天→ B」会被读成 A 和 B 同一天
      hops.push({ why: via ? `经中心 · ${why}` : why, s: (e && e.s) || 0, via });
    }
    return { keys: chain, hops, min: best.get(bKey) };
  };

  const titleOfKey = (k) => (k === 'hub' ? st.data.center.title : (st.nodes.get(k)?.item.title || ''));

  const paintPath = () => {
    if (!pathBlock) return;
    if (!st.pathInfo) {
      pathBlock.hidden = false;
      pathBlock.innerHTML = `<header><h4>两张纸之间的路</h4><span class="gx-mini">还没找</span></header>
        <p class="gx-none">先点一张纸 →「从这里找路」→ 再点另一张。<br>会算出「最弱那一跳最强」的一条路。</p>`;
      return;
    }
    const p = st.pathInfo;
    const rows = p.keys.map((k, i) => {
      const hop = i > 0 ? p.hops[i - 1] : null;
      return `${hop ? `<p class="gx-hop"><i></i>${esc(hop.why)}<em class="mono">${Math.round(hop.s * 100)}</em></p>` : ''}
        <button type="button" class="gx-path-row${k === 'hub' ? ' is-hub' : ''}" data-pk="${k === 'hub' ? '' : esc(k)}">
          <span class="mono">${i + 1}</span><b>${esc(titleOfKey(k))}</b></button>`;
    }).join('');
    pathBlock.hidden = false;
    pathBlock.innerHTML = `<header><h4>两张纸之间的路</h4><span class="gx-mini">${p.keys.length - 1} 跳 · 最弱 ${Math.round(p.min * 100)}</span></header>
      <div class="gx-path">${rows}</div>
      <div class="gx-path-act">
        <button type="button" class="btn ghost sm" data-pcopy>复制这段话</button>
        <button type="button" class="btn ghost sm" data-poff>清掉</button>
      </div>`;
    pathBlock.querySelectorAll('[data-pk]').forEach((b) => {
      if (!b.dataset.pk) return;
      b.onclick = () => select(b.dataset.pk);
    });
    pathBlock.querySelector('[data-pcopy]').onclick = () => {
      const text = p.keys.map(titleOfKey).map((t, i) => (i ? `${p.hops[i - 1].why}：` : '') + `《${t}》`).join(' → ');
      copyText(`从《${titleOfKey(p.keys[0])}》到《${titleOfKey(p.keys[p.keys.length - 1])}》，最短的一条路是：${text}`);
      toast('路径已复制');
    };
    pathBlock.querySelector('[data-poff]').onclick = () => { st.pathInfo = null; paintPath(); };
  };

  const setPath = (aKey, bKey) => {
    const r = widestPath(aKey, bKey);
    if (!r) { toast('这两张纸在眼前没有连起来，试着调大连接上限', 'err'); return; }
    st.pathInfo = r;
    st.pathFrom = null;
    canvas.classList.remove('is-pathing');
    setHint(hintBase());
    paintPath();
    focusCard('path');
    toast(`找到一条 ${r.keys.length - 1} 跳的路`);
  };

  const copyText = (text) => {
    const done = () => toast('已复制');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, () => fallback());
    } else fallback();
    function fallback() {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); done(); } catch { toast('复制失败，手动选一下吧', 'err'); }
      ta.remove();
    }
  };

  /* ---------- 走过的路 ---------- */
  const centerTitle = (c) => {
    if (!c) return '';
    if (c.kind === 'tag') return `#${c.id}`;
    const r = gxRecord(c.kind, c.id);
    return r ? gxTitle(c.kind, r) : '（已删除）';
  };

  const paintTrail = () => {
    if (!trailBlock || !trailBox) return;
    const hist = gx.hist;
    trailBlock.hidden = false;
    if (!hist.length) {
      trailBox.innerHTML = '<p class="gx-none">还只有这一张。右键或双击任意卡片换中心，走过的每一步都会记在这里。</p>';
      return;
    }
    const rows = hist.slice(-8);
    const base = hist.length - rows.length;
    trailBox.innerHTML = rows.map((c, i) => `<button type="button" class="gx-trail-row" data-ti="${base + i}">
        <span class="mono">${base + i + 1}</span><b>${esc(centerTitle(c))}</b><em>${GX_K[c.kind] || ''}</em></button>`).join('')
      + `<p class="gx-none">现在的中心：${esc(st.data.center.title)}</p>`;
    trailBox.querySelectorAll('[data-ti]').forEach((b) => {
      b.onclick = () => jumpTrail(Number(b.dataset.ti));
    });
  };

  const jumpTrail = (i) => {
    const target = gx.hist[i];
    if (!target) return;
    gx.hist = gx.hist.slice(0, Math.max(0, i));
    applyCenter(target);
  };

  /* ---------- 视角书签 ---------- */
  const paintViews = () => {
    if (!viewsBox) return;
    if (!gx.views.length) {
      viewsBox.innerHTML = '<p class="gx-none">还没有书签。转到想看的一屏，点「存下这一屏」。</p>';
      return;
    }
    viewsBox.innerHTML = gx.views.map((v, i) => `<div class="gx-view-row" data-vi="${i}">
        <button type="button" class="gx-view-go" data-vgo="${i}">
          <b>${esc(v.name)}</b>
          <em>${v.view === 'sphere' ? '球面' : '平面'} · ${Math.round((v.zoom || 1) * 100)}% · 前 ${v.limit || 12}</em>
        </button>
        <button type="button" class="gx-tiny" data-vren="${i}">改名</button>
        <button type="button" class="gx-tiny" data-vdel="${i}" aria-label="删掉这个书签">×</button>
      </div>`).join('');
    viewsBox.querySelectorAll('[data-vgo]').forEach((b) => { b.onclick = () => applyView(gx.views[Number(b.dataset.vgo)]); });
    viewsBox.querySelectorAll('[data-vdel]').forEach((b) => {
      b.onclick = () => { gx.views.splice(Number(b.dataset.vdel), 1); gxSave(); paintViews(); };
    });
    viewsBox.querySelectorAll('[data-vren]').forEach((b) => {
      b.onclick = () => renameView(Number(b.dataset.vren));
    });
  };

  const renameView = (i) => {
    const v = gx.views[i];
    const row = viewsBox?.querySelector(`[data-vi="${i}"]`);
    if (!v || !row) return;
    row.innerHTML = `<input class="gx-view-in" maxlength="24" aria-label="书签名字">`;
    const inp = row.querySelector('input');
    inp.value = v.name;
    inp.focus();
    inp.select();
    let closed = false;
    const done = (ok) => {
      if (closed) return;
      closed = true;
      if (ok && inp.value.trim()) v.name = inp.value.trim().slice(0, 24);
      gxSave();
      paintViews();
    };
    inp.onkeydown = (e) => {
      if (e.key === 'Enter') { e.preventDefault(); done(true); }
      if (e.key === 'Escape') { e.stopPropagation(); done(false); }
    };
    inp.onblur = () => done(true);
  };

  const saveView = () => {
    if (!gx.center) return;
    const v = {
      name: `${st.data.center.title.slice(0, 12)} · ${Math.round(st.zoomTo * 100)}%`,
      center: { kind: gx.center.kind, id: gx.center.id },
      view: gx.view, zoom: st.zoomTo, rot: st.rot.slice(),
      limit: gx.limit, weights: { ...gx.weights }, cluster: gx.cluster,
      slice: { ...gx.slice }, mode: gx.mode,
    };
    gx.views = [v, ...gx.views].slice(0, 8);
    gxSave();
    paintViews();
    toast(`存成书签「${v.name}」`);
  };

  const applyView = (v) => {
    if (!v) return;
    gx.view = v.view === 'sphere' ? 'sphere' : 'plane';
    st.mixTo = gx.view === 'sphere' ? 1 : 0;
    canvas.classList.toggle('is-sphere', gx.view === 'sphere');
    if (Array.isArray(v.rot) && v.rot.length === 9) st.rot = v.rot.slice();
    st.zoom = st.zoomTo = clamp(Number(v.zoom) || 1, 0.66, 1.32);
    gx.limit = clamp(Number(v.limit) || 12, 4, 26);
    if (limEl) limEl.value = String(gx.limit);
    if (limN) limN.textContent = String(gx.limit);
    if (v.weights) gx.weights = { ...GX_W_DEF, ...v.weights };
    gx.cluster = !!v.cluster;
    root.querySelector('#gxTeam')?.classList.toggle('on', gx.cluster);
    if (v.slice) gx.slice = { on: !!v.slice.on, from: v.slice.from || '', to: v.slice.to || '' };
    gx.mode = v.mode === 'mesh' ? 'mesh' : 'live';
    applySeg(root.querySelector('#gxModeSeg'), 'md', gx.mode);
    applySeg(root.querySelector('#gxViewSeg'), 'vw', gx.view);
    gxSave();
    paintWeights();
    paintSlice();
    st.gridDirty = true;
    applyCenter(v.center);
    paintTags();
    paintViews();
  };

  /* ---------- 关系档案 ---------- */
  const dossierOf = (kind, id) => {
    if (kind === 'tag') {
      const d2 = tagRelations(id);
      return { kind, id, title: `#${id}`, deg: d2.items.length, top: d2.items.slice(0, 5), team: '', cited: 0, when: '' };
    }
    const rec = gxRecord(kind, id);
    if (!rec) return null;
    const data = relationsOf(kind, id);
    const title = gxTitle(kind, rec);
    const top = (data ? data.items : []).slice(0, 5);
    const t = st.teamOf && st.teamOf.get(gxKey(kind, id));
    let cited = 0;
    for (const n of visibleNotes()) if (String(n.body || '').includes(`[[${title}]]`)) cited++;
    const when = rec.updatedAt ? isoOf(new Date(rec.updatedAt)) : (gxDay(kind, rec) || '');
    return { kind, id, title, deg: data ? data.items.length : 0, top, team: t ? t.name : '', cited, when };
  };

  const dossierText = (d) => {
    const lines = [
      `《${d.title}》在这张网里有 ${d.deg} 条关系。`,
      d.top.length ? `最强的几条：${d.top.map((x) => `${x.title}（${(x.reasons || [x.why]).join('、')}，${Math.round(x.strength * 100)}）`).join('；')}。` : '暂时一条关系都没有。',
      d.team ? `它属于「${d.team}」这一团。` : '',
      d.cited ? `被 ${d.cited} 篇笔记用 [[${d.title}]] 引用。` : '',
      d.when ? `最近一次变化是 ${d.when}。` : '',
    ].filter(Boolean);
    return lines.join('');
  };

  const paintDossier = () => {
    if (!dossierBox) return;
    const sel = st.sel ? st.nodes.get(st.sel) : null;
    const kind = sel ? sel.item.kind : gx.center.kind;
    const id = sel ? sel.item.id : gx.center.id;
    const d = dossierOf(kind, id);
    if (!d) { dossierBox.hidden = true; return; }
    dossierBox.hidden = false;
    dossierBox.innerHTML = `<header><h4>关系档案</h4><span class="gx-mini">${sel ? '选中的这张' : '现在的中心'}</span></header>
      <p class="gx-dos-t">${esc(d.title)}</p>
      <div class="gx-dos-nums">
        <div><b>${d.deg}</b><span>条关系</span></div>
        <div><b>${d.cited}</b><span>处引用</span></div>
        <div><b>${d.team ? esc(d.team.slice(0, 4)) : '—'}</b><span>所属团</span></div>
      </div>
      ${d.top.length ? `<div class="gx-dos-list">${d.top.map((x) => `<p><i class="gx-dot gx-dot-${x.kind}"></i><span>${esc(x.title)}</span><em>${esc((x.reasons || [x.why]).join('·'))}</em></p>`).join('')}</div>` : '<p class="gx-none">还没有关系。</p>'}
      ${d.when ? `<p class="gx-dos-when">最近变化 · ${esc(d.when)}</p>` : ''}
      <div class="gx-dos-act">
        <button type="button" class="btn ghost sm" data-dcopy>复制成一段话</button>
        <button type="button" class="btn ghost sm" data-dnote>存成笔记</button>
      </div>`;
    dossierBox.querySelector('[data-dcopy]').onclick = () => { copyText(dossierText(d)); };
    dossierBox.querySelector('[data-dnote]').onclick = () => {
      const body = [dossierText(d), '', ...d.top.map((x) => `- @[${x.title}](${x.kind}:${x.id}) — ${(x.reasons || [x.why]).join('、')}`)].join('\n');
      put('notes', makeRecord('notes', { title: `《${d.title.slice(0, 18)}》的档案`, body, tags: ['关系图'], pinned: false }));
      toast('已存成一篇笔记');
      paintDossier();
    };
  };

  /* ---------- 孤岛搭桥 ---------- */
  const bridgeIdeas = (kind, id) => {
    const me = gxRecord(kind, id);
    if (!me) return [];
    const myTags = new Set(gxTags(me));
    const myDay = gxDay(kind, me);
    const myPlace = String(me.place || '').trim();
    const myMonth = (gxStamp(kind, me) || myDay || '').slice(0, 7);
    const out = [];
    for (const k of GX_ORDER) {
      const recs = k === 'note' ? visibleNotes() : list(GX_COLL[k]);
      for (const r of recs) {
        if (!r || !r.id || (k === kind && r.id === id)) continue;
        const shared = gxTags(r).filter((t) => myTags.has(t));
        let score = 0;
        const whys = [];
        if (shared.length) { score += 3 * shared.length; whys.push(`同标签 #${shared[0]}`); }
        if (myPlace && String(r.place || '').trim() === myPlace) { score += 2; whys.push(`同一地点 ${myPlace}`); }
        if (myDay && gxDays(k, r).includes(myDay)) { score += 1; whys.push(`同一天 ${myDay}`); }
        if (!score && myMonth && (gxStamp(k, r) || '').slice(0, 7) === myMonth) {
          // 没有任何硬关系时退一步：同一个月的记录也算「当时一起在记」
          score = 0.5;
          whys.push(`同期 ${myMonth}`);
        }
        if (!score) continue;
        out.push({ kind: k, id: r.id, title: gxTitle(k, r), score, why: whys.join(' · ') });
      }
    }
    if (!out.length) {
      // 连同一个月的都没有：给最近记的三条，至少能连出去
      for (const k of GX_ORDER) {
        const recs = k === 'note' ? visibleNotes() : list(GX_COLL[k]);
        for (const r of recs) {
          if (!r || !r.id || (k === kind && r.id === id)) continue;
          out.push({ kind: k, id: r.id, title: gxTitle(k, r), score: 0.1, why: '最近也在记' });
        }
      }
    }
    return out.sort((a, b) => b.score - a.score).slice(0, 3);
  };

  const bridgeRow = (x) => `<div class="gx-bridge-row" data-bk="${x.kind}" data-bid="${x.id}">
      <i class="gx-dot gx-dot-${x.kind}"></i>
      <div><b>${esc(x.title)}</b><em>${esc(x.why)}</em></div>
      <button type="button" class="gx-tiny" data-bgo="${x.kind}:${x.id}">连上</button>
    </div>`;

  /* ---------- 低动效 ---------- */
  const applyMotion = () => {
    canvas.classList.toggle('is-lite', lite());
    motionBtn?.classList.toggle('on', lite());
    if (lite()) { st.velX = 0; st.velY = 0; }
  };

  /* ---------- A3 海报 ---------- */
  const qrSvg = (text, px) => {
    const m = qrMatrix(text);
    if (!m) return '';
    const n = m.size;
    const cell = px / n;
    let d = '';
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        if (!m.modules[y] || !m.modules[y][x]) continue;
        d += `M${(x * cell).toFixed(2)} ${(y * cell).toFixed(2)}h${cell.toFixed(2)}v${cell.toFixed(2)}h-${cell.toFixed(2)}z`;
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 ${px} ${px}"><rect width="${px}" height="${px}" fill="#fff"/><path d="${d}" fill="#191713"/></svg>`;
  };

  const posterHtml = () => {
    const svg = buildSvgText();
    const cs = getComputedStyle(root.querySelector('.gx-workspace'));
    const lineHub = cs.getPropertyValue('--gx-line-hub').trim() || '#a8422a';
    const lineMesh = cs.getPropertyValue('--gx-line-mesh').trim() || '#4a6a86';
    const link = `${location.origin}${location.pathname}#/graph`;
    const title = xml(st.data.center.title);
    const rawDay = st.data.center.day || '';
    const sub = rawDay && rawDay !== todayISO() ? rawDay : '';
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>关系图 · ${title}</title>
<style>
  @page { size: A3 landscape; margin: 8mm }
  *{box-sizing:border-box}
  html,body{height:100%}
  body{margin:0;background:#f7f4ed;color:#191713;font-family:"Newsreader",Georgia,"Noto Serif SC",serif}
  .sheet{width:100%;height:100vh;display:flex;flex-direction:column;padding:7mm 9mm;overflow:hidden}
  .hd{display:flex;align-items:flex-end;justify-content:space-between;gap:10mm;border-bottom:1px solid #d8d2c4;padding-bottom:3.5mm}
  .hd h1{margin:0;font-size:25pt;font-weight:500}
  .hd .sub{font-size:8.5pt;opacity:.68;margin-top:2mm}
  .body{flex:1;min-height:0;display:flex;gap:7mm;padding-top:5mm}
  .pic{flex:1;min-width:0;border:1px solid #e4ded0;background:#fbf9f4;overflow:hidden}
  .pic svg{width:100%;height:100%;display:block}
  .side{width:60mm;display:flex;flex-direction:column;gap:5mm}
  .side h2{font-size:8pt;letter-spacing:.18em;margin:0 0 2mm;opacity:.5;font-weight:500}
  .lg{display:flex;align-items:center;gap:2mm;font-size:8pt;margin-bottom:1.7mm}
  .lg i{width:13mm;height:0;border-top-width:1.6pt;border-top-style:solid;flex:none}
  .qr{display:flex;flex-direction:column;gap:2mm;align-items:flex-start;font-size:7pt;opacity:.7;word-break:break-all}
  .ft{border-top:1px solid #d8d2c4;padding-top:2.5mm;font-size:7pt;opacity:.55;display:flex;justify-content:space-between}
</style></head><body><div class="sheet">
  <div class="hd"><div><h1>关系图 · ${title}</h1>
    <div class="sub">以「${title}」为中心 · ${st.items.length} 张相连 · ${todayISO()}${sub ? ` · ${sub}` : ''}</div></div>
    <div class="sub">INKSiME</div></div>
  <div class="body">
    <div class="pic">${svg}</div>
    <div class="side">
      <div><h2>两种线</h2>
        <div class="lg"><i style="border-color:${lineHub}"></i>中心连线</div>
        <div class="lg"><i style="border-color:${lineMesh};opacity:.75"></i>网状连线</div></div>
      <div><h2>为什么连</h2>
        ${GX_WHY_ORDER.map((t, i) => `<div class="lg"><i style="border-color:currentColor;opacity:${(1 - i * 0.2).toFixed(2)}"></i>${t}</div>`).join('')}</div>
      <div style="margin-top:auto"><h2>扫码打开这张图</h2>
        <div class="qr">${qrSvg(link, 74)}<span>${xml(link.replace(/^https?:\/\//, ''))}</span></div></div>
    </div>
  </div>
  <div class="ft"><span>私人记录馆 · 关系图</span><span>A3 横向 · 打印时选「横向、无边距」效果最好</span></div>
</div></body></html>`;
  };

  const showPoster = () => {
    document.querySelector('.gx-poster')?.remove();
    const wrap = document.createElement('div');
    wrap.className = 'gx-poster';
    wrap.innerHTML = `<div class="gx-poster-card">
      <header><b>海报预览</b><span class="gx-mini">A3 横向 · 打印或存成 PDF</span>
        <div class="gx-poster-act">
          <button type="button" class="btn sm" data-a="print">打印</button>
          <button type="button" class="btn ghost sm" data-a="pdf">存成 PDF</button>
          <button type="button" class="btn ghost sm" data-a="x">关闭</button>
        </div></header>
      <iframe class="gx-poster-frame" title="海报预览"></iframe></div>`;
    document.body.appendChild(wrap);
    const frame = wrap.querySelector('iframe');
    frame.srcdoc = posterHtml();
    const shut = () => { wrap.remove(); document.removeEventListener('keydown', esc2, true); };
    const esc2 = (e) => { if (e.key === 'Escape') { e.stopPropagation(); shut(); } };
    document.addEventListener('keydown', esc2, true);
    wrap.querySelector('[data-a="x"]').onclick = shut;
    wrap.querySelector('.gx-poster-card').addEventListener('click', (e) => { if (e.target === wrap.querySelector('.gx-poster-card')) shut(); });
    const fire = (label) => {
      try { frame.contentWindow.focus(); frame.contentWindow.print(); }
      catch { toast(`${label}被浏览器拦下了，试试在新标签页里打开`, 'err'); }
    };
    wrap.querySelector('[data-a="print"]').onclick = () => fire('打印');
    wrap.querySelector('[data-a="pdf"]').onclick = () => fire('打印');
  };

  /* ---------- 自动漫游 ---------- */
  let roamTimer = 0;
  let roamLast = '';
  const stopRoam = () => {
    if (!st.roam) return;
    st.roam = false;
    clearInterval(roamTimer);
    roamTimer = 0;
    roamBtn?.classList.remove('on');
    root.querySelector('.gx-roam-pill')?.remove();
    setHint();
  };
  const roamOnce = () => {
    if (!canvas.isConnected || !st.roam) { stopRoam(); return; }
    const cands = st.items.filter((it) => it.direct && keyOf(it) !== roamLast);
    if (!cands.length) { toast('这一圈走完了'); stopRoam(); return; }
    const pool2 = cands.slice(0, 4);
    const pick = pool2[Math.floor(Math.random() * pool2.length)];
    roamLast = keyOf(pick);
    setCenter(pick);
    const pill = root.querySelector('.gx-roam-pill b');
    if (pill) pill.textContent = `漫游中 · ${st.data.center.title.slice(0, 10)}`;
  };
  const startRoam = () => {
    st.roam = true;
    roamLast = gx.center ? gxKey(gx.center.kind, gx.center.id) : '';
    roamBtn?.classList.add('on');
    const pill = document.createElement('div');
    pill.className = 'gx-roam-pill';
    pill.innerHTML = `<i></i><b>漫游中</b><span>每 4 秒走一步 · 碰一下就停</span><button type="button" class="gx-tiny">停</button>`;
    pill.querySelector('button').onclick = (ev) => { ev.stopPropagation(); stopRoam(); };
    canvas.appendChild(pill);
    roamOnce();
    roamTimer = setInterval(roamOnce, 4000);
  };
  roamBtn?.addEventListener('click', () => (st.roam ? stopRoam() : startRoam()));
  canvas.addEventListener('pointerdown', () => { if (st.roam) stopRoam(); }, true);
  canvas.addEventListener('wheel', () => { if (st.roam) stopRoam(); }, { passive: true });

  motionBtn?.addEventListener('click', () => {
    gx.motion = lite() ? 'full' : 'lite';
    gxSave();
    applyMotion();
    toast(gx.motion === 'lite' ? '低动效：惯性、连线生长都关掉了' : '动效恢复');
  });
  root.querySelector('#gxViewSave')?.addEventListener('click', saveView);
  applyMotion();

  /* ---------- 每帧 ---------- */
  const step = () => {
    if (!canvas.isConnected) { st.raf = 0; return; }
    const t = now();

    // 场景混合
    if (st.mix !== st.mixTo) st.gridDirty = true;
    st.mix += (st.mixTo - st.mix) * 0.12;
    if (Math.abs(st.mix - st.mixTo) < 0.004) st.mix = st.mixTo;
    const m = st.mix;

    st.frames = (st.frames || 0) + 1;
    if (st.frames % 90 === 0) orthonormalize(st.rot);

    // 球面：松手后的惯性滑行；对准某个点时走最短弧（低动效模式下两样都不做，直接切）
    if (!st.drag && !st.pinch && !lite()) {
      if (st.velX || st.velY) {
        spin(0, 1, 0, st.velX);
        spin(1, 0, 0, st.velY);
        st.velX *= 0.955;
        st.velY *= 0.955;
        if (Math.abs(st.velX) < 0.0004) st.velX = 0;
        if (Math.abs(st.velY) < 0.0004) st.velY = 0;
      }
      if (st.aim) aimStep();
    }

    if (Math.abs(st.zoom - st.zoomTo) > 0.0015) {
      st.zoom += (st.zoomTo - st.zoom) * 0.16;
      st.gridDirty = true;
    }
    if (Math.abs(st.zoom - st.zoomTo) < 0.0015) st.zoom = st.zoomTo;
    st.R = radius();

    // 平面视差（球面模式下收起）
    const tx = m < 0.5 ? st.tilt.tx : 0;
    const ty = m < 0.5 ? st.tilt.ty : 0;
    st.tilt.x += (tx - st.tilt.x) * 0.12;
    st.tilt.y += (ty - st.tilt.y) * 0.12;
    stage.style.transform = `rotateX(${st.tilt.x.toFixed(2)}deg) rotateY(${st.tilt.y.toFixed(2)}deg)`;

    const hz = 90 + m * 80;
    hub.style.transform = `translate3d(0px, 0px, ${hz}px) translate(-50%, -50%)`;
    hub.style.opacity = '1';

    if (globe) {
      globe.style.width = `${st.R * 2}px`;
      globe.style.height = `${st.R * 2}px`;
      globe.style.opacity = m ? String(0.95 * m) : '0';
    }
    if (floorEl) {
      floorEl.style.width = `${st.R * 1.72}px`;
      floorEl.style.height = `${st.R * 0.46}px`;
      floorEl.style.top = `${st.H / 2 + st.R * 0.9}px`;
      floorEl.style.opacity = m ? String(0.85 * m) : '0';
    }
    if (m > 0.015 && st.gridDirty) { paintGrid(m); st.gridDirty = false; }
    else if (m <= 0.015 && gridG && gridG.style.display !== 'none') {
      gridG.style.display = 'none';
      gridG.style.opacity = '0';
    }

    st.vis.clear();
    const R = st.R;
    for (const [k, n] of st.nodes) {
      if (t < n.t0) {
        // 等待入场：先站在中心，别闪到左上角。
        // 但位置还是要登记 —— 不然连着它的线这一帧找不到端点，会被误删，再也长不回来。
        n.el.style.transform = `translate3d(${n.px.toFixed(1)}px, ${n.py.toFixed(1)}px, ${n.pz.toFixed(1)}px) translate(-50%,-50%) scale(${n.ps.toFixed(3)})`;
        n.el.style.opacity = '0';
        st.vis.set(k, { x: n.px, y: n.py, z: n.pz, o: 0, back: false });
        continue;
      }
      const p = n.dur ? Math.min(1, (t - n.t0) / n.dur) : 1;
      const e = ease(p);
      n.px = n.fx + (n.tx - n.fx) * e;
      n.py = n.fy + (n.ty - n.fy) * e;
      n.pz = n.fz + (n.tz - n.fz) * e;
      n.ps = n.fs + (n.ts - n.fs) * e;
      n.po = n.fo + (n.to - n.fo) * e;

      const v = rotate3(slot3(k));
      const grow = 0.24 + 0.76 * n.po;
      const sx = v.x * R * grow;
      const sy = v.y * R * grow;
      const sz = v.z * R * GX_SZ * grow;
      const back = v.z >= 0 ? 1 : 0.6;
      const so = n.po * back;

      let dimTo = n.item.direct ? 1 : 0.72;
      if (st.hood) {
        dimTo = k === st.hover ? 1 : st.hood.l1.has(k) ? 0.8 : st.hood.l2.has(k) ? 0.46 : 0.2;
      }
      if (st.team != null && st.teamOf) {
        const tt = st.teamOf.get(k);
        dimTo = Math.min(dimTo, tt && tt.i === st.team ? 1 : 0.2);
      }
      if (st.key === k) dimTo = Math.max(dimTo, 0.92);
      if (st.pathInfo) dimTo = st.pathInfo.keys.includes(k) ? 1 : 0.14;
      else if (!inSlice(k)) dimTo = 0.08;
      n.dim += (dimTo - n.dim) * (lite() ? 1 : 0.18);

      const x = n.px + (sx - n.px) * m;
      const y = n.py + (sy - n.py) * m;
      const z = n.pz + (sz - n.pz) * m;
      // 球面上卡片本体会被透视放大/缩小，这里再收一点，免得正面的卡片大得压住中心
      const s = (n.ps + (1 - n.ps) * m) * (1 - 0.16 * m * n.po);
      const o = (n.po + (so - n.po) * m) * n.dim;

      // 卡片像贴在球面上：越靠边，越顺着球面歪过去一点点（最多 10°，仍然读得清）
      const ry = clamp(v.x, -1, 1) * 10 * m;
      const rx = -clamp(v.y, -1, 1) * 8 * m;
      n.el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, ${z.toFixed(1)}px) translate(-50%,-50%) rotateY(${ry.toFixed(2)}deg) rotateX(${rx.toFixed(2)}deg) scale(${s.toFixed(3)})`;
      n.el.style.opacity = o.toFixed(3);
      n.el.classList.toggle('is-sel', st.sel === k);
      n.el.classList.toggle('is-key', st.key === k);
      n.el.classList.toggle('is-back', m > 0.5 && v.z < 0);
      n.el.classList.toggle('is-path', !!st.pathInfo && st.pathInfo.keys.includes(k));
      st.vis.set(k, { x, y, z, o, back: v.z < 0 });

      if ((p >= 1 || t > n.t0 + n.dur + 140) && n.dead) {
        n.el.remove();
        st.nodes.delete(k);
      }
    }

    for (const [id, ed] of st.edges) {
      const a = ed.a === 'hub' ? { x: 0, y: 0, z: 0 } : st.vis.get(ed.a);
      const b = st.vis.get(ed.b);
      const gone = ed.a === 'hub'
        ? !st.nodes.has(ed.b)
        : (!st.nodes.has(ed.a) || !st.nodes.has(ed.b));
      if (gone) { ed.el.remove(); st.edges.delete(id); continue; }
      if (!a || !b) { ed.el.setAttribute('d', ''); continue; }
      if (t >= ed.t0) {
        if (ed.dead) ed.prog = Math.max(0, 1 - Math.min(1, (t - ed.t0) / ed.dur)) * ed.from;
        else ed.prog = Math.min(1, (t - ed.t0) / ed.dur);
        if (ed.dead && ed.prog <= 0.001) { ed.el.remove(); st.edges.delete(id); continue; }
      }
      const pa = proj(a, 0);
      const pb = proj(b, b.z);
      const bend = ((ed.b.charCodeAt(0) || 1) % 2 ? 1 : -1) * Math.min(ed.mesh ? 42 : 24, Math.hypot(pb.x - pa.x, pb.y - pa.y) * (ed.mesh ? 0.2 : 0.1));
      const mx = (pa.x + pb.x) / 2 - (pb.y - pa.y) / (Math.hypot(pb.x - pa.x, pb.y - pa.y) || 1) * bend;
      const my = (pa.y + pb.y) / 2 + (pb.x - pa.x) / (Math.hypot(pb.x - pa.x, pb.y - pa.y) || 1) * bend;
      ed.el.setAttribute('d', `M ${pa.x.toFixed(1)} ${pa.y.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${pb.x.toFixed(1)} ${pb.y.toFixed(1)}`);
      ed.el.setAttribute('stroke-dashoffset', String(Math.max(0, 1 - ed.prog)));

      const dark = document.documentElement.dataset.theme === 'dark';
      let base = ed.mesh ? 0.14 + ed.s * 0.28 : 0.3 + ed.s * 0.52;
      if (dark) base += ed.mesh ? 0.08 : 0.04;
      let f = 1;
      if (st.hood) {
        const hi = ed.a === st.hover || ed.b === st.hover;
        const mid = ed.a !== 'hub' && ed.b !== 'hub' && st.hood.l1.has(ed.a) && st.hood.l1.has(ed.b);
        f = hi ? 2.3 : mid ? 1.05 : 0.14;
      }
      if (st.team != null && st.teamOf) {
        const ta = ed.a === 'hub' ? null : st.teamOf.get(ed.a);
        const tb = st.teamOf.get(ed.b);
        const touch = (ta && ta.i === st.team) || (tb && tb.i === st.team);
        f *= touch ? 1 : 0.12;
      }
      if (ed.mesh) f *= 0.9;
      if (b.back) f *= 0.55;
      if (st.pathInfo) {
        const on = st.pathInfo.keys;
        const i = on.indexOf(ed.a);
        const j = on.indexOf(ed.b);
        const isPath = i >= 0 && j >= 0 && Math.abs(i - j) === 1;
        f = isPath ? 3.2 : 0.07;
        ed.el.classList.toggle('is-path', isPath);
      } else {
        ed.el.classList.remove('is-path');
        if (st.sliceOn) {
          const okA = ed.a === 'hub' || inSlice(ed.a);
          const okB = inSlice(ed.b);
          if (!okA || !okB) f *= 0.08;
          else if (!ed.mesh && (ed.why === '同标签' || ed.why === '互相引用' || ed.why === '同一地点')) f *= 0.42;
        }
      }
      ed.el.style.opacity = Math.min(0.96, base * f).toFixed(3);
      ed.el.style.strokeWidth = `${(ed.mesh ? 0.6 + ed.s * 1.2 : 1 + ed.s * 1.9).toFixed(2)}px`;
      ed.el.classList.toggle('is-mesh', ed.mesh);
    }

    // 自检：中心连线少了就补。换中心后不会再走 syncDom，万一哪条掉了就永久掉了。
    st.heal = (st.heal || 0) + 1;
    if (st.heal % 40 === 0) {
      let dirty = false;
      for (const [id, e] of st.edges) {
        if (!e.el.isConnected) { st.edges.delete(id); dirty = true; }
      }
      const need = st.items.filter((it) => it.direct).length;
      const have = [...st.edges.values()].filter((e) => !e.mesh && !e.dead).length;
      if (dirty || need !== have) { buildEdges(); paintRail(); }
    }

    st.raf = requestAnimationFrame(step);
  };

  const proj = (p, z) => {
    const k = st.dist / Math.max(1, st.dist - (z || 0));
    return { x: st.W / 2 + (p.x || 0) * k, y: st.H / 2 + (p.y || 0) * k };
  };

  /* ---------- 换中心 ---------- */
  const setCenter = (item, push = true) => {
    if (!item) return;
    const targetKey = keyOf(item);
    if (gx.center && gx.center.kind === item.kind && gx.center.id === item.id) return;
    if (push && gx.center) {
      gx.hist.push(gx.center);
      if (gx.hist.length > 20) gx.hist.shift();
    }
    const oldCenter = gx.center;
    // 球面：被点的那张先转到正前方（从哪一面转都是最短弧）
    if (gx.view === 'sphere' && !lite()) {
      const sv = st.slots3.get(targetKey);
      if (sv) aimAt(sv);
    }
    gx.center = { kind: item.kind, id: item.id };
    gxSave();
    const data = relationsOf(item.kind, item.id);
    if (!data) { toast('这条记录找不到了', 'err'); return; }
    st.data = data;
    st.sel = '';
    st.pathInfo = null;
    st.pathFrom = null;
    prevEmpty();

    if (gx.mode === 'mesh') {
      // 预计算：保骨架，只把旧中心塞进新中心腾出来的位子
      if (!st.pool || !st.pool.some((it) => keyOf(it) === targetKey)) {
        st.pool = null;
        st.slots = new Map();
        st.slots3 = new Map();
        st.slotSeq = 0;
      } else {
        const oldRec = oldCenter ? gxRecord(oldCenter.kind, oldCenter.id) : null;
        const oldItem = oldRec ? {
          kind: oldCenter.kind, id: oldCenter.id, title: gxTitle(oldCenter.kind, oldRec),
          day: gxDay(oldCenter.kind, oldRec), strength: 0, direct: false, reasons: [],
        } : null;
        st.pool = st.pool.filter((it) => keyOf(it) !== targetKey);
        if (oldItem && !st.pool.some((it) => keyOf(it) === keyOf(oldItem))) st.pool.push(oldItem);
        const freed = st.slots.get(targetKey);
        st.slots.delete(targetKey);
        st.slots3.delete(targetKey);
        if (oldItem) {
          st.slots.set(keyOf(oldItem), { ring: 1, ang: (freed ? freed.ang + Math.PI : Math.PI / 2) });
        }
      }
    }
    st.flyIn = targetKey;
    syncDom();
    if (modeHint) modeHint.textContent = gx.mode === 'mesh' ? '网已织好' : '每次重算';
  };

  const select = (key) => {
    st.sel = key;
    const n = st.nodes.get(key);
    const item = n?.item;
    if (!item || !prevEl) return;
    const deg = [...st.edges.values()].filter((e) => !e.dead && (e.a === key || e.b === key)).length;
    prevEl.hidden = false;
    prevEl.innerHTML = `
      <header><h4>${GX_K[item.kind]}</h4><span class="gx-mini">${esc(item.day || '')}</span></header>
      <p class="gx-prev-t">${esc(item.title)}</p>
      <p class="gx-prev-w">${(item.reasons || []).map((r) => esc(r)).join(' · ')}${item.note ? ` · ${esc(item.note)}` : ''}</p>
      <p class="gx-prev-d">这张纸旁边有 ${deg} 条线</p>
      <div class="gx-prev-act">
        <button class="btn ghost sm" data-gxopen="${item.kind}:${item.id}">打开</button>
        <button class="btn sm" data-gxhub="${item.kind}:${item.id}">设为中心</button>
      </div>
      <div class="gx-prev-act gx-prev-act2">
        <button class="btn ghost sm" data-gxnote>写成笔记</button>
        <button class="btn ghost sm" data-gxlink>从这里连线</button>
        <button class="btn ghost sm" data-gxpath>从这里找路</button>
      </div>`;
    prevEl.querySelector('[data-gxopen]').onclick = () => gxOpenRecord(ctx, item.kind, item.id);
    prevEl.querySelector('[data-gxhub]').onclick = () => setCenter(item);
    prevEl.querySelector('[data-gxnote]').onclick = () => makeNeighborhoodNote(item);
    prevEl.querySelector('[data-gxpath]').onclick = () => {
      st.pathFrom = st.sel;
      st.pathInfo = null;
      paintPath();
      canvas.classList.add('is-pathing');
      setHint('再点一张纸，看它俩是怎么连上的 · Esc 取消');
      toast('再点一张纸，找它们之间的路');
    };
    prevEl.querySelector('[data-gxlink]').onclick = () => {
      st.linkFrom = item;
      canvas.classList.add('is-linking');
      if (capHint) capHint.textContent = '再点一张纸，把它们连起来 · Esc 取消';
      toast('再点一张纸，把它们连起来');
    };
    paintDossier();
    focusCard('paper');
  };

  /* ---------- 事件 ---------- */
  const tapNode = (key) => {
    if (st.linkFrom && key !== keyOf(st.linkFrom)) { openLinkPop(key); return; }
    if (st.pathFrom && key !== st.pathFrom) { setPath(st.pathFrom, key); return; }
    if (st.pathFrom === key) { st.pathFrom = null; canvas.classList.remove('is-pathing'); setHint(); }
    select(key);
  };

  const openHub = () => {
    if (gx.center.kind === 'tag') { toast(`标签中心：点里面的纸继续走`); return; }
    gxOpenRecord(ctx, gx.center.kind, gx.center.id);
  };

  world.addEventListener('click', (e) => {
    if (st.suppress) { st.suppress = false; return; }
    const el = e.target.closest('.gx-node');
    if (el) { tapNode(el.dataset.k); return; }
    if (e.target.closest('#gxHub')) openHub();
  });

  world.addEventListener('contextmenu', (e) => {
    const el = e.target.closest('.gx-node');
    if (!el) return;
    e.preventDefault();
    e.stopPropagation();
    const n = st.nodes.get(el.dataset.k);
    if (n) setCenter(n.item);
  });

  world.addEventListener('dblclick', (e) => {
    const el = e.target.closest('.gx-node');
    if (!el) return;
    e.preventDefault();
    const n = st.nodes.get(el.dataset.k);
    if (n) setCenter(n.item);
  });

  world.addEventListener('pointerover', (e) => {
    const el = e.target.closest('.gx-node');
    const next = el ? el.dataset.k : (e.target.closest('#gxHub') ? 'hub' : '');
    if (next === st.hover) return;
    st.hover = next;
    refreshHood();
  });
  world.addEventListener('pointerout', (e) => {
    if (!e.relatedTarget || !world.contains(e.relatedTarget)) { st.hover = ''; refreshHood(); }
  });

  listEl?.addEventListener('click', (e) => {
    const row = e.target.closest('[data-k]');
    if (!row) return;
    select(row.dataset.k);
    st.hover = row.dataset.k;
    refreshHood();
  });
  listEl?.addEventListener('pointerleave', () => { st.hover = ''; refreshHood(); });
  listEl?.addEventListener('dblclick', (e) => {
    const row = e.target.closest('[data-k]');
    const n = row && st.nodes.get(row.dataset.k);
    if (n) setCenter(n.item);
  });

  const applySeg = (seg, attr, val) => {
    seg?.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset[attr] === val));
  };

  root.querySelectorAll('[data-gxk]').forEach((b) => {
    b.onclick = () => {
      const k = b.dataset.gxk;
      const set = new Set(gx.kinds);
      if (set.has(k)) {
        if (set.size <= 1) { toast('至少留一类'); return; }
        set.delete(k);
      } else set.add(k);
      gx.kinds = GX_ORDER.filter((x) => set.has(x));
      gxSave();
      if (gx.mode === 'mesh') { st.pool = null; st.slots = new Map(); st.slots3 = new Map(); st.slotSeq = 0; }
      syncDom();
    };
  });

  limEl?.addEventListener('input', () => {
    gx.limit = Number(limEl.value) || 12;
    if (limN) limN.textContent = String(gx.limit);
    gxSave();
    if (gx.mode === 'mesh') { st.pool = null; st.slots = new Map(); st.slots3 = new Map(); st.slotSeq = 0; }
    syncDom();
  });

  /* ---------- 手动连线 ---------- */
  const closeLinkPop = () => { document.querySelectorAll('.gx-linkpop').forEach((x) => x.remove()); };
  const openLinkPop = (key) => {
    const n = st.nodes.get(key);
    const from = st.linkFrom;
    if (!n || !from) return;
    st.linkFrom = null;
    canvas.classList.remove('is-linking');
    const item = n.item;
    const r = n.el.getBoundingClientRect();
    const pop = document.createElement('div');
    pop.className = 'gx-linkpop';
    pop.innerHTML = `
      <p class="glp-h">把「${esc(from.title)}」和「${esc(item.title)}」连起来</p>
      <input class="glp-i" placeholder="为什么？例如：同一个梦 / 同一趟旅行" maxlength="40">
      <div class="glp-act"><button type="button" class="gx-tiny" data-lcancel>取消</button><button type="button" class="btn sm" data-lok>连上</button></div>`;
    document.body.appendChild(pop);
    pop.style.left = `${Math.max(8, Math.min(window.innerWidth - 292, r.left + r.width / 2 - 140))}px`;
    pop.style.top = `${Math.max(8, Math.min(window.innerHeight - 160, r.bottom + 10))}px`;
    const input = pop.querySelector('.glp-i');
    const close = () => pop.remove();
    const ok = () => {
      const why = input.value.trim();
      gx.links = [...(Array.isArray(gx.links) ? gx.links : []), { a: gxKey(from.kind, from.id), b: gxKey(item.kind, item.id), why, at: Date.now() }];
      gxSave();
      close();
      st.data = relationsOf(gx.center.kind, gx.center.id) || st.data;
      syncDom();
      toast(why ? `已连上：${why}` : '已连上');
    };
    pop.querySelector('[data-lcancel]').onclick = close;
    pop.querySelector('[data-lok]').onclick = ok;
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); ok(); }
      if (e.key === 'Escape') { e.stopPropagation(); close(); }
    });
    setTimeout(() => {
      input.focus();
      document.addEventListener('pointerdown', function off(ev) {
        if (pop.contains(ev.target)) return;
        document.removeEventListener('pointerdown', off, true);
        close();
      }, true);
    }, 20);
  };

  /* ---------- 点一条线：为什么连 / 隐藏 / 剪断 ---------- */
  const edgePairOf = (ed) => ({
    a: ed.a === 'hub' ? gxKey(gx.center.kind, gx.center.id) : ed.a,
    b: ed.b,
  });
  const hitEdge = (px, py) => {
    let best = null;
    for (const ed of st.edges.values()) {
      if (ed.dead || !ed.el.isConnected) continue;
      const d = ed.el.getAttribute('d') || '';
      const nums = d.match(/-?\d+(?:\.\d+)?/g);
      if (!nums || nums.length < 6) continue;
      const [x0, y0, cx, cy, x1, y1] = nums.map(Number);
      for (let i = 0; i <= 12; i++) {
        const t = i / 12;
        const mt = 1 - t;
        const x = mt * mt * x0 + 2 * mt * t * cx + t * t * x1;
        const y = mt * mt * y0 + 2 * mt * t * cy + t * t * y1;
        const dist = Math.hypot(x - px, y - py);
        if (!best || dist < best.dist) best = { ed, dist };
      }
    }
    return best && best.dist <= 8 ? best.ed : null;
  };

  const openEdgeMenu = (ed, x, y) => {
    if (!ed) return;
    const p = edgePairOf(ed);
    const pair = gxPairId(p.a, p.b);
    const isManual = Array.isArray(gx.links) && gx.links.some((l) => gxPairId(l.a, l.b) === pair);
    const items = [
      { head: `为什么连：${ed.why || '——'}` },
      {
        label: '本次先隐藏', icon: 'mute',
        desc: '这条线先不画（刷新就回来）',
        onClick: () => {
          st.hidePairs.add(pair);
          syncDom();
          toast('先隐藏了，刷新会回来');
        },
      },
      {
        label: '以后都不连', icon: 'scissors',
        desc: '记在本机，以后重算也不再出现',
        onClick: () => {
          gx.mute = [...new Set([...(Array.isArray(gx.mute) ? gx.mute : []), pair])];
          gxSave();
          st.data = relationsOf(gx.center.kind, gx.center.id) || st.data;
          syncDom();
          toast('以后都不连了（设置里可以恢复）');
        },
      },
    ];
    if (isManual) {
      items.push('-', {
        label: '剪断这条手动连线', icon: 'trash',
        onClick: () => {
          gx.links = (gx.links || []).filter((l) => gxPairId(l.a, l.b) !== pair);
          gxSave();
          st.data = relationsOf(gx.center.kind, gx.center.id) || st.data;
          syncDom();
          toast('手动连线已剪断');
        },
      });
    }
    contextMenu({ x, y, items });
  };

  canvas.addEventListener('click', (e) => {
    if (st.suppress) return;
    if (e.target.closest('.gx-node,.gx-hub')) return;
    const r = canvas.getBoundingClientRect();
    const ed = hitEdge(e.clientX - r.left, e.clientY - r.top);
    if (!ed) return;
    e.stopPropagation();
    openEdgeMenu(ed, e.clientX, e.clientY);
  });

  /* ---------- 权重滑块：四项合计固定 100% ---------- */
  let wTimer = 0;
  const refreshByWeights = () => {
    clearTimeout(wTimer);
    wTimer = setTimeout(() => {
      st.data = relationsOf(gx.center.kind, gx.center.id) || st.data;
      if (gx.mode === 'mesh') st.pool = null;
      st.hidePairs.clear();
      st.team = null;
      syncDom();
    }, 90);
  };

  const paintWeights = () => {
    const pct = gxWeightPct();
    const bar = root.querySelector('#gxWBar');
    if (bar) {
      bar.innerHTML = GX_W_ORDER.map((k, i) => `<i style="width:${pct[i]}%;--s:${1 - i * 0.18}" title="${GX_W_LABEL[k]} ${pct[i]}%"></i>`).join('');
    }
    root.querySelectorAll('[data-w]').forEach((el) => {
      const i = GX_W_ORDER.indexOf(el.dataset.w);
      if (i < 0) return;
      if (Number(el.value) !== pct[i]) el.value = String(pct[i]);
      const out = root.querySelector(`[data-wv="${el.dataset.w}"]`);
      if (out) out.textContent = `${pct[i]}%`;
    });
  };

  root.querySelectorAll('[data-w]').forEach((el) => {
    el.addEventListener('input', () => {
      gxSetWeight(el.dataset.w, Number(el.value));
      paintWeights();
      gxSave();
      refreshByWeights();
    });
  });
  root.querySelector('#gxWReset')?.addEventListener('click', () => {
    gx.weights = { ...GX_W_DEF };
    gxSave();
    paintWeights();
    refreshByWeights();
    toast('四项各 25%');
  });
  paintWeights();

  /* ---------- 分团开关 ---------- */
  root.querySelector('#gxTeam')?.addEventListener('click', (e) => {
    gx.cluster = !gx.cluster;
    gxSave();
    const b = e.currentTarget;
    b.classList.toggle('on', gx.cluster);
    b.textContent = gx.cluster ? '开着' : '关着';
    if (!gx.cluster) st.team = null;
    buildTeams();
    paintTeams();
    toast(gx.cluster ? '按关系分团：同团一种颜色' : '不再分团');
  });

  /* ---------- 导出 ---------- */
  const kindColor = (kind) => {
    const probe = document.querySelector(`.gx-dot-${kind}`);
    return probe ? getComputedStyle(probe).backgroundColor : '#888';
  };
  const xml = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const buildSvgText = () => {
    const cr = canvas.getBoundingClientRect();
    const cs = getComputedStyle(root.querySelector('.gx-workspace'));
    const paper = getComputedStyle(canvas).backgroundColor;
    const ink = getComputedStyle(hub).color;
    const cardBg = getComputedStyle(hub).backgroundColor;
    const cardLine = getComputedStyle(hub).borderTopColor;
    const lineHub = cs.getPropertyValue('--gx-line-hub').trim() || '#a8422a';
    const lineMesh = cs.getPropertyValue('--gx-line-mesh').trim() || '#4a6a86';
    const font = getComputedStyle(root.querySelector('.gx-node b') || hub).fontFamily;
    const W = Math.round(st.W);
    const H = Math.round(st.H);
    const out = [`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`];
    out.push(`<rect width="${W}" height="${H}" fill="${paper}"/>`);
    for (const ed of st.edges.values()) {
      if (ed.dead) continue;
      const d = ed.el.getAttribute('d');
      if (!d) continue;
      const sw = parseFloat(ed.el.style.strokeWidth) || 1;
      const op = parseFloat(ed.el.style.opacity);
      out.push(`<path d="${d}" fill="none" stroke="${ed.mesh ? lineMesh : lineHub}" stroke-width="${sw.toFixed(2)}" opacity="${(Number.isFinite(op) ? op : 0.6).toFixed(2)}" stroke-linecap="round"/>`);
    }
    // 中心卡
    const hr = hub.getBoundingClientRect();
    if (hr.width > 4) {
      const hx = hr.left - cr.left;
      const hy = hr.top - cr.top;
      out.push(`<g><rect x="${hx.toFixed(1)}" y="${hy.toFixed(1)}" width="${hr.width.toFixed(1)}" height="${hr.height.toFixed(1)}" rx="4" fill="${cardBg}" stroke="${cardLine}"/>`);
      out.push(`<text x="${(hx + 14).toFixed(1)}" y="${(hy + 20).toFixed(1)}" font-size="8" fill="${ink}" opacity="0.55" font-family="${xml(font)}" letter-spacing="1">${xml(GX_K[gx.center.kind])}${st.data.center.day ? ` · ${xml(st.data.center.day)}` : ''}</text>`);
      out.push(`<text x="${(hx + 14).toFixed(1)}" y="${(hy + 44).toFixed(1)}" font-size="14.5" fill="${ink}" font-family="${xml(font)}">${xml(st.data.center.title.slice(0, 16))}</text></g>`);
    }
    for (const [k, n] of st.nodes) {
      if (!n.el.isConnected || n.dead) continue;
      const r = n.el.getBoundingClientRect();
      if (r.width < 4) continue;
      const op = Number.parseFloat(n.el.style.opacity);
      const x = r.left - cr.left;
      const y = r.top - cr.top;
      const title = String(n.item.title).slice(0, 15);
      out.push(`<g opacity="${(Number.isFinite(op) ? op : 1).toFixed(2)}">`);
      out.push(`<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${r.width.toFixed(1)}" height="${r.height.toFixed(1)}" rx="3" fill="${cardBg}" stroke="${cardLine}"/>`);
      out.push(`<circle cx="${(x + 11).toFixed(1)}" cy="${(y + r.height / 2).toFixed(1)}" r="2.3" fill="${kindColor(n.item.kind)}"/>`);
      out.push(`<text x="${(x + 20).toFixed(1)}" y="${(y + r.height / 2 + 3.6).toFixed(1)}" font-size="11" fill="${ink}" font-family="${xml(font)}">${xml(title)}</text></g>`);
    }
    out.push('</svg>');
    return out.join('');
  };

  const saveBlob = (blob, name) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  };

  const doExport = (fmt) => {
    const text = buildSvgText();
    const name = `relations-${todayISO()}`;
    if (fmt === 'svg') {
      saveBlob(new Blob([text], { type: 'image/svg+xml;charset=utf-8' }), `${name}.svg`);
      toast('已导出 SVG');
      return;
    }
    const W = Math.round(st.W);
    const H = Math.round(st.H);
    const url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml;charset=utf-8' }));
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = W * 2;
      c.height = H * 2;
      const g = c.getContext('2d');
      g.scale(2, 2);
      g.drawImage(img, 0, 0, W, H);
      URL.revokeObjectURL(url);
      c.toBlob((b) => { if (b) { saveBlob(b, `${name}.png`); toast('已导出 PNG'); } else toast('导出失败了', 'err'); }, 'image/png');
    };
    img.onerror = () => { URL.revokeObjectURL(url); toast('这张图导不出来，试试 SVG', 'err'); };
    img.src = url;
  };

  root.querySelector('#gxExport')?.addEventListener('click', (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    contextMenu({
      x: Math.max(8, r.left - 120), y: r.bottom + 4,
      items: [
        { head: '导出这张图' },
        { label: 'PNG 图片', icon: 'image', desc: '2 倍图，纸色底，适合贴进周报', onClick: () => doExport('png') },
        { label: 'SVG 矢量', icon: 'download', desc: '可以再放大改字，透明度也留着', onClick: () => doExport('svg') },
        { label: 'A3 海报', icon: 'print', desc: '带标题、图例和二维码，直接打印或存成 PDF', onClick: () => showPoster() },
      ],
    });
  });

  /* ---------- 生成周边笔记 ---------- */
  const makeNeighborhoodNote = (item) => {
    const data = relationsOf(item.kind, item.id);
    if (!data || !data.items.length) { toast('这张纸旁边还没有东西'); return; }
    const lines = [`> 由关系图生成 · ${todayISO()}`, '', `## 和「${data.center.title}」有关的 ${data.items.length} 条`, ''];
    for (const it of data.items) {
      lines.push(`- @[${it.title}](${it.kind}:${it.id}) — ${(it.reasons || []).join('、')}${it.note ? `（${it.note}）` : ''}`);
    }
    const rec = put('notes', makeRecord('notes', {
      title: `「${data.center.title.slice(0, 20)}」的周围`,
      body: lines.join('\n'),
      tags: ['关系图'],
      pinned: false,
    }));
    toast('已生成一篇，正在打开');
    ctx.go('#/notes');
    setTimeout(() => document.querySelector(`[data-note="${rec.id}"]`)?.click(), 140);
  };

  /* ---------- 双中心对比 ---------- */
  const openCompare = () => {
    const A = { kind: gx.center.kind, id: gx.center.id, title: st.data.center.title };
    let B = null;
    const host = document.createElement('div');
    host.className = 'gx-cmp';
    host.innerHTML = `
      <div class="cmp-bg" data-cclose></div>
      <section class="cmp-card" role="dialog" aria-label="两张纸的交集">
        <header class="cmp-head">
          <h3>两张纸的交集</h3>
          <span class="hint">左边是现在的中心，右边挑一张来比</span>
          <button type="button" class="btn quiet icon" data-cclose aria-label="关闭">${icon('x', 15)}</button>
        </header>
        <div class="cmp-pick">
          <span class="cmp-a">${esc(A.title)}</span>
          <span class="cmp-vs">跟</span>
          <div class="gx-search cmp-search">${icon('search', 13)}
            <input id="cmpQ" placeholder="搜一张纸…" autocomplete="off" spellcheck="false">
            <div class="gx-drop" id="cmpDrop" hidden></div>
          </div>
        </div>
        <div class="cmp-body" id="cmpBody"><p class="gx-none">还没选。搜一张纸，看看它们有多少共同邻居。</p></div>
      </section>`;
    document.body.appendChild(host);
    const body = host.querySelector('#cmpBody');
    const q = host.querySelector('#cmpQ');
    const drop = host.querySelector('#cmpDrop');
    const close = () => host.remove();
    host.querySelectorAll('[data-cclose]').forEach((b) => { b.onclick = close; });

    const rowHtml = (it, dim) => `<button type="button" class="cmp-row${dim ? ' is-dim' : ''}" data-ck="${it.kind}" data-ci="${it.id}">
        <i class="gx-dot gx-dot-${it.kind}"></i><span>${esc(it.title)}</span><em class="mono">${Math.round((it.strength || 0) * 100)}</em></button>`;

    const paint = () => {
      if (!B) return;
      const ra = relationsOf(A.kind, A.id);
      const rb = relationsOf(B.kind, B.id);
      if (!ra || !rb) return;
      const ma = new Map(ra.items.map((x) => [keyOf(x), x]));
      const mb = new Map(rb.items.map((x) => [keyOf(x), x]));
      const both = [...ma.keys()].filter((k) => mb.has(k));
      const onlyA = [...ma.keys()].filter((k) => !mb.has(k));
      const onlyB = [...mb.keys()].filter((k) => !ma.has(k));
      const union = new Set([...ma.keys(), ...mb.keys()]).size || 1;
      const pct = Math.round((both.length / union) * 100);
      body.innerHTML = `
        <div class="cmp-nums">
          <div><b>${both.length}</b><span>共同</span></div>
          <div><b>${onlyA.length}</b><span>只在左边</span></div>
          <div><b>${onlyB.length}</b><span>只在右边</span></div>
          <div><b>${pct}%</b><span>重合度</span></div>
        </div>
        <div class="cmp-cols">
          <div><b class="cmp-h">共同</b>${both.length ? both.slice(0, 12).map((k) => rowHtml(ma.get(k))).join('') : '<p class="gx-none">没有共同邻居。</p>'}</div>
          <div><b class="cmp-h">只在左边</b>${onlyA.length ? onlyA.slice(0, 8).map((k) => rowHtml(ma.get(k))).join('') : '<p class="gx-none">—</p>'}</div>
          <div><b class="cmp-h">只在右边</b>${onlyB.length ? onlyB.slice(0, 8).map((k) => rowHtml(mb.get(k))).join('') : '<p class="gx-none">—</p>'}</div>
        </div>`;
      body.querySelectorAll('[data-ck]').forEach((b) => {
        b.onclick = () => { close(); setCenter({ kind: b.dataset.ck, id: b.dataset.ci }); };
      });
    };

    q.addEventListener('input', () => {
      const res = search(q.value);
      if (!res.length) { drop.hidden = false; drop.innerHTML = '<p class="gx-none">没有找到</p>'; return; }
      drop.hidden = false;
      drop.innerHTML = res.map((r, i) => `<button type="button" class="gx-drop-row" data-i="${i}">
        <i class="gx-dot gx-dot-${r.kind}"></i><span>${esc(r.title)}</span><em>${r.sub}</em></button>`).join('');
      drop.querySelectorAll('[data-i]').forEach((b) => {
        b.onclick = () => {
          const r = res[Number(b.dataset.i)];
          drop.hidden = true;
          q.value = '';
          host.querySelector('.cmp-a').textContent = A.title;
          host.querySelector('.cmp-vs').textContent = '跟';
          B = { kind: r.kind, id: r.id, title: r.title };
          const tag = document.createElement('span');
          tag.className = 'cmp-b';
          tag.textContent = r.title;
          host.querySelector('.cmp-b')?.remove();
          // A 跟 B：B 要插在「跟」后面
          host.querySelector('.cmp-pick').insertBefore(tag, host.querySelector('.cmp-search'));
          paint();
        };
      });
    });
    q.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } });
    setTimeout(() => q.focus(), 40);
  };

  root.querySelector('#gxCompare')?.addEventListener('click', openCompare);

  root.querySelectorAll('#gxModeSeg [data-md]').forEach((b) => {
    b.onclick = () => {
      const m = b.dataset.md;
      if (m === gx.mode) return;
      gx.mode = m;
      gxSave();
      applySeg(root.querySelector('#gxModeSeg'), 'md', m);
      st.pool = null;
      st.slots = new Map();
      st.slots3 = new Map();
      st.slotSeq = 0;
      st.data = relationsOf(gx.center.kind, gx.center.id);
      if (modeHint) modeHint.textContent = m === 'mesh' ? '网已织好' : '每次重算';
      syncDom();
      toast(m === 'mesh' ? '预计算：换中心时骨架不动' : '实时：每次换中心重新算');
    };
  });

  root.querySelectorAll('#gxViewSeg [data-vw]').forEach((b) => {
    b.onclick = () => {
      const v = b.dataset.vw;
      if (v === gx.view) return;
      gx.view = v;
      gxSave();
      applySeg(root.querySelector('#gxViewSeg'), 'vw', v);
      st.mixTo = v === 'sphere' ? 1 : 0;
      canvas.classList.toggle('is-sphere', v === 'sphere');
      if (viewHint) viewHint.textContent = v === 'sphere' ? '球面' : '平面';
      if (capHint) capHint.textContent = v === 'sphere' ? '按住拖动 · 滚轮缩放 · 右键换中心' : '右键或双击任意卡片，把它换到中心';
      st.aim = null;
      st.velX = 0;
      st.velY = 0;
      st.zoomTo = 1;
      if (v === 'sphere') st.items.forEach((it) => slot3(keyOf(it)));
      st.gridDirty = true;
    };
  });

  meshBtn?.addEventListener('click', () => {
    gx.mesh = !gx.mesh;
    gxSave();
    meshBtn.classList.toggle('on', gx.mesh);
    syncDom();
  });

  resetBtn?.addEventListener('click', () => {
    if (gx.view !== 'sphere') { toast('平面模式下不需要复位'); return; }
    st.aim = { identity: true };
    st.velX = 0;
    st.velY = 0;
    st.zoomTo = 1;
    toast('视角复位');
  });

  randBtn?.addEventListener('click', () => {
    const pool = st.items.filter((it) => it.direct && it.kind && it.id);
    if (!pool.length) { toast('这里没有能走的下一步'); return; }
    const p = pool[Math.floor(Math.random() * pool.length)];
    setCenter(p);
  });

  backBtn?.addEventListener('click', () => {
    const prev = gx.hist.pop();
    if (!prev) { toast('没有上一个中心了'); return; }
    if (!applyCenter(prev)) return;
  });

  /* 搜索 */
  let hits = [];
  const search = (q) => {
    const s2 = String(q || '').trim().toLowerCase();
    if (!s2) return [];
    const out = [];
    const hit = (x) => String(x || '').toLowerCase().includes(s2);
    for (const n of visibleNotes()) if (hit(n.title) || hit(n.body)) out.push({ kind: 'note', id: n.id, title: gxTitle('note', n), sub: '笔记' });
    for (const t of list('todos')) if (hit(t.title) || hit(t.note)) out.push({ kind: 'todo', id: t.id, title: gxTitle('todo', t), sub: '待办' });
    for (const j of list('journal')) if (hit(j.body)) out.push({ kind: 'journal', id: j.id, title: gxTitle('journal', j), sub: '日记' });
    for (const e of list('ledger')) if (hit(e.note) || hit(e.category)) out.push({ kind: 'ledger', id: e.id, title: gxTitle('ledger', e), sub: '账目' });
    for (const x of list('shelf')) if (hit(x.title) || hit(x.note)) out.push({ kind: 'shelf', id: x.id, title: gxTitle('shelf', x), sub: '收藏' });
    return out.slice(0, 8);
  };

  const closeDrop = () => { if (dropEl) { dropEl.hidden = true; dropEl.innerHTML = ''; } };
  qEl?.addEventListener('input', () => {
    const res = search(qEl.value);
    if (!dropEl) return;
    if (!res.length) { dropEl.hidden = false; dropEl.innerHTML = '<p class="gx-drop-none">没有找到</p>'; return; }
    dropEl.hidden = false;
    dropEl.innerHTML = res.map((r, i) => `<button type="button" class="gx-drop-row" data-i="${i}">
      <i class="gx-dot gx-dot-${r.kind}"></i><span>${esc(r.title)}</span><em>${r.sub}</em></button>`).join('');
    hits = res;
    dropEl.querySelectorAll('[data-i]').forEach((b) => {
      b.onclick = () => {
        const r = hits[Number(b.dataset.i)];
        closeDrop();
        if (qEl) qEl.value = '';
        if (r) setCenter(r);
      };
    });
  });
  qEl?.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); closeDrop(); qEl.blur(); } });

  const goBack = () => {
    const prev = gx.hist[gx.hist.length - 1];
    if (!prev) return false;
    gx.hist.pop();
    return applyCenter(prev);
  };

  const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

  const moveFocus = (dir) => {
    const cur = st.key ? st.vis.get(st.key) : null;
    let best = null;
    for (const [k, v] of st.vis) {
      if (k === st.key || v.o < 0.15) continue;
      const dx = v.x - (cur ? cur.x : 0);
      const dy = v.y - (cur ? cur.y : 0);
      const dist = Math.hypot(dx, dy);
      if (cur) {
        if (dist < 10) continue;
        const cos = (dx * dir[0] + dy * dir[1]) / dist;
        if (cos < 0.35) continue;                    // 只认那个方向 ±70°
        const score = cos * 2 - dist / Math.max(st.W, st.H);
        if (!best || score > best.score) best = { k, score };
      } else {
        // 还没选：先挑离中心最近的一张（方向键从这里起步）
        const score = -(dist + Math.hypot(dx * dir[0], dy * dir[1]) * 2);
        if (!best || score > best.score) best = { k, score };
      }
    }
    if (best) st.key = best.k;
  };

  const onKey = (e) => {
    if (!canvas.isConnected) { document.removeEventListener('keydown', onKey, true); return; }
    const busy = document.querySelector('.sheet,.rg-modal,.ct,.findbar,.mde-staged,.gx-linkpop,.gx-cmp,.gx-poster');
    if (busy) return;
    const tg = e.target;
    if (tg && (tg.tagName === 'INPUT' || tg.tagName === 'TEXTAREA' || tg.isContentEditable)) return;
    if (st.roam) stopRoam();
    if (e.key === 'Escape') {
      if (dropEl && !dropEl.hidden) { closeDrop(); return; }
      if (st.pathFrom) { st.pathFrom = null; canvas.classList.remove('is-pathing'); setHint(); return; }
      if (st.linkFrom) {
        st.linkFrom = null;
        canvas.classList.remove('is-linking');
        if (capHint) capHint.textContent = gx.view === 'sphere' ? '按住拖动 · 滚轮缩放 · 右键换中心' : '右键或双击任意卡片，把它换到中心';
        return;
      }
      if (st.team != null) { st.team = null; paintTeams(); return; }
      if (st.key) { st.key = ''; return; }
      if (st.pathInfo) { st.pathInfo = null; paintPath(); return; }
      if (goBack()) e.preventDefault();
      return;
    }
    if (ARROWS[e.key]) {
      e.preventDefault();
      moveFocus(ARROWS[e.key]);
      return;
    }
    if (e.key === 'Enter' && st.key) {
      const n = st.nodes.get(st.key);
      if (n) { e.preventDefault(); setCenter(n.item); st.key = ''; }
      return;
    }
    if (e.key === 'Backspace') {
      e.preventDefault();
      goBack();
      return;
    }
  };
  document.addEventListener('keydown', onKey, true);

  /* ---------- 球面：拖拽 / 惯性 / 双指缩放 ---------- */
  canvas.addEventListener('pointerdown', (e) => {
    if (gx.view !== 'sphere' || st.mix < 0.35) return;
    if (e.button !== 0) return;      // 右键留给 contextmenu
    st.suppress = false;
    st.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (st.ptrs.size >= 2) {
      const [a, b] = [...st.ptrs.values()];
      st.pinch = { d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, z0: st.zoomTo };
      st.drag = null;
      st.velX = 0; st.velY = 0; st.aim = null;
      return;
    }
    // 从卡片上按下也算：先看看是「拖球」还是「点一下」
    st.drag = {
      id: e.pointerId, lx: e.clientX, ly: e.clientY, t: now(), moved: 0,
      node: e.target.closest('.gx-node'),
      hub: !!e.target.closest('#gxHub'),
    };
    st.velX = 0; st.velY = 0; st.aim = null;
    canvas.classList.add('is-dragging');
    try { canvas.setPointerCapture(e.pointerId); } catch { /* 某些浏览器不支持就算了 */ }
  });

  canvas.addEventListener('pointermove', (e) => {
    if (st.ptrs.has(e.pointerId)) st.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (gx.view === 'sphere') {
      if (st.pinch && st.ptrs.size >= 2) {
        const [a, b] = [...st.ptrs.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
        st.zoomTo = clamp(st.pinch.z0 * (d / st.pinch.d0), 0.66, 1.32);
        return;
      }
      if (st.drag && st.drag.id === e.pointerId) {
        const dx = e.clientX - st.drag.lx;
        const dy = e.clientY - st.drag.ly;
        if (!dx && !dy) return;
        st.drag.lx = e.clientX;
        st.drag.ly = e.clientY;
        st.drag.moved += Math.hypot(dx, dy);
        const t2 = now();
        const dt = clamp(t2 - st.drag.t, 8, 70);
        st.drag.t = t2;
        const R = Math.max(70, st.R);
        // 1:1 贴手：赤道上拖过 R 像素，正好转 90°
        const ax = dx / R;
        const ay = -dy / R;
        spin(0, 1, 0, ax);
        spin(1, 0, 0, ay);
        const kk = 16.7 / dt;
        st.velX = clamp(ax * kk, -0.07, 0.07);
        st.velY = clamp(ay * kk, -0.07, 0.07);
        return;
      }
    }
    const r = canvas.getBoundingClientRect();
    st.tilt.tx = -((e.clientY - r.top) / Math.max(1, r.height) - 0.5) * 2.4;
    st.tilt.ty = ((e.clientX - r.left) / Math.max(1, r.width) - 0.5) * 3;
  });

  // 拖拽用了 pointer capture，click 会落到 canvas 上；这一下要吞掉，但只吞一次
  const swallowClick = () => {
    st.suppress = true;
    setTimeout(() => { st.suppress = false; }, 0);
  };

  const endPtr = (e) => {
    st.ptrs.delete(e.pointerId);
    if (st.ptrs.size < 2) st.pinch = null;
    if (!st.drag || st.drag.id !== e.pointerId) return;
    const stale = now() - st.drag.t > 110;
    const moved = st.drag.moved;
    const hitNode = st.drag.node;
    const hitHub = st.drag.hub;
    st.drag = null;
    canvas.classList.remove('is-dragging');
    orthonormalize(st.rot);
    if (stale || moved < 4) { st.velX = 0; st.velY = 0; }
    if (moved > 6) { swallowClick(); return; }
    if (e.type === 'pointercancel') { st.velX = 0; st.velY = 0; return; }
    // 拖拽用了 pointer capture，click 会被送到 canvas 上，所以「点一下」在这里自己判
    if (hitNode) { swallowClick(); tapNode(hitNode.dataset.k); }
    else if (hitHub) { swallowClick(); openHub(); }
  };
  canvas.addEventListener('pointerup', endPtr);
  canvas.addEventListener('pointercancel', endPtr);
  canvas.addEventListener('lostpointercapture', (e) => {
    if (st.drag && st.drag.id === e.pointerId) endPtr(e);
  });
  canvas.addEventListener('pointerleave', () => { st.tilt.tx = 0; st.tilt.ty = 0; });

  canvas.addEventListener('wheel', (e) => {
    if (gx.view !== 'sphere' || st.mix < 0.5) return;
    e.preventDefault();
    st.zoomTo = clamp(st.zoomTo * Math.exp(-e.deltaY * 0.0011), 0.66, 1.32);
  }, { passive: false });

  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => { if (canvas.isConnected) { measure(); syncDom(); } }).observe(canvas);
  }

  measure();
  syncDom();
  prevEmpty();
  paintPath();
  st.raf = requestAnimationFrame(step);
}
