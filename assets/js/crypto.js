// crypto.js — everything that touches secrets lives here.
// Key derivation: PBKDF2-SHA256 (310k) -> AES-256-GCM.
// The derived key is non-extractable and never leaves this device.

const TE = new TextEncoder();
const TD = new TextDecoder();
export const ITER = 310000;
export const SCHEME = 'pbkdf2-sha256/aes-256-gcm';

export function b64encode(buf) {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let bin = '';
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  }
  return btoa(bin);
}

export function b64decode(s) {
  const bin = atob(String(s).replace(/[\r\n\s]/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function randomB64(n = 16) {
  return b64encode(crypto.getRandomValues(new Uint8Array(n)));
}

export async function deriveKey(password, saltB64, iters = ITER) {
  const base = await crypto.subtle.importKey(
    'raw',
    TE.encode(String(password).normalize('NFKC')),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: b64decode(saltB64), iterations: iters, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false, // non-extractable
    ['encrypt', 'decrypt']
  );
}

export async function encryptJSON(key, obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, TE.encode(JSON.stringify(obj)));
  return { v: 1, iv: b64encode(iv), ct: b64encode(ct) };
}

export async function decryptJSON(key, payload) {
  if (!payload || !payload.iv || !payload.ct) throw new Error('加密数据格式不正确');
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64decode(payload.iv) }, key, b64decode(payload.ct));
  return JSON.parse(TD.decode(pt));
}

export async function sha256Hex(str) {
  const d = await crypto.subtle.digest('SHA-256', TE.encode(String(str)));
  return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Deterministic, non-reversible folder name for a username. */
export async function uidFor(username) {
  return (await sha256Hex('inksime:uid:v1:' + String(username).trim().toLowerCase())).slice(0, 24);
}

/** Cryptographically adequate password strength heuristic. */
export function pwScore(pw) {
  const s = String(pw || '');
  let n = 0;
  if (s.length >= 8) n++;
  if (s.length >= 12) n++;
  if (s.length >= 16) n++;
  if (/[a-z]/.test(s) && /[A-Z]/.test(s)) n++;
  if (/\d/.test(s)) n++;
  if (/[^A-Za-z0-9]/.test(s)) n++;
  return Math.min(4, Math.floor(n / 1.5));
}
