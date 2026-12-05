// qr.js — 一个够用就好的二维码编码器
// 只做 byte 模式、纠错等级 M、版本 1–7（最多约 120 字节，够放一个网址）。
// 不引外部库：离线也要能生成，二维码不能是"联网画出来的"。

const TOTAL = [26, 44, 70, 100, 134, 172, 196];      // v1-v7 的总码字数
const DATA = [16, 28, 44, 64, 86, 108, 124];          // 数据码字数（M）
const EC = [10, 16, 26, 18, 24, 16, 18];              // 每块纠错码字数（M）
const BLOCKS = [1, 1, 1, 2, 2, 3, 4];                 // 块数（M）
const ALIGN = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38]];

/* ---------- GF(256) ---------- */
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
})();
const gfMul = (a, b) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);

function rsGenerator(n) {
  let poly = [1];
  for (let i = 0; i < n; i++) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], EXP[i]);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data, ecLen) {
  const gen = rsGenerator(ecLen);
  const res = new Array(ecLen).fill(0);
  for (const b of data) {
    const factor = b ^ res[0];
    res.shift();
    res.push(0);
    for (let i = 0; i < ecLen; i++) res[i] ^= gfMul(gen[i + 1], factor);
  }
  return res;
}

/* ---------- 数据编码 ---------- */
function utf8Bytes(str) {
  if (typeof TextEncoder !== 'undefined') return [...new TextEncoder().encode(str)];
  const out = [];
  for (const ch of unescape(encodeURIComponent(str))) out.push(ch.charCodeAt(0));
  return out;
}

function buildCodewords(bytes) {
  let version = 1;
  for (; version <= 7; version++) {
    const bits = 4 + (version < 10 ? 8 : 16) + bytes.length * 8;
    if (bits <= DATA[version - 1] * 8) break;
  }
  if (version > 7) return null;

  const bitsArr = [];
  const push = (val, len) => { for (let i = len - 1; i >= 0; i--) bitsArr.push((val >> i) & 1); };
  push(4, 4);                       // byte mode
  push(bytes.length, 8);            // 长度（v1–9 都是 8 位）
  bytes.forEach((b) => push(b, 8));
  const cap = DATA[version - 1] * 8;
  for (let i = 0; i < 4 && bitsArr.length < cap; i++) bitsArr.push(0);
  while (bitsArr.length % 8) bitsArr.push(0);
  const data = [];
  for (let i = 0; i < bitsArr.length; i += 8) {
    let v = 0;
    for (let j = 0; j < 8; j++) v = (v << 1) | bitsArr[i + j];
    data.push(v);
  }
  const pads = [0xec, 0x11];
  for (let i = 0; data.length < DATA[version - 1]; i++) data.push(pads[i % 2]);

  // 分块 → 纠错 → 交错
  const dataPer = DATA[version - 1] / BLOCKS[version - 1];
  const ecPer = EC[version - 1];
  const dBlocks = [];
  const eBlocks = [];
  for (let b = 0; b < BLOCKS[version - 1]; b++) {
    const chunk = data.slice(b * dataPer, (b + 1) * dataPer);
    dBlocks.push(chunk);
    eBlocks.push(rsRemainder(chunk, ecPer));
  }
  const out = [];
  if (BLOCKS[version - 1] === 1) {
    out.push(...dBlocks[0], ...eBlocks[0]);
  } else {
    for (let i = 0; i < dataPer; i++) for (const blk of dBlocks) out.push(blk[i]);
    for (let i = 0; i < ecPer; i++) for (const blk of eBlocks) out.push(blk[i]);
  }
  return { version, codewords: out };
}

/* ---------- 矩阵 ---------- */
const sizeOf = (v) => v * 4 + 17;

function newMatrix(v) {
  const n = sizeOf(v);
  const m = Array.from({ length: n }, () => new Array(n).fill(null));
  return m;
}

