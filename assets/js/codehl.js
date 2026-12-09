// codehl.js — 一个很小的代码着色器：只认十几条规则，不引第三方库。
// 输出已经转义好的 HTML，着色失败最差也只是回到纯文本。

import { esc } from './utils.js';

const KW = 'const|let|var|function|return|if|else|for|while|do|new|class|extends|import|export|from|async|await|try|catch|finally|throw|typeof|instanceof|in|of|this|switch|case|break|continue|default|delete|void|yield|static|get|set|true|false|null|undefined|interface|type|enum|implements|abstract|public|private|protected|readonly|as|namespace';
const PY_KW = 'def|class|return|if|elif|else|for|while|in|not|and|or|import|from|as|try|except|finally|with|lambda|yield|pass|break|continue|raise|global|nonlocal|assert|del|True|False|None|async|await|self';
const SH_KW = 'if|then|else|elif|fi|for|in|do|done|while|case|esac|function|return|local|export|echo|cd|set|unset|source|exit';
const SQL_KW = 'select|from|where|insert|into|values|update|set|delete|create|table|drop|alter|join|left|right|inner|outer|on|group|by|order|having|limit|offset|and|or|not|null|as|distinct|union|all|case|when|then|else|end';

/** 规则顺序很重要：注释和字符串要在关键字前面被吃掉。 */
const RULES = {
  js: [
    ['c', /\/\/[^\n]*|\/\*[\s\S]*?\*\//],
    ['s', /'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/],
    ['n', /\b(?:0[xX][\da-fA-F]+|\d+(?:\.\d+)?(?:e[+-]?\d+)?)\b/],
    ['k', new RegExp(`\\b(?:${KW})\\b`)],
    ['f', /\b[A-Za-z_$][\w$]*(?=\s*\()/],
  ],
  json: [
    ['s', /"(?:[^"\\\n]|\\.)*"(?=\s*:)/, 'key'],
    ['s', /"(?:[^"\\\n]|\\.)*"/],
    ['n', /-?\b\d+(?:\.\d+)?(?:e[+-]?\d+)?\b/],
    ['k', /\b(?:true|false|null)\b/],
  ],
  css: [
    ['c', /\/\*[\s\S]*?\*\//],
    ['s', /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/],
    ['n', /#[0-9a-fA-F]{3,8}\b|\b-?\d+(?:\.\d+)?(?:px|em|rem|vh|vw|%|s|ms)?\b/],
    ['k', /@[\w-]+|!important/],
    ['f', /[.#][\w-]+(?=[^{}]*\{)|\b[a-zA-Z-]+(?=\s*:)/],
  ],
  html: [
    ['c', /<!--[\s\S]*?-->/],
    ['t', /<\/?[a-zA-Z][\w:-]*|\/?>/],
    ['s', /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/],
    ['k', /\b[a-zA-Z-]+(?==)/],
  ],
  bash: [
    ['c', /#[^\n]*/],
    ['s', /"(?:[^"\\]|\\.)*"|'[^']*'/],
    ['v', /\$\{?[\w@#?*]+\}?/],
    ['n', /\b\d+\b/],
    ['k', new RegExp(`\\b(?:${SH_KW})\\b`)],
  ],
  python: [
    ['c', /#[^\n]*/],
    ['s', /"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/],
    ['n', /\b\d+(?:\.\d+)?\b/],
    ['k', new RegExp(`\\b(?:${PY_KW})\\b`)],
    ['f', /\b[A-Za-z_]\w*(?=\s*\()/],
  ],
  sql: [
    ['c', /--[^\n]*|\/\*[\s\S]*?\*\//],
    ['s', /'(?:[^'\\]|\\.)*'/],
    ['n', /\b\d+(?:\.\d+)?\b/],
    ['k', new RegExp(`\\b(?:${SQL_KW})\\b`, 'i')],
  ],
  md: [
    ['c', /<!--[\s\S]*?-->/],
    ['k', /^#{1,6}\s.*$/m],
    ['s', /`[^`\n]+`|"(?:[^"\\]|\\.)*"/],
    ['f', /\[[^\]]*\]\([^)]*\)/],
    ['n', /^\s*(?:[-*+]|\d+[.)])\s/m],
    ['v', /(?:^|\s)(\*{1,2}|_{1,2}|~~)[^\n]*?\1/g],
  ],
};

const ALIAS = { javascript: 'js', jsx: 'js', ts: 'js', typescript: 'js', tsx: 'js', mjs: 'js', cjs: 'js', node: 'js', sh: 'bash', shell: 'bash', zsh: 'bash', py: 'python', yml: 'yaml', yaml: 'yaml', xml: 'html', vue: 'html', svg: 'html', markdown: 'md' };

function mergeRules(list) {
  const parts = list.map(([cls, re]) => re.source);
  return { re: new RegExp(parts.join('|'), 'gm'), list };
}

const CACHE = new Map();

export function highlightCode(code, lang) {
  const raw = String(code ?? '');
  const key = String(lang || '').toLowerCase().trim();
  const base = ALIAS[key] || key;
  const rules = RULES[base];
  if (!rules) return esc(raw);

  let merged = CACHE.get(base);
  if (!merged) {
    // 每个分组都包一层，靠 group 序号找回是哪一类
    const src = rules.map(([, re]) => `(${re.source})`).join('|');
    merged = { re: new RegExp(src, 'gm'), count: rules.length };
    CACHE.set(base, merged);
  }

  let out = '';
  let last = 0;
  let m;
  merged.re.lastIndex = 0;
  while ((m = merged.re.exec(raw))) {
    if (m[0] === '') { merged.re.lastIndex++; continue; }
    if (m.index > last) out += esc(raw.slice(last, m.index));
    let cls = '';
    for (let k = 1; k <= merged.count; k++) {
      if (m[k] !== undefined) { cls = rules[k - 1][0]; break; }
    }
    const extra = /^"[\s\S]*"\s*:/.test(m[0]) ? ' key' : '';
    out += `<span class="tk-${cls}${extra}">${esc(m[0])}</span>`;
    last = m.index + m[0].length;
    if (m[0].length === 0) merged.re.lastIndex++;
  }
  if (last < raw.length) out += esc(raw.slice(last));
  return out;
}
