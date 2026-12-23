# Running agents safely

[Manual](README.md) · [Project](../README.md)

## Security

Two questions: who can start an agent, and what an agent can do once started.

**What goes on GitHub.** Every show publishes through `publish.js`, for the episode pull request and the Motion's `queue` branch. Commits are made as `Carlo <carlobeschi@users.noreply.github.com>`, whatever the laptop's git identity. The home folder becomes `~` in the title, body and commit message, and the user name, the laptop's git email, a full-name git `user.name`, the macOS full name and the show's `redact` list are scrubbed from them. If a file being published still holds one of these, nothing is pushed. The private terms are read on the laptop and never written to the repo.

**Who can start one.** Only you, from your browser.

- Binds to 127.0.0.1, so it is not reachable from the network.
- Rejects any `Host` other than `localhost`/`127.0.0.1` on its port (DNS rebinding), and any request whose `Origin` is another site.
- Every `/api` call needs the key from `~/.agent-dispatch/key`, which only you can read. The pages don't contain it: the browser gets it once from the link `npm start` prints, in the `#` part, which is never sent to a server. So another site, another user of the machine, or a program in a container that can reach the port can load the pages but can't start an agent or read a conversation.
- Pages cannot be loaded in a frame, run only their own script (a CSP with a per-response nonce), and load nothing from anywhere but this server.
- The config is refused if another user of the machine could change it.
- `~/.agent-dispatch` is made readable only by you: it holds every prompt, log and transcript.
- Dispatch refuses a prompt that starts with `-`, which a CLI would read as an option.

**What an agent can do.** Anything you write, attach or paste, and everything the other agent says, ends up in a prompt. Treat an opener or file from someone else like code from someone else: it can tell the agents what to do. The bounds:

- Conversations and stories run headless with the flags in `agents.json` (see Agents): Claude Code can only read files, Codex is in its read-only sandbox, Antigravity denies writes, commands, MCP and web access in session settings while allowing only workspace file access, and Cursor uses its read-only Ask mode. Antigravity's deny rules override its CLI allow rules; Cursor's Ask mode avoids its default print-mode workspace writes. These are CLI-enforced boundaries, not OS-level isolation for the agent process; Antigravity's sandbox is for terminal commands.
- Each conversation runs in an empty folder. Claude Code can't read outside it; Codex's read-only sandbox can read any file on the machine, though it can't write or reach the network.
- Headless agents get a trimmed environment (see Agents), so keys and tokens in your shell aren't there to be printed.
- Every message heading in a prompt carries a random tag that is removed from whatever an agent writes, so one agent can't write a message that passes for yours. That makes it harder, not impossible, to talk an agent into something; the flags above are what limit the damage.
- Everything in a conversation goes to both agents' providers, including what one agent quotes from a file.
- Attachments are copied, not linked, into a `files/` folder the server creates in the conversation's folder (in a story, the meeting folder; never a home folder, which the agent can change). The server picks the name (no path, no leading dot), never overwrites, refuses to write if `files/` is not a plain folder, and allows only text, code, PDF and image types, 5 MB a file and 20 MB a conversation. Agents get no new permissions to read them.
- Replies are shown as text: Markdown is formatted, HTML never runs, links and images are not loaded. In the saved `.md` files, image syntax and HTML tags in what was said are escaped, so a Markdown viewer doesn't load or render them either.
- A reply is cut at 32 KB.
- Dispatch and terminal mode are different: the agent runs in the folder you pick, interactive or headless, with your own CLI settings.

Env: `AGENT_DISPATCH_PORT` (8787), `AGENT_DISPATCH_HOME` (`~/.agent-dispatch`), `AGENT_DISPATCH_CONFIG`.
