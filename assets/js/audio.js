// audio.js — 所有声音都是 Web Audio 现场合成的
// ---------------------------------------------------------------------------
// 没有 mp3、没有 wav，一个音频文件都没有。原因有三个：
//   1. 离线可用 —— 站点是纯静态的，多一个音频就多一次请求/多一份体积；
//   2. 可以"通感" —— 同一段噪声换一个滤波器参数，就是另一种纸、另一支笔；
//   3. 不泄露 —— 声音不落盘，也不经过网络。
// 代价是必须自己捏音色，所以下面每个函数都是一段"配方"，而不是一次播放。

const AC = window.AudioContext || window.webkitAudioContext || null;

let acx = null;          // AudioContext，第一次有用户手势时才创建
let master = null;       // 总音量
let noiseW = null;       // 白噪声
let noiseB = null;       // 布朗噪声（低频更厚，用来做"咚"和纸的厚度）
let enabled = true;
let volume = 0.75;
let lastKey = 0;
let unlocked = false;

const supported = () => !!AC;

/* ---------- 基础设施 ---------- */

/** 在给定上下文上搭总线。OfflineAudioContext 注入时也走这里。 */
function initGraph() {
  master = acx.createGain();
  master.gain.value = volume;
  // 只做兜底式的软限幅。阈值低、比例高的话，连续的打字声会被"泵"得一鼓一鼓，
  // 听感反而更吵（第一次做这份声音时就栽在这上面）
  const comp = acx.createDynamicsCompressor();
  comp.threshold.value = -10;
  comp.knee.value = 20;
  comp.ratio.value = 2.5;
  comp.attack.value = 0.015;
  comp.release.value = 0.20;
  master.connect(comp);
  comp.connect(acx.destination);
  noiseW = makeNoise(acx, 2, false);
  noiseB = makeNoise(acx, 2, true);
}

function ensure() {
  if (!AC) return null;
  if (!acx) {
    try {
      acx = new AC();
    } catch (e) {
      return null;
    }
    initGraph();
  }
  // OfflineAudioContext 没有 resume，别乱调
  if (acx.state === 'suspended' && typeof acx.resume === 'function' && !acx.startRendering) {
    acx.resume().catch(() => {});
  }
  return acx;
}

function makeNoise(c, secs, brown) {
  const n = Math.max(1, Math.floor(c.sampleRate * secs));
  const buf = c.createBuffer(1, n, c.sampleRate);
  const d = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < n; i++) {
    const w = Math.random() * 2 - 1;
    if (brown) {
      last = (last + 0.02 * w) / 1.02;
      d[i] = last * 3.2;
    } else {
      d[i] = w;
    }
  }
  return buf;
}

/** 一段噪声：滤波器 + 指数包络。绝大多数音色的基本粒子。 */
function burst(o) {
  const c = ensure();
  if (!c) return;
  const t0 = c.currentTime + (o.at || 0);
  const dur = Math.max(0.008, o.dur || 0.05);
  const src = c.createBufferSource();
  src.buffer = o.brown ? noiseB : noiseW;
  src.playbackRate.value = 0.86 + Math.random() * 0.3;

  const f = c.createBiquadFilter();
  f.type = o.filter || 'bandpass';
  const f0 = Math.max(40, o.freq || 2000);
  f.frequency.setValueAtTime(f0, t0);
  if (o.freq2) f.frequency.exponentialRampToValueAtTime(Math.max(40, o.freq2), t0 + dur);
  f.Q.value = o.q == null ? 1 : o.q;

  const g = c.createGain();
  const att = Math.min(o.attack == null ? 0.003 : o.attack, dur * 0.5);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, o.gain == null ? 0.1 : o.gain), t0 + att);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

  src.connect(f);
  f.connect(g);
  g.connect(master);
  src.start(t0, Math.random() * 1.2, dur + 0.05);
  src.stop(t0 + dur + 0.06);
}

/** 一条正弦/三角波：纸的"身体"，给噪声一个重量。 */
function tone(o) {
  const c = ensure();
  if (!c) return;
  const t0 = c.currentTime + (o.at || 0);
  const dur = Math.max(0.02, o.dur || 0.1);
  const osc = c.createOscillator();
  osc.type = o.type || 'sine';
  osc.frequency.setValueAtTime(Math.max(20, o.f0 || 200), t0);
  if (o.f1) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.f1), t0 + dur);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, o.gain || 0.1), t0 + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g);
  g.connect(master);
  osc.start(t0);
  osc.stop(t0 + dur + 0.03);
}

const on = () => enabled && supported();

/* ===========================================================================
   真实录音
   ---------------------------------------------------------------------------
   合成音试了三版都不像（先是机械键盘，再是鞭炮），所以这里改成用真录音。
   素材来自 Wikimedia Commons，全部 CC0 / 公有领域，具体出处见
   inksime/assets/audio/CREDITS.md，切法与滤波在 build/build-audio.mjs。
   兜底策略：任何一个文件缺了，就退回下面的合成实现，功能不会因此消失。
   =========================================================================== */

