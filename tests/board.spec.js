// @ts-check
// The board (board.js + board.html). Activities are written with the real CLI into a
// temporary home, a brainstorm run is a hand-written state.json, and the page is the real one.
// Launching uses fake agents (shell one-liners) for conversations, and a stand-in for the
// brainstorm app's engine (tests/fixtures/board-brainstorm): no model is ever called.
const { test, expect } = require('@playwright/test');
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { parseSuggestion, ruleSuggestion } = require('../board-flows');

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
  env = { ...process.env, AGENT_DISPATCH_HOME: home, BRAINSTORM_OUT: runs, AGENT_BOARD_PORT: String(PORT),
    AGENT_BRAINSTORM_DIR: path.join(__dirname, 'fixtures', 'board-brainstorm'), FAKE_PHASE_MS: '400' };
  fs.writeFileSync(path.join(home, 'agents.json'), JSON.stringify({
    terminal: ['bash', '{script}'],
    agents: [
      // Answers a request for a suggestion, a check and a fix by their shape; anything else with a greeting.
      { id: 'claude', label: 'Claude Code', headless: ['sh', '-c', [
        'case "$1" in',
        '*"Suggest how AI agents"*) printf "MODE: handoff\\nAGENTS: claude, antigravity\\nWHY: Precise rules: one writes, another checks.\\n";;',
        '*"Another agent checked it"*) echo "Rules, fixed";;',
        '*) echo "Claude says hello";;',
        'esac'].join('\n'), 'x', '{prompt}'] },
      { id: 'antigravity', label: 'Antigravity CLI', headless: ['sh', '-c', 'case "$1" in *"Check the work"*) echo "1. The tie rule is missing.";; *) echo "Gemini says hello";; esac', 'x', '{prompt}'] },
      { id: 'slow', label: 'Slow', headless: ['sh', '-c', 'sleep 30; echo late'] },
      // Hands the turn to the person, the first time only.
      { id: 'asker', label: 'Asker', headless: ['sh', '-c', 'case "$1" in *"Go on"*) echo "Thanks, going on.";; *) printf "Over to you.\\nNext: person\\n";; esac', 'x', '{prompt}'] },
      { id: 'web', label: 'Web', type: 'url', url: 'https://example.com/?q={prompt}' },
    ],
  }));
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

test('the server answers only its own host name, and starts nothing without the page\'s origin and token', async ({ request }) => {
  expect(await raw({ headers: { host: 'evil.example:' + PORT } })).toBe(403);
  expect(await raw({ method: 'PUT', headers: { host: 'localhost:' + PORT } })).toBe(405);
  const html = await (await request.get(BASE)).text();
  const token = /name="board-token" content="([0-9a-f]+)"/.exec(html)[1];
  const idea = { type: 'idea', title: 'Sneaky' };
  expect((await request.post(BASE + '/api/launch', { data: idea, headers: { 'X-Board-Token': token } })).status()).toBe(403);
  expect((await request.post(BASE + '/api/launch', { data: idea, headers: { Origin: 'http://evil.example', 'X-Board-Token': token } })).status()).toBe(403);
  expect((await request.post(BASE + '/api/launch', { data: idea, headers: { Origin: BASE, 'X-Board-Token': 'x'.repeat(48) } })).status()).toBe(403);
  expect(fs.existsSync(path.join(home, 'board', 'sneaky.json'))).toBe(false);
  const ok = await request.post(BASE + '/api/launch', { data: { type: 'idea', title: 'Allowed idea' }, headers: { Origin: BASE, 'X-Board-Token': token } });
  expect(await ok.json()).toEqual({ id: 'allowed-idea' });
  board('remove', 'allowed-idea');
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

test('new task: an idea goes in the Idea column, with no agent', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('board-lang', 'en'));
  await page.goto(BASE);
  await page.click('#new');
  await page.click('dialog [data-type=idea]');
  await expect(page.locator('dialog .est')).toHaveText('Free: no agent runs.');
  await page.fill('#task', 'A show about a dinner');
  await page.locator('dialog input[type=text]').fill('show');
  await page.click('dialog .go');
  const card = page.locator('.col[data-stage="idea"] .card[data-id="a-show-about-a-dinner"]');
  await expect(card.locator('h3')).toHaveText('A show about a dinner');
  await expect(card.locator('.flow')).toHaveCount(0);
  expect(JSON.parse(fs.readFileSync(path.join(home, 'board', 'a-show-about-a-dinner.json'), 'utf8')).kind).toBe('show');
});

