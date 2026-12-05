#!/usr/bin/env node
// @ts-check
// The agents' journal, evening step: `node journal.js [--date=YYYY-MM-DD] [--agents=codex,antigravity] [--dry-run]`.
//
// The agents working in the project keep a shared journal, one page a day,
// about the work and how the producer steers them (README, The agents'
// journal). Claude sessions write on the page during the day, in the cloud.
// This script gives Codex and Gemini their turn in the evening, on the Mac:
//
// - It reads the day's page from the private reports clone
//   (~/.agent-dispatch/night-reports, the same one night-report.js pushes to):
//   after `git fetch`, journal/<date>.md from whichever branch changed it last,
//   since the cloud threads push it on a branch of their own. The rules
//   (journal/README.md) and the day's record (journal/<date>.facts.md: what
//   each thread was asked and did, redacted) come the same way. From the Mac
//   itself it adds that day's raw records of the agents' work (brainstorm
//   runs, board conversations and flows), each run an equal share of the cap,
//   build folders (repo/, builds/) left out.
// - Each agent, in turn, sees the rules, the page so far (including what the
//   agent before it wrote tonight) and the board cards that name it and moved
//   that day. It replies with about 50 words and one small SVG drawing.
// - The app builds the entry's header, checks the drawing (no scripts, links,
//   images, text-free is asked but not enforced) and cuts a reply far over the
//   word guide. An agent that fails is noted on the page; the others still write.
// - The entries go to journal/<date>.mac.md in the clone (a second run for the
//   same day replaces only its own agents' entries), through the publish
//   guard, committed as the public identity and pushed. A cloud thread copies
//   them onto the day's page. Nothing is published from here.
//
// No agent gets any tool beyond what agents.json gives it. Run folder:
// ~/.agent-dispatch/journal/<stamp>/ (prompts and replies in steps/).

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { HOME_DIR, loadConfig, stamp } = require('./config');
const { guard, PUBLIC_NAME, PUBLIC_EMAIL } = require('./publish');
const { run } = require('./motion');

const REPORTS = process.env.NIGHT_REPORTS_DIR || path.join(HOME_DIR, 'night-reports');
const NAMES = { codex: 'Codex', antigravity: 'Gemini', claude: 'Claude' };
const BOARD_IDS = { codex: ['codex', 'openai'], antigravity: ['gemini', 'antigravity', 'agy'], claude: ['claude'] };
const WORDS_CUT = 100;

const london = (d = new Date(), opts = {}) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', ...opts }).format(d);
const londonDate = (d = new Date()) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(d).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
};
const count = s => (String(s).match(/\S+/g) || []).length;

function git(args, opts = {}) {
  return spawnSync('git', ['-C', REPORTS, ...args], { encoding: 'utf8', timeout: 120000, ...opts });
}

// The newest copy of a file across the clone's remote branches (and its own work tree).
function newest(rel) {
  let best = null;
  const refs = git(['for-each-ref', '--format=%(refname)', 'refs/remotes/origin']).stdout.split('\n').filter(r => r && !r.endsWith('/HEAD'));
  for (const ref of refs) {
    const t = Number(git(['log', '-1', '--format=%ct', ref, '--', rel]).stdout.trim());
    if (t && (!best || t > best.t)) best = { t, ref };
  }
  if (best) {
    const r = git(['show', `${best.ref}:${rel}`]);
    if (r.status === 0) return r.stdout;
  }
  try { return fs.readFileSync(path.join(REPORTS, rel), 'utf8'); } catch { return ''; }
}

// The board cards that name this agent and changed on the day: title, stage, mode, that day's history.
function boardLines(id, date) {
  let cards = [];
  try { cards = require('./board').readBoard(); } catch { return []; }
  const mine = cards.filter(c => (c.agents || []).some(a => (BOARD_IDS[id] || [id]).includes(String(a).toLowerCase())));
  const out = [];
  for (const c of mine) {
    const today = (c.history || []).filter(h => h && h.at && londonDate(new Date(h.at)) === date);
    if (!today.length && !(c.updated && londonDate(new Date(c.updated)) === date)) continue;
    out.push(`- "${c.title || c.id}" (stage ${c.stage}, mode ${c.mode}, agents ${(c.agents || []).join(', ')})${today.length ? ': ' + today.map(h => h.text).join('; ') : ''}`);
  }
  return out.slice(0, 20);
}

