// @ts-check
// The board (board.js + board.html). Activities are written with the real CLI into a
// temporary home, a brainstorm run is a hand-written state.json, and the page is the real one.
const { test, expect } = require('@playwright/test');
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const PORT = 8797;
const BASE = `http://localhost:${PORT}`;
const SCRIPT = path.join(__dirname, '..', 'board.js');
let server, home, runs, env;

const board = (...args) => execFileSync('node', [SCRIPT, ...args], { env, encoding: 'utf8', stdio: 'pipe' });
const boardFails = (...args) => {
  try { board(...args); } catch (e) { return String(e.stderr); }
  throw new Error('expected board.js to fail');
};
const raw = (opts) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port: PORT, path: '/', ...opts }, res => { res.resume(); resolve(res.statusCode); });
  req.on('error', reject); req.end();
});

test.beforeAll(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'board-home-'));
  runs = fs.mkdtempSync(path.join(os.tmpdir(), 'board-runs-'));
  env = { ...process.env, AGENT_DISPATCH_HOME: home, BRAINSTORM_OUT: runs, AGENT_BOARD_PORT: String(PORT) };
  fs.mkdirSync(path.join(runs, '2026-12-04-blue-fox'));
  fs.writeFileSync(path.join(runs, '2026-12-04-blue-fox', 'state.json'), JSON.stringify({
    problem: 'Ideas for a dinner-party show', phase: 'choose', agents: [{ id: 'claude' }, { id: 'codex' }, { id: 'gemini' }],
    questions: [], started: '2026-12-04T15:50:00Z',
  }));
  fs.mkdirSync(path.join(runs, 'not-a-run'));
  server = spawn('node', [SCRIPT], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((resolve, reject) => {
    server.stdout.on('data', d => { if (String(d).includes('Board on')) resolve(undefined); });
    server.on('exit', code => reject(new Error(`board exited ${code}`)));
  });
});
test.afterAll(() => { server?.kill(); });

test('set creates an activity and keeps a history of what changed', () => {
  board('set', 'chapter-2', 'title=Chapter 2', 'kind=book', 'stage=brief', 'mode=pair', 'agents=Claude,gemini', 'now=writing the brief', 'link=Doc|https://example.com/d');
  board('set', 'chapter-2', 'stage=make', 'mode=handoff');
  board('note', 'chapter-2', 'Carlo', 'liked', 'it');
  const card = JSON.parse(fs.readFileSync(path.join(home, 'board', 'chapter-2.json'), 'utf8'));
  expect(card).toMatchObject({ title: 'Chapter 2', kind: 'book', stage: 'make', mode: 'handoff', agents: ['claude', 'gemini'], links: [{ label: 'Doc', url: 'https://example.com/d' }] });
  expect(card.history.map(e => e.text)).toEqual([
    'added to the board',
    'stage: idea → brief · mode: solo → pair · agents: claude, gemini · writing the brief',
    'stage: brief → make · mode: pair → handoff',
    'Carlo liked it',
  ]);
  expect(board('list')).toContain('chapter-2\tmake\thandoff\tclaude,gemini\tChapter 2');
});

test('set refuses what the board cannot show', () => {
  expect(boardFails('set', 'x', 'stage=shipping')).toContain('stage must be one of');
  expect(boardFails('set', 'x', 'mode=swarm')).toContain('mode must be one of');
  expect(boardFails('set', 'x', 'link=Bad|javascript:alert(1)')).toContain('http or https');
  expect(boardFails('set', '../etc', 'stage=idea')).toContain('an id is');
  expect(boardFails('set', 'x', 'colour=red')).toContain('unknown key');
  expect(fs.existsSync(path.join(home, 'board', 'x.json'))).toBe(false);
});

test('the server only answers reads, on its own host name', async () => {
  expect(await raw({ headers: { host: 'evil.example:' + PORT } })).toBe(403);
  expect(await raw({ method: 'POST', headers: { host: 'localhost:' + PORT } })).toBe(405);
});

test('the page puts each activity in its column, brainstorm runs included, and says what waits for you', async ({ page }) => {
  board('set', 'motion', 'title=<img src=x onerror=alert(1)> New format', 'stage=idea', 'agents=claude', 'wait=pick a name');
  board('set', 'game', 'title=Game builds', 'stage=review', 'mode=review', 'agents=claude,codex,gemini');
  await page.addInitScript(() => localStorage.setItem('board-lang', 'en'));
  await page.goto(BASE);
  const col = st => page.locator(`.col[data-stage="${st}"]`);
  await expect(col('idea').locator('.card h3')).toHaveText('<img src=x onerror=alert(1)> New format');
  await expect(col('make').locator('.card h3')).toHaveText('Chapter 2');
  await expect(col('review').locator('.card .mode')).toHaveText('reviewing each other');
  await expect(col('review').locator('.card svg text')).toHaveText(['Claude', 'Codex', 'Gemini']);
  // The brainstorm run is waiting for the person's pick.
  const bs = col('choose').locator('.card');
  await expect(bs.locator('h3')).toHaveText('Ideas for a dinner-party show');
  await expect(bs.locator('.tag')).toHaveText('brainstorm');
  await expect(page.locator('#waiting .chip')).toHaveText(['<img src=x onerror=alert(1)> New format', 'Ideas for a dinner-party show']);
  // In Italian too.
  await page.click('.lang button[data-lang="it"]');
  await expect(col('choose').locator('h2 span').first()).toHaveText('Scelta');
  await expect(bs.locator('.now')).toHaveText('tocca a te: scegli le idee da costruire');
});

test('a card moves to its new column without reloading the page', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('board-lang', 'en'));
  await page.goto(BASE);
  await expect(page.locator('.col[data-stage="idea"] .card[data-id="motion"]')).toBeVisible();
  board('set', 'motion', 'stage=explore', 'mode=fanout', 'agents=claude,codex,gemini', 'wait=');
  await expect(page.locator('.col[data-stage="explore"] .card[data-id="motion"]')).toBeVisible({ timeout: 8000 });
  await expect(page.locator('.col[data-stage="idea"] .card')).toHaveCount(0);
  await expect(page.locator('#waiting .chip')).toHaveCount(1);
});
