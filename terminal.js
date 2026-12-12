(() => {
  'use strict';

  const cfg = (window.PORTRAIT_CONFIG && window.PORTRAIT_CONFIG.terminal) || {};
  const root = document.getElementById('terminal');
  const body = document.getElementById('terminal-body');
  if (!root || !body) return;
  if (cfg.show === false) { root.style.display = 'none'; return; }

  const CREDIT = cfg.name || 'velocity.logs';
  const PROMPT = `${CREDIT}@portrait:~$`;
  const START_DELAY_MS = 600;

  const title = document.getElementById('terminal-title');
  if (title) title.textContent = `${CREDIT}: zsh`;

  const data = window.PORTRAIT_DATA;
  const glyphs = data && data.cells ? data.cells.length.toLocaleString('en-US') : '0';
  const grid = data ? `${data.cols}x${data.rows}` : '';

  // [text, kind, ms per character]
  const script = [
    ['./render --portrait --live', 'cmd', 40],
    [`[ok] ${glyphs} glyphs on a ${grid} grid`, 'out', 10],
    ['[ok] hover field: online', 'out', 10],
    ['echo "made by ' + CREDIT + '"', 'cmd', 40],
    ['made by ' + CREDIT, 'credit', 32],
  ];

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const cursor = document.createElement('span');
  cursor.className = 'term-cursor';
  cursor.textContent = '\u2588';

  function makeLine(kind) {
    const line = document.createElement('div');
    line.className = 'term-line term-' + kind;
    if (kind === 'cmd') {
      const p = document.createElement('span');
      p.className = 'term-prompt';
      p.textContent = PROMPT + ' ';
      line.appendChild(p);
    }
    const txt = document.createElement('span');
    txt.className = 'term-text';
    line.appendChild(txt);
    body.appendChild(line);
    return { line, txt };
  }

  async function run() {
    root.classList.add('visible');
    await sleep(500);
    for (const [text, kind, speed] of script) {
      const { line, txt } = makeLine(kind);
      line.appendChild(cursor);
      for (const ch of text) {
        txt.textContent += ch;
        await sleep(speed + Math.random() * 18);
      }
      await sleep(kind === 'cmd' ? 320 : 160);
    }
    const { line } = makeLine('cmd');
    line.appendChild(cursor);
  }

  setTimeout(run, START_DELAY_MS);
})();
