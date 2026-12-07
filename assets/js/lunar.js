// lunar.js — 农历、节气与月相，全部本地算，不联网。
//
// 农历用 1900–2100 的压缩表（每年 4 位十六进制：闰月、大小月、闰月大小）。
// 节气用 1900 年小寒为基准的分钟偏移；月相用 2000-01-06 的那次新月往后推朔望月。

const LUNAR_INFO = [
  0x04bd8, 0x04ae0, 0x0a570, 0x054d5, 0x0d260, 0x0d950, 0x16554, 0x056a0, 0x09ad0, 0x055d2,
  0x04ae0, 0x0a5b6, 0x0a4d0, 0x0d250, 0x1d255, 0x0b540, 0x0d6a0, 0x0ada2, 0x095b0, 0x14977,
  0x04970, 0x0a4b0, 0x0b4b5, 0x06a50, 0x06d40, 0x1ab54, 0x02b60, 0x09570, 0x052f2, 0x04970,
  0x06566, 0x0d4a0, 0x0ea50, 0x06e95, 0x05ad0, 0x02b60, 0x186e3, 0x092e0, 0x1c8d7, 0x0c950,
  0x0d4a0, 0x1d8a6, 0x0b550, 0x056a0, 0x1a5b4, 0x025d0, 0x092d0, 0x0d2b2, 0x0a950, 0x0b557,
  0x06ca0, 0x0b550, 0x15355, 0x04da0, 0x0a5b0, 0x14573, 0x052b0, 0x0a9a8, 0x0e950, 0x06aa0,
  0x0aea6, 0x0ab50, 0x04b60, 0x0aae4, 0x0a570, 0x05260, 0x0f263, 0x0d950, 0x05b57, 0x056a0,
  0x096d0, 0x04dd5, 0x04ad0, 0x0a4d0, 0x0d4d4, 0x0d250, 0x0d558, 0x0b540, 0x0b6a0, 0x195a6,
  0x095b0, 0x049b0, 0x0a974, 0x0a4b0, 0x0b27a, 0x06a50, 0x06d40, 0x0af46, 0x0ab60, 0x09570,
  0x04af5, 0x04970, 0x064b0, 0x074a3, 0x0ea50, 0x06b58, 0x055c0, 0x0ab60, 0x096d5, 0x092e0,
  0x0c960, 0x0d954, 0x0d4a0, 0x0da50, 0x07552, 0x056a0, 0x0abb7, 0x025d0, 0x092d0, 0x0cab5,
  0x0a950, 0x0b4a0, 0x0baa4, 0x0ad50, 0x055d9, 0x04ba0, 0x0a5b0, 0x15176, 0x052b0, 0x0a930,
  0x07954, 0x06aa0, 0x0ad50, 0x05b52, 0x04b60, 0x0a6e6, 0x0a4e0, 0x0d260, 0x0ea65, 0x0d530,
  0x05aa0, 0x076a3, 0x096d0, 0x04afb, 0x04ad0, 0x0a4d0, 0x1d0b6, 0x0d250, 0x0d520, 0x0dd45,
  0x0b5a0, 0x056d0, 0x055b2, 0x049b0, 0x0a577, 0x0a4b0, 0x0aa50, 0x1b255, 0x06d20, 0x0ada0,
  0x14b63, 0x09370, 0x049f8, 0x04970, 0x064b0, 0x168a6, 0x0ea50, 0x06b20, 0x1a6c4, 0x0aae0,
  0x0a2e0, 0x0d2e3, 0x0c960, 0x0d557, 0x0d4a0, 0x0da50, 0x05d55, 0x056a0, 0x0a6d0, 0x055d4,
  0x052d0, 0x0a9b8, 0x0a950, 0x0b4a0, 0x0b6a6, 0x0ad50, 0x055a0, 0x0aba4, 0x0a5b0, 0x052b0,
  0x0b273, 0x06930, 0x07337, 0x06aa0, 0x0ad50, 0x14b55, 0x04b60, 0x0a570, 0x054e4, 0x0d160,
  0x0e968, 0x0d520, 0x0daa0, 0x16aa6, 0x056d0, 0x04ae0, 0x0a9d4, 0x0a2d0, 0x0d150, 0x0f252,
  0x0d520,
];

const MONTH_CN = ['正', '二', '三', '四', '五', '六', '七', '八', '九', '十', '冬', '腊'];

const leapMonth = (y) => LUNAR_INFO[y - 1900] & 0xf;
const leapDays = (y) => {
  if (!leapMonth(y)) return 0;
  return (LUNAR_INFO[y - 1900] & 0x10000) ? 30 : 29;
};
const monthDays = (y, m) => ((LUNAR_INFO[y - 1900] & (0x10000 >> m)) ? 30 : 29);

