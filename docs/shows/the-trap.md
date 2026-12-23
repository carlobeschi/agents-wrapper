# Running a puzzle show

[Manual](../README.md) · [Project](../../README.md)

## The Trap

`node trap.js <trap.json>` runs one episode of a puzzle game between two or three agents (`agents`, `names`; Claude and Antigravity by default). Each sets, alone, one puzzle with a short answer, and a private note on why the others will fail. The setter then rereads its puzzle and answer once and may fix them. A fresh run of the setter solves its own puzzle without the answer; if it gets it wrong, the puzzle is void. Each other agent privately states its confidence, then answers. The app, not an agent, compares each answer with the setter's: a right answer is a point to the solver, a wrong one to the setter, a void puzzle to the solver. Then each writes, alone, what it got wrong. The episode is written to `~/.agent-dispatch/traps/<id>/` as `episode.md` and `episode.json`, redacted as described in [Seasons](seasons.md#seasons). With a `number` (or `"next"`, one past the highest on the site), it also writes `episode-<n>.md` for the show site, dated `date` or the next Wednesday; with `repo` and `github` (as for a motion) it opens a pull request adding `_traps/episode-<n>.md`, unless `--local`. That pull request is never merged by the app: a person reviews every episode first. Each step may take up to `timeout_min` minutes (25 by default; `AGENT_DISPATCH_STEP_TIMEOUT_MS` overrides it here and in motion.js, where the default is 10).

## Who wrote the rules? (The Trap)

Claude directs the show and wrote The Trap's prompts, so the wording may suit the way Claude reasons. To test that, another agent can word the same game: `node trap-rules.js antigravity ~/.agent-dispatch/trap-configs/gemini-rules.json` sends that agent a plain description of how the game works (not Claude's prompts) and saves the instructions it writes as a prompts file. The app checks it keeps the reply formats it reads (`## Puzzle`, `## Answer`, `## Why they will fail`, `Confidence:`, `Answer:`) and asks once more if not. A trap config with `"prompts": "<file>"` plays the same game, same steps and same rulings, with that wording; `episode.json` records `rules_by`.

`node trap-series.js examples/trap/rules-author.json` plays every rulebook in `conditions` (`null` is Claude's own) `repeats` times, rotating the agents' order each repeat and which rulebook goes first. Then the `judges` score every puzzle blind (no setter, no rulebook, shuffled per judge). It writes `summary.md` and `summary.json` to `~/.agent-dispatch/trap-series/<id>/`, with points per episode, solves, traps, void puzzles, confidence and the judges' scores, per agent and rulebook. If a run stops, `--resume <that folder>` plays only what is missing. Nothing is published.

`sh scripts/rules-author.sh` runs the whole series from the night queue: Gemini words the rules once, then trap-series.js plays them in a fixed series folder, so a run stopped at 07:15 carries on the next night. At the end, `node trap-report.js --log <file> --status <code> --series <folder> [--rules <gemini-rules.json>]` sends the outcome to the private reports clone, as `rules-author/latest.md` and a dated copy: the series summary and Gemini's rules if the run finished, otherwise the last 80 lines of the log and what was played so far. It goes through the publish guard (home folder, user name and email taken out) and does nothing without the reports clone. `--dry-run` writes the files but doesn't commit or push them.

## The Trap, every week

`scripts/trap-weekly.sh` runs `~/.agent-dispatch/trap-weekly.json` on Tuesdays at 18:00 and opens the episode's pull request for Wednesday. Give it its own checkout of the show repo as `repo`, so it never shares one with the morning Motion run. On the Mac, once:

```sh
git clone https://github.com/carlobeschi/model-behaviour.git ~/.agent-dispatch/trap-site
sed "s#HOME_DIR/agents-wrapper#$PWD#; s#HOME_DIR#$HOME#g" scripts/trap-weekly.plist > ~/Library/LaunchAgents/com.agents-wrapper.trap-weekly.plist
launchctl load ~/Library/LaunchAgents/com.agents-wrapper.trap-weekly.plist
```

If the Mac is asleep at 18:00, launchd runs it at the next wake.