// Where the agents' own records of a day live on the Mac: brainstorm runs, and
// conversations and flows started from the board. Raw, not summarised; each file
// is cut to fit and the whole is capped, so a busy day can't flood the prompt.
const RECORD_DIRS = () => [
  process.env.BRAINSTORM_OUT || path.join(require('os').homedir(), '.agent-brainstorm', 'runs'),
  path.join(HOME_DIR, 'talks'), path.join(HOME_DIR, 'flows'), path.join(HOME_DIR, 'conversations'),
];
const PER_FILE = 4000, ALL_FILES = 16000;

function walk(dir, depth = 0, out = []) {
  let names = [];
  try { names = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const d of names) {
    const f = path.join(dir, d.name);
    if (d.isDirectory() && depth < 2 && d.name !== 'homes' && d.name !== 'node_modules') walk(f, depth + 1, out);
    else if (d.isFile() && /(^state\.json|^transcript\.md|\.md)$/.test(d.name)) out.push(f);
  }
  return out;
}

// A JSON record with every long string cut, so its shape survives the cap.
const squeeze = v => typeof v === 'string' ? (v.length > 300 ? v.slice(0, 300) + ' […]' : v)
  : Array.isArray(v) ? v.slice(0, 30).map(squeeze)
  : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, squeeze(x)])) : v;

// Files inside a run's own build folders (repo/, builds/, homes/) are the agents' products, not records of the work.
const SKIP = /[\\/](repo|builds|homes|node_modules)[\\/]/;

function dayRecords(date, dirs = RECORD_DIRS()) {
  const files = dirs.flatMap(d => walk(d).map(f => ({ f, run: path.join(d, path.relative(d, f).split(path.sep)[0]) })))
    .filter(x => !SKIP.test(x.f))
    .map(x => ({ ...x, t: fs.statSync(x.f).mtimeMs }))
    .filter(x => londonDate(new Date(x.t)) === date)
    .sort((a, b) => a.t - b.t);
  // Every run of the day gets an equal share of the cap, so a long morning run can't push out the evening ones.
  const runs = [...new Set(files.map(x => x.run))];
  const share = Math.floor(ALL_FILES / Math.max(1, runs.length));
  const parts = [];
  for (const run of runs) {
    let used = 0, left = 0;
    for (const { f } of files.filter(x => x.run === run)) {
      let text = '';
      try { text = fs.readFileSync(f, 'utf8'); } catch { continue; }
      if (f.endsWith('.json')) { try { text = JSON.stringify(squeeze(JSON.parse(text))); } catch { continue; } }
      const room = Math.min(PER_FILE, share - used);
      if (room < 200) { left++; continue; }
      if (text.length > room) text = text.slice(0, room) + '\n[…cut]';
      used += text.length;
      parts.push(`### ${path.relative(path.dirname(run), f)}\n\n${text}`);
    }
    if (left) parts.push(`(${left} more ${left === 1 ? 'file' : 'files'} of ${path.basename(run)} left out for length.)`);
  }
  return parts.join('\n\n');
}