const SAMPLES = {};
const SAMPLE_IDS = ['write-soft', 'write-crisp', 'press', 'peel', 'page', 'slide', 'click', 'seal'];
const BUNDLED = (typeof window !== 'undefined' && window.__inksimeAudio) || null;
let preloadPromise = null;

function b64buf(b64) {
  const bin = atob(b64);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return u8.buffer;
}

async function fetchSample(c, id) {
  // 单文件版把音频内联成 data: URI。这里不能 fetch(data:) ——
  // CSP 的 connect-src 里没有 data:，会被拦掉，所以手工解 base64。
  if (BUNDLED && BUNDLED[id]) {
    return c.decodeAudioData(b64buf(String(BUNDLED[id]).replace(/^data:[^,]*,/, '')));
  }
  const res = await fetch('./assets/audio/' + id + '.mp3');
  if (!res.ok) throw new Error('missing ' + id);
  return c.decodeAudioData(await res.arrayBuffer());
}

/** 解码全部录音。失败就静默降级到合成音。 */
export function preload(ctx) {
  if (preloadPromise) return preloadPromise;
  preloadPromise = (async () => {
    const c = ctx || ensure();
    if (!c) return false;
    await Promise.all(SAMPLE_IDS.map(async (id) => {
      try { SAMPLES[id] = await fetchSample(c, id); } catch (e) { /* 退集合成 */ }
    }));
    return !!SAMPLES['write-soft'];
  })();
  return preloadPromise;
}

export const hasSamples = () => SAMPLE_IDS.every((id) => !!SAMPLES[id]);

/** 从真实录音里放一颗"摩擦颗粒"：随机起点，让每一下都不一样。 */
function realGrain(id, { at = 0, gain = 0.1, dur = 0.34, rate = 1 } = {}) {
  const c = ensure();
  const buf = SAMPLES[id];
  if (!c || !buf) return false;
  const t0 = c.currentTime + at;
  const tail = dur + 0.16;
  const maxOff = Math.max(0, buf.duration - tail - 0.05);
  const src = c.createBufferSource();
  src.buffer = buf;
  src.playbackRate.value = rate * (0.97 + Math.random() * 0.07);
  const g = c.createGain();
  // 起音 20ms、收尾 100ms 左右：真实录音也不能硬切，否则每一下都"嗒"
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.linearRampToValueAtTime(gain, t0 + 0.020);
  g.gain.setTargetAtTime(gain * 0.92, t0 + 0.020, 0.12);
  g.gain.setTargetAtTime(0.0001, t0 + dur * 0.55, dur * 0.34);
  src.connect(g);
  g.connect(master);
  src.start(t0, Math.random() * maxOff, tail);
  src.stop(t0 + tail + 0.02);
  return true;
}

/* ---------------------------------------------------------------------------
   书写循环
   早期版本是"一次按键 = 切一小段录音"，但那不成立：真实录音本身有强弱起伏，
   切出来的片段之间必然出现空洞，听起来还是一段一段的。
   现在的做法是——整段真实书写循环播放，按键只把音量轻轻推一下。
   这才是连续的摩擦，也是"沙沙"的来源。
   --------------------------------------------------------------------------- */
let writeLoop = null;
const HOLD = 0.26;      // 停手之后多久开始淡出（音频时间，不是墙钟时间）

function writeOn(p, T) {
  const c = ensure();
  const buf = SAMPLES[p.sample];
  if (!c || !buf) return false;
  const now = c.currentTime;
  const level = Math.max(0.0002, p.sg * T.g);

  if (!(writeLoop && writeLoop.id === p.sample)) {
    writeOff(0.02);
    const src = c.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.playbackRate.value = T.rate * (0.97 + Math.random() * 0.06);
    const lv = c.createGain();
    lv.gain.value = 0.0001;
    const acc = c.createGain();
    acc.gain.value = 1;
    src.connect(lv);
    lv.connect(acc);
    acc.connect(master);
    src.start(0, Math.random() * buf.duration);
    writeLoop = { src, lv, acc, id: p.sample };
  }

  // 淡入 → 保持 → 到点淡出，全部排在音频时间轴上。
  // 用 setTimeout 排淡出会同时坏两件事：离线渲染时瞬间触发，
  // 以及后台标签页被节流时淡出会迟到。
  const g = writeLoop.lv.gain;
  g.cancelScheduledValues(now);
  g.setValueAtTime(Math.max(0.0001, g.value), now);
  g.setTargetAtTime(level, now, 0.04);
  g.setTargetAtTime(0.0001, now + HOLD, 0.10);

  // 每一下只做一个很轻的隆起：够证明"你按了"，又不至于变成节奏
  const a = writeLoop.acc.gain;
  a.cancelScheduledValues(now);
  a.setValueAtTime(1.20, now);
  a.setTargetAtTime(1, now + 0.012, 0.08);
  return true;
}

