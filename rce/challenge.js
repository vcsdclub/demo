import { simulate, outputText, metaKindsIn, META_KINDS, DB_PASSWORD, FLAG, USER } from './shell.js';
import { renderCode, termWrite, prompt, el, storage, reducedMotion } from './views.js';

const TRICKS_NEEDED = 3;

const ran = (result, names) => result.runs.some((r) => !r.skipped && names.includes(r.argv?.[0]));

const MISSIONS = [
  {
    id: 'normal',
    title: 'Use it normally',
    goal: 'This is a ping page. Ping Google\'s DNS server, 8.8.8.8, like a normal, law-abiding user.',
    hints: ['Type an IP address into the box and hit Ping.', 'Type exactly: 8.8.8.8'],
    won: (r) => r.runs.some((run) => run.argv?.[0] === 'ping' && run.status === 0 && run.argv.includes('8.8.8.8')),
    message: 'It works! Totally boring. Now let\'s make it do something it was never supposed to.',
  },
  {
    id: 'whoami',
    title: 'Who am I?',
    goal: 'Get the server to reveal which user it runs as.',
    hints: [
      'The server glues your text onto the end of a command. What if your text contained a second command?',
      'In a shell, ; means "and then run this". Try: 8.8.8.8; whoami',
    ],
    won: (r) => ran(r, ['whoami', 'id']) && outputText(r).includes(USER),
    message: `You just ran your own command on someone else's server. It's running as ${USER}.`,
  },
  {
    id: 'ls',
    title: 'Look around',
    goal: 'List the files in the server\'s folder.',
    hints: ['Same trick, different command. Which command lists files?', 'Try: 8.8.8.8; ls'],
    won: (r) => ran(r, ['ls']) && outputText(r).includes('config.py'),
    message: 'A config file and a flag. Interesting...',
  },
  {
    id: 'secrets',
    title: 'Steal the secrets',
    goal: 'There\'s a config file in there. Read the database password out of it.',
    hints: ['You saw config.py in the listing. What command prints a file?', 'Try: 8.8.8.8; cat config.py'],
    won: (r) => outputText(r).includes(DB_PASSWORD),
    message: 'That\'s the database password. In real life you could now log into their database.',
  },
  {
    id: 'flag',
    title: 'Capture the flag',
    goal: 'Read flag.txt. First one in the room wins bragging rights.',
    hints: ['You already know how to read a file.', 'Try: 8.8.8.8; cat flag.txt'],
    won: (r) => outputText(r).includes(FLAG),
    message: 'First to the flag? Shout it out, or post it in Discord!',
    showFlag: true,
  },
  {
    id: 'bypass',
    title: 'Bypass the filter',
    goal: 'The developer panicked and blocked the ";" character. Get the flag again anyway.',
    filter: true,
    hints: [
      '";" isn\'t the only way to chain commands in a shell. Open "Need ideas?" and look at the other symbols.',
      'Try: 8.8.8.8 && cat flag.txt (or swap && for |, or wrap cat flag.txt in $( ) or backticks).',
    ],
    won: (r) => r.mode === 'vulnerable' && outputText(r).includes(FLAG),
    message: 'The blocklist missed it. Blocklists always miss something. There are too many ways to say the same thing.',
  },
  {
    id: 'fixed',
    title: 'Try to break the fix',
    goal: `Switch to Fixed mode and throw every trick you've got at it. Try at least ${TRICKS_NEEDED} different tricks.`,
    filter: true,
    hints: [
      'The fixed code never calls a shell. So who\'s going to read your ";"?',
      'Try 8.8.8.8; cat flag.txt, then 8.8.8.8 && whoami, then $(whoami). Watch what the server does with each.',
    ],
    won: (_r, state) => state.tricks.length >= TRICKS_NEEDED,
    message: 'Nothing worked. Your whole input stayed ONE argument, and the allowlist threw it out. That\'s what a real fix looks like.',
  },
];

const IDEAS = [
  { label: '8.8.8.8', insert: '8.8.8.8' },
  { label: ';', insert: '; ' },
  { label: '&&', insert: ' && ' },
  { label: '||', insert: ' || ' },
  { label: '|', insert: ' | ' },
  { label: '$( )', insert: '$()', caret: -1 },
  { label: '` `', insert: '``', caret: -1 },
  { label: 'whoami', insert: 'whoami' },
  { label: 'id', insert: 'id' },
  { label: 'ls', insert: 'ls' },
  { label: 'pwd', insert: 'pwd' },
  { label: 'cat', insert: 'cat ' },
  { label: 'config.py', insert: 'config.py' },
  { label: 'flag.txt', insert: 'flag.txt' },
  { label: '/etc/passwd', insert: '/etc/passwd' },
];

const STORAGE_KEY = 'vcsd-rce-progress-v1';
const freshState = () => ({ done: 0, hints: {}, tricks: [] });

