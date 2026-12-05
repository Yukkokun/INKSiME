// store.js — session, vault, CRUD and the encrypted sync loop.
import { deriveKey, encryptJSON, decryptJSON, randomB64, uidFor, ITER, SCHEME } from './crypto.js';
import { idbGet, idbSet, idbDel } from './idb.js';
import { MemoryBackend } from './backend.js';
import { demoVault, demoBoard } from './demo.js';
import { uid, todayISO, addDays, isoOf, parseISO, debounce, sealMs } from './utils.js';

export const COLLECTIONS = ['notes', 'todos', 'journal', 'habits', 'ledger', 'shelf'];

export const S = {
  backend: null,
  backendId: '',
  account: null,      // { uid, username, displayName, salt, iters, createdAt }
  key: null,          // CryptoKey (non-extractable)
  vault: null,
  remoteSha: null,
  dirty: false,
  syncing: false,
  pending: false,
  lastSyncAt: 0,
  error: null,
  ready: false,
  guest: false,
};

/** Guest mode: a real, fully interactive app whose storage is a Map in this tab. */
export async function startGuest() {
  const be = new MemoryBackend();
  S.backend = be;
  S.backendId = 'guest';
  // an ephemeral key so every code path (encrypt / sync) behaves exactly as usual
  S.key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  S.account = {
    uid: 'guest',
    username: 'guest',
    displayName: '访客',
    createdAt: Date.now(),
    guest: true,
  };
  S.vault = demoVault();
  // seed one board file so the canvas has something to show
  const demo = demoBoard();
  S.vault.boards = [demo.meta];
  await be.putFile(boardPath('guest', demo.meta.id), JSON.stringify(
    await encryptJSON(S.key, { v: 1, stickers: demo.stickers, links: demo.links || [] })
  ));
  S.remoteSha = null;
  S.guest = true;
  S.dirty = false;
  S.error = null;
  S.ready = true;
  S.lastSyncAt = Date.now();
  emit('ready');
}

/* ---------- events ---------- */
const subs = new Set();
export function subscribe(fn) { subs.add(fn); return () => subs.delete(fn); }
export function emit(evt = 'change') { for (const fn of subs) { try { fn(evt); } catch (e) { console.error(e); } } }

/* ---------- paths ---------- */
export const accountPath = (uidStr) => `inksime/accounts/${uidStr}.json`;
export const dataPath = (uidStr) => `inksime/data/${uidStr}.enc`;

/* ---------- vault ---------- */
function emptyVault(username, displayName) {
  const now = Date.now();
  return {
    v: 1,
    createdAt: now,
    updatedAt: now,
    profile: { username, displayName: displayName || username },
    settings: { theme: 'light', weekStart: 1, sound: true, soundVol: 0.75, soundTouch: 'std', soundWrite: false, unsealRitual: true },
    notes: [], todos: [], journal: [], habits: [], ledger: [], shelf: [],
    boards: [],
    restDays: {},
    digests: {},
    trash: {},
  };
}

function normalize(v) {
  v = v || {};
  v.v = v.v || 1;
  v.createdAt = v.createdAt || Date.now();
  v.updatedAt = v.updatedAt || Date.now();
  v.profile = v.profile || { username: 'you', displayName: 'you' };
  v.settings = Object.assign({ theme: 'light', weekStart: 1, sound: true, soundVol: 0.75, soundTouch: 'std', soundWrite: false, unsealRitual: true }, v.settings || {});
  v.trash = v.trash || {};
  for (const c of COLLECTIONS) if (!Array.isArray(v[c])) v[c] = [];
  if (!Array.isArray(v.boards)) v.boards = [];
  if (!v.restDays || typeof v.restDays !== 'object') v.restDays = {};
  if (v.profile && typeof v.profile.avatar !== 'string') delete v.profile.avatar;
  if (!v.digests || typeof v.digests !== 'object') v.digests = {};
  return v;
}

export const list = (coll) => (S.vault ? S.vault[coll] || [] : []);

/* ---------- 时间胶囊：封存到某个时刻之前不可见 ----------
   sealedUntil 可以是 'YYYY-MM-DD'（旧数据，按当天 00:00 算）
   也可以是 'YYYY-MM-DDTHH:mm:ss'（精确到秒）。
   ------------------------------------------------------------------ */
export const isSealed = (n) => !!n && !!n.sealedUntil && sealMs(n.sealedUntil) > Date.now();
export const visibleNotes = () => list('notes').filter((n) => !isSealed(n));
export const sealedNotes = () => list('notes').filter(isSealed);

/** 还没拆封的胶囊，按到期时间从近到远。 */
export function capsuleList() {
  return list('notes')
    .filter((n) => n.sealedUntil)
    .sort((a, b) => sealMs(a.sealedUntil) - sealMs(b.sealedUntil));
}

