// @ts-check
// For the board (board.js): suggesting a way of working for a task, and running the two
// ways the other tools don't cover: one agent alone, and one agent doing the work while a
// second one checks it (then the first fixes what the check found, and the second checks
// again, up to MAX_CHECKS checks; if problems remain, the task waits for the person).
// The checker is always a different agent from the one doing the work: an agent never
// passes its own work. A task can carry acceptance criteria ("how we know it is done"):
// the agent doing the work sees them, and the checker answers them one by one.
//
// The suggestion is advice from one agent call, guided by GUIDE below: what we saw in our
// own runs and what the literature says, at the strength it has (mostly leads, not results).
// It is a starting point the person changes freely, not a measurement.
//
// Agents run with their "headless" command from agents.json, unchanged: as set up there,
// they read and answer in text, and edit nothing. Each flow keeps its prompts and answers
// in ~/.agent-dispatch/flows/<id>/.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn, execFileSync } = require('child_process');
const { fill, agentEnv, stdinOf, feed, stamp, noteCall } = require('./config');
const { killTree, watchProcess } = require('./agent-process');

const STEP_MS = 10 * 60 * 1000;
const SUGGEST_MS = 3 * 60 * 1000;
const MAX_OUT = 200000;
const MAX_CHECKS = 3;       // checks in a do-then-check task, the first one included
const MAX_CRITERIA = 10;
const RELOAD_DAYS = 7;      // tasks started this recently are shown again after the board restarts

// What we know about when each way of working fits. Plain, short, and honest about how
// strong it is: the advisor is told to say "a guess" when nothing here applies.
const GUIDE = `WAYS OF WORKING (choose one)
- solo: one agent does it. Fits when the task has a clear result that can be checked and is within one agent's reach. In every such test in our own runs a single agent won or tied against a team, and published work agrees (a lead, on easy tasks).
- fanout: several agents work on the same problem apart, then vote on each other's ideas and the best are built. Fits open problems with many possible answers, where variety matters more than one right answer (names, formats, directions). Working apart first avoids everyone following the first idea.
- handoff: one agent does the work, a different agent checks it against the request, then the first fixes what the check found and the second checks again. Fits precise or technical work where a mistake is costly (rules, numbers, facts, a spec). Our runs found that a checker often trusts its partner without looking, so the checker is told to check against the request, not the author.
- pair: two agents talk in turns. Fits creative work that grows by back-and-forth (a scene, a dialogue, a debate), or when one agent should push another.
- with-you: the request is unclear or depends on taste or rules only the person knows. Ask the person first; start no agents yet.`;

const MODES = ['solo', 'fanout', 'handoff', 'pair', 'with-you'];

function suggestPrompt(task, agents) {
  return [
    'Suggest how AI agents should work together on the task below. Do not do the task.',
    '', GUIDE, '',
    `AGENTS AVAILABLE: ${agents.join(', ')}`, '',
    'THE TASK', task, '',
    'Answer with exactly these three lines and nothing else:',
    'MODE: one of solo, fanout, handoff, pair, with-you',
    'AGENTS: the agents to use, in order, separated by commas (one for solo, at least two otherwise, none for with-you)',
    'WHY: one plain sentence for the person, in the language the task is written in. Say "a guess" (in that language) if the guide does not cover this task.',
  ].join('\n');
}

function parseSuggestion(text, available) {
  const get = k => (new RegExp(`^\\W*${k}\\W*:\\s*(.+)$`, 'im').exec(String(text)) || [])[1] || '';
  const mode = get('MODE').trim().toLowerCase().replace(/[^a-z-]/g, '');
  if (!MODES.includes(mode)) return null;
  const agents = get('AGENTS').split(/[,\s]+/).map(s => s.trim().toLowerCase()).filter(a => available.includes(a));
  return { mode, agents: [...new Set(agents)], why: get('WHY').trim().slice(0, 300) };
}

