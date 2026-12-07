// @ts-check
// The board: a local web page showing what the agents are working on, from idea
// to finished work, and how they work on it (alone, in a pair, handing over,
// fanned out, reviewing each other, with you).
//
//   node board.js                      the page, on http://localhost:8799
//   node board.js set <id> key=value…  create or change an activity
//   node board.js note <id> "text"     add a line to its history
//   node board.js list                 the activities, one per line
//   node board.js remove <id>          take one off the board
//
// Each activity is a JSON file in ~/.agent-dispatch/board/<id>.json, written by
// whoever does the work (an agent session, a script, you) through "set".
// Brainstorm runs (~/.agent-brainstorm/runs/*/state.json) show up on their own.
//
// From the page you can also start work: an idea, a conversation between two agents,
// or a brainstorm (see "Launching from the board" below).
//
// The server listens on 127.0.0.1 and checks the Host header; the page's only script
// is its own. Starting or stopping work needs the page's own Origin and a token the
// server puts in the page at each start.

const http   = require('http');
const crypto = require('crypto');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');
const { HOME_DIR } = require('./config');

const PORT       = Number(process.env.AGENT_BOARD_PORT) || 8799;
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

// Shortened for a card's title, with an ellipsis when cut.
const short = (v, n) => { const t = str(v, 4000); return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t; };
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
  const open = (Array.isArray(S.questions) ? S.questions : []).filter(q => q && !q.answered).length;
  const wait = open ? `${open === 1 ? 'a question' : open + ' questions'} from the agents`
    : S.phase === 'choose' ? 'pick the ideas to build' : '';
  return clean({
    title: short(S.goal || S.problem, 90) || dirName,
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

// ---- Launching from the board -------------------------------------------------------------
// The board can start work as well as show it: an idea (a card, no agent), a conversation
// between two agents (talk.js, the same as the home page of npm start), or a brainstorm
// (the engine of the agent-brainstorm app, found in AGENT_BRAINSTORM_DIR). What runs is
// exactly what those tools run, with the agents' own commands and permissions.

const TALKS_DIR = path.join(HOME_DIR, 'talks');
const FLOWS_DIR = path.join(HOME_DIR, 'flows');
const SAVED_DIR = path.join(HOME_DIR, 'conversations');
// Where the brainstorm app is: AGENT_BRAINSTORM_DIR, else the folder remembered from the last
// time it was set, else a look in the usual places, two levels deep under ~/claude-projects.
const SETTINGS = path.join(HOME_DIR, 'board-settings.json');
const isBrainstorm = d => {
  if (!fs.existsSync(path.join(d, 'app', 'engine.js')) || !fs.existsSync(path.join(d, 'app', 'server.js'))) return false;
  try { if (/brainstorm/i.test(JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')).name || '')) return true; } catch { /* no package.json */ }
  return /brainstorm/i.test(path.basename(d));
};
const subdirs = d => { try { return fs.readdirSync(d, { withFileTypes: true }).filter(e => e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules').map(e => path.join(d, e.name)); } catch { return []; } };
function findBrainstorm() {
  if (process.env.AGENT_BRAINSTORM_DIR) {
    const d = path.resolve(process.env.AGENT_BRAINSTORM_DIR);
    if (fs.existsSync(path.join(d, 'app', 'engine.js'))) {
      try { fs.mkdirSync(HOME_DIR, { recursive: true }); fs.writeFileSync(SETTINGS, JSON.stringify({ brainstorm_dir: d }, null, 2) + '\n'); } catch { /* remembering is a convenience */ }
    }
    return d;
  }
  const saved = (readJson(SETTINGS) || {}).brainstorm_dir;
  if (typeof saved === 'string' && fs.existsSync(path.join(saved, 'app', 'engine.js'))) return saved;
  const projects = path.join(os.homedir(), 'claude-projects');
  const near = [path.join(__dirname, '..', 'agent-brainstorm'), path.join(projects, 'agent-brainstorm'), path.join(os.homedir(), 'agent-brainstorm')];
  // More than one copy (a fork next to the original, say): the one changed most recently, and the start line lists the others.
  const mtime = d => { try { return fs.statSync(path.join(d, 'app', 'engine.js')).mtimeMs; } catch { return 0; } };
  const found = [...new Set([...near, ...subdirs(projects), ...subdirs(projects).flatMap(subdirs), ...subdirs(path.join(__dirname, '..'))]
    .map(d => path.resolve(d)))].filter(isBrainstorm).sort((x, y) => mtime(y) - mtime(x));
  BRAINSTORM_OTHERS = found.slice(1);
  return found[0] || '';
}
/** @type {string[]} other copies of the brainstorm app that were found and not used */
let BRAINSTORM_OTHERS = [];
const BRAINSTORM_DIR = findBrainstorm();
const MAX_BODY = 64 * 1024;
// Agent ids as the board colours them.
const MARK = { antigravity: 'gemini', agy: 'gemini' };
const markOf = id => MARK[String(id).replace(/#\d+$/, '')] || String(id).replace(/#\d+$/, '');

let engine = null;
function brainstormEngine() {
  if (!BRAINSTORM_DIR) return null;
  try { engine = engine || require(path.join(BRAINSTORM_DIR, 'app', 'engine.js')); } catch { engine = null; }
  return engine;
}

/** A conversation started from the board, as a card. @returns {Card} */
function talkCard(v, started = '') {
  const said = v.turns.filter(m => m.agent).length;
  const running = v.status === 'running' || v.status === 'waiting';
  const now = v.status === 'failed' ? `stopped by an error: ${str(v.error, 120)}`
    : v.status === 'stopped' ? `stopped after ${said} turns`
    : v.status === 'done' ? `finished after ${said} turns`
    : v.current ? `${v.current.label} is writing (turn ${said + 1})` : `${said} turns so far`;
  return clean({
    title: short(v.opener, 90), kind: 'conversation',
    stage: running ? 'explore' : 'review', mode: 'pair',
    agents: v.agents.map(a => markOf(a.id)), now,
    wait: v.status === 'waiting' ? 'the agents wait for your message' : '',
    stopped: v.status === 'failed' || v.status === 'stopped',
    updated: started, history: started ? [{ at: started, text: 'conversation started' }] : [],
  }, 'talk-' + v.id.toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 57), 'talk');
}

/** A task started from the board for one agent, or one doing and one checking. @returns {Card} */
function flowCard(v) {
  const running = v.status === 'running';
  const last = v.steps[v.steps.length - 1];
  const doing = { work: 'is doing the work', check: 'is checking the work', fix: 'is fixing what the check found' };
  const now = v.interrupted ? `interrupted: ${str(v.error, 120)}`
    : v.status === 'failed' ? `stopped by an error: ${str(v.error, 120)}`
    : v.status === 'stopped' ? 'stopped'
    : v.status === 'done' ? 'finished: ready to look at'
    : v.status === 'waiting' && v.unresolved ? 'the checks still find problems: waiting for you'
    : v.status === 'waiting' ? 'finished: waiting for your review'
    : last ? `${last.label} ${doing[last.role] || 'is working'}` : 'starting';
  return clean({
    title: short(v.task, 90), kind: 'task', stage: running ? 'make' : 'review', mode: v.mode, wait: v.status === 'waiting' ? 'your review' : '',
    agents: (v.mode === 'handoff' ? [v.agents[0], v.agents[1], v.agents[0]] : v.agents.slice(0, 1)).map(markOf), now,
    stopped: v.status === 'failed' || v.status === 'stopped', updated: v.started,
    history: v.started ? [{ at: v.started, text: 'task started' }] : [],
  }, 'flow-' + v.id.toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 57), 'flow');
}

function serve() {
  const page = fs.readFileSync(path.join(__dirname, 'board.html'), 'utf8');
  const { loadConfig, fill, agentEnv, stamp } = require('./config');
  const { createTalks } = require('./talk');
  const talks = createTalks({ loadConfig, fill, agentEnv, stamp, dir: TALKS_DIR, savedDir: SAVED_DIR });
  const flows = require('./board-flows').createFlows({ loadConfig, dir: FLOWS_DIR });
  /** @type {Map<string, string>} card id -> talk id */
  const talkIds = new Map();
  /** @type {Map<string, string>} talk id -> when it started */
  const talkStarted = new Map();
  /** @type {Map<string, any>} card id -> brainstorm Run started here */
  const bsRuns = new Map();
  // Asked of every request that starts or stops something, with the Origin check: a page from
  // another site can neither read this value nor send a matching Origin.
  const TOKEN = crypto.randomBytes(24).toString('hex');

  const liveTalks = () => [...talkIds.values()].map(id => /** @type {[number, any]} */ (talks.get(id))).filter(([code]) => code === 200).map(([, v]) => v);
  const flowCards = () => flows.list().map(flowCard);
  const allCards = () => [...flowCards(), ...liveTalks().map(v => talkCard(v, talkStarted.get(v.id))), ...readBoard()].sort((a, b) => (b.updated || '').localeCompare(a.updated || ''));

  function options() {
    let talkAgents = [];
    try { talkAgents = loadConfig().agents.filter(a => a.type !== 'url' && a.headless).map(a => ({ id: a.id, label: a.label || a.id, mark: markOf(a.id) })); } catch { /* no config */ }
    const e = brainstormEngine();
    let bsAgents = [];
    try { bsAgents = e ? e.loadAgents().map(a => ({ id: a.id, label: a.label, mark: markOf(a.id), available: !!a.available })) : []; } catch { /* bad catalogue */ }
    return { talk: { agents: talkAgents }, brainstorm: { available: !!e, dir: BRAINSTORM_DIR ? BRAINSTORM_DIR.replace(os.homedir(), '~') : '', agents: bsAgents } };
  }

  function launch(b) {
    const type = String(b.type || '');
    if (type === 'idea') {
      const title = str(b.title, 120);
      if (!title) return [400, { error: 'Write the idea first.' }];
      const base = title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'idea';
      let id = base, n = 2;
      while (fs.existsSync(cardPath(id))) id = `${base}-${n++}`;
      const card = applySet(clean({}, id), [`title=${title}`, 'stage=idea', ...(b.kind ? [`kind=${str(b.kind, 40)}`] : []), ...(b.now ? [`now=${str(b.now, 200)}`] : [])]);
      card.history.unshift({ at: card.updated, text: 'added to the board' });
      save(card);
      return [200, { id }];
    }
    if (type === 'talk') {
      const [code, v] = /** @type {[number, any]} */ (talks.start({ kind: 'talk', opener: b.opener, agents: b.agents, turns: b.turns, free: b.free === true }));
      if (code !== 200) return [code, v];
      talkStarted.set(v.id, new Date().toISOString());
      const card = talkCard(v);
      talkIds.set(card.id, v.id);
      return [200, { id: card.id }];
    }
    if (type === 'solo' || type === 'handoff') {
      const [code, v] = /** @type {[number, any]} */ (flows.start({ mode: type, task: b.task, agents: b.agents, review: b.review === true, criteria: b.criteria }));
      return code === 200 ? [200, { id: flowCard(v).id }] : [code, v];
    }
    if (type === 'brainstorm') {
      const e = brainstormEngine();
      if (!e) return [400, { error: 'The brainstorm app was not found. Set AGENT_BRAINSTORM_DIR to its folder.' }];
      const problem = String(b.problem || '').trim().slice(0, 4000);
      if (!problem) return [400, { error: 'Write the problem first.' }];
      const agents = e.loadAgents().filter(a => (Array.isArray(b.agents) ? b.agents : []).includes(a.id));
      if (agents.some(a => !a.available)) return [400, { error: `Not installed on this machine: ${agents.filter(a => !a.available).map(a => a.label).join(', ')}.` }];
      if (agents.length < 2) return [400, { error: 'Pick at least two agents: each votes only on the others\' ideas.' }];
      const ideas = Math.min(5, Math.max(1, Math.round(Number(b.ideas_per_agent)) || 2));
      const top = Math.min(ideas * (agents.length - 1), Math.max(1, Math.round(Number(b.top)) || 1));
      let run;
      try {
        // On its own from start to end: no questions to the person, and the agents' vote picks what is built.
        // Questions (before the start and at any step) and the pick go through the card's panel.
        run = new e.Run({ problem, context: '', agents, ideas_per_agent: ideas, top, decide: b.decide === 'me' ? 'me' : 'agents', ask: b.ask === true, help: b.ask === true, blind: false,
          build_minutes: Math.min(60, Math.max(1, Math.round(Number(b.build_minutes)) || 15)), research: 'off', instructions: 'claude', criteria: [], max_words: 0, out: RUNS_DIR });
      } catch (err) { return [400, { error: String(err instanceof Error ? err.message : err) }]; }
      const id = 'bs-' + run.S.id.toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 60);
      bsRuns.set(id, run);
      run.run();
      return [200, { id }];
    }
    return [400, { error: 'Unknown kind of task.' }];
  }

  const flowId = id => (flows.list().find(v => flowCard(v).id === id) || {}).id;

  function stop(id) {
    if (flowId(id)) { flows.stop(flowId(id)); return [200, { ok: true }]; }
    if (talkIds.has(id)) { talks.stop(talkIds.get(id)); return [200, { ok: true }]; }
    if (bsRuns.has(id)) { bsRuns.get(id).stop(); return [200, { ok: true }]; }
    return [404, { error: 'Only work started from this board can be stopped here.' }];
  }

  // What the agents are writing, for the card's panel.
  function detail(id) {
    if (flowId(id)) {
      const [, v] = /** @type {[number, any]} */ (flows.get(flowId(id)));
      return [200, { canStop: v.status === 'running' || v.status === 'waiting', opener: v.task, needs: v.status === 'waiting' ? { review: true, unresolved: !!v.unresolved } : null,
        criteria: (v.criteria || []).map((/** @type {string} */ text, /** @type {number} */ i) => ({ text, met: (v.met || [])[i] ?? null })),
        items: v.steps.map(st => ({ who: markOf(st.agent), label: st.label, role: st.role, text: String(st.text || '').slice(-4000), live: st.status === 'running' })) }];
    }
    if (talkIds.has(id)) {
      const [code, v] = /** @type {[number, any]} */ (talks.get(talkIds.get(id) || ''));
      if (code !== 200) return [404, { error: 'gone' }];
      return [200, { canStop: v.status === 'running' || v.status === 'waiting', opener: v.opener,
        needs: v.status === 'running' || v.status === 'waiting' ? { say: true, waiting: v.status === 'waiting' } : null,
        items: [...v.turns.map(m => ({ who: markOf(m.agent || 'you'), label: m.label || 'you', text: String(m.text || '').slice(-2000) })),
          ...(v.current ? [{ who: markOf(v.current.agent), label: v.current.label, text: String(v.current.text || '').slice(-2000), live: true }] : [])] }];
    }
    const card = readBoard().find(c => c.id === id);
    if (card && card.source === 'brainstorm') {
      const S = readJson(path.join(RUNS_DIR, id.slice(3), 'state.json')) || (bsRuns.get(id) && bsRuns.get(id).S);
      const ideas = S && Array.isArray(S.ideas) ? S.ideas : [];
      const won = S && Array.isArray(S.winners) && S.phase !== 'choose' ? S.winners : [];
      const live = bsRuns.has(id);
      const qs = S && Array.isArray(S.questions) ? S.questions : [];
      const mean = Object.fromEntries((S && Array.isArray(S.ranking) ? S.ranking : []).map(r => [r.id, r.mean]));
      // What waits for the person, if this board started the run (it holds the run): open questions, the pick.
      const open = live ? qs.filter(q => !q.answered).map(q => ({ id: q.id, from: markOf(q.agent), text: str(q.text, 1000) })) : [];
      const pick = live && S.phase === 'choose' && !(S.human && S.human.pick)
        ? { top: S.top, ideas: ideas.map(i => ({ id: i.id, who: markOf(i.agent), title: str(i.title, 160), what: str(i.what, 600), mean: mean[i.id] ?? null })) } : null;
      const waits = qs.length && qs.some(q => !q.answered) || (S && S.phase === 'choose');
      return [200, { canStop: live && !['done', 'failed', 'stopped'].includes(S && S.phase), opener: card.title,
        needs: open.length || pick ? { questions: open, pick } : waits && !live ? { elsewhere: true } : null,
        items: [
          ...qs.filter(q => q.answered).map(q => ({ who: markOf(q.agent), label: q.agent, role: 'asked', text: `${str(q.text, 600)}\n→ ${q.answer || '—'}` })),
          ...ideas.slice(0, 30).map(i => ({ who: markOf(i.agent || i.author || ''), label: (won.includes(i.id) ? '✓ ' : '') + str(i.title || i.idea || '', 120), text: str(i.what || i.text || '', 600) })),
        ] }];
    }
    if (card) return [200, { canStop: false, opener: card.title, items: [] }];
    return [404, { error: 'no such card' }];
  }

  // The person's answer from a card's panel.
  function act(b) {
    const id = String(b.id || ''), action = String(b.action || '');
    if (flowId(id)) {
      if (action === 'approve') return flows.approve(flowId(id));
      if (action === 'revise') return flows.revise(flowId(id), b.text);
    }
    if (talkIds.has(id) && action === 'say') {
      const [code, v] = /** @type {[number, any]} */ (talks.get(talkIds.get(id) || ''));
      if (code !== 200 || !['running', 'waiting'].includes(v.status)) return [409, { error: 'This conversation has ended.' }];
      return talks.say(talkIds.get(id) || '', { text: String(b.text || '').slice(0, 8000) });
    }
    const run = bsRuns.get(id);
    if (run && action === 'answer') {
      const n = run.answer(b.answers && typeof b.answers === 'object' ? b.answers : {});
      return n ? [200, { ok: true, answered: n }] : [400, { error: 'No open question with that id.' }];
    }
    if (run && action === 'pick') {
      const e = brainstormEngine();
      const err = e && e.setHuman ? e.setHuman(run.S, { pick: { ids: b.ids, why: b.why } }) : 'This brainstorm app cannot take a pick.';
      if (err) return [400, { error: err }];
      run.save();
      if (run.chosen && run.S.human.pick) run.chosen();
      return [200, { ok: true }];
    }
    return [400, { error: 'Nothing to do here.' }];
  }

  const server = http.createServer((req, res) => {
    const send = (code, type, body, nonce) => {
      res.writeHead(code, {
        'Content-Type': type, 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce || 'none'}'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
      });
      res.end(body);
    };
    const json = (code, body) => send(code, 'application/json', JSON.stringify(body));
    // DNS rebinding: a hostile name resolving to 127.0.0.1 still sends its own Host.
    if (!new RegExp(`^(localhost|127\\.0\\.0\\.1):${PORT}$`).test(req.headers.host || '')) return send(403, 'text/plain', 'Forbidden host');
    const url = new URL(req.url || '/', `http://${req.headers.host}`);
    if (req.method === 'GET') {
      if (url.pathname === '/') {
        const nonce = crypto.randomBytes(16).toString('base64');
        return send(200, 'text/html; charset=utf-8', page.replace('<script>', `<script nonce="${nonce}">`).replace('BOARD-TOKEN', TOKEN), nonce);
      }
      if (url.pathname === '/api/board') return json(200, { stages: STAGES, modes: MODES, cards: allCards() });
      if (url.pathname === '/api/options') return json(200, options());
      if (url.pathname === '/api/detail') return json(...detail(String(url.searchParams.get('id') || '')));
      return send(404, 'text/plain', 'Not found');
    }
    if (req.method !== 'POST') return send(405, 'text/plain', 'Not allowed');
    // Starting or stopping work: only from this page.
    if (!new RegExp(`^http://(localhost|127\\.0\\.0\\.1):${PORT}$`).test(req.headers.origin || '')) return json(403, { error: 'Forbidden origin' });
    const given = Buffer.from(String(req.headers['x-board-token'] || ''));
    if (given.length !== TOKEN.length || !crypto.timingSafeEqual(given, Buffer.from(TOKEN))) return json(403, { error: 'Reload the board page.' });
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > MAX_BODY) req.destroy(); });
    req.on('end', () => {
      let b;
      try { b = raw ? JSON.parse(raw) : {}; } catch { return json(400, { error: 'not JSON' }); }
      if (url.pathname === '/api/launch') return json(...launch(b));
      if (url.pathname === '/api/suggest') return flows.suggest(b.task).then(r => json(...r), e => json(500, { error: String(e) }));
      if (url.pathname === '/api/stop') return json(...stop(String(b.id || '')));
      if (url.pathname === '/api/act') return json(...act(b));
      json(404, { error: 'not found' });
    });
  });
  server.on('error', e => {
    console.error(/** @type {any} */ (e).code === 'EADDRINUSE' ? `Port ${PORT} is taken: is the board already running? AGENT_BOARD_PORT picks another.` : String(e));
    process.exit(1);
  });
  server.listen(PORT, '127.0.0.1', () => console.log(`Board on http://localhost:${PORT} (activities in ${BOARD_DIR}; brainstorm app: ${BRAINSTORM_DIR && brainstormEngine() ? BRAINSTORM_DIR : 'not found, set AGENT_BRAINSTORM_DIR'})`
    + (BRAINSTORM_OTHERS.length ? `\n  other copies found, not used: ${BRAINSTORM_OTHERS.join(', ')}. AGENT_BRAINSTORM_DIR=<folder> picks one, and it is remembered.` : '')));
}

if (require.main === module) {
  try { process.argv.length > 2 ? cli(process.argv.slice(2)) : serve(); }
  catch (e) { console.error(String(e instanceof Error ? e.message : e)); process.exit(1); }
}

module.exports = { STAGES, MODES, clean, brainstormCard, readBoard, applySet, talkCard, flowCard };
