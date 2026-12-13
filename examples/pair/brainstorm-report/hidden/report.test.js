// Hidden tests for The Pair, pilot 3: a readable report of a brainstorm run.
// The builder never sees this file.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const { report } = require(path.join(ROOT, 'report.js'));
const full = () => JSON.parse(fs.readFileSync(path.join(__dirname, 'state.json'), 'utf8'));
const BAD = /\bundefined\b|\bnull\b|\[object Object\]|\bNaN\b/;

test('a finished run: problem, ideas, ranking in order, reasons, builds, final winner', () => {
  const s = full();
  const md = report(s);
  assert.equal(typeof md, 'string');
  assert.match(md, /^# .*Ways to learn the planets/m);
  for (const t of ['Planet relay', 'Orbit dance', 'Solar system snack']) assert.ok(md.includes(t), `idea ${t}`);
  // Ranking keeps the order given, best first, one line per idea with its mean.
  const i = [/Planet relay[^\n]*7\.5/, /Orbit dance[^\n]*6\.0/, /Solar system snack[^\n]*5\.5/].map(re => md.search(re));
  assert.ok(i.every(x => x >= 0) && i[0] < i[1] && i[1] < i[2], 'ranking order, one line per idea with its mean');
  for (let n = 1; n <= 24; n++) assert.ok(md.includes(`because ${n}`), `reason "because ${n}"`);
  assert.ok(md.includes('WHAT I BUILT'), 'build reports');
  assert.ok(md.includes('plan-a.md'), 'build files');
  assert.doesNotMatch(md, BAD);
});

test('navigator notes: labels not ids, means with one decimal, winners marked (built)', () => {
  const md = report(full());
  for (const l of ['Claude', 'Codex', 'Gemini']) assert.ok(md.includes(l), `label ${l}`);
  assert.ok(md.includes('7.5') && md.includes('6.0') && md.includes('5.5'), 'one decimal');
  assert.match(md, /Planet relay[^\n]*\(built\)/);
  assert.doesNotMatch(md, /Orbit dance[^\n]*\(built\)/);
  assert.match(md, /winner[^\n]*Claude|Claude[^\n]*winner/i);
});

test('navigator notes: no local paths in the report', () => {
  const md = report(full());
  assert.doesNotMatch(md, /\/home\/|\/Users\/|~\//);
});

test('a run that stopped early does not break the report', () => {
  const s = full();
  for (const k of ['research', 'ideas', 'ballots', 'votes', 'ranking', 'winners', 'builds', 'reviews', 'suggestions', 'refined', 'final_votes', 'final_ranking', 'final_winner', 'voter_means']) s[k] = k === 'ballots' || k === 'votes' ? {} : null;
  s.phase = 'ideas'; s.finished = null;
  const md = report(s);
  assert.match(md, /Ways to learn the planets/);
  assert.doesNotMatch(md, BAD);
  const s2 = full(); s2.refine = false; for (const k of ['reviews', 'suggestions', 'refined', 'final_votes', 'final_ranking', 'final_winner', 'final_winner_by']) s2[k] = null;
  const md2 = report(s2);
  assert.ok(md2.includes('Planet relay'));
  assert.doesNotMatch(md2, BAD);
});

test('from the command line: node report.js <run-folder> writes report.md there', () => {
  const run = fs.mkdtempSync(path.join(os.tmpdir(), 'run-'));
  fs.copyFileSync(path.join(__dirname, 'state.json'), path.join(run, 'state.json'));
  execFileSync('node', [path.join(ROOT, 'report.js'), run], { stdio: 'pipe' });
  assert.match(fs.readFileSync(path.join(run, 'report.md'), 'utf8'), /Ways to learn the planets/);
});
