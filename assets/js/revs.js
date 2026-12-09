// revs.js — 版本时光机：笔记的历史快照。
// 快照存在 note.revs 里，随笔记一起走（本地/云同步都带着），有上限。

import { S, saveSettings, put } from './store.js';
import { uid } from './utils.js';

export const REV_DEFAULTS = { enabled: true, minutes: 5, chars: 300, limit: 20 };

export function revOpts() {
  const raw = (S.vault.settings || {}).rev || {};
  const num = (v, d, min, max) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : d;
  };
  return {
    enabled: raw.enabled !== false,
    minutes: num(raw.minutes, REV_DEFAULTS.minutes, 1, 240),
    chars: num(raw.chars, REV_DEFAULTS.chars, 20, 10000),
    limit: num(raw.limit, REV_DEFAULTS.limit, 3, 200),
  };
}

export function setRevOpts(patch) {
  saveSettings({ rev: { ...revOpts(), ...patch } });
}

export function wordsOf(text) {
  return String(text || '').replace(/\s+/g, '').length;
}

export function noteRevs(note) {
  return [...((note && note.revs) || [])].sort((a, b) => b.at - a.at);
}

/**
 * 生成一份快照（不落盘）。内容与最新一份完全一样时返回 null。
 * 返回新的 revs 数组。
 */
export function pushRev(note, why, { force = false } = {}) {
  const body = String((note && note.body) || '');
  const title = String((note && note.title) || '');
  const prev = (note && note.revs) || [];
  const head = prev[0];
  if (!force && head && head.body === body && (head.title || '') === title) return null;
  if (!body.trim() && !title.trim()) return null;
  const rev = {
    id: uid(),
    at: Date.now(),
    why: why || '自动',
    title,
    body,
    words: wordsOf(body),
  };
  const limit = Math.max(1, revOpts().limit);
  return [rev, ...prev].slice(0, limit);
}

/** 存一份快照并返回更新后的笔记（内容没变就不写）。 */
export function saveRev(note, why, opts) {
  const revs = pushRev(note, why, opts);
  if (!revs) return note;
  return put('notes', { ...note, revs });
}

/** 与当前正文相比，多了/少了多少字（粗略，够用）。 */
export function revDelta(note, rev) {
  return wordsOf(rev.body) - wordsOf((note && note.body) || '');
}

export function clearRevs(note) {
  return put('notes', { ...note, revs: [] });
}
