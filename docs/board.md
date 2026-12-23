# Following work in the browser

[Manual](README.md) · [Project](../README.md)

## Board

A local page that shows what the agents are working on, from the first idea to the finished piece, and how they are working on it. The work does not have to be code: a chapter, a video, a show or a published page fits the same way.

```
node board.js           # then open http://localhost:8799
```

Each activity is a card. The columns are the path from idea to finished work: Idea, Exploring, Choosing, Brief, Making, Review, Done. A card shows the kind of work, the agents on it as coloured marks (Claude terracotta, Gemini cobalt, Codex slate), one line on what is happening now, its links and its history. The way they work is drawn on the card: alone, in a pair, handing over (one passes it to the next, in the order of `agents`), fanned out (several on the same task, apart), reviewing each other, or with you. Anything that waits for you goes in a strip at the top as well; click it to find the card. A stopped card is greyed out. The page checks for changes every few seconds and slides a card to its new column when it moves. It is in English and Italian (IT/EN at the top), and keeps still for anyone whose system asks for less motion.

Cards are written with the same script, by whoever does the work (an agent session, a script, you):

```
node board.js set chapter-2 title="Beat the Bot, chapter 2" kind=book stage=make mode=handoff agents=gemini,claude now="Gemini checks the facts, then Claude rewrites" link="Doc|https://…"
node board.js set chapter-2 wait="pick one of two endings"     # shows under "waiting for you"; wait= clears it
node board.js note chapter-2 "outline approved"
node board.js list
node board.js remove chapter-2
```

`stage` is one of `idea explore choose brief make review done`; `mode` one of `solo pair handoff fanout review with-you`; `stopped=yes|no`. Every `set` adds a line to the card's history saying what changed (stage, mode, agents), so the history shows who passed the work to whom. Each card is a file, `~/.agent-dispatch/board/<id>.json`.

Brainstorm runs from the brainstorm app (`~/.agent-brainstorm/runs/*/state.json`, or `BRAINSTORM_OUT`) appear on their own: research and ideas are fanned out under Exploring, the vote is a review under Choosing, your pick waits for you, the builds are fanned out under Making, and a finished run sits in Review for you to look at.

**New task** (top right) starts work from the board. Write the task in your own words, then choose how to work on it.

**Suggest how to work on it** asks one agent (Claude Code, or `AGENT_BOARD_ADVISOR`) which way fits the task: alone, apart then vote, do then check, a conversation, or with you first. It does not do the task. It answers with the way, the agents and one sentence on why, drawn as the card would draw it; **Use this** fills in the choice below, which you can still change. The agent is guided by a short page of what we saw in our own runs and what published work says, at the strength it has (`GUIDE` in `board-flows.js`): it is advice, not a measurement. If no agent can answer, a plain rule of thumb stands in and says so.

The ways the board can start:

- **Idea**: a card in the Idea column, nothing runs.
- **Alone**: one agent does the task (1 call).
- **Do, then check**: one agent does the work, a second checks it against the request (told to check for itself, not to take the author's word), and if it finds problems the first fixes them and the second checks again, up to 3 checks (2 to 6 calls). The task is finished only when a check finds no problems; after 3 checks that still find some, it waits for you whatever the review option says. The checker must be a different agent from the one doing the work: the board refuses the same agent in both places. The agents use their `headless` command from `agents.json` as it is, so they answer in text and change no files. Prompts and answers are kept in `~/.agent-dispatch/flows/<id>/`.

Alone and do-then-check take an optional **How we know it is done**: acceptance criteria, one per line (up to 10). The agent doing the work sees them with the task; the checker answers each one, met or not met, with the evidence, and a check passes only when every criterion is met. The card's panel shows each criterion with ✓ or ✗ from the last check.

If the board stops while a task is running (closed, crashed, the laptop restarted), the task can't go on. When the board starts again it marks the task interrupted, stops the agent it had started if that is still running (it keeps the agent's process id in the task's `flow.json` and checks it is still the same command), and shows tasks from the last 7 days again, so one waiting for your review can still be approved or sent back.
- **Conversation**: two agents talk, exactly as on the home page of `npm start` (same agents, commands and folders: `~/.agent-dispatch/talks/<id>/`). Pick who speaks first, write the opener and the number of turns.
- **Brainstorm**: a run of the brainstorm app ([agent-brainstorm](https://github.com/carlobeschi/agent-brainstorm)), with its own agents and commands. Write the problem, pick the agents, how many ideas each brings, how many get built and the minutes per build. From the board a brainstorm has no research step and the agents get an empty folder; for those options, use the brainstorm app itself. The board looks for the app next to this folder, in `~/agent-brainstorm`, and up to two levels down in `~/claude-projects` (a folder with `app/engine.js` whose name or `package.json` says brainstorm). If it finds more than one copy it takes the one changed most recently and lists the others at start. Start it once with `AGENT_BRAINSTORM_DIR=<folder> node board.js` to point it elsewhere: it remembers the folder in `~/.agent-dispatch/board-settings.json`. The line printed at start says which app it found.

Each way can stop for you, and these are on by default: a brainstorm can ask you questions (before it starts, and at any step) and waits for you to choose which ideas get built; in a conversation an agent can hand the turn to you (the "agents choose who speaks next" option of the home page); a task alone or do-then-check can wait for your review at the end. A card that waits for you says so, and goes in the strip at the top. Click it: the panel shows what is wanted (the question, the ideas with the agents' average score, the work to review) and you answer there: answer or let them decide, pick the ideas, write to the agents, approve, or send it back with notes (the agent that did the work changes it, and it comes back to you). You can also write into a running conversation at any time. Questions and answers are kept with the run. Work started outside the board shows that it waits for you, but is answered where it runs.

Before you start, the window says how many agent calls the task will make. They run on whatever each agent's command uses (a subscription or a key). The card appears straight away and moves through the columns as the work goes on. Click a card to see what the agents have written so far (the turns of a conversation, the ideas of a brainstorm with ✓ on the ones carried forward, the work, check and fix of a task), and to **Stop** work started from this board. Conversations started here are listed while the board runs, as on the home page; their transcripts stay in their folders.

The server listens on 127.0.0.1 only and checks the Host header; the page runs only its own script. Starting or stopping work needs the page's own Origin and a token the server writes into the page at each start, so another site, even one open in the same browser, cannot start anything. Links on cards must be http or https. `AGENT_BOARD_PORT` changes the port (the brainstorm app uses 8795 by default), `AGENT_BOARD_DIR` the folder of the cards.
