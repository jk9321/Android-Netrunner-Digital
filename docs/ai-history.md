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

## bypass

Folded 2026-12-04 (cleanup lane 1 group 3): bypass is always priced; the walk's WalkBoard.bypass flag went with it. Was: `bypass: true,`

Runner: bypass (rules 6.5.8) is priced: S-Dobrado and Window of Opportunity runs skip their ice, bypass cards in the rig cut ice costs, and "bypass this ice?" prompts weigh the encounter they skip (runs runBypasses, prompts).

## openSteal

Folded 2026-12-04 (cleanup lane 1 group 3). Was: `openSteal: true,`

Jeff, 2026-10-29: an agenda in an open remote is as good as stolen: steal odds 1, and the Runner reply counts it stolen even when the sampled Runner didn't run it.

## openStealUnrun

Folded 2026-12-04 (cleanup lane 1 group 3). Was: `openStealUnrun: true,`

Jeff, 2026-10-31 (same report): the Runner reply counts as stolen only open-remote agendas the sampled Runner never ran; one it ran and was stopped from survived (runnerReply.ts).

## iceStopRunner

Folded 2026-12-04 (cleanup lane 1 group 3). Was: `iceStopRunner: true,`

Jeff, 2026-10-31: the ice worth cap is this Runner's credits plus two turns of income, at least 8 (iceValues.ts iceStop); wins over iceStopHigh. Batch 663: 47.1% vs 49.2% base (noise, in band); kept on as Jeff's model. icePacing off (install ice it can't rez) was 45.4%, remote steals 487 -> 566: icePacing stays.

## iceStopAnchor

Folded 2026-12-04 (cleanup lane 1 group 3). Was: `iceStopAnchor: true,`

Jeff, 2026-11-05: iceStopRunner's cap reads the Runner's credits at the start of the decision, so gaining or spending credits doesn't move ice worth (iceValues.ts stopCredits, noted by handValues.ts inDecision).

## plannerSearch, plannerSeed, plannerDiscard

Folded 2026-12-04 (cleanup lane 1 group 3; Corp ruling: plannerSeed's off path dealt from the real rng or state, a dishonest mode, RULE-HIDDEN-INFO). Was also `plannerSearch: true,` and `plannerSeed: true,`. Was: `plannerDiscard: true,`

Structural review item 4 (Fable spec, 2026-11-07; turnPlanner.ts): the planner's search widened, in pieces, each
read only with plannerSearch on and batched alone. On by default since review 1 (2026-11-07).
plannerSeed: the Corp's Runner reply deals the hidden cards from one seed per decision (game, turn, clicks left:
turnPlanner.ts currentDecisionSeed), so every candidate of a decision is played out on the same deals and differs
only by its line; the next decision gets fresh deals. (Round 1 seeded by turn: stuck in HQ +3.5, a scope error.)
plannerBuild (the Corp's planner builder; read only with the ranking, deleted with it in Step 4 Stage C7: the order's
build slot took its place).
plannerDiscard: a playout that ends the turn over its maximum hand size plays the discard step through the engine
with the AI's own discard answer before the leaf (rules 5.6.3a Corp, 5.7.2a Runner). It matters for the Runner's
planner (and a threat leaf): the Corp's played-out reply already starts with the Corp ending its turn and discarding.
Batches (2026-11-07, paired vs beta 706ec36, 36.7%, 2,210 games; docs/ai-batch-log.md): seed +1.9 ± 1.3, build
+1.6 ± 1.0 (stuck in HQ -3.5 ± 1.0), discard -0.3 ± 0.8, the three together +0.6 ± 1.3 (stuck in HQ -2.0). With
patches off as well (plannerPatchesOff, 1ddd282; deleted in audit Step 3) +0.3 ± 1.3, broke -4.2, stuck in HQ
-2.1, but "tag not used" +2.3 ± 1.1: dropping tagFirst costs the trash-the-tagged-resource play it was written for,
so the patches stay on (item 6). (tagFirst is an L-48 debt since untangle U3-del: plan.corpDebts.tagFirst.)

## corpTurnDamageOwn

Folded 2026-12-04 (cleanup lane 1 group 3). Was: `corpTurnDamageOwn: true,`

Bug report #44 (Jeff's Runner test game 12, 2026-11-09): the damage clock left after the Runner's turn (effectValues
damageThreat on the Corp's turn) counts only damage the Corp can deal on its own turn: not damage on access (Urtica
Cipher) and not damage "if the Runner is tagged" while it has no tag (Orbital Superiority). Off: both made a 4-damage
burst, so a Runner left on 1 card in grip was worth 33 points of flatline, and at T2 the planner put Tithe on an empty
remote (its reply Runner ran into it and lost cards) over icing an HQ holding three agendas: Send a Message stolen.
