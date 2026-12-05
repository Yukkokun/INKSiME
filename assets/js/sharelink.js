// sharelink.js — 把一块板子压进一条链接里
//
//   压缩（DecompressionStream 可用时）→ PBKDF2 派生 → AES-GCM → base64url
//   口令**不放在链接里**：链接可以走群聊，口令得另外发。
//   图片太大的话不进来——图片会被换成一句"（图片）"，否则链接会长到没法贴。
//
// token 布局：[0]=是否压缩(1/0) | [1..16]=salt | [17..28]=iv | [29..]=密文

const LK_ITER = 120000;
const PW_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // 去掉了 I O 0 1

export function bytesToB64u(bytes) {
  let raw = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    raw += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(raw).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function b64uToBytes(str) {
  const s = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function makePassword() {
  const raw = crypto.getRandomValues(new Uint8Array(12));
  const chars = [...raw].map((b) => PW_ALPHABET[b % PW_ALPHABET.length]);
  return [chars.slice(0, 4), chars.slice(4, 8), chars.slice(8, 12)].map((a) => a.join('')).join('-');
}

async function derive(password, salt) {
  const base = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(String(password).toUpperCase().replace(/\s+/g, '')),
    'PBKDF2', false, ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: LK_ITER, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

async function squeeze(bytes) {
  if (typeof CompressionStream !== 'function') return null;
  try {
    const cs = new CompressionStream('deflate');
    const buf = await new Response(new Blob([bytes]).stream().pipeThrough(cs)).arrayBuffer();
    return new Uint8Array(buf);
  } catch (e) { return null; }
}

async function expand(bytes) {
  if (typeof DecompressionStream !== 'function') throw new Error('这个浏览器不支持解压，换一个浏览器试试');
  const ds = new DecompressionStream('deflate');
  const buf = await new Response(new Blob([bytes]).stream().pipeThrough(ds)).arrayBuffer();
  return new Uint8Array(buf);
}

/** 打包：返回 { token, password, size, raw } */
export async function packShare({ name, stickers, links }) {
  const list = (stickers || [])
    .filter((s) => s && !s.archivedAt)
    .map((s) => {
      const c = { ...s };
      if (c.image) { c.image = ''; c.hasImage = true; c.text = c.text || ''; }
      return c;
    });
  const payload = JSON.stringify({ v: 1, at: Date.now(), n: name || '剪贴板', s: list, l: links || [] });
  const json = new TextEncoder().encode(payload);
  const z = await squeeze(json);
  const useZ = !!z && z.length < json.length;
  const body = useZ ? z : json;

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const password = makePassword();
  const key = await derive(password, salt);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, body));

  const out = new Uint8Array(1 + 16 + 12 + ct.length);
  out[0] = useZ ? 1 : 0;
  out.set(salt, 1);
  out.set(iv, 17);
  out.set(ct, 29);
  return { token: bytesToB64u(out), password, size: out.length, raw: json.length };
}

/** 打开：token + 口令 → { name, stickers, links } */
export async function unpackShare(token, password) {
  const all = b64uToBytes(token);
  if (all.length < 30) throw new Error('这个链接不完整');
  const flag = all[0];
  const salt = all.slice(1, 17);
  const iv = all.slice(17, 29);
  const ct = all.slice(29);
  const key = await derive(password, salt);
  let plain;
  try {
    plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct));
  } catch (e) {
    throw new Error('口令不对，或者链接被截断了');
  }
  const bytes = flag === 1 ? await expand(plain) : plain;
  const data = JSON.parse(new TextDecoder().decode(bytes));
  if (!data || !Array.isArray(data.s)) throw new Error('里面的内容读不出来');
  return { name: data.n || '分享的板子', stickers: data.s, links: data.l || [] };
}