export function initChallenge(root = document) {
  const $ = (id) => root.getElementById(id);
  const ui = {
    track: $('mission-track'), card: $('mission-card'), num: $('mission-num'), title: $('mission-title'),
    goal: $('mission-goal'), warning: $('mission-warning'), tricks: $('trick-progress'), hints: $('hints'),
    race: $('race-banner'), filterBadge: $('filter-badge'), modeRow: $('challenge-mode-row'), form: $('challenge-form'), host: $('challenge-host'),
    clear: $('challenge-clear'), chips: $('idea-chips'), response: $('challenge-response'), term: $('challenge-term'),
    code: $('challenge-code'), recap: $('recap'), reset: $('reset-progress'),
    dialog: $('win-dialog'), winTitle: $('win-title'), winText: $('win-text'), winFlag: $('win-flag'), winNext: $('win-next'),
  };
  const store = storage();
  let state = load();
  let mode = 'vulnerable';

  function load() {
    try {
      const saved = JSON.parse(store?.getItem(STORAGE_KEY) ?? 'null');
      if (saved && Number.isInteger(saved.done)) return { ...freshState(), ...saved };
    } catch { /* corrupt or blocked storage: start over */ }
    return freshState();
  }
  function save() {
    try { store?.setItem(STORAGE_KEY, JSON.stringify(state)); } catch { /* storage full or blocked */ }
  }

  const current = () => MISSIONS[state.done] ?? null;
  const filterOn = () => state.done >= 5;

  function render() {
    const mission = current();
    ui.track.replaceChildren(...MISSIONS.map((m, i) => {
      const li = el('li', i < state.done ? 'done' : i === state.done ? 'current' : '');
      li.setAttribute('aria-label', `Mission ${i + 1}: ${m.title}, ${i < state.done ? 'complete' : i === state.done ? 'current' : 'locked'}`);
      if (i === state.done) li.setAttribute('aria-current', 'step');
      return li;
    }));

    ui.race.hidden = state.done < 5;
    ui.modeRow.hidden = state.done < 6;
    ui.recap.hidden = !!mission;
    const filter = filterOn() && mode === 'vulnerable';
    ui.filterBadge.hidden = !filter;
    renderCode(ui.code, mode === 'fixed' ? 'fixed' : filter ? 'filtered' : 'vulnerable');

    if (!mission) {
      ui.num.textContent = 'All 7 done';
      ui.title.textContent = 'You win.';
      ui.goal.textContent = 'Your mission report is below. Keep poking the server if you like.';
      ui.warning.hidden = true;
      ui.tricks.hidden = true;
      ui.hints.replaceChildren();
      return;
    }
    ui.num.textContent = `Mission ${state.done + 1} of ${MISSIONS.length}`;
    ui.title.textContent = mission.title;
    ui.goal.textContent = mission.goal;

    const wrongMode = mission.id === 'fixed' ? mode !== 'fixed' : mode === 'fixed' && mission.id !== 'normal';
    ui.warning.hidden = !wrongMode;
    ui.warning.textContent = mission.id === 'fixed'
      ? 'Switch the server code to Fixed (above the box) first.'
      : 'Heads up: you\'re attacking the Fixed server. None of these tricks will work there. Switch back to Vulnerable.';

    ui.tricks.hidden = mission.id !== 'fixed';
    if (mission.id === 'fixed') {
      ui.tricks.replaceChildren(
        document.createTextNode(`Tricks tried on the fix: ${Math.min(state.tricks.length, TRICKS_NEEDED)}/${TRICKS_NEEDED} `),
        ...META_KINDS.map((k) => el('span', `kind${state.tricks.includes(k.id) ? ' on' : ''}`, k.id === '``' ? '`…`' : k.id)),
      );
    }

    const shown = state.hints[mission.id] ?? 0;
    const nodes = mission.hints.slice(0, shown).map((h, i) => el('p', 'hint-text', `Hint ${i + 1}: ${h}`));
    if (shown < mission.hints.length) {
      const btn = el('button', 'btn btn-small hint-btn', shown ? 'Still stuck? Hint 2' : 'Show a hint');
      btn.type = 'button';
      btn.addEventListener('click', () => {
        state.hints[mission.id] = shown + 1;
        save();
        render();
        ui.hints.querySelector('.hint-text:last-of-type')?.focus?.();
      });
      nodes.push(btn);
    }
    ui.hints.replaceChildren(...nodes);
  }

  function logToTerminal(result) {
    if (ui.term.children.length > 400) ui.term.replaceChildren();
    ui.term.append(el('span', 't-gap'));
    termWrite(ui.term, `[${new Date().toLocaleTimeString()}] ${result.request}`, 't-note');
    if (result.mode === 'fixed') {
      termWrite(ui.term, `subprocess.run(${JSON.stringify(result.argv)})`, 't-cmd');
      if (!result.valid) termWrite(ui.term, `allowlist says no: ${JSON.stringify(result.host)} is not a hostname`, 't-err');
    } else if (result.blocked === 'semicolon') {
      termWrite(ui.term, 'blocklist tripped: request contained ";"', 't-err');
    } else {
      termWrite(ui.term, prompt(result.command), 't-cmd');
    }
    for (const chunk of result.output) termWrite(ui.term, chunk.text, chunk.stream === 'err' ? 't-err' : '');
    ui.term.scrollTop = ui.term.scrollHeight;
  }

  function showResponse(result) {
    const text = outputText(result) || '(empty response)';
    ui.response.textContent = text;
    ui.response.classList.toggle('is-error', result.httpStatus !== 200 || result.output.every((o) => o.stream === 'err'));
  }

  function celebrate(mission, index) {
    ui.card.classList.remove('is-won');
    void ui.card.offsetWidth;
    ui.card.classList.add('is-won');
    ui.winTitle.textContent = `Mission ${index + 1}/${MISSIONS.length} ✓`;
    ui.winText.textContent = mission.message;
    ui.winFlag.hidden = !mission.showFlag;
    ui.winFlag.textContent = FLAG;
    ui.winNext.textContent = index === MISSIONS.length - 1 ? 'See my mission report' : 'Next mission';
    burst(ui.dialog.querySelector('.sparkles'));
    if (typeof ui.dialog.showModal === 'function') ui.dialog.showModal();
    else ui.dialog.setAttribute('open', '');
    ui.winNext.focus();
  }

  function burst(container) {
    container.replaceChildren();
    if (reducedMotion()) return;
    const colors = ['#ffd75e', '#4dff7c', '#ff7070', '#7ab8ff', '#ffffff'];
    for (let i = 0; i < 18; i++) {
      const bit = el('i');
      bit.style.setProperty('--c', colors[i % colors.length]);
      container.append(bit);
      const angle = (i / 18) * Math.PI * 2;
      const dist = 70 + (i % 3) * 30;
      bit.animate(
        [{ transform: 'translate(0,0) scale(1)', opacity: 1 }, { transform: `translate(${Math.cos(angle) * dist}px, ${Math.sin(angle) * dist}px) scale(0.4)`, opacity: 0 }],
        { duration: 750 + (i % 4) * 90, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)', fill: 'forwards' },
      );
    }
  }

  ui.dialog.addEventListener('close', () => {
    if (!current()) {
      ui.recap.hidden = false;
      ui.recap.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });
      ui.recap.focus({ preventScroll: true });
    } else {
      ui.host.focus({ preventScroll: true });
    }
  });

  function attack(rawHost) {
    const result = simulate(rawHost, { mode, blockSemicolon: filterOn() });
    logToTerminal(result);
    showResponse(result);

    const mission = current();
    if (!mission) return result;
    if (mission.id === 'fixed' && mode === 'fixed') {
      const kinds = metaKindsIn(result.host).filter((k) => !state.tricks.includes(k));
      if (kinds.length) { state.tricks.push(...kinds); save(); }
    }
    const eligible = mission.id === 'fixed' ? mode === 'fixed' : mode === 'vulnerable' || mission.id === 'normal';
    if (eligible && mission.won(result, state)) {
      const index = state.done;
      state.done += 1;
      save();
      render();
      celebrate(mission, index);
    } else {
      render();
    }
    return result;
  }

  ui.form.addEventListener('submit', (event) => {
    event.preventDefault();
    attack(ui.host.value);
  });
  ui.clear.addEventListener('click', () => { ui.host.value = ''; ui.host.focus(); });

  ui.chips.replaceChildren(...IDEAS.map((idea) => {
    const chip = el('button', 'btn btn-small chip', idea.label);
    chip.type = 'button';
    chip.setAttribute('aria-label', `Insert ${idea.label}`);
    chip.addEventListener('click', () => {
      const { value } = ui.host;
      const start = ui.host.selectionStart ?? value.length;
      const end = ui.host.selectionEnd ?? value.length;
      ui.host.value = value.slice(0, start) + idea.insert + value.slice(end);
      const caret = start + idea.insert.length + (idea.caret ?? 0);
      ui.host.focus({ preventScroll: true });
      ui.host.setSelectionRange(caret, caret);
    });
    return chip;
  }));

  for (const radio of root.querySelectorAll('input[name="challenge-mode"]')) {
    radio.addEventListener('change', () => { mode = radio.value; render(); });
  }

  ui.reset.addEventListener('click', () => {
    if (!window.confirm('Reset all mission progress?')) return;
    state = freshState();
    save();
    ui.term.replaceChildren(el('span', 't-line t-dim', '# progress reset'));
    ui.response.textContent = '(nothing yet)';
    ui.response.classList.remove('is-error');
    ui.host.value = '';
    mode = 'vulnerable';
    root.querySelector('input[name="challenge-mode"][value="vulnerable"]').checked = true;
    render();
  });

  render();
  return { attack, get state() { return state; } };
}
