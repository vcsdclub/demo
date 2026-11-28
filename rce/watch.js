import { simulate, outputText, highlight, segments } from './shell.js';
import { renderCode, highlightLine, termWrite, prompt, el, reducedMotion } from './views.js';

const PRESETS = [
  { host: '8.8.8.8', label: '8.8.8.8 (normal)' },
  { host: '8.8.8.8; whoami', label: '8.8.8.8; whoami' },
  { host: '8.8.8.8; cat /etc/passwd', label: '8.8.8.8; cat /etc/passwd' },
  { host: '8.8.8.8 && ls', label: '8.8.8.8 && ls' },
  { host: '$(whoami).com', label: '$(whoami).com' },
  { host: '8.8.8.8; cat config.py', label: '8.8.8.8; cat config.py' },
];
const CUSTOM = '__custom__';
const DWELL_MS = 900;
const DWELL_REDUCED_MS = 2200;

class Cancelled extends Error {}

export function initWatch(root = document) {
  const $ = (id) => root.getElementById(id);
  const ui = {
    preset: $('watch-preset'), host: $('watch-host'), play: $('watch-play'), step: $('watch-step'), reset: $('watch-reset'),
    speed: $('watch-speed'), count: $('watch-count'), caption: $('watch-caption'),
    siteInput: $('w-site-input'), siteBtn: $('w-site-btn'), siteResponse: $('w-site-response'),
    packet: $('w-packet'), request: $('w-request'), code: $('w-code'), built: $('w-built'), builtLabel: $('w-built-label'),
    shell: $('w-shell'),
  };

  let mode = 'vulnerable';
  let speed = 1;
  let steps = [];
  let index = 0;
  let playing = false;
  let busy = false;
  let driving = false;
  let hurry = false;
  let gen = 0;
  const wakers = new Set();

  // ---------- timing primitives ----------

  const check = (g) => { if (g !== gen) throw new Cancelled(); };
  const wake = () => { for (const w of [...wakers]) w(); };

  function wait(ms, g, { dwell = false } = {}) {
    check(g);
    if (hurry || (!dwell && reducedMotion())) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => { clearTimeout(timer); wakers.delete(done); resolve(); };
      const timer = setTimeout(done, ms / speed);
      wakers.add(done);
    }).then(() => check(g));
  }

  async function animate(node, keyframes, ms, g) {
    check(g);
    const anim = node.animate(keyframes, { duration: ms / speed, easing: 'cubic-bezier(0.45, 0, 0.25, 1)', fill: 'forwards' });
    if (hurry || reducedMotion()) anim.finish();
    const finish = () => { try { anim.finish(); } catch { /* already cancelled */ } };
    wakers.add(finish);
    try { await anim.finished; } catch { throw new Cancelled(); } finally { wakers.delete(finish); }
    check(g);
  }

  async function typeInto(node, text, className, g, perChar = 40) {
    const span = el('span', className);
    node.append(span);
    const delay = Math.min(perChar, 1400 / Math.max(text.length, 1));
    for (const ch of text) {
      if (hurry || reducedMotion()) { span.textContent += text.slice(span.textContent.length); break; }
      span.textContent += ch;
      await wait(delay, g);
    }
    return span;
  }

  async function sendPacket(label, direction, g, response = false, failed = false) {
    const wire = ui.packet.parentElement;
    ui.packet.hidden = false;
    ui.packet.textContent = label;
    ui.packet.classList.toggle('is-response', response && !failed);
    ui.packet.classList.toggle('is-failed', failed);
    const travel = Math.max(wire.clientWidth - ui.packet.offsetWidth, 0);
    const [from, to] = direction === 'out' ? [0, travel] : [travel, 0];
    await animate(ui.packet, [{ transform: `translateX(${from}px)` }, { transform: `translateX(${to}px)` }], 1100, g);
  }

  async function streamOutput(text, className, g) {
    for (const line of termWrite(ui.shell, text, className)) {
      line.hidden = true;
      await wait(70, g);
      line.hidden = false;
      ui.shell.scrollTop = ui.shell.scrollHeight;
    }
  }

  // ---------- step builders ----------

  const userHost = () => ui.host.value;

  function buildSteps() {
    const result = simulate(userHost(), { mode });
    const host = result.host;
    const list = [
      {
        caption: 'The attacker types into the box and taps Ping.',
        run: async (g) => {
          ui.siteInput.classList.add('is-typing');
          await typeInto(ui.siteInput, host, '', g, 60);
          ui.siteInput.classList.remove('is-typing');
          ui.siteBtn.classList.add('is-pressed');
          await wait(250, g);
          ui.siteBtn.classList.remove('is-pressed');
        },
      },
      {
        caption: 'The browser sends it to the server as a GET request. The host is just a URL parameter, so anyone can put anything in it.',
        run: async (g) => {
          ui.request.textContent = result.request;
          ui.request.classList.add('is-hot');
          await sendPacket('GET /ping', 'out', g);
        },
      },
      {
        caption: 'The server reads host straight out of the request. No questions asked.',
        run: async (g) => {
          ui.request.classList.remove('is-hot');
          highlightLine(ui.code, 'read');
          ui.builtLabel.textContent = 'host =';
          ui.built.replaceChildren();
          await typeInto(ui.built, JSON.stringify(host), 'from-user', g, 25);
        },
      },
    ];
    list.push(...(mode === 'fixed' ? fixedSteps(result) : vulnerableSteps(result)));
    list.push({
      caption: result.mode === 'fixed'
        ? 'The response goes back to the browser. The attacker gets a polite "no", not a shell.'
        : 'The output goes back to the attacker\'s browser. They can read everything the commands printed.',
      run: async (g) => {
        highlightLine(ui.code, null);
        await sendPacket(result.httpStatus === 200 ? '200 OK' : `${result.httpStatus} ✗`, 'in', g, true, result.httpStatus !== 200);
        ui.siteResponse.textContent = outputText(result) || '(empty response)';
        ui.siteResponse.classList.toggle('is-error', result.httpStatus !== 200);
      },
    });
    return list;
  }

  function vulnerableSteps(result) {
    const spans = highlight(result.command);
    const metas = spans.filter((s) => s.kind !== 'text').map((s) => s.text.trim()).filter(Boolean);
    const segs = segments(result.command);
    const segNodes = [];
    const list = [
      {
        caption: 'Then it glues your text onto "ping -c 1 " with a +. Watch the final command string build up.',
        run: async (g) => {
          highlightLine(ui.code, 'exec');
          ui.builtLabel.textContent = 'The command string:';
          ui.built.replaceChildren();
          await typeInto(ui.built, 'ping -c 1 ', 'from-code', g, 35);
          await typeInto(ui.built, result.host, 'from-user', g, 35);
        },
      },
      {
        caption: metas.length
          ? `The shell reads that string like a tiny program. ${[...new Set(metas)].join('  ')} ${metas.length > 1 ? 'are' : 'is'} code to the shell, not text.`
          : 'The shell reads the string. No special characters here, so it\'s just one normal command.',
        run: async (g) => {
          highlightLine(ui.code, null);
          ui.shell.replaceChildren();
          const line = el('span', 't-line');
          line.append(el('span', 't-prompt', 'www-data@ping-o-matic:~$ sh -c "'));
          const tokNodes = spans.map((s) => {
            const node = el('span', s.kind === 'text' ? '' : `tok tok-${s.kind}`, s.text);
            line.append(node);
            return node;
          });
          line.append(el('span', 't-prompt', '"'));
          ui.shell.append(line);
          for (const node of tokNodes.filter((n) => n.classList.contains('tok'))) {
            node.classList.add('is-pulsing');
            await wait(350, g);
          }
        },
      },
    ];

    if (result.syntaxError) {
      list.push({
        caption: 'The shell can\'t even parse that. Syntax error. (Real attackers keep tweaking until it parses.)',
        run: async (g) => { await streamOutput(outputText(result), 't-err', g); },
      });
      return list;
    }

    list.push({
      caption: segs.length > 1
        ? `So it splits the string into ${segs.length} separate commands.`
        : 'One command. Nothing sneaky (yet).',
      run: async (g) => {
        ui.shell.append(el('span', 't-gap'));
        for (const seg of segs) {
          const row = el('span', 'seg');
          if (seg.connector) row.append(el('span', 'joiner', seg.connector));
          row.append(document.createTextNode(seg.text));
          ui.shell.append(row);
          segNodes.push({ seg, node: row, used: false });
          await wait(300, g);
        }
        ui.shell.append(el('span', 't-gap'));
      },
    });

    const claim = (text, skipped) => {
      const matches = segNodes.filter((s) => !s.used && (skipped ? text.includes(s.seg.text) : s.seg.text === text));
      for (const m of skipped ? matches : matches.slice(0, 1)) m.used = true;
      return skipped ? matches : matches.slice(0, 1);
    };

    let topIndex = 0;
    for (const run of result.runs) {
      if (run.depth > 0) {
        list.push({
          caption: `First, the shell runs what's inside the substitution: ${run.text}. Its output gets pasted into the command.`,
          run: async (g) => {
            ui.shell.append(el('span', 't-line t-dim', `# substitution: ${run.text}`));
            if (run.stdout) await streamOutput(`→ pasted in: ${run.stdout.trim()}`, 't-yellow', g);
            if (run.stderr) await streamOutput(run.stderr, 't-err', g);
          },
        });
        continue;
      }
      const n = ++topIndex;
      if (run.skipped) {
        list.push({
          caption: `${run.text} is skipped: ${run.connector === '&&' ? '&& only runs it if the previous command worked' : '|| only runs it if the previous command failed'}.`,
          run: async () => { for (const m of claim(run.text, true)) m.node.classList.add('is-skipped'); },
        });
        continue;
      }
      const name = run.argv[0] ?? '';
      const caption = run.fate === 'piped'
        ? `Command ${n}: ${run.text} runs, but its output is piped (|) into the next command.`
        : name === 'ping' && run.status === 0
          ? `Command ${n}: ping runs, like the developer intended.`
          : name === 'ping'
            ? `Command ${n}: ping runs, and fails. Its error message still leaks the host it was given.`
            : `Command ${n}: ${run.text} runs, as user www-data. The developer never wrote this command. You did.`;
      list.push({
        caption,
        run: async (g) => {
          for (const node of ui.shell.querySelectorAll('.seg.is-running')) node.classList.remove('is-running');
          for (const m of claim(run.text, false)) m.node.classList.add('is-running');
          termWrite(ui.shell, prompt(run.argv.join(' ')), 't-cmd');
          if (run.fate === 'piped') {
            ui.shell.append(el('span', 't-line t-dim', '# (output sent down the pipe, not shown)'));
          } else if (run.stdout) {
            await streamOutput(run.stdout, '', g);
          }
          if (run.stderr) await streamOutput(run.stderr, 't-err', g);
          ui.shell.scrollTop = ui.shell.scrollHeight;
        },
      });
    }
    return list;
  }

  function fixedSteps(result) {
    const list = [
      {
        caption: 'Fixed code, step one: an allowlist. Only letters, digits, dots and dashes get through.',
        run: async (g) => {
          highlightLine(ui.code, 'check');
          ui.builtLabel.textContent = 'Allowlist check:';
          ui.built.replaceChildren();
          await typeInto(ui.built, `HOST_RE.fullmatch(${JSON.stringify(result.host)})`, 'from-code', g, 20);
          await wait(300, g);
          ui.built.append(el('span', result.valid ? 'verdict-ok' : 'verdict-bad', result.valid ? '  → ✓ match' : '  → ✗ no match'));
        },
      },
      {
        caption: 'No shell, no string. The server passes a list, and your whole input is ONE argument, no matter what\'s in it.',
        run: async (g) => {
          highlightLine(ui.code, 'exec');
          ui.shell.replaceChildren();
          ui.shell.append(el('span', 't-line t-prompt', 'subprocess.run(['));
          const row = el('span', 'argv');
          ui.shell.append(row);
          for (const [i, arg] of result.argv.entries()) {
            row.append(el('span', i === 3 ? 'is-user' : '', JSON.stringify(arg)));
            await wait(250, g);
          }
          ui.shell.append(el('span', 't-line t-prompt', '])'));
          const sneaky = /[;&|`$()]/.test(result.host);
          ui.shell.append(el('span', 't-line argv-note', sneaky
            ? '↑ one argument. The ; & | $ ( ) ` are just characters in a (weird) hostname now.'
            : '↑ one argument: the host, and nothing else.'));
        },
      },
    ];
    if (!result.valid) {
      list.push({
        caption: 'The allowlist rejects it: 400 Bad Request. And even if the check were missing, ping would just say "unknown host".',
        run: async (g) => {
          highlightLine(ui.code, 'reject');
          ui.shell.append(el('span', 't-gap'));
          await streamOutput('400 Bad Request: invalid host', 't-err', g);
          ui.shell.append(el('span', 't-line t-dim', '# what ping would say without the allowlist:'));
          await streamOutput(result.wouldRun.stderr || result.wouldRun.stdout, 't-err', g);
        },
      });
    } else {
      list.push({
        caption: result.runs[0].status === 0
          ? 'It passes, and ping runs with exactly one host. Same feature, zero injection.'
          : 'It passes the allowlist, so ping runs. That host just doesn\'t exist. Harmless.',
        run: async (g) => {
          ui.shell.append(el('span', 't-gap'));
          const run = result.runs[0];
          if (run.stdout) await streamOutput(run.stdout, '', g);
          if (run.stderr) await streamOutput(run.stderr, 't-err', g);
        },
      });
    }
    return list;
  }

  // ---------- controller ----------

  function updateButtons() {
    ui.play.textContent = playing ? '⏸ Pause' : index >= steps.length && steps.length ? '↻ Replay' : '▶ Play';
    ui.play.setAttribute('aria-pressed', String(playing));
    ui.step.disabled = index >= steps.length && !busy;
  }

  function setCaption(n, text) {
    ui.count.textContent = `Step ${n} of ${steps.length}`;
    ui.caption.textContent = text;
  }

  async function runOne(g) {
    busy = true;
    hurry = false;
    updateButtons();
    const step = steps[index];
    setCaption(index + 1, step.caption);
    await step.run(g);
    check(g);
    index += 1;
    busy = false;
    hurry = false;
    if (index >= steps.length) { playing = false; ui.count.textContent = `Done · ${steps.length} steps`; }
    updateButtons();
  }

  const ignoreCancel = (error) => { if (!(error instanceof Cancelled)) throw error; };

  async function drive() {
    if (driving) return;
    driving = true;
    const g = gen;
    try {
      while (playing && index < steps.length) {
        if (!busy) await runOne(g);
        if (playing && index < steps.length) await wait(reducedMotion() ? DWELL_REDUCED_MS : DWELL_MS, g, { dwell: true });
      }
    } catch (error) {
      ignoreCancel(error);
    } finally {
      if (g === gen) { driving = false; playing = false; updateButtons(); }
    }
  }

  function play() {
    if (playing) { playing = false; updateButtons(); return; }
    if (index >= steps.length) reset();
    playing = true;
    updateButtons();
    drive();
  }

  function step() {
    if (busy) { hurry = true; wake(); return; }
    if (playing) { playing = false; hurry = true; wake(); updateButtons(); return; }
    if (index >= steps.length) return;
    runOne(gen).catch(ignoreCancel);
  }

  function reset() {
    gen += 1;
    wake();
    for (const anim of ui.packet.getAnimations()) anim.cancel();
    playing = false;
    busy = false;
    driving = false;
    hurry = false;
    index = 0;
    steps = buildSteps();
    ui.siteInput.replaceChildren();
    ui.siteInput.classList.remove('is-typing');
    ui.siteBtn.classList.remove('is-pressed');
    ui.siteResponse.textContent = '(waiting)';
    ui.siteResponse.classList.remove('is-error');
    ui.packet.hidden = true;
    ui.request.textContent = '(no request yet)';
    ui.request.classList.remove('is-hot');
    renderCode(ui.code, mode);
    ui.builtLabel.textContent = mode === 'fixed' ? 'What the server checks:' : 'What the server builds:';
    ui.built.replaceChildren();
    ui.shell.replaceChildren(el('span', 't-line t-dim', '# waiting for a command…'));
    ui.count.textContent = `Step 0 of ${steps.length}`;
    ui.caption.textContent = 'Press Play (or Step) to start.';
    updateButtons();
  }

  // ---------- wiring ----------

  ui.preset.replaceChildren(
    ...PRESETS.map((p) => { const o = el('option', '', p.label); o.value = p.host; return o; }),
    Object.assign(el('option', '', 'Custom (type below)'), { value: CUSTOM }),
  );
  ui.host.value = PRESETS[1].host;
  ui.preset.value = PRESETS[1].host;

  ui.preset.addEventListener('change', () => {
    if (ui.preset.value === CUSTOM) { ui.host.focus(); return; }
    ui.host.value = ui.preset.value;
    reset();
  });
  ui.host.addEventListener('input', () => {
    const match = PRESETS.find((p) => p.host === ui.host.value);
    ui.preset.value = match ? match.host : CUSTOM;
    reset();
  });
  ui.host.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); reset(); play(); } });
  for (const radio of root.querySelectorAll('input[name="watch-mode"]')) {
    radio.addEventListener('change', () => { mode = radio.value; reset(); });
  }
  ui.speed.addEventListener('change', () => { speed = Number(ui.speed.value) || 1; });
  ui.play.addEventListener('click', play);
  ui.step.addEventListener('click', step);
  ui.reset.addEventListener('click', reset);

  reset();
  return { reset, play, step, get state() { return { index, total: steps.length, playing, busy }; } };
}
