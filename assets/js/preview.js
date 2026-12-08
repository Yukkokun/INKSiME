// preview.js — 引用 chip 的悬停卡片 + Instant Window（即看即走）
//
// 两件事：
// 1) 鼠标停在一枚引用 chip 上，浮出一张纸片：来源、时间、字数、摘一句原文。
//    引用的是收藏时，浮出的是一张会跟着鼠标转的 3D 封面卡，移开时像 macOS 一样缩回去。
// 2) 点 chip 不再直接跳页，而是在屏幕中间开一扇小窗（后面的内容模糊），
//    看完就关；真要过去，点窗底那行字进入完整页面，左下角留一个圆形「返回」。

import { find, list, boardList, loadBoard } from './store.js';
import { esc, stripMd, fmtDateCN, fmtWhen, relTime, WEEK_FULL, parseISO } from './utils.js';
import { icon } from './icons.js';
import { md } from './markdown.js';
import { lunarLabel } from './lunar.js';
import { closeSheet } from './ui.js';

const PV_KIND = { note: '笔记', journal: '日记', shelf: '收藏', sticker: '贴纸' };
const PV_ICON = { note: 'notes', journal: 'journal', shelf: 'shelf', sticker: 'board' };
const PV_SHELF_KIND = { book: '书', film: '影', music: '音', link: '链', quote: '句' };
const PV_SHELF_VERB = { book: '读到', film: '看到', music: '听到', link: '读到', quote: '' };
const PV_SHELF_STATUS = {
  book: ['想读', '在读', '读完'], film: ['想看', '在看', '看完'], music: ['想听', '在听', '听完'],
  link: ['待读', '在读', '读完'], quote: ['想记', '记下', '用过'],
};
const pvStatusText = (kind, status) => (PV_SHELF_STATUS[kind] || PV_SHELF_STATUS.book)[Math.max(0, ['wish', 'doing', 'done'].indexOf(status || 'wish'))];
const PV_MOOD = ['', '低落', '平淡', '还行', '不错', '雀跃'];

let pvCtx = null;
let hoverEl = null;
let hoverTimer = 0;
let hoverChip = null;
let iwStack = [];
let returnPill = null;

const pvFlat = (s) => String(s || '').replace(/\s+/g, ' ').trim();

/* ============================== 内容 ============================== */

/** 一条引用指向的东西：标题、元信息、正文、一句原文。找不到时返回 null。 */
export function sourceInfo(kind, id) {
  if (kind === 'note') {
    const n = find('notes', id);
    if (!n) return null;
    const plain = stripMd(n.body || '');
    return {
      kind, id,
      title: n.title || '无标题',
      plain,
      body: n.body || '',
      quote: pvFlat(plain).slice(0, 180),
      when: n.updatedAt || n.createdAt || 0,
      meta: [
        n.updatedAt ? `原文更新于 ${fmtWhen(n.updatedAt)}` : '',
        plain ? `${plain.replace(/\s+/g, '').length} 字` : '空白',
        ...(n.tags || []).slice(0, 2).map((t) => `#${t}`),
      ].filter(Boolean),
      tags: n.tags || [],
    };
  }
  if (kind === 'journal') {
    const j = list('journal').find((x) => x.date === id);
    const d = parseISO(id);
    const lun = lunarLabel(id);
    if (!j) {
      return { kind, id, title: `${id} 的日记`, plain: '', body: '', quote: '', missing: true,
        meta: [fmtDateCN(id), '这一天的日记还没有字'] };
    }
    const plain = stripMd(j.body || '');
    return {
      kind, id,
      title: fmtDateCN(id),
      plain,
      body: j.body || '',
      quote: pvFlat(plain).slice(0, 180),
      when: j.updatedAt || j.createdAt || 0,
      meta: [
        WEEK_FULL[d.getDay()],
        lun?.text || '',
        plain ? `${plain.replace(/\s+/g, '').length} 字` : '空白',
        j.mood ? `心情 · ${PV_MOOD[j.mood] || ''}` : '',
        j.updatedAt ? `原文更新于 ${fmtWhen(j.updatedAt)}` : '',
      ].filter(Boolean),
    };
  }
  if (kind === 'shelf') {
    const s = find('shelf', id);
    if (!s) return null;
    const note = String(s.note || '');
    return {
      kind, id,
      title: s.title || '未命名',
      plain: note,
      body: note,
      quote: pvFlat(stripMd(note)).slice(0, 180),
      cover: s.cover || '',
      glyph: (String(s.title || '?').trim()[0] || '?'),
      hue: pvHue(s.title || s.id),
      shelfKind: s.kind || 'book',
      creator: s.creator || '',
      rating: Number(s.rating) || 0,
      progress: Math.max(0, Math.min(100, Number(s.progress) || 0)),
      status: s.status || 'wish',
      startedAt: s.startedAt || '',
      finishedAt: s.finishedAt || '',
      url: s.url || '',
      tags: s.tags || [],
      logs: Array.isArray(s.log) ? s.log : [],
      when: s.updatedAt || s.createdAt || 0,
      // 明细都在正文里了，头部只留"这是什么、谁的"
      meta: [[PV_SHELF_KIND[s.kind || 'book'], s.creator].filter(Boolean).join(' · ')],
    };
  }
  if (kind === 'sticker') {
    const [bid] = String(id).split('/');
    const b = boardList().find((x) => x.id === bid);
    return {
      kind, id,
      title: b?.name || '一张贴纸',
      plain: '', body: '', quote: '',
      boardId: bid,
      meta: ['来自剪贴板', b?.count ? `${b.count} 张贴纸` : ''].filter(Boolean),
    };
  }
  return null;
}

