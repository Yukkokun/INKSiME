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
        tags: ['生活'],
        pinned: false,
        at: '',
        place: '家',
      }),
      rec({
        title: '读《夜航西飞》',
        body: '> 你必会恐惧，但你不该因此停下。\n\n读完把这句话抄在了扉页上。',
        tags: ['书', '摘录'],
        pinned: false,
        at: `${addDays(today, -2)}T22:10`,
        place: '',
      }),
      rec({
        title: '城南旧书店的老板',
        body: '老周说，他这店开了二十三年。\n\n他知道每本书大概在哪个架子，也知道谁上次来没买走什么。',
        tags: ['日常', '人物'],
        pinned: false,
        at: `${addDays(today, -4)}T16:20`,
        place: '城南旧书店',
        people: '老周',
      }),
      rec({
        title: '三个让早上更顺的办法',
        body: '1. 前一晚把桌面收干净\n2. 衣服先摆好\n3. 起床先喝一杯水',
        tags: ['效率', '生活'],
        pinned: false,
        at: '',
        place: '',
      }),
      rec({
        title: '咖啡馆里的四十分钟',
        body: '靠窗的位置，隔壁桌在讨论一部老电影。\n\n写完了半页稿子，比在书桌前坐两小时都多。',
        tags: ['日常', '思考'],
        pinned: false,
        at: `${addDays(today, -4)}T15:10`,
        place: '河边面包店',
      }),
      rec({
        title: '关于记录这件事',
        body: '记录不是为了留住，是为了看见。\n\n[[关于专注的一点想法]] 里说的预算，其实也适用。',
        tags: ['思考', '记录'],
        pinned: false,
        at: `${addDays(today, -6)}T21:00`,
        place: '',
      }),
      rec({
        title: '把房间清空一半',
        body: '扔掉三箱东西，房间突然会呼吸了。\n\n留下的每一件都说得清为什么在。',
        tags: ['生活', '日常'],
        pinned: false,
        at: `${addDays(today, -5)}T20:30`,
        place: '家',
      }),
      rec({
        title: '胶片相机回来了',
        body: '拿去修好了，第一卷还没拍完。\n\n想拍 [[周末想去的地方]] 里的河边。',
        tags: ['日常', '摄影'],
        pinned: false,
        at: `${addDays(today, -1)}T18:00`,
        place: '',
      }),
      rec({
        title: '雨天走路',
        body: '没带伞，索性慢慢走。鞋湿了，但脑子很干爽。',
        tags: ['日常', '身体'],
        pinned: false,
        at: `${addDays(today, -1)}T19:20`,
        place: '',
      }),
      rec({
        title: '一封没寄出的信',
        body: '写给小林。写了三页，最后没寄。\n\n有些话写下来就够了。',
        tags: ['情感', '人物'],
        pinned: false,
        at: `${addDays(today, -6)}T23:40`,
        place: '',
        people: '小林',
      }),
      rec({
        title: '十一月的账',
        body: '比上个月少花了一点，主要在咖啡上。\n\n下个月想把外卖压到三次以内。',
        tags: ['账目', '生活'],
        pinned: false,
        at: `${addDays(today, -7)}T10:10`,
        place: '',
      }),
    ],

    todos: [
      rec({ title: '写本周复盘', status: 'todo', priority: 1, due: today, note: '' }),
      rec({ title: '预约牙医', status: 'todo', priority: 2, due: addDays(today, -1), note: '' }),
      rec({ title: '把旧硬盘备份到 NAS', status: 'todo', priority: 0, due: '', note: '' }),
      rec({ title: '给妈妈打电话', status: 'done', priority: 0, due: '', note: '', doneAt: now - 86400000 }),
      rec({ title: '去河边面包店买酸面包', status: 'todo', priority: 1, due: addDays(today, -4), place: '河边面包店', note: '' }),
      rec({ title: '把胶片送去冲洗', status: 'todo', priority: 0, due: today, note: '' }),
      rec({ title: '给老周打电话订书', status: 'todo', priority: 0, due: addDays(today, -2), people: '老周', note: '' }),
      rec({ title: '整理十一月的账', status: 'done', priority: 0, due: addDays(today, -5), doneAt: now - 4 * 86400000, note: '' }),
    ],

    journal: [
      rec({
        date: today,
        mood: 4,
        body: '今天把记录馆的骨架搭完了。夜里很安静，键盘声像下雨。\n\n有点困，但舍不得睡。',
      }),
      rec({ date: addDays(today, -1), mood: 3, body: '雨。把相机送去修，路过高架下的花市，买了一把小雏菊。' }),
      rec({ date: addDays(today, -2), mood: 4, body: '读完《夜航西飞》最后三十页。窗外正好有飞机飞过，像是书里的声音。' }),
      rec({ date: addDays(today, -3), mood: 2, body: '有点累的一天。只做了三件事，也算完成。\n\n晚上早早睡了。' }),
      rec({ date: addDays(today, -4), mood: 5, body: '在河边面包店坐了四十分钟，稿子推进了一点。\n\n酸面包还是那家的好吃。' }),
      rec({ date: addDays(today, -5), mood: 3, body: '房间清空了一半，晚上睡得很好。\n\n原来东西少一点，人会松一点。' }),
      rec({ date: addDays(today, -6), mood: 4, body: '和小林通了电话。聊到旧书店，也聊到那封没寄的信。' }),
      rec({ date: addDays(today, -8), mood: 3, body: '周末去了美术馆，常设展比想象中好看。回来的路上一直在想那张蓝色的画。' }),
    ],

    habits,
    ledger,

    shelf: [
      rec({ kind: 'book', title: '夜航西飞', creator: '柏瑞尔·马卡姆', status: 'done', rating: 5, note: '你必会恐惧，但你不该因此停下。', url: '', tags: ['书', '摘录'] }),
      rec({ kind: 'film', title: '完美的日子', creator: '维姆·文德斯', status: 'done', rating: 4, note: '下一次是下一次，现在是现在。', url: '', tags: ['生活'] }),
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
