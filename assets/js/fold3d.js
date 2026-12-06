// fold3d.js — 折角：按内容算大小 + 一块真的绕折痕转起来的纸
//
// 折痕是"纸角那块正方形"的对角线。折面就是这块正方形沿对角线折过去的一半，
// 所以它是一块**平面**：用 CSS 3D 让它绕折痕转一个角度，浏览器就会算出
// 真正的近大远小（透视），字也是真的被压扁的，而不是贴一张图。
//
// 这里只负责两件"算"的事：折角多大、折到多少度；影子与明暗交给 CSS。

/** 折角该多大：按秘密文字的长短算，再乘用户的手动倍数 */
export function foldSizeFor(text, w, h, scale = 1) {
  const n = String(text || '').length;
  const lines = Math.max(1, String(text || '').split('\n').length);
  // 一行 ≈ 46px 起，字越多越长；最多到纸的 46%
  const base = 62 + Math.sqrt(Math.max(1, n)) * 17 + (lines - 1) * 9;
  const cap = Math.min(w, h) * 0.58;
  return Math.round(Math.max(50, Math.min(base * (scale || 1), cap, 190)));
}

/** 折面绕折痕转到的角度：3° = 折过来平摊（读得到），177° = 折回去（背面朝上，隐藏） */
export const FOLD_OPEN = 3;     // 折过来
export const FOLD_SHUT = 177;   // 折回去
