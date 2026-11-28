// Shared rendering helpers: server-code listings and terminal output.

import { HOST_RE_SOURCE } from './shell.js';

const s = (text) => `<span class="str">${text}</span>`;
const kw = (text) => `<span class="kw">${text}</span>`;
const cm = (text) => `<span class="cm">${text}</span>`;

const READ = ['read', `    host = request.args[${s('"host"')}]`];

export const CODE = {
  vulnerable: [
    ['', `@app.route(${s('"/ping"')})`],
    ['', `${kw('def')} ping():`],
    READ,
    ['exec', `    os.system(${s('"ping -c 1 "')} <span class="bad-op" data-l="concat">+</span> host)`],
    ['', `    ${kw('return')} ${s('"pinged!"')}`],
  ],
  filtered: [
    ['', `${kw('def')} ping():`],
    READ,
    ['check', `    ${kw('if')} ${s('";"')} ${kw('in')} host:   ${cm('# blocklist, what could go wrong')}`],
    ['reject', `        abort(${s('400')}, ${s('"nice try"')})`],
    ['exec', `    os.system(${s('"ping -c 1 "')} <span class="bad-op" data-l="concat">+</span> host)`],
  ],
  fixed: [
    ['', `HOST_RE = re.compile(${s(`r"${HOST_RE_SOURCE}"`)})`],
    ['', ''],
    ['', `${kw('def')} ping():`],
    READ,
    ['check', `    ${kw('if not')} HOST_RE.fullmatch(host):`],
    ['reject', `        abort(${s('400')}, ${s('"invalid host"')})`],
    ['exec', `    subprocess.run([${s('"ping"')}, ${s('"-c"')}, ${s('"1"')}, <span class="good-op" data-l="concat">host</span>])  ${cm('# no shell')}`],
  ],
};

export function renderCode(pre, variant) {
  pre.innerHTML = CODE[variant]
    .map(([id, html]) => `<span class="ln"${id ? ` data-l="${id}"` : ''}>${html || ' '}</span>`)
    .join('');
}

export function highlightLine(pre, id) {
  for (const line of pre.querySelectorAll('.ln')) line.classList.toggle('is-hot', !!id && line.dataset.l === id);
}

export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// Appends text to a terminal, one span per line, and returns the spans.
export function termWrite(term, text, className = '') {
  const lines = text.replace(/\n$/, '').split('\n');
  return lines.map((line) => {
    const span = el('span', `t-line ${className}`.trim(), line);
    term.append(span);
    return span;
  });
}

export const prompt = (cmd) => `www-data@ping-o-matic:/var/www/app$ ${cmd}`;

export function storage() {
  try {
    const store = window.localStorage;
    const probe = '__rce_probe__';
    store.setItem(probe, '1');
    store.removeItem(probe);
    return store;
  } catch {
    return null;
  }
}

export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