/** 到期但还没拆的。 */
export const readyCapsules = () => capsuleList().filter((n) => !isSealed(n) && !n.unsealedAt);

/**
 * 一条记录"发生"的时刻（毫秒）。优先级：at → date+time → createdAt。
 * 统计和日历都用它，所以时间和地点的补充字段会自动汇进全局视图。
 */
export function whenMs(r) {
  if (!r) return 0;
  if (r.at) {
    const d = new Date(r.at);
    if (!Number.isNaN(d.getTime())) return d.getTime();
  }
  if (r.date) {
    const t = r.time ? String(r.time).slice(0, 8) : '00:00:00';
    const d = new Date(`${r.date}T${t}`);
    if (!Number.isNaN(d.getTime())) return d.getTime();
  }
  return r.createdAt || r.updatedAt || 0;
}

/** 头像只接受 data:image，避免属性注入。 */
export function setAvatar(dataUrl) {
  if (!S.vault) return;
  if (dataUrl && !/^data:image\/(png|jpeg|jpg|webp);base64,/.test(dataUrl)) return;
  S.vault.profile = S.vault.profile || {};
  if (dataUrl) S.vault.profile.avatar = dataUrl;
  else delete S.vault.profile.avatar;
  touch();
}

/* ---------- 休息日：不算断更 ---------- */
export const isRest = (date = todayISO()) => !!(S.vault && S.vault.restDays && S.vault.restDays[date]);
export function toggleRest(date = todayISO()) {
  S.vault.restDays = S.vault.restDays || {};
  if (S.vault.restDays[date]) delete S.vault.restDays[date];
  else S.vault.restDays[date] = 1;
  touch();
  return isRest(date);
}
export const find = (coll, id) => list(coll).find((r) => r.id === id) || null;
export const byRev = (a, b) => (b.rev || b.updatedAt || 0) - (a.rev || a.updatedAt || 0);

export function makeRecord(coll, data) {
  const now = Date.now();
  return {
    id: data.id || uid(),
    ...data,
    createdAt: data.createdAt || now,
    updatedAt: now,
    rev: now * 1000 + Math.floor(Math.random() * 999),
  };
}

export function put(coll, rec) {
  const arr = S.vault[coll];
  const now = Date.now();
  const i = arr.findIndex((r) => r.id === rec.id);
  const next = { ...rec, updatedAt: now, rev: now * 1000 + Math.floor(Math.random() * 999) };
  if (i < 0) {
    next.createdAt = rec.createdAt || now;
    arr.push(next);
  } else {
    arr[i] = next;
  }
  if (next.id && S.vault.trash[next.id]) delete S.vault.trash[next.id];
  touch();
  return next;
}

export function remove(coll, id) {
  const arr = S.vault[coll];
  const i = arr.findIndex((r) => r.id === id);
  if (i > -1) arr.splice(i, 1);
  S.vault.trash[id] = Date.now();
  touch();
}

export function touch() {
  S.vault.updatedAt = Date.now();
  S.dirty = true;
  emit('dirty');
  scheduleSave();
}

export function saveSettings(patch) {
  S.vault.settings = { ...S.vault.settings, ...patch };
  touch();
}

/* ---------- merge (last-writer-wins per record, with tombstones) ---------- */
function mergeList(a = [], b = [], trash = {}) {
  const m = new Map();
  for (const r of a) m.set(r.id, r);
  for (const r of b) {
    const cur = m.get(r.id);
    if (!cur || (r.rev || 0) > (cur.rev || 0)) m.set(r.id, r);
  }
  const out = [];
  for (const r of m.values()) {
    const t = trash[r.id];
    if (t && t > (r.rev || 0) / 1000) continue;
    out.push(r);
  }
  return out;
}

function mergeVaults(local, remote) {
  const base = local.updatedAt >= remote.updatedAt ? local : remote;
  const trash = { ...(remote.trash || {}), ...(local.trash || {}) };
  const merged = { ...base, trash };
  merged.createdAt = Math.min(local.createdAt || Date.now(), remote.createdAt || Date.now());
  merged.profile = base.profile;
  merged.settings = base.settings;
  for (const c of COLLECTIONS) merged[c] = mergeList(local[c], remote[c], trash);
  merged.updatedAt = Date.now();
  return merged;
}

/* ---------- backend plumbing ---------- */
export function attachBackend(backend, backendId) {
  S.backend = backend;
  S.backendId = backendId || '';
}

async function pullVault() {
  if (!S.account) return null;
  const f = await S.backend.getFile(dataPath(S.account.uid));
  if (!f) return null;
  let parsed;
  try { parsed = JSON.parse(f.text); } catch { throw new Error('远端数据已损坏，无法解析'); }
  const vault = normalize(await decryptJSON(S.key, parsed));
  return { sha: f.sha, vault };
}

