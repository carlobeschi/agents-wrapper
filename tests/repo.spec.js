// @ts-check
// Rules from CLAUDE.md that no other test covers. The headless commands in
// agents.json are pinned in config.spec.js, gitleaks (CI) looks for keys, and
// a ruleset on GitHub refuses force-pushes to main, so none of those is here.
const { test, expect } = require('@playwright/test');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' }).split('\0').filter(Boolean);
/** @param {string} file */
const read = file => {
  try { return fs.readFileSync(path.join(ROOT, file), 'utf8'); } catch { return ''; }
};

// The made-up identity publish.spec.js uses to check that publish.js redacts.
const FAKE = new Set(['ada.lovelace@laptop.lan', '/Users/ada']);
const EMAIL = /[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})/g;
const SAFE_DOMAIN = /(?:^|\.)(?:noreply\.github\.com|example\.(?:com|org|net)|example|invalid|test|localhost)$/i;
const HOME = /\/Users\/[A-Za-z][\w.-]*/g;

test('no email address or home folder path is committed', () => {
  const found = [];
  for (const file of tracked) {
    const text = read(file);
    if (text.includes('\0')) continue;
    text.split('\n').forEach((line, i) => {
      for (const m of line.matchAll(EMAIL)) {
        if (!FAKE.has(m[0]) && !SAFE_DOMAIN.test(m[1])) found.push(`${file}:${i + 1} ${m[0]}`);
      }
      for (const m of line.matchAll(HOME)) {
        if (!FAKE.has(m[0])) found.push(`${file}:${i + 1} ${m[0]}`);
      }
    });
  }
  expect(found).toEqual([]);
});

// Jobs from before this test. Take a name out once its job has max_minutes.
const NO_MAX_MINUTES = new Set([
  'study-15a', 'ideate', 'study-11', 'bench-v1', 'bench-v1-redo', 'bench-v1-redo-2', 'bench-v1-redo-3',
  'organise-pilot', 'kata-pilot', 'study-11b', 'organise-pilot-2', 'kata-pilot-2', 'study-15a-codex',
]);

test('every night job has max_minutes and a claude_calls estimate', () => {
  const { jobs } = JSON.parse(read('examples/night/queue.json'));
  const missing = jobs
    .filter(/** @param {any} job */ job => !('claude_calls' in job) || (!('max_minutes' in job) && !NO_MAX_MINUTES.has(job.name)))
    .map(/** @param {any} job */ job => job.name);
  expect(missing).toEqual([]);
});

const PUSHES = /\bgit push\b|['"]push['"]|\bgh pr (?:create|merge)\b|['"]pr['"]\s*,\s*['"](?:create|merge)['"]|api\.github\.com/;
const USES_PUBLISH = /require\(['"](?:\.\.?\/)+publish(?:\.js)?['"]\)/;

test('every script that pushes or merges goes through publish.js', () => {
  const direct = tracked
    .filter(file => file.endsWith('.js') && !file.startsWith('tests/') && file !== 'publish.js')
    .filter(file => PUSHES.test(read(file)) && !USES_PUBLISH.test(read(file)));
  expect(direct).toEqual([]);
});

// Files that pass the type check. Add a file here when you add the line to it;
// once listed, the line stays (CLAUDE.md: never remove it to get green).
const TS_CHECKED = [
  'agent-process.js', 'alphaxiv.js', 'attach.js', 'codechoice.js', 'config.js', 'crowd.js',
  'diamond.js', 'elevator.js', 'frontmatter.js', 'influence.js', 'kofi-card.js',
  'motion-influence.js', 'motion-lab.js', 'night-report.js', 'openrouter.js', 'pheromone.js',
  'playwright.config.js', 'publish.js', 'runner.js', 'runner/adapters.js', 'runner/budget.js',
  'runner/call.js', 'runner/enterprisebench-judge.js', 'runner/enterprisebench-prompts.js',
  'runner/events.js', 'runner/export.js', 'runner/judging.js', 'runner/propositions.js',
  'runner/providers.js', 'runner/report.js', 'runner/run.js', 'runner/session.js',
  'runner/structured.js', 'runner/study.js', 'runner/view.js', 'scare.js', 'server.js',
  'sketch.js', 'story.js', 'swarm.js', 'talk.js', 'trap-report.js', 'trap-rules.js',
  'trap-series.js', 'trap.js', 'yesand.js',
];

test('no file loses its // @ts-check line', () => {
  const lost = TS_CHECKED.filter(file => !/^(?:#!.*\n)?\/\/ @ts-check/.test(read(file)));
  expect(lost).toEqual([]);
});
