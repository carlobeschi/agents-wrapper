# Configuring providers and commands

[Manual](README.md) · [Project](../README.md)

## Agents

An agent shows as "not found" until its CLI is on `PATH`. Each one signs in its own way (a session, or an API key named in its `env`); no keys are stored here.

Defaults are in `agents.json`. To change them, copy that file to `~/.agent-dispatch/agents.json`, which takes precedence:

```json
{
  "defaultCwd": "~/code",
  "terminal": ["open", "-a", "iTerm", "{script}"],
  "agents": [
    { "id": "claude", "label": "Claude Code",
      "model": "claude-opus-5-5",
      "interactive": ["claude", "--model", "{model}", "{prompt}"],
      "headless":    ["claude", "-p", "--tools", "Read,Glob,Grep", "--permission-mode", "dontAsk", "--strict-mcp-config", "--", "{prompt}"],
      "env":         ["ANTHROPIC_API_KEY"] },
    { "id": "claude-web", "label": "Claude (web)", "type": "url", "url": "https://claude.ai/new?q={prompt}" }
  ]
}
```

The headless commands that ship here are capped: Claude Code gets only its file-reading tools (`--tools Read,Glob,Grep`), no MCP servers, and refuses anything not pre-approved (`--permission-mode dontAsk`); Codex runs in its read-only sandbox; Antigravity runs in its terminal sandbox with per-session settings that deny file writes, commands, MCP and web access, and disallow non-workspace file access; Cursor starts in Ask mode, which is read-only. Antigravity's `--settings` override is not saved and its deny rules take precedence over user allow rules, so an allowlist in your normal CLI settings cannot widen these headless permissions. Headless agents also get a trimmed environment: `PATH`, `HOME`, locale and proxy settings, plus the variable names listed in the agent's `env` (an API key, if that is how you sign in). Other variables in the shell that ran `npm start` don't reach them.

See [Agent CLI compatibility](agent-cli-compatibility.md) for the tested command shapes, version evidence, prerequisites and known uncertainties. `npm run check:agent-clis` optionally checks installed CLI versions and help output only; it does not make model calls or require credentials.

Study and room configs also support `local:<model>` through the local Ollama API; this is separate from the coding CLIs in `agents.json`. The compatibility page distinguishes this adapter from the study-specific llama.cpp probe and lists what is still unverified.

**Models.** An agent's `model` is the exact model it runs, put in place of `{model}` in its commands. The shipped config pins Claude Code to `claude-opus-5-5` and Antigravity to `gemini-4-hydrogen-medium` (since 5 Dec 2026, when the CLI stopped offering `gemini-4-argon-medium`), so they do not follow changing CLI defaults. Check Antigravity names with `agy models`: a bare `gemini-4-argon` resolves to the medium tier, so the record would not say which ran. Cursor is intentionally not pinned and uses the installed Cursor CLI's selected default model. A command that uses `{model}` without a `model` is refused. The model shows next to each agent's name on the page, at the top of `transcript.md` and `story.md` (`Models: …`), and in `meta.json`; it records what was asked for, since not every CLI reports what it ran.

**Prompts on stdin.** An agent with `"stdin": true` gets the prompt on stdin, and its headless command has no `{prompt}`. The shipped Codex entry uses it (`codex exec … -`): on macOS, Codex is killed without a word when a prompt of more than about 900 bytes is passed as an argument.

**Antigravity with an API key.** Gemini 4 Argon is a paid-tier model. To run Antigravity on a paid Gemini API key instead of your Google sign-in, set `{ "modelProvider": "gemini" }` in `~/.gemini/antigravity-cli/settings.json` and export `GEMINI_API_KEY` in the shell that runs `npm start`; the shipped config passes that one variable through. If you keep your own `~/.agent-dispatch/agents.json`, add the `model` and `--model {model}` there too.

`{prompt}` is replaced in argv, or URL-encoded into a web agent's `url`. A web agent whose `url` has no `{prompt}` gets the prompt copied to the clipboard instead. Nothing goes through a shell. `terminal` defaults to Terminal.app on macOS and `x-terminal-emulator`/`gnome-terminal`/`konsole`/`xterm` on Linux. The config is read on every request, so edits apply on page reload.
