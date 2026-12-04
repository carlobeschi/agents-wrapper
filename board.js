// @ts-check
// The board: a local web page showing what the agents are working on, from idea
// to finished work, and how they work on it (alone, in a pair, handing over,
// fanned out, reviewing each other, with you).
//
//   node board.js                      the page, on http://localhost:8795
//   node board.js set <id> key=value…  create or change an activity
//   node board.js note <id> "text"     add a line to its history
//   node board.js list                 the activities, one per line
//   node board.js remove <id>          take one off the board
//
// Each activity is a JSON file in ~/.agent-dispatch/board/<id>.json, written by
// whoever does the work (an agent session, a script, you) through "set".
// Brainstorm runs (~/.agent-brainstorm/runs/*/state.json) show up on their own.
//
// The page only reads. The server listens on 127.0.0.1, checks the Host header,
// and serves one page whose only script is its own, plus GET /api/board.

const http   = require('http');
const crypto = require('crypto');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');
const { HOME_DIR } = require('./config');

const PORT       = Number(process.env.AGENT_BOARD_PORT) || 8795;
const BOARD_DIR  = process.env.AGENT_BOARD_DIR || path.join(HOME_DIR, 'board');
const RUNS_DIR   = process.env.BRAINSTORM_OUT || path.join(os.homedir(), '.agent-brainstorm', 'runs');

// The path from idea to finished work. "Waiting for you" and "stopped" are flags on a card, not columns.
const STAGES = ['idea', 'explore', 'choose', 'brief', 'make', 'review', 'done'];
const MODES  = ['solo', 'pair', 'handoff', 'fanout', 'review', 'with-you'];
const ID_RE  = /^[a-z0-9][a-z0-9-]{0,62}$/;
const HISTORY_MAX = 50;

/** @typedef {{ label: string, url: string }} Link */
/** @typedef {{ at: string, text: string }} Event */
/** @typedef {{ id: string, title: string, kind: string, stage: string, mode: string, agents: string[], now: string,
 *   wait: string, stopped: boolean, links: Link[], history: Event[], updated: string, source: string }} Card */

const str = (v, max = 300) => (typeof v === 'string' ? v : '').replace(/\s+/g, ' ').trim().slice(0, max);

// Only web links make it onto the page.
const safeUrl = u => { try { const x = new URL(String(u)); return ['http:', 'https:'].includes(x.protocol) ? x.href : ''; } catch { return ''; } };

/** A card from whatever is in a file, with every field checked. @returns {Card} */
function clean(raw, id, source = 'file') {
  const r = raw && typeof raw === 'object' ? raw : {};
  return {
    id,
    title: str(r.title, 120) || id,
    kind: str(r.kind, 40),
    stage: STAGES.includes(r.stage) ? r.stage : 'idea',
    mode: MODES.includes(r.mode) ? r.mode : 'solo',
    agents: (Array.isArray(r.agents) ? r.agents : []).map(a => str(a, 30).toLowerCase()).filter(Boolean).slice(0, 8),
    now: str(r.now, 200),
    wait: str(r.wait, 200),
    stopped: !!r.stopped,
    links: (Array.isArray(r.links) ? r.links : []).map(l => ({ label: str(l && l.label, 40) || 'link', url: safeUrl(l && l.url) }))
      .filter(l => l.url).slice(0, 6),
    history: (Array.isArray(r.history) ? r.history : []).map(e => ({ at: str(e && e.at, 40), text: str(e && e.text, 200) }))
      .filter(e => e.text).slice(-HISTORY_MAX),
    updated: str(r.updated, 40),
    source,
  };
}

// A brainstorm run, read from its state.json, as a card. Its phases map onto the board's stages,
// and each phase has its own way of working: all the agents on the same task, then each scoring the others.
const BRAINSTORM = {
  setup:     ['explore', 'fanout', 'getting ready'],
  brief:     ['brief',   'solo',   'an agent is writing the brief'],
  questions: ['explore', 'with-you', 'the agents are asking you questions'],
  research:  ['explore', 'fanout', 'each agent researches the problem alone'],
  ideas:     ['explore', 'fanout', 'each agent brings its ideas'],
  vote:      ['choose',  'review', 'each agent scores the others\' ideas'],
  choose:    ['choose',  'with-you', 'your turn: pick the ideas to build'],
  build:     ['make',    'fanout', 'each agent builds the winning ideas'],
  done:      ['review',  'with-you', 'finished: the results are ready to look at'],
  failed:    ['make',    'fanout', 'stopped by an error'],
  stopped:   ['make',    'fanout', 'stopped before the end'],
};