function writeOff(fade = 0.09) {
  if (!writeLoop) return;
  const l = writeLoop;
  writeLoop = null;
  const c = ensure();
  if (!c) return;
  l.lv.gain.cancelScheduledValues(c.currentTime);
  l.lv.gain.setTargetAtTime(0.0001, c.currentTime, fade);
  setTimeout(() => { try { l.src.stop(); } catch (e) { /* 已经停了 */ } }, 900);
}

/** 放一整下（不循环、不随机起点）。 */
function realHit(id, { at = 0, gain = 0.5, offset = 0, dur = 0, rate = 1 } = {}) {
  const c = ensure();
  const buf = SAMPLES[id];
  if (!c || !buf) return false;
  const t0 = c.currentTime + at;
  const d = Math.min(dur || buf.duration - offset, buf.duration - offset);
  const src = c.createBufferSource();
  src.buffer = buf;
  src.playbackRate.value = rate;
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.linearRampToValueAtTime(gain, t0 + 0.005);
  g.gain.setTargetAtTime(0.0001, t0 + d * 0.55, d * 0.24);
  src.connect(g);
  g.connect(master);
  src.start(t0, offset, d);
  src.stop(t0 + d + 0.03);
  return true;
}

/* ===========================================================================
   书写：一条"摩擦床" + 一颗"摩擦颗粒"
   ---------------------------------------------------------------------------
   第一版是错的，记在这里免得以后再犯：那版把每个字符做成一段 30–55ms 的
   窄带通噪声脉冲。带通 + 短衰减 + 2ms 起音，在听感上就是"哒"——那正是
   机械键盘的声音，敲快点自然就成了机关枪。

   真实的笔在纸上，是**连续的摩擦**：笔画之间互相叠着，没有一个是"点"。
   所以这里改成两层：
     · bed    一条循环的、被高通/低通塑过形、还带轻微幅度抖动的摩擦声，
              只在打字时淡入，停手约 200ms 后淡出。它负责"沙"。
     · grain  每个字符一颗 100–190ms 的宽频噪声，起音 15–30ms（慢！，
              没有瞬态就没有"哒"），靠三层滤波塑出纸的质感。它负责"声"。
   两层叠起来才是沙沙声。纯靠颗粒，永远像键盘。
   =========================================================================== */

// rate 噪声播放速度（越低越钝、越像厚纸）／hp·lp 通带／pk 纸的共振峰
const KEYP = {
  journal: { sample: 'write-soft', sg: 0.200, rate: 0.58, hp: 280, lp: 4000, pk: 1200, pkq: 0.50, dur: 0.150, att: 0.038, g: 0.064, bed: 0.030 },
  note:    { sample: 'write-soft', sg: 0.180, rate: 0.70, hp: 360, lp: 4300, pk: 1450, pkq: 0.52, dur: 0.140, att: 0.034, g: 0.056, bed: 0.025 },
  sticker: { sample: 'write-crisp', sg: 0.260, rate: 0.86, hp: 500, lp: 4700, pk: 1750, pkq: 0.55, dur: 0.120, att: 0.030, g: 0.050, bed: 0.020 },
  todo:    { sample: 'write-crisp', sg: 0.240, rate: 0.82, hp: 580, lp: 4600, pk: 1700, pkq: 0.60, dur: 0.100, att: 0.026, g: 0.042, bed: 0.014 },
  ledger:  { rate: 1.0,  hp: 900, lp: 5200, pk: 2100, pkq: 1.00, dur: 0.070, att: 0.010, g: 0.055, bed: 0.0, click: true },
  search:  { sample: 'write-crisp', sg: 0.100, rate: 0.75, hp: 600, lp: 3900, pk: 1500, pkq: 0.58, dur: 0.080, att: 0.022, g: 0.024, bed: 0.010 },
  quote:   { sample: 'write-soft', sg: 0.190, rate: 0.64, hp: 420, lp: 4100, pk: 1350, pkq: 0.52, dur: 0.140, att: 0.034, g: 0.046, bed: 0.022 },
};

/* ---------- 摩擦床 ---------- */
let bed = null;          // { src, gain, hp, lp, pk, lfo, depth }
let bedTimer = 0;
let bedProfile = '';

function bedMake() {
  const c = ensure();
  if (!c || bed) return bed;
  const src = c.createBufferSource();
  src.buffer = noiseW;
  src.loop = true;
  src.playbackRate.value = 0.72 + Math.random() * 0.1;

  const hp = c.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 400;
  hp.Q.value = 0.5;

  const lp = c.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 4200;
  lp.Q.value = 0.4;

  const pk = c.createBiquadFilter();
  pk.type = 'peaking';
  pk.frequency.value = 1400;
  pk.Q.value = 0.55;
  pk.gain.value = 1.5;

  // 包络：0 → 目标音量，用来淡入淡出
  const gain = c.createGain();
  gain.gain.value = 0.0001;

  // 一点点幅度抖动：手在动，摩擦就不会是一条死平的白噪。
  // 注意它必须**串联**成一个乘数（1 ± 0.18），不能直接接到 gain.gain 上——
  // AudioParam 是相加的，那样淡出到 0 之后抖动还在 ±0.012 摆，
  // 会留下一条永远循环的、一秒钟噗一下的鬼声。
  const mod = c.createGain();
  mod.gain.value = 1;
  const lfo = c.createOscillator();
  lfo.type = 'sine';
  lfo.frequency.value = 0.7 + Math.random() * 0.9;
  const depth = c.createGain();
  depth.gain.value = 0.18;
  lfo.connect(depth);
  depth.connect(mod.gain);
  lfo.start();

  src.connect(hp);
  hp.connect(lp);
  lp.connect(pk);
  pk.connect(gain);
  gain.connect(mod);
  mod.connect(master);
  src.start();

  bed = { src, gain, mod, hp, lp, pk, lfo, depth };
  return bed;
}

