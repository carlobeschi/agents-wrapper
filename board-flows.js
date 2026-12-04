// @ts-check
// For the board (board.js): suggesting a way of working for a task, and running the two
// ways the other tools don't cover: one agent alone, and one agent doing the work while a
// second one checks it (then the first fixes what the check found).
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
const { spawn } = require('child_process');
const { fill, agentEnv, stdinOf, feed, stamp, noteCall } = require('./config');
const { killTree, watchProcess } = require('./agent-process');

const STEP_MS = 10 * 60 * 1000;
const SUGGEST_MS = 3 * 60 * 1000;
const MAX_OUT = 200000;

// What we know about when each way of working fits. Plain, short, and honest about how
// strong it is: the advisor is told to say "a guess" when nothing here applies.
const GUIDE = `WAYS OF WORKING (choose one)
- solo: one agent does it. Fits when the task has a clear result that can be checked and is within one agent's reach. In every such test in our own runs a single agent won or tied against a team, and published work agrees (a lead, on easy tasks).
- fanout: several agents work on the same problem apart, then vote on each other's ideas and the best are built. Fits open problems with many possible answers, where variety matters more than one right answer (names, formats, directions). Working apart first avoids everyone following the first idea.
- handoff: one agent does the work, a different agent checks it against the request, then the first fixes what the check found. Fits precise or technical work where a mistake is costly (rules, numbers, facts, a spec). Our runs found that a checker often trusts its partner without looking, so the checker is told to check against the request, not the author.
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
function runAgent(agent, prompt, cwd, { ms = STEP_MS, onOut = (/** @type {string} */ _s) => {}, children = new Set() } = {}) {
  return new Promise(resolve => {
    const [cmd, ...args] = fill(agent.headless, prompt, agent.model);
    noteCall(cmd);
    let out = '', err = '', timedOut = false, child;
    try {
      child = spawn(cmd, args, { cwd, env: agentEnv(agent.env), shell: false, detached: true, stdio: [stdinOf(agent), 'pipe', 'pipe'] });
    } catch (e) { return resolve({ text: '', ok: false, error: String(e instanceof Error ? e.message : e) }); }
    children.add(child);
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

  const save = f => fs.writeFileSync(path.join(f.dir, 'flow.json'), JSON.stringify(view(f), null, 2));
  const view = f => ({ id: f.id, mode: f.mode, task: f.task, agents: f.agents.map(a => a.id), status: f.status, error: f.error, started: f.started, review: f.review,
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
    const id = stamp() + '-' + crypto.randomBytes(2).toString('hex');
    const f = { id, mode, task, agents: mode === 'solo' ? agents.slice(0, 1) : agents.slice(0, 2), status: 'running', error: '', started: new Date().toISOString(), review: !!body.review,
      steps: [], dir: path.join(dir, id), children: new Set(), stopped: false };
    fs.mkdirSync(f.dir, { recursive: true });
    flows.set(id, f);
    run(f).catch(e => { f.status = 'failed'; f.error = String(e instanceof Error ? e.message : e); save(f); });
    return [200, view(f)];
  }

  async function step(f, agent, role, prompt) {
    if (f.stopped) throw new Error('stopped');
    const s = { agent: agent.id, label: agent.label || agent.id, role, text: '', status: 'running' };
    f.steps.push(s);
    save(f);
    fs.writeFileSync(path.join(f.dir, `${f.steps.length}-${role}-prompt.md`), prompt);
    const r = await runAgent(agent, prompt, f.dir, { children: f.children, onOut: t => { s.text = t.slice(-4000); } });
    s.text = r.text; s.status = r.ok ? 'done' : 'failed';
    fs.writeFileSync(path.join(f.dir, `${f.steps.length}-${role}.md`), r.text);
    save(f);
    if (f.stopped) throw new Error('stopped');
    if (!r.ok) throw new Error(`${s.label}: ${r.error}`);
    return r.text;
  }

  async function run(f) {
    const [doer, checker] = f.agents;
    try {
      const work = await step(f, doer, 'work', `${f.task}\n\nAnswer with the finished work itself.`);
      if (f.mode === 'handoff') {
        const check = await step(f, checker, 'check', [
          'Check the work below against the request. Check it yourself, line by line, against the request: do not take the author\'s word for anything.',
          'List each problem you find, with what is wrong and what it should be. If you find none, say "No problems found." and nothing else.',
          '', 'THE REQUEST', f.task, '', 'THE WORK', work,
        ].join('\n'));
        if (!/^\W*no problems found\W*$/i.test(check.trim())) {
          await step(f, doer, 'fix', [
            'You did the work below for the request below. Another agent checked it and listed problems. Fix the ones that are real; say in one line at the end which ones you did not fix and why.',
            '', 'THE REQUEST', f.task, '', 'YOUR WORK', work, '', 'THE CHECK', check, '', 'Answer with the whole corrected work.',
          ].join('\n'));
        }
      }
      // With "you review at the end", the work waits for the person's approval or notes.
      f.status = f.review ? 'waiting' : 'done';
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

  const get = id => flows.has(id) ? [200, view(flows.get(id))] : [404, { error: 'No such task.' }];
  const list = () => [...flows.values()].map(view);
  return { suggest, start, stop, get, list, approve, revise };
}

module.exports = { createFlows, GUIDE, MODES, suggestPrompt, parseSuggestion, ruleSuggestion, runAgent };
