// media.js — 本地压缩后再存，图片永远不会离开这台设备
const MAX_EDGE = 1100;
const QUALITY = 0.68;

function loadBitmap(file) {
  if (window.createImageBitmap) {
    return createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => loadViaImg(file));
  }
  return loadViaImg(file);
}

function loadViaImg(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('这张图读不出来')); };
    img.src = url;
  });
}

/** Shrink to a sane edge length and re-encode as JPEG. Returns a data URL. */
export async function compressImage(file, { max = MAX_EDGE, quality = QUALITY } = {}) {
  if (!file || !/^image\//.test(file.type)) throw new Error('不是图片文件');
  const src = await loadBitmap(file);
  const sw = src.width || src.naturalWidth;
  const sh = src.height || src.naturalHeight;
  const scale = Math.min(1, max / Math.max(sw, sh));
  const w = Math.max(1, Math.round(sw * scale));
  const h = Math.max(1, Math.round(sh * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(src, 0, 0, w, h);
  src.close?.();
  return canvas.toDataURL('image/jpeg', quality);
}

/** Square-cropped, small — for the avatar. */
export async function compressSquare(file, { size = 168, quality = 0.82 } = {}) {
  if (!file || !/^image\//.test(file.type)) throw new Error('不是图片文件');
  const src = await loadBitmap(file);
  const sw = src.width || src.naturalWidth;
  const sh = src.height || src.naturalHeight;
  const edge = Math.min(sw, sh);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, size, size);
  ctx.drawImage(src, (sw - edge) / 2, (sh - edge) / 2, edge, edge, 0, 0, size, size);
  src.close?.();
  return canvas.toDataURL('image/jpeg', quality);
}

/** 2:3 的封面：居中裁一刀，长边不超过 400×600，存进 vault 也不心疼。 */
export async function compressCover(file, { w = 400, h = 600, quality = 0.78 } = {}) {
  if (!file || !/^image\//.test(file.type)) throw new Error('不是图片文件');
  const src = await loadBitmap(file);
  const sw = src.width || src.naturalWidth;
  const sh = src.height || src.naturalHeight;
  const target = w / h;
  let cw = sw;
  let ch = sh;
  if (sw / sh > target) cw = Math.round(sh * target);
  else ch = Math.round(sw / target);
  const sx = Math.round((sw - cw) / 2);
  const sy = Math.round((sh - ch) / 2);

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(src, sx, sy, cw, ch, 0, 0, w, h);
  src.close?.();
  return canvas.toDataURL('image/jpeg', quality);
}

export function pickCover() {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.style.display = 'none';
    document.body.appendChild(input);
    const done = (v) => { input.remove(); resolve(v); };
    input.onchange = async () => {
      const f = input.files && input.files[0];
      if (!f) return done(null);
      try { done(await compressCover(f)); } catch (e) { done(null); }
    };
    input.click();
  });
}

export function pickAvatar() {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.style.display = 'none';
    document.body.appendChild(input);
    const done = (v) => { input.remove(); resolve(v); };
    input.onchange = async () => {
      const f = input.files && input.files[0];
      if (!f) return done(null);
      try { done(await compressSquare(f)); } catch (e) { done(null); }
    };
    input.click();
  });
}

/** Open the OS file picker and resolve with a compressed data URL (or null). */
export function pickImage(opts) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.style.display = 'none';
    document.body.appendChild(input);
    const done = (v) => { input.remove(); resolve(v); };
    input.onchange = async () => {
      const f = input.files && input.files[0];
      if (!f) return done(null);
      try { done(await compressImage(f, opts)); } catch (e) { done(null); }
    };
    input.click();
  });
}

export const approxBytes = (str) => new Blob([str]).size;
export const kb = (bytes) => `${(bytes / 1024).toFixed(0)} KB`;
