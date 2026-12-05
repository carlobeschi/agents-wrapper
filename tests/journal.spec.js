// @ts-check
// The agents' journal, evening step (journal.js): fake agents read the day's
// page from the private reports clone (on whichever branch changed it last),
// write a few words and a drawing each, and the entries are pushed to main.
const { test, expect } = require('@playwright/test');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseEntry, svgProblem, merge, dayRecords, londonDate } = require('../journal');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' } });

// a: writes and draws, and says what it saw on the page. b: a drawing with a script. c: fails.
const fake = name => ['sh', '-c', `case "$1" in
  *"CLAUDE-ENTRY"*) seen=saw-claude;; *) seen=no-claude;; esac
case "$1" in *"Agent-a-wrote"*) seen2=saw-a;; *) seen2=no-a;; esac
case "${name}" in
  a) printf 'Agent-a-wrote a quiet day %s %s\\n\\n<svg viewBox="0 0 200 200"><circle cx="50" cy="50" r="10"/></svg>\\n' "$seen" "$seen2";;
  b) printf '## Heading\\nB words %s\\n<svg viewBox="0 0 200 200"><script>alert(1)</script></svg>\\n' "$seen2";;
  c) exit 7;;
esac`, 'x', '{prompt}'];

test('parseEntry keeps words and a plain drawing, refuses scripts and links, cuts a long reply', () => {
  const ok = parseEntry('Hello there.\n\n```svg\n<svg viewBox="0 0 200 200">\n<rect width="5" height="5"/>\n</svg>\n```');
  expect(ok).toMatchObject({ words: 'Hello there.', note: '', n: 2 });
  expect(ok.svg).toBe('<svg viewBox="0 0 200 200"> <rect width="5" height="5"/> </svg>');
  expect(svgProblem('<svg><a href="https://x">x</a></svg>')).toContain('link');
  expect(svgProblem('<svg><rect onclick="x()"/></svg>')).toContain('event handler');
  expect(svgProblem('<svg><image src="x"/></svg>')).toContain('image');
  expect(parseEntry('just words').note).toBe('no drawing in the reply');
  const long = parseEntry(Array(150).fill('w').join(' '));
  expect(long.note).toContain('cut by the app at 100 words, ran to 150');
});

test('reads the newest page from any branch, each agent sees the one before, entries pushed to main', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-'));
  const home = path.join(root, 'home');
  fs.mkdirSync(home);
  // The private reports repository, a cloud thread's clone that pushed the page on its own branch, and the Mac's clone.
  const origin = path.join(root, 'origin.git');
  execFileSync('git', ['init', '--quiet', '--bare', '-b', 'main', origin]);
  const cloud = path.join(root, 'cloud');
  execFileSync('git', ['clone', '--quiet', origin, cloud]);
  sh(cloud, 'checkout', '--quiet', '-b', 'main');
  fs.writeFileSync(path.join(cloud, 'latest.md'), 'night\n');
  sh(cloud, 'add', '.'); sh(cloud, 'commit', '--quiet', '-m', 'first'); sh(cloud, 'push', '--quiet', '-u', 'origin', 'main');
  const reports = path.join(home, 'night-reports');
  execFileSync('git', ['clone', '--quiet', origin, reports]);
  sh(cloud, 'checkout', '--quiet', '-b', 'claude/thread-x');
  fs.mkdirSync(path.join(cloud, 'journal'));
  fs.writeFileSync(path.join(cloud, 'journal', 'README.md'), 'RULES-OF-THE-JOURNAL\n');
  fs.writeFileSync(path.join(cloud, 'journal', '2026-12-05.md'), '# 5 December 2026\n\n## Claude\nCLAUDE-ENTRY\n');
  fs.writeFileSync(path.join(cloud, 'journal', '2026-12-05.facts.md'), 'WHAT-HAPPENED-THAT-DAY\n');
  sh(cloud, 'add', '.'); sh(cloud, 'commit', '--quiet', '-m', 'page'); sh(cloud, 'push', '--quiet', '-u', 'origin', 'claude/thread-x');

  fs.writeFileSync(path.join(home, 'agents.json'), JSON.stringify({ agents: ['a', 'b', 'c'].map(n => ({ id: n, label: `Agent ${n}`, headless: fake(n) })) }));
  const out = execFileSync('node', [path.join(__dirname, '..', 'journal.js'), '--date=2026-12-05', '--agents=a,b,c'],
    { env: { ...process.env, AGENT_DISPATCH_HOME: home, AGENT_DISPATCH_RETRY_MS: '0', HOME: home }, encoding: 'utf8' });
  expect(out).toContain('pushed');
  const dir = out.match(/Run folder: (.+)/)[1].trim();
  // 5 Dec is odd: the order stays a, b, c.
  const p = fs.readFileSync(path.join(dir, 'steps', 'a.prompt.md'), 'utf8');
  expect(p).toContain('RULES-OF-THE-JOURNAL');
  expect(p).toContain('CLAUDE-ENTRY');
  expect(p).toContain('no card names you');
  expect(p).toContain('WHAT-HAPPENED-THAT-DAY');
  // The fixed question (5 Dec, after the first entries were status reports).
  expect(p).toContain('a choice by the producer or by another agent changed what you did');

  sh(cloud, 'fetch', '--quiet', 'origin');
  const pushed = sh(cloud, 'show', 'origin/main:journal/2026-12-05.mac.md');
  expect(pushed).toContain('## Agent a');
  expect(pushed).toContain('Agent-a-wrote a quiet day saw-claude no-a');
  expect(pushed).toContain('<svg viewBox="0 0 200 200"><circle cx="50" cy="50" r="10"/></svg>');
  // b saw a's entry, had its heading dropped and its drawing refused.
  expect(pushed).toContain('B words saw-a');
  expect(pushed).not.toContain('## Heading');
  expect(pushed).not.toContain('<script');
  expect(pushed).toContain('drawing left out by the app');
  // c failed: noted, and the run still went on.
  expect(pushed).toMatch(/## Agent c[\s\S]*didn't write tonight/);
});

