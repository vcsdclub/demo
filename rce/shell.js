// Simulated server for the RCE demo. Nothing here ever executes anything:
// a tiny sh-like parser walks the string and looks up canned output.

export const USER = 'www-data';
export const HOSTNAME = 'ping-o-matic';
export const CWD = '/var/www/app';
export const DB_PASSWORD = 'pingpong-Tr0ub4dor-3';
export const FLAG = 'VCSD{s3micolons_are_d4ngerous}';

export const HOST_RE = /^[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/;
export const HOST_RE_SOURCE = String.raw`^[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$`;

export const APP_PY = `from flask import Flask, request
import os

app = Flask(__name__)

@app.route("/ping")
def ping():
    host = request.args["host"]
    os.system("ping -c 1 " + host)
    return "pinged!"
`;

const FILES = {
  '/var/www/app/app.py': APP_PY,
  '/var/www/app/config.py': `# Production settings. DO NOT COMMIT.
# (we committed it)
DEBUG = False
DB_HOST = "db.internal"
DB_USER = "pingapp"
DB_PASSWORD = "${DB_PASSWORD}"
API_KEY = "FAKE-demo-key-9f2c41d7e0b3"
`,
  '/var/www/app/flag.txt': `${FLAG}\n`,
  '/var/www/app/notes.txt': `TODO: fix the ping page before anyone notices.

Why do programmers prefer dark mode?
Because light attracts bugs.
`,
  '/etc/passwd': `root:x:0:0:root:/root:/bin/bash
daemon:x:1:1:daemon:/usr/sbin:/usr/sbin/nologin
www-data:x:33:33:www-data:/var/www:/usr/sbin/nologin
postgres:x:105:110:PostgreSQL administrator:/var/lib/postgresql:/bin/bash
mrbyte:x:1000:1000:Mr. Byte (club advisor),,,:/home/mrbyte:/bin/bash
intern:x:1001:1001:Summer Intern,,,:/home/intern:/bin/bash
`,
  '/etc/hostname': `${HOSTNAME}\n`,
};

const FORBIDDEN = new Set(['/etc/shadow', '/root']);
const EXTRA_DIRS = ['/bin', '/home', '/home/mrbyte', '/home/intern', '/root', '/tmp', '/usr'];

const DIRS = new Set(['/', ...EXTRA_DIRS]);
for (const path of Object.keys(FILES)) {
  const parts = path.split('/').slice(1, -1);
  for (let i = 1; i <= parts.length; i++) DIRS.add('/' + parts.slice(0, i).join('/'));
}

const KNOWN_HOSTS = {
  localhost: '127.0.0.1',
  'google.com': '142.250.72.14',
  'example.com': '93.184.215.14',
  'one.one.one.one': '1.1.1.1',
};

export class ShellSyntaxError extends Error {}

// ---------- lexer ----------

const OPERATORS = ['&&', '||', ';', '|', '&', '\n'];
const operatorAt = (src, i) => OPERATORS.find((op) => src.startsWith(op, i));

function readSubstitution(src, i) {
  if (src[i] === '`') {
    const end = src.indexOf('`', i + 1);
    if (end < 0) throw new ShellSyntaxError('Syntax error: EOF in backquote substitution');
    return { type: 'sub', style: 'backtick', src: src.slice(i + 1, end), start: i, innerStart: i + 1, end: end + 1 };
  }
  let depth = 1;
  let j = i + 2;
  while (j < src.length && depth) {
    if (src[j] === '(') depth++;
    else if (src[j] === ')') depth--;
    j++;
  }
  if (depth) throw new ShellSyntaxError('Syntax error: end of file unexpected (expecting ")")');
  return { type: 'sub', style: 'dollar', src: src.slice(i + 2, j - 1), start: i, innerStart: i + 2, end: j };
}

const startsSubstitution = (src, i) => src[i] === '`' || src.startsWith('$(', i);

export function lex(src) {
  const tokens = [];
  let i = 0;
  while (i < src.length) {
    if (src[i] === ' ' || src[i] === '\t') { i++; continue; }
    const op = operatorAt(src, i);
    if (op) {
      tokens.push({ type: 'op', value: op === '\n' ? ';' : op, start: i, end: i + op.length });
      i += op.length;
      continue;
    }
    const start = i;
    const parts = [];
    let lit = '';
    const flush = () => { if (lit) { parts.push({ type: 'lit', value: lit, quoted: false }); lit = ''; } };
    while (i < src.length && src[i] !== ' ' && src[i] !== '\t' && !operatorAt(src, i)) {
      const ch = src[i];
      if (ch === "'") {
        flush();
        const end = src.indexOf("'", i + 1);
        if (end < 0) throw new ShellSyntaxError('Syntax error: Unterminated quoted string');
        parts.push({ type: 'lit', value: src.slice(i + 1, end), quoted: true });
        i = end + 1;
      } else if (ch === '"') {
        flush();
        i++;
        let text = '';
        while (i < src.length && src[i] !== '"') {
          if (startsSubstitution(src, i)) {
            if (text) { parts.push({ type: 'lit', value: text, quoted: true }); text = ''; }
            const sub = readSubstitution(src, i);
            parts.push({ ...sub, quoted: true });
            i = sub.end;
          } else if (src[i] === '\\' && i + 1 < src.length) {
            text += src[i + 1];
            i += 2;
          } else {
            text += src[i++];
          }
        }
        if (i >= src.length) throw new ShellSyntaxError('Syntax error: Unterminated quoted string');
        parts.push({ type: 'lit', value: text, quoted: true });
        i++;
      } else if (startsSubstitution(src, i)) {
        flush();
        const sub = readSubstitution(src, i);
        parts.push({ ...sub, quoted: false });
        i = sub.end;
      } else if (ch === '\\' && i + 1 < src.length) {
        lit += src[i + 1];
        i += 2;
      } else {
        lit += ch;
        i++;
      }
    }
    flush();
    tokens.push({ type: 'word', parts, start, end: i });
  }
  return tokens;
}

// ---------- parser ----------
// A list is [{ connector, pipeline: [command] }], where command is a list of word tokens
// and connector is the operator in front of it (null, ';', '&', '&&', '||').

export function parse(tokens) {
  const list = [];
  let pipeline = [];
  let words = [];
  let connector = null;
  for (const token of tokens) {
    if (token.type === 'word') { words.push(token); continue; }
    if (!words.length) throw new ShellSyntaxError(`Syntax error: "${token.value}" unexpected`);
    pipeline.push(words);
    words = [];
    if (token.value === '|') continue;
    list.push({ connector, pipeline });
    pipeline = [];
    connector = token.value;
  }
  if (words.length) {
    pipeline.push(words);
    list.push({ connector, pipeline });
  } else if (pipeline.length || connector === '&&' || connector === '||') {
    throw new ShellSyntaxError('Syntax error: end of file unexpected');
  }
  return list;
}

// ---------- fake commands ----------

function resolvePath(path) {
  const absolute = path.startsWith('/') ? path : path.startsWith('~') ? '/var/www' + path.slice(1) : `${CWD}/${path}`;
  const out = [];
  for (const seg of absolute.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') out.pop();
    else out.push(seg);
  }
  return '/' + out.join('/');
}

const children = (dir) => {
  const prefix = dir === '/' ? '/' : dir + '/';
  const names = new Set();
  for (const p of [...DIRS, ...Object.keys(FILES), ...FORBIDDEN]) {
    if (p !== dir && p.startsWith(prefix) && !p.slice(prefix.length).includes('/')) names.add(p.slice(prefix.length));
  }
  return [...names].sort();
};

const ok = (stdout) => ({ stdout, stderr: '', status: 0 });
const fail = (stderr, status = 1) => ({ stdout: '', stderr: stderr + '\n', status });

function parseIPv4(host) {
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  return m && m.slice(1).every((n) => Number(n) <= 255) ? host : null;
}

export function resolveHost(host) {
  return parseIPv4(host) ?? KNOWN_HOSTS[host.toLowerCase()] ?? null;
}

function ping(args) {
  const hosts = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '-c' || args[i] === '-W' || args[i] === '-i') i++;
    else if (!args[i].startsWith('-')) hosts.push(args[i]);
  }
  if (!hosts.length) return fail('ping: usage error: Destination address required');
  const host = hosts[hosts.length - 1];
  const ip = resolveHost(host);
  if (!ip) return fail(`ping: unknown host ${host}`, 2);
  return ok(`PING ${host} (${ip}) 56(84) bytes of data.
64 bytes from ${ip}: icmp_seq=1 ttl=117 time=12.4 ms

--- ${host} ping statistics ---
1 packets transmitted, 1 received, 0% packet loss, time 0ms
`);
}