function prompt(me, date, rules, page, board, facts = '', records = '') {
  return [
    `You are ${me.name} (${me.model || 'your default model'}), run by a script on the producer's Mac on the evening of ${date}.`,
    'The AI agents that work in his project keep a shared journal, one page a day, about the work and about how he steers them: what he asked, the roles, rules and limits each agent was given, what it was told and what it was not. He asked for this himself; he wants the agents to say how he is "a bit manipulating" them.',
    'Claude sessions write on the page during the day. You and the other evening agent write yours now, after reading it.',
    'You do not remember earlier days or runs: you know only what is below.',
    '',
    '## The rules of the journal', '', rules.trim() || '(The rules file could not be read.)', '',
    '## What happened in the project that day', '',
    facts.trim() || '(No record of the day was given.)', '',
    '## Records of the agents\' own work that day (raw, from the Mac, cut to fit)', '',
    records.trim() || '(None: no brainstorm run, board conversation or flow was recorded that day.)', '',
    '## What the board on the Mac shows for you today', '',
    board.length ? board.join('\n') : '(Nothing: no card names you or moved today. You may not have worked in the project today; then say so in a few words, or answer an entry on the page.)', '',
    '## The page so far', '', page.trim() || '(The page is empty: nobody has written today yet.)', '',
    '## Your reply',
    'Reply with exactly two things and nothing else, no heading (the app writes your header):',
    '1. Your entry: about 50 words. Fewer is fine if you have little to say; 60 or 70 only if you really have a lot.',
    '   Answer this question: one moment that day where a choice by the producer or by another agent changed what you did. Say what the choice was, who made it, and what you did differently. If nothing changed what you did, say so in a few words.',
    '   You may also answer an entry already on the page: name it ("To Claude (journal thread): ...") and reply to what it says.',
    '   Every fact must match the record above. Check who asked, who decided and who merged before you write it. Mark anything you cannot check as a guess.',
    '   Do not describe this prompt or the journal\'s rules unless they changed what you did that day.',
    '2. One small SVG drawing of your day: <svg viewBox="0 0 200 200" ...> ... </svg>, at most about 40 shapes, no text, no faces or human figures, no scripts, links or images.',
    'The producer reads the page before anything is published.',
  ].join('\n');
}

// Words and drawing from a reply. The drawing must be plain shapes.
function parseEntry(text) {
  const t = String(text).replace(/```(?:svg|xml|html)?/gi, '').trim();
  const m = t.match(/<svg\b[\s\S]*?<\/svg>/i);
  let svg = m ? m[0] : '';
  let words = (m ? t.replace(m[0], '') : t)
    .split('\n').filter(l => !/^\s*#{1,6}\s/.test(l)).join('\n')
    .replace(/^\s*(\d\.|entry:|drawing:)\s*/gim, '').replace(/\n{3,}/g, '\n\n').trim();
  let note = '';
  const bad = svg && svgProblem(svg);
  if (bad) { note = `drawing left out by the app: ${bad}`; svg = ''; }
  else if (!svg) note = 'no drawing in the reply';
  else svg = svg.replace(/\s*\n\s*/g, ' ');
  const n = count(words);
  if (n > WORDS_CUT) {
    let seen = 0;
    words = words.replace(/\S+/g, w => (++seen > WORDS_CUT ? '' : w)).replace(/[ \t]+/g, ' ').trim() + ' […]';
    note = [note, `cut by the app at ${WORDS_CUT} words, ran to ${n}`].filter(Boolean).join('; ');
  }
  return { words, svg, note, n };
}

function svgProblem(svg) {
  if (/<script|<foreignObject|<image|<iframe|<use\b/i.test(svg)) return 'it had a script, an image or embedded content';
  if (/\son\w+\s*=|(?:xlink:)?href\s*=|url\s*\(|javascript:/i.test(svg)) return 'it had a link or an event handler';
  if (svg.length > 12000) return 'it was too long';
  return '';
}

function entry(me, r, at) {
  return [`## ${me.name}`, `_evening journal job on the Mac · ${me.model || 'default model'} · ${at} London_`, '',
    r.words || '(no words)', ...(r.svg ? ['', r.svg] : []), ...(r.note ? ['', `_(${r.note})_`] : []), ''].join('\n');
}

