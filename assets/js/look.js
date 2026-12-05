// look.js — 打开一条加密分享链接
//
// 链接形如 https://…/#look=<token>。口令不在链接里，得由分享的人另外告诉。
// 解密之后不碰主程序：把只读页面塞进一个 iframe，App 本身完全不动，
// 所以点开一条别人的链接不会影响你自己的记录馆。

import { sharePageHtml } from './board.js';
import { unpackShare } from './sharelink.js';
import { esc } from './utils.js';

/** 当前地址是不是一条 #look=… 链接 */
export function lookToken() {
  const m = /^#look=([A-Za-z0-9\-_]+)$/.exec(location.hash || '');
  return m ? m[1] : null;
}

export function openLook(token) {
  const shell = document.createElement('div');
  shell.className = 'look-shell';
  shell.id = 'look';
  shell.innerHTML = `
    <div class="look-card">
      <div class="look-brand">INKSiME · 加密分享</div>
      <h1>这是一块上了锁的板子</h1>
      <p>问分享的人要口令（十二位，像 <span class="mono">7K2M-QP4X-9RTA</span>）。
        它故意不放在链接里——链接和口令凑齐才能看。</p>
      <input class="input" id="lookPw" placeholder="口令" autocomplete="off" spellcheck="false" maxlength="20">
      <div class="look-err" id="lookErr" hidden></div>
      <button class="look-go" id="lookGo" type="button">打开</button>
    </div>`;
  document.body.appendChild(shell);

  const pw = shell.querySelector('#lookPw');
  const err = shell.querySelector('#lookErr');
  const go = shell.querySelector('#lookGo');

  const fail = (msg) => {
    err.textContent = msg;
    err.hidden = false;
    go.disabled = false;
    go.textContent = '打开';
    pw.focus();
    pw.select();
  };

  const submit = async () => {
    const value = pw.value.trim();
    if (!value) { fail('先输入口令'); return; }
    go.disabled = true;
    go.textContent = '正在解开…';
    err.hidden = true;
    try {
      const data = await unpackShare(token, value);
      const html = sharePageHtml(data.name, data.stickers, data.links);
      if (!html) throw new Error('这块板子是空的');
      shell.classList.add('is-open');
      shell.innerHTML = `
        <div class="look-frame-wrap">
          <div class="look-bar"><b>${esc(data.name)}</b><span>只读 · 加密分享 · ${data.stickers.length} 张</span>
            <button type="button" id="lookClose">关闭</button></div>
          <iframe class="look-frame" title="${esc(data.name)}"></iframe>
        </div>`;
      shell.querySelector('iframe').srcdoc = html;
      shell.querySelector('#lookClose').onclick = () => {
        location.hash = '';
        location.reload();
      };
    } catch (e) {
      fail(e.message || '打不开');
    }
  };

  go.onclick = submit;
  pw.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
  setTimeout(() => pw.focus(), 120);
}
