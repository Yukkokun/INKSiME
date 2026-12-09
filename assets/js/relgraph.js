// relgraph.js — 关系图：一张纸的周围。
//
// 只看"这一条记录的关系"：互相引用、同标签、同一地点、同一天。
// 每条连线都能用一句话说清为什么在，按亲疏排，超出上限的收起来。
// 右键（或双击）任意相连的卡片，就把它换到中心——整张图会像卡片在桌面上换位那样重排。

import { list, find, visibleNotes } from './store.js';
import { icon } from './icons.js';
import { esc, isoOf } from './utils.js';
import { toast } from './ui.js';

const GX_K = { note: '笔记', todo: '待办', journal: '日记', ledger: '账目', shelf: '收藏' };
const GX_ORDER = ['note', 'todo', 'journal', 'ledger', 'shelf'];
const GX_ROUTE = { note: '#/notes', todo: '#/todos', journal: '#/journal', ledger: '#/ledger', shelf: '#/shelf' };
const GX_COLL = { note: 'notes', todo: 'todos', journal: 'journal', ledger: 'ledger', shelf: 'shelf' };
const GX_LS = 'inksime.graph.v1';

/* ---------- 数据：关系的强弱怎么算 ---------- */
// 1.0 互相引用 / 0.78+ 同标签 / 0.72 同一地点 / 0.42 同一天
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
  const def = { center: null, limit: 12, kinds: GX_ORDER.slice(), hist: [] };
  try {
    const raw = JSON.parse(localStorage.getItem(GX_LS) || 'null');
    if (!raw || typeof raw !== 'object') return def;
    return {
      center: raw.center && raw.center.kind && raw.center.id ? raw.center : null,
      limit: Math.max(4, Math.min(26, Number(raw.limit) || 12)),
      kinds: Array.isArray(raw.kinds) && raw.kinds.length ? raw.kinds.filter((k) => GX_K[k]) : GX_ORDER.slice(),
      hist: [],
    };
  } catch { return def; }
}

const gx = gxLoad();

