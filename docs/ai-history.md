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

## plan.rezMoney

Deleted 2026-12-03 (cleanup lane 1): no code read it as a switch; the rez money owner (corp/rezMoney.ts) is the only path. Was: `rezMoney: true,`

Corp (round 3): keep credits to rez ice on two key servers (R&D, an agenda remote, HQ holding agendas).
Phase 2 pruning (2026-11-08): no pinned test, but kept ON: measured -10.1 ± 2.3 as a set of six off for the Corp (run 42531131425 vs base 42525924644)

## plan.rigEffects

Deleted 2026-12-03 (cleanup lane 1): off in all play and never shipped on; cardValues.ts prices a Runner card's effect only while effectValues is on. Was: `rigEffects: false,`

Experiment (Gemini audit 2.1c, 2026-11-01): sideOff.corp's effectValues also stops the Corp valuing the Runner's
rig by what each card does. On, only the Corp's own cards lose their effect values. Off until a batch says so.

## plan.rezBudget

Folded 2026-12-03 (cleanup lane 1): iceValues.ts iceWorthOf always reads the one pool's share (rezBudget); the rez-now share against the Corp's credits is deleted. Was: `rezBudget: true,`

Both sides' pricing (structural review items 1-2, 2026-11-06): unrezzed ice counts as rezzable from one pool of
the Corp's credits, not each against the same credits (iceValues rezBudget). A measuring switch, not a knob.

## plan.clickByPlay

Folded 2026-12-03 (cleanup lane 1) to its play setting: the Runner prices its own clicks by the plays in hand (handValues.ts clickPrice, viewer === 'runner'); the Corp uses the flat click. Was: `clickByPlay: { corp: false, runner: true } as Record<SideCode, boolean>,`

Per deciding side (Jeff, 2026-10-28): its own clicks priced by the best plays in hand, at least a credit (handValues.ts clickWorth).
Batches (2,210 games each): Corp side 29.7% -> 21.6% (the Corp clicks for cards over credits and runs dry), Runner side 29.7% -> 29.7%.
Corp off, kept for re-testing; Runner on (neutral, Jeff's design).

## plan.pointClock

Folded 2026-12-03 (cleanup lane 1): valueModel.ts pointValue always sums POINT_STEPS; the flat RATES.point per point is deleted. Was: `pointClock: true,`

Both sides: agenda points are worth more the closer they take a side to 7.
Phase 2 pruning (2026-11-08): no pinned test, but kept ON: measured -10.1 ± 2.3 as a set of six off for the Corp (run 42531131425 vs base 42525924644)

## plan.measuredTurnsLeft

Folded 2026-12-03 (cleanup lane 1): cardProfiles.ts turnsLeft always reads MEASURED_TURNS_LEFT; the old guess (8 less the higher score, at least 2) is deleted. Was: `measuredTurnsLeft: true,`

Jeff, 2026-11-05: turns left from the self-play measure by the higher score, not 8 less it (cardProfiles.ts turnsLeft).

## plan.rdTurnsLeft

Deleted 2026-12-03 (cleanup lane 1): off in all play; the R&D cap on turnsLeft and CORP_DRAWS_PER_TURN (1.3 draws a turn: rules 4.2.7b, 5.6.1e; deck-outs batch 42154583702) are deleted. Was: `rdTurnsLeft: false,`

2026-11-07 (thread "Find why self-play games end decked"): turns left are no more than R&D lasts at 1.3 draws a turn (cardProfiles.ts turnsLeft).
Off: paired 2,210 games Corp +0.0 ± 0.4, decked 186 vs 173, stuck in HQ +0.7 ± 0.3 (turnsLeft only discounts payouts and
agenda gain, so a shorter clock lowers scoring's worth instead of raising its urgency). Kept, the honest clock, for when
urgency is priced by the Runner's points rather than by a discount.

## plan.oneRezMoney

Folded 2026-12-03 (cleanup lane 1): valueModel.ts boardNeed prices a known unrezzed ice at its rez cost now (rezCostOf); the printed cost is deleted. Was: `oneRezMoney: true,`

Tuning pass 1, part A (parked code audit items 7-9 and the decking/ice-grip experiments, rebased onto beta 5a17a31).
oneRezMoney: Corp rez money counted once in plays scored by the board (corpAI playScore: only the agenda-money rule
there, the reserve gap and money target left to plays scored without the board; valueModel boardNeed by rezCostOf).
Phase 2 pruning (2026-11-08): no pinned test, but kept ON: measured -10.1 ± 2.3 as a set of six off for the Corp (run 42531131425 vs base 42525924644)

## plan.iceGripCap

Folded 2026-12-03 (cleanup lane 1): iceValues.ts iceWorthOf always caps the grip at the hand size. Was: `iceGripCap: true,`

Jeff, 2026-11-06 (his Teia game, ai-ice-grip): ice on the board is priced against a grip no bigger than the hand size, not the cards the Runner holds only until its turn ends (iceValues iceWorthOf).

## plan.handByCard

Deleted 2026-12-03 (cleanup lane 1): off for both sides in play; a planner leaf still prices its side's hand card by card (pricing.ts leafHandByCard, plan.plannerHand). Was: `handByCard: { corp: false, runner: false } as Record<SideCode, boolean>,`

Per deciding side (Jeff, 2026-10-28): its own hand valued card by card, by what each will do once played (handValues.ts).
Batches: each side loses with it (Corp side 32.2% -> 28.0%, Runner side 32.2% -> 35.9% Corp) and the Runner draws at a
full hand on 55% of turns. Off on both sides, kept for re-testing.

## tuning.bluff

Deleted 2026-12-03 (cleanup lane 1, B15): no reader in src/ai. Was: `bluff: true,`

Corp: sell traps as agendas, and the naked-agenda reverse bluff.

## tuning.purge

Deleted 2026-12-03 (cleanup lane 1, B15): no reader in src/ai. Was: `purge: true,`

Corp: purge sooner against a virus deck.

## tuning.reverseBluff

Deleted 2026-12-03 (cleanup lane 1, B15): no reader in src/ai. Was: `reverseBluff: true,`

Corp: the naked-agenda reverse bluff (Jeff, 2026-10-26): only after the Runner has seen a
trap and while the Corp still has unseen traps, at most once a game, and weighted low
unless it is early or the Runner is short of credits or cards.

## plan.oneAgendaGuess

Deleted 2026-12-03 (cleanup lane 1 group 2): off in all play. Its codeHealth reason: Runner-view consistency (runs.ts remoteAgendaOdds in corpBoardValue); -0.6 ± 0.7 alone (run 42403914400); carried broke +1.3 ± 1.0 alone and the set's +4.0 ± 2.0 (run 42463624862); +7% time; on when a human hole needs it. Removed with it: evaluate corpBoardValue's remoteAgendaOdds branch, remoteAgendaOdds' hiddenCardOdds branch, unseenSteal's `guess`. Was: `oneAgendaGuess: false,`

Code audit cleanup item 9: the Runner's board score and run choice guess a facedown card the same way (runs.ts remoteAgendaOdds, evaluate corpBoardValue).

## tuning.wary

Folded 2026-12-04 (cleanup lane 1 group 2, F159): every Runner prices traps deck-aware (runs.ts centralTraps' unseen share always on). The `wary` parameter and RunOptions.wary are gone, with the `wary = false` defaults of serverValue, serverValueWin, accessAnswer and extraAccessWorth, so no caller can stay not-wary. Was: `wary: true,`

Runner: trap caution from the traps the Corp has shown.
