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

## takeGrain

Folded 2026-12-04 (F199; Corp coordinator ruling: 3c stays the reading, the LEO cap share residual is F199b). Was: `takeGrain: true,`

F199 option 3c (brief runner-rework/briefs/rd-f199-opt3-take-grain.md rev 0 + rulings, a declared approximation): at a
Corp take of an installed Runner card in the Runner's walk, the cards no node of the walk reads are walked one per scope
class, the one with the highest static loss price (walkWorth.ts lostCardPrice); every card the walk reads is walked.
Off: every card was walked (beta before F199). Bar 1 lockstep run 47298441491 (0 Runner moves; 8 Corp moves, all at
capped LEO decisions); bar 2 g6 -0.1 ± 0.1 (run 47303331884 vs 47298523948), NRDB +0.0 (RE-SUM 47318298415); deal 1142
to T23 1,169 s to 483 s. Beta's every-card answers on the pinned boards: tests/fixtures/rdF199/beta-answers.json.

## plan.hqExposure

Folded 2026-12-15 (switch cleanup, brief netrunner-ai/cleanup-1215/brief.md; Jeff 12-15 14:38Z: queue the cleanup after leave-one-out): evaluate.ts hqAgendasExposure always prices the agendas the Corp holds in HQ by the Runner's next turn's runs there. Off in the Runner's frames before (sideOff.runner), so those keep the off path (pricing.ts runnerFrame): the frozen Runner plays as before. Was: `hqExposure: true,`

The Corp prices the agendas it holds in HQ by the Runner's next turn's runs there. Corp only.

## plan.assetRootOpen

Folded 2026-12-15 (switch cleanup, brief netrunner-ai/cleanup-1215/brief.md; Jeff 12-15 14:38Z: queue the cleanup after leave-one-out): a remote whose root holds an asset stays open to the Corp's next agenda at the asset's worth (rule 8.5.6a), so its ice keeps the scoring remote's planned stake (iceValues.ts serverStake, board.ts scoringRemote, handValues.ts playedWorth). Off in the Runner's frames before (sideOff.runner), so those keep the off path (pricing.ts runnerFrame): the frozen Runner plays as before. Was: `assetRootOpen: true,`

F273: off, an asset closed the remote, so emptying it raised the board's worth and the Corp overwrote its own assets.

## plan.iceCounters