function pvHue(s) {
  let h = 0;
  for (const ch of String(s || '')) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return h;
}

/* ============================== 悬停卡片 ============================== */

function tipHtml(info, chipText, at) {
  if (!info) {
    return `<div class="mt-h"><span class="mt-k">引用</span><b>这条不在了</b></div>
      <p class="mt-q">原文可能已经被删除。</p>`;
  }
  const label = PV_KIND[info.kind] || '引用';
  const quote = info.quote || (info.kind === 'sticker' ? pvFlat(chipText) : '');
  const head = `
    <div class="mt-h">
      <span class="mt-k">${esc(label)}</span>
      <b>${esc(info.title)}</b>
    </div>
    ${quote ? `<p class="mt-q">${esc(quote)}${quote.length >= 180 ? '…' : ''}</p>` : ''}
    <div class="mt-m">
      ${Number(at) > 0 ? `<span>引用于 ${esc(fmtWhen(Number(at)))}</span>` : ''}
      ${info.meta.map((m) => `<span>${esc(m)}</span>`).join('')}
    </div>
    <div class="mt-f">点击即看 ${icon('chevR', 10)}</div>`;
  if (info.kind === 'shelf') {
    const cover = info.cover
      ? `<img src="${info.cover}" alt="">`
      : `<span class="mt3d-glyph">${esc(info.glyph)}</span>`;
    const stars = info.rating ? `<span class="mt3d-stars">${'★'.repeat(info.rating)}${'☆'.repeat(5 - info.rating)}</span>` : '';
    return `<div class="mt3d" style="--cv-h:${info.hue}">
        <div class="mt3d-face">${cover}
          <span class="mt3d-shine"></span>
          <span class="mt3d-t">${esc(PV_SHELF_KIND[info.shelfKind] || '书')}${info.progress ? ` · ${info.progress}%` : ''}</span>
          <div class="mt3d-f">
            <b>${esc(info.title)}</b>
            <i>${esc([info.creator, info.finishedAt ? `完成 ${info.finishedAt}` : ''].filter(Boolean).join(' · ') || '')}</i>
          </div>
        </div>
      </div>
      <div class="mt3d-meta">
        ${stars}${stars && info.logs.length ? ' · ' : ''}${info.logs.length ? `${info.logs.length} 条日志` : ''}
        ${Number(at) > 0 ? `<i>引用于 ${esc(fmtWhen(Number(at)))}</i>` : ''}
        ${info.when ? `<i>原文更新于 ${esc(fmtWhen(info.when))}</i>` : ''}
      </div>`;
  }
  return head;
}

