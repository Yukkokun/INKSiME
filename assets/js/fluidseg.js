// fluidseg.js — 分段控件：一个会滑的墨块，带果冻般的回弹。
//
// 原来的 .seg 是"哪颗按钮带 .on 哪颗自己涂黑"，切一下就是硬切，圆角也和外面那层胶囊对不上。
// 这里改成：容器里放一块 .fs-thumb，按钮透明，墨块负责移动。
// 移动用欠阻尼弹簧（会稍微冲过头再收回来），同时横向撑开一点、纵向压一点，像水被推过去。
// 不管点哪一颗，墨块都是"流"过去的，不是"跳"过去的。

const SPRING_DECAY = 7.2;
const SPRING_FREQ = 9.6;

let snapShot = null;          // 跨重渲染续上动画：旧控件被换掉前记下墨块位置

const buttonsOf = (el) => [...el.children].filter((n) => n.tagName === 'BUTTON');
const labelOf = (el) => buttonsOf(el).map((b) => (b.textContent || '').trim()).join('|');

/* 归一化的欠阻尼弹簧：0 → 1，中途最多冲过约 6%，然后收回来 */
function spring(p) {
  return 1 - Math.exp(-SPRING_DECAY * p) * Math.cos(SPRING_FREQ * p);
}

function decorate(el) {
  if (!el || el.dataset.fluid === '1') return;
  const btns = buttonsOf(el);
  if (btns.length < 2) return;              // 只有一颗的"分段"没意义
  el.dataset.fluid = '1';

  const thumb = document.createElement('i');
  thumb.className = 'fs-thumb';
  thumb.setAttribute('aria-hidden', 'true');
  el.insertBefore(thumb, el.firstChild);

  const st = { x: 0, y: 0, w: 0, h: 0, raf: 0, busy: false };
  const label = labelOf(el);

  const paint = (x, y, w, h, sy = 1) => {
    thumb.style.width = `${w}px`;
    thumb.style.height = `${h}px`;
    thumb.style.transform = `translate(${x}px, ${y}px) scaleY(${sy})`;
    st.x = x; st.y = y; st.w = w; st.h = h;
  };

  const targetOf = () => {
    const on = btns.find((b) => b.classList.contains('on'));
    if (!on) return null;
    const w = on.offsetWidth;
    if (!w) return null;
    return { x: on.offsetLeft, y: on.offsetTop, w, h: on.offsetHeight };
  };

  const snap = () => {
    const t = targetOf();
    if (!t) { thumb.style.opacity = '0'; st.w = 0; st.busy = false; return; }
    thumb.style.opacity = '1';
    paint(t.x, t.y, t.w, t.h, 1);
    st.busy = false;
  };

  const flow = (quick, from) => {
    const t = targetOf();
    if (!t) return;
    thumb.style.opacity = '1';
    const start = from && from.w ? from : { x: st.x, w: st.w };
    if (!start.w) { snap(); return; }
    if (from) paint(start.x, start.y ?? st.y, start.w, start.h ?? st.h, 1);   // 先占住原位，别闪一帧空白
    cancelAnimationFrame(st.raf);
    const dist = Math.abs(t.x - start.x) + Math.abs(t.w - start.w);
    const dur = quick ? 420 : 560;
    const swell = Math.min(15, 4 + dist * 0.14);   // 走得越远，横着撑得越多
    const t0 = performance.now();
    st.busy = true;

    const step = (now) => {
      const raw = Math.min(1, (now - t0) / dur);
      const p = spring(raw);
      const x = start.x + (t.x - start.x) * p;
      const base = start.w + (t.w - start.w) * p;
      const bulge = swell * Math.sin(Math.PI * raw) * (1 - raw * 0.5);
      const sy = 1 - 0.075 * Math.sin(Math.PI * Math.min(1, raw * 1.15));
      paint(x, t.y, Math.max(1, base + bulge), t.h, sy);
      if (raw < 1) { st.raf = requestAnimationFrame(step); return; }
      paint(t.x, t.y, t.w, t.h, 1);
      st.busy = false;
    };
    st.raf = requestAnimationFrame(step);
  };

  /* 点击：先记下墨块现在的样子（万一点完整页重渲染，新控件能接着滑），
     再让按钮自己的处理跑，最后把墨块送过去。 */
  el.addEventListener('click', (e) => {
    if (!e.target.closest('button')) return;
    const idx = btns.indexOf(e.target.closest('button'));
    snapShot = { label, at: Date.now(), x: st.x, y: st.y, w: st.w, h: st.h, idx };
    requestAnimationFrame(() => { if (el.isConnected) flow(true); });
  }, true);

  el.addEventListener('pointerdown', () => el.classList.add('fs-press'), true);
  const release = () => el.classList.remove('fs-press');
  el.addEventListener('pointerup', release, true);
  el.addEventListener('pointercancel', release, true);
  el.addEventListener('pointerleave', release, true);

  /* 代码里直接改 .on（不是用手点）时，墨块也要跟过去：
     比如「恢复一个视角书签」同时换了形态 / 计算模式，以前会留在原来那颗上。 */
  if (typeof MutationObserver !== 'undefined') {
    const watch = new MutationObserver(() => {
      if (!el.isConnected) { watch.disconnect(); return; }
      if (st.busy) return;
      const t2 = targetOf();
      if (!t2) return;
      if (Math.abs(t2.x - st.x) > 0.5 || Math.abs(t2.w - st.w) > 0.5) flow(false);
    });
    btns.forEach((b) => watch.observe(b, { attributes: true, attributeFilter: ['class'] }));
  }

  /* 首次布局 / 字体换行 / 折叠展开后重新出现：直接摆正，不播动画 */
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => {
      if (!el.isConnected) { ro.disconnect(); return; }
      if (st.busy) return;
      const t = targetOf();
      if (!t) { thumb.style.opacity = '0'; st.w = 0; return; }
      if (Math.abs(t.x - st.x) > 0.5 || Math.abs(t.w - st.w) > 0.5) snap();
    });
    ro.observe(el);
  }

  // 重渲染续动画：新控件和刚点过的那组标签一致，就从旧位置滑过去
  const reuse = snapShot && snapShot.label === label && Date.now() - snapShot.at < 900;
  const t = targetOf();
  if (reuse && t) {
    thumb.style.opacity = '1';
    st.x = snapShot.x; st.y = snapShot.y; st.w = snapShot.w; st.h = snapShot.h;
    flow(false, { x: snapShot.x, w: snapShot.w });
    snapShot = null;
  } else {
    snap();
  }
}