function ls(args) {
  const flags = args.filter((a) => a.startsWith('-')).join('');
  const paths = args.filter((a) => !a.startsWith('-'));
  const targets = paths.length ? paths : ['.'];
  let stdout = '';
  let stderr = '';
  let status = 0;
  targets.forEach((target, n) => {
    const path = resolvePath(target);
    if (FORBIDDEN.has(path)) {
      stderr += `ls: cannot open directory '${target}': Permission denied\n`;
      status = 2;
      return;
    }
    if (FILES[path] !== undefined) { stdout += target + '\n'; return; }
    if (!DIRS.has(path)) {
      stderr += `ls: cannot access '${target}': No such file or directory\n`;
      status = 2;
      return;
    }
    let names = children(path);
    if (flags.includes('a')) names = ['.', '..', ...names];
    if (targets.length > 1) stdout += `${n ? '\n' : ''}${target}:\n`;
    if (!flags.includes('l')) { stdout += names.join('  ') + '\n'; return; }
    stdout += `total ${names.length * 4}\n`;
    for (const name of names) {
      const full = resolvePath(`${path}/${name}`);
      const isFile = FILES[full] !== undefined;
      const owner = full.startsWith('/var/www') ? 'www-data' : 'root';
      const size = String(isFile ? FILES[full].length : 4096).padStart(5);
      stdout += `${isFile ? '-rw-r--r--' : 'drwxr-xr-x'} 1 ${owner} ${owner} ${size} Nov 20 09:14 ${name}\n`;
    }
  });
  return { stdout, stderr, status };
}

