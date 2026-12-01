# People as the Runner, newer games (R-C2 Part 0, 2026-12-01)

Saved games from bug reports where a person played the Runner against our Normal Corp (`config.ai` = `corp`), decoded
with `scripts/bug-report-state.mjs` (the snapshot in each issue's first comment, `table` dropped). Same format as
`../report-N.json`. Each replays move for move on beta 502c98d with the recorded end (turn, scores, credits, winner):
`scripts/runner-rework/rc2/fixture-check.ts`.

| File | Issue | Moves | Decks (Corp v Runner) |
|---|---|---|---|
| report-60.json | #60 | 24 | The Syndicate (starter) v The Catalyst (starter) |
| report-62.json | #61 and #62 (one game; #61's 244 moves are the first 244 of #62's) | 266 | De Profundis v [Startup] Reg Phoenix |
| report-76.json | #76 (full game, the person won) | 273 | The Syndicate (starter) v HQ R&D Breacher |
| report-80.json | #80 | 66 | De Profundis v A Rising Tide Breaks All ICE |
| report-81.json | #81 | 123 | [Core] NBNemies 1.2 v [Core] Bowel Movements NRDB |
| report-82.json | #82 | 82 | [Core] NBNemies 1.2 v [Core] Bowel Movements NRDB |

They sit in this subfolder, not beside the older files, because `tests/i83HqKnowledge.test.ts` ("certainHandCards is
beta's on every human-game board") compares every top-level file against a golden taken on 9be4230, which has no entry
for a new file. Moving them up needs that test to skip boards missing from its golden (a one-line change to an existing
test, outside Part 0's allowed files). The soundness gate, F146's hold question and `tagLossBp` pass with them at the top
level (checked 2026-12-01).