function gxSave() {
  try {
    localStorage.setItem(GX_LS, JSON.stringify({ center: gx.center, limit: gx.limit, kinds: gx.kinds }));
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

/* ---------- 视图 ---------- */
export function renderGraph(ctx) {
  if (ctx.graphKind && ctx.graphId) {
    gx.center = { kind: ctx.graphKind, id: ctx.graphId };
    gx.hist = [];
    gxSave();
  }
  if (!gx.center || !find(GX_COLL[gx.center.kind] || gx.center.kind, gx.center.id)) gx.center = gxDefaultCenter();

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
        <div class="gx-search">
          ${icon('search', 14)}
          <input id="gxQ" placeholder="换一个中心：搜标题或正文…" autocomplete="off" spellcheck="false">
          <div class="gx-drop" id="gxDrop" hidden></div>
        </div>
      </div>
    </div>

    ${data ? `
    <div class="gx-layout">
      <section class="gx-canvas" id="gxCanvas" aria-label="关系图">
        <div class="gx-stage" id="gxStage">
          <svg class="gx-lines" id="gxLines" aria-hidden="true"></svg>
          <div class="gx-world" id="gxWorld">
            <article class="gx-hub" id="gxHub" title="打开这条记录">
              <span class="gx-hub-k">${GX_K[gx.center.kind]}${data.center.day ? ` · ${esc(data.center.day)}` : ''}</span>
              <b class="gx-hub-t">${esc(data.center.title)}</b>
              <span class="gx-hub-n" id="gxHubN">${shown.length} 条相连</span>
            </article>
          </div>
        </div>
        <div class="gx-cap"><span id="gxCount">显示 ${shown.length} / 直接相连 ${usable.length}</span>
          <span class="gx-cap-r">右键或双击任意卡片，把它换到中心</span></div>
        ${usable.length ? '' : '<div class="gx-nil">这条记录旁边暂时没有能连起来的东西。<br><span>写下同一天的事、给笔记加个标签，或用 [[标题]] 互相引用。</span></div>'}
      </section>

      <aside class="gx-rail">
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
  const listEl = root.querySelector('#gxList');
  const prevEl = root.querySelector('#gxPrev');
  const countEl = root.querySelector('#gxCount');
  const hubN = root.querySelector('#gxHubN');
  const limN = root.querySelector('#gxLimN');
  const limEl = root.querySelector('#gxLimit');
  const backBtn = root.querySelector('#gxBack');
  const qEl = root.querySelector('#gxQ');
  const dropEl = root.querySelector('#gxDrop');

  const st = {
    W: 0, H: 0,
    nodes: new Map(),
    lines: new Map(),
    hover: '', sel: '',
    tilt: { x: 0, y: 0, tx: 0, ty: 0 },
    data: firstData,
    raf: 0,
  };

  const ease = (p) => 1 - Math.pow(1 - Math.max(0, Math.min(1, p)), 3);
  const now = () => performance.now();

  const visibleItems = () => {
    const kinds = new Set(gx.kinds);
    return st.data.items.filter((it) => kinds.has(it.kind)).slice(0, gx.limit);
  };

  const measure = () => {
    st.W = stage.clientWidth;
    st.H = stage.clientHeight;
    svg.setAttribute('viewBox', `0 0 ${st.W} ${st.H}`);
    svg.style.width = `${st.W}px`;
    svg.style.height = `${st.H}px`;
  };

  const hubPos = () => ({ x: st.W / 2, y: st.H / 2, z: st.W < 560 ? 90 : 150 });

  /** 按强弱把节点摆到内 / 外两圈，强的更靠里、更靠前 */
  const targets = () => {
    const items = visibleItems();
    const n = items.length;
    const { x: cx, y: cy } = hubPos();
    const narrow = st.W < 560;
    const innerCount = Math.min(n, Math.max(narrow ? 3 : 4, Math.ceil(n * 0.55)));
    const rx1 = narrow ? st.W * 0.36 : Math.min(st.W * 0.26, 250);
    const ry1 = narrow ? st.H * 0.33 : Math.min(st.H * 0.28, 185);
    const rx2 = narrow ? st.W * 0.43 : Math.min(st.W * 0.4, 410);
    const ry2 = narrow ? st.H * 0.43 : Math.min(st.H * 0.42, 300);
    return items.map((it, i) => {
      const inner = i < innerCount;
      const idx = inner ? i : i - innerCount;
      const total = inner ? innerCount : n - innerCount;
      const a = (idx / Math.max(1, total)) * Math.PI * 2 - Math.PI / 2 + (inner ? 0 : Math.PI / Math.max(1, total));
      const rx = inner ? rx1 : rx2;
      const ry = inner ? ry1 : ry2;
      return {
        key: `${it.kind}:${it.id}`,
        item: it,
        x: cx + Math.cos(a) * rx,
        y: cy + Math.sin(a) * ry,
        z: Math.round(-30 + it.strength * 120),
        s: 0.94 + it.strength * 0.08,
      };
    });
  };

  const ensureNode = (t) => {
    let n = st.nodes.get(t.key);
    if (n) return n;
    const el = document.createElement('button');
    el.type = 'button';
    el.className = `gx-node gx-node-${t.item.kind}`;
    el.dataset.k = t.key;
    el.innerHTML = `<i class="gx-dot gx-dot-${t.item.kind}"></i><b>${esc(t.item.title)}</b><em class="mono">${Math.round(t.item.strength * 100)}</em>`;
    const c = hubPos();
    n = {
      el, item: t.item,
      x: c.x, y: c.y, z: -60, s: 0.84, o: 0, dim: 1,
      fx: c.x, fy: c.y, fz: -60, fs: 0.84, fo: 0,
      tx: t.x, ty: t.y, tz: t.z, ts: t.s, to: 1,
      t0: 0, dur: 0, dead: false,
    };
    world.appendChild(el);
    // 立刻摆到中心（透明的），否则延迟入场的那几帧会停在 (0,0)
    el.style.transform = `translate3d(${c.x}px, ${c.y}px, -60px) translate(-50%, -50%) scale(.84)`;
    el.style.opacity = '0';
    st.nodes.set(t.key, n);
    return n;
  };

  const ensureLine = (key, item) => {
    let l = st.lines.get(key);
    if (l) return l;
    const el = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    el.setAttribute('pathLength', '1');
    el.setAttribute('stroke-dasharray', '1');
    el.setAttribute('stroke-dashoffset', '1');
    el.dataset.k = key;
    el.style.strokeWidth = `${(0.9 + item.strength * 1.8).toFixed(2)}px`;
    el.style.opacity = String(0.2 + item.strength * 0.62);
    svg.appendChild(el);
    l = { el, item, prog: 0, from: 0, t0: 0, dur: 420, dead: false };
    st.lines.set(key, l);
    return l;
  };

  const animateTo = (n, t, delay = 0, dur = 520) => {
    n.fx = n.x; n.fy = n.y; n.fz = n.z; n.fs = n.s; n.fo = n.o;
    n.tx = t.x; n.ty = t.y; n.tz = t.z; n.ts = t.s; n.to = t.o;
    n.t0 = now() + delay;
    n.dur = dur;
    n.dead = !!t.dead;
  };

  const layout = () => {
    measure();
    const list = targets();
    const live = new Set(list.map((t) => t.key));
    const fly = st.flyIn;
    st.flyIn = '';
    for (const [key, n] of st.nodes) {
      if (live.has(key)) continue;
      if (n.dead) continue;
      const c = hubPos();
      if (key === fly) {
        // 被选中的那张纸向前浮起、飞进中心
        n.el.classList.add('is-flying');
        animateTo(n, { x: c.x, y: c.y, z: 220, s: 1.12, o: 0, dead: true }, 0, 460);
        const fl = st.lines.get(key);
        if (fl) { fl.from = fl.prog; fl.t0 = now(); fl.dur = 240; fl.dead = true; }
        continue;
      }
      animateTo(n, { x: c.x, y: c.y, z: -40, s: 0.8, o: 0, dead: true }, 0, 320);
      const l = st.lines.get(key);
      if (l) { l.from = l.prog; l.t0 = now(); l.dur = 220; l.dead = true; }
    }
    const staged = [...list].sort((a, b) => a.item.strength - b.item.strength);
    staged.forEach((t, i) => {
      const existed = st.nodes.has(t.key);
      const n = ensureNode(t);
      animateTo(n, { x: t.x, y: t.y, z: t.z, s: t.s, o: 1 }, existed ? 0 : 40 + i * 26, existed ? 520 : 560);
      const l = ensureLine(t.key, t.item);
      if (l.prog === 0) { l.from = 0; l.t0 = now() + (existed ? 0 : 60 + i * 22); l.dur = 420; }
    });
    if (!st.raf) st.raf = requestAnimationFrame(step);
    paintRail();
    syncHub();
  };

  const syncHub = () => {
    const d = st.data.center;
    hub.classList.add('swap');
    setTimeout(() => {
      if (!hub.isConnected) return;
      hub.querySelector('.gx-hub-k').textContent = `${GX_K[d.kind]}${d.day ? ` · ${d.day}` : ''}`;
      hub.querySelector('.gx-hub-t').textContent = d.title;
      hub.classList.remove('swap');
    }, 230);
    if (hubN) hubN.textContent = visibleItems().length ? `${visibleItems().length} 条相连` : '只有它自己';
  };

  const paintRail = () => {
    const items = visibleItems();
    const kinds = new Set(gx.kinds);
    const usable = st.data.items.filter((it) => kinds.has(it.kind));
    if (countEl) countEl.textContent = `显示 ${items.length} / 直接相连 ${usable.length}`;
    root.querySelectorAll('[data-gxk]').forEach((b) => b.classList.toggle('on', kinds.has(b.dataset.gxk)));
    const mini = root.querySelector('.gx-list-block .gx-mini');
    if (mini) mini.textContent = `${items.length} / ${usable.length}`;
    if (!listEl) return;
    listEl.innerHTML = items.length ? items.map((it) => `
      <button type="button" class="gx-row" data-k="${it.kind}:${it.id}">
        <i class="gx-dot gx-dot-${it.kind}"></i>
        <span class="gx-row-t">${esc(it.title)}</span>
        <span class="gx-bar"><i style="width:${Math.round(it.strength * 100)}%"></i></span>
        <span class="gx-row-w mono">${Math.round(it.strength * 100)}</span>
      </button>`).join('') : '<p class="gx-none">没有符合筛选的相连记录。</p>';
  };

  const step = () => {
    if (!canvas.isConnected) { st.raf = 0; return; }
    const t = now();
    let busy = false;

    st.tilt.x += (st.tilt.tx - st.tilt.x) * 0.12;
    st.tilt.y += (st.tilt.ty - st.tilt.y) * 0.12;
    if (Math.abs(st.tilt.x - st.tilt.tx) > 0.01 || Math.abs(st.tilt.y - st.tilt.ty) > 0.01) busy = true;
    // 整个舞台一起倾斜：卡片和墨线始终在同一个空间里
    stage.style.transform = `rotateX(${st.tilt.x.toFixed(2)}deg) rotateY(${st.tilt.y.toFixed(2)}deg)`;

    const c = hubPos();
    hub.style.transform = `translate3d(${c.x}px, ${c.y}px, ${c.z}px) translate(-50%, -50%)`;

    for (const [key, n] of st.nodes) {
      if (t < n.t0) { busy = true; continue; }
      const p = n.dur ? Math.min(1, (t - n.t0) / n.dur) : 1;
      const e = ease(p);
      n.x = n.fx + (n.tx - n.fx) * e;
      n.y = n.fy + (n.ty - n.fy) * e;
      n.z = n.fz + (n.tz - n.fz) * e;
      n.s = n.fs + (n.ts - n.fs) * e;
      n.o = n.fo + (n.to - n.fo) * e;
      if (p < 1) busy = true;
      const dimTo = st.hover && st.hover !== key ? 0.42 : 1;
      n.dim += (dimTo - n.dim) * 0.18;
      const dim = n.dim;
      n.el.style.transform = `translate3d(${n.x.toFixed(1)}px, ${n.y.toFixed(1)}px, ${n.z.toFixed(1)}px) translate(-50%, -50%) scale(${n.s.toFixed(3)})`;
      n.el.style.opacity = (n.o * dim).toFixed(3);
      n.el.classList.toggle('is-sel', st.sel === key);
      if (p >= 1 && n.dead) {
        n.el.remove();
        st.nodes.delete(key);
      }
    }

    for (const [key, l] of st.lines) {
      const n = st.nodes.get(key);
      if (!n) {
        if (l.el.isConnected) l.el.remove();
        st.lines.delete(key);
        continue;
      }
      if (t >= l.t0) {
        if (l.dead) l.prog = Math.max(0, 1 - Math.min(1, (t - l.t0) / l.dur)) * l.from;
        else l.prog = Math.min(1, (t - l.t0) / l.dur);
        if (l.prog < 1 && !l.dead) busy = true;
        if (l.dead && l.prog <= 0.001) {
          l.el.remove();
          st.lines.delete(key);
          continue;
        }
      }
      const cx = c.x;
      const cy = c.y;
      // 透视会把节点投影得比模型坐标更靠外，线端要按同样的比例算，才咬得住卡片中心
      const kk = 1100 / Math.max(1, 1100 - n.z);
      const px = cx + (n.x - cx) * kk;
      const py = cy + (n.y - cy) * kk;
      const dx = px - cx;
      const dy = py - cy;
      const len = Math.hypot(dx, dy) || 1;
      const bend = ((l.item.id.charCodeAt(0) || 1) % 2 ? 1 : -1) * Math.min(24, len * 0.1);
      const mx = (cx + px) / 2 - (dy / len) * bend;
      const my = (cy + py) / 2 + (dx / len) * bend;
      l.el.setAttribute('d', `M ${cx.toFixed(1)} ${cy.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${px.toFixed(1)} ${py.toFixed(1)}`);
      l.el.setAttribute('stroke-dashoffset', String(Math.max(0, 1 - l.prog)));
      const dim2To = st.hover && st.hover !== key ? 0.28 : 1;
      l.dim = l.dim == null ? 1 : l.dim + (dim2To - l.dim) * 0.18;
      const dim2 = l.dim;
      l.el.style.opacity = ((0.2 + l.item.strength * 0.62) * dim2).toFixed(3);
    }

    st.raf = requestAnimationFrame(step);
  };

  const setCenter = (item, push = true) => {
    if (!item) return;
    if (gx.center && gx.center.kind === item.kind && gx.center.id === item.id) return;
    if (push && gx.center) {
      gx.hist.push(gx.center);
      if (gx.hist.length > 20) gx.hist.shift();
    }
    gx.center = { kind: item.kind, id: item.id };
    gxSave();
    const data = relationsOf(item.kind, item.id);
    if (!data) { toast('这条记录找不到了', 'err'); return; }
    st.data = data;
    st.sel = '';
    st.flyIn = `${item.kind}:${item.id}`;
    if (prevEl) prevEl.hidden = true;
    layout();
  };

  const select = (key) => {
    st.sel = key;
    const item = st.nodes.get(key)?.item;
    if (!item || !prevEl) return;
    prevEl.hidden = false;
    prevEl.innerHTML = `
      <header><h4>${GX_K[item.kind]}</h4><span class="gx-mini">${esc(item.day || '')}</span></header>
      <p class="gx-prev-t">${esc(item.title)}</p>
      <p class="gx-prev-w">${item.reasons.map((r) => esc(r)).join(' · ')}${item.note ? ` · ${esc(item.note)}` : ''}</p>
      <div class="gx-prev-act">
        <button class="btn ghost sm" data-gxopen="${item.kind}:${item.id}">打开</button>
        <button class="btn sm" data-gxhub="${item.kind}:${item.id}">设为中心</button>
      </div>`;
    prevEl.querySelector('[data-gxopen]').onclick = () => gxOpenRecord(ctx, item.kind, item.id);
    prevEl.querySelector('[data-gxhub]').onclick = () => setCenter(item);
  };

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
    const n = st.nodes.get(row.dataset.k);
    if (n) { select(row.dataset.k); st.hover = row.dataset.k; }
  });
  listEl?.addEventListener('dblclick', (e) => {
    const row = e.target.closest('[data-k]');
    const n = row && st.nodes.get(row.dataset.k);
    if (n) setCenter(n.item);
  });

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
      layout();
    };
  });

  limEl?.addEventListener('input', () => {
    gx.limit = Number(limEl.value) || 12;
    if (limN) limN.textContent = String(gx.limit);
    gxSave();
    layout();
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
    syncHub();
    layout();
  });

  /* 换中心：搜标题 / 正文 */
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
    syncHub();
    layout();
  };
  document.addEventListener('keydown', onKey, true);

  canvas.addEventListener('pointermove', (e) => {
    const r = canvas.getBoundingClientRect();
    st.tilt.tx = -((e.clientY - r.top) / Math.max(1, r.height) - 0.5) * 2.4;
    st.tilt.ty = ((e.clientX - r.left) / Math.max(1, r.width) - 0.5) * 3;
  });
  canvas.addEventListener('pointerleave', () => { st.tilt.tx = 0; st.tilt.ty = 0; });

  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => { if (canvas.isConnected) layout(); }).observe(canvas);
  }

  measure();
  layout();
  st.raf = requestAnimationFrame(step);

  hub.animate?.([
    { transform: `translate3d(${st.W / 2}px, ${st.H / 2}px, 40px) translate(-50%,-50%) scale(.94)`, opacity: 0.4 },
    { transform: `translate3d(${st.W / 2}px, ${st.H / 2}px, 150px) translate(-50%,-50%) scale(1)`, opacity: 1 },
  ], { duration: 560, easing: 'cubic-bezier(.22,1,.36,1)' });
}