/** @returns {Card | null} */
function brainstormCard(S, dirName) {
  if (!S || typeof S !== 'object' || !BRAINSTORM[S.phase]) return null;
  const [stage, mode, now] = BRAINSTORM[S.phase];
  const open = (Array.isArray(S.questions) ? S.questions : []).filter(q => q && !q.answer).length;
  const wait = open ? `${open === 1 ? 'a question' : open + ' questions'} from the agents`
    : S.phase === 'choose' ? 'pick the ideas to build' : '';
  return clean({
    title: str(S.goal || S.problem, 90) || dirName,
    kind: 'brainstorm',
    stage, mode, now: S.phase === 'failed' && S.error ? `stopped by an error: ${str(S.error, 120)}` : now, wait,
    stopped: S.phase === 'failed' || S.phase === 'stopped',
    agents: (Array.isArray(S.agents) ? S.agents : []).map(a => a && a.id),
    updated: S.finished || S.started,
    history: S.started ? [{ at: S.started, text: 'run started' }] : [],
  }, 'bs-' + dirName.toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 60), 'brainstorm');
}

function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }

/** Every card: the activity files, then the brainstorm runs. Newest first. */
function readBoard(dir = BOARD_DIR, runsDir = RUNS_DIR) {
  /** @type {Card[]} */
  const cards = [];
  for (const f of safeList(dir)) {
    const id = f.replace(/\.json$/, '');
    if (!f.endsWith('.json') || !ID_RE.test(id)) continue;
    const raw = readJson(path.join(dir, f));
    if (raw) cards.push(clean(raw, id));
  }
  for (const d of safeList(runsDir)) {
    const c = brainstormCard(readJson(path.join(runsDir, d, 'state.json')), d);
    if (c) cards.push(c);
  }
  return cards.sort((a, b) => (b.updated || '').localeCompare(a.updated || ''));
}

function safeList(dir) { try { return fs.readdirSync(dir).sort(); } catch { return []; } }

// "set" arguments: key=value, as many as needed. agents=claude,codex. link="Label|https://…" adds a link
// (repeatable). wait= with nothing after it clears the wait. stopped=yes|no.
function applySet(card, args, at = new Date().toISOString()) {
  const before = { ...card };
  const out = { ...card, links: [...card.links], history: [...card.history] };
  for (const arg of args) {
    const i = arg.indexOf('=');
    if (i < 1) throw new Error(`"${arg}": expected key=value`);
    const k = arg.slice(0, i), v = arg.slice(i + 1);
    if (k === 'stage') { if (!STAGES.includes(v)) throw new Error(`stage must be one of: ${STAGES.join(', ')}`); out.stage = v; }
    else if (k === 'mode') { if (!MODES.includes(v)) throw new Error(`mode must be one of: ${MODES.join(', ')}`); out.mode = v; }
    else if (k === 'agents') out.agents = v.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
    else if (k === 'link') {
      const j = v.indexOf('|');
      const link = j < 0 ? { label: 'link', url: safeUrl(v) } : { label: v.slice(0, j), url: safeUrl(v.slice(j + 1)) };
      if (!link.url) throw new Error(`"${v}": links must be http or https`);
      out.links = [...out.links.filter(l => l.url !== link.url), link];
    }
    else if (k === 'stopped') out.stopped = /^(yes|true|1)$/i.test(v);
    else if (['title', 'kind', 'now', 'wait'].includes(k)) out[k] = v;
    else throw new Error(`unknown key "${k}"`);
  }
  // The history keeps what changed, so the page can show how the work moved and who passed it to whom.
  const said = [];
  if (before.stage !== out.stage) said.push(`stage: ${before.stage} → ${out.stage}`);
  if (before.mode !== out.mode) said.push(`mode: ${before.mode} → ${out.mode}`);
  if (before.agents.join(',') !== out.agents.join(',')) said.push(`agents: ${out.agents.join(', ') || 'none'}`);
  if (out.wait && before.wait !== out.wait) said.push(`waiting for you: ${out.wait}`);
  if (before.stopped !== out.stopped) said.push(out.stopped ? 'stopped' : 'started again');
  if (out.now && before.now !== out.now) said.push(out.now);
  if (said.length) out.history.push({ at, text: said.join(' · ') });
  out.updated = at;
  return out;
}

