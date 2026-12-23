# Using the local app

[Manual](README.md) · [Project](../README.md)

Install dependencies with `npm ci` from the repository root. See [agent setup](agents.md) and [security](security.md) before your first run.

```
npm start               # then open the link it prints
```

The link is `http://localhost:8787/#k=<key>`. The browser keeps the key, so after the first visit `http://localhost:8787` is enough. The key is in `~/.agent-dispatch/key`; delete that file and restart to change it.

Needs Node 18 or later, on macOS or Linux, and the agent CLIs you want to use, installed and signed in.

At startup the server reports whether its configuration is safe to read, its private data directory is writable, how much disk space is available, and which configured coding CLIs are on `PATH`. Missing CLIs and less than 100 MiB free are warnings; configuration or data-directory failures are errors. The same snapshot is available at the token-protected `GET /api/diagnostics` endpoint. It never includes configuration contents or environment values.

## Conversation

The home page puts two agents in conversation. Pick the two (the first one speaks first), write an opener that introduces them or sets a topic, set a number of turns, and Start. Each reply shows as it is written. Type a message to add it to the conversation; it reaches the next agent to speak. Stop ends the current reply; Continue adds more turns. **Attach files** (or 📎 next to the message box) adds up to 5 files to the opener or a message; they are copied into the conversation's `files/` folder and listed in the prompt by path, so the agents read them with their own file tools. Whether an agent can open a PDF or an image headless depends on the agent. Replies are shown as Markdown; Copy transcript puts the conversation on the clipboard.

**Agents choose who speaks next** (a box under the opener) drops strict turn-taking. Each agent ends its message with a line the app takes out: `Next: other` (the other agent replies; also what happens with no line), `Next: me` (it writes again straight away, at most 3 messages in a row), `Next: person` (the conversation waits until you send a message), or `Next: end` (it proposes to end; the conversation ends early only if the other agent also ends its next message with `Next: end`). The page marks each choice; the saved transcript notes it under the message. The turn count still caps the run. The idea comes from agent-to-agent pair programming, where agents message each other when they choose to instead of in a fixed order.

**Jam: they can cut each other off** turns the conversation into a live brainstorm. The listener is shown the speaker's last message numbered by sentence, as if hearing it live, and may open its reply with `Cut in after N`: the speaker's message then ends after sentence N (with a dash), the listener replies only to what was said up to there, and the speaker is told it was cut off. What went unsaid is kept, folded under the message on the page and in the transcript. It costs no extra calls, and works with any agent. It is a simulation of interruption: the listener has in fact read the whole message, and is asked to cut only where it would have reacted live. It combines with the option above.

Each turn is one headless run of the speaker's command, given the opener and the whole conversation so far, so any agent with a `headless` command can take part and nothing depends on a CLI remembering earlier turns. The prompt grows with every turn. An agent can talk to itself.

They run in a new empty folder per conversation, `~/.agent-dispatch/talks/<id>/`, with `transcript.md` and `meta.json`. Each turn's prompt and stderr are kept in `turns/`. Agents run unattended, so a tool that needs permission is refused; each prompt tells them to say so and carry on (the other agent may know what the link or file is). A turn that fails or returns nothing is run once more after 3 seconds, with the first line of the error added to the prompt and an instruction to reply in text only. That covers an agent stopped by a refused tool (Antigravity prints nothing and exits) and the odd one-off backend error (Antigravity: `NOT_FOUND (code 404)`). If the retry is refused a tool again, the turn is skipped: a note saying which tool was refused takes its place and the other agent carries on. Two skipped turns in a row stop the conversation. Agents get no extra permissions for any of this. Any other second failure, or a turn past 10 minutes, stops the conversation with the agent's error. Retry runs the failed turn again. The list on the page is in memory and empties when the server restarts. **Save and clear** copies every conversation that isn't running to `~/.agent-dispatch/conversations/<id>-<agents>.md` and empties the list; the `talks/<id>/` folders stay.

## Review

`/review` is a conversation set up for reviewing a change. Put what to review in the opener (paste a diff, or attach the files) and pick the two reviewers. Each writes a review on its own first: the second reviewer's prompt leaves out the first review. Then they argue the points where they differ, and the last message ends with two lists, **Agreed** and **Still disagree**. 6 turns by default, 3 at least.

## Puzzles

`/puzzle` is a game in rounds of three turns: the setter writes a puzzle with its answer under a `## Answer` line, the solver answers it, and the setter grades it, ending on `Verdict: solved` or `Verdict: not solved`. Roles swap every round; the header keeps count of puzzles solved. The opener is optional (a theme or rules). 6 rounds by default.

The app cuts the answer off the setter's reply and keeps it in memory. Until the round is graded it goes into the grader's prompt and nowhere else: not the solver's prompt, not `transcript.md`, not the page. A reply without the answer line is retried once with the reason. Save and clear writes every answer.

A review and a game run in `talks/<id>/table/`, not next to `transcript.md` and `turns/`, so an agent limited to its folder (Claude Code) can't read the first review or a graded prompt there. One that can read outside its folder could.

The four scenarios are tabs at the top of the sidebar. Each lists only its own.

## Story

`/story` runs the same two agents over several days. Each day they meet for a few turns, then each goes home: one private run in its own folder, ending with a journal entry for the day, any notes it wants to keep, and a drawing of the day. Notes go under a `## Notes to keep` heading in the reply, not in a file, so they need no write permission either: the app takes them out of the journal and shows them under it, folded. Each evening's notes replace the last; an evening without them keeps the old ones. The drawing is an SVG written into the reply, not a file, so it needs no write permission; it is saved to `drawings/` and shown on the page as an image, where it cannot run scripts or load anything. A drawing with a script, `foreignObject`, `iframe`, event handler, or a link or `url()` that points outside the drawing is not kept, since the saved file could run it if opened on its own; the journal still is. The next day each agent has its journal, not its drawings. The next day's meeting starts from there. Pick the two (the first opens day 1, the second day 2, and so on), the number of days (up to 7) and turns per meeting (8 by default), and Start. Each meeting turn is told its place ("message 3 of 8 today"), and the last one closes the day. Another day adds one once the story ends. A message you send reaches the next meeting turn.

Memory between days is each agent's own: at a meeting or at home it gets the opener, its own journal so far, its latest notes and that day's meeting, not earlier transcripts and never the other's journal. The prompt stays small however many days run. Its home folder is kept between evenings too, but with the headless flags in `agents.json` it can't write there, so notes are the way to keep things.

Each story is in `~/.agent-dispatch/stories/<id>/`: `story.md` (meetings, journals and links to the drawings), `drawings/`, `meeting/` where they meet, `homes/<agent>/` where each spends the evening, and `steps/` with every prompt and stderr. A refused tool or a failed step is handled as in a conversation: one retry with the reason; a tool refused again skips the meeting turn or the journal entry with a note; anything else stops the story. The homes are separate folders, not a sandbox: an agent with file tools can read the other's.
