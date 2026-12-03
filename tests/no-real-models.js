// @ts-check
// Runs once before the tests (globalSetup in playwright.config.js). A test
// must never call a real model, so the agent CLIs are shadowed by stubs that
// fail loudly, and API keys are taken out of the environment. A test that
// reaches a real agent, even through config.js and the shipped agents.json,
// then fails instead of spending money on a laptop where the CLIs are signed in.
const fs = require('fs');
const os = require('os');
const path = require('path');

const CLIS = ['claude', 'codex', 'gemini', 'agy', 'cursor-agent', 'ollama'];

module.exports = () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'no-real-models-'));
  for (const name of CLIS) {
    const stub = path.join(bin, name);
    fs.writeFileSync(stub, `#!/bin/sh\necho "A test ran the real ${name}. Tests use fake agents (CLAUDE.md)." >&2\nexit 97\n`);
    fs.chmodSync(stub, 0o755);
  }
  process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
  for (const key of Object.keys(process.env)) {
    if (/_API_KEY$/.test(key)) delete process.env[key];
  }
};
