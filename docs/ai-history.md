# AI history: folded and deleted switches

The comments a plan switch or tuning weight carried in `src/ai/synergy.ts`, moved here when the switch was folded
or deleted (cleanup lane 1, 2026-12-03; tracker L-39 (c): history moves to docs, never deleted). Keyed by name;
the code is in git history. A folded or deleted name throws in `PLAN_OFF` (RULE-PLAN-SWITCHES).

## tuning.keep

Folded 2026-12-03 (tracker F185): keepBonus is the Runner's only; a Corp card's bonus is 0, as the Corp weight 0 made it. Was: `keep: { corp: 0, runner: 1 } as Record<SideCode, number>,`

Measured with new-vs-old batches on System Gateway + Elevation
(2026-10-25): the Corp's hand-keeping cost games and the Runner's won
them, so only the Runner's is on. (The move nudge's own-deck and
opponent-reading weights went with the nudge, R-C2 Part 3 F5.)
Synergy when choosing which cards to keep in hand, per side.

## plan.modelRez

Folded 2026-12-03 with the synergy flag (F185): decideRez prices every ice rez by the value model; the importance-scored ice branch and rezToll inside it are deleted. Was: `modelRez: true,`

Corp (structural review item 2, Jeff 2026-11-06): in a run, ice is rezzed by the value model (rezModel.ts): the
board change (rez cost on the credit slide, ice worth) plus what the run would take when the ice stops it, or the
toll when it doesn't. Replaces the importance table, rezToll and agendaMoney for ice (they still apply with it off).
