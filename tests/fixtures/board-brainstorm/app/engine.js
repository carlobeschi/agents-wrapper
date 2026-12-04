// A stand-in for the agent-brainstorm app's engine, for tests/board.spec.js: the same
// loadAgents() and Run (constructor, S, run(), stop()) the board uses, with no agent at all.
// It walks through the phases, writing state.json the way the real engine does.
const fs = require('fs');
const path = require('path');

const loadAgents = () => [
  { id: 'claude', label: 'Claude', available: true },
  { id: 'codex', label: 'Codex', available: true },
  { id: 'gemini', label: 'Gemini', available: true },
  { id: 'mistral', label: 'Mistral', available: false },
];

class Run {
  constructor(o) {
    const id = '2026-12-04-test-' + Math.random().toString(36).slice(2, 6);
    this.dir = path.join(o.out, id);
    this.o = o;
    this.S = { id, problem: o.problem, phase: 'setup', agents: o.agents.map(a => ({ id: a.id })), questions: [], ideas: null, winners: null,
      decide: o.decide, ask: o.ask, ideas_per_agent: o.ideas_per_agent, top: o.top, started: new Date().toISOString(), finished: null };
    fs.mkdirSync(this.dir, { recursive: true });
    this.save();
  }
  save() { fs.writeFileSync(path.join(this.dir, 'state.json'), JSON.stringify(this.S)); }
  run() {
    const steps = ['ideas', 'vote', 'build', 'done'];
    let k = 0;
    this.timer = setInterval(() => {
      const phase = steps[k++];
      this.S.phase = phase;
      if (phase === 'ideas') this.S.ideas = this.S.agents.map(a => ({ id: a.id + '-1', agent: a.id, title: `${a.id} idea`, what: 'something' }));
      if (phase === 'build') this.S.winners = [this.S.agents[0].id + '-1'];
      if (phase === 'done') { this.S.finished = new Date().toISOString(); clearInterval(this.timer); }
      this.save();
    }, Number(process.env.FAKE_PHASE_MS) || 700);
  }
  stop() { clearInterval(this.timer); this.S.phase = 'stopped'; this.save(); }
}

module.exports = { loadAgents, Run };