function cardPath(id) {
  if (!ID_RE.test(id)) throw new Error(`"${id}": an id is lower-case letters, digits and dashes`);
  return path.join(BOARD_DIR, id + '.json');
}

function save(card) {
  fs.mkdirSync(BOARD_DIR, { recursive: true, mode: 0o700 });
  const { source, ...rest } = card; void source;
  const file = cardPath(card.id), tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(rest, null, 2) + '\n');
  fs.renameSync(tmp, file);
}

function load(id) {
  const raw = readJson(cardPath(id));
  return raw ? clean(raw, id) : clean({ history: [] }, id);
}

function cli(argv) {
  const [cmd, id, ...rest] = argv;
  if (cmd === 'set') {
    const before = fs.existsSync(cardPath(id || ''));
    const card = applySet(load(id), rest);
    if (!before) card.history.unshift({ at: card.updated, text: 'added to the board' });
    save(card);
    console.log(`${id}: ${card.stage} · ${card.mode} · ${card.agents.join(', ') || 'no agents'}`);
  } else if (cmd === 'note') {
    const text = str(rest.join(' '), 200);
    if (!text) throw new Error('note needs some text');
    const card = load(id);
    card.history.push({ at: new Date().toISOString(), text });
    card.updated = card.history[card.history.length - 1].at;
    save(card);
    console.log(`${id}: noted`);
  } else if (cmd === 'remove') {
    fs.rmSync(cardPath(id || ''), { force: true });
    console.log(`${id}: removed`);
  } else if (cmd === 'list') {
    for (const c of readBoard()) console.log(`${c.id}\t${c.stage}\t${c.mode}\t${c.agents.join(',')}\t${c.wait ? 'WAITING: ' + c.wait + '\t' : ''}${c.title}`);
  } else {
    throw new Error('usage: node board.js [set <id> key=value… | note <id> text | list | remove <id>]');
  }
}

function serve() {
  const page = fs.readFileSync(path.join(__dirname, 'board.html'), 'utf8');
  const server = http.createServer((req, res) => {
    const send = (code, type, body, nonce) => {
      res.writeHead(code, {
        'Content-Type': type, 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce || 'none'}'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
      });
      res.end(body);
    };
    // DNS rebinding: a hostile name resolving to 127.0.0.1 still sends its own Host.
    if (!new RegExp(`^(localhost|127\\.0\\.0\\.1):${PORT}$`).test(req.headers.host || '')) return send(403, 'text/plain', 'Forbidden host');
    if (req.method !== 'GET') return send(405, 'text/plain', 'Read only');
    const url = new URL(req.url || '/', `http://${req.headers.host}`);
    if (url.pathname === '/') {
      const nonce = crypto.randomBytes(16).toString('base64');
      return send(200, 'text/html; charset=utf-8', page.replace('<script>', `<script nonce="${nonce}">`), nonce);
    }
    if (url.pathname === '/api/board') {
      return send(200, 'application/json', JSON.stringify({ stages: STAGES, modes: MODES, cards: readBoard() }));
    }
    send(404, 'text/plain', 'Not found');
  });
  server.listen(PORT, '127.0.0.1', () => console.log(`Board on http://localhost:${PORT} (activities in ${BOARD_DIR})`));
}

if (require.main === module) {
  try { process.argv.length > 2 ? cli(process.argv.slice(2)) : serve(); }
  catch (e) { console.error(String(e instanceof Error ? e.message : e)); process.exit(1); }
}

module.exports = { STAGES, MODES, clean, brainstormCard, readBoard, applySet };