// No agent to ask, or an answer that can't be read: a plain rule of thumb, said to be one.
function ruleSuggestion(task, available) {
  const t = String(task).toLowerCase();
  const two = available.slice(0, 2), three = available.slice(0, 3);
  if (t.trim().split(/\s+/).length < 4) return { mode: 'with-you', agents: [], why: 'The task is very short: say more about what you want first.', rule: true };
  if (/\b(ideas?|idee|names?|nomi|options?|opzioni|brainstorm|formats?|formati|directions?|titles?|titoli)\b/.test(t) && three.length >= 2)
    return { mode: 'fanout', agents: three, why: 'An open question with many possible answers: several agents apart, then a vote.', rule: true };
  if (/\b(fix|correggi|bug|test|spec|check|verifica|calcola|compute|translate|traduci|rules?|regole|facts?|fatti)\b/.test(t) && two.length >= 2)
    return { mode: 'handoff', agents: two, why: 'Precise work where mistakes cost: one does it, another checks it against the request.', rule: true };
  if (/\b(scene|scena|dialog\w*|debate|dibattito|story|storia|script|copione)\b/.test(t) && two.length >= 2)
    return { mode: 'pair', agents: two, why: 'Creative work that grows by back-and-forth.', rule: true };
  return { mode: 'solo', agents: available.slice(0, 1), why: 'A clear task one agent can do: start alone, add a checker if it matters.', rule: true };
}

/** One headless call. Resolves with the text it printed. */
function runAgent(agent, prompt, cwd, { ms = STEP_MS, onOut = (/** @type {string} */ _s) => {}, children = new Set(), onSpawn = (/** @type {{pid: number, cmd: string}} */ _p) => {} } = {}) {
  return new Promise(resolve => {
    const [cmd, ...args] = fill(agent.headless, prompt, agent.model);
    noteCall(cmd);
    let out = '', err = '', timedOut = false, child;
    try {
      child = spawn(cmd, args, { cwd, env: agentEnv(agent.env), shell: false, detached: true, stdio: [stdinOf(agent), 'pipe', 'pipe'] });
    } catch (e) { return resolve({ text: '', ok: false, error: String(e instanceof Error ? e.message : e) }); }
    children.add(child);
    if (child.pid) onSpawn({ pid: child.pid, cmd });
    feed(agent, child, prompt);
    watchProcess({
      child, timeout: ms, onTimeout: () => { timedOut = true; },
      onStdout: c => { out = (out + c).slice(-MAX_OUT); onOut(out); },
      onStderr: c => { err = (err + c).slice(-4000); },
      onError: e => { err += String(e.message); },
      onClose: code => {
        children.delete(child);
        const ok = code === 0 && !timedOut && out.trim() !== '';
        resolve({ text: out.trim(), ok, error: ok ? '' : timedOut ? 'took too long' : (err.trim().split('\n').pop() || `exit ${code}`) });
      },
    });
  });
}

/** "How we know it is done": one criterion a line, blank lines and list marks dropped. */
function cleanCriteria(c) {
  const lines = Array.isArray(c) ? c.map(String) : String(c || '').split('\n');
  return lines.map(x => x.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim().slice(0, 300)).filter(Boolean).slice(0, MAX_CRITERIA);
}
const criteriaBlock = criteria => criteria.map((c, i) => `${i + 1}. ${c}`).join('\n');

/** A checker's answer, read: is the work through, and which criteria it says are met. */
function readCheck(text, criteria) {
  const t = String(text || '');
  const met = criteria.map((_, i) => {
    const m = new RegExp(`^\\W*${i + 1}\\W+(NOT MET|MET)\\b`, 'im').exec(t);
    return m ? m[1].toUpperCase() === 'MET' : null;
  });
  const lines = t.trim().split('\n').map(x => x.trim()).filter(Boolean);
  const last = lines[lines.length - 1] || '';
  const pass = /^\W*no problems found\W*$/i.test(last) && !/\bNOT MET\b/i.test(t) && met.every(m => m !== false);
  return { pass, met };
}

