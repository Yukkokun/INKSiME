// store.js — session, vault, CRUD and the encrypted sync loop.
import { deriveKey, encryptJSON, decryptJSON, randomB64, uidFor, ITER, SCHEME } from './crypto.js';
import { idbGet, idbSet, idbDel } from './idb.js';
import { MemoryBackend } from './backend.js';
import { demoVault, demoBoard } from './demo.js';
import { uid, todayISO, addDays, isoOf, parseISO, debounce, sealMs } from './utils.js';

export const COLLECTIONS = ['notes', 'todos', 'journal', 'habits', 'ledger', 'shelf', 'accounts', 'recurring', 'checkins'];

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
  S.vault = normalize(demoVault());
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
    accounts: [], recurring: [], checkins: [],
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
/** 子任务进度：没有子任务时返回 null，免得调用方把 0/0 画出来。 */
export function todoProgress(t) {
  const subs = Array.isArray(t && t.subtasks) ? t.subtasks : [];
  if (!subs.length) return null;
  return { done: subs.filter((s) => s && s.done).length, total: subs.length };
}

/** 勾 / 取消一个子项。父项是否跟着完成由界面决定（要问实际用时），这里只改结构。 */
export function toggleSubtask(todoId, subId) {
  const t = find('todos', todoId);
  if (!t) return null;
  const subs = (t.subtasks || []).map((s) => (s.id === subId ? { ...s, done: !s.done } : s));
  return put('todos', { ...t, subtasks: subs });
}

export function completeTodo(id, { actual = null } = {}) {
  const t = find('todos', id);
  if (!t) return null;
  if (t.status === 'done') return put('todos', { ...t, status: 'todo', doneAt: null });

  // 有子任务就必须先把它们做完：界面会把勾选框锁住，这里再兜一层。
  const prog = todoProgress(t);
  if (prog && prog.done < prog.total) return null;

  const doneAt = Date.now();
  const patch = { ...t, status: 'done', doneAt };
  if (actual != null && Number.isFinite(Number(actual))) patch.actual = Math.max(0, Math.round(Number(actual)));
  const done = put('todos', patch);
  if (!t.repeat) return done;

  const fresh = put('todos', makeRecord('todos', {
    title: t.title,
    note: t.note || '',
    priority: t.priority || 0,
    due: nextDue(t.due || todayISO(), t.repeat),
    status: 'todo',
    repeat: t.repeat,
    est: t.est || 0,
    subtasks: (t.subtasks || []).map((s) => ({ ...s, id: uid(), done: false })),
    spawnedFrom: t.id,
  }));
  // the finished instance stops repeating, otherwise unticking would double up
  put('todos', { ...done, repeat: '' });
  return fresh;
}

/* ---------- 打卡：每天一次 / 一天计数 / 每 N 天一次 ---------- */
export const habitMode = (h) => (h && h.mode) || 'daily';
export const habitTarget = (h) => Math.max(1, Math.round(Number(h && h.target) || 1));

export function habitCountOn(h, date) {
  const v = (h.history || {})[date];
  if (!v) return 0;
  if (typeof v === 'number') return Math.max(0, Math.round(v));
  return Math.max(0, Math.round(Number(v.n) || 1));
}

export function habitDoneOn(h, date) {
  if (!(h.history || {})[date]) return false;
  return habitMode(h) === 'count' ? habitCountOn(h, date) >= habitTarget(h) : true;
}

/** 间隔型：这一天该不该做。之前的最后一天 + every <= 这一天。 */
export function habitDueOn(h, date = todayISO()) {
  if (habitMode(h) !== 'interval') return true;
  const hist = h.history || {};
  if (hist[date]) return true;
  const every = Math.max(1, Math.round(Number(h.every) || 3));
  const prior = Object.keys(hist).filter((d) => d < date && habitCountOn(h, d) > 0).sort().pop();
  if (!prior) return true;
  return addDays(prior, every) <= date;
}

export function habitNextDue(h, date = todayISO()) {
  if (habitMode(h) !== 'interval') return date;
  const hist = h.history || {};
  const every = Math.max(1, Math.round(Number(h.every) || 3));
  const prior = Object.keys(hist).filter((d) => d <= date && habitCountOn(h, d) > 0).sort().pop();
  if (!prior) return date;
  const next = addDays(prior, every);
  return next < date ? date : next;
}

