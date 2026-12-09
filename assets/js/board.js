// board.js — 剪贴板：无限画布 + 可拖动/旋转/缩放的贴纸
import {
  S, boardList, boardById, createBoard, renameBoard, deleteBoard,
  loadBoard, saveBoard, scheduleBoardSave, boardCache,
} from './store.js';
import { icon } from './icons.js';
import { esc, relTime, clamp, uid, addDays, todayISO } from './utils.js';
import { toast, confirmDialog, openSheet, closeSheet, contextMenu, closeContextMenu, contextMenuOpen, actionToast, pickColorAt } from './ui.js';
import { pickImage, compressImage, approxBytes, kb } from './media.js';
import * as SND from './audio.js';
import { qrMatrix } from './qr.js';
import { packShare } from './sharelink.js';
import { foldSizeFor, FOLD_OPEN, FOLD_SHUT } from './fold3d.js';
import { addMoment, setMomentInsertHandler } from './moment.js';
import { stickerToShelf } from './bridge.js';
import { richHtml, richToText, fillRich, attachRichTyping, bindMentionClicks, insertRichMention } from './mentions.js';

function boardHead(eyebrow, title, actions = '') {
  return `<div class="page-head"><div class="ph-main"><div class="eyebrow">${esc(eyebrow)}</div>` +
    `<h1 class="page-title">${title}</h1></div>${actions ? `<div class="ph-act">${actions}</div>` : ''}</div>`;
}

const PAPERS = [
  { id: 'cream', label: '米白' },
  { id: 'kraft', label: '牛皮' },
  { id: 'yellow', label: '便签黄' },
  { id: 'rose', label: '便签粉' },
  { id: 'sky', label: '便签蓝' },
  { id: 'mint', label: '薄荷' },
  { id: 'lilac', label: '淡紫' },
  { id: 'grid', label: '格纹' },
  { id: 'dots', label: '点阵' },
  { id: 'line', label: '横线' },
  { id: 'watercolor', label: '水彩' },
  { id: 'news', label: '报纸' },
  { id: 'index', label: '索引卡' },
  { id: 'label', label: '标签' },
  { id: 'none', label: '透明' },
  { id: 'ink', label: '深墨' },
];
const PINS = [
  { id: 'pin', label: '图钉' },
  { id: 'tape', label: '胶带' },
  { id: 'clip', label: '夹子' },
  { id: 'none', label: '不固定' },
];
/* 8 种中文族 + 英文族 + 手写，全部用系统字体栈，不加载外部字体 */
const FONTS = [
  { id: 'serif', label: '宋体', css: '"Songti SC","STSong","SimSun","Noto Serif SC",serif', base: 15 },
  { id: 'sans', label: '黑体', css: '"PingFang SC","Microsoft YaHei","Hiragino Sans GB",system-ui,sans-serif', base: 13.5 },
  { id: 'mono', label: '等宽', css: '"SF Mono",Menlo,Consolas,"Noto Sans Mono CJK SC",monospace', base: 12.5 },
  { id: 'kai', label: '楷体', css: '"Kaiti SC","STKaiti","KaiTi",楷体,serif', base: 15.5 },
  { id: 'fangsong', label: '仿宋', css: '"FangSong","STFangsong","FangSong_GB2312",仿宋,serif', base: 14.5 },
  { id: 'round', label: '圆体', css: '"Yuanti SC","YouYuan","Hiragino Maru Gothic ProN",圆体,sans-serif', base: 14 },
  { id: 'lishu', label: '隶书', css: '"Libian SC","LiSu","STLiti",隶书,serif', base: 16 },
  { id: 'type', label: '打字机', css: '"American Typewriter","Courier New",Courier,"Noto Sans Mono CJK SC",monospace', base: 13 },
  { id: 'georgia', label: 'Georgia', css: 'Georgia,"Times New Roman",serif', base: 15 },
  { id: 'hand', label: '手写', css: '"Segoe Script","Bradley Hand","Comic Sans MS",cursive', base: 15 },
];
const EDGES = [
  { id: 'straight', label: '直角' },
  { id: 'round', label: '圆角' },
  { id: 'torn', label: '撕边' },
];
const SHADOWS = [
  { id: 'flat', label: '平贴' },
  { id: 'normal', label: '普通' },
  { id: 'lift', label: '翘起' },
];
const BORDERS = [
  { id: 'none', label: '无框' },
  { id: 'thin', label: '细线' },
  { id: 'double', label: '双线' },
  { id: 'dashed', label: '虚线' },
];
const SIZES = [
  { id: 0, label: '小' },
  { id: 1, label: '中' },
  { id: 2, label: '大' },
];
const LEADS = [
  { id: 0, label: '紧凑' },
  { id: 1, label: '正常' },
  { id: 2, label: '舒展' },
];
const ALIGNS = [
  { id: 'left', label: '左' },
  { id: 'center', label: '中' },
  { id: 'right', label: '右' },
];

const TEMPLATES = [
  { id: 'blank', name: '空白便签', hint: '一张干净的纸', paper: 'yellow', pin: 'pin', font: 'serif', w: 200, h: 150, text: '' },
  { id: 'todo', name: '待办清单', hint: '可勾选、可加行', paper: 'grid', pin: 'tape', font: 'sans', w: 232, h: 206, kind: 'todo', text: '待办', items: ['', '', ''] },
  { id: 'three', name: '今日三件事', hint: '只做三件', paper: 'cream', pin: 'pin', font: 'serif', w: 220, h: 170, text: '今天只做三件\n\n1. \n2. \n3. ' },
  { id: 'quote', name: '一句话', hint: '摘录 / 座右铭', paper: 'rose', pin: 'clip', font: 'serif', w: 220, h: 130, text: '「 」' },
  { id: 'shop', name: '购物清单', hint: '· 一项一行', paper: 'dots', pin: 'tape', font: 'sans', w: 200, h: 180, text: '购物\n\n· \n· \n· ' },
  { id: 'idea', name: '灵感', hint: '随手记下', paper: 'kraft', pin: 'pin', font: 'serif', w: 230, h: 150, text: '灵感\n\n' },
  { id: 'week', name: '周计划', hint: '一到五', paper: 'sky', pin: 'tape', font: 'mono', w: 250, h: 190, text: '周一\n周二\n周三\n周四\n周五' },
  { id: 'dark', name: '夜间便条', hint: '深色纸', paper: 'ink', pin: 'none', font: 'mono', w: 200, h: 130, text: '02:14\n\n' },
  { id: 'photo', name: '拍立得', hint: '放一张照片', kind: 'photo', paper: 'cream', pin: 'clip', font: 'serif', w: 208, h: 258, text: '' },
  { id: 'torn', name: '撕下来的纸', hint: '手撕毛边', paper: 'cream', pin: 'none', font: 'serif', edge: 'torn', shadow: 'lift', w: 214, h: 150, text: '从本子上撕下来的一页\n\n' },
  { id: 'index', name: '索引卡', hint: '带红线的卡', paper: 'index', pin: 'none', font: 'sans', edge: 'round', shadow: 'normal', w: 258, h: 168, text: '标题\n\n' },
  { id: 'label', name: '标签条', hint: '写日期 / 分类', paper: 'label', pin: 'none', font: 'round', edge: 'round', shadow: 'normal', align: 'center', w: 224, h: 62, text: '2026 · 冬' },
  { id: 'habit', name: '打卡卡', hint: '一周七格', kind: 'habit', paper: 'grid', pin: 'tape', font: 'sans', w: 236, h: 150, text: '这周', days: [true, true, false, false, false, false, false] },
  { id: 'number', name: '大数字', hint: '步骤 / 排名', kind: 'number', paper: 'kraft', pin: 'none', font: 'serif', edge: 'round', w: 140, h: 152, text: '01', sub: '第一步' },
  { id: 'newspaper', name: '剪报', hint: '旧报纸质感', paper: 'news', pin: 'tape', font: 'serif', w: 250, h: 170, text: '剪下来的那一段' },
  { id: 'code', name: '代码卡', hint: '带行号，可复制', kind: 'code', paper: 'ink', ink: 'light', pin: 'none', font: 'mono', edge: 'round', shadow: 'normal', w: 320, h: 206, lang: 'js', text: "const greet = (name) => `hi, ${name}`;" },
  { id: 'link', name: '链接卡', hint: '贴一个网址', kind: 'link', paper: 'cream', pin: 'none', font: 'sans', edge: 'round', shadow: 'normal', w: 276, h: 104, text: 'https://ink.sime', title: '' },
  { id: 'quote', name: '引文卡', hint: '摘一段话', kind: 'quote', paper: 'cream', pin: 'none', font: 'serif', w: 258, h: 186, text: '我们只记得被写下来的那一部分。', sub: '—— 记在某本书边上' },
  { id: 'table', name: '迷你表格', hint: '3×3 记数据', kind: 'table', paper: 'cream', pin: 'none', font: 'sans', edge: 'round', shadow: 'normal', w: 268, h: 176, rows: [['', '', ''], ['', '', ''], ['', '', '']] },
  { id: 'meeting', name: '会议记录', hint: '议题 / 结论 / 待办', cat: '记录', paper: 'cream', pin: 'clip', font: 'sans', w: 286, h: 232, text: '会议 · \n\n议题：\n\n结论：\n\n待办：' },
  { id: 'check', name: '检查表', hint: '一行一项，能勾', cat: '清单', kind: 'todo', paper: 'index', pin: 'tape', font: 'sans', w: 250, h: 216, text: '出发前', items: ['钥匙', '充电器', '门锁', ''] },
  { id: 'cornell', name: '康奈尔笔记', hint: '线索 / 笔记 / 总结', cat: '记录', paper: 'line', pin: 'none', font: 'serif', edge: 'round', w: 300, h: 244, text: '线索\n\n\n笔记\n\n\n总结' },
  { id: 'retro', name: '复盘', hint: '好在哪 / 差在哪 / 下次', cat: '记录', paper: 'grid', pin: 'pin', font: 'sans', w: 264, h: 232, text: '做得好的\n\n\n可以更好\n\n\n下次换一种做法' },
  { id: 'excerpt', name: '读书摘录', hint: '书名 + 一段话', cat: '摘录', kind: 'quote', paper: 'cream', pin: 'none', font: 'serif', w: 276, h: 192, text: '…', sub: '——《》' },
  { id: 'daily', name: '一天', hint: '上午 / 下午 / 晚上', cat: '记录', paper: 'kraft', pin: 'none', font: 'mono', w: 224, h: 196, text: '上午\n\n下午\n\n晚上' },
  { id: 'decision', name: '做一个决定', hint: '选项 / 代价 / 选哪个', cat: '记录', paper: 'sky', pin: 'pin', font: 'sans', w: 262, h: 210, text: '要决定的事\n\n选项 A：\n选项 B：\n\n代价：\n\n先选：' },
  { id: 'qr', name: '二维码', hint: '网址 / 一句话变成码', cat: '基本', kind: 'qr', paper: 'cream', pin: 'none', font: 'sans', edge: 'round', shadow: 'normal', w: 206, h: 236, text: 'https://ink.sime' },
  { id: 'progress', name: '任务进度', hint: '做完一项，环就长一格', cat: '清单', kind: 'progress', paper: 'cream', pin: 'tape', font: 'sans', edge: 'round', w: 264, h: 214, text: '这周的事', tasks: [{ text: '列出要做的事', done: true }, { text: '做完一件勾一件', done: true }, { text: '剩下的慢慢来', done: false }] },
  { id: 'swatch', name: '色板', hint: '存一组颜色，点一下复制', cat: '基本', kind: 'swatch', paper: 'cream', pin: 'none', font: 'sans', edge: 'round', shadow: 'normal', w: 232, h: 176, colors: ['#a8382a', '#2f4f86', '#3f6b4a', '#8a5a2b', '#e0b64a', '#f4efe0'] },
  { id: 'toc', name: '本板目录', hint: '自动列出这块板子的纸', cat: '记录', kind: 'toc', paper: 'index', pin: 'tape', font: 'sans', edge: 'round', w: 272, h: 300 },
  { id: 'day', name: '倒计时', hint: '还有几天 / 已经几天', cat: '记录', kind: 'day', paper: 'rose', pin: 'pin', font: 'sans', edge: 'round', w: 236, h: 200, text: '再见到她', mode: 'countdown', annual: false },
  { id: 'day2', name: '纪念日', hint: '每年自动重算的"第几年"', cat: '记录', kind: 'day', paper: 'lilac', pin: 'tape', font: 'sans', edge: 'round', w: 236, h: 200, text: '在一起', mode: 'since', annual: true },
  { id: 'gantt', name: '迷你甘特', hint: '几段工期，拖一拖就改', cat: '清单', kind: 'gantt', paper: 'cream', pin: 'tape', font: 'sans', edge: 'round', w: 300, h: 220, text: '这阵子的事', tasks: [{ text: '准备', from: '', to: '' }, { text: '做', from: '', to: '' }, { text: '收尾', from: '', to: '' }] },
];

/* 模板的使用次数：存在本机。加贴纸时按"你常用的"排在前面，
   而不是每次都从头翻。换设备不带走，这是操作习惯，不是资料。 */
const TPL_USE_KEY = 'inksime.tpl.use';
function tplUse() {
  try { return JSON.parse(localStorage.getItem(TPL_USE_KEY) || '{}') || {}; } catch { return {}; }
}
function tplBump(id) {
  const m = tplUse();
  const cur = m[id] || { n: 0, at: 0 };
  m[id] = { n: (cur.n || 0) + 1, at: Date.now() };
  try { localStorage.setItem(TPL_USE_KEY, JSON.stringify(m)); } catch { /* ignore */ }
}

/* 这些值会进入 class 名和 img src，必须白名单化——否则一份被篡改的
   vault（或导入的 JSON）就能从属性里逃逸出去。 */
const safePaper = (v) => (PAPERS.some((p) => p.id === v) ? v : 'yellow');
const safePin = (v) => (PINS.some((p) => p.id === v) ? v : 'pin');
const safeFont = (v) => (FONTS.some((p) => p.id === v) ? v : 'serif');
const safeEdge = (v) => (EDGES.some((p) => p.id === v) ? v : 'straight');
const safeShadow = (v) => (SHADOWS.some((p) => p.id === v) ? v : 'normal');
const safeBorder = (v) => (BORDERS.some((p) => p.id === v) ? v : 'none');
const safeSize = (v) => ([0, 1, 2].includes(Number(v)) ? Number(v) : 1);
const safeLead = (v) => ([0, 1, 2].includes(Number(v)) ? Number(v) : 1);
const safeAlign = (v) => (ALIGNS.some((p) => p.id === v) ? v : 'left');
const safeInk = (v) => (['auto', 'light', 'dark'].includes(v) ? v : 'auto');
const safePinPos = (v) => (['top', 'tl', 'tr'].includes(v) ? v : 'top');
const safeImage = (v) => (typeof v === 'string' && /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(v) ? v : '');

const st = {
  boardId: null,
  stickers: [],
  links: [],
  trash: [],
  sel: null,
  multi: new Set(),   // 框选 / ⇧点击选中的其它贴纸
  editing: null,
  kanban: false,
  zoom: 0.85,
  bg: 'dots',      // 板子底：点阵 / 方格 / 木桌 / 亚麻 / 纯色
  grid: 0,         // 吸附网格，0 = 关
  world: { w: 3200, h: 2000 },
  loading: false,
  error: '',
  scroll: null,
  loadedFor: null,
  fresh: null,     // 刚贴上来的那张，用来播一次回弹
  clip: null,      // 应用内剪贴板：{ type:'sticker'|'text'|'image', data, at }
  undo: [],        // 板子级的撤销/重做（贴纸、连线、回收站）
  redo: [],
  over: { x: 0, y: 0 },   // 拖到边界外的回弹位移
  log: [],         // 改动记录（commit log）：{ at, label, diff, before }
  groups: [],      // 分组框 / 便签堆
  marks: [],       // 视角书签
  snaps: [],       // 板子版本快照
  stampInk: 'red',
  stampShape: 'square',
  stampWords: [],
  filter: 'all',     // 板内筛选：全部 / 带印章 / 今天 / 有备注 / 有清单
  eraser: false,   // 橡皮擦模式
  mini: { dx: 0, dy: 0, W: 3200, H: 2000 },  // 小地图当前的取景，跳转要用同一套坐标
  flip: null,      // 正在翻面的那张
  pen: null,       // 批注笔：null = 关；{ ink, w } = 正在画
  doodleShow: true, // 全局显示 / 隐藏所有批注
  order: [],       // 阅读顺序（贴纸 id 的数组）
  orderOn: true,   // 是否画出顺序线
  inbox: null,     // 收件箱区：{ x, y, w, h }
  autoArchive: 0,  // 超过多少天没动就自动归档；0 = 关
  refBusy: false,  // 正在同步引用的那张，防止递归
  rules: [],       // 自动归类规则：{ id, kw, group }
  timeView: false, // 时间轴视图（只改呈现，不改数据）
  tagFilter: '',   // 搜索时按哪个标签筛
  tocBack: null,   // 刚从哪张目录卡跳出来——于是要留一条"回去"的路
  echo: [],        // 回声：和选中的这张"像"的纸
};

const TRASH_MAX = 30;
/** bindCanvas 里挂上来的撤销入口，给外面那几个面板用 */
let pushUndoHook = null;

/* ---------------------------------------------------------------
   改动记录（commit log）用到的两个纯函数
   --------------------------------------------------------------- */
/** 去掉图片的深拷贝：一块塞满照片的板子，历史也不会把几 MB 复制 60 遍 */
function lightStickers(list) {
  return (list || []).map((s) => {
    const c = { ...s };
    if (Array.isArray(c.items)) c.items = c.items.map((i) => ({ ...i }));
    if (Array.isArray(c.tasks)) c.tasks = c.tasks.map((t) => ({ ...t }));
    if (Array.isArray(c.stamps)) c.stamps = c.stamps.map((o) => ({ ...o, holes: Array.isArray(o.holes) ? o.holes.slice() : [] }));
    if (c.image) { c.image = ''; c.hasImage = true; }
    return c;
  });
}

const posOf = (s) => `${s.x},${s.y},${s.w},${s.h},${s.rot || 0},${s.z || 1}`;
const restOf = (s) => {
  const c = { ...s };
  delete c.x; delete c.y; delete c.w; delete c.h; delete c.rot; delete c.z; delete c.updatedAt;
  return JSON.stringify(c);
};

function diffSnaps(a, b) {
  const A = new Map((a || []).map((s) => [s.id, s]));
  const B = new Map((b || []).map((s) => [s.id, s]));
  const add = [];
  const del = [];
  const moved = [];
  const edited = [];
  B.forEach((s, id) => {
    const o = A.get(id);
    if (!o) { add.push(id); return; }
    if (restOf(o) !== restOf(s)) edited.push(id);
    else if (posOf(o) !== posOf(s)) moved.push(id);
  });
  A.forEach((s, id) => { if (!B.has(id)) del.push(id); });
  return { add, del, moved, edited, n: add.length + del.length + moved.length + edited.length };
}

const KIND_NAME = {
  qr: '二维码', progress: '进度', swatch: '色板', toc: '目录', photo: '照片',
  todo: '清单', habit: '打卡', code: '代码', link: '链接', quote: '引文',
  table: '表格', number: '大数字', ref: '引用',
};
const logName = (s, fallback = '一张纸') => {
  const t = (s && (s.text || (s.items && s.items[0] && s.items[0].text) || s.sub)) || '';
  const one = String(t).replace(/\s+/g, ' ').trim().slice(0, 12);
  return one || (s && KIND_NAME[s.kind]) || fallback;
};

/**
 * 缩得很远的时候（手机默认就是 30%），纸上那行小字谁也看不清。
 * 所以远看模式给每张纸显示**真正的内容摘要**，字号按 --z 反算回去，
 * 让它落回屏幕上永远是 12px 左右——手机上不再是"一片空白色块"。
 */
function farLabelHtml(s) {
  const raw = String(
    s.text
    || (s.items && s.items.map((i) => i.text).filter(Boolean).join(' · '))
    || s.sub || s.title || ''
  ).replace(/\s+/g, ' ').trim();
  const body = raw || (KIND_NAME[s.kind] || '');
  if (!body) return '<span class="stk-far"></span>';
  const more = raw.length > 46 ? '…' : '';
  return `<span class="stk-far">${esc(raw.slice(0, 46) + more)}</span>`;
}

/* 纸张对应的色值，只用于撕碎时飞出来的纸屑 */
const PAPER_TINT = {
  cream: '#f4efe0', kraft: '#d9c2a0', yellow: '#f6e6a4', rose: '#f3d8d3',
  sky: '#d6e7ec', mint: '#d9e8dc', lilac: '#e4dbee',
  grid: '#f1ece0', dots: '#f1ece0', line: '#fffdf6', watercolor: '#dfe7ea', news: '#e8e2d2',
  index: '#fffdf7', label: '#f6efdd', none: 'transparent', ink: '#2a2723',
};

/* ==========================================================================
   板子上的几种"附着物"：批注笔迹 / 到期 / 引用 / 归档
   —— 它们都不是独立的贴纸，而是挂在某一张纸身上的字段，
      所以纸被拖动、旋转、翻面时，它们天然跟着走。
   ========================================================================== */
const DOODLE_INKS = [
  { id: 'red', label: '朱红', c: '#a8382a' },
  { id: 'ink', label: '墨黑', c: '#2a2723' },
  { id: 'blue', label: '靛蓝', c: '#2f4f86' },
  { id: 'green', label: '竹绿', c: '#3f6b4a' },
  { id: 'ochre', label: '赭石', c: '#8a5a2b' },
  { id: 'white', label: '白', c: '#f4efe2' },
];
const safePenInk = (v) => (DOODLE_INKS.some((k) => k.id === v) ? v : 'red');
const inkColor = (id) => (DOODLE_INKS.find((k) => k.id === id) || DOODLE_INKS[0]).c;

/** 把一串点连成顺滑的线：用中点做二次曲线，手抖的折角也会被抹平 */
function doodlePath(pts) {
  if (!Array.isArray(pts) || pts.length < 2) return '';
  const n = (v) => v.toFixed(1);
  let d = `M ${n(pts[0][0])} ${n(pts[0][1])}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i][0] + pts[i + 1][0]) / 2;
    const my = (pts[i][1] + pts[i + 1][1]) / 2;
    d += ` Q ${n(pts[i][0])} ${n(pts[i][1])} ${n(mx)} ${n(my)}`;
  }
  const last = pts[pts.length - 1];
  d += ` L ${n(last[0])} ${n(last[1])}`;
  return d;
}

/**
 * 笔压：点里存了第三个值（0.55–1.45 的粗细系数），
 * 一笔切成 4 点一段，每段按自己的平均粗细画——像真笔的提按。
 * 老数据只有 [x,y]，整笔一段，粗细不变。
 */
function doodleStrokes(o) {
  const base = clamp(Number(o.w) || 2, 0.6, 14);
  const pts = Array.isArray(o.pts) ? o.pts : [];
  if (pts.length < 2) return [];
  if (!pts.some((pt) => pt.length > 2)) return [{ d: doodlePath(pts), w: base }];
  const out = [];
  for (let i = 0; i < pts.length - 1; i += 4) {
    const chunk = pts.slice(i, Math.min(pts.length, i + 5));
    if (chunk.length < 2) break;
    const avg = chunk.reduce((n, pt) => n + (Number(pt[2]) || 1), 0) / chunk.length;
    out.push({ d: doodlePath(chunk), w: base * avg });
  }
  return out;
}

function doodleSvg(s, face = 'front') {
  const list = (Array.isArray(s.doodles) ? s.doodles : []).filter((o) => (o.face || 'front') === face);
  if (!list.length || s.doodleHide) return '';
  const body = list.map((o) => doodleStrokes(o).map((g) => `<path d="${g.d}" fill="none" stroke="${inkColor(safePenInk(o.ink))}"
      stroke-width="${clamp(g.w, 0.6, 14).toFixed(2)}" stroke-linecap="round" stroke-linejoin="round" opacity="${o.faint ? '.42' : '.92'}"></path>`).join('')).join('');
  // preserveAspectRatio:none —— 纸被拉大时，笔迹跟着一起拉，不会突然变细
  return `<svg class="stk-doodle" viewBox="0 0 ${Math.max(1, s.w)} ${Math.max(1, s.h)}" preserveAspectRatio="none" aria-hidden="true">${body}</svg>`;
}

const doodleCount = (s) => (Array.isArray(s.doodles) ? s.doodles.length : 0);

function dayISO(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function shiftDay(n) {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + n);
  return dayISO(d);
}
const DUE_DAY = 86400000;

/** 到期还剩几天：0 = 今天，负数 = 逾期 */
function dueInfo(s) {
  if (!s.due || !/^\d{4}-\d{2}-\d{2}$/.test(s.due)) return null;
  const t = new Date(`${s.due}T00:00:00`).getTime();
  if (!isFinite(t)) return null;
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  const diff = Math.round((t - now.getTime()) / DUE_DAY);
  const md = `${Number(s.due.slice(5, 7))}.${Number(s.due.slice(8, 10))}`;
  const label = diff === 0 ? '今天' : diff === 1 ? '明天' : diff === -1 ? '昨天' : diff < 0 ? `逾期 ${-diff} 天` : md;
  return { diff, label, late: diff < 0, soon: diff <= 1, md };
}

function dueChipHtml(s) {
  const d = dueInfo(s);
  if (!d) return '';
  return `<span class="stk-due${d.late ? ' late' : d.soon ? ' soon' : ''}" title="到期：${esc(s.due)}">
      <i></i>${esc(d.label)}</span>`;
}

const isArchived = (s) => !!s.archivedAt;

/* ==========================================================================
   只读分享页：把一双贴纸摊成一张能直接发给别人看的 HTML。
   不依赖这个应用、不依赖解密——打开就是你在板上看到的样子。
   ========================================================================== */
const SHARE_FONTS = {
  serif: '"Songti SC","STSong","SimSun",Georgia,serif',
  sans: '"PingFang SC","Microsoft YaHei",system-ui,sans-serif',
  mono: '"SF Mono",Menlo,Consolas,monospace',
  kai: '"Kaiti SC","STKaiti","KaiTi",serif',
  fangsong: '"FangSong","STFangsong",serif',
  round: '"Yuanti SC","YouYuan",sans-serif',
  lishu: '"Libian SC","LiSu",serif',
  type: '"American Typewriter","Courier New",monospace',
  georgia: 'Georgia,"Times New Roman",serif',
  hand: '"Segoe Script","Bradley Hand",cursive',
};

function shareStickerHtml(s, all = []) {
  const tint = PAPER_TINT[safePaper(s.paper)] || '#f6e6a4';
  const dark = safePaper(s.paper) === 'ink' || s.ink === 'light';
  const color = dark ? '#efe9dd' : s.ink === 'dark' ? '#241f19' : '#2a251e';
  const font = SHARE_FONTS[safeFont(s.font)] || SHARE_FONTS.serif;
  const fs = (FONTS.find((f) => f.id === safeFont(s.font)) || FONTS[0]).base * (s.size === 0 ? .86 : s.size === 2 ? 1.18 : 1);
  const radius = s.edge === 'round' ? '12px' : s.edge === 'torn' ? '0' : '3px';
  const align = s.align === 'center' ? 'center' : s.align === 'right' ? 'right' : 'left';
  const kind = s.kind || 'text';
  let body = '';
  if (kind === 'photo' && s.image) {
    body = `<img src="${s.image}" alt="">${s.text ? `<figcaption>${esc(s.text)}</figcaption>` : ''}`;
  } else if (kind === 'code') {
    body = `<pre class="code">${esc(s.text || '')}</pre>`;
  } else if (kind === 'todo') {
    body = `<div class="todo">${(s.items || []).map((i) => `<div class="${i.done ? 'done' : ''}"><i>${i.done ? '✓' : ''}</i><span>${esc(i.text || '')}</span></div>`).join('')}</div>`;
  } else if (kind === 'table') {
    body = `<table>${(s.rows || []).map((r) => `<tr>${r.map((c) => `<td>${esc(c || '')}</td>`).join('')}</tr>`).join('')}</table>`;
  } else if (kind === 'ref') {
    body = `<div class="quote">${esc(s.text || '')}</div><div class="src">引用自「${esc(s.refBoard || '另一块板子')}」</div>`;
  } else if (kind === 'qr') {
    const m = qrMatrix(String(s.text || '').trim() || ' ');
    let svg = '';
    if (m) {
      const n = m.size + 8;
      const rects = [];
      for (let y = 0; y < m.size; y++) {
        for (let x = 0; x < m.size; x++) {
          if (m.modules[y][x]) rects.push(`<rect x="${x + 4}" y="${y + 4}" width="1.02" height="1.02"></rect>`);
        }
      }
      svg = `<svg class="qrsvg" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges"><rect width="${n}" height="${n}" fill="#fffdf7"></rect><g fill="#1b1813">${rects.join('')}</g></svg>`;
    }
    body = `${svg}<div class="src">${esc(s.text || '')}</div>`;
  } else if (kind === 'progress') {
    const tasks = Array.isArray(s.tasks) ? s.tasks : [];
    const p = progressStats(tasks);
    body = `<div class="progline"><div class="pgring" style="--p:${p.pct}%"><span><b>${p.pct}%</b><em>${p.done}/${p.total}</em></span></div>
        <ul class="pgtasks">${tasks.map((t) => `<li class="${t.done ? 'done' : ''}">${t.done ? '✓' : '·'} ${esc(t.text || '')}</li>`).join('')}</ul></div>`;
  } else if (kind === 'swatch') {
    body = `<div class="sws">${(s.colors || []).map((c) => `<i style="background:${safeColor(c)}"><b>${esc(safeColor(c).replace('#', ''))}</b></i>`).join('')}</div>`;
  } else if (kind === 'toc') {
    body = `<div class="tocx"><div class="toch">目录</div>${all.filter((o) => o.id !== s.id).slice(0, 12).map((o, i) => `<div class="tocr"><i>${i + 1}</i>${esc(logName(o, '一张纸'))}</div>`).join('')}</div>`;
  } else if (kind === 'day') {
    const info = dayInfo(s);
    const since = s.mode === 'since';
    body = `<div class="dayx"><div class="dayt">${esc(s.text || '')}</div>
      <div class="dayn${info && !since && info.diff < 0 ? ' late' : ''}"><b>${info ? info.abs : '—'}</b><em>${info && info.abs === 0 ? '就是今天' : '天'}</em></div>
      <div class="daysrc">${info ? `${since ? '从' : '距离'} ${dayFmt(info.target)}` : '没挑日子'}</div></div>`;
  } else if (kind === 'gantt') {
    const gs = (Array.isArray(s.tasks) ? s.tasks : []).map((t, i) => ganttTaskFix(t, i));
    const rg = ganttRange(gs.length ? gs : [{ from: todayISO(), to: todayISO() }]);
    const todayPct = ((new Date().setHours(0, 0, 0, 0) - rg.lo) / rg.span) * 100;
    body = `<div class="gx"><div class="gxt">${esc(s.text || '工期')}</div>
      <div class="gxb">${gs.map((t) => {
        const l = ganttPct(t.from, rg);
        const w = Math.max(1.6, ganttPct(t.to, rg) - l);
        return `<div class="gxr"><span>${esc(String(t.text || '一段').slice(0, 6))}</span><em><i style="left:${l.toFixed(2)}%;width:${w.toFixed(2)}%"></i></em></div>`;
      }).join('')}</div><div class="gxn" style="left:${(34 + todayPct * 0.62).toFixed(2)}%"></div></div>`;
  } else {
    body = `<div class="tx">${esc(s.text || '')}</div>${s.sub ? `<div class="src">${esc(s.sub)}</div>` : ''}`;
  }
  const stamps = (s.stamps || []).map((o) => {
    const k = STAMP_INKS.find((x) => x.id === safeStampInk(o.ink)) || STAMP_INKS[0];
    return `<span class="stamp shape-${safeStampShape(o.shape)}" style="left:${Number(o.x) || 0}px;top:${Number(o.y) || 0}px;--c:${k.color};--r:${Number(o.rot) || -6}deg">${esc(o.text || '已完成')}</span>`;
  }).join('');
  const frontDoodles = (s.doodles || []).filter((o) => (o.face || 'front') === 'front');
  const doodles = (frontDoodles.length && !s.doodleHide)
    ? `<svg class="doodle" viewBox="0 0 ${s.w} ${s.h}" preserveAspectRatio="none">${frontDoodles.map((o) => doodleStrokes(o).map((g) => `<path d="${g.d}" fill="none" stroke="${inkColor(safePenInk(o.ink))}" stroke-width="${clamp(g.w, 0.6, 14).toFixed(2)}" stroke-linecap="round" stroke-linejoin="round" opacity=".9"></path>`).join('')).join('')}</svg>`
    : '';
  const sign = (s.sign && s.sign.d)
    ? `<svg class="sign" viewBox="0 0 ${Math.round(s.sign.w)} ${Math.round(s.sign.h)}"
        style="position:absolute;left:${Math.round(s.sign.x)}px;top:${Math.round(s.sign.y)}px;width:${Math.round(s.sign.w * (Number(s.sign.k) || 0.44))}px;height:${Math.round(s.sign.h * (Number(s.sign.k) || 0.44))}px;transform:rotate(-3deg)">
        <path d="${s.sign.d}" fill="none" stroke="${color}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" opacity=".86"></path></svg>`
    : '';
  const hay = [
    s.text, s.sub, s.title,
    (s.items || []).map((i) => i.text).join(' '),
    (s.rows || []).map((r) => r.join(' ')).join(' '),
    (s.stamps || []).map((o) => o.text).join(' '),
    (s.tags || []).map((t) => `#${t}`).join(' '),
  ].filter(Boolean).join(' ').toLowerCase();
  return `<div class="s" id="s-${esc(s.id)}" data-id="${esc(s.id)}" data-t="${esc(hay)}" style="left:${s.x}px;top:${s.y}px;width:${s.w}px;height:${s.h}px;transform:rotate(${s.rot || 0}deg);background:${tint === 'transparent' ? 'rgba(255,255,255,.34)' : tint};border-radius:${radius};color:${color};font-family:${font};font-size:${fs}px;text-align:${align};box-shadow:${s.shadow === 'flat' ? 'none' : '0 6px 18px -10px rgba(25,23,19,.5)'}">
    ${body}${stamps}${doodles}${sign}</div>`;
}

export function sharePageHtml(name, stickers, links) {
  const list = (stickers || []).filter((s) => s && !s.archivedAt);
  if (!list.length) return '';
  let x1 = Infinity; let y1 = Infinity; let x2 = -Infinity; let y2 = -Infinity;
  list.forEach((s) => {
    x1 = Math.min(x1, s.x); y1 = Math.min(y1, s.y);
    x2 = Math.max(x2, s.x + s.w); y2 = Math.max(y2, s.y + s.h);
  });
  const pad = 70;
  const W = Math.ceil(x2 - x1 + pad * 2);
  const H = Math.ceil(y2 - y1 + pad * 2);
  const off = (s) => ({ ...s, x: s.x - x1 + pad, y: s.y - y1 + pad });
  const shifted = list.map(off);
  const byId = new Map(shifted.map((s) => [s.id, s]));
  const lines = (links || []).map((l) => {
    const a = byId.get(l.from);
    const b = byId.get(l.to);
    if (!a || !b) return '';
    const ac = { x: a.x + a.w / 2, y: a.y + a.h / 2 };
    const bc = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
    // 从纸的边缘出发，不要从纸心穿出来
    const onEdge = (c, w, h, target) => {
      const dx = target.x - c.x;
      const dy = target.y - c.y;
      const kx = Math.abs(dx) < 1e-6 ? Infinity : Math.abs((w / 2) / dx);
      const ky = Math.abs(dy) < 1e-6 ? Infinity : Math.abs((h / 2) / dy);
      const k = Math.min(kx, ky);
      return { x: c.x + dx * k, y: c.y + dy * k };
    };
    const p1 = onEdge(ac, a.w, a.h, bc);
    const p2 = onEdge(bc, b.w, b.h, ac);
    const mx = (p1.x + p2.x) / 2;
    const my = (p1.y + p2.y) / 2;
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const len = Math.hypot(dx, dy) || 1;
    const off = Math.min(46, len * 0.14);
    const cx = mx - (dy / len) * off;
    const cy = my + (dx / len) * off;
    return `<path d="M ${p1.x.toFixed(1)} ${p1.y.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}" fill="none" stroke="#4c463c" stroke-width="1.2" marker-end="url(#a)" opacity=".5"></path>`;
  }).join('');
  const date = new Date();
  const stampTxt = `${date.getFullYear()}.${String(date.getMonth() + 1).padStart(2, '0')}.${String(date.getDate()).padStart(2, '0')}`;
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(name)} · 只读</title>
<style>
  :root{color-scheme:light}
  *{box-sizing:border-box}
  body{margin:0;background:#eae4d8;color:#191713;font-family:"PingFang SC","Microsoft YaHei",system-ui,sans-serif;
       background-image:radial-gradient(#c9c0ae 1px,transparent 1px);background-size:20px 20px}
  .wrap{max-width:${W + 80}px;margin:0 auto;padding:34px 24px 64px}
  header{display:flex;align-items:flex-end;gap:14px;padding:0 4px 18px;border-bottom:1px solid rgba(25,23,19,.14);margin-bottom:26px}
  h1{font-size:26px;font-weight:500;letter-spacing:.02em;margin:0;line-height:1.2}
  header .eyebrow{font-family:"SF Mono",Menlo,monospace;font-size:10px;letter-spacing:.18em;color:#8b8477;text-transform:uppercase}
  header .n{margin-left:auto;font-family:"SF Mono",Menlo,monospace;font-size:10.5px;color:#8b8477}
  .badge{border:1px solid rgba(25,23,19,.25);border-radius:999px;padding:1px 8px;font-size:10px;letter-spacing:.06em;color:#4c463c}
  .paper{position:relative;width:${W}px;height:${H}px;margin:0 auto;background:rgba(255,253,248,.5);
          box-shadow:0 30px 80px -60px rgba(25,23,19,.6);border-radius:4px}
  .s{position:absolute;padding:14px 15px;overflow:hidden;white-space:pre-wrap;line-height:1.62;
     border:1px solid rgba(25,23,19,.055)}
  .s .tx{white-space:pre-wrap;word-break:break-word}
  .s .src{margin-top:8px;font-size:.78em;opacity:.62}
  .s .quote{font-size:.98em;line-height:1.7}
  .s img{display:block;width:100%;height:calc(100% - 26px);object-fit:cover;border-radius:2px}
  .s figcaption{margin-top:6px;font-size:11px;opacity:.7;text-align:center}
  .s .code{margin:0;font-family:"SF Mono",Menlo,Consolas,monospace;font-size:11.5px;white-space:pre-wrap;opacity:.92}
  .s .todo div{display:flex;gap:7px;align-items:flex-start;padding:2px 0}
  .s .todo i{width:12px;height:12px;border:1px solid currentColor;border-radius:2px;flex:none;margin-top:3px;display:grid;place-items:center;font-size:8px;opacity:.5}
  .s .todo .done{opacity:.42;text-decoration:line-through}
  .s table{border-collapse:collapse;width:100%;font-size:11.5px}
  .s td{border:1px solid rgba(60,50,40,.22);padding:3px 5px}
  .s .stamp{position:absolute;transform:translate(-50%,-50%) rotate(var(--r));border:2.2px solid var(--c);color:var(--c);border-radius:4px;
            padding:4px 9px;font-size:15px;font-weight:600;letter-spacing:.14em;text-indent:.14em;opacity:.82;
            font-family:"Songti SC","STSong",Georgia,serif;
            box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--c) 40%,transparent)}
  .s .stamp.shape-round{border-radius:50%;padding:8px 12px}
  .s .stamp.shape-oval{border-radius:50%;padding:5px 14px}
  .s .doodle{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
  .s .qrsvg{display:block;width:100%;height:calc(100% - 18px)}
  .s .progline{display:flex;gap:10px;align-items:center}
  .s .pgring{width:66px;height:66px;flex:none;border-radius:50%;background:conic-gradient(#a8382a var(--p),rgba(40,35,28,.12) 0);display:grid;place-items:center}
  .s .pgring span{width:52px;height:52px;border-radius:50%;background:var(--tint,#f4efe0);display:flex;flex-direction:column;align-items:center;justify-content:center;font-size:11px}
  .s .pgring b{font-size:12px}
  .s .pgring em{font-style:normal;font-size:9px;opacity:.6}
  .s .pgtasks{margin:0;padding:0;list-style:none;font-size:11px;line-height:1.7}
  .s .pgtasks .done{opacity:.45;text-decoration:line-through}
  .s .sws{display:flex;flex-wrap:wrap;gap:6px}
  .s .sws i{width:42px;height:42px;border-radius:4px;display:flex;align-items:flex-end;justify-content:center;border:1px solid rgba(25,23,19,.08)}
  .s .sws b{font-size:7.5px;font-family:"SF Mono",Menlo,monospace;color:rgba(255,255,255,.85);mix-blend-mode:difference;padding-bottom:2px}
  .s .tocx{font-size:11px;line-height:1.9}
  .s .toch{font-size:13px;margin-bottom:4px}
  .s .tocr{display:flex;gap:6px}
  .s .tocr i{font-style:normal;opacity:.45;min-width:14px}
  .links{position:absolute;inset:0;overflow:visible}
  footer{margin-top:26px;text-align:center;font-family:"SF Mono",Menlo,monospace;font-size:10px;color:#8b8477;letter-spacing:.06em}
  .paper{transform-origin:top left}
  .pwrap{overflow:auto;padding:0 0 10px}
  .s.dim{opacity:.2;filter:grayscale(.5)}
  .s.hit{outline:2px solid #a8382a;outline-offset:3px}
  .sbar{position:sticky;top:0;z-index:6;display:flex;align-items:center;gap:8px;padding:8px 0 12px;flex-wrap:wrap;
        background:linear-gradient(#eae4d8 74%,rgba(234,228,216,0))}
  .sq{display:flex;align-items:center;gap:6px;flex:1;min-width:130px;border:1px solid rgba(25,23,19,.18);
      background:rgba(255,253,248,.94);border-radius:6px;padding:5px 9px;font-size:12px;color:#8b8477}
  .sq input{border:0;background:none;outline:none;font:inherit;color:#191713;flex:1;min-width:0}
  .sq b{font-family:"SF Mono",Menlo,monospace;font-size:10px;color:#8b8477;white-space:nowrap}
  .sbtn{border:1px solid rgba(25,23,19,.18);background:rgba(255,253,248,.94);border-radius:6px;
        font:inherit;font-size:11.5px;color:#3a352d;padding:5px 10px;cursor:pointer}
  .sbtn:hover{border-color:rgba(25,23,19,.42)}
  .sz{display:flex;align-items:center;border:1px solid rgba(25,23,19,.18);background:rgba(255,253,248,.94);border-radius:6px;overflow:hidden}
  .sz button{border:0;background:none;font:inherit;font-size:12px;padding:5px 8px;cursor:pointer;color:#3a352d}
  .sz button:hover{background:rgba(25,23,19,.06)}
  .sz span{font-family:"SF Mono",Menlo,monospace;font-size:10px;color:#8b8477;min-width:34px;text-align:center}
  .stocp{margin:0 0 14px;border:1px solid rgba(25,23,19,.14);background:rgba(255,253,248,.92);border-radius:8px;padding:10px 12px}
  .stoch{font-family:"SF Mono",Menlo,monospace;font-size:10px;letter-spacing:.12em;color:#8b8477;margin-bottom:6px}
  .stocg{display:grid;grid-template-columns:1fr 1fr;gap:2px 12px}
  .stogr{display:flex;gap:6px;border:0;background:none;font:inherit;font-size:12px;color:#3a352d;
         text-align:left;cursor:pointer;padding:3px 4px;border-radius:4px;overflow:hidden}
  .stogr:hover{background:rgba(25,23,19,.06)}
  .stogr i{font-style:normal;font-family:"SF Mono",monospace;font-size:9.5px;color:#8b8477;min-width:14px}
  .stogr span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .dayx .dayt{font-size:.9em;opacity:.8}
  .dayx .dayn{display:flex;align-items:baseline;gap:4px;margin-top:4px}
  .dayx .dayn b{font-size:2.6em;font-weight:400;font-family:"Songti SC",Georgia,serif;line-height:1}
  .dayx .dayn em{font-style:normal;font-size:.8em;opacity:.6}
  .dayx .dayn.late b{color:#a8382a}
  .dayx .daysrc{font-family:"SF Mono",monospace;font-size:9.5px;opacity:.55;margin-top:2px}
  .gx{position:relative}
  .gx .gxt{font-size:.92em;margin-bottom:6px}
  .gx .gxb{display:flex;flex-direction:column;gap:6px}
  .gx .gxr{display:flex;align-items:center;gap:6px}
  .gx .gxr span{width:34%;font-size:.78em;opacity:.62;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .gx .gxr em{position:relative;display:block;flex:1;height:9px;border-radius:3px;background:rgba(25,23,19,.06)}
  .gx .gxr em i{position:absolute;top:0;height:100%;border-radius:3px;background:rgba(168,56,42,.62)}
  .gxn{position:absolute;top:16px;bottom:0;width:1px;background:rgba(25,23,19,.28)}
  @media (max-width:680px){.stocg{grid-template-columns:1fr}.wrap{padding:22px 14px 48px}.sbar{gap:6px}
    .sq{min-width:100%}.sz{margin-left:auto}}
  @media print{body{background:#fff}.wrap{padding:0}.paper{box-shadow:none;background:#fff}header{border-color:#ddd}}
</style></head><body><div class="wrap">
<header><div><div class="eyebrow">INKSiME · 剪贴板</div><h1>${esc(name)}</h1></div>
<span class="badge">只读</span><span class="n">${list.length} 张 · ${stampTxt}</span></header>
<div class="sbar">
  <label class="sq">⌕<input id="sq" placeholder="找纸上写的字…" spellcheck="false"><b id="sn"></b></label>
  <button class="sbtn" id="stocb" type="button">目录</button>
  <div class="sz"><button id="szout" type="button" title="缩小">−</button><span id="dz">100%</span><button id="szin" type="button" title="放大">+</button><button id="szfit" type="button" title="适合窗口">适合</button></div>
</div>
<div class="stocp" id="stocp" hidden><div class="stoch">跳到哪一张</div><div class="stocg">${shifted.filter((o) => o.kind !== 'toc').slice(0, 40).map((o, i) => `<button class="stogr" type="button" data-go="s-${esc(o.id)}"><i>${i + 1}</i><span>${esc(logName(o, '一张纸'))}</span></button>`).join('')}</div></div>
<div class="pwrap" id="pw"><div class="paper" id="pp">
<svg class="links" width="${W}" height="${H}"><defs><marker id="a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L10 5L0 10z" fill="#4c463c"></path></marker></defs>${lines}</svg>
${shifted.map((s) => shareStickerHtml(s, shifted)).join('')}
</div></div>
<footer>由剪贴板生成的只读快照 · 这一页不会随板子改动</footer>
</div>
<script>
(function(){
  var W = ${W}, H = ${H};
  var pw = document.getElementById('pw');
  var pp = document.getElementById('pp');
  var dz = document.getElementById('dz');
  var z = 1, auto = true;
  function apply() {
    pp.style.transform = 'scale(' + z + ')';
    pw.style.height = Math.round(H * z) + 'px';
    pp.style.marginLeft = Math.max(0, Math.round((pw.clientWidth - W * z) / 2)) + 'px';
    dz.textContent = Math.round(z * 100) + '%';
  }
  function fit() {
    auto = true;
    z = Math.max(0.18, Math.min(1, (pw.clientWidth - 8) / W));
    apply();
  }
  function zoom(k) { auto = false; z = Math.max(0.18, Math.min(2, z * k)); apply(); }
  document.getElementById('szin').onclick = function(){ zoom(1.16); };
  document.getElementById('szout').onclick = function(){ zoom(1/1.16); };
  document.getElementById('szfit').onclick = fit;
  window.addEventListener('resize', function(){ if (auto) fit(); });
  fit();

  var q = document.getElementById('sq');
  var sn = document.getElementById('sn');
  q.addEventListener('input', function(){
    var t = q.value.trim().toLowerCase();
    var n = 0;
    document.querySelectorAll('.s').forEach(function(el){
      var hit = !t || (el.dataset.t || '').indexOf(t) >= 0;
      el.classList.toggle('dim', !!t && !hit);
      el.classList.toggle('hit', !!t && hit);
      if (t && hit) n++;
    });
    sn.textContent = t ? n + ' 张' : '';
  });

  var toc = document.getElementById('stocp');
  document.getElementById('stocb').onclick = function(){ toc.hidden = !toc.hidden; };
  toc.querySelectorAll('[data-go]').forEach(function(b){
    b.onclick = function(){
      var el = document.getElementById(b.dataset.go);
      if (!el) return;
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.add('hit');
      setTimeout(function(){ el.classList.remove('hit'); }, 1800);
    };
  });
})();
</script>
</body></html>`;
}


/* 自动归类的颜色盘（分组框会从这个色盘里挑） */
const RULE_COLORS = ['#a8382a', '#2f4f86', '#3f6b4a', '#8a5a2b', '#6b5a86', '#41636b'];

/**
 * 新贴进来的纸，按规则自己走进分组。
 * 只动"刚贴的这张"和它落进的那个框，不碰别的纸。
 */
function autoFileSticker(s) {
  const rules = Array.isArray(st.rules) ? st.rules : [];
  if (!rules.length || !s) return '';
  const hay = [
    s.text, s.sub, s.title,
    (s.items || []).map((i) => i.text).join(' '),
    (s.rows || []).map((r) => r.join(' ')).join(' '),
  ].filter(Boolean).join(' ').toLowerCase();
  if (!hay) return '';
  let filed = '';
  rules.forEach((r) => {
    const kw = String(r.kw || '').trim().toLowerCase();
    if (!kw || !hay.includes(kw)) return;
    const name = String(r.group || '自动归类').slice(0, 20);
    let g = st.groups.find((x) => x.name === name);
    if (!g) {
      g = { id: uid(), name, color: RULE_COLORS[st.groups.length % RULE_COLORS.length], ids: [], collapsed: false, x: 0, y: 0, w: 0, h: 0 };
      st.groups.push(g);
    }
    if (!g.ids.includes(s.id)) g.ids.push(s.id);
    let x1 = Infinity; let y1 = Infinity; let x2 = -Infinity; let y2 = -Infinity;
    g.ids.forEach((id) => {
      const o = st.stickers.find((z) => z.id === id);
      if (!o) return;
      x1 = Math.min(x1, o.x); y1 = Math.min(y1, o.y);
      x2 = Math.max(x2, o.x + o.w); y2 = Math.max(y2, o.y + o.h);
    });
    if (isFinite(x1)) {
      g.x = Math.round(x1 - 22);
      g.y = Math.round(y1 - 40);
      g.w = Math.round(x2 - x1 + 44);
      g.h = Math.round(y2 - y1 + 66);
    }
    if (!g.collapsed) filed = name;
  });
  return filed;
}

/** 把当下这块板子的整包状态排一次保存（模板 / 规则这类"非拖动"的改动要用） */
function scheduleStSave() {
  if (!st.boardId) return;
  scheduleBoardSave(st.boardId, {
    stickers: st.stickers.map((s) => ({ ...s })),
    links: st.links.map((l) => ({ ...l })),
    trash: st.trash.map((s) => ({ ...s })),
    log: st.log,
    groups: st.groups,
    marks: st.marks,
    snaps: st.snaps,
    stampWords: st.stampWords,
    order: st.order,
    orderOn: st.orderOn,
    inbox: st.inbox,
    autoArchive: st.autoArchive,
    rules: st.rules,
  });
}

/** 收件箱里下一个空位：一张压着一张，像随手放进去的 */
function inboxSlot() {
  if (!st.inbox) return null;
  const n = st.stickers.filter((s) => s.inInbox && !s.archivedAt).length;
  const k = n % 7;
  return {
    x: Math.round(st.inbox.x + 12 + k * 12),
    y: Math.round(st.inbox.y + 32 + k * 13),
    inbox: true,
  };
}

/** 引用贴纸底部那一行：它从哪块板子来的 */
function refFootHtml(s) {
  if (s.kind !== 'ref') return '';
  const name = s.refBoard || '另一块板子';
  const gone = s.refGone;
  return `<span class="stk-ref" title="${gone ? '原件已不存在' : `引用自「${esc(name)}」`}">
      ${icon('ref', 10)}<b>${gone ? '原件已删除' : esc(name)}</b></span>`;
}

/** 打开板子时把引用拉一遍：原件改了字，这边跟着变；原件没了就挂个"已删除" */
async function pullRefs(list) {
  const refs = (list || []).filter((s) => s.kind === 'ref' && s.ref && s.ref.boardId && !isArchived(s));
  if (!refs.length) return false;
  const byBoard = new Map();
  refs.forEach((s) => {
    if (!byBoard.has(s.ref.boardId)) byBoard.set(s.ref.boardId, []);
    byBoard.get(s.ref.boardId).push(s);
  });
  let dirty = false;
  for (const [bid, arr] of byBoard) {
    const meta = boardById(bid);
    const src = await loadBoard(bid).catch(() => null);
    arr.forEach((s) => {
      const name = meta ? meta.name : '一块已经删掉的板子';
      if (s.refBoard !== name) { s.refBoard = name; dirty = true; }
      const t = src && src.stickers.find((x) => x.id === s.ref.stickerId);
      if (!t) {
        if (!s.refGone) { s.refGone = true; dirty = true; }
        return;
      }
      if (s.refGone) { s.refGone = false; dirty = true; }
      if (typeof t.text === 'string' && t.text !== s.text) { s.text = t.text; dirty = true; }
    });
  }
  return dirty;
}


/** 撕边：按 id 生成一圈不规则的边，重渲染也不会变。 */
function tornPoints(w, h, seed) {
  const key = String(seed || 'x');
  let r = 7;
  for (let i = 0; i < key.length; i++) r = (r * 31 + key.charCodeAt(i)) % 99991;
  const rnd = () => { r = (r * 1103515245 + 12345) % 2147483648; return r / 2147483648; };
  const nx = Math.max(3, Math.round(w / 15));
  const ny = Math.max(3, Math.round(h / 15));
  const j = 2.4;
  const pts = [];
  for (let i = 0; i <= nx; i++) pts.push([(i / nx) * w, rnd() * j]);
  for (let i = 1; i <= ny; i++) pts.push([w - rnd() * j, (i / ny) * h]);
  for (let i = nx - 1; i >= 0; i--) pts.push([(i / nx) * w, h - rnd() * j]);
  for (let i = ny - 1; i >= 1; i--) pts.push([rnd() * j, (i / ny) * h]);
  return pts;
}

function tornPolygon(w, h, seed) {
  return `polygon(${tornPoints(w, h, seed).map((p) => `${p[0].toFixed(1)}px ${p[1].toFixed(1)}px`).join(',')})`;
}

/**
 * 一条随机但连续的撕口，返回两片互补的 clip-path。
 * 关键在"不整齐"：每段都带一点抖动和整体倾斜，看起来才像手撕的。
 */
function tearLine(w, h) {
  const n = 14;
  const base = h * 0.46;
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const drift = (t - 0.5) * h * 0.13;
    const jit = (Math.random() - 0.5) * h * 0.078;
    const y = clamp(base + drift + jit, h * 0.15, h * 0.85);
    pts.push([t * 100, (y / h) * 100]);
  }
  const f = (p) => `${p[0].toFixed(2)}% ${p[1].toFixed(2)}%`;
  const top = `polygon(0% 0%, 100% 0%, ${pts.slice().reverse().map(f).join(', ')})`;
  const bottom = `polygon(${pts.map(f).join(', ')}, 100% 100%, 0% 100%)`;
  return { top, bottom };
}

/* ============================== 显示偏好 ============================== */
/** 这四样是"看"的偏好，不属于某一块板子，存在 localStorage 里。 */
const VIEW_OPT = { sem: true, magnet: true, flow: true, fiber: true, rings: true, lamp: false, sun: true };
let SUN_TIMER = 0;
let viewOptLoaded = false;
function viewOpt() {
  if (!viewOptLoaded) {
    viewOptLoaded = true;
    try {
      const raw = JSON.parse(localStorage.getItem('inksime.boardView') || '{}');
      Object.keys(VIEW_OPT).forEach((k) => { if (typeof raw[k] === 'boolean') VIEW_OPT[k] = raw[k]; });
    } catch (e) { /* 隐私模式 */ }
  }
  return VIEW_OPT;
}
function saveViewOpt() {
  try { localStorage.setItem('inksime.boardView', JSON.stringify(VIEW_OPT)); } catch (e) { /* ignore */ }
}

/* ============================== 右侧工具栏 ============================== */
/**
 * Word 的 ribbon 是横着的，这里把它竖起来：一列分组、每组两列按钮。
 * 原则：**点一下就到**——不再有"工具 → 再找一项"这种二级抽屉。
 */
function ribBtn(id, ic, label, tip) {
  return `<button type="button" class="rib-btn" id="${id}" title="${esc(tip)}" aria-pressed="false">
      <span class="rb-ico">${icon(ic, 17)}</span><b>${esc(label)}</b><i class="rib-n" hidden>0</i></button>`;
}

/** 工具栏是收起还是展开：记住上次的选择，窄屏默认收起 */
function ribOpen() {
  try {
    const v = localStorage.getItem('inksime.ribbon');
    if (v === '0') return false;
    if (v === '1') return true;
  } catch (e) { /* 隐私模式读不到 localStorage */ }
  return typeof window !== 'undefined' ? window.innerWidth >= 900 : true;
}

/* ============================== board list ============================== */
/** 有真实缩略图就用真实的（保存时写进 meta 的纸色 + 位置），没有才退回合成的。 */
function realPreview(b) {
  const chips = Array.isArray(b.preview) ? b.preview.filter((c) => c && c.w) : [];
  if (!chips.length) return previewShapes(b.id);
  return chips.map((c) => `<i class="pv" style="left:${c.x}%;top:${c.y}%;width:${c.w}%;height:${c.h}%;` +
    `background:${PAPER_TINT[c.p] || '#f6e6a4'};--r:${c.r || 0}deg"></i>`).join('');
}

function previewShapes(id) {
  // a small deterministic collage, so every card looks different before it is opened
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 9973;
  const palette = ['#f6e6a4', '#d9c2a0', '#f3d8d3', '#d6e7ec', '#fffdf6'];
  const spots = [[9, 13], [44, 9], [21, 45], [56, 41]];
  return spots.map(([x, y], i) => {
    h = (h * 37 + 11) % 9973;
    const c = palette[h % palette.length];
    const w = 30 + (h % 11);
    const ht = 25 + (h % 10);
    const rot = (h % 11) - 5;
    const pin = i === 0 ? '<b></b>' : '';
    return `<i class="pv" style="left:${x}%;top:${y}%;width:${w}%;height:${ht}%;background:${c};transform:rotate(${rot}deg)">${pin}</i>`;
  }).join('');
}

export function renderBoards(ctx) {
  const list = boardList();
  const total = list.reduce((n, b) => n + (b.count || 0), 0);
  const last = list.reduce((t, b) => Math.max(t, b.updatedAt || b.createdAt || 0), 0);

  const html = `
    ${boardHead('Boards · 随便贴', '剪贴板',
      `<button class="btn sm" data-act="new">${icon('plus', 15)} 新建剪贴板</button>`)}
    <p class="page-sub">一块可以无限延伸的板子。贴纸能拖动、旋转、缩放，位置由你决定。</p>
    <div class="dir-bar">
      <label class="dir-search">${icon('search', 14)}
        <input id="dirQ" placeholder="找一块板子（名字 / 里面写的字）…" spellcheck="false">
        <button type="button" id="dirQx" hidden aria-label="清掉">${icon('x', 12)}</button>
      </label>
      <div class="dir-seg" data-sort>
        <button type="button" data-s="recent" class="on">最近改动</button>
        <button type="button" data-s="name">按名字</button>
        <button type="button" data-s="count">按张数</button>
      </div>
      <div class="dir-seg dir-view" data-view>
        <button type="button" data-v="grid" title="卡片" class="on">${icon('grid', 13)}</button>
        <button type="button" data-v="list" title="目录">${icon('order', 13)}</button>
      </div>
    </div>
    <div class="dir-stats" id="dirStats">
      <b>${list.length}</b> 块板子 <i>·</i> <b>${total}</b> 张纸${last ? ` <i>·</i> 最后改动 ${esc(relTime(last))}` : ''}
    </div>
    <div class="dir-body" id="dirBody"></div>`;

  return {
    html,
    bind(root) {
      const body = root.querySelector('#dirBody');
      const stats = root.querySelector('#dirStats');
      const qEl = root.querySelector('#dirQ');
      const qx = root.querySelector('#dirQx');
      let q = '';
      let sort = 'recent';
      let view = localStorage.getItem('inksime.dirView') === 'list' ? 'list' : 'grid';

      root.querySelectorAll('[data-view] [data-v]').forEach((b) => b.classList.toggle('on', b.dataset.v === view));

      const cardHtml = (b, i) => `
        <article class="board-card" data-open="${b.id}" data-name="${esc(b.name)}" data-count="${b.count || 0}"
          data-at="${b.updatedAt || b.createdAt || 0}" style="--i:${Math.min(i, 12)}">
          <div class="bc-preview"><div class="bc-fill">${realPreview(b)}</div></div>
          <div class="bc-body">
            <div class="bc-name">${esc(b.name)}</div>
            <div class="bc-meta">${b.count || 0} 张 · ${esc(relTime(b.updatedAt || b.createdAt))}</div>
          </div>
          <button class="btn quiet icon bc-more" data-more="${b.id}" title="更多">${icon('more', 16)}</button>
        </article>`;

      const rowHtml = (b) => `
        <article class="dir-row" data-open="${b.id}">
          <span class="dr-pv"><span class="bc-fill">${realPreview(b)}</span></span>
          <span class="dr-main"><b>${esc(b.name)}</b><em>${b.count || 0} 张 · ${esc(relTime(b.updatedAt || b.createdAt))}</em></span>
          <span class="dr-n">${b.count || 0}</span>
          <button class="btn quiet icon" data-more="${b.id}" title="更多">${icon('more', 15)}</button>
        </article>`;

      const draw = () => {
        const needle = q.trim().toLowerCase();
        let items = list.filter((b) => !needle
          || String(b.name || '').toLowerCase().includes(needle));
        items = items.slice().sort((a, b) => {
          if (sort === 'name') return String(a.name).localeCompare(String(b.name), 'zh');
          if (sort === 'count') return (b.count || 0) - (a.count || 0);
          return (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0);
        });

        if (!list.length) {
          body.innerHTML = `<div class="empty" style="padding:56px 20px">
             <div class="q">还没有剪贴板。建一块，随手贴点什么。</div>
             <button class="btn sm" data-act="new">新建第一块</button></div>`;
          stats.innerHTML = '<b>0</b> 块板子';
          return;
        }
        if (!items.length) {
          body.innerHTML = `<div class="empty" style="padding:44px 20px">
            <div class="q">没有名字里带「${esc(q)}」的板子。</div>
            <p class="hint">只找名字。想找板子里写的字，进去之后按 ⌘F。</p></div>`;
          return;
        }
        body.innerHTML = view === 'list'
          ? `<div class="dir-list">${items.map(rowHtml).join('')}</div>`
          : `<div class="board-grid">${items.map(cardHtml).join('')}</div>`;
        stats.innerHTML = `<b>${list.length}</b> 块板子 <i>·</i> <b>${total}</b> 张纸`
          + `${last ? ` <i>·</i> 最后改动 ${esc(relTime(last))}` : ''}`
          + `${needle ? ` <i>·</i> 找到 ${items.length} 块` : ''}`;

        body.querySelectorAll('[data-act="new"]').forEach((b) => { b.onclick = (e) => { e.stopPropagation(); newBoard(); }; });
        body.querySelectorAll('[data-open]').forEach((c) => {
          c.onclick = (e) => {
            if (e.target.closest('[data-more]')) return;
            ctx.go('#/board/' + c.dataset.open);
          };
          if (view === 'grid') {
            c.addEventListener('pointermove', (e) => {
              const r = c.getBoundingClientRect();
              const nx = (e.clientX - r.left) / r.width - 0.5;
              const ny = (e.clientY - r.top) / r.height - 0.5;
              c.style.setProperty('--ry', (nx * 5).toFixed(2) + 'deg');
              c.style.setProperty('--rx', (-ny * 4).toFixed(2) + 'deg');
              c.style.setProperty('--mx', ((nx + 0.5) * 100).toFixed(1) + '%');
              c.style.setProperty('--my', ((ny + 0.5) * 100).toFixed(1) + '%');
            });
            c.addEventListener('pointerleave', () => {
              c.style.setProperty('--ry', '0deg');
              c.style.setProperty('--rx', '0deg');
            });
          }
        });
        body.querySelectorAll('[data-more]').forEach((b) => b.onclick = (e) => {
          e.stopPropagation();
          const board = boardById(b.dataset.more);
          if (board) openBoardMenu(board, ctx);
        });
      };

      const newBoard = async () => {
        const name = await askName('新建剪贴板', '例如：灵感墙、旅行、读书笔记');
        if (name === null) return;
        const board = createBoard(name || '未命名剪贴板');
        SND.spread();          // 铺开一张新纸
        ctx.go('#/board/' + board.id);
      };

      root.querySelectorAll('[data-act="new"]').forEach((b) => { b.onclick = newBoard; });

      qEl.addEventListener('input', () => {
        q = qEl.value;
        qx.hidden = !q;
        draw();
      });
      qx.onclick = () => { qEl.value = ''; q = ''; qx.hidden = true; qEl.focus(); draw(); };
      root.querySelectorAll('[data-sort] [data-s]').forEach((b) => b.onclick = () => {
        sort = b.dataset.s;
        root.querySelectorAll('[data-sort] [data-s]').forEach((x) => x.classList.toggle('on', x === b));
        SND.tap(0.015);
        draw();
      });
      root.querySelectorAll('[data-view] [data-v]').forEach((b) => b.onclick = () => {
        view = b.dataset.v;
        localStorage.setItem('inksime.dirView', view);
        root.querySelectorAll('[data-view] [data-v]').forEach((x) => x.classList.toggle('on', x === b));
        SND.tap(0.015);
        draw();
      });

      draw();
    },
  };
}

function askName(title, placeholder) {
  return new Promise((resolve) => {
    openSheet({
      title, narrow: true,
      body: `<label class="field" style="margin:0"><span class="lab">名称</span>
        <input class="input" id="bmName" placeholder="${esc(placeholder)}" data-autofocus></label>`,
      footer: `<button class="btn ghost sm" id="bmCancel">取消</button>
               <button class="btn sm" id="bmOk" style="margin-left:auto">确定</button>`,
      onMount(sheet) {
        const input = sheet.querySelector('#bmName');
        const done = (v) => { closeSheet(true); resolve(v); };
        sheet.querySelector('#bmOk').onclick = () => done(input.value.trim());
        sheet.querySelector('#bmCancel').onclick = () => done(null);
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(input.value.trim()); });
      },
      onClose() { resolve(null); },
    });
  });
}

function openBoardMenu(board, ctx) {
  openSheet({
    title: board.name, narrow: true,
    body: `<div class="li" data-a="rename" style="cursor:pointer">
        <div class="li-main"><span class="li-title">重命名</span><span class="li-sub">${board.count || 0} 张贴纸</span></div>
        ${icon('edit', 15)}
      </div>
      <div class="li" data-a="del" style="cursor:pointer">
        <div class="li-main"><span class="li-title" style="color:var(--accent)">删除这块剪贴板</span>
        <span class="li-sub">贴纸会一起删除，无法恢复</span></div>
        ${icon('trash', 15)}
      </div>`,
    onMount(sheet) {
      sheet.querySelector('[data-a="rename"]').onclick = async () => {
        closeSheet(true);
        const name = await askName('重命名', board.name);
        if (!name) return;
        renameBoard(board.id, name);
        ctx.rerender();
      };
      sheet.querySelector('[data-a="del"]').onclick = async () => {
        const ok = await confirmDialog({
          title: '删除「' + board.name + '」？',
          body: '这块板子上的贴纸会一起删除，无法恢复。',
          confirmText: '删除', danger: true,
        });
        if (!ok) return;
        await deleteBoard(board.id);
        closeSheet(true);
        toast('已删除');
        ctx.rerender();
      };
    },
  });
}

/* ============================== the canvas ============================== */
const sizeLabel = () => `${st.stickers.length} 张 · ${kb(approxBytes(JSON.stringify(st.stickers)))}`;

function computeWorld(stickers) {
  let mx = 0;
  let my = 0;
  for (const s of stickers) {
    mx = Math.max(mx, s.x + s.w);
    my = Math.max(my, s.y + s.h);
  }
  return { w: Math.max(3200, Math.ceil(mx + 700)), h: Math.max(2000, Math.ceil(my + 500)) };
}

function todoItemsHtml(s) {
  return (s.items || []).map((it) => `
    <li class="${it.done ? 'done' : ''}" data-item="${it.id}">
      <button type="button" class="cb" data-check="${it.id}" aria-label="${it.done ? '取消勾选' : '勾选'}"><span></span></button>
      <input class="it" data-text="${it.id}" value="${esc(it.text || '')}" placeholder="…" spellcheck="false">
    </li>`).join('') + '<li class="add-row"><button type="button" class="add" data-add>＋ 一项</button></li>';
}

function todoListHtml(s) {
  return `<ul>${todoItemsHtml(s)}</ul>`;
}

/** A checklist sticker: real checkboxes, strikethrough, Enter to add a row. */
function bindTodo(el, s, persist) {
  const wrap = el.querySelector('.stk-todo');
  if (!wrap) return;
  if (!Array.isArray(s.items) || !s.items.length) {
    s.items = [{ id: uid(), text: '', done: false }];
  }
  const titleEl = wrap.querySelector('[data-title]');
  const listEl = wrap.querySelector('ul');

  titleEl.addEventListener('input', () => { s.text = titleEl.value; persist(); });

  const focusItem = (id) => {
    const inp = listEl.querySelector('[data-text="' + id + '"]');
    if (inp) {
      inp.focus();
      inp.setSelectionRange?.(inp.value.length, inp.value.length);
    }
  };
  const rebuild = (focusId) => {
    listEl.innerHTML = todoItemsHtml(s);
    if (focusId) focusItem(focusId);
  };

  // the checkbox and the add button work without entering edit mode
  wrap.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.cb, .add')) e.stopPropagation();
  });

  wrap.addEventListener('click', (e) => {
    const cb = e.target.closest('[data-check]');
    if (cb) {
      const it = s.items.find((x) => x.id === cb.dataset.check);
      if (!it) return;
      it.done = !it.done;
      SND.tick();
      cb.closest('li').classList.toggle('done', it.done);
      cb.setAttribute('aria-label', it.done ? '取消勾选' : '勾选');
      persist();
      return;
    }
    if (e.target.closest('[data-add]')) {
      const item = { id: uid(), text: '', done: false };
      s.items.push(item);
      rebuild(item.id);
      persist();
    }
  });

  listEl.addEventListener('input', (e) => {
    const inp = e.target.closest('[data-text]');
    if (!inp) return;
    const it = s.items.find((x) => x.id === inp.dataset.text);
    if (it) { it.text = inp.value; persist(); }
  });

  listEl.addEventListener('keydown', (e) => {
    const inp = e.target.closest('[data-text]');
    if (!inp) return;
    const idx = s.items.findIndex((x) => x.id === inp.dataset.text);
    if (e.key === 'Enter') {
      e.preventDefault();
      const item = { id: uid(), text: '', done: false };
      s.items.splice(idx + 1, 0, item);
      rebuild(item.id);
      persist();
    } else if (e.key === 'Backspace' && !inp.value && s.items.length > 1) {
      e.preventDefault();
      s.items.splice(idx, 1);
      rebuild(s.items[Math.max(0, idx - 1)].id);
      persist();
    }
  });
}

/** 打卡卡：七格，点一下就盖个章 */
function bindHabit(el, s, persist) {
  const wrap = el.querySelector('.stk-habit');
  if (!wrap) return;
  if (!Array.isArray(s.days)) s.days = [false, false, false, false, false, false, false];
  const title = wrap.querySelector('[data-habit-title]');
  title.addEventListener('input', () => { s.text = title.value; persist(); });
  const sum = wrap.querySelector('[data-habit-sum]');
  wrap.querySelectorAll('[data-day]').forEach((b) => {
    b.addEventListener('pointerdown', (e) => e.stopPropagation());
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      const i = Number(b.dataset.day);
      s.days[i] = !s.days[i];
      b.classList.toggle('on', !!s.days[i]);
      b.setAttribute('aria-pressed', String(!!s.days[i]));
      b.classList.remove('pop');
      void b.offsetWidth;
      b.classList.add('pop');
      if (s.days[i]) SND.latch(); else SND.tap(0.02);
      if (sum) sum.textContent = `${s.days.filter(Boolean).length}/7`;
      persist();
    });
  });
}

/** 代码卡：行号跟着走、Tab 缩进、右上角一键复制 */
function bindCode(el, s, persist) {
  const ta = el.querySelector('[data-code-ta]');
  const nums = el.querySelector('[data-code-nums]');
  if (!ta) return;
  const grow = () => {
    const n = Math.max(1, ta.value.split('\n').length);
    if (nums) nums.textContent = Array.from({ length: n }, (_, i) => i + 1).join('\n');
  };
  grow();
  ta.addEventListener('input', () => { s.text = ta.value; grow(); persist(); });
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      const p0 = ta.selectionStart;
      ta.setRangeText('  ', p0, ta.selectionEnd, 'end');
      s.text = ta.value;
      grow();
      persist();
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      ta.blur();
    }
  });
  // 换语言：双击标签，在几种常用语言之间轮转
  const langEl = el.querySelector('[data-code-lang]');
  langEl?.addEventListener('dblclick', (e) => {
    e.stopPropagation();
    const i = Math.max(0, CODE_LANGS.findIndex((l) => l.id === (s.lang || 'text')));
    s.lang = CODE_LANGS[(i + 1) % CODE_LANGS.length].id;
    langEl.textContent = s.lang;
    persist();
  });
  const copy = el.querySelector('[data-code-copy]');
  copy?.addEventListener('pointerdown', (e) => e.stopPropagation());
  copy?.addEventListener('click', async (e) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(ta.value);
      toast('代码已复制');
      copy.classList.add('done');
      setTimeout(() => copy.classList.remove('done'), 900);
      SND.linkTick && SND.linkTick();
    } catch (err) {
      toast('浏览器不允许写剪贴板', 'err');
    }
  });
}

/** 链接卡：标题和地址都能改，右侧按钮在新窗口打开 */
function bindLink(el, s, persist) {
  const title = el.querySelector('[data-link-title]');
  const url = el.querySelector('[data-link-url]');
  const badge = el.querySelector('[data-link-badge]');
  const sync = () => {
    const host = hostOf(s.text || '');
    if (badge) badge.textContent = (host || 'L').slice(0, 1).toUpperCase();
  };
  title?.addEventListener('pointerdown', (e) => e.stopPropagation());
  url?.addEventListener('pointerdown', (e) => e.stopPropagation());
  title?.addEventListener('input', () => { s.title = title.value; persist(); });
  url?.addEventListener('input', () => { s.text = url.value.trim(); sync(); persist(); });
  const open = el.querySelector('[data-link-open]');
  open?.addEventListener('pointerdown', (e) => e.stopPropagation());
  open?.addEventListener('click', (e) => {
    e.stopPropagation();
    const u = String(s.text || '').trim();
    if (!/^https?:\/\//i.test(u)) { toast('先把它改成 http(s) 开头的地址', 'err'); return; }
    window.open(u, '_blank', 'noopener');
    SND.tap(0.02);
  });
}

/** 引文卡：正文 + 出处 */
function bindQuote(el, s, persist) {
  const body = el.querySelector('[data-quote-text]');
  const src = el.querySelector('[data-quote-src]');
  body?.addEventListener('input', () => { s.text = body.value; persist(); });
  src?.addEventListener('input', () => { s.sub = src.value; persist(); });
  src?.addEventListener('pointerdown', (e) => e.stopPropagation());
  body?.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); body.blur(); } });
}

/** 迷你表格：Tab / 回车走格，回车在最后一格时加一行 */
function bindTable(el, s, persist) {
  const wrap = el.querySelector('[data-mini-table]');
  if (!wrap) return;
  if (!Array.isArray(s.rows) || !s.rows.length) s.rows = [['', '', ''], ['', '', ''], ['', '', '']];
  const cellAt = (r, c) => wrap.querySelector(`.mt-cell[data-r="${r}"][data-c="${c}"]`);
  const bindCell = (inp) => {
    inp.addEventListener('pointerdown', (e) => e.stopPropagation());
    inp.addEventListener('input', () => {
      const r = Number(inp.dataset.r);
      const c = Number(inp.dataset.c);
      if (!s.rows[r]) s.rows[r] = [];
      s.rows[r][c] = inp.value;
      persist();
    });
    inp.addEventListener('keydown', (e) => {
      const r = Number(inp.dataset.r);
      const c = Number(inp.dataset.c);
      const cols = (s.rows[0] || []).length || 3;
      if (e.key === 'Enter') {
        e.preventDefault();
        if (r === s.rows.length - 1) addRow();
        cellAt(r + 1, c)?.focus();
      } else if (e.key === 'Tab') {
        e.preventDefault();
        const nr = e.shiftKey ? (c === 0 ? r - 1 : r) : (c === cols - 1 ? r + 1 : r);
        const nc = e.shiftKey ? (c === 0 ? cols - 1 : c - 1) : (c === cols - 1 ? 0 : c + 1);
        const next = cellAt(nr, nc);
        if (next) next.focus();
        else if (!e.shiftKey) { addRow(); cellAt(s.rows.length - 1, nc)?.focus(); }
      } else if (e.key === 'Escape') {
        e.stopPropagation();
        inp.blur();
      }
    });
  };
  const addRow = () => {
    const cols = (s.rows[0] || []).length || 3;
    s.rows.push(Array.from({ length: cols }, () => ''));
    persist();
    // 只补一行 DOM，不整块重绘（否则输入焦点会丢）
    const row = document.createElement('div');
    row.className = 'mt-row';
    row.innerHTML = Array.from({ length: cols }, (_, c) =>
      `<input class="mt-cell" data-r="${s.rows.length - 1}" data-c="${c}" value="" spellcheck="false">`).join('');
    wrap.insertBefore(row, wrap.querySelector('[data-mt-add]'));
    row.querySelectorAll('.mt-cell').forEach(bindCell);
  };
  wrap.querySelectorAll('.mt-cell').forEach(bindCell);
  const add = wrap.querySelector('[data-mt-add]');
  add?.addEventListener('pointerdown', (e) => e.stopPropagation());
  add?.addEventListener('click', (e) => { e.stopPropagation(); addRow(); SND.tick(); });
}

/** 印章 / 大数字：文字直接写在纸上（contenteditable），双击才可改 */
function bindRich(el, s, persist) {
  const map = [
    ['[data-stamp-text]', 'text'],
    ['[data-stamp-sub]', 'sub'],
    ['[data-num-text]', 'text'],
    ['[data-num-cap]', 'sub'],
  ];
  map.forEach(([sel, key]) => {
    const node = el.querySelector(sel);
    if (!node) return;
    node.addEventListener('input', () => {
      s[key] = node.textContent.slice(0, key === 'text' && sel.includes('num') ? 4 : 40);
      persist();
    });
    node.addEventListener('blur', () => {
      node.setAttribute('contenteditable', 'false');
      const v = (node.textContent || '').trim();
      if (!v) { node.textContent = key === 'text' ? (sel.includes('num') ? '01' : '已完成') : ''; }
      s[key] = node.textContent;
      persist();
    });
  });
}

function todoInnerHtml(s) {
  return `<div class="stk-todo">
      <input class="todo-title" data-title value="${esc(s.text || '')}" placeholder="清单" spellcheck="false">
      ${todoListHtml(s)}
    </div>`;
}

function photoInnerHtml(s) {
  const img = safeImage(s.image);
  return `<div class="stk-photo${img ? '' : ' empty'}">
      ${img ? `<img src="${img}" alt="" draggable="false">` : '<span class="ph-hint">点这里选一张图</span>'}
    </div>
    <textarea class="stk-cap" spellcheck="false" placeholder="写一句说明">${esc(s.text || '')}</textarea>`;
}

const STAMP_PRESETS = ['已完成', '重要', '待办', '已读', '加急', '已归档'];

function stampInnerHtml(s) {
  const mask = holeMaskCss(s.holes);
  return `<div class="stk-stamp${Array.isArray(s.holes) && s.holes.length ? ' worn' : ''}" style="${mask}">
      <b data-stamp-text>${esc(s.text || '已完成')}</b>
      <i data-stamp-sub>${esc(s.sub || '')}</i>
    </div>`;
}

function habitInnerHtml(s) {
  const days = Array.isArray(s.days) ? s.days : [];
  const wk = ['一', '二', '三', '四', '五', '六', '日'];
  return `<div class="stk-habit">
      <input class="habit-title" data-habit-title value="${esc(s.text || '这周')}" placeholder="这周" spellcheck="false">
      <div class="habit-row">
        ${wk.map((d, i) => `<button type="button" class="hb${days[i] ? ' on' : ''}" data-day="${i}" aria-pressed="${days[i] ? 'true' : 'false'}"><span>${d}</span><b></b></button>`).join('')}
      </div>
      <div class="habit-sum" data-habit-sum>${days.filter(Boolean).length}/7</div>
    </div>`;
}

function numberInnerHtml(s) {
  return `<div class="stk-num">
      <b data-num-text contenteditable="false" spellcheck="false">${esc(String(s.text || '01'))}</b>
      <i data-num-cap contenteditable="false" spellcheck="false">${esc(s.sub || '')}</i>
    </div>`;
}

/* ---------------------------------------------------------------
   橡皮擦留下的洞：一串径向渐变叠在一起，用 mask-composite:intersect
   把"洞"从印章里抠掉。洞是随机的，擦不干净，会留下脏脏的痕迹。
   --------------------------------------------------------------- */
function holeMaskCss(holes) {
  if (!Array.isArray(holes) || !holes.length) return '';
  // 每个洞一层径向渐变（圆内透明、圆外黑），层与层用 intersect：
  // alpha 相乘 → 任意一层是透明的，那个位置就被擦掉。
  // 边缘留一点羽化：擦痕是"蹭掉的"，不是"剪掉的"
  const layers = holes.map(([x, y, r]) => `radial-gradient(circle ${r.toFixed(1)}px at ${x.toFixed(1)}px ${y.toFixed(1)}px, transparent 90%, #000 100%)`);
  const mask = `${layers.join(',')},linear-gradient(#000,#000)`;
  const comp = `${holes.map(() => 'intersect').join(',')},intersect`;
  return `-webkit-mask-image:${mask};mask-image:${mask};-webkit-mask-composite:source-in;mask-composite:${comp};`;
}

/* 盖在贴纸上的印章（跟着贴纸走，翻面时一起转过去） */
function stampOverlayHtml(s, face = 'front') {
  const list = (Array.isArray(s.stamps) ? s.stamps : []).filter((o) => (o.face || 'front') === face);
  if (!list.length) return '';
  /* 折角是一层"折过去的纸"，印章要按先后排：
     折角之前盖的章被折角压住（z 4），折角之后再盖的章压在折角上面（z 7），
     折痕会从墨上过一道（.stk-crease）——像真按在一块折起来的地方。 */
  const flapAt = face === 'front' && s.flap && s.flap.t ? Number(s.flap.at) || 0 : 0;
  return list.map((o) => {
    const over = !!flapAt && (Number(o.at) || 0) > flapAt;
    const z = flapAt ? (over ? 7 : 4) : 6;
    return `<span class="stk-stamp-ov ink-${safeStampInk(o.ink)} shape-${safeStampShape(o.shape)}${o.erased ? ' erased' : ''}${Array.isArray(o.holes) && o.holes.length ? ' worn' : ''}" data-ov="${o.id}"
      style="left:${Number(o.x) || 0}px;top:${Number(o.y) || 0}px;--srot:${Number(o.rot) || -5}deg;--ssc:${Number(o.sc) || 1};--sw:${clamp(Number(o.worn) || 0, 0, 1).toFixed(2)};z-index:${z};${holeMaskCss(o.holes)}">
      <b>${esc(o.text || '已完成')}</b>${o.sub ? `<i>${esc(o.sub)}</i>` : ''}
    </span>`;
  }).join('');
}

const stampCount = (s) => (Array.isArray(s.stamps) ? s.stamps.length : 0);

const STAMP_INKS = [
  { id: 'red', label: '朱红', color: '#a8382a' },
  { id: 'blue', label: '靛蓝', color: '#2f4f86' },
  { id: 'black', label: '墨黑', color: '#2a2723' },
  { id: 'green', label: '竹绿', color: '#3f6b4a' },
  { id: 'ochre', label: '赭石', color: '#8a5a2b' },
];
const STAMP_SHAPES = [
  { id: 'square', label: '方' },
  { id: 'round', label: '圆' },
  { id: 'oval', label: '椭圆' },
  { id: 'double', label: '双框' },
];
const safeStampInk = (v) => (STAMP_INKS.some((k) => k.id === v) ? v : 'red');
const safeStampShape = (v) => (STAMP_SHAPES.some((k) => k.id === v) ? v : 'square');

/* 背面：一张纸翻过来的样子，能写字，也会告诉你写了多少 */
function backFaceHtml(s) {
  const d = new Date(s.updatedAt || s.createdAt || Date.now());
  const when = `${d.getMonth() + 1}.${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const note = typeof s.note === 'string' ? s.note : '';
  const ovs = stampCount(s);
  return `<div class="bk-top">
      <span>背面</span>
      <em>${esc(when)}</em>
    </div>
    <textarea class="stk-note" spellcheck="false" placeholder="写点只有自己看的…">${esc(note)}</textarea>
    <div class="bk-foot">
      <span data-note-n>${note.length}</span>
      <span>字</span>
      ${ovs ? `<span class="bk-sep"></span><span>${ovs} 枚印章</span>` : ''}
      <button type="button" class="bk-flip" data-flip="1" title="翻回正面">翻回正面</button>
    </div>
    ${stampOverlayHtml(s, 'back')}`;
}

/* ---------------- 代码卡 ---------------- */
const CODE_LANGS = [
  { id: 'text', label: '纯文本' },
  { id: 'js', label: 'JavaScript' },
  { id: 'ts', label: 'TypeScript' },
  { id: 'py', label: 'Python' },
  { id: 'sh', label: 'Shell' },
  { id: 'json', label: 'JSON' },
  { id: 'html', label: 'HTML' },
  { id: 'css', label: 'CSS' },
];

function codeInnerHtml(s) {
  const code = typeof s.text === 'string' ? s.text : '';
  const n = Math.max(1, code.split('\n').length);
  const nums = Array.from({ length: n }, (_, i) => i + 1).join('\n');
  return `<div class="code-head">
      <span class="code-lang" data-code-lang title="双击换语言">${esc(s.lang || 'text')}</span>
      <button type="button" class="code-copy" data-code-copy title="复制这段代码">${icon('copy', 12)}<b>复制</b></button>
    </div>
    <div class="code-body">
      <pre class="code-nums" data-code-nums aria-hidden="true">${nums}</pre>
      <textarea class="code-ta" data-code-ta spellcheck="false" wrap="off" placeholder="贴一段代码…">${esc(code)}</textarea>
    </div>`;
}

/* ---------------- 链接卡 ---------------- */
const hostOf = (url) => {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch (e) { return ''; }
};

function linkInnerHtml(s) {
  const url = String(s.text || '');
  const host = hostOf(url);
  const title = s.title || host || '还没有链接';
  return `<div class="link-card">
      <span class="link-badge" data-link-badge>${esc((host || 'L').slice(0, 1).toUpperCase())}</span>
      <div class="link-main">
        <input class="link-title" data-link-title value="${esc(title)}" spellcheck="false" placeholder="给它起个名字">
        <input class="link-url" data-link-url value="${esc(url)}" spellcheck="false" placeholder="https://…">
      </div>
      <button type="button" class="link-open" data-link-open title="在新窗口打开">${icon('open', 14)}</button>
    </div>`;
}

/* ---------------- 引文卡 ---------------- */
function quoteInnerHtml(s) {
  return `<div class="quote-wrap">
      <span class="quote-quote" aria-hidden="true">“</span>
      <textarea class="quote-text" data-quote-text spellcheck="false" placeholder="摘一段话…">${esc(s.text || '')}</textarea>
      <input class="quote-src" data-quote-src value="${esc(s.sub || '')}" spellcheck="false" placeholder="—— 出处">
    </div>`;
}

/* ---------------- 迷你表格 ---------------- */
function tableInnerHtml(s) {
  const rows = Array.isArray(s.rows) && s.rows.length ? s.rows : [['', '', ''], ['', '', ''], ['', '', '']];
  return `<div class="mini-table" data-mini-table>
      ${rows.map((row, r) => `<div class="mt-row">${row.map((cell, c) =>
        `<input class="mt-cell" data-r="${r}" data-c="${c}" value="${esc(cell || '')}" spellcheck="false"${r === 0 ? ' data-head="1"' : ''}>`
      ).join('')}</div>`).join('')}
      <button type="button" class="mt-add" data-mt-add title="加一行">+ 行</button>
    </div>`;
}

/* ---------------- 二维码卡 ---------------- */
function qrInnerHtml(s) {
  return `<div class="qr-card">
      <canvas class="qr-cv" data-qr width="420" height="420" aria-label="二维码"></canvas>
      <input class="qr-url" data-qr-url value="${esc(s.text || '')}" spellcheck="false" placeholder="贴一个网址或一句话">
    </div>`;
}

/* ---------------- 任务进度卡：环按"做完的项"算，不由人估 ---------------- */
const safeColor = (v) => (/^#[0-9a-fA-F]{3,8}$/.test(String(v || '')) ? String(v) : '#a8382a');
const progressStats = (tasks) => {
  const total = tasks.length;
  const done = tasks.filter((t) => t.done).length;
  return { total, done, pct: total ? Math.round((done / total) * 100) : 0 };
};

function progressInnerHtml(s) {
  const tasks = Array.isArray(s.tasks) ? s.tasks : [];
  const { total, done, pct } = progressStats(tasks);
  const R = 27;
  const C = 2 * Math.PI * R;
  const off = C * (1 - pct / 100);
  return `<div class="prog-card">
      <input class="prog-title" data-prog-title value="${esc(s.text || '')}" spellcheck="false" placeholder="在做什么">
      <div class="prog-body">
        <div class="prog-ring" data-pct="${pct}">
          <svg viewBox="0 0 64 64" aria-hidden="true">
            <circle class="pg-bg" cx="32" cy="32" r="${R}"></circle>
            <circle class="pg-fill" cx="32" cy="32" r="${R}" style="stroke-dasharray:${C.toFixed(2)};stroke-dashoffset:${off.toFixed(2)}"></circle>
          </svg>
          <b data-prog-pct>${pct}%</b>
          <em data-prog-n>${done}/${total}</em>
        </div>
        <ul class="prog-list">
          ${tasks.map((t, i) => `<li class="${t.done ? 'done' : ''}" data-pt="${i}">
            <button type="button" class="pcb" data-pdone="${i}" aria-label="${t.done ? '取消' : '完成'}"><span></span></button>
            <input class="ptext" data-ptext="${i}" value="${esc(t.text || '')}" placeholder="一件事" spellcheck="false">
          </li>`).join('')}
          <li class="prog-add"><button type="button" data-padd>＋ 一件事</button></li>
        </ul>
      </div>
    </div>`;
}

/* ---------------- 色板卡 ---------------- */
function swatchInnerHtml(s) {
  const colors = (Array.isArray(s.colors) ? s.colors : []).slice(0, 12);
  return `<div class="sw-card">
      <div class="sw-grid">
        ${colors.map((c) => `<button type="button" class="sw-chip" data-sc="${esc(safeColor(c))}" style="--c:${esc(safeColor(c))}"
            title="${esc(safeColor(c))} · 点一下复制，双击删掉"><i></i><b>${esc(safeColor(c).replace('#', ''))}</b></button>`).join('')}
        <button type="button" class="sw-add" data-sadd title="加一个颜色">＋</button>
      </div>
      <span class="sw-tip">点色块复制 · 双击删掉${st.stickers.some((o) => o.kind === 'photo' && o.image && o.id !== s.id) ? '<button type="button" class="sw-from" data-simg>从照片取色</button>' : ''}</span>
    </div>`;
}

/* ---------------- 目录卡：内容从板子上实时算 ---------------- */
function tocInnerHtml(s) {
  const list = st.stickers.filter((o) => o.id !== s.id && !isArchived(o));
  const order = Array.isArray(st.order) ? st.order : [];
  const ordered = order.map((id) => list.find((x) => x.id === id)).filter(Boolean);
  const seen = new Set(ordered.map((x) => x.id));
  const all = [...ordered, ...list.filter((x) => !seen.has(x.id))].slice(0, 40);
  return `<div class="toc-card">
      <div class="toc-head"><b>目录</b><em>${all.length} 张</em></div>
      <div class="toc-list">
        ${all.map((o, i) => {
          const k = order.indexOf(o.id);
          return `<button type="button" class="toc-row" data-toc="${o.id}">
            <i>${k >= 0 ? k + 1 : i + 1}</i>
            <span>${esc(logName(o, '一张纸'))}</span>
            <em style="background:${PAPER_TINT[safePaper(o.paper)] || '#f6e6a4'}"></em>
          </button>`;
        }).join('') || '<p class="toc-empty">这块板子上还没有别的纸。</p>'}
      </div>
      <span class="toc-tip">点一行就飞过去</span>
    </div>`;
}

/* ---------------- 纪念日 / 倒计时 ----------------
   s.date  'YYYY-MM-DD'；s.mode 'countdown' | 'since'；s.annual 是否每年重复。
   数字不用人算：每次渲染按"今天"重算，开板子就是新的。
   --------------------------------------------------- */
function dayInfo(s) {
  const base = String(s.date || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(base)) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const d = new Date(`${base}T00:00:00`);
  if (Number.isNaN(d.getTime())) return null;
  let target = d;
  if (s.annual) {
    const y = today.getFullYear();
    target = new Date(y, d.getMonth(), d.getDate());
    if (s.mode === 'countdown' && target < today) target = new Date(y + 1, d.getMonth(), d.getDate());
    if (s.mode !== 'countdown' && target > today) target = new Date(y - 1, d.getMonth(), d.getDate());
  }
  const diff = Math.round((target - today) / DUE_DAY);
  return { diff, abs: Math.abs(diff), target, base };
}

const dayFmt = (d) => `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;

function dayInnerHtml(s) {
  const info = dayInfo(s);
  const since = s.mode === 'since';
  const n = info ? info.abs : 30;
  const unit = !info ? '挑个日子' : n === 0 ? (since ? '就是今天' : '就是今天') : '天';
  const cap = !info ? '' : since ? `从 ${dayFmt(info.target)} 起` : `距离 ${dayFmt(info.target)}`;
  return `<div class="day-card">
      <input class="day-title" data-dtitle value="${esc(s.text || '')}" spellcheck="false" placeholder="在等什么">
      <div class="day-face${info && !since && info.diff < 0 ? ' late' : ''}">
        <b data-dnum>${info ? n : 30}</b><em>${unit}</em>
      </div>
      <div class="day-cap" data-dcap>${esc(cap)}</div>
      <div class="day-tools">
        <button type="button" class="day-seg${!since ? ' on' : ''}" data-dmode="countdown">倒数</button>
        <button type="button" class="day-seg${since ? ' on' : ''}" data-dmode="since">正数</button>
        <label class="day-ann"><input type="checkbox" data-dannual ${s.annual ? 'checked' : ''}><span>每年</span></label>
        <input class="day-date" type="date" data-ddate value="${esc(String(s.date || '').slice(0, 10))}">
      </div>
    </div>`;
}

/* ---------------- 迷你甘特 ----------------
   s.tasks = [{ id, text, from, to }]，日期都是 'YYYY-MM-DD'。
   条可以横向拖（整体挪），拖右端（改结束）；双击一条改文字和日期。
   ---------------------------------------- */
const ganttISO = (t) => isoOf(t);
function ganttTaskFix(t, i) {
  const from = /^\d{4}-\d{2}-\d{2}$/.test(String(t.from || '')) ? String(t.from) : ganttISO(Date.now() + i * DUE_DAY);
  const to = /^\d{4}-\d{2}-\d{2}$/.test(String(t.to || '')) ? String(t.to) : ganttISO(Date.now() + (i + 3) * DUE_DAY);
  return { id: t.id || uid(), text: t.text || '', from, to: to < from ? from : to };
}
function ganttRange(tasks) {
  const times = [];
  tasks.forEach((t) => {
    times.push(new Date(t.from + 'T00:00:00').getTime(), new Date(t.to + 'T00:00:00').getTime());
  });
  const today = new Date(); today.setHours(0, 0, 0, 0);
  times.push(today.getTime());
  const lo = Math.min(...times) - DUE_DAY * 2;
  const hi = Math.max(...times) + DUE_DAY * 2;
  return { lo, hi, span: Math.max(1, hi - lo) };
}
const ganttPct = (iso, rg) => {
  const t = new Date(iso + 'T00:00:00').getTime();
  return ((t - rg.lo) / rg.span) * 100;
};
function ganttInnerHtml(s) {
  const tasks = (Array.isArray(s.tasks) ? s.tasks : []).map((t, i) => ganttTaskFix(t, i));
  const rg = ganttRange(tasks.length ? tasks : [{ from: ganttISO(Date.now()), to: ganttISO(Date.now()) }]);
  const todayPct = ((new Date().setHours(0, 0, 0, 0) - rg.lo) / rg.span) * 100;
  return `<div class="gantt-card">
      <input class="gantt-title" data-gtitle value="${esc(s.text || '')}" spellcheck="false" placeholder="排一段日子">
      <div class="gantt-body">
        ${tasks.map((t) => {
          const l = ganttPct(t.from, rg);
          const w = Math.max(1.6, ganttPct(t.to, rg) - l);
          return `<div class="g-row" data-gr="${t.id}">
            <span class="g-lab">${esc(t.text || '一段')}</span>
            <span class="g-track"><i class="g-bar" data-gbar="${t.id}" style="left:${l.toFixed(2)}%;width:${w.toFixed(2)}%" title="${t.from} → ${t.to}"><b class="g-grip"></b></i></span>
          </div>`;
        }).join('')}
        <span class="g-today" style="left:${todayPct.toFixed(2)}%" title="今天"></span>
      </div>
      <button type="button" class="g-add" data-gadd>＋ 一段</button>
    </div>`;
}

/* ---------------- 标签 ---------------- */
const safeTag = (v) => String(v || '').replace(/^#+/, '').replace(/\s+/g, ' ').trim().slice(0, 12);
const tagsOf = (s) => (Array.isArray(s.tags) ? s.tags.filter(Boolean) : []);
function tagsHtml(s) {
  const tags = tagsOf(s);
  if (!tags.length) return '';
  const show = tags.slice(0, 3);
  return `<span class="stk-tags">${show.map((t) => `<i>#${esc(t)}</i>`).join('')}${tags.length > 3 ? `<b>+${tags.length - 3}</b>` : ''}</span>`;
}

/* ==========================================================================
   纸上的三种"脾气"：时间锁 / 遗忘曲线 / 年龄；外加"镇纸"的重量。
   —— 都是挂在纸身上的字段，不要新种类，所以拖动、翻面、撤销全都自动跟着走。
   ========================================================================== */
const LOCK_PRESETS = [
  { h: 6, t: '6 小时', d: '一时冲动，睡一觉再说' },
  { h: 24, t: '1 天', d: '明天再看还这么想吗' },
  { h: 72, t: '3 天', d: '放三天，还想改就改' },
];
const lockLeft = (s) => Math.max(0, (Number(s.lockUntil) || 0) - Date.now());
const isTimeLocked = (s) => lockLeft(s) > 0;
function lockLabel(s) {
  const left = lockLeft(s);
  if (!left) return '';
  const d = new Date(s.lockUntil);
  const hh = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const mmdd = `${d.getMonth() + 1}.${String(d.getDate()).padStart(2, '0')}`;
  if (left > 25 * 3600e3) return `锁到 ${mmdd}`;
  if (left > 3600e3) return `还剩 ${Math.round(left / 3600e3)} 小时`;
  return `还剩 ${Math.max(1, Math.round(left / 60e3))} 分钟`;
}

/* 遗忘曲线：1 → 2 → 4 → 7 → 15 → 30 天 */
const REVIEW_STEPS = [1, 2, 4, 7, 15, 30];
const reviewDue = (s) => !!(s.review && s.review.on) && (!s.review.next || String(s.review.next) <= todayISO());
const reviewNextLabel = (s) => {
  if (!s.review || !s.review.on) return '';
  if (reviewDue(s)) return '该复习了';
  return `下次 ${String(s.review.next).slice(5).replace('-', '.')}`;
};

/* 年轮：越久没动，纸越旧 */
function ageOf(s) {
  const days = (Date.now() - (s.updatedAt || s.createdAt || Date.now())) / 86400000;
  return days > 180 ? 3 : days > 60 ? 2 : days > 21 ? 1 : 0;
}

/* 磨损：这一条不看时间，只看**你怎么用它**——
   拖了 30 次边角发毛，60 次（或翻 20 次）出细褶，100 次以上整张都旧了。
   年轮是"放旧了"，磨损是"摸旧了"。 */
function wearOf(s) {
  const w = (s && s.wear) || {};
  const score = (Number(w.drag) || 0) / 30 + (Number(w.flip) || 0) / 10;
  return score >= 3 ? 3 : score >= 2 ? 2 : score >= 1 ? 1 : 0;
}
const wearCount = (s, k) => Number(((s && s.wear) || {})[k]) || 0;
/** 磨损等级落到纸上：0 新 → 1 起毛 → 2 细褶 → 3 旧透了 */
function paintWear(el, s) {
  if (!el) return;
  const lv = wearOf(s);
  [1, 2, 3].forEach((n) => el.classList.toggle(`wear-${n}`, lv === n));
}
function bumpWear(s, kind) {
  if (!s || s.locked) return;
  if (!s.wear) s.wear = { drag: 0, flip: 0 };
  s.wear[kind] = (Number(s.wear[kind]) || 0) + 1;
}
/* 纸被"用"了多少次，说人话 */
function wearLabel(s) {
  const n = wearCount(s, 'drag') + wearCount(s, 'flip');
  if (!n) return '还没怎么动过';
  const lv = wearOf(s);
  const word = lv >= 3 ? '已经很旧了' : lv === 2 ? '有细褶了' : lv === 1 ? '边角起毛了' : '还新';
  return `拖过 ${wearCount(s, 'drag')} 次、翻过 ${wearCount(s, 'flip')} 次 · ${word}`;
}

/* 背面透印：正面那点字会从纸背透过来（镜像、极淡），
   翻面才像"同一张纸的另一面"，而不是换了一张内容。 */
function ghostText(s) {
  const raw = [
    s.text,
    (s.items || []).map((i) => i.text).filter(Boolean).join(' '),
    s.sub, s.title,
    (s.rows || []).map((r) => r.join(' ')).join(' '),
  ].filter(Boolean).join(' ');
  return String(raw).replace(/\s+/g, ' ').trim().slice(0, 240);
}
const ghostHtml = (s) => `<span class="stk-ghost" aria-hidden="true">${esc(ghostText(s))}</span>`;

/* 钉眼：拆开订书钉以后留在纸上的小孔（局部坐标，跟着纸一起走） */
const holesHtml = (s) => (s.holes || [])
  .map((h) => `<span class="stk-hole" style="left:${Math.round(h.x)}px;top:${Math.round(h.y)}px"></span>`)
  .join('');

/* 折角暗记：沿折痕折起来的一角。
   不是盖一个三角形——纸面按"离折痕多远"参数化，折角角度沿纸面渐变（有卷曲），
   每个顶点先转到三维再做透视投影；秘密文字画在同一张网格的 UV 上，跟着一起变形。
   实现在 fold3d.js，这里只负责给参数和开合动画。 */
/* 折角里的字号：字越多，相对折角越小，保证装得下 */
function flapFk(text) {
  const n = Math.max(1, String(text || '').length);
  return Math.max(0.058, Math.min(0.125, 0.32 / Math.sqrt(n)));
}

function flapHtml(s) {
  const t = String((s.flap && s.flap.t) || '');
  if (!t) return '';
  const flapAt = Number(s.flap.at) || 0;
  // 折起来之后又盖过章：折痕要压在墨面上
  const over = (Array.isArray(s.stamps) ? s.stamps : [])
    .some((o) => (o.face || 'front') === 'front' && (Number(o.at) || 0) > flapAt);
  const F = foldSizeFor(t, s.w, s.h, Number(s.flap.scale) || 1);
  const fk = flapFk(t);
  return `<div class="stk-fold" data-fold style="--F:${F}px;--fk:${fk.toFixed(3)}">
      <div class="fold-face" aria-hidden="true"><span class="ff-in">${esc(t)}</span></div>
      <span class="fold-crease" aria-hidden="true"></span>
      ${over ? '<span class="stk-crease" aria-hidden="true"></span>' : ''}
      <span class="fold-hit" data-flap role="button" tabindex="0" aria-label="掀开折角看里面的话"
        title="点一下掀开折角"></span>
    </div>`;
}

/* ---------- 边注：挂在右边距上的一条小注 ----------
   跟着正文某一行走：正文改了，行号可能会挪，但位置是"第几行"而不是像素，
   所以换字号、改行距、加删前面的行，它都还贴着那一行。 */
function marginLines(s) {
  if ((s.kind || 'text') !== 'text') return [];
  return String(s.text || '').split('\n');
}

function marginsHtml(s) {
  const list = Array.isArray(s.margins) ? s.margins : [];
  if (!list.length) return '';
  const n = Math.max(1, marginLines(s).length);
  return `<div class="stk-margs">${list.map((m) => {
    const ln = clamp(Math.round(Number(m.line) || 0), 0, n - 1);
    const hint = String(m.text || '').replace(/\s+/g, ' ').trim().slice(0, 8);
    return `<div class="stk-marg" data-marg="${esc(m.id)}" style="--ln:${ln}">
        <button type="button" class="mg-tab" data-marg-tab title="边注：${esc(String(m.text || '').slice(0, 40))}">${esc(hint || '注')}</button>
        <button type="button" class="mg-card" data-marg-card title="点一下收起来">${esc(m.text || '')}</button>
      </div>`;
  }).join('')}</div>`;
}

/* ---------- 落款：手写一次，之后每张纸一按就签上 ----------
   签名存成一条 SVG path（几百个字符），贴在纸上就不再依赖"我的落款"，
   换设备、导出、分享都还在。 */
const SIGN_KEY = 'inksime.signature';
function loadSignature() {
  try {
    const raw = JSON.parse(localStorage.getItem(SIGN_KEY) || 'null');
    if (raw && raw.d && raw.w > 4 && raw.h > 4) return raw;
  } catch (e) { /* 隐私模式 */ }
  return null;
}
function saveSignature(sg) {
  try { localStorage.setItem(SIGN_KEY, JSON.stringify(sg)); } catch (e) { /* ignore */ }
}
function signHtml(s) {
  const g = s && s.sign;
  if (!g || !g.d) return '';
  const k = Number(g.k) || 0.44;
  const W = Math.max(24, Math.round(g.w * k));
  const H = Math.max(12, Math.round(g.h * k));
  return `<svg class="stk-sign" viewBox="0 0 ${Math.round(g.w)} ${Math.round(g.h)}"
      style="left:${Math.round(g.x)}px;top:${Math.round(g.y)}px;width:${W}px;height:${H}px"
      aria-label="落款"><path d="${g.d}" fill="none" stroke="currentColor" stroke-width="1.7"
      stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

/* 回声：本地找"我好像写过这个"，纯词频，不联网 */
const ECHO_STOP = new Set('的 了 在 是 我 有 和 就 不 人 都 一 一个 上 也 很 到 说 要 去 你 会 着 没有 看 好 自己 这 那 里 与 及 等 把 被 而 又 并 或 但 如果 因为 所以'.split(' '));
function tokensOf(s) {
  const text = [s.text, s.sub, s.title,
    (s.items || []).map((i) => i.text).join(' '),
    (s.rows || []).map((r) => r.join(' ')).join(' '),
    (s.tags || []).join(' '),
  ].filter(Boolean).join(' ').toLowerCase();
  const out = new Set();
  (text.match(/[a-z][a-z0-9_-]{2,}/g) || []).forEach((w) => out.add(w));
  text.replace(/[^\u4e00-\u9fa5]+/g, '|').split('|').forEach((seg) => {
    for (let i = 0; i < seg.length - 1; i++) {
      const b = seg.slice(i, i + 2);
      if (!ECHO_STOP.has(b)) out.add(b);
    }
  });
  return out;
}
function echoOf(s, all) {
  const A = tokensOf(s);
  if (A.size < 2) return [];
  const out = [];
  all.forEach((o) => {
    if (!o || o.id === s.id || isArchived(o)) return;
    const B = tokensOf(o);
    if (!B.size) return;
    const shared = [];
    B.forEach((t) => { if (A.has(t)) shared.push(t); });
    const score = shared.length / Math.max(1, Math.min(A.size, B.size));
    if (shared.length >= 2 && score >= 0.16) out.push({ s: o, score, shared });
  });
  return out.sort((a, b) => b.score - a.score).slice(0, 5);
}

/* 论证地图：连线带语义 */
const LINK_TONES = [
  { id: 'support', label: '支持', c: '#3f6b4a' },
  { id: 'rebut', label: '反驳', c: '#a8382a' },
  { id: 'extend', label: '延伸', c: '#2f4f86' },
  { id: 'example', label: '例证', c: '#8a5a2b' },
];
const toneOf = (l) => LINK_TONES.find((t) => t.id === (l && l.tone)) || null;

function stickerClasses(s) {
  return [
    'stk',
    `paper-${safePaper(s.paper)}`,
    `pin-${safePin(s.pin)}`,
    `pinat-${safePinPos(s.pinPos)}`,
    `font-${safeFont(s.font)}`,
    `edge-${safeEdge(s.edge)}`,
    `sh-${safeShadow(s.shadow)}`,
    `bd-${safeBorder(s.border)}`,
    `sz-${safeSize(s.size)}`,
    `ld-${safeLead(s.lead)}`,
    `al-${safeAlign(s.align)}`,
    s.ink && s.ink !== 'auto' ? `ink-${s.ink}` : '',
    s.fold ? 'folded' : '',
    s.flap && s.flap.t ? 'has-flap' : '',
    s.staple ? 'stapled' : '',
    wearOf(s) ? `wear-${wearOf(s)}` : '',
    s.flip ? 'flipped' : '',
    s.kind ? `is-${s.kind}` : '',
    s.archivedAt ? 'archived' : '',
    st.sel === s.id ? ' sel' : '',
    st.multi.has(s.id) && st.sel !== s.id ? ' msel' : '',
    st.editing === s.id ? ' editing' : '',
    s.locked ? ' locked' : '',
    s.heavy ? ' heavy' : '',
    isTimeLocked(s) ? ' timelock' : '',
    s.review && s.review.on ? ' hasRev' : '',
    reviewDue(s) ? ' rev-due' : '',
    (viewOpt().rings ? ` age-${ageOf(s)}` : ''),
    st.fresh === s.id ? ' fresh' : '',
  ].filter(Boolean).join(' ');
}

function stickerHtml(s) {
  const kind = s.kind || 'text';
  const inner = kind === 'todo' ? todoInnerHtml(s)
    : kind === 'photo' ? photoInnerHtml(s)
      : kind === 'stamp' ? stampInnerHtml(s)
        : kind === 'habit' ? habitInnerHtml(s)
          : kind === 'number' ? numberInnerHtml(s)
            : kind === 'code' ? codeInnerHtml(s)
              : kind === 'link' ? linkInnerHtml(s)
                : kind === 'quote' ? quoteInnerHtml(s)
                  : kind === 'table' ? tableInnerHtml(s)
                    : kind === 'qr' ? qrInnerHtml(s)
                      : kind === 'progress' ? progressInnerHtml(s)
                        : kind === 'swatch' ? swatchInnerHtml(s)
                          : kind === 'toc' ? tocInnerHtml(s)
                            : kind === 'day' ? dayInnerHtml(s)
                              : kind === 'gantt' ? ganttInnerHtml(s)
                            : `<div class="stk-text rich-input" contenteditable="false" spellcheck="false" data-ph="写点什么">${richHtml(s.text || '')}</div>`;
  const torn = s.edge === 'torn' ? `--torn:${tornPolygon(s.w, s.h, s.id)};` : '';
  /* 折角：纸角那块正方形的大小，正面要按它裁掉一个缺口 */
  const flapTxt = String((s.flap && s.flap.t) || '');
  const flapF = flapTxt ? foldSizeFor(flapTxt, s.w, s.h, Number(s.flap.scale) || 1) : 0;
  return `<div class="${stickerClasses(s)}"
      data-stk="${s.id}"
      style="width:${s.w}px;height:${s.h}px;transform:translate(${s.x}px,${s.y}px) rotate(${s.rot || 0}deg);z-index:${s.z || 1};${torn}">
      <div class="stk-3d">
        <div class="stk-face stk-front${flapF ? ' has-fold' : ''}"${flapF ? ` style="--F:${flapF}px"` : ''}>
          <span class="stk-pin"></span>
          <span class="stk-fiber"></span>
          <span class="stk-sheen"></span>
          ${s.locked ? `<span class="stk-lock" title="位置已锁定">${icon('lock', 11)}</span>` : ''}
          ${isTimeLocked(s) ? `<span class="stk-chain" data-chain title="时间锁：到期前改不了">
            ${icon('lock', 9)}<b data-chain-l>${esc(lockLabel(s))}</b></span>` : ''}
          ${s.review && s.review.on ? `<button type="button" class="stk-rev${reviewDue(s) ? ' due' : ''}" data-rev
            title="${esc(reviewNextLabel(s))} · 点一下算复习过"><i></i><b data-rev-n>${Number(s.review.count) || 0}</b></button>` : ''}
          ${inner}
          ${kind === 'ref' ? refFootHtml(s) : ''}
          ${tagsHtml(s)}
          ${doodleSvg(s)}
          ${stampOverlayHtml(s)}
          ${signHtml(s)}
          ${dueChipHtml(s)}
          ${holesHtml(s)}
        </div>
        <div class="stk-face stk-back" aria-hidden="${s.flip ? 'false' : 'true'}">${ghostHtml(s)}${backFaceHtml(s)}<span class="stk-fiber"></span>${doodleSvg(s, 'back')}</div>
        ${s.flap && s.flap.t ? flapHtml(s) : s.fold ? '<span class="stk-fold"></span>' : ''}
        ${marginsHtml(s)}
      </div>
      ${farLabelHtml(s)}
      <span class="stk-h rotate" data-h="rotate" title="旋转"></span>
      <span class="stk-h resize" data-h="resize" title="缩放"></span>
    </div>`;
}

/** Old stickers typed "☐ …" by hand become real checklists when opened. */
function upgradeTodoSticker(s) {
  if (s.kind === 'todo') return false;
  if (typeof s.text !== 'string' || !s.text) return false;
  const lines = s.text.split('\n');
  const boxed = lines.filter((l) => /^\s*[☐□]/.test(l));
  if (boxed.length < 2) return false;
  s.kind = 'todo';
  s.text = (lines[0] || '').trim() || '待办';
  s.items = boxed.map((l) => ({
    id: uid(),
    text: l.replace(/^\s*[☐□☑☒]\s*/, '').trim(),
    done: /^\s*[☑☒]/.test(l),
  }));
  return true;
}

/**
 * 以前"印章"是一张能单独放的纸，于是会出现"印章浮在别的纸上面、移动纸它不跟着走"。
 * 这里把完全落在另一张贴纸里的印章纸，折成那张贴纸身上的 stamps（坐标换成局部坐标）。
 * 找不到落点的，退回成一张普通便签，至少不会再"看起来盖着其实没盖"。
 */
function foldLooseStamps(list) {
  const loose = list.filter((s) => s.kind === 'stamp');
  if (!loose.length) return null;
  const hosts = list.filter((s) => s.kind !== 'stamp');
  const eaten = new Set();
  loose.forEach((st) => {
    const cx = st.x + st.w / 2;
    const cy = st.y + st.h / 2;
    const host = hosts.find((h) => cx >= h.x && cx <= h.x + h.w && cy >= h.y && cy <= h.y + h.h);
    if (!host) return;
    if (!Array.isArray(host.stamps)) host.stamps = [];
    host.stamps.push({
      id: st.id,
      text: st.text || '已完成',
      sub: st.sub || '',
      x: Math.round(cx - host.x),
      y: Math.round(cy - host.y),
      rot: Number(st.rot) || -6,
      sc: 0.92,
      holes: Array.isArray(st.holes) ? st.holes : [],
      at: Number(st.createdAt || st.updatedAt) || 0,
    });
    eaten.add(st.id);
  });
  if (!eaten.size) return null;
  return list.filter((s) => !eaten.has(s.id));
}

let sizeWarned = false;
function checkBoardSize() {
  if (sizeWarned) return;
  const bytes = approxBytes(JSON.stringify(st.stickers));
  if (bytes > 700 * 1024) {
    sizeWarned = true;
    toast('这块板子已经有点大（超过 700 KB），GitHub 单文件上限约 1 MB，建议少放几张图', 'err', 5200);
  }
}

/** 从别处（全局搜索）跳到某张贴纸：下一帧由 renderBoard 选中并居中。 */
export function focusStickerOnBoard(stickerId) {
  st.pendingSelect = stickerId || null;
  st.focusId = stickerId || null;
}

export function renderBoard(ctx) {
  st.stampKill?.();     // 换页 / 重绘时把手里的章放下，别把影子留在屏幕上
  const id = ctx.boardId;
  const board = boardById(id);

  if (!board) {
    return {
      html: `<div class="empty" style="padding:80px 20px"><div class="q">这块剪贴板不存在，可能已被删除。</div>
        <button class="btn sm" data-back>回到列表</button></div>`,
      bind(root) { root.querySelector('[data-back]').onclick = () => ctx.go('#/boards'); },
    };
  }

  // 已经在这块板子上：搜索跳过来的焦点要就地生效，不必再解密一次
  if (!st.loading && st.loadedFor === id && st.pendingSelect) {
    const t = st.stickers.find((s) => s.id === st.pendingSelect);
    st.sel = t ? t.id : null;
    st.focusId = t ? t.id : null;
    st.pendingSelect = null;
  }

  // lazy load: only this board is decrypted, and only now
  if (st.loadedFor !== id && !st.loading) {
    st.loadedFor = id;
    st.boardId = id;
    st.bg = 'dots';
    st.grid = 0;
    st.loading = true;
    st.stickers = [];
    st.trash = [];
    st.sel = null;
    st.multi = new Set();
    st.undo = [];
    st.redo = [];
    st.editing = null;
    st.kanban = false;
    st.error = '';
    st.over = { x: 0, y: 0 };
    st.log = [];
    st.logBase = null;
    st.groups = [];
    st.marks = [];
    st.snaps = [];
    st.stampWords = [];
    st.eraser = false;
    st.pen = null;
    st.doodleShow = true;
    st.order = [];
    st.orderOn = true;
    st.inbox = null;
    st.autoArchive = 0;
    st.rules = [];
    st.timeView = false;
    st.tagFilter = '';
    st.tocBack = null;
    st.echo = [];
    loadBoard(id).then(async (entry) => {
      st.stickers = entry.stickers;
      st.links = entry.links || [];
      st.trash = entry.trash || [];
      st.bg = entry.bg || 'dots';
      st.grid = Number(entry.grid) || 0;
      st.log = Array.isArray(entry.log) ? entry.log : [];
      st.groups = Array.isArray(entry.groups) ? entry.groups : [];
      st.marks = Array.isArray(entry.marks) ? entry.marks : [];
      st.snaps = Array.isArray(entry.snaps) ? entry.snaps : [];
      st.stampWords = Array.isArray(entry.stampWords) ? entry.stampWords : [];
      st.order = Array.isArray(entry.order) ? entry.order : [];
      st.orderOn = entry.orderOn !== false;
      st.inbox = entry.inbox && entry.inbox.w ? entry.inbox : null;
      st.autoArchive = Number(entry.autoArchive) || 0;
      st.rules = Array.isArray(entry.rules) ? entry.rules : [];
      const migrated = st.stickers.reduce((n, s) => (upgradeTodoSticker(s) ? n + 1 : n), 0);
      // 老版本可以把"印章"当成一张独立的纸放到别的纸上——现在折进那张纸里
      const folded = foldLooseStamps(st.stickers);
      if (folded) st.stickers = folded;
      // 老数据的折角没记时间：补一个，后来的印章才知道自己该压在折角上面
      let stamped2 = 0;
      st.stickers.forEach((s) => {
        if (s.flap && s.flap.t && !s.flap.at) {
          s.flap.at = Number(s.updatedAt || s.createdAt) || Date.now();
          stamped2 += 1;
        }
      });
      // 太久没动的纸自动收进归档区（只在打开时算一次，不打扰正在进行的事）
      let swept = 0;
      if (st.autoArchive > 0) {
        const cut = Date.now() - st.autoArchive * DUE_DAY;
        st.stickers.forEach((s) => {
          if (!s.archivedAt && (s.updatedAt || s.createdAt || 0) < cut) { s.archivedAt = Date.now(); swept += 1; }
        });
        if (swept) st.archivedToast = swept;
      }
      st.world = computeWorld(entry.stickers);
      st.loading = false;
      st.zoom = fitZoom();
      if (st.pendingSelect) {
        const t = st.stickers.find((s) => s.id === st.pendingSelect);
        st.pendingSelect = null;
        if (t) { st.sel = t.id; st.focusId = t.id; }
      }
      // 引用要先拉一遍再定基线，否则"原件同步过来的字"会被记成一次改动
      const refDirty = await pullRefs(st.stickers).catch(() => false);
      st.logBase = lightStickers(st.stickers);
      if (migrated || folded || swept || refDirty || stamped2) {
        scheduleBoardSave(id, {
          stickers: st.stickers.map((s) => ({ ...s })), links: st.links, trash: st.trash, log: st.log,
          order: st.order, orderOn: st.orderOn, inbox: st.inbox, autoArchive: st.autoArchive, rules: st.rules,
        });
      }
      if (swept) setTimeout(() => toast(`自动收起了 ${swept} 张很久没动的纸，在「归档」里`), 600);
      ctx.rerender();
    }).catch((e) => {
      st.loading = false;
      st.error = e.message || '读取失败';
      ctx.rerender();
    });
  }

  if (st.loading) {
    return {
      html: `<div class="board-wrap">
        <div class="board-bar"><button class="btn quiet icon" data-back>${icon('chevL', 16)}</button>
          <span class="board-name-static">${esc(board.name)}</span></div>
        <div class="board-loading"><span class="spin">${icon('sync', 18)}</span> 正在解密这块板子…</div>
      </div>`,
      bind(root) { root.querySelector('[data-back]').onclick = () => ctx.go('#/boards'); },
    };
  }

  if (st.error) {
    return {
      html: `<div class="board-wrap">
        <div class="board-bar"><button class="btn quiet icon" data-back>${icon('chevL', 16)}</button>
          <span class="board-name-static">${esc(board.name)}</span></div>
        <div class="empty" style="padding:70px 20px"><div class="q">${esc(st.error)}</div>
          <button class="btn sm" data-retry>重试</button></div>
      </div>`,
      bind(root) {
        root.querySelector('[data-back]').onclick = () => ctx.go('#/boards');
        root.querySelector('[data-retry]').onclick = () => { st.loadedFor = null; ctx.rerender(); };
      },
    };
  }

  // restore scroll position across re-renders (adding a sticker, etc.)
  const z = st.zoom;
  const world = st.world;
  const html = `
    <div class="board-wrap bw-${st.bg}${st.grid ? ' grid-on' : ''}${ribOpen() ? '' : ' ribbon-closed'}" id="bw">
      <div class="board-bar">
        <button class="btn quiet icon" id="bBack" title="回到列表">${icon('chevL', 16)}</button>
        <input class="board-name" id="bName" value="${esc(board.name)}" spellcheck="false" aria-label="剪贴板名称">
        <span class="hint mono" id="bCount">${st.stickers.length} 张 · ${kb(approxBytes(JSON.stringify(st.stickers)))}</span>
        <div class="board-tools">
          <button class="btn quiet icon" id="bUndo" title="撤销 ⌘Z">${icon('undo', 15)}</button>
          <button class="btn quiet icon" id="bRedo" title="重做 ⇧⌘Z" style="transform:scaleX(-1)">${icon('undo', 15)}</button>
          <span class="bar-sep"></span>
          <button class="btn ghost sm" id="bKanbanBtn" title="按分组排成几列">${icon('grid', 14)} 看板</button>
          <button class="btn ghost sm" id="bPresentBtn" title="一张张讲（← → 翻，Esc 退出）">${icon('play', 14)} 演示</button>
          <button class="btn sm" id="bAdd">${icon('plus', 15)} 贴纸</button>
        </div>
      </div>
      <div class="board-hint" id="bHint" hidden></div>
      <div class="due-strip" id="bDueStrip" hidden></div>
      <div class="b-trays" id="bTrays"></div>
      <div class="toc-back" id="bTocBack" hidden></div>
      <div class="board-main">
      <div class="kanban" id="bKanban" hidden></div>
      <div class="board-view" id="bv">
        <div class="board-surface" id="bs" style="width:${Math.round(world.w * z)}px;height:${Math.round(world.h * z)}px">
          <div class="board-stage" id="bst" style="width:${world.w}px;height:${world.h}px;transform:scale(${z});--z:${z}">
            <div class="bgroups" id="bGroups"></div>
            <div class="binbox" id="bInbox" hidden></div>
            <svg class="board-order" id="bo" width="${world.w}" height="${world.h}"></svg>
            <svg class="board-echo" id="bEchoLn" width="${world.w}" height="${world.h}"></svg>
            <svg class="board-links hit" id="blHit" width="${world.w}" height="${world.h}"></svg>
            ${st.stickers.map(stickerHtml).join('')}
            <svg class="board-links" id="bl" width="${world.w}" height="${world.h}">
              <defs>
                <marker id="arw" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M0 0L10 5L0 10z" fill="var(--ink-2)"></path>
                </marker>
              </defs>
            </svg>
            <div class="bguides" id="bGuides"></div>
            <div class="btime" id="bTime" hidden></div>
            <div class="bstaples" id="bSt"></div>
            <div class="bord-badges" id="boBadges"></div>
          </div>
        </div>
      </div>
      <div class="lamp" id="bLamp" hidden aria-hidden="true"><i class="lamp-glow"></i></div>
      <aside class="ribbon${(typeof ribOpen === 'function' && !ribOpen()) ? ' closed' : ''}" id="bRibbon" aria-label="工具栏">
        <button type="button" class="rib-handle" id="bRibToggle" title="收起 / 展开工具栏" aria-expanded="true">
          <span class="rib-chev">${icon('chevR', 12)}</span>
          <span class="rib-tab">工具栏</span>
        </button>
        <div class="rib-scroll">
          <section class="rib-grp">
            <h4><i>笔与墨</i></h4>
            <div class="rib-grid">
              ${ribBtn('bPen', 'pen', '批注', '在纸上画，笔迹跟着纸走 · B')}
              ${ribBtn('bEraser', 'eraser', '橡皮', '按住左键擦印章，擦不干净 · E')}
              ${ribBtn('bStampR', 'stamp', '盖章', '先选中一张纸，再盖 · 正反面都行')}
              ${ribBtn('bPenInk', 'palette', '墨色', '笔的颜色和粗细')}
              ${ribBtn('bDoodleEye', 'mute', '藏笔', '暂时藏起所有批注')}
            </div>
          </section>
          <section class="rib-grp">
            <h4><i>纸张</i></h4>
            <div class="rib-grid">
              ${ribBtn('bTpl', 'notes', '模板', '待办 / 会议 / 摘录… 插进来就排好版')}
              ${ribBtn('bBg', 'grid', '底纹', '换板子的背景')}
              ${ribBtn('bGrid', 'filter', '吸附', '拖动时吸到 20px 网格')}
              ${ribBtn('bArrange', 'alignC', '整理', '网格 / 时间线 / 按颜色')}
            </div>
          </section>
          <section class="rib-grp">
            <h4><i>结构</i></h4>
            <div class="rib-grid">
              ${ribBtn('bOrder', 'order', '顺序', '给纸编号，导出按这个先后')}
              <button type="button" class="rib-btn" id="bToc" title="飞到目录卡（没有就建一张）" aria-pressed="false">
                <span class="rb-ico">${icon('notes', 17)}</span><b>目录</b><i class="rib-n" hidden>0</i></button>
              ${ribBtn('bInboxR', 'inbox', '收件', '新贴的纸先落进去，拖出来算归位')}
              ${ribBtn('bArchive', 'archive', '归档', '从板上挪开，还能放回来')}
              <button type="button" class="rib-btn" id="bDue" title="到日子的纸会泛红">
                <span class="rb-ico">${icon('bell', 17)}</span><b>到期</b><i class="rib-n" id="bDueN" hidden>0</i></button>
              ${ribBtn('bMarks', 'map', '视角', '把这处的取景存下来')}
              ${ribBtn('bSnaps', 'history', '版本', '存一份 / 回到某一版')}
              ${ribBtn('bAutoArch', 'sync', '自动', '多久没动就自动收起来')}
              ${ribBtn('bRules', 'grid', '归类', '含某个词的新纸，自动走进分组')}
            </div>
          </section>
          <section class="rib-grp">
            <h4><i>查看</i></h4>
            <div class="rib-grid">
              ${ribBtn('bSearch', 'search', '搜索', '在这块板子里找 / 替换 · ⌘F')}
              ${ribBtn('bHistory', 'clock', '记录', '每一步都能回到之前')}
              ${ribBtn('bReplay', 'play', '回放', '把这段时间线放一遍')}
              ${ribBtn('bTimeline', 'clock', '时间轴', '按创建时间排成一条河')}
              ${ribBtn('bEcho', 'spark', '回声', '和这张纸写得像的几张')}
              ${ribBtn('bRel', 'ref', '关联', '和这张纸相连的都在这里')}
              ${ribBtn('bViewOpt', 'cursor', '显示', '语义缩放 / 磁吸 / 流光 / 纸纹')}
            </div>
          </section>
          <section class="rib-grp">
            <h4><i>导出</i></h4>
            <div class="rib-grid">
              ${ribBtn('bPng', 'download', 'PNG', '导出这张图')}
              ${ribBtn('bMd', 'notes', 'MD', '导出 Markdown，按阅读顺序')}
              ${ribBtn('bShare', 'share', '分享', '一个只读的 HTML，别人直接打开')}
              ${ribBtn('bPrint', 'print', '打印', '打印或另存为 PDF')}
            </div>
          </section>
        </div>
        <div class="rib-zoom">
          <button type="button" class="rib-zbtn" id="zIn" title="放大 ⌘+">+</button>
          <button type="button" class="rib-zbtn" id="zOut" title="缩小 ⌘−">−</button>
          <button type="button" class="rib-zlabel" id="zLabel" title="点击回到 100%">${Math.round(z * 100)}%</button>
          <button type="button" class="rib-zbtn wide" id="zFit" title="适合窗口 ⌘0">适合</button>
        </div>
      </aside>
      </div>
      <div class="board-empty" id="bEmpty"${st.stickers.length ? ' hidden' : ''}>
        <div class="be-card">
          <b>这块板子还是空的</b>
          <span>双击空白处、或者从「贴纸」里挑一张。拖动时会自动对齐，按住 ⇧ 拖动可以框选。</span>
          <div class="be-act">
            <button class="btn sm" data-be="add">贴第一张</button>
            <button class="btn ghost sm" data-be="paste">粘贴点什么</button>
          </div>
        </div>
      </div>
      <div class="b-search" id="bSearchBar" hidden>
        <div class="bs-row">
          ${icon('search', 14)}
          <input id="bSearchQ" placeholder="在这块板子里找…" spellcheck="false">
          <b id="bSearchN"></b>
          <button type="button" class="b-search-rep" id="bRepToggle" title="替换文字">${icon('replace', 13)}</button>
          <button type="button" class="b-search-x" id="bSearchX" aria-label="关闭">${icon('x', 13)}</button>
        </div>
        <div class="bs-filters" id="bsFilters">
          ${[['all', '全部'], ['stamp', '带印章'], ['today', '今天动过'], ['note', '有备注'], ['todo', '有清单'], ['due', '有到期']]
            .map(([k, t]) => `<button type="button" class="bs-chip${(st.filter || 'all') === k ? ' on' : ''}" data-bs="${k}">${t}</button>`).join('')}
        </div>
        <div class="bs-tags" id="bsTags" hidden></div>
        <div class="bs-rep" id="bsRep" hidden>
          <span class="bs-rep-lab">换成</span>
          <input id="bRepQ" placeholder="新的字…" spellcheck="false">
          <button type="button" class="bs-rep-btn" id="bRepOne">只换这张</button>
          <button type="button" class="bs-rep-btn solid" id="bRepAll">全部换</button>
        </div>
      </div>
      <div class="zoom-hud" id="zHud" aria-hidden="true"><b>100%</b></div>
      <div class="minimap" id="bMap" title="点击或拖动这里移动视野">
        <div class="mm-inner"><div class="mm-chips"></div><i class="mm-view"></i></div>
      </div>
      <div class="marquee" id="bMarq" hidden></div>
      <div class="eraser-ring" id="eraserRing" aria-hidden="true"></div>
      <button class="board-bin" id="bBin" type="button" aria-label="回收站">
        <span class="bin-ico">${icon('bin', 20)}</span>
        <span class="bin-n" id="bBinN" hidden>0</span>
      </button>
      <div class="stk-toolbar" id="stb" hidden></div>
    </div>`;

  st.fresh = null;   // 动画类已经写进 HTML，渲染完就撤标
  return { html, bind: (root) => bindCanvas(root, ctx) };
}

function fitZoom() {
  const narrow = typeof window !== 'undefined' && window.innerWidth < 700;
  const ribW = ribOpen() ? 104 : 18;
  const vw = (typeof window !== 'undefined' ? window.innerWidth : 1200) - (narrow ? 44 : 260) - ribW;
  const vh = (typeof window !== 'undefined' ? window.innerHeight : 800) - (narrow ? 150 : 190);
  let mx = 0;
  let my = 0;
  for (const s of st.stickers) {
    mx = Math.max(mx, s.x + s.w);
    my = Math.max(my, s.y + s.h);
  }
  if (!mx || !my) return 0.85;
  // 手机上如果"全都塞进一屏"，字会小到看不清（上一版就是这么变成一片空白色块的）。
  // 所以在窄屏上宁可只显示一部分，也要保证一进来能看清纸上写的字。
  const floor = narrow ? 0.52 : 0.3;
  return clamp(Math.min(vw / (mx + 140), vh / (my + 140)), floor, 1);
}

function bindCanvas(root, ctx) {
  const view = root.querySelector('#bv');
  const surface = root.querySelector('#bs');
  const stage = root.querySelector('#bst');
  const toolbar = root.querySelector('#stb');
  const nameInput = root.querySelector('#bName');
  const countEl = root.querySelector('#bCount');
  const bw = root.querySelector('#bw');

  // --- restore scroll ---
  if (st.scroll) {
    view.scrollLeft = st.scroll.l;
    view.scrollTop = st.scroll.t;
    st.scroll = null;
  }

  const els = new Map();
  stage.querySelectorAll('[data-stk]').forEach((el) => els.set(el.dataset.stk, el));
  const byId = (id) => st.stickers.find((s) => s.id === id);
  const stEl = root.querySelector('#bSt');

  const bin = root.querySelector('#bBin');
  const binN = root.querySelector('#bBinN');

  const paintBin = () => {
    const n = st.trash.length;
    if (binN) {
      binN.hidden = n === 0;
      binN.textContent = String(n);
    }
    if (bin) bin.classList.toggle('has', n > 0);
  };

  const snapshot = () => ({
    stickers: st.stickers.map((s) => ({ ...s })),
    links: st.links.map((l) => ({ ...l })),
    trash: st.trash.map((s) => ({ ...s })),
    bg: st.bg,
    grid: st.grid,
    log: st.log,
    groups: st.groups.map((g) => ({ ...g, ids: g.ids.slice() })),
    marks: st.marks.map((m) => ({ ...m })),
    snaps: st.snaps,
    stampWords: st.stampWords,
    order: st.order.slice(),
    orderOn: st.orderOn,
    inbox: st.inbox ? { ...st.inbox } : null,
    autoArchive: st.autoArchive,
    rules: st.rules.map((r) => ({ ...r })),
  });
  const persist = () => {
    countEl.textContent = sizeLabel();
    paintBin();
    paintDue();
    paintTrays();
    paintOrder();
    paintInbox();
    paintRibbon();
    if (st.groups.length && pruneGroups()) paintGroups();
    scheduleMini();
    if (st.boardId) {
      if (!st.noCommit) commitLog();
      scheduleBoardSave(st.boardId, snapshot());
    }
  };

  const saveScroll = () => { st.scroll = { l: view.scrollLeft, t: view.scrollTop }; };

  /* ---------- 贴纸正文：富文本（引用 chip / @ / / / 此刻） ----------
     普通贴纸的正文本事是 textarea，换成 contenteditable 之后才装得下 chip。
     只在真正进入编辑时才挂监听，免得一百张贴纸挂一百个 selectionchange。 */
  const armStickerText = (el, s) => {
    const ta = el?.querySelector('.stk-text.rich-input');
    if (!ta) return null;
    if (!ta._richOn) {
      ta._richOn = true;
      attachRichTyping(ta, {
        onChange: () => { s.text = richToText(ta); persist(); },
        atKind: 'note',
      });
    }
    // 「此刻」里点一条：插进这张纸。不在编辑状态就交给 preview 开小窗
    setMomentInsertHandler((item, display) => {
      if (st.editing !== s.id) return false;
      // 此刻已经问过"显示为"了，这里不要再弹一次
      insertRichMention(ta, { kind: item.kind, id: item.ref, display });
      s.text = richToText(ta);
      persist();
      return true;
    });
    return ta;
  };

  /* ---------- auto arrange ---------- */
  const arrange = (mode) => {
    const items = [...st.stickers];
    if (!items.length) return;
    pushUndo('整理贴纸');
    const gapX = 46;
    const gapY = 40;
    const maxW = Math.max(...items.map((s) => s.w));
    const maxH = Math.max(...items.map((s) => s.h));
    const jitter = (i) => ((i % 5) - 2) * 1.1;

    if (mode === 'timeline') {
      items.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
      let x = 80;
      items.forEach((s, i) => {
        s.x = x;
        s.y = 120 + (i % 2 ? 70 : 0);
        s.rot = i % 2 ? 1.4 : -1.2;
        x += s.w + 70;
      });
    } else if (mode === 'color') {
      const groups = new Map();
      items.forEach((s) => {
        const k = s.paper || 'yellow';
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k).push(s);
      });
      let y = 80;
      [...groups.values()].forEach((arr) => {
        let x = 80;
        const rowH = Math.max(...arr.map((s) => s.h));
        arr.forEach((s, i) => {
          s.x = x;
          s.y = y;
          s.rot = jitter(i);
          x += s.w + gapX;
        });
        y += rowH + gapY;
      });
    } else {
      const order = [...items].sort((a, b) => (Math.round(a.y / 40) - Math.round(b.y / 40)) || (a.x - b.x));
      const cols = Math.max(1, Math.ceil(Math.sqrt(order.length)));
      order.forEach((s, i) => {
        const c = i % cols;
        const r = Math.floor(i / cols);
        s.x = 80 + c * (maxW + gapX);
        s.y = 80 + r * (maxH + gapY);
        s.rot = jitter(i);
      });
      // keep z in reading order so stacked corners don't look random
      order.forEach((s, i) => { s.z = i + 1; });
    }

    st.world = computeWorld(st.stickers);
    st.sel = null;
    st.multi = new Set();
    els.forEach((el) => { el.classList.remove('sel'); el.classList.remove('msel'); });
    renderToolbar();
    saveScroll();
    persist();

    // 不是"啪"一下换位置：一张接一张滑过去，像有人在上手摆
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) { ctx.rerender(); return; }
    items.forEach((s, i) => {
      const el = els.get(s.id);
      if (!el) return;
      el.classList.add('gliding');
      el.style.transitionDelay = `${Math.min(i * 24, 360)}ms`;
      el.style.transform = `translate(${s.x}px,${s.y}px) rotate(${s.rot || 0}deg)`;
    });
    const boardAt = st.boardId;
    setTimeout(() => {
      if (st.boardId !== boardAt) return;
      if (!view.isConnected) return;
      ctx.rerender();
    }, 700);
  };

  /* ---------- links between stickers ---------- */
  const svg = root.querySelector('#bl');
  const svgHit = root.querySelector('#blHit');
  const hint = root.querySelector('#bHint');
  let linkFrom = null;
  let stapleFrom = null;
  let rafId = 0;

  const centre = (s) => ({ x: s.x + s.w / 2, y: s.y + s.h / 2 });
  const edge = (from, to, w, h) => {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const tx = dx === 0 ? Infinity : (w / 2) / Math.abs(dx);
    const ty = dy === 0 ? Infinity : (h / 2) / Math.abs(dy);
    const t = Math.min(tx, ty);
    return { x: to.x - dx * t, y: to.y - dy * t };
  };

  const drawLinks = () => {
    if (!svg) return;
    const parts = [];
    const hits = [];
    const fmt = (n) => n.toFixed(1);
    const hiddenIds = new Set();
    st.groups.forEach((g) => {
      if (!g.collapsed) return;
      groupMembers(g).slice(1).forEach((s) => hiddenIds.add(s.id));
    });

    for (const l of st.links) {
      const a = byId(l.from);
      if (!a || hiddenIds.has(l.from) || isArchived(a)) continue;
      const ids = targetsOf(l).filter((id) => id !== l.from && byId(id) && !hiddenIds.has(id) && !isArchived(byId(id)));
      if (!ids.length) continue;
      const style = safeLinkStyle(l.style);
      const tone = toneOf(l);
      const cls = `ln st-${style}${tone ? ` tone-${tone.id}` : ''}${l.id === st.newLink ? ' in' : ''}`;
      const ca = centre(a);
      const ts = ids.map((id) => byId(id));
      // 两条线正反叠在一起时会重叠，用 id 决定弯向哪边
      const side = l.bend ? (l.bend > 0 ? 1 : -1) : ((l.id || '').charCodeAt(0) % 2 ? 1 : -1);
      const segs = [];
      let labelAt = null;

      if (ts.length === 1) {
        const b = ts[0];
        const cb = centre(b);
        const p1 = edge(cb, ca, a.w, a.h);
        const p2 = edge(ca, cb, b.w, b.h);
        const mx = (p1.x + p2.x) / 2;
        const my = (p1.y + p2.y) / 2;
        const dx = p2.x - p1.x;
        const dy = p2.y - p1.y;
        const len = Math.hypot(dx, dy) || 1;
        const off = Math.min(70, len * 0.16) * side;
        const cx = mx - (dy / len) * off;
        const cy = my + (dx / len) * off;
        const straight = style === 'line' || style === 'thick';
        const elbow = style === 'elbow';
        const ex = (p1.x + p2.x) / 2;
        const d = elbow
          ? `M ${fmt(p1.x)} ${fmt(p1.y)} L ${fmt(ex)} ${fmt(p1.y)} L ${fmt(ex)} ${fmt(p2.y)} L ${fmt(p2.x)} ${fmt(p2.y)}`
          : straight
            ? `M ${fmt(p1.x)} ${fmt(p1.y)} L ${fmt(p2.x)} ${fmt(p2.y)}`
            : `M ${fmt(p1.x)} ${fmt(p1.y)} Q ${fmt(cx)} ${fmt(cy)} ${fmt(p2.x)} ${fmt(p2.y)}`;
        segs.push({ d, arrow: true });
        parts.push(`<path class="${cls}" data-id="${l.id}" d="${d}" marker-end="url(#arw)"${l.both ? ' marker-start="url(#arw)"' : ''}></path>`);
        parts.push(`<circle class="ln-dot" cx="${fmt(p1.x)}" cy="${fmt(p1.y)}" r="2.6"></circle>`);
        labelAt = elbow ? { x: ex, y: (p1.y + p2.y) / 2 }
          : straight ? { x: mx, y: my } : { x: mx + (cx - mx) * 0.5, y: my + (cy - my) * 0.5 };
      } else {
        /* 一条线从 a 出发，走一段主干，在一个「叉口」分成几支，各指向一张纸 */
        let sx = 0;
        let sy = 0;
        let nearest = Infinity;
        ts.forEach((t) => {
          const c = centre(t);
          const dx = c.x - ca.x;
          const dy = c.y - ca.y;
          const d = Math.hypot(dx, dy) || 1;
          sx += dx / d;
          sy += dy / d;
          nearest = Math.min(nearest, d);
        });
        const sl = Math.hypot(sx, sy) || 1;
        const ux = sx / sl;
        const uy = sy / sl;
        // 叉口别离起点太近，也别越过最近的那张纸
        const forkLen = Math.max(58, Math.min(nearest * 0.48, 170));
        const fx = ca.x + ux * forkLen;
        const fy = ca.y + uy * forkLen;
        const p1 = edge({ x: fx, y: fy }, ca, a.w, a.h);
        const bend = Math.min(24, forkLen * 0.12) * side;
        const m1x = (p1.x + fx) / 2 - uy * bend;
        const m1y = (p1.y + fy) / 2 + ux * bend;
        const straight = style === 'line' || style === 'thick';
        const mmx = (p1.x + fx) / 2;
        const mainD = style === 'elbow'
          ? `M ${fmt(p1.x)} ${fmt(p1.y)} L ${fmt(mmx)} ${fmt(p1.y)} L ${fmt(mmx)} ${fmt(fy)} L ${fmt(fx)} ${fmt(fy)}`
          : straight
            ? `M ${fmt(p1.x)} ${fmt(p1.y)} L ${fmt(fx)} ${fmt(fy)}`
            : `M ${fmt(p1.x)} ${fmt(p1.y)} Q ${fmt(m1x)} ${fmt(m1y)} ${fmt(fx)} ${fmt(fy)}`;
        segs.push({ d: mainD, arrow: false });
        parts.push(`<path class="${cls}" data-id="${l.id}" d="${mainD}"></path>`);
        parts.push(`<circle class="ln-dot" cx="${fmt(p1.x)}" cy="${fmt(p1.y)}" r="2.6"></circle>`);
        parts.push(`<circle class="ln-fork" cx="${fmt(fx)}" cy="${fmt(fy)}" r="2.4"></circle>`);

        ts.forEach((t) => {
          const c = centre(t);
          const p2 = edge({ x: fx, y: fy }, c, t.w, t.h);
          const dx = p2.x - fx;
          const dy = p2.y - fy;
          const len = Math.hypot(dx, dy) || 1;
          const off = Math.min(38, len * 0.14) * side;
          const cx = (fx + p2.x) / 2 - (dy / len) * off;
          const cy = (fy + p2.y) / 2 + (dx / len) * off;
          const bx = (fx + p2.x) / 2;
          const d = style === 'elbow'
            ? `M ${fmt(fx)} ${fmt(fy)} L ${fmt(bx)} ${fmt(fy)} L ${fmt(bx)} ${fmt(p2.y)} L ${fmt(p2.x)} ${fmt(p2.y)}`
            : straight
              ? `M ${fmt(fx)} ${fmt(fy)} L ${fmt(p2.x)} ${fmt(p2.y)}`
              : `M ${fmt(fx)} ${fmt(fy)} Q ${fmt(cx)} ${fmt(cy)} ${fmt(p2.x)} ${fmt(p2.y)}`;
          segs.push({ d, arrow: true });
          parts.push(`<path class="${cls}" data-id="${l.id}" d="${d}" marker-end="url(#arw)"${l.both ? ' marker-start="url(#arw)"' : ''}></path>`);
        });
        labelAt = { x: fx + ux * 20, y: fy + uy * 20 };
      }

      // 多段合成一条可点区域，剪断时整条（含分叉）一起断
      hits.push({ id: l.id, d: segs.map((x) => x.d).join(' ') });
      // 一颗光点沿着这条关系慢慢走
      if (viewOpt().flow) parts.push(`<path class="ln-flow" d="${segs.map((x) => x.d).join(' ')}"></path>`);

      if (l.label && labelAt) {
        const label = String(l.label).slice(0, 10);
        const w = label.length * 12 + 12;
        parts.push(`<g class="ln-label" data-link="${l.id}" transform="translate(${fmt(labelAt.x)},${fmt(labelAt.y)})">`
          + `<rect x="${(-w / 2).toFixed(1)}" y="-11" width="${w}" height="20" rx="4"></rect>`
          + `<text text-anchor="middle" y="3">${esc(label)}</text></g>`);
      }
    }

    svg.innerHTML = svg.querySelector('defs').outerHTML + parts.join('');
    svg.querySelectorAll('.ln.in').forEach((path) => {
      try { path.style.setProperty('--len', String(Math.ceil(path.getTotalLength()) || 420)); } catch (e) { /* ignore */ }
    });
    st.newLink = null;

    // the clickable copy sits *under* the stickers, so a line can only be hit
    // where it is actually visible (between two stickers)
    if (svgHit) {
      svgHit.innerHTML = hits
        .map((h) => `<path class="ln-hit" data-link="${h.id}" d="${h.d}"></path>`)
        .join('');
      svgHit.querySelectorAll('.ln-hit').forEach((el) => {
        const id = el.dataset.link;
        const paint = (on) => {
          svg.querySelectorAll(`.ln[data-id="${id}"]`).forEach((line) => line.classList.toggle('hot', on));
          el.classList.toggle('hot', on);
        };
        el.addEventListener('pointerenter', () => paint(true));
        el.addEventListener('pointerleave', () => paint(false));
        // 点一下：换样式 / 写字 / 掉头 / 分叉 / 剪断
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          const link = st.links.find((l) => l.id === id);
          if (!link) return;
          SND.tick();
          openLinkMenu(e.clientX, e.clientY, link);
        });
      });
    }
  };

  const scheduleDraw = () => {
    paintEcho();
    if (rafId) return;
    rafId = requestAnimationFrame(() => { rafId = 0; drawLinks(); paintStaples(); });
  };

  const setLinkMode = (id) => {
    linkFrom = id;
    if (!hint) return;
    hint.hidden = !id;
    hint.textContent = id ? '点击另一张贴纸完成连线 · Esc 取消' : '';
    bw.classList.toggle('linking', !!id);
  };

  /* ---------- 订书钉 ----------
     钉住的两张纸：拖一张另一张跟着走、翻一面另一面跟着翻，但内容各写各的。
     钉子本身每次按"两张纸最近的边"重算位置，所以缩放、拖动、换视角都对得上。 */
  const staplePartner = (s) => (s && s.staple ? byId(s.staple) : null);
  const staplePairs = () => st.stickers.filter((s) => s.staple && s.id < s.staple && !isArchived(s));

  /** 从矩形 r 的中心朝 (x,y) 走，撞到的那条边上的点 */
  function edgeToward(r, x, y) {
    const cx = r.x + r.w / 2;
    const cy = r.y + r.h / 2;
    const dx = x - cx;
    const dy = y - cy;
    if (!dx && !dy) return { x: cx, y: r.y + r.h };
    const tx = dx ? (r.w / 2) / Math.abs(dx) : Infinity;
    const ty = dy ? (r.h / 2) / Math.abs(dy) : Infinity;
    if (tx <= ty) return { x: dx > 0 ? r.x + r.w : r.x, y: clamp(cy + dy * tx, r.y, r.y + r.h) };
    return { x: clamp(cx + dx * ty, r.x, r.x + r.w), y: dy > 0 ? r.y + r.h : r.y };
  }

  function stapleGeom(a, b) {
    const ac = { x: a.x + a.w / 2, y: a.y + a.h / 2 };
    const bc = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
    const p1 = edgeToward(a, bc.x, bc.y);
    const p2 = edgeToward(b, ac.x, ac.y);
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    return {
      p1, p2,
      mid: { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 },
      wire: Math.hypot(dx, dy),
      ang: Math.atan2(dy, dx) * 180 / Math.PI,
    };
  }

  function paintStaples() {
    if (!stEl) return;
    const parts = [];
    staplePairs().forEach((a) => {
      const b = staplePartner(a);
      if (!b || isArchived(b)) return;
      const g = stapleGeom(a, b);
      if (!g) return;
      if (g.wire > 26) {
        parts.push(`<i class="stp-wire" style="left:${g.p1.x.toFixed(1)}px;top:${g.p1.y.toFixed(1)}px;width:${g.wire.toFixed(1)}px;transform:rotate(${g.ang.toFixed(1)}deg);transform-origin:0 50%"></i>`);
      }
      parts.push(`<button type="button" class="stp" data-stp="${esc(a.id)}" title="钉在一起 · 点一下拆开"
        style="left:${g.mid.x.toFixed(1)}px;top:${g.mid.y.toFixed(1)}px;transform:rotate(${(g.ang + 90).toFixed(1)}deg)"></button>`);
    });
    stEl.innerHTML = parts.join('');
    stEl.querySelectorAll('[data-stp]').forEach((el) => {
      el.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        unstable(byId(el.dataset.stp));
      };
    });
  }

  function stapleTo(a, b) {
    if (!a || !b || a.id === b.id) return;
    if (a.staple || b.staple) {
      toast('一张纸一次只能钉住另一张，先把它拆开', 'err');
      return;
    }
    pushUndo('钉在一起');
    a.staple = b.id;
    b.staple = a.id;
    a.updatedAt = b.updatedAt = Date.now();
    els.get(a.id)?.classList.add('stapled');
    els.get(b.id)?.classList.add('stapled');
    paintStaples();
    persist();
    SND.tick();
    toast('钉住了 · 拖一张，另一张跟着走；点钉子能拆开', 'ok', 3200);
  }

  /** 拽开：钉子弹出的那一下，两张纸各自留下两个钉眼 */
  function unstable(s, { silent = false } = {}) {
    const b = staplePartner(s);
    if (!b) {           // 对面那张已经被撕掉了：把残留的钉子记号清掉
      if (s && s.staple) { delete s.staple; els.get(s.id)?.classList.remove('stapled'); persist(); }
      return;
    }
    pushUndo('拆开订书钉');
    const g = stapleGeom(s, b);
    const pt = g ? g.mid : { x: s.x + s.w / 2, y: s.y + s.h / 2 };
    [s, b].forEach((x) => {
      x.holes = [...(x.holes || []), {
        x: Math.round(clamp(pt.x - x.x, 5, x.w - 5)),
        y: Math.round(clamp(pt.y - x.y, 5, x.h - 5)),
      }].slice(-6);
      delete x.staple;
      x.updatedAt = Date.now();
      const el = els.get(x.id);
      if (!el) return;
      el.classList.remove('stapled');
      el.querySelectorAll('.stk-hole').forEach((h) => h.remove());
      el.querySelector('.stk-front')?.insertAdjacentHTML('beforeend', holesHtml(x));
    });
    paintStaples();
    persist();
    if (!silent) SND.tick();
    toast('拆开了 · 钉眼留在纸上');
  }

  /** 折起来之后又盖了章：把折痕那条线补到墨上面（不整张重绘） */
  function syncCrease(el, s) {
    const front = el && el.querySelector('.stk-fold');
    if (!front) return;
    const flapAt = Number(s.flap && s.flap.at) || 0;
    const over = (Array.isArray(s.stamps) ? s.stamps : [])
      .some((o) => (o.face || 'front') === 'front' && (Number(o.at) || 0) > flapAt);
    const has = !!front.querySelector('.stk-crease');
    if (over && !has) {
      front.insertAdjacentHTML('beforeend', '<span class="stk-crease" aria-hidden="true"></span>');
    } else if (!over && has) {
      front.querySelector('.stk-crease')?.remove();
    }
  }

  function setStapleMode(id) {
    stapleFrom = id;
    if (hint) {
      hint.hidden = !id;
      hint.textContent = id ? '点另一张纸，把它俩钉在一起 · Esc 取消' : '';
    }
    bw.classList.toggle('bw-stapling', !!id);
    if (id) SND.tap(0.02);
  }

  /* ==================== 撤销 / 重做 ====================
     快照只复制结构，图片字符串按引用共享——一块塞满照片的板子也不会每步都复制几 MB。
     ==================================================== */
  const cloneSticker = (s) => {
    const c = { ...s };
    if (Array.isArray(c.items)) c.items = c.items.map((i) => ({ ...i }));
    if (Array.isArray(c.tasks)) c.tasks = c.tasks.map((t) => ({ ...t }));
    if (Array.isArray(c.stamps)) c.stamps = c.stamps.map((o) => ({ ...o, holes: Array.isArray(o.holes) ? o.holes.slice() : [] }));
    if (Array.isArray(c.doodles)) c.doodles = c.doodles.map((o) => ({ ...o, pts: (o.pts || []).map((pt) => pt.slice()) }));
    if (Array.isArray(c.rows)) c.rows = c.rows.map((r) => r.slice());
    if (Array.isArray(c.colors)) c.colors = c.colors.slice();
    if (Array.isArray(c.tags)) c.tags = c.tags.slice();
    return c;
  };
  const copyItems = (arr) => arr.map(cloneSticker);

  const snapshotNow = () => ({
    stickers: copyItems(st.stickers),
    links: st.links.map((l) => ({ ...l })),
    trash: copyItems(st.trash),
    sel: st.sel,
    world: { ...st.world },
    order: st.order.slice(),
    orderOn: st.orderOn,
    inbox: st.inbox ? { ...st.inbox } : null,
    autoArchive: st.autoArchive,
  });

  const paintUndo = () => {
    const u = root.querySelector('#bUndo');
    const r = root.querySelector('#bRedo');
    if (u) u.classList.toggle('dim', !st.undo.length);
    if (r) r.classList.toggle('dim', !st.redo.length);
  };

  const pushUndo = (label) => {
    st.undo.push({ ...snapshotNow(), label });
    if (st.undo.length > 40) st.undo.shift();
    st.redo.length = 0;
    st.pendingLabel = label;
    paintUndo();
  };
  pushUndoHook = pushUndo;

  const applySnap = (snap) => {
    st.stickers = copyItems(snap.stickers);
    st.links = snap.links.map((l) => ({ ...l }));
    st.trash = copyItems(snap.trash);
    st.world = snap.world || computeWorld(st.stickers);
    if (Array.isArray(snap.order)) st.order = snap.order.slice();
    if (typeof snap.orderOn === 'boolean') st.orderOn = snap.orderOn;
    if ('inbox' in snap) st.inbox = snap.inbox ? { ...snap.inbox } : null;
    if (Number.isFinite(snap.autoArchive)) st.autoArchive = snap.autoArchive;
    if (Array.isArray(snap.rules)) st.rules = snap.rules.map((r) => ({ ...r }));
    st.multi = new Set();
    st.editing = null;
    st.sel = snap.sel && st.stickers.some((s) => s.id === snap.sel) ? snap.sel : null;
    saveScroll();
    st.noCommit = true;
    persist();
    st.noCommit = false;
    st.logBase = lightStickers(st.stickers);
    ctx.rerender();
  };

  const doUndo = () => {
    if (!st.undo.length) return toast('没有可以撤销的操作');
    const back = st.undo.pop();
    st.redo.push({ ...snapshotNow(), label: back.label });
    applySnap(back);
    toast(`撤销：${back.label}`);
  };

  const doRedo = () => {
    if (!st.redo.length) return toast('没有可以重做的操作');
    const next = st.redo.pop();
    st.undo.push({ ...snapshotNow(), label: next.label });
    applySnap(next);
    toast(`重做：${next.label}`);
  };

  /* ==================== 分组框 / 便签堆 ====================
     框是板子级的对象，只记 ids；拖框 = 把里面的纸一起挪。
     收起来的时候只留最上面那张，后面画两张错位的纸当"一摞"。
     ==================================================== */
  const GROUP_COLORS = ['#a8382a', '#2f4f86', '#3f6b4a', '#8a5a2b', '#6b5a86', '#41636b'];

  function pruneGroups() {
    const alive = new Set(st.stickers.map((s) => s.id));
    let dirty = false;
    st.groups.forEach((g) => {
      const ids = (g.ids || []).filter((id) => alive.has(id));
      if (ids.length !== (g.ids || []).length) { g.ids = ids; dirty = true; }
    });
    const before = st.groups.length;
    st.groups = st.groups.filter((g) => (g.ids || []).length >= 1);
    return dirty || st.groups.length !== before;
  }

  function groupMembers(g) {
    return (g.ids || []).map(byId).filter(Boolean).sort((a, b) => (b.z || 1) - (a.z || 1));
  }

  /** 收起来时把成员藏起来、只留最上面一张；摊开就还原原来的位置 */
  function applyGroupVisibility() {
    els.forEach((el) => el.classList.remove('in-stack'));
    st.groups.forEach((g) => {
      const members = groupMembers(g);
      if (!members.length) return;
      if (g.collapsed) {
        members.slice(1).forEach((s) => els.get(s.id)?.classList.add('in-stack'));
        const top = members[0];
        const el = els.get(top.id);
        if (el) {
          top.x = Math.round(g.x + 12);
          top.y = Math.round(g.y + 30);
          el.style.transform = `translate(${top.x}px,${top.y}px) rotate(${top.rot || 0}deg)`;
        }
      }
    });
  }

  function paintGroups() {
    const host = stage.querySelector('#bGroups');
    if (!host) return;
    host.innerHTML = st.groups.map((g) => {
      const n = (g.ids || []).length;
      return `<div class="bgroup${g.collapsed ? ' collapsed' : ''}" data-group="${g.id}"
          style="left:${Math.round(g.x)}px;top:${Math.round(g.y)}px;width:${Math.round(g.w)}px;height:${Math.round(g.h)}px;--gc:${g.color || GROUP_COLORS[0]}">
        <div class="bg-head" data-gdrag="${g.id}">
          <span class="bg-name">${esc(g.name || '一组')}</span>
          <b class="bg-n">${n}</b>
          <button type="button" class="bg-fold" data-gfold="${g.id}" title="${g.collapsed ? '摊开这一摞' : '收成一摞'}">${g.collapsed ? '＋' : '－'}</button>
        </div>
        ${g.collapsed ? '<i class="bg-ghost g1"></i><i class="bg-ghost g2"></i>' : ''}
      </div>`;
    }).join('');

    host.querySelectorAll('[data-gfold]').forEach((b) => {
      b.addEventListener('pointerdown', (e) => e.stopPropagation());
      b.onclick = (e) => {
        e.stopPropagation();
        const g = st.groups.find((x) => x.id === b.dataset.gfold);
        if (!g) return;
        setCollapsed(g, !g.collapsed);
      };
    });
    host.querySelectorAll('[data-gdrag]').forEach((head) => {
      head.addEventListener('pointerdown', (e) => startGroupDrag(e, head.closest('.bgroup')));
      head.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        const g = st.groups.find((x) => x.id === head.dataset.gdrag);
        if (!g) return;
        st.multi = new Set(g.ids);
        st.sel = g.ids[0] || null;
        if (st.sel) st.multi.delete(st.sel);
        paintSel();
        renderToolbar();
      });
    });
    host.querySelectorAll('.bgroup').forEach((frame) => {
      const id = frame.dataset.group;
      frame.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const g = st.groups.find((x) => x.id === id);
        if (g) openGroupMenu(e.clientX, e.clientY, g);
      });
      // 边框本身也能拖
      frame.addEventListener('pointerdown', (e) => {
        if (e.target.closest('.bg-head') || e.target.closest('[data-gfold]')) return;
        // ⇧ / ⌘ 点选时别顺手把整组拖起来，否则刚加进选择的那张会被组拖重置
        if (e.shiftKey || e.metaKey || e.ctrlKey) return;
        startGroupDrag(e, frame);
      });
      // 收成一摞之后，双击框里那张纸也能摊开
      frame.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        if (!g.collapsed) return;
        setCollapsed(g, false);
      });
    });
    applyGroupVisibility();
  }

  /* ==================== 看板视图 ====================
     分组框就是列：一张纸属于哪一组，就落在哪一列。拖动一张卡片到另一列，
     等于把它挪进那个分组——数据还是同一份，只是换了个看法。
     ==================================================== */
  const kbEl = root.querySelector('#bKanban');
  const kanbanBtn = root.querySelector('#bKanbanBtn');
  const stickerTitle = (s) => {
    const t = String(s.text || '').replace(/@\[[^\]]*\]\([^)]*\)/g, ' ').replace(/[#>*_`]/g, ' ').replace(/\s+/g, ' ').trim();
    if (t) return t.slice(0, 60);
    if (s.kind === 'todo') return (s.items || []).map((i) => i.text).filter(Boolean)[0] || '待办';
    if (s.kind === 'photo') return s.text || '一张照片';
    if (s.kind === 'swatch') return '色板';
    return '（空白）';
  };
  const kbCard = (s) => `
    <button type="button" class="kb-card" draggable="true" data-kid="${s.id}">
      <i class="kb-dot" style="background:${PAPER_TINT[safePaper(s.paper)] || '#f6e6a4'}"></i>
      <span class="kb-t">${esc(stickerTitle(s))}</span>
      ${s.due ? `<em class="kb-due">${esc(String(s.due).slice(5))}</em>` : ''}
    </button>`;

  const paintKanban = () => {
    if (!kbEl) return;
    kbEl.hidden = !st.kanban;
    const view = root.querySelector('#bv');
    if (view) view.style.display = st.kanban ? 'none' : '';
    kanbanBtn?.classList.toggle('on', !!st.kanban);
    if (!st.kanban) return;
    const alive = st.stickers.filter((s) => !isArchived(s));
    const inGroup = new Set(st.groups.flatMap((g) => g.ids || []));
    const cols = [
      ...st.groups.map((g) => ({
        id: g.id, name: g.name || '一组', color: g.color || GROUP_COLORS[0],
        list: (g.ids || []).map(byId).filter((s) => s && !isArchived(s)),
      })),
      { id: '', name: '未分组', color: 'transparent', list: alive.filter((s) => !inGroup.has(s.id)) },
    ];
    kbEl.innerHTML = `
      <div class="kb-bar">
        <b>看板</b>
        <span class="hint">拖动卡片换分组 · 点一下回画布定位</span>
        <button class="btn ghost sm" id="kbBack" style="margin-left:auto">${icon('chevL', 13)} 回画布</button>
      </div>
      <div class="kb-cols">
        ${cols.map((c) => `<section class="kb-col" data-col="${esc(c.id)}" style="--kc:${c.color}">
          <header><i></i><span>${esc(c.name)}</span><b>${c.list.length}</b></header>
          <div class="kb-list" data-drop="${esc(c.id)}">
            ${c.list.map(kbCard).join('')}
            ${c.list.length ? '' : '<p class="kb-empty">拖一张过来</p>'}
          </div>
        </section>`).join('')}
      </div>`;

    kbEl.querySelector('#kbBack').onclick = () => { st.kanban = false; paintKanban(); };
    let dragId = '';
    kbEl.querySelectorAll('[data-kid]').forEach((card) => {
      card.addEventListener('dragstart', (e) => {
        dragId = card.dataset.kid;
        e.dataTransfer.effectAllowed = 'move';
        try { e.dataTransfer.setData('text/plain', dragId); } catch { /* ignore */ }
        card.classList.add('dragging');
      });
      card.addEventListener('dragend', () => { card.classList.remove('dragging'); dragId = ''; });
      card.onclick = () => {
        st.kanban = false;
        paintKanban();
        select(card.dataset.kid);
        const s = byId(card.dataset.kid);
        if (s) {
          view.scrollTo({ left: Math.max(0, s.x * st.zoom - view.clientWidth / 2 + s.w), top: Math.max(0, s.y * st.zoom - view.clientHeight / 2), behavior: 'smooth' });
        }
      };
    });
    kbEl.querySelectorAll('[data-drop]').forEach((zone) => {
      zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('over'); });
      zone.addEventListener('dragleave', () => zone.classList.remove('over'));
      zone.addEventListener('drop', (e) => {
        e.preventDefault();
        zone.classList.remove('over');
        const id = dragId || e.dataTransfer.getData('text/plain');
        if (!id) return;
        moveToGroup(id, zone.dataset.drop);
      });
    });
  };

  /* ==================== 演示模式 ====================
     全屏一张张看：把画布上的那张纸克隆过来、等比放大。
     不重新排版，所以颜色、折角、印章、照片都和板子上看到的一模一样。
     ==================================================== */
  const openPresent = () => {
    const ids = (st.order.length ? st.order : st.stickers.slice().sort((a, b) => (a.z || 1) - (b.z || 1)).map((s) => s.id))
      .filter((id) => { const s = byId(id); return s && !isArchived(s); });
    if (!ids.length) return toast('这块板子还是空的');
    let i = 0;
    const host = document.createElement('div');
    host.className = 'ps-wrap';
    host.innerHTML = `
      <div class="ps-bg"></div>
      <div class="ps-stage"><div class="ps-card" id="psCard"></div></div>
      <button type="button" class="ps-nav prev" data-ps="prev" aria-label="上一张">${icon('chevL', 20)}</button>
      <button type="button" class="ps-nav next" data-ps="next" aria-label="下一张">${icon('chevR', 20)}</button>
      <div class="ps-foot"><span id="psN"></span><i>← → 翻页 · Esc 退出</i></div>`;
    document.body.appendChild(host);
    document.body.classList.add('presenting');
    const card = host.querySelector('#psCard');

    const paint = () => {
      const s = byId(ids[i]);
      if (!s) return;
      const src = els.get(s.id);
      card.innerHTML = '';
      if (!src) return;
      const clone = src.cloneNode(true);
      clone.classList.remove('sel', 'msel', 'editing', 'fresh', 'dragging', 'in-stack');
      clone.style.position = 'relative';
      clone.style.left = '0';
      clone.style.top = '0';
      clone.style.margin = '0';
      clone.style.transformOrigin = 'top left';
      const k = Math.min((window.innerWidth * 0.74) / s.w, (window.innerHeight * 0.66) / s.h, 2.6);
      clone.style.transform = `scale(${k})`;
      card.style.width = `${Math.round(s.w * k)}px`;
      card.style.height = `${Math.round(s.h * k)}px`;
      card.appendChild(clone);
      host.querySelector('#psN').textContent = `${i + 1} / ${ids.length}`;
      host.classList.toggle('solo', ids.length === 1);
    };
    const go = (d) => {
      i = Math.max(0, Math.min(ids.length - 1, i + d));
      paint();
      SND.pageTurn();
    };
    const close = () => {
      document.removeEventListener('keydown', onKey, true);
      document.body.classList.remove('presenting');
      host.remove();
    };
    const onKey = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); close(); }
      else if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'PageDown') { e.preventDefault(); go(1); }
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); go(-1); }
    };
    document.addEventListener('keydown', onKey, true);
    host.querySelector('[data-ps="prev"]').onclick = (e) => { e.stopPropagation(); go(-1); };
    host.querySelector('[data-ps="next"]').onclick = (e) => { e.stopPropagation(); go(1); };
    host.querySelector('.ps-bg').onclick = close;
    paint();
  };

  const moveToGroup = (sid, gid) => {
    const s = byId(sid);
    if (!s) return;
    const from = st.groups.find((g) => (g.ids || []).includes(sid));
    if ((gid && from?.id === gid) || (!gid && !from)) return;
    pushUndo('换分组');
    st.groups.forEach((g) => { g.ids = (g.ids || []).filter((x) => x !== sid); });
    st.groups = st.groups.filter((g) => (g.ids || []).length);
    if (gid) {
      const g = st.groups.find((x) => x.id === gid);
      if (g) g.ids = [...(g.ids || []), sid];
    }
    persist();
    paintGroups();
    paintKanban();
    SND.tick();
  };

  const setCollapsed = (g, on) => {
    pushUndo(on ? '收成一摞' : '摊开');
    if (on) {
      g.saved = groupMembers(g).map((s) => ({ id: s.id, x: s.x, y: s.y, z: s.z }));
      g.collapsed = true;
      // 框跟着收到最上面那张的大小；那一张顺便提到最前面，别被旁边的纸盖住
      const top = groupMembers(g)[0];
      if (top) {
        g.w = Math.max(150, top.w + 24);
        g.h = Math.max(96, top.h + 44);
        top.z = st.stickers.reduce((m, x) => Math.max(m, x.z || 1), 0) + 1;
        const el = els.get(top.id);
        if (el) el.style.zIndex = String(top.z);
      }
    } else {
      g.collapsed = false;
      (g.saved || []).forEach((p) => {
        const s = byId(p.id);
        if (s) {
          s.x = p.x;
          s.y = p.y;
          if (p.z) {
            s.z = p.z;
            const el = els.get(s.id);
            if (el) el.style.zIndex = String(p.z);
          }
        }
      });
      const box = unionOf((g.ids || []).filter((id) => byId(id)));
      if (box && isFinite(box.x)) {
        g.x = Math.max(0, box.x - 22);
        g.y = Math.max(0, box.y - 44);
        g.w = box.w + 44;
        g.h = box.h + 64;
      }
      g.saved = null;
    }
    applyGroupVisibility();
    if (!on) els.forEach((el, id) => { const s = byId(id); if (s) el.style.transform = `translate(${s.x}px,${s.y}px) rotate(${s.rot || 0}deg)`; });
    drawLinks();
    paintGroups();
    saveScroll();
    persist();
    if (st.sel) renderToolbar();
    SND.pageTurn();
  };

  const startGroupDrag = (e, frame) => {
    if (e.button !== 0 || !frame) return;
    e.preventDefault();
    e.stopPropagation();
    const g = st.groups.find((x) => x.id === frame.dataset.group);
    if (!g) return;
    const sx = e.clientX;
    const sy = e.clientY;
    const gx = g.x;
    const gy = g.y;
    const members = (g.ids || []).map(byId).filter((s) => s && !s.locked)
      .map((s) => ({ s, x: s.x, y: s.y }));
    let moved = false;
    let pushed = false;
    frame.classList.add('dragging');

    const move = (ev) => {
      const dx = (ev.clientX - sx) / st.zoom;
      const dy = (ev.clientY - sy) / st.zoom;
      if (!moved && Math.abs(dx) + Math.abs(dy) < 1.2) return;
      if (!pushed) { pushed = true; pushUndo('挪动分组'); }
      moved = true;
      g.x = Math.max(0, Math.round(gx + dx));
      g.y = Math.max(0, Math.round(gy + dy));
      frame.style.left = `${g.x}px`;
      frame.style.top = `${g.y}px`;
      members.forEach(({ s, x, y }) => {
        s.x = Math.max(0, Math.round(x + dx));
        s.y = Math.max(0, Math.round(y + dy));
        const el = els.get(s.id);
        if (el) el.style.transform = `translate(${s.x}px,${s.y}px) rotate(${s.rot || 0}deg)`;
      });
    };
    const up = () => {
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      frame.classList.remove('dragging');
      if (!moved) return;
      st.groups.forEach((x) => {
        if (x.id === g.id) return;
        if (g.x < x.x + x.w && g.x + g.w > x.x && g.y < x.y + x.h && g.y + g.h > x.y) {
          // 拖到别的框上：把这张框里的人并过去
        }
      });
      paintGroups();
      saveScroll();
      persist();
      if (st.sel) renderToolbar();
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
  };

  const openGroupMenu = (x, y, g) => {
    contextMenu({
      x, y,
      items: [
        { head: g.name || '分组' },
        { label: g.collapsed ? '摊开' : '收成一摞', icon: 'flip', onClick: () => setCollapsed(g, !g.collapsed) },
        { label: '重命名…', icon: 'edit', onClick: () => renameGroup(g) },
        { head: '框的颜色' },
        {
          swatches: {
            value: g.color,
            options: GROUP_COLORS.map((c) => ({ id: c, label: c, color: c })),
            onPick: (c) => { pushUndo('换框色'); g.color = c; paintGroups(); persist(); },
          },
        },
        '-',
        { label: '选中组里所有纸', icon: 'check', onClick: () => {
          st.multi = new Set(g.ids);
          st.sel = g.ids[0] || null;
          if (st.sel) st.multi.delete(st.sel);
          paintSel();
          renderToolbar();
        } },
        { label: '解散这一组', icon: 'x', onClick: () => {
          pushUndo('解散分组');
          st.groups = st.groups.filter((it) => it.id !== g.id);
          paintGroups();
          persist();
        } },
        { label: '连框一起删掉', icon: 'trash', danger: true, onClick: () => {
          pushUndo('删掉分组');
          st.groups = st.groups.filter((it) => it.id !== g.id);
          paintGroups();
          persist();
        } },
      ],
    });
  };

  const renameGroup = (g) => {
    openSheet({
      title: '给这一组起个名字',
      body: `<div class="sheet-pad"><input class="input" id="gName" maxlength="18" value="${esc(g.name || '')}" placeholder="比如：这一章的资料" autocomplete="off"></div>`,
      footer: `<button type="button" class="btn ghost sm" data-x="1">取消</button><button type="button" class="btn sm" data-ok="1">保存</button>`,
      onMount: (sheet) => {
        const inp = sheet.querySelector('#gName');
        inp.focus(); inp.select();
        const go = () => {
          const v = inp.value.trim();
          if (v) { pushUndo('分组改名'); g.name = v.slice(0, 18); }
          closeSheet(true);
          paintGroups();
          persist();
        };
        sheet.querySelector('[data-ok]').onclick = go;
        inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
        sheet.querySelector('[data-x]').onclick = () => closeSheet();
      },
    });
  };

  /** 直接把这些纸收成一摞（不用先成组再右键） */
  const stackSelection = (ids) => {
    const items = ids.map(byId).filter(Boolean);
    if (items.length < 2) { toast('至少选两张才能收成一摞'); return; }
    const before = st.groups.length;
    groupSelection(ids);
    if (st.groups.length === before) return;
    const g = st.groups[st.groups.length - 1];
    setCollapsed(g, true);
    toast('收成一摞了：点右上角的 ＋ 或双击框头摊开', 'ok', 3000);
  };

  const groupSelection = (ids) => {
    const items = ids.map(byId).filter(Boolean);
    if (items.length < 2) { toast('至少选两张才能成组'); return; }
    pushUndo('成组');
    const box = unionOf(items.map((s) => s.id));
    const g = {
      id: uid(),
      name: `${items.length} 张一组`,
      x: Math.max(0, Math.round(box.x - 22)),
      y: Math.max(0, Math.round(box.y - 46)),
      w: Math.round(box.w + 44),
      h: Math.round(box.h + 68),
      color: GROUP_COLORS[st.groups.length % GROUP_COLORS.length],
      ids: items.map((s) => s.id),
      collapsed: false,
    };
    st.groups.push(g);
    // 组好之后把选择让出来：工具条腾开，框头才点得到
    st.sel = null;
    st.multi = new Set();
    els.forEach((el) => { el.classList.remove('sel'); el.classList.remove('msel'); });
    renderToolbar();
    paintGroups();
    saveScroll();
    persist();
    toast('成组了：拖框整组挪；右键能改名、换色，或「收成一摞」', 'ok', 3000);
    SND.latch();
  };

  /** 拖出框外就自动离组（把纸从堆里拿走） */
  function leaveGroups(s, groupId) {
    let dirty = false;
    st.groups.forEach((g) => {
      if (!g.ids.includes(s.id) || g.id === groupId) return;
      const cx = s.x + s.w / 2;
      const cy = s.y + s.h / 2;
      if (cx < g.x || cx > g.x + g.w || cy < g.y || cy > g.y + g.h) {
        g.ids = g.ids.filter((id) => id !== s.id);
        dirty = true;
      }
    });
    if (dirty) {
      st.groups = st.groups.filter((g) => g.ids.length >= 1);
      paintGroups();
    }
  }

  /* ==================== 视角书签 ==================== */
  const markNow = () => ({
    x: (view.scrollLeft + view.clientWidth / 2) / st.zoom,
    y: (view.scrollTop + view.clientHeight / 2) / st.zoom,
    zoom: st.zoom,
  });

  const pushMark = (name) => {
    const p = markNow();
    st.marks = [{ id: uid(), name: name || `视角 ${st.marks.length + 1}`, ...p }, ...st.marks].slice(0, 8);
    persist();
  };

  const gotoMark = (m) => {
    animateView(m.zoom, m.x * m.zoom - view.clientWidth / 2, m.y * m.zoom - view.clientHeight / 2, 420);
    SND.pageTurn();
  };

  const openMarks = (anchor) => {
    const rows = st.marks.length
      ? st.marks.map((m) => `<button type="button" class="po-row" data-mark="${m.id}">
            <span>${esc(m.name)}</span><em>${Math.round(m.zoom * 100)}%</em>
            <i class="po-row-x" data-delmark="${m.id}" title="删掉这个视角">×</i>
          </button>`).join('')
      : '<p class="po-empty">还没有存过视角。挪到你想记住的位置，点下面那一行。</p>';
    const p = openPop(anchor, `
      <div class="po-h">视角</div>
      <div class="po-rows">${rows}</div>
      <button type="button" class="po-add" data-addmark="1">＋ 把当前视野存下来</button>`, 'tall');
    p.querySelectorAll('[data-mark]').forEach((b) => {
      b.onclick = (e) => {
        if (e.target.closest('[data-delmark]')) return;
        const m = st.marks.find((x) => x.id === b.dataset.mark);
        closePop();
        if (m) gotoMark(m);
      };
    });
    p.querySelectorAll('[data-delmark]').forEach((x) => {
      x.onclick = (e) => {
        e.stopPropagation();
        st.marks = st.marks.filter((m) => m.id !== x.dataset.delmark);
        persist();
        closePop();
        toast('删掉了这个视角');
      };
    });
    p.querySelector('[data-addmark]').onclick = () => {
      closePop();
      openSheet({
        title: '存一个视角',
        body: `<div class="sheet-pad"><input class="input" id="mkName" maxlength="14" placeholder="比如：第一页" autocomplete="off"></div>`,
        footer: `<button type="button" class="btn ghost sm" data-x="1">取消</button><button type="button" class="btn sm" data-ok="1">存下来</button>`,
        onMount: (sheet) => {
          const inp = sheet.querySelector('#mkName');
          inp.focus();
          const go = () => {
            pushMark(inp.value.trim());
            closeSheet(true);
            toast('存好了，之后从这里一键飞回来');
          };
          sheet.querySelector('[data-ok]').onclick = go;
          inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
          sheet.querySelector('[data-x]').onclick = () => closeSheet();
        },
      });
    };
  };

  /* ==================== 连线：样式 + 标签 ==================== */
  const LINK_STYLES = [
    { id: 'curve', label: '曲线' },
    { id: 'line', label: '直线' },
    { id: 'elbow', label: '折线' },
    { id: 'dashed', label: '虚线' },
    { id: 'thick', label: '粗线' },
  ];
  const safeLinkStyle = (v) => (LINK_STYLES.some((s) => s.id === v) ? v : 'curve');

const targetsOf = (l) => (Array.isArray(l.tos) && l.tos.length ? l.tos.filter(Boolean) : (l.to ? [l.to] : []));
const linkTouches = (l, id) => l.from === id || targetsOf(l).includes(id);

  const editLinkLabel = (l) => {
    openSheet({
      title: '给这条线写个字',
      sub: '比如「因为」「后来」',
      body: `<div class="sheet-pad"><input class="input" id="lnLab" maxlength="10" value="${esc(l.label || '')}" placeholder="（留空就是没有标签）" autocomplete="off"></div>`,
      footer: `<button type="button" class="btn ghost sm" data-x="1">取消</button><button type="button" class="btn sm" data-ok="1">写上去</button>`,
      onMount: (sheet) => {
        const inp = sheet.querySelector('#lnLab');
        inp.focus(); inp.select();
        const go = () => {
          pushUndo('改连线标签');
          l.label = inp.value.trim().slice(0, 10);
          closeSheet(true);
          drawLinks();
          persist();
        };
        sheet.querySelector('[data-ok]').onclick = go;
        inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
        sheet.querySelector('[data-x]').onclick = () => closeSheet();
      },
    });
  };

  /* 剪断：先把这条线的两段折线拷出来，删掉数据、重绘，再把"断成两截"的残影
     叠回 SVG 上做一段回弹动画——像绷紧的绳子被剪开后两头各自弹回去。 */
  const snipLink = (l) => {
    if (!svg) return;
    const paths = [...svg.querySelectorAll(`.ln[data-id="${l.id}"]`)];
    const fmt = (n) => n.toFixed(1);
    const pieces = [];
    paths.forEach((p) => {
      let len = 0;
      try { len = p.getTotalLength(); } catch (e) { return; }
      if (!len) return;
      const sample = (t0, t1) => {
        const n = 12;
        const pts = [];
        for (let i = 0; i <= n; i++) {
          const q = p.getPointAtLength(len * (t0 + (t1 - t0) * (i / n)));
          pts.push(`${fmt(q.x)} ${fmt(q.y)}`);
        }
        return `M ${pts.join(' L ')}`;
      };
      pieces.push({
        head: sample(0, 0.5),
        tail: sample(0.5, 1),
        len,
        mid: p.getPointAtLength(len * 0.5),
      });
    });

    pushUndo('剪断一条连线');
    st.links = st.links.filter((it) => it.id !== l.id);
    drawLinks();
    persist();
    SND.snip();

    if (!pieces.length) { toast('剪断了'); return; }
    const NS = 'http://www.w3.org/2000/svg';
    const layer = document.createElementNS(NS, 'g');
    layer.setAttribute('class', 'snap-layer');
    pieces.forEach(({ head, tail, len, mid }) => {
      [['head', head], ['tail', tail]].forEach(([kind, d]) => {
        const p = document.createElementNS(NS, 'path');
        p.setAttribute('d', d);
        p.setAttribute('class', `ln-snap ${kind}`);
        p.style.strokeDasharray = String(Math.ceil(len));
        p.style.strokeDashoffset = '0';
        layer.appendChild(p);
      });
      // 断口：一道极短的亮痕 + 几粒碎屑
      const cut = document.createElementNS(NS, 'path');
      cut.setAttribute('d', `M ${fmt(mid.x - 7)} ${fmt(mid.y - 7)} L ${fmt(mid.x + 7)} ${fmt(mid.y + 7)}`);
      cut.setAttribute('class', 'snap-cut');
      cut.style.transformOrigin = `${fmt(mid.x)}px ${fmt(mid.y)}px`;
      layer.appendChild(cut);
      for (let i = 0; i < 4; i++) {
        const c = document.createElementNS(NS, 'circle');
        const ang = Math.random() * Math.PI * 2;
        const dist = 9 + Math.random() * 16;
        c.setAttribute('cx', fmt(mid.x));
        c.setAttribute('cy', fmt(mid.y));
        c.setAttribute('r', (0.9 + Math.random() * 1.1).toFixed(2));
        c.setAttribute('class', 'snap-bit');
        c.style.setProperty('--dx', `${(Math.cos(ang) * dist).toFixed(1)}px`);
        c.style.setProperty('--dy', `${(Math.sin(ang) * dist).toFixed(1)}px`);
        layer.appendChild(c);
      }
    });
    svg.appendChild(layer);
    // 先把初始状态真的画一帧，否则 transition 会从终态开始（等于没有动画）
    void layer.getBoundingClientRect();
    requestAnimationFrame(() => {
      layer.classList.add('go');
      layer.querySelectorAll('.ln-snap.head').forEach((p) => { p.style.strokeDashoffset = p.style.strokeDasharray; });
      layer.querySelectorAll('.ln-snap.tail').forEach((p) => { p.style.strokeDashoffset = `-${p.style.strokeDasharray}`; });
    });
    setTimeout(() => layer.remove(), 700);
    toast('剪断了');
  };

  /** 进入"点一张纸给这条线分一支"的模式 */
  const startBranch = (l) => {
    branchFrom = l.id;
    if (!hint) return;
    hint.hidden = false;
    const n = targetsOf(l).length;
    hint.textContent = n > 1 ? `点另一张贴纸，再加一支（现在 ${n} 支）· Esc 取消` : '点另一张贴纸，给这条线分出一支 · Esc 取消';
    bw.classList.add('linking');
    document.body.classList.add('branching');
    SND.linkTick();
  };
  const clearBranch = () => {
    branchFrom = null;
    document.body.classList.remove('branching');
    if (linkFrom) return;
    if (hint) { hint.hidden = true; hint.textContent = ''; }
    bw.classList.remove('linking');
  };

  const openLinkMenu = (x, y, l) => {
    const targets = targetsOf(l);
    const multi = targets.length > 1;
    contextMenu({
      x, y,
      items: [
        { head: l.label ? `连线 · ${l.label}` : (multi ? `分叉 · ${targets.length} 支` : '连线') },
        {
          chips: {
            value: safeLinkStyle(l.style),
            options: LINK_STYLES,
            onPick: (id) => {
              pushUndo('换连线样式');
              l.style = safeLinkStyle(id);
              drawLinks();
              persist();
            },
          },
        },
        {
          head: '这条线表示',
        },
        {
          chips: {
            value: l.tone || '',
            options: [{ id: '', label: '只是连着' }, ...LINK_TONES.map((t) => ({ id: t.id, label: t.label }))],
            onPick: (id) => {
              pushUndo('换连线语气');
              if (id) l.tone = id; else delete l.tone;
              drawLinks();
              persist();
              SND.tick();
            },
          },
        },
        {
          label: '掉转方向',
          icon: 'flip',
          disabled: multi,
          onClick: () => {
            pushUndo('掉转方向');
            const from = l.from;
            l.from = l.to;
            l.to = from;
            drawLinks();
            persist();
            SND.pageTurn();
            toast('箭头掉了个头');
          },
        },
        {
          label: l.both ? '改成单向箭头' : '改成双向箭头',
          icon: 'spark',
          onClick: () => {
            pushUndo('换箭头方向');
            l.both = !l.both;
            drawLinks();
            persist();
            SND.tap(0.02);
          },
        },
        {
          label: '翻转弯曲方向',
          icon: 'flip',
          disabled: ['line', 'thick', 'elbow'].includes(safeLinkStyle(l.style)),
          onClick: () => {
            pushUndo('翻转弯曲');
            const side = l.bend ? (l.bend > 0 ? 1 : -1) : ((l.id || '').charCodeAt(0) % 2 ? 1 : -1);
            l.bend = -side;
            drawLinks();
            persist();
            SND.tick();
          },
        },
        {
          label: multi ? '再分出一支…' : '分成两支…',
          icon: 'spark',
          disabled: targets.length >= 4,
          onClick: () => startBranch(l),
        },
        ...(multi ? [{
          label: `收起分支（只留一支）`,
          icon: 'scissors',
          onClick: () => {
            pushUndo('收起分支');
            l.tos = null;
            drawLinks();
            persist();
            toast('只留下原来那一支');
          },
        }] : []),
        { label: l.label ? '改一下线上的字…' : '在线上写个字…', icon: 'edit', onClick: () => editLinkLabel(l) },
        '-',
        { label: '剪断这条线', icon: 'scissors', danger: true, onClick: () => snipLink(l) },
      ],
    });
  };

  /* ==================== 版本快照 ====================
     手动存一个版本：之后可以并排比较、或者整块回滚。
     ==================================================== */
  const saveSnapshot = (name) => {
    const snap = {
      id: uid(),
      at: Date.now(),
      name: name || `版本 ${st.snaps.length + 1}`,
      stickers: lightStickers(st.stickers),
      links: st.links.map((l) => ({ ...l })),
      groups: st.groups.map((g) => ({ ...g, ids: g.ids.slice() })),
    };
    st.snaps = [snap, ...st.snaps].slice(0, 8);
    persist();
    toast('存下了一个版本');
  };

  const openSnaps = () => {
    const rows = st.snaps.length ? st.snaps.map((sn) => {
      const mine = new Set(st.stickers.map((s) => s.id));
      const theirs = new Set(sn.stickers.map((s) => s.id));
      const add = [...theirs].filter((id) => !mine.has(id)).length;
      const del = [...mine].filter((id) => !theirs.has(id)).length;
      return `<article class="commit">
        <span class="cm-dot"></span>
        <div class="cm-main">
          <div class="cm-top"><b>${esc(sn.name)}</b><em>${stampClock(sn.at)}</em></div>
          <div class="cm-diff">
            <i class="mod">${sn.stickers.length} 张</i>
            ${add ? `<i class="add">现在少了 ${add} 张</i>` : ''}
            ${del ? `<i class="del">现在多了 ${del} 张</i>` : ''}
          </div>
        </div>
        <button type="button" class="btn ghost sm cm-back" data-back="${sn.id}">回到这个版本</button>
      </article>`;
    }).join('') : '<div class="empty" style="padding:36px 12px"><div class="q">还没有存过版本。</div><p class="hint">在板子空白处右键 →「存一个版本」，之后可以整块回来。</p></div>';

    openSheet({
      title: '版本',
      sub: st.snaps.length ? `${st.snaps.length} 个` : '',
      body: `<div class="hist"><p class="hist-cap">手动存的版本不会自动消失，最多留 8 个。回滚是一步操作，随时能撤销。</p>${rows}</div>`,
      footer: `<button type="button" class="btn ghost sm" data-new="1">存下当前这一版</button>`,
      onMount: (sheet) => {
        sheet.querySelectorAll('[data-back]').forEach((b) => {
          b.onclick = async () => {
            const sn = st.snaps.find((x) => x.id === b.dataset.back);
            if (!sn) return;
            const ok = await confirmDialog({ title: '回到这个版本？', body: '现在的样子会被这一步之前的记录覆盖，但可以撤销。', confirmText: '回到这里' });
            if (!ok) return;
            pushUndo('回到版本');
            const now = new Map(st.stickers.map((s) => [s.id, s]));
            st.stickers = sn.stickers.map((s) => {
              const cur = now.get(s.id);
              const copy = { ...s };
              if (s.hasImage && cur) copy.image = cur.image || '';
              delete copy.hasImage;
              return copy;
            });
            st.links = sn.links.map((l) => ({ ...l }));
            st.groups = sn.groups.map((g) => ({ ...g, ids: g.ids.slice() }));
            st.sel = null;
            st.multi = new Set();
            st.world = computeWorld(st.stickers);
            closeSheet(true);
            saveScroll();
            persist();
            ctx.rerender();
          };
        });
        sheet.querySelector('[data-new]').onclick = () => {
          closeSheet(true);
          saveSnapshot();
          setTimeout(openSnaps, 160);
        };
      },
    });
  };

  /* ==================== 多张合并成一张 ==================== */
  const mergeSelected = (ids) => {
    const items = ids.map(byId).filter(Boolean);
    if (items.length < 2) { toast('至少选两张'); return; }
    pushUndo('合并成一张');
    const box = unionOf(items.map((s) => s.id));
    const lines = items.map((s) => {
      if (s.kind === 'todo') {
        return `${s.text || '清单'}\n${(s.items || []).map((i) => `${i.done ? '☑' : '☐'} ${i.text}`).join('\n')}`;
      }
      if (s.kind === 'table') return (s.rows || []).map((r) => r.join(' · ')).join('\n');
      return [s.text || '', s.sub ? `（${s.sub}）` : ''].join('');
    }).filter(Boolean);
    const first = items[0];
    const merged = {
      ...first,
      id: uid(),
      kind: 'text',
      text: lines.join('\n\n'),
      items: undefined,
      rows: undefined,
      stamps: items.flatMap((s) => (s.stamps || []).map((o) => ({ ...o }))),
      x: Math.round(box.x),
      y: Math.round(box.y),
      w: Math.max(220, Math.round(box.w)),
      h: Math.max(150, Math.round(box.h)),
      rot: 0,
      z: Math.max(...items.map((s) => s.z || 1)) + 1,
      updatedAt: Date.now(),
    };
    st.stickers = st.stickers.filter((s) => !ids.includes(s.id));
    st.links = st.links.filter((l) => !ids.some((id) => linkTouches(l, id)));
    items.forEach((s) => st.trash.unshift({ ...s, deletedAt: Date.now() }));
    st.trash = st.trash.slice(0, TRASH_MAX);
    st.stickers.push(merged);
    st.sel = merged.id;
    st.multi = new Set();
    st.groups = st.groups.map((g) => ({ ...g, ids: g.ids.filter((id) => !ids.includes(id)) }))
      .filter((g) => g.ids.length >= 2);
    st.world = (function () { const w = computeWorld(st.stickers); return w; })();
    saveScroll();
    persist();
    ctx.rerender();
    actionToast(`合并成一张（原来的 ${items.length} 张进了回收站）`, {
      label: '撤销', ms: 5000, onClick: () => doUndo(),
    });
  };

  /* ==================== 导出 Markdown ==================== */
  /* ---------- 加密分享链接 ----------
     链接里是密文，口令另外给。图片不进链接（会把链接撑到没法贴），
     所以导出前把 image 换成一句占位，收的人看到的是"（图片）"。
     ------------------------------------ */
  const copyText = async (text, okMsg) => {
    try {
      await navigator.clipboard.writeText(text);
      toast(okMsg || '已复制');
      return true;
    } catch (e) {
      toast('浏览器不允许写剪贴板，手动选中复制吧', 'err');
      return false;
    }
  };

  const exportShareLink = async () => {
    const list = st.stickers.filter((s) => !isArchived(s));
    if (!list.length) { toast('这块板子还是空的'); return; }
    toast('正在打包…', 'ok', 1400);
    let pack;
    try {
      pack = await packShare({
        name: boardById(st.boardId)?.name || '剪贴板',
        stickers: list,
        links: st.links,
      });
    } catch (e) {
      toast('打包失败：' + (e.message || '未知错误'), 'err');
      return;
    }
    const base = location.href.split('#')[0];
    const url = `${base}#look=${pack.token}`;
    const kb = (n) => `${(n / 1024).toFixed(n > 10240 ? 0 : 1)} KB`;
    openSheet({
      title: '加密分享链接',
      sub: '链接和口令分开发，别人拿到链接也打不开',
      narrow: true,
      body: `<p class="hist-cap">这一页会用 AES-GCM 加密后塞进链接的 <span class="mono">#</span> 后面，
          不经过任何服务器。${pack.size > 9000 ? '链接有点长（' + kb(pack.size) + '），个别聊天软件可能会截断，建议用邮件或记事本转。' : ''}</p>
        <div class="lk-pw" id="lkPw">${esc(pack.password)}</div>
        <div class="lk-row"><input class="input" id="lkUrl" readonly value="${esc(url)}">
          <button type="button" class="btn sm" id="lkCopy">复制链接</button></div>
        <div class="lk-row"><button type="button" class="btn ghost sm" id="lkCopyPw" style="margin-left:auto">复制口令</button></div>
        <p class="lk-tip"><b>口令不放进链接</b>——链接走群聊，口令走另一条路，两个凑齐才能看。
          链接 ${kb(pack.size)}（原始 ${kb(pack.raw)}）${list.some((o) => o.image) ? '；图片没有进链接，只留了位置' : ''}。
          对方打开后是只读的，改动不会回到你这边。</p>`,
      onMount(sheet) {
        sheet.querySelector('#lkCopy').onclick = () => {
          const el = sheet.querySelector('#lkUrl');
          el.removeAttribute('readonly');
          el.select();
          copyText(el.value, '链接已复制');
        };
        sheet.querySelector('#lkCopyPw').onclick = () => copyText(pack.password, '口令已复制');
      },
    });
    SND.linkTick();
  };

  /** 「分享」按钮先问一句：要文件，还是要链接 */
  const openShareMenu = (anchorEl) => {
    const p = openPop(anchorEl, `<div class="po-h">分享这块板子</div>
      <button type="button" class="share-opt" data-sh="file">
        ${icon('download', 15)}<span><b>导出 HTML 文件</b><em>一个自包含的网页，双击就能看，带目录 / 搜索 / 缩放</em></span>
      </button>
      <button type="button" class="share-opt" data-sh="link">
        ${icon('share', 15)}<span><b>生成加密链接</b><em>密文放进链接，口令另给；不用服务器</em></span>
      </button>
      <p class="po-tip">文件适合存档和打印；链接适合发给人，但不要把口令和链接放在同一条消息里。</p>`, 'pen-pop share-pop');
    p.querySelector('[data-sh="file"]').onclick = () => { closePop(); exportSharePage().catch(() => {}); };
    p.querySelector('[data-sh="link"]').onclick = () => { closePop(); exportShareLink().catch(() => {}); };
  };

  const exportMarkdown = () => {
    if (!st.stickers.length) { toast('这块板子还是空的'); return; }
    const byPos = [...st.stickers].filter((s) => !isArchived(s))
      .sort((a, b) => (Math.abs(a.y - b.y) > 28 ? a.y - b.y : a.x - b.x));
    // 排了阅读顺序就照顺序来；没排就按位置
    const ordered = st.order.map(byId).filter((s) => s && !isArchived(s));
    const seen = new Set(ordered.map((s) => s.id));
    const sorted = [...ordered, ...byPos.filter((s) => !seen.has(s.id))];
    const out = [`# ${boardById(st.boardId)?.name || '剪贴板'}`, ''];
    sorted.forEach((s) => {
      if (s.kind === 'todo') {
        out.push(`## ${s.text || '清单'}`);
        (s.items || []).forEach((i) => out.push(`- [${i.done ? 'x' : ' '}] ${i.text}`));
      } else if (s.kind === 'code') {
        out.push('```' + (s.lang && s.lang !== 'text' ? s.lang : ''));
        out.push(String(s.text || ''));
        out.push('```');
      } else if (s.kind === 'link') {
        out.push(`- [${s.title || hostOf(s.text) || '链接'}](${String(s.text || '').trim()})`);
      } else if (s.kind === 'quote') {
        out.push(`> ${String(s.text || '').split('\n').join('\n> ')}`);
        if (s.sub) out.push(`>\n> ${s.sub}`);
      } else if (s.kind === 'table') {
        const rows = s.rows || [];
        if (rows.length) {
          out.push(`| ${rows[0].join(' | ')} |`);
          out.push(`| ${rows[0].map(() => '---').join(' | ')} |`);
          rows.slice(1).forEach((r) => out.push(`| ${r.join(' | ')} |`));
        }
      } else if (s.kind === 'number') {
        out.push(`**${s.text || ''}** ${s.sub || ''}`);
      } else if (s.kind === 'qr') {
        out.push(`二维码：${String(s.text || '').trim()}`);
      } else if (s.kind === 'progress') {
        const { done, total, pct } = progressStats(Array.isArray(s.tasks) ? s.tasks : []);
        out.push(`## ${s.text || '进度'}（${done}/${total} · ${pct}%）`);
        (s.tasks || []).forEach((t) => out.push(`- [${t.done ? 'x' : ' '}] ${t.text}`));
      } else if (s.kind === 'swatch') {
        out.push(`色板：${(s.colors || []).map((c) => `\`${c}\``).join(' · ')}`);
      } else if (s.kind === 'toc') {
        out.push('（本板目录卡，导出时略过）');
      } else if (s.kind === 'day') {
        const info = dayInfo(s);
        const since = s.mode === 'since';
        out.push(since
          ? `**${info ? `第 ${info.abs} 天` : '（没挑日子）'}** · ${s.text || ''}${info ? `（从 ${dayFmt(info.target)} 起）` : ''}`
          : `**还有 ${info ? info.abs : '?'} 天** · ${s.text || ''}${info ? `（${dayFmt(info.target)}）` : ''}`);
      } else if (s.kind === 'gantt') {
        out.push(`## ${s.text || '工期'}`);
        (Array.isArray(s.tasks) ? s.tasks : []).forEach((t) => {
          out.push(`- ${t.from || '?'} → ${t.to || '?'} · ${t.text || '一段'}`);
        });
      } else {
        out.push(String(s.text || '').trim() || '（空白）');
      }
      (s.stamps || []).forEach((o) => out.push(`**${o.text || '已完成'}**`));
      if (s.note) out.push(`> 备注：${s.note}`);
      if (tagsOf(s).length) out.push(tagsOf(s).map((t) => `#${t}`).join(' '));
      out.push('');
    });
    // 有标签的话，末尾再按标签归一次，方便贴进别的地方
    const tagMap = new Map();
    sorted.forEach((s) => tagsOf(s).forEach((t) => {
      if (!tagMap.has(t)) tagMap.set(t, []);
      tagMap.get(t).push(logName(s, '一张纸'));
    }));
    if (tagMap.size) {
      out.push('## 按标签');
      [...tagMap.keys()].sort((a, b) => a.localeCompare(b, 'zh')).forEach((t) => {
        out.push(`### #${t}`);
        tagMap.get(t).forEach((n) => out.push(`- ${n}`));
        out.push('');
      });
    }
    const text = out.join('\n');
    const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${(boardById(st.boardId)?.name || '剪贴板').replace(/[\\/:*?"<>|]/g, '_')}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
    toast(`导出 ${sorted.length} 张纸的 Markdown`);
  };

  /* ==================== 改动记录（commit log） ====================
     每次 persist 都和上一次的快照比一比，只把"加了谁 / 删了谁 / 动了谁"记下来，
     同时留一份"这步之前长什么样"。所以既能看清楚做过什么，也能真的回到那一步。
     ==================================================== */
  const describeDiff = (before, cur) => {
    const d = diffSnaps(before, cur);
    const byOld = new Map((before || []).map((s) => [s.id, s]));
    const byNew = new Map((cur || []).map((s) => [s.id, s]));
    return {
      add: d.add.map((id) => logName(byNew.get(id), '新贴纸')),
      del: d.del.map((id) => logName(byOld.get(id), '一张纸')),
      edit: d.edited.map((id) => logName(byNew.get(id), '一张纸')),
      move: d.moved.length,
      n: d.n,
    };
  };

  const autoLabel = (d) => {
    if (d.add.length && !d.del.length && !d.edit.length) return `贴了 ${d.add.length} 张`;
    if (d.del.length && !d.add.length && !d.edit.length && !d.move) return `撕掉 ${d.del.length} 张`;
    if (d.edit.length && !d.add.length && !d.del.length) return d.edit.length > 1 ? `改了 ${d.edit.length} 张` : `改了「${d.edit[0]}」`;
    if (d.move && !d.add.length && !d.del.length && !d.edit.length) return `挪了 ${d.move} 张`;
    if (d.n) return `改动了 ${d.n} 处`;
    return '整理了一下';
  };

  const paintLogBadge = () => {
    const b = root.querySelector('#bHistory');
    if (!b) return;
    b.classList.toggle('has', st.log.length > 0);
    b.title = st.log.length ? `改动记录（${st.log.length} 步）` : '改动记录';
  };

  /** 记一步；同一类操作 2.4 秒内会并进上一条，免得打字刷出一长串 */
  function commitLog() {
    if (!st.boardId) return;
    const cur = lightStickers(st.stickers);
    if (!st.logBase) { st.logBase = cur; return; }
    const d = describeDiff(st.logBase, cur);
    if (!d.n) { st.logBase = cur; st.pendingLabel = ''; return; }
    const label = st.pendingLabel || autoLabel(d);
    st.pendingLabel = '';
    const now = Date.now();
    const last = st.log[st.log.length - 1];
    // 只有**同一类改动**才合并（连续打字 → 同一个"改了「…」"标签）。
    // 盖章、翻面、擦除哪怕落在同一张纸上、前后不到 3 秒，也各算一步——
    // 否则"翻面"会被吞进上一条"盖章"里，历史看着像少了一步。
    if (last && now - last.at < 3000 && last.label === label) {
      last.at = now;
      last.diff = describeDiff(last.before.stickers, cur);
      last.editIds = d.edit;
    } else {
      st.log.push({
        id: uid(),
        at: now,
        label,
        diff: d,
        editIds: d.edit,
        before: { stickers: st.logBase, links: st.links.map((l) => ({ ...l })) },
      });
      if (st.log.length > 60) st.log.shift();
    }
    st.logBase = cur;
    paintLogBadge();
  }
  st.logBase = st.logBase || lightStickers(st.stickers);

  /* 回到某一步之前 */
  const revertTo = (entry, { silent = false } = {}) => {
    if (!entry || !entry.before) return;
    const now = new Map(st.stickers.map((s) => [s.id, s]));
    st.stickers = entry.before.stickers.map((s) => {
      const cur = now.get(s.id);
      const copy = { ...s };
      if (s.hasImage) copy.image = (cur && cur.image) || '';
      delete copy.hasImage;
      return copy;
    });
    st.links = entry.before.links.map((l) => ({ ...l }));
    st.sel = null;
    st.multi = new Set();
    st.editing = null;
    st.world = computeWorld(st.stickers);
    saveScroll();
    st.noCommit = true;
    persist();
    st.noCommit = false;
    st.logBase = lightStickers(st.stickers);
    ctx.rerender();
    if (!silent) toast('已经回到那一步之前，之后做的都撤掉了');
  };

  const stampClock = (t) => {
    const d = new Date(t);
    const p = (n) => String(n).padStart(2, '0');
    const now = new Date();
    return `${d.toDateString() === now.toDateString() ? '今天' : `${d.getMonth() + 1}/${d.getDate()}`} ${p(d.getHours())}:${p(d.getMinutes())}`;
  };

  const diffHtml = (d) => {
    const bits = [];
    const names = (arr) => (arr.length ? ` · ${esc(arr.slice(0, 2).join('、'))}${arr.length > 2 ? '…' : ''}` : '');
    if (d.add.length) bits.push(`<i class="add">新增 ${d.add.length} 张${names(d.add)}</i>`);
    if (d.del.length) bits.push(`<i class="del">撕掉 ${d.del.length} 张${names(d.del)}</i>`);
    if (d.edit.length) bits.push(`<i class="mod">改了 ${d.edit.length} 张${names(d.edit)}</i>`);
    if (d.move) bits.push(`<i class="mov">挪了 ${d.move} 张</i>`);
    return bits.join('') || '<i class="mod">没有明显变化</i>';
  };

  /** 把记录抄成一段纯文本，方便贴进周报 / 汇报 */
  const copyLog = async () => {
    if (!st.log.length) return;
    const line = (e) => {
      const d = e.diff || {};
      const bits = [];
      if (d.add && d.add.length) bits.push(`新增 ${d.add.length} 张`);
      if (d.del && d.del.length) bits.push(`撕掉 ${d.del.length} 张`);
      if (d.edit && d.edit.length) bits.push(`改了 ${d.edit.length} 张`);
      if (d.move) bits.push(`挪了 ${d.move} 张`);
      return `${stampClock(e.at)}  ${e.label}${bits.length ? `（${bits.join('，')}）` : ''}`;
    };
    const head = `${boardById(st.boardId)?.name || '剪贴板'} · 改动记录 ${st.log.length} 步`;
    const text = [head, ...st.log.map(line)].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      toast('记录已复制，可以直接贴进汇报');
    } catch (e) {
      toast('浏览器不允许写剪贴板', 'err');
    }
  };

  const openHistory = () => {
    const rows = st.log.slice().reverse();
    const body = rows.length ? `
      <div class="hist">
        <p class="hist-cap">这块板子上的每一步都记下来了：谁在什么时候动了什么，都能回到那一步之前。</p>
        ${rows.map((e, i) => `
          <article class="commit">
            <span class="cm-dot" aria-hidden="true"></span>
            <div class="cm-main">
              <div class="cm-top"><b>${esc(e.label)}</b><em>${stampClock(e.at)}</em></div>
              <div class="cm-diff">${diffHtml(e.diff || { add: [], del: [], edit: [], move: 0 })}</div>
            </div>
            <button type="button" class="btn ghost sm cm-back" data-back="${i}">回到这里</button>
          </article>`).join('')}
      </div>` : `<div class="empty" style="padding:40px 12px"><div class="q">这块板子还没有改动记录。</div>
        <p class="hint">贴一张纸、挪一下位置，这里就会有第一条。</p></div>`;
    openSheet({
      title: '改动记录',
      sub: rows.length ? `${rows.length} 步` : '',
      body,
      footer: rows.length ? `<button type="button" class="btn ghost sm" data-rp="1">${icon('play', 13)} 回放这段时间线</button>
        <button type="button" class="btn ghost sm" data-copy="1">复制成一段</button>
        <span class="hint" style="margin-left:auto">回放不会改动任何东西</span>` : '',
      onMount: (sheet) => {
        sheet.querySelectorAll('[data-back]').forEach((b) => {
          b.onclick = async () => {
            const entry = rows[Number(b.dataset.back)];
            const ok = await confirmDialog({ title: '回到这一步之前？', body: '这之后的改动都会被撤掉（还会记在记录里）。', confirmText: '回到这里' });
            if (!ok) return;
            closeSheet(true);
            revertTo(entry);
          };
        });
        const rp = sheet.querySelector('[data-rp]');
        if (rp) rp.onclick = () => { closeSheet(true); setTimeout(openReplay, 120); };
        const cp = sheet.querySelector('[data-copy]');
        if (cp) cp.onclick = () => { copyLog(); };
      },
    });
  };

  /* ==================== 时间线回放 ====================
     把每一步的状态画成一堆小纸片，逐步过渡：挪的滑过去，新的长出来，删的缩掉。
     ==================================================== */
  const openReplay = () => {
    if (st.log.length < 1) { toast('还没有可以回放的东西'); return; }
    document.querySelector('.rp')?.remove();
    const steps = st.log.map((e, i) => ({
      state: e.before,
      caption: i === 0 ? '起点' : st.log[i - 1].label,
      at: i === 0 ? e.at : st.log[i - 1].at,
    }));
    steps.push({ state: { stickers: st.stickers, links: st.links }, caption: '现在', at: Date.now() });

    // 取景：所有帧的并集
    let x1 = Infinity; let y1 = Infinity; let x2 = -Infinity; let y2 = -Infinity;
    steps.forEach(({ state }) => (state.stickers || []).forEach((s) => {
      x1 = Math.min(x1, s.x); y1 = Math.min(y1, s.y);
      x2 = Math.max(x2, s.x + s.w); y2 = Math.max(y2, s.y + s.h);
    }));
    if (!isFinite(x1)) { x1 = 0; y1 = 0; x2 = 800; y2 = 600; }
    const pad = 80;
    const boxW = x2 - x1 + pad * 2;
    const boxH = y2 - y1 + pad * 2;

    const cv = document.createElement('div');
    cv.className = 'rp';
    cv.innerHTML = `
      <div class="rp-top">
        <span class="rp-t">时间线回放</span>
        <span class="rp-sub">${steps.length} 帧</span>
        <button type="button" class="rp-x" aria-label="关闭">${icon('x', 16)}</button>
      </div>
      <div class="rp-stage"><div class="rp-world"></div></div>
      <div class="rp-bar">
        <button type="button" class="rp-play" aria-label="播放">${icon('play', 14)}</button>
        <div class="rp-track"><i></i></div>
        <span class="rp-cap"></span>
      </div>`;
    document.body.appendChild(cv);

    const world = cv.querySelector('.rp-world');
    const stage = cv.querySelector('.rp-stage');
    const track = cv.querySelector('.rp-track > i');
    const cap = cv.querySelector('.rp-cap');
    const playBtn = cv.querySelector('.rp-play');

    let k = 1;
    const fit = () => {
      const r = stage.getBoundingClientRect();
      k = Math.min(r.width / boxW, r.height / boxH);
      world.style.width = `${boxW * k}px`;
      world.style.height = `${boxH * k}px`;
      world.style.setProperty('--k', k);
    };
    fit();

    const nodes = new Map();
    const paint = (i) => {
      const { state, caption, at } = steps[i];
      const alive = new Set();
      (state.stickers || []).forEach((s) => {
        alive.add(s.id);
        let el = nodes.get(s.id);
        if (!el) {
          el = document.createElement('div');
          // 用和真实贴纸同一套纸色，回放里的颜色 / 纹理才跟板子上一致
          const paper = safePaper(s.paper);
          el.className = `rp-chip${paper === 'none' ? ' stampish' : ` paper-${paper}`}`;
          el.style.width = `${s.w}px`;
          el.style.height = `${s.h}px`;
          el.style.setProperty('--r', `${s.rot || 0}deg`);
          el.dataset.t = `${suckText(s)}`;
          if (Array.isArray(s.stamps) && s.stamps.length) {
            el.classList.add('has-stamp');
            el.innerHTML = `<i class="rp-stamp">${esc(s.stamps[0].text || '已完成')}</i>`;
          }
          world.appendChild(el);
          nodes.set(s.id, el);
          requestAnimationFrame(() => el.classList.add('in'));
        }
        el.style.transform = `translate(${(s.x - x1 + pad) * k}px, ${(s.y - y1 + pad) * k}px) rotate(${s.rot || 0}deg) scale(${k})`;
      });
      nodes.forEach((el, id) => {
        if (alive.has(id)) return;
        el.classList.add('out');
        nodes.delete(id);
        setTimeout(() => el.remove(), 420);
      });
      track.style.width = `${((i + 1) / steps.length) * 100}%`;
      const d = new Date(at);
      cap.innerHTML = `<b>${esc(caption)}</b><em>${stampClock(at)}</em>`;
    };
    const suckText = (s) => String(s.text || (s.items && s.items[0] && s.items[0].text) || '').replace(/\s+/g, ' ').trim().slice(0, 40);

    let at = 0;
    let timer = 0;
    const stop = () => { clearInterval(timer); timer = 0; playBtn.innerHTML = icon('play', 14); };
    const step = () => {
      if (at >= steps.length - 1) { stop(); return; }
      at += 1;
      paint(at);
    };
    const play = () => {
      if (timer) { stop(); return; }
      if (at >= steps.length - 1) { at = 0; paint(0); }
      playBtn.innerHTML = icon('pause', 14);
      timer = setInterval(step, 1150);
    };
    playBtn.onclick = play;
    cv.querySelector('.rp-x').onclick = () => { stop(); cv.remove(); };
    track.parentElement.addEventListener('click', (e) => {
      const r = track.parentElement.getBoundingClientRect();
      at = Math.max(0, Math.min(steps.length - 1, Math.round(((e.clientX - r.left) / r.width) * (steps.length - 1))));
      paint(at);
    });
    const onKey = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); stop(); cv.remove(); document.removeEventListener('keydown', onKey, true); }
      if (e.key === ' ') { e.preventDefault(); play(); }
    };
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', () => { fit(); paint(at); }, { once: true });

    paint(0);
    setTimeout(() => { if (document.body.contains(cv)) play(); }, 500);
  };

  /* ==================== 选择 ==================== */
  const guidesEl = root.querySelector('#bGuides');
  const marqEl = root.querySelector('#bMarq');
  const hudEl = root.querySelector('#zHud');
  const map = root.querySelector('#bMap');

  const selectedIds = () => (st.sel
    ? [st.sel, ...[...st.multi].filter((id) => id !== st.sel)]
    : [...st.multi]);

  const paintSel = () => {
    els.forEach((el, key) => {
      el.classList.toggle('sel', key === st.sel);
      el.classList.toggle('msel', st.multi.has(key) && key !== st.sel);
    });
  };

  /**
   * toggle：⇧/⌘ 点击 → 把这加入/移出选择
   * keep：点在"已经选中的那堆"里 → 不清空，方便整组拖
   */
  const select = (id, { toggle = false, keep = false } = {}) => {
    if (toggle) {
      if (st.sel === id) {
        st.sel = [...st.multi][0] || null;
        if (st.sel) st.multi.delete(st.sel);
      } else if (st.multi.has(id)) {
        st.multi.delete(id);
      } else {
        if (st.sel) st.multi.add(st.sel);
        st.sel = id;
      }
    } else if (!keep) {
      st.multi.clear();
      st.sel = id;
    }
    st.editing = null;
    els.forEach((el) => el.classList.remove('editing'));
    // 光标还留在刚编辑过的那张纸上时，快捷键会被它吃掉——选中别的就把焦点收回来
    const ae = document.activeElement;
    if (ae && ae.closest && ae.closest('[data-stk]')) ae.blur();
    paintSel();
    renderToolbar();
  };

  const deselect = () => {
    st.sel = null;
    st.multi = new Set();
    st.editing = null;
    els.forEach((el) => { el.classList.remove('sel'); el.classList.remove('msel'); el.classList.remove('editing'); });
    const ae = document.activeElement;
    if (ae && ae.closest && ae.closest('[data-stk]')) ae.blur();
    renderToolbar();
  };

  /* ==================== 几何：旋转后的外接框 ==================== */
  const rectOf = (s) => {
    const rad = Math.abs((s.rot || 0) * Math.PI / 180);
    const c = Math.cos(rad);
    const sn = Math.sin(rad);
    const w = s.w * c + s.h * sn;
    const h = s.w * sn + s.h * c;
    const cx = s.x + s.w / 2;
    const cy = s.y + s.h / 2;
    return { x: cx - w / 2, y: cy - h / 2, w, h };
  };

  const unionOf = (ids) => {
    let x1 = Infinity;
    let y1 = Infinity;
    let x2 = -Infinity;
    let y2 = -Infinity;
    ids.forEach((id) => {
      const s = byId(id);
      if (!s) return;
      const r = rectOf(s);
      x1 = Math.min(x1, r.x);
      y1 = Math.min(y1, r.y);
      x2 = Math.max(x2, r.x + r.w);
      y2 = Math.max(y2, r.y + r.h);
    });
    if (x1 === Infinity) return null;
    return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
  };

  /* ==================== 智能参考线 ====================
     拖动时和别的贴纸的边、中线比一比，差 7px 以内就吸过去。
     ==================================================== */
  const SNAP_PX = 7;
  let guideKey = '';

  const showGuides = (lines) => {
    const key = lines.map((l) => `${l.axis}${Math.round(l.at)}`).join('|');
    if (key === guideKey) return;
    guideKey = key;
    if (!lines.length) { guidesEl.innerHTML = ''; return; }
    guidesEl.innerHTML = lines.map((l) => (l.axis === 'x'
      ? `<i class="bg-line v" style="left:${l.at.toFixed(1)}px;top:${l.from.toFixed(1)}px;bottom:auto;height:${Math.max(8, l.to - l.from).toFixed(1)}px"></i>`
      : `<i class="bg-line h" style="top:${l.at.toFixed(1)}px;left:${l.from.toFixed(1)}px;right:auto;width:${Math.max(8, l.to - l.from).toFixed(1)}px"></i>`)).join('');
  };

  const computeSnap = (box, mx, my, others) => {
    const thr = SNAP_PX / st.zoom;
    const x1 = box.x + mx;
    const y1 = box.y + my;
    const x2 = x1 + box.w;
    const y2 = y1 + box.h;
    const xm = (x1 + x2) / 2;
    const ym = (y1 + y2) / 2;
    let bx = null;
    let by = null;
    for (const o of others) {
      const r = rectOf(o);
      const oxs = [r.x, r.x + r.w / 2, r.x + r.w];
      const oys = [r.y, r.y + r.h / 2, r.y + r.h];
      for (const ox of oxs) {
        for (const px of [x1, xm, x2]) {
          const d = ox - px;
          if (Math.abs(d) <= thr && (!bx || Math.abs(d) < Math.abs(bx.d))) bx = { d, at: ox, o1: r.y, o2: r.y + r.h };
        }
      }
      for (const oy of oys) {
        for (const py of [y1, ym, y2]) {
          const d = oy - py;
          if (Math.abs(d) <= thr && (!by || Math.abs(d) < Math.abs(by.d))) by = { d, at: oy, o1: r.x, o2: r.x + r.w };
        }
      }
    }
    // 磁吸成行：除了边对边，还愿意隔一小段距离贴成一排
    if (viewOpt().magnet) {
      const gap = 16;
      for (const o of others) {
        const r = rectOf(o);
        const rowAt = [
          { d: (r.x + r.w + gap) - x1, at: r.x + r.w + gap },
          { d: (r.x - gap - box.w) - x1, at: r.x - gap },
        ];
        rowAt.forEach((c) => {
          if (Math.abs(c.d) <= thr && (!bx || Math.abs(c.d) < Math.abs(bx.d))) {
            bx = { d: c.d, at: c.at, o1: r.y, o2: r.y + r.h };
          }
        });
        const colAt = [
          { d: (r.y + r.h + gap) - y1, at: r.y + r.h + gap },
          { d: (r.y - gap - box.h) - y1, at: r.y - gap },
        ];
        colAt.forEach((c) => {
          if (Math.abs(c.d) <= thr && (!by || Math.abs(c.d) < Math.abs(by.d))) {
            by = { d: c.d, at: c.at, o1: r.x, o2: r.x + r.w };
          }
        });
      }
    }
    const lines = [];
    // 参考线只画在"这两张之间"，不是横贯整块板子
    if (bx) lines.push({ axis: 'x', at: bx.at, from: Math.min(y1, bx.o1) - 16, to: Math.max(y2, bx.o2) + 16 });
    if (by) lines.push({ axis: 'y', at: by.at, from: Math.min(x1, by.o1) - 16, to: Math.max(x2, by.o2) + 16 });
    return { dx: bx ? bx.d : 0, dy: by ? by.d : 0, lines, hit: !!(bx || by) };
  };

  /* ==================== 浮动工具条 ==================== */
  const placeToolbar = () => {
    if (toolbar.hidden) return;
    const ids = selectedIds();
    const box = unionOf(ids);
    if (!box) return;
    const vr = view.getBoundingClientRect();
    const wr = bw.getBoundingClientRect();
    const z = st.zoom;
    const w = toolbar.offsetWidth || 260;
    const h = toolbar.offsetHeight || 38;
    const left = vr.left - wr.left + box.x * z - view.scrollLeft + (box.w * z) / 2;
    // 贴纸顶上有 30px 的旋转手柄；纸要是被圈进了分组，框头在更上面——
    // 两种情况都要躲开，不然手柄和框头都点不到。
    let clear = 34;
    st.groups.forEach((g) => {
      const overlapsX = box.x < g.x + g.w && box.x + box.w > g.x;
      const insideY = box.y >= g.y - 4 && box.y <= g.y + g.h - 8;
      if (!overlapsX || !insideY) return;
      clear = Math.max(clear, (box.y - (g.y - 26)) * z + 10);
    });
    const above = vr.top - wr.top + box.y * z - view.scrollTop - h - clear;
    const below = vr.top - wr.top + (box.y + box.h) * z - view.scrollTop + clear;
    const viewRight = vr.left - wr.left + vr.width;
    const maxLeft = Math.max(8, viewRight - w / 2 - 8);
    const minTop = (vr.top - wr.top) + 8;   // 别压到上面那条工具栏
    const useLeft = clamp(left, w / 2 + 8, maxLeft);
    const useBelow = above < minTop;
    toolbar.style.left = `${useLeft}px`;
    toolbar.style.top = `${clamp(useBelow ? below : above, minTop, Math.max(minTop, wr.height - h - 72))}px`;
    toolbar.classList.toggle('below', useBelow);
    // 小三角指回选中的那几张
    toolbar.style.setProperty('--caret', `${clamp(left - useLeft + w / 2, 16, w - 16).toFixed(0)}px`);
  };
  let scheduleToolbar = () => {};

  /* ---------- 小浮层（纸 / 字 / 形 / 固定） ---------- */
  let popEl = null;
  const onPopOut = (e) => {
    if (!popEl) return;
    if (popEl.contains(e.target)) return;
    if (e.target.closest && e.target.closest('#stb')) return;
    closePop();
  };
  const closePop = () => {
    if (!popEl) return;
    popEl.remove();
    popEl = null;
    document.removeEventListener('pointerdown', onPopOut, true);
    document.removeEventListener('keydown', onPopKey, true);
  };
  function onPopKey(e) { if (e.key === 'Escape') { e.stopPropagation(); closePop(); } }
  const placePop = (p) => {
    // 锚点用"打开那一刻"的矩形：工具条会重绘，元素可能已经被换掉了
    const r = p._at;
    if (!r) return;
    const pr = p.getBoundingClientRect();
    const left = clamp(r.left + r.width / 2 - pr.width / 2, 8, Math.max(8, window.innerWidth - pr.width - 8));
    let top = r.top - pr.height - 8;
    if (top < 8) top = Math.min(window.innerHeight - pr.height - 8, r.bottom + 8);
    p.style.left = `${Math.round(left)}px`;
    p.style.top = `${Math.round(Math.max(8, top))}px`;
  };
  /** 浮层里的内容变高了（比如展开字体列表），重新贴回锚点 */
  const repositionPop = () => {
    if (!popEl) return;
    placePop(popEl);
  };
  const openPop = (anchor, html, cls = '') => {
    closePop();
    const p = document.createElement('div');
    p.className = `stk-pop ${cls}`.trim();
    p.innerHTML = html;
    p._at = anchor.getBoundingClientRect();
    document.body.appendChild(p);
    placePop(p);
    popEl = p;
    setTimeout(() => {
      document.addEventListener('pointerdown', onPopOut, true);
      document.addEventListener('keydown', onPopKey, true);
    }, 0);
    return p;
  };

  const segBtns = (items, cur, attr) => items.map((it) => {
    const on = String(cur) === String(it.id);
    return `<button type="button" class="po-seg${on ? ' on' : ''}" data-${attr}="${it.id}">${it.label}</button>`;
  }).join('');

  /* ---------- 工具条 ---------- */
  const pill = (key, label, val) => `<button type="button" class="tb-pill" data-pop="${key}"><i>${label}</i><b>${esc(val)}</b><span class="tb-caret"></span></button>`;

  const TOOLBAR_ACTIONS = (s) => `
      <div class="stk-grp">
        <button class="btn quiet icon" data-a="flip" title="翻到背面看备注 F">${icon('flip', 15)}</button>
        ${s.kind === 'stamp' ? '' : `<button class="btn quiet icon" data-a="stamp" title="在这张贴纸上盖章">${icon('stamp', 15)}</button>`}
        <button class="btn quiet icon" data-a="link" title="连到另一张贴纸">${icon('spark', 15)}</button>
        <button class="btn quiet icon" data-a="lock" title="固定位置 L">${icon('lock', 15)}</button>
      </div>
      <div class="stk-grp">
        <button class="btn quiet icon" data-a="dup" title="复制一张 ⌘D">${icon('notes', 15)}</button>
        <button class="btn quiet icon" data-a="back" title="置底 [">${icon('toBack', 15)}</button>
        <button class="btn quiet icon" data-a="up" title="上移一层">${icon('upOne', 15)}</button>
        <button class="btn quiet icon" data-a="down" title="下移一层">${icon('downOne', 15)}</button>
        <button class="btn quiet icon" data-a="front" title="置顶 ]">${icon('toFront', 15)}</button>
        <button class="btn quiet icon" data-a="del" title="撕掉 Del">${icon('trash', 15)}</button>
      </div>`;

  const singleToolbarHtml = (s) => `
      <div class="stk-grp">
        ${pill('paper', '纸', (PAPERS.find((p) => p.id === safePaper(s.paper)) || {}).label || '便签黄')}
        ${pill('font', '字', (FONTS.find((f) => f.id === safeFont(s.font)) || {}).label || '宋体')}
        ${pill('shape', '形', EDGES.find((e) => e.id === safeEdge(s.edge)).label)}
        ${pill('pin', '钉', (PINS.find((p) => p.id === safePin(s.pin)) || {}).label || '图钉')}
      </div>
      ${s.kind === 'stamp' ? '<div class="stk-grp" data-stamp-row></div>' : ''}
      ${TOOLBAR_ACTIONS(s)}`;

  const multiToolbarHtml = (ids) => `
      <div class="stk-grp">
        <b class="msel-n">${ids.length}</b><span class="stk-lab">张已选</span>
      </div>
      <div class="stk-grp">
        ${pill('paper', '纸', '换纸')}
        ${pill('mfont', '字', '换字体')}
      </div>
      <div class="stk-grp">
        <button class="btn quiet icon" data-m="alignL" title="左对齐">${icon('alignL', 15)}</button>
        <button class="btn quiet icon" data-m="alignC" title="水平居中">${icon('alignC', 15)}</button>
        <button class="btn quiet icon" data-m="alignT" title="顶端对齐">${icon('alignT', 15)}</button>
        <button class="btn quiet icon" data-m="alignV" title="垂直居中">${icon('alignV', 15)}</button>
        <button class="btn quiet icon" data-m="distH" title="水平等距">${icon('distH', 15)}</button>
        <button class="btn quiet icon" data-m="distV" title="垂直等距">${icon('distV', 15)}</button>
      </div>
      <div class="stk-grp">
        <button class="btn quiet icon" data-m="group" title="圈成一组（拖框整组挪）">${icon('grid', 15)}</button>
        <button class="btn quiet icon" data-m="stack" title="收成一摞（点一下摊开）">${icon('toBack', 15)}</button>
        <button class="btn quiet icon" data-m="merge" title="合并成一张长卡">${icon('notes', 15)}</button>
        <button class="btn quiet icon" data-m="dup" title="复制这些">${icon('copy', 15)}</button>
        <button class="btn quiet icon" data-m="link" title="把它们串起来">${icon('spark', 15)}</button>
        <button class="btn quiet icon" data-m="due" title="给这些设到期">${icon('bell', 15)}</button>
        <button class="btn quiet icon" data-m="lock" title="锁住位置">${icon('lock', 15)}</button>
        <button class="btn quiet icon" data-m="png" title="把这几张导出成一张图">${icon('download', 15)}</button>
        <button class="btn quiet icon" data-m="archive" title="归档这些（不删，随时放回来）">${icon('archive', 15)}</button>
        <button class="btn quiet icon" data-m="del" title="撕掉这些 Del">${icon('trash', 15)}</button>
      </div>`;

  const renderToolbar = () => {
    const ids = selectedIds();
    if (!ids.length) {
      toolbar.hidden = true;
      toolbar.innerHTML = '';
      toolbar.classList.remove('in');
      closePop();
      return;
    }
    const single = ids.length === 1 ? byId(ids[0]) : null;
    if (!single && ids.length === 1) { toolbar.hidden = true; return; }
    toolbar.hidden = false;
    toolbar.classList.toggle('multi', !single);
    toolbar.innerHTML = single ? singleToolbarHtml(single) : multiToolbarHtml(ids);
    toolbar.classList.add('in');
    if (single) bindSingleToolbar(single);
    else bindMultiToolbar(ids);
    placeToolbar();
  };

  const applyPositions = (items) => items.forEach((s) => {
    const el = els.get(s.id);
    if (el) el.style.transform = `translate(${s.x}px,${s.y}px) rotate(${s.rot || 0}deg)`;
  });

  /* 纸 / 字 / 形 / 钉 四个小浮层 */
  const popPaper = (anchor, s, list) => {
    const cur = s ? safePaper(s.paper) : null;
    const p = openPop(anchor, `
      <div class="po-h">纸张</div>
      <div class="po-grid">
        ${PAPERS.map((it) => `<button type="button" class="po-sw${cur === it.id ? ' on' : ''}" data-pk="${it.id}" title="${it.label}"><span class="sw sw-${it.id}"></span><em>${it.label}</em></button>`).join('')}
      </div>`, 'wide');
    p.querySelectorAll('[data-pk]').forEach((b) => b.onclick = () => {
      const id = b.dataset.pk;
      pushUndo('换纸');
      list.forEach((it) => { it.paper = id; applyLook(it); });
      SND.stick(id);
      persist();
      closePop();
      renderToolbar();
    });
  };

  const popFont = (anchor, s) => {
    const cur = FONTS.find((f) => f.id === safeFont(s.font)) || FONTS[0];
    const p = openPop(anchor, `
      <div class="po-h">字体</div>
      <button type="button" class="po-cur" data-fonts-toggle>
        <span style="font-family:${cur.css}">${cur.label}</span><i>换一个</i>
      </button>
      <div class="po-fonts" data-fonts-grid hidden>
        ${FONTS.map((f) => `<button type="button" class="po-font${safeFont(s.font) === f.id ? ' on' : ''}" data-fk="${f.id}" title="${f.label}"><span style="font-family:${f.css}">${f.label}</span></button>`).join('')}
      </div>
      <div class="po-h">字号</div>
      <div class="po-seg-row">${segBtns(SIZES, safeSize(s.size), 'sz')}</div>
      <div class="po-h">行距</div>
      <div class="po-seg-row">${segBtns(LEADS, safeLead(s.lead), 'ld')}</div>
      <div class="po-h">对齐</div>
      <div class="po-seg-row">
        <button type="button" class="po-seg${s.align === 'left' ? ' on' : ''}" data-al="left">左</button>
        <button type="button" class="po-seg${s.align === 'center' ? ' on' : ''}" data-al="center">中</button>
        <button type="button" class="po-seg${s.align === 'right' ? ' on' : ''}" data-al="right">右</button>
      </div>
      <div class="po-h">字色</div>
      <div class="po-seg-row">
        <button type="button" class="po-seg${safeInk(s.ink) === 'auto' ? ' on' : ''}" data-ink="auto">自动</button>
        <button type="button" class="po-seg${s.ink === 'dark' ? ' on' : ''}" data-ink="dark">深墨</button>
        <button type="button" class="po-seg${s.ink === 'light' ? ' on' : ''}" data-ink="light">浅色</button>
      </div>`, 'tall');

    const grid = p.querySelector('[data-fonts-grid]');
    const toggle = p.querySelector('[data-fonts-toggle]');
    // 字体列表默认收起：不然它一长条，把下面的字号 / 行距全顶出屏幕
    const setOpen = (on) => {
      grid.hidden = !on;
      toggle.classList.toggle('open', on);
      toggle.querySelector('i').textContent = on ? '收起' : '换一个';
      repositionPop();
    };
    toggle.onclick = () => setOpen(grid.hidden);

    // 选完要立刻把"选中"挪过去：工具条会重绘，但浮层还在，不手动同步就会一直高亮旧的那个
    const seg = (attr, val) => p.querySelectorAll(`[data-${attr}]`).forEach((b) => {
      b.classList.toggle('on', String(b.dataset[attr]) === String(val));
    });
    const mark = () => {
      seg('sz', safeSize(s.size));
      seg('ld', safeLead(s.lead));
      seg('al', safeAlign(s.align));
      seg('ink', safeInk(s.ink));
    };
    const save = (fn) => { pushUndo('改排版'); fn(); applyLook(s); mark(); persist(); renderToolbar(); };
    p.querySelectorAll('[data-fk]').forEach((b) => b.onclick = () => {
      save(() => { s.font = b.dataset.fk; });
      const f = FONTS.find((x) => x.id === b.dataset.fk) || FONTS[0];
      toggle.querySelector('span').textContent = f.label;
      toggle.querySelector('span').style.fontFamily = f.css;
      grid.querySelectorAll('[data-fk]').forEach((x) => x.classList.toggle('on', x === b));
      setOpen(false);   // 选完就收起来，接着调字号 / 行距
      SND.pageTurn();
    });
    p.querySelectorAll('[data-sz]').forEach((b) => b.onclick = () => save(() => { s.size = Number(b.dataset.sz); }));
    p.querySelectorAll('[data-ld]').forEach((b) => b.onclick = () => save(() => { s.lead = Number(b.dataset.ld); }));
    p.querySelectorAll('[data-al]').forEach((b) => b.onclick = () => save(() => { s.align = b.dataset.al; }));
    p.querySelectorAll('[data-ink]').forEach((b) => b.onclick = () => save(() => { s.ink = b.dataset.ink; }));
  };

  /* 多选时的"字"：只给字体 / 字号 / 对齐，一次改一片 */
  const popFontMany = (anchor, list) => {
    const first = list[0] || {};
    const p = openPop(anchor, `
      <div class="po-h">字体 · ${list.length} 张</div>
      <div class="po-fonts" data-fonts-grid>
        ${FONTS.map((f) => `<button type="button" class="po-font${safeFont(first.font) === f.id ? ' on' : ''}" data-fk="${f.id}" title="${f.label}"><span style="font-family:${f.css}">${f.label}</span></button>`).join('')}
      </div>
      <div class="po-h">字号</div>
      <div class="po-seg-row">${segBtns(SIZES, safeSize(first.size), 'sz')}</div>
      <div class="po-h">对齐</div>
      <div class="po-seg-row">
        <button type="button" class="po-seg${first.align === 'left' ? ' on' : ''}" data-al="left">左</button>
        <button type="button" class="po-seg${first.align === 'center' ? ' on' : ''}" data-al="center">中</button>
        <button type="button" class="po-seg${first.align === 'right' ? ' on' : ''}" data-al="right">右</button>
      </div>`, 'tall');
    const seg = (attr, val) => p.querySelectorAll(`[data-${attr}]`).forEach((b) => {
      b.classList.toggle('on', String(b.dataset[attr]) === String(val));
    });
    const save = (fn) => {
      pushUndo('批量改排版');
      list.forEach((it) => { fn(it); applyLook(it); });
      persist();
      renderToolbar();
    };
    p.querySelectorAll('[data-fk]').forEach((b) => b.onclick = () => {
      save((it) => { it.font = b.dataset.fk; });
      p.querySelectorAll('[data-fk]').forEach((x) => x.classList.toggle('on', x === b));
      SND.pageTurn();
    });
    p.querySelectorAll('[data-sz]').forEach((b) => b.onclick = () => {
      save((it) => { it.size = Number(b.dataset.sz); });
      seg('sz', b.dataset.sz);
    });
    p.querySelectorAll('[data-al]').forEach((b) => b.onclick = () => {
      save((it) => { it.align = b.dataset.al; });
      seg('al', b.dataset.al);
    });
  };

  const popShape = (anchor, s) => {
    const p = openPop(anchor, `
      <div class="po-h">纸张形态</div>
      <div class="po-seg-row">${segBtns(EDGES, safeEdge(s.edge), 'ed')}</div>
      <div class="po-h">边框</div>
      <div class="po-seg-row">${segBtns(BORDERS, safeBorder(s.border), 'bd')}</div>
      <div class="po-h">阴影</div>
      <div class="po-seg-row">${segBtns(SHADOWS, safeShadow(s.shadow), 'sh')}</div>
      <div class="po-h">折角</div>
      <div class="po-seg-row">
        <button type="button" class="po-seg${!s.fold ? ' on' : ''}" data-fold="0">平</button>
        <button type="button" class="po-seg${s.fold ? ' on' : ''}" data-fold="1">翻开</button>
      </div>`, 'tall');
    const seg = (attr, val) => p.querySelectorAll(`[data-${attr}]`).forEach((b) => {
      b.classList.toggle('on', String(b.dataset[attr]) === String(val));
    });
    const mark = () => {
      seg('ed', safeEdge(s.edge));
      seg('bd', safeBorder(s.border));
      seg('sh', safeShadow(s.shadow));
      seg('fold', s.fold ? '1' : '0');
    };
    const save = (fn) => { pushUndo('改外观'); fn(); applyLook(s); mark(); persist(); renderToolbar(); };
    p.querySelectorAll('[data-ed]').forEach((b) => b.onclick = () => save(() => { s.edge = b.dataset.ed; }));
    p.querySelectorAll('[data-bd]').forEach((b) => b.onclick = () => save(() => { s.border = b.dataset.bd; }));
    p.querySelectorAll('[data-sh]').forEach((b) => b.onclick = () => save(() => { s.shadow = b.dataset.sh; }));
    p.querySelectorAll('[data-fold]').forEach((b) => b.onclick = () => save(() => { s.fold = b.dataset.fold === '1'; }));
  };

  const popPin = (anchor, s) => {
    const p = openPop(anchor, `
      <div class="po-h">固定方式</div>
      <div class="po-seg-row">${segBtns(PINS, safePin(s.pin), 'pn')}</div>
      <div class="po-h">贴在哪边</div>
      <div class="po-seg-row">
        <button type="button" class="po-seg${safePinPos(s.pinPos) === 'top' ? ' on' : ''}" data-pp="top">正中</button>
        <button type="button" class="po-seg${s.pinPos === 'tl' ? ' on' : ''}" data-pp="tl">左上</button>
        <button type="button" class="po-seg${s.pinPos === 'tr' ? ' on' : ''}" data-pp="tr">右上</button>
      </div>`);
    const seg = (attr, val) => p.querySelectorAll(`[data-${attr}]`).forEach((b) => {
      b.classList.toggle('on', String(b.dataset[attr]) === String(val));
    });
    const mark = () => { seg('pn', safePin(s.pin)); seg('pp', safePinPos(s.pinPos)); };
    const save = (fn) => { pushUndo('改固定'); fn(); applyLook(s); mark(); persist(); renderToolbar(); };
    p.querySelectorAll('[data-pn]').forEach((b) => b.onclick = () => save(() => { s.pin = b.dataset.pn; }));
    p.querySelectorAll('[data-pp]').forEach((b) => b.onclick = () => save(() => { s.pinPos = b.dataset.pp; }));
  };

  const bindMultiToolbar = (ids) => {
    const items = () => ids.map((id) => byId(id)).filter(Boolean);

    const paperPill = toolbar.querySelector('[data-pop="paper"]');
    if (paperPill) paperPill.onclick = () => popPaper(paperPill, null, items());
    const fontPill = toolbar.querySelector('[data-pop="mfont"]');
    if (fontPill) fontPill.onclick = () => popFontMany(fontPill, items());

    toolbar.querySelectorAll('[data-m]').forEach((b) => b.onclick = () => {
      const mode = b.dataset.m;
      if (mode === 'lock') {
        const list = items();
        const lock = !list.every((s) => s.locked);
        pushUndo(lock ? '锁住这几张' : '解锁这几张');
        list.forEach((s) => { s.locked = lock; });
        persist();
        ctx.rerender();
        toast(lock ? '锁住了，不会再被拖动' : '解锁了');
        return;
      }
      if (mode === 'png') { exportPng(items().map((s) => s.id)).catch((e) => toast('导出失败：' + e.message, 'err')); return; }
      if (mode === 'dup') { duplicateMany(items()); return; }
      if (mode === 'del') { tearMany(items()); return; }
      if (mode === 'link') { chainLinks(items()); return; }
      if (mode === 'group') { groupSelection(items().map((s) => s.id)); return; }
      if (mode === 'stack') { stackSelection(items().map((s) => s.id)); return; }
      if (mode === 'merge') { mergeSelected(items().map((s) => s.id)); return; }
      if (mode === 'archive') { archiveIds(items().map((s) => s.id), true); return; }
      if (mode === 'due') {
        askDueFor(items().map((s) => s.id));
        return;
      }
      alignTo(mode, items());
    });
  };

  const bindSingleToolbar = (s) => {
    const cur = () => byId(s.id);
    const popBtn = (k) => toolbar.querySelector(`[data-pop="${k}"]`);
    if (popBtn('paper')) popBtn('paper').onclick = () => popPaper(popBtn('paper'), s, [s]);
    if (popBtn('font')) popBtn('font').onclick = () => popFont(popBtn('font'), s);
    if (popBtn('shape')) popBtn('shape').onclick = () => popShape(popBtn('shape'), s);
    if (popBtn('pin')) popBtn('pin').onclick = () => popPin(popBtn('pin'), s);

    // 印章：常用文案一键换
    const stampRow = toolbar.querySelector('[data-stamp-row]');
    if (stampRow && s.kind === 'stamp') {
      stampRow.innerHTML = '<span class="stk-lab">印章</span>' + STAMP_PRESETS.slice(0, 4).map((t) =>
        `<button class="txt${s.text === t ? ' on' : ''}" data-st="${esc(t)}">${esc(t)}</button>`).join('');
      stampRow.querySelectorAll('[data-st]').forEach((b) => b.onclick = () => {
        const it = cur();
        if (!it) return;
        pushUndo('换印章');
        it.text = b.dataset.st;
        saveScroll(); persist(); ctx.rerender();
      });
    }

    const flipBtn = toolbar.querySelector('[data-a="flip"]');
    if (flipBtn) {
      flipBtn.title = s.flip ? '翻回正面 F' : '翻到背面看备注 F';
      flipBtn.onclick = () => flipSticker(cur());
    }
    const stampBtn = toolbar.querySelector('[data-a="stamp"]');
    if (stampBtn) {
      stampBtn.classList.toggle('on', !!st.stampTool);
      stampBtn.title = st.stampTool ? '放下手里的章' : '拿一枚章，点在想盖的地方';
      stampBtn.onclick = () => enterStampMode('已完成');
    }

    const linkBtn = toolbar.querySelector('[data-a="link"]');
    if (linkBtn) linkBtn.onclick = () => {
      const it = cur();
      if (!it) return;
      setLinkMode(it.id === linkFrom ? null : it.id);
    };
    const lockBtn = toolbar.querySelector('[data-a="lock"]');
    if (lockBtn) {
      lockBtn.classList.toggle('on', !!s.locked);
      lockBtn.onclick = () => {
        const it = cur();
        if (!it) return;
        toggleLock(it);
        renderToolbar();
      };
    }

    toolbar.querySelector('[data-a="dup"]').onclick = () => {
      const it = cur();
      if (!it) return;
      duplicate(it);
    };
    ['front', 'up', 'down', 'back'].forEach((mode) => {
      const btn = toolbar.querySelector(`[data-a="${mode}"]`);
      if (!btn) return;
      btn.onclick = () => {
        const it = cur();
        if (!it) return;
        pushUndo('调层级');
        restack(it, mode);
        els.forEach((el, key) => {
          const item = byId(key);
          if (item) el.style.zIndex = item.z;
        });
        persist();
      };
    });
    toolbar.querySelector('[data-a="del"]').onclick = () => {
      const it = cur();
      if (!it) return;
      tearOff(it);
    };
  };

  const applyLook = (s) => {
    const el = els.get(s.id);
    if (!el) return;
    el.className = stickerClasses(s);
    if (s.edge === 'torn') el.style.setProperty('--torn', tornPolygon(s.w, s.h, s.id));
    else el.style.removeProperty('--torn');
  };

  /* ==================== 翻面：真的翻过去 ====================
     3D 翻转挂在 .stk-3d 上，靠 --ry 驱动 rotateY；
     翻的过程中给一点 rotateZ 和 scale（--rz / --fsc），收尾再弹回来，
     看起来就是一张纸被手指顶起来、翻过去、又落回桌面。
     ==================================================== */
  const syncBack = (el, s) => {
    const back = el.querySelector('.stk-back');
    if (back) back.setAttribute('aria-hidden', s.flip ? 'false' : 'true');
    const ghost = el.querySelector('.stk-ghost');
    if (ghost) ghost.textContent = ghostText(s);
    const note = el.querySelector('.stk-note');
    if (note && note.value !== (s.note || '')) note.value = s.note || '';
    const n = el.querySelector('[data-note-n]');
    if (n) n.textContent = String((s.note || '').length);
  };

  const flipSticker = (s, { silent = false, together = true, noUndo = false } = {}) => {
    const el = els.get(s.id);
    if (!el) return;
    if (!noUndo) pushUndo(s.flip ? '翻回正面' : '翻到背面');
    s.flip = !s.flip;
    bumpWear(s, 'flip');
    paintWear(el, s);
    el.classList.remove('flipping');
    void el.offsetWidth;          // 让动画能重播
    el.classList.toggle('flipped', !!s.flip);
    el.classList.add('flipping');
    const inner = el.querySelector('.stk-3d');
    const clear = () => {
      el.classList.remove('flipping');
      inner?.removeEventListener('animationend', clear);
      clearTimeout(fallback);
    };
    inner?.addEventListener('animationend', clear);
    const fallback = setTimeout(clear, 1200);   // 关掉动效时 animationend 不会来
    if (s.flip && st.editing === s.id) {
      st.editing = null;
      el.classList.remove('editing');
    }
    syncBack(el, s);
    if (!silent) SND.pageTurn();
    persist();
    // 钉在一起的另一张跟着翻（只算一次撤销）
    if (together) {
      const p = staplePartner(s);
      if (p && !isArchived(p)) flipSticker(p, { silent: true, together: false, noUndo: true });
    }
    if (st.sel === s.id) renderToolbar();
  };

  /* ==================== 盖章：先把章拿在手上，再盖下去 ====================
     点「盖章」之后鼠标变成一枚半透明的章，跟着指针走；
     点在哪张纸上（正面或背面都行）就盖在哪儿，盖完自动放下。
     ==================================================== */
  let branchFrom = null;   // 正在给哪条线分叉
  let stampGhost = null;
  let stampArmed = null;      // { text }

  /** 把屏幕坐标换算成贴纸内部坐标（贴纸可能是转过的） */
  const localPoint = (el, s, clientX, clientY) => {
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const a = (-(s.rot || 0) * Math.PI) / 180;
    const dx = clientX - cx;
    const dy = clientY - cy;
    const lx = (dx * Math.cos(a) - dy * Math.sin(a)) / st.zoom;
    const ly = (dx * Math.sin(a) + dy * Math.cos(a)) / st.zoom;
    return { x: lx + s.w / 2, y: ly + s.h / 2 };
  };

  const dropStamp = (s, text, pt, face = 'front', opts = {}) => {
    if (!s) return;
    pushUndo(face === 'back' ? '在背面盖章' : '盖章');
    const list = Array.isArray(s.stamps) ? s.stamps : (s.stamps = []);
    const one = {
      id: uid(),
      text,
      sub: '',
      face,
      ink: safeStampInk(opts.ink || st.stampInk),
      shape: safeStampShape(opts.shape || st.stampShape),
      worn: clamp(Number(opts.worn) || 0, 0, 1),
      x: Math.round(pt.x),
      y: Math.round(pt.y),
      rot: -8 + Math.random() * 10,
      sc: 1,
      holes: [],
      at: Date.now(),
    };
    list.push(one);
    // 不整块重绘：把印章直接放进去，让它"落"下来
    const el = els.get(s.id);
    const host = el && el.querySelector(face === 'back' ? '.stk-back' : '.stk-front');
    if (host) {
      const box = document.createElement('div');
      // 传整张贴纸：这样新章才知道折角在不在、该压在上面还是下面
      box.innerHTML = stampOverlayHtml({ ...s, stamps: [one] }, face);
      const node = box.firstElementChild;
      if (node) {
        node.classList.add('land');
        host.appendChild(node);
        setTimeout(() => node.classList.remove('land'), 560);
        syncCrease(el, s);

        // 章砸下去的那一下，纸面被压出一个小坑
        const dent = document.createElement('span');
        dent.className = 'stk-dent';
        const size = Math.round((node.offsetWidth || 92) * 1.24);
        dent.style.cssText = `left:${one.x}px;top:${one.y}px;--d:${size}px`;
        host.appendChild(dent);
        setTimeout(() => dent.remove(), 560);
        el?.classList.add('pressed');
        setTimeout(() => el?.classList.remove('pressed'), 380);
      }
    }
    SND.latch();
    saveScroll();
    persist();
    if (st.sel === s.id) renderToolbar();
  };

  const stampKey = (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); exitStampMode(); }
  };

  const moveStampGhost = (e) => {
    if (!stampGhost) return;
    stampGhost.style.left = `${e.clientX}px`;
    stampGhost.style.top = `${e.clientY}px`;
    const el = e.target.closest && e.target.closest('[data-stk]');
    stampGhost.classList.toggle('over', !!el);
  };

  let stampPress = null;

  const stampUp = () => {
    document.removeEventListener('pointerup', stampUp, true);
    if (!stampPress) return;
    const held = performance.now() - stampPress.at;
    const { el, s: target, face, pt } = stampPress;
    stampPress = null;
    stampGhost?.classList.remove('pressing');
    if (!stampArmed || !el.isConnected) return;
    // 按住越久，印泥越实（90ms 以内算轻轻一点）
    const worn = clamp((held - 90) / 780, 0, 1);
    dropStamp(target, stampArmed.text, pt, face, { ink: stampArmed.ink, shape: stampArmed.shape, worn });
    exitStampMode();
  };

  const stampDown = (e) => {
    if (!stampArmed) return;
    // 画布之外的点击（工具条、侧栏、抽屉…）照常走，只是顺手把手里的章放下
    if (!(e.target.closest && e.target.closest('.board-view'))) {
      exitStampMode();
      return;
    }
    if (e.button !== 0) { exitStampMode(); return; }
    const el = e.target.closest && e.target.closest('[data-stk]');
    e.preventDefault();
    e.stopPropagation();
    if (!el) {
      // 点在空白处：章轻轻抖一下，人还留在盖章模式里
      stampGhost?.classList.add('nudge');
      setTimeout(() => stampGhost?.classList.remove('nudge'), 420);
      SND.tap(0.014);
      return;
    }
    const s2 = byId(el.dataset.stk);
    if (!s2) { exitStampMode(); return; }
    stampPress = {
      el,
      s: s2,
      face: e.target.closest('.stk-back') ? 'back' : 'front',
      pt: localPoint(el, s2, e.clientX, e.clientY),
      at: performance.now(),
    };
    stampGhost?.classList.add('pressing');
    document.addEventListener('pointerup', stampUp, true);
  };

  function exitStampMode() {
    if (!stampArmed) return;
    stampPress = null;
    document.removeEventListener('pointerup', stampUp, true);
    stampArmed = null;
    st.stampTool = null;
    document.body.classList.remove('stamp-mode');
    if (stampGhost) { stampGhost.remove(); stampGhost = null; }
    document.removeEventListener('pointermove', moveStampGhost, true);
    document.removeEventListener('pointerdown', stampDown, true);
    document.removeEventListener('keydown', stampKey, true);
    const btn = root.querySelector('#stb [data-a="stamp"]');
    if (btn) btn.classList.remove('on');
  }

  const rememberWord = (word) => {
    const w = String(word || '').trim().slice(0, 6);
    if (!w) return;
    const list = Array.isArray(st.stampWords) ? st.stampWords : (st.stampWords = []);
    st.stampWords = [w, ...list.filter((x) => x !== w)].slice(0, 6);
  };

  const enterStampMode = (text = '已完成', opts = {}) => {
    const ink = safeStampInk(opts.ink || st.stampInk);
    const shape = safeStampShape(opts.shape || st.stampShape);
    if (stampArmed && stampArmed.text === text && stampArmed.ink === ink && stampArmed.shape === shape) {
      exitStampMode();
      return;
    }
    if (stampArmed) exitStampMode();
    if (st.eraser) paintEraser(false);
    st.stampInk = ink;
    st.stampShape = shape;
    stampArmed = { text, ink, shape };
    st.stampTool = text;
    rememberWord(text);
    document.body.classList.add('stamp-mode');
    stampGhost = document.createElement('div');
    stampGhost.className = 'stamp-ghost';
    stampGhost.innerHTML = `<span class="stk-stamp-ov ink-${ink} shape-${shape}"><b>${esc(text)}</b></span>`;
    stampGhost.style.left = `${window.innerWidth / 2}px`;
    stampGhost.style.top = `${window.innerHeight / 2}px`;
    document.body.appendChild(stampGhost);
    document.addEventListener('pointermove', moveStampGhost, true);
    document.addEventListener('pointerdown', stampDown, true);
    document.addEventListener('keydown', stampKey, true);
    toast('章拿在手里了：点在想盖的地方，按住越久越实 · Esc 放下', 'ok', 3000);
    SND.pickup && SND.pickup();
    const btn = root.querySelector('#stb [data-a="stamp"]');
    if (btn) btn.classList.add('on');
  };

  /** 自定义一个字（最多 6 个），写完直接拿在手里 */
  const askStampWord = () => {
    openSheet({
      title: '自定义印章',
      sub: '最多 6 个字',
      body: `<div class="sheet-pad">
        <input class="input" id="swText" maxlength="6" placeholder="比如：已复盘" autocomplete="off">
        <div class="po-h" style="margin-top:14px">印泥</div>
        <div class="sw-ink-row" id="swInk">${STAMP_INKS.map((k) =>
          `<button type="button" class="sw-ink${k.id === st.stampInk ? ' on' : ''}" data-ink="${k.id}" style="--c:${k.color}" title="${k.label}"></button>`).join('')}</div>
      </div>`,
      footer: `<button type="button" class="btn ghost sm" data-x="1">取消</button>
        <button type="button" class="btn sm" data-ok="1">拿在手里</button>`,
      onMount: (sheet) => {
        const input = sheet.querySelector('#swText');
        input.value = (st.stampWords && st.stampWords[0]) || '';
        input.focus();
        input.select();
        sheet.querySelectorAll('[data-ink]').forEach((b) => {
          b.onclick = () => {
            st.stampInk = b.dataset.ink;
            sheet.querySelectorAll('[data-ink]').forEach((x) => x.classList.toggle('on', x === b));
          };
        });
        const go = () => {
          const v = input.value.trim() || '已完成';
          closeSheet(true);
          enterStampMode(v);
        };
        sheet.querySelector('[data-ok]').onclick = go;
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
        sheet.querySelector('[data-x]').onclick = () => closeSheet();
      },
    });
  };

  st.stampKill = exitStampMode;

  /** 没有指针位置时的兜底（比如脚本调用）：盖在右下角 */
  const applyStamp = (s, text = '已完成') => {
    if (!s) return;
    dropStamp(s, text, { x: s.w * 0.66, y: s.h * 0.74 }, 'front', { ink: st.stampInk, shape: st.stampShape });
  };

  const clearStamps = (s) => {
    if (!s || !stampCount(s)) return;
    pushUndo('揭掉印章');
    s.stamps = [];
    ctx.rerender();
  };

  /* ==================== 橡皮擦 ====================
     按住左键在印章上来回擦：每走 7px 就啃掉一个随机半径的洞。
     洞的数量有上限（按印章面积算），所以永远擦不干净，会留下印泥的痕迹。
     ==================================================== */
  let eraserRing = null;
  const paintEraser = (on) => {
    st.eraser = on;
    document.body.classList.toggle('eraser-on', on);
    const b = root.querySelector('#bEraser');
    if (b) {
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    }
    if (eraserRing) eraserRing.classList.toggle('on', on && !!st.boardId);
    if (on) {
      closePop();
      toast('橡皮擦：按住左键在印章上来回擦（擦不干净，会留下痕迹）', 'ok', 3200);
      SND.pickup && SND.pickup();
    } else {
      SND.tap(0.02);
    }
  };

  const eraseTarget = (e, s) => {
    const ovEl = e.target.closest && e.target.closest('[data-ov]');
    if (ovEl) return { node: ovEl, store: (s.stamps || []).find((o) => o.id === ovEl.dataset.ov) };
    if (s.kind === 'stamp') {
      const node = e.target.closest('.stk-stamp') || null;
      if (node) return { node, store: s };
    }
    return null;
  };

  const startErase = (e, el, s) => {
    const hit = eraseTarget(e, s);
    if (!hit || !hit.store) {
      SND.tap(0.014);
      return;
    }
    const { node, store } = hit;
    if (!Array.isArray(store.holes)) store.holes = [];
    const base = node.getAttribute('style') || '';
    const box = node.getBoundingClientRect();
    // 上限按印章面积算：擦到大约一半就擦不动了，剩下的印泥痕迹会一直留着
    const cap = Math.max(10, Math.min(26, Math.round((box.width * box.height) / 320)));
    let live = false;
    let last = null;
    let pushed = false;
    let lastSound = 0;

    const dot = (clientX, clientY) => {
      const r = node.getBoundingClientRect();
      if (!r.width) return false;
      // 元素可能被旋转过，这里只做近似换算：擦出来的痕迹本来就是随机的
      const cx = ((clientX - r.left) / r.width) * node.offsetWidth;
      const cy = ((clientY - r.top) / r.height) * node.offsetHeight;
      if (cx < -10 || cy < -10 || cx > node.offsetWidth + 10 || cy > node.offsetHeight + 10) return false;
      if (store.holes.length >= cap) return false;
      store.holes.push([
        Math.round(cx + (Math.random() * 6 - 3)),
        Math.round(cy + (Math.random() * 6 - 3)),
        5.5 + Math.random() * 5.5,
      ]);
      node.setAttribute('style', base + holeMaskCss(store.holes));
      store.erased = store.holes.length >= Math.max(4, Math.round(cap * 0.5));
      if (store === s) node.classList.add('worn');
      return true;
    };

    const start = window.setTimeout(() => {
      live = true;
      if (!pushed) { pushed = true; pushUndo('擦印章'); }
      if (dot(e.clientX, e.clientY)) {
        SND.tick();
        lastSound = performance.now();
      }
    }, 170);

    const move = (ev) => {
      if (!live) {
        // 按住不动才算"擦"；一上来就拖是在挪贴纸，交给拖动逻辑
        return;
      }
      const d = last ? Math.hypot(ev.clientX - last[0], ev.clientY - last[1]) : 99;
      if (d < 7) return;
      last = [ev.clientX, ev.clientY];
      if (dot(ev.clientX, ev.clientY)) {
        const now = performance.now();
        if (now - lastSound > 110) { lastSound = now; SND.tick(); }
      }
      persist();
    };

    const up = () => {
      clearTimeout(start);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      if (eraserRing) eraserRing.classList.remove('on');
      if (live) {
        persist();
        if (store.erased) toast('印泥擦得差不多了，纸面上还剩一点痕迹', 'ok', 2600);
      }
    };

    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    e.preventDefault();
    e.stopPropagation();
  };

  const nextZ = () => st.stickers.reduce((m, s) => Math.max(m, s.z || 1), 0) + 1;

  // renumber z from the visual order, so "one layer up/down" always means something
  const restack = (item, mode) => {
    const order = [...st.stickers].sort((a, b) => (a.z || 1) - (b.z || 1));
    const i = order.indexOf(item);
    if (i < 0) return;
    order.splice(i, 1);
    let j = i;
    if (mode === 'front') j = order.length;
    else if (mode === 'back') j = 0;
    else if (mode === 'up') j = Math.min(order.length, i + 1);
    else if (mode === 'down') j = Math.max(0, i - 1);
    order.splice(j, 0, item);
    order.forEach((x, idx) => { x.z = idx + 1; });
  };

  /* ==================== 对齐 / 等距 ==================== */
  const alignTo = (mode, list) => {
    const items = list.filter((s) => !s.locked);
    if (items.length < 2) return toast('至少选两张才能对齐');
    const box = unionOf(items.map((s) => s.id));
    pushUndo(mode.startsWith('dist') ? '等距排列' : '对齐');
    if (mode === 'alignL') items.forEach((s) => { s.x = box.x; });
    else if (mode === 'alignC') items.forEach((s) => { s.x = box.x + box.w / 2 - s.w / 2; });
    else if (mode === 'alignT') items.forEach((s) => { s.y = box.y; });
    else if (mode === 'alignV') items.forEach((s) => { s.y = box.y + box.h / 2 - s.h / 2; });
    else {
      const horiz = mode === 'distH';
      const arr = items.slice().sort((a, b) => (horiz ? a.x - b.x : a.y - b.y));
      const first = arr[0];
      const last = arr[arr.length - 1];
      const span = horiz ? (last.x + last.w) - first.x : (last.y + last.h) - first.y;
      const total = arr.reduce((n, s) => n + (horiz ? s.w : s.h), 0);
      const gap = (span - total) / Math.max(1, arr.length - 1);
      let cur = horiz ? first.x : first.y;
      arr.forEach((s) => {
        if (horiz) { s.x = cur; cur += s.w + gap; } else { s.y = cur; cur += s.h + gap; }
      });
    }
    applyPositions(items);
    scheduleDraw();
    persist();
    SND.settle();
  };

  /* ==================== 成组操作 ==================== */
  const duplicateMany = (list) => {
    if (!list.length) return;
    pushUndo(list.length > 1 ? `复制 ${list.length} 张` : '复制一张');
    const ids = [];
    list.forEach((s, i) => {
      const copy = { ...JSON.parse(JSON.stringify(s)), id: uid(), x: s.x + 26 + i * 4, y: s.y + 26 + i * 4, z: nextZ() };
      delete copy.locked;
      st.stickers.push(copy);
      ids.push(copy.id);
    });
    st.sel = ids[0];
    st.multi = new Set(ids.slice(1));
    SND.stick(list[0].paper);
    saveScroll();
    persist();
    ctx.rerender();
  };

  const chainLinks = (list) => {
    if (list.length < 2) return;
    pushUndo('串起来');
    const arr = list.slice().sort((a, b) => (a.y - b.y) || (a.x - b.x));
    for (let i = 0; i < arr.length - 1; i++) {
      const a = arr[i].id;
      const b = arr[i + 1].id;
      const exists = st.links.some((l) => (l.from === a && l.to === b) || (l.from === b && l.to === a));
      if (!exists) st.links.push({ id: uid(), from: a, to: b });
    }
    drawLinks();
    persist();
    SND.linkTick();
    toast(`把这 ${arr.length} 张串成了一条线`);
  };

  /* ==================== 小地图 ==================== */
  let miniRaf = 0;
  const drawMinimap = () => {
    if (!map) return;
    // 空板子没什么可看的，小地图先收起来
    map.hidden = st.stickers.length === 0;
    const chips = map.querySelector('.mm-chips');
    const viewEl = map.querySelector('.mm-view');
    const inner = map.querySelector('.mm-inner');
    if (!chips || !viewEl || !inner) return;
    // 画布比内容大得多的时候，小地图按"内容 + 一圈余量"取景，否则贴纸会缩成一个点
    let dx = 0;
    let dy = 0;
    let W = Math.max(1, st.world.w);
    let H = Math.max(1, st.world.h);
    const box = st.stickers.length ? unionOf(st.stickers.map((s) => s.id)) : null;
    if (box) {
      const padX = Math.max(box.w * 0.22, 180);
      const padY = Math.max(box.h * 0.22, 180);
      const x1 = Math.max(0, box.x - padX);
      const y1 = Math.max(0, box.y - padY);
      W = Math.min(st.world.w - x1, box.w + padX * 2);
      H = Math.min(st.world.h - y1, box.h + padY * 2);
      dx = x1;
      dy = y1;
    }
    st.mini = { dx, dy, W, H };
    const boxW = map.clientWidth;
    const boxH = map.clientHeight;
    if (!boxW || !boxH) return;
    const k = Math.min(boxW / W, boxH / H);
    inner.style.width = `${Math.round(W * k)}px`;
    inner.style.height = `${Math.round(H * k)}px`;
    chips.innerHTML = st.stickers.map((s) => {
      const r = rectOf(s);
      const tint = PAPER_TINT[s.paper] || '#f6e6a4';
      const rx = (r.x - dx) / W;
      const ry = (r.y - dy) / H;
      if (rx > 1.1 || ry > 1.1 || rx + r.w / W < -0.1 || ry + r.h / H < -0.1) return '';
      return `<i style="left:${(rx * 100).toFixed(2)}%;top:${(ry * 100).toFixed(2)}%;`
        + `width:${Math.max(1.6, r.w / W * 100).toFixed(2)}%;height:${Math.max(1.6, r.h / H * 100).toFixed(2)}%;`
        + `background:${tint}"></i>`;
    }).join('');
    const vw = view.clientWidth / st.zoom;
    const vh = view.clientHeight / st.zoom;
    const vx = view.scrollLeft / st.zoom - dx;
    const vy = view.scrollTop / st.zoom - dy;
    viewEl.style.left = `${(vx / W * 100).toFixed(2)}%`;
    viewEl.style.top = `${(vy / H * 100).toFixed(2)}%`;
    viewEl.style.width = `${(vw / W * 100).toFixed(2)}%`;
    viewEl.style.height = `${(vh / H * 100).toFixed(2)}%`;
  };
  const scheduleMini = () => {
    if (miniRaf) return;
    miniRaf = requestAnimationFrame(() => { miniRaf = 0; drawMinimap(); });
  };

  if (map) {
    const innerOf = () => map.querySelector('.mm-inner');
    /** 把内容坐标写回滚动位置（小地图取景和跳转必须用同一套坐标，否则会越拖越偏） */
    const scrollToWorld = (wx, wy) => {
      view.scrollLeft = wx * st.zoom - view.clientWidth / 2;
      view.scrollTop = wy * st.zoom - view.clientHeight / 2;
      scheduleMini();
      scheduleToolbar();
    };
    const frac = (e) => {
      const r = innerOf().getBoundingClientRect();
      if (!r.width) return null;
      return {
        px: clamp((e.clientX - r.left) / r.width, 0, 1),
        py: clamp((e.clientY - r.top) / r.height, 0, 1),
        r,
      };
    };

    let drag = null;
    map.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const f = frac(e);
      if (!f) return;
      const viewRect = map.querySelector('.mm-view').getBoundingClientRect();
      const inView = e.clientX >= viewRect.left && e.clientX <= viewRect.right
        && e.clientY >= viewRect.top && e.clientY <= viewRect.bottom;
      const m = st.mini;
      if (!inView) {
        // 点空白处：视野中心先过去，然后再跟着拖
        scrollToWorld(m.dx + f.px * m.W, m.dy + f.py * m.H);
        SND.tap(0.02);
      }
      drag = {
        x: e.clientX,
        y: e.clientY,
        l: view.scrollLeft,
        t: view.scrollTop,
        // 小地图 1px 对应多少个滚动像素
        kx: (m.W / f.r.width) * st.zoom,
        ky: (m.H / f.r.height) * st.zoom,
      };
      map.classList.add('dragging');
      try { map.setPointerCapture(e.pointerId); } catch (e2) { /* 合成事件 */ }
    });

    map.addEventListener('pointermove', (e) => {
      if (!drag) return;
      e.preventDefault();
      view.scrollLeft = drag.l + (e.clientX - drag.x) * drag.kx;
      view.scrollTop = drag.t + (e.clientY - drag.y) * drag.ky;
      scheduleMini();
      scheduleToolbar();
    });

    const endDrag = () => {
      if (!drag) return;
      drag = null;
      map.classList.remove('dragging');
      saveScroll();
    };
    map.addEventListener('pointerup', endDrag);
    map.addEventListener('pointercancel', endDrag);
    map.addEventListener('lostpointercapture', endDrag);
  }

  /* ==================== 撕掉一张贴纸 ====================
     数据先落地，动画只是表象：即使动画被中断、用户中途切页，
     贴纸也已经安全地躺在回收站里，不会"看起来删了其实还在"。
     ==================================================== */
  const tearMany = (list, { quiet = false } = {}) => {
    const items = list.filter(Boolean);
    if (!items.length) return;
    pushUndo(items.length > 1 ? `撕掉 ${items.length} 张` : '撕掉');
    const bornOn = st.boardId;
    const gone = new Set(items.map((s) => s.id));

    items.forEach((s, i) => {
      const el = els.get(s.id);
      st.links = st.links.filter((l) => !linkTouches(l, s.id));
      st.stickers = st.stickers.filter((x) => x.id !== s.id);
      st.trash = [{ ...s, deletedAt: Date.now() }, ...st.trash].slice(0, TRASH_MAX);
      if (gone.has(st.sel)) { st.sel = null; st.editing = null; }
      st.multi.delete(s.id);
      if (el) {
        // 一组一起撕的时候错开一点，像一张张抽走
        setTimeout(() => {
          if (!el.isConnected) return;
          SND.tear(Math.min(1, (s.w * s.h) / 70000));
          runTear(el, s);
        }, i * 70);
      }
    });

    saveScroll();
    renderToolbar();
    persist();
    paintStaples();      // 撕掉一张，钉在它身上的那枚钉子也得走
    if (![...els.keys()].some((k) => !gone.has(k)) && items.length === st.stickers.length) {
      // 最后一张也被撕了
    }

    if (quiet) { ctx.rerender(); return; }

    actionToast(items.length > 1 ? `撕下 ${items.length} 张，丢进回收站了` : '撕下一张，丢进回收站了', {
      label: '撤销',
      ms: 5200,
      onClick: () => {
        if (st.boardId !== bornOn) return toast('这块板子已经关掉了，回收站里还能找回', 'err');
        doUndo();
      },
    });
  };

  const tearOff = (s) => tearMany([s]);

  const runTear = (el, s) => {
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const item = document.createElement('div');
    item.className = 'tear-item';
    item.style.cssText = `left:${s.x}px;top:${s.y}px;width:${s.w}px;height:${s.h}px;z-index:${(s.z || 1) + 800}`;

    const rot = document.createElement('div');
    rot.className = 'tear-rot';
    rot.style.transform = `rotate(${s.rot || 0}deg)`;
    item.appendChild(rot);

    const line = tearLine(s.w, s.h);
    const mkHalf = (clip, cls) => {
      const h = el.cloneNode(true);
      h.className = h.className.replace(/\b(sel|editing|dragging)\b/g, '').replace(/\s+/g, ' ') + ' tear-half ' + cls;
      h.removeAttribute('data-stk');
      h.style.cssText = `position:absolute;inset:0;width:${s.w}px;height:${s.h}px;margin:0;transform:none;clip-path:${clip};z-index:auto;box-shadow:none;outline:0`;
      // textarea 的值不在 HTML 里，cloneNode 搬不过来，得手动抄一遍
      const src = el.querySelectorAll('textarea');
      const dst = h.querySelectorAll('textarea');
      src.forEach((ta, i) => { if (dst[i]) dst[i].value = ta.value; });
      return h;
    };
    const halfUp = mkHalf(line.top, 'up');
    const halfDown = mkHalf(line.bottom, 'down');
    rot.appendChild(halfUp);
    rot.appendChild(halfDown);

    // 撕口飞出的小纸屑
    const tint = PAPER_TINT[safePaper(s.paper)] || '#f2ecdd';
    const scraps = [];
    const nScrap = reduce ? 0 : 7;
    for (let i = 0; i < nScrap; i++) {
      const sp = document.createElement('i');
      sp.className = 'tear-scrap';
      const w = 2 + Math.random() * 4;
      const hgt = 2 + Math.random() * 3;
      sp.style.cssText = `left:${10 + Math.random() * 78}%;top:${38 + Math.random() * 18}%;` +
        `width:${w}px;height:${hgt}px;background:${tint};` +
        `--dx:${((Math.random() - 0.5) * 110).toFixed(0)}px;--dy:${(-20 - Math.random() * 70).toFixed(0)}px;` +
        `--r:${((Math.random() - 0.5) * 420).toFixed(0)}deg;--d:${(0.55 + Math.random() * 0.5).toFixed(2)}s`;
      rot.appendChild(sp);
      scraps.push(sp);
    }

    stage.appendChild(item);
    // 原件必须撤掉：它已经不在 st.stickers 里了，留着会变成能拖的"幽灵"
    el.remove();
    els.delete(s.id);

    const c0 = { x: s.x + s.w / 2, y: s.y + s.h / 2 };
    // 回收站在屏幕上不动，所以每帧重新换算成画布坐标——飞的过程中滚动了也不会飞偏
    const targetOf = () => {
      if (!bin || !bin.isConnected) return null;
      const br = bin.getBoundingClientRect();
      const sr = stage.getBoundingClientRect();
      if (!br.width) return null;
      return {
        x: (br.left + br.width / 2 - sr.left) / st.zoom,
        y: (br.top + br.height * 0.5 - sr.top) / st.zoom,
      };
    };

    const T1 = reduce ? 50 : 430;
    const T2 = reduce ? 60 : 640;
    const easeOut = (t) => 1 - Math.pow(1 - t, 3);
    const easeFly = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

    const t0 = performance.now();
    let landed = false;
    let flung = false;

    const tick = () => {
      if (!halfUp.isConnected) return;      // 视图被重建了，直接收工
      const now = performance.now() - t0;
      let sep = 0;
      let rotU = 0;
      let rotD = 0;
      let dx = 0;
      let dy = 0;
      let k = 1;

      if (now < T1) {
        // —— 第一拍：沿撕口裂开，纸纤维还在绷着，所以有一点抖
        const p = easeOut(now / T1);
        sep = p * s.h * 0.15;
        rotU = -p * 3.4;
        rotD = p * 2.5;
        if (!reduce && now < 110) dx = (Math.random() - 0.5) * (1 - now / 110) * 3;
      } else {
        // —— 第二拍：两片合拢一点，顺着一条抛物线滑进桶里
        if (!flung) { flung = true; SND.fling(); }
        const p = easeFly(Math.min(1, (now - T1) / T2));
        const tg = targetOf();
        const tx = tg ? tg.x - c0.x : 0;
        const ty = tg ? tg.y - c0.y : 0;
        const mx = tx * 0.42;
        const my = ty * 0.72 - Math.min(240, Math.max(100, s.h * 1.6));
        dx = 2 * (1 - p) * p * mx + p * p * tx;
        dy = 2 * (1 - p) * p * my + p * p * ty;
        k = 1 - p * 0.84;
        sep = (1 - p * 0.6) * s.h * 0.15;
        rotU = -3.4 - p * 46;
        rotD = 2.5 + p * 34;
        if (!landed && p > 0.97) { landed = true; binEat(); }
      }

      halfUp.style.transform = `translate(${dx.toFixed(2)}px,${(dy - sep).toFixed(2)}px) rotate(${rotU.toFixed(2)}deg) scale(${k.toFixed(3)})`;
      halfDown.style.transform = `translate(${dx.toFixed(2)}px,${(dy + sep).toFixed(2)}px) rotate(${rotD.toFixed(2)}deg) scale(${k.toFixed(3)})`;

      if (now > T1 + T2 + 60) {
        item.classList.add('gone');
        setTimeout(() => item.remove(), 200);
        return;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };

  const binEat = () => {
    SND.drop();
    if (!bin) return;
    bin.classList.add('eat');
    setTimeout(() => bin.classList.remove('eat'), 460);
  };

  /* ---------- 回收站 ---------- */
  const restoreItem = (id, { rerender = false } = {}) => {
    const i = st.trash.findIndex((x) => x.id === id);
    if (i < 0) return false;
    pushUndo('从回收站取回');
    const [item] = st.trash.splice(i, 1);
    delete item.deletedAt;
    item.z = nextZ();
    st.stickers.push(item);
    st.sel = item.id;
    st.world = computeWorld(st.stickers);
    SND.pickup();
    persist();
    if (rerender) { saveScroll(); ctx.rerender(); }
    return true;
  };

  const trashLabel = (s) => {
    if (s.kind === 'photo') return s.text ? String(s.text).slice(0, 18) : '一张照片';
    if (s.kind === 'todo') return s.text ? String(s.text).slice(0, 18) : '一张清单';
    const t = String(s.text || '').trim();
    return t ? t.slice(0, 18).replace(/\n/g, ' ') : '空白便签';
  };

  const openTrash = () => {
    if (!st.trash.length) return toast('回收站是空的');
    openSheet({
      title: '回收站',
      sub: `这块板子里撕掉的 ${st.trash.length} 张，还在`,
      body: `<div class="trash-list">${st.trash.map((s) => `
        <div class="trash-row">
          <span class="tr-prev paper-${safePaper(s.paper)}"></span>
          <span class="tr-main"><b>${esc(trashLabel(s))}</b>
            <i>${esc(relTime(s.deletedAt) || '刚刚')}撕掉</i></span>
          <button class="btn ghost sm" data-restore="${s.id}">取回</button>
          <button class="btn quiet icon" data-kill="${s.id}" title="永久删除">${icon('x', 15)}</button>
        </div>`).join('')}</div>`,
      footer: `<button class="btn quiet sm" data-emptying>清空回收站</button>
        <span class="hint" style="margin-left:8px">最多保留 ${TRASH_MAX} 张</span>`,
      onMount(sheet) {
        sheet.querySelectorAll('[data-restore]').forEach((b) => b.onclick = () => {
          const id = b.dataset.restore;
          closeSheet(true);
          if (restoreItem(id, { rerender: true })) toast('已经放回板子上');
        });
        sheet.querySelectorAll('[data-kill]').forEach((b) => b.onclick = async () => {
          const ok = await confirmDialog({ title: '彻底删掉它？', body: '这一步没有撤销。', confirmText: '删除', danger: true });
          if (!ok) return;
          st.trash = st.trash.filter((x) => x.id !== b.dataset.kill);
          persist();
          closeSheet(true);
          openTrash();
        });
        const empty = sheet.querySelector('[data-emptying]');
        if (empty) empty.onclick = async () => {
          const ok = await confirmDialog({ title: '清空回收站？', body: `${st.trash.length} 张贴纸会被彻底删除。`, confirmText: '清空', danger: true });
          if (!ok) return;
          st.trash = [];
          persist();
          closeSheet(true);
          toast('回收站已清空');
        };
      },
    });
  };

  /* ==================== 应用内剪贴板 ==================== */
  const COPY_TTL = 1000 * 60 * 60;

  const stickerAsText = (s) => {
    if (s.kind === 'todo') {
      return [s.text || '待办', ...(s.items || []).map((it) => `${it.done ? '[x]' : '[ ]'} ${it.text}`)].join('\n');
    }
    return s.text || '';
  };

  const dataUrlToBlob = (dataUrl) => {
    const m = /^data:([^;]+);base64,(.*)$/.exec(dataUrl || '');
    if (!m) return null;
    try {
      const bin2 = atob(m[2]);
      const arr = new Uint8Array(bin2.length);
      for (let i = 0; i < bin2.length; i++) arr[i] = bin2.charCodeAt(i);
      return new Blob([arr], { type: m[1] });
    } catch (e) { return null; }
  };

  const copyImage = async (dataUrl) => {
    try {
      if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') return false;
      const blob = dataUrlToBlob(dataUrl);
      if (!blob) return false;
      await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })]);
      return true;
    } catch (e) {
      return false;   // 没有权限、或浏览器不认这个类型
    }
  };

  const copySticker = async (s, { silent = false } = {}) => {
    st.clip = { type: 'sticker', data: JSON.parse(JSON.stringify(s)), at: Date.now() };
    const text = stickerAsText(s);
    let sys = false;
    try {
      if (text && navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); sys = true; }
    } catch (e) { /* 应用内剪贴板是兜底 */ }
    if (s.kind === 'photo' && s.image) await copyImage(s.image);
    SND.tap(0.03);
    if (!silent) toast(sys ? '已复制：贴纸结构和文字都进剪贴板了' : '已复制到应用内剪贴板');
    return true;
  };

  const pasteSticker = (src, at) => {
    pushUndo('粘贴一张');
    const s = {
      ...JSON.parse(JSON.stringify(src)),
      id: uid(),
      x: Math.max(0, Math.round((at?.x ?? src.x) + 18)),
      y: Math.max(0, Math.round((at?.y ?? src.y) + 18)),
      z: nextZ(),
      rot: Math.round(((src.rot || 0) + (Math.random() * 3 - 1.5)) * 10) / 10,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      ...(at && at.inbox ? { inInbox: true } : {}),
    };
    delete s.locked;
    delete s.deletedAt;
    delete s.staple;      // 粘贴出来的是一张独立的纸，不跟着别人的钉子走
    st.stickers.push(s);
    autoFileSticker(s);
    st.sel = s.id;
    st.fresh = s.id;
    st.world = computeWorld(st.stickers);
    SND.stick(s.paper);
    saveScroll();
    persist();
    ctx.rerender();
    toast('已粘贴一张贴纸');
  };

  const pasteText = (txt, at) => {
    pushUndo('粘贴文字');
    const lines = String(txt).replace(/\r/g, '').split('\n');
    const boxy = lines.filter((l) => /^\s*([-*•]|☐|□|\[\s?\])\s+/.test(l));
    if (boxy.length >= 2) {
      const s = {
        id: uid(),
        x: Math.max(0, Math.round(at?.x ?? 80)),
        y: Math.max(0, Math.round(at?.y ?? 80)),
        w: 232, h: clamp(120 + boxy.length * 26, 160, 460),
        rot: Math.round((Math.random() * 3 - 1.5) * 10) / 10,
        z: nextZ(),
        paper: 'grid', pin: 'tape', font: 'sans',
        kind: 'todo',
        text: (lines.find((l) => l.trim() && !/^\s*([-*•]|☐|□|\[\s?\])/.test(l)) || '待办').trim().slice(0, 40),
        items: boxy.map((l) => ({
          id: uid(),
          text: l.replace(/^\s*([-*•]|☐|□|\[\s?\])\s*/, '').trim(),
          done: /^\s*(\[x\]|☑|☒)/i.test(l),
        })),
        createdAt: Date.now(), updatedAt: Date.now(),
        ...(at && at.inbox ? { inInbox: true } : {}),
      };
      st.stickers.push(s);
      autoFileSticker(s);
      st.sel = s.id;
      st.fresh = s.id;
      SND.stick(s.paper);
      saveScroll(); persist(); ctx.rerender();
      toast('剪贴板里是一份清单，已经变成可勾选的贴纸');
      return;
    }
    const maxLen = lines.reduce((m, l) => Math.max(m, l.length), 0);
    const s = {
      id: uid(),
      x: Math.max(0, Math.round(at?.x ?? 80)),
      y: Math.max(0, Math.round(at?.y ?? 80)),
      w: Math.round(clamp(150 + maxLen * 7.4, 200, 460)),
      h: Math.round(clamp(64 + lines.length * 23, 120, 620)),
      rot: Math.round((Math.random() * 3 - 1.5) * 10) / 10,
      z: nextZ(),
      paper: 'yellow', pin: 'pin', font: 'serif',
      text: String(txt).slice(0, 6000),
      createdAt: Date.now(), updatedAt: Date.now(),
      ...(at && at.inbox ? { inInbox: true } : {}),
    };
    st.stickers.push(s);
    autoFileSticker(s);
    st.sel = s.id;
    st.fresh = s.id;
    SND.stick(s.paper);
    saveScroll(); persist(); ctx.rerender();
    toast('已粘贴为一张便签');
  };

  const pasteImage = (dataUrl, at) => {
    pushUndo('粘贴图片');
    const s = {
      id: uid(),
      x: Math.max(0, Math.round(at?.x ?? 80)),
      y: Math.max(0, Math.round(at?.y ?? 80)),
      w: 220, h: 268,
      rot: Math.round((Math.random() * 3 - 1.5) * 10) / 10,
      z: nextZ(),
      paper: 'cream', pin: 'clip', font: 'serif',
      kind: 'photo', image: dataUrl, text: '',
      createdAt: Date.now(), updatedAt: Date.now(),
      ...(at && at.inbox ? { inInbox: true } : {}),
    };
    st.stickers.push(s);
    autoFileSticker(s);
    st.sel = s.id;
    st.fresh = s.id;
    SND.stick('cream');
    saveScroll(); persist(); ctx.rerender();
    checkBoardSize();
    toast('图片已贴上来');
  };

  /** 粘贴：贴纸 → 文本 → 图片，逐级退让。 */
  const pasteAt = async (at) => {
    // 正在某个输入框里写字？那就把文字插到光标处，而不是新建贴纸
    const ae = document.activeElement;
    if (ae && (ae.tagName === 'TEXTAREA' || ae.tagName === 'INPUT') && ae.closest('#bst')) {
      try {
        const txt = st.clip?.type === 'sticker' ? stickerAsText(st.clip.data) : await navigator.clipboard.readText();
        if (!txt) return;
        const start = ae.selectionStart ?? ae.value.length;
        const end = ae.selectionEnd ?? ae.value.length;
        ae.setRangeText(txt, start, end, 'end');
        ae.dispatchEvent(new Event('input', { bubbles: true }));
        SND.key('sticker', 'paste');
        return;
      } catch (e) { /* 落到下面走新建 */ }
    }

    // 收件箱开着：粘进来的东西先落进去，之后一张张拖出来归位
    const slot = inboxSlot();
    if (slot) at = { ...(at || {}), ...slot };

    const c = st.clip;
    if (c && c.type === 'sticker' && Date.now() - c.at < COPY_TTL) {
      pasteSticker(c.data, at);
      return;
    }

    try {
      const txt = await navigator.clipboard.readText();
      if (txt && txt.trim()) { pasteText(txt, at); return; }
    } catch (e) { /* 需要用户授权，继续试图片 */ }

    try {
      if (navigator.clipboard?.read) {
        const items = await navigator.clipboard.read();
        for (const it of items) {
          const kind = it.types.find((x) => /^image\//.test(x));
          if (!kind) continue;
          const blob = await it.getType(kind);
          const file = new File([blob], 'paste.png', { type: blob.type });
          pasteImage(await compressImage(file), at);
          return;
        }
      }
    } catch (e) { /* 同上 */ }

    toast('剪贴板里没有能粘贴的东西', 'err');
  };

  /* ==================== 右键菜单 ==================== */
  const duplicate = (s) => {
    pushUndo('复制一张');
    const copy = { ...JSON.parse(JSON.stringify(s)), id: uid(), x: s.x + 26, y: s.y + 26, z: nextZ() };
    delete copy.locked;
    // 钉住的是"这两张纸"，复制出来的一张不该也钉在别人身上
    delete copy.staple;
    st.stickers.push(copy);
    st.sel = copy.id;
    st.fresh = copy.id;
    SND.stick(copy.paper);
    saveScroll();
    persist();
    ctx.rerender();
  };

  const toggleLock = (s) => {
    pushUndo(s.locked ? '解锁' : '锁定');
    s.locked = !s.locked;
    const el = els.get(s.id);
    if (el) el.classList.toggle('locked', !!s.locked);
    if (s.locked && st.editing === s.id) {
      st.editing = null;
      el?.classList.remove('editing');
    }
    SND.latch();
    persist();
    if (st.sel === s.id) renderToolbar();
    toast(s.locked ? '锁住了，不会再被拖动' : '已解锁');
  };

  const restackOnly = (s, mode) => {
    pushUndo('调层级');
    restack(s, mode);
    els.forEach((el, key) => {
      const item = byId(key);
      if (item) el.style.zIndex = item.z;
    });
    persist();
  };

  const startEdit = (s) => {
    st.sel = s.id;
    st.editing = s.id;
    els.forEach((x, k) => {
      x.classList.toggle('sel', k === s.id);
      x.classList.toggle('editing', k === s.id);
    });
    const el = els.get(s.id);
    const ta = el?.querySelector('.stk-text, .it, .todo-title, .code-ta, .quote-text, .link-title, .mt-cell, [data-stamp-text], [data-num-text]');
    if (ta && ta.hasAttribute('contenteditable')) ta.setAttribute('contenteditable', 'true');
    armStickerText(el, s);
    ta?.focus();
    ta?.setSelectionRange?.(ta.value?.length ?? 0, ta.value?.length ?? 0);
    if (ta?.isContentEditable) {
      const r = document.createRange();
      r.selectNodeContents(ta);
      r.collapse(false);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
    }
    renderToolbar();
  };

  const selectionText = (s) => {
    const el = els.get(s.id);
    const ae = document.activeElement;
    if (ae && el && el.contains(ae) && typeof ae.selectionStart === 'number' && ae.selectionStart !== ae.selectionEnd) {
      return String(ae.value).slice(ae.selectionStart, ae.selectionEnd);
    }
    const sel = window.getSelection && window.getSelection();
    if (sel && !sel.isCollapsed && el && el.contains(sel.anchorNode)) return sel.toString();
    return '';
  };

  /* 冷门但真用得上的动作。桌面端直接挂在「更多」的悬停子菜单里——鼠标移上去就展开，
     不用先点一下；触屏没有悬停这回事，同一份清单就还弹成一张面板。
     两处都从 stickerExtras 取，永远不会出现「面板里有、菜单里没有」的分叉。 */
  const stickerExtras = (s) => {
    const sel = selectionText(s);
    const items = [
      { ic: 'history', t: '这张纸的改动…', d: '只回退这一张，不动整块板子', act: () => openStickerHistory(s) },
      { ic: 'spark', t: '连到另一张…', d: '拉一条线过去，建立引用关系', act: () => { setLinkMode(s.id); renderToolbar(); } },
      { ic: 'archive', t: '归档', d: '从板上挪开，随时能放回来', act: () => archiveIds([s.id], true) },
      { ic: 'mark', t: '标签…', d: '挂几个词，搜索能按标签筛', act: () => openTagEditor(s) },
      { ic: 'shelf', t: '收进收藏', d: '把这张纸上的字存成一条摘录', act: () => stickerToShelf(s, boardById(st.boardId)?.name || '') },
      {
        ic: 'lock',
        t: isTimeLocked(s) ? `时间锁（${lockLabel(s)}）` : '给这张上时间锁',
        d: '锁住期间改不了，到期或撕掉重写才解开',
        act: () => openLockSheet(s),
      },
      {
        ic: 'clock',
        t: s.review && s.review.on ? '取消复习提醒' : '标记为要复习',
        d: '按 1 / 2 / 4 / 7 / 15 / 30 天叫你回来看',
        act: () => toggleReview(s),
      },
      {
        ic: 'stamp',
        t: s.heavy ? '拿掉镇纸' : '压上镇纸（变重）',
        d: '阴影更实、拖动更稳，像压了一块石头',
        act: () => toggleHeavy(s),
      },
      {
        ic: 'fold',
        t: s.flap && s.flap.t ? '改折角里那句…' : '折一角藏句话…',
        d: '折过来写在那一小角上，压平就看不见',
        act: () => openFlapEditor(s),
      },
      {
        ic: 'mark',
        t: '右边挂一条旁批…',
        d: '跟着正文某一行走，长笔记的页边小字',
        act: () => openMarginEditor(s),
      },
      {
        ic: 'edit',
        t: s.sign ? '重新签个落款' : '签上我的落款',
        d: '手写一次，以后每张纸一按就签上',
        act: () => applySign(s),
      },
      ...(s.sign ? [{
        ic: 'x', t: '擦掉落款', d: '把签名从这张纸上去掉', act: () => clearSign(s),
      }] : []),
      ...(loadSignature() ? [{
        ic: 'pen', t: '重画我的落款…', d: '换一个签名，之后签的都换', act: () => openSignEditor(s),
      }] : []),
      {
        ic: 'staple',
        t: s.staple ? '拆开订书钉' : '把这张钉到另一张…',
        d: s.staple ? '两张纸分开，钉眼留在纸上' : '钉完一起动、一起翻；点钉子能拆开',
        act: () => (s.staple ? unstable(s) : setStapleMode(s.id)),
      },
    ];
    if ((s.kind || 'text') === 'text' && String(s.text || '').trim()) {
      items.push({ ic: 'scissors', t: '从中间撕成两半', d: '撕口起毛；靠在一起会自动拼回去', act: () => splitSticker(s) });
    }
    if (s.pair) {
      items.push({ ic: 'notes', t: '拼回原样', d: '把另一半接回来', act: () => mergeHalves(s, true) });
    }
    if (s.kind === 'ref') items.push({ ic: 'ref', t: '引用设置…', d: '原件 / 同步 / 断开', act: () => openRefMenu(s) });
    if (s.kind === 'photo' && s.image) {
      items.push({
        ic: 'image', t: '复制图片', d: '放进系统剪贴板',
        act: async () => {
          const ok = await copyImage(s.image);
          toast(ok ? '图片已进系统剪贴板' : '浏览器不允许写图片，可以右键另存', ok ? 'ok' : 'err');
        },
      });
    }
    if (sel) {
      items.push({
        ic: 'copy', t: `复制选中的 ${sel.length} 个字`, d: '只把这段文字放进剪贴板',
        act: async () => {
          try { await navigator.clipboard.writeText(sel); toast('已复制选中文字'); }
          catch (e) { toast('浏览器不允许写剪贴板', 'err'); }
        },
      });
    }
    return items;
  };

  /* 触屏（没有悬停）时，这些动作还是弹成一张面板 */
  const openStickerMore = (s) => {
    const items = stickerExtras(s);
    openSheet({
      title: '更多操作',
      sub: `「${logName(s)}」`,
      narrow: true,
      body: `<div class="ord-act">${items.map((it, i) => `<button type="button" class="tool-btn" data-mm="${i}">
          ${icon(it.ic, 15)}<b>${esc(it.t)}</b><span>${esc(it.d)}</span></button>`).join('')}</div>`,
      onMount(sheet) {
        sheet.querySelectorAll('[data-mm]').forEach((b) => b.onclick = () => {
          const it = items[Number(b.dataset.mm)];
          closeSheet(true);
          setTimeout(() => it && it.act(), 90);
        });
      },
    });
  };

  const openStickerMenu = (x, y, s) => {
    const items = [
      { head: '纸张' },
      {
        swatches: {
          value: safePaper(s.paper),
          options: PAPERS.map((p) => ({
            id: p.id,
            label: p.label,
            color: p.id === 'none'
              ? 'repeating-conic-gradient(#e4ddcd 0 25%, #fffdf6 0 50%) 0 0/7px 7px'
              : PAPER_TINT[p.id],
          })),
          onPick: (id) => {
            pushUndo('换纸');
            s.paper = id;
            applyLook(s);
            SND.stick(id);
            persist();
            if (st.sel === s.id) renderToolbar();
          },
        },
      },
      '-',
      /* 翻面是最常用的动作之一，必须第一页就看见、第一下就能点。
         以前藏在「更多」里，等于把每天要翻几十次的动作埋了两层。 */
      {
        label: s.flip ? '翻回正面' : '翻到背面',
        icon: 'flip',
        key: 'F',
        onClick: () => flipSticker(s),
      },
      { label: '编辑文字', icon: 'edit', key: '双击', onClick: () => startEdit(s) },
      {
        label: '盖章',
        icon: 'stamp',
        submenu: () => {
          const words = [...new Set([...STAMP_PRESETS.slice(0, 5), ...(st.stampWords || [])])].slice(0, 9);
          return [
            ...words.map((t) => ({ label: `拿一枚「${t}」`, icon: 'stamp', onClick: () => enterStampMode(t) })),
            { label: '自定义一个…', icon: 'edit', onClick: askStampWord },
            ...(stampCount(s) ? ['-', {
              label: `揭掉这 ${stampCount(s)} 枚印章`,
              icon: 'x',
              onClick: () => clearStamps(s),
            }] : []),
            '-',
            { head: '印泥' },
            {
              swatches: {
                stay: true,
                value: st.stampInk,
                options: STAMP_INKS.map((k) => ({ id: k.id, label: k.label, color: k.color })),
                onPick: (id) => {
                  st.stampInk = safeStampInk(id);
                  const k = STAMP_INKS.find((x) => x.id === st.stampInk);
                  toast(`印泥换成${k.label}`);
                  SND.tap(0.02);
                },
              },
            },
            { head: '形状' },
            {
              chips: {
                value: st.stampShape,
                options: STAMP_SHAPES,
                onPick: (id) => {
                  st.stampShape = safeStampShape(id);
                  SND.tick();
                },
              },
            },
            '-',
            {
              label: st.eraser ? '关掉橡皮擦' : '用橡皮擦掉印章',
              icon: 'eraser',
              key: 'E',
              onClick: () => paintEraser(!st.eraser),
            },
          ];
        },
      },
      {
        label: '批注',
        icon: 'pen',
        submenu: () => [
          { label: st.pen ? '放下笔' : '拿笔画', icon: 'pen', key: 'B', onClick: () => togglePen(!st.pen) },
          {
            label: `撤销最后一笔${doodleCount(s) ? `（${doodleCount(s)} 笔）` : ''}`,
            icon: 'undo',
            disabled: !doodleCount(s),
            onClick: () => {
              pushUndo('撤销一笔');
              s.doodles.pop();
              saveScroll();
              persist();
              ctx.rerender();
            },
          },
          {
            label: s.doodleHide ? '让批注露出来' : '把这张的批注藏起来',
            icon: s.doodleHide ? 'pen' : 'mute',
            disabled: !doodleCount(s),
            onClick: () => {
              pushUndo('显示 / 隐藏批注');
              s.doodleHide = !s.doodleHide;
              saveScroll();
              persist();
              ctx.rerender();
            },
          },
          {
            label: '清空这张的批注',
            icon: 'x',
            danger: true,
            disabled: !doodleCount(s),
            onClick: () => {
              pushUndo('清空批注');
              delete s.doodles;
              saveScroll();
              persist();
              ctx.rerender();
              toast('这张纸上的笔迹擦干净了');
            },
          },
        ],
      },
      {
        label: '提醒',
        icon: 'bell',
        submenu: () => {
          const d = dueInfo(s);
          return [
            ...(d ? [{ head: `现在是 ${s.due}（${d.label}）` }] : []),
            ...DUE_PRESETS().map((p) => ({ label: p.label, icon: 'bell', onClick: () => setDue([s.id], p.iso) })),
            { label: '挑一个日子…', icon: 'calendar', onClick: () => askDueDate(s) },
            ...(s.due ? ['-', { label: '取消提醒', icon: 'x', onClick: () => setDue([s.id], null) }] : []),
          ];
        },
      },
      '-',
      { label: '复制贴纸', icon: 'copy', key: '⌘C', onClick: () => copySticker(s) },
      {
        label: '引用到「此刻」', icon: 'quote',
        onClick: () => {
          const txt = String(s.text || (s.items || []).map((i) => (typeof i === 'string' ? i : i.text)).filter(Boolean).join('\n') || s.title || '').trim();
          if (!txt) return toast('这张纸没有字可以引用');
          const bname = boardById(st.boardId)?.name || '一张贴纸';
          addMoment({
            kind: 'sticker', ref: `${st.boardId}/${s.id}`, text: txt, display: bname,
            source: { kind: 'sticker', ref: `${st.boardId}/${s.id}`, title: bname },
          });
        },
      },
      {
        label: '剪切', icon: 'scissors', key: '⌘X',
        onClick: async () => { await copySticker(s, { silent: true }); tearOff(s); },
      },
      {
        label: '粘贴', icon: 'paste', key: '⌘V',
        onClick: () => pasteAt({ x: s.x + 26, y: s.y + 26 }),
      },
      '-',
      {
        label: '层级',
        icon: 'toFront',
        submenu: [
          { label: '置顶', icon: 'toFront', key: ']', onClick: () => restackOnly(s, 'front') },
          { label: '上移一层', icon: 'upOne', onClick: () => restackOnly(s, 'up') },
          { label: '下移一层', icon: 'downOne', onClick: () => restackOnly(s, 'down') },
          { label: '置底', icon: 'toBack', key: '[', onClick: () => restackOnly(s, 'back') },
        ],
      },
      {
        label: s.locked ? '解锁位置' : '锁定位置', icon: s.locked ? 'unlock' : 'lock', key: 'L',
        onClick: () => toggleLock(s),
      },
      { label: '复制一张', icon: 'notes', key: '⌘D', onClick: () => duplicate(s) },
      /* 桌面端：指针停在「更多」上就展开，不用点。触屏没有悬停，还是点开面板。 */
      ((typeof window !== 'undefined'
        && (window.matchMedia?.('(pointer: coarse)')?.matches || window.matchMedia?.('(hover: none)')?.matches)))
        ? { label: '更多…', icon: 'more', onClick: () => openStickerMore(s) }
        : {
          label: '更多',
          icon: 'more',
          submenu: () => stickerExtras(s).map((it) => ({
            label: it.t, icon: it.ic, desc: it.d, onClick: it.act,
          })),
        },
      '-',
      { label: '撕掉', icon: 'trash', key: 'Del', danger: true, onClick: () => tearOff(s) },
    ];
    contextMenu({ x, y, items });
  };

  const openCanvasMenu = (x, y, at) => {
    contextMenu({
      x, y,
      items: [
        { label: '在这里新建贴纸', icon: 'plus', onClick: () => openTemplates(ctx, view, surface, stage) },
        { label: '粘贴到这里', icon: 'paste', key: '⌘V', onClick: () => pasteAt(at) },
        '-',
        { label: '整理贴纸', icon: 'filter', onClick: () => openArrange(arrange) },
        { label: '批注笔', icon: 'pen', key: 'B', onClick: () => togglePen(!st.pen) },
        { label: st.inbox ? `收件箱（${inboxItems().length}）…` : '开一个收件箱', icon: 'inbox', onClick: () => (st.inbox ? openInboxMenu() : toggleInbox(true)) },
        { label: `阅读顺序${orderIds().length ? `（${orderIds().length}）` : ''}…`, icon: 'order', onClick: openOrderMenu },
        { label: `归档${archList().length ? `（${archList().length}）` : ''}`, icon: 'archive', onClick: openArchive },
        { label: '到期…', icon: 'bell', onClick: openDue },
        { label: '引用另一块板子的纸…', icon: 'ref', onClick: openRefPicker },
        '-',
        { label: '适合窗口', icon: 'today', key: '⌘0', onClick: () => fitView() },
        { label: '全选', icon: 'check', key: '⌘A', onClick: () => {
          st.multi = new Set(st.stickers.map((s) => s.id));
          st.sel = st.stickers[0] ? st.stickers[0].id : null;
          if (st.sel) st.multi.delete(st.sel);
          paintSel();
          renderToolbar();
        } },
        { label: '撤销', icon: 'undo', key: '⌘Z', onClick: doUndo },
        '-',
        ...(selectedIds().length > 1 ? [
          { label: `把选中的 ${selectedIds().length} 张圈成一组`, icon: 'grid', onClick: () => groupSelection(selectedIds()) },
          { label: '收成一摞', icon: 'toBack', onClick: () => stackSelection(selectedIds()) },
          { label: '合并成一张长卡', icon: 'notes', onClick: () => mergeSelected(selectedIds()) },
          { label: `把选中的 ${selectedIds().length} 张归档`, icon: 'archive', onClick: () => archiveIds(selectedIds(), true) },
          '-',
        ] : []),
        { label: '在这块板子里找…', icon: 'search', key: '⌘F', onClick: openSearch },
        { label: '视角', icon: 'map', submenu: () => (st.marks.length
          ? [...st.marks.map((m) => ({ label: m.name, icon: 'map', onClick: () => gotoMark(m) })), '-', { label: '存下当前视野…', icon: 'plus', onClick: () => openMarks(root.querySelector('#bMarks')) }]
          : [{ label: '存下当前视野…', icon: 'plus', onClick: () => openMarks(root.querySelector('#bMarks')) }]) },
        { label: '改动记录', icon: 'history', onClick: () => openHistory() },
        { label: '版本', icon: 'history', submenu: [
          { label: '存下当前这一版', icon: 'plus', onClick: () => saveSnapshot() },
          { label: `看看存过的版本${st.snaps.length ? `（${st.snaps.length}）` : ''}`, icon: 'history', onClick: () => openSnaps() },
        ] },
        { label: st.eraser ? '关掉橡皮擦' : '橡皮擦', icon: 'eraser', key: 'E', onClick: () => paintEraser(!st.eraser) },
        { label: '导出 PNG', icon: 'download', onClick: () => exportPng().catch(() => {}) },
        { label: '导出只读分享页', icon: 'download', onClick: () => exportSharePage().catch(() => {}) },
        { label: '生成加密分享链接…', icon: 'share', onClick: () => exportShareLink().catch(() => {}) },
        { label: '导出 Markdown', icon: 'download', onClick: exportMarkdown },
        { label: '导出论证提纲', icon: 'notes', onClick: exportOutline },
        '-',
        {
          label: st.trash.length ? `回收站（${st.trash.length}）` : '回收站', icon: 'bin',
          onClick: openTrash,
        },
      ],
    });
  };

  /* ==================== 板子的结构层 ====================
     阅读顺序 / 收件箱 / 归档 / 到期 / 引用 / 批注。
     它们都不是"新的贴纸种类"，而是挂在纸身上（或板子上）的字段，
     所以拖动、旋转、翻面、撤销、存档全都自动跟着走。
     ==================================================== */
  const SVGNS = 'http://www.w3.org/2000/svg';
  const liveStickers = () => st.stickers.filter((s) => !isArchived(s));
  const boxOf = (s) => ({ x: s.x, y: s.y, w: s.w, h: s.h });
  const overlapBox = (a, b) => !(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y);

  /* ---------- 到期提醒 ---------- */
  const dueSoon = () => liveStickers()
    .filter((s) => { const d = dueInfo(s); return d && d.diff <= 0; })
    .sort((a, b) => String(a.due).localeCompare(String(b.due)) || a.x - b.x);

  function paintDue() {
    const list = dueSoon();
    const n = root.querySelector('#bDueN');
    if (n) { n.hidden = !list.length; n.textContent = String(list.length); }
    const btn = root.querySelector('#bDue');
    if (btn) {
      btn.classList.toggle('has', !!list.length);
      btn.title = list.length ? `${list.length} 张到期` : '到期提醒';
    }
    const strip = root.querySelector('#bDueStrip');
    if (!strip) return;
    if (!list.length) { strip.hidden = true; strip.innerHTML = ''; return; }
    const late = list.filter((s) => dueInfo(s).late).length;
    strip.hidden = false;
    strip.innerHTML = `<span class="ds-ico">${icon('bell', 13)}</span>
      <b>${list.length} 张到期</b>
      <span class="ds-sub">${late ? `${late} 张逾期 · ` : ''}最近的是「${esc(logName(list[0]))}」</span>
      <button type="button" class="ds-go">看看</button>`;
    const go = strip.querySelector('.ds-go');
    if (go) go.onclick = openDue;
  }

  const DUE_PRESETS = () => [
    { label: '今天', iso: shiftDay(0) },
    { label: '明天', iso: shiftDay(1) },
    { label: '三天后', iso: shiftDay(3) },
    { label: '下周', iso: shiftDay(7) },
    { label: '这个月底', iso: dayISO(new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0)) },
  ];

  const setDue = (ids, iso) => {
    const list = ids.map(byId).filter(Boolean);
    if (!list.length) return;
    pushUndo(iso ? '设了到期' : '取消到期');
    list.forEach((s) => {
      if (iso) s.due = iso; else delete s.due;
      s.updatedAt = Date.now();
    });
    saveScroll();
    persist();
    ctx.rerender();
    toast(iso ? `到期设成 ${iso}` : '提醒去掉了');
  };

  const askDueDate = (s) => {
    openSheet({
      title: '挑一个日子',
      narrow: true,
      body: `<label class="field" style="margin:0"><span class="lab">到期那天</span>
        <input class="input" type="date" id="duePick" value="${esc(s.due || shiftDay(1))}" data-autofocus></label>
        <p class="hint" style="margin:8px 0 0">到期那天这张纸会泛红，顶上也会留一条提示。</p>`,
      footer: `<button type="button" class="btn ghost sm" data-dc>取消</button>
        <button type="button" class="btn sm" data-dok style="margin-left:auto">就这天</button>`,
      onMount(sheet) {
        const input = sheet.querySelector('#duePick');
        const done = (iso) => { closeSheet(true); if (iso) setDue([s.id], iso); };
        sheet.querySelector('[data-dok]').onclick = () => done(input.value || shiftDay(1));
        sheet.querySelector('[data-dc]').onclick = () => closeSheet(true);
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(input.value || shiftDay(1)); });
      },
    });
  };

  const askDueFor = (ids) => {
    const list = ids.map(byId).filter(Boolean);
    if (!list.length) return;
    openSheet({
      title: `给 ${list.length} 张设到期`,
      narrow: true,
      body: `<p class="hist-cap">选一个近的日子，或者自己挑一天。到期那天它们会一起泛红。</p>
        <div class="ord-act">
          ${DUE_PRESETS().map((p) => `<button type="button" class="tool-btn" data-dp="${p.iso}">
            ${icon('bell', 15)}<b>${p.label}</b><span>${p.iso}</span></button>`).join('')}
        </div>
        <label class="field" style="margin:10px 0 0"><span class="lab">自己挑一天</span>
          <input class="input" type="date" id="dueMany" value="${shiftDay(1)}"></label>`,
      footer: `<button type="button" class="btn ghost sm" data-dmc>取消</button>
        <button type="button" class="btn sm" data-dmok style="margin-left:auto">用这一天</button>`,
      onMount(sheet) {
        const input = sheet.querySelector('#dueMany');
        sheet.querySelectorAll('[data-dp]').forEach((b) => b.onclick = () => {
          closeSheet(true);
          setDue(ids, b.dataset.dp);
        });
        sheet.querySelector('[data-dmc]').onclick = () => closeSheet(true);
        sheet.querySelector('[data-dmok]').onclick = () => {
          const iso = input.value || shiftDay(1);
          closeSheet(true);
          setDue(ids, iso);
        };
      },
    });
  };

  const openDue = () => {
    const all = st.stickers.filter((s) => dueInfo(s)).sort((a, b) => String(a.due).localeCompare(String(b.due)));
    if (!all.length) { toast('还没有哪张纸设了到期'); return; }
    const today = all.filter((s) => !isArchived(s) && dueInfo(s).diff <= 0);
    openSheet({
      title: '到期',
      sub: today.length ? `${today.length} 张已经到日子了` : '慢慢来，都还没到',
      body: `<p class="hist-cap">到日子的那张会在板上泛红、顶上也会留一条提示。点一行就跳到那张纸。</p>
        <div class="due-list">
          ${all.map((s) => {
            const d = dueInfo(s);
            return `<button type="button" class="due-row${d.late ? ' late' : ''}${isArchived(s) ? ' gone' : ''}" data-due="${s.id}">
              <i class="due-dot"></i>
              <span class="due-main"><b>${esc(logName(s, '一张纸'))}</b><em>${esc(s.due)}</em></span>
              <span class="due-tag">${esc(d.label)}</span>
            </button>`;
          }).join('')}
        </div>`,
      onMount(sheet) {
        sheet.querySelectorAll('[data-due]').forEach((b) => b.onclick = () => {
          const s = byId(b.dataset.due);
          if (!s) return;
          closeSheet(true);
          if (isArchived(s)) {
            delete s.archivedAt;
            persist();
            ctx.rerender();
            return;
          }
          const box = rectOf(s);
          animateView(Math.max(st.zoom, .7),
            (box.x + box.w / 2) * st.zoom - view.clientWidth / 2,
            (box.y + box.h / 2) * st.zoom - view.clientHeight / 2, 320);
          select(s.id);
        });
      },
    });
  };

  /* ---------- 归档：手动收 + 按日子自动收 ---------- */
  const archList = () => st.stickers.filter(isArchived);

  const archiveIds = (ids, on = true) => {
    const list = ids.map(byId).filter((s) => s && on !== isArchived(s));
    if (!list.length) return;
    pushUndo(on ? '归档' : '放回来');
    list.forEach((s) => {
      if (on) { s.archivedAt = Date.now(); delete s.inInbox; }
      else delete s.archivedAt;
      s.updatedAt = Date.now();
    });
    if (on) { st.sel = null; st.multi = new Set(); }
    paintArchived();
    persist();
    paintStaples();
    renderToolbar();
    SND.settle();
    toast(on ? `收进归档 ${list.length} 张` : `放回来 ${list.length} 张`);
  };

  const openArchive = () => {
    const list = archList().sort((a, b) => (b.archivedAt || 0) - (a.archivedAt || 0));
    openSheet({
      title: '归档',
      sub: list.length ? `${list.length} 张收起来了` : '',
      body: list.length ? `<p class="hist-cap">归档不会删东西，只是从板上挪开。放回来还回原来的位置。</p>
        <div class="arc-list">
          ${list.map((s) => `<article class="arc-row">
            <span class="arc-swatch" style="background:${PAPER_TINT[safePaper(s.paper)] || '#f6e6a4'}"></span>
            <span class="arc-main"><b>${esc(logName(s, '一张纸'))}</b>
              <em>${new Date(s.archivedAt || Date.now()).getMonth() + 1}.${new Date(s.archivedAt || Date.now()).getDate()} 收起</em></span>
            <button type="button" class="btn ghost sm" data-arc-back="${s.id}">放回来</button>
          </article>`).join('')}
        </div>`
        : `<div class="empty" style="padding:34px 12px"><div class="q">归档区是空的。</div>
            <p class="hint">右键选「归档」，或者选中几张后用工具条收起来。</p></div>`,
      footer: list.length ? `<button type="button" class="btn ghost sm" data-arc-all>全部放回来</button>
        <span class="hint" style="margin-left:auto">归档的东西不参与搜索和整理</span>` : '',
      onMount(sheet) {
        sheet.querySelectorAll('[data-arc-back]').forEach((b) => b.onclick = () => {
          const s = byId(b.dataset.arcBack);
          if (!s) return;
          closeSheet(true);
          archiveIds([s.id], false);
          ctx.rerender();
        });
        const all = sheet.querySelector('[data-arc-all]');
        if (all) all.onclick = () => {
          closeSheet(true);
          archiveIds(list.map((s) => s.id), false);
          ctx.rerender();
        };
      },
    });
  };

  function paintArchived() {
    els.forEach((el, id) => {
      const s = byId(id);
      if (s) el.classList.toggle('archived', isArchived(s));
    });
  }

  /** 左下角那几枚托盘：收件箱 / 归档 / 顺序，只在有内容的时候出现 */
  function paintTrays() {
    const host = root.querySelector('#bTrays');
    if (!host) return;
    const arch = archList().length;
    const ib = inboxItems().length;
    const ord = orderIds().length;
    const bits = [];
    if (st.inbox) bits.push(`<button type="button" class="tray-chip" data-tray="inbox">${icon('inbox', 13)} 收件箱 <b>${ib}</b></button>`);
    if (arch) bits.push(`<button type="button" class="tray-chip" data-tray="arch">${icon('archive', 13)} 归档 <b>${arch}</b></button>`);
    if (ord > 1 && st.orderOn) bits.push(`<button type="button" class="tray-chip" data-tray="order">${icon('order', 13)} 顺序 <b>${ord}</b></button>`);
    host.innerHTML = bits.join('');
    paintTocBack();
    host.querySelectorAll('[data-tray]').forEach((b) => {
      b.onclick = (e) => {
        e.stopPropagation();
        const kind = b.dataset.tray;
        if (kind === 'inbox') openInboxMenu();
        else if (kind === 'arch') openArchive();
        else openOrderMenu();
      };
    });
  }

  /** 工具栏上的开关 / 数字：状态一眼就能看出来 */
  function paintRibbon() {
    const btn = (id) => root.querySelector(`#${id}`);
    const set = (id, on) => btn(id)?.classList.toggle('on', !!on);
    set('bPen', !!st.pen);
    set('bEraser', !!st.eraser);
    set('bGrid', !!st.grid);
    set('bOrder', st.orderOn && orderIds().length > 1);
    set('bInboxR', !!st.inbox);
    set('bDoodleEye', !st.doodleShow);
    set('bAutoArch', st.autoArchive > 0);

    const toc = btn('bToc');
    if (toc) {
      const n = tocCards().length;
      toc.classList.toggle('has', n > 0);
      toc.classList.toggle('on', !!st.tocBack);
      const badge = toc.querySelector('.rib-n');
      if (badge) { badge.hidden = n < 2; badge.textContent = String(n); }
      toc.title = n ? `飞到目录卡（${n} 张）` : '这块板子还没有目录卡，点一下建一张';
    }

    const marks = btn('bMarks');
    if (marks) marks.classList.toggle('has', st.marks.length > 0);

    const arch = btn('bArchive');
    if (arch) {
      const n = archList().length;
      arch.classList.toggle('has', n > 0);
      const badge = arch.querySelector('.rib-n');
      if (badge) { badge.hidden = !n; badge.textContent = String(n); }
    }
    const ib = btn('bInboxR');
    if (ib) {
      const badge = ib.querySelector('.rib-n');
      if (badge) {
        const n = inboxItems().length;
        badge.hidden = !st.inbox;
        badge.textContent = String(n);
      }
    }
    const due = btn('bDueN');
    if (due) {
      const n = dueSoon().length;
      due.hidden = !n;
      due.textContent = String(n);
    }
    const auto = btn('bAutoArch');
    if (auto) {
      const lab = auto.querySelector('b');
      if (lab) lab.textContent = st.autoArchive ? `${st.autoArchive}天` : '自动';
    }
    const eye = btn('bDoodleEye')?.querySelector('b');
    if (eye) eye.textContent = st.doodleShow ? '藏笔' : '显笔';
  }

  /* ---------- 阅读顺序 ---------- */
  const orderIds = () => st.order.filter((id) => {
    const s = byId(id);
    return s && !isArchived(s);
  });

  function paintOrder() {
    const svgO = root.querySelector('#bo');
    const badges = root.querySelector('#boBadges');
    if (!svgO || !badges) return;
    const ids = orderIds();
    if (!st.orderOn || ids.length < 2) { svgO.innerHTML = ''; badges.innerHTML = ''; return; }
    const pts = ids.map((id) => centre(byId(id)));
    const d = pts.map((p, i) => `${i ? 'L' : 'M'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
    svgO.innerHTML = `<path class="ord-line" d="${d}"></path>`
      + pts.map((p) => `<circle class="ord-dot" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="2.4"></circle>`).join('');
    badges.innerHTML = ids.map((id, i) => {
      const s = byId(id);
      const r = rectOf(s);
      return `<i class="ord-n" style="left:${(r.x + r.w).toFixed(1)}px;top:${r.y.toFixed(1)}px">${i + 1}</i>`;
    }).join('');
  }

  const byReading = (list) => list.slice().sort((a, b) =>
    (Math.round(a.y / 70) - Math.round(b.y / 70)) || (a.x - b.x));

  const setOrder = (list) => {
    pushUndo('排阅读顺序');
    st.order = list.map((s) => s.id);
    st.orderOn = true;
    st.order = st.order.filter((id) => byId(id));
    paintOrder();
    paintTrays();
    persist();
    SND.linkTick();
    toast(`已编号 ${st.order.length} 张，导出会按这个顺序`);
  };

  const openOrderMenu = () => {
    const ids = orderIds();
    const sel = selectedIds();
    const live = byReading(liveStickers());
    openSheet({
      title: '阅读顺序',
      sub: '给纸排个先后：线会按顺序连过去，导出 Markdown 也照这个顺序',
      narrow: true,
      body: `<div class="ord-preview">${live.slice(0, 8).map((s) => {
        const i = ids.indexOf(s.id);
        return `<span class="ord-chip${i >= 0 ? ' on' : ''}">${i >= 0 ? `<b>${i + 1}</b>` : '<b>·</b>'}${esc(logName(s, '纸'))}</span>`;
      }).join('')}${live.length > 8 ? `<span class="ord-more">还有 ${live.length - 8} 张</span>` : ''}</div>
      <div class="ord-act">
        <button type="button" class="tool-btn" data-o="all">${icon('order', 15)}<b>按位置编号</b><span>全部 ${live.length} 张，从左上往右下</span></button>
        ${sel.length > 1 ? `<button type="button" class="tool-btn" data-o="sel">${icon('mark', 15)}<b>只排选中的 ${sel.length} 张</b><span>其余的不动</span></button>` : ''}
        <button type="button" class="tool-btn" data-o="toggle">${icon(st.orderOn ? 'mute' : 'order', 15)}<b>${st.orderOn ? '隐藏顺序线' : '显示顺序线'}</b><span>编号还在，只是不画线</span></button>
        ${ids.length ? `<button type="button" class="tool-btn danger" data-o="clear">${icon('x', 15)}<b>清空顺序</b><span>线会一起消失</span></button>` : ''}
      </div>`,
      onMount(sheet) {
        sheet.querySelectorAll('[data-o]').forEach((b) => b.onclick = () => {
          const m = b.dataset.o;
          closeSheet(true);
          if (m === 'all') setOrder(byReading(liveStickers()));
          else if (m === 'sel') setOrder(byReading(sel.map(byId).filter(Boolean)));
          else if (m === 'toggle') { pushUndo('开关顺序线'); st.orderOn = !st.orderOn; paintOrder(); persist(); }
          else if (m === 'clear') { pushUndo('清空顺序'); st.order = []; paintOrder(); paintTrays(); persist(); }
        });
      },
    });
  };

  /* ---------- 收件箱 ---------- */
  const inboxItems = () => st.stickers.filter((s) => s.inInbox && !isArchived(s));

  function paintInbox() {
    const el = root.querySelector('#bInbox');
    if (!el) return;
    if (!st.inbox) { el.hidden = true; el.innerHTML = ''; return; }
    el.hidden = false;
    el.style.left = `${st.inbox.x}px`;
    el.style.top = `${st.inbox.y}px`;
    el.style.width = `${st.inbox.w}px`;
    el.style.height = `${st.inbox.h}px`;
    const n = inboxItems().length;
    el.innerHTML = `<span class="ib-head">${icon('inbox', 12)} 收件箱 <b>${n}</b></span>`;
  }

  const inboxSpot = () => inboxSlot();

  const toggleInbox = (on = !st.inbox) => {
    pushUndo(on ? '开收件箱' : '关掉收件箱');
    if (on) {
      const w = 300;
      const h = 400;
      // 只在"现在看得见的地方"找空位：四个角 + 中间。全都占了就落在左上角，
      // 允许和纸叠一点——总比把收件箱放到屏幕外面强。
      const vx = view.scrollLeft / st.zoom;
      const vy = view.scrollTop / st.zoom;
      const vw = view.clientWidth / st.zoom;
      const vh = view.clientHeight / st.zoom;
      const cands = [
        { x: vx + 28, y: vy + 64 },
        { x: vx + 28, y: vy + Math.max(24, vh - h - 30) },
        { x: vx + Math.max(24, vw - w - 28), y: vy + 64 },
        { x: vx + Math.max(24, vw - w - 28), y: vy + Math.max(24, vh - h - 30) },
        { x: vx + Math.max(24, (vw - w) / 2), y: vy + Math.max(24, (vh - h) / 2) },
      ].map((b) => ({ ...b, x: Math.max(8, Math.round(b.x)), y: Math.max(8, Math.round(b.y)), w, h }));
      st.inbox = cands.find((b) => !st.stickers.some((o) => !isArchived(o) && overlapBox(b, boxOf(o)))) || cands[0];
      SND.spread();
      toast('收件箱开好了：之后新贴的纸会先落进去');
    } else {
      st.inbox = null;
      st.stickers.forEach((s) => { delete s.inInbox; });
      toast('收件箱关掉了，里面的纸留在原处');
    }
    paintInbox();
    paintTrays();
    persist();
  };

  const spreadInbox = () => {
    const list = inboxItems();
    if (!list.length) { toast('收件箱是空的'); return; }
    pushUndo('把收件箱铺开');
    const baseX = st.inbox.x + st.inbox.w + 80;
    let x = baseX;
    let y = st.inbox.y;
    let rowH = 0;
    let z = nextZ();
    list.forEach((s, i) => {
      if (x + s.w > st.world.w - 80) { x = baseX; y += rowH + 44; rowH = 0; }
      s.x = x;
      s.y = y;
      s.rot = Math.round((i % 2 ? 1.4 : -1.2) * 10) / 10;
      s.z = z++;
      delete s.inInbox;
      x += s.w + 44;
      rowH = Math.max(rowH, s.h);
    });
    growWorld();
    list.forEach((s) => {
      const el = els.get(s.id);
      if (!el) return;
      el.classList.add('gliding');
      el.style.transform = `translate(${s.x}px,${s.y}px) rotate(${s.rot}deg)`;
      el.style.zIndex = s.z;
    });
    paintInbox();
    paintTrays();
    persist();
    SND.spread();
    toast(`铺开了 ${list.length} 张`);
    setTimeout(() => { if (view.isConnected) ctx.rerender(); }, 620);
  };

  const openInboxMenu = () => {
    const list = inboxItems();
    openSheet({
      title: '收件箱',
      sub: list.length ? `${list.length} 张还没归位` : '空的',
      narrow: true,
      body: `<p class="hist-cap">新贴的纸先落在这里，拖出去就算归位；不想一张张拖，就一次铺开。</p>
        ${list.length ? `<div class="ib-list">${list.map((s) => `<span class="ib-row">
            <i style="background:${PAPER_TINT[safePaper(s.paper)] || '#f6e6a4'}"></i>${esc(logName(s, '一张纸'))}</span>`).join('')}</div>` : ''}
        <div class="ord-act">
          <button type="button" class="tool-btn" data-ib="spread">${icon('toFront', 15)}<b>全部铺开</b><span>在收件箱右边排成格子</span></button>
          <button type="button" class="tool-btn" data-ib="pick">${icon('inbox', 15)}<b>把收件箱挪到视野里</b><span>现在可能滚出去了</span></button>
          <button type="button" class="tool-btn danger" data-ib="off">${icon('x', 15)}<b>关掉收件箱</b><span>里面的纸留在原处</span></button>
        </div>`,
      onMount(sheet) {
        sheet.querySelectorAll('[data-ib]').forEach((b) => b.onclick = () => {
          const m = b.dataset.ib;
          closeSheet(true);
          if (m === 'spread') spreadInbox();
          else if (m === 'off') toggleInbox(false);
          else if (m === 'pick' && st.inbox) {
            animateView(st.zoom, (st.inbox.x + st.inbox.w / 2) * st.zoom - view.clientWidth / 2,
              (st.inbox.y + st.inbox.h / 2) * st.zoom - view.clientHeight / 2, 320);
          }
        });
      },
    });
  };

  /* ---------- 批注笔 ---------- */
  const penInk = () => (st.pen && st.pen.ink) || 'red';
  const penW = () => (st.pen && st.pen.w) || 2.2;

  const paintPenBtn = () => {
    const b = root.querySelector('#bPen');
    if (!b) return;
    b.classList.toggle('on', !!st.pen);
    b.setAttribute('aria-pressed', String(!!st.pen));
    b.title = st.pen ? '放下笔（Esc）' : '批注笔：直接在纸上画 B';
    bw.classList.toggle('pen-on', !!st.pen);
  };

  const togglePen = (on = !st.pen) => {
    st.pen = on ? { ink: penInk(), w: penW() } : null;
    paintPenBtn();
    closePop();
    if (on) {
      SND.pickup();
      toast('笔在手上：直接在纸上画，画完按 Esc 放下');
    }
  };

  const penPalette = (anchor) => {
    const p = openPop(anchor, `
      <div class="po-h">批注笔</div>
      <div class="po-ink-row">${DOODLE_INKS.map((k) => `<button type="button" class="po-ink${k.id === penInk() ? ' on' : ''}" data-pi="${k.id}"
        style="--c:${k.c}" title="${k.label}"></button>`).join('')}</div>
      <div class="po-h">粗细</div>
      <div class="po-seg-row">${[['细', 1.4], ['中', 2.4], ['粗', 4.2], ['马克', 8]].map(([t, v]) =>
        `<button type="button" class="po-seg${Math.abs(penW() - v) < .2 ? ' on' : ''}" data-pw="${v}">${t}</button>`).join('')}</div>
      <div class="po-act-row">
        <button type="button" class="po-act" data-pa="undo">${icon('undo', 12)} 撤销一笔</button>
        <button type="button" class="po-act" data-pa="hide">${icon(st.doodleShow ? 'mute' : 'pen', 12)} ${st.doodleShow ? '藏起批注' : '显示批注'}</button>
      </div>
      <p class="po-tip">画在某张纸上，笔迹就归那张纸：跟着它一起挪、一起转、一起翻面。</p>`, 'pen-pop');
    p.querySelectorAll('[data-pi]').forEach((b) => b.onclick = () => {
      if (!st.pen) st.pen = { ink: 'red', w: 2.2 };
      st.pen.ink = safePenInk(b.dataset.pi);
      p.querySelectorAll('[data-pi]').forEach((x) => x.classList.toggle('on', x === b));
      SND.tap(0.015);
    });
    p.querySelectorAll('[data-pw]').forEach((b) => b.onclick = () => {
      if (!st.pen) st.pen = { ink: 'red', w: 2.2 };
      st.pen.w = Number(b.dataset.pw);
      p.querySelectorAll('[data-pw]').forEach((x) => x.classList.toggle('on', x === b));
      SND.tap(0.015);
    });
    p.querySelector('[data-pa="undo"]').onclick = () => {
      const target = byId(st.sel) || null;
      const pool = target && doodleCount(target) ? [target] : liveStickers().filter((s) => doodleCount(s));
      if (!pool.length) { toast('还没有可撤销的笔迹'); return; }
      const last = pool[pool.length - 1];
      pushUndo('撤销一笔');
      last.doodles.pop();
      saveScroll();
      ctx.rerender();
      toast('擦掉了一笔');
    };
    p.querySelector('[data-pa="hide"]').onclick = () => {
      st.doodleShow = !st.doodleShow;
      bw.classList.toggle('doodle-off', !st.doodleShow);
      SND.tap(0.02);
      toast(st.doodleShow ? '批注都露出来了' : '批注暂时藏起来了');
    };
  };

  const startPenStroke = (e, el, s) => {
    if (!st.pen) return;
    closePop();
    // 翻到背面时，屏幕上的左右和纸面里的左右是反的——镜像一下再存，
    // 笔迹才会落在你真正画的那个位置（背面也有自己的一层）。
    const face = s.flip ? 'back' : 'front';
    const raw = localPoint(el, s, e.clientX, e.clientY);
    const pt = face === 'back' ? { x: s.w - raw.x, y: raw.y } : raw;
    const faceEl = el.querySelector(face === 'back' ? '.stk-back' : '.stk-front');
    let host = faceEl.querySelector('.stk-doodle');
    if (!host) {
      host = document.createElementNS(SVGNS, 'svg');
      host.setAttribute('class', 'stk-doodle');
      host.setAttribute('viewBox', `0 0 ${Math.max(1, s.w)} ${Math.max(1, s.h)}`);
      host.setAttribute('preserveAspectRatio', 'none');
      faceEl.appendChild(host);
    }
    // 一段一条路径：粗细跟着速度走（快 = 细，慢 = 粗）
    const g = document.createElementNS(SVGNS, 'g');
    host.appendChild(g);
    const baseW = penW();
    const pts = [[pt.x, pt.y, 1]];
    let segPts = [pts[0]];
    let segEl = null;
    let pressure = 1;
    let last = pt;
    let lastAt = performance.now();
    let moved = false;
    let tickAt = 0;

    const flushSeg = () => {
      if (segPts.length < 2) return;
      const avg = segPts.reduce((n, q) => n + (q[2] || 1), 0) / segPts.length;
      const path = document.createElementNS(SVGNS, 'path');
      path.setAttribute('fill', 'none');
      path.setAttribute('stroke', inkColor(penInk()));
      path.setAttribute('stroke-width', (baseW * avg).toFixed(2));
      path.setAttribute('stroke-linecap', 'round');
      path.setAttribute('stroke-linejoin', 'round');
      path.setAttribute('d', doodlePath(segPts));
      g.appendChild(path);
      segEl = path;
      // 下一段从上一个点接着画：圆头接圆头，看不出接缝
      segPts = [segPts[segPts.length - 1]];
    };

    const move = (ev) => {
      const rp = localPoint(el, s, ev.clientX, ev.clientY);
      const p = face === 'back' ? { x: s.w - rp.x, y: rp.y } : rp;
      const dist = Math.hypot(p.x - last.x, p.y - last.y);
      if (dist < 1.5) return;
      const now = performance.now();
      const dt = Math.max(8, now - lastAt);
      const speed = dist / dt;          // px / ms
      const want = clamp(1.35 - speed * 0.5, 0.55, 1.45);
      pressure = pressure * 0.68 + want * 0.32;
      lastAt = now;
      const q = [p.x, p.y, Math.round(pressure * 100) / 100];
      pts.push(q);
      segPts.push(q);
      last = p;
      moved = true;
      if (segPts.length >= 5) flushSeg();
      else if (segEl) segEl.setAttribute('d', doodlePath(segPts));
      else {
        // 第一段还没成形：先画一条应急的短线，别让笔迹"消失"
        const tmp = document.createElementNS(SVGNS, 'path');
        tmp.setAttribute('fill', 'none');
        tmp.setAttribute('stroke', inkColor(penInk()));
        tmp.setAttribute('stroke-width', (baseW * pressure).toFixed(2));
        tmp.setAttribute('stroke-linecap', 'round');
        tmp.setAttribute('d', doodlePath(segPts));
        g.appendChild(tmp);
        segEl = tmp;
      }
      if (now - tickAt > 140) { tickAt = now; SND.penStroke(); }
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      flushSeg();
      if (!moved) { g.remove(); return; }
      pushUndo('批注');
      if (!Array.isArray(s.doodles)) s.doodles = [];
      s.doodles.push({ id: uid(), ink: penInk(), w: penW(), face, pts });
      s.updatedAt = Date.now();
      if (!host.childElementCount && host.parentNode) host.remove();
      persist();
      SND.penStroke();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  /* ---------- 贴纸自己的历史（从改动记录里还原） ---------- */
  const stickerVersions = (id) => {
    const out = [];
    st.log.forEach((e) => {
      const b = e.before && e.before.stickers.find((x) => x.id === id);
      if (!b) return;
      if (out.length && restOf(out[out.length - 1].s) === restOf(b)) { out[out.length - 1].at = e.at; return; }
      out.push({ at: e.at, s: b, label: e.label });
    });
    const cur = byId(id);
    if (cur) out.push({ at: Date.now(), s: cur, label: '现在' });
    return out;
  };

  const openStickerHistory = (s) => {
    const vs = stickerVersions(s.id).reverse();
    if (vs.length < 2) {
      toast('这张纸还没有改过');
      return;
    }
    const snippet = (v) => String(v.text || v.sub || (v.items || []).map((i) => i.text).join(' / ') || '').replace(/\s+/g, ' ').slice(0, 42);
    openSheet({
      title: '这张纸的改动',
      sub: `「${logName(s)}」 · ${vs.length - 1} 次`,
      body: `<p class="hist-cap">只回退这一张：位置、别的纸都不动。</p>
        <div class="shist">
          ${vs.map((v, i) => `<article class="sh-row${i === 0 ? ' now' : ''}">
            <span class="sh-dot"></span>
            <div class="sh-main">
              <div class="sh-top"><b>${i === 0 ? '现在' : esc(v.label)}</b><em>${stampClock(v.at)}</em></div>
              <div class="sh-text">${esc(snippet(v.s)) || '<i>（空的）</i>'}</div>
            </div>
            ${i === 0 ? '<span class="sh-tag">当前</span>'
              : `<button type="button" class="btn ghost sm" data-sh="${i}">回到这版</button>`}
          </article>`).join('')}
        </div>`,
      onMount(sheet) {
        sheet.querySelectorAll('[data-sh]').forEach((b) => b.onclick = () => {
          const v = vs[Number(b.dataset.sh)];
          const cur = byId(s.id);
          if (!v || !cur) return;
          pushUndo('这张纸回退');
          ['text', 'sub', 'title', 'note', 'items', 'rows', 'stamps', 'doodles', 'days'].forEach((k) => {
            if (v.s[k] === undefined) delete cur[k];
            else cur[k] = JSON.parse(JSON.stringify(v.s[k]));
          });
          cur.updatedAt = Date.now();
          closeSheet(true);
          saveScroll();
          persist();
          ctx.rerender();
          toast('这一张回到那一版了');
        });
      },
    });
  };

  /* ---------- 跨板引用 ---------- */
  const makeRefSticker = (meta, src) => {
    pushUndo('引用一张纸');
    const vr = view.getBoundingClientRect();
    const at = {
      x: Math.max(0, Math.round((view.scrollLeft + vr.width / 2) / st.zoom - 140)),
      y: Math.max(0, Math.round((view.scrollTop + vr.height / 2) / st.zoom - 90)),
    };
    const obj = {
      id: uid(),
      kind: 'ref',
      x: at.x, y: at.y,
      w: clamp(Number(src.w) || 220, 180, 330),
      h: clamp(Number(src.h) || 160, 110, 260),
      rot: -1.2,
      z: nextZ(),
      paper: safePaper(src.paper),
      pin: 'none',
      font: safeFont(src.font),
      edge: 'round',
      shadow: 'normal',
      text: String(src.text || src.sub || (src.items || []).map((i) => i.text).join('\n') || ''),
      ref: { boardId: meta.id, stickerId: src.id },
      refBoard: meta.name,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    st.stickers.push(obj);
    st.sel = obj.id;
    st.multi = new Set();
    st.fresh = obj.id;
    closeSheet(true);
    SND.stick(obj.paper);
    saveScroll();
    ctx.rerender();
    toast(`引用上了：改这张，原来的那张也会跟着改`);
  };

  const openRefPicker = () => {
    const others = boardList().filter((b) => b.id !== st.boardId);
    openSheet({
      title: '引用另一块板子上的一张纸',
      sub: '同一份内容，不用抄第二遍',
      body: `<div class="ref-pick" data-ref-body>
        ${others.length ? others.map((b) => `<button type="button" class="ref-board" data-rb="${b.id}">
            <span class="rb-pv">${realPreview(b)}</span>
            <b>${esc(b.name)}</b><em>${b.count || 0} 张</em></button>`).join('')
        : `<div class="empty" style="padding:30px 10px"><div class="q">只有这一块板子，没得引用。</div>
             <p class="hint">再建一块，或者先在别的板子上贴点东西。</p></div>`}
      </div>`,
      onMount(sheet) {
        const body = sheet.querySelector('[data-ref-body]');
        sheet.querySelectorAll('[data-rb]').forEach((b) => b.onclick = async () => {
          const meta = boardById(b.dataset.rb);
          if (!meta) return;
          body.innerHTML = `<div class="ref-loading">正在翻开「${esc(meta.name)}」…</div>`;
          const entry = await loadBoard(meta.id).catch(() => null);
          const list = entry ? entry.stickers.filter((s) => !isArchived(s) && s.kind !== 'stamp') : [];
          if (!list.length) {
            body.innerHTML = `<div class="empty" style="padding:26px 10px"><div class="q">这块板子上还没有能引用的纸。</div></div>`;
            return;
          }
          body.innerHTML = `<button type="button" class="ref-back" data-ref-back>← 换一块板子</button>
            <div class="ref-list">${list.slice(0, 60).map((s) => `<button type="button" class="ref-row" data-rs="${s.id}">
              <i style="background:${PAPER_TINT[safePaper(s.paper)] || '#f6e6a4'}"></i>
              <span><b>${esc(logName(s, '一张纸'))}</b><em>${esc(String(s.text || s.sub || '').replace(/\s+/g, ' ').slice(0, 40))}</em></span>
            </button>`).join('')}</div>`;
          body.querySelector('[data-ref-back]').onclick = () => openRefPicker();
          body.querySelectorAll('[data-rs]').forEach((row) => row.onclick = () => {
            const src = list.find((s) => s.id === row.dataset.rs);
            if (src) makeRefSticker(meta, src);
          });
        });
      },
    });
  };

  /** 改引用 = 改原件：先写穿到源板子，再把同一块板上指向它的引用一起更新 */
  const refTimers = new Map();
  const writeRefThrough = async (s) => {
    if (!s || s.kind !== 'ref' || !s.ref || st.refBusy) return;
    const src = await loadBoard(s.ref.boardId).catch(() => null);
    if (!src) return;
    const target = src.stickers.find((x) => x.id === s.ref.stickerId);
    if (!target) {
      s.refGone = true;
      persist();
      return;
    }
    if (target.text === s.text) return;
    st.refBusy = true;
    target.text = s.text;
    target.updatedAt = Date.now();
    try {
      await saveBoard(s.ref.boardId, {
        stickers: src.stickers, links: src.links, trash: src.trash,
        bg: src.bg, grid: src.grid, log: src.log,
        groups: src.groups, marks: src.marks, snaps: src.snaps, stampWords: src.stampWords,
        order: src.order, orderOn: src.orderOn, inbox: src.inbox, autoArchive: src.autoArchive,
      });
      s.updatedAt = Date.now();
      st.stickers.forEach((o) => {
        if (o.ref && o.ref.boardId === s.ref.boardId && o.ref.stickerId === s.ref.stickerId) {
          o.text = s.text;
          const ta = els.get(o.id)?.querySelector('.stk-text');
          if (!ta) return;
          if ('value' in ta) { if (ta.value !== s.text) ta.value = s.text; }
          else if (richToText(ta) !== s.text) fillRich(ta, s.text);
        }
      });
      toast('原件也改好了');
    } catch (e) {
      toast('原件那边没写成：' + e.message, 'err');
    } finally {
      st.refBusy = false;
    }
  };

  const openRefMenu = (s) => {
    const meta = s.ref ? boardById(s.ref.boardId) : null;
    openSheet({
      title: '这张是引用',
      sub: s.refGone ? '原件已经被删掉了' : `来自「${meta ? meta.name : s.refBoard || '另一块板子'}」`,
      narrow: true,
      body: `<p class="hist-cap">引用不是复制：你在这里改字，原来那张也会跟着改。位置、纸色、印章还是各管各的。</p>
        <div class="ord-act">
          <button type="button" class="tool-btn" data-rf="open">${icon('open', 15)}<b>跳到原件</b><span>打开那块板子，并选中它</span></button>
          <button type="button" class="tool-btn" data-rf="sync">${icon('sync', 15)}<b>从原件再拉一次</b><span>别处改过、这边还没更新时用</span></button>
          <button type="button" class="tool-btn" data-rf="detach">${icon('scissors', 15)}<b>断开引用，变成独立一张</b><span>以后各改各的</span></button>
        </div>`,
      onMount(sheet) {
        sheet.querySelector('[data-rf="open"]').onclick = () => {
          if (!s.ref || !boardById(s.ref.boardId)) { toast('原件那块板子已经不在了', 'err'); return; }
          closeSheet(true);
          st.pendingSelect = s.ref.stickerId;
          ctx.go('#/board/' + s.ref.boardId);
        };
        sheet.querySelector('[data-rf="sync"]').onclick = async () => {
          const src = await loadBoard(s.ref.boardId).catch(() => null);
          const t = src && src.stickers.find((x) => x.id === s.ref.stickerId);
          closeSheet(true);
          if (!t) { s.refGone = true; persist(); ctx.rerender(); toast('原件已经不在了', 'err'); return; }
          pushUndo('刷新引用');
          s.text = String(t.text || '');
          s.refGone = false;
          s.updatedAt = Date.now();
          saveScroll();
          persist();
          ctx.rerender();
          toast('已经从原件拉过最新的一版');
        };
        sheet.querySelector('[data-rf="detach"]').onclick = () => {
          pushUndo('断开引用');
          delete s.ref;
          delete s.refBoard;
          delete s.refGone;
          closeSheet(true);
          saveScroll();
          persist();
          ctx.rerender();
          toast('现在它是一张独立的纸了');
        };
      },
    });
  };

  /* ---------- 只读分享页 ---------- */
  const exportSharePage = async () => {
    const board = boardById(st.boardId);
    if (!board) return;
    const html = sharePageHtml(board.name, st.stickers.filter((s) => !isArchived(s)), st.links);
    if (!html) { toast('这块板子还是空的'); return; }
    window.__lastShare = html;   // 给自动化留个把手，也方便调试
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${String(board.name).replace(/[\\/:*?"<>|]/g, '-')}.html`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    SND.saveDone();
    toast('只读分享页已经导出，双击就能用浏览器打开');
  };

  /* ---------- drag / rotate / resize ---------- */
  const nearBin = (ev) => {
    if (!bin || !bin.isConnected) return false;
    const r = bin.getBoundingClientRect();
    const pad = 6;
    return ev.clientX >= r.left - pad && ev.clientX <= r.right + pad &&
           ev.clientY >= r.top - pad && ev.clientY <= r.bottom + pad;
  };

  const startDrag = (e, el, s) => {
    const z = st.zoom;
    let sx = e.clientX;
    let sy = e.clientY;
    const ids = selectedIds();
    const group = (ids.length > 1 && ids.includes(s.id) ? ids : [s.id])
      .map((id) => byId(id)).filter((x) => x && !x.locked);
    if (!group.length) return;
    // 钉在一起的另一张：物理上连着，拖这张它就跟过来（不是选中它）
    if (group.length === 1) {
      const p = staplePartner(group[0]);
      if (p && !p.locked && !p.archivedAt && p.id !== group[0].id) group.push(p);
    }
    const start = group.map((x) => ({ x: x.x, y: x.y }));
    const box0 = unionOf(group.map((x) => x.id));
    const moving = new Set(group.map((x) => x.id));
    const others = st.stickers.filter((o) => !moving.has(o.id));
    let moved = false;
    let snapHot = false;
    let lastX = e.clientX;
    let tilt = 0;
    let lastEv = { clientX: e.clientX, clientY: e.clientY };
    let edgeRaf = 0;

    pushUndo(group.length > 1 ? `移动 ${group.length} 张` : '移动');
    toolbar.classList.add('off');

    const setTilt = (v) => {
      tilt = v;
      group.forEach((x) => {
        const g = els.get(x.id);
        if (g) g.style.transform = `translate(${x.x}px,${x.y}px) rotate(${(x.rot || 0) + v}deg)`;
      });
    };

    const move = (ev) => {
      lastEv = { clientX: ev.clientX, clientY: ev.clientY };
      const rawX = (ev.clientX - sx) / z;
      const rawY = (ev.clientY - sy) / z;
      if (!moved) {
        if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 2) return;
        moved = true;
        SND.lift();                       // 揭起来的那一下
        group.forEach((x) => els.get(x.id)?.classList.add('dragging', 'bending'));
        if (st.ambient && st.ambient !== 'off') SND.ambientSwell(1.4);
      }
      // 纸面上那道光跟着手的横向走：像纸被带起来、透了一下光
      el.style.setProperty('--sx', `${clamp((ev.clientX - sx) * 1.5, -70, 70).toFixed(0)}px`);
      // 整组一起夹在画布范围内，别把队形挤散
      let mx = clamp(rawX, -box0.x, st.world.w - (box0.x + box0.w));
      let my = clamp(rawY, -box0.y, st.world.h - (box0.y + box0.h));

      if (st.grid) {
        const gr = st.grid;
        mx = Math.round((box0.x + mx) / gr) * gr - box0.x;
        my = Math.round((box0.y + my) / gr) * gr - box0.y;
        showGuides([]);
      } else if (others.length && !ev.altKey) {
        const snap = computeSnap(box0, mx, my, others);
        mx += snap.dx;
        my += snap.dy;
        showGuides(snap.lines);
        if (snap.hit && !snapHot) { snapHot = true; SND.tick(); }
        else if (!snap.hit) snapHot = false;
      } else {
        showGuides([]);
        snapHot = false;
      }

      group.forEach((x, i) => { x.x = start[i].x + mx; x.y = start[i].y + my; });

      // 拖得越快，纸片"甩"得越明显，最多 2.6°
      const vx = ev.clientX - lastX;
      lastX = ev.clientX;
      const want = clamp(vx * 0.16, -2.6, 2.6);
      setTilt(tilt + (want - tilt) * 0.4);
      group.forEach((x) => {
        const g = els.get(x.id);
        if (g) g.style.transform = `translate(${x.x}px,${x.y}px) rotate(${(x.rot || 0) + tilt}deg)`;
      });

      if (bin) {
        const over = nearBin(ev);
        if (bin.classList.contains('over') !== over) {
          bin.classList.toggle('over', over);
          if (over) SND.hoverBin();
        }
      }
      scheduleDraw();
    };

    const settle = () => {
      // 松手之后那点倾斜慢慢回正，不是"啪"一下
      const from = tilt;
      if (!Math.abs(from)) return;
      const t0 = performance.now();
      const tick = () => {
        const p = Math.min(1, (performance.now() - t0) / 170);
        tilt = from * (1 - p);
        group.forEach((x) => {
          const g = els.get(x.id);
          if (g) g.style.transform = `translate(${x.x}px,${x.y}px) rotate(${(x.rot || 0) + tilt}deg)`;
        });
        if (p < 1) requestAnimationFrame(tick);
        else tilt = 0;
      };
      requestAnimationFrame(tick);
    };

    /* 指针停在视口边上，画布自己跟着走——滚了多少就把起点退多少，
       贴纸才会一直黏在指针下面（不然会越拖越偏）。 */
    const edgeStep = () => {
      edgeRaf = 0;
      if (!el.isConnected) return;
      const vr = view.getBoundingClientRect();
      const EDGE = 62;
      const MAX = 16;
      let sdx = 0;
      let sdy = 0;
      if (lastEv.clientX < vr.left + EDGE) sdx = -Math.min(MAX, (vr.left + EDGE - lastEv.clientX) * 0.32);
      else if (lastEv.clientX > vr.right - EDGE) sdx = Math.min(MAX, (lastEv.clientX - (vr.right - EDGE)) * 0.32);
      if (lastEv.clientY < vr.top + EDGE) sdy = -Math.min(MAX, (vr.top + EDGE - lastEv.clientY) * 0.32);
      else if (lastEv.clientY > vr.bottom - EDGE) sdy = Math.min(MAX, (lastEv.clientY - (vr.bottom - EDGE)) * 0.32);
      if (moved && (sdx || sdy)) {
        const bl = view.scrollLeft;
        const bt = view.scrollTop;
        view.scrollLeft = bl + sdx;
        view.scrollTop = bt + sdy;
        const dx = view.scrollLeft - bl;
        const dy = view.scrollTop - bt;
        if (dx || dy) {
          sx -= dx;
          sy -= dy;
          move(lastEv);
          scheduleMini();
        }
      }
      edgeRaf = requestAnimationFrame(edgeStep);
    };

    let ended = false;
    const up = (ev) => {
      if (ended) return;
      ended = true;
      cancelAnimationFrame(edgeRaf);
      window.removeEventListener('pointerup', up, true);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      group.forEach((x) => els.get(x.id)?.classList.remove('dragging', 'bending'));
      el.style.removeProperty('--sx');
      if (st.ambient && st.ambient !== 'off') SND.ambientSwell(1);
      group.forEach((x) => leaveGroups(x));
      el.style.cursor = '';
      showGuides([]);
      toolbar.classList.remove('off');
      if (bin) bin.classList.remove('over');

      if (!moved) { st.undo.pop(); paintUndo(); return; }

      // 拖到回收站上松手 = 撕掉（一组就一起撕）
      if (ev && nearBin(ev)) {
        group.forEach((x, i) => { x.x = start[i].x; x.y = start[i].y; });
        group.forEach((x) => {
          const g = els.get(x.id);
          if (g) g.style.transform = `translate(${x.x}px,${x.y}px) rotate(${x.rot || 0}deg)`;
        });
        tearMany(group);
        return;
      }

      // 两半贴到一起 = 拼回去（差 18px 以内算贴上）
      if (s.pair && mergeHalves(s)) return;

      // 拖过就算"摸过"一次：纸的旧，是这么攒出来的
      group.forEach((x) => {
        bumpWear(x, 'drag');
        const g = els.get(x.id);
        if (g) paintWear(g, x);
      });

      SND.settle();       // 落回板子上
      settle();
      // 拖进 / 拖出收件箱：位置自己会说话，不用再点一次"归位"
      if (st.inbox) {
        group.forEach((x) => {
          const cx = x.x + x.w / 2;
          const cy = x.y + x.h / 2;
          const inside = cx >= st.inbox.x && cx <= st.inbox.x + st.inbox.w
            && cy >= st.inbox.y && cy <= st.inbox.y + st.inbox.h;
          if (inside) x.inInbox = true;
          else delete x.inInbox;
        });
        paintInbox();
        paintTrays();
      }
      persist();
      growWorld();
      scheduleMini();
      placeToolbar();
    };

    try { el.setPointerCapture(e.pointerId); } catch (e2) { /* 合成事件没有真实指针 */ }
    group.forEach((x) => els.get(x.id)?.classList.add('dragging'));
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    window.addEventListener('pointerup', up, true);
    el.style.cursor = 'grabbing';
    edgeRaf = requestAnimationFrame(edgeStep);
  };

  const startRotate = (e, el, s) => {
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const before = s.rot || 0;
    let turned = false;
    toolbar.classList.add('off');
    const move = (ev) => {
      let a = Math.atan2(ev.clientY - cy, ev.clientX - cx) * 180 / Math.PI + 90;
      if (ev.shiftKey) a = Math.round(a / 15) * 15;      // ⇧ 15° 一档
      s.rot = Math.round(a * 10) / 10;
      if (!turned && Math.abs(s.rot - before) > 0.4) turned = true;
      el.style.transform = `translate(${s.x}px,${s.y}px) rotate(${s.rot}deg)`;
      scheduleDraw();
    };
    let ended = false;
    const up = () => {
      if (ended) return;
      ended = true;
      window.removeEventListener('pointerup', up, true);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      toolbar.classList.remove('off');
      if (!turned) return;
      pushUndo('旋转');
      persist();
      placeToolbar();
    };
    try { el.setPointerCapture(e.pointerId); } catch (e2) { /* 合成事件没有真实指针 */ }
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };

  const startResize = (e, el, s) => {
    e.stopPropagation();
    const z = st.zoom;
    const sx = e.clientX;
    const sy = e.clientY;
    const w0 = s.w;
    const h0 = s.h;
    const rad = -(s.rot || 0) * Math.PI / 180;
    let sized = false;
    toolbar.classList.add('off');
    const move = (ev) => {
      const dx = (ev.clientX - sx) / z;
      const dy = (ev.clientY - sy) / z;
      const lx = dx * Math.cos(rad) - dy * Math.sin(rad);
      const ly = dx * Math.sin(rad) + dy * Math.cos(rad);
      s.w = Math.round(clamp(w0 + lx, 90, 1400));
      s.h = Math.round(clamp(h0 + ly, 70, 1400));
      if (!sized && (Math.abs(s.w - w0) > 1 || Math.abs(s.h - h0) > 1)) sized = true;
      el.style.width = s.w + 'px';
      el.style.height = s.h + 'px';
      if (s.edge === 'torn') el.style.setProperty('--torn', tornPolygon(s.w, s.h, s.id));
      scheduleDraw();
    };
    let ended = false;
    const up = () => {
      if (ended) return;
      ended = true;
      window.removeEventListener('pointerup', up, true);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      toolbar.classList.remove('off');
      if (!sized) return;
      pushUndo('改大小');
      persist();
      growWorld();
      scheduleMini();
      placeToolbar();
    };
    try { el.setPointerCapture(e.pointerId); } catch (e2) { /* 合成事件没有真实指针 */ }
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };

  const growWorld = () => {
    const next = computeWorld(st.stickers);
    if (next.w === st.world.w && next.h === st.world.h) return;
    st.world = next;
    surface.style.width = Math.round(next.w * st.zoom) + 'px';
    surface.style.height = Math.round(next.h * st.zoom) + 'px';
    stage.style.width = next.w + 'px';
    stage.style.height = next.h + 'px';
  };

  /* ---------- sticker events ---------- */
  els.forEach((el, id) => {
    const s = byId(id);
    if (!s) return;

    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      if (st.timeView) { exitTimeline(); return; }
      if (st.eraser) { startErase(e, el, s); return; }
      // 折角：点那一角就展开 / 折回去，别把纸拖走
      if (e.target.closest('[data-flap], [data-flap-note]')) {
        e.preventDefault();
        e.stopPropagation();
        toggleFlap(s, el);
        return;
      }
      // 边注：点小注摊开，点纸条收回
      if (e.target.closest('[data-marg-tab], [data-marg-card]')) {
        e.preventDefault();
        e.stopPropagation();
        toggleMargin(e.target);
        return;
      }
      // 纸上的按钮/输入框（勾选、色块、二维码地址）自己处理，不要顺手把纸拖走
      if (e.target.closest('button, input, select')) {
        if (st.sel !== id) select(id);
        return;
      }
      // 直接点到目录卡身上：人已经在目录了，那条"回到目录"就没用了
      if (s.kind === 'toc' && st.tocBack) { st.tocBack = null; paintTocBack(); }
      if (st.pen) {
        e.preventDefault();
        e.stopPropagation();
        select(id, { keep: false });
        startPenStroke(e, el, s);
        return;
      }
      if (branchFrom) {
        e.preventDefault();
        e.stopPropagation();
        const link = st.links.find((x) => x.id === branchFrom);
        if (link && id !== link.from) {
          const list = targetsOf(link).slice();
          if (!list.includes(id) && list.length < 4) {
            pushUndo('给连线分一支');
            list.push(id);
            link.tos = list;
            link.to = list[0];
            st.newLink = link.id;
            drawLinks();
            persist();
            SND.linkTick();
          }
        }
        clearBranch();
        return;
      }
      if (stapleFrom) {
        e.preventDefault();
        e.stopPropagation();
        if (stapleFrom !== id) stapleTo(byId(stapleFrom), s);
        setStapleMode(null);
        return;
      }
      if (linkFrom) {
        e.preventDefault();
        e.stopPropagation();
        if (linkFrom !== id) {
          const exists = st.links.some((l) => (l.from === linkFrom && l.to === id) || (l.from === id && l.to === linkFrom));
          if (!exists) {
            const link = { id, from: linkFrom, to: id };
            st.links.push(link);
            st.newLink = link.id;
            SND.linkTick();
          }
          drawLinks();
          persist();
        }
        setLinkMode(null);
        return;
      }
      const handle = e.target.closest('[data-h]');
      if (handle) {
        select(id);
        if (handle.dataset.h === 'rotate') startRotate(e, el, s);
        else startResize(e, el, s);
        e.preventDefault();
        return;
      }
      // editing this sticker's text? let the caret work
      if (st.editing === id && e.target.classList.contains('stk-text')) return;
      // 点的是正文里的引用 chip：不要顺手把整张纸拖走
      if (e.target.closest('.mention')) return;

      const inSel = st.sel === id || st.multi.has(id);
      if (e.shiftKey || e.metaKey || e.ctrlKey) select(id, { toggle: true });
      else select(id, { keep: inSel });
      if (!st.multi.size) scheduleEcho(s);
      if (s.locked) { SND.tap(0.02); return; }   // 锁住了就只能选，不能拖
      // 手机上：长按 0.46 秒 = 右键（不要再移动，移动就是在拖纸）
      if (e.pointerType === 'touch') armStickerMenu(e, s);
      startDrag(e, el, s);
    });

    // 右键：先把贴纸选中，再呼出自己的菜单（不是浏览器那个）
    el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (Date.now() - lastTouchMenu < 900) return;   // 长按已经开过了
      select(id, { keep: st.sel === id || st.multi.has(id) });
      if (linkFrom) { setLinkMode(null); return; }
      openStickerMenu(e.clientX, e.clientY, s);
    });

    el.addEventListener('dblclick', (e) => {
      e.preventDefault();
      if (isTimeLocked(s)) {
        toast(`这张锁到 ${lockLabel(s).replace('锁到 ', '').replace('还剩 ', '')}；真改了主意就撕掉重写`, 'err', 3600);
        SND.tap(0.03);
        return;
      }
      st.sel = id;
      st.editing = id;
      els.forEach((x, key) => {
        x.classList.toggle('sel', key === id);
        x.classList.toggle('editing', key === id);
      });
      // pointer-events are now enabled, so hit-test the exact row that was clicked
      const SEL = s.flip
        ? '.stk-note'
        : '.it, .todo-title, .stk-text, .code-ta, .quote-text, .link-title, .mt-cell, [data-stamp-text], [data-num-text], .stk-note';
      const under = document.elementFromPoint(e.clientX, e.clientY);
      let ta = under && el.contains(under) ? under.closest(SEL) : null;
      if (!ta) ta = el.querySelector(SEL);
      if (ta && ta.hasAttribute('contenteditable')) ta.setAttribute('contenteditable', 'true');
      armStickerText(el, s);
      ta?.focus();
      if (ta && typeof ta.selectionStart === 'number') {
        ta.setSelectionRange(ta.value?.length ?? 0, ta.value?.length ?? 0);
      } else if (ta?.isContentEditable) {
        const r = document.createRange();
        r.selectNodeContents(ta);
        r.collapse(false);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(r);
      }
      renderToolbar();
    });

    if (s.kind === 'photo') {
      const frame = el.querySelector('.stk-photo');
      const cap = el.querySelector('.stk-cap');
      if (!s.image) {
        frame.addEventListener('pointerdown', (e) => { e.stopPropagation(); });
        frame.addEventListener('click', async (e) => {
          e.stopPropagation();
          const data = await pickImage();
          if (!data) return;
          s.image = data;
          saveScroll();
          ctx.rerender();
          checkBoardSize();
        });
      }
      cap.addEventListener('input', () => { s.text = cap.value; persist(); });
    } else if (s.kind === 'todo') bindTodo(el, s, persist);
    else if (s.kind === 'habit') bindHabit(el, s, persist);
    else if (s.kind === 'stamp' || s.kind === 'number') bindRich(el, s, persist);
    else if (s.kind === 'code') bindCode(el, s, persist);
    else if (s.kind === 'link') bindLink(el, s, persist);
    else if (s.kind === 'quote') bindQuote(el, s, persist);
    else if (s.kind === 'table') bindTable(el, s, persist);
    else if (s.kind === 'qr') bindQr(el, s);
    else if (s.kind === 'progress') bindProgress(el, s);
    else if (s.kind === 'swatch') bindSwatch(el, s);
    else if (s.kind === 'toc') bindToc(el, s);
    else if (s.kind === 'day') bindDay(el, s);
    else if (s.kind === 'gantt') bindGantt(el, s);
    else {
      const ta = el.querySelector('.stk-text');
      // 不编辑的时候 chip 也要能点开小窗：这条绑定不能等到进编辑才挂
      bindMentionClicks(ta, ctx, { id: s.id, title: s.text || '一张贴纸' });
      ta.addEventListener('input', () => {
        s.text = richToText(ta);
        persist();
        // 引用：停下来 0.9 秒再把字写回原件，别每敲一个字就存一次别的板子
        if (s.kind === 'ref') {
          clearTimeout(refTimers.get(s.id));
          refTimers.set(s.id, setTimeout(() => {
            refTimers.delete(s.id);
            writeRefThrough(s);
          }, 900));
        }
      });
      // 焦点跑去「此刻」/引用选择器/改显示文字的小框时，不算退出编辑：
      // 那几步之后还要把引用插回这张纸里。
      ta.addEventListener('focusout', (e) => {
        if (!(st.editing === id)) return;
        const to = e.relatedTarget;
        if (to && to.closest && to.closest('.moment-fab, .moment-ask, .moment-panel, .mention-edit, .ref-pop, .quote-menu')) return;
        st.editing = null;
        el.classList.remove('editing');
      });
    }

    // 背面：备注 + 翻回正面
    const note = el.querySelector('.stk-note');
    if (note) {
      note.addEventListener('input', () => {
        s.note = note.value;
        const n = el.querySelector('[data-note-n]');
        if (n) n.textContent = String(note.value.length);
        persist();
      });
      note.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { e.stopPropagation(); note.blur(); }
      });
      note.addEventListener('blur', () => {
        if (st.editing === id) {
          st.editing = null;
          el.classList.remove('editing');
          renderToolbar();
        }
      });
    }
    const flipBtn = el.querySelector('[data-flip]');
    if (flipBtn) {
      flipBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
      flipBtn.addEventListener('click', (e) => { e.stopPropagation(); flipSticker(s); });
    }
    // 复习角标：点一下就算复习过一次
    const revBtn = el.querySelector('[data-rev]');
    if (revBtn) {
      revBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
      revBtn.addEventListener('click', (e) => { e.stopPropagation(); advanceReview(s); });
    }
    const chainEl = el.querySelector('[data-chain]');
    if (chainEl) {
      chainEl.addEventListener('click', (e) => {
        e.stopPropagation();
        toast(`时间锁：${lockLabel(s)}。到期自动解开，也可以撕掉重写`, 'ok', 3400);
      });
    }
  });

  /* ==================== 手机：双指缩放 / 长按 = 右键 ====================
     桌面上有 ⌘+滚轮和右键，手机上两样都没有：
     所以这里补上"双指捏合缩放画布"和"长按一张纸呼出它的菜单"，
     否则盖章、提醒、撕掉这些功能在手机上根本够不着。
     ======================================================================= */
  let pinching = false;
  let lastTouchMenu = 0;
  const pinchPts = new Map();
  let pinch = null;

  const pinchGeom = () => {
    const [a, b] = [...pinchPts.values()];
    return { d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
  };

  function startPinch() {
    const { d, mx, my } = pinchGeom();
    const vr = view.getBoundingClientRect();
    pinch = {
      d0: Math.max(1, d),
      z0: st.zoom,
      wx: (view.scrollLeft + mx - vr.left) / st.zoom,
      wy: (view.scrollTop + my - vr.top) / st.zoom,
    };
    pinching = true;
    view.classList.add('pinching');
    cancelAnimationFrame(panRaf);
    showHud(st.zoom);
  }

  function updatePinch() {
    if (!pinch) return;
    const { d, mx, my } = pinchGeom();
    const vr = view.getBoundingClientRect();
    const z = clamp(pinch.z0 * (d / pinch.d0), 0.28, 2.4);
    st.zoom = z;
    paintStage();
    surface.style.width = `${Math.round(st.world.w * z)}px`;
    surface.style.height = `${Math.round(st.world.h * z)}px`;
    view.scrollLeft = pinch.wx * z - (mx - vr.left);
    view.scrollTop = pinch.wy * z - (my - vr.top);
    setZoomLabel(z);
  }

  function endPinch() {
    pinch = null;
    if (pinchPts.size >= 2) return;
    pinching = false;
    view.classList.remove('pinching');
    scheduleMini();
    scheduleToolbar();
    scheduleDraw();
  }

  view.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') return;
    // 新的一根主手指落下 = 新手势：把上一轮没清干净的点全丢掉
    if (e.isPrimary && pinchPts.size) { pinchPts.clear(); pinch = null; pinching = false; }
    pinchPts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinchPts.size === 2) startPinch();
  }, true);
  view.addEventListener('pointermove', (e) => {
    if (!pinchPts.has(e.pointerId)) return;
    pinchPts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (!pinch) return;
    if (e.cancelable) e.preventDefault();
    updatePinch();
  }, true);
  const dropPinchPt = (e) => {
    if (!pinchPts.has(e.pointerId)) return;
    pinchPts.delete(e.pointerId);
    if (pinchPts.size < 2) endPinch();
  };
  view.addEventListener('pointerup', dropPinchPt, true);
  view.addEventListener('pointercancel', dropPinchPt, true);

  /**
   * 长按弹出的菜单正好在手指下面：抬手那一下会被浏览器算成"点了第一项"。
   * 所以开菜单之后，短暂地把 click 吃掉，别让"长按"顺带执行了"撕掉"。
   */
  function swallowNextClick(ms = 380) {
    const kill = (ev) => { ev.preventDefault(); ev.stopPropagation(); };
    document.addEventListener('click', kill, true);
    setTimeout(() => document.removeEventListener('click', kill, true), ms);
  }

  /** 长按一张纸 = 右键菜单（手机会自己发 contextmenu 的，就别开两次） */
  function armStickerMenu(e, s) {
    const x = e.clientX;
    const y = e.clientY;
    let fired = false;
    const drop = () => {
      clearTimeout(timer);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', drop, true);
      window.removeEventListener('pointercancel', drop, true);
    };
    const move = (ev) => { if (Math.hypot(ev.clientX - x, ev.clientY - y) > 9) drop(); };
    const timer = setTimeout(() => {
      if (fired) return;
      fired = true;
      drop();
      lastTouchMenu = Date.now();
      try { navigator.vibrate?.(12); } catch (err) { /* 不支持就算了 */ }
      SND.latch();
      swallowNextClick();
      // 菜单往下挪一点，别正好压在指尖下面
      openStickerMenu(x, y + 14, s);
    }, 460);
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', drop, true);
    window.addEventListener('pointercancel', drop, true);
  }

  /* ==================== 画布：平移（惯性 + 边界回弹） ==================== */
  const paintStage = () => {
    stage.style.transform = `translate3d(${st.over.x.toFixed(2)}px,${st.over.y.toFixed(2)}px,0) scale(${st.zoom})`;
    // 远看模式的字号靠它反算：屏幕上永远 12px 左右，不会缩成看不见的灰点
    stage.style.setProperty('--z', st.zoom.toFixed(4));
  };

  let overRaf = 0;
  const springOver = () => {
    cancelAnimationFrame(overRaf);
    const step = () => {
      st.over.x *= 0.76;
      st.over.y *= 0.76;
      if (Math.hypot(st.over.x, st.over.y) < 0.4) {
        st.over = { x: 0, y: 0 };
        paintStage();
        return;
      }
      paintStage();
      overRaf = requestAnimationFrame(step);
    };
    overRaf = requestAnimationFrame(step);
  };

  let panRaf = 0;
  const fling = (vx, vy) => {
    cancelAnimationFrame(panRaf);
    let ax = vx;
    let ay = vy;
    const step = () => {
      ax *= 0.93;
      ay *= 0.93;
      if (Math.hypot(ax, ay) < 0.05) return;
      const maxL = Math.max(0, view.scrollWidth - view.clientWidth);
      const maxT = Math.max(0, view.scrollHeight - view.clientHeight);
      const bl = view.scrollLeft;
      const bt = view.scrollTop;
      view.scrollLeft = clamp(view.scrollLeft + ax * 16, 0, maxL);
      view.scrollTop = clamp(view.scrollTop + ay * 16, 0, maxT);
      if (view.scrollLeft === bl && view.scrollTop === bt) return;
      scheduleMini();
      scheduleToolbar();
      panRaf = requestAnimationFrame(step);
    };
    panRaf = requestAnimationFrame(step);
  };

  /* 框选：⇧ 或 ⌘ 拖动空白处 */
  const beginMarquee = (e) => {
    if (st.timeView) return;
    const wr = bw.getBoundingClientRect();
    const vr = view.getBoundingClientRect();
    const ox = vr.left - wr.left;
    const oy = vr.top - wr.top;
    const x0 = e.clientX - wr.left;
    const y0 = e.clientY - wr.top;
    const base = new Set(e.shiftKey || e.metaKey || e.ctrlKey
      ? [...st.multi, ...(st.sel ? [st.sel] : [])]
      : []);
    marqEl.hidden = false;
    marqEl.classList.add('on');
    toolbar.classList.add('off');
    const move = (ev) => {
      const x1 = ev.clientX - wr.left;
      const y1 = ev.clientY - wr.top;
      const l = Math.min(x0, x1);
      const t = Math.min(y0, y1);
      const w = Math.abs(x1 - x0);
      const h = Math.abs(y1 - y0);
      marqEl.style.left = `${l}px`;
      marqEl.style.top = `${t}px`;
      marqEl.style.width = `${w}px`;
      marqEl.style.height = `${h}px`;
      const wx1 = (l - ox + view.scrollLeft) / st.zoom;
      const wy1 = (t - oy + view.scrollTop) / st.zoom;
      const wx2 = wx1 + w / st.zoom;
      const wy2 = wy1 + h / st.zoom;
      const hit = new Set(base);
      st.stickers.forEach((s) => {
        if (isArchived(s)) return;
        const r = rectOf(s);
        if (r.x + r.w >= wx1 && r.x <= wx2 && r.y + r.h >= wy1 && r.y <= wy2) hit.add(s.id);
      });
      st.multi = hit;
      st.sel = [...hit][0] || null;
      els.forEach((el, key) => {
        const on = hit.has(key);
        el.classList.toggle('sel', key === st.sel && on);
        el.classList.toggle('msel', on && key !== st.sel);
      });
    };
    const up = () => {
      view.removeEventListener('pointermove', move);
      view.removeEventListener('pointerup', up);
      marqEl.hidden = true;
      marqEl.classList.remove('on');
      toolbar.classList.remove('off');
      renderToolbar();
    };
    view.addEventListener('pointermove', move);
    view.addEventListener('pointerup', up);
    move(e);
  };

  view.addEventListener('pointerdown', (e) => {
    if (e.target.closest('[data-stk]') || e.target.closest('.stk-toolbar') || e.target.closest('.board-bin')
      || e.target.closest('.minimap')) return;
    if (e.button !== 0 && e.button !== 1) return;
    if (e.button === 0 && (e.shiftKey || e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      beginMarquee(e);
      return;
    }
    deselect();
    closeAllFlaps();
    document.querySelectorAll('.stk-marg.open').forEach((x) => x.classList.remove('open'));
    if (stapleFrom) setStapleMode(null);
    const sx = e.clientX;
    const sy = e.clientY;
    const l0 = view.scrollLeft;
    const t0 = view.scrollTop;
    let last = { x: e.clientX, y: e.clientY, t: performance.now() };
    let vx = 0;
    let vy = 0;
    let moved = false;
    cancelAnimationFrame(panRaf);
    cancelAnimationFrame(overRaf);
    if (st.over.x || st.over.y) { st.over = { x: 0, y: 0 }; paintStage(); }
    view.classList.add('panning');

    /* 空白处长按 = 框选（以前要按住 ⇧，现在按住不放就行） */
    let lpTimer = 0;
    const cancelPan = () => {
      view.removeEventListener('pointermove', move);
      view.removeEventListener('pointerup', up);
      view.classList.remove('panning');
      clearTimeout(lpTimer);
    };
    lpTimer = setTimeout(() => {
      if (moved || !view.isConnected) return;
      cancelPan();
      SND.tap(0.02);
      beginMarquee({ clientX: sx, clientY: sy, shiftKey: false });
    }, 330);

    const move = (ev) => {
      if (pinching) return;          // 两根手指在缩放，别同时滚动画布
      const now = performance.now();
      const dt = Math.max(8, now - last.t);
      vx = (ev.clientX - last.x) / dt;
      vy = (ev.clientY - last.y) / dt;
      last = { x: ev.clientX, y: ev.clientY, t: now };
      const dx = ev.clientX - sx;
      const dy = ev.clientY - sy;
      if (Math.abs(dx) + Math.abs(dy) > 2) {
        if (!moved) clearTimeout(lpTimer);
        moved = true;
      }
      const maxL = Math.max(0, view.scrollWidth - view.clientWidth);
      const maxT = Math.max(0, view.scrollHeight - view.clientHeight);
      const wantL = l0 - dx;
      const wantT = t0 - dy;
      let nl = wantL;
      let nt = wantT;
      let ox = 0;
      let oy = 0;
      if (wantL < 0) { nl = 0; ox = (nl - wantL) * 0.34; }
      else if (wantL > maxL) { nl = maxL; ox = (nl - wantL) * 0.34; }
      if (wantT < 0) { nt = 0; oy = (nt - wantT) * 0.34; }
      else if (wantT > maxT) { nt = maxT; oy = (nt - wantT) * 0.34; }
      view.scrollLeft = nl;
      view.scrollTop = nt;
      st.over = { x: ox, y: oy };
      paintStage();
      scheduleMini();
      scheduleToolbar();
    };
    const up = () => {
      clearTimeout(lpTimer);
      view.removeEventListener('pointermove', move);
      view.removeEventListener('pointerup', up);
      view.classList.remove('panning');
      if (st.over.x || st.over.y) springOver();
      else if (moved && Math.hypot(vx, vy) > 0.18) fling(-vx * 16, -vy * 16);
    };
    view.addEventListener('pointermove', move);
    view.addEventListener('pointerup', up);
    e.preventDefault();
  });

  // 空白处右键 = 对这块板子操作
  view.addEventListener('contextmenu', (e) => {
    if (e.target.closest('[data-stk]') || e.target.closest('.stk-toolbar')) return;
    e.preventDefault();
    const r = view.getBoundingClientRect();
    const at = {
      x: Math.max(0, Math.round((view.scrollLeft + e.clientX - r.left) / st.zoom - 100)),
      y: Math.max(0, Math.round((view.scrollTop + e.clientY - r.top) / st.zoom - 60)),
    };
    deselect();
    openCanvasMenu(e.clientX, e.clientY, at);
  });

  // 双击空白 = 就地贴一张
  view.addEventListener('dblclick', (e) => {
    if (e.target.closest('[data-stk]') || e.target.closest('.stk-toolbar') || e.target.closest('.minimap')) return;
    openTemplates(ctx, view, surface, stage);
  });

  /* ==================== 缩放：带缓动的平滑缩放 ==================== */
  let zoomRaf = 0;
  let hudTimer = 0;

  const setZoomLabel = (v) => {
    paintFar();
    const lbl = root.querySelector('#zLabel');
    if (lbl) lbl.textContent = `${Math.round(v * 100)}%`;
  };

  const showHud = (v) => {
    if (!hudEl) return;
    const b = hudEl.firstElementChild;
    if (b) b.textContent = `${Math.round(v * 100)}%`;
    hudEl.classList.add('on');
    clearTimeout(hudTimer);
    hudTimer = setTimeout(() => hudEl.classList.remove('on'), 850);
  };

  const animateView = (toZoom, toLeft, toTop, ms = 280) => {
    cancelAnimationFrame(zoomRaf);
    const z0 = st.zoom;
    const l0 = view.scrollLeft;
    const t0 = view.scrollTop;
    const start = performance.now();
    const ease = (t) => 1 - Math.pow(1 - t, 3);
    showHud(toZoom);
    const step = (now) => {
      const p = Math.min(1, (now - start) / ms);
      const e = ease(p);
      const z2 = z0 + (toZoom - z0) * e;
      st.zoom = z2;
      paintStage();
      surface.style.width = `${Math.round(st.world.w * z2)}px`;
      surface.style.height = `${Math.round(st.world.h * z2)}px`;
      view.scrollLeft = l0 + (toLeft - l0) * e;
      view.scrollTop = t0 + (toTop - t0) * e;
      setZoomLabel(z2);
      if (p < 1) zoomRaf = requestAnimationFrame(step);
      else { st.zoom = toZoom; scheduleMini(); scheduleToolbar(); }
    };
    zoomRaf = requestAnimationFrame(step);
  };

  const zoomTo = (target, anchor, ms = 200) => {
    const from = st.zoom;
    const to = clamp(target, 0.25, 2.5);
    if (Math.abs(to - from) < 0.0008) return;
    const rect = view.getBoundingClientRect();
    const px = anchor ? anchor.x - rect.left : view.clientWidth / 2;
    const py = anchor ? anchor.y - rect.top : view.clientHeight / 2;
    const wx = (view.scrollLeft + px) / from;
    const wy = (view.scrollTop + py) / from;
    animateView(to, wx * to - px, wy * to - py, ms);
  };

  view.addEventListener('wheel', (e) => {
    if (!(e.ctrlKey || e.metaKey)) return;   // 普通滚轮 = 滚动
    e.preventDefault();
    // 触控板捏合会连发很多下，一次给一点点，靠缓动吃掉抖动
    zoomTo(st.zoom * (e.deltaY < 0 ? 1.06 : 1 / 1.06), { x: e.clientX, y: e.clientY }, 120);
  }, { passive: false });

  const fitView = () => {
    const z = fitZoom();
    const box = st.stickers.length ? unionOf(st.stickers.map((s) => s.id)) : null;
    const toL = box ? (box.x + box.w / 2) * z - view.clientWidth / 2 : 0;
    const toT = box ? (box.y + box.h / 2) * z - view.clientHeight / 2 : 0;
    animateView(z, toL, toT, 320);
  };

  root.querySelector('#zIn').onclick = () => zoomTo(st.zoom * 1.25);
  root.querySelector('#zOut').onclick = () => zoomTo(st.zoom / 1.25);
  root.querySelector('#zFit').onclick = fitView;
  root.querySelector('#zLabel').onclick = () => zoomTo(1);

  /* ---------- bar ---------- */
  root.querySelector('#bBack').onclick = async () => {
    if (st.boardId) await saveBoard(st.boardId, snapshot()).catch(() => {});
    ctx.go('#/boards');
  };

  nameInput.addEventListener('change', () => {
    const name = nameInput.value.trim();
    if (!name) { nameInput.value = boardById(st.boardId)?.name || ''; return; }
    renameBoard(st.boardId, name);
    toast('已重命名');
  });
  nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') nameInput.blur(); });

  root.querySelector('#bAdd').onclick = () => openTemplates(ctx, view, surface, stage);
  root.querySelector('#bKanbanBtn')?.addEventListener('click', () => {
    st.kanban = !st.kanban;
    if (st.kanban) deselect();
    paintKanban();
    SND.tick();
    if (st.kanban) toast('看板：拖动卡片换分组');
  });
  root.querySelector('#bPresentBtn')?.addEventListener('click', () => openPresent());
  paintKanban();
  root.querySelector('#bPrint').onclick = () => window.print();
  root.querySelector('#bArrange').onclick = () => openArrange(arrange);
  root.querySelector('#bUndo').onclick = doUndo;
  root.querySelector('#bRedo').onclick = doRedo;
  /* ---------- 板子背景 / 网格 ---------- */
  // 背景不是"贴图"，是几层非常淡的渐变 + 一点点纸纹，安静、不抢贴纸
  const BGS = [
    { id: 'dots', label: '点阵' },
    { id: 'grid', label: '方格' },
    { id: 'rice', label: '宣纸' },
    { id: 'linen', label: '亚麻' },
    { id: 'oak', label: '橡木' },
    { id: 'sage', label: '雾绿' },
    { id: 'dusk', label: '暮灰' },
    { id: 'moon', label: '月白' },
    { id: 'sand', label: '砂砾' },
    { id: 'lotus', label: '藕荷' },
    { id: 'bamboo', label: '竹青' },
    { id: 'graphite', label: '石墨' },
    { id: 'plain', label: '素白' },
  ];
  if (st.bg === 'wood') st.bg = 'oak';
  const paintBg = () => {
    BGS.forEach((b) => bw.classList.toggle(`bw-${b.id}`, st.bg === b.id));
    bw.classList.toggle('grid-on', !!st.grid);
    const gb = root.querySelector('#bGrid');
    if (gb) gb.classList.toggle('on', !!st.grid);
  };
  root.querySelector('#bBg').onclick = (e) => {
    const p = openPop(e.currentTarget, `
      <div class="po-h">板子背景</div>
      <div class="po-grid">
        ${BGS.map((b) => `<button type="button" class="po-sw${st.bg === b.id ? ' on' : ''}" data-bg="${b.id}"><span class="po-bg bg-${b.id}"></span><em>${b.label}</em></button>`).join('')}
      </div>`, 'wide');
    p.querySelectorAll('[data-bg]').forEach((b) => b.onclick = () => {
      pushUndo('换背景');
      st.bg = b.dataset.bg;
      paintBg();
      persist();
      closePop();
      SND.spread();
    });
  };
  root.querySelector('#bGrid').onclick = () => {
    pushUndo('网格吸附');
    st.grid = st.grid ? 0 : 20;
    paintBg();
    persist();
    SND.tap(0.02);
    toast(st.grid ? '已吸到 20px 网格' : '网格吸附关掉了');
  };

  /* ---------- 橡皮擦 / 改动记录 ---------- */
  eraserRing = root.querySelector('#eraserRing');
  const eb = root.querySelector('#bEraser');
  if (eb) eb.onclick = () => paintEraser(!st.eraser);
  const hb = root.querySelector('#bHistory');
  if (hb) hb.onclick = () => openHistory(st.log.length);
  const penBtn = root.querySelector('#bPen');
  // 笔 = 开关，墨色 = 调色：两件事分开，点一下就能画，不用先关掉一个浮层
  if (penBtn) penBtn.onclick = () => togglePen(!st.pen);
  const dueBtn = root.querySelector('#bDue');
  if (dueBtn) dueBtn.onclick = openDue;
  const mk = root.querySelector('#bMarks');
  if (mk) mk.onclick = () => openMarks(mk);

  /* ---------- 右侧工具栏：所有开关都在这条上 ---------- */
  const ribEl = root.querySelector('#bRibbon');
  const ribToggle = root.querySelector('#bRibToggle');

  const setRibbon = (on) => {
    bw.classList.toggle('ribbon-closed', !on);
    ribEl.classList.toggle('closed', !on);
    ribToggle.setAttribute('aria-expanded', String(on));
    try { localStorage.setItem('inksime.ribbon', on ? '1' : '0'); } catch (e) { /* ignore */ }
    scheduleToolbar();
    scheduleMini();
    setTimeout(() => { if (view.isConnected) { scheduleDraw(); scheduleToolbar(); } }, 280);
  };
  ribToggle.onclick = () => setRibbon(ribEl.classList.contains('closed'));

  const stampR = root.querySelector('#bStampR');
  if (stampR) stampR.onclick = () => {
    const target = byId(st.sel) || byId([...st.multi][0]);
    if (!target) { toast('先点一张纸，再盖章'); SND.tap(0.02); return; }
    if (target.locked) { toast('这张锁住了，先解锁'); return; }
    enterStampMode('已完成');
  };

  const inkBtn = root.querySelector('#bPenInk');
  if (inkBtn) inkBtn.onclick = () => {
    if (!st.pen) togglePen(true);
    penPalette(inkBtn);
  };

  const eyeBtn = root.querySelector('#bDoodleEye');
  if (eyeBtn) eyeBtn.onclick = () => {
    st.doodleShow = !st.doodleShow;
    bw.classList.toggle('doodle-off', !st.doodleShow);
    paintRibbon();
    SND.tap(0.02);
    toast(st.doodleShow ? '批注都露出来了' : '批注暂时藏起来了');
  };

  const bindRib = (id, fn) => { const b = root.querySelector(`#${id}`); if (b) b.onclick = fn; };
  bindRib('bTpl', () => openTemplates(ctx, view, surface, stage));
  bindRib('bOrder', openOrderMenu);
  bindRib('bToc', () => flyToToc());
  bindRib('bRel', () => openRelations());
  bindRib('bEcho', () => openEchoSheet(byId(st.sel)));
  bindRib('bInboxR', () => (st.inbox ? openInboxMenu() : toggleInbox(true)));
  bindRib('bArchive', openArchive);
  bindRib('bSnaps', () => openSnaps());
  bindRib('bReplay', openReplay);
  bindRib('bMd', exportMarkdown);
  bindRib('bShare', (e) => openShareMenu(e.currentTarget));

  const openAutoArch = (anchor) => {
    const p = openPop(anchor, `
      <div class="po-h">自动归档</div>
      <p class="po-tip">打开板子的时候，超过这个天数没动过的纸会自动收进归档。收起来不是删，随时能放回来。</p>
      <div class="po-seg-row">${[[0, '关'], [7, '7 天'], [30, '30 天'], [90, '90 天'], [180, '半年']].map(([d, t]) =>
        `<button type="button" class="po-seg${st.autoArchive === d ? ' on' : ''}" data-ta="${d}">${t}</button>`).join('')}</div>
      <div class="po-act-row"><button type="button" class="po-act" data-sweep>现在就按这个收一遍</button></div>`, 'pen-pop');
    const paint = () => {
      p.querySelectorAll('[data-ta]').forEach((b) => b.classList.toggle('on', Number(b.dataset.ta) === st.autoArchive));
      paintRibbon();
    };
    p.querySelectorAll('[data-ta]').forEach((b) => b.onclick = () => {
      pushUndo('自动归档');
      st.autoArchive = Number(b.dataset.ta);
      persist();
      paint();
      SND.tick();
      toast(st.autoArchive ? `超过 ${st.autoArchive} 天没动就自动收起来` : '自动归档关掉了');
    });
    p.querySelector('[data-sweep]').onclick = () => {
      if (!st.autoArchive) { toast('先选一个天数'); return; }
      const cut = Date.now() - st.autoArchive * DUE_DAY;
      const ids = liveStickers().filter((x) => (x.updatedAt || x.createdAt || 0) < cut).map((x) => x.id);
      closePop();
      if (!ids.length) { toast('没有到年纪的纸'); return; }
      archiveIds(ids, true);
      ctx.rerender();
    };
  };
  bindRib('bAutoArch', (e) => openAutoArch(e.currentTarget));

  /* ---------- 时间轴视图 ---------- */
  const exitTimeline = () => {
    if (!st.timeView) return;
    st.timeView = false;
    bw.classList.remove('timeline-mode');
    const lab = root.querySelector('#bTime');
    if (lab) { lab.hidden = true; lab.innerHTML = ''; }
    saveScroll();
    ctx.rerender();
  };

  const enterTimeline = () => {
    if (st.timeView) { exitTimeline(); return; }
    const list = liveStickers().slice().sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    if (list.length < 2) { toast('至少两张纸才排得成时间轴'); return; }
    st.timeView = true;
    bw.classList.add('timeline-mode');
    toolbar.classList.add('off');
    const lab = root.querySelector('#bTime');
    const items = [];
    let x = 60;
    const baseY = 220;
    const previewTotal = 60 + list.reduce((n, s2) => n + Math.max(210, s2.w) + 46, 0) + 80;
    const targetZoomPreview = clamp(Math.max(view.clientWidth / (previewTotal + 240), 0.55), 0.55, 0.82);
    list.forEach((s, i) => {
      const el = els.get(s.id);
      if (!el) return;
      const yy = baseY + (i % 2 ? 26 : -26);
      const rot = i % 2 ? 1.6 : -1.4;
      el.classList.add('gliding');
      el.style.transitionDelay = `${Math.min(i * 18, 320)}ms`;
      el.style.transform = `translate(${x}px,${yy}px) rotate(${rot}deg)`;
      items.push({ x, y: yy, at: s.createdAt || Date.now() });
      x += Math.max(210, s.w) + 46;
    });
    lab.hidden = false;
    lab.style.setProperty('--tz', String(targetZoomPreview));
    lab.innerHTML = `<span class="bt-line" style="top:${baseY + 88}px"></span>` + items.map((it, i) => {
      const d = new Date(it.at);
      const stamp = `${d.getMonth() + 1}.${d.getDate()}`;
      const showDate = i === 0 || stamp !== (() => { const p = new Date(items[i - 1].at); return `${p.getMonth() + 1}.${p.getDate()}`; })();
      return `<i class="bt-tick" style="left:${it.x}px;top:${it.y - 38}px;height:${it.y - baseY + 38}px"></i>`
        + (showDate ? `<b style="left:${it.x}px;top:${it.y - 60}px">${stamp}</b>` : '');
    }).join('');
    const totalW = x + 80;
    // 时间轴不硬塞进一屏：0.62 左右能看清字，超出的部分横向滚
    const targetZoom = clamp(Math.max(view.clientWidth / (totalW + 240), 0.55), 0.55, 0.82);
    setTimeout(() => {
      if (!view.isConnected || !st.timeView) return;
      animateView(targetZoom, 0, Math.max(0, (baseY - 80) * targetZoom - view.clientHeight / 2), 460);
    }, 60);
    SND.spread();
    toast('时间轴视图：按创建时间排的河 · 点纸或 Esc 退出');
  };
  bindRib('bTimeline', enterTimeline);

  bindRib('bRules', () => openRules());

  /* ---------- 显示偏好 ---------- */
  function paintFar() {
    const coarse = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)')?.matches;
    const th = coarse ? 0.62 : 0.5;
    const on = viewOpt().sem && !st.timeView && st.zoom < th;
    bw.classList.toggle('bw-far', on);
  }

  /* ---------- 提灯夜读 ----------
     一盏灯跟着指针走，光圈外只留轮廓。切的是"看的方式"，不动纸本身。 */
  const lampEl = root.querySelector('#bLamp');
  let lampOn = false;
  function paintLamp() {
    const on = !!viewOpt().lamp;
    lampOn = on;
    bw.classList.toggle('bw-lamp', on);
    if (!lampEl) return;
    lampEl.hidden = !on;
    if (on && !lampEl.dataset.placed) {
      lampEl.dataset.placed = '1';
      const r = lampEl.getBoundingClientRect();
      lampEl.style.setProperty('--lx', `${Math.round(r.width * 0.5)}px`);
      lampEl.style.setProperty('--ly', `${Math.round(r.height * 0.42)}px`);
    }
  }
  const moveLamp = (e) => {
    if (!lampOn || !lampEl) return;
    const r = lampEl.getBoundingClientRect();
    lampEl.style.setProperty('--lx', `${Math.round(e.clientX - r.left)}px`);
    lampEl.style.setProperty('--ly', `${Math.round(e.clientY - r.top)}px`);
  };
  bw.addEventListener('pointermove', moveLamp, { passive: true });
  bw.addEventListener('pointerdown', moveLamp, { passive: true });

  /* ---------- 影随日移 ----------
     6 点日出、18 点日落：早上影子长而偏西，正午最短，傍晚长而偏东。 */
  function paintSun() {
    if (!viewOpt().sun) { bw.style.setProperty('--sun-a', '0'); return; }
    const d = new Date();
    const h = d.getHours() + d.getMinutes() / 60;
    const day = h >= 6 && h <= 18;
    const c = day ? Math.cos(clamp((h - 6) / 12, 0, 1) * Math.PI) : 0;
    const long = Math.abs(c);
    const len = day ? 11 + 8 * long : 13;
    bw.style.setProperty('--sun-a', (day ? 0.14 + 0.05 * long : 0.09).toFixed(3));
    bw.style.setProperty('--sun-x', `${(-c * len).toFixed(1)}px`);
    bw.style.setProperty('--sun-y', `${(day ? 7 + 3 * long : 9).toFixed(1)}px`);
    bw.style.setProperty('--sun-b', `${(day ? 15 + 9 * long : 22).toFixed(1)}px`);
  }
  paintSun();
  clearInterval(SUN_TIMER);
  SUN_TIMER = setInterval(() => { if (bw.isConnected) paintSun(); }, 60000);
  paintLamp();

  const openViewOpt = (anchor) => {
    const o = viewOpt();
    const rows = [
      ['sem', '语义缩放', '缩得很远时只留纸色和标题，放大才写字'],
      ['magnet', '磁吸成行', '拖到另一张纸旁边，"啪"地贴成一排'],
      ['flow', '连线流光', '线上有一颗光点在慢慢走'],
      ['fiber', '纸张纹理', '纸面多一层很轻的纤维'],
      ['rings', '板子的年轮', '越久没动的纸越泛黄，一眼看出哪几张凉着'],
      ['sun', '影随日移', '纸影按当前时刻投：早上偏西、正午最短、傍晚偏东'],
      ['lamp', '提灯夜读', '板子暗下来，只有灯圈里那张清楚；灯跟着指针走'],
    ];
    const p = openPop(anchor, `<div class="po-h">显示</div>
      ${rows.map(([k, t, d]) => `<button type="button" class="po-switch${o[k] ? ' on' : ''}" data-vo="${k}">
        <span><b>${t}</b><em>${d}</em></span><i></i></button>`).join('')}
      <div class="po-sect"><b>环境声</b>
        <div class="po-seg-row" data-amb>
          ${[['off', '关'], ['rain', '雨'], ['paper', '纸'], ['clock', '钟']].map(([k, t]) =>
            `<button type="button" class="po-seg${(st.ambient || 'off') === k ? ' on' : ''}" data-ambk="${k}">${t}</button>`).join('')}
        </div>
        <p class="po-tip">只在有动作时响一点，停手就退回去；默认关。</p>
      </div>
      <p class="po-tip">这些只影响你自己怎么看，不会写进板子，也不影响导出。</p>`, 'wide view-pop');
    p.querySelectorAll('[data-ambk]').forEach((b) => b.onclick = () => {
      const k = b.dataset.ambk;
      st.ambient = k;
      try { localStorage.setItem('inksime.ambient', k); } catch (e) { /* 隐私模式 */ }
      p.querySelectorAll('[data-ambk]').forEach((x) => x.classList.toggle('on', x === b));
      SND.ambient(k);
      SND.tap(0.02);
    });
    p.querySelectorAll('[data-vo]').forEach((b) => b.onclick = () => {
      const k = b.dataset.vo;
      o[k] = !o[k];
      b.classList.toggle('on', o[k]);
      saveViewOpt();
      if (k === 'fiber') bw.classList.toggle('fiber-off', !o[k]);
      if (k === 'flow') drawLinks();
      if (k === 'sem') paintFar();
      if (k === 'rings') { saveScroll(); ctx.rerender(); }
      if (k === 'lamp') paintLamp();
      if (k === 'sun') paintSun();
      SND.tap(0.02);
    });
  };
  bindRib('bViewOpt', (e) => openViewOpt(e.currentTarget));

  if (!viewOpt().fiber) bw.classList.add('fiber-off');
  paintFar();

  /* ---------- 新卡片：二维码 / 进度 / 色板 / 目录 ---------- */

  function drawQr(el, s) {
    const cv = el.querySelector('[data-qr]');
    if (!cv) return;
    const m = qrMatrix(String(s.text || '').trim() || ' ');
    const g = cv.getContext('2d');
    g.clearRect(0, 0, cv.width, cv.height);
    g.fillStyle = '#fffdf7';
    g.fillRect(0, 0, cv.width, cv.height);
    if (!m) {
      g.fillStyle = '#a8382a';
      g.font = '22px sans-serif';
      g.textAlign = 'center';
      g.fillText('太长了，放不下', cv.width / 2, 40);
      return;
    }
    const quiet = 4;
    const total = m.size + quiet * 2;
    const px = Math.floor(cv.width / total);
    const off = Math.floor((cv.width - px * total) / 2);
    g.fillStyle = '#1b1813';
    for (let y = 0; y < m.size; y++) {
      for (let x = 0; x < m.size; x++) {
        if (m.modules[y][x]) g.fillRect(off + (x + quiet) * px, off + (y + quiet) * px, px, px);
      }
    }
  };

  function bindQr(el, s) {
    drawQr(el, s);
    const input = el.querySelector('[data-qr-url]');
    let timer = 0;
    input.addEventListener('input', () => {
      s.text = input.value;
      clearTimeout(timer);
      timer = setTimeout(() => {
        s.updatedAt = Date.now();
        drawQr(el, s);
        persist();
      }, 280);
    });
    input.addEventListener('blur', () => {
      clearTimeout(timer);
      drawQr(el, s);
      persist();
    });
  };

  function bindProgress(el, s) {
    const tasks = () => (Array.isArray(s.tasks) ? s.tasks : (s.tasks = []));
    const refresh = () => {
      const { total, done, pct } = progressStats(tasks());
      const R = 27;
      const C = 2 * Math.PI * R;
      const ring = el.querySelector('.pg-fill');
      if (ring) ring.style.strokeDashoffset = (C * (1 - pct / 100)).toFixed(2);
      const p = el.querySelector('[data-prog-pct]');
      if (p) p.textContent = `${pct}%`;
      const n = el.querySelector('[data-prog-n]');
      if (n) n.textContent = `${done}/${total}`;
      const box = el.querySelector('.prog-ring');
      if (box) box.dataset.pct = pct;
      el.querySelectorAll('[data-pt]').forEach((li) => {
        const t = tasks()[Number(li.dataset.pt)];
        li.classList.toggle('done', !!(t && t.done));
      });
    };
    el.querySelector('[data-prog-title]')?.addEventListener('input', (e) => {
      s.text = e.target.value;
      persist();
    });
    el.querySelectorAll('[data-pdone]').forEach((b) => b.addEventListener('click', (e) => {
      e.stopPropagation();
      const t = tasks()[Number(b.dataset.pdone)];
      if (!t) return;
      pushUndo(t.done ? '取消一项' : '完成一项');
      t.done = !t.done;
      s.updatedAt = Date.now();
      refresh();
      persist();
      SND.tick();
    }));
    el.querySelectorAll('[data-ptext]').forEach((inp) => inp.addEventListener('input', () => {
      const t = tasks()[Number(inp.dataset.ptext)];
      if (t) { t.text = inp.value; persist(); }
    }));
    el.querySelector('[data-padd]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      pushUndo('加了一项');
      tasks().push({ id: uid(), text: '', done: false });
      saveScroll();
      persist();
      ctx.rerender();
    });
    refresh();
  };

  function bindSwatch(el, s) {
    if (!Array.isArray(s.colors)) s.colors = [];
    el.querySelectorAll('[data-sc]').forEach((b) => {
      const c = b.dataset.sc;
      b.addEventListener('click', async (e) => {
        e.stopPropagation();
        try {
          await navigator.clipboard.writeText(c);
          toast(`已复制 ${c}`);
        } catch (err) {
          toast('浏览器不允许写剪贴板', 'err');
        }
        b.classList.add('copied');
        setTimeout(() => b.classList.remove('copied'), 460);
        SND.tap(0.02);
      });
      b.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        e.preventDefault();
        pushUndo('删掉一个颜色');
        s.colors = s.colors.filter((x) => x !== c);
        saveScroll();
        persist();
        ctx.rerender();
      });
    });
    const fromImg = el.querySelector('[data-simg]');
    if (fromImg) fromImg.addEventListener('click', (e) => {
      e.stopPropagation();
      const photos = st.stickers.filter((o) => o.kind === 'photo' && o.image);
      openSheet({
        title: '从照片取色',
        sub: '取这张照片的平均色',
        narrow: true,
        body: `<div class="pick-grid">${photos.map((o) => `<button type="button" class="pick-photo" data-ph="${o.id}">
            <img src="${o.image}" alt=""><b>${esc(logName(o, '照片'))}</b></button>`).join('')}</div>`,
        onMount(sheet) {
          sheet.querySelectorAll('[data-ph]').forEach((b) => b.onclick = async () => {
            const src = photos.find((o) => o.id === b.dataset.ph);
            if (!src) return;
            const im = new Image();
            await new Promise((res) => { im.onload = res; im.onerror = res; im.src = src.image; });
            const cv = document.createElement('canvas');
            cv.width = 1; cv.height = 1;
            const g = cv.getContext('2d');
            g.drawImage(im, 0, 0, 1, 1);
            let hex = '#a8382a';
            try {
              const d = g.getImageData(0, 0, 1, 1).data;
              hex = '#' + [d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join('');
            } catch (err) { /* 图片读不出来就退回默认 */ }
            closeSheet(true);
            pushUndo('从照片取色');
            if (s.colors.length >= 12) s.colors.shift();
            s.colors.push(hex);
            saveScroll();
            persist();
            ctx.rerender();
            toast(`取到了 ${hex}`);
          });
        },
      });
    });

    const add = el.querySelector('[data-sadd]');
    if (add) add.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (s.colors.length >= 12) { toast('最多 12 个颜色'); return; }
      const c = await pickColorAt(s.colors[s.colors.length - 1] || '#a8382a', add);
      if (!c) return;
      pushUndo('加一个颜色');
      s.colors.push(c);
      saveScroll();
      persist();
      ctx.rerender();
    });
  };

  function bindToc(el, s) {
    el.querySelectorAll('[data-toc]').forEach((b) => b.addEventListener('click', (e) => {
      e.stopPropagation();
      const target = byId(b.dataset.toc);
      if (!target) return;
      // 从这张目录跳出去的：把来的路记住，左下角就会亮一条"回到目录"
      st.tocBack = s.id;
      flyTo(target, { zoom: 0.82 });
      paintTocBack();
      SND.linkTick();
    }));
  };

  /* ---------- 目录卡：一条能来回的路 ----------
     点了目录里的某一行 → 飞过去，并在左下角留一枚"回到目录"；
     工具栏上的「目录」永远能把你送回去（没有目录卡的时候，它就建一张）。
     ------------------------------------------------------------ */
  const tocCards = () => st.stickers.filter((s) => s.kind === 'toc' && !isArchived(s));

  /** 飞过去：先选中，再动画，落定后给这张纸一圈"落地"的光 */
  function flyTo(s, { zoom = 0.86 } = {}) {
    if (!s) return;
    select(s.id);
    const zT = clamp(Math.max(st.zoom, zoom), 0.3, 2.5);
    const box = rectOf(s);
    animateView(zT,
      (box.x + box.w / 2) * zT - view.clientWidth / 2,
      (box.y + box.h / 2) * zT - view.clientHeight / 2, 460);
    setTimeout(() => {
      const el = els.get(s.id);
      if (!el) return;
      el.classList.remove('landed');
      void el.offsetWidth;
      el.classList.add('landed');
      setTimeout(() => el.classList.remove('landed'), 1200);
    }, 470);
  }

  function paintTocBack() {
    const host = root.querySelector('#bTocBack');
    if (!host) return;
    const src = st.tocBack ? byId(st.tocBack) : null;
    if (!src || st.timeView || isArchived(src)) {
      host.hidden = true;
      host.innerHTML = '';
      return;
    }
    host.hidden = false;
    // 副标题别写"目录 / 目录"这种重复话：给它一个真正有用的数字
    const n = st.stickers.filter((o) => o.id !== src.id && !isArchived(o)).length;
    host.innerHTML = `<button type="button" class="tb-btn" data-tb title="回到目录卡">
      <span class="tb-ico">${icon('chevL', 12)}</span>
      <span class="tb-main"><b>回到目录</b><em>${n ? `板上 ${n} 张纸` : '板上还没有别的纸'}</em></span></button>`;
    host.querySelector('[data-tb]').onclick = (e) => {
      e.stopPropagation();
      flyToToc(src.id);
    };
  }

  /** 目录卡没有就现建一张：放在当前看得见的中间偏上 */
  function addTocCard() {
    const w = 272;
    const h = 300;
    const x = Math.round((view.scrollLeft + view.clientWidth / 2) / st.zoom - w / 2);
    const y = Math.round((view.scrollTop + view.clientHeight / 2) / st.zoom - h / 2);
    const s = {
      id: uid(), x: Math.max(8, x), y: Math.max(8, y), w, h,
      rot: 0,
      z: st.stickers.reduce((m, o) => Math.max(m, o.z || 1), 0) + 1,
      kind: 'toc', paper: 'index', pin: 'tape', font: 'sans', edge: 'round',
      createdAt: Date.now(), updatedAt: Date.now(),
    };
    pushUndo('贴一张目录');
    st.stickers.push(s);
    st.sel = s.id;
    st.fresh = s.id;
    SND.stick('index');
    saveScroll();
    persist();
    ctx.rerender();
    toast('目录卡贴好了：它会自己列出板上的每一张纸');
  }

  function flyToToc(id) {
    const list = tocCards();
    if (!list.length) { addTocCard(); return; }
    if (id) {
      const one = byId(id);
      st.tocBack = null;
      if (one) flyTo(one, { zoom: 0.9 });
      paintTocBack();
      return;
    }
    // 好几张目录卡：让用户挑一张，别默默飞去错的
    if (list.length > 1) {
      const anchor = root.querySelector('#bToc') || bw;
      const p = openPop(anchor, `<div class="po-h">去哪张目录</div>
        <div class="toc-pick">${list.map((o) => `<button type="button" class="toc-pick-row" data-tp="${o.id}">
          <i>${icon('notes', 13)}</i><b>${esc(logName(o, '目录'))}</b>
          <em>${o.x}, ${o.y}</em></button>`).join('')}</div>`, 'pen-pop');
      p.querySelectorAll('[data-tp]').forEach((b) => b.onclick = () => {
        closePop();
        flyToToc(b.dataset.tp);
      });
      return;
    }
    st.tocBack = null;
    flyTo(list[0], { zoom: 0.9 });
    paintTocBack();
  }

  /* ---------- 回声：本地词频，帮你找回"我好像写过这个" ---------- */
  let echoTimer = 0;
  function paintEcho() {
    const host = root.querySelector('#bEchoLn');
    if (!host) return;
    host.innerHTML = '';
    const base = byId(st.sel);
    if (!base || !st.echo.length || st.timeView) return;
    const a = { x: base.x + base.w / 2, y: base.y + base.h / 2 };
    st.echo.forEach((id, i) => {
      const b = byId(id);
      if (!b) return;
      const c = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
      const mx = (a.x + c.x) / 2 - (c.y - a.y) * 0.09;
      const my = (a.y + c.y) / 2 + (c.x - a.x) * 0.09;
      host.insertAdjacentHTML('beforeend',
        `<path class="echo-ln" style="animation-delay:${i * 90}ms"
           d="M ${a.x.toFixed(1)} ${a.y.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${c.x.toFixed(1)} ${c.y.toFixed(1)}"></path>`);
    });
  }

  function scheduleEcho(s) {
    clearTimeout(echoTimer);
    st.echo = [];
    paintEcho();
    echoTimer = setTimeout(() => {
      if (!s || st.sel !== s.id || st.timeView) return;
      const found = echoOf(s, st.stickers);
      st.echo = found.map((r) => r.s.id);
      paintEcho();
      if (found.length) SND.tap(0.012);
    }, 320);
  }

  function openEchoSheet(s) {
    if (!s) { toast('先选一张纸，再听它的回声'); return; }
    const list = echoOf(s, st.stickers);
    const row = (r) => `<button type="button" class="echo-row" data-echo="${r.s.id}">
        <i style="background:${PAPER_TINT[safePaper(r.s.paper)] || '#f6e6a4'}"></i>
        <span><b>${esc(logName(r.s, '一张纸'))}</b>
          <em>${Math.round(r.score * 100)}% 像 · ${r.shared.slice(0, 4).map((t) => esc(t)).join(' ')}</em></span>
        ${icon('spark', 13)}
      </button>`;
    openSheet({
      title: '回声',
      sub: `「${logName(s, '这张纸')}」和谁的词最像`,
      body: list.length
        ? `<p class="hist-cap">只在<b>这块板子里</b>比对词，不联网、不调用任何服务。
            点一张就把它连过来——像听见自己写过的话。</p>
            <div class="echo-list">${list.map(row).join('')}</div>`
        : `<p class="hist-cap">这块板子里还没有和它写得像的纸。
            <br>再贴几张、写长一点，回声就会出现。</p>`,
      onMount(sheet) {
        sheet.querySelectorAll('[data-echo]').forEach((b) => b.onclick = () => {
          const other = byId(b.dataset.echo);
          closeSheet(true);
          if (!other) return;
          const exists = st.links.some((l) => (l.from === s.id && targetsOf(l).includes(other.id))
            || (l.from === other.id && targetsOf(l).includes(s.id)));
          if (!exists) {
            pushUndo('顺着回声连一张');
            st.links.push({ id: uid(), from: s.id, to: other.id, tone: undefined });
            drawLinks();
            persist();
            SND.linkTick();
          }
          flyTo(other, { zoom: 0.86 });
          toast('连上了 · 两张说得上是同一件事', 'ok', 3000);
        });
      },
    });
  }

  /* ---------- 关联面板：连线多了以后，别在画布上顺藤摸瓜 ---------- */
  function openRelations() {
    const live = st.stickers.filter((s) => !isArchived(s));
    const links = (st.links || []).filter((l) => byId(l.from));
    const targets = (l) => targetsOf(l).filter((id) => byId(id));
    const sel = byId(st.sel);
    const row = (o, extra = '') => `<button type="button" class="rel-row" data-rel="${o.id}">
        <i style="background:${PAPER_TINT[safePaper(o.paper)] || '#f6e6a4'}"></i>
        <span><b>${esc(logName(o, '一张纸'))}</b>${extra ? `<em>${esc(extra)}</em>` : ''}</span>
        ${icon('chevR', 12)}
      </button>`;

    let body = '';
    if (!sel) {
      // 没选纸：按"关系数"排个榜，谁是最热的枢纽一目了然
      const deg = new Map();
      links.forEach((l) => {
        deg.set(l.from, (deg.get(l.from) || 0) + 1);
        targets(l).forEach((id) => deg.set(id, (deg.get(id) || 0) + 1));
      });
      const top = live.filter((o) => deg.get(o.id)).sort((a, b) => deg.get(b.id) - deg.get(a.id)).slice(0, 8);
      body = top.length
        ? `<p class="hist-cap">没有选中哪一张。下面是关系最多的几张——点一张就能跳过去。</p>
           <div class="rel-grp">${top.map((o) => row(o, `${deg.get(o.id)} 条线`)).join('')}</div>`
        : `<p class="hist-cap">这块板子上还没有连线。选中一张纸再点这里，或者右键一张纸 →「连到另一张」。</p>`;
    } else {
      const out = [];
      const inn = [];
      links.forEach((l) => {
        const ts = targets(l);
        if (l.from === sel.id) ts.forEach((id) => { if (id !== sel.id) out.push({ id, l }); });
        if (ts.includes(sel.id) && l.from !== sel.id) inn.push({ id: l.from, l });
      });
      const seen = new Set([sel.id, ...out.map((x) => x.id), ...inn.map((x) => x.id)]);
      const second = [];
      [...out, ...inn].forEach(({ id }) => {
        links.forEach((l) => {
          const ts = targets(l);
          if (l.from === id) ts.forEach((x) => second.push(x));
          if (ts.includes(id)) second.push(l.from);
        });
      });
      const secondUniq = [...new Set(second)].filter((id) => !seen.has(id) && byId(id) && !isArchived(byId(id)));
      const grp = (title, list, hint) => (list.length
        ? `<div class="rel-grp"><h4>${title}<span>${list.length}</span></h4>
           ${list.map((x) => row(byId(x.id), x.l.label || hint)).join('')}</div>`
        : '');
      body = `<p class="hist-cap">「${esc(logName(sel, '这张纸'))}」的关系网。点名字就飞过去，画布不用自己找。</p>
        ${grp('它指向', out, '有连线')}
        ${grp('指向它', inn, '有连线')}
        ${grp('再隔一层', secondUniq.map((id) => ({ id, l: {} })), '隔一层')}
        ${(!out.length && !inn.length) ? `<p class="hint" style="margin:12px 0 0">这张还没有连接。右键它 →「连到另一张…」，或者先选中它再点这里的「连」。</p>` : ''}`;
    }

    openSheet({
      title: '关联',
      sub: sel ? `围绕「${logName(sel, '这张纸')}」` : '这块板子的关系网',
      body,
      onMount(sheet) {
        sheet.querySelectorAll('[data-rel]').forEach((b) => b.onclick = () => {
          const target = byId(b.dataset.rel);
          closeSheet(true);
          if (!target) return;
          setTimeout(() => flyTo(target, { zoom: 0.86 }), 80);
        });
      },
    });
  }

  /* ---------- 倒计时 / 纪念日 ---------- */
  function bindDay(el, s) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s.date || ''))) {
      s.date = addDays(todayISO(), 30);
      const inp = el.querySelector('[data-ddate]');
      if (inp) inp.value = s.date;
      persist();
    }
    const paint = () => {
      const info = dayInfo(s);
      const num = el.querySelector('[data-dnum]');
      const em = el.querySelector('.day-face em');
      const cap = el.querySelector('[data-dcap]');
      const face = el.querySelector('.day-face');
      if (!info) return;
      const since = s.mode === 'since';
      num.textContent = String(info.abs);
      em.textContent = info.abs === 0 ? '就是今天' : '天';
      cap.textContent = since ? `从 ${dayFmt(info.target)} 起` : `距离 ${dayFmt(info.target)}`;
      face.classList.toggle('late', !since && info.diff < 0);
    };
    el.querySelector('[data-dtitle]')?.addEventListener('input', (e) => {
      s.text = e.target.value;
      persist();
    });
    el.querySelectorAll('[data-dmode]').forEach((b) => b.addEventListener('click', (e) => {
      e.stopPropagation();
      pushUndo('切换倒数 / 正数');
      s.mode = b.dataset.dmode === 'since' ? 'since' : 'countdown';
      el.querySelectorAll('[data-dmode]').forEach((x) => x.classList.toggle('on', x === b));
      paint();
      persist();
      SND.tick();
    }));
    el.querySelector('[data-dannual]')?.addEventListener('change', (e) => {
      pushUndo('每年重复');
      s.annual = !!e.target.checked;
      paint();
      persist();
      SND.tick();
    });
    el.querySelector('[data-ddate]')?.addEventListener('change', (e) => {
      const v = e.target.value;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return;
      pushUndo('改了个日子');
      s.date = v;
      paint();
      persist();
      SND.stick(s.paper);
    });
    paint();
  }

  /* ---------- 迷你甘特 ---------- */
  function bindGantt(el, s) {
    if (!Array.isArray(s.tasks)) s.tasks = [];
    let fixed = false;
    s.tasks = s.tasks.map((t, i) => {
      const f = ganttTaskFix(t, i);
      if (f.from !== t.from || f.to !== t.to || f.id !== t.id) fixed = true;
      return f;
    });
    if (fixed) persist();

    const paintBars = () => {
      const rg = ganttRange(s.tasks.length ? s.tasks : [{ from: todayISO(), to: todayISO() }]);
      el.querySelectorAll('[data-gbar]').forEach((bar) => {
        const t = s.tasks.find((x) => x.id === bar.dataset.gbar);
        if (!t) return;
        const l = ganttPct(t.from, rg);
        const w = Math.max(1.6, ganttPct(t.to, rg) - l);
        bar.style.left = `${l.toFixed(2)}%`;
        bar.style.width = `${w.toFixed(2)}%`;
        bar.title = `${t.from} → ${t.to}`;
        const lab = el.querySelector(`[data-gr="${t.id}"] .g-lab`);
        if (lab) lab.textContent = t.text || '一段';
      });
      const today = el.querySelector('.g-today');
      if (today) {
        const pct = ((new Date().setHours(0, 0, 0, 0) - rg.lo) / rg.span) * 100;
        today.style.left = `${pct.toFixed(2)}%`;
      }
    };

    el.querySelector('[data-gtitle]')?.addEventListener('input', (e) => {
      s.text = e.target.value;
      persist();
    });

    const editRow = (task) => {
      if (!task) return;
      openSheet({
        title: '这一段',
        sub: '拖条能整体挪；拖右端改结束。想改细一点就在这里填。',
        narrow: true,
        body: `<label class="field"><span class="lab">做什么</span>
            <input class="input" id="gText" value="${esc(task.text || '')}" placeholder="一段事" data-autofocus></label>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:0 14px">
            <label class="field"><span class="lab">开始</span><input class="input" type="date" id="gFrom" value="${task.from}"></label>
            <label class="field"><span class="lab">结束</span><input class="input" type="date" id="gTo" value="${task.to}"></label>
          </div>`,
        footer: `<button type="button" class="btn ghost sm" data-gdel>删掉这段</button>
          <button type="button" class="btn sm" data-gok style="margin-left:auto">好</button>`,
        onMount(sheet) {
          const read = () => {
            const from = sheet.querySelector('#gFrom').value || task.from;
            let to = sheet.querySelector('#gTo').value || task.to;
            if (to < from) to = from;
            return { text: sheet.querySelector('#gText').value.trim(), from, to };
          };
          sheet.querySelector('[data-gok]').onclick = () => {
            const v = read();
            closeSheet(true);
            pushUndo('改一段工期');
            Object.assign(task, v);
            s.updatedAt = Date.now();
            paintBars();
            saveScroll();
            persist();
            ctx.rerender();
            SND.tick();
          };
          sheet.querySelector('[data-gdel]').onclick = () => {
            closeSheet(true);
            pushUndo('删掉一段工期');
            s.tasks = s.tasks.filter((x) => x.id !== task.id);
            saveScroll();
            persist();
            ctx.rerender();
          };
        },
      });
    };

    el.querySelectorAll('[data-gbar]').forEach((bar) => {
      const task = s.tasks.find((x) => x.id === bar.dataset.gbar);
      if (!task) return;
      bar.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        e.preventDefault();
        // 右端 10px = 改结束，其余地方 = 整体挪
        const edge = e.clientX > bar.getBoundingClientRect().right - 10;
        const track = bar.parentElement.getBoundingClientRect();
        const rg = ganttRange(s.tasks.length ? s.tasks : [task]);
        const perPx = rg.span / Math.max(1, track.width);
        const x0 = e.clientX;
        const f0 = task.from;
        const t0 = task.to;
        let moved = false;
        pushUndo(edge ? '改结束' : '挪一段工期');
        const mv = (ev) => {
          const dd = Math.round(((ev.clientX - x0) * perPx) / DUE_DAY);
          if (Math.abs(ev.clientX - x0) > 2) moved = true;
          if (!moved) return;
          if (edge) {
            const to = addDays(t0, dd);
            task.to = to < task.from ? task.from : to;
          } else {
            task.from = addDays(f0, dd);
            task.to = addDays(t0, dd);
            if (task.to < task.from) task.to = task.from;
          }
          paintBars();
        };
        const up = () => {
          window.removeEventListener('pointermove', mv);
          window.removeEventListener('pointerup', up);
          if (!moved) { st.undo.pop(); paintUndo(); return; }
          saveScroll();
          persist();
          scheduleDraw();
          SND.settle();
        };
        window.addEventListener('pointermove', mv);
        window.addEventListener('pointerup', up);
      });
      bar.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        e.preventDefault();
        editRow(task);
      });
    });

    el.querySelector('[data-gadd]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      pushUndo('加一段工期');
      const last = s.tasks[s.tasks.length - 1];
      const from = last ? addDays(last.to, 1) : todayISO();
      s.tasks.push({ id: uid(), text: '', from, to: addDays(from, 3) });
      saveScroll();
      persist();
      ctx.rerender();
      SND.tick();
    });

    paintBars();
  }

  /* ---------- 时间锁 / 复习 / 镇纸 / 撕成两半 ---------- */
  function setTimeLock(s, hours) {
    pushUndo(hours ? '锁住这张纸' : '提前解锁');
    if (hours) s.lockUntil = Date.now() + hours * 3600e3;
    else delete s.lockUntil;
    s.updatedAt = Date.now();
    persist();
    ctx.rerender();
    SND.latch();
    toast(hours ? `锁住了：${LOCK_PRESETS.find((p) => p.h === hours)?.t || hours + ' 小时'}内改不了` : '提前解锁了');
  }

  /* ---------- 边注 ----------
     右边距上的一条小注，挂在正文的某一行旁边；点一下摊开，再点收回去。 */
  function toggleMargin(hit) {
    const host = hit.closest('.stk-marg');
    if (!host) return;
    const was = host.classList.contains('open');
    root.querySelectorAll('.stk-marg.open').forEach((m) => m.classList.remove('open'));
    if (!was) host.classList.add('open');
    SND.tick();
  }

  function openMarginEditor(s) {
    const lines = marginLines(s);
    if (!lines.length) { toast('这张纸上还没写字', 'err'); return; }
    // 正在写的时候，默认挂到光标所在的那一行
    let cur = 0;
    const ae = document.activeElement;
    const el = els.get(s.id);
    if (ae && el && el.contains(ae) && typeof ae.selectionStart === 'number' && ae.tagName === 'TEXTAREA') {
      cur = String(ae.value).slice(0, ae.selectionStart).split('\n').length - 1;
    }
    cur = clamp(cur, 0, lines.length - 1);
    const at = (line) => (Array.isArray(s.margins) ? s.margins.find((m) => m.line === line) : null);
    const first = at(cur);
    openSheet({
      title: first ? '改这条旁批' : '右边挂一条旁批',
      sub: '像真纸页边上的那行小字，跟着正文某一行走',
      narrow: true,
      body: `<label class="field"><span class="lab">挂在哪一行</span>
          <select class="input" id="mgLine">${lines.map((t, i) => `<option value="${i}"${i === cur ? ' selected' : ''}>第 ${i + 1} 行 · ${esc(String(t).slice(0, 14) || '（空行）')}</option>`).join('')}</select>
        </label>
        <label class="field" style="margin-top:10px"><span class="lab">这条旁批</span>
          <textarea class="input" id="mgText" rows="3" maxlength="120" placeholder="写在页边的那句话…">${esc(first ? first.text : '')}</textarea>
        </label>`,
      footer: `<button type="button" class="btn ghost sm" data-mgc>取消</button>
        ${first ? '<button type="button" class="btn ghost sm" data-mgdel>拆掉这条</button>' : ''}
        <button type="button" class="btn sm" data-mgok style="margin-left:auto">${first ? '改掉' : '挂上'}</button>`,
      onMount(sheet) {
        const sel = sheet.querySelector('#mgLine');
        const ta = sheet.querySelector('#mgText');
        sel.onchange = () => {
          const m = at(Number(sel.value) || 0);
          ta.value = m ? m.text : '';
          sheet.querySelector('[data-mgok]').textContent = m ? '改掉' : '挂上';
          const del = sheet.querySelector('[data-mgdel]');
          if (del) del.hidden = !m;
        };
        const commit = () => {
          const line = clamp(Number(sel.value) || 0, 0, lines.length - 1);
          const text = String(ta.value || '').trim().slice(0, 120);
          if (!text) { toast('还没写东西', 'err'); return; }
          closeSheet(true);
          pushUndo(at(line) ? '改旁批' : '挂一条旁批');
          s.margins = (Array.isArray(s.margins) ? s.margins : []).filter((m) => m.line !== line);
          s.margins.push({ id: uid(), line, text, at: Date.now() });
          s.updatedAt = Date.now();
          saveScroll();
          persist();
          ctx.rerender();
          SND.tick();
          toast('挂在右边了 · 点那条小注展开', 'ok', 3000);
        };
        sheet.querySelector('[data-mgok]').onclick = commit;
        sheet.querySelector('[data-mgc]').onclick = () => closeSheet(true);
        sheet.querySelector('[data-mgdel]')?.addEventListener('click', () => {
          const line = clamp(Number(sel.value) || 0, 0, lines.length - 1);
          closeSheet(true);
          pushUndo('拆掉旁批');
          s.margins = (s.margins || []).filter((m) => m.line !== line);
          if (!s.margins.length) delete s.margins;
          s.updatedAt = Date.now();
          saveScroll();
          persist();
          ctx.rerender();
          SND.tear(0.2);
          toast('这条旁批拆掉了');
        });
        setTimeout(() => ta.focus(), 80);
      },
    });
  }

  /* ---------- 落款 ----------
     手写一次，存成一条 path（几百个字符）；之后每张纸按一下就签上。 */
  function signMetrics(sg) {
    // 高度按 44px 左右，宽度封顶 170px：写得扁的签名不会拉成一条长龙
    const k = Math.min(44 / Math.max(1, sg.h), 170 / Math.max(1, sg.w), 0.6);
    const W = Math.max(36, Math.round(sg.w * k));
    const H = Math.max(16, Math.round(sg.h * k));
    return { W, H, k };
  }

  function applySign(s) {
    const sg = loadSignature();
    if (!sg) { openSignEditor(s); return; }
    const { W, H, k } = signMetrics(sg);
    pushUndo('落款');
    s.sign = {
      d: sg.d, w: sg.w, h: sg.h, k,
      x: Math.max(6, Math.min(Math.round(s.w - W - 14), Math.max(6, s.w - W - 6))),
      y: Math.max(6, Math.round(s.h - H - 10)),
      at: Date.now(),
    };
    s.updatedAt = Date.now();
    saveScroll();
    persist();
    ctx.rerender();
    SND.pageTurn();
    toast('签上了');
  }

  function clearSign(s) {
    if (!s.sign) return;
    pushUndo('擦掉落款');
    delete s.sign;
    s.updatedAt = Date.now();
    saveScroll();
    persist();
    ctx.rerender();
    SND.tear(0.2);
    toast('落款擦掉了');
  }

  function openSignEditor(s) {
    openSheet({
      title: '写个落款',
      sub: '写一次，之后每张纸都能按上；写得随意一点更像手写',
      narrow: true,
      body: `<div class="sign-pad" data-pad><canvas data-cv></canvas>
          <span class="sign-hint">在这里写你的名字 / 缩写</span></div>`,
      footer: `<button type="button" class="btn ghost sm" data-signclear>清掉</button>
        <button type="button" class="btn sm" data-signok style="margin-left:auto">就用这个</button>`,
      onMount(sheet) {
        const pad = sheet.querySelector('[data-pad]');
        const cv = sheet.querySelector('[data-cv]');
        const dpr = Math.min(3, window.devicePixelRatio || 1);
        let W = 1;
        let H = 1;
        let strokes = [];
        let cur = null;
        const fit = () => {
          const r = pad.getBoundingClientRect();
          W = Math.max(120, Math.round(r.width));
          H = Math.max(80, Math.round(r.height));
          cv.width = Math.round(W * dpr);
          cv.height = Math.round(H * dpr);
          redraw();
        };
        const redraw = () => {
          const g = cv.getContext('2d');
          if (!g) return;
          g.setTransform(dpr, 0, 0, dpr, 0, 0);
          g.clearRect(0, 0, W, H);
          g.strokeStyle = '#241f19';
          g.fillStyle = '#241f19';
          g.lineWidth = 2;
          g.lineCap = 'round';
          g.lineJoin = 'round';
          strokes.forEach((st) => {
            if (st.length === 1) {
              g.beginPath();
              g.arc(st[0][0], st[0][1], 1.1, 0, Math.PI * 2);
              g.fill();
              return;
            }
            g.beginPath();
            g.moveTo(st[0][0], st[0][1]);
            for (let i = 1; i < st.length - 1; i += 1) {
              const mx = (st[i][0] + st[i + 1][0]) / 2;
              const my = (st[i][1] + st[i + 1][1]) / 2;
              g.quadraticCurveTo(st[i][0], st[i][1], mx, my);
            }
            const n = st.length - 1;
            g.lineTo(st[n][0], st[n][1]);
            g.stroke();
          });
        };
        const at = (e) => {
          const r = cv.getBoundingClientRect();
          return [e.clientX - r.left, e.clientY - r.top];
        };
        pad.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          try { pad.setPointerCapture(e.pointerId); } catch (err) { /* 合成事件 */ }
          cur = [at(e)];
          strokes.push(cur);
          redraw();
          SND.tap?.(0.02);
        });
        pad.addEventListener('pointermove', (e) => {
          if (!cur) return;
          const p = at(e);
          const last = cur[cur.length - 1];
          if (Math.hypot(p[0] - last[0], p[1] - last[1]) < 1.1) return;
          cur.push(p);
          redraw();
        });
        const stop = () => { cur = null; };
        pad.addEventListener('pointerup', stop);
        pad.addEventListener('pointercancel', stop);
        pad.addEventListener('pointerleave', stop);
        sheet.querySelector('[data-signclear]').onclick = () => {
          strokes = [];
          cur = null;
          redraw();
        };
        sheet.querySelector('[data-signok]').onclick = () => {
          const pts = strokes.flat();
          if (pts.length < 4) { toast('还没写呢', 'err'); return; }
          let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
          pts.forEach(([x, y]) => {
            x0 = Math.min(x0, x); y0 = Math.min(y0, y);
            x1 = Math.max(x1, x); y1 = Math.max(y1, y);
          });
          const bw = Math.max(10, x1 - x0);
          const bh = Math.max(10, y1 - y0);
          const sc = 100 / bh;
          const ox = x0 - 5;
          const oy = y0 - 5;
          const fx = (v) => ((v - ox) * sc).toFixed(1);
          const fy = (v) => ((v - oy) * sc).toFixed(1);
          const d = strokes.map((st) => {
            if (st.length === 1) return `M${fx(st[0][0])} ${fy(st[0][1])}l.1 0`;
            let out = `M${fx(st[0][0])} ${fy(st[0][1])}`;
            for (let i = 1; i < st.length - 1; i += 1) {
              out += `Q${fx(st[i][0])} ${fy(st[i][1])} ${fx((st[i][0] + st[i + 1][0]) / 2)} ${fy((st[i][1] + st[i + 1][1]) / 2)}`;
            }
            const n = st.length - 1;
            out += `L${fx(st[n][0])} ${fy(st[n][1])}`;
            return out;
          }).join('');
          const sg = { d, w: Math.round(bw * sc) + 10, h: 110 };
          saveSignature(sg);
          closeSheet(true);
          setTimeout(() => applySign(s), 90);
        };
        requestAnimationFrame(fit);
      },
    });
  }

  /* ---------- 折角：掀开 / 折回 ----------
     折面是一块真的 3D 平面（CSS 3D 绕折痕转），开合交给 transition，全程 GPU。 */
  function closeFlap(el) {
    if (el && el.classList.contains('flap-open')) el.classList.remove('flap-open');
  }

  function closeAllFlaps() {
    els.forEach((el) => closeFlap(el));
    st.flapOpen = null;
  }

  /* ---------- 折角暗记 ----------
     真纸上折一个角，把一句话压在下面；想看就掀开，看完折回去。
     这句话不进导出、不进分享页、不进远看模式——它只在这张纸上。 */
  function toggleFlap(s, el) {
    const open = el.classList.contains('flap-open');
    closeAllFlaps();
    if (open) { SND.tick(); return; }
    el.classList.add('flap-open');
    st.flapOpen = s.id;
    SND.tick();
    setTimeout(() => SND.pageTurn?.(), 90);
  }

  function openFlapEditor(s) {
    const cur = (s.flap && s.flap.t) || '';
    let tmpFold = false;
    openSheet({
      title: cur ? '改折角里那句' : '折一角，藏一句话',
      sub: '把这一角折起来，那句话就压在下面了',
      narrow: true,
      body: `<p class="hist-cap">真纸怎么折就怎么折：纸角折过来，字写在折过来那一小角上；
        再折回去字就朝下、看不见了——点纸角那一折才读得到。
        它不进导出、不进分享页，也不进远看模式。</p>
        <label class="field" style="margin:10px 0 0"><span class="lab">折角里那句</span>
          <textarea class="input" id="flapT" rows="3" maxlength="90" data-autofocus
            placeholder="只有自己知道的那句…">${esc(cur)}</textarea></label>
        <label class="field" style="margin:12px 0 0">
          <span class="lab">折角大小 <b id="flapSv" style="font-weight:400;color:var(--ink-3)">按字算</b></span>
          <input type="range" id="flapS" min="0.7" max="1.6" step="0.05"
            value="${Number(s.flap && s.flap.scale) || 1}" style="width:100%">
          <span class="hist-cap" style="margin:4px 0 0">默认跟着字数长：字越多折角越大；想再大 / 小一点就拖这里。</span>
        </label>`,
      footer: `${cur ? '<button type="button" class="btn ghost sm" data-flapdel>连折角一起展开</button>' : ''}
        <button type="button" class="btn sm" data-flapsave style="margin-left:auto">${cur ? '改掉' : '折起来'}</button>`,
      onMount(sheet) {
        const ta = sheet.querySelector('#flapT');
        const rg = sheet.querySelector('#flapS');
        const lab = sheet.querySelector('#flapSv');
        /* 边写边看：字和折角大小实时跟着变，不用存了才知道多大。
           第一次折的时候纸上还没有折角，就临时插一个（取消时拆掉）。 */
        const ensureFold = (t, k) => {
          const el = els.get(s.id);
          if (!el) return null;
          const front = el.querySelector('.stk-front');
          let fo = el.querySelector('.stk-fold');
          if (!fo && t && front) {
            const tmp = document.createElement('div');
            tmp.innerHTML = flapHtml({ ...s, flap: { t, at: 0 } });
            fo = tmp.firstElementChild;
            front.appendChild(fo);
            front.classList.add('has-fold');
            tmpFold = true;
          }
          return fo;
        };
        const preview = () => {
          const t = String(ta.value || '').trim();
          const k = Number(rg.value) || 1;
          lab.textContent = Math.abs(k - 1) < 0.03 ? '按字算' : `×${k.toFixed(2)}`;
          const fo = ensureFold(t, k);
          if (!fo || !t) return;
          const el = els.get(s.id);
          const F = foldSizeFor(t, s.w, s.h, k);
          fo.style.setProperty('--F', `${F}px`);
          fo.style.setProperty('--fk', String(flapFk(t)));
          el.querySelector('.stk-front')?.style.setProperty('--F', `${F}px`);
          const ff = fo.querySelector('.ff-in');
          if (ff && ff.textContent !== t) ff.textContent = t;
        };
        ta.addEventListener('input', preview);
        rg.addEventListener('input', preview);
        const commit = () => {
          const t = String(ta.value || '').trim().slice(0, 90);
          if (!t) { toast('还没写东西', 'err'); return; }
          closeSheet(true);
          pushUndo(cur ? '改折角里那句' : '折角藏话');
          const scale = Number(rg.value) || 1;
          s.flap = {
            t,
            at: (s.flap && s.flap.at) || Date.now(),
            ...(Math.abs(scale - 1) < 0.03 ? {} : { scale }),
          };
          s.updatedAt = Date.now();
          saveScroll();
          persist();
          tmpFold = false;
          ctx.rerender();
          SND.tick();
          toast('折好了 · 折过来那一角上写着，点它才看得见', 'ok', 3200);
        };
        sheet.querySelector('[data-flapsave]').onclick = commit;
        ta.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); commit(); }
        });
        sheet.querySelector('[data-flapdel]')?.addEventListener('click', () => {
          closeSheet(true);
          pushUndo('展开折角');
          delete s.flap;
          s.updatedAt = Date.now();
          saveScroll();
          persist();
          ctx.rerender();
          SND.pageTurn?.();
          toast('展开成一张平纸了');
        });
      },
      onClose() {
        if (!tmpFold) return;
        const el = els.get(s.id);
        el?.querySelector('.stk-fold[data-fold]')?.remove();
        el?.querySelector('.stk-front')?.classList.remove('has-fold');
        tmpFold = false;
      },
    });
  }

  function openLockSheet(s) {
    const locked = isTimeLocked(s);
    const left = lockLabel(s);
    openSheet({
      title: '时间锁',
      sub: locked ? `现在是：${left}` : '锁住之后，到期之前改不了',
      narrow: true,
      body: `<p class="hist-cap">给冲动按下暂停：锁住期间双击不进编辑、勾选也不响应；
        真改了主意只能<b>撕掉重写</b>——撕掉会留在改动记录里，看得见你反悔过。</p>
        <div class="ord-act">
          ${LOCK_PRESETS.map((p) => `<button type="button" class="tool-btn" data-lk="${p.h}">
            ${icon('lock', 15)}<b>锁 ${p.t}</b><span>${esc(p.d)}</span></button>`).join('')}
          ${locked ? `<button type="button" class="tool-btn danger" data-lk="0">
            ${icon('unlock', 15)}<b>提前解锁</b><span>算了，我要现在改</span></button>` : ''}
        </div>`,
      onMount(sheet) {
        sheet.querySelectorAll('[data-lk]').forEach((b) => b.onclick = () => {
          const h = Number(b.dataset.lk);
          closeSheet(true);
          setTimeout(() => setTimeLock(s, h), 80);
        });
      },
    });
  }

  function advanceReview(s) {
    if (!s.review) s.review = { on: true, step: 0, count: 0, next: todayISO() };
    pushUndo('复习了一次');
    s.review.on = true;
    s.review.count = (Number(s.review.count) || 0) + 1;
    const step = Math.min(REVIEW_STEPS.length - 1, Number(s.review.step) || 0);
    s.review.next = addDays(todayISO(), REVIEW_STEPS[step]);
    s.review.step = Math.min(REVIEW_STEPS.length - 1, step + 1);
    s.updatedAt = Date.now();
    saveScroll();
    persist();
    ctx.rerender();
    SND.tick();
    toast(`第 ${s.review.count} 次复习 · 下次 ${String(s.review.next).slice(5).replace('-', '.')}`, 'ok');
  }

  function toggleReview(s) {
    pushUndo(s.review && s.review.on ? '取消复习' : '标记为要复习');
    if (s.review && s.review.on) {
      s.review.on = false;
      toast('不再提醒复习');
    } else {
      s.review = { on: true, step: 0, count: Number(s.review?.count) || 0, next: todayISO() };
      toast('挂上了：到期那天纸角会亮一下，点一下算复习', 'ok', 3200);
    }
    s.updatedAt = Date.now();
    persist();
    ctx.rerender();
    SND.tick();
  }

  function toggleHeavy(s) {
    pushUndo(s.heavy ? '恢复重量' : '压上镇纸');
    s.heavy = !s.heavy;
    s.updatedAt = Date.now();
    persist();
    ctx.rerender();
    SND.settle();
    toast(s.heavy ? '压上镇纸：这张更稳、更压得住' : '拿掉镇纸，轻了');
  }

  /** 从中间撕成两半：文字按比例断开，各带走一半，撕口起毛 */
  function splitSticker(s) {
    const text = String(s.text || '');
    if (!text.trim()) { toast('这张是空的，撕开也没内容'); return; }
    let cut = Math.max(1, Math.round(text.length * 0.5));
    for (let d = 0; d < 14; d++) {
      const a = cut - d;
      const b = cut + d;
      if (text[a] && /[\s，。！？；：、,.!?;:]/.test(text[a])) { cut = a + 1; break; }
      if (text[b] && /[\s，。！？；：、,.!?;:]/.test(text[b])) { cut = b + 1; break; }
    }
    const pair = uid();
    const half = Math.max(70, Math.floor((s.w - 8) / 2));
    pushUndo('撕成两半');
    const left = { ...s, id: uid(), text: text.slice(0, cut), w: half, x: s.x, edge: 'torn', pair, side: 'l' };
    const right = { ...s, id: uid(), text: text.slice(cut), w: half, x: s.x + half + 8, y: s.y, edge: 'torn', pair, side: 'r', z: (s.z || 1) + 1 };
    st.stickers = st.stickers.filter((x) => x.id !== s.id);
    st.stickers.push(left, right);
    st.links.forEach((l) => {
      if (l.from === s.id) l.from = right.id;
      if (l.to === s.id) l.to = right.id;
      if (Array.isArray(l.tos)) l.tos = l.tos.map((t) => (t === s.id ? right.id : t));
    });
    st.sel = right.id;
    st.multi = new Set();
    saveScroll();
    persist();
    ctx.rerender();
    SND.tear(0.42);
    setTimeout(() => {
      [left, right].forEach((x, i) => {
        const el = els.get(x.id);
        if (!el) return;
        el.classList.add('tear-apart');
        el.style.setProperty('--tx', i ? '14px' : '-14px');
        setTimeout(() => el.classList.remove('tear-apart'), 460);
      });
    }, 40);
    toast('撕成两半 · 靠在一起会自己拼回去');
  }

  /** 拼回去：两半贴到一起（或菜单里点一下），文字接回一张 */
  function mergeHalves(s, force = false) {
    if (!s.pair) return false;
    const other = st.stickers.find((x) => x.pair === s.pair && x.id !== s.id);
    if (!other) return false;
    if (!force) {
      const gap = other.x > s.x ? other.x - (s.x + s.w) : s.x - (other.x + other.w);
      if (Math.abs(gap) > 18 || Math.abs(other.y - s.y) > 26) return false;
    }
    const left = s.side === 'l' ? s : other;
    const right = s.side === 'l' ? other : s;
    const merged = {
      ...left,
      id: uid(),
      text: `${left.text || ''}${right.text || ''}`,
      w: Math.min(1200, left.w + right.w + 8),
      x: Math.min(left.x, right.x),
      y: left.y,
      z: Math.max(left.z || 1, right.z || 1),
    };
    delete merged.pair;
    delete merged.side;
    if (merged.edge === 'torn') merged.edge = 'round';
    pushUndo('拼回原样');
    st.stickers = st.stickers.filter((x) => x.id !== left.id && x.id !== right.id);
    st.stickers.push(merged);
    st.links.forEach((l) => {
      if (l.from === left.id || l.from === right.id) l.from = merged.id;
      if (l.to === left.id || l.to === right.id) l.to = merged.id;
      if (Array.isArray(l.tos)) l.tos = l.tos.map((t) => (t === left.id || t === right.id ? merged.id : t));
    });
    st.sel = merged.id;
    st.multi = new Set();
    saveScroll();
    persist();
    ctx.rerender();
    SND.stick(merged.paper);
    toast('拼回原样了');
    return true;
  }

  /** 论证提纲：带语气的连线按"谁 → 怎么 → 谁"整理成一段 Markdown */
  function exportOutline() {
    const links = st.links.filter((l) => l.tone && byId(l.from));
    if (!links.length) { toast('还没有带语气的连线：右键一条线 →「这条线表示」', 'err', 3600); return; }
    const nameOf = (id) => logName(byId(id), '一张纸');
    const out = ['# 论证提纲', ''];
    const byFrom = new Map();
    links.forEach((l) => targetsOf(l).forEach((t) => {
      if (!byId(t)) return;
      if (!byFrom.has(l.from)) byFrom.set(l.from, []);
      byFrom.get(l.from).push({ t, tone: l.tone, label: l.label });
    }));
    byFrom.forEach((list, from) => {
      out.push(`## ${nameOf(from)}`);
      list.forEach(({ t, tone, label }) => {
        const k = LINK_TONES.find((x) => x.id === tone);
        out.push(`- **${k ? k.label : '关联'}**${label ? `（${label}）` : ''} → ${nameOf(t)}`);
      });
      out.push('');
    });
    const text = out.join('\n');
    window.__lastOutline = text;   // 给自动化留个把手
    copyText(text, '提纲已复制到剪贴板');
  }

  const openTagEditor = (s) => {
    const all = [...new Set(st.stickers.flatMap((x) => tagsOf(x)))].sort((a, b) => a.localeCompare(b, 'zh'));
    const cur = new Set(tagsOf(s));
    openSheet({
      title: '标签',
      sub: `给「${logName(s)}」挂几个词`,
      narrow: true,
      body: `<p class="hist-cap">标签可以跨纸复用：输入过的会自动出现在下一次的候选里，搜索里也能按标签筛。</p>
        <div class="tag-pick">${all.length ? all.map((t) => `<button type="button" class="tag-chip${cur.has(t) ? ' on' : ''}" data-tag="${esc(t)}">#${esc(t)}</button>`).join('')
        : '<p class="hint" style="margin:0 0 4px">这块板子上还没有别的标签。</p>'}</div>
        <label class="field" style="margin:12px 0 0"><span class="lab">新标签</span>
          <input class="input" id="tagNew" placeholder="旅行 / 待办 / 引用…" maxlength="12" data-autofocus></label>`,
      footer: `<button type="button" class="btn ghost sm" data-tagc>取消</button>
        <button type="button" class="btn sm" data-tagok style="margin-left:auto">就这些</button>`,
      onMount(sheet) {
        sheet.querySelectorAll('[data-tag]').forEach((b) => b.onclick = () => {
          const t = b.dataset.tag;
          if (cur.has(t)) cur.delete(t); else cur.add(t);
          b.classList.toggle('on', cur.has(t));
          SND.tap(0.015);
        });
        const input = sheet.querySelector('#tagNew');
        const commit = () => {
          const t = safeTag(input.value);
          if (t) cur.add(t);
          closeSheet(true);
          pushUndo('贴标签');
          s.tags = [...cur];
          s.updatedAt = Date.now();
          saveScroll();
          persist();
          ctx.rerender();
          toast(cur.size ? `挂了 ${cur.size} 个标签` : '标签清空了');
        };
        sheet.querySelector('[data-tagok]').onclick = commit;
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') { e.preventDefault(); commit(); }
        });
        sheet.querySelector('[data-tagc]').onclick = () => closeSheet(true);
      },
    });
  };

  const openRules = () => {
    const rules = () => (Array.isArray(st.rules) ? st.rules : (st.rules = []));
    const paint = (sheet) => {
      const list = sheet.querySelector('#ruleList');
      list.innerHTML = rules().length ? rules().map((r) => `<div class="rule-row" data-rule="${r.id}">
          <span class="rr-kw">含「${esc(r.kw)}」</span>
          <span class="rr-arrow">→</span>
          <span class="rr-to">放进「${esc(r.group)}」</span>
          <button type="button" class="rr-x" data-rx="${r.id}" title="删掉这条">×</button>
        </div>`).join('') : '<p class="hint" style="margin:0">还没有规则。写一条，之后贴进来的纸就会自动归位。</p>';
      list.querySelectorAll('[data-rx]').forEach((b) => b.onclick = () => {
        pushUndo('删掉归类规则');
        st.rules = rules().filter((r) => r.id !== b.dataset.rx);
        paint(sheet);
        persist();
        SND.tap(0.02);
      });
    };
    openSheet({
      title: '自动归类',
      sub: '新贴的纸按关键词自己走进分组',
      body: `<p class="hist-cap">规则只影响之后贴进来的纸，不会挪动已经在板上的东西。分组的框会自动长到刚好装下。</p>
        <div class="rule-list" id="ruleList"></div>
        <div class="rule-add">
          <input class="input" id="ruleKw" placeholder="关键词，比如 会议" maxlength="16">
          <span>→</span>
          <input class="input" id="ruleGroup" placeholder="分组名，比如 工作" maxlength="16">
          <button type="button" class="btn sm" id="ruleAdd">加一条</button>
        </div>`,
      onMount(sheet) {
        paint(sheet);
        sheet.querySelector('#ruleAdd').onclick = () => {
          const kw = sheet.querySelector('#ruleKw').value.trim();
          const group = sheet.querySelector('#ruleGroup').value.trim() || '自动归类';
          if (!kw) { toast('先写一个关键词'); return; }
          pushUndo('加归类规则');
          rules().push({ id: uid(), kw, group });
          sheet.querySelector('#ruleKw').value = '';
          sheet.querySelector('#ruleGroup').value = '';
          paint(sheet);
          persist();
          SND.tick();
          toast(`以后含「${kw}」的纸会进「${group}」`);
        };
      },
    });
  };

  view.addEventListener('pointermove', (e) => {
    if (!eraserRing || !st.eraser) return;
    const wr = bw.getBoundingClientRect();
    eraserRing.style.left = `${Math.round(e.clientX - wr.left)}px`;
    eraserRing.style.top = `${Math.round(e.clientY - wr.top)}px`;
    eraserRing.classList.add('on');
  }, { passive: true });
  view.addEventListener('pointerleave', () => { if (eraserRing) eraserRing.classList.remove('on'); });
  bw.addEventListener('pointerleave', () => { if (eraserRing) eraserRing.classList.remove('on'); });

  /* ---------- 板内搜索 ---------- */
  const searchEl = root.querySelector('#bSearchBar');
  const searchQ = root.querySelector('#bSearchQ');
  const searchN = root.querySelector('#bSearchN');
  let searchHits = [];
  let searchAt = -1;

  const passFilter = (s) => {
    const f = st.filter || 'all';
    if (f === 'stamp') return (s.stamps || []).length > 0;
    if (f === 'note') return !!(s.note && s.note.trim());
    if (f === 'todo') return s.kind === 'todo' || Array.isArray(s.items);
    if (f === 'due') return !!dueInfo(s);
    if (f === 'today') {
      const d = new Date(s.updatedAt || s.createdAt || 0);
      return d.toDateString() === new Date().toDateString();
    }
    return true;
  };

  const hayOf = (s) => [
    s.text, s.sub, s.title, s.note, s.lang,
    (s.items || []).map((i) => i.text).join(' '),
    (s.rows || []).map((r) => r.join(' ')).join(' '),
    (s.stamps || []).map((o) => o.text).join(' '),
    (s.tags || []).map((t) => `#${t} ${t}`).join(' '),
  ].filter(Boolean).join(' ').toLowerCase();

  const runSearch = (raw) => {
    const t = String(raw || '').trim().toLowerCase();
    els.forEach((el) => el.classList.remove('hit', 'dim'));
    searchHits = [];
    const tag = st.tagFilter || '';
    if (!t && (st.filter || 'all') === 'all' && !tag) { searchN.textContent = ''; return; }
    st.stickers.forEach((s) => {
      if (isArchived(s)) return;
      if (!passFilter(s)) return;
      if (tag && !tagsOf(s).includes(tag)) return;
      if (t && !hayOf(s).includes(t)) return;
      searchHits.push(s.id);
    });
    const set = new Set(searchHits);
    els.forEach((el, id) => el.classList.add(set.has(id) ? 'hit' : 'dim'));
    searchN.textContent = searchHits.length ? `${searchHits.length} 张` : '没找到';
  };

  const gotoHit = (step) => {
    if (!searchHits.length) return;
    searchAt = (searchAt + step + searchHits.length) % searchHits.length;
    const s = byId(searchHits[searchAt]);
    if (!s) return;
    const box = rectOf(s);
    animateView(st.zoom,
      (box.x + box.w / 2) * st.zoom - view.clientWidth / 2,
      (box.y + box.h / 2) * st.zoom - view.clientHeight / 2, 280);
  };

  const paintTagFilter = () => {
    const host = root.querySelector('#bsTags');
    if (!host) return;
    const tags = [...new Set(st.stickers.filter((s) => !isArchived(s)).flatMap((s) => tagsOf(s)))].sort((a, b) => a.localeCompare(b, 'zh'));
    host.hidden = !tags.length;
    host.innerHTML = tags.slice(0, 14).map((t) =>
      `<button type="button" class="bs-chip tag${st.tagFilter === t ? ' on' : ''}" data-tagf="${esc(t)}">#${esc(t)}</button>`).join('');
    host.querySelectorAll('[data-tagf]').forEach((b) => b.onclick = () => {
      st.tagFilter = st.tagFilter === b.dataset.tagf ? '' : b.dataset.tagf;
      paintTagFilter();
      runSearch(searchQ.value);
      SND.tap(0.02);
    });
  };

  const openSearch = () => {
    searchEl.hidden = false;
    paintTagFilter();
    searchQ.focus();
    searchQ.select();
  };
  const closeSearch = () => {
    searchEl.hidden = true;
    searchQ.value = '';
    const rp = root.querySelector('#bsRep');
    if (rp) rp.hidden = true;
    const rt = root.querySelector('#bRepToggle');
    if (rt) rt.classList.remove('on');
    st.filter = 'all';
    st.tagFilter = '';
    paintTagFilter();
    root.querySelectorAll('[data-bs]').forEach((x) => x.classList.toggle('on', x.dataset.bs === 'all'));
    runSearch('');
    searchAt = -1;
  };
  root.querySelector('#bSearch').onclick = () => { if (searchEl.hidden) openSearch(); else closeSearch(); };
  root.querySelector('#bSearchX').onclick = closeSearch;
  root.querySelectorAll('[data-bs]').forEach((b) => {
    b.onclick = () => {
      st.filter = b.dataset.bs;
      root.querySelectorAll('[data-bs]').forEach((x) => x.classList.toggle('on', x === b));
      searchEl.hidden = false;
      runSearch(searchQ.value);
      SND.tap(0.02);
    };
  });
  searchQ.addEventListener('input', () => { searchAt = -1; runSearch(searchQ.value); });
  searchQ.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); closeSearch(); }
    else if (e.key === 'Enter') { e.preventDefault(); gotoHit(e.shiftKey ? -1 : 1); }
  });

  /* ---------- 找到之后就地换掉 ---------- */
  const repEl = root.querySelector('#bsRep');
  const repQ = root.querySelector('#bRepQ');
  const repToggle = root.querySelector('#bRepToggle');

  /** 换一张纸里所有能写字的地方，返回换了几处 */
  const replaceIn = (s, from, to) => {
    let n = 0;
    const swap = (v) => {
      if (typeof v !== 'string' || !v) return v;
      const parts = v.split(from);
      if (parts.length < 2) return v;
      n += parts.length - 1;
      return parts.join(to);
    };
    ['text', 'sub', 'title', 'note', 'lang'].forEach((k) => {
      if (typeof s[k] === 'string') s[k] = swap(s[k]);
    });
    if (Array.isArray(s.items)) s.items.forEach((it) => { it.text = swap(it.text); });
    if (Array.isArray(s.rows)) s.rows = s.rows.map((r) => r.map((c) => swap(c)));
    if (Array.isArray(s.stamps)) s.stamps.forEach((o) => { o.text = swap(o.text); o.sub = swap(o.sub); });
    if (n) s.updatedAt = Date.now();
    return n;
  };

  const doReplace = (all) => {
    const from = String(searchQ.value || '').trim();
    const to = repQ.value;
    if (!from) { toast('先在上面写要找的字'); searchQ.focus(); return; }
    if (from === to) { toast('新旧一样，没什么可换的'); return; }
    let targets = [];
    if (all) targets = searchHits.map(byId).filter(Boolean);
    else {
      const cur = searchHits.length ? searchHits[Math.min(searchHits.length - 1, Math.max(0, searchAt))] : st.sel;
      const s = byId(cur);
      if (s) targets = [s];
    }
    if (!targets.length) { toast('没有匹配的纸'); return; }
    pushUndo('替换文字');
    let n = 0;
    let m = 0;
    targets.forEach((s) => {
      const k = replaceIn(s, from, to);
      if (k) { n += k; m += 1; }
    });
    if (!n) { st.undo.pop(); paintUndo(); toast('这几张里没有要找的字'); return; }
    saveScroll();
    persist();
    ctx.rerender();
    toast(`替换了 ${m} 张里的 ${n} 处`);
  };

  if (repToggle) repToggle.onclick = () => {
    repEl.hidden = !repEl.hidden;
    repToggle.classList.toggle('on', !repEl.hidden);
    if (!repEl.hidden) {
      repQ.value = repQ.value || '';
      repQ.focus();
    }
  };
  if (repQ) repQ.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); repEl.hidden = true; repToggle.classList.remove('on'); }
    else if (e.key === 'Enter') { e.preventDefault(); doReplace(!e.shiftKey); }
  });
  const repAll = root.querySelector('#bRepAll');
  const repOne = root.querySelector('#bRepOne');
  if (repAll) repAll.onclick = () => doReplace(true);
  if (repOne) repOne.onclick = () => doReplace(false);

  /* ---------- 导出 PNG ---------- */
  const loadImage = (src) => new Promise((res) => {
    const im = new Image();
    im.onload = () => res(im);
    im.onerror = () => res(null);
    im.src = src;
  });

  const wrapText = (g, text, maxW) => {
    const out = [];
    String(text || '').split('\n').forEach((para) => {
      if (!para) { out.push(''); return; }
      let line = '';
      for (const ch of para) {
        const test = line + ch;
        if (g.measureText(test).width > maxW && line) { out.push(line); line = ch; }
        else line = test;
      }
      out.push(line);
    });
    return out;
  };

  const exportPng = async (only = null) => {
    const pick = only && only.length ? st.stickers.filter((s) => only.includes(s.id)) : st.stickers;
    if (!pick.length) return toast('这块板子还是空的');
    if (typeof document.fonts?.ready?.then === 'function') await document.fonts.ready.catch(() => {});
    const box = unionOf(pick.map((s) => s.id));
    const pad = 56;
    const W = Math.ceil(box.w + pad * 2);
    const H = Math.ceil(box.h + pad * 2);
    // iOS Safari 的画布面积上限大约 1700 万像素：一块大板子按 2 倍导出，
    // 会直接把标签页顶死——系统重载之后看起来就像"被踢回登录页"。
    // 所以按面积反算倍率：宁可像素少一点，也不能让整页崩掉。
    const touch = navigator.maxTouchPoints > 1;
    const MAX_PIX = touch ? 9e6 : 18e6;
    let k = 2;
    while (k > 0.8 && W * H * k * k > MAX_PIX) k = Math.round((k - 0.2) * 100) / 100;
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(W * k));
    cv.height = Math.max(1, Math.round(H * k));
    const g = cv.getContext('2d');
    if (!g) { toast('这个浏览器分不出画布，可以改用「分享页」', 'err'); return; }
    g.scale(k, k);
    g.fillStyle = st.bg === 'wood' ? '#c8a97e' : st.bg === 'linen' ? '#eae4d8' : st.bg === 'plain' ? '#efeae0' : '#f2ede3';
    g.fillRect(0, 0, W, H);
    if (st.bg === 'dots' || st.bg === 'grid') {
      g.fillStyle = 'rgba(120,110,95,.16)';
      const step = st.bg === 'grid' ? 22 : 20;
      for (let x = step; x < W; x += step) {
        for (let y = step; y < H; y += step) {
          if (st.bg === 'grid') g.fillRect(x, y, 20, 1), g.fillRect(x, y, 1, 20);
          else { g.beginPath(); g.arc(x, y, .9, 0, 7); g.fill(); }
        }
      }
    }

    const imgs = {};
    await Promise.all(pick.filter((s) => s.image).map(async (s) => { imgs[s.id] = await loadImage(s.image); }));

    const fontOf = (s, size) => {
      const f = FONTS.find((x) => x.id === safeFont(s.font)) || FONTS[0];
      return `500 ${Math.round(size)}px ${f.css}`;
    };

    for (const s of pick.slice().sort((a, b) => (a.z || 1) - (b.z || 1))) {
      const tint = PAPER_TINT[safePaper(s.paper)];
      g.save();
      g.translate(s.x - box.x + pad + s.w / 2, s.y - box.y + pad + s.h / 2);
      g.rotate((s.rot || 0) * Math.PI / 180);
      const x = -s.w / 2;
      const y = -s.h / 2;
      // 纸
      const r = s.edge === 'round' ? 12 : 2;
      g.beginPath();
      if (s.edge === 'torn') {
        tornPoints(s.w, s.h, s.id).forEach(([px, py], i) => {
          if (i) g.lineTo(x + px, y + py); else g.moveTo(x + px, y + py);
        });
        g.closePath();
      } else if (g.roundRect) g.roundRect(x, y, s.w, s.h, Math.min(r, s.h / 2));
      else g.rect(x, y, s.w, s.h);
      if (s.shadow !== 'flat' && tint !== 'transparent') {
        g.shadowColor = 'rgba(25,23,19,.28)';
        g.shadowBlur = s.shadow === 'lift' ? 26 : 14;
        g.shadowOffsetY = s.shadow === 'lift' ? 12 : 6;
      }
      g.fillStyle = tint === 'transparent' ? 'rgba(0,0,0,0)' : tint;
      if (tint !== 'transparent') g.fill();
      g.shadowColor = 'transparent';
      if (s.border && s.border !== 'none' && tint !== 'transparent') {
        g.strokeStyle = 'rgba(60,50,40,.25)';
        g.lineWidth = s.border === 'double' ? 3 : 1;
        g.stroke();
      }
      g.fillStyle = s.ink === 'light' ? '#f4efe2' : s.ink === 'dark' ? '#241f19' : (safePaper(s.paper) === 'ink' ? '#f2ece0' : '#2a251e');
      const fs = (FONTS.find((x2) => x2.id === safeFont(s.font)) || FONTS[0]).base * (s.size === 0 ? .86 : s.size === 2 ? 1.18 : 1);
      const lh = fs * (s.lead === 0 ? 1.45 : s.lead === 2 ? 1.9 : 1.62);
      const px = 14;
      const maxW = s.w - px * 2;
      const align = s.align === 'center' ? 'center' : s.align === 'right' ? 'right' : 'left';
      const ax = align === 'center' ? 0 : align === 'right' ? s.w / 2 - px : -s.w / 2 + px;
      g.textAlign = align;
      g.textBaseline = 'top';

      if (s.kind === 'photo' && imgs[s.id]) {
        const fr = 8;
        const iw = s.w - fr * 2;
        const ih = s.h - fr * 2 - 34;
        try { g.drawImage(imgs[s.id], x + fr, y + fr, iw, ih); } catch (e) { /* 图坏了就只画纸 */ }
        if (s.text) {
          g.font = fontOf(s, 13);
          g.textAlign = 'center';
          g.fillText(String(s.text).slice(0, 24), 0, y + s.h - 26);
        }
      } else if (s.kind === 'stamp') {
        g.save();
        g.rotate(-5 * Math.PI / 180);
        g.strokeStyle = '#a8382a';
        g.lineWidth = 2.6;
        g.strokeRect(x + 4, y + 4, s.w - 8, s.h - 8);
        g.globalAlpha = .9;
        g.fillStyle = '#a8382a';
        g.font = `600 ${Math.round(24 * (s.size === 2 ? 1.18 : s.size === 0 ? .86 : 1))}px ${FONTS[0].css}`;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(String(s.text || '已完成'), 0, 1);
        if (s.sub) {
          g.font = '10px "SF Mono",Consolas,monospace';
          g.globalAlpha = .7;
          g.fillText(String(s.sub), 0, s.h / 2 - 18);
        }
        g.restore();
      } else if (s.kind === 'habit') {
        g.font = fontOf(s, 15);
        g.textAlign = 'left';
        g.textBaseline = 'top';
        g.fillText(String(s.text || '这周'), x + 14, y + 12);
        const days = Array.isArray(s.days) ? s.days : [];
        const cw = (s.w - 26) / 7;
        '一二三四五六日'.split('').forEach((d, i) => {
          const cx = x + 13 + cw * i;
          g.strokeStyle = 'rgba(60,50,40,.25)';
          g.lineWidth = 1;
          g.strokeRect(cx + 1, y + 44, cw - 3, s.h - 70);
          g.fillStyle = 'rgba(60,50,40,.55)';
          g.font = '10px ' + FONTS[0].css;
          g.fillText(d, cx + 5, y + 50);
          if (days[i]) {
            g.beginPath();
            g.arc(cx + cw / 2 - 1, y + s.h - 40, 4, 0, 7);
            g.fillStyle = '#a8382a';
            g.fill();
          }
        });
      } else if (s.kind === 'number') {
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.font = `500 ${Math.round(44 * (s.size === 0 ? .86 : s.size === 2 ? 1.18 : 1))}px ${FONTS[0].css}`;
        g.fillText(String(s.text || '01'), 0, -8);
        g.font = '11px "SF Mono",Consolas,monospace';
        g.fillStyle = 'rgba(60,50,40,.5)';
        g.fillText(String(s.sub || ''), 0, 34);
      } else if (s.kind === 'qr') {
        const m = qrMatrix(String(s.text || '').trim() || ' ');
        const pad = 12;
        const side = Math.min(s.w, s.h) - pad * 2;
        const qx = x + (s.w - side) / 2;
        const qy = y + (s.h - side) / 2;
        g.fillStyle = '#fffdf7';
        g.fillRect(qx, qy, side, side);
        if (m) {
          const total = m.size + 8;
          const cell = side / total;
          g.fillStyle = '#1b1813';
          for (let yy = 0; yy < m.size; yy++) {
            for (let xx = 0; xx < m.size; xx++) {
              if (m.modules[yy][xx]) g.fillRect(qx + (xx + 4) * cell, qy + (yy + 4) * cell, cell + .4, cell + .4);
            }
          }
        }
      } else if (s.kind === 'progress') {
        const tasks = Array.isArray(s.tasks) ? s.tasks : [];
        const st2 = progressStats(tasks);
        g.textAlign = 'left';
        g.textBaseline = 'top';
        g.font = fontOf(s, fs);
        g.fillText(String(s.text || '进度').slice(0, 16), x + 14, y + 12);
        const cxp = x + 56;
        const cyp = y + s.h * 0.58;
        const rad = 26;
        g.lineWidth = 5;
        g.strokeStyle = 'rgba(60,50,40,.16)';
        g.beginPath();
        g.arc(cxp, cyp, rad, 0, Math.PI * 2);
        g.stroke();
        g.strokeStyle = '#a8382a';
        g.beginPath();
        g.arc(cxp, cyp, rad, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * st2.pct) / 100);
        g.stroke();
        g.fillStyle = '#2a251e';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.font = `600 13px ${FONTS[0].css}`;
        g.fillText(`${st2.pct}%`, cxp, cyp - 6);
        g.font = '9px "SF Mono",Consolas,monospace';
        g.fillStyle = 'rgba(60,50,40,.5)';
        g.fillText(`${st2.done}/${st2.total}`, cxp, cyp + 9);
        g.textAlign = 'left';
        g.textBaseline = 'top';
        g.font = fontOf(s, 9.5);
        let ty2 = y + 48;
        tasks.slice(0, 4).forEach((t) => {
          g.fillStyle = t.done ? 'rgba(60,50,40,.45)' : 'rgba(40,35,28,.8)';
          g.fillText(`${t.done ? '✓' : '·'} ${String(t.text || '').slice(0, 10)}`, x + 94, ty2);
          ty2 += 20;
        });
      } else if (s.kind === 'swatch') {
        const cols = (s.colors || []).slice(0, 12);
        const gap = 6;
        const cw = (s.w - 28 - gap * 2) / 3;
        const ch = Math.min(38, (s.h - 40) / Math.ceil(Math.max(1, cols.length) / 3));
        cols.forEach((c, i) => {
          const r = Math.floor(i / 3);
          const k = i % 3;
          g.fillStyle = c;
          g.fillRect(x + 14 + k * (cw + gap), y + 14 + r * (ch + gap), cw, ch);
        });
      } else if (s.kind === 'day') {
        const info = dayInfo(s);
        const since = s.mode === 'since';
        g.textAlign = 'left';
        g.textBaseline = 'top';
        g.font = fontOf(s, fs - 1);
        g.fillStyle = 'rgba(60,50,40,.72)';
        g.fillText(String(s.text || '').slice(0, 14), x + 14, y + 12);
        g.fillStyle = '#2a251e';
        g.font = `400 ${Math.round(Math.min(56, s.h * 0.42))}px "Songti SC",Georgia,serif`;
        g.fillText(info ? String(info.abs) : '—', x + 14, y + s.h * 0.3);
        const wNum = g.measureText(info ? String(info.abs) : '—').width;
        g.fillStyle = 'rgba(60,50,40,.5)';
        g.font = fontOf(s, 10);
        g.fillText(info && info.abs === 0 ? '就是今天' : '天', x + 18 + wNum, y + s.h * 0.62);
        g.font = '9px "SF Mono",Consolas,monospace';
        g.fillStyle = 'rgba(60,50,40,.5)';
        if (info) g.fillText(`${since ? '从' : '距离'} ${info.target.getFullYear()}.${String(info.target.getMonth() + 1).padStart(2, '0')}.${String(info.target.getDate()).padStart(2, '0')}`, x + 14, y + s.h - 22);
      } else if (s.kind === 'gantt') {
        const tasks = (Array.isArray(s.tasks) ? s.tasks : []).map((t, i) => ganttTaskFix(t, i));
        const rg = ganttRange(tasks.length ? tasks : [{ from: todayISO(), to: todayISO() }]);
        g.textAlign = 'left';
        g.textBaseline = 'top';
        g.font = fontOf(s, fs);
        g.fillStyle = 'rgba(40,35,28,.9)';
        g.fillText(String(s.text || '工期').slice(0, 16), x + 14, y + 10);
        const gx = x + 14 + Math.min(88, s.w * 0.3);
        const gw = s.w - 28 - Math.min(88, s.w * 0.3);
        let gy = y + 34;
        tasks.slice(0, 5).forEach((t) => {
          const l = gx + (ganttPct(t.from, rg) / 100) * gw;
          const w = Math.max(4, (ganttPct(t.to, rg) / 100) * gw - (ganttPct(t.from, rg) / 100) * gw);
          g.fillStyle = 'rgba(40,35,28,.55)';
          g.font = fontOf(s, 8.5);
          g.textAlign = 'right';
          g.fillText(String(t.text || '一段').slice(0, 6), gx - 6, gy + 1);
          g.textAlign = 'left';
          g.fillStyle = 'rgba(168,56,42,.62)';
          g.fillRect(l, gy, w, 9);
          gy += 15;
        });
        const tPct = ((new Date().setHours(0, 0, 0, 0) - rg.lo) / rg.span);
        g.fillStyle = 'rgba(40,35,28,.45)';
        g.fillRect(gx + tPct * gw, y + 30, 1, Math.max(10, gy - y - 34));
      } else if (s.kind === 'toc') {
        g.textAlign = 'left';
        g.textBaseline = 'top';
        g.font = fontOf(s, fs);
        g.fillStyle = 'rgba(40,35,28,.9)';
        g.fillText('目录', x + 14, y + 12);
        g.font = fontOf(s, 9.5);
        g.fillStyle = 'rgba(40,35,28,.72)';
        let ty3 = y + 40;
        st.stickers.filter((o) => o.id !== s.id && !isArchived(o)).slice(0, 10).forEach((o, i) => {
          g.fillText(`${i + 1}. ${logName(o, '一张纸')}`, x + 14, ty3);
          ty3 += 19;
        });
      } else if (s.kind === 'todo') {
        g.font = fontOf(s, fs + 1);
        g.textAlign = 'left';
        g.fillText(String(s.text || '待办'), x + 13, y + 12);
        let ty = y + 40;
        g.font = fontOf(s, fs - 1);
        (s.items || []).forEach((it) => {
          g.strokeStyle = 'rgba(60,50,40,.45)';
          g.lineWidth = 1.2;
          g.strokeRect(x + 13, ty + 3, 11, 11);
          if (it.done) { g.fillStyle = '#a8382a'; g.fillRect(x + 15, ty + 5, 7, 7); }
          g.fillStyle = 'rgba(40,35,28,.85)';
          g.fillText(String(it.text || '').slice(0, 18), x + 30, ty);
          ty += lh * .92;
        });
      } else {
        g.font = fontOf(s, fs);
        const lines = wrapText(g, s.text || '', maxW).slice(0, Math.floor((s.h - 20) / lh));
        let ty = y + 14;
        lines.forEach((ln) => {
          g.fillText(ln, ax, ty);
          ty += lh;
        });
      }
      g.restore();
    }

    const name = (boardById(st.boardId)?.name || '剪贴板').replace(/[\\/:*?"<>|]/g, ' ');
    cv.toBlob((blob) => {
      if (!blob) return toast('导出失败', 'err');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${name}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      SND.saveDone();
      toast('已导出 PNG');
    }, 'image/png');
  };
  root.querySelector('#bPng').onclick = () => exportPng().catch((e) => toast('导出失败：' + e.message, 'err'));


  const emptyEl = root.querySelector('#bEmpty');
  if (emptyEl) {
    emptyEl.querySelector('[data-be="add"]').onclick = () => openTemplates(ctx, view, surface, stage);
    emptyEl.querySelector('[data-be="paste"]').onclick = () => {
      const at = {
        x: Math.max(0, Math.round((view.scrollLeft + view.clientWidth / 2) / st.zoom - 100)),
        y: Math.max(0, Math.round((view.scrollTop + view.clientHeight / 2) / st.zoom - 60)),
      };
      pasteAt(at);
    };
  }

  if (bin) bin.onclick = (e) => { e.stopPropagation(); openTrash(); };
  paintBin();
  paintUndo();

  drawLinks();
  paintStaples();
  paintGroups();
  paintStage();
  scheduleMini();
  paintArchived();
  paintOrder();
  paintInbox();
  paintDue();
  // 环境声：先记住上次的选择，等第一次手势再把 AudioContext 拉起来
  try { st.ambient = localStorage.getItem('inksime.ambient') || 'off'; } catch (e) { st.ambient = 'off'; }
  if (st.ambient !== 'off') {
    const kick = () => { SND.ambient(st.ambient); window.removeEventListener('pointerdown', kick); };
    window.addEventListener('pointerdown', kick, { once: true });
  }

  paintTrays();
  paintPenBtn();
  paintRibbon();
  paintTocBack();
  if (!st.doodleShow) bw.classList.add('doodle-off');
  if (st.focusId) {
    const target = byId(st.focusId);
    st.focusId = null;
    if (target) {
      setTimeout(() => {
        if (!view.isConnected) return;
        const box = rectOf(target);
        animateView(Math.max(st.zoom, .75),
          (box.x + box.w / 2) * st.zoom - view.clientWidth / 2,
          (box.y + box.h / 2) * st.zoom - view.clientHeight / 2, 360);
        paintSel();
        renderToolbar();
      }, 90);
    }
  }
  window.addEventListener('resize', scheduleMini);
  window.addEventListener('resize', placeToolbar);

  // 滚动的时候工具条要跟着贴纸走，但不能每帧都算
  let tbRaf = 0;
  scheduleToolbar = () => {
    if (tbRaf) return;
    tbRaf = requestAnimationFrame(() => { tbRaf = 0; placeToolbar(); });
  };
  view.addEventListener('scroll', () => { scheduleMini(); scheduleToolbar(); }, { passive: true });

  // a freshly added sticker arrives already selected — paint its toolbar
  if (st.sel) renderToolbar();

  // keyboard
  const onKey = (e) => {
    if (e.target.closest('input, textarea, [contenteditable]')) return;
    if (contextMenuOpen()) return;
    // 折角是最上面那一层：Esc 先把折角折回去
    if (e.key === 'Escape' && document.querySelector('.stk-marg.open')) {
      document.querySelectorAll('.stk-marg.open').forEach((x) => x.classList.remove('open'));
      e.preventDefault();
      return;
    }
    if (e.key === 'Escape' && document.querySelector('.stk.flap-open')) {
      closeAllFlaps();
      e.preventDefault();
      return;
    }
    const mod = e.metaKey || e.ctrlKey;
    const k = e.key.toLowerCase();

    if (mod && k === 'z') {
      e.preventDefault();
      if (e.shiftKey) doRedo(); else doUndo();
      return;
    }
    if (mod && k === 'a') {
      e.preventDefault();
      st.multi = new Set(liveStickers().map((s) => s.id));
      st.sel = liveStickers()[0] ? liveStickers()[0].id : null;
      st.multi.delete(st.sel);
      paintSel();
      renderToolbar();
      return;
    }
    if (mod && k === 'f') { e.preventDefault(); openSearch(); return; }
    if (!mod && k === 'b') { e.preventDefault(); togglePen(!st.pen); return; }
    if (!mod && k === 'e') { e.preventDefault(); paintEraser(!st.eraser); return; }
    if (mod && (k === '=' || k === '+')) { e.preventDefault(); zoomTo(st.zoom * 1.25); return; }
    if (mod && k === '-') { e.preventDefault(); zoomTo(st.zoom / 1.25); return; }
    if (mod && k === '0') { e.preventDefault(); zoomTo(1); return; }

    const ids = selectedIds();
    if (!ids.length) {
      if (e.key === 'Escape') {
        if (st.timeView) exitTimeline();
        if (linkFrom) setLinkMode(null);
        if (stapleFrom) setStapleMode(null);
        if (branchFrom) clearBranch();
        if (st.eraser) paintEraser(false);
        if (st.pen) togglePen(false);
      }
      return;
    }
    const s = byId(st.sel) || byId(ids[0]);
    if (!s) return;

    if (!mod && k === 'f') { e.preventDefault(); flipSticker(s); return; }
    if (mod && k === 'c') { e.preventDefault(); copySticker(s); return; }
    if (mod && k === 'x') { e.preventDefault(); copySticker(s, { silent: true }).then(() => tearMany(ids.map(byId))); return; }
    if (mod && k === 'v') {
      e.preventDefault();
      pasteAt({ x: s.x + 26, y: s.y + 26 });
      return;
    }
    if (mod && k === 'd') {
      e.preventDefault();
      if (ids.length > 1) duplicateMany(ids.map(byId));
      else duplicate(s);
      return;
    }

    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      tearMany(ids.map(byId));
    } else if (e.key === 'Escape') {
      if (st.timeView) { exitTimeline(); return; }
      if (linkFrom) setLinkMode(null);
      if (stapleFrom) setStapleMode(null);
      if (st.pen) { togglePen(false); return; }
      if (st.eraser) { paintEraser(false); return; }
      deselect();
    } else if (k === 'l' && !mod) {
      e.preventDefault();
      toggleLock(s);
    } else if (e.key === ']' || e.key === '[') {
      e.preventDefault();
      restackOnly(s, e.key === ']' ? 'front' : 'back');
    } else if (e.key.startsWith('Arrow')) {
      const movable = ids.map(byId).filter((x) => x && !x.locked);
      if (!movable.length) return;
      e.preventDefault();
      const step = e.shiftKey ? 20 : 2;
      const box = unionOf(movable.map((x) => x.id));
      let dx = 0;
      let dy = 0;
      if (e.key === 'ArrowLeft') dx = -Math.min(step, box.x);
      if (e.key === 'ArrowRight') dx = Math.min(step, st.world.w - (box.x + box.w));
      if (e.key === 'ArrowUp') dy = -Math.min(step, box.y);
      if (e.key === 'ArrowDown') dy = Math.min(step, st.world.h - (box.y + box.h));
      pushUndo('微调位置');
      movable.forEach((x) => { x.x += dx; x.y += dy; });
      applyPositions(movable);
      persist();
      scheduleToolbar();
    }
  };
  document.addEventListener('keydown', onKey);
  // clean up when the view is torn down
  const obs = new MutationObserver(() => {
    if (!document.body.contains(view)) {
      document.removeEventListener('keydown', onKey);
      closeContextMenu();
      obs.disconnect();
    }
  });
  obs.observe(document.body, { childList: true, subtree: true });
}

/* ---------- auto arrange picker ---------- */
function openArrange(run) {
  openSheet({
    title: '整理贴纸',
    sub: '会保留一点手贴的歪斜',
    narrow: true,
    body: `<div class="arrange">
      <button data-m="grid"><b>网格</b><span>按现在的阅读顺序排成格子</span></button>
      <button data-m="timeline"><b>时间线</b><span>按创建时间横着排开</span></button>
      <button data-m="color"><b>按颜色</b><span>同一种纸放成一排</span></button>
    </div>`,
    onMount(sheet) {
      sheet.querySelectorAll('[data-m]').forEach((b) => b.onclick = () => {
        const mode = b.dataset.m;
        closeSheet(true);
        run(mode);
        toast('排好了');
      });
    },
  });
}

/* ---------- templates ---------- */
/** 每种模板给一个能认出来的小预览，不只是三条灰线 */
function tplPreview(t) {
  if (t.kind === 'stamp') return '<span class="tp-stamp">已完成</span>';
  if (t.kind === 'habit') return '<span class="tp-habit"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></span>';
  if (t.kind === 'number') return '<span class="tp-num">03</span>';
  if (t.kind === 'photo') return '<span class="tp-photo"></span>';
  if (t.kind === 'todo') return '<span class="tp-todo"><i></i><i></i><i></i></span>';
  if (t.paper === 'label') return '<span class="tp-label">2026 · 冬</span>';
  if (t.paper === 'index') return '<span class="tp-idx">标题</span><span class="tpl-line"></span><span class="tpl-line short"></span>';
  return '<span class="tpl-line"></span><span class="tpl-line"></span><span class="tpl-line short"></span>';
}

function openTemplates(ctx, view, surface, stage) {
  const catOf = (t) => t.cat || '基本';
  const CATS = ['全部', '基本', '清单', '记录', '摘录'];
  openSheet({
    title: '模板库',
    sub: `${TEMPLATES.length} 种版式 · 常用的排在最前面`,
    body: `<div class="tpl-tools">
        <label class="dir-search">${icon('search', 14)}<input id="tplQ" placeholder="找模板：会议、清单、摘录…" spellcheck="false"></label>
        <div class="bs-filters" id="tplCats">
          ${CATS.map((c) => `<button type="button" class="bs-chip${c === '全部' ? ' on' : ''}" data-cat="${c}">${c}</button>`).join('')}
        </div>
      </div>
      <div class="tpl-grid" id="tplGrid"></div>`,
    onMount(sheet) {
      const grid = sheet.querySelector('#tplGrid');
      const qEl = sheet.querySelector('#tplQ');
      let cat = '全部';
      let q = '';

      const draw = () => {
        const use = tplUse();
        const score = (id) => { const u = use[id]; return u ? (u.n || 0) * 1e13 + (u.at || 0) : 0; };
        const items = TEMPLATES.map((t, i) => ({ t, i })).filter(({ t }) => {
          if (cat !== '全部' && catOf(t) !== cat) return false;
          if (!q) return true;
          return `${t.name}${t.hint}${catOf(t)}`.toLowerCase().includes(q);
        }).sort((a, b) => score(b.t.id) - score(a.t.id) || a.i - b.i);

        const card = ({ t, i }) => `
            <button class="tpl${use[t.id] ? ' used' : ''}" data-t="${t.id}" data-i="${i}">
              <span class="tpl-prev paper-${t.paper} pin-${t.pin} font-${t.font}${t.edge ? ` edge-${t.edge}` : ''}">${tplPreview(t)}</span>
              <b>${t.name}</b>
              <small>${t.hint}</small>
            </button>`;

        // 没在搜索、也没切分类时，把用过的单独拎成一组放最上面
        const hot = cat === '全部' && !q ? items.filter(({ t }) => use[t.id]).slice(0, 8) : [];
        const hotIds = new Set(hot.map(({ t }) => t.id));
        const rest = items.filter(({ t }) => !hotIds.has(t.id));

        grid.innerHTML = items.length
          ? (hot.length
            ? `<div class="tpl-sec">常用 <i>按你插过的次数</i></div>${hot.map(card).join('')}
               <div class="tpl-sec">全部模板</div>${rest.map(card).join('')}`
            : items.map(card).join(''))
          : `<div class="empty" style="padding:26px 8px"><div class="q">没有叫「${esc(q)}」的模板。</div>
              <p class="hint">换个说法试试，或者直接从空白开始。</p></div>`;

        grid.querySelectorAll('[data-i]').forEach((b) => b.onclick = () => {
          const tpl = TEMPLATES[Number(b.dataset.i)];
          if (!tpl) return;
          tplBump(tpl.id);
          // 收件箱开着：新纸先落进收件箱，别直接铺到板子上
          const slot = inboxSlot();
          let x = slot ? slot.x : Math.max(0, Math.round((view.scrollLeft + view.clientWidth / 2) / st.zoom - tpl.w / 2));
          let y = slot ? slot.y : Math.max(0, Math.round((view.scrollTop + view.clientHeight / 2) / st.zoom - tpl.h / 2));
          const hits = (ox, oy) => st.stickers.some((o) => !(
            ox + tpl.w <= o.x || o.x + o.w <= ox || oy + tpl.h <= o.y || o.y + o.h <= oy
          ));
          for (let i = 0; i < 40 && !slot && hits(x, y); i++) { x += 34; y += 30; }
          const s = {
            id: uid(),
            x, y,
            w: tpl.w, h: tpl.h,
            rot: (Math.random() * 5 - 2.5),
            z: st.stickers.reduce((m, x2) => Math.max(m, x2.z || 1), 0) + 1,
            paper: tpl.paper, pin: tpl.pin, font: tpl.font,
            text: tpl.text,
            ...(slot ? { inInbox: true } : {}),
            ...(tpl.edge ? { edge: tpl.edge } : {}),
            ...(tpl.shadow ? { shadow: tpl.shadow } : {}),
            ...(tpl.align ? { align: tpl.align } : {}),
            ...(tpl.sub ? { sub: tpl.sub } : {}),
            ...(tpl.days ? { days: tpl.days.slice() } : {}),
            ...(tpl.rows ? { rows: tpl.rows.map((r) => r.slice()) } : {}),
            ...(tpl.tasks ? { tasks: tpl.tasks.map((t) => ({ ...t, id: uid() })) } : {}),
            ...(tpl.date ? { date: tpl.date } : {}),
            ...(tpl.mode ? { mode: tpl.mode } : {}),
            ...(tpl.annual ? { annual: tpl.annual } : {}),
            ...(tpl.colors ? { colors: tpl.colors.slice() } : {}),
            ...(tpl.lang ? { lang: tpl.lang } : {}),
            ...(tpl.title ? { title: tpl.title } : {}),
            ...(tpl.ink ? { ink: tpl.ink } : {}),
            ...(tpl.kind ? { kind: tpl.kind } : {}),
            ...(tpl.kind === 'todo'
              ? { items: (tpl.items || ['']).map((t) => ({ id: uid(), text: t, done: false })) }
              : {}),
            createdAt: Date.now(), updatedAt: Date.now(),
          };
          s.rot = Math.round(s.rot * 10) / 10;
          if (pushUndoHook) pushUndoHook('贴一张贴纸');
          st.stickers.push(s);
          const filedTo = autoFileSticker(s);
          st.sel = s.id;
          st.fresh = s.id;
          closeSheet(true);
          SND.stick(s.paper);        // 贴上去的那一下
          st.scroll = { l: view.scrollLeft, t: view.scrollTop };
          scheduleStSave();
          ctx.rerender();
          toast(filedTo ? `已经自动归进「${filedTo}」` : slot ? '落进收件箱了' : '贴纸已添加');
        });
      };

      qEl.addEventListener('input', () => { q = qEl.value.trim().toLowerCase(); draw(); });
      sheet.querySelectorAll('[data-cat]').forEach((b) => b.onclick = () => {
        cat = b.dataset.cat;
        sheet.querySelectorAll('[data-cat]').forEach((x) => x.classList.toggle('on', x === b));
        SND.tap(0.015);
        draw();
      });
      draw();
    },
  });
}