function cat(args, stdin) {
  const paths = args.filter((a) => a !== '-' && !a.startsWith('-'));
  if (!paths.length) return ok(stdin);
  let stdout = '';
  let stderr = '';
  let status = 0;
  for (const target of paths) {
    const path = resolvePath(target);
    if (FORBIDDEN.has(path)) { stderr += `cat: ${target}: Permission denied\n`; status = 1; }
    else if (DIRS.has(path)) { stderr += `cat: ${target}: Is a directory\n`; status = 1; }
    else if (FILES[path] === undefined) { stderr += `cat: ${target}: No such file or directory\n`; status = 1; }
    else stdout += FILES[path];
  }
  return { stdout, stderr, status };
}

const COMMANDS = {
  ping,
  ls,
  cat,
  whoami: () => ok(`${USER}\n`),
  id: () => ok('uid=33(www-data) gid=33(www-data) groups=33(www-data)\n'),
  pwd: () => ok(`${CWD}\n`),
  uname: (args) => ok(args.includes('-a')
    ? `Linux ${HOSTNAME} 6.1.0-18-amd64 #1 SMP Debian 6.1.76-1 x86_64 GNU/Linux\n`
    : 'Linux\n'),
};

export function runCommand(argv, stdin = '') {
  const [name, ...args] = argv;
  const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : null;
  if (!command) return fail(`sh: ${name}: command not found`, 127);
  return command(args, stdin);
}

// ---------- interpreter ----------

function expandWord(word, ctx) {
  const fields = [''];
  let keepEmpty = false;
  for (const part of word.parts) {
    if (part.type === 'lit') {
      fields[fields.length - 1] += part.value;
      keepEmpty ||= part.quoted;
      continue;
    }
    const text = runSubstitution(part, ctx).replace(/\n+$/, '');
    if (part.quoted) {
      fields[fields.length - 1] += text;
      keepEmpty = true;
      continue;
    }
    const pieces = text.split(/\s+/);
    fields[fields.length - 1] += pieces[0];
    fields.push(...pieces.slice(1));
  }
  return fields.filter((f) => f || keepEmpty);
}

function runSubstitution(sub, ctx) {
  const list = parse(lex(sub.src));
  return runList(list, { ...ctx, src: sub.src, depth: ctx.depth + 1, capture: true });
}

const display = (words, src) => src.slice(words[0].start, words[words.length - 1].end);

function runList(list, ctx) {
  let status = 0;
  let captured = '';
  for (const { connector, pipeline } of list) {
    const text = pipeline.map((cmd) => display(cmd, ctx.src)).join(' | ');
    if ((connector === '&&' && status !== 0) || (connector === '||' && status === 0)) {
      ctx.runs.push({ text, skipped: true, connector, depth: ctx.depth });
      continue;
    }
    let stdin = '';
    pipeline.forEach((cmd, n) => {
      const argv = cmd.flatMap((word) => expandWord(word, ctx));
      const last = n === pipeline.length - 1;
      const result = argv.length ? runCommand(argv, stdin) : ok('');
      const fate = !last ? 'piped' : ctx.capture ? 'captured' : 'shown';
      ctx.runs.push({ text: display(cmd, ctx.src), argv, ...result, fate, connector: n ? '|' : connector, depth: ctx.depth });
      if (result.stderr) ctx.output.push({ stream: 'err', text: result.stderr });
      if (!last) stdin = result.stdout;
      else if (ctx.capture) captured += result.stdout;
      else if (result.stdout) ctx.output.push({ stream: 'out', text: result.stdout });
      status = result.status;
    });
  }
  ctx.status = status;
  return captured;
}

