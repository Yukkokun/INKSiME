// demo.js — the vault a guest sees. Relative dates so it always looks alive.
import { addDays, todayISO } from './utils.js';

export function demoVault() {
  const now = Date.now();
  const today = todayISO();
  const at = (n) => now - n * 3600 * 1000;

  let seq = 0;
  const rec = (o) => {
    seq += 1;
    return {
      id: 'demo' + seq,
      createdAt: at(seq * 5),
      updatedAt: at(seq),
      rev: (now - seq * 1000) * 1000,
      ...o,
    };
  };

  const habits = [
    { name: '读书 30 分钟', rule: (i) => i % 3 !== 0 },
    { name: '步行 8000 步', rule: (i) => i % 2 === 0 },
    { name: '早睡', rule: (i) => i % 5 === 0 },
  ].map(({ name, rule }) => {
    const history = {};
    for (let i = 1; i <= 24; i++) if (rule(i)) history[addDays(today, -i)] = 1;
    if (name !== '早睡') history[today] = 1;
    return rec({ name, history });
  });

  // keep demo spending inside the current month, even if today is the 1st
  const dayOfMonth = new Date().getDate();
  const inMonth = (days) => addDays(today, -Math.min(days, Math.max(0, dayOfMonth - 1)));

  const ledger = [
    ['餐饮', 38, '楼下的小面', 0],
    ['交通', 12, '地铁', 1],
    ['购物', 268, '一盏台灯', 2],
    ['餐饮', 45, '咖啡与面包', 3],
    ['居住', 1600, '房租', 5],
    ['学习', 129, '一本书', 6],
  ].map(([category, amount, note, days]) => rec({
    date: inMonth(days),
    type: 'expense',
    amount,
    category,
    note,
  }));
  ledger.push(rec({ date: inMonth(4), type: 'income', amount: 12000, category: '工资', note: '这个月' }));

  return {
    v: 1,
    createdAt: now,
    updatedAt: now,
    profile: { username: 'guest', displayName: '访客' },
    settings: { theme: 'light', weekStart: 1 },
    trash: {},

    notes: [
      rec({
        title: '在旧书店翻到一本绝版书',
        body: '老板说这本压了十年。纸都黄了，翻开还是那股味道。\n\n> 有些东西只是在等一个愿意翻它的人。',
        tags: ['日常'],
        pinned: true,
        at: `${today}T15:40`,
        place: '城南旧书店',
      }),
      rec({
        title: '关于专注的一点想法',
        body: '把注意力当作**有限预算**来花。\n\n- 早上先做最难的一件事\n- 不把手机放在桌面上\n- 记录分心的时刻，而不是责怪自己',
        tags: ['思考', '效率'],
        pinned: false,
        at: '',
        place: '',
      }),
      rec({
        title: '周末想去的地方',
        body: '1. 城南的旧书店\n2. 河边那家面包店\n3. 美术馆的常设展',
        tags: [],
        pinned: false,
        at: '',
        place: '家',
      }),
    ],

    todos: [
      rec({ title: '写本周复盘', status: 'todo', priority: 1, due: today, note: '' }),
      rec({ title: '预约牙医', status: 'todo', priority: 2, due: addDays(today, -1), note: '' }),
      rec({ title: '把旧硬盘备份到 NAS', status: 'todo', priority: 0, due: '', note: '' }),
      rec({ title: '给妈妈打电话', status: 'done', priority: 0, due: '', note: '', doneAt: now - 86400000 }),
    ],

    journal: [
      rec({
        date: today,
        mood: 4,
        body: '今天把记录馆的骨架搭完了。夜里很安静，键盘声像下雨。\n\n有点困，但舍不得睡。',
      }),
    ],

    habits,
    ledger,

    shelf: [
      rec({ kind: 'book', title: '夜航西飞', creator: '柏瑞尔·马卡姆', status: 'done', rating: 5, note: '你必会恐惧，但你不该因此停下。', url: '' }),
      rec({ kind: 'film', title: '完美的日子', creator: '维姆·文德斯', status: 'done', rating: 4, note: '下一次是下一次，现在是现在。', url: '' }),
      rec({ kind: 'music', title: 'A Moon Shaped Pool', creator: 'Radiohead', status: 'doing', rating: 4, note: '', url: '' }),
    ],
  };
}


/** A demo board so guests can try the canvas without creating anything. */
export function demoBoard() {
  const now = Date.now();
  let n = 0;
  const st = (o) => ({
    id: 'demostk' + (++n),
    x: o.x, y: o.y, w: o.w || 210, h: o.h || 150, rot: o.rot || 0, z: n,
    paper: o.paper || 'yellow', pin: o.pin || 'pin', font: o.font || 'serif',
    text: o.text,
    ...(o.kind === 'todo' ? { kind: 'todo', items: o.items || [] } : {}),
    createdAt: now - n * 1000, updatedAt: now - n * 1000,
  });

  return {
    meta: { id: 'demoboard', name: '示例剪贴板', createdAt: now, updatedAt: now, count: 6 },
    links: [
      { id: 'demolnk1', from: 'demostk1', to: 'demostk5' },
      { id: 'demolnk2', from: 'demostk2', to: 'demostk3' },
    ],
    stickers: [
      st({
        x: 120, y: 90, w: 232, h: 200, rot: -3, paper: 'yellow', pin: 'pin',
        kind: 'todo', text: '今天要做的事',
        items: [
          { id: 'demoit1', text: '写周报', done: false },
          { id: 'demoit2', text: '去邮局寄件', done: false },
          { id: 'demoit3', text: '把借的书还了', done: true },
          { id: 'demoit4', text: '早点睡', done: false },
        ],
      }),
      st({ x: 420, y: 60, w: 260, h: 160, rot: 2.5, paper: 'kraft', pin: 'tape', text: '关于专注\n\n把注意力当作有限预算来花。\n早上先做最难的一件。' }),
      st({ x: 740, y: 130, w: 220, h: 140, rot: 5, paper: 'rose', pin: 'clip', font: 'serif', text: '「你必会恐惧，\n但你不该因此停下。」' }),
      st({ x: 240, y: 340, w: 200, h: 170, rot: 1.5, paper: 'grid', pin: 'tape', font: 'sans', text: '购物清单\n\n牛奶\n鸡蛋\n面包\n一盏台灯' }),
      st({ x: 560, y: 300, w: 240, h: 180, rot: -2, paper: 'dots', pin: 'pin', font: 'sans', text: '周末想去\n\n1. 城南旧书店\n2. 河边面包店\n3. 美术馆常设展' }),
      st({ x: 880, y: 340, w: 190, h: 120, rot: 7, paper: 'ink', pin: 'none', font: 'mono', text: '02:14\n\n还没睡。\n键盘声像下雨。' }),
    ],
  };
}