function scan(root) {
  if (!root || root.nodeType !== 1) return;
  if (root.matches && root.matches('.seg,.dir-seg')) decorate(root);
  if (root.querySelectorAll) root.querySelectorAll('.seg,.dir-seg').forEach(decorate);
}

let started = false;

export function initFluidSegs() {
  if (started) return;
  started = true;
  scan(document.body);

  // 页面是整块重渲染的：新出现的分段控件顺手装饰一下
  const mo = new MutationObserver((list) => {
    for (const rec of list) {
      for (const n of rec.addedNodes) if (n.nodeType === 1) scan(n);
    }
  });
  mo.observe(document.body, { childList: true, subtree: true });

  // 换窗口宽度、改阅读字号之后，墨块要重新对准
  let raf = 0;
  window.addEventListener('resize', () => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      snapShot = null;
      document.querySelectorAll('.seg[data-fluid="1"],.dir-seg[data-fluid="1"]').forEach((el) => {
        const thumb = el.querySelector('.fs-thumb');
        if (thumb) thumb.style.transition = 'none';
        const on = [...el.children].find((n) => n.tagName === 'BUTTON' && n.classList.contains('on'));
        if (thumb && on && on.offsetWidth) {
          thumb.style.width = `${on.offsetWidth}px`;
          thumb.style.height = `${on.offsetHeight}px`;
          thumb.style.transform = `translate(${on.offsetLeft}px, ${on.offsetTop}px)`;
        }
      });
    });
  });
}