function placeTip(tip, chip) {
  const r = chip.getBoundingClientRect();
  tip.style.visibility = 'hidden';
  tip.style.left = '0px';
  tip.style.top = '0px';
  const w = tip.offsetWidth;
  const h = tip.offsetHeight;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let left = r.left;
  if (left + w > vw - 10) left = vw - w - 10;
  if (left < 10) left = 10;
  let top = r.bottom + 9;
  if (top + h > vh - 10) top = r.top - h - 9;
  if (top < 8) top = Math.min(vh - h - 8, r.bottom + 9);
  tip.style.left = `${Math.round(left)}px`;
  tip.style.top = `${Math.round(top)}px`;
  tip.dataset.anchor = `${Math.round(r.left + r.width / 2)},${Math.round(r.top)}`;
  tip.style.visibility = '';
}

function hideTip(animate = true) {
  clearTimeout(hoverTimer);
  hoverChip = null;
  if (!hoverEl) return;
  const el = hoverEl;
  hoverEl = null;
  if (!animate) { el.remove(); return; }
  const chip = el._chip;
  if (chip && chip.isConnected) {
    const c = chip.getBoundingClientRect();
    const t = el.getBoundingClientRect();
    const gx = ((c.left + c.width / 2 - t.left) / Math.max(1, t.width)) * 100;
    const gy = ((c.top + c.height / 2 - t.top) / Math.max(1, t.height)) * 100;
    el.style.setProperty('--gx', `${Math.max(-20, Math.min(120, gx))}%`);
    el.style.setProperty('--gy', `${Math.max(-20, Math.min(120, gy))}%`);
  }
  el.classList.add('out');
  setTimeout(() => el.remove(), 320);
}

function showTip(chip) {
  hideTip(false);
  const kind = chip.dataset.mk;
  const id = chip.dataset.mid;
  const info = sourceInfo(kind, id);
  const tip = document.createElement('div');
  tip.className = `mt-tip${kind === 'shelf' && info ? ' mt-card3d' : ''}`;
  tip.dataset.k = kind || '';
  tip._chip = chip;
  tip.innerHTML = tipHtml(info, chip.dataset.display || chip.textContent, chip.dataset.at);
  document.body.appendChild(tip);
  placeTip(tip, chip);
  hoverEl = tip;
  hoverChip = chip;

  if (kind === 'shelf' && info) {
    const card = tip.querySelector('.mt3d');
    const shine = tip.querySelector('.mt3d-shine');
    const move = (e) => {
      const r = card.getBoundingClientRect();
      const px = (e.clientX - r.left) / Math.max(1, r.width) - 0.5;
      const py = (e.clientY - r.top) / Math.max(1, r.height) - 0.5;
      card.style.transform = `rotateX(${(-py * 13).toFixed(2)}deg) rotateY(${(px * 17).toFixed(2)}deg) translateZ(12px)`;
      if (shine) {
        shine.style.background = `radial-gradient(circle at ${((px + 0.5) * 100).toFixed(1)}% ${((py + 0.5) * 100).toFixed(1)}%, rgba(255,255,255,.42), rgba(255,255,255,.06) 45%, transparent 62%)`;
      }
    };
    tip.addEventListener('pointermove', move);
    tip.addEventListener('pointerleave', () => { card.style.transform = ''; });
    tip.addEventListener('click', () => openInstant(kind, id, pvCtx));
  } else if (kind && id) {
    tip.addEventListener('click', () => openInstant(kind, id, pvCtx));
    if (kind === 'sticker') {
      // 贴纸的更新时间要解密板子才知道：先把卡给出来，读到了再补一行
      stickerInstantBody(id).then((d) => {
        if (!d || !d.updatedAt || hoverEl !== tip) return;
        const row = tip.querySelector('.mt-m');
        if (!row || row.querySelector('[data-upd]')) return;
        const span = document.createElement('span');
        span.dataset.upd = '1';
        span.textContent = `原文更新于 ${fmtWhen(d.updatedAt)}`;
        row.appendChild(span);
      }).catch(() => { /* ignore */ });
    }
  }
}