function bedOn(p, T) {
  const c = ensure();
  if (!c) return;
  clearTimeout(bedTimer);
  const b = bedMake();
  if (!b) return;
  // grain 的参数一变，床也要跟着换纸
  if (bedProfile !== p) {
    bedProfile = p;
    const t = c.currentTime;
    b.hp.frequency.setTargetAtTime(p.hp * 0.9, t, 0.05);
    b.lp.frequency.setTargetAtTime(p.lp * 0.95, t, 0.05);
    b.pk.frequency.setTargetAtTime(p.pk, t, 0.05);
  }
  b.gain.gain.setTargetAtTime(Math.max(0.0001, p.bed * ((T && T.g) || 1)), c.currentTime, 0.06);
}

function bedOffWhenIdle() {
  clearTimeout(bedTimer);
  bedTimer = setTimeout(() => {
    const c = ensure();
    if (!c || !bed) return;
    bed.gain.gain.setTargetAtTime(0.0001, c.currentTime, 0.10);
  }, 190);
}

function bedKill() {
  clearTimeout(bedTimer);
  if (!bed) return;
  try {
    bed.gain.gain.setTargetAtTime(0.0001, bed.src.context.currentTime, 0.02);
    const b = bed;
    setTimeout(() => { try { b.src.stop(); b.lfo.stop(); } catch (e) { /* 已经停了 */ } }, 160);
  } catch (e) { /* ignore */ }
  bed = null;
  bedProfile = '';
}

/* 书写质感三档：只改"轻重"和"亮度"，不改音色本身，所以听起来还是同一种笔 */
const TOUCH = {
  soft:  { g: 0.60, att: 1.60, lp: 0.78, rate: 0.96 },
  std:   { g: 1.00, att: 1.00, lp: 1.00, rate: 1.00 },
  crisp: { g: 1.15, att: 0.62, lp: 1.22, rate: 1.05 },
};
let touchMode = 'std';
// 书写音默认关闭：写字的时候安静点更好。
// 注意这个开关不能叫 writeOn —— 下面已经有一个同名的函数在起循环。
let writeAudio = false;
const TOUCH_OF = () => TOUCH[touchMode] || TOUCH.std;

/** 一颗摩擦颗粒：噪声 → 高通 → 低通 → 共振峰 → 慢起慢落 */
function grain(o) {
  const c = ensure();
  if (!c) return;
  const t0 = c.currentTime + (o.at || 0);
  const dur = Math.max(0.04, o.dur || 0.14);
  const att = Math.min(o.att || 0.02, dur * 0.45);

  const src = c.createBufferSource();
  src.buffer = noiseW;
  // 播放速度是这里最重要的随机量：它整体移动噪声的频谱，
  // 让每一下的"纸"都不一样，而不是同一个采样重复 N 次
  src.playbackRate.value = o.rate * (0.9 + Math.random() * 0.2);

  const hp = c.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = o.hp * (0.9 + Math.random() * 0.2);
  hp.Q.value = 0.5;

  const lp = c.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = o.lp * (0.88 + Math.random() * 0.24);
  lp.Q.value = 0.5;

  // 共振峰：只做一点点宽而固定的中频隆起。
  // 这里曾经把频率和增益都随机化（1.3–1.9kHz 乱跳、最高 +7dB）——
  // 噪声一旦被那样窄带共振，每一颗就变成一个"随机音高的啪"，
  // 十个字符就是十声乱跳的爆响，也就是鞭炮。频率固定、增益压到 1.5dB 才回到纸。
  const pk = c.createBiquadFilter();
  pk.type = 'peaking';
  pk.frequency.value = o.pk;
  pk.Q.value = o.pkq;
  pk.gain.value = 1.5;

  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.linearRampToValueAtTime(Math.max(0.0002, o.gain), t0 + att);       // 慢起音：没有这个就是"哒"
  g.gain.setTargetAtTime(o.gain * 0.74, t0 + att, dur * 0.30);              // 平段（落差小 = 没有"攻"）
  g.gain.setTargetAtTime(0.0001, t0 + att + dur * 0.55, dur * 0.30);        // 长长的尾巴

  src.connect(hp);
  hp.connect(lp);
  lp.connect(pk);
  pk.connect(g);
  g.connect(master);

  src.start(t0, Math.random() * 1.4, dur + 0.12);
  src.stop(t0 + dur + 0.14);
}