Folded 2026-12-15 (switch cleanup, brief netrunner-ai/cleanup-1215/brief.md; Jeff 12-15 14:38Z: queue the cleanup after leave-one-out): advancement counters on ice are priced by the owner (iceValues.ts counteredCost); the off path's per-reader prices are deleted with corp/cardRules.ts iceAdvanceValue and effectValues.ts iceAdvanceWorth. Off in the Runner's frames before (sideOff.runner), so those keep the off path (pricing.ts runnerFrame): the frozen Runner plays as before. (counteredCost, placedCounterWorth's ice branch, PT Untaian's and Sericulture's ice reads.) Was: `iceCounters: true,`

K3 (brief netrunner-ai/agenda-ice-1214/k3-brief.md): one owner for counters on ice, read by ADVANCE, every placement answer and the planner's leaf.

## plan.archivesFound

Folded 2026-12-15 (switch cleanup, brief netrunner-ai/cleanup-1215/brief.md; Jeff 12-15 14:38Z: queue the cleanup after leave-one-out): an agenda in Archives is priced as stolen the moment it is there (evaluate.ts archivedAgendaLoss) and ice on Archives buys none of it back (iceValues.ts serverStake). Off in the Runner's frames before (sideOff.runner), so those keep the off path (pricing.ts runnerFrame): the frozen Runner plays as before. (PACE.facedownBreach stays for that frame.) Was: `archivesFound: true,`

Jeff 12-15: a person checks Archives; a breach accesses every card there (7.3.2, 7.4).

## plan.supportSlot

Folded 2026-12-15 (switch cleanup, brief netrunner-ai/cleanup-1215/brief.md; Jeff 12-15 14:38Z: queue the cleanup after leave-one-out): the first support play the order files behind the credit click is always among the planner's candidates (corp/candidates.ts plannerIntake), and RD1 (turnPlanner.ts planTurn) decides a remembered step afresh once such a play is legal. Corp only. Was: `supportSlot: true,`

Support build 1 (Jeff 12-14 go): the base switch of build 1's count and keep.

## plan.supportPickable

Folded 2026-12-15 (switch cleanup, brief netrunner-ai/cleanup-1215/brief.md; Jeff 12-15 14:38Z: queue the cleanup after leave-one-out): the support slot's line is always among the lines the pick may come from and gets the top-k lines' extra reply samples (runnerReply.ts topBudget `pinned`). Corp only. Was: `supportPickable: true,`

Support build 1: a support line valued above the pick is not left out on its one first sample.

## plan.linePlacers

Folded 2026-12-15 (switch cleanup, brief netrunner-ai/cleanup-1215/brief.md; Jeff 12-15 14:38Z: queue the cleanup after leave-one-out): the counted two-turn line (corp/lines.ts scoreInTwo, lineHolds) counts counters a card places on the agenda this turn and La Costa Grid's counter as the next turn begins. Corp only. Was: `linePlacers: true,`

Support build 1 part 1b.

## plan.supportMoneyYield

Folded 2026-12-15 (switch cleanup, brief netrunner-ai/cleanup-1215/brief.md; Jeff 12-15 14:38Z: queue the cleanup after leave-one-out): the money step (Q6) keeps the click where the look-ahead's pick is a support play. Corp only. Was: `supportMoneyYield: true,`

Support build 1 (forward board 7: Sudden Commandment over Petty Cash).

## plan.rootTrades

Folded 2026-12-15 (switch cleanup, brief netrunner-ai/cleanup-1215/brief.md; Jeff 12-15 14:38Z: queue the cleanup after leave-one-out): an asset or upgrade install that trashes a root card (rule 8.5.6a) takes line 4's credit test (corp/candidates.ts rootTraded). Corp only. Was: `rootTrades: true,`

F285 part 1 (Earth Station's one remote churned by installs over its root).

## plan.hqSlotDensity

Folded 2026-12-15 (switch cleanup, brief netrunner-ai/cleanup-1215/brief.md; Jeff 12-15 14:38Z: queue the cleanup after leave-one-out): effectValues.ts slotAccess prices one access on HQ at R&D's density (its on path); tollWorth, its other reader, went with plan.tollStops. Was: `hqSlotDensity: true,`

F285 part 2: an upgrade's slot on HQ priced one access there at R&D's density, not today's HQ mix.

## plan.orderPriced

Folded 2026-12-15 (switch cleanup, brief netrunner-ai/cleanup-1215/brief.md; Jeff 12-15 14:38Z: queue the cleanup after leave-one-out): the Corp prices the order of its abilities that triggered together (rules 9.2.8d; prompts.ts pricedOrder, answerBoard). Off in the Runner's frames before (sideOff.runner), so those keep the off path (pricing.ts runnerFrame): the frozen Runner plays as before. (prompts.ts ordersPriced: option 0 there, as X-05 shipped.) Was: `orderPriced: true,`

F280 (#107 T8: Anoetic Void resolved before Manegarm Skunkworks).

## plan.tollStops

Deleted with its on path 2026-12-15 (switch cleanup, brief netrunner-ai/cleanup-1215/brief.md; Jeff 12-15 14:38Z: queue the cleanup after leave-one-out): off for both sides in the base the cleanup was measured on (PLAN_OFF tollStops), so a root card's run toll is the toll alone again (Cayambe Grid a flat guess) and effectValues.ts tollWorth is gone. Was: `tollStops: true,`

A root card's run toll (Manegarm Skunkworks, Cayambe Grid, Cold Site Server) was worth, on each run its server draws, the cheaper of the toll the Runner can pay and the access it gives up.

## plan.rezPlacement

Five parts deleted 2026-12-15 (switch cleanup, brief netrunner-ai/cleanup-1215/brief.md; Jeff 12-15 14:38Z: queue the cleanup after leave-one-out; the Corp coordinator's 12-15 23:59Z ruling kept two), with their on paths, off for the Corp in the measured base (PLAN_OFF corp:rezPlacement.<part>): upgradeJoins (corp/placement.ts upgradePartner, iceForUpgrades), rezThenUse (corp/rez.ts rezzedUse), coverWorth (coverPays, and the CardAI fact servesRootAsset), assetRisk and runnerPlace in the Corp's frames. The Runner's frames keep assetRisk (cardProfiles.ts assetRisk's iced cap) and runnerPlace (evaluate.ts rootPlace) on (pricing.ts runnerFrame). Kept as switches, default on: upgradeWorth (effectValues.ts rootSlot, slotAccess, effectAt, CorpEffectContext.slot, CardAI movesItself) and rootReads (turnStartPlacerWorth): deleting them moved three pins (f281Overdraw #32 rootReads; stageDPins and lethalHq bug #4 upgradeWorth); they go once the Node g3 of these two on against all seven off reads. Was: `rezPlacement: { assetRisk: true, upgradeWorth: true, upgradeJoins: true, rezThenUse: true, rootReads: true, coverWorth: true, runnerPlace: true },`

Support build 2 (assets and upgrades used on board), one part per switch; runnerPlace was R-316's (the Runner reads an iced asset as the Corp does).

## Hard mode (search.ts)

Deleted 2026-12-15 (switch cleanup, brief netrunner-ai/cleanup-1215/brief.md; Jeff 12-15 14:38Z: queue the cleanup after leave-one-out), A5: the Hard agent (src/ai/search.ts SearchAI, its determinize and the Runner's base/noteCounted context fields) is gone; ai/index.ts Difficulty is 'normal' alone and createAgent throws on any other level. A saved game or a ?difficulty=hard link opens as Normal (ui/savedGame.ts).

The Hard level: a determinized search over the Normal agent's candidates.

# Comment history (cleanup lane 2)

History moved out of the comments in `src/ai/**` and `tests/codeHealth.test.ts` (cleanup lane 2, 2026-12-04; tracker
L-39 (c)): dated rulings, run ids and their results, stage and brief labels, "was X before Y", and the names of folded
plan switches. Under each file, `[symbol]` names the declaration the comment sits on, followed by the comment lines as
they stood on beta 7fa1a1f0 that the lane rewrote or removed, verbatim (indentation dropped). The comment in the code now
keeps what the code does and why; the full old text is also in git history. The comments that were wrong (describing
deleted code or a switch that no longer exists) are not kept here; the lane 2 hand-off lists them.
tests/codeHealth.test.ts ('keeps run ids and dated rulings out of src/ai comments') stops new run ids and dated rulings.

## K.iceBumpCap, K.iceBumpMax, K.iceBumpPerIce

Deleted 2026-12-15 (R-325 fix A): the odds re-count measured that ice in front of an unadvanced remote card adds nothing to its agenda share (ideas/odds-recount/report.md section 1), so remoteAgendaOdds reads the pool's share. Was: `iceBump = min(cap 0.9, base + (1 - base) x min(max 0.45, perIce 0.15 x ice))` (runs.ts), learned rows 218-220, round-0 values 0.9 / 0.45 / 0.15.

Reason as written: trap/agenda odds' flat part over ice (D1): how much more the Corp guards agendas; not a count of the pool. Kept below 1 (cap 0.9 >= 0.45 + base).

## plan.corpDebts.assetCover

Deleted 2026-12-18 (goal-driven Corp gameplan, leave-one-out on the goal tip, fixes/corp-gameplan-1217/goal-loo/report.md,
Corp coordinator ruling 16:45Z): off, wins +0.015 (0.013) and scored +0.018 (0.031) on 663 g3 games, behaviour flat;
its off path (the Corp's pick stands) is what is left. Kept by Jeff's call 2026-12-01 (report-39) until then. Was:
`assetCover: true` in `corpDebts`: an econ asset the Corp's pick puts bare in a new or empty remote began an asset line,
the cheapest ice from HQ in front (placement.ts assetCover, the line kind 'asset', the placement reason 'assetCover'
with `pairWith`), covering for the risk the Runner trashes it. assetPartner (an iced remote that waits takes an asset
headed for a new bare remote) stays.

## src/ai/board.ts

```text
[scoringRemote]
// Board-only helpers the valuation layer and corp/ both read: a leaf that imports core only (Stage B review R8)
```

## src/ai/boards.ts

```text
[built]
* Speed pass lever G (addendum-g.md rev 2; ruling-rev0.md "Lever G red team, ruled" and "G0, ruled"): the board after
* build. The key is the action, its fields sorted, plus the asker's `frozen` flag and decision seed (G0: a memo whose key
* leaves the frame out, F129's freeOrder, was served across them once the board was shared). A miss runs on G's own copy
* of the action (finding 2: no served board holds a caller's action object). A board is read only once built (in the
```

## src/ai/cardPlans.ts

```text
[CardPlan]
* Card plans (Jeff, 2026-10-30; plan.cardPlans): cards that pay off only
[isTagger]
* A Corp card in HQ that tags the Runner when played or scored: the setup for tag punishers (F181, cleanup lane 6 brief A
* rev 1), read from its card entry: an operation whose synergy gives tags, or an agenda that gives them on score
* not played from HQ. Approximation (red team M2): a tagger that ends the action phase or tags at its end (Oppo Research,
```

## src/ai/cardProfiles.ts

```text
[CardProfile]
* Value model step 4 (docs/ai-value-model-plan.md): money cards described
* are worth nothing (the step 3 lesson: stacked payouts lose worth).
[risk]
// A Runner card: the untagged rate, tagged or not (F108, 2026-11-25): a tag's loss is priced once, by the tag clock
[bareAssetRisk]
* Per Runner turn risk of a money asset with no ice being trashed. plan.readAssetTrash (bug report #16, Jeff: Zahya
* trashed every unprotected asset and the Corp kept installing them): the self-play average, moved toward what this
[MEASURED_TURNS_LEFT]
* Measured turns left (Jeff, 2026-11-05, thread "Find why AI card valuation misses cards"): the turns each side
* docs/batch-logs/2026-11-05-turns-left-report.txt): 13.6 at 0 points, 11.6, 9.9, 8.6, 6.9, 4.9, 4.3 at 6. The guess
* before it (8 less the higher score) was short by 5 turns at the start, so every card that pays over time was priced
* on too few turns.
[turnsLeft]
/** Turns each side has left, guessed from the score (Jeff: mostly points). */
[WAIT]
/** How much a payout is worth per turn it waits (step 4, before plan.payoutRisk). */
[BARE_PRIOR_TURNS]
/** Weight of the measured bare-asset risk against this game's own record, in Runner turns (plan.readAssetTrash). */
```

## src/ai/cardValues.ts

```text
[isEconAsset]
/** An econ asset (a card profile or an `econ` entry): a type test, not a price (V-B B2, ruling 3; was econValue's undefined). */
[runnerCardValue]
* A card with a profile (Telework Contract, Open Market) is worth what it will still pay out (value model step 4): its payouts
* from `hosted` credits over the turns left, each payout's wait, on the Runner's money slide, in rig points (L-02 item 35, brief
* runner-rework/briefs/rd-l02-35-payout.md: was a copy in addRigCard and another in the grip's price). The hosted credits
* are the caller's and must be passed: the board's credit counters, or the profile's load for a card not installed (a
* default would price either a half-spent card at its load or a grip card at 0). Its credits are its payouts, so its readers
* do not add them again as counters. Asked before the formula's loop guard, as the copies were: no path from the payout
* reaches the same card on the same position, and the guard's fallback would be an unrelated flat.
```

## src/ai/cards/elevation.ts

```text
[corpArchivesHidden]
/** Facedown Archives as the pricing side sees it: the Runner can't see those cards (Gemini audit 2.2a). */
[devadattaPower]
* left. At most one access by construction (Runner audit RUNNER-BREACH-EXTRA-ACCESS, Jeff's game #54: priced as an access
* next turn, a counter was worth more than the access it buys at the breach, so the Drone was never used).
[run]
// from HQ at random": a walk fact (R-180, R-D 3a c5: WalkBoard.firstEnd; 6.1.4, an interrupt 9.9.1b)
[runFacts]
// Archives' ice, then HQ is approached instead (its tolls, its breach: R-211, R-D 2c-2); the extra click it costs is on
// the paid board (R-D 2c c2, R-189: rule 1.16.10)
[run]
// A tag, the Corp loses up to 3 credits, the Runner gains twice that (plan.transferOfWealth)
[return state ? { successBonus: Math.min(3, state.c]
// The Corp's loss counts flat (at the question's credits: R-D Part 5 K2), the Runner's gain is successTake's, sized at
// the success end's Corp credits (R-D Part 5 P4; walkWorth.ts successGain)
[breachAccess]
// "Whenever you breach R&D, you may remove 1 hosted power counter to access 1 additional card" (Jeff's game #54)
[principia]
// The Sourdough loop (Jeff, 2026-10-30): Principia pays its printed 4 but reinstalls for 1 less per other
[corpTurnDamage]
// plan.corpTurnDamageOwn: on access only
```

## src/ai/cards/index.ts

```text
[SETS]
* The AI's card knowledge, one entry per card, one file per set (2026-11-03).
* Adding a set: a new file beside these, listed here. The old per-file tables
[archivedWorth]
/** plan.oneCurrency: a faceup Corp card's worth in Archives (Petty Cash, played again from there). */
```

## src/ai/cards/liberation.ts

```text
[corp]
// A tag spent to end a run elsewhere; the tag itself is the clock's (F108, 2026-11-25: no second read). 2 and 0.5 are
[},]
// R-C1 CP2 O (A13): its "may gain 2 as it is trashed" is the prompt chain's (count 2: 2 fires, the chain agreed both)
[run]
// Archives breaches R&D instead (1 more card at threat 3); the tag it costs is on the paid board (R-D 2c c2, R-189: rule 1.16.9)
[run]
// Hannah: the click comes back, on the paid board (R-D 2c c2, R-189); the failure tag is unpriced (tracker row)
[runner]
// Its counters prevent net damage or an end-the-run during runs. R-143 (R-C2 Part 1d): its counters are priced by countersWorth on the board and loadedWorth in the grip, so not here
[run]
// HQ breaches R&D with 1 more card; the extra click is on the paid board (R-D 2c c2, R-189: rule 1.16.9)
[},]
// R-C1 CP2 O (A14): which cards it reveals (a credit each) is the prompt chain's
[synergy]
// Its "run HQ?" as the turn begins is the chain's, each answer priced with the run it begins (R-171, R-D 3a c4:
[holdFacts]
// "When your turn begins, you may run HQ" (5.7.1d): the run the Corp's next-turn walk offers first (R-33a, R-D 2d)
[runner]
// Two bypasses of small ice (or one removal at threat 4). R-143 (R-C2 Part 1d): its counters are priced by countersWorth on the board and loadedWorth in the grip, so not here
[holdFacts]
// hostBypass is read by both sides (R-A A-move): the walk, and the Runner's physarumCost (runs.ts); trashedOnPurge Corp-only
[runner]
// A click back on 4 turns it uses a resource. R-143 (R-C2 Part 1d): its counters are priced by countersWorth on the board and loadedWorth in the grip, so not here
[runner]
// Twice, an R&D run arranges the top 4 instead of breaching. R-143 (R-C2 Part 1d): its counters are priced by countersWorth on the board and loadedWorth in the grip, so not here
[runner]
// 2 counters of 2 credits each, for a memory unit. R-143 (R-C2 Part 1d): its counters are priced by countersWorth on the board and loadedWorth in the grip, so not here: the memory unit is left
[promptAnswer]
// The extra R&D card, taken when the next R&D position is worth something (R-C1 CP2 O, rev 1b: class D, as Rotary's).
[corpTurnDamage]
// plan.corpTurnDamageOwn: when a run on Archives begins only
[corpTurnDamage]
// plan.corpTurnDamageOwn: its HQ ability (1 meat) is the Corp's; the 2 is on access
```

## src/ai/cards/systemGateway.ts

```text
[rootRd]
// The cards the deciding Corp cannot know: those in R&D at the decision's root (V-B B6 review M1b); the rest it knows.
[taoSwap]
* server's worth is at least 0 (R-206, R-D 3a: the Runner need not run it), so a trap server made harder is no gain and a
* trigger), so no bound. R-D 2e (S4, the Corp coordinator's ruling 2026-12-03): this replaced a weight (serverValue,
* floored at 0.3) times what the line paid to get in (the per-ice cap where it does not get in), which priced a server
* the walk could not reach at its whole breach worth.
[servers]
runFire('tao'); // the lockstep's fire (R-D 2e bar 1 rerun): a decision that read the swap
[holdFacts]
// breaksHostSubroutine is read by both sides (R-A A-move): the walk, and the Runner's botulusBreaks (runs.ts, its ice prices)
[runner]
// plan.fermenterBank (Jeff, 2026-11-05, his Corp game 1: the Runner clicked for credits on 0 credits beside 15
// banked counters): a purge takes the whole bank, so each turn held risks 8% of it against the 1 counter it adds;
[},]
// R-C1 CP2 O (A1): the gain is the prompt chain's (prompts.ts scoredAnswer). The old wait (a 1-credit gain held while 2
// clicks were left) lost the credit in 14 of 17 waiting turns traced (net -13 credits: o-overrides/step1-trace.md)
[team]
// Red Team: if successful, take 3 credits from it. R-D Part 5 (P7): they leave its hosted credits (successFrom), which
[runner]
// +1 MU; first program each turn 1 credit cheaper: a credit for each program still to install, over the turns left (Jeff, 2026-10-30: early it saves a ton)
[holdFacts]
// (6.9.4g): the toll the walk and the Runner's toll readers read (R-C1 W0b, R-10d)
[spent]
// plan.spentSpinDoctor (bug report #5, Jeff 2026-11-02): rezzed, its 2 cards are drawn (in HQ, priced there); all it
// and, as every asset since V-B B3, the option at one turn's measured risk where it sits (assetRisk)
[const { agenda, agendaPoints } = hiddenCardOdds(st]
// untangle U5 V1 (M5): by the viewer's own pool (the Corp's: its R&D, where a look-ahead discard came from)
[holdFacts]
// Read by both sides (R-A A-move): the walk, and the Runner's plainIcePrice (it takes the tag)
[counters]
// 2 credits each, for a click and the card (cashed at about 4). plan.fermenterBank: the credits as the Runner's
[success]
// A successful central run takes 3; a failed one waits for the next (plan.runOpenness: as open as HQ and R&D are)
[corpTurnDamage]
// plan.corpTurnDamageOwn: its damage lands on access, in the Runner's runs only (rules 7.1.3, 7.2.1)
[corpTurnDamage]
// plan.corpTurnDamageOwn: 4 meat only if the Runner is tagged (F119: read from its tag use)
```

## src/ai/cards/types.ts

```text
[HoldFacts]
* What a card does at the points of a Runner's turn the hold count walks (Stage D item 1, brief 4.4), as its text says:
* count (corp/hold.ts). Since R-A A-move the Runner's run prices (runs.ts) read three of them too, so both
* rest stay Corp-only: the Runner's price holds no copy of them (A-log L3: Tranquilizer's `runnerTurnStart.derezHostAt`,
* Jaguarundi's, Seraph's and Paywall's `encounter`), so reading them would be a new reading, B5's to rule.
[turnStartRun]
* R-33a (R-D 2d item 1): when the Runner's turn begins (5.7.1d), it may run this server, at no click and before any
[approach]
* R-C1 W0b (R-10d): when the Runner approaches this card's server (6.9.4g; also with no ice, 6.9.1 "the run moves
* entry with a `toll`, in the one shape tests/approachFacts.test.ts pins. Room is left for V4's `corpMay` (a Corp choice
[resolvingNoSpend]
* R-C1 W2 (R-141): "Threat N -> The Runner cannot spend credits while subroutines on this ice are resolving" (Attini,
[turnEndDerez]
* more, the Corp picks `count`, and the walk asks each pick (follow-up 4, ruling 8 (a)).
[IceFits]
* R-A A-move: the condition vocabulary of the Runner's run model (specs/r-a.md; a-move/step1-table.md and its ruling).
[RunFacts]
/** Facts the Runner's run model reads (R-A A-move). */
[lowerPerCounter]
* R-D 2d-2 (R-232): a hosted counter of `kind` lowers the encountered ice by `strength` for the encounter (Leech: "Hosted
[redirect]
/** R-211 (R-D 2c-2): the run this card makes is redirected at the approach (RedirectFacts). */
[RedirectFacts]
* R-211 (R-D 2c-2): "When you would approach `at` (after passing all ice), instead change the attacked server to one of `to`
[CardAI]
* Everything the AI knows about one card's worth, in one place (2026-11-03,
* from Gemini's CardFacts review). What a card does stays in its engine
[holdFacts]
/** What it does at the points of the Runner's turn the hold count walks (HoldFacts; Stage D item 1). */
[runFacts]
/** What it does on a run, as the Runner's run model reads it (RunFacts; R-A A-move). */
[playsHosted]
* its held worth; another host's are worth nothing there, its entry prices them (Read-Write Share; R-C1 CP2 O, rev 1b). */
[tagClear]
/** An identity that clears tags: `tags` tags' worth with it, `turnLoss` a Corp turn's loss; tagsWorth takes the lower (V-B B6). */
[stopper]
/** A Corp card that can stop a run at its approach (StopperFacts; untangle U8): its cost and effect, read by corp/rez.ts runStopper. */
[StopperFacts]
* Untangle U8: a Corp card whose paid ability can stop a run in the approach window (6.9.4e; Anoetic Void's at the
* cost is what a later stop/let-in compare must price (tracker F171). R-D 2e: the Runner's walk reads the `endRun` ones
[TagUseEffect]
* owner where it is read. Today's readers (F119-S, a translation at today's prices): `trashRig` in Retribution's hand
* for the balance steps (brief f119-punisher-field rev 1, the owners table) and read by nothing yet. */
[clock]
/** F119-S, the translation (Corp coordinator ruling, 2026-11-27): false records that today's tag clock does not count
[cost]
/** Its rez cost, or 0 once rezzed (plan.rezPaid). */
[corpTurnDamage]
/** Corp card whose damage can't all land on the Corp's own turn (plan.corpTurnDamageOwn, effectValues.ts damageThreat):
[archived]
/** Corp card faceup in Archives that plays again from there: its worth waiting there (read by archivedWorth; its evaluate reader went with plan.oneCurrency in audit Step 3). */
```

## src/ai/cards/vantagePoint.ts

```text
[runner]
// 3 counters, each a paid trash of an accessed card (stealth credits only). R-143 (R-C2 Part 1d): its counters are priced by countersWorth on the board and loadedWorth in the grip, so not here
[tagClear]
// Tags on Vic (Jeff, 2026-10-30; plan.vicTags): her ability clears a tag for a click and a credit less the card it
// draws (RATES.drawnCard: the loop guard, V-B B5). The first tag costs that while she can use it this turn (the
[runFacts]
// Its ability's run: at the Archives approach, HQ or R&D instead for 1 stealth credit, the Runner's choice (R-211, R-D 2c-2;
[synergy]
// Sourdough Starter's feed rule (A15) deleted in R-C2 Part 3 (F3, Jeff 2026-12-01 12:38Z): the answer chain picks
[synergy]
// Sourdough Starter's host pick (A5) deleted in R-C2 Part 3 (F3, Jeff 2026-12-01 12:38Z): the answer chain picks
[runner]
// A card parked for a fresh draw each turn, one a host left of its limit of 4 (R-C1 CP2 O, rev 1 S2; hosted: addRigCard)
[corpTurnDamage]
// plan.corpTurnDamageOwn: on access only
[corpTurnDamage]
// plan.corpTurnDamageOwn: during a run against its server only
```

## src/ai/corp/candidates.ts

```text
[Candidate]
* Step 4 Stage C (spec-step4-corp-core.md 1.3, revision 13; stage-c/order.md as approved, c0-rulings.md): the Corp's
* ordinary move (Q7). Every main-phase action the Corp can take, each complete and at the server `place` gives it, in
*     the ice redirect's question, c0-rulings.md addendum 03:40Z), paid for
[MOVERS]
/** The rules of place that move a proposal elsewhere; each is a proposer (untangle U-M commit 2): the proposal stays offered. */
[placedInstalls]
* The destinations `place` gives a card's installs, each offered (untangle U-M commit 2, brief u-mirror-count.md rev 2,
* R2.10: a rule that picks over the look-ahead is deleted or listed). A rule that moved the proposal (MOVERS) offers its
* (plannerIntake, by the order's play value; U6 owns the cap). The counted-only return (spec 1.3, authority 3) is gone.
[rules]
// plan.corpDebts.placementRules (B0/B4, an L-48 debt since untangle U-M): the counted rule's destination alone, and
// no unmoved proposal; off: every proposal offered (U-M commit 2)
[play]
* without it (c0-rulings addendum 03:58Z, P3 b).
[if]
// BANGUN's faceup agenda installs (C4): an agenda candidate like the facedown one at the same server, ordered just
// after it (the bait's hand-set worth, bangunBait, went with the ranking in C7: the look-ahead prices the tag and damage).
// (untangle U-M commit 1, C8: the agendas-only filter went)
[play]
// Petty Cash first (line 1, C1) went in untangle U-M commit 4: its first-click-only rule is the engine's, its worth the order's
[if]
// In the window before the turn begins a no joins the group behind (c0-rulings 15:50Z (3)); elsewhere it is not offered
[server]
// An advance on an asset or on ice (C4, registry row "an advance on an unknown asset"): the board's value of the
// (placedCounterWorth; ice: iceAdvanceValue). The trap cap went in untangle U-M commit 1 (C3):
// placedCounterWorth prices the next counter
[else if (typeOf(card) === 'ice') play(a, 4, true, ]
// Any advanceable ice (the Pharos and Syailendra filter, C4, went in untangle U-M commit 4)
[add]
// Scored first in line 3. The tag-first wait (tagFirst, tagsBeforeScore) never reached a recorded decision: deleted
// in C7. The Dividends wait (overAdvance) went in untangle U-M commit 1 (C2): the look-ahead prices the counters
[else if (t === 'agenda') {]
// is on (B9, an L-48 debt since untangle U-M); off: the look-ahead prices the loss
[asRanked]
* tagFirst mark (plan.corpDebts.tagFirst, corp/core.ts; an L-48 debt since untangle U3-del).
[IntakeSlot]
/** Which of the two always-in-K slots a candidate fills (spec 1.3, c0-rulings b1 and e). */
[plannerIntake]
* The planner's Corp intake (spec 1.3, brief C3): the first `k` of the full order, at most the first two placements of
[at]
// F136 (ruling-phase-a rev 2, 1): a purge the planner took in that would do nothing (`pass` gives null for a live one,
[purgePass]
* F136 (ruling-phase-a rev 2): the pass, money clicks to the end of the turn, for one Corp decision (corpAI.ts plan).
[bare]
// R6 (countedRez; c0-rulings 15:50Z and 16:00Z (4)): ice on Archives only while Archives is worth ice (the rez owner)
[drawFirst]
* Line 7's condition (spec 1.3): draw while the Corp holds fewer cards it can use now than the clicks after this one to
* candidate in lines 1 to 6 that is not in the behind group (c0-rulings addendum 03:58Z, P2): one whose only moves are
```

## src/ai/corp/cardRules.ts

```text
[iceAdvanceValue]
* The Corp's card-specific rules (Step 4 Stage C4, spec-step4-corp-core.md 2.1; tuning ladder lever 5), moved word for
* word from the ranking (corpAI.ts) with the card codes they already named. Each reads the Corp's own cards and the
[iceAdvanceValue]
// Untangle U-M deleted the card rules that picked over the look-ahead: overAdvance and trapAdvanceCap (commit 1, C2, C3),
// isPettyCash and advancesAsIce (commit 4, C1, C4). What is left is a price, not a rule.
```

## src/ai/corp/core.ts

```text
[CorpMemory]
* Step 4 Stage B1 (spec-step4-corp-core.md 1.2, 1.3): the Corp's decision pipeline, Q0 to Q7, one function for the
* look-ahead the search) and the planner's rollouts (no look-ahead, no counted questions). Before this the Hard Corp
* kept its own copy of the order by hand.
[snapshot]
/** Saves the look-ahead's memory before a decision on a view, returning its restore (corpDecide's fallback, red team finding 3). */
[corpDecide]
* committed (red team 2026-11-16 finding 3: the loop guard, the held line, the planner's line) and the decision is
* they are (`inPlace` false: turnPlanner.ts promptCardsInPlace; red team finding 2).
[decideOn]
/** One decision read on `view` (the real `state` only for the legal list), its commits returned for corpDecide to make. Its pricing frame (inDecision) is made here, the decision's entry (B1b). */
[lineAsk]
* Q4 and Q5, the one sequence (A1, brief-playout-lines.md fix 3), for corpDecide and the planner's playouts (playoutLine):
* place, the line to keep is the result's); a spare click is played as picked (the post-pick veto went in untangle U3-del).
[playoutLine]
* A1 (c0-rulings 04:25Z): the Corp of one planner playout. It holds `held` (a copy of the deciding Corp's line, one per
* order's first open entry, after a score (Q3's precedence, which playouts do not ask: red team 7). Its scoreInTwo
[first]
// Only the held line is kept (F146 commit 2 passed the veto off here; the veto itself went in untangle U-M commit 2)
```

## src/ai/corp/hold.ts

```text
[export { lends, searchTarget };]
// The walk's state and search types, its lender rule and searchTarget moved to src/ai/walk/traversal.ts (R-C1 W1 commit 0);
// re-exported, so this module's readers (tests/holdWalkReference.test.ts, the scripts that import corp/hold by name) are unchanged
[HoldOptions]
* Owner: does a server hold (Step 4 Stage A, spec-step4-corp-core.md 1.4; registry row "what holds a server").
*    (holdCost's count, moved here from countedScore.ts);
*  - 'restOfTurn' (Stage D item 3, F1): the same walk from a different start, the rest of the Runner's turn under way
*  - 'thisRun': can the Runner get through the rest of the run under way with its credits now (stopCost's count, moved
*    here from rezModel.ts).
* Both horizons are answered by one walk of the Runner's turn (Stage D item 1, below: "The walk"), from the same facts;
[need]
* The Runner's credit need for a single run ('runnerTurn': one run, its clicks split between earning and the run, as
* before the failed run was counted) against the holding set, or against the affordable set that asks the most (on
* then `holds` is false and `margin` above 0 (the brief rev 2, 2.5).
[runnerBudget]
* every click but the run's make (runnerMoney: card entries, never the grip; 5.2.7a). Count inputs F2: before it, 1
* credit a click, so a loaded Telework Contract was missed (paired +0.0 ± 0.4 at games=3, run 42918973725).
[if]
// F178 (cleanup lane 6 brief B item 2): a Corp below its line's floor has nothing more to rez, not less than nothing;
// its callers' corpCredits (placement.ts scoringShort, reservedForAgenda) go below 0 there, which read every holding
[nextTurnBoard]
* and the Runner cards' "once per turn" uses unused (red team M5): the turn's flags reset as a turn passes, and the
[WalkStart]
// The walk (Stage D item 1 branch 2, brief rev 2 section 5): the count as a model of the Runner's turn
// bypass use is an option of the search with its true spends, R-C1 W0b; S-Dobrado's first encounter is the run's rule).
// The failed run (Stage D item 1 follow-up 1, brief rev 2 section 2). On the Runner's turn a run that ends before its
[WalkStart]
/** The board the walk starts from: the rig, its counters, and the ice derezzed by then (brief 5.2). */
[turnEndDerezPicks]
* pick is a way (follow-up 4, design answer 7, ruling 8 (a): a server holds only if it holds for every pick). Only the
[encounter]
// The subroutines broken on the encounter under way are this run's (review R2): a 'runnerTurn' question is about the
[cache]
// set), on valueModel's memo (review R3: dropped when the board is changed in place, keyed by the pricing context);
[run]
// R-180 (R-D 3a c5-corp, Corp co-read C2): Shred's first end on the run under way (the engine's RunFlag.shredArmed,
[...(rigHosts ? { rigHosts } : {}),]
// R-210 (R-D 3a c2b, rules 1.13.13): a rig card taken from the rig takes the cards installed on it, for both readings
[turnStartOf]
* R-33a (R-D 2d item 1): the run a rig card begins as the Runner's turn begins (WalkBoard.turnStart; HoldFacts
* asked before 5.7.1d (Corp co-read D1, red team S1): the Corp's turn, or the window before the Runner's turn formally
* begins (5.7.1b, `runner_turn_start`); after it the run was declined or is the run under way. One run (brief rev 1).
[lowers]
// R-D 2d-2 (R-232): the lowering cards' counters at the walk's start (Leech), spent by the walk as it goes (Walk.usable)
[corpReading]
/** The Corp's reading: the least pool that gets the Runner through, every fold and cut as before W0. */
[leavesOut]
// The rows whose other branch is the Runner's (R-C1 W1 commit 1): each as before W1
[Walk]
/** The walk (exported with its parts for tests/holdWalkReference.test.ts, the brute-force reference; brief section 6): the traversal under the Corp's reading. */
[runMayfly]
/** The rig indexes the run under way trashes as it ends (trashAtRunEnd: Mayfly used, "When this run ends, trash this program"): a later use costs no second trash (W2 bar 6). */
[turnNeed]
* The least the Runner must bring for one turn through `targets`, in the budget's units (brief 5.5, over the whole turn:
* a run that ends may be followed by another): over every split of its clicks, the pool the walk needs plus what the
[WalkMemos]
* The memos of one question's walks, one per kind (the design answer of 16:29Z, (d)): the single-run walk and the retry
[passes]
* The gate (brief rev 2, 3 (a)): whether one Runner turn gets through `targets` within `budget`. A single run per target
* falls short is the retry walk asked, exact (no bound, no cut but the `moved` one). No bypass price is added (W0b: a
* bypass is an option of the walk with its spends).
[TurnQuestion]
* One 'runnerTurn' question, gathered (Stage D item 1, the time stop's ruling 4.3): the server's ice as met with no rez
[work]
/** Untangle U1w: the walk work the answer cost, and its entries' (charged back when read again: walk/traversal.ts walkWork). */
[sets.sort((a, b) => a.rez - b.rez || a.mask - b.ma]
// Cheapest first, ties in mask order (as before): the first that holds is the answer
[solveTurn]
/** The search of a question (pure: it reads `q` alone), with the walk work it cost (untangle U1w: charged back on a cache hit). */
[need]
// `need` is the single run's (brief rev 2, 2.5); the set holds when no line over the turn gets in within the budget:
[sequenceEntries]
* `entries` from the run sequence (brief 5.6): the most runs on the server one turn gets in on, against the set that asks
* the most, failed runs between them allowed (brief rev 2, 2.5: the turn decides `entries`; each check through the gate).
[turnReach]
* The run sequence (brief 5.6): whether one Runner turn reaches the breach of each server in `servers` in that order,
* spends are carried from run to run (W0b: the counters one bypass spends are taken from the next).
[ReachQuestion]
* The run sequence over a list of servers, gathered once (the 14:39Z ruling on keepFor's time): the walk's start, each
[orders]
/** Each answer with the walk work it cost (untangle U1w: charged back on a hit, walk/traversal.ts walkWork). */
[paidAnotherWay]
// As before (Stage B2): the approached ice may be rezzable for less than its printed cost (Biawak's forfeit)
[subroutineChoice]
// The run under way from where it stands (Stage D item 1 follow-up 3, ruling 4: the same walk from a different start)
[runAnswers]
/** Each verdict with the walk work it cost (untangle U1w: charged back on a hit, walk/traversal.ts walkWork). */
[ahead]
// R-C1 W0b commit 2 (red team S1, M7): the server's approach tolls still ahead (serverTolls: before the approach,
[encounter]
// retries), so reading it ahead too never changed a verdict (review R8, audit AI-RUNSTAND-SECOND-READING). The one
[registerGathering]
// R-C1 W2 commit 0(a): the shared gathering, read by the Runner's reading through walk/gathering.ts (a port, not a move)
```

## src/ai/corp/lines.ts

```text
[typeOf]
* The counted scoring lines (Step 4 Stage A, spec-step4-corp-core.md 1.3 Q4 and Q5, 2.2), moved here from
* countedScore.ts with their readers: can the Corp score an agenda by the end of its next turn with the server holding
* scored is lineFloor (corp/rezMoney.ts), which reads rezMoney's keep since Stage C6 (the byServer sum before it).
[kind]
/** plan.assetCover: 'asset', a drip asset with an ice in front (assetCover; agenda and agendaId then name the asset). */
```

## src/ai/corp/placement.ts

```text
[typeOf]
* Owner: where a card goes (Step 4 Stage A, spec-step4-corp-core.md 1.8; registry row "placement").
* Stage B4 moved the rule bodies here (countedScore.ts is gone): the counted two-turn line (scoreInTwoPick, Q5 in
* corp/core.ts), the asset line (assetCover) and the placement rules. Since Stage C every install candidate of the order
* (corp/candidates.ts) is already at place's server, so nothing rewrites a pick afterwards; Stage D3 routes the install
* prompts here. `place(state, card, ctx)[0]` is where the Corp's install of `card` goes when `ctx.from` is proposed:
*   5. ice no rule placed and that changes no count where it stands: the fallback (spec 1.8 ice rule 3, Stage C1);
* Rules 2 to 5 are proposers since untangle U-M commit 2 (R2.10): the candidates (placedInstalls) offer the unmoved
[two]
// plan.corpDebts.placementRules (B2, an L-48 debt since untangle U-M): place vetoes a pick that breaks the line's hold
[iceCount]
* scoring remote that does not hold (c0-rulings addendum 03:40Z: at stake by purpose). Null for a new remote.
[icePaidAt]
* for (freeRezTargets, the costliest unrezzed ice per pending free rez; Send a Message, rules 1.16.5c) costs 0 to rez
* (c0-rulings 16:00Z (8)).
[iceFallback]
* Spec 1.8 ice rule 3 (Stage C1, replacing installScore's per-server numbers): ice that changes no count where it was
* remote; with neither paid and no scoring remote, to the thinnest central still (c0-rulings 08:15Z: the paid test
[scoreInTwoPick]
* plan.scoreInTwo (counted scoring C2; stage 0b's two-turn half measured +3.0 ± 1.8): called with the Corp's own pick at
* played (ice from HQ, the agenda, the advances now), and the spare clicks follow the Corp's pick as picked (the veto, a
* credit when the pick broke the line's hold, went in untangle U3-del and U-M commit 2). A later turn advances and scores the agenda (1.17.3a-c, 1.18.1,
[lineStep]
* Q5 before the look-ahead (Stage C, spec 1.3 authority point 2): the step a held or newly found two-turn score line
[line]
// plan.corpDebts.assetCover: an L-48 debt since untangle U-M (off: as commit 3's deletion)
[if]
// The spare clicks: the Corp's pick, as picked (the veto went in untangle U3-del at lineAsk). At place (`veto`,
// plan.corpDebts.placementRules, B2, an L-48 debt since untangle U-M): a credit when the pick breaks the line's hold
[scoringShort]
* holding rez is the question asked here, so it is not also kept; bundle P fix 1, AI-SCORING-SHORT-DOUBLE-COUNT); null
* shared between this remote and the other staked servers are not one joint question here (red team M1). Readers:
[iceRedirect]
* Ice redirect (step 4 G3', Jeff 2026-11-12 "ice spread thin"; +2.1 ± 0.7 over 2,873 paired games, runs 43158129121 + 43164127215): when the Corp's
* ice already protecting it (8.5.11a), against none on a new remote. Measured and not kept: redirecting only while the
* Corp still covers the holding rez after that cost (+0.5 ± 0.6, run 43158132282: it removes most fires), and keeping the
* first ice on a server with a card in its root (-1.4 ± 0.8 against this, run 43167848111). A pure redirect, no veto, no
* extra install; but inside generation a counted placement is the card's only candidate (spec 1.3 point 3), so while the
* pick's. Counted (bundle P, 2026-11-19): the class (a staked central that does not hold, which this ice would improve)
* is 1.76 decisions a game; offering the centrals beside the redirect (`redirectRemoteOnly`) was not kept (+0.03 ± 0.11
* points stolen on 518 pairs, run 44585255841). Null: no change.
[if]
// Not while a central's loss is the game (plan.lethalHq, bug report #4; c0-rulings 15:50Z (1)): one run there can take
[reservedForAgenda]
* (8.5.6a). Null: not reserved. Folded 2026-11-13 (plan.assetReserve, g3 +0.5 ± 1.6, run 43354222438; before it the
* remote was reserved whenever an agenda waited in HQ).
* KNOWN DOUBLE COUNT, counted and not built (bundle P 1b, found row 89 e and j): the floor here keeps the scoring
* scoringShort did before fix 1. Leaving the remote out (the count's arm `reservedOnce`) changed one decision (report-48
* move 59) and that pair was worse on every column, so it is pinned known-failing instead (tests/reviewPins.test.ts,
* bundle P, "reservedForAgenda").
[assetCover]
* plan.assetCover (asset cover step 2, redesign/spec-asset-cover.md, form A): the Corp's own pick installs an econ asset
* remote with no ice. This is Jeff's rule with a counted affordability check, not a hold count: a deterministic hold
* count cannot express what his games show (an unknown ice is a risk to the Runner, not a known price). As Runner
* against the AI Corp he trashed 9 of its 17 bare econ assets and 0 of its 2 iced ones, paying 1-3 credits each (2.6.1)
* against up to 15 left on them; Jeff 2026-11-12: "I trash unused regoliths regularly against the AI. Usually because
* they are easy to get to", and as Corp he puts them behind ice, "not my best ICE". So the line is
* the cheapest ice from HQ (rez cost, then install cost, 8.5.11a) in front first, then the asset ('install+ice'),
* (5.6.1b, 5.6.2a) out of what the Corp ends on plus its known income. Not the ice's rez too (3.4.3a): with it the line
* began on 1 of 22 econ installs in 12 deals, without it on 3 (asset-cover-fires.ts); an ice the Corp cannot rez
* deters a human Runner, not ours. Not a hold count: one ice that a rigged Runner breaks for 1-3 credits never holds by holdCost, and that arm
* fired 0 times in 12 deals. On the pick's own place (a new remote, or its remote; one asset per root, 3.3.1), never
[assetPartner]
* plan.assetPartner (asset cover alternative; Claude's play test round 2, 2026-11-12: six times in two games the Corp had
* a remote with 2-3 ice and an empty root and put Humanoid Resources, Clearinghouse and Spin Doctor into new bare
* remotes, and the Runner trashed them): the Corp's own pick installs an asset or an upgrade on a new remote, and a
[centralIce]
* Central ice before remote ice (spec-central-ice.md variant (6), bars/central-ice-bare.md; Jeff 2026-11-13: "fix the
* icing remotes while HQ and R&D were thin"; his #51 had R&D bare for turns 1-5 on 13-17 credits). When the Corp's own
[if]
// An asset line (plan.assetCover) is done once the asset is installed
```

## src/ai/corp/pools.ts

```text
[isAgenda]
* Owner: the Corp's view of the agenda pools, and what one access to a server stakes (Step 4 Stage A,
* spec-step4-corp-core.md 1.6; registry row "agenda odds", the Corp pool). The Runner's view of the Corp's cards
* Stage A moves today's three stake computations here unchanged (runLoss from corpAI.ts, reachablePoints and the R&D
* pool from rezModel.ts, centralStake from countedScore.ts) and adds `corpPools` and `stake` as the one reader of them.
* Where the three disagree (HQ: a share of the hand against the best agendas; Archives agreed since lane 6 brief B, both
* piles) `stake` returns each as today, in its own field; the disagreement log is
* The game-ending steal (F173, brief untangle/briefs/f173-f171b-winning-steal.md rev 1, rev 2 and the step-0 rulings;
* rules 1.7.2a, 10.3.1c): where some stolen set on an access reaches 7 (stealWins, valueModel.ts), the access is priced
* elsewhere the code below is today's, verbatim. The run under way (runLoss) reads a CERTAIN win (certainWin: every
[stakeServer]
* The server the run under way stakes: the one its breach takes cards from (F169, cleanup lane 6 brief B rev 1). R-D's
[if]
// F173 rev 2: a certain win once the Runner gets in is the lost game (evaluate's sentinel), not a price on the clock
[certainWin]
* The Runner wins for certain once it gets in (F173 rev 2; corp-cp-fix item 3, R-D cp fix red team R6): the steals of the
* breach as one set, through R-D's owner `stealSet` (runs.ts): the fixed set (the root's agendas, or Archives' whole set
[loss += [...state.corp.archives.faceUp, ...state.c]
// Every agenda in Archives, faceup or facedown (F185's pools half, carried in lane 6 brief B rev 1; rules 7.4.1d, 7.3.2,
[rdAgendas]
* The agendas the Corp's deck list still has in R&D, by code: the Corp's hidden-card pool (hiddenPool.ts corpRd, untangle
* U5 V1: R&D as a multiset, the decklist less every card the Corp knows is elsewhere; never R&D's order, 10.2.2a).
```

## src/ai/corp/rez.ts

```text
[countedRez]
* Step 4 Stage B2 (spec-step4-corp-core.md 1.3, P8): the Corp's counted rez decision during a run, moved here from
* rezModel.ts unchanged, with its stop count read straight from the hold owner (serverHold 'thisRun', corp/hold.ts;
* rezModel's stopSpend and stopCost before it are gone). The priced rez (modelRezGain) stays in rezModel.ts as a library.
[countedRez]
* Counted rez (roadmap step 3, spec-step3-rez.md): a rez decision on approached ice by counting, consulted before
* Archives run (installed or in its deck list, CardAI archivesPayoff): don't rez. Stacked with corpAI's R6 at 10 games
* +0.4 ± 0.7 (run 42981640841 vs 42978477338), 130 fewer central points in Corp losses; went broke +3.8 ± 1.2 and stayed
* broke +2.1 ± 0.9, never recovered flat (292 vs 293): shipped on recovery (AI Coordinator ruling, step3-report.md).
[reading]
// The run bypasses this ice once rezzed (runBypassed; U7b: rezReading's walk, no unrezzed ice further in): its subroutines
[if]
// run needs. Stage B2 replaced countedRez's own sum over iceCreditNeed (stage-b/b2-rez-log.md section 3)
[if]
// of the ice further in that the Corp can still afford (rez-set build brief; deal 1081 T16, an outer ice that stops
// only with the inner one)
[if]
// R3 (Jeff): a run on HQ with an agenda in it, stop or toll; a toll that spends the money kept for the rest of the
[if]
// R4 (Jeff): a run on R&D with no agenda in HQ and agendas left in R&D by the deck list, stop or toll (F1 as R3)
[spendsKept]
* Stage D item 3, exploit F1 (item3-rez-money/design-answer.md sections 2 and 6): a toll rez on R3 or R4 (it does not
* pass world's keep. Otherwise the rez is made as before (a Corp already below the keep, or a server only the toll's
[countNeeds]
* The hold count needs this ice for an agenda in the root (rez-set build brief rev 2; red team findings 4 and 5): with it
[at]
// The agenda the breach would take: in the root of the server the run breaches (stakeServer, F169 review R1)
[archivesWantsIce]
* Archives is worth ice (Jeff, 2026-11-11): it has a stake (an agenda in it, by the stake owner; c0-rulings 16:00Z (4)),
[decideRez]
* The Corp's rez window during a run (chooseRez), moved here from corpAI.ts unchanged (Stage B2): the counted rez
* (countedRez) first, then the priced rez (modelRezParts: rez less pass; a tie at the lost game rezzes, F173 R1),
* replacing a threshold is F197's, in learned round 1 with F171 (Jeff 2026-12-03).
[lost]
// F173 review R1: where passing reads the lost game (a certain win, gotIn) and the rez reads no better, the rez is
[} else {]
score = 3; // Spin Doctor (Jeff): the Runner came anyway, so the same 2 cards cost it a run
[STOP_IMPORTANCE]
// The run-stopper thresholds every identity uses (registry debt; rez-build A), moved unchanged in untangle U8
[STOPPER_POLICY]
* The run-stopper policy (untangle U8), keyed by the card entry's cost (CardAI.stopper), in order: each step takes the
* is a card entry. LEO first (Jeff): worth it when the run would take more than the bioroid it trashes (leoGain above 0;
* plan.leoValue); then a hosted counter; then a tag removed to end the run (B-1001, F111, cleanup lane 6 brief C item 2:
* the Runner's walk reads it as a stop since R-D 2e, so the Corp uses it), before a card trashed to end the run (Event
* Horizon), the tag being the cheaper cost (C-S2); both only for a run that would take an agenda (SELF_TRASH_IMPORTANCE).
[archivesAgenda]
* An agenda in Archives, faceup or facedown (F185's Archives half, cleanup lane 6 brief C item 1): every card in Archives
* is stolen (7.2.3). pools.ts runLoss reads both piles the same way (brief B, C-S1).
[if]
// F195 (corp-cp-fix rev 1 C1): LEO's end is final only where the Runner can't get back in this turn: no click left, or
// delay a breach that still comes (xn859 T4: the Runner reruns the opened HQ), and LEO is kept
[if]
// F173 rev 2: a certain winning root set ends the game (10.3.1c): evaluate's sentinel
[leoEnd]
* F195 (corp-cp-fix item 1): the Corp's own stopper on the rez model's end board (rezModel.ts branch, a line that breaches
* a legal LEO use fires (leoGain above 0, its rev 1 C1 gate included), the branch is worth LEO's after-board; else undefined.
[springsOnAccess]
// ------------------------------------------------------------- Stage C5: a root card's rez on the Corp's own turn
// Moved from corpAI.ts (rezTimingBlocked, the structural half of rezValue, idleUpgrade, rezToUse, clickOnly,
// turnStartOnly) for corp/candidates.ts. The ranking's numbers for the rez's worth (econ + 1, ECON_SCALE times
// rezzedWorth) are gone: the candidate's play value (evaluate after the rez, less before) orders it.
[springsOnAccess]
* plan.clearinghouseRez (Phase 2 O4c): only access traps skip the rez on the Corp's turn; a Hostile asset that fires on
[turnStartOnly]
/** A Corp asset that pays when the Corp's turn begins, with nothing at the end of the turn before it (plan.turnStartRez). */
[if]
// The same for any asset whose payoff is "when your turn begins" (plan.turnStartRez)
[if]
// (Jeff) Spin Doctor: left unrezzed it may draw a run; rezzed in the action phase only when the cards are needed now
[if]
// (Jeff's bug report, 2026-10-31; plan.rezWhenUsed) a click-only asset is rezzed in the paid ability window just
[if]
// plan.clickMoneyRez (Jeff, 2026-11-04): money taken with a click is rezzed when a click is left to take it, or in the
[rezAllowed]
* its window (rezTimingBlocked); a click-only asset only when using it is then the Corp's next move (plan.rezToUse,
* `next` is the first candidate after the rez); never an agenda or an access trap (it waits for the access), a card
* the rez leaves keep (Jeff: set up in advance, never out of the ice's rez money; the ranking's rezReserve, now keep).
[return rezzedWorth(state, card, rezCost(state, car]
// Worth once rezzed, less the rez cost, above zero (the ranking's rezValue test, carried here: c0-rulings 16:00Z (3));
[best]
// A frame with the asset in the set (B1b: a frame's set is a value, never changed in place)
[if]
// it pays at once, and the Runner gets no turn to trash it full (plan.assetRezTiming)
[rezToUse]
/** Rezzing a click-only asset (plan.rezToUse): only when its ability is then the Corp's next move. */
```

## src/ai/corp/rezMoney.ts

```text
[RezMoney]
* (Step 4 Stage A, spec-step4-corp-core.md 1.5; registry row "rez money the Corp must keep").
*    the Corp's money unbounded: what it should keep, not what it has). Rezzed ice that holds costs 0. This is
*    afterLineFloor's definition, server by server (count inputs F1, moved here from countedScore.ts).
* restOfTurn (Stage D item 3, F1; item3-rez-money/design-answer.md): the same keep through the rest of the Runner's
* `except` on the next turn (the external review of 2026-11-19, bundle P fix 1, AI-SCORING-SHORT-DOUBLE-COUNT): lineKeep
* Since Stage C6 lineFloor returns `keep`; the placement rules (scoringShort, reservedForAgenda, centralIce's rez gate)
[rezMoney]
* serverHold) reads the same board as byServer (the review's AI-HOLD-RUNNER-TURN-ACTIVERUN, red team S3). The next turn's
[if]
// rezBudget ask it of the same boards many times over in one decision (Stage B5 decision time)
[keepFor]
* rezzed now, the Corp rezzing nothing more (the run sequence, brief 5.6; hold.ts owns it: reachQuestion and reachOrder,
[lineFloor]
* The credits a counted two-turn line must leave once it has scored (count inputs F1; afterLineFloor before Stage A):
* rezMoney's keep with the line's agenda out of the pools (the byServer sum before Stage C6). A staked server no set holds adds 0 and is
* counted in the diagnostics' scoreInTwo.unholdable. Measured alone -1.1 ± 0.7 (games=3, run 42918968349); with F2 at
* 10 games +0.2 ± 0.4 (run 42940051464 vs 42940033908).
[keep]
// Stage C6 (SB-TWO-FLOORS): one floor, the line reads keep as the placement rules do; floorLog counts the states where
// keep and the byServer sum differ
[floorLog]
/** Stage C6 log: lineFloor's keep against the byServer sum it read before (scripts/stage-c/floor-log.ts). */
[lineKeep]
* The credits the Corp keeps under a counted line (keepFloor before Stage C6, moved here from corp/placement.ts): the
* (scoringShort asks serverHold of it with the money less this keep: its own rez counted once, bundle P fix 1).
```

## src/ai/corpAI.ts

```text
[HeuristicOptions]
* The Corp agent (Step 4 Stage C, spec-step4-corp-core.md 2.1): a shell over the pipeline (corp/core.ts corpDecide), the
* order of ordinary moves (corp/candidates.ts) and the turn planner as its look-ahead. It holds no rule and no number; the
* hand-set move ranking that lived here is deleted. It stays outside corp/ because the turn planner and the Runner reply
[pass]
// F136 (ruling-phase-a rev 2): a dead purge in the intake gives its place to the pass (corp/candidates.ts purgePass)
[registerCorpPorts]
// The Corp owners the valuation layer and prompts.ts read (Stage B review R8): one registration, as the Corp agent loads
[runStands,]
// Stage D item 1 follow-up 3: the run term in prompts.ts (the hold owner's run stand with its key; the let-in loss)
```

## src/ai/corpPorts.ts

```text
[CorpPorts]
* The one seam where the valuation layer and prompts.ts read Corp owners (Stage B review R8): readers of the owners, not
* keep and holdingRezIds: corp/rezMoney.ts. perfectRecallTarget went with Perfect Recall's prompt block (untangle U-M
* commit 1; corp/rez.ts reads it directly), freeInstallTarget with Synapse Global's (U-M commit 5: the chain answers).
* it); runLoss: what letting the Runner in takes (corp/pools.ts). Both for prompts.ts's run term (Stage D item 1 follow-up 3).
```

## src/ai/counterValues.ts

```text
[PAID_OUT]
* Value model step 3 (docs/ai-value-model-plan.md): a counter is worth
* what it does on the card it sits on (Jeff), never a flat rate for its
* against the board it is on now. Cards not listed keep the step-1 rates.
[trojanHostWorth]
* the one owner of a host's worth (B3b, brief runner-rework/briefs/b3-prompt-view.md rev 2, S3 and S4; issue #68). The
[counterWorth]
/** Worth of one counter of `type` on `card` (either side prices it the same since plan.counterEffects was folded). Owner of a counter (registry). */
```

## src/ai/diagnostics.ts

```text
[Diagnostics]
* Diagnostics sink (audit Step 3 group B, AI-STATS-IN-SRC). Measurement scripts and tests install one sink in the pricing
* context. Every counter and hook the AI used to keep in module objects (scoreInTwoStats, threatStats, plannerStats, ...)
* is written into it. With no sink installed, which is default play, each site costs one undefined check.
[scoreInTwo]
/** corp/placement.ts scoreInTwoPick and corp/rezMoney.ts lineFloor: two-turn agenda lines begun, stepped, dropped, finished (the veto's count went with it, untangle U-M commit 2). */
[planner]
* dead purge's intake place, and picked; untangle U1w `capped`: Corp look-ahead decisions the work cap stopped.
[onWork]
/** Untangle U1w: a Corp look-ahead decision's work (turnPlanner.ts decisionWork's unit) and whether the work cap stopped it. */
```

## src/ai/effectValues.ts

```text
[PACE]
* The every-card audit's last 31 cards (Jeff, 2026-10-28): assets, upgrades
* and Runner rig cards whose worth was a hand-set number, now worked out in
* the model's units (credits) from what each card does: credits, cards and
* set's file in src/ai/cards/ (2026-11-03); the shared pieces stay here.
[PACE]
* not guesses (Jeff, 2026-10-28): runs, shares, success, agenda events and
* rezzes from scripts/pace.ts (re-measured with Vantage Point: 1,980 games over
* every deck at 974c6b6, 27,128 Runner turns; before, 2,210 games at b72eb3d);
[conduitRdShare]
/** Share of runs on R&D while Conduit is installed (844 runs measured, 2026-10-28). */
[VIRUS_WAIT]
* at risk of a purge (Jeff, 2026-10-28: Fermenter was overvalued without it).
[conduitCounterWorth]
* Conduit (Jeff, 2026-10-28): each counter is one more card accessed on
[seen]
// code and count (certainHandCards, as oracle.ts corpSeenGrip reads it with the oracles off; B4a ruling 6; read here
[risk]
// A Runner card at the untagged rate, tagged or not (F108, 2026-11-25): what a tag puts at risk is the tag clock's (tagsWorth)
[LOCKDOWN]
* Run openness (Jeff, 2026-10-28; plan.runOpenness): cards that pay off on
[server]
state = laterTurns(state); // R-D 2c c1b: a standing input, read on the Runner's next turn (one rezBudget per board)
[ownIce]
* plan.ownIceKnown (bug reports #39 and #41, Jeff's Runner test games 7 and 9, 2026-11-09; Corp only): the Corp prices its
* doesn't cover stays unrezzed and is passed (6.9.2c). (Moved here from reach.ts knownIce, its one live reader, when
* plan.reach and its K2/K3 pieces were deleted in audit Step 3.)
[credits -= iceCreditNeed(state, ice);]
// Ice that can't end the run (Doomscroll) doesn't stop a Runner who can take what it does (Jeff, 2026-10-30)
[STEAL]
* turn (plan.stealOdds, Jeff 2026-10-28). Measured with scripts/steal-odds.ts:
* raises first). Re-measured 2026-10-29 at 8e09d10 (12,100 agenda turns):
* the Runner AI now steals about half as often as the first measure (0.84,
* 2 income) said (1/1 rezzed: 10% stolen, predicted 21%), so 0.45 and no
* income. Open remotes stay a sure steal (plan.openSteal; 86% measured).
[server]
state = laterTurns(state); // R-D 2c c1b (red team S2): the Runner's next turn, the clicks it will have (not this turn's)
[if]
// Jeff: nothing stops the Runner checking an open remote, so an agenda there is as good as stolen (plan.openSteal)
[agendaOdds]
* An unseen Corp card's agenda odds, as `viewer` sees it (untangle U5 V1, rev 1 S2: the viewer is passed, never read from
* the pricing frame), over that viewer's one hidden-card pool (hiddenPool.ts centralOdds): the Runner's is HQ, R&D,
* 1.12.3), so installed ice and open root cards are out of the count (V1-5, arm Ab: plan.unseenOdds's shape, its switch
* deleted); the Corp's is its R&D (V1-3). `unseen`: the count the odds divide by, which the trap share of a central access
* divides by too (runs.ts centralTraps, R-181). Points and steal damage are the decklist's (deckAgendas; rev 1 S3). Only
[accessWorth]
* Worth to the Runner of one more random access in `zone`, as `viewer` sees it (untangle U5 V1, rev 1 S1): the agenda odds
[lifeGrip]
* first). plan.drawBackLife (Jeff, 2026-11-04: the Runner hoarded Sure Gamble): on the Runner's own turn, outside a run,
* count of them); free draws there made every click spent cost life (a click for a credit at 2 cards scored -5.8).
[damageThreat]
* The Corp's damage threat (the damage clock, Jeff 2026-10-28): the biggest
[skipIce]
// plan.corpTurnDamage (Jeff, 2026-11-06, his Teia game: the Runner held Sure Gamble at 7 credits): on the Corp's turn
// the clock left after the Runner's turn counts the Corp's other cards only. With ice, Attini, Boto, Cloud Eater and
// Empiricist made a 3-damage threat out of a fifth of the deck: playing Sure Gamble from 4 cards cost 6 of flatline odds.
[own]
// plan.corpTurnDamageOwn: on the Corp's turn only damage the Corp deals itself (see ownTurnHit)
[ownTurnDamage]
* plan.corpTurnDamageOwn (bug report #44, Jeff's Runner test game 12, 2026-11-09): the damage a card can deal on the Corp's
* Runner's runs; Orbital Superiority's 4 meat only while the Runner is tagged), else from its text. Counted from the text,
* Urtica Cipher and an untagged Runner's Orbital Superiority made a 4-damage burst: a Runner left on 1 card in grip was
* worth 33 points of flatline to the Corp.
[cost]
// A rezzed card's rez cost is paid already (plan.rezPaid; Gemini audit, 2026-11-01: rezzedWorth took it off twice)
[rezzedWorth]
* What replaced the old value hacks (Jeff, 2026-10-28; the hacks were deleted 2026-11-06).
* Each returns credits.
[spent]
// plan.spareLastClick: with no click left the Runner can't run again this turn, so cards over its hand size are
[already reads the lower limit). Owner of]
/** Worth of a hand slot already lost to core damage (plan.flatRates.coreDamage; the damage clock already reads the lower limit). Owner of registry V19. */
[muWorth]
* Worth of the memory a card adds (plan.muNeed): MU, and as much again while
```

## src/ai/evaluate.ts

```text
[digValue]
* Extra worth of drawing a card (plan.dig, Jeff): for each problem the hand
* The Corp's half is read by the Spin Doctor rez-timing rule (corp/rez.ts). The Runner's half is an L-48 debt (R-C2
* Part 3 F6, plan.runnerDebts.dig, read in runnerAI.ts scoreMain's draw): it covers for the grip's draw value below the
[profiled]
// A breaker is worth its coverage above (plan.flatRates.breakers: no flat extra for having one). A card that pays out money
[value += (profiled ? 0 : countersWorth(state, card]
// Counters by what they do on this card (step 3), or the step-1 rates
[hosted]
// Bling, Madani (playsHosted): cards to play later, worth what they would be in the grip (plan.flatRates.hosted); Madani's
// install takes no click, so its programs keep the click they will save (plan.madaniClick). Another host's (Read-Write Share's
// facedown cards, R-C1 CP2 O) are worth nothing here, nor Corp cards hosted on Detente (Detente's own value covers them)
[corpCardValue]
* Runner trashes it (RUNNER-ASSET-TRASH; Stage D's D9 reads the default, the expected worth). Owner of a Corp card's
[hiddenCardOdds]
* pool (hiddenPool.ts, untangle U5 V1; the Runner's: the decklist less everything public and what the engine's marks hold
[agendaWorth]
* An installed agenda (Jeff, 2026-10-28): its points on
[budget]
/** The Corp's clicks and credits left for this agenda this turn, once others on the board have theirs (plan.agendaBudget). */
[openNew]
// Jeff's open-remote rule (2026-10-29, plan.openSteal): an agenda going into a new remote with no ice (no server yet,
[runnerTurns]
// Agenda tempo (Jeff, 2026-10-28): the Runner turns until the Corp has the clicks to finish it (installing from hand is one more),
// plan.agendaCredits (Jeff's bug report, 2026-10-31): each advancement costs a credit (rule 5.2.6 basic actions: [click], 1[credit]: advance), so a Corp short of
[click]
// plan.agendaClicks (Jeff's Corp game 2, bug report #18): the clicks still needed are clicks a later turn can't spend
// building; priced at the flat click rate, building now and scoring next turn always beat scoring now and building next
[archivedAgendaLoss]
* An agenda in Archives (Jeff, 2026-10-28): a breach of Archives turns its
* by the odds of a successful Archives run (as often as the Runner runs
* Archives, scripts/pace.ts; plan.measuredNov6: as often as it breaches an Archives
* that holds facedown cards) on one of the turns left.
[perTurn]
// plan.measuredNov6: the breach rate measured on turns that start with facedown cards in Archives
// The measured breach rate, not the Runner's scorer: it prices a facedown Archives card as one the Corp rarely chose to
// discard (runs.ts ARCHIVES_CHOSEN_ODDS), so the threat model (deleted 2026-11-16) read Archives as almost never run (0.10
// on Jeff's games against 0.31 breached): read as safety, the Corp would discard agendas into the Runner AI's blind
// spot, the first thing a person checks
[agendaBudgets]
* One turn's clicks and credits are shared by the agendas on the board (Jeff's bug report, 2026-10-31;
* plan.agendaBudget): on the Corp's turn, the agendas it can finish are given the clicks and credits
* they need, nearest to scored first, and the rest get what is left. Each agenda used to count on all
* of them, so two agendas both looked scored this turn and every other play (Petty Cash, which must
* be the turn's first action) looked like it threw a score away.
[agenda]
// B4b (d), R-99: no agenda share where the root allows none (runnerRootKinds: 3.6.1, 3.2.1, 3.3.1)
[tagsWorth]
* The tag clock (Jeff, 2026-10-28; plan.tagClock): what tags on the Runner
* Enters evaluate once (the Runner's strength); no other reader discounts a Runner card for a tag (F108, 2026-11-25).
[runner]
// plan.tagNoClear (Gemini audit, 2026-11-01): a Runner that can't clear before the Corp's next turn (the Corp's turn
[corpTurn]
// plan.tagTrashNow (Jeff, 2026-11-04): on the Corp's turn, this turn's loss is what its trash action takes, and the
// action is scored by that; counted in the tag as well, keeping the tag looked as good as using it, so the Corp
// never trashed. Only the turns after count (the Runner may keep the tag through its turn). Tags priced as if
[cost]
// change for the click and the credits is not read; registry). N1 (ruling 3, the ai-hold-reentry precedent): inside an
[share]
// ai-honest-runner-view (valuation audit VAL-RUNNER-TAG-POOL): the Runner's one hidden-card pool (hiddenPool.ts, untangle
// U5 V1), facedown Archives included, so the share doesn't tell where an unseen punisher went
[tagPunisher]
* views differ (Runner rework coordinator, 2026-11-27). A punisher is a card whose entry states a tag use the clock counts
* (CardAI tagUse, F119; never the ifTagged synergy flag). F119-S translated today's set into the entries (the flag's set:
[corp.scoreArea.reduce((n, a) => n + countersWorth(]
// No tag line: the Runner's side holds the clock, once (F108, 2026-11-25; a Corp line read each tag twice in evaluate)
[evalCalls]
* Untangle U1w (brief u1w-work-cap.md rev 2, item 4): evaluate's entries, counted before any value cache (a hit and a
[loss]
// Jeff, 2026-10-28: what the card adds once played, before its click (at least the hand floor); an agenda let go goes
// to Archives, where the Runner likely steals it. (The old flat keep table, plan.keepByModel off, deleted 2026-11-06.)
[return value + boardPlansWorth(state, 'r]
// Combos in play (Knickknack burning Principia, Baker on stealth credits): plan.cardPlans
[AGENDA_CLICK]
/** What a Corp click spent advancing could have built instead (plan.agendaClicks). Owner of a Corp click spent advancing (registry V16). */
[agendaRunnerTurns]
* The Runner turns an agenda waits before the Corp has the clicks (and the credits, a click each short: plan.agendaCredits)
[short]
// Clicks to finish it now: an advance each, and a click for each credit it is short (plan.agendaCredits)
[reached]
// plan.heldMoney: the money operation moneyReach puts on the Corp's credit slide is worth its credits there, not
[usableIce]
// plan.digPastLimit: ice too dear to rez soon (its cost past the credits and a turn's clicks) is no answer either
[DRAWN_CARD]
/** Worth of a card in hand beyond the first three, up to the limit (plan.drawValue). */
```

## src/ai/freeRez.ts

```text
[SEND_A_MESSAGE]
* Free rezzes the Corp can count on (plan.freeRez, Jeff 2026-10-31: "cheat
* out" expensive ice). "Rez 1 installed piece of ice, ignoring all costs"
```

## src/ai/handValues.ts

```text
[SOON]
* Cards in hand by what they do (Jeff, 2026-10-28; plan.handByCard). A card
[inDecision]
* Runs `fn` as `side`'s decision on `state` (R-B B1b: one frame per decision, made where the decision enters): what it
[unseenKey]
* The key part of a cached value that reads what the deciding AI knows of HQ (F117 D1c, ruling 1): the ids of the
[drawMoney]
* worked out once per board (memo). The Corp, its credits on the board, as 'now' (the Corp side's ruling,
* 2026-11-25): its 'later' rows keep their class as plumbing, with today's money; its own form is R-14q's.
[money]
// plan.drawWorthCredits (code audit, 2026-11-06): and the side's credits, which decide what each card would cost to play
// (heldWorth's SOON): without them the average from the turn's first credit count was used all turn, and in look-aheads
// that spend or gain money (found as a test that passed alone and failed after another, tests/brokeCorp.test.ts)
[ownHandValue]
* first over the limit as a filter (Jeff), the rest nothing. The first few
[clickWorth]
* A click priced by the best plays in hand (Jeff, 2026-10-28; plan.clickByPlay):
* at least a credit (1 on the credit slide, Jeff's floor), usually more.
[total]
const repeatable = Math.max(1, logValue('cardDrawn', 'clickWorth drawWorth', state, side === actingSide() ? cardRate(state, side, 'now') : drawWorth(state, side, 'now'), side)); // V-B B1: the decider's own deck through cardRate (ruling 8)
[sum]
// average (plan.drawWorthCredits): a line that spends its money down sees its draws worth less. Only the
[reach]
// plan.heldMoney: the money operation moneyReach already puts on the Corp's credit slide isn't counted again in HQ
```

## src/ai/hiddenPool.ts

```text
[HiddenPool]
* Owner of the Corp's hidden-card pool, per viewer (untangle U5 V1, brief untangle/briefs/u5-v1-one-pool.md rev 1; the
* count untangle/u5/step0-report.md; registry row "The Corp's hidden-card pool"). Every reader that asks "what could an
* The viewer is always passed by the reader (rev 1 S2): a Runner-view reader, and the Corp's models of the Runner
[onePool]
* A function of the board alone: no pricing frame in the key (rev 1 S2).
[centralBase]
* The unseen central cards (F177, cleanup lane 6 brief A rev 1): the pool less its facedown installed ice. The hidden ice
```

## src/ai/iceValues.ts

```text
[ICE_STOP]
* Value model step 5 (docs/ai-value-model-plan.md): ice priced in credits,
* as what it costs the Runner to get past it with the rig they have (Jeff),
* stop. Unrezzed ice counts only while the Corp can pay to rez it (Jeff's
* rule), and the Runner, who can't see it, values it by the odds.
[RUNNER_TURN_INCOME]
/** Credits a Runner raises in a turn, for iceStopRunner (a named guess: 4 clicks at a credit each). */
[iceStop]
* Most a piece of ice is worth: what a full stop counts as. plan.iceStopRunner (Jeff, 2026-10-31: "why have
* a cap at all?"): past what this Runner can raise in about two turns, more cost buys nothing, so the cap is
[stopCredits]
* plan.iceStopAnchor (Jeff, 2026-11-05, thread "Find why AI card valuation misses cards"): the cap
* reads the Runner's credits as they were when the deciding AI started its decision, not in each
* position it looks at. Otherwise every credit the Runner gains raised each ice it can't break by a
* credit too, so Sure Gamble scored below clicking for a credit (and spending looked like a gain).
[limit]
// The grip cap (Jeff's Teia game, 2026-11-06: VRcation beat Sure Gamble because drawing to 7 cards halved what
// Empiricist's damage looked worth): the grip the ice will face on later turns is at most the hand size (rule 1.7.2b:
[state]
// R-216 (R-D 2b item 7): the ice protects on later turns, so its break price reads the board as they see it
[protects]
* plan.iceProtects (install-worth side check, AI Coordinator addendum 2026-11-08; Corp view only): ice is worth what it
* server's stake supports: the stake over the summed break costs of the server's ice, at most 1, at least ICE_UNGUARDED.
* At Jeff's positions an ice on any server read 0.2 to 2 agenda points (1 point = 8) whatever sat behind it, and one ice
* install outscored one advance (install-worth/report.md). Rules: a successful run breaches the attacked server and
[else if (!isTrap(card.cardCode)) stake += Math.max]
// Skunkworks' tax, an asset's trash risk behind ice), which reads this stake, a value loop (review 2 batch: 639 games)
[rezBudget]
* The rez budget (structural review item 2 follow-up, 2026-11-06): each unrezzed ice was counted rezzable when the
* Corp's credits covered its own rez cost, so 3 credits "protected" a 3-credit Palisade on a remote and a 3-credit
* Whitespace on HQ at once, and spending them cost both shares (3 credits to 0 priced at about 19, more than a 2-point
* steal). Now the unrezzed ice draws its rez costs from one pool, best stop first (what it would cost the Runner once
* REZ_NEXT_SHARE, the rest nothing. plan.freeRez: ice a coming free rez pays for (Send a Message, Unleash) is covered
[ice]
// once per decision served one board's answer to another (Stage D call-order fix, ai-rez-stops)
[if]
// Stage B5: as the Corp prices it, the ice of the owner's holding rezzes (rez money's
[iceTypeFlags]
/** Which of ICE_TYPES a card's printed keywords name (static card data, so kept by card code: iceTypeOdds is asked on every board, planner speed 2026-11-12). */
[laterTurns]
* R-216 (R-D 2b item 7) and R-162 (R-D 2c c1): the board as the Corp's ice meets it on later turns, the Runner's next turn,
* 5.7.2a) is iceWorthOf's own (plan.iceGripCap), not repeated here. Only on the Runner's turn: the Corp's turn keeps its boards (tracker F191). One board per board
```

## src/ai/incomeLine.ts

```text
[worth]
* Money step 5a, M1 (spec-money-generation.md; M0: econ operations sat playable in HQ 5.34 op-turns a game). The
* counted pick for an econ operation that nets credits (rule 5.2.6: playing an operation is a Corp action, a click).
* the Corp's own pick. Measured and not kept: econ abilities the same way
* (never fired: the Corp never clicks for a credit while one is legal, run 43168471217), the operation ordered around
* the Corp's own pick (-1.8 ± 2.1, run 43175743297), and only in place of a click for a credit or a draw (+0.9 ± 1.5,
* run 43175972281).
[protectsAgenda]
* Untangle U-M E1 (tracker F156; red team findings 8, 9; rule 8.5.6a): the action protects an installed agenda: it
[if]
// Untangle U-M E1: nor the click that protects an installed agenda (ice or a card on its server, a rez there, an ice advance)
```

## src/ai/nextTurnMoney.ts

```text
[TurnFrom]
* The money a side has on its next turn (R-14h, brief runner-rework/briefs/r14h-last-credits-fix.md commit 1): moved here
* from corp/hold.ts (the Runner's: TurnFrom, nextTurn, hosted, counterCredits, runnerEarnings) and corp/lines.ts (the
* Corp's: knownIncome, nextClicks, nextTurnCredits), bodies unchanged, so the valuation layer can read the same owners
[TurnFrom]
* Where a turn's walk starts (Stage D item 3, F1). The Runner's next turn (`rest` false): its turn begins (5.7.1: the
[runnerEarnings]
* earning and the rest (brief 5.3) and reads this for both. From the rest of a turn (`from.rest`): k = 0 .. its clicks left,
```

## src/ai/oracle.ts

```text
[corpSeenGrip]
* Measurement oracles (tuning pass round 2, phase 1: /mnt/project-files/netrunner-ai/tuning-pass/spec-round2.md).
[corpSeenGrip]
* played-out Runner reply only (Phase 2 K0: where the grip's worth flows). The stack and its order stay hidden either way.
[return new Set(certainHandCards(state, 'runner').m]
// B4a (brief ruling 6): the grip cards the Corp surely knows are there, by code and count (10.2.2b, 1.12.3)
[OraclePlayout]
* itself, because a new import edge changes the AI modules' load order, and play depended on that order (hand-off
* identical check 2026-11-08: 39 of 221 deals moved with every oracle off). Unset, the oracle answers nothing.
[oracleSteal]
* plan.oracle.safestRemote (spec-round2.md oracle 2: Jeff's "put it somewhere safe" measured): the Runner's chance to
[THINK]
* plan.oracle.think (AI Coordinator 2026-11-08: the "think harder" ceiling): the same knowledge, more search. The
[runnerNextTurn]
* differs, and only Normal batches were run); the Corp answers its rez windows and prompts with the rule-based Corp. Null when the engine refuses the position (a look-ahead's hand-built board).
```

## src/ai/payoutRisk.ts

```text
[PAYOUT_RISK]
* plan.payoutRisk (Jeff, 2026-10-28): money that arrives on its own when the
* the AI cashes it rather than banking it (the step 3 Smartware lesson);
[wait]
* A credit that comes a turn later, or a few at a time, is worth this much now (step 4): the Runner may trash the
* card first. The one 0.85 for payouts, paid-out counters and Petty Cash's replay (code audit cleanup, 2026-11-06).
[corpBare]
/** A Corp card that is not an asset trashed by the Runner, per turn (a guess, until Stage V-C measures one). */
[moneyIced]
* turns behind ice, 26.8% of 6,507 bare (the guesses were 0.03 and corpBare).
[runnerUntagged]
/** A Runner card, tagged or not (the tagged 0.25 deleted, F108 2026-11-25: a tag's loss is the tag clock's, tagsWorth). */
```

## src/ai/pricing.ts

```text
[Plan]
* The pricing context (structural review item 6, Fable 2026-11-07): what a
* R-B B1b (brief runner-rework/briefs/b1b-pricing-context.md rev 1a): the context is a chain of FRAMES. A frame is
[current]
/** The current frame: the one module-level variable of the context (B1b bar 3). */
[FrameKeys]
* The frame's value-relevant fields as strings, for caches: the one owner of "the part of the context a value reads"
* (B1b, the Corp side's condition 3). Worked out once per frame (a frame is never written) and kept in a WeakMap, not on
[id]
/** The decision's board id and the Runner's credits as it started (plan.iceStopAnchor: iceValues.ts stopCredits). */
[leaves]
* The planner leaves being priced (plan.plannerHand): each prices its side's hand card by card, whatever
* plan.handByCard says (leafHandByCard). A list, not one side: a leaf can open a decision that has its own
[decisionSeed]
/** The planner's per-decision seed for its playouts (turnPlanner.ts, plan.plannerSeed), or null. */
```

## src/ai/prompts.ts

```text
[run]
// R-C1 W2 reader 3 (Rev 1 S4a): in a run, on the walk's readers, the board less corpBoardValue's ice terms, the walk's
[made]
// R-171 (R-D 3a c4, brief rev 1): an answer that begins a run (Alarm Clock's "run HQ?", Trick Shot's and Aircheck's
// board's terms as they stand with no run under way (S3: lifeGrip's in-run guard was the only part of the board that
// moved); a run worth at most NOTHING (reader 1's rule, runs.ts) is no answer, so the decline wins
[dmg]
// W2 bar 6: the cards the answer's board lost by chance are priced by the walk's damage mark (walkDamage, runRest's `lost`)
[breaching]
// access keeps 0.8 (the old in-run weight, as before untangle U1c: the fenced path that also read it is gone)
[walkBoardTerms]
* Rev 1 S4a: the Runner's board terms for an in-run answer on the walk's readers, evaluate less corpBoardValue's ice
[walkDamage]
* W2 bar 6 (the Runner rework ruling, 22:08Z; RULE-ONE-OWNER, tracker F121's in-run half): a card an in-run answer's
[arrivalTerms]
* F117 / R-93 D2 (brief netrunner-ai/f117-deck-arrivals/design-brief.md rev 2; addendum-departures.md): the hand terms of
* keep base's term, the count and the half keep (the departures red team, ruled 09:32Z: the damage's own owner is
* damageWorth, tracker F121), on the scored board exactly as base prices them (ruling "Time per kind and the chance
* averaging", 15:45Z: the board's read of which cards the simulated RNG took is older than F117, R-C1's R-111).
[was]
// stay in the before sum, priced on the scored board as base prices them (ruling "Time per kind and the chance
// averaging": the simulated RNG's read is older than F117, R-C1's R-111)
[ownHandBefore]
* The owner's price of the hand before a prompt's answers, once per prompt state and frame (departures red team finding 10),
[seenArrivals]
* search; a side knows its own card. A look inside a playout makes nothing seen (ruling, rev 2 point 3: AU Co.'s
* looked-at cards are a named debt, an under-read).
[if]
// (Jeff) a Corp hand needs ice it can rez early (on 5 credits, with a credit to spare), not just any ice
[runEventOptions]
* Baker, Eru...): each card's `run` entry in src/ai/cards/ (2026-11-05, moved from a switch here so a
* card's worth and its run live in one place; tests/useAudit.test.ts checks every run card has one).
[return e?.runFacts?.redirect ? { ...options, redir]
// R-211 (R-D 2c-2): the card's redirect at the approach, a fact of its entry
[return legal ?? chosen;]
// No legal answer listed at all: today's answer stands (X-04c, counted as noLegal), as before the net
[ChainWork]
* F117 D3 (ruling 4): the chained work under one answered prompt is a total, `left` scored answers shared by every chain
[CHAIN_BUDGET]
* The budget of chained work per answered prompt (F117 D3, ruling 4): a bound on work, not a value (as the settle's
* SETTLE_DEPTH). Its size is the brief's lead, 150, kept after step 0 item 5 counted it (the scored answers per answered
* prompt, 331 deals): every real prompt fits (max 135), and 10 nested chains in rankings and playouts go past it
[byChance]
* F117 departures, the chance ones (the Runner rework coordinator's condition 1, ruled 2026-11-27 09:15Z; the departures
* red team, ruled 09:32Z): a card that left the side's own hand on the scored board that no answer of the side named,
* engine's RNG took, as base reads it: R-C1's R-111, `RULE-HIDDEN-INFO`).
[if]
// (plan.corpDebts.cohortTrash, untangle U-M): the chain stops at the HQ pick, before the credits and the draw
[if]
// Synapse Global's pick (untangle U-M D7): the chain's, with the agendas left out before scoring. The reveal's price is
// hidden information the score cannot see (L-48, Blind: the Runner knowing an installed agenda's identity and server;
// bug report #13). The server step that follows is the chain's too.
[servers]
// R-C1 CP2 O (A3): the breach order is the chain's (each order priced on the honest view, facedown cards read as the
// R-C1 CP2 O (A2): the Runner's discard is the chain's (each answer priced, its hand terms); the Corp's too since untangle U-M D12
[servers]
// A run event's server (reader 1: the best alone, C6, through runnerPorts). R-C2 Part 2a step 0 (red team S4): the run is
[access]
// R-D 2c c3 (game #54): a breachAccess card's prompt (Devadatta Drone) on the walk's price (runs.ts breachAccesses): "use"
// iff one more access of the breached server (runs.ts breachedServer, the one read since R-D 2g; red team M4) beats the counter it spends (7.3.5b)
[if]
// The Runner's per-card answers (B3 commit 1): each Runner card's entry (src/ai/cards, `promptAnswer`), read here in the
// chain's order; an entry with no answer leaves the prompt to the rest of the chain. Untangle U1c commit 2: the five
// hooks that priced the run itself (Baker, Knickknack O'Brian, Window of Opportunity, Lobisomem, Botulus; reader 3's
// S3) are gone with the fenced path: their prompts come up only in a run before its breach, where the walk answers
// (runner/inRun.ts walkPromptStep, or the chain below with each answer priced by the walk's term, scoreOutcome)
[if]
// The Holo Man (Jeff's Corp game 1, bug report #17: the AI moved it off the remote holding Offworld Office, so it
// never advanced it): it goes where its 3 counters do most, the server with the agenda they bring closest to scored
// (one they finish counts its points), and stays put when no server has one (the board score had no sense of it)
[if]
// departures counted; I83 Corp review C1): a card seen before an unseen departure that could have been it is not known.
[if]
// untangle U-M D20): a placed trap counter's worth (placedCounterWorth), which the board value does not hold
[if]
// Shuffling the Corp's own Archives cards into R&D (Jeff, AI Coordinator 2026-11-15): the board score cannot tell which card
[if]
// A discard with more answers than the chain prices (R-C1 CP2 O review R1: 10 cards down to 5 has 252, so the list's
// tail was never priced): build it one card at a time, either side's (untangle U-M D12). Under the cap every answer is priced, below.
[if]
// R-D 2a commit 2 (R-188, R-153): the Runner's trash at an access (no alternatives) and its additional cost to steal are
[followChain]
* good ability doesn't look like a loss on its own (plan.promptChains).
* An identity's prompts follow any next prompt of the same instance, as before (following every card's chain made AI
* games about 4x slower). F117 D3, the narrow test: any other card's prompt is followed when the next prompt is for the
[runAfters]
* The run under way (Stage D item 1 follow-up 3, found-list row 13; followup3-run-answers/design-answer.md). A Corp
* out (the Runner's branch has runRestWorth; the Corp's had no run term): Ballista's "trash 1 installed program or end
[stopperStats]
* F171a (brief untangle/briefs/f171-stopper-cost-priced.md, rev 1): a Corp prompt from a card with a `stopper` entry
* (U8; Anoetic Void) asks first and takes its cost in a later step of the same card, so the stopper answer's one-step board
* depth 0, the inner answer charged at depth 1 (not a wider followChain: F117 ruling 3). Found by its board, never by
* option id (B3); scored with the cost step's prompt and answer so its cards are named (B1). Undefined, today's score,
[rigMove]
* The run term's correction (V-C item 1, Jeff 2026-11-19; registry V5 and V22, DEBT): a board on which Runner programs
[freeRezSaving]
* plan.freeRez: an answer that rezzes ice ignoring all costs (Send a Message,
[if]
// the cards drawn count for nothing: plan.blindDraws hides cards from R&D.)
[drawn]
// Cards that came from the deck are unknown until drawn: only the cards that left the hand count (plan.blindDraws)
```

## src/ai/rezModel.ts

```text
[modelRezGain]
* The rez model (structural review item 2, Jeff approved 2026-11-06; plan.modelRez until 2026-12-03): what rezzing the
* rezToll and the old importance table fall out: breakable ice off an agenda server only earns its toll.
* Not priced (review, 2026-11-06): inner ice rezzed in the playout is flipped by hand, so its on-rez effects (Ping's
[walked]
// Untangle U7b: with no unrezzed ice further in, the walk's reading of the rest of the run (rezReading); elsewhere, and
// where the walk refuses a branch, today's reading below (brief rev 1 R1; tracker F168 owns joining the two)
[runBypassed]
* Clock, the rig's bypass cards and their counters: all public, runs.ts bypassesAhead; 6.5.8a). Part A of spec
* jeff-games-48-50, folded 2026-11-13 (plan.bypassHold).
[if]
// Past the attacked server's ice: the breach is at the server the run breaches (stakeServer, F169 review R1: Maintenance
[gotIn]
* The board after the Runner gets into the server `at` (the server the run breaches: stakeServer, or U7b's line's `breachAs`; every caller names it) with `spare` credits for trash costs, Corp view: agendas in
[if]
// F173 (rev 2, S2): a root set that wins ends the game (10.3.1c). Certain (stealable: certainWin) is the lost game, on
[RezReading]
* Untangle U7b (brief untangle/briefs/u7b-rez-reads-walk.md rev 1; count untangle/u7b/step0-report.md, run 46807112712):
* the rest of the run read by the walk, at an approach-ice window with no unrezzed ice further in (R1; elsewhere today's
* (tallied). Named debts (R2): the Corp-side subroutine effects the line carries as labels (Ansel's, Brân's installs) are
* not on the end board. F195 (corp-cp-fix item 1): a line that breaches the attacked server meets the Corp's own stopper
[leo]
// stays the walk's (rev 1 C5): only the value is the stopper's
[rezEndBoard]
/** The end board at the approach to the server (rev 1 C3), a new object: the Corp's paid-ability window there (6.9.4g). Exported for its pin. */
```

## src/ai/runner/cardCredits.ts

```text
[CardPayer]
* R-C1 CP2 R-146 (brief briefs/rc1-cp2-r146-card-credits.md rev 1 S5, ruling 15:10Z and addendum 15:15Z; trace
* r-c1/cp2/r146/trace.md): the one owner of which card's credits a run's hosted and stealth spend comes off, and of what
* those credits are worth. The walk carries sums (WalkState.hosted, .stealth); this turns a sum spent into the cards it
```

## src/ai/runner/core.ts

```text
[RunnerPick]
* R-B B1 (runner-rework briefs/b1-core.md rev 1): the Runner's order of questions, one function for every caller, as
* stay methods of the agent and are reached through the context's callbacks; the decision during a run is runner/run.ts's
* (R-B B2), the same for every caller. Nothing here prices anything.
*                  make-room installs; nothing the last ranking left is read: R-C2 Part 3 F4 and F6 deleted its
*                  holders); the best above minus infinity, noted, or null.
* Runner's chooseAction) run inside asSide('runner'); the ranking does not enter it itself (red team finding 4).
* No field repeats a field of pricing.ts's context (side, frozen, decisionSeed, known, anchor): those are B1b's.
[view]
* read by B3's prompt answer; until then the handle of table (a) in tests/runnerCore.test.ts (R-B B2, red team finding 3).
[noteCounted]
/** Whether the counted pick is noted in the loop guard (the agent: yes; the Hard Runner: no, as before B1). */
[if]
// R-C1 W2 reader 3: a prompt in a run, the walk's step for it (runner/inRun.ts), else the prompt's answer (prompts.ts,
// which prices each answer's board by the walk there, S4a)
[if]
// R-C1 W2 reader 2: the walk's next step (runner/inRun.ts), else, where the walk refuses or has no step, today's
// in-run path (runner/run.ts runAction: both Runners' fallback since untangle U1c, tracker F142)
```

## src/ai/runner/inRun.ts

```text
[export { accessPurse } from './walkWorth';]
/** R-D 2a: the access board's purse (runner/walkWorth.ts accessPurse), read by the access decision through runnerPorts. */
[DEPTH]
* R-C1 W2 commit 2, readers 2 and 3 (brief rc1-w2-readers-move.md 4.3; Rev 1 S4a, M1): the Runner's decisions inside a
* run read the walk, for every Runner (deciding, rollout and the Corp's reply since untangle U1c; the fenced path,
* tracker R-140, is gone). Where the walk refuses or its step has no legal action, runner/run.ts runAction answers (both
*                  line's first step through W1's translator (runner/walkTranslate.ts); undefined (runAction answers) when
*   runRest        reader 3's run term (S4a): what the rest of the run is worth from the board a prompt's answer leaves.
*                  The walk's worth where it asks; at a position it does not ask (a prompt open, a resolution under way:
*                  M1), each answer of that prompt simulated, the engine resolving the rest, and the walk asked from the
*                  breach begun is the breach's term (runs.ts runRestWorth with no ice ahead, at full weight, today's)
[inRunOptions]
* The run under way's riders for the walk, with the Runner's own reads. R-C1 CP1 fix round F6 (exploit hunt 2; brief Rev
* 2b, red team R2-3): read from the run itself, so every agent (the deciding one, a reply's, the Hard search's, a game
[go]
// R-C1 CP2 O (B1, S7): no toll at the server's approach, nothing left to choose: continue (6.9.4e-g, past 6.9.4c's jack-out)
[holdRunLine]
* The run the Runner picks has its line held (W2, the Runner rework ruling 2026-11-30 02:11Z: one owner of a run-begin
* choice): a Runner prompt before the run's first decision, where the walk is not asked (a prompt open: Knickknack
[begin]
// R-174 (R-D 3a c3): at a run-begin prompt (beginCard) the line held as the run was picked answers (INITIATE_RUN's
// runs, as before); a run a card began has none held, so the walk is asked there from the run's start (the `begin`
[rest]
* `lost` (W2 bar 6): the grip cards lost by chance on the way to `state` (prompts.ts walkDamage), priced once by the
[past]
// R-149 (R-C2 Part 1a, the old 0.8 gone): the walk's own refusal values, `past` (the breach's term) and `over` (nothing)
[rezLine]
* Untangle U7b (brief untangle/briefs/u7b-rez-reads-walk.md rev 1, R6; the R-C2 coordinator agreed 2026-12-02 04:26Z):
* the Runner's line through the run under way on `state`, read by the Corp's rez model only (rezModel.ts, through
* credits the walk keeps back for unknown unrezzed ice ahead (outsidePrice, D4), the Runner's still where that ice stays
[options]
// R-D 2e (co-read E1): without the Corp's run stoppers, so the rez model's line is the one before 2e (RunOptions.noStoppers)
[breachAs]
// R-211 (R-D 2c-2, Corp co-read K2): the server the line's redirect breaches, as the Corp's port reads gotIn
[source]
// R-211 (R-D 2c-2): a card's redirect is a run fact too (Baker's ability run: its runEffects source)
[LineHolder]
* subroutine's prompt, a bypass offer) is answered by that line's step for it, as W1's judge plays a line (the step
```

## src/ai/runner/ports.ts

```text
[registerRunnerPorts]
* R-C1 W2 commit 2: fills runnerPorts.ts (the seam prompts.ts and the card entries read the Runner's walk readers
```

## src/ai/runner/prompt.ts

```text
[UnknownSlots]
* R-B B3 commit 2 (brief runner-rework/briefs/b3-prompt-view.md rev 2): the deciding Normal Runner answers its prompts
*    zone, the card being accessed). A Corp card is a pinned identity of the deal itself (B4d (c): runnerReply.ts
[todayPathKind]
*    as known failures for R-C1 (the brief, "In a run").
* R-93's 'fetch' class (rulings 19.6: a prompt that shows by face a card of the Runner's own stack, Mutual Favor) left
* with F117 (the Corp side's D1 and D2: the shown card is a seen arrival priced by its owner, and the search's install
* is followed), so those prompts are answered on the honest view and its known leak is closed.
[for]
shownByState.set(freezeAsked(state), out); // read only once asked (F3's tripwire, B4 brief rev 1d)
[honestPromptView]
* classes above). B4d (c), red team RT2: a shown Corp card is a pinned identity of the deal itself (runnerReply.ts
* so no swap is made here; the swap and its copy of the deal's fit test are gone (one owner of a legal deal). `kept`: the
```

## src/ai/runner/read.ts

```text
[runWorth]
* R-C1 W2 commit 2 (brief rc1-w2-readers-move.md, 4.3 readers 1, 4 and 5; Rev 1 S5, S6, S8, M2, M10): the Runner's run
* decisions read the walk (runner/runLine.ts), every Runner's at every step since untangle U1c (brief
* u1c-reply-reads-walk.md: the fenced path, the old runScore and its helpers behind the reply row, tracker R-140, was
* deleted with the row). Each reader is one function here.
*   bestServer   the best of some servers (the caller reads the best alone, C6)
*   rankRunRows  the ranking's run actions, each asked, with each row's click part and count (S6's server-order bound is
*                gone: bar 4(b) found its hand-built ceiling below a run's worth, and it saved about 2% of the Runner's
*                time); runRow and bestLine one run's and the best server's (R-C2 Part 2a's rows)
*   runOutcome   the planner's playout (reader 4, S8): the run's worth with what the board carries taken off it
[RunRow]
* R-C2 Part 2a (brief rc2-part2a-one-scale.md rev 1, S1-S3): a run row's walk side, from ONE lined ask (the line pass's
[gain]
* R-D Part 5 (R-193, brief rd-part5-payoff.md rev 1 F3): the line's success credits (successGain: 0 unless the card's run
[bestLine]
/** bestServer from lined asks (Part 2a's rows): the best server's RunRow; the same server and worth bestServer gives. */
[rankRunRows]
* The ranking's run actions (C6), each its row: the worth (minus infinity where the walk refuses the question), its click
* part and count (Part 2a: runnerAI.ts adds the board's part). W2 bar 9 (the Runner rework ruling 00:14Z): a run worth no
* not offered: minus infinity. The other actions' scores and the run's worth are two prices of a click (tracker R-147,
* CP2), so such a run outranked a credit at 0 credits. (rankRuns, the worths alone, is tests/helpers/pricing.ts runRank's.)
[spendFromCards]
* CP1 fix round F3 (audit AI-W2-OUTCOME-HOSTED-FREE; ruling 2026-11-30 10:22Z): the credits the line spent from cards come
* off the cards that held them. R-146 (ruling 15:10Z): which cards, and in which order, is cardCredits.ts cardTakes' (the
[gain]
// V8 (rev 1, red team S3): the Corp's credits are on the board too (below), priced by the leaf's sideCreditValue.
// R-D 2b item 6: the worth weights these spends by 1 - win (endWorth); the leaf prices the board's whole spend, so the
// R-D 2e (red team S3): the Corp's cards a stopper cost it are on the board (stopsOn, below), so their worth is given back
// R-D Part 5 (R-193, rev 1 F2): the card's success credits are on the after board (below), so the worth gives back what
[c]
// R-D Part 5 (P7): the card the success credits leave (Red Team's take) loses them on the after board
[record]
// R-211 (R-D 2c-2): a redirected run's record names the server it changed to (the engine's approachServer does the same).
// R-D 2e: a line that ran the server again after a stopper's end (`reran`) made two runs, the first ended (never redirected:
[corp0]
// The Corp's credits and the ice it rezzed on the line; R-D 2e: then the run stoppers it used (stopsOn)
[...(p.sure ? { winner: 'runner' as const, winReaso]
// R-D 2b (rev 1 S1, ruling): a line whose winning steal is certain once it gets in ends the game (10.3.1c): the board
[corp]
// V8 (rev 1, red team S2): the ice the Corp rezzed on the line stays rezzed for the rest of the turn (its cost is in the
[stopsOn]
* R-D 2e (brief rd-2e-stoppers.md rev 1, red team S3): the Corp's run stoppers the line used (the end board's `stop`,
```

## src/ai/runner/run.ts

```text
[runAction]
* R-B B2 moved the Runner's decision during a run here (runAction, encounterAction, approachClickReserve); since R-C1 W2
* the walk decides every run (runner/inRun.ts walkRunAction), and this was its refusal fallback (tracker F142). R-C1 CP2 O
* (B1, brief rc1-cp2-o-overrides.md rev 1b): with the walk continuing at a toll-free server approach, the fallback
* answered 0 of the run decisions in every context (count run 46503467921: 381 games, deciding, reply, search and
* rollout), so the encounter code is deleted (with its three unnamed numbers' debt rows). What is left is the run going
* on, else the first legal action. The red team's frozen copy of the old policy is tests/helpers/redTeamRun.ts.
```

## src/ai/runner/runLine.ts

```text
[import { GameState } from '../../core';]
* R-C1 W1 commit 2: the Runner's reading of the one traversal and its question (brief rc1-w1-runner-question.md rev 1;
* plan r-c1/plan-draft-1.md 4.2, form (ii) with its contract). Read in play since W2 through the readers only,
* member W1 commit 1 added at its Runner value (cut table r-c1/w0/cut-table.md). The memo key adds the pool, the damage,
* core damage and discards, `bounced`, the no-steal mark and the labels (row 16; M4: the clicks are in the traversal's key
* from where the run under way stands (fromIce, fromMovement). Never the turn walk, never retries (Q4; Gemini 2). A
* mid-resolution position is refused (S6).
* The line (S5): after the search, a second pass with the line kept (the traversal's `step` hook, off in the search),
[runner]
// out here (the traversal folds the jack-out second) goes to the jack-out (R-C1 W2: the run ends the same, now, 6.9.4c),
// unless the way on breaches: then the breach (W2 bar 9: a successful run, 6.9.5a, and its breach, 6.9.5b, cost nothing more)
[endKey]
/** The end board's memo key: every field the worth reads (CP1 fix round F4: the fund too, V3's purse prices it apart; V8: the ice rezzed; R-211: the redirect's destination). */
[walkWork.w++;]
// Untangle U1w: an end board worked out is the meter's worth count (walkWork.w); this memo is its basis, never charged back
[parts]
/** The best line's end board by its worth's parts (the line pass, the owners' worth): the playout's reading (Rev 1 S8). */
[startClicks]
/** The clicks the run had at its start (the question's, R-14k): with the end board's, what the line spent (S8). */
[startCards]
* runs; `stealth`, on stealth cards): with the end board's, what the line spent from cards (CP1 fix round F3).
[stoppers]
/** R-D 2e: the question's Corp run stoppers (SearchTarget.stoppers), which the end board's `stop` names: the playout's after-board reads them. */
[ends]
// One question's memos (the 2121 T20 time outlier, W2): the end boards' worths, shared by the search and the line pass,
[tail]
// throws at a label priced off the dyadic grid: then the question is walked with them all (R-C2 Part 3 F4 deleted F143
// A and B, the breach-only worth, its tail and its answers, with their one reader, the save-up shortfall)
[cut]
// R-D 2e (C1, red team C1-c): the line is this run's; a rerun after a stopper's end is a new run, asked again on its
[a declared approximation): the Corp's tr] (beta 6c659d72, F199)
// F199 option 3c (plan.takeGrain, a declared approximation): the Corp's trash takes walk the free cards by their loss
```

## src/ai/runner/terms.ts

```text
[terms]
* R-B B2 (runner-rework briefs/b2-run.md rev 1, part 2; R0 count 2's ruling, r0/count2-rank-cost/ruling.md section 3):
* the flat numbers of the Runner's ranking (runnerAI.ts scoreMain, rankMainActions), named so that R-C2
* replaces named things. Each is HAND-PICKED (no source in the game state or a recorded rate) and is REPLACED IN R-C2;
* none is a learnable setting yet and none may be adjusted for win rate (docs/ai-process.md, numbers and switches).
* and each key is read at exactly one place in src (tests/codeHealth.test.ts). Each value is the literal it replaced,
* the same double. R-C2 Part 3 deleted F1's bigHand, F4's saving and F6's dig keys; F5 kept the tag-removal keys as an
* L-48 debt.
[tagRemovalResource]
* debt (R-C2 Part 3 F5) covering for the clear's price (tracker F134, F166). */
[facedownTrojanHost]
* host's worth itself is trojanHostWorth's (B3b, S2). Hand-picked; the registry's debt row for R-D. */
```

## src/ai/runner/walkTranslate.ts

```text
[import { GameAction, GameState, activePrompt, card]
* R-C1 W1 commit 3 (brief rc1-w1-runner-question.md rev 1, commit 3; plan r-c1/plan-draft-1.md 4.3, "One translator"):
* a step of the walk's line to the next legal engine action. Read in play by W2's decision inside a run and its
* prompt step (runner/inRun.ts), and by the engine judge (tests/helpers/walkJudge.ts; tests/codeHealth.test.ts).
* `boostsNeeded`, `boostByAbility` and `breakByAbility` (S5: breakPlans' BreakPlan, not a copy). The walk is asked again
* at every decision (4.3), so a step of several actions (boosts, then breaks) gives only its next one: breakPlans already
[keep]
* The step is not played by this action, so it stays on the line (R-D 3b B1): a bypass offer declined at an ice where
[paid]
// The answer pays credits (identity, not a net fall; R-D 3b B1): from the pool, a card's credits, or (the run going on)
[: a toll that ends the run, an answer th]
* The toll taken as itself fits exactly what the card's toll does (R-C1 CP1 fix round F1, audit AI-W2-TOLL-STEP-PAYS;
* brief Rev 1 S1, S2), nothing broader: a toll that ends the run, an answer that ends it unsuccessfully (6.9.6c; a paid
[sourceOf]
/** The open prompt's card (R-D 3b B1). */
[isOffer]
* A bypass offer (R-D 3b B1; 6.5.8a): the open prompt is a Runner card's, or the run's own source's, with an answer that
[bypassFits]
* A bypass step's answer (R-D 3b B1; 6.5.8a: each card's bypass is its own): the open prompt is the step's own card's (the
[if]
// R-211 (R-D 2c-2 commit 2): a redirect's prompt (Baker's) is answered by the line's redirect step, by option id: the
[view]
// hold.ts planFor). R-D 2d-2: the step's lowers still to spend pick the variant (breakAction spends them first, so this
[ids]
// R-D 2d-2 (R-232, red team S3 of 2d): the plan's lowering first, one counter a use, from the lowering cards in rig
[ice]
// A bypass offer the line does not take (R-D 3b B1, 6.5.8a): where the line passes this ice another way (another
```

## src/ai/runner/walkView.ts

```text
[import { CardInstance, GameState, RunFlag, activeP]
* R-C1 W1 commit 2 (brief rc1-w1-runner-question.md rev 1): the Runner-view gathering for the Runner's question to the
* walk (runner/runLine.ts). Read in play since W2 through the readers only, runner/read.ts and runner/inRun.ts
* R-C1 CP2 V8: an unrezzed ice the Runner knows (the engine's mark, `runnerKnows`, 1.12.5: on the board the Runner is
* predicate, R-C1 M1) is passed, a placeholder whose card is never read: not its code, not its fit, not its subtypes,
* also on a dealt view where a guessed card sits in its slot (D4: priced outside the walk, walkWorth.ts outsidePrice). The server's approach tolls are its
* Memos (S9): the gathering reads the Corp's walkBoard, whose plans cache (`walkPlans:<start kind>` on valueModel's memo)
* the same board are equal by construction (R-C1 W2 commit 0(a): read through the port walk/gathering.ts, which corp/hold.ts
[Entry]
/** Where the question starts: the run's start (planning, 6.9.1), or the live run's position (S6): at an ice, in a Movement
* Phase, or at the server with its approach under way (6.9.4e-g, past the jack-out window: no jack-out, F2); or a run
* begun, at its run-begin prompt (R-174, R-D 3a c3: `begin`, the live run walked from its start, its click paid). */
[pool]
/** The pool at the question's start, the real one under the lock too: readable, not spendable (1.2.2; W1 review R1). */
[plannedFirstIce]
* Alarm Clock's run is never planned (R-D 3a c4: its ask is priced on the run as it begins, live).
[sv]
// first ice encountered, as the uses stand. (R-C1 W2 bar 4(c), the Runner rework ruling 2026-11-30 06:27Z.) A known
// outermost ice is walked (V8): its rez is the Corp's choice in the walk, which counts the encounter itself.
[if]
// R-211 (R-D 2c-2 commit 2): a redirect's prompt open as the Runner would approach (Baker's, 6.9.4d-g): the walk asks
[if]
// (R-C1 CP1 fix round F2; brief Rev 1 M3)
[beginCard]
* R-174 (R-D 3a c3, brief rev 1 S1): the card whose run-begin prompt is open as the run begins (6.9.1c: Knickknack
[redirectPrompt]
/** R-211 (R-D 2c-2 commit 2): the open prompt is a redirect's (its source's RunFacts.redirect) on its server, before the approach. */
[redirectOf]
* R-211 (R-D 2c-2): the run's redirect at `server`'s approach (RunOptions.redirect, the card's RunFacts.redirect), as the
* redirect is still ahead, the engine's flag not yet spent (approachServer) or its prompt open (commit 2). Each
[if]
// R-180 (R-D 3a c5): Shred's first end on a planned run (its entry's fact; on a run under way the shared gathering's,
[known]
// sees, rezzed ice only; plan.bypass). V8: a known unrezzed ice is met only if the Corp rezzes it, so its fit is read
[tax]
// the card's entry gives, cards/systemGateway.ts 30012) (V8 rev 1, red team S5)
[target]
// R-D cp fix E: the run's rez tax (Tread Lightly), in each known ice's rezCost (added above, or the engine's in a run under
[if]
// R-D 2e (brief rd-2e-stoppers.md rev 1): the Corp's run stoppers at the server, each card lost at the Runner's worth of
// it (V11, corpCardValue's `left`; the owner of 2g's installed trash) and an HQ card at the Corp's card in hand now. Not
// for the Corp's rez model's port (co-read E1, RunOptions.noStoppers: rezLine): its stop decision is corp/rez.ts's
```

## src/ai/runner/walkWorth.ts

```text
[import { CardInstance, GameState } from '../../cor]
* R-C1 W1 commit 2: the price on top of the Runner's walk, the worth of an end board (brief rc1-w1-runner-question.md rev
* 1, "The price on top"; S4, S7, M5). Read in play since W2 through runner/runLine.ts and the readers.
* The contract (4.2): the worth reads only the question's constants and the end board's fields, so the walk's memo is
*                    guessed credits in one call (S7); a gain at the credit slide. R-146: the hosted and stealth credits
*   Corp credits     V8 (rev 1, red team S3): the Corp's credits the line moves (a rez paid, a gain), on every end, by the
*                    for the access's steal and trash costs, Rev 1 S2: BreachRest.purse), the
*   unknown ice      today's policy, unchanged (D4): icePrice's credits and value and unrezzedDamageRisk for each unknown
*                    unrezzed ice ahead (rezTax's share), the wasted-credit share (outsidePrice); a known one is walked (V8)
* A flatline is the game lost (flatlineWorth). The no-steal breach (row 19) is worth no breach: listed for the
* coordinator's ruling (M5), as are the discards' owner and the bounced card's. R-204: a noBreach or no-steal end prices
* the success riders (6.9.5a); a no-steal end still prices no trap's downside (row 19 / M5, left for R-D).
[up]
/** V8 (rev 1, red team S2): the ice the Corp rezzed on the line (WalkState.up, sorted), rezzed on the boards after it. */
[stop]
/** R-D 2e: the Corp's run stoppers used on the line (WalkState.stop: `${stopper}.${use}` into the target's stoppers). */
[reran]
/** R-D 2e: the line ran the server again after a stopper's end (WalkState.reran): two runs, the first ended. */
[dest]
/** R-211 (R-D 2c-2): the server the line's redirect took the run to (WalkState.dest; Traversal.arrive), breached in place of the target. */
[corpCanRez]
* The price of the unrezzed ice ahead (`credits`, `lost`, `waste`; moved here from the deleted runScore, untangle U1c) for
* the ice the walk passes unread, the unknown ones (V8: one price per ice; a known one is walked, never guessed): each
[budget]
// A run event's bonus is the plan's only (R-C1 CP1 fix round, red team R2-4): mid-run runBudget (availableCredits) holds
[paidOutside]
// The waste term: a second named D4 approximation (Rev 1 S4b; D2's allowed list), iceCreditNeed of the rezzed ice
// outward of an unknown unrezzed one the Corp can rez, per ice and not the walk's line. V8 (rev 1, red team S4, rule
// (i)): a known unrezzed ice is walked, so it is never a waste trigger and never counts in `paidOutside` (whether it is
// rezzed is the line's, which a constant of the question cannot read). Named D4 approximation: on a server with a
[drawBackBoard]
* W2 bar 6: the asked board as the end board's prices read it once the line is played (one copy per board, on its memo).
* Botulus's counter had read the breaker as boosted).
[damageMark]
* The walk's damage mark (S4), the one owner of a grip card lost to damage or by chance in the run under way (W2 bar 6):
[accessPurse]
* R-D 2a (brief rd-2a-trash-steal-tax.md rev 1, red team M1): the purse of a live access board, read by the access decision
[EndParts]
* An end board's worth by its parts, each priced once by its owner (the table above). R-C1 W2 (Rev 1 S8): the planner's
[corpMoney]
* V8 (rev 1, red team S3): the Corp's credits the line moved, as the Runner prices the Corp's credits (creditsLessCost,
[corpLoss]
* R-D 2e (red team S1): the Corp's cards a run stopper the Corp used cost it (the end's `stop`: LEO's bioroid, Event
[payoff]
* R-D Part 5 (R-193; brief rd-part5-payoff.md rev 1): the run card's success credits (successGain) on a successful end,
[win]
* R-D 2b (R-209, rev 1 S4): the breach's chance to win the game (10.3.1c), P(at least one winning steal), in [0, 1]; 0
[sure]
* R-D 2b (rev 1 S1, ruling): the winning steal is certain once the line gets in (win 1, nothing paid outside the walk),
[endWorth]
* R-D 2b item 6 (10.3.1c): in the share of the breach that wins the line's spends buy nothing, the game is over, so they
* are weighted by 1 - win. The outside price stays whole (rev 1 S3): the unknown ice's credits and cards are paid before
* (flatlineLoss), so the damage here was survived and is weighted with the rest. In beta's order: k 1 is beta bit for bit.
[BreachMemo]
* cards gone, Corp credits, grip and the purse's parts (the fund, hosted and stealth credits apart: F4), with the question's
* constants, so it is kept by those fields (breachMemoKey), with its chance to win the game (R-D 2b, EndParts.win).
[breachMemoKey]
* The breach memo's key: the end board's fields the breach part reads (CP1 fix round F4, audit AI-V3-MEMO-KEYS-MISS-FUND:
* the purse's parts apart, since V3's purse prices the fund apart from the hosted and stealth credits, runs.ts purseSpend).
* R-D Part 5: and `reran`, since the purse holds the card's success credits only on its own run's success (successGain).
[options]
// R-D cp fix E (C1-a's list; red team R2): the rerun after a stopper's end is a new run (5.2.7f): its breach has none of
[id]
// R-211 (R-D 2c-2): the server the walk's redirect took the run to (one owner, the walk's node: Traversal.arrive)
[gained]
// V3 (ruling 2026-11-30 07:28Z): a run card's "if successful" credits are gained as the run becomes successful (rules
[purse]
// Rev 1 S2: the access reads the end board's purse (the pool and run-only credits the line left, its clicks), so the
// line's spend is charged once, here in the worth, not again by accessCredits' per-ice subtraction. V3 (Rev 1 S3): the
// R-146 (S5): the card credits the line left, in the engine's order: those that vanish with the run join the fund
// (free, as V3's purse prices the fund), the rest each at its card's counterWorth (cardCredits.ts)
[if]
// R-D 2a commit 3 (R-204 F4, red team S4): an end that cannot steal or trash still breaches (the run is successful,
// breach-access cards' counters not spent on it, and no win. Not memoised (breachMemoKey has no noSteal field, red team F2)
[spent]
// ice's guessed credits, in one call. R-146 (S5, ruling 15:10Z): the hosted and stealth credits the line spent are not on
[else {]
// are priced above, so the card's own worth, which is its counters, is not priced again; RULE-ONE-OWNER). R-C2 Part 1d
// (R-143): its rig worth as the board loses it, the hook plus the counters it holds (countersWorth, as addRigCard sums)
[g]
// R-D Part 5: the success credits at the owner's slide from the end's pool (the question's credits less the line's spend)
[cardSucceeded]
/** R-D Part 5 (P3): the run card's own run was successful on this end: a breach end that is not a rerun (5.2.7f: a rerun's success is the rerun's). */
[successGain]
* R-D Part 5 (R-193, rev 1 P4): the credits the run card gains on this end, one number for every reader (the access's
[successRiders]
* end (R-204). R-D 3b B2 (tracker R-203): Jailbreak's draw ("If successful, draw 1 card", 6.9.5a) is a rider here, each card
* at the owner of a drawn card (cardRate, class 'now': drawn mid-turn into the grip), once per question board; it was added
* by runnerAI.ts scoreMain alone, on a failing line too, and read by no walk reader.
[rezzedOn]
/** V8 (rev 1, red team S2): the Corp's servers with the ice of `up` rezzed (the line's rezzes; each one the Runner knows, 1.12.5). */
[as the take's static price] (beta 6c659d72, F199)
* rig-wide `trashedCardCost` where it has no hook (every icebreaker). F199 option 3c reads it as the take's static price
```

## src/ai/runnerAI.ts

```text
[isTrojan]
// Read when called, not built at load: a list built here once read runs.ts's constants before they were set (this module
// loaded inside runs.ts's import cycle then; ai-trojans-load, tests/trojansLoad.test.ts). It is now in the cycle
// {corpAI, runnerAI, runnerReply, turnPlanner} (tests/codeHealth.test.ts), and a load-time read is still unsafe here.
// The trojans are the entries with runFacts.trojan (Botulus, Tranquilizer; R-A A-move); their host's worth is
// counterValues.ts trojanHostWorth (B3b)
[paidBoard]
* V3 (ruling 2026-11-30 07:28Z): the board a run event's run is asked on, the pre-play board with the Runner as the play
* left it (its play cost paid, rule 1.16.7, before its run begins). R-C1 CP1 fix round F5 (exploit hunt 1; brief Rev 2b,
* red team R2-2): the Runner's side is the engine's post-play one (`after`), not one patched field, so the played event is
* run's own (R-D 2c c2, R-190: V3's convention, the run's click is the run's own; rules 1.16.7, 1.16.9, 1.16.10). Kept from
* the cards the play took from it (bar 2 pair 46409113164: Side Hustle paying out as the run begins draws one, which
* stood in the grip and the stack at once, a value loop) and with any it put there at the end.
[return { ...state, runner: { ...after.runner, clic]
// R-D 2c c2 (R-190): the clicks the play left plus the run's own one (the walk takes one click off a board with no run, so
[gainedOn]
* R-D Part 5 (F3): B1 with a run card's success credits on it: the board less the line's n clicks, the gain in the pool,
[b1]
/** R-C2 Part 2a: evaluate of a run row's B1 by (board, n), one ranking's (rankMainActions starts it afresh); R-D Part 5: and the gain it carries. */
[view]
// ai-honest-runner-view (red team 1): the baseline is scored on the same view as the actions
[runnerContext]
/** This agent as runner/core.ts reads it: its fields and its methods, built per decision (red team 2026-11-24 finding 11: the fields stay its own). */
[remember]
* An entry for a card gone back to HQ, R&D or facedown Archives goes (B4a 7(i)): what the Runner knows of those zones is
[view]
// ai-honest-runner-view (red team 1; rule 10.2.2a): the baseline, the runs and the actions are all scored on the
// the runs' worth and the free-action cut. B4d (e), tracker R-16: Chain Reaction's bonus reads the view too; the raw
[scored]
// R-C2 Part 3 F5: the deck-aware nudge is deleted (its last family, cleanTags; REMOVE_TAG's flat stays as the debt
// plan.runnerDebts.tag in scoreMain): a move's score is scoreMain's alone
[isRun]
// Reader 1 (C6, M10): the runs asked once each, after the other actions. R-C2 Part 3 F6 deleted the dig check (a
// draw's second score when no run paid on a breaker-short rig): a draw is the board's difference like any move
[rated]
// R-C2 Part 2a: each row on the board's scale (onBoard)
[ownView]
* The position the ranking simulates its actions from (plan.hiddenDraws; Jeff 2026-11-14, "AI runner should not see its
* own draws"; rule 10.2.2a): for the AI playing the game, its own view of the decision (turnPlanner.ts
[onBoard]
* R-C2 Part 2a (brief rc2-part2a-one-scale.md rev 1, S1-S3; tracker R-147, V7): a run row on the board's scale, the
* R-D Part 5 (R-193, brief rd-part5-payoff.md rev 1 F3): a line on which the run card's run succeeds carries its success
[case 'END_TURN':]
// R-C2 Part 1c: ending the turn changes nothing on the board (legal at 0 clicks only, every other row above 0 or -Infinity)
[case 'REMOVE_TAG':]
// R-C2 Part 3 F5: REMOVE_TAG's flat is an L-48 debt (plan.runnerDebts.tag), covering for the clear's price on the tag
// clock (tracker F134, F166): its deletion arm lost people's clears (bar 3). Off, the clear is the board's difference
[paidView]
// V3 (ruling 2026-11-30 07:28Z, the run-event purse): a run event's run is asked on the board with its cost paid (the
// pre-play board the planning ask reads (its click is the run's own). R-C2 Part 2a: the credits and the card are the
// board's (onBoard's B1 is this board), spendCost and the hand-set runCard are gone
// R-D 2c c2 (R-189): every card-begun run (a free ability too: Beatriz, Eru's tag, Hannah) is asked on the paid board, so
[freeRunCut]
// R-239 (R-D cp fix A): A7's free-action cut below on the card-begun run returns too (Hannah's run, no net click), at
// the walk's rounding tolerance NOTHING, as the basic run's cut reads it (runner/read.ts rankRunRows; red team R9)
[return freeRunCut(this.onBoard(best, paidView, bef]
const best = bestLine(paidView, prompt.options.map(o => o.id), () => options); // reader 1, the best alone (C6)
[return freeRunCut(this.onBoard(best, paidView, bef]
// Jailbreak's draw on success is a success rider in the walk (walkWorth.ts successRiders; R-D 3b B2)
[if]
// Window of Opportunity (plan.bypass): its install first (worth what the board gains, with no click), then its run
[board]
// Part 2a: the install is on the board (B1 is the ready board, its clicks the pre-play ones less the line's)
[if]
// R-C2 Part 3 F1 and F6: the big-hand draw and the dig-for-breakers draw are deleted (a drawn card's worth is the
// board's: evaluate's hand and the planner's deal of the stack). digValue's Runner half is an L-48 debt
// draws (bar 3). Off, a draw is the board's difference. plan.drawCap: a card drawn past the hand size is discarded at
[if]
// B3b (S2): the host's worth is the board's own term (counterValues.ts trojanHostWorth), read through the outcome;
[if]
// R-C2 Part 3 F4: saving up for a run (savingFor, saveUpTarget and its shortfall search) is deleted: money now is
// priced by the board (evaluate's credits at the slide), as a run's cost is by the walk
// R-C1 CP2 O (A7, rev 1 S3): a free action is played only when it improves the board (the score is already the
// difference, evaluate(after) - before); the hand-picked 0.3 margin is gone
[readWriteFullShuffle]
* plan.runnerDebts.fullShareShuffle (Jeff, bug report #8): a Read-Write Share holding its limit of 4 cards can host
* no more, so it only takes up memory. Trash it to shuffle the 4 back (free). R-C1 CP2 O: kept (L-48), the trash ranks at 0.
[for]
// plan.answerCorpChoice: also the Corp's answer to the card's choice (Wildcat Strike: the Corp picks 6 credits or 4 cards)
```

## src/ai/runnerPorts.ts

```text
[RezLine]
* R-C1 W2 commit 2: the one seam where prompts.ts and the card entries read the Runner's walk readers (runner/read.ts,
* loads. An unset port throws; no fallback. Every port reads the walk (untangle U1c commit 2 deleted the fenced path,
* tracker R-140, and with it the ports' undefined).
*   runWorth    reader 1: a run's worth on one server (runner/read.ts runWorth); also reader 6, Tāo Salonga's swap (R-D 2e)
*   runRest     reader 3 (Rev 1 S4a, M1): what the rest of the run under way is worth from the board an answer leaves,
*   rezLine     untangle U7b (brief u7b-rez-reads-walk.md rev 1, R6): the Runner's line through the run under way, read by
*   accessPurse R-D 2a (brief rd-2a-trash-steal-tax.md rev 1, M1): the live access board's purse, read by the access
[rezLine]
/** Untangle U7b: the Runner's line through the run under way, for the Corp's rez model only. */
[accessPurse]
/** R-D 2a: the purse a live access board holds (runner/walkWorth.ts accessPurse). */
```

## src/ai/runnerReply.ts

```text
[REPLY]
* The Runner's reply (Jeff, 2026-10-28; plan.runnerReply): the Corp's
[ReplyResult]
* A reply's samples (untangle U1d): their mean, each finished sample's value in deal order, and the engine steps they took
* (`work`). Untangle U1w: `stopped` when the call's `stop` ended a sample (it has no value; no later sample was started).
[ReplyCall]
* What one reply call plays (untangle U1d, the reply hook's input): its samples (the default range when left out), and
* `redeal` (commit 3, F138): the line's unseen draws, which each sample deals again with R&D (guessHidden).
* `stop` (untangle U1w, the work cap's inner check): asked before each sample and after every engine step; once true the
[ReplyBudget]
* The reply budget (untangle U1d; plan section 8's root allocation dial): the one owner of how many Runner-reply samples
* decision's work so far (untangle U1w: `meter`, turnPlanner.ts decisionWork's unit; 0 where no meter is open): it
* `over` (untangle U1w): the work cap, the policy's rule: once it is true for the decision's meter no further sample is
[replyBudget]
* Today's budget (untangle U1d commit 1, Jeff 2026-11-30 15:35Z: 2 a line until the level-ups): every line `perLine`
* Untangle U1w: sample-major, so a cap starves no line: while lines come, each new line plays its sample 0; once all are
[knownRdSlots]
* R&D positions whose card the Runner knows exactly (plan.keepKnownRd; Gemini's second audit, 2026-11-05): the Runner's
[for]
// B4a 7(e): an exact mark not open to doubt (certainRdMarks: no `left`) is where its card is (the engine's invariant); no id is read
[corpKnownRdSlots]
/** R&D positions whose card the Corp knows (rdKnownToCorp; 4.2.3, 10.2.2b): kept by the Corp's deal only (red team corp-rd-memory finding 7). */
[runnerRdMemoryOnDeal]
* The Runner's memory of R&D as the Corp can know it on its deal `rd` (red team corp-rd-memory finding 1): the Corp does
* share a shuffle left (B4a 7(e), red team b4 finding 6) names a dealt card at a random free place, not the top one.
[guessHidden]
* The common deal (structural review item 4, plannerSeed folded 2026-12-04): the seed is the decision's (turnPlanner.ts
* planner's candidates end in different rng states whenever one of them drew or shuffled, so each was compared on its
* own deal as well as its own line; now all candidates of a decision see the same guessed grip, stack and R&D order. Nothing
* new is read: the same cards are hidden, only which guess is drawn changes.
[known]
// plan.keepKnownHand (Gemini audit, 2026-11-01): grip cards the Corp has seen (MuslihaT, Mutual Favor) stay where they are
[back]
// Untangle U1d commit 3 (F138; rules 10.2.2a, 4.2.3): a planner line's unseen draws (`redeal`, turnPlanner.ts redealOf)
[root]
// plan.keepKnownRd: faceup installed cards (BANGUN, Sacrifice Zone Expansion) are public, and so are the cards it has accessed
[fixedRd]
// B4a 7(e): HQ and facedown Archives are loose whole; the cards the Runner surely knows there are dealt back by code
// and count (dealRunnerUnknowns), not kept by instance (brief ruling 5)
[dealRunnerUnknowns]
* unrezzed ice gets an ice, a facedown root card a kind it can be (an advanced one an advanceable card; B4b), and
* (ai-honest-runner-view; red team 3): guessRunnerView and the Hard AI's determinize both call it.
[free]
// B4d (c): a pinned card (one the Runner's prompt shows) keeps its identity and leaves the slots; the rest are dealt
// around it (dealSlots counts it toward what the Runner surely knows). No pins: the slots, so the deal, as before
[if]
// Recorded first, so a catch in a play-out can't hide it (B4c part 4); a throw under the tests and fuzzer (frameChecks)
[dealFallbacks.count++;]
// R-109 safety net: in play a knowledge bug must not end a game; dealt again without what the Runner knows (pre-B4a)
[dealSlots]
* `pinned` (B4d (c)): the Corp cards the prompt shows, which keep their codes outside the slots; they count toward the
* certain counts and the R&D marks they meet (else the zone would get a phantom extra copy, red team RT12), and a pinned
[dealt]
// which an earlier slot may have taken (review R1)
[kept]
// B4a 7(e): what the Runner surely knows of a hidden zone is dealt there first, by code and count, at least that many
[upgradeOnly]
// B4b: a root slot gets a kind it can be (runnerRootKinds, from open information: 3.6.1, 3.2.1, 3.3.1, 4.6.6e): an
[guessRunnerView]
* playouts (plan.hiddenDraws, Jeff 2026-11-14: "AI runner should not see its own draws"; rule 10.2.2a). The Runner
[return { ...view, rng: createRng(rng.state), runne]
// The Corp's memory of R&D is not the Runner's to read (red team 2026-11-16 corp-rd-memory, finding 7; 4.2.2)
[promptPins]
* B4d (c), red team RT2: the Corp cards the Runner's active prompt shows by identity or in place (runner/prompt.ts
[openAgendaLoss]
* run (Jeff, 2026-10-29; plan.openSteal): counted as stolen anyway, a swing
[stopped]
// Untangle U1w: the work cap's inner check (call.stop), before each sample and after every engine step
[if]
// A stopped sample has no value, and its tallies are left out (U1w, red team M2)
[unrun]
// (Jeff's bug report, 2026-10-31; plan.openStealUnrun) only agendas in remotes the Runner didn't run: one it ran and
// was stopped from (The Red Room, LEO) survived the run it was counted stolen for
[last]
// Audit Step 1: a game end in this sample is one deal of hidden cards, a chance, not a certainty:
```

## src/ai/runs.ts

```text
[runFactsOf]
// R-A A-move: the run model reads a card's facts from its entry (cards/types.ts RunFacts), never by its number; these
[botulusBreaks]
* names (the walk reads it too), none on ice only a fracter may break (Semak-samun; rules 1.2.2, 9.8.5; R-C1 S fault R-11).
[subroutineCost]
* is on, so Mycoweb's "another rezzed code gate" leaves its own host out (R-C1 S fault R-10c; without it, every rezzed
[SubRow]
* A subroutine's price, chosen from its facts (subroutineFacts, the one reader of a subroutine's text; R-C1 S, tracker
* a label no row fits is priced 2 and never blocks. The prices are the old first-match regex chain's, translated (play
* identical), wrong ones included: a "kept" row keeps a price known to be wrong, with its tracker row. Three keys read
* the number itself, as the chain's patterns did (tagUnlessPay3/4, gain1/gainN, iceStrength1/2).
[labelRows]
/** Each label's row, worked out once (planner speed 2026-11-12: reading the text was ~4% of the Corp's decision time); the prices read the board each time. */
[subroutineBlocks]
* out the price (Stage D item 1, brief 4.5: the hold count priced a tag's worth only to learn this): the row's own
[SubCondition]
* The literal facts of a subroutine, from its card text (Stage D item 1, brief 4.3b): what it does, on what literal
[orEndRun]
/** "X or end the run": the Corp chooses between `does` and ending the run (ruling 6: the walk takes the end). */
[tagCost]
/** A tag taken (Jeff): the cheaper of clearing it (a click and 2 credits) and what it costs to keep it. */
[AUDREY_DISCARD]
/** A card trashed from the grip for Audrey's +3 strength, in credits (a price: B5's list, beside counterWorthOf). */
[AUDREY_COUNTER]
/** Each of Audrey's virus counters, in credits (it gains them only on trashes; a price: B5's list, beside counterWorthOf). */
[PlanSpends]
* What a break plan spends besides credits, as quantities (Stage D item 1, brief 4.3: the hold count's walk shares them
* along a server; their worth stays in BreakPlan.value): the counters of which card, grip cards, Mayfly's trash, a once
[lowers]
* R-D 2d-2 (R-232): `n` counters of the lowering cards (`cards`, rig order, pooled) spent to lower the ice before the plan
[PlanView]
* run (5.2.7c) can pay for the discard (the review's AI-HOLD-AUDREY-EMPTY-GRIP).
[lowers]
* R-D 2d-2 (R-232, red team S5 of 2d): the lowering cards (runFacts.lowerPerCounter: Leech) the asker lets a plan spend,
* and the Runner's end board prices them at counterWorth (Corp co-read D3); bestBreakPlan passes none, so the live
[lowerView]
* R-D 2d-2: PlanView.lowers for a rig (in the walk's order: programs, hardware, resources) with each card's virus counters
[breakPlans]
* "cost to get past one ice" by breaker; bestBreakPlan reads it (Stage D item 1, brief 4.3, red team F1: the walk picks
* among the plans, as one plan per ice can spend a counter the ice further in needs).
[all]
// R-D 2d-2: the variants at the ice lowered by k counters, kept unless dominated within their kind (red team S1)
[planSpendList]
/** A plan's spends besides the lowering, compared one by one (red team S1: every one, Pressure Spike's once-per-run too). */
[facts]
// The breaker's own ways (its entry's runFacts.breaker; R-A A-move): the branch order is part of the plan
[plans.push({ plan: { breaker, credits, value, boos]
const value = 1; // the counter is worth about a credit (a price: B5's list, beside counterWorthOf)
[credits]
// Its boosts spend virus counters (a counter about 1.5 credits' worth: a price, B5's list beside counterWorthOf), its breaks credits
[unseenIcePool]
* unrezzedDamageRisk and by a trojan's facedown host (counterValues.ts trojanHostWorth; B3b, extracted play identical).
[physarumCost]
* encounter (rules 6.5.8a), unless it is a barrier: its entry's holdFacts.hostBypass, which the walk reads too (R-A
* A-move). Undefined when none is hosted or the Runner can't pay (its budget: the Runner's policy).
[subroutineDamage]
* resolve unless the cost is paid; R-C1 S fault F4): "unless the Runner pays M" is counted only when the Runner's
[tankDamage]
* `flatline` (B4d (f), red team RT13): the first subroutine at which the damage the Runner cannot refuse is more than
* run unless the Runner suffers N net damage" (Semak-samun) or "N net damage unless the Runner jacks out" (Lionsmane;
* F4) more than the grip ends the run instead, and no subroutine after it resolves. Not from a BLOCK either: an end-the-run subroutine is no flatline. Known gap (RT8, none in the pool
[plainCreditNeed]
// tag's worth was asked here only to learn it (Stage D item 1, brief 4.5; red team F7: 4.5 s of the old hold count's
// 6.6 s on the seed-104 game; the walk no longer reads this, its other readers do). Same answers by construction
// (tests/subroutineFacts.test.ts)
[approach]
// Manegarm Skunkworks: 5 credits on approach unless the clicks cover it. R-D 2c-2 (R-211): the server the run will
[RunBegun]
* The run under way's first-ice uses, for the walk (R-C1 W0b commit 1), where bypassesAhead reads them (plan.bypass): the
[approachCost]
* null when the Runner can pay neither. Greedy a copy (one of three toll formulas, R-10d). Since untangle U1c read only
[selfBreakPrice]
* click gone there is no click-break (Gemini audit AI-RUNNER-BIOROID-LAST-CLICK). On the Corp's turn the Runner's
[accessTrap]
* (Clearinghouse): once seen, never worth coming back to access (Gemini audit, 2026-11-01).
[unseenTraps]
* (hiddenPool.ts, untangle U5 V1: the decklist less what is public or surely known by the engine's marks; an installed card
[CentralTraps]
* R-181: what one access in HQ or R&D costs the Runner in traps, worked out once per serverWorth call (red team M10).
* in a central, still counts in that pool, at 0). Deck-aware (as the remote root's trap share; red
* team M9; tuning.wary, folded 2026-12-04). `known`: a card the Runner knows is there (an R&D mark, a sure HQ trap), at
* they are not counted twice). Named approximations (red team M5, M7, M8): under a breach a trap already accessed is
[sureHqTraps]
* (finding 7: the sure part prices the mildest copy, a worse one stays in the shared pool). Read by the HQ access price
* pick different seen traps of one class, a trap can be in both (named approximation, untangle U5 step 0 note 2).
[DENY]
* Run scoring in the model's units (Jeff, 2026-10-28): stealing p points is
[stealSet]
* R-209, R-D cp fix B (audit AI-RD2B-ARCHIVES-WIN-SET; red team R5, R6): the one owner of the steals of one breach as a set,
* 1.16.10a: it may decline a payable cost), searched depth-first from the caller's order (M4) for up to STEAL_SET_SEARCH
[remoteAgendaOdds]
/** Chance an unseen card in a remote's root is an agenda (Jeff: higher the more the Corp has put into the server). */
[if]
// B4b (b): no agenda where the root allows none (runnerRootKinds: 3.6.1, 3.2.1, 3.3.1); k facedown cards of one remote
[return iceBump(rootAgendaOdds(state, onePool(state]
// untangle U5 V1: over the Runner's one hidden-card pool (hiddenPool.ts rootAgendaOdds), the joint shape kept
[marks]
// B4a 7(b): a card seen before a shuffle is in R&D at 1 / n0 a place, not where an exact mark is. B4d (a): the engine's
[if]
// R-D 2a (R-205): a marked agenda through the steal's owner, its additional cost on the purse (rules 1.16.10a-b); one
// that wins (R-D 2b) pays it at no price and takes no 'when stolen' damage (10.3.1a, c)
[rdWin]
* R-D 2b item 6: the chance an R&D breach's accesses steal a winning agenda, place by place as rdWorth prices them: 1 less
* the chance no place does (red team S4). A known agenda counts only where its additional cost is payable (1.16.10b; review R1).
[ARCHIVES_CHOSEN_ODDS]
* Share of the deck's agenda odds a facedown card in an Archives with no ice keeps (plan.archivesChosen).
* Jeff (2026-11-04): Vic still ran Archives far too often against Startup Regards. Measured in self-play
* (Vic vs Startup Regards 6 games, Kessleroid vs Big Brain 4): 33 Archives runs for 0 steals, 0 agendas
* among the 57 facedown cards there. 0.3 -> 0.05: a Corp flooded with agendas still discards one now and then.
[stealTax]
* it can't steal (plan.stealCosts; Gemini audit, 2026-11-01).
[accessCredits]
* B4d (d), the exploit hunt's finding 1 (the trash lock): the credits the Runner has left at the access of a run on this
* of "the credits left at the access": stealTax and trashNet read it. A stopgap: R-14l (R-C1, the walk's end board)
* replaces it.
*    (encounterAction breaks every subroutine priced 1 or more; red team RT4, the Tithe board pinned under R-14l).
*    During the run on this server (RT6): creditsAhead (the rezzed ice further in, the toll), plus what the ice being
*  - The purse (RT5): runBudget (the credits that pay only during runs count before one: Methuselah, Touchstone, Trick
[if]
// R-D 2c-2 (R-211, red team S4): the run that breaches this server (breachedServer: Maintenance Access's HQ on its
[a random HQ access is an agenda, countin]
* plan.knownHq (Jeff, 2026-11-04: against a Teia with an open HQ the Runner kept running it for nothing):
* the chance a random HQ access is an agenda, counting the cards the Runner knows are in HQ (accessed there,
* or revealed) at what they are and only the rest at the deck's odds. Without it every HQ card was a
* random unseen card however often the Runner had looked.
[const { agendas, known } = hqKnown(state);]
// I83 (issue #83): the seen cards surely still there, agendas and the rest (sureInHand, one matching; 10.2.2b, 1.12.3).
// Per code (B4a 7(a)) one facedown discard took every singleton seen card out, so each Corp turn wiped HQ's knowledge
[purse]
/** R-C1 W2 (Rev 1 S2): the walk's end board's purse at the access, read in place of accessCredits and accessClicks. */
[noSteal]
* R-D 2a commit 3 (R-204 F4, red team S4): the walk's end that cannot steal or trash (its row 19, "the Runner cannot
[BreachPurse]
* R-C1 W2 (Rev 1 S2): what the walk's line leaves the Runner at the access: the pool, the run-only credits that may still
[fund]
* R-C1 V3 (Rev 1 S3): the part of `runOnly` that vanishes as the run ends: the bad publicity fund (rules 10.6.2, 10.6.3b:
* returned to the bank at step 6.9.6b) and a run event's bonus credits (Overclock); R-146: also an event's hosted credits
[purseSpend]
* R-C1 V3 (Rev 1 S3, "the payer"): `credits` paid at the access from a purse, in spendCredits' order (cardEffects.ts
* 10.6.2, 10.6.3b). R-146 (S5, ruling 15:10Z): the kept credits are priced as the walk's money part prices them
[accessTag]
* R-C1 V3 (Rev 1 S2): a tag the Runner takes at the access the purse is for (Public Access Plaza's trash, BANGUN), priced
[return onSteal.reduce((n, d, i) => n + (d > 0 && !]
// R-D 2b (red team S2): a steal that wins does no "when stolen" damage: the checkpoint's win (10.3.1c) ends the game
[knownWins]
/** A known agenda (by code) in a central whose steal wins and whose additional cost the breach can pay (1.16.10b; review R1). */
[unseenAgendas]
* Untangle U5 V1-4 (arm Apts, rev 1 S3): the agendas still in the Runner's hidden-card pool (hiddenPool.ts; the decklist less
[hqAgendaWorth]
* points and steal damage (as rdWorth prices a marked R&D agenda; V1-4, rev 1 S3), the cards it doesn't know at the
[worth]
// R-D 2a (R-205): each sure agenda through the steal's owner, its additional cost on the purse (rules 1.16.10a-b)
[accessSteal]
* R-D 2a (brief rd-2a-trash-steal-tax.md rev 1, R-205, R-155, red team S3): the one owner of a steal at an access, read by
* (declining saves both). `after`: the purse the steal leaves (spent only when the steal is taken). `wins` (R-D 2b, the
* caller's stealWins on the agenda's points): the steal ends the game, so no damage and its payable cost at no price.
[if]
// R-D 2b (red team S2, M2): a steal that wins ends the game at the checkpoint (10.3.1c) before its 'when stolen' damage
[damage]
if (wins) fire('winSteal'); // the lockstep's `winSteal` tag: a winning steal through the owner (R-D 2b folded in)
[canPaySteal]
/** R-D 2a (Corp co-read K3, F173): can the Runner pay every additional cost to steal `agenda` here (rules 1.16.10b)? From a plain state with no purse. */
[unseenSteal]
* R-D 2a (R-154, red team S2): an unseen agenda's steal. The cost, the decline and the damage are each agenda's own, averaged
* of them wins (R-D 2b, unseenStealWorth: 1.17.1, 10.3.1c), each winning share through accessSteal's `wins`. Where no agenda there wins or adds a cost of its own, every agenda
* (stealHit), as before.
[const { left: purse, pool } = accessCredits(state,]
// B4d (d): the credits left at the access, after the run's ice (accessCredits), not the purse before the run
[trashedWorth]
* R-D 2g (brief rd-2g-uninstalled-trash.md rev 1, R-225): the Corp's loss when the Runner trashes this accessed card, read
[accessTrash]
* trashNet on the walk's purse (R-C1 W2 Rev 1 S2): the net, never below 0, and the purse the trash leaves; undefined where
* the engine offers no trash or the purse can't pay it. V3 (Rev 1 S3): only the part of the cost that is not the fund's is
* priced on the slide (purseSpend). V3 (Rev 1 S2): the tag after the trash is priced at the access's clicks (accessTag).
* R-D 2a (brief rd-2a-trash-steal-tax.md rev 1; was purseTrash): the one owner of a trash at an access, read by the walk
* (purseTrashes) and by the access decision (accessAnswer). R-D 2g: the card's worth by its zone (trashedWorth).
[purseTrashes]
* R-C1 V3 (Rev 1 S4, class (g)): the trashes of one breach on one purse, spent once. The best net trash first (each priced
[BreachWin]
/** R-D 2b item 6: where serverWorth writes the chance its breach steals the game (10.3.1c), for serverValueWin. */
[fw]
// R-D 2b item 6 (red team S4): the chance the breach steals the game, 1 less the chance no steal does; `fw` the share of
[traps]
// R-181: each access less what a trap there would do (centralTraps), outside the hqRepeat debt's factor (red team M6)
[chosen]
// plan.archivesChosen (Jeff, bug report #5): facedown cards are ones the Corp chose to put there (discards,
[known]
// B4a 7(c): a facedown card the Runner surely knows is what it is (a known agenda a sure steal), the rest unseen
[knownAgendas]
// R-209, R-D cp fix B: the agendas it surely steals here are one set (Archives is accessed whole, 7.3.2), priced by the
// (10.3.1c) the unseen ones add nothing, else they add their odds as before
[at]
// R-C1 V3 (Rev 1 S4): on the walk's purse, one purse spent once over the root. A known steal's additional cost is paid
// R-D 2a (R-155): the purse is spent only by a steal the Runner takes (accessSteal: a declined one leaves it)
[steal]
// R-D 2b: a steal that wins (10.3.1c) is the game: its cost paid at no price where payable, no damage (accessSteal's
[tag]
// V3 (Rev 1 S2): on the purse, BANGUN's tag is priced at the access's clicks and the credits the steal left. R-D 2a
// (red team S3): BANGUN hits on the access, so whether the steal is taken, declined or can't be paid
[if]
// untangle U5 V1: seen by the engine's mark too (hiddenFromRunner: runnerKnows, set on access), as the one hidden-card
[if]
// Seen it: only worth coming back to trash it, and never into a known trap. R-D 2a (S4): on an end that cannot steal
[trapShare]
// Not an agenda: a trap (Urtica: 2 net damage plus its counters) or an asset to trash; B4b (c): none where the root
[value -= trapCost(state, card.cardCode, card.advan]
// R-181 (red team S2): a rezzed card that hurts on access (Angelique Garza Correa: 2 meat if the Corp pays 2) costs
[repeat]
// R-D 2e (red team S2, RULE-REPLACE-DONT-STACK): a run that failed here earlier this turn no longer zeroes the server
// ("it stopped us once already"): the walk prices what ended it on the board it left (the ice it rezzed, a stopper
[return serverWorth(state, serverId, extraAccesses,]
// Priced in credits on the point clock (plan.runModel, 2026-10-28; the older flat table was deleted 2026-11-06)
[serverValueWin]
* R-D 2b item 6: serverValue and the chance its breach wins the game (red team S4: 1 less the chance no steal wins, each
* access and root card taken apart, so in [0, 1]). Read by the walk's end worth (walkWorth.ts endParts), which charges a line's
[accessFires]
/** R-D 2a's lockstep (scripts/runner-rework/rd2a/lockstep.ts): what fired in one decision; counted only while a script turns it on. R-D 2g's (rd2g/lockstep.ts): `instead`, an access answer on a run that breaches another server (c0); `zone`, an accessed HQ or R&D card's trash priced by its zone (trashedWorth). */
[runFire]
* R-D 2e's branches, for the lockstep (bar 1): `stopper`, a Runner question gathered with a Corp run stopper
* (runner/walkView.ts); `failed`, a server priced after a failed run there this turn (S2's deleted zero, priceServer);
* `rerun`, a line that ran the server again after a stopper's end (the walk's C1 rerun, traversal.ts `ended`; runner/runLine.ts);
* `tao`, Tāo Salonga's swap read (cards/systemGateway.ts taoSwap, S4: the swap reads the walk's worth).
[accessAnswer]
* R-D 2a commit 2 (brief rd-2a-trash-steal-tax.md rev 1, "The decision"; R-188, R-153): the Runner's answer at an access,
* card answered already chosen, so a spend that leaves a better card unpaid is declined (red team S1). Undefined for any
[breachedServer]
* R-D 2g c0 (red team S2): the server a run breaches, as the walk reads it (inRun.ts inRunOptions' breachAs): Eru's and
* R-D 2c-2 commit 3 (R-211, red team S4): else the server the run will approach (the engine's runDestination: HQ while
[extraAccessWorth]
* R-181 (red team M4): what one more access in this server's zone is worth on this board: serverWorth with the access
[NOTHING]
/** A run's worth at most this over the click's price is no gain (rounding in the walk's sums): reader 1's rule (runner/read.ts), and the run an answer begins (prompts.ts scoreOutcome, R-D 3a c4). */
[noStoppers]
* R-D 2e (co-read E1): the question gathers no Corp run stoppers (runner/walkView.ts gatherRun): the Corp's rez model's
* port (runner/inRun.ts rezLine) reads the Runner's line as before 2e, so the Corp's stop decision keeps its one owner
[successDraws]
/** Cards the run's card draws if the run is successful (Jailbreak): a success rider, priced by walkWorth.ts successRiders at cardRate (R-D 3b B2). */
[successCredits]
* Credits the Runner gains if the run is successful (Clean Getaway; Red Team's `take`). R-D Part 5 (R-193): the gain is
[successTake]
/** R-D Part 5 (P4): credits gained per credit the Corp loses on success, up to `upTo`, sized at the end's Corp credits (Transfer of Wealth: 3, 2 each). */
[successFrom]
/** R-D Part 5 (P7): the installed card the success credits leave (Red Team's hosted credits), by instance id. */
[alarmClock]
/** Alarm Clock's run under way (bypassesAhead, from the run's effects): the first ice encountered can be bypassed for 2 clicks (plan.bypass). Never planned (R-D 3a c4). */
[uses]
// apply on this board and that fits an ice of the run (R-C1 S fault R-24, rules 1.17.1a, 6.5.8a: Malandragem at threat
[fx]
// holds (countersWorth, as addRigCard sums: R-C2 Part 1d, R-143, the hook no longer prices them)
[BypassMode]
* One mode of a rig bypass card (its entry's runFacts.bypass) as facts (R-C1 W0b, plan 8b's one mode-and-fit function):
[bypassModes]
* and fits the ice, each its own option). Fit with mode on both sides since R-C1 S fault R-24 (rules 1.17.1a, 6.5.8a,
* 9.3.6f).
[runRestWorth]
* What the rest of a run in progress is still worth to the Runner (plan.runRest; Jeff, 2026-11-05, thread
* "Find why AI card valuation misses cards"): the breach, less what the ice still ahead will cost to get past
[return Math.max(0, serverValue(state, breachedServ]
// R-D 2c-2 (R-211, red team S4): the server the run breaches (breachedServer), not the attacked one
[paid]
// R-C1 V3 (Rev 1 S3): on the walk's purse the fund pays first and costs nothing (purseSpend)
[trashNetNoPurse]
/** trashNet without a purse (runRestWorth and accessCredits: no purse, R-157): as it was before V3. */
[spentBoard]
/** The walk's end board after the access spent part of its purse: the pool's credits are the board's (Rev 1 S1). */
[bypassFirst]
/** S-Dobrado: the first ice encountered is bypassed (plan.bypass). */
[derezOne]
/** Window of Opportunity: a rezzed ice is derezzed as the run begins (plan.bypass). */
[runBypasses]
* The bypasses the Runner would use on a run on this server (plan.bypass):
[s]
// A run still to start takes its click first (plan.tagNoClear: what's left to clear the tag with)
[bypassesAhead]
* During a run, the ice further in that the Runner's bypasses will skip (plan.bypass;
* rules 6.5.8a): the run's S-Dobrado or Alarm Clock while their encounter is still to
```

## src/ai/search.ts

```text
[decideCorp]
* The Corp: the one pipeline (corp/core.ts corpDecide, Stage B1), the rule-based AI's ranking at Q7 and the search
* over it as the look-ahead. Before Stage B1 this file kept its own copy of the pipeline's order.
[if]
// Only one sensible move: no need to think it over. (No lead test: the order's scores are positions, Stage C
// c0-rulings 16:00Z (9))
[return this.search(state, ranked.slice(0, this.opt]
// The look-ahead's own decisions made frames of their own, gone as they returned (B1b): this decision's is current again
[decide]
* The Runner (the Corp's pipeline is decideCorp): the one order (runner/core.ts runnerDecide, R-B B1) over the base
[if]
// Only one sensible move: no need to think it over. No lead test (R-C2 Part 2a, as the Corp's look-ahead: the run rows
// moved onto the board's scale, so a lead in the old units means nothing; Hard is off)
[known]
// plan.keepKnownHand: grip cards the Corp has seen stay as they are
[fixedRd]
// plan.keepKnownRd: R&D cards the Runner knows exactly, the Corp saw stay put too
```

## src/ai/stepCounts.ts

```text
[chainStats]
* F117 step 0 counts (item 5, bar 10): widened chains by source and depth, Runner prompts answered on the root
* answers per prompt (`used`). Counted only with `on` (tests/setup.ts and the scripts; speed pass lever A); play never reads
[runTermStats]
* The run term's asks and decided ones, with ruling 10's counts: settles stopped at the depth cap (`capped`), at a Runner
[runnerOtherKinds]
/** `runnerOther` by the prompt (its card and step, or its kind) and the run's phase, for the fire run's report (ruling 11.2). */
[swallowed]
* Lever G red team ruling 1: a throw other than the engine's IllegalActionError that an AI catch turns into "no board"
```

## src/ai/synergy.ts

```text
[tuning]
* R-C2 Part 3 F5: the move nudge (the own-deck synergy and opponent-reading bonus added to a move's score, capped at
* MAX_NUDGE) is deleted with its last family (cleanTags): a move's worth is the board's own.
[tuning]
/** Weights, tuned with AI-vs-AI batches (scripts/ai-match.sh, archived 2026-12-03; today scripts/corp-losses.ts). */
[plan]
/** Planning terms (round 2): each can be switched off for batches. */
[tagTrashNow]
/*
* Round 2 batches (663 deals per piece, 2026-10-25): Runner, all on +10
* games over round 1; leaving one out: saving up was worth +6, tag
* threat +2, urgency +1, breakers for seen ice -4. Corp, all on -31: ice
* placement cost about 23 games as a flat bonus (now reworked to shift
* between choices), tag threat -4, score setups +1. Noise is about ±16,
* so only ice placement was a real signal; the rule is to keep pieces
* that play more like a person unless they are clearly negative.
* (urgency only fed serverValue's old table, so it went with plan.runModel's off path, 2026-11-06.)
[tagTrashNow]
/** On the Corp's turn, with a click and 2 credits, a tag's worth leaves out this turn's resource trash, which the trash action itself takes (Jeff: the Corp never trashed Sebastião's connections). */
[runnerReply]
* The exposure check by what the Runner can pay, not by layers of ice (Jeff, 2026-10-29). Off: self-play
* 39.0% (old rule 41.3%), new Corp vs old Runner 43.1% (45.8%); without income 38.9% / 44.1%; no
* exposure check at all 36.6% / 42.3%. Agendas waited in HQ and were raided there. Deleted 2026-11-06
* (outOfReach stays: lethalHq and the steal odds use it).
[runnerReply]
/** Jeff, 2026-10-28: the Corp's planner plays the Runner's next turn out (the Runner AI on the board, hidden cards guessed) and scores what it leaves (runnerReply.ts). Kept (cleanup lane 1, 2026-12-04): remove after learned round 1's ablations. */
[turnPlanner]
/** Per deciding side (Jeff, 2026-10-28): Normal plays its best few actions through to the end of the turn and picks the best turn (turnPlanner.ts). Kept (cleanup lane 1, 2026-12-04): remove after learned round 1's ablations. */
[iceProtects]
* Install-worth side check, probe P1 (AI Coordinator addendum, 2026-11-08): the Corp prices its installed ice by what
* it protects (iceValues.ts protects): the break cost is the cap, scaled by the server's stake. Corp only.
* ON (2026-11-08, with plannerAgenda): +8.4 ± 2.1 paired (run 42516641684 vs fresh base 42511678009, games 0-3;
* 42.5% vs 34.1%), agenda stuck in HQ -4.5 ± 2.1; about +15% time per decision for the two (threat-profile.ts).
[clearinghouseRez]
* Phase 2 O4c (opening-audit/report.md): Clearinghouse is rezzed before the Corp's turn begins, so its trash can fire
* (corpAI.ts springsOnAccess; rules 8.5.2, 5.6.1b-d). Off: every Hostile asset was treated as an access trap and never
* rezzed on the Corp's turn (0 of 119 Clearinghouse installs fired in run 42558416772).
[winNow]
* Bug report #33 (Jeff's Runner test game 1, 2026-11-09; Corp, Normal and Hard): an exact search of the Corp's turn for
* a line that wins the game, played before any judgement (winNow.ts; rules 1.17.2, 1.17.3). Off: the planner and
* Hard's look-ahead play on with the rule ranking, which missed a one-turn win through Slash and Burn Agriculture.
* Step 2 (spec-step2-delete-redundant.md, 2026-11-10): kept without a batch. scoreNow does not cover it: winNow also
* wins by flatline and by a 7th point that does not come from scoring an agenda, and its lines are tried before
* keepsScore lets the Corp's own pick stand.
* Kept (cleanup lane 1, 2026-12-04): remove after learned round 1's ablations.
[scoreNow]
* Corp redesign, counted scoring C1 (spec-counted-scoring.md; stage 0b's score-this-turn half measured +2.9 ± 1.7): the
* same exact search as winNow with the target "score an agenda this turn" (winNow.ts scoreNowAction; rules 1.17.3a-c,
* 1.18.1, 5.2.6f), played after winNow and before any judgement. Off: the rule ranking and planner, which ended about
* 0.4 turns a game without a score the search found (ice, an asset, a draw or a purge instead). ON: +1.1 ± 1.6
* paired (run 42786339692 vs 42784619451, games=3), inside noise and within the ship rule.
[scoreInTwo]
* Counted scoring C2 (spec-counted-scoring.md; stage 0b's two-turn half measured +3.0 ± 1.8): a two-turn score the
* counting check finds (countedScore.ts scoreInTwo: the server holds through the Runner's turn against its credits
* and click credits, rules 3.4.3a, 6.9.2b-c) is held in the Corp agent's memory and played: its steps first, the
* spare clicks the Corp's own (played as picked: the post-pick veto went in untangle U3-del and U-M commit 2), the
* agenda finished next turn (1.17.3a, 5.2.6f).
* ON: +5.1 ± 1.9 paired (run 42786343982 vs 42784619451, games=3); both ON +7.2 ± 2.1 (run 42791327244); the
* shipping pair at 10 games +2.8 ± 1.1 (run 42800495659 vs 42797275838; games 3-10 alone +1.4 ± 1.3).
[ownIceKnown]
* Bug reports #39, #41 (Jeff's Runner test games 7 and 9, 2026-11-09; Corp only): the Corp's own unrezzed ice is priced
* as it knows it (effectValues.ts ownIce: the real ice when its rez budget covers it, passed when not; rules 3.4.3a,
* 6.9.2b-c) in runSuccess and stealOdds. Off: the Runner-side pass rates, so an agenda behind a Pharos the Corp could
* not pay for (game 9 T16) or a rezzed Boto the rig breaks plus an unaffordable Tatu-Bola (game 7) read as defended.
* (The pricing was reach.ts knownIce, plan.reachStrength's copy; it moved into ownIce when plan.reach was deleted.)
[hiddenDraws]
* Phase 3 S6 (spec-search.md; Corp only): the planner plays its candidate turns from a guess of R&D, not R&D itself.
* Without it a playout that draws (a click to draw, Hedge Fund's riders, Petty Cash) drew the real top cards, and the
* Runner reply then accessed HQ holding those real cards: the Corp priced lines on cards it can't know (rule 10.2.2a:
* the cards in R&D are hidden information). The guess is runnerReply.ts guessHidden at the decision's own seed (the same deal
* for every candidate, plan.plannerSeed), so R&D positions both players saw stay put (knownRdSlots) and the Runner's
* grip is the reply's guess. The plan memory then re-decides after a real draw (its key holds HQ). One deal per
* decision: every candidate and its held line start from it, and later or multi-card draws take its next cards.
* Measured (scripts/hidden-draws.ts, 24 games): 50.8% of Corp planner decisions had a line drawing the real R&D;
* the guess changed 22.2% of those picks (control 2.2%). ON (Jeff 2026-11-10, "ship the honest version"): -5.4 ±
* 2.3 at games=3 (run 42733984975 vs 42733969084): what the peek was worth; it resets the base.
[oracle]
* Tuning pass round 2, phase 1 (Fable spec 2026-11-08, spec-round2.md): measurement oracles. Each gives the Corp an
* answer it can't honestly have, one at a time in a batch (plan_off=+oracle.<name>), to measure what that knowledge
* is worth before anything is built for it. Every hidden read lives in oracle.ts. Never a default (codeHealth test);
* off for the Runner (sideOff.runner). grip: the Runner's whole grip counts as seen. safestRemote: the Corp is told
* whether the Runner AI steals a remote's agenda on its next turn. rd: the Corp knows its own R&D order. think (AI
* Coordinator 2026-11-08, a decision-quality ceiling, not knowledge): the Corp planner plays 8 candidates, the best agenda
* install and advance always among them, against 4 Runner-reply samples. gripThreat / gripReply (Phase 2 K0,
* design-k1.md call 1): grip's knowledge in one channel only, the threat's (and the Hard search's) deal or the
* planner's played-out Runner reply, to find where grip's worth flows. (Stage 0b's countedScore and centralsLight
* instruments were deleted once plan.scoreNow and plan.scoreInTwo reproduced them, spec-counted-scoring.md.)
[runnerDebts]
*   hqRepeat         I83 rev 1 F8: a same-turn HQ re-run is worth half per earlier run (runs.ts serverWorth), covering for a
*   mulliganRule     R-C1 CP2 O, A8: the Runner's mulligan by its own rule (prompts.ts mulligan); off: the answer chain decides
*   fullShareShuffle O, A9: a full Read-Write Share is trashed to shuffle its 4 back (runnerAI.ts readWriteFullShuffle); off: ranked
*   tag              R-C2 Part 3 F5: REMOVE_TAG's flat score (runnerAI.ts scoreMain; RUNNER_TERMS tagRemoval*), covering for
*                    the clear's price on the tag clock (tracker F134: the clock's flat clear; F166: its regime A per-turn
*                    and 0.1 an extra tag); its deletion lost people's clears 23 -> 10 (r-c2/part3); off: the board's difference
* R-C2 Part 3 (F3, Jeff's Sourdough rules) deleted shareHostPick (A5) and methuselahFeed (A15) with their rules: the
* answer chain picks the share's host card and Methuselah's feed. A9 stays (red team S1: Jeff's bug #8).
*   dig (R-C2 Part 3 F6): digValue's Runner half on a draw below the hand size (runnerAI.ts scoreMain), covering for the
*   grip's draw value, which nothing else prices; off: a draw is the board's difference (its deletion lost people's draws).
*   dominated (R-C2 Part 4b, R-184): the Runner's planner drops the credit click while Telework pays more (turnPlanner.ts
*   order and intake); its deletion lost g10 by 2.2 SE in Telework decks: it covers for the intake of four (R-179: a
*   near-transposition) and the cRoot cliff on money moves (R-202); off: the credit click joins the intake.
[corpDebts]
*              deletion arm, untangle U3-del commit ad3768f, which cost -2.0 ± 0.94 paired at g10 (u3del/bar-2-strength.md)
*              covering for the tag's price (a tag the Runner clears on its turn); off is its deletion arm, U3-del
*              commit a31d1c7 (Jeff's report-22 trash lost; tagged trashes -6.6 SE, u3del/bar-1-3-lockstep-reads.md)
*              pick before the 2 credits and the draw (untangle U-M D6, umirror/d6-trace.md); off: the chain answers
*              worth (placedCounterWorth), which the board value does not hold (U-M D20); off: the chain answers
*              safe, which the look-ahead does not price (a culprit of the U-M fail split: its arm +2.0 ± 1.9 over the
*              tip, g3 + NRDB, undid the bioroid-remote and fruitless-HQ reads); off: untangle U-M commit 2's
*              deletion, every proposal offered. The re-test after a learned round may split it into B0/B4, B2, B9
*              ice from HQ in front (placement.ts assetCover), covering for the risk the Runner trashes it (Jeff's
*              report-39; Jeff kept it 2026-12-01 12:37Z, U-M split arm 3 +1.11 ± 1.14); off: U-M commit 3 (cf5b0d1f)
[sideOff]
* Plan switches off for one side only (Jeff, 2026-10-29), on top of
* tuning.plan, as PLAN_OFF writes them (name or name.key). Head-to-head
* against the old Runner (2,210 games each): Runner-reply Corp 41.9%; with
* 10 pieces off for it 47.8%. Putting groups back on: flatRates 47.7,
* damage + tag clocks 48.7, subCosts + runModel + cardFixes 46.9 (noise:
* back on, they replace hacks), modelHacks 44.7 and effect + counter values
* 45.4 (lose: off for the Corp). The same 10 off for the Runner cost it
* 6.9 points (old Corp 33.3% -> 40.2%): on for the Runner. Then, from
* 48.3% with those 4 off: effectValues back on 46.4, model rez hacks
* 46.4 (lose: off); counter values 47.8, purge 48.7, bonuses 47.7,
* iceAdvance + finish + conduit 47.6 (noise: back on). The model rez
* choices lost because they rezzed Manegarm, Anoetic Void and AMAZE on the
* Corp's turn (44.4 vs 46.8); keeping run-timed cards for the run made
* them even (46.3): back on.
* 2026-11-03 (Jeff): effectValues back on for the Corp after rezPaid (a rezzed card was charged its rez cost
* again): 49.5% vs 47.4% off (663 games); rezPaid alone 49.0%. About 23% slower per Corp move (206 vs 168 ms).
* 2026-11-04 (Jeff, bug report #13: the Corp never trashed Sebastião's resources): tagTrashNow, ownTrashRisk and
* hqTrashCost on for both sides lost the Corp 4 points (44.8% vs 48.1%, 663 games); Corp-only 48.0%, Runner-only
* 47.2%. The fix is the Corp's (it is the side that trashes), so the Runner keeps the old tag values.
[FOLDED]
* Switches folded into the code by review item 6 (2026-11-07): always on, their off paths deleted. A PLAN_OFF or
* planWith naming one throws, so a batch written before the fold can't silently test nothing.
['oneSetupRule',]
// Tuning pass 1 (2026-11-08): Nanomanagement/Touch-ups' own bonus deleted, the rank went to plan.finishSetup, deleted in step 2 (counted scoring plays the finish); +0.0 ± 0.2, run 42403917371
['plannerHold',]
// Phase 3 S4 (spec-search.md, 2026-11-09): plannerHold folded into plan.searchLines (the hold that builds a window);
// searchLines itself was deleted in step 2 (2026-11-10): counted scoring (plan.scoreInTwo) decides that hold now
['scoringNoAsset', 'assetCover', 'assetPa]
// Asset cover (2026-11-12, bars/asset-cover-x.md, run 43331672692: -0.3 ± 1.6 vs 43264551835): the scoring remote is never an
// asset root (3.3.1), an econ asset goes behind the cheapest ice in HQ, any asset or upgrade goes to a waiting iced remote
['matchPointRez', 'rdOwnOdds',]
// Match point rez (2026-11-13, spec-match-point-rez.md, bars/match-point-rez.md, g10 +0.1 ± 0.3 run 43468233993 vs
// 43468203978): a rez that stops a game-winning run is made (rezModel matchPoint), and the Corp's R&D odds are its own
// list's (rezModel rdAgendaOdds, R4's pool)
['terminalClock',]
// Audit Step 1 (2026-11-14, spec-step1-terminal-price.md, bars/terminal-price.md, g10 -0.1 ± 0.4 run 43540429113 vs
// 43540407576): a game end inside a sampled Runner reply is priced on the point clock from the reply root's board
// (valueModel sampledEndWorth), not evaluate's ±1000
['corpCore', 'rolloutLines', 'agendaTimin]
// Step 4 Stage C7 (spec-step4-corp-core.md 2.1): read only by the hand-set move ranking (corpAI.ts), deleted with it.
// corpCore and rolloutLines: the order and the rollouts' lines are the only Corp; agendaTiming, tankProtection,
// tankNoEtr, moneyTarget (a weight): the ranking's own terms; plannerBuild, plannerAgenda: the planner's builders over
// the ranking, replaced by the order's agenda and build slots (corp/candidates.ts plannerIntake)
['holdWalk', 'holdWalkTags', 'holdWalkCre]
// Stage D item 1 branch 2 (ai-hold-walk, brief 5.7): the hold count's walk and its commits' temporary switches; the
// count as on beta (iceCreditNeed summed per rez set) and keepFor's own sum were deleted with them
['ownTrashRisk',]
// 2026-11-25, F108: the tagged risk it switched off for the deciding Corp is deleted for both sides
['modelRez', 'iceGripCap', 'pointClock', ]
// Cleanup lane 1 (2026-12-03): always on in play, off paths deleted; their comments are in docs/ai-history.md
['bypass', 'openSteal', 'openStealUnrun',]
// Cleanup lane 1 group 3 (2026-12-04)
[DELETED]
* Off switches deleted with every path only they reached (audit Step 3, spec-step3-deletions.md group C): each lost its
* batch and never shipped on. A PLAN_OFF or planWith naming one throws, as a folded name does.
['threatLeaf', 'threatSpend', 'calibrated]
// C1, the threat-leaf family (item 3 rounds 2-3, 2026-11-07)
['plannerPatchesOff',]
// C2, the planner search's ordering patches off (item 4, 2026-11-07)
['reach', 'reachStrength', 'reachTime',]
// C3, the Runner capability model (Phase 2 K1-K3, 2026-11-09; reach.ts deleted, ownIce keeps knownIce's live path)
['searchSamples', 'icePacingPriced',]
// C4: Phase 3 S3's close-call re-samples (2026-11-09, -4.2 ± 1.8), and #43's ice-pacing guard dropped (2026-11-09,
// about -7 through over-icing; #43 T7 pinned known-failing in tests/icePacingPriced.test.ts)
['oneCurrency',]
// C5: structural review item 1's one-currency Corp ranking (off since its stop rule, 2026-11-07: 22.2% vs 36.7%)
['icePosition', 'hqHeld',]
// Step 4 Stage C7: off switches read only by the deleted ranking (icePosition: Scatter Field's install score; hqHeld:
// the ranking's hqNoSafer)
['pettyCashFirst',]
// Step 4 Stage C7 leave-one-out: on, but the rule it switched applied in no recorded decision and no pin needs it
// (c7-leave-one-out.md); the path without it is left
['replyContenders',]
// Untangle U1d commit 2 (2026-11-30): the reply's contenders round (off since 2026-11-08, -0.6 ± 2.2 for +19% time);
// the reply budget (runnerReply.ts ReplyBudget) is the one owner of the samples
['runCreditsSlide',]
// R-D Part 5 (R-193, brief rd-part5-payoff.md rev 1): the run's success credits on payoutSlide (off since 2026-11-05: no
// batch gain, castWhileAble); replaced by the walk's EndParts.payoff on the credit owner's slide and the success end board
['rezMoney', 'rigEffects', 'rdTurnsLeft',]
// Cleanup lane 1 (2026-12-03): no reader (rezMoney) or off in all play (the rest); their comments are in docs/ai-history.md
[DELETED_ON]
* On switches deleted with the code they switched on (ai-threat-delete, 2026-11-16: Step S measured the Corp's threat
* prediction off as no loss, g10 +0.8 ± 0.8, 0.65x time). Unlike DELETED, the path left is the one they turned off.
[DELETED_PARTS]
/** Parts of an object switch deleted with the code they switched (runnerDebts.taoFloor: R-D 2e, c904092, with entryCost's floor). */
[checkSwitch]
*  isn't its object switch's own key (R-D cp fix C, tracker F162, F194: one was accepted, so a debt could stay on). */
[switchKey]
/** A switch key (no + or side) checked and split: name, or name.part; three parts throw (red team R10). */
[planWith]
/** The plan with `keys` switched off (a key written +name turns it on). A bare object switch's name sets every part (red
*  team R8: `+runnerDebts` once wrote `true` over the object, so every part read undefined: off). */
[export { actingSide, asSide } from './pricing';]
// The deciding side and its plan live in the pricing context (pricing.ts, structural review item 6)
[if]
// The Runner's only: the Corp's hand-keeping lost its batch (2026-10-25; docs/ai-history.md tuning.keep)
[takeGrain] (beta 6c659d72, F199)
* F199 option 3c (brief runner-rework/briefs/rd-f199-opt3-take-grain.md rev 0 + rulings; a declared approximation):
```

## src/ai/synergyTags.ts

```text
[SYNERGY]
* By card code: each card's `synergy` in its set's file in src/ai/cards/ (one entry per card,
* 2026-11-03). Filled in by src/ai/cards/index.ts when it loads: this file imports nothing from
```

## src/ai/threatModel.ts

```text
[turnSeed]
* What is left of the Corp's threat model (structural review item 3, 2026-11-07), deleted 2026-11-16 (ai-threat-delete,
* Step S: Corp threatValues off on beta 514eeac, g10 +0.8 ± 0.8 over 2,209 deals, 0.65x play time). Its off path is
* what the Corp plays: STEAL.run times the pass odds for a remote (effectValues stealOdds), PACE shares for HQ and R&D
* (iceValues serverStake). Two helpers it shared stay here, unmoved: the turn's seed (the planner and the Runner reply
```

## src/ai/turnPlanner.ts

```text
[PLANNER]
* The whole-turn planner for Normal (Jeff, 2026-10-28; plan.turnPlanner).
* (plan.plannerHand: the cards-in-hand values of handValues.ts).
[workCap]
* Untangle U1w (brief untangle/briefs/u1w-work-cap.md rev 2): the work cap on one Corp look-ahead decision, in
* decisionWork's unit, a structural bound on runaways (docs/ai-priced-quantities.md), the reply budget's `over`: the
* p99 over look-ahead decisions counted by the built meter (84,995, step 0b, run 46516715655) rounded up, touching 1.0%
* of them (step 0's harness read 69,051; rev 2 item 5 re-sets the cap to the built count's p99).
[WORK_UNIT]
* Untangle U1w (brief rev 2 item 1): the work meter's unit, 10 x evaluate entries + walk questions + end-board worth
* computes / 3 (evaluate.ts evalCalls, walk/traversal.ts walkWork). Round weights from step 0's grid (run 46510108121: rank
* correlation 0.82 with a decision's ms), a guard's unit, not a fitted value. Counts, never ms, so a decision plays the
[decisionWork]
* The work meter of one Corp look-ahead decision (U1w): the work counted since it was opened, read as a difference of the
[runOutcome]
* R-C1 W2 reader 4 (Rev 1 S8): the run asked from `state`, its worth and the board the rest of the turn plays on (its end
* not played). Undefined for the Corp. Untangle U1c commit 2: the fenced path's runWorth and runCredits ports are gone.
[reply]
/** The opponent's next turn played out from the end of this one, scored by `leaf` (plan.runnerReply, Corp): `call`'s samples (untangle U1d: the budget's asks). */
[intake]
* The Corp's candidates the planner plays out (Step 4 Stage C3), from the order (corp/candidates.ts plannerIntake,
[line]
* The Corp (A1, brief-playout-lines.md): a fresh Corp line for one playout (corp/core.ts playoutLine, passed in by
[currentDecisionSeed]
* plannerSeed: the seed of the decision being planned (game, turn and clicks left: threatModel.ts turnSeed mixed with
* next decision of the turn gets a fresh one (Fable review, 2026-11-07: a seed per turn made one bad deal steer every
* decision of the turn, stuck in HQ +3.5 per 100).
[counters]
// R-C1 W2 (the seam table's positionKey row): the Runner's plan is followed only from the position it planned, and a
// inputs), so they are in the Runner's key; the Corp's key is unchanged
[dominated]
* planner (the order's pick and planTurn's intake) while the L-48 debt plan.runnerDebts.dominated is on (R-C2 Part 4b,
* R-184: its deletion lost strength; the Corp's planner read went in untangle U-M commit 4). Jeff 2026-10-30: the
* planner could pick the basic click just to steer the rest of the turn.
[again]
// R-C2 Part 1e (R-179): a second run begun on the line (`again`: a run event's play, or its server prompt's answer) is not
// that row (`skip`) and takes the next row of the board's ranking (`back`), where it used to end
[runStarted]
* plan.plannerRunEvents (Jeff, 2026-11-05, thread "Find why AI card valuation misses cards"): a run a card starts
* (Tailgate, Kompromat, Clean Getaway, Red Team) is priced like a plain run, with the card's riders, instead of
* ending the playout at the run's start with the card's cost paid and nothing for the run. The planner picked the
* plain run over every run event for that reason: in self-play run events were held on most turns.
[out]
// the board the play left (R-D 2c c2, R-190/R-189, red team S3: no card option charges a click any more), so the one
[seen]
// F117 D1, the line frame: the seen arrivals the line holds (named by a search of the side's own deck, known at the
// prompt answers and its leaf are priced with them known, never its rankings (ruling, rev 2: the line frame stays off
// the rankings). A look inside the playout makes nothing seen (the same card in every deal only)
[outOfClicks]
// Out of clicks, the turn can still score an agenda the last click finished: scoring costs no click (rule 7.1.1;
// Jeff's bug report, 2026-10-31: Petty Cash first, then two advances, looked like leaving the agenda for the Runner)
[replyRounds]
* Untangle U1d: the Runner reply of the decision's lines, as its budget allots it. A line is added as soon as it is
* played, and the budget is asked straight away (`open`: more lines may come), so today's one round plays each line's
* samples right after its playout, in the order it always had; once every line is in, the budget is asked again until
* it is done. Each ask sees every added line's samples so far (the bonus left out); an ask of 0 samples is not played
* (M6), and a call that plays nothing ends that drain. A line the budget gave none keeps n 0. Exported for
[capped]
// Untangle U1w: the budget's cap, asked before each ask and (as the reply's stop) after every step of a sample; once
[a.n += r.values.length;]
// The finished samples only (a stopped one has no value: U1w)
[get capped(): boolean {]
/** U1w: the budget's cap stopped the decision (no further line is played; planTurn scores the lines it has as capped). */
[discardStep]
* plannerDiscard (structural review item 4, folded 2026-12-04): a playout that has spent its clicks over its maximum
[runnerDecisionView]
* real state while what it deals from is the same (red team 8, as corpDecisionView), so the ranking, the prompt
[roots]
// B4a 7(h): the deal reads the map for installed cards only, and the hidden zones by the marks (runnerUnknownSlots)
[corpDecisionView]
* The deciding Corp's own view of `state` for this decision (plan.hiddenDraws; rule 10.2.2a; Jeff: the Normal Corp does
* not see its own draws): the guessHidden deal with the decision's seed, so R&D's order (outside the places the Corp
* A view is marked and is its own view (red team 2026-11-16 finding 4), so a question handed the view does not deal
* they really are (finding 2): the Corp is looking at them. The breach's queue of R&D cards still to access names R&D
* view's cards at the same places. The seed is the same within a click (finding 6): the deal changes only when the
[board]
// Both memories of R&D: the deal keeps the Corp's places and re-points the Runner's (red team corp-rd-memory finding 6)
[meter]
// Untangle U1w: the Corp's look-ahead opens the work meter here (after the plan-memory step; the Runner's planner reads none)
[open]
// A3 on the Runner's side only (untangle U-M commit 4), while the L-48 debt plan.runnerDebts.dominated is on (R-C2
// Part 4b, R-184); the Corp's look-ahead tries its basic credit click too
[intake]
// The Corp (Step 4 Stage C3, spec 1.3): the first K of the order under the two caps, with the two candidates always in
[decisionSeed]
// The hands stay as seen when the decision started (frozen); plan.plannerSeed: one seed for every playout of this decision
[root]
// plan.hiddenDraws (spec-search S6; the Runner's side Jeff 2026-11-14): each side's candidates are played from its own
[budget]
// Untangle U1d: the reply's samples come from the decision's budget, built here, in the decision's frame (M1)
[if]
// U1w (red team M6): once the cap has stopped the decision, the candidates left are not played out
[common]
// U1w (red team S4, S5): on a capped decision the lines that needed a reply are compared on the samples every one of
[work]
// U1w: the decision's work, read before the audit (measurement, uncapped: its replies get no stop) so its work is left out
[if]
// U1w (M5): a capped decision's pick is played, but its line is not kept, so a pick on fewer samples never drives the turn
[redealOf]
* Untangle U1d commit 3 (F138; brief rev 1 item 1): the cards a Corp line drew that the Corp can't know, which each reply
* root's places), less the HQ cards the Runner surely knows (certainHandCards: by code and count, B4 ruling 5, so a drawn copy of a code
[NOISE_PROBE]
* auditSearch's noise probe (measurement, not play; untangle U1d M2): the samples its re-sample of the rule line plays. Fixed
* at 2, the per-line count when the probe was written (spec-search S1), so the diagnostic does not move with the budget.
[leafValue]
/** The end of the turn: hand by what each card will do later (plan.plannerHand), clicks as the model prices them. */
```

## src/ai/valueModel.ts

```text
[counters]
/** Counters, by what they do on the card (Jeff: never by counter type alone). */
[CLICK]
* The click prices (code audit cleanup item 5, 2026-11-06), one place for all of them:
* - CLICK 1.25: a click by default (Jeff: never under a credit). clickRate() is this (RATES.click, 1, was step 1)
*   with plan.clickRate off for that side.
* - clickWorth (handValues): a side's own click priced by the best plays in its hand, 1 to 3 (plan.clickByPlay).
* - AGENDA_CLICK 2 (evaluate): a click spent advancing, priced as what it could have built instead (plan.agendaClicks).
* - payoutClick(): the click a payout card takes (Fermenter, Smartware, profiles paid "every click"). It was the
*   step-1 1 while everything else moved to 1.25, so click-taken money looked cheaper than clicking for a credit;
*   plan.oneClickPrice makes it CLICK.
[creditSlide]
* Worth of `credits` against a need (Jeff): each extra credit is worth 1.8
[KNOBS]
* Settings scripts/human-agreement.ts sweeps to fit the Corp to a human's choices (Jeff, 2026-11-05: his Corp games as
* the teacher instead of fixing one hole at a time). Play leaves them at 1: each scales a rate it names.
[fingerprint]
* Built by concatenation (planner speed 2026-11-12: memo builds it on every call); the same string the array join gave.
[memoAudit]
* On-hit audit of memo (test-only, F117 bar 9 and step 0 item 14, as threatsAudit is for damageThreat; off in play): with
[DrawWhen]
* When the card is played (R-14h, brief runner-rework/briefs/r14h-last-credits-fix.md): 'now', a card in the hand on
[stealWins]
* game is already over is priced on the clock as before). The fact the Runner's steal prices (runs.ts) and the Corp's
* F173 shares (R-D Part 0 ruling, R-209).
[handFilter]
/** Worth of the first card over the hand-size limit (Jeff: you pick the worst card to discard). */
[corpIceMean]
* read this one number (ai-honest-runner-view; red team 4).
[buildTarget]
* Credits a side should build toward from turn 1 (Jeff), from decklist
[moneyReach]
* Money the Corp's credits unlock (Jeff's bug report, 2026-10-31; plan.moneyReach): the best money
[broke]
// plan.brokeSlope (Jeff, 2026-11-05: rez ice when needed, then build back up): the Corp's own first 4 credits are
// worth up to 2.8 each, not 1.8 (a steeper slope all the way to the need made a click for a credit beat installing
// Otto Campaign at 6 credits). Broke, it made no more money than when rich (2.3 credits a turn): a credit click scored
// 1.8 - 1.25 and lost to advancing or installing almost anything, and it went into the Runner's turn unable to rez
[creditsLessCost]
* What `n` credits less cost `side`, as `viewer` prices them (F110, brief tag-clock-input rev 2, part C): sideCreditValue's
[LIQUIDITY_LIFT]
* plan.payoutSlide (Jeff, 2026-11-04: Telework Contract and Fermenter held while clicking for credits): credits a card
* will still pay out sit on the same slide as the credits in hand. Spent credits were priced on the slide (up to 1.8
* each when broke) but payouts at a flat 1, so a broke side never found an econ card worth installing. The worth of
* each credit to come, as a multiple of a flat credit. Runner cards only: on the Corp's Regolith it made taking
* the credits barely better than leaving them, so the Corp drew instead of taking.
[pool]
// plan.liquidity (Jeff, 2026-11-06, his Teia game: the Runner sat on 0-5 credits for 13 turns and never played Sure
// Gamble): credits still on a card can't be spent this turn. Priced from the pool in hand, every credit gained made
// Telework Contract's credits look less needed: Sure Gamble at 5 credits gained 6.1 in cash, lost 3.5 on the contract
// and scored below drawing a card. They sit on the slide from half the need instead, whatever less is in hand, so cash
[pricing]
* Value loops (Jeff, 2026-10-30): a card's worth can depend on another's,
[stateEntries]
* The entries of a value map keyed by the position itself (F3, netrunner-ai/cache-keys/count-note.md and brief-build.md):
[generations]
* The generation key of the stateEntries maps (tracker L-26, B1b rev 1a): a WeakMap can't be emptied, so its clear helper
[askedFreeze]
* Test-only tripwire (F3 brief rev 1, findings 1 and 10): an asked state is read only. With `on`, a state is frozen
[flatlineWorth]
/** Worth of a flatline (plan.flatRates.flatline: the whole game, the Corp's points still to come and the Runner's lost). Owner of a game end (registry). */
[MONEY_REACH]
/** Share of a money operation's net gain that holding its cost already earns (plan.moneyReach): it still takes a click, and a turn. */
[return card ? MONEY_REACH * Math.max(0, moneyGain(]
// plan.heldMoney: less the credit the click that plays it could have taken instead, so holding it is never worth
[BROKE_SLOPE]
/** plan.brokeSlope: the Corp's first credit worth this much more (1.8 + 1 = 2.8), sliding to nothing at BROKE_CREDITS. */
[LIQUIDITY_LIFT]
/** plan.liquidity: credits on a card are worth this much more than at half the need while the side is short. */
[low]
// plan.brokeSlope: `broke` more for the first credit, sliding to nothing at BROKE_CREDITS
[BROKE_CREDITS]
/** plan.brokeSlope: below this many credits the Corp is broke (it can't rez a typical ice in the Runner's turn). */
```

## src/ai/walk/gathering.ts

```text
[Gathering]
* R-C1 W2 commit 0(a) (brief rc1-w2-readers-move.md, "From W1's review", the Corp side's M5): the seam through which the
* A port, not a move (the brief allows it in that case): the gathering reads valuation-layer values (runs.ts breakPlans,
* bodies stay where they are, unchanged; corp/hold.ts registers them once as it loads (as corpAI.ts fills corpPorts). An
```

## src/ai/walk/hosts.ts

```text
[rigHostsOf]
* R-210 (R-D 3a c2; rules 1.13.13: "If a host card changes zones, except by moving from a player's score area to another
```

## src/ai/walk/runCredits.ts

```text
[runCreditKind]
* R-C1 CP1 fix round F3 (brief rc1-cp1-fix-round.md Rev 1 M6; red team finding 6): the one filter of which rig card's
* off these cards (runner/read.ts runOutcome), so the two never disagree on which cards they are. Moved here unchanged
* from runCredits' body: runner/ imports nothing of corp/ (tests/codeHealth.test.ts), and the walk's directory may hold a
[(end of file)]
export const isStealthCard = isStealth; // the engine's own Stealth test, read by the walk's sums and runner/cardCredits.ts runPayers (R-146 R3; CP2 audit: one copy)
```

## src/ai/walk/stoppers.ts

```text
[serverStoppers]
* R-D 2e (brief runner-rework/briefs/rd-2e-stoppers.md rev 1; R-38, R-160, R-220's LEO end; plan rev 1 ruling S5): the
* one collector of the Corp's run stoppers on `server`, as the Runner sees them, for its walk's Corp choice at the server
* none (co-read E2: its stop decision is corp/rez.ts STOPPER_POLICY's). `facts` is the card's U8 entry and `loss` the
* use waits for `up`). Never an unrezzed root card, an unknown ice or a card in HQ (S5: those stay a price). `where`:
* none, 9.2.8; red team M1): only a trigger whose prompt is still pending (Anoetic Void), as walk/tolls.ts reads tolls.
```

## src/ai/walk/tolls.ts

```text
[serverApproachTolls]
* R-C1 W2 commit 1 (R-139): the one collector of a server's approach tolls (6.9.4g), read by both sides: the Corp's
* approach, V4's `corpMay` (CP2). The Corp's run stoppers at the server are walk/stoppers.ts's (R-D 2e). A redirect at the approach (Maintenance Access, Baker) is not read: the tolls are the
```

## src/ai/walk/traversal.ts

```text
[import type { CardInstance } from '../../core';]
* The walk's one traversal (R-C1 W1 commit 0, brief rc1-w1-runner-question.md rev 1, ruling S1 with the Corp side
* 2026-11-28 23:46Z): the order of the steps and what each does to the state it carries, under a reading (the value
* algebra and its cuts), moved unchanged out of src/ai/corp/hold.ts so the Corp's reading (corp/hold.ts corpReading, Walk)
* and the Runner's (src/ai/runner/, W1) sit on the same traversal without either importing the other.
* price. The step rules' comments (rules numbers, cut-table rows) are as they were in hold.ts.
[walkWork]
* Untangle U1w (brief untangle/briefs/u1w-work-cap.md rev 2, item 4): the work meter's walk counters, plain, always on,
* `ends`) are the counting basis and charge nothing back (step 0, run 46510108121: charging the walk memo back counts
* the un-memoized tree).
[corpMay]
* R-C1 CP2 V8, the Runner's reading only (the Corp's gathering never sets it; its rez is the set S, `inS`): an unrezzed
[WalkRedirect]
/** R-211 (R-D 2c-2; Traversal.arrive): `forced` (Maintenance Access) one destination, no stay; else stay or each destination
[stoppers]
* R-D 2e (brief rd-2e-stoppers.md rev 1; R-38, R-160): the Corp's run stoppers that can end this run at the server
* (walk/stoppers.ts serverStoppers, the Runner's gathering only: the Corp's own reading has none, co-read E2). Absent: none.
[rezTax]
/** R-D cp fix E: the run's rez tax on a known ice (Tread Lightly; in SearchIce.rezCost), not paid on the rerun (a new run). */
[WalkStopper]
* R-D 2e: a Corp card that may end the run at the server (U8's `stopper` entries with an `endRun` effect), as the search
* or an approach trigger at 6.9.4g, after them (Anoetic Void; the worst order for the Runner, 9.2.8b-d, red team M2).
[WalkBoard]
* Everything the search reads besides its targets and its state, gathered from the board once per question (Stage D
* item 1, the time stop's ruling 4.3: a pure search, so the gathered question is its own cache key). Break plans and
[bypasses]
* The rig's bypass cards (bypassModes, R-C1 W0b commit 1), by rig index, each mode's condition met on this board (read
[turnStart]
* R-33a (R-D 2d item 1): the run a Runner card begins as its turn begins (HoldFacts.turnStartRun, Alarm Clock's HQ run;
[firstEnd]
* R-180 (R-D 3a c5): Shred's run, "The first time the Corp would end that run, prevent the run from ending unless the
* on, the run going on only with fewer than X cards in HQ (`hq`, constant in the walk); the X cards are priced 0 (c5a:
* the Corp pays whenever the end is worse for the Runner, the safe side).
[oddCost]
* odd printed cost, the Runner's gathering's (its own grip; R-C1 W1 M3). The Corp's gathering leaves it out: the Corp
[rigHosts]
* R-210 (R-D 3a c2; rules 1.13.13: "If a host card changes zones ... all objects hosted on that card (and all objects
[WalkState]
/** The state the walk carries (brief 5.1), but the Runner's pool: the walk works out the least pool a way needs. */
[stop]
* R-D 2e: the stoppers the Corp used on this walk, `${stopper index}.${use index}` into the target's `stoppers`, sorted:
[reopen]
/** R-D 2e: the run was ended by a stopper just now (`reopen`: the Runner may run the target again, once a walk), or was run again (`reran`). */
[lowerable]
/** R-D 2d-2: the virus counters the lowering cards `lower.idxs` hold on the carried state (a card gone holds none). */
[spendLower]
/** R-D 2d-2: the virus counts after `lower.n` counters are spent from the lowering cards in their order (the executor's order). */
[lower]
/** R-D 2d-2: `n` virus counters of the lowering cards at rig indexes `idxs` (Leech), pooled, spent in that order. */
[EndKind]
// One traversal over a reading (R-C1 W0, plan r-c1/plan-draft-1.md 4.1 shape (B); cut table r-c1/w0/cut-table.md). The
[BoardMark]
* What the end board records that the walk's state does not carry (R-C1 W1 S4), handed to a reading that keeps an end
[step]
* The line (R-C1 W0b red team Q4; W1 S5): each way's value with the step that takes it, at every choice the traversal
* none: without it the folds are as before.
[| { kind: 'rerun'; server: string }]
/** R-D 2e (C1): the run is made again after a stopper's end; the steps after it are the new run's (the readers cut the line here, red team C1-c). */
[this.startsTurn = !!board.turnStart && targets[0]?]
// R-33a: the turn-start run's uses only where the first target is its server (red team M3: no other walk pays the key)
[for]
// R-D 2d-2 (red team M2): a lowering card's counters are keyed only where some plan of this walk can spend them
[encounters]
// The approach tolls with the encounters' (red team M10): their tags and net damage count where the encounters' do
[return ws.startRun ? this.board.turnStart : this.b]
if (ws.reran) return undefined; // R-D cp fix E: the rerun is a new run (5.2.7f), with none of the first run's
[fromRunStart]
* The first target's run from its start (R-C1 W1 S2; the Corp's questions never call it): the clicks and the fund as
[fromServer]
* The first target's run under way at its server's approach (R-C1 CP1 fix round F2, audit AI-WALK-JACK-AT-SERVER): the
[fromRedirect]
/** R-211 (R-D 2c-2 commit 2): the first target's run at its redirect's prompt (Baker's), past the jack-out: the node. */
[fromMovement]
* The first target's run under way in a Movement Phase after the ice `after` (R-C1 W1): the Runner may jack out there
[atServer]
* 6.9.2b, 6.9.4e) is not read (V4's `corpMay`, CP2: toward "the Runner gets in" for the Corp's question). R-D 2e: on
* the Runner's target, the Corp's rezzed run stoppers (`stoppers`) are its choice before the tolls (paid, 6.9.4e) and
[if]
// R-D 2e: the Corp's paid stoppers first (6.9.4e), then the tolls, then its approach triggers (6.9.4g, red team M2).
[serverTolls]
/** The server's approach tolls from the k-th (6.9.4g), then its approach triggers (R-D 2e) and the breach. */
[stops]
* R-D 2e (brief rd-2e-stoppers.md rev 1; R-38, R-160, R-220's LEO end): the Corp's choice to end the run with a stopper
* the Runner's tags) and its end goes through `ended` with the run going on as `on` (Shred's first end, red team M3:
* the cost stays paid and the Corp may use another). Each is used once a walk; after its end, one rerun (C1: `reopen`).
[arrive]
* R-211 (R-D 2c-2; the one owner of a redirect, forced and chosen): "when you would approach" the server of run j, past
[ended]
* The cut (109ae85, kept by the design answer of 16:29Z): a run is made again only if it `moved`, that is changed
* something a later run reads in the Runner's favour. Everything of the brief's 2.2 a failed run leaves for the Runner
* sets it, and a fact added to "what stays" must be added here: a rez (with it the Corp's credits spent, a lasting
[if]
// R-D 2e: after a stopper's end the Runner may run the same target again, once, the stopper spent (`stop`): a bait
// run's worth is the run it opens (red team S1)
[this.memo.set(key, v);]
// Row 13 (W0b): a bypass is an option of the encounter, for every reading
[corpMayRez]
* R-C1 CP2 V8 (the Runner's reading; SearchIce.corpMay): the Corp's choice at a known unrezzed ice's approach, rez it or
[usable]
// The card's uses: each mode whose condition and cost apply on the carried state and that fits this ice, its own option (the Runner chooses; R-C1 S fault R-24)
[if]
// R-C1 W0b: an alternative paid in credits, through the traversal's source order (row 1)
[first]
// Shred's first end (WalkBoard.firstEnd, unused): that end may be prevented (R-180, R-D 3a c5-corp)
[fromTurnStart]
* R-33a (Corp co-read D2, exact): the walk's turn begun by the turn-start run (WalkBoard.turnStart; FAIL where the first
[taken]
* WalkBoard.rigHosts), sorted. With no hosted card it is the plain `[...gone, ...ids]` sorted, as before R-210.
[did not walk (Reading.takePrice; a count] (beta 6c659d72, F199)
/** F199 option 3c: free cards a Corp take did not walk (Reading.takePrice; a count for the lockstep, never read by a value). */
[a walk reads other than] (beta 6c659d72, F199)
* F199 (briefs rd-f199-walk-cost.md rev 0 E1, rd-f199-opt3-take-grain.md 3c): the rig indexes a walk reads other than
* through `gone`: a plan's breaker, counter and lowering cards; the bypass cards; the cards that act as a run begins (all
[, the card's static loss price (walkWort] (beta 6c659d72, F199)
* F199 option 3c (plan.takeGrain; a declared approximation): by rig index, the card's static loss price (walkWorth.ts
[some node of this walk reads besides `go] (beta 6c659d72, F199)
/** F199 option 3c (Reading.takePrice): the rig indexes some node of this walk reads besides `gone`, and each card's scope class. */
[a trash take of `what` walks on] (beta 6c659d72, F199)
* F199 option 3c (Reading.takePrice; plan.takeGrain, a declared approximation): the cards a trash take of `what` walks on
* the breach board's own rig readers (the tag clock, Corp formulas reading the rig, playedWorth; red team M2), a free
[Walk (constructor)] (beta 6c659d72, F199)
// Red team M1: a free card stands in for another only where every take of this question admits both; the scope
// The approach tolls with the encounters' (red team M10): their tags and net damage count where the encounters' do
```

## src/ai/winNow.ts

```text
[WIN_NOW]
* Win now (bug report #33, Jeff's Runner test game 1, 2026-11-09; plan.winNow): an exact search of the Corp's own turn for
[gives]
// Clicks from the card entry (step 2: the text match this replaced looked for "[click]", which the stripped text
// spells "click", so it never counted Nanomanagement; +0.2 ± 0.5 at games=3, run 42862141885)
[canStillKill]
* The kill side of the win bound (found-list row 24, Jeff's game #56, turn 12: Measured Response flatlined a Runner on 2
[server]
// Found-list row 26 (Jeff's game #42, turn 16): an existing remote with an empty root and ice is not like a new
// install raises that count. Offered only then, so elsewhere the search is as small as before
[iced]
// in a new remote; otherwise the key is as before
[known]
// Nothing hidden on the Runner's side either (the AI Coordinator's ruling, 2026-11-17 19:02Z; found-list row 27): a
// B4a ruling 6: per code, no more grip cards than the Corp surely knows are there (certainHandCards; 10.2.2b, 1.12.3)
[scoreNowAction]
* plan.scoreNow (Corp redesign, spec-counted-scoring.md C1; measured as stage 0b's I1 score-this-turn half, +2.9 ± 1.7):
* the first action of the best line that scores an agenda this turn, or null. The same exact search as winNowAction
[isAgenda]
// F196 (corp-cp-fix item 2, rev 1 C6/C7): a line that leaves a newly installed agenda (installed on the score node's
```

## tests/codeHealth.test.ts

```text
[VALUE_FILES]
* Guards from the AI code audit (2026-11-05, thread "Audit AI code for overlaps and conflicts", cleanup item 1).
[VALUE_FILES]
* src/ai/cards/ (the Nov 3 refactor). These are the card codes still named in them, each waiting for a home.
['oracle.grip': 'measurement oracle, never a defaul]
// Tuning pass round 2 (spec-round2.md): oracles measure headroom; they can never ship on
[MODULE_LETS]
* Module-level `let` in src/ai (review item 6): what a position is worth reads the pricing context (pricing.ts), not
[pricing]
// B1b: the pricing context is immutable frames and this one pointer (the version, key, base plan and root ids went;
// the three F3 by-position maps are const again behind a generation key, valueModel clearStateEntries, L-26)
[PRICING_DECLARATIONS]
* B1b bar 3: every top-level declaration of pricing.ts, `const` included, so module state can't come back unseen. The
[STATE_CACHES]
* Code audit 2026-11-26 (AI-LATER-MONEY-HANDMADE-MEMO's guard): the module-level WeakMaps keyed by GameState outside
* a map whose set calls freezeAsked, the same tripwire. The others predate F3 and are not tripwired; a new one goes on
[CARD_COMPARISONS]
* R-A A-move (spec r-a.md Files, red team A4): every comparison with a card in runs.ts, runnerAI.ts and (R-B B2, red team
* 2026-11-25 finding 4) every file under runner/, that is a
* `.title` compared, keyed by its line's text, with the reason it stays (R-B's work). May only shrink: a card fact goes to
[CARD_COMPARISONS]
// R-C1 W0b commit 0 (R-10d): the three Manegarm comparisons (approachCost, runShortfall's 5 a copy, approachClickReserve)
// are gone: the toll is the card's entry's holdFacts.approach, read through runs.ts approachTolls. The row "one approach
// toll owner" is now the field; the three formulas (greedy a copy, 5 a copy under 2 clicks, all or nothing) stay as they
// were and go with the Runner's run readers in W2 (tracker R-10d)
[runner]
// runner/ stays inside this guard (R-B B2, red team finding 4): the branches after B2 (O3, B5) edit runner/run.ts
[it]
// Audit 2026-12-01 TEST-SCRIPT-DECIDE-COPIES-STALE (F146 brief rev 1, commit 3): scripts are not typechecked
// (tsconfig.json includes src, tests, worker, server), so a script that reads a plan switch moved or deleted from
// tuning.plan (tagFirst, now plan.corpDebts.tagFirst; pettyCashFirst, deleted at Stage C7) reads undefined with no
// error and measures a Corp beta no longer plays. Code only: a tree patch's text (a string or template) names an older
// src's switches on purpose. One level down too, for a switch that is an object (plan().corpDebts.<name>).
[HIDDEN_TEST_LEFT]
// R-C1 M1 (brief runner-rework/briefs/rc1-m1-hidden-predicate.md, tracker R-120 AI-HIDDEN-INSTALLED-PREDICATE-COPIES):
[aiFiles]
// Step 4 Stage B guards (brief-stage-b.md, spec-step4-corp-core.md P10)
[ALLOWED]
// An install action built with a server: the placement owner, the counted lines' steps (in it too). The ranking's own
// ice-trash variants (corpAI.ts iceTrashInstalls) went with it in Stage C7
[importGraph]
// Stage B review R8: the value-import graph of src/ai (type-only imports left out: they vanish at run time)
[it]
// 16 to 17 (R-14h fix commit 3, ruled in rulings 16 (f)): handValues.ts imports nextTurnMoney.ts (the Runner's next-turn
// the valuation cycle, so nextTurnMoney.ts joins it: cardPlans, cardProfiles, cardValues, cards/{elevation, index,
// prompts, runs, threatModel. A copy of the money in handValues would keep 16 and break one owner per quantity.
// 17 to 18 (ai-punisher-field, F119-S addendum-structure.md item 2): freeRez.ts's pendingFreeRezzes reads the free-rez tag
// use from the card entries (cards/, in the cycle), in place of Unleash's code, so freeRez.ts joins it. A code list in
// freeRez.ts would keep 17 and leave a new set's free-rez card out.
[expect]
// R-B B1 (and the Corp side's conditions for parking the cycle below, tracker R-28): runner/ holds the order only
[it]
// R-B B1, tracker R-28 (parked by both coordinators 2026-11-24): the cycle that holds the Runner agent is these four and
// does not grow; ending it needs a registrar every entry loads (red team 2026-11-24 finding 5)
[it]
// R-B B1 (brief b1-core.md point 7): who reaches the Runner agent from outside runnerAI.ts. May only shrink.
[it]
// R-C1 W2 commit 3, the fence (brief rc1-w2-readers-move.md C3, C4, C8: tracker R-140), made smaller by untangle U1c
// commit 2 (brief u1c-reply-reads-walk.md rev 1 items 1 and 2): the fenced path (the reply row's branch) is deleted, and
// what is left of today's run price is kept for these live readers, each with its reader by file and function and its
[creditsAhead]
// R-C1 CP2 O (B1): runAction's encounter code (encounterAction, approachClickReserve, the jack-out) is deleted: 0 fires
[accessCredits]
// R-157: the access's purse when serverValue gets none. R-C2 Part 0 (331 self-play games) reached it from two callers:
// trashNetNoPurse < trashNet < serverWorth (3,109 times) and stealTax < serverWorth < serverValue (7 times). Tāo's
// server weights and Vantage Point's pick were not reached in those pools (not shown dead: their decks did not get there)
[for]
// Deleted by untangle U1c commit 2 (the fenced path and the caller table) and commit 2b (the caller kind, rev 1 item 6:
// commit 3 parked, tracker L-47): no reader left (a comment may name one as history; readersOf reads code only)
[expect]
// The Manegarm toll's old block (prompts.ts) went with the fenced path: the walk pays the toll
[it]
// R-C1 W2 commit 3, D2's list (plan 4.4; brief commit 3; Rev 1 S4b): after W2 no run decision outside the fenced path
// reads the per-ice price. Its readers, by file and function: the Corp's valuations and rezzes, iceValues.ts's Runner
// view (iceWorthOf), runSuccess's passOdds and Vantage Point's sum (debt row, the Corp side's 11.2 answer 4), the
// walk's outside price (D4's two named approximations, V8 in CP2), and the fenced path. A new reader fails.
[CORP]
// Untangle U1c commit 2: the fenced path (R-140) is deleted; its rows here left with it or name the live reader kept
[it]
// R-B B1 (brief b1-core.md point 7): 'calls runScore only in these files' went with runScore (untangle U1c commit 2; the
// fence test above checks it has no reader)
[it]
// Red team 2026-11-24 finding 11 (a): about 18 scripts snapshot, restore and cast the agent's own fields by name
[expect]
// R-C1 W2 commit 0 adds two at the end (the caller kind and the rankings made, runner/callers.ts), so no index moves
// R-C1 W2 commit 2 adds the walk's last line at the end (runner/inRun.ts LineHolder). Untangle U1c commit 2 takes out
// `rankings` (the reply's ranking index, read only by the deleted caller table) and commit 2b `caller` (the kind, rev 1
// item 6): walkLine moves up two (named, M5). R-C2 Part 2a adds `b1` at the end (a ranking's run-row B1 values, runnerAI.ts onBoard).
// R-C2 Part 3 F4 takes out `savingFor` (saving up for a run, deleted): synergy moves up one. F5 takes out `debug` (its one
// reader, the nudge's log, is deleted): planner moves up one. F6 takes out `digForBreakers` (the dig check, deleted).
// Cleanup lane 1 (2026-12-03) takes out `synergy` (the flag, folded): planner moves up one
[it]
// R-B B2 (brief b2-run.md rev 1, Guards): the files of src/ai that choose an in-run action. May only shrink
[it]
// R-B B2 (part 3, red team 2026-11-25 finding 3): the context holds what the order reads, and the two fields B3 reads next
[expect]
// R-C1 W2 commit 2: the walk readers' one left (runner/inRun.ts: the last line asked in a run; `wary` folded, cleanup lane 1)
[};]
// (debug, unread since R-C2 Part 3 F5 deleted the nudge log, was deleted with search.ts's setting in cleanup lane 1)
[it]
// R-B B2 (part 2, red team 2026-11-25 finding 5): the ranking's flat numbers are named in RUNNER_TERMS, one key per site
['tagRemovalResource', 'tagRemovalNoResource', 'fac]
// R-C2 Part 3 F1 deleted bigHandDraw and bigHandClicks; F4 savingGain, savingSpend, savingSpendFloor, saveUpWorthFloor
// and saveUpShortfallCap; F5 kept tagRemovalResource and tagRemovalNoResource as the L-48 debt plan.runnerDebts.tag;
// F6 deleted digDraw and digStackFloor
[it]
// R-B B2 (part 2): no numeric literal but 0 and 1 in the ranking's functions, outside this list (may only shrink; R-C2
// Part 3 F4 deleted the fourth, saveUpTarget; F6 the third, the dig check's three breaker types)
[it]
// R-C1 W1 commit 0 (brief rc1-w1-runner-question.md rev 1, S1, the Corp side's condition 3): the walk's traversal moved to
// src/ai/walk/ so both readings sit on it; it imports no value from src/ai outside walk/ (types only: the traversal
// reads the board it is given, never a price), and only the readings' own modules import it (corp/hold.ts in W1 commit
// 0; W1 commit 2 adds the Runner's reading in runner/, with its reason here)
[it]
// R-C1 W1 commit 2 (brief rc1-w1-runner-question.md rev 1, seam readers: a new code-health test): the Runner's reading,
// its gathering and its worth are read by nothing in play in W1; W2 adds the readers (through a port, brief S1)
[OWN]
// and the translator (commit 3): read by the engine judge (tests/helpers/walkJudge.ts) only
[READERS]
// R-C1 W2 commit 2: the readers (brief S1), each the reading's only door for its callers: runnerAI.ts and
[it]
// R-C1 W2 commit 0 put which Runner is deciding in the pricing frame (`caller`) and named it at every construction of
// HeuristicRunnerAI; untangle U1c commit 2b deleted it (rev 1 item 6: one Runner in every frame, commit 3 parked as
// tracker L-47). No frame field, constructor option or file of it comes back (runner/callers.ts is gone)
[it]
// R-C1 W2 commit 1 (R-138, Rev 1 M9): a subroutine's meaning is read from its facts, never its text. A regex applied to a
[};]
// R-C1 W1 commit 2 listed runner/walkView.ts here (the Corp's gathering of open cards); R-C1 W2 commit 0(a) reads it
// through walk/gathering.ts, so runner/ imports nothing of corp/
[it]
// Four to six with ai-run-answers (Stage D item 1 follow-up 3, ruling 9.1): prompts.ts's run term reads the hold
// owner's run stand (its walk key with it, not a third port) and the let-in loss, runLoss, and may not import corp/
// Untangle U-M commit 1: perfectRecallTarget went with Perfect Recall's prompt block (its only port reader); commit 5:
// freeInstallTarget with Synapse Global's (the chain answers it)
[it]
// Step 4 Stage C4 (brief-stage-c.md): the card-specific rules live in corp/cardRules.ts; its exports may only shrink
[expect]
// Stage C7: bangunBait, myoshuSaving and untaianAdvance had only the ranking as their reader and went with it
// Untangle U-M commit 1: overAdvance (C2) and trapAdvanceCap (C3) deleted, quiet in the fire count; commit 4: isPettyCash
// (C1) and advancesAsIce (C4)
[expect]
// corp-cp-fix item 2 (F196): winNow.ts, score-now's drop rule (a newly installed winning agenda in a server that does not hold)
[it]
// R-C1 W0b commit 1 (brief rev 1, row 88a; Gemini check: no Runner price in the traversal): the walk reads the bypass
// as an option with its true spends, so hold.ts imports none of the Runner's prices or the old bypass pickers
[DEAD_VALUATION_EXPORTS]
// Valuation V-A (brief-stage-va-owners.md rev 2, ruling 8; audit VAL-DEAD): every export of the eight valuation files
// with no reader are listed here, each with why it stays, for V-B and Jeff; the list may only shrink.
[resolveFrom]
// V-B B1 (recount VA-DEAD-GUARD-REEXPORTS): a reader must be loaded by the app. The src modules reachable from the
[it]
// Stage C (brief-stage-c.md): corpAI.ts is the agent shell. Its size is the measured figure, down only, and it holds no
// ai-corp-honest-order: 109 to 110, the line that gives the order the deciding Corp's own view (rule 10.2.2a)
[expect]
// ai-honest-corp-decision +8 measured: decide hands its view to corpDecide with the snapshot, chooseRez decides on the view
[runRestWorth]
// R-149: the rest of a run once the breach has begun (R-C2 Part 1a: the 0.8 past the run term's bound is gone; the
// walk's own `past` value there, counted as inRunStats.deep; prompts.ts's sibling 0.8 stays, its own tracker line)
[runBypasses]
// U7: the Corp's rez model reads the Runner's bypasses through bypassesAhead
[borrowedSubroutines]
// V8: the borrow row's price through icePrice to the walk's outside price
```