/** 点一下格子：计数型补满，其余类型切换。 */
export function toggleHabitToday(habitId, date = todayISO()) {
  const h = find('habits', habitId);
  if (!h) return null;
  const hist = { ...(h.history || {}) };
  if (hist[date]) delete hist[date];
  else hist[date] = habitMode(h) === 'count' ? { n: habitTarget(h), at: Date.now(), date } : { at: Date.now(), date };
  return put('habits', { ...h, history: hist });
}

/** +1 / -1。计数型专用，允许超过目标（超出的部分照实记）。 */
export function bumpHabitToday(habitId, delta = 1, date = todayISO()) {
  const h = find('habits', habitId);
  if (!h) return null;
  const hist = { ...(h.history || {}) };
  const n = Math.max(0, Math.min(99, habitCountOn(h, date) + Number(delta || 0)));
  if (n <= 0) delete hist[date];
  else hist[date] = { n, at: Date.now(), date };
  return put('habits', { ...h, history: hist });
}

/** 某个打卡项在某一周（以周一为起点）里完成了几次。 */
export function habitWeekCount(h, iso = todayISO()) {
  const d = parseISO(iso);
  const dow = (d.getDay() + 6) % 7;        // 周一 = 0
  const start = addDays(iso, -dow);
  let n = 0;
  for (let i = 0; i < 7; i++) if (habitDoneOn(h, addDays(start, i))) n++;
  return n;
}

/** 这个月最长的一次连续。 */
export function habitMonthStreak(h, ym) {
  const days = Object.keys(h.history || {}).filter((d) => d.startsWith(ym) && habitDoneOn(h, d)).sort();
  let best = 0, run = 0, prev = null;
  for (const d of days) {
    run = prev && addDays(prev, 1) === d ? run + 1 : 1;
    if (run > best) best = run;
    prev = d;
  }
  return best;
}

export function habitStreak(h) {
  const mode = habitMode(h);
  const today = todayISO();
  if (mode === 'interval') {
    const days = Object.keys(h.history || {}).filter((d) => habitCountOn(h, d) > 0).sort();
    if (!days.length) return 0;
    const every = Math.max(1, Math.round(Number(h.every) || 3));
    const last = days[days.length - 1];
    if (today > addDays(last, every)) return 0;   // 已经拖过一整个间隔，算断了
    let n = 1;
    for (let i = days.length - 1; i > 0; i--) {
      if (days[i] <= addDays(days[i - 1], every)) n++;
      else break;
    }
    return n;
  }
  let n = 0;
  let d = today;
  const kept = (iso) => habitDoneOn(h, iso) || !!skipOf(h, iso);
  if (!kept(d)) d = addDays(d, -1);
  while (kept(d)) {
    if (habitDoneOn(h, d)) n++;
    d = addDays(d, -1);
  }
  return n;
}

/** 这一天有没有写"为什么断"：sick / travel / forgot */
export const skipOf = (h, iso) => String(((h && h.skips) || {})[iso] || '');

/** 给某一天写/清一个原因。写了不算打卡，但连续天数不会断在这里。 */
export function setHabitSkip(habitId, iso, reason) {
  const h = find('habits', habitId);
  if (!h) return null;
  const skips = { ...(h.skips || {}) };
  if (reason) skips[iso] = reason; else delete skips[iso];
  return put('habits', { ...h, skips });
}

export function habitLongest(h) {
  const mode = habitMode(h);
  const days = Object.keys(h.history || {}).filter((d) => (mode === 'count' ? habitDoneOn(h, d) : habitCountOn(h, d) > 0)).sort();
  if (!days.length) return 0;
  if (mode === 'interval') {
    const every = Math.max(1, Math.round(Number(h.every) || 3));
    let best = 1, run = 1;
    for (let i = 1; i < days.length; i++) {
      run = days[i] <= addDays(days[i - 1], every) ? run + 1 : 1;
      if (run > best) best = run;
    }
    return best;
  }
  let best = 0, run = 0, prev = null;
  for (const d of days) {
    run = prev && addDays(prev, 1) === d ? run + 1 : 1;
    if (run > best) best = run;
    prev = d;
  }
  return best;
}

export function habitMonthCount(h, ym) {
  return Object.keys(h.history || {}).filter((d) => d.startsWith(ym) && habitDoneOn(h, d)).length;
}

export function todayHabitRate() {
  const hs = list('habits');
  if (!hs.length) return { done: 0, total: 0 };
  const d = todayISO();
  const due = hs.filter((h) => habitDueOn(h, d));
  return { done: due.filter((h) => habitDoneOn(h, d)).length, total: due.length };
}