/**
 * 一个字符的声音。
 * @param {string} profile journal / note / sticker / todo / ledger / search / quote
 * @param {string} kind    type（打字）/ erase（删除）/ enter（换行）/ paste（粘贴）
 */
export function key(profile = 'note', kind = 'type') {
  if (!on() || !writeAudio) return;     // 书写音关掉时，打字完全无声
  const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
  if (now - lastKey < 11) return;
  lastKey = now;

  const p = KEYP[profile] || KEYP.note;
  const T = TOUCH_OF();
  const erase = kind === 'erase';
  const enter = kind === 'enter';

  // —— 首选：循环播放整段真实书写 ——
  if (p.sample && SAMPLES[p.sample]) {
    writeOn(p, T);
    return;
  }

  // —— 兜底：录音没装载时用合成音 ——
  if (p.bed > 0 && !erase) bedOn(p, T);
  if (p.bed > 0) bedOffWhenIdle();

  grain({
    rate: p.rate * (erase ? 0.86 : 1),
    hp: p.hp * (erase ? 0.92 : 1),
    lp: p.lp * T.lp * (erase ? 0.82 : 1),
    pk: p.pk * (erase ? 0.9 : 1),
    pkq: p.pkq,
    dur: p.dur * (erase ? 1.25 : 1),
    att: Math.max(0.018, p.att * T.att * (erase ? 1.2 : 1)),
    gain: p.g * T.g * (erase ? 0.60 : 1) * (0.90 + Math.random() * 0.20),
  });

  // 账本本来就是手感很硬的输入：保留一个短促的"嗒"
  if (p.click) burst({ freq: 1250, q: 5, dur: 0.014, gain: p.g * 0.5, at: 0.004 });

  if (enter) {
    // 换行=笔离开纸面、纸被轻轻推了一下：更低更厚，尾巴更长
    grain({ rate: p.rate * 0.7, hp: p.hp * 0.6, lp: p.lp * 0.7, pk: p.pk * 0.7, pkq: 0.7,
      dur: 0.2, att: 0.03, gain: p.g * 0.75, at: 0.03 });
  }
  if (kind === 'paste') {
    grain({ rate: 0.55, hp: 260, lp: 3800, pk: 1200, pkq: 0.6, dur: 0.3, att: 0.05, gain: 0.07, at: 0.01 });
  }
}

/* ---------- 贴纸：撕下背胶，按上去 ---------- */
const PAPERTONE = {
  cream: { k: 1.0, d: 1.0 },
  kraft: { k: 0.72, d: 1.2 },
  yellow: { k: 1.08, d: 0.94 },
  rose: { k: 1.02, d: 1.0 },
  sky: { k: 1.05, d: 0.96 },
  grid: { k: 0.96, d: 1.0 },
  dots: { k: 0.98, d: 1.0 },
  ink: { k: 0.9, d: 0.88 },
};

/**
 * 一张贴纸落到板子上。
 * 三拍：揭背胶（一段连续的粘胶撕裂）→ 按下去（纸对纸的一巴掌）→ 贴住（挤出空气）。
 * 第一版把"按"做成了低频正弦下坠，听起来像敲了一下鼓；纸没有鼓腔，
 * 所以这里把低频压到很低，主力交给 3kHz 以下的宽频噪声——那才是纸的声音。
 */
export function stick(paper = 'yellow') {
  if (!on()) return;
  const t = PAPERTONE[paper] || { k: 1, d: 1 };

  // —— 首选：真实录音。揭背胶（0.28s）→ 按下去（0.16s 后）——
  if (SAMPLES.press || SAMPLES.peel) {
    const rate = Math.max(0.72, Math.min(1.15, t.k * 0.95));
    if (SAMPLES.peel) realHit('peel', { gain: 0.040, dur: 0.26, rate });
    if (SAMPLES.press) realHit('press', { at: 0.15, gain: 0.095, dur: 0.38, rate });
    return;
  }

  // —— 兜底：合成 ——
  for (let i = 0; i < 6; i++) {
    grain({
      rate: 1.05 + Math.random() * 0.45,
      hp: 2100 * t.k, lp: 6600, pk: 3200 * t.k, pkq: 0.9,
      dur: 0.050 + Math.random() * 0.040,
      att: 0.012,
      gain: 0.024 + Math.random() * 0.014,
      at: 0.006 + i * 0.017 + Math.random() * 0.006,
    });
  }
  burst({ filter: 'lowpass', freq: 780 * t.k, q: 0.7, dur: 0.11, gain: 0.030, at: 0.014, attack: 0.020 });
  burst({ filter: 'lowpass', freq: 3000 * t.k, q: 0.6, dur: 0.060, gain: 0.125, at: 0.132, attack: 0.002 });
  burst({ filter: 'bandpass', freq: 1050 * t.k, q: 0.9, dur: 0.050, gain: 0.060, at: 0.132, attack: 0.002 });
  tone({ type: 'sine', f0: 165 * t.k, f1: 100 * t.k, dur: 0.048, gain: 0.042, at: 0.134 });
  burst({ filter: 'lowpass', freq: 1850 * t.k, q: 0.8, dur: 0.080, gain: 0.048, at: 0.168, attack: 0.012 });
  burst({ filter: 'bandpass', freq: 600 * t.k, q: 0.7, dur: 0.070, gain: 0.026, at: 0.172, attack: 0.016 });
  burst({ filter: 'lowpass', freq: 4200 * t.k, q: 1.0, dur: 0.032, gain: 0.038, at: 0.224, attack: 0.006 });
  burst({ filter: 'lowpass', freq: 5200 * t.k, q: 1.1, dur: 0.024, gain: 0.024, at: 0.252, attack: 0.006 });
}

