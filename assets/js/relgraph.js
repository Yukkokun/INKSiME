// relgraph.js — 关系图：一张纸的周围，可以一直往里走。
//
// 两种算法：实时（每换一次中心重算前 N 条）与预计算（先织一张网，换中心时保留骨架）。
// 两种形态：平面（两圈排布 + 轻微视差）与球面（可拖拽旋转、滚轮缩放、带惯性）。
// 网状连线：不相邻的两张纸之间，只要它们自己也有关系，就拉一条更淡的线。
// 右键 / 双击任一张相连的卡片，把它换到中心；球面模式下会先把它转到正前方。

import { list, find, visibleNotes } from './store.js';
import { icon } from './icons.js';
import { esc, isoOf } from './utils.js';
import { toast } from './ui.js';

const GX_K = { note: '笔记', todo: '待办', journal: '日记', ledger: '账目', shelf: '收藏' };
const GX_ORDER = ['note', 'todo', 'journal', 'ledger', 'shelf'];
const GX_ROUTE = { note: '#/notes', todo: '#/todos', journal: '#/journal', ledger: '#/ledger', shelf: '#/shelf' };
const GX_COLL = { note: 'notes', todo: 'todos', journal: 'journal', ledger: 'ledger', shelf: 'shelf' };
const GX_LS = 'inksime.graph.v1';
const GX_PERSP = 1100;

const GX_WHY_ORDER = ['互相引用', '同标签', '同一地点', '同一天'];

const gxDay = (kind, r) => {
  if (!r) return '';
  if (kind === 'journal' || kind === 'ledger') return r.date || '';
  if (kind === 'todo') return r.status === 'done' && r.doneAt ? isoOf(new Date(r.doneAt)) : (r.due || '');
  if (kind === 'note') return r.at ? String(r.at).slice(0, 10) : isoOf(new Date(r.createdAt || r.updatedAt || 0));
  return isoOf(new Date(r.createdAt || r.updatedAt || 0));
};
const gxTags = (r) => (Array.isArray(r && r.tags) ? r.tags : []).map((t) => String(t).toLowerCase());
const gxText = (r) => String((r && (r.body || r.note || r.title)) || '').trim();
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
  const da = gxDay(ka, a);
  const db = gxDay(kb, b);
  if (da && da === db) add(0.42, '同一天');
  return best.s ? best : null;
}

/** 以某条记录为中心，算出全部相关项（带强度与理由），已按强弱排序。 */
export function relationsOf(kind, id) {
  const center = find(GX_COLL[kind] || kind, id);
  if (!center) return null;
  const cday = gxDay(kind, center);
  const ctags = new Set(gxTags(center));
  const ctitle = String(center.title || '').trim();
  const ctext = gxText(center);
  const cplace = String(center.place || '').trim();
  const cpeople = String(center.people || '').trim();

  const map = new Map();
  const add = (k, r, why, strength, note = '') => {
    if (!r || !r.id) return;
    if (k === kind && r.id === id) return;
    const key = `${k}:${r.id}`;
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
    if (refOut || refIn) { add('note', n, '互相引用', 1); continue; }
    const shared = gxTags(n).filter((t) => ctags.has(t));
    if (shared.length) { add('note', n, '同标签', Math.min(0.9, 0.78 + (shared.length - 1) * 0.05), `#${shared[0]}`); continue; }
    if (cday && gxDay('note', n) === cday) add('note', n, '同一天', 0.4);
  }

  for (const t of list('todos')) {
    if (kind === 'todo' && t.id === id) continue;
    if (cplace && String(t.place || '').trim() === cplace) { add('todo', t, '同一地点', 0.72, cplace); continue; }
    if (cpeople && String(t.people || '').trim() === cpeople) { add('todo', t, '同一地点', 0.7, `与 ${cpeople}`); continue; }
    if (cday && gxDay('todo', t) === cday) add('todo', t, '同一天', 0.4);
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
    if (shared.length) { add('shelf', s, '同标签', Math.min(0.88, 0.76 + (shared.length - 1) * 0.05), `#${shared[0]}`); continue; }
    if (cday && gxDay('shelf', s) === cday) add('shelf', s, '同一天', 0.4);
  }

  const items = [...map.values()].sort((a, b) => b.strength - a.strength
    || (a.day < b.day ? 1 : a.day > b.day ? -1 : 0)
    || a.title.localeCompare(b.title));

  return { center: { kind, id, title: gxTitle(kind, center), day: cday, rec: center }, items };
}

