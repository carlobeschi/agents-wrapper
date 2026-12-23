# Shows and publishing

[Manual](../README.md) · [Project](../../README.md)

Start with the format you want to run. Paths in commands are relative to the repository root. Review the [publication safeguards](../security.md) before enabling publishing.

- [Seasons](seasons.md) — continue a story one day at a time, with private journals.
- [The Motion](the-motion.md) — stage a debate, screen a motion or schedule an episode.
- [The Trap](the-trap.md) — set puzzles, compare rule authors and run the weekly show.
- [Other formats](other-formats.md) — Halloween, Twelve Shapes, improv, chess and The Relay.
- [Operations](../operations.md#undoing-a-change) — recover a publication or undo a change.

### Ko-fi cards

`node kofi-card.js <episode.md> [--site <studio url>]` makes a wide card and a short post for one episode of The Motion, The Trap or Twelve Shapes. The card is 1200×630, because Ko-fi's feed crops tall images, and is drawn like the quote cards (`card.js`, Chromium). The show comes from the episode's folder in the site repo (`_episodes`, `_traps`, `_shapes`). It writes `<episode>.kofi.png` and `<episode>.kofi.txt` beside the episode: the post's text, with the card's alt text on the last line. Nothing is posted.