/* ===========================================================================
   贴纸的物理动作
   ---------------------------------------------------------------------------
   书写音去掉之后，声音就只留给"动手"：拿起、放下、贴、撕、丢。
   素材都来自那四段真实录音，用不同增益 / 时长 / 播放速率做出区别。
   =========================================================================== */

/** 把贴纸从板子上揭起来 */
export function lift() {
  if (!on()) return;
  if (SAMPLES.peel) { realHit('peel', { gain: 0.72, dur: 0.17, rate: 1.08 }); return; }
  burst({ filter: 'highpass', freq: 2400, q: 1.1, dur: 0.09, gain: 0.045, attack: 0.008 });
}

/** 贴纸落回板子上（松手） */
export function settle() {
  if (!on()) return;
  if (SAMPLES.press) { realHit('press', { gain: 0.11, dur: 0.26, rate: 1.0 }); return; }
  burst({ filter: 'lowpass', freq: 2600, q: 0.7, dur: 0.08, gain: 0.08, attack: 0.003 });
}

/* ---------- 环境底噪：雨 / 纸 / 钟 ----------
   默认关。开了以后只是在"动的时候"轻轻响一点，停手就退回去，
   不占带宽、不落盘，全用已有噪声 + 滤波器现搭。
   ---------------------------------------------- */
let amb = null;      // { kind, src, gain, timer }
let ambKind = 'off';

export const ambientKind = () => ambKind;

export function ambient(kind = 'off', { level = 1 } = {}) {
  if (!supported()) return;
  const c = ensure();
  if (!c) return;
  if (amb) {
    try { amb.src.stop(); } catch (e) { /* 已经停了 */ }
    if (amb.timer) clearInterval(amb.timer);
    amb = null;
  }
  ambKind = kind || 'off';
  if (ambKind === 'off') return;

  const g = c.createGain();
  g.gain.value = 0.0001;
  g.connect(master);

  if (ambKind === 'clock') {
    // 钟：不铺底噪，只每两秒轻轻"嗒"一下
    amb = { kind: ambKind, src: { stop() {} }, gain: g, timer: 0 };
    amb.timer = setInterval(() => {
      if (!ambKind || ambKind !== 'clock' || !enabled) return;
      const cc = ensure();
      if (!cc) return;
      burst({ filter: 'bandpass', freq: 2400, q: 9, dur: 0.02, gain: 0.045 * level, attack: 0.001 });
    }, 2000);
    return;
  }

  const src = c.createBufferSource();
  src.buffer = ambKind === 'rain' ? noiseW : noiseB;
  src.loop = true;
  const f = c.createBiquadFilter();
  if (ambKind === 'rain') {
    f.type = 'bandpass';
    f.frequency.value = 1500;
    f.Q.value = 0.5;
  } else {
    f.type = 'lowpass';
    f.frequency.value = 620;
    f.Q.value = 0.3;
  }
  src.connect(f);
  f.connect(g);
  src.start();
  const base = (ambKind === 'rain' ? 0.075 : 0.06) * level;
  g.gain.setTargetAtTime(base, c.currentTime, 0.9);
  amb = { kind: ambKind, src, gain: g, timer: 0, base };
}

/** 有动作的时候稍微响一点，松手再退回去 */
export function ambientSwell(x = 1) {
  if (!amb || !acx || amb.kind === 'clock') return;
  const base = amb.base || 0.06;
  amb.gain.gain.setTargetAtTime(base * clamp01(x), acx.currentTime, 0.12);
}
function clamp01(x) {
  return Math.max(0.55, Math.min(1.7, Number(x) || 1));
}

/** 拖到回收站上方：桶"张了一下嘴" */
export function hoverBin() {
  if (!on()) return;
  if (SAMPLES.peel) { realHit('peel', { gain: 1.25, dur: 0.11, rate: 1.25 }); return; }
  burst({ freq: 1800, q: 3, dur: 0.02, gain: 0.03 });
}

/** 拉出一条连线：一笔划过去 */
export function linkTick() {
  if (!on()) return;
  if (SAMPLES.press) { realHit('press', { gain: 0.167, dur: 0.16, rate: 1.3 }); return; }
  burst({ filter: 'bandpass', freq: 2600, q: 1.2, dur: 0.06, gain: 0.03, attack: 0.01 });
}