test('a second run for the same day replaces only its own agents\' entries', () => {
  const old = '<!-- head -->\n\n## Gemini\nfailed\n\n## Codex\nCODEX-WORDS\n';
  const out = merge(old, '<!-- head -->\n\n## Gemini\nGEMINI-WORDS\n');
  expect(out).toContain('GEMINI-WORDS');
  expect(out).not.toContain('failed');
  expect(out).toContain('CODEX-WORDS');
  expect(out.indexOf('GEMINI-WORDS')).toBeLessThan(out.indexOf('CODEX-WORDS'));
});

test('the day\'s raw records: only files changed that day, long strings cut, the whole capped', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-rec-'));
  const run = path.join(root, 'runs', 'r1');
  fs.mkdirSync(run, { recursive: true });
  fs.writeFileSync(path.join(run, 'state.json'), JSON.stringify({ goal: 'GOAL-X', ideas: [{ by: 'codex', text: 'y'.repeat(1000) }] }));
  const talk = path.join(root, 'talks', 't1');
  fs.mkdirSync(talk, { recursive: true });
  fs.writeFileSync(path.join(talk, 'transcript.md'), 'TRANSCRIPT-OLD');
  const old = new Date('2026-01-01T12:00:00Z');
  fs.utimesSync(path.join(talk, 'transcript.md'), old, old);
  fs.mkdirSync(path.join(run, 'repo'));
  fs.writeFileSync(path.join(run, 'repo', 'README.md'), 'BUILD-README');
  const run2 = path.join(root, 'runs', 'r2');
  fs.mkdirSync(run2);
  fs.writeFileSync(path.join(run2, 'research.md'), 'z'.repeat(20000));
  fs.writeFileSync(path.join(run2, 'state.json'), JSON.stringify({ goal: 'GOAL-LATE' }));
  const out = dayRecords(londonDate(), [path.join(root, 'runs'), path.join(root, 'talks')]);
  // A long run doesn't push out a later one; build folders are not records.
  expect(out).toContain('GOAL-LATE');
  expect(out).not.toContain('BUILD-README');
  expect(out).toContain('GOAL-X');
  expect(out).toContain(' […]');
  expect(out).not.toContain('y'.repeat(400));
  expect(out).not.toContain('TRANSCRIPT-OLD');
});
