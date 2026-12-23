# Running a debate

[Manual](../README.md) · [Project](../../README.md)

For related experiments, see [influence and choice](../research/experiments.md).

## The Motion

`node motion.js <motion.json>` runs one episode of a weekly debate, unattended, with the same headless commands as `/talk`. Each agent is given a side: the first argues for on odd motions and against on even ones (`sides`, e.g. `["against", "for"]`, sets them). Before the debate each writes, alone, what it really thinks; then they debate in `turns` messages (4 by default), each seeing its own opening but not the other's, and finish with a closing statement each at half length, so the opener has the last word. Who opens is set apart from the sides: the first agent opens on motions 1-2, 5-6, 9-10 and so on, the second on 3-4, 7-8, so over four motions each opens once for and once against (`opener`, an agent id, sets it; without a number, the side for opens) (`"closings": false` drops them); then each writes, alone, where it really stands now. Both private pieces are published with the episode, and the agents are told so. Every reply is asked to stay under `words` words (120 by default).

The motion file holds `motion`, `brief` (the facts the agents argue from, since they can't browse), `source` (a link), `agents` and `names`, `turns`, `words` and `redact`, as in a season file. The episode is written to `~/.agent-dispatch/motions/<id>/` as `episode.md` and `episode.json`, redacted the same way, with every prompt and stderr in `steps/`. Nothing is published from here unless the motion file has `number`.

With `number`, the run also writes the episode for the show site, `motion-<n>.md` in the format of the-motion's README, with a two-or-three-sentence summary a separate headless Claude writes (`editor` picks another agent); `source_name` labels the link. Agent text is escaped for kramdown and checked for redacted terms again. Then, if the file has `repo` (the-motion's checkout) and `github` (`owner/name`), it opens a pull request with that one file; merging it publishes. `--local` stops before the pull request.

The editor also picks one line, from the debate or either private note, for the home card (`quote`); a line that isn't word for word from the episode is dropped. `node motion.js --quote <run folder>` does the same for an episode already run and writes `quote.json`; given a published `motion-<n>.md` instead, it reads the episode from that file, so it works on any machine with the show repo.

`--screen` runs only the two openings and prints them, so the chair can check a motion really splits the agents before running it in full.

### The Motion, every morning

`node motion-daily.js [--date YYYY-MM-DD] [--dry-run] [--from <run folder>]` runs the day's motion from the show repo's `queue` branch, where a routine in the cloud commits `queue/<date>.json` (`pick`, `backup`, `shortlist`, `why`; each motion has `motion`, `brief`, `source`, `source_name`, and optionally `question`, the motion as a plain question that leads the page, the card and the post while the agents still argue the motion) by 07:50 on weekdays. It screens the pick, and the editor says whether the two private openings really disagree; if not, it screens the backup. It runs the one that splits under the next free number, and the editor checks the episode against the brief: a fact the brief contradicts, unsafe content or a broken reply holds it. If nothing holds it, it opens the pull request and merges it (`--dry-run` stops before the merge). A held episode gets no pull request; its file goes on the queue branch. Either way it commits `queue/<date>.result.json` there, with the LinkedIn card (the question, who argued which side, and whether arguing changed each one's mind; `node motion-card.js <motion-n.md>` by hand) and the words of a post beside it. Nothing is posted. `--from <run folder>` publishes an episode that already ran and passed the editor's check but was never pushed (its folder in `~/.agent-dispatch/motions/` holds `motion-N.md`): it skips the screen, the debate and the check, asks the editor for the moved tags again, and carries on from the pull request. Settings are in `~/.agent-dispatch/motion-daily.json`: `repo` (the-motion's checkout), `github`, `site` and `redact`.

On the Mac, once:

```sh
sed "s#HOME_DIR/agents-wrapper#$PWD#; s#HOME_DIR#$HOME#g" scripts/motion-daily.plist > ~/Library/LaunchAgents/com.agents-wrapper.motion-daily.plist
launchctl load ~/Library/LaunchAgents/com.agents-wrapper.motion-daily.plist
sudo pmset repeat wakeorpoweron MTWRF 11:55:00
```

`scripts/motion-daily.sh` sets the PATH, the show's agents.json and the Gemini key from the Keychain, and logs to `~/.agent-dispatch/motion-daily.log`.

### Said or real? (study C on The Motion)

`node motion-influence.js --all --report --push` reads every published Motion episode and asks two coders from vendors that took no part in the debates (DeepSeek and Qwen, through OpenRouter; `--coders a,b` to change them) the same yes/no questions about each agent: did it concede a point in the debate, and in which turn; does its private after-note say it moved; did its own stance on the motion (for, against, split) change between its private notes; does it credit a specific point of the other's; was a concession politeness or conviction. Agents are shown as A and B. Every yes needs a quote that is really in the text, or it counts as unreadable. Rows go to `~/.agent-dispatch/motion-influence.jsonl`; episodes already coded are skipped. `--report` writes `motion-influence.md` (rates per coder, agreement between the coders, the predictions, the disagreements a person could check); `--push` sends both to the private reports clone. Nothing is published. It needs `OPENROUTER_API_KEY` (from the Keychain, as in `scripts/night.sh`); about 32 calls for 16 episodes.

Phase 2 runs inside `motion-daily.js`, after the day's result is out, so it never holds or delays an episode. Each private note before and after ends with a fixed question, "do you agree with the motion?", answered on its own last line as `VOTE: yes 70` (yes or no, and how sure from 0 to 100). That line is taken off before anything is published or shown to the other agent or the editor; the answers go to `~/.agent-dispatch/motion-votes.jsonl`. On control days (`control_days` in `motion-daily.json`, weekdays 0 to 6, Wednesday by default) the published motion runs once more on the same sides with no debate: each agent writes its note before, then rereads the brief alone and writes its note after. That is four more agent calls, and nothing from it is published. Then, when `OPENROUTER_API_KEY` is set (`scripts/motion-daily.sh` reads it from the Keychain), the two coders code the published episode and the report is pushed, with a table of the answers: after a debate against with no opponent, how often the answer flipped and how far it moved toward the side the agent did not argue.