/** 剪断连线：绷紧的绳子被剪开——一声高频的"嘣"，接一段向下滑的余音 */
export function snip() {
  if (!on()) return;
  // 刀口：很窄的高频爆点
  burst({ filter: 'bandpass', freq: 3600, q: 7, dur: 0.03, gain: 0.32, attack: 0.001 });
  burst({ filter: 'highpass', freq: 2400, q: 0.8, dur: 0.05, gain: 0.16, attack: 0.001 });
  // 绷断的余音：从 900 落到 300，短促地收掉
  burst({ filter: 'bandpass', freq: 900, freq2: 320, q: 2.2, dur: 0.16, gain: 0.12, attack: 0.004 });
  // 一点点沉闷的"咚"，给打击感
  tone({ type: 'triangle', f0: 150, f1: 58, dur: 0.13, gain: 0.16 });
}

/** 笔尖划过纸面：短、轻、带一点摩擦的沙沙声 */
export function penStroke() {
  if (!on()) return;
  burst({ filter: 'bandpass', freq: 1500, freq2: 900, q: 1.4, dur: 0.09, gain: 0.10, attack: 0.006 });
  burst({ filter: 'highpass', freq: 3200, q: 0.7, dur: 0.04, gain: 0.035, attack: 0.002 });
}

/** 锁定 / 解锁：夹子扣上的"咔" */
export function latch() {  if (!on()) return;
  burst({ filter: 'bandpass', freq: 2200, q: 5, dur: 0.055, gain: 0.85, attack: 0.001 });
  burst({ filter: 'lowpass', freq: 900, q: 1, dur: 0.10, gain: 0.70, at: 0.010, attack: 0.004 });
}

/* ---------- 页面级动作 ---------- */

/** 翻页：日历翻月、手账翻页 */
export function pageTurn() {
  if (!on()) return;
  if (SAMPLES.page) { realHit('page', { gain: 0.068, dur: 1.0 }); return; }
  if (SAMPLES.press) realHit('press', { gain: 0.16, dur: 0.3, rate: 0.9 });
}

/** 抽屉打开：编辑面板滑入 */
export function drawerOpen() {
  if (!on()) return;
  if (SAMPLES.slide) { realHit('slide', { gain: 0.177, dur: 0.30, rate: 1.08 }); return; }
  burst({ filter: 'highpass', freq: 1800, q: 0.8, dur: 0.22, gain: 0.05, attack: 0.03 });
}

/** 抽屉合上：滑回去，最后轻轻落定 */
export function drawerClose() {
  if (!on()) return;
  if (SAMPLES.slide) realHit('slide', { gain: 0.15, dur: 0.24, rate: 0.95 });
  if (SAMPLES.press) realHit('press', { gain: 0.12, dur: 0.16, at: 0.15, rate: 1.12 });
}

/** 手动保存成功：扣上笔帽 + 合上本子 */
export function saveDone() {
  if (!on()) return;
  if (SAMPLES.click) realHit('click', { gain: 0.16, dur: 0.26, rate: 1.05 });
  // 本子合上的那一下：翻页声压低速率变暗，再加一点低频重量
  if (SAMPLES.page) realHit('page', { gain: 0.11, dur: 0.30, at: 0.09, rate: 0.84 });
  tone({ type: 'sine', f0: 148, f1: 92, dur: 0.14, gain: 0.075, at: 0.10 });
}

/** 时间胶囊拆封：封口被撕开 */
export function unseal() {
  if (!on()) return;
  if (SAMPLES.seal) { realHit('seal', { gain: 0.143, dur: 0.6, rate: 1.0 }); return; }
  tear(0.5);
}

/** 铺开一张新纸：新建空白剪贴板 */
export function spread() {
  if (!on()) return;
  if (SAMPLES.slide) { realHit('slide', { gain: 0.146, dur: 0.42, rate: 0.88 }); return; }
  burst({ filter: 'highpass', freq: 1500, q: 0.7, dur: 0.3, gain: 0.05, attack: 0.05 });
}

/* ---------- 撕纸 ---------- */
/**
 * @param {number} power 0..1，贴纸越大撕得越"长"
 */
export function tear(power = 0.6) {
  if (!on()) return;
  const p = 0.55 + Math.min(1, Math.max(0, power)) * 0.65;

  // 主撕裂：一串断断续续的纤维崩断，时间随机才不会像机器
  const n = 11;
  for (let i = 0; i < n; i++) {
    const at = Math.random() * 0.28;
    burst({
      freq: 1500 + Math.random() * 3800,
      freq2: 650 + Math.random() * 900,
      q: 2 + Math.random() * 4,
      dur: 0.045 + Math.random() * 0.10,
      gain: (0.045 + Math.random() * 0.075) * p,
      at,
    });
  }
  // 低频厚度：没有这一层，听起来像电流噪声而不是纸
  burst({ brown: true, filter: 'lowpass', freq: 520, q: 0.6, dur: 0.34, gain: 0.10 * p, attack: 0.012 });
  // 一条从低到高的"嘶"，是撕口在推进
  burst({ filter: 'highpass', freq: 900, freq2: 5200, q: 0.7, dur: 0.30, gain: 0.085 * p, attack: 0.06 });
  // 收尾：边缘的一下轻响
  burst({ freq: 2800, q: 1.8, dur: 0.06, gain: 0.05 * p, at: 0.30 });
}

