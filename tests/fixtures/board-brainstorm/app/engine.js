// A stand-in for the agent-brainstorm app's engine, for tests/board.spec.js: the same
// loadAgents(), setHuman() and Run (constructor, S, run(), stop(), answer(), chosen, save())
// the board uses, with no agent at all. It walks through the phases, writing state.json the
// way the real engine does; with "ask" it first asks the person a question, and with
// decide "me" it waits in "choose" for the person's pick.
const fs = require('fs');
const path = require('path');

const loadAgents = () => [
  { id: 'claude', label: 'Claude', available: true },
  { id: 'codex', label: 'Codex', available: true },
  { id: 'gemini', label: 'Gemini', available: true },
  { id: 'mistral', label: 'Mistral', available: false },
];

function setHuman(S, b) {
  if (!b.pick) return 'Nothing to save.';
  const ids = Array.isArray(b.pick.ids) ? b.pick.ids : [];
  if (!ids.length || ids.length > S.top) return `Pick between 1 and ${S.top} ideas.`;
  S.human.pick = { ids, at: new Date().toISOString() };
  return null;
}

class Run {
  constructor(o) {
    const id = '2026-12-04-test-' + Math.random().toString(36).slice(2, 6);
    this.dir = path.join(o.out, id);
    this.waiting = new Map();
    this.chosen = null;
    this.S = { id, problem: o.problem, phase: 'setup', agents: o.agents.map(a => ({ id: a.id })), questions: [], ideas: null, winners: null, ranking: null,
      decide: o.decide, ask: o.ask, ideas_per_agent: o.ideas_per_agent, top: o.top, human: { pick: null }, started: new Date().toISOString(), finished: null };
    fs.mkdirSync(this.dir, { recursive: true });
    this.save();
  }
  save() { fs.writeFileSync(path.join(this.dir, 'state.json'), JSON.stringify(this.S)); }
  answer(answers) {
    let n = 0;
    for (const [id, text] of Object.entries(answers || {})) {
      const q = this.S.questions.find(x => x.id === id), resolve = this.waiting.get(id);
      if (!q || q.answered || !resolve) continue;
      q.answer = String(text); q.answered = new Date().toISOString(); this.waiting.delete(id); resolve(); n++;
    }
    this.save();
    return n;
  }
  async run() {
    const ms = Number(process.env.FAKE_PHASE_MS) || 700, S = this.S;
    const pause = () => new Promise(r => { this.timer = setTimeout(r, ms); });
    if (S.ask) {
      S.phase = 'questions';
      S.questions.push({ id: 'q1', agent: S.agents[0].id, text: 'Who is it for?', answer: null, answered: null });
      this.save();
      await new Promise(r => this.waiting.set('q1', r));
    }
    await pause(); if (this.stopped) return;
    S.phase = 'ideas'; S.ideas = S.agents.map(a => ({ id: a.id + '-1', agent: a.id, title: `${a.id} idea`, what: 'something' })); this.save();
    await pause(); if (this.stopped) return;
    S.phase = 'vote'; S.ranking = S.ideas.map((i, k) => ({ id: i.id, mean: 8 - k })); S.winners = [S.ideas[0].id]; this.save();
    await pause(); if (this.stopped) return;
    if (S.decide === 'me') {
      S.phase = 'choose'; this.save();
      await new Promise(r => { this.chosen = r; });
      this.chosen = null;
      S.winners = S.human.pick.ids;
    }
    S.phase = 'build'; this.save();
    await pause(); if (this.stopped) return;
    S.phase = 'done'; S.finished = new Date().toISOString(); this.save();
  }
  stop() { this.stopped = true; clearTimeout(this.timer); this.S.phase = 'stopped'; this.save(); }
}

module.exports = { loadAgents, setHuman, Run };