function checkPrompt(task, criteria, work, again) {
  return [
    ...(again ? ['The work below is a corrected version: the agent that did it has fixed what an earlier check found.'] : []),
    'Check the work below against the request. Check it yourself, line by line, against the request: do not take the author\'s word for anything.',
    ...(criteria.length ? [
      'First go through each acceptance criterion, one line each: its number, then MET or NOT MET, then the evidence in the work (quote it) or what is missing.',
      'Then list any other problem you find, with what is wrong and what it should be.',
      'If every criterion is met and you find no other problem, end with the line "No problems found."',
    ] : [
      'List each problem you find, with what is wrong and what it should be. If you find none, say "No problems found." and nothing else.',
    ]),
    '', 'THE REQUEST', task,
    ...(criteria.length ? ['', 'ACCEPTANCE CRITERIA', criteriaBlock(criteria)] : []),
    '', 'THE WORK', work,
  ].join('\n');
}

/** Is this pid still the agent command the board started? Then stop it and its group. */
function stopLeftover(proc) {
  if (!proc || !Number.isInteger(proc.pid) || proc.pid <= 1) return false;
  let command = '';
  try { command = execFileSync('ps', ['-o', 'command=', '-p', String(proc.pid)], { encoding: 'utf8' }).trim(); } catch { return false; }
  if (!command || !command.includes(path.basename(String(proc.cmd || '')))) return false;
  try { process.kill(-proc.pid, 'SIGTERM'); } catch { try { process.kill(proc.pid, 'SIGTERM'); } catch { return false; } }
  return true;
}