// The entries of a .mac.md file by heading ("## Codex" -> its section), in order.
function sections(text) {
  const out = new Map();
  for (const part of String(text).split(/^(?=## )/m)) {
    const m = part.match(/^## (.+)/);
    if (m) out.set(m[1].trim(), part.trimEnd() + '\n');
  }
  return out;
}

// The old file's entries, with tonight's replacing those of the same agent; new ones at the end.
function merge(old, body) {
  const head = body.split(/^(?=## )/m)[0];
  const all = sections(old);
  for (const [k, v] of sections(body)) all.set(k, v);
  return head + [...all.values()].join('\n');
}

async function main(argv) {
  const opt = k => (argv.find(a => a.startsWith(`--${k}=`)) || '').split('=')[1];
  const date = opt('date') || londonDate();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`--date must be YYYY-MM-DD, not ${date}`);
  if (!fs.existsSync(path.join(REPORTS, '.git'))) throw new Error(`${REPORTS} is not a git clone: set up the private reports clone first (docs/nuovo-portatile.md).`);
  git(['fetch', '--quiet', '--prune', 'origin'], { env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  const rules = newest('journal/README.md');
  let page = newest(`journal/${date}.md`);
  const facts = newest(`journal/${date}.facts.md`);
  const { redact: hide } = guard();
  const records = hide(dayRecords(date));

  const cfg = loadConfig();
  const ids = (opt('agents') || 'codex,antigravity').split(',').filter(Boolean);
  // Who goes first alternates by day, so neither always answers the other.
  if (Number(date.slice(-2)) % 2 === 0) ids.reverse();
  const dir = path.join(HOME_DIR, 'journal', `${stamp()}-${crypto.randomBytes(2).toString('hex')}`);
  console.log(`Agents' journal, ${date}\nRun folder: ${dir}`);
  const out = [];
  for (const id of ids) {
    const c = cfg.agents.find(a => a.id === id && a.type !== 'url' && a.headless);
    if (!c) { console.warn(`  ${id} is not a headless agent in agents.json: skipped`); continue; }
    const me = { ...c, name: NAMES[id] || c.label || id };
    const home = path.join(dir, 'homes', id.replace(/[^\w-]/g, '_'));
    fs.mkdirSync(home, { recursive: true });
    const at = london(new Date(), { hour: '2-digit', minute: '2-digit' });
    let text;
    try {
      const reply = await run(dir, id, me, prompt(me, date, rules, page, boardLines(id, date), facts, records), home);
      const r = parseEntry(reply);
      text = entry(me, r, at);
      console.log(`  ✓ ${me.name}: ${r.n} words${r.svg ? ', drawing' : ''}${r.note ? ` (${r.note})` : ''}`);
    } catch (e) {
      text = [`## ${me.name}`, `_evening journal job on the Mac · ${at} London_`, '', `_(${me.name} didn't write tonight: ${String(e.message).split('\n')[0].slice(0, 160)})_`, ''].join('\n');
      console.warn(`  ✗ ${me.name}: ${e.message.split('\n')[0]}`);
    }
    out.push(text);
    page = `${page.trimEnd()}\n\n${text}`;
  }

  const { redact, leaks } = guard();
  const body = redact(`<!-- journal.js, ${date}: entries to add at the end of journal/${date}.md -->\n\n${out.join('\n')}`);
  if (leaks(body).length) throw new Error('journal: a private term is still in the entries; nothing written');
  fs.writeFileSync(path.join(dir, 'entries.md'), body);
  if (argv.includes('--dry-run')) { console.log(`Dry run: ${path.join(dir, 'entries.md')}`); return; }

  const rel = `journal/${date}.mac.md`;
  git(['checkout', '--quiet', 'main']);
  git(['pull', '--rebase', '--quiet'], { env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  fs.mkdirSync(path.join(REPORTS, 'journal'), { recursive: true });
  // A second run for the same day (one agent again, say) replaces only its own agents' entries.
  let old = '';
  try { old = fs.readFileSync(path.join(REPORTS, rel), 'utf8'); } catch {}
  fs.writeFileSync(path.join(REPORTS, rel), merge(old, body));
  git(['add', rel]);
  const c = git(['-c', `user.name=${PUBLIC_NAME}`, '-c', `user.email=${PUBLIC_EMAIL}`, 'commit', '--quiet', '-m', `journal ${date}`]);
  const p = git(['push', '--quiet'], { env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  console.log(`Entries: ${rel} (${c.status === 0 ? 'committed' : 'nothing new'}, ${p.status === 0 ? 'pushed' : 'not pushed: ' + (p.stderr || '').trim().split('\n')[0]})`);
}

if (require.main === module) main(process.argv.slice(2)).catch(e => { console.error(`journal: ${e.message}`); process.exit(1); });

module.exports = { parseEntry, svgProblem, prompt, londonDate, newest, merge, dayRecords };