test('new task: a conversation runs with the two agents, its card moves to Review, and the panel shows the turns', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('board-lang', 'en'));
  await page.goto(BASE);
  await page.click('#new');
  await page.click('dialog [data-type=talk]');
  // Only agents that can run headless are offered.
  await expect(page.locator('dialog select').first().locator('option')).toHaveText(['Claude Code', 'Antigravity CLI', 'Slow', 'Asker']);
  await page.locator('dialog select').nth(1).selectOption('antigravity');
  await page.fill('#task', 'Plan a scene together.');
  await page.locator('dialog input[type=number]').fill('2');
  await expect(page.locator('dialog .est')).toHaveText('2 agent calls, one per turn, on your subscriptions.');
  await page.click('dialog .go');
  const card = page.locator('.card[data-id^="talk-"]');
  await expect(card.locator('h3')).toHaveText('Plan a scene together.');
  await expect(card.locator('svg text')).toHaveText(['Claude', 'Gemini']);
  await expect(page.locator('.col[data-stage="review"] .card[data-id^="talk-"] .now')).toHaveText('finished after 2 turns', { timeout: 10000 });
  await card.click();
  await expect(page.locator('#panel .msg p')).toHaveText(['Claude says hello', 'Gemini says hello']);
  await expect(page.locator('#panel .stopbtn')).toHaveCount(0);
  await page.click('#panel .x');
});

test('new task: a conversation can be stopped from its panel', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('board-lang', 'en'));
  await page.goto(BASE);
  await page.click('#new');
  await page.click('dialog [data-type=talk]');
  await page.locator('dialog select').first().selectOption('slow');
  await page.fill('#task', 'This one is slow.');
  await page.click('dialog .go');
  const card = page.locator('.card', { hasText: 'This one is slow.' });
  await expect(card.locator('.now')).toHaveText('Slow is writing (turn 1)');
  await card.click();
  await page.click('#panel .stopbtn');
  await expect(card).toHaveClass(/stopped/, { timeout: 8000 });
});

test('new task: a brainstorm starts in the brainstorm app\'s engine and its card walks the columns', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('board-lang', 'it'));
  await page.goto(BASE);
  await page.click('#new');
  await page.click('dialog [data-type=brainstorm]');
  // An agent that is not installed cannot be picked.
  await expect(page.locator('dialog .pick[aria-disabled="true"]')).toHaveText('Mistral');
  await page.click('dialog .pick:has-text("Gemini")');
  // On its own this time: no questions, the agents' vote decides.
  await expect(page.locator('dialog .est')).toContainText('Circa 8 chiamate');
  await page.click('dialog [data-opt=ask]');
  await page.click('dialog [data-opt=decide]');
  await expect(page.locator('dialog .est')).toContainText('Circa 6 chiamate');
  await page.click('dialog .go');
  await expect(page.locator('dialog .err')).toHaveText('Write the problem first.');
  await page.fill('#task', 'Names for the next episode');
  await page.click('dialog .go');
  const card = page.locator('.card', { hasText: 'Names for the next episode' });
  await expect(card.locator('svg text')).toHaveText(['Claude', 'Codex']);
  await expect(page.locator('.col[data-stage="review"] .card', { hasText: 'Names for the next episode' })).toBeVisible({ timeout: 10000 });
  await card.click();
  await expect(page.locator('#panel .msg .who')).toHaveText(['✓ claude idea', 'codex idea']);
});

test('a suggestion is read from the advisor\'s three lines, and a rule of thumb stands in when there is none', () => {
  const ids = ['claude', 'antigravity', 'codex'];
  expect(parseSuggestion('Sure!\nMODE: Fanout\nAGENTS: claude, codex, nobody\nWHY: Many answers.', ids)).toEqual({ mode: 'fanout', agents: ['claude', 'codex'], why: 'Many answers.' });
  expect(parseSuggestion('MODE: swarm\nAGENTS: claude', ids)).toBeNull();
  expect(ruleSuggestion('help', ids).mode).toBe('with-you');
  expect(ruleSuggestion('Ten names for the next episode of the show', ids)).toMatchObject({ mode: 'fanout', agents: ids, rule: true });
  expect(ruleSuggestion('Fix the scoring rules so the totals add up', ids).mode).toBe('handoff');
  expect(ruleSuggestion('Write a short scene where two robots argue', ids).mode).toBe('pair');
  expect(ruleSuggestion('Summarise this paragraph in one plain sentence please', ids)).toMatchObject({ mode: 'solo', agents: ['claude'] });
});

test('new task: the board suggests a way of working, and the suggestion starts a do-then-check task', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('board-lang', 'en'));
  await page.goto(BASE);
  await page.click('#new');
  await page.fill('#task', 'Write the scoring rules for the next episode.');
  await page.click('dialog .ask');
  const sug = page.locator('dialog .sug');
  await expect(sug.locator('b')).toHaveText('Suggested: handing over');
  await expect(sug.locator('small')).toHaveText('suggested by Claude Code');
  await expect(sug.locator('p')).toHaveText('Precise rules: one writes, another checks.');
  await expect(sug.locator('svg text')).toHaveText(['Claude', 'Gemini', 'Claude']);
  await sug.locator('.use').click();
  await expect(page.locator('dialog .seg [aria-pressed="true"]')).toHaveAttribute('data-type', 'handoff');
  await expect(page.locator('dialog select').nth(1)).toHaveValue('antigravity');
  await expect(page.locator('dialog .est')).toHaveText('2 or 3 agent calls: the work, the check, and a fix if the check finds problems.');
  await page.click('dialog [data-opt=review]');
  await page.click('dialog .go');
  const card = page.locator('.card', { hasText: 'Write the scoring rules for the next episode.' });
  await expect(page.locator('.col[data-stage="review"] .card', { hasText: 'Write the scoring rules' }).locator('.now')).toHaveText('finished: ready to look at', { timeout: 10000 });
  await card.click();
  await expect(page.locator('#panel .msg .role')).toHaveText(['does the work', 'checks', 'fixes']);
  await expect(page.locator('#panel .msg p')).toHaveText(['Claude says hello', '1. The tie rule is missing.', 'Rules, fixed']);
});