function placeFunction(m, v) {
  const n = sizeOf(v);
  const set = (x, y, dark) => { if (x >= 0 && y >= 0 && x < n && y < n) m[y][x] = dark ? 1 : 0; };
  // 定位图形 + 分隔带
  const finder = (ox, oy) => {
    for (let y = -1; y <= 7; y++) {
      for (let x = -1; x <= 7; x++) {
        const xx = ox + x;
        const yy = oy + y;
        if (xx < 0 || yy < 0 || xx >= n || yy >= n) continue;
        const on = x >= 0 && x <= 6 && y >= 0 && y <= 6
          && (x === 0 || x === 6 || y === 0 || y === 6 || (x >= 2 && x <= 4 && y >= 2 && y <= 4));
        set(xx, yy, on);
      }
    }
  };
  finder(0, 0);
  finder(n - 7, 0);
  finder(0, n - 7);
  // 时间图样
  for (let i = 8; i < n - 8; i++) {
    set(i, 6, i % 2 === 0);
    set(6, i, i % 2 === 0);
  }
  // 校正图形
  const pts = ALIGN[v - 1];
  for (const cy of pts) {
    for (const cx of pts) {
      if ((cx === 6 && cy === 6) || (cx === 6 && cy === n - 7) || (cx === n - 7 && cy === 6)) continue;
      for (let y = -2; y <= 2; y++) {
        for (let x = -2; x <= 2; x++) {
          const on = Math.max(Math.abs(x), Math.abs(y)) !== 1;
          set(cx + x, cy + y, on);
        }
      }
    }
  }
  // 深色模块
  set(8, n - 8, true);
  // 预留格式信息区域
  for (let i = 0; i < 9; i++) {
    if (m[8][i] === null) m[8][i] = 0;
    if (m[i][8] === null) m[i][8] = 0;
  }
  for (let i = 0; i < 8; i++) {
    if (m[8][n - 1 - i] === null) m[8][n - 1 - i] = 0;
    if (m[n - 1 - i][8] === null) m[n - 1 - i][8] = 0;
  }
  // 版本信息（v7）
  if (v >= 7) {
    let rem = v;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const bits = (v << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const on = (bits >> i) & 1;
      const a = n - 11 + (i % 3);
      const b = Math.floor(i / 3);
      set(a, b, on);
      set(b, a, on);
    }
  }
}

function reserved(m, v) {
  const n = sizeOf(v);
  const r = Array.from({ length: n }, () => new Array(n).fill(false));
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) r[y][x] = m[y][x] !== null;
  }
  return r;
}

function placeData(m, v, codewords) {
  const n = sizeOf(v);
  const bits = [];
  codewords.forEach((b) => { for (let i = 7; i >= 0; i--) bits.push((b >> i) & 1); });
  let k = 0;
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < n; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const y = ((right + 1) & 2) === 0 ? n - 1 - vert : vert;
        if (m[y][x] !== null) continue;
        m[y][x] = k < bits.length ? bits[k] : 0;
        k++;
      }
    }
  }
}

const MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x, y) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

function applyMask(m, v, mask, base, res) {
  const n = sizeOf(v);
  const out = m.map((row) => row.slice());
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (res[y][x]) continue;
      out[y][x] = base[y][x] ^ (MASKS[mask](x, y) ? 1 : 0);
    }
  }
  return out;
}

function formatBits(mask) {
  // 纠错等级 M = 00
  const data = (0 << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
}

function drawFormat(m, v, mask) {
  const n = sizeOf(v);
  const bits = formatBits(mask);
  const bit = (i) => (bits >> i) & 1;
  for (let i = 0; i <= 5; i++) m[8][i] = bit(i);
  m[8][7] = bit(6);
  m[8][8] = bit(7);
  m[7][8] = bit(8);
  for (let i = 9; i < 15; i++) m[14 - i][8] = bit(i);
  for (let i = 0; i < 8; i++) m[8][n - 1 - i] = bit(i);
  for (let i = 8; i < 15; i++) m[n - 15 + i][8] = bit(i);
  m[n - 8][8] = 1;
}

function penalty(m) {
  const n = m.length;
  let score = 0;
  // 连续同色 / 2x2 / 平衡
  for (let y = 0; y < n; y++) {
    let run = 1;
    for (let x = 1; x < n; x++) {
      if (m[y][x] === m[y][x - 1]) run++;
      else { if (run >= 5) score += run - 2; run = 1; }
    }
    if (run >= 5) score += run - 2;
  }
  for (let x = 0; x < n; x++) {
    let run = 1;
    for (let y = 1; y < n; y++) {
      if (m[y][x] === m[y - 1][x]) run++;
      else { if (run >= 5) score += run - 2; run = 1; }
    }
    if (run >= 5) score += run - 2;
  }
  for (let y = 0; y < n - 1; y++) {
    for (let x = 0; x < n - 1; x++) {
      const c = m[y][x];
      if (c === m[y][x + 1] && c === m[y + 1][x] && c === m[y + 1][x + 1]) score += 3;
    }
  }
  let dark = 0;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) dark += m[y][x];
  const ratio = (dark * 100) / (n * n);
  score += Math.floor(Math.abs(ratio - 50) / 5) * 10;
  return score;
}

/**
 * 把一段文字变成二维码矩阵。
 * @returns {{ size:number, modules:number[][] }|null}
 */
export function qrMatrix(text) {
  const bytes = utf8Bytes(String(text == null ? '' : text)).slice(0, 120);
  const built = buildCodewords(bytes);
  if (!built) return null;
  const { version, codewords } = built;
  const base = newMatrix(version);
  placeFunction(base, version);
  const res = reserved(base, version);
  placeData(base, version, codewords);

  let best = null;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const cand = applyMask(base, version, mask, base, res);
    drawFormat(cand, version, mask);
    const score = penalty(cand);
    if (score < bestScore) { bestScore = score; best = cand; }
  }
  return { size: sizeOf(version), modules: best };
}
