# Working on the code

[Manual](README.md) · [Project](../README.md)

## Shared code

Two modules have no command of their own. `agent-process.js` is the timeout, output and exit wiring for one agent run, shared by talk.js, story.js and motion.js, and kills the whole process tree when a run times out. `frontmatter.js` writes an episode for a Jekyll show site: the YAML front matter, and the agents' text escaped so that kramdown renders it as text (no tags, links, images or attribute lists); with `{ math: true }` the maths between `$...$` and similar is left for KaTeX. The shows that write episodes use it.

## Tests

```
npm ci
npm run check
```

`npm run check` runs the linter (`npm run lint`), the type check on files marked `// @ts-check` (`npm run typecheck`) and the tests (`npm test`), as CI does. Node 22 (`.nvmrc`).

CI also runs gitleaks on every pull request and push to main (`.github/workflows/secrets.yml`), and Dependabot proposes npm and Actions updates (`.github/dependabot.yml`). Notes for coding agents are in [CLAUDE.md](../CLAUDE.md).

The tests run the real server against fake agents (shell one-liners that write back the prompt they got), so they check that the prompt arrives byte-for-byte, not what any real agent does.

No test can call a real model: before the tests, `tests/no-real-models.js` puts stubs for `claude`, `codex`, `gemini`, `agy`, `cursor-agent` and `ollama` first on the PATH (each fails with exit 97) and takes every `*_API_KEY` out of the environment. `tests/repo.spec.js` checks some rules from CLAUDE.md: no email address or `/Users/...` path in a committed file, `max_minutes` and `claude_calls` on every night job (the jobs from before the check are listed in it), every script that pushes or merges goes through `publish.js`, and no file listed in `TS_CHECKED` loses its `// @ts-check` line.