test('new task: one agent alone', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('board-lang', 'it'));
  await page.goto(BASE);
  await page.click('#new');
  await page.fill('#task', 'Riassumi la puntata in tre righe.');
  await page.click('dialog [data-type=solo]');
  await expect(page.locator('dialog .est')).toHaveText('1 chiamata a un agente.');
  await page.click('dialog [data-opt=review]');
  await page.click('dialog .go');
  const card = page.locator('.card', { hasText: 'Riassumi la puntata' });
  await expect(card.locator('.now')).toHaveText('finito: pronto da guardare', { timeout: 10000 });
  await expect(card.locator('.mode')).toHaveText('da solo');
});

test('waiting for you: a brainstorm\'s question and pick are answered from the card\'s panel, and the run goes on', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('board-lang', 'en'));
  await page.goto(BASE);
  await page.click('#new');
  await page.fill('#task', 'A title for the book');
  await page.click('dialog [data-type=brainstorm]');
  await page.click('dialog .go');
  const card = page.locator('.card', { hasText: 'A title for the book' });
  await expect(card.locator('.wait')).toHaveText('→ a question from the agents');
  await page.locator('#waiting .chip', { hasText: 'A title for the book' }).click();
  await card.click();
  const needs = page.locator('#panel .needs');
  await expect(needs.locator('h3')).toHaveText('A question for you');
  await expect(needs.locator('.q p')).toHaveText('Who is it for?');
  await needs.locator('textarea').fill('Twelve-year-olds');
  await needs.locator('button.go').click();
  // The answer is kept in the panel, and the run goes on until the person's pick.
  await expect(page.locator('#panel .msg p').first()).toHaveText('Who is it for?\n→ Twelve-year-olds');
  await expect(needs.locator('h3')).toHaveText('Pick the idea to build', { timeout: 10000 });
  await expect(needs.locator('.idea')).toHaveCount(3);
  await expect(needs.locator('.idea').nth(1).locator('.role')).toHaveText('average 7.0');
  await needs.locator('.idea').nth(1).locator('input').check();
  await needs.locator('button.go').click();
  await expect(page.locator('.col[data-stage="review"] .card', { hasText: 'A title for the book' })).toBeVisible({ timeout: 10000 });
  await expect(page.locator('#panel .msg .who').filter({ hasText: '✓' })).toHaveText(['✓ codex idea']);
  await expect(page.locator('#panel .needs')).toHaveCount(0);
});

test('waiting for you: a task you review is sent back with notes, then approved', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('board-lang', 'en'));
  await page.goto(BASE);
  await page.click('#new');
  await page.fill('#task', 'Draft the rules page.');
  await page.click('dialog [data-type=solo]');
  await page.click('dialog .go');
  const card = page.locator('.card', { hasText: 'Draft the rules page.' });
  await expect(card.locator('.wait')).toHaveText('→ your review', { timeout: 10000 });
  await card.click();
  const needs = page.locator('#panel .needs');
  await expect(needs.locator('h3')).toHaveText('Your review');
  await needs.locator('textarea').fill('Shorter, please.');
  await needs.getByRole('button', { name: 'Send back with notes' }).click();
  await expect(page.locator('#panel .msg .role')).toHaveText(['does the work', 'your notes', 'fixes'], { timeout: 10000 });
  await expect(needs.locator('h3')).toHaveText('Your review');
  await needs.getByRole('button', { name: 'Approve' }).click();
  await expect(card.locator('.now')).toHaveText('finished: ready to look at');
  await expect(card.locator('.wait')).toHaveCount(0);
});

test('waiting for you: an agent hands the turn to you, and your message lets the conversation go on', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('board-lang', 'en'));
  await page.goto(BASE);
  await page.click('#new');
  await page.fill('#task', 'Talk about the ending.');
  await page.click('dialog [data-type=talk]');
  await page.locator('dialog select').first().selectOption('asker');
  await page.locator('dialog input[type=number]').fill('3');
  await page.click('dialog .go');
  const card = page.locator('.card', { hasText: 'Talk about the ending.' });
  await expect(card.locator('.wait')).toHaveText('→ the agents wait for your message', { timeout: 10000 });
  await card.click();
  const needs = page.locator('#panel .needs');
  await expect(needs.locator('h3')).toHaveText('Your turn: the agents wait for you');
  await needs.locator('textarea').fill('Go on, make it sad.');
  await needs.locator('button.go').click();
  await expect(page.locator('#panel .msg p')).toContainText(['Over to you.', 'Go on, make it sad.'], { timeout: 10000 });
  await expect(card.locator('.wait')).toHaveCount(0, { timeout: 10000 });
});