/* ---------- auth ---------- */
export async function register({ username, displayName, password, remember }) {
  if (!S.backend) throw new Error('尚未连接存储');
  const uname = String(username || '').trim();
  const uidStr = await uidFor(uname);
  const path = accountPath(uidStr);

  const existing = await S.backend.getFile(path);
  if (existing) throw new Error('这个用户名已经被占用了');

  const salt = randomB64(16);
  const key = await deriveKey(password, salt, ITER);
  const verifier = await encryptJSON(key, { uid: uidStr, username: uname, check: 'inksime' });

  // Nothing identifying goes into this file in the clear: the folder name is a
  // hash of the username, and the display name lives inside the encrypted vault.
  const account = {
    app: 'inksime',
    v: 1,
    scheme: SCHEME,
    uid: uidStr,
    salt,
    iters: ITER,
    verifier,
    createdAt: Date.now(),
  };

  const vault = emptyVault(uname, displayName);
  const payload = JSON.stringify(await encryptJSON(key, vault), null, 0);

  await S.backend.putFile(path, JSON.stringify(account, null, 2), {
    message: `inksime: create account for ${uname}`,
  });
  const putRes = await S.backend.putFile(dataPath(uidStr), payload, {
    message: `inksime: initialize vault`,
  });

  S.account = { ...account, username: uname, displayName: displayName || uname };
  S.key = key;
  S.vault = vault;
  S.remoteSha = putRes.sha;
  S.lastSyncAt = Date.now();
  S.dirty = false;
  S.ready = true;
  S.guest = false;
  S.error = null;
  if (remember) await persistSession();
  emit('ready');
}

export async function login({ username, password, remember }) {
  if (!S.backend) throw new Error('尚未连接存储');
  const uname = String(username || '').trim();
  const uidStr = await uidFor(uname);
  const f = await S.backend.getFile(accountPath(uidStr));
  if (!f) throw new Error('找不到这个账号，请确认用户名与仓库是否对应');

  let account;
  try { account = JSON.parse(f.text); } catch { throw new Error('账号文件已损坏'); }
  if (account.app !== 'inksime') throw new Error('这不是一个 INKSiME 账号文件');

  const key = await deriveKey(password, account.salt, account.iters || ITER);
  try {
    const v = await decryptJSON(key, account.verifier);
    if (!v || v.uid !== account.uid) throw new Error('bad');
  } catch {
    throw new Error('密码不正确');
  }

  S.account = account;
  S.key = key;

  let remote = null;
  try { remote = await pullVault(); } catch (e) { throw new Error('无法解密云端数据：' + e.message); }
  if (remote) {
    S.vault = remote.vault;
    S.remoteSha = remote.sha;
  } else {
    // account exists but the vault file is gone — start clean, keep the same identity
    S.vault = emptyVault(uname, '');
    S.remoteSha = null;
  }
  S.account = {
    ...account,
    username: S.vault.profile?.username || uname,
    displayName: S.vault.profile?.displayName || uname,
  };
  S.lastSyncAt = Date.now();
  S.dirty = false;
  S.ready = true;
  S.guest = false;
  S.error = null;
  if (remember) await persistSession();
  emit('ready');
}

export async function resume(session) {
  if (!session || !session.key || !S.backend) return false;
  if (session.account && session.account.guest) return false;
  if (session.backendId && session.backendId !== S.backendId) return false;
  try {
    S.account = session.account;
    S.key = session.key;
    const remote = await pullVault();
    S.vault = remote ? remote.vault : emptyVault(session.account.username || 'you', session.account.displayName || '');
    S.account = {
      ...session.account,
      username: S.vault.profile?.username || session.account.username || '',
      displayName: S.vault.profile?.displayName || session.account.displayName || '',
    };
    S.remoteSha = remote ? remote.sha : null;
    S.lastSyncAt = Date.now();
    S.dirty = false;
    S.ready = true;
    emit('ready');
    return true;
  } catch (e) {
    S.account = null;
    S.key = null;
    S.vault = null;
    S.ready = false;
    S.error = e.message;
    return false;
  }
}

async function persistSession() {
  if (S.guest) return; // never write anything to disk in guest mode
  try {
    await idbSet('session', {
      backendId: S.backendId,
      key: S.key,
      account: S.account,
      savedAt: Date.now(),
    });
  } catch (e) { console.warn('无法记住此设备', e); }
}

export async function lock({ forget = false } = {}) {
  if (!S.guest) await flush();
  if (forget) await idbDel('session');
  S.guest = false;
  S.account = null;
  S.key = null;
  S.vault = null;
  S.remoteSha = null;
  S.ready = false;
  S.dirty = false;
  S.error = null;
  emit('locked');
}