function createFlows({ loadConfig, dir }) {
  /** @type {Map<string, any>} */
  const flows = new Map();
  const headless = () => loadConfig().agents.filter(a => a.type !== 'url' && a.headless);

  async function suggest(task) {
    task = String(task || '').trim().slice(0, 4000);
    if (!task) return [400, { error: 'Write the task first.' }];
    const agents = headless();
    const ids = agents.map(a => a.id);
    const advisor = agents.find(a => a.id === (process.env.AGENT_BOARD_ADVISOR || 'claude')) || agents[0];
    if (!advisor) return [200, ruleSuggestion(task, ids)];
    const work = path.join(dir, '_suggest');
    fs.mkdirSync(work, { recursive: true });
    const r = await runAgent(advisor, suggestPrompt(task, ids), work, { ms: SUGGEST_MS });
    const s = r.ok && parseSuggestion(r.text, ids);
    if (!s) return [200, { ...ruleSuggestion(task, ids), note: `${advisor.label || advisor.id} gave no usable answer${r.error ? ` (${r.error})` : ''}` }];
    // Too few agents for the mode: fill from the list, never the same one twice unless there is only one.
    const need = s.mode === 'solo' ? 1 : s.mode === 'with-you' ? 0 : 2;
    for (const id of ids) if (s.agents.length < need && !s.agents.includes(id)) s.agents.push(id);
    if (s.mode === 'solo') s.agents = s.agents.slice(0, 1);
    return [200, { ...s, by: advisor.label || advisor.id }];
  }

  // flow.json also keeps the running agent's pid, so a board that restarts can stop it.
  const save = f => fs.writeFileSync(path.join(f.dir, 'flow.json'), JSON.stringify({ ...view(f),
    steps: f.steps.map(s => ({ agent: s.agent, label: s.label, role: s.role, text: s.text, status: s.status, ...(s.proc ? { proc: s.proc } : {}) })) }, null, 2));
  const view = f => ({ id: f.id, mode: f.mode, task: f.task, agents: f.agents.map(a => a.id), status: f.status, error: f.error, started: f.started, review: f.review,
    criteria: f.criteria, met: f.met, unresolved: !!f.unresolved, interrupted: !!f.interrupted,
    steps: f.steps.map(s => ({ agent: s.agent, label: s.label, role: s.role, text: s.text, status: s.status })) });

  function start(body) {
    const mode = body.mode === 'handoff' ? 'handoff' : 'solo';
    const task = String(body.task || '').trim().slice(0, 8000);
    if (!task) return [400, { error: 'Write the task first.' }];
    const all = headless();
    const ids = (Array.isArray(body.agents) ? body.agents : []).map(String);
    const agents = ids.map(id => all.find(a => a.id === id));
    if (agents.some(a => !a) || !agents.length) return [400, { error: 'Unknown agent.' }];
    if (mode === 'handoff' && agents.length < 2) return [400, { error: 'Pick who does the work and who checks it.' }];
    if (mode === 'handoff' && agents[0].id === agents[1].id) return [400, { error: 'The agent that checks must be a different one from the agent that does the work.' }];
    const criteria = cleanCriteria(body.criteria);
    const id = stamp() + '-' + crypto.randomBytes(2).toString('hex');
    const f = { id, mode, task, criteria, met: criteria.map(() => null), agents: mode === 'solo' ? agents.slice(0, 1) : agents.slice(0, 2), status: 'running', error: '', started: new Date().toISOString(), review: !!body.review,
      unresolved: false, interrupted: false, steps: [], dir: path.join(dir, id), children: new Set(), stopped: false };
    fs.mkdirSync(f.dir, { recursive: true });
    flows.set(id, f);
    run(f).catch(e => { f.status = 'failed'; f.error = String(e instanceof Error ? e.message : e); save(f); });
    return [200, view(f)];
  }

  async function step(f, agent, role, prompt) {
    if (f.stopped) throw new Error('stopped');
    /** @type {{agent: string, label: string, role: string, text: string, status: string, proc?: {pid: number, cmd: string}}} */
    const s = { agent: agent.id, label: agent.label || agent.id, role, text: '', status: 'running' };
    f.steps.push(s);
    save(f);
    fs.writeFileSync(path.join(f.dir, `${f.steps.length}-${role}-prompt.md`), prompt);
    const r = await runAgent(agent, prompt, f.dir, { children: f.children, onOut: t => { s.text = t.slice(-4000); }, onSpawn: p => { s.proc = p; save(f); } });
    s.text = r.text; s.status = r.ok ? 'done' : 'failed'; delete s.proc;
    fs.writeFileSync(path.join(f.dir, `${f.steps.length}-${role}.md`), r.text);
    save(f);
    if (f.stopped) throw new Error('stopped');
    if (!r.ok) throw new Error(`${s.label}: ${r.error}`);
    return r.text;
  }

  async function run(f) {
    const [doer, checker] = f.agents;
    try {
      const asked = f.criteria.length ? `${f.task}\n\nIt is finished when all of these hold:\n${criteriaBlock(f.criteria)}` : f.task;
      let work = await step(f, doer, 'work', `${asked}\n\nAnswer with the finished work itself.`);
      if (f.mode === 'handoff') {
        // Check, fix, check again: done only when a check passes. After MAX_CHECKS checks
        // that still find problems, the work waits for the person whatever the review option.
        for (let n = 1; ; n++) {
          const check = await step(f, checker, 'check', checkPrompt(f.task, f.criteria, work, n > 1));
          const r = readCheck(check, f.criteria);
          f.met = r.met;
          if (r.pass) break;
          if (n >= MAX_CHECKS) { f.unresolved = true; break; }
          work = await step(f, doer, 'fix', [
            'You did the work below for the request below. Another agent checked it and listed problems. Fix the ones that are real; say in one line at the end which ones you did not fix and why.',
            '', 'THE REQUEST', f.task,
            ...(f.criteria.length ? ['', 'ACCEPTANCE CRITERIA', criteriaBlock(f.criteria)] : []),
            '', 'YOUR WORK', work, '', 'THE CHECK', check, '', 'Answer with the whole corrected work.',
          ].join('\n'));
        }
      }
      // With "you review at the end", or when the checks never passed, the work waits for the person.
      f.status = f.review || f.unresolved ? 'waiting' : 'done';
    } catch (e) {
      f.status = f.stopped ? 'stopped' : 'failed';
      if (!f.stopped) f.error = String(e instanceof Error ? e.message : e);
    }
    save(f);
  }

  // The person's review: approve, or send notes back to the agent that did the work.
  function approve(id) {
    const f = flows.get(id);
    if (!f) return [404, { error: 'No such task.' }];
    if (f.status !== 'waiting') return [409, { error: 'This task is not waiting for you.' }];
    f.status = 'done'; f.steps.push({ agent: 'you', label: 'You', role: 'approve', text: '', status: 'done' }); save(f);
    return [200, view(f)];
  }
  function revise(id, note) {
    const f = flows.get(id);
    if (!f) return [404, { error: 'No such task.' }];
    if (f.status !== 'waiting') return [409, { error: 'This task is not waiting for you.' }];
    note = String(note || '').trim().slice(0, 4000);
    if (!note) return [400, { error: 'Write what to change.' }];
    const last = [...f.steps].reverse().find(s => s.agent !== 'you' && s.role !== 'check');
    f.steps.push({ agent: 'you', label: 'You', role: 'notes', text: note, status: 'done' });
    f.status = 'running'; save(f);
    step(f, f.agents[0], 'fix', [
      'You did the work below for the request below. The person who asked for it reviewed it and wrote notes. Change the work as the notes say.',
      '', 'THE REQUEST', f.task, '', 'YOUR WORK', last ? last.text : '', '', 'THE PERSON\'S NOTES', note, '', 'Answer with the whole changed work.',
    ].join('\n')).then(() => { f.status = 'waiting'; save(f); }, e => { f.status = f.stopped ? 'stopped' : 'failed'; if (!f.stopped) f.error = String(e instanceof Error ? e.message : e); save(f); });
    return [200, view(f)];
  }

  function stop(id) {
    const f = flows.get(id);
    if (!f) return [404, { error: 'No such task.' }];
    if (f.status === 'waiting') { f.status = 'stopped'; save(f); return [200, view(f)]; }
    if (f.status !== 'running') return [200, view(f)];
    f.stopped = true;
    for (const c of f.children) killTree(c);
    return [200, view(f)];
  }

  // After a restart: tasks that were running were cut off. Stop the agent the board had
  // started if it is still there, mark the task interrupted, and show recent tasks again.
  function reload() {
    let names = [];
    try { names = fs.readdirSync(dir); } catch { return; }
    const all = headless();
    const since = Date.now() - RELOAD_DAYS * 24 * 3600 * 1000;
    for (const name of names) {
      let v;
      try { v = JSON.parse(fs.readFileSync(path.join(dir, name, 'flow.json'), 'utf8')); } catch { continue; }
      if (!v || typeof v.id !== 'string' || flows.has(v.id) || !Array.isArray(v.steps)) continue;
      const f = { ...v, criteria: cleanCriteria(v.criteria), dir: path.join(dir, name), children: new Set(), stopped: false,
        agents: (Array.isArray(v.agents) ? v.agents : []).map(id => all.find(a => a.id === id) || { id: String(id), label: String(id) }) };
      f.met = Array.isArray(v.met) ? v.met : f.criteria.map(() => null);
      if (f.status === 'running') {
        let stopped = false;
        for (const s of f.steps) if (s.status === 'running') { stopped = stopLeftover(s.proc) || stopped; s.status = 'failed'; delete s.proc; }
        f.status = 'failed'; f.interrupted = true;
        f.error = `the board stopped while this was running${stopped ? '; the agent it had started was stopped too' : ''}`;
        save(f);
      } else if (Date.parse(f.started) < since) continue;
      flows.set(f.id, f);
    }
  }
  reload();

  const get = id => flows.has(id) ? [200, view(flows.get(id))] : [404, { error: 'No such task.' }];
  const list = () => [...flows.values()].map(view);
  return { suggest, start, stop, get, list, approve, revise };
}

module.exports = { createFlows, GUIDE, MODES, MAX_CHECKS, suggestPrompt, parseSuggestion, ruleSuggestion, runAgent, cleanCriteria, readCheck, checkPrompt };