function onOver(e) {
  const chip = e.target.closest?.('.mention');
  if (chip && chip === hoverChip) return;
  if (e.pointerType === 'touch') return;
  clearTimeout(hoverTimer);
  if (hoverEl && chip && hoverEl.contains(e.target)) return;   // 移进卡片里了
  if (!chip) {
    if (hoverEl && hoverEl.contains(e.target)) return;
    hoverChip = null;
    if (hoverEl) hoverTimer = setTimeout(() => hideTip(), 160);
    return;
  }
  if (!chip.isConnected) return;
  hoverChip = chip;
  hoverTimer = setTimeout(() => { if (hoverChip === chip) showTip(chip); }, 300);
}

function onOut(e) {
  const chip = e.target.closest?.('.mention');
  if (!chip || chip !== hoverChip) return;
  const to = e.relatedTarget;
  if (to && hoverEl && hoverEl.contains(to)) return;   // 正在移向卡片
  clearTimeout(hoverTimer);
  hoverTimer = setTimeout(() => { if (hoverChip === chip) hideTip(); }, 170);
}

/* ============================== Instant Window ============================== */

function originSnapshot() {
  const split = document.querySelector('#overlay .note-split[data-moment-kind="note"]');
  const titleEl = document.querySelector('#overlay #nTitle');
  return {
    hash: location.hash || '#/',
    scrollY: window.scrollY || 0,
    noteId: split ? split.dataset.momentRef : '',
    noteTitle: titleEl ? titleEl.value : '',
  };
}