export async function changePassword(oldPw, newPw) {
  if (S.guest) throw new Error('游客模式没有密码');
  if (!S.account) throw new Error('未登录');
  const oldKey = await deriveKey(oldPw, S.account.salt, S.account.iters || ITER);
  try { await decryptJSON(oldKey, S.account.verifier); } catch { throw new Error('当前密码不正确'); }

  const salt = randomB64(16);
  const key = await deriveKey(newPw, salt, ITER);
  const verifier = await encryptJSON(key, { uid: S.account.uid, username: S.account.username, check: 'inksime' });
  const stored = {
    app: 'inksime', v: 1, scheme: SCHEME,
    uid: S.account.uid, salt, iters: ITER, verifier,
    createdAt: S.account.createdAt, updatedAt: Date.now(),
  };

  // Rotating a key means rewriting two files that must agree. Write the vault
  // first, and if the account file cannot be updated, re-encrypt the vault with
  // the old key so the user is never left with an unreadable vault.
  const accFile = await S.backend.getFile(accountPath(stored.uid));
  if (!accFile) throw new Error('账号文件丢失');

  const newVault = JSON.stringify(await encryptJSON(key, S.vault));
  let wrote = false;
  try {
    const r = await S.backend.putFile(dataPath(stored.uid), newVault, {
      sha: S.remoteSha,
      message: 'inksime: re-encrypt vault',
    });
    S.remoteSha = r.sha;
    wrote = true;

    await S.backend.putFile(accountPath(stored.uid), JSON.stringify(stored, null, 2), {
      sha: accFile.sha,
      message: 'inksime: rotate master key',
    });
  } catch (e) {
    if (wrote) {
      try {
        const rollback = JSON.stringify(await encryptJSON(oldKey, S.vault));
        const r2 = await S.backend.putFile(dataPath(stored.uid), rollback, {
          sha: S.remoteSha,
          message: 'inksime: rollback key rotation',
        });
        S.remoteSha = r2.sha;
      } catch { /* nothing more we can do offline */ }
    }
    throw new Error('更换失败，数据保持原样：' + (e.message || '网络异常'));
  }

  S.account = { ...stored, username: S.account.username, displayName: S.account.displayName };
  S.key = key;
  S.dirty = false;

  await persistSession();
  emit('sync');
}

export async function deleteRemote() {
  if (S.guest) return;
  if (!S.account) return;
  const acc = await S.backend.getFile(accountPath(S.account.uid));
  const dat = await S.backend.getFile(dataPath(S.account.uid));
  if (dat) await S.backend.deleteFile(dataPath(S.account.uid), { sha: dat.sha, message: 'inksime: delete vault' });
  if (acc) await S.backend.deleteFile(accountPath(S.account.uid), { sha: acc.sha, message: 'inksime: delete account' });
  await idbDel('session');
}

/* ---------- sync ---------- */
let timer = null;
function scheduleSave() {
  clearTimeout(timer);
  timer = setTimeout(() => { sync(); }, 1400);
}

export async function flush() {
  clearTimeout(timer);
  if (S.dirty && S.ready) await sync({ force: true });
}

const stamp = () => new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC';

export async function sync({ force = false } = {}) {
  if (!S.ready || !S.account || !S.key) return;
  if (S.guest) { S.dirty = false; return; }
  if (S.syncing) { S.pending = true; return; }
  if (!S.dirty && !force) return;

  S.syncing = true;
  S.error = null;
  emit('sync');

  try {
    S.vault.updatedAt = Date.now();
    const payload = JSON.stringify(await encryptJSON(S.key, S.vault));
    try {
      const res = await S.backend.putFile(dataPath(S.account.uid), payload, {
        sha: S.remoteSha,
        message: `inksime: sync ${stamp()}`,
      });
      S.remoteSha = res.sha;
    } catch (e) {
      if (e.status === 409 || e.status === 422) {
        const remote = await pullVault();
        if (!remote) throw e;
        S.vault = mergeVaults(S.vault, remote.vault);
        S.remoteSha = remote.sha;
        const p2 = JSON.stringify(await encryptJSON(S.key, S.vault));
        const r2 = await S.backend.putFile(dataPath(S.account.uid), p2, {
          sha: S.remoteSha,
          message: `inksime: merge ${stamp()}`,
        });
        S.remoteSha = r2.sha;
        emit('merged');
      } else {
        throw e;
      }
    }
    S.dirty = false;
    S.lastSyncAt = Date.now();
  } catch (e) {
    S.error = e.message || '同步失败';
    console.error('[inksime] sync failed', e);
  } finally {
    S.syncing = false;
    emit('sync');
    if (S.pending) { S.pending = false; sync(); }
  }
}