function lunarYearDays(y) {
  let sum = 348;
  for (let i = 0x8000; i > 0x8; i >>= 1) sum += (LUNAR_INFO[y - 1900] & i) ? 1 : 0;
  return sum + leapDays(y);
}

function dayName(d) {
  if (d === 10) return '初十';
  if (d === 20) return '二十';
  if (d === 30) return '三十';
  const tens = ['初', '十', '廿', '三'][Math.floor(d / 10)];
  return tens + ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'][d % 10];
}

export function solarToLunar(y, m, d) {
  if (y < 1900 || y > 2100) return null;
  let offset = Math.floor((Date.UTC(y, m - 1, d) - Date.UTC(1900, 0, 31)) / 86400000);
  let year = 1900;
  let temp = 0;
  let i;
  for (i = 1900; i < 2101 && offset > 0; i++) {
    temp = lunarYearDays(i);
    offset -= temp;
  }
  if (offset < 0) { offset += temp; i--; }
  year = i;

  const leap = leapMonth(year);
  let isLeap = false;
  for (i = 1; i < 13 && offset > 0; i++) {
    if (leap > 0 && i === leap + 1 && !isLeap) {
      i -= 1;
      isLeap = true;
      temp = leapDays(year);
    } else {
      temp = monthDays(year, i);
    }
    if (isLeap && i === leap + 1) isLeap = false;
    offset -= temp;
  }
  if (offset === 0 && leap > 0 && i === leap + 1) {
    if (!isLeap) { isLeap = true; i -= 1; } else { isLeap = false; i += 1; }
  }
  if (offset < 0) { offset += temp; i -= 1; }
  return { year, month: i, day: offset + 1, isLeap };
}

const TERM_NAMES = [
  '小寒', '大寒', '立春', '雨水', '惊蛰', '春分', '清明', '谷雨',
  '立夏', '小满', '芒种', '夏至', '小暑', '大暑', '立秋', '处暑',
  '白露', '秋分', '寒露', '霜降', '立冬', '小雪', '大雪', '冬至',
];
const TERM_INFO = [
  0, 21208, 42467, 63836, 85337, 107014, 128867, 150921,
  173149, 195551, 218072, 240693, 263343, 285989, 308563, 331033,
  353350, 375494, 397447, 419210, 440795, 462224, 483532, 504758,
];

export function termDay(y, n) {
  const ms = 31556925974.7 * (y - 1900) + TERM_INFO[n] * 60000 + Date.UTC(1900, 0, 6, 2, 5);
  return new Date(ms).getUTCDate();
}

/** 这一天是不是某个节气；不是就返回空串。 */
export function termOn(y, m, d) {
  const a = (m - 1) * 2;
  for (const n of [a, a + 1]) {
    if (termDay(y, n) === d) return TERM_NAMES[n];
  }
  return '';
}

export function monthTerms(y, m) {
  const a = (m - 1) * 2;
  return [a, a + 1].map((n) => ({ day: termDay(y, n), name: TERM_NAMES[n] }))
    .filter((t) => t.day >= 1 && t.day <= 31);
}

/* ---------- 月相 ---------- */
const SYNODIC = 29.530588853;
const NEW_MOON_2000 = Date.UTC(2000, 0, 6, 18, 14);
const PHASE_NAMES = [
  [0.02, '新月'], [0.22, '娥眉月'], [0.28, '上弦月'], [0.47, '盈凸月'],
  [0.53, '满月'], [0.72, '亏凸月'], [0.78, '下弦月'], [0.97, '残月'], [1.01, '新月'],
];

export function moonPhase(y, m, d) {
  const noon = Date.UTC(y, m - 1, d, 12);
  let phase = ((noon - NEW_MOON_2000) / 86400000 / SYNODIC) % 1;
  if (phase < 0) phase += 1;
  const age = phase * SYNODIC;
  const illum = (1 - Math.cos(2 * Math.PI * phase)) / 2;
  const name = PHASE_NAMES.find(([edge]) => phase < edge)?.[1] || '新月';
  return { phase, age, illum, name };
}

/** 给日记与本子用的一行：冬月初九 · 大雪 · 月相 84% */
export function lunarLabel(iso) {
  const [y, m, d] = String(iso || '').split('-').map(Number);
  if (!y || !m || !d) return null;
  const l = solarToLunar(y, m, d);
  const phase = moonPhase(y, m, d);
  if (!l) return { lunar: '', term: '', phase, text: `月相 ${Math.round(phase.illum * 100)}%` };
  const lm = (l.isLeap ? '闰' : '') + MONTH_CN[l.month - 1] + '月';
  const lunar = lm + dayName(l.day);
  const term = termOn(y, m, d);
  const text = [lunar, term, `月相 ${Math.round(phase.illum * 100)}%`].filter(Boolean).join(' · ');
  return { lunar, term, phase, text };
}