/* ---------- 页面状态 ---------- */
function gxLoad() {
  const def = { center: null, limit: 12, kinds: GX_ORDER.slice(), mesh: true, mode: 'live', view: 'plane' };
  try {
    const raw = JSON.parse(localStorage.getItem(GX_LS) || 'null');
    if (!raw || typeof raw !== 'object') return def;
    return {
      center: raw.center && raw.center.kind && raw.center.id ? raw.center : null,
      limit: Math.max(4, Math.min(26, Number(raw.limit) || 12)),
      kinds: Array.isArray(raw.kinds) && raw.kinds.length ? raw.kinds.filter((k) => GX_K[k]) : GX_ORDER.slice(),
      mesh: raw.mesh !== false,
      mode: raw.mode === 'mesh' ? 'mesh' : 'live',
      view: raw.view === 'sphere' ? 'sphere' : 'plane',
    };
  } catch { return def; }
}

const gx = { ...gxLoad(), hist: [] };

function gxSave() {
  try {
    localStorage.setItem(GX_LS, JSON.stringify({
      center: gx.center, limit: gx.limit, kinds: gx.kinds, mesh: gx.mesh, mode: gx.mode, view: gx.view,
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
  if (!gx.center || !gxRecord(gx.center.kind, gx.center.id)) gx.center = gxDefaultCenter();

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
        <div class="gx-search">
          ${icon('search', 14)}
          <input id="gxQ" placeholder="换一个中心：搜标题或正文…" autocomplete="off" spellcheck="false">
          <div class="gx-drop" id="gxDrop" hidden></div>
        </div>
      </div>
    </div>

    ${data ? `
    <div class="gx-layout">
      <section class="gx-canvas${gx.view === 'sphere' ? ' is-sphere' : ''}" id="gxCanvas" aria-label="关系图">
        <div class="gx-stage" id="gxStage">
          <svg class="gx-lines" id="gxLines" aria-hidden="true"></svg>
          <div class="gx-world" id="gxWorld">
            <div class="gx-globe" id="gxGlobe" aria-hidden="true"></div>
            <article class="gx-hub" id="gxHub" title="打开这条记录">
              <span class="gx-hub-k">${GX_K[gx.center.kind]}${data.center.day ? ` · ${esc(data.center.day)}` : ''}</span>
              <b class="gx-hub-t">${esc(data.center.title)}</b>
              <span class="gx-hub-n" id="gxHubN">${shown.length} 条相连</span>
            </article>
          </div>
        </div>
        <div class="gx-cap"><span id="gxCount">显示 ${shown.length} / 直接相连 ${usable.length}</span>
          <span class="gx-cap-r" id="gxCapHint">${gx.view === 'sphere' ? '拖拽旋转 · 滚轮缩放 · 右键换中心' : '右键或双击任意卡片，把它换到中心'}</span></div>
        ${usable.length ? '' : '<div class="gx-nil">这条记录旁边暂时没有能连起来的东西。<br><span>写下同一天的事、给笔记加个标签，或用 [[标题]] 互相引用。</span></div>'}
      </section>

      <aside class="gx-rail">
        <section class="gx-block">
          <header><h4>计算模式</h4><span class="gx-mini" id="gxModeHint">${gx.mode === 'mesh' ? '网已织好' : '每次重算'}</span></header>
          <div class="seg gx-seg" id="gxModeSeg">
            <button type="button" data-md="live" class="${gx.mode === 'live' ? 'on' : ''}">实时</button>
            <button type="button" data-md="mesh" class="${gx.mode === 'mesh' ? 'on' : ''}">预计算</button>
          </div>
          <header style="margin-top:12px"><h4>形态</h4><span class="gx-mini" id="gxViewHint">${gx.view === 'sphere' ? '球面' : '平面'}</span></header>
          <div class="seg gx-seg" id="gxViewSeg">
            <button type="button" data-vw="plane" class="${gx.view === 'plane' ? 'on' : ''}">平面</button>
            <button type="button" data-vw="sphere" class="${gx.view === 'sphere' ? 'on' : ''}">球面</button>
          </div>
          <div class="gx-switches">
            <button type="button" class="gx-chip${gx.mesh ? ' on' : ''}" id="gxMesh" data-gxmesh>
              网状连线<em class="mono" id="gxMeshN">0</em>
            </button>
            <button type="button" class="gx-chip" id="gxReset">复位视角</button>
          </div>
        </section>

        <section class="gx-block">
          <header><h4>连接上限</h4><b id="gxLimN" class="mono">${gx.limit}</b></header>
          <input type="range" id="gxLimit" min="4" max="26" step="1" value="${gx.limit}" aria-label="连接上限">
          <div class="gx-scale"><span>4</span><span>按关系强弱，只留前 N 条</span><span>26</span></div>
        </section>

        <section class="gx-block">
          <header><h4>只看这些</h4><span class="gx-mini">${usable.length} 条</span></header>
          <div class="gx-chips">
            ${GX_ORDER.map((k) => `<button type="button" class="gx-chip${kindsOn.has(k) ? ' on' : ''}" data-gxk="${k}">
              <i class="gx-dot gx-dot-${k}"></i>${GX_K[k]}<em class="mono">${data.items.filter((i) => i.kind === k).length}</em></button>`).join('')}
          </div>
        </section>

        <section class="gx-block">
          <header><h4>关系强弱</h4><span class="gx-mini">墨越浓越近</span></header>
          <div class="gx-legend">
            ${GX_WHY_ORDER.map((why, i) => `<span class="gx-lg"><i style="--w:${1 - i * 0.22}"></i>${why}</span>`).join('')}
          </div>
        </section>

        <section class="gx-block gx-list-block">
          <header><h4>相连的记录</h4><span class="gx-mini">${shown.length} / ${usable.length}</span></header>
          <div class="gx-list" id="gxList"></div>
        </section>

        <section class="gx-block gx-prev" id="gxPrev" hidden></section>
      </aside>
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

  const st = {
    W: 0, H: 0,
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
    yaw: 0, pitch: 0, vyaw: 0, vpitch: 0,
    zoom: 1, zoomTo: 1,
    mix: gx.view === 'sphere' ? 1 : 0,
    mixTo: gx.view === 'sphere' ? 1 : 0,
    aim: null,
    drag: null,
    flyIn: '',
    raf: 0,
  };

  const ease = (p) => 1 - Math.pow(1 - Math.max(0, Math.min(1, p)), 3);
  const now = () => performance.now();
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const keyOf = (it) => `${it.kind}:${it.id}`;

  const measure = () => {
    st.W = stage.clientWidth;
    st.H = stage.clientHeight;
    svg.setAttribute('viewBox', `0 0 ${st.W} ${st.H}`);
    svg.style.width = `${st.W}px`;
    svg.style.height = `${st.H}px`;
  };

  const baseR = () => {
    const m = Math.min(st.W, st.H);
    // 窄屏按宽度算，留出卡片的半个宽度，别让球滚出画布
    return st.W < 560 ? Math.max(96, Math.min(st.W * 0.5 - 54, st.H * 0.4)) : m * 0.42;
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
    const i = st.slotSeq++;
    const n = Math.max(8, st.items.length);
    const y = 1 - ((i % n) + 0.5) / n * 2;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const phi = i * 2.399963229728653;
    v = { x: r * Math.cos(phi), y, z: r * Math.sin(phi) };
    st.slots3.set(key, v);
    return v;
  };

  const rotate3 = (v) => {
    const cy = Math.cos(st.yaw);
    const sy = Math.sin(st.yaw);
    const x1 = v.x * cy + v.z * sy;
    const z1 = -v.x * sy + v.z * cy;
    const cp = Math.cos(st.pitch);
    const sp = Math.sin(st.pitch);
    return {
      x: x1,
      y: v.y * cp - z1 * sp,
      z: v.y * sp + z1 * cp,
    };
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
    n.fx = n.px; n.fy = n.py; n.fz = n.pz; n.fs = n.ps; n.fo = n.po;
    n.tx = t.x; n.ty = t.y; n.tz = t.z; n.ts = t.s; n.to = t.o;
    n.t0 = now() + delay;
    n.dur = dur;
    n.dead = !!t.dead;
  };

  /* ---------- 连线 ---------- */
  const ensureEdge = (id, a, b, s, mesh) => {
    let e = st.edges.get(id);
    if (e) { e.s = s; e.mesh = mesh; return e; }
    const el = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    el.setAttribute('pathLength', '1');
    el.setAttribute('stroke-dasharray', '1');
    el.setAttribute('stroke-dashoffset', '1');
    el.dataset.e = id;
    e = { el, a, b, s, mesh, prog: 0, from: 0, t0: now() + 40, dur: 420, dead: false, dim: 1 };
    svg.appendChild(el);
    st.edges.set(id, e);
    return e;
  };

  /* ---------- 数据与布局 ---------- */
  const currentItems = () => {
    const kinds = new Set(gx.kinds);
    let base;
    if (gx.mode === 'mesh' && st.pool) base = st.pool;
    else base = st.data.items;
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
    const direct = new Set(items.filter((i) => i.direct).map(keyOf));
    for (const it of items) {
      if (!it.direct) continue;
      want.set(`hub|${keyOf(it)}`, { a: 'hub', b: keyOf(it), s: it.strength, mesh: false });
    }
    if (gx.mesh && items.length > 1) {
      const pairs = [];
      for (let i = 0; i < items.length; i++) {
        for (let j = i + 1; j < items.length; j++) {
          const ka = keyOf(items[i]);
          const kb = keyOf(items[j]);
          const ra = gxRecord(items[i].kind, items[i].id);
          const rb = gxRecord(items[j].kind, items[j].id);
          const p = gxPair(items[i].kind, ra, items[j].kind, rb);
          if (p && p.s >= 0.4) pairs.push({ a: ka, b: kb, s: p.s, mesh: true });
        }
      }
      pairs.sort((x, y) => y.s - x.s);
      pairs.slice(0, 34).forEach((p, i) => {
        const id = p.a < p.b ? `${p.a}|${p.b}` : `${p.b}|${p.a}`;
        if (!want.has(id)) want.set(`m${i}|${id}`, p);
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
      const e = ensureEdge(id, w.a, w.b, w.s, w.mesh);
      if (!existed) { e.from = 0; e.prog = 0; e.t0 = now() + 50 + idx * 16; e.dur = 420; e.dead = false; }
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
    if (!st.slots.size) assignPlaneSlots(items);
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
      animateTo(n, { x: p.x, y: p.y, z, s, o: 1 }, existed ? 0 : 40 + i * 22, existed ? 520 : 560);
      a11y(n, it);
    });
    buildEdges();
    paintRail();
    syncHub();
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

  /* ---------- 每帧 ---------- */
  const step = () => {
    if (!canvas.isConnected) { st.raf = 0; return; }
    const t = now();

    // 相机
    if (st.drag) { /* 拖拽中由事件写 yaw */ } else if (st.mix > 0.2) {
      st.yaw += st.vyaw;
      st.pitch += st.vpitch;
      st.vyaw *= 0.94;
      st.vpitch *= 0.94;
      if (Math.abs(st.vyaw) < 0.0002) st.vyaw = 0;
      if (Math.abs(st.vpitch) < 0.0002) st.vpitch = 0;
      st.pitch = clamp(st.pitch, -1.15, 1.15);
    }
    if (st.aim) {
      let dy = st.aim.yaw - st.yaw;
      while (dy > Math.PI) dy -= Math.PI * 2;
      while (dy < -Math.PI) dy += Math.PI * 2;
      st.yaw += dy * 0.14;
      st.pitch += (clamp(st.aim.pitch, -1.15, 1.15) - st.pitch) * 0.14;
      if (Math.abs(dy) < 0.004 && Math.abs(st.aim.pitch - st.pitch) < 0.004) st.aim = null;
    }
    st.zoom += (st.zoomTo - st.zoom) * 0.14;

    // 场景混合
    st.mix += (st.mixTo - st.mix) * 0.12;
    if (Math.abs(st.mix - st.mixTo) < 0.004) st.mix = st.mixTo;
    const m = st.mix;

    // 平面视差（球面模式下收起）
    if (m < 0.5) {
      st.tilt.x += (st.tilt.tx - st.tilt.x) * 0.12;
      st.tilt.y += (st.tilt.ty - st.tilt.y) * 0.12;
    } else {
      st.tilt.x += (0 - st.tilt.x) * 0.12;
      st.tilt.y += (0 - st.tilt.y) * 0.12;
    }
    stage.style.transform = `rotateX(${st.tilt.x.toFixed(2)}deg) rotateY(${st.tilt.y.toFixed(2)}deg)`;
    const hz = 120 + m * 40;
    hub.style.transform = `translate3d(0, 0, ${hz}px) translate(-50%, -50%)`;
    hub.style.opacity = '1';
    if (globe) {
      const R = Math.min(baseR() * st.zoom, Math.min(st.W, st.H) * 0.46);
      globe.style.width = `${R * 2}px`;
      globe.style.height = `${R * 2}px`;
      globe.style.opacity = m ? String(0.5 * m) : '0';
      globe.style.transform = 'translate(-50%, -50%)';
    }

    st.vis.clear();
    for (const [k, n] of st.nodes) {
      if (t < n.t0) {
        // 等待入场：先站在中心，别闪到左上角
        n.el.style.transform = `translate3d(${n.px.toFixed(1)}px, ${n.py.toFixed(1)}px, ${n.pz.toFixed(1)}px) translate(-50%,-50%) scale(${n.ps.toFixed(3)})`;
        n.el.style.opacity = '0';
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
      const R = Math.min(baseR() * st.zoom, Math.min(st.W, st.H) * 0.46);
      const grow = 0.24 + 0.76 * n.po;
      const sx = v.x * R * grow;
      const sy = v.y * R * grow;
      const sz = v.z * R * 0.58 * grow;
      const back = v.z >= 0 ? 1 : 0.62;
      const so = n.po * back;

      const dimTo = st.hover && st.hover !== k ? 0.42 : (n.item.direct ? 1 : 0.72);
      n.dim += (dimTo - n.dim) * 0.18;

      const x = n.px + (sx - n.px) * m;
      const y = n.py + (sy - n.py) * m;
      const z = n.pz + (sz - n.pz) * m;
      const s = n.ps + (1 - n.ps) * m;
      const o = (n.po + (so - n.po) * m) * n.dim;

      n.el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, ${z.toFixed(1)}px) translate(-50%,-50%) scale(${s.toFixed(3)})`;
      n.el.style.opacity = o.toFixed(3);
      n.el.classList.toggle('is-sel', st.sel === k);
      n.el.classList.toggle('is-back', m > 0.5 && v.z < 0);
      st.vis.set(k, { x, y, z, o, back: v.z < 0 });

      if ((p >= 1 || t > n.t0 + n.dur + 140) && n.dead) {
        n.el.remove();
        st.nodes.delete(k);
      }
    }

    for (const [id, ed] of st.edges) {
      const a = ed.a === 'hub' ? { x: 0, y: 0, z: 0 } : st.vis.get(ed.a);
      const b = st.vis.get(ed.b);
      if (!a || !b) {
        if (!b) { ed.el.remove(); st.edges.delete(id); }
        continue;
      }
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
      let base = ed.mesh ? 0.06 + ed.s * 0.2 : 0.2 + ed.s * 0.6;
      if (dark) base += ed.mesh ? 0.07 : 0.05;
      let f = 1;
      if (st.hover) f = (ed.a === st.hover || ed.b === st.hover) ? 2.4 : 0.2;
      if (ed.mesh) f *= 0.9;
      if (b.back) f *= 0.55;
      ed.el.style.opacity = Math.min(0.96, base * f).toFixed(3);
      ed.el.style.strokeWidth = `${(ed.mesh ? 0.55 + ed.s * 1.1 : 0.9 + ed.s * 1.8).toFixed(2)}px`;
      ed.el.classList.toggle('is-mesh', ed.mesh);
    }

    st.raf = requestAnimationFrame(step);
  };

  const proj = (p, z) => {
    const k = GX_PERSP / Math.max(1, GX_PERSP - (z || 0));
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
    // 球面：先把被点的那张转到正前方
    if (gx.view === 'sphere') {
      const v = st.slots3.get(targetKey);
      if (v) {
        const h = Math.hypot(v.x, v.z);
        st.aim = { yaw: Math.atan2(-v.x, v.z), pitch: Math.atan2(v.y, h || 1) };
      }
    }
    gx.center = { kind: item.kind, id: item.id };
    gxSave();
    const data = relationsOf(item.kind, item.id);
    if (!data) { toast('这条记录找不到了', 'err'); return; }
    st.data = data;
    st.sel = '';
    if (prevEl) prevEl.hidden = true;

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
      </div>`;
    prevEl.querySelector('[data-gxopen]').onclick = () => gxOpenRecord(ctx, item.kind, item.id);
    prevEl.querySelector('[data-gxhub]').onclick = () => setCenter(item);
  };

  /* ---------- 事件 ---------- */
  world.addEventListener('click', (e) => {
    const el = e.target.closest('.gx-node');
    if (el) { select(el.dataset.k); return; }
    if (e.target.closest('#gxHub')) gxOpenRecord(ctx, gx.center.kind, gx.center.id);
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
    st.hover = el ? el.dataset.k : (e.target.closest('#gxHub') ? 'hub' : '');
  });
  world.addEventListener('pointerout', (e) => {
    if (!e.relatedTarget || !world.contains(e.relatedTarget)) st.hover = '';
  });

  listEl?.addEventListener('click', (e) => {
    const row = e.target.closest('[data-k]');
    if (!row) return;
    select(row.dataset.k);
    st.hover = row.dataset.k;
  });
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
      if (capHint) capHint.textContent = v === 'sphere' ? '拖拽旋转 · 滚轮缩放 · 右键换中心' : '右键或双击任意卡片，把它换到中心';
      if (v === 'sphere') {
        st.items.forEach((it) => slot3(keyOf(it)));
        st.yaw = 0; st.pitch = 0; st.vyaw = 0; st.vpitch = 0; st.zoomTo = 1; st.zoom = 1;
        st.aim = null;
      } else {
        st.aim = null;
      }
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
    st.aim = { yaw: 0, pitch: 0 };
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
    const data = relationsOf(prev.kind, prev.id);
    if (!data) return;
    gx.center = prev;
    gxSave();
    st.data = data;
    st.sel = '';
    if (prevEl) prevEl.hidden = true;
    st.pool = null;
    st.slots = new Map();
    st.slots3 = new Map();
    st.slotSeq = 0;
    syncDom();
  });

  /* 搜索 */
  let hits = [];
  const search = (q) => {
    const s = String(q || '').trim().toLowerCase();
    if (!s) return [];
    const out = [];
    const hit = (x) => String(x || '').toLowerCase().includes(s);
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

  const onKey = (e) => {
    if (!canvas.isConnected) { document.removeEventListener('keydown', onKey, true); return; }
    if (e.key !== 'Escape') return;
    if (document.querySelector('.sheet,.rg-modal,.ct,.findbar,.mde-staged')) return;
    if (dropEl && !dropEl.hidden) { closeDrop(); return; }
    const prev = gx.hist.pop();
    if (!prev) return;
    e.preventDefault();
    const data = relationsOf(prev.kind, prev.id);
    if (!data) return;
    gx.center = prev;
    gxSave();
    st.data = data;
    st.sel = '';
    if (prevEl) prevEl.hidden = true;
    st.pool = null;
    st.slots = new Map();
    st.slots3 = new Map();
    st.slotSeq = 0;
    syncDom();
  };
  document.addEventListener('keydown', onKey, true);

  /* 平面的轻微视差 / 球面的拖拽与缩放 */
  let dragStart = null;
  canvas.addEventListener('pointerdown', (e) => {
    if (gx.view !== 'sphere' || e.button !== 0) return;
    if (e.target.closest('.gx-node,.gx-hub,button,input')) return;
    dragStart = { x: e.clientX, y: e.clientY, yaw: st.yaw, pitch: st.pitch, last: now() };
    st.vyaw = 0; st.vpitch = 0;
    st.aim = null;
    canvas.classList.add('is-dragging');
    canvas.setPointerCapture?.(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (gx.view === 'sphere' && dragStart) {
      const dx = e.clientX - dragStart.x;
      const dy = e.clientY - dragStart.y;
      st.yaw = dragStart.yaw + dx * 0.006;
      st.pitch = clamp(dragStart.pitch + dy * 0.006, -1.15, 1.15);
      st.vyaw = dx * 0.0012;
      st.vpitch = dy * 0.0012;
      return;
    }
    const r = canvas.getBoundingClientRect();
    st.tilt.tx = -((e.clientY - r.top) / Math.max(1, r.height) - 0.5) * 2.4;
    st.tilt.ty = ((e.clientX - r.left) / Math.max(1, r.width) - 0.5) * 3;
  });
  const endDrag = () => {
    if (dragStart) {
      dragStart = null;
      canvas.classList.remove('is-dragging');
    }
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('pointerleave', () => { endDrag(); st.tilt.tx = 0; st.tilt.ty = 0; });
  canvas.addEventListener('wheel', (e) => {
    if (gx.view !== 'sphere' || st.mix < 0.5) return;
    e.preventDefault();
    st.zoomTo = clamp(st.zoomTo - e.deltaY * 0.0012, 0.74, 1.25);
  }, { passive: false });

  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => { if (canvas.isConnected) { measure(); syncDom(); } }).observe(canvas);
  }

  measure();
  syncDom();
  st.raf = requestAnimationFrame(step);
}