/* ---------- 整库离线备份（独立口令，不依赖 GitHub） ---------- */
export async function exportBundle(passphrase) {
  if (!passphrase || String(passphrase).length < 6) throw new Error('备份口令至少 6 位');
  const boards = [];
  for (const m of boardList()) {
    try {
      const b = await loadBoard(m.id, { cache: false });
      boards.push({ meta: m, stickers: b.stickers, links: b.links || [], trash: b.trash || [] });
    } catch (e) { /* 读不出的板子跳过，别让整份备份失败 */ }
  }
  const bundle = { v: 1, exportedAt: new Date().toISOString(), vault: S.vault, boards };
  const salt = randomB64(16);
  const key = await deriveKey(passphrase, salt, ITER);
  const payload = await encryptJSON(key, bundle);
  return JSON.stringify({ app: 'inksime-backup', v: 1, salt, iters: ITER, payload }, null, 0);
}

export async function importBundle(text, passphrase, { replace = false } = {}) {
  let env;
  try { env = JSON.parse(text); } catch { throw new Error('这不是一个备份文件'); }
  if (!env || env.app !== 'inksime-backup' || !env.payload) throw new Error('这不是一个 INKSiME 备份文件');
  const key = await deriveKey(passphrase, env.salt, env.iters || ITER);
  let bundle;
  try { bundle = await decryptJSON(key, env.payload); } catch { throw new Error('口令不对，或者备份文件被改过'); }
  const incoming = normalize(bundle.vault || {});
  if (!incoming.profile) throw new Error('备份内容不完整');

  if (replace) {
    for (const c of COLLECTIONS) S.vault[c] = incoming[c] || [];
    S.vault.trash = incoming.trash || {};
    S.vault.boards = [];
    boardCache.clear();
  } else {
    const trash = { ...S.vault.trash, ...(incoming.trash || {}) };
    // 恢复时，备份里存在的记录要盖过本地的删除墓碑——否则「删掉再恢复」会静默失败
    const ids = new Set();
    for (const c of COLLECTIONS) incoming[c].forEach((r) => ids.add(r.id));
    ids.forEach((id) => { delete trash[id]; });
    for (const c of COLLECTIONS) S.vault[c] = mergeList(S.vault[c], incoming[c], trash);
    S.vault.trash = trash;
  }

  let boards = 0;
  for (const b of (bundle.boards || [])) {
    const meta = b.meta || {};
    if (!meta.id) continue;
    if (!boardById(meta.id)) {
      S.vault.boards.unshift({
        id: meta.id,
        name: meta.name || '恢复的剪贴板',
        createdAt: meta.createdAt || Date.now(),
        updatedAt: Date.now(),
        count: 0,
      });
    }
    await saveBoard(meta.id, { stickers: Array.isArray(b.stickers) ? b.stickers : [], links: Array.isArray(b.links) ? b.links : [] });
    boards++;
  }
  touch();
  return {
    counts: COLLECTIONS.reduce((o, c) => (o[c] = list(c).length, o), {}),
    boards,
  };
}

/* ---------- import / export ---------- */
export function exportPayload() {
  return JSON.stringify({
    app: 'inksime-export',
    v: 1,
    exportedAt: new Date().toISOString(),
    account: { username: S.account?.username, displayName: S.account?.displayName },
    vault: S.vault,
  }, null, 2);
}

const IMPORT_MAX_BYTES = 12 * 1024 * 1024;
const IMPORT_MAX_ITEMS = 20000;

export function importPayload(text, { replace = false } = {}) {
  if (typeof text !== 'string') throw new Error('文件内容为空');
  if (text.length > IMPORT_MAX_BYTES) throw new Error('文件太大了（超过 12MB），先拆分再导入');
  let obj;
  try { obj = JSON.parse(text); } catch { throw new Error('文件不是有效的 JSON'); }
  const incoming = normalize(obj.vault || obj);
  for (const c of COLLECTIONS) {
    if (incoming[c].length > IMPORT_MAX_ITEMS) throw new Error(`「${c}」条目过多（${incoming[c].length}），拒绝导入`);
  }
  if (replace) {
    for (const c of COLLECTIONS) S.vault[c] = incoming[c] || [];
    S.vault.trash = incoming.trash || {};
  } else {
    const trash = { ...S.vault.trash, ...(incoming.trash || {}) };
    // 恢复时，备份里存在的记录要盖过本地的删除墓碑——否则「删掉再恢复」会静默失败
    const ids = new Set();
    for (const c of COLLECTIONS) incoming[c].forEach((r) => ids.add(r.id));
    ids.forEach((id) => { delete trash[id]; });
    for (const c of COLLECTIONS) S.vault[c] = mergeList(S.vault[c], incoming[c], trash);
    S.vault.trash = trash;
  }
  touch();
  return {
    counts: COLLECTIONS.reduce((o, c) => (o[c] = list(c).length, o), {}),
  };
}



/* ============================== boards (剪贴板) ==============================
   Each board is its own encrypted file, so opening the app only touches the
   small metadata list. Nothing is decrypted until a board is actually opened.
   ========================================================================== */