function iwBody(info) {
  if (!info) return '<p class="iw-none">这条引用指向的内容已经不在了。</p>';
  if (info.kind === 'note') {
    return `<div class="md iw-md">${md(info.body || '')}</div>`;
  }
  if (info.kind === 'journal') {
    return `<div class="md iw-md">${md(info.body || '')}</div>`;
  }
  if (info.kind === 'shelf') {
    const cover = info.cover
      ? `<img src="${info.cover}" alt="">`
      : `<span class="iw-cv-glyph">${esc(info.glyph)}</span>`;
    const stars = info.rating ? `<span class="iw-stars">${'★'.repeat(info.rating)}${'☆'.repeat(5 - info.rating)}</span>` : '';
    const logs = info.logs.slice(-6).reverse();
    const verb = PV_SHELF_VERB[info.shelfKind] || '';
    const facts = [
      info.startedAt ? { k: '开始', v: String(info.startedAt).slice(0, 10).replace(/-/g, '.') } : null,
      info.finishedAt ? { k: info.shelfKind === 'music' ? '听完' : info.shelfKind === 'film' ? '看完' : info.shelfKind === 'link' ? '读完' : '读完', v: String(info.finishedAt).slice(0, 10).replace(/-/g, '.') } : null,
      info.logs.length ? { k: '日志', v: `${info.logs.length} 条` } : null,
      info.tags.length ? { k: '标签', v: info.tags.map((t) => `#${t}`).join(' ') } : null,
    ].filter(Boolean);
    return `
      <div class="iw-shelf">
        <div class="iw-cover" style="--cv-h:${info.hue}">${cover}</div>
        <div class="iw-shelf-main">
          <div class="iw-shelf-row">
            ${stars ? `<span class="iw-stars">${stars}</span>` : ''}
            <span class="iw-state">${esc(pvStatusText(info.shelfKind, info.status))}</span>
            ${info.progress && verb ? `<span class="iw-state dim">${verb} ${info.progress}%</span>` : ''}
          </div>
          ${facts.length ? `<dl class="iw-facts">${facts.map((f) => `<div><dt>${esc(f.k)}</dt><dd>${esc(f.v)}</dd></div>`).join('')}</dl>` : ''}
          ${info.url ? `<a class="iw-url" href="${esc(info.url)}" target="_blank" rel="noopener noreferrer">${esc(info.url.replace(/^https?:\/\//, ''))}</a>` : ''}
        </div>
      </div>
      ${info.plain ? `<div class="iw-quote"><span>摘录 / 想法</span><p>${esc(info.plain).replace(/\n/g, '<br>')}</p></div>` : ''}
      ${logs.length ? `<div class="iw-logs"><div class="iw-logs-h">最近记的</div>${logs.map((l) => `<div class="iw-log">
        <span class="mono">${esc(String(l.date || l.at || '').slice(5, 10))}</span>
        ${Number(l.progress) ? `<span class="iw-log-p">${Number(l.progress)}%</span>` : ''}
        <span class="iw-log-t">${esc(pvFlat(l.text || l.note) || '')}</span>
      </div>`).join('')}</div>` : ''}`;
  }
  return `<p class="iw-none">正在读这张纸…</p>`;
}

async function stickerInstantBody(id) {
  const [bid, sid] = String(id).split('/');
  if (!bid || !sid) return null;
  let data;
  try { data = await loadBoard(bid); } catch { return null; }
  const st = (data.stickers || []).find((x) => x.id === sid);
  if (!st) return null;
  const text = String(st.text || (st.items || []).map((i) => (typeof i === 'string' ? i : i.text)).filter(Boolean).join('\n') || '');
  return {
    boardName: (boardList().find((b) => b.id === bid) || {}).name || '剪贴板',
    text,
    updatedAt: Number(st.updatedAt) || Number(st.createdAt) || 0,
  };
}

function headHtml(info, kind) {
  const label = PV_KIND[kind] || '引用';
  return `<div class="iw-kind">${esc(label)}</div>
    <h2>${esc(info?.title || '引用')}</h2>
    ${info?.meta?.length ? `<p class="iw-meta">${info.meta.map((m) => `<span>${esc(m)}</span>`).join('')}</p>` : ''}`;
}

function pushInstant(kind, id, ctx) {
  const prev = iwStack[iwStack.length - 1];
  if (prev) prev.wrap.querySelector('.iw-card')?.classList.add('behind');

  const wrap = document.createElement('div');
  wrap.className = 'iw-wrap';
  wrap.innerHTML = `
    <div class="iw-bg"></div>
    <section class="iw-card" role="dialog" aria-modal="true" aria-label="引用预览" tabindex="-1">
      <button class="iw-back" aria-label="返回">${icon('chevL', 16)}</button>
      <div class="iw-head"></div>
      <div class="iw-body"></div>
      <button class="iw-foot" type="button">
        <span class="iw-foot-t"></span>
        <span class="iw-go">进入完整页面 ${icon('chevR', 13)}</span>
      </button>
    </section>`;
  document.body.appendChild(wrap);
  const card = wrap.querySelector('.iw-card');
  const head = wrap.querySelector('.iw-head');
  const body = wrap.querySelector('.iw-body');
  const foot = wrap.querySelector('.iw-foot');
  const footT = wrap.querySelector('.iw-foot-t');
  const info = sourceInfo(kind, id);
  head.innerHTML = headHtml(info, kind);
  body.innerHTML = iwBody(info);
  footT.textContent = `${PV_KIND[kind] || '引用'} · ${info?.title || ''}`;
  wrap.dataset.kind = kind;
  wrap.dataset.id = id;

  const rec = { wrap, kind, id, origin: originSnapshot() };
  iwStack.push(rec);

  const pop = () => closeInstant();
  wrap.querySelector('.iw-back').onclick = pop;
  wrap.querySelector('.iw-bg').onclick = pop;
  foot.onclick = () => enterFull(rec);
  wrap.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); pop(); } });

  // 卡片里的引用、双链，都能继续往里看一层
  body.addEventListener('click', (e) => {
    const chip = e.target.closest('.mention');
    if (chip) {
      e.preventDefault();
      e.stopPropagation();
      openInstant(chip.dataset.mk, chip.dataset.mid, pvCtx, { hitText: chip.dataset.display || chip.textContent });
      return;
    }
    const wiki = e.target.closest('[data-wiki]');
    if (wiki) {
      e.preventDefault();
      e.stopPropagation();
      const t = wiki.dataset.wiki;
      const target = list('notes').find((n) => (n.title || '').trim() === String(t || '').trim());
      if (target) openInstant('note', target.id, pvCtx);
    }
  });

  if (kind === 'sticker') {
    stickerInstantBody(id).then((d) => {
      if (!d) return;
      if (d.boardName) {
        const m = head.querySelector('.iw-meta');
        const extra = `<span>来自《${esc(d.boardName)}》</span>`;
        if (m) m.insertAdjacentHTML('beforeend', extra);
        else head.insertAdjacentHTML('beforeend', `<p class="iw-meta">${extra}</p>`);
      }
      body.innerHTML = `<div class="md iw-md iw-sticker-md">${md(d.text)}</div>`;
    });
  }

  setTimeout(() => wrap.classList.add('in'), 10);
  // 焦点给卡片本身：esc 能收到，也不会在返回键上留一圈焦点框
  card.focus({ preventScroll: true });
  return rec;
}

export function openInstant(kind, id, ctx, { hitText = '' } = {}) {
  if (!kind || !id) return;
  if (ctx) pvCtx = ctx;
  hideTip(false);
  const rec = pushInstant(kind, id, ctx);
  if (hitText && rec) rec.hitText = hitText;
  return rec;
}

/** 换页时把还开着的小窗全部收掉，别让上一页的东西压在新页面上。 */
export function closeAllInstant() {
  while (iwStack.length) {
    const { wrap } = iwStack.pop();
    wrap.remove();
  }
}

export function closeInstant() {
  const rec = iwStack.pop();
  if (!rec) return;
  const { wrap } = rec;
  wrap.classList.add('out');
  setTimeout(() => wrap.remove(), 200);
  const prev = iwStack[iwStack.length - 1];
  prev?.wrap.querySelector('.iw-card')?.classList.remove('behind');
  prev?.wrap.querySelector('.iw-back')?.focus({ preventScroll: true });
}

/* ---------- 进入完整页面 / 回到原处 ---------- */

function clearReturnPill() {
  if (returnPill) { returnPill.remove(); returnPill = null; }
}

function showReturnPill(origin) {
  clearReturnPill();
  returnPill = document.createElement('button');
  returnPill.className = 'iw-return';
  returnPill.innerHTML = `${icon('chevL', 14)}<span>回到刚才</span>`;
  returnPill.title = origin.noteTitle ? `回到《${origin.noteTitle}》` : '回到刚才的位置';
  document.body.appendChild(returnPill);
  returnPill.onclick = () => {
    clearReturnPill();
    const back = () => {
      if (origin.noteId) pvCtx?.openNote?.(origin.noteId);
      else {
        // 回程要把"刚才为了过去而打开的抽屉"收掉，否则还停在那一页
        if (document.querySelector('#overlay.open')) closeSheet(true);
        window.scrollTo({ top: origin.scrollY || 0, behavior: 'auto' });
      }
    };
    if ((location.hash || '#/') !== origin.hash) {
      location.hash = origin.hash;
      setTimeout(back, 180);
    } else back();
  };
  setTimeout(() => {
    if (!returnPill) return;
    returnPill.classList.add('mini');
  }, 6000);
}

function enterFull(rec) {
  const origin = rec.origin;
  closeInstant();
  if (document.querySelector('#overlay.open')) closeSheet(true);
  const { kind, id } = rec;
  if (kind === 'note') pvCtx?.openNote?.(id, {
    fromNote: origin.noteId ? { id: origin.noteId, title: origin.noteTitle } : null,
    highlight: rec.hitText || '',
  });
  else if (kind === 'journal') pvCtx?.goJournal?.(id);
  else if (kind === 'shelf') pvCtx?.openShelf?.(id);
  else if (kind === 'sticker') {
    const [bid, sid] = String(id).split('/');
    if (bid && sid) pvCtx?.openSticker?.(bid, sid);
  }
  // 换路由的那几种：hashchange 会在导航后异步触发一次"清掉旧的返回钮"，
  // 所以等它闹完再挂，否则刚建好就被自己清掉了（笔记不换路由，可以直接挂）。
  if (kind === 'note') showReturnPill(origin);
  else setTimeout(() => { if (!iwStack.length) showReturnPill(origin); }, 120);
}

/* ============================== 启动 ============================== */

export function initPreview(ctx) {
  pvCtx = ctx;
  if (initPreview.done) return;
  initPreview.done = true;
  document.addEventListener('pointerover', onOver, true);
  document.addEventListener('pointerout', onOut, true);
  window.addEventListener('scroll', () => hideTip(false), true);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (iwStack.length) { e.stopPropagation(); closeInstant(); }
      else hideTip(false);
    }
  }, true);
  window.addEventListener('hashchange', () => { clearReturnPill(); closeAllInstant(); });
}