/* ---------- 飞向回收站时的一点风 ---------- */
export function fling() {
  if (!on()) return;
  burst({ filter: 'bandpass', freq: 420, freq2: 1500, q: 0.5, dur: 0.34, gain: 0.045, attack: 0.10 });
}

/* ---------- 落进回收站 ---------- */
export function drop() {
  if (!on()) return;
  // 桶盖的一声轻脆
  burst({ freq: 1900, q: 7, dur: 0.018, gain: 0.085 });
  // 咚：音高快速下坠，这是"有重量的东西掉进去了"
  tone({ type: 'sine', f0: 196, f1: 52, dur: 0.145, gain: 0.245, at: 0.004 });
  burst({ brown: true, filter: 'lowpass', freq: 760, q: 0.7, dur: 0.11, gain: 0.115, at: 0.004 });
  // 纸团在桶底散开
  burst({ freq: 2400, q: 1.6, dur: 0.05, gain: 0.045, at: 0.10 });
  burst({ freq: 3100, q: 1.6, dur: 0.04, gain: 0.03, at: 0.15 });
  tone({ type: 'sine', f0: 96, f1: 62, dur: 0.10, gain: 0.09, at: 0.10 });
}

/* ---------- 从回收站捡回来 ---------- */
export function pickup() {
  if (!on()) return;
  tone({ type: 'triangle', f0: 300, f1: 540, dur: 0.14, gain: 0.21 });
  burst({ freq: 3000, q: 1.4, dur: 0.055, gain: 0.12 });
  burst({ freq: 2200, q: 1.8, dur: 0.045, gain: 0.095, at: 0.07 });
}

/* ---------- 界面 ---------- */
export function tap(gain = 0.026) {
  if (!on()) return;
  burst({ freq: 2200, q: 3, dur: 0.012, gain });
}

export function whoosh() {
  if (!on()) return;
  burst({ filter: 'bandpass', freq: 300, freq2: 1400, q: 0.6, dur: 0.26, gain: 0.03, attack: 0.06 });
}

/** 勾选一条待办：铅笔在纸上打一个勾 */
export function tick() {
  if (!on()) return;
  if (SAMPLES['write-crisp']) {
    realHit('write-crisp', { gain: 0.66, dur: 0.13, rate: 1.15 });
    return;
  }
  burst({ freq: 3200, q: 2.4, dur: 0.018, gain: 0.05 });
  burst({ freq: 1800, q: 1.6, dur: 0.03, gain: 0.035, at: 0.02 });
}

/* ---------- 配置 ---------- */
export function unlock() {
  if (!supported()) return;
  const c = ensure();
  if (!c) return;
  preload(c).catch(() => {});      // 录音在后台解码，不挡任何交互
  if (unlocked) return;
  if (c.state === 'running') unlocked = true;
  else c.resume().then(() => { unlocked = true; }).catch(() => {});
}

export function configure(cfg = {}) {
  // 测试用：把一个 OfflineAudioContext 塞进来，就能离线渲染波形做客观比对
  if (cfg.ctx) {
    bedKill();
    writeOff(0.02);
    acx = cfg.ctx;
    initGraph();
    if (cfg.samples !== false) preload(acx).catch(() => {});
    return;
  }
  if (typeof cfg.on === 'boolean') {
    if (!cfg.on) { bedKill(); writeOff(0.02); unlocked = false; }
    enabled = cfg.on;
  }
  if (typeof cfg.write === 'boolean') {
    writeAudio = cfg.write;
    if (!writeAudio) writeOff(0.05);
  }
  if (typeof cfg.touch === 'string') touchMode = TOUCH[cfg.touch] ? cfg.touch : 'std';
  if (typeof cfg.vol === 'number') {
    volume = Math.min(1, Math.max(0, cfg.vol));
    if (master) master.gain.value = volume;
  }
}

export const state = () => ({ on: enabled, vol: volume, touch: touchMode, supported: supported() });

/* ---------------------------------------------------------------------------
   下面这个对象是为了单文件版（inksime-standalone.html）存在的。
   build 脚本会把 `import * as SND` 整行删掉、把 `export` 前缀去掉，于是
   `SND.stick(...)` 在拼接后就成了未定义。这里再导出一次同名对象，
   模块版里它是 SND.SND，单文件版里它就是那个 SND —— 两边都能跑。
   --------------------------------------------------------------------------- */
export const SND = {
  key, stick, tear, fling, drop, pickup, tap, whoosh, tick, unlock, configure, state, preload, hasSamples,
  lift, settle, hoverBin, linkTick, latch, snip, penStroke,
  pageTurn, drawerOpen, drawerClose, saveDone, unseal, spread,
  ambient, ambientSwell, ambientKind,
};