export const boardPath = (uidStr, boardId) => `inksime/boards/${uidStr}/${boardId}.enc`;
export const BOARD_CACHE_MAX = 2;

/** id -> { stickers, sha, at }. Bounded so a long session can't grow forever. */
export const boardCache = new Map();

/** Board metadata is tiny but structural — write it right away instead of waiting for the debounce. */
function flushMeta() {
  if (!S.ready || !S.account) return;
  sync({ force: true }).catch(() => {});
}

export function boardList() {
  return (S.vault && S.vault.boards) || [];
}

export function boardById(id) {
  return boardList().find((b) => b.id === id) || null;
}

export function createBoard(name = '未命名剪贴板') {
  const now = Date.now();
  const b = { id: uid(), name: String(name).slice(0, 40) || '未命名剪贴板', createdAt: now, updatedAt: now, count: 0 };
  S.vault.boards.unshift(b);
  touch();
  flushMeta();
  return b;
}

export function renameBoard(id, name) {
  const b = boardById(id);
  if (!b) return;
  b.name = String(name).slice(0, 40) || '未命名剪贴板';
  b.updatedAt = Date.now();
  touch();
  flushMeta();
}

export async function deleteBoard(id) {
  const i = boardList().findIndex((b) => b.id === id);
  if (i < 0) return;
  boardList().splice(i, 1);
  boardCache.delete(id);
  touch();
  flushMeta();
  if (!S.account) return;
  try {
    const f = await S.backend.getFile(boardPath(S.account.uid, id));
    if (f) await S.backend.deleteFile(boardPath(S.account.uid, id), { sha: f.sha, message: 'inksime: delete board' });
  } catch (e) {
    console.warn('[inksime] board file delete failed', e);
  }
}

function trimCache() {
  while (boardCache.size > BOARD_CACHE_MAX) {
    let oldestKey = null;
    let oldestAt = Infinity;
    for (const [k, v] of boardCache) {
      if (v.at < oldestAt) { oldestAt = v.at; oldestKey = k; }
    }
    if (oldestKey == null) break;
    boardCache.delete(oldestKey);
  }
}

export async function loadBoard(id, { cache = true } = {}) {
  if (cache && boardCache.has(id)) {
    const hit = boardCache.get(id);
    hit.at = Date.now();
    return hit;
  }
  if (!S.account) return { stickers: [], links: [], trash: [], sha: null, at: Date.now() };

  const f = await S.backend.getFile(boardPath(S.account.uid, id));
  let stickers = [];
  let links = [];
  let trash = [];
  let bg = 'dots';
  let grid = 0;
  let log = [];
  const extra = { groups: [], marks: [], snaps: [], stampWords: [], order: [], rules: [] };
  let orderOn = true;
  let inbox = null;
  let autoArchive = 0;
  if (f) {
    const dec = await decryptJSON(S.key, JSON.parse(f.text));
    stickers = Array.isArray(dec.stickers) ? dec.stickers : [];
    links = Array.isArray(dec.links) ? dec.links : [];
    trash = Array.isArray(dec.trash) ? dec.trash : [];
    bg = dec.bg || 'dots';
    grid = Number(dec.grid) || 0;
    log = Array.isArray(dec.log) ? dec.log : [];
    for (const k of Object.keys(extra)) extra[k] = Array.isArray(dec[k]) ? dec[k] : [];
    orderOn = dec.orderOn !== false;
    inbox = dec.inbox && dec.inbox.w ? dec.inbox : null;
    autoArchive = Number(dec.autoArchive) || 0;
  }
  const entry = { stickers, links, trash, bg, grid, log, ...extra, orderOn, inbox, autoArchive, sha: f ? f.sha : null, at: Date.now() };
  if (cache) {
    boardCache.set(id, entry);
    trimCache();
  }
  return entry;
}

const boardTimers = new Map();

export function scheduleBoardSave(id, payload) {
  clearTimeout(boardTimers.get(id));
  boardTimers.set(id, setTimeout(() => {
    boardTimers.delete(id);
    saveBoard(id, payload).catch((e) => {
      S.error = e.message || '剪贴板保存失败';
      emit('sync');
    });
  }, 700));
}

export async function flushBoard(id) {
  const t = boardTimers.get(id);
  if (!t) return;
  clearTimeout(t);
  boardTimers.delete(id);
  const cached = boardCache.get(id);
  if (cached) await saveBoard(id, { stickers: cached.stickers, links: cached.links || [], trash: cached.trash || [] }).catch(() => {});
}

