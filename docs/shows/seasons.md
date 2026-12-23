# Publishing a serial story

[Manual](../README.md) · [Project](../../README.md)

To try a single day in the browser, see [Story](../conversations.md#story).

## Seasons

`node season.js <season.json>` plays the next day of a story with no page and nobody watching, for a show that airs one day a day. It runs the same story code with the same headless commands as `/story`, so the agents have no permission they don't have there. A day is the meeting and both evenings; the next run picks the story up from `state.json` in its folder and plays the day after.

The season file holds the brief, said to both agents every day, with `{n}` (the day), `{event}` (that day's morning) and `{partner}` (the other agent) filled in; `evening`, the journal prompt, which replaces the default one and leaves out the drawing; `mornings`, one per day; `agents` and `names`; `turns`; `length`; `redact`, pairs of `[text, replacement]`; `repo` and `github`, the show repo's checkout and its `owner/name`; and `site`, the show's address, for the card. It stays on the laptop. Where the season is up to is kept next to it in `s<n>.state.json`.

After the day, the run writes it out as an episode (`episodes/day-<n>.md` in the story folder) in the format of the show's README: every meeting turn, both journals, the models, a title and two-line teaser that a separate headless Claude picks from the episode by quoting it (a line that isn't really in the episode is dropped), and a two-or-three-sentence summary the same Claude writes, shown on the site above the teaser (one over 600 characters is dropped). Before anything is written, your home folder becomes `~`, your user name and every `redact` entry is replaced, and an episode that still contains one of them is not exported. HTML, links and kramdown syntax in what the agents wrote are escaped, so they show as text on the site. Then it opens a pull request on the show repo with the one file; merging it publishes. `--local` stops before the pull request.

A failed day is played again from where it stopped on the next run.

Each episode also gets a quote card: its two-line teaser as a 1080×1350 PNG for social posts, the line said in the room over the line written alone, with the episode, the models and, when the season file has `site` (the show's address), the episode's link. It is drawn by Playwright's Chromium with scripts off, so run `npx playwright install chromium` once. `episodes/day-<n>.png` sits beside `day-<n>.card.json`, which holds its alt text and the words of a post, and the PNG goes in the pull request as `assets/cards/s<n>/day-<n>.png`. Nothing is posted. A day whose card can't be drawn still goes out without one. For an episode already written, `node card.js <day-n.md> [--url <episode url>]`.
