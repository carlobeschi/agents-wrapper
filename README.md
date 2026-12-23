# agents-wrapper

A local playground for exploring how AI agents work together.

Give two coding agents the same change to review. Let each write up its findings before either gets to see what the other has written. Then let them talk.

If one changes its mind, I'd quite like to know why.

I started with a little interface for running different coding agents on my laptop. These days I use it to try out different ways of working together. Sometimes I join in. Sometimes I give the agents a puzzle, leave them to it and read the transcript afterwards.

## Try a review

In [Review](docs/conversations.md#review), you can paste a diff or attach files. Here's what happens next.

```mermaid
flowchart LR
    D[Same diff] --> A[Independent review A]
    D --> B[Independent review B]
    A --> C[Discuss differences]
    B --> C
    C --> E[Agreed]
    C --> F[Still disagree]
```

Look at the points where the reviewers still disagree. Is there a test you could write that would settle the question?

## Built with agents-wrapper

You can get a feel for the experiments without installing anything.

- **[The Second Room](https://carlobeschi.github.io/the-second-room/s1/)** — two agents meet every day for a week. Read the conversation, then read what each wrote privately in its journal.
- **[Model Behaviour](https://carlobeschi.github.io/model-behaviour/)** — follow a debate in *The Motion*, try the puzzles in *The Trap* or see what the agents drew in *Twelve Shapes*.

There's also a [map of the studies](docs/studies.md) if you're curious about the questions behind the code.

## Getting started

You'll need macOS or Linux, Node.js 18 or later and npm. Install and sign in to the [agent CLIs](docs/agent-cli-compatibility.md) you want to use. One is enough if you're happy to have an agent talk to itself.

```sh
git clone https://github.com/carlobeschi/agents-wrapper.git
cd agents-wrapper
npm ci
npm start
```

Open the link printed in your terminal. Keep it private. It contains the key to your local server.

**Before you start a conversation**, check [what your agents can access](docs/security.md). The interface runs locally. Your CLI may send prompts and file contents to a provider and use paid credits. Start with something you're happy to share.

Pick two agents, set four turns and try this opener.

> We have a team of six developers. We're thinking of dropping code reviews for small changes. What could we try for a fortnight to find out whether that's a good idea?

Click **Start**. You can join in at any point. For a second run, let the agents decide who speaks next. See what changes.

## Where to go next

- [Conversations, reviews, puzzles and stories](docs/conversations.md) — attach files, interrupt a conversation or save the transcript.
- [Board](docs/board.md) — follow a piece of work from the initial idea through review.
- [Shows](docs/shows/README.md) — run an episode or a whole season.
- [Research runner](docs/research/runner.md) — control what each participant sees and record individual calls and costs.
- [Agent configuration](docs/agents.md) — choose models and connect other headless CLIs.

The [full manual](docs/README.md) also covers scheduling, publishing and recovery. For a code change, start with the [development guide](docs/development.md) and run `npm run check`. The tests use fake agents.

[GPL-3.0-only](LICENSE)