/** 板子的小缩略图：只存纸色和位置，不存内容，几十个字节就能让列表页像真的。 */
function previewOf(stickers) {
  const arr = (stickers || []).filter((s) => s && !s.hidden);
  if (!arr.length) return [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const s of arr) {
    minX = Math.min(minX, s.x || 0);
    minY = Math.min(minY, s.y || 0);
    maxX = Math.max(maxX, (s.x || 0) + (s.w || 1));
    maxY = Math.max(maxY, (s.y || 0) + (s.h || 1));
  }
  const w = Math.max(1, maxX - minX);
  const h = Math.max(1, maxY - minY);
  const pick = arr.length <= 6 ? arr : arr.slice(-6);
  return pick.map((s) => ({
    x: Math.round(((s.x - minX) / w) * 100),
    y: Math.round(((s.y - minY) / h) * 100),
    w: Math.max(8, Math.round((Math.min(s.w, w) / w) * 100)),
    h: Math.max(8, Math.round((Math.min(s.h, h) / h) * 100)),
    r: Math.round(s.rot || 0),
    p: s.paper || 'yellow',
  }));
}

export async function saveBoard(id, data) {
  if (!S.account) return;
  const stickers = Array.isArray(data) ? data : (data && data.stickers) || [];
  const links = Array.isArray(data && data.links) ? data.links : [];
  const prev = boardCache.get(id);
  // 没传 trash 时沿用上一次的，免得调用方漏字段就把回收站清空了
  const trash = Array.isArray(data && data.trash) ? data.trash : ((prev && prev.trash) || []);
  const bg = (data && data.bg) || (prev && prev.bg) || 'dots';
  const grid = Number((data && data.grid) || (prev && prev.grid) || 0);
  // 改动记录（commit log）跟着板子一起存：每条只留 before 快照，图片字段被剔掉
  const log = Array.isArray(data && data.log) ? data.log : ((prev && prev.log) || []);
  // 这几样是板子级的附加结构：分组框、视角书签、版本快照、自定义印章词
  const extra = {};
  for (const k of ['groups', 'marks', 'snaps', 'stampWords', 'order', 'rules']) {
    const v = data && data[k];
    extra[k] = Array.isArray(v) ? v : ((prev && prev[k]) || []);
  }
  const orderOn = data && typeof data.orderOn === 'boolean' ? data.orderOn : ((prev && prev.orderOn) !== false);
  const inbox = data && 'inbox' in data ? (data.inbox && data.inbox.w ? data.inbox : null) : ((prev && prev.inbox) || null);
  const autoArchive = data && Number.isFinite(Number(data.autoArchive))
    ? Number(data.autoArchive)
    : ((prev && prev.autoArchive) || 0);
  const payload = JSON.stringify(await encryptJSON(S.key, {
    v: 1, stickers, links, trash, bg, grid, log, ...extra, orderOn, inbox, autoArchive, updatedAt: Date.now(),
  }));
  try {
    const res = await S.backend.putFile(boardPath(S.account.uid, id), payload, {
      sha: prev ? prev.sha : null,
      message: `inksime: board ${boardById(id)?.name || id}`,
    });
    const entry = prev || { stickers, links, trash, bg, grid, log, ...extra, sha: null, at: Date.now() };
    entry.sha = res.sha;
    entry.stickers = stickers;
    entry.links = links;
    entry.trash = trash;
    entry.bg = bg;
    entry.grid = grid;
    entry.log = log;
    Object.assign(entry, extra);
    entry.orderOn = orderOn;
    entry.inbox = inbox;
    entry.autoArchive = autoArchive;
    entry.at = Date.now();
    boardCache.set(id, entry);
    trimCache();
  } catch (e) {
    if (e.status === 409) throw new Error('这个剪贴板在别处被改过，请重新打开');
    throw e;
  }
  const meta = boardById(id);
  if (meta) {
    meta.count = stickers.length;
    meta.preview = previewOf(stickers);
    meta.updatedAt = Date.now();
    S.vault.updatedAt = Date.now();
    S.dirty = true;
    scheduleSave();
    emit('sync');
  }
}

/* ---- export / import (boards included, fetched on demand) ---- */
export async function exportAll() {
  const boards = [];
  for (const m of boardList()) {
    try {
      const b = await loadBoard(m.id, { cache: false });
      boards.push({ meta: m, stickers: b.stickers, links: b.links || [] });
    } catch (e) { /* unreadable board: skip rather than fail the whole export */ }
  }
  return JSON.stringify({
    app: 'inksime-export',
    v: 2,
    exportedAt: new Date().toISOString(),
    account: { username: S.account?.username, displayName: S.account?.displayName },
    vault: S.vault,
    boards,
  }, null, 2);
}