/* ---------- 账户与定期账单 ---------- */
/** 加月份时保留"几号"，遇到短月自动落到月末（1/31 + 1 月 = 2/28）。 */
export function addMonthsClamped(iso, n) {
  const d = parseISO(iso);
  const day = d.getDate();
  const target = new Date(d.getFullYear(), d.getMonth() + Number(n || 0), 1);
  const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(day, last));
  return isoOf(target);
}

export const activeAccounts = () => list('accounts').filter((a) => !a.archived);

/**
 * 余额是现算的，不存冗余字段：
 * 建账户时填"当时余额"和"从哪天开始算"，之后只认这一天之后的流水。
 */
export function accountBalance(a) {
  if (!a) return 0;
  let bal = Number(a.initial) || 0;
  const start = a.start || '';
  for (const e of list('ledger')) {
    if ((e.date || '') < start) continue;
    const amt = Number(e.amount) || 0;
    if (e.type === 'transfer') {
      if (e.from === a.id) bal -= amt;
      if (e.to === a.id) bal += amt;
    } else if (e.account === a.id) {
      if (e.type === 'income') bal += amt;
      else if (e.type === 'expense') bal -= amt;
    }
  }
  return bal;
}

export const accountName = (id) => (find('accounts', id) || {}).name || '';

/** 记一笔之后把余额调到实际值：差额写成一条「对账」流水，不改历史。 */
export function reconcileAccount(id, actual, date = todayISO()) {
  const a = find('accounts', id);
  if (!a) return null;
  const diff = Math.round((Number(actual) - accountBalance(a)) * 100) / 100;
  if (!diff) return null;
  return put('ledger', makeRecord('ledger', {
    date,
    type: diff > 0 ? 'income' : 'expense',
    amount: Math.abs(diff),
    category: '对账',
    note: `${a.name} 余额调整`,
    account: id,
  }));
}

export const recurringList = () => list('recurring').filter((r) => !r.archived);

export function recurringNext(r, from) {
  if (!r) return '';
  const base = from || r.next || todayISO();
  if (r.freq === 'yearly') return addMonthsClamped(base, 12);
  return addMonthsClamped(base, 1);
}

/** 到期前 days 天内（或已过期）就该出现在今日页。 */
export function recurringDue(r, iso = todayISO(), days = 3) {
  if (!r || r.archived) return false;
  if (!r.next) return false;
  return r.next <= addDays(iso, days);
}

/** 一键记一笔：写进账目，再把下一次往后推一个周期。 */
export function recordRecurring(r, { date = todayISO(), amount = null } = {}) {
  if (!r) return null;
  const amt = Math.max(0, Number(amount != null ? amount : r.amount) || 0);
  if (!amt) return null;
  const entry = put('ledger', makeRecord('ledger', {
    date,
    type: r.type === 'income' ? 'income' : 'expense',
    amount: amt,
    category: r.category || (r.type === 'income' ? '其他' : '其他'),
    note: r.note ? `${r.name} · ${r.note}` : r.name,
    pay: r.pay || '',
    account: r.account || '',
    recurring: r.id,
  }));
  const next = recurringNext(r, r.next || date);
  put('recurring', { ...r, next, lastDone: date, lastAmount: amt });
  return entry;
}

/** 订阅/房租这类：本月还剩几笔要付？给今日页与账目页共用。 */
export function recurringDueList(iso = todayISO(), days = 3) {
  return recurringList().filter((r) => recurringDue(r, iso, days))
    .sort((a, b) => (a.next < b.next ? -1 : 1));
}

/* ---------- 主动打卡：今天做了，但不在计划里 ---------- */
export const checkinList = () => list('checkins');
export const checkinsOn = (date = todayISO()) => list('checkins').filter((c) => c.date === date);

export function addCheckin(name, { date = todayISO(), note = '' } = {}) {
  const n = String(name || '').trim().slice(0, 40);
  if (!n) return null;
  return put('checkins', makeRecord('checkins', {
    name: n, date, note: String(note || '').trim().slice(0, 120), at: Date.now(),
  }));
}

export const removeCheckin = (id) => remove('checkins', id);

/** 以前做过的事：按次数排，给"主动打卡"的联想用。 */
export function checkinNameStats() {
  const m = new Map();
  for (const c of list('checkins')) {
    const cur = m.get(c.name) || { name: c.name, count: 0, last: '' };
    cur.count += 1;
    if ((c.date || '') > cur.last) cur.last = c.date || '';
    m.set(c.name, cur);
  }
  return [...m.values()].sort((a, b) => b.count - a.count || (b.last < a.last ? -1 : 1));
}
