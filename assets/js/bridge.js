// bridge.js — 收藏里的摘录 ⇄ 剪贴板上的贴纸。
//
// 两个方向，都只搬文字，不动剪贴板自己的交互：
//   · 摘录 → 贴纸：挑一块板子，把那句话印成一张纸（带出处小字）
//   · 贴纸 → 摘录：在贴纸的「更多」里点一下，存成一条「句」

import { list, put, makeRecord, boardList, loadBoard, saveBoard, createBoard } from './store.js';
import { toast, contextMenu } from './ui.js';
import { uid } from './utils.js';

const compose = (title, creator, note) => {
  const head = String(title || '').trim();
  const by = String(creator || '').trim();
  const body = String(note || '').trim();
  return [head, by ? `——${by}` : '', body].filter(Boolean).join('\n\n');
};

/** 挑一块板子。锚在按钮上，菜单比开第二个抽屉轻。 */
export function pickBoardAt(anchor, onPick) {
  const boards = boardList();
  const r = anchor || { left: 40, bottom: 80 };
  contextMenu({
    x: Math.round(r.left),
    y: Math.round((r.bottom || r.top) + 6),
    items: [
      { head: '贴到哪块剪贴板' },
      ...boards.slice(0, 8).map((b) => ({
        label: String(b.name || '未命名').slice(0, 18),
        icon: 'board',
        desc: b.count ? `${b.count} 张纸` : '还空着',
        onClick: () => onPick(b.id, b.name),
      })),
      '-',
      {
        label: '新建一块剪贴板',
        icon: 'plus',
        desc: '就叫「摘录」',
        onClick: () => {
          const b = createBoard('摘录');
          onPick(b.id, b.name);
        },
      },
    ],
  });
}

/** 把一句话贴到某块板子上，返回那块板子的名字。 */
export async function quoteToBoard({ title = '', creator = '', note = '' }, boardId) {
  const text = compose(title, creator, note);
  if (!text) return '';
  const b = await loadBoard(boardId);
  const stickers = Array.isArray(b.stickers) ? [...b.stickers] : [];
  const lines = text.split('\n');
  const maxLen = lines.reduce((m, l) => Math.max(m, l.length), 0);
  const n = stickers.length;
  const s = {
    id: uid(),
    x: 90 + (n % 5) * 26,
    y: 90 + (n % 5) * 26,
    w: Math.round(Math.min(420, Math.max(200, 130 + maxLen * 7.2))),
    h: Math.round(Math.min(520, Math.max(130, 60 + lines.length * 24))),
    rot: Math.round((Math.random() * 3 - 1.5) * 10) / 10,
    z: stickers.reduce((m, x) => Math.max(m, x.z || 1), 0) + 1,
    paper: 'cream',
    pin: 'tape',
    font: 'serif',
    text,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  stickers.push(s);
  await saveBoard(boardId, { ...b, stickers });
  return (boardList().find((x) => x.id === boardId) || {}).name || '';
}

/** 反过来：一张纸上的字，收成一条摘录。 */
export function stickerToShelf(sticker, boardName = '') {
  const text = String((sticker && sticker.text) || '').trim();
  if (!text) { toast('这张纸没有字可以收', 'err'); return null; }
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const title = (lines[0] || '一段摘录').slice(0, 60);
  const rest = lines.slice(1).join('\n').trim();
  const rec = put('shelf', makeRecord('shelf', {
    kind: 'quote',
    title,
    creator: boardName ? `来自「${boardName}」` : '',
    status: 'doing',
    note: rest || (text.length > title.length ? text : ''),
    tags: Array.isArray(sticker.tags) ? sticker.tags : [],
    url: '',
    rating: 0,
  }));
  toast(`已收进收藏${boardName ? ` · ${boardName}` : ''}`);
  return rec;
}

export { compose as quoteText };
