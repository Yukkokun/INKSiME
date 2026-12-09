// imgresize.js — 点一下正文里的图片，四角出现把手，拖动改宽度。
// 宽度写进 token 的 alt 位：![|320](data:...)；md 与富文本都认。

export function attachImageResize(root, { onChange } = {}) {
  if (!root) return () => {};
  let frame = null;
  let img = null;
  let drag = null;

  const rectOf = (el) => {
    const rr = root.getBoundingClientRect();
    const ir = el.getBoundingClientRect();
    return {
      left: ir.left - rr.left,
      top: ir.top - rr.top,
      width: ir.width,
      height: ir.height,
    };
  };

  const place = () => {
    if (!frame || !img || !img.isConnected) return;
    const r = rectOf(img);
    frame.style.left = `${r.left}px`;
    frame.style.top = `${r.top}px`;
    frame.style.width = `${r.width}px`;
    frame.style.height = `${r.height}px`;
    frame.querySelector('.imgr-w').textContent = `${Math.round(r.width)}px`;
  };

  const close = () => {
    if (drag) { drag = null; }
    if (frame) { frame.remove(); frame = null; }
    img = null;
  };

  const open = (target) => {
    close();
    img = target;
    frame = document.createElement('div');
    frame.className = 'imgr';
    frame.innerHTML = `
      <span class="imgr-w">${Math.round(target.getBoundingClientRect().width)}px</span>
      <i class="imgr-h nw" data-dir="nw"></i><i class="imgr-h ne" data-dir="ne"></i>
      <i class="imgr-h sw" data-dir="sw"></i><i class="imgr-h se" data-dir="se"></i>`;
    root.appendChild(frame);
    place();

    frame.querySelectorAll('.imgr-h').forEach((h) => {
      h.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!img) return;
        const dir = h.dataset.dir;
        drag = {
          dir,
          startX: e.clientX,
          startW: img.getBoundingClientRect().width,
          max: Math.max(120, root.clientWidth - 2),
        };
        h.setPointerCapture?.(e.pointerId);
        root.classList.add('imgr-busy');
      });
    });
  };

  const onClick = (e) => {
    const target = e.target.closest ? e.target.closest('img.rich-img, img') : null;
    if (!target || !root.contains(target)) { close(); return; }
    if (target.closest('.mde')) { close(); return; }
    e.preventDefault();
    open(target);
  };

  const onDown = (e) => {
    if (e.button !== 0) return;
    if (frame && frame.contains(e.target)) return;
    if (e.target && e.target.tagName === 'IMG') return;
    close();
  };

  const onMove = (e) => {
    if (!drag || !img) return;
    const dx = e.clientX - drag.startX;
    const grow = drag.dir.includes('w') ? -dx : dx;
    const w = Math.max(48, Math.min(drag.max, Math.round(drag.startW + grow)));
    img.style.width = `${w}px`;
    img.dataset.w = String(w);
    place();
  };

  const onUp = () => {
    if (!drag) return;
    drag = null;
    root.classList.remove('imgr-busy');
    if (img) root.dispatchEvent(new Event('input', { bubbles: true }));
    onChange?.();
  };

  const onScroll = () => { if (frame) place(); };
  const onKey = (e) => {
    if (e.key === 'Escape' && frame) { e.stopPropagation(); close(); }
  };

  root.addEventListener('click', onClick);
  root.addEventListener('pointerdown', onDown);
  document.addEventListener('pointermove', onMove);
  document.addEventListener('pointerup', onUp);
  document.addEventListener('scroll', onScroll, true);
  document.addEventListener('keydown', onKey, true);

  // 双击图片恢复自然宽度（去掉存下来的宽度）
  root.addEventListener('dblclick', (e) => {
    const t = e.target.closest ? e.target.closest('img') : null;
    if (!t || !root.contains(t)) return;
    delete t.dataset.w;
    t.style.width = '';
    place();
    root.dispatchEvent(new Event('input', { bubbles: true }));
    onChange?.();
  });

  return () => {
    close();
    root.removeEventListener('click', onClick);
    root.removeEventListener('pointerdown', onDown);
    root.removeEventListener('dblclick', null);
    document.removeEventListener('pointermove', onMove);
    document.removeEventListener('pointerup', onUp);
    document.removeEventListener('scroll', onScroll, true);
    document.removeEventListener('keydown', onKey, true);
    root.classList.remove('imgr-busy');
  };
}