function runShell(src) {
  const ctx = { src, runs: [], output: [], depth: 0, capture: false, status: 0 };
  try {
    const tokens = lex(src);
    const list = parse(tokens);
    const top = { ...ctx };
    runList(list, top);
    return { runs: ctx.runs, output: ctx.output, status: top.status, tokens, list };
  } catch (error) {
    if (!(error instanceof ShellSyntaxError)) throw error;
    ctx.output.push({ stream: 'err', text: `sh: 1: ${error.message}\n` });
    return { runs: ctx.runs, output: ctx.output, status: 2, syntaxError: error.message };
  }
}

// ---------- highlighting ----------
// Splits a command string into spans so the UI can color the characters the shell treats as code.

export function highlight(src) {
  const kinds = new Array(src.length).fill('text');
  const mark = (code, offset) => {
    let tokens;
    try { tokens = lex(code); } catch { return; }
    for (const t of tokens) {
      if (t.type === 'op') { for (let k = t.start; k < t.end; k++) kinds[offset + k] = 'op'; continue; }
      for (const part of t.parts) {
        if (part.type !== 'sub') continue;
        const open = part.style === 'dollar' ? 2 : 1;
        for (let k = part.start; k < part.start + open; k++) kinds[offset + k] = 'sub';
        kinds[offset + part.end - 1] = 'sub';
        mark(part.src, offset + part.innerStart);
      }
    }
  };
  mark(src, 0);
  const spans = [];
  for (let k = 0; k < src.length; k++) {
    const last = spans[spans.length - 1];
    if (last && last.kind === kinds[k]) last.text += src[k];
    else spans.push({ kind: kinds[k], text: src[k] });
  }
  return spans;
}

// Top-level simple commands, each with the operator that joins it to the previous one.
export function segments(src) {
  try {
    return parse(lex(src)).flatMap(({ connector, pipeline }) =>
      pipeline.map((cmd, n) => ({ connector: n ? '|' : connector, text: display(cmd, src) })));
  } catch {
    return [{ connector: null, text: src }];
  }
}

// ---------- the server ----------

export const normalizeInput = (s) => s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\r/g, '');

export const META_KINDS = [
  { id: ';', test: (s) => s.includes(';') },
  { id: '&&', test: (s) => s.includes('&&') },
  { id: '||', test: (s) => s.includes('||') },
  { id: '|', test: (s) => /(^|[^|])\|(?!\|)/.test(s) },
  { id: '$()', test: (s) => s.includes('$(') },
  { id: '``', test: (s) => s.includes('`') },
];
export const metaKindsIn = (s) => META_KINDS.filter((k) => k.test(s)).map((k) => k.id);

/**
 * Simulates one request to GET /ping?host=<host>.
 * mode: 'vulnerable' (os.system with string concatenation) or 'fixed' (argv list + allowlist).
 * blockSemicolon: the panicked blocklist from mission 6 (vulnerable mode only).
 */
export function simulate(rawHost, { mode = 'vulnerable', blockSemicolon = false } = {}) {
  const host = normalizeInput(rawHost);
  const base = { host, mode, request: `GET /ping?host=${encodeURIComponent(host)}` };

  if (mode === 'fixed') {
    const argv = ['ping', '-c', '1', host];
    const valid = HOST_RE.test(host);
    const result = runCommand(argv);
    const run = { text: argv.join(' '), argv, ...result, fate: 'shown', connector: null, depth: 0 };
    if (!valid) {
      return { ...base, argv, valid, blocked: 'invalid', httpStatus: 400, runs: [], wouldRun: run,
        output: [{ stream: 'err', text: '400 Bad Request: invalid host\n' }] };
    }
    const output = [];
    if (result.stdout) output.push({ stream: 'out', text: result.stdout });
    if (result.stderr) output.push({ stream: 'err', text: result.stderr });
    return { ...base, argv, valid, httpStatus: 200, runs: [run], output, status: result.status };
  }

  if (blockSemicolon && host.includes(';')) {
    return { ...base, blocked: 'semicolon', httpStatus: 400, runs: [],
      output: [{ stream: 'err', text: '400 Bad Request: nice try, semicolons are blocked 🙂\n' }] };
  }

  const command = 'ping -c 1 ' + host;
  return { ...base, command, httpStatus: 200, ...runShell(command) };
}

export const outputText = (result) => result.output.map((o) => o.text).join('');