export async function importAll(text) {
  let obj;
  try { obj = JSON.parse(text); } catch { throw new Error('文件不是有效的 JSON'); }
  const result = importPayload(text, { replace: false });
  if (Array.isArray(obj.boards)) {
    for (const b of obj.boards) {
      const meta = b.meta || {};
      if (!meta.id) continue;
      let existing = boardById(meta.id);
      if (!existing) {
        existing = { id: meta.id, name: meta.name || '导入的剪贴板', createdAt: meta.createdAt || Date.now(), updatedAt: Date.now(), count: 0 };
        S.vault.boards.unshift(existing);
      }
      await saveBoard(meta.id, { stickers: Array.isArray(b.stickers) ? b.stickers : [], links: Array.isArray(b.links) ? b.links : [], trash: Array.isArray(b.trash) ? b.trash : [] });
    }
    touch();
  }
  return result;
}

/* ---------- derived helpers used by views ---------- */
export const openTodos = () => list('todos').filter((t) => t.status !== 'done');

export function journalFor(date) {
  return list('journal').find((j) => j.date === date) || null;
}

export function upsertJournal(date, patch) {
  const cur = journalFor(date);
  if (cur) return put('journal', { ...cur, ...patch });
  return put('journal', makeRecord('journal', { date, body: '', mood: 0, ...patch }));
}

/** Next date for a repeating todo. */
export function nextDue(iso, repeat) {
  if (repeat === 'daily') return addDays(iso, 1);
  if (repeat === 'weekly') return addDays(iso, 7);
  if (repeat === 'monthly') {
    const d = parseISO(iso);
    const day = d.getDate();
    d.setMonth(d.getMonth() + 1);
    if (d.getDate() < day) d.setDate(0); // 31 号 → 下月最后一天
    return isoOf(d);
  }
  return iso;
}

/** Tick or untick a todo; ticking a repeating one queues its next occurrence. */
export function completeTodo(id) {
  const t = find('todos', id);
  if (!t) return null;
  if (t.status === 'done') return put('todos', { ...t, status: 'todo', doneAt: null });

  const doneAt = Date.now();
  const done = put('todos', { ...t, status: 'done', doneAt });
  if (!t.repeat) return done;

  const fresh = put('todos', makeRecord('todos', {
    title: t.title,
    note: t.note || '',
    priority: t.priority || 0,
    due: nextDue(t.due || todayISO(), t.repeat),
    status: 'todo',
    repeat: t.repeat,
    spawnedFrom: t.id,
  }));
  // the finished instance stops repeating, otherwise unticking would double up
  put('todos', { ...done, repeat: '' });
  return fresh;
}

export function toggleHabitToday(habitId, date = todayISO()) {
  const h = find('habits', habitId);
  if (!h) return null;
  const hist = { ...(h.history || {}) };
  if (hist[date]) delete hist[date];
  // 记下打卡的时刻（毫秒）。旧数据里的 `1` 仍然是"已打卡"，所以两种都能读。
  else hist[date] = { at: Date.now(), date };
  return put('habits', { ...h, history: hist });
}

/** 某个打卡项在某一周（以周一为起点）里完成了几次。 */
export function habitWeekCount(h, iso = todayISO()) {
  const d = parseISO(iso);
  const dow = (d.getDay() + 6) % 7;        // 周一 = 0
  const start = addDays(iso, -dow);
  let n = 0;
  for (let i = 0; i < 7; i++) if ((h.history || {})[addDays(start, i)]) n++;
  return n;
}

/** 这个月打卡最多的那一天？给统计用的简单聚合。 */
export function habitMonthStreak(h, ym) {
  const days = Object.keys(h.history || {}).filter((d) => d.startsWith(ym)).sort();
  let best = 0, run = 0, prev = null;
  for (const d of days) {
    run = prev && addDays(prev, 1) === d ? run + 1 : 1;
    if (run > best) best = run;
    prev = d;
  }
  return best;
}

export function habitStreak(h) {
  const hist = h.history || {};
  let n = 0;
  let d = todayISO();
  if (!hist[d]) d = new Date(Date.now() - 86400000);
  // walk backwards
  let cursor = d instanceof Date ? new Date(d) : new Date();
  cursor.setHours(0, 0, 0, 0);
  const iso = (dt) => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  while (hist[iso(cursor)]) {
    n++;
    cursor.setDate(cursor.getDate() - 1);
  }
  return n;
}

export function habitLongest(h) {
  const days = Object.keys(h.history || {}).sort();
  let best = 0;
  let run = 0;
  let prev = null;
  for (const d of days) {
    run = prev && addDays(prev, 1) === d ? run + 1 : 1;
    if (run > best) best = run;
    prev = d;
  }
  return best;
}

export function habitMonthCount(h, ym) {
  return Object.keys(h.history || {}).filter((d) => d.startsWith(ym)).length;
}

export function todayHabitRate() {
  const hs = list('habits');
  if (!hs.length) return { done: 0, total: 0 };
  const d = todayISO();
  return { done: hs.filter((h) => (h.history || {})[d]).length, total: hs.length };
}
