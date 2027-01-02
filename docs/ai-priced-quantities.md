# AI priced quantities: one owner each

Short form (code-health step 4, 2026-12-21): one line per row, owner first; a long cell keeps its first sentence and, in brackets, its owner locations and the registered names it held. The full text of every row, with its history, is in `docs/archive/ai-priced-quantities-history.md`. A new row stays short: quantity, owner `name` (`path:line`), copies, one line on why a copy differs; history goes in the commit message. Rebasing a branch over this file: take beta's version, then re-add your own rows in the short form and run `node scripts/value-owners/verify-registry.mjs --all --fix` and `node scripts/value-owners/counts.mjs --write`.

Rule (`docs/ai/core.md`, `RULE-ONE-OWNER`): each quantity below has one owning function.

Learned settings (learned round 1 part 1): a hand-set number ruled learnable in part 0 is an entry …

## Corp
| Quantity | Owner (target) | Known duplicates 2026-11-13 | Audit finding | Fixed in |
|---|---|---|---|---|
| Rez money the Corp must keep | `rezMoney` (src/ai/corp/rezMoney.ts: `keep`, `byServer`, `rezIds`, `unholdable`) | **0 after Stage C: single.** The ranking's four (`rezReserve`/`reservePenalty` …) | AI-REZMONEY | Step 4 Stage A (owner), B (B3, B5), C (the ranking's four deleted; C6 one floor) |
| Corp credits on the Runner's next turn | `corpCreditsOnRunnerTurn` (`src/ai/corp/rezMoney.ts:163`): the Corp's credits now plus one a click … | **0** (scoringShort's inline `credits + max(0, clicks - 1)` folded in) | AI-CORP-RUNNER-TURN-CREDITS | Corp gameplan part B |
| Does this server keep the Runner out (hold count) | `serverHold` (src/ai/corp/hold.ts: `holds`, `rez`, `rezCost`, `need`, `budget`, `margin`, `entries`) [names `icePrice`] | **0** (the rez model's copy went with the old Corp) [names `iceStop`, `countRezBudget`, `breakerTypeWorth`] | AI-HOLD-COUNT | Step 4 Stage A (owner), B2, C (the ranking's copies deleted) |
| What a rez takes from the Corp (the ways to pay) | `rezPayments`, `rezSetCost` / `rezSetPricer`, `paidBoard`, `forfeits`, `forfeitTaken` … [names `corpPointScale`, `countRezBudget`] | **0** | AI-REZ-PAYMENT | ai-corp-rez-pay |
| Steal and access risk by server (how often the Runner gets in; what one breach takes) | `runRate`, `breachChance`, `breachPool`, `centralAccess` (src/ai/accessRisk.ts; ai-risk-by-server …); the measured rates they read, one row a side: `pace` (`src/ai/effectValues.ts:110`), Archives by its pile: `facedownBreach` (`src/ai/effectValues.ts:116`) [names `runShare`, `anySuccess`, `stealOdds`, `agendaWorth`, `runSuccess`, `hqAgendasExposure`] | **0** | AI-RISK-BY-SERVER | ai-risk-by-server |
| Agenda odds (what an access is worth) | two pools: the Corp's own knowledge, `corpPools` and `stake` (src/ai/corp/pools.ts, Step 4 Stage A …) | 6 (5, plus 1 found by Stage D item 4: below): the Corp pool is single (its three stake computations …) | AI-AGENDA-ODDS | Step 4 Stage A (Corp pool) |
| Price of a game end | `sampledEndWorth` beside `flatlineWorth` (valueModel) | 3, but the sampled Runner reply no longer reads evaluate's ±1000 (Step 1, 004c789: a sampled end is …) [names `HeuristicRunnerAI`] | AI-TERMINAL-PRICE | Step 1 (sampled reply only) |
| The scoring remote: where the next agenda goes (the planned stake) and where the Corp is scoring now (the Corp's rules), one list and one sort | `nextAgendaRemote`, `scoringRemoteNow` (src/ai/board.ts) [names `protects`, `playedWorth`] | **0 after F327** (F139 folded `board.ts mainRemote`; F327 folded `simpleCorp.ts scoringRemote`) | F139 (red team adversarial/2026-12-02-f139 S2, M3), F327 | F139, F327 |
| A card held in HQ | `ownHandValue` (handValues; valuation row V3), no winner picked in V-A | **5** (recounted by the valuation audit, AI-HAND-TWO-CURRENCIES; corrected in V-A …) [names `ownHandValue`, `handValue`, `scoreOutcome`, `keepValue`, `hqTrashCardsLoss`, `arrivalTerms`] | AI-HAND-TWO-CURRENCIES | Stage C (the flat), Step 5 |
| An advance on an unknown asset (bluff) | `placedCounterWorth` (effectValues) | **0 after Stage C: single.** The flat 1.2 went with `advanceScore` (C7). | AI-FLAT-NUMBERS | Stage C |
| Runner-reply samples a Corp planner line gets (the reply budget) | `decisionBudget` (src/ai/runnerReply.ts, untangle U1d commit 1: a `ReplyBudget` policy built once …) | **0: single.** The reply's default range (`replySampled`, read at call time) serves only callers … | untangle plan rev 2, U1d | ai-untangle-u1d |
| A side's clicks at its next turn start (F204; rules 1.11.2, 5.6.1a, 5.7.1a) | `nextTurnClicks` (src/ai/nextTurnMoney.ts), reading the engine's one formula `turnStartClicks` … | 7 reads of `maxClicks` alone (6 Runner, missing Basilar, Hypoxia and Caveat Emptor; the Corp's `nextClicks` without the allotted part) | red team 2026-12-04-parhelion-ai #6; 2026-12-05-parhelion-corp #5, #8 | **0**: ai-corp-parhelion-gaps (brief netrunner-ai/fixes/parhelion-corp rev 1 item 1) |
| The work cap on one look-ahead decision, per side (a structural work bound, like `SETTLE_DEPTH`, not a priced value) | `PLANNER.workCap.corp` (src/ai/turnPlanner.ts), the reply budget's `over` (`replyBudget` …) | **0: single.** Unit `WORK_UNIT`: 10 x evaluate entries + walk questions + end-board worth computes … | untangle plan rev 2, U1w (F147) | ai-untangle-u1w |
| The size bound on one walk, the Runner's and the Corp's count of its root defences (R-264, a structural work bound like the work cap, not a priced value) | `WALK_BUDGET` (`src/ai/walk/traversal.ts:107`), memo entries of one Traversal (`Reading.budget` …) | | |  |
| The Corp's value of letting a run in (the let-in) | `letInValue` (`src/ai/corp/rez.ts:164`), learned round 1 part 2 commit 1 (brief …) | 0 (the rez model's `gotIn` went with the old Corp) | part 2 brief (F171, U8 finding 4) | part 2 commit 1 |
| A Psi Game bid, either side (10.14; R-118) | `psiBid` (`src/ai/psiBid.ts`): each affordable pair of bids played out (`psiEnd`, the breach held back) and priced by `bidWorth`: the Runner `scoreOutcome`; the Corp `runWorth` (`corp/rez.ts`, the let-in with the turn over) at a breach, the Runner's own price turned round before one, `evaluate` off a run; the mix is `bestMix`, the exact minimax row | 4 card entries price a Psi Game to come at a half (Adrian Seis, Letheia Nisei) or name it a coin (Konjin, Hyoubu Precog Manifold): left | R-118 | ai-psi-bids |
| Can the Corp rez this card on this board, money aside (F240, issue #94) | Its credits side, as the Runner's prices and the Corp's steal odds ask it: `corpRezzes` … | **0 (single since F240).** Before F240 every count read an unrezzed ice as rezzable on credits … [names `countRezBudget`] | F240 | ai-corp-f240 |

## Step 4 owners (src/ai/corp/)
| File | Owner | Readers in play |
|---|---|---|
| `corp/hold.ts` | `serverHold` (+ `runnerBudget`, `CHECK`), the Corp's walk (`Walk`, `solveTurn`, `turnReach`, `runStands`) | `corp/rez.ts`, `corp/rezMoney.ts`, `rezTiming.ts`, `iceFit.ts`, `winNow.ts`, `walk/gathering.ts`, `corpPortOwners.ts` |
| `nextTurnWin.ts` | can the Corp win on its next turn: `winsFromStart`, `killSetups`, `keepKill` (the search itself is `winNow.ts` `winFromStartAction`) | `simpleCorp.ts` |
| `corp/rezMoney.ts` | `rezMoney` (`stakedServers`, `holdingRezIds`), `corpCreditsOnRunnerTurn` | `iceFit.ts`, `corpPortOwners.ts` |
| `corp/pools.ts` | `corpPools`, `stake` (+ `runLoss`, `reachablePoints`, `centralStake`, `rdAgendaOdds`, `agendasUnseen`, `stealPrice`) | `corp/rez.ts`, `corp/rezMoney.ts`, `rezTiming.ts`, `iceFit.ts`, `corpPortOwners.ts` |
| `nextTurnMoney.ts` | a side's money on its next turn: the Runner's `runnerEarnings` (with `TurnFrom`, `nextTurn` …) | `corp/hold.ts`, `corp/rezMoney.ts`, `evaluate.ts`, `effectValues.ts`, `handValues.ts`, `iceValues.ts`, `runs.ts`, `simpleCorp.ts`, `cards/systemGateway.ts` |
| `corp/rez.ts` | the rez during a run and the run stoppers: `STOPPER_POLICY`, `stopReadings`, `letInValue`, `runWorth`, `agendaStakes` | `simpleCorp.ts`, `corpPortOwners.ts` |

## Corp ports (src/ai/corpPorts.ts, Stage B review R8)
The one seam through which the valuation layer and prompts.ts reach a Corp owner.

## Stage D item 1 debt (the hold count)

- CLOSED (R-C1 S): two encodings of "this subroutine ends the run" (the old price chain `SUB_RULES`' …) [names `SUB_ROWS`]
- CLOSED (R-C1 W0b commit 1): `runBypasses().price` (a worth) was added to the hold count's `need` …
- A subroutine that trashes an installed Runner card (a breaker needed further in; found-list row 21) …
  - the exact walk, the Corp's choice of the card worst for the Runner, exists on the unmerged branch `ai-hold-trash` c742520, right on 30 of 30 row-21 states;
  - three bounds on its time were measured and none met the time bar …
  - it returns with a bound on the walk's own cost (found-list row 57). The Corp's choice of which card it trashes and Lycian's subtype choice (found-list row 58) are `ai-run-answers`' work, not this line's.
- Stealth credits (found-list row 31, ai-hold-stealth): `runCredits` (src/ai/corp/hold.ts) splits the …
- The literal count rises by 4 (1,103 to 1,107) with ai-hold-facts: card-text numbers in `holdFacts` (Tranquilizer's derez at 3 counters, Jaguarundi's threat 4, Seraph's 3 credits and 2 net damage), facts the walk applies, not hand-set worths.
- The failed run (ai-hold-retry), what it does not count, each toward "does not hold" (the comment at the top of the walk in src/ai/corp/hold.ts):
  - "X or end the run" is taken as the end (ruling 6; 1.14.5, the Corp chooses), so a stronger X (Ballista's program trash, not modelled) is missed.
  - Tatu-Bola's swap after it is passed (the Corp 4 richer, an unknown ice met on the next run).
  - The rez set is fixed: each of its ice is rezzed on the first run that approaches it with the Corp able to pay, never held back for a second run (6.4.3).
  - Over several servers, a failed run on one server made only to drain the Corp for another is not walked: a retry is on the same target, before the next one.
- The Runner's money, part 1 (ai-runner-money), each toward "does not hold":
  - "Knickknack" O'Brian is a bound: the largest printed install cost among the other installed cards …
  - Lightning Laboratory with 3 or more rezzed ice on its server: the engine asks the Corp which 2 to …
  - The literal count rises by 3 (1,109 to 1,112): the card-text numbers in the new facts (Coalescence's 2 credits a counter, Side Hustle's 6, Lightning Laboratory's 2), facts the walk applies, not worths.
  - Found-list row 60: a Corp subroutine that installs ice (Brân 1.0, Ansel 1.0) is inert in the walk …
- The card facts the walk reads (`holdFacts` in src/ai/cards/<set>.ts: turn start, turn end, rez …)
- The Corp's own root defences (`HoldOptions.rootDefences`, src/ai/corp/hold.ts `withDefences`: approach tolls and one run stopper in the root, the unrezzed ones it can pay for) are read by `iceFit.ts` `runnerTurnHold` and by the rez step of a run (`rezTiming.ts` `rezForRun`: a rez that would spend the run's stop is passed). The other readers of `serverHold` do not ask for them: `corp/rezMoney.ts` (feeds `evaluate`), `corp/rez.ts` and `winNow.ts` (score-now's drop rule). Not counted, each toward "does not hold": a stopper's second use in the turn, stopper ice (Event Horizon), an identity's or a scored agenda's stop. Not counted toward "holds": what Void's two HQ cards were worth.
- The run stand at an open subroutine choice reads the resolved board only (ai-hold-audit-fixes …)
- CLOSED (R-C1 W0b commit 1, row 88a, cut row 13): whether a rig bypass is walked was decided by a …
- A credit floor under a locked pool (found-list row 88 f; pinned known-failing at the V-C …)
- A once-per-turn click ability already used this turn is counted again from the rest of the turn …

### Hand-set numbers that survive in corp/ (by name, with the stage that removes them)
The ranking's numbers (about 94) are gone. Line numbers (1 to 10, the behind group's 100 + line) are positions in the order, not values. Numbers set by the rules (2 clicks for an install and an advance, 7 points) are not listed. What is left:
- Per-card rules in corp/ (audit SC-PERCARD-SCOPE): none. [names `stopCost`]
- `corp/rez.ts`, the rez during a run (moved unchanged in Stage B2; home: untangle U8, the run stoppers, since Stage D closed):
  - `serverImportance`: 10, or 7 + 1.5 x `agendaStakes`, for a root agenda;
  - `agendaStakes`: the points, + 3 at match point, + 0.25 per counter up to 4.
  - The run-stopper thresholds (`STOP_IMPORTANCE` 6, `SELF_TRASH_IMPORTANCE` 7, in `STOPPER_POLICY`'s …)
  - `WIN = 7` is the rule, not a tuned number.
- `corp/hold.ts`: the caps of 10 on the combinations tried (a bound on compute time, not a value).

## Runner
Filled from the Runner audit (`/mnt/project-files/audits/2026-11-14-ai-runner/report.md`, beta …)

| Quantity | Owner (target) | Known duplicates 2026-11-14 | Audit finding | Fixed in |
|---|---|---|---|---|
| Cost to get past one ice | `icePrice` (src/ai/runs.ts, ai-runner-fixes): `{ credits, value }`, credits paid apart from the … [at `breakWays` (`src/ai/iceCosts.ts:596`), `breakClicksLeft` (`src/ai/iceCosts.ts:614`), `payOrTank` (`src/ai/subroutineCosts.ts:869`); names `passOdds`] | Before ai-runner-fixes: 2 per-ice functions (`iceCost`) [names `icePrice`, `damageWorth`, `bouncedCardPrice`, `clickRate`] | RUNNER-BUDGET-UNITS, AI-RUNNER-NONCREDIT-BREAK-COST, RUNNER-UNREZZED-FLAT | ai-runner-fixes (credits apart from value; break plans) Also counted (2026-11-15 audit): `passOdds` … [names `outsidePrice`] |
| Which ice the Runner's own trashers take on a run, and at what price | `iceTrashOn` (src/ai/iceCosts.ts), on the way to use them up `usedUpPrice`; the walk's own copy of the choice is `trashMixes` (src/ai/walk/traversal.ts), which plays the mix rather than pricing it. Credit-only readers ask it through `creditNeeds` | **1**; `runIceNeed` (src/ai/simpleCorp.ts) leaves the trashers out on purpose: it is the ice's own price to the Corp | R-418 | |
| What a search card kept on the table (Self-modifying Code, Simulchip) or a program in the grip opens: the program installed at one ice, the credits and the program trashed | `keptUse` (src/ai/keptInstall.ts); the program trashed costs `trashPrice` there: the cover it takes along, or the flat rate `runnerCardValue` (V15) also reads, not the card's own formula, which asks this price again; the one ice the standing price gives it `keptIce`; the walk takes it as `WalkBoard.kept`. The same for a program of the grip, by the same `useOf`: `openedIce`, one ice a trojan that a breaker on the table needs on it, at its install, the click (`K.click`) and `heldWorth`; `gripUse`, the one install made during the run (Arissana), `WalkBoard.fromGrip`, its worth after the run `evaluate`'s difference and the card drawn (`effectDrawWorth`); in a search deck (effectValues.ts `searchDeck`) also through a card of the grip that searches as it is installed (Muse, CardAI `installSearch`), its cost and its memory in the same difference, and where the worth rests on the run that follows, `GripUse.ifIn` holds it for a line that gets in (`searchedPays`, asked by the walk's ends and by runner/runInstall.ts of an install the line didn't plan). Whether a search card has a use at all is a yes or no, `searchUse.ts` (`searchWaits`, `usedAnswers`): `runWorth` with and without the program, nothing priced | **1**; the run plays the walk's step through `plannedFetch` (src/ai/runner/runInstall.ts), which prices nothing | R-501, R-503, R-504 | |
| What a run is worth to the Runner | The Runner's reading of the walk (`runLine`, src/ai/runner/runLine.ts, its end-board worth …) [at `serverStoppers` (`src/ai/walk/stoppers.ts:31`), `stops` (`src/ai/walk/traversal.ts:1312`), `choiceLoss` (`src/ai/runner/walkView.ts:298`), `loss` (`src/ai/runner/walkView.ts:294`), `archivesSubOf` (`src/ai/runner/walkView.ts:103`); names `runSpendSurcharge`, `outsidePrice`, `gatherRun`, `cardRate`] | 1 since untangle U1c | R-C1 W1 | R-C1 W2; U1c (fenced path deleted); R-D 2e |
| Which Runner reads the walk (the caller kind) | DELETED. | none | (R-C1 W2 brief C1, Rev 1 S5) | ai-runner-w2; deleted ai-untangle-u1c |
| Credits left at the access of a run | `accessCredits` (src/ai/runs.ts, B4d (d), the exploit hunt's finding 1: the trash lock): the purse … [names `icePrice`] | Known gap of this path: `icePrice` prices a tank at 0 credits while `encounterAction` (deleted by …) | (exploit hunt R-22 finding 1) | ai-runner-rb-fixes (B4d); replaced by R-14l (R-C1, the walk's end board) |
| What an access is worth (steal) | `stealWorth` (src/ai/accessPrices.ts:70); a steal that stops the Corp winning next turn (`stealSaves`, 10.3.1c) at no less than the Corp's game end (`flatlineWorth`), capped at `stealWinWorth` (with `K.winningSteal` in the Runner's own decisions) | 2: `stealWorth`; [names `serverWorth`, `bestOfRdWorth`, `serverDeny`, `rootDeny`, `rdWorth`] | RUNNER-ACCESSWORTH-TWO | R-D 2a (brief rd-2a-trash-steal-tax.md rev 1): **an unadvanced facedown remote card's deny share is split by who decides, in `rootDeny` alone: the remote share in the Corp's decisions, the central share in the Runner's (the Runner won no more with the remote share, -0.70 ± 1.16 wins in 100; the Corp did).** **The steal at an access has one owner …** [names `serverWorth`, `rdWorth`, `hqAgendaWorth`] |
| The points a prepared run steals, on a guessed board (steal lines) | `walked` and `verdict` in `search` (src/ai/runner/stealLine.ts): a count of points on boards dealt by `guessRunnerView`, less a trap's cost in points; it prices nothing itself and reads the owners `stolenPointsOf`, `canPaySteal`, `trapCost`, `stealHit`, `lineHarm`, `stealWorth` | 1: `stealLines` (planTurn asks it) | single (new, plan.stealLine) | A line is played at a point a board or more, never compared with an action's value |
| Accesses a run makes (breach) | `serverValue`'s `extraAccesses` (src/ai/runs.ts); breach-time accesses from the rig … | Before: `runRestWorth` ignored `run.extraAccesses`; [names `bestOfRdWorth`] | RUNNER-BREACH-EXTRA-ACCESS | ai-runner-fixes (single) |
| Where the Runner puts cards it has seen on R&D (Burner's top or bottom, Cataloguer's order): the R&D runs still to come this turn | `rdRunsWorth` (src/ai/breachWorth.ts): the run on it (`runnerPorts.runWorth`), then one more a click while a known agenda is taken off the top, each place by `serverValue`; the card's own breach ability at `abilityBreachCost` (src/ai/accessPrices.ts), which `arrangeLineWorth` reads too. Asked by `rdPlacedAnswer`, from the card's `promptAnswer` | **1** | R-528 | An unplayable or losing run is 0, so a tie; it orders answers and is never added to a board's worth |
| A run card's success riders ("if successful": `RunOptions.successBonus`, `successCredits`, `successDraws`) | `successRiders` (src/ai/runner/walkWorth.ts), read by `endParts` on every successful end … [names `cardRate`] | single (the walk; Jailbreak's `successDraws` joined it at R-D 3b B2, R-203) | Gemini blind audit AI-NOBREACH-DROPS-SUCCESS (tracker R-204) | ai-runner-r204 (single) |
| Agenda odds, Runner view | the one hidden-card pool (hiddenPool.ts `onePool`, U5 V1); by central zone (an unseen HQ card, an …) [names `serverWorth`, `bestOfRdWorth`, `archivesChosenShare`] | 5: `agendaOdds` (effectValues.ts:474, centrals; since U5 V1-5 the pool's own `centralOdds`, so …) [names `rdWorth`] | RUNNER-AGENDA-POOLS | ai-untangle-u5-v1; zone owner ai-rd-r308; the pool's odds for both zones ai-rd-r476 |
| Income on the slide | `payoutSlide` (src/ai/valueModel.ts:615); spending priced by `creditCost` (subroutineCosts.ts:660, the `creditSlide` difference) | single owner. | (AI-INCOME-SLIDE, fixed) | single |
| Runner income per turn | `runnerEarnings` (src/ai/nextTurnMoney.ts): a whole turn `runnerTurnIncome` (read by `iceStop`, at …) [names `stealOdds`] | 1 (since F294: `RUNNER_TURN_INCOME = 4` and stealOdds' income 0 deleted; evaluate.ts `threatStanding` went with ai-threat-delete) | Gemini (merged report) |  |
| A card in the grip | `ownHandValue` (handValues; valuation row V3) | **6** (corrected in V-A; the valuation audit said 7, counting `hqTrashCardsLoss`, which prices HQ …) [names `handValue`, `keepValue`, `scoreOutcome`, `lifeCards`, `digValue`, `arrivalTerms`] | AI-HAND-TWO-CURRENCIES (Runner side), RUNNER-DRAW-STACK |  |
| A tag | `tagsWorth` (src/ai/evaluate.ts:827) | 3: `tagsWorth`, `tagCost` (subroutineCosts.ts:714, its difference), flat `REMOVE_TAG` 1.2/0.3 (the terms …) | RUNNER-TAG-TWO-PRICES |  |
| Damage taken | `damageWorth` (src/ai/damageClock.ts:101) | 2: `damageWorth` (in a run, no draw-back), the board's damage clock (evaluate.ts:726-592, with …) | RUNNER-DAMAGE-NO-DRAWBACK, AI-RUNNER-LETHAL-DAMAGE-OFF-BY-ONE | ai-runner-fixes (lethal test, draw-back) |
| Whether letting an ice's subroutines resolve flatlines the Runner | `tankDamage` (src/ai/runs.ts): the damage the unbroken subroutines do one at a time in printed … | 2 (2026-11-15 audit counted 3): `tankDamage`, read by `plainIcePrice` (the run's price: a lethal …) [names `passOdds`, `subroutineCost`] | AI Coordinator review 2026-11-15 (R1 flatlines) | ai-runner-fixes |
| What a steal does to the Runner (its own damage and the steal tolls; was "Damage an agenda does when stolen") | `stealHit` (src/ai/runs.ts, R-246; replaced `stealHit`/`knownStealHit`), read by every steal; the damage is read on the board without the stolen root card … [names `damageWorth`] | single (new, ai-runner-fixes review R1: Fujii Asset Retrieval at 1 card) | AI Coordinator review 2026-11-14; R-246 brief rd-246-steal-toll.md | ai-runner-fixes; ai-runner-r246-steal-toll |
| What a trash does to the Runner (the trash tolls) | `trashHit` (src/ai/runs.ts, R-247), read by `accessTrash` (the walk's `purseTrashes` and the access …) | single (R-247: Plaza's two copies are one) | R-246 brief rd-246-steal-toll.md | ai-runner-r246-steal-toll |
| What a trash gives the Runner (the trash rewards: Loup, Demolisher, Solidarity Badge, Audrey v2, Cacophony) | `trashGain` (src/ai/accessPrices.ts), over the cards' `runFacts.trashReward`, read by `accessTrash` and `trashNet` (every access trash price); credits at `gainWorth` on the board after the trash, cards at `effectDrawWorth`, a counter at `counterSteps` (V9); a first-each-turn reward is used once a breach (`serverWorth` threads it on the root without a purse) | single (new) | R-217 ruling r-d/r217/ruling-step0.md | ai-rd-r217 |
| The credits that beat a trace (10.8.6; Downfall's Trebuchet, Flip Switch) | `traceMatch` (src/ai/walk/traversal.ts): base + the Corp's credits (it spends all it holds, the …) | 0: one owner since ai-set-downfall (R-D review R1 found the walk's own copy) | R-D review of ai-set-downfall f808491, R1 | ai-set-downfall |
| What accessing a card does to the Runner (a trap's damage, tags and credits on access; R-181) | `trapCost` (src/ai/accessPrices.ts:51), over `accessHit` (src/ai/effectValues.ts:496), the one reader of … [names `damageWorth`] | single (new, ai-runner-cp2-f1-traps). [names `serverWorth`, `rdWorth`, `scoreOutcome`] | R-C1 CP2 exploit hunt finding 1 (R-181); red team adversarial/2026-12-01-rc1-cp2-f1 | ai-runner-cp2-f1-traps |
| Worth of trashing a Corp card (denial) | the card's worth from the Corp's side (`corpCardValue`, evaluate.ts); a rezzed run stopper in a root (B-1001, The Red Room, Anoetic Void) in the Runner's own decisions: the runs it denies, `stopperDenialWorth` (stopperDenial.ts), in place of its entry's keep, read by `serverValue` … [names `payoutWait`] | **The trash itself (R-14f, rulings b5 sections 10 and 13;**) [names `heldWorth`, `cardRate`, `serverWorth`] | RUNNER-ASSET-TRASH, AI-REGISTRY-TRASH-ONE-READER | ai-runner-fixes (`left` input); ai-runner-trash-floor (the floor out, one helper) … [names `serverWorth`] |
| The server a run breaches after a redirect (R-211: Maintenance Access, Baker) | two named owners that agree once the redirect is made (R-D 2c-2, brief rd-2c2-redirect.md rev 1 …) | 0: Maintenance Access's `breachAs: 'hq'` run option deleted (the walk read Archives' tolls and …) | R-211 | ai-runner-rd-2c-2 |
| A game end | `flatlineWorth` / the point clock, and since R-D 2b (R-209, rule 10.3.1c) `stealWinWorth` for a … (plus `K.winningSteal`, what the curve falls short of a won game, in the Runner's own decisions only: params.ts `ownDecisions`) | 3: ±1000 in `evaluate` (evaluate.ts `evaluate`, the Runner planner's leaf when a line ends the …) [names `damageWorth`, `sampledEndWorth`] | (Corp row's Runner half) |  |
| Where the Runner will run (next turn) | not decided: the next Runner branch picks it | 1: the Runner's own reading of the walk (`rankRunRows` / `runLine`, src/ai/runner/read.ts) [names `stealOdds`] | (ai-runner-fixes, AI Coordinator 2026-11-14; ai-threat-delete 2026-11-16) |  |
| Share of the Runner's runs on a server (what a card there does on runs, Corp view) | `runShare` (src/ai/effectValues.ts:666, F268): PACE's measured shares, HQ and R&D theirs, Archives … | single owner since F268 (2026-12-14): downfall.ts's `runShareOf` (Cold Site Server's counter) … [names `upgradeValue`] |
| A run toll on a root card's server (what the toll takes on one run there, Corp view) | no owner: `tollWorth` (F270) went with plan.tollStops (switch cleanup 2026-12-15, played off in the …) | | | F270 |
| Where a program or resource goes | the install's own outcome (`evaluate`) | 2: `makeRoomInstalls` (runnerAI.ts:528), the generic prompt answer (prompts.ts:353-364). [names `trojanHostWorth`] | RUNNER-FLAT-NUMBERS |  |
| A trojan on its host (B3b, issue #68) | rezzed ice, a trojan that opens its host (`opensHost`, `src/ai/iceValues.ts:190`: Botulus, Chromatophores, Physarum Entangler): the ice's own price, `standingCost` (`src/ai/iceValues.ts:181`), for both sides, Botulus's counters by `encounterShare` (`src/ai/accessRisk.ts:107`), the other two in full; held in the grip (Botulus; the other two a flat worth in their entries) or on ice the Runner can't see: `openerWorth` (`src/ai/counterValues.ts:83`) by `trojanRelief` (`src/ai/iceValues.ts:214`); lost off rezzed ice: `heldRelief` (`src/ai/iceValues.ts:331`), added by `rigCardLost`, `lostCardPrice` and `installFilter`; Tranquilizer's counters, and which host: `trojanHostWorth` (`src/ai/counterValues.ts:64`) | 0. | | **DEBT for R-D:** runSuccess and stealOdds miss the counter Botulus's next turn places; in the Corp's own view a facedown host is still priced twice (the ice as rezzed by `standingCost`, and the entry by `trojanRelief`) |
| What an installed card does to the ice's price (CardAI `onIce`: The Tungsten Tailor, K2CP Turbine, Monkeywrench, Fransofia Ward; Vovô Ozetti, Isaac Liberdade) | the card's entry and `iceWorth` both read it; the board counts the larger, one side's cards together: `paidOnIce` (`src/ai/iceValues.ts:310`) gives the rest back, one of the ice's terms (`corpBoardValue`, `walkBoardTerms`); what losing a Runner card costs past its entry: `heldRelief` (`src/ai/iceValues.ts:331`), added by `rigCardLost`, `lostCardPrice`, `installFilter` and the tag clock's resource trash | 0. | | A Corp card's price to the Runner who may trash it (`left`) is its entry alone |
| The Runner's estimate of the Corp's need (credits to rez what guards the centrals and the agenda remotes) | `boardNeed`'s Runner branch (src/ai/valueModel.ts; ai-honest-runner-view; every Runner view in any …) [names `buildTarget`] | single. | VAL-RUNNER-BOARDNEED | ai-honest-runner-view |
| The Runner's guess of the Corp's hidden cards (which Corp card is where, for a view) | `runnerUnknownSlots` + `dealRunnerUnknowns` (src/ai/runnerReply.ts; ai-honest-runner-view) … | single (determinize's own deal was lifted into the owner). | VAL-OPP-DECK-AVERAGE (Runner half) | ai-honest-runner-view |
| Which card a facedown ice is, by the cards the Runner surely saw in HQ before it went down | `guessIce` (src/ai/iceGuess.ts), from the engine's record `corp.iceFromHq`; put on the deciding Runner's board by `guessedIceBoard` | single: the whole decision is asked on that board, so every ice price reads the guess through it. A guess likelier than all other ice together, counted only where the run is worth more with it and the ice ahead can't flatline at its worst (`iceMayFlatline`, iceCosts.ts, which shares `damageAs` with `poolDamages`). | R-550 | ai-r550-ice-guess |
| What the Runner has seen of the Corp's cards (which installed or hidden Corp card it knows by identity) | Installed root cards: the engine's marks (`isRezzed`, `faceUp`, `runnerKnows`; set on access, rule …) [names `serverWorth`] | Single since B4a (ai-runner-hidden-zones): the map's entries for cards gone back to HQ, R&D or … [names `rdWorth`] | R0 count 1, D1/D3 … | ai-runner-seen (installed cards), ai-runner-hidden-zones (hidden zones) |
| The Corp's hidden-card pool (the cards a viewer can't place) | `onePool` (src/ai/hiddenPool.ts:50; untangle U5 V1, brief untangle/briefs/u5-v1-one-pool.md rev 1) … [names `centralShare`] | single. [names `trojanHostWorth`, `serverWorth`, `hqAgendaWorth`, `rdWorth`] | VAL-RUNNER-TAG-POOL; tracker R-98, R-178 | ai-honest-runner-view (the punisher share); ai-untangle-u5-v1 |
| A card's facts the Runner's run model reads (R-A A-move, branch `ai-runner-facts`) | the card's entry in src/ai/cards/<set>.ts: `runFacts` (the condition vocabulary in cards/types.ts …) | DEBT kept as it was, ruled in B5 (spec r-a.md, "Known exceptions"): (1) the `run` entry is a … | R-A (count 1, part B3) | ai-runner-facts (the facts moved; play identical) |

### The Runner's ranking terms (R-B B2, `src/ai/runner/terms.ts`)
Move scores and thresholds of the Runner's ranking (`scoreMain`, `rankMainActions` in runnerAI.ts)

| Term | In the table | Read at | What it scores | Status |
|---|---|---|---|---|
| tagRemovalResource | `tagRemovalResource` (`src/ai/runner/terms.ts:15`) | `RUNNER_TERMS.tagRemovalResource` (`src/ai/runnerAI.ts:436`) | REMOVE_TAG's score with a resource installed | hand-picked; L-48 DEBT `plan.runnerDebts.tag` (R-C2 Part 3 F5; F134, F166) |
| tagRemovalNoResource | `tagRemovalNoResource` (`src/ai/runner/terms.ts:17`) | `RUNNER_TERMS.tagRemovalNoResource` (`src/ai/runnerAI.ts:436`) | REMOVE_TAG's score with no resource installed | hand-picked; L-48 DEBT `plan.runnerDebts.tag` (R-C2 Part 3 F5; F134, F166) |
| facedownTrojanHost | `facedownTrojanHost` (`src/ai/runner/terms.ts:9`) | `K.facedownTrojanHost` (`src/ai/runnerAI.ts:511`) | a trojan installed on a facedown host (B3b: the -3 trojanHostValue's caller added, named; equal …) | hand-picked; DEBT for R-D (the registry's trojan host row) |
| the dig draw | valuation row V17, `digValue` (`src/ai/evaluate.ts:71`) | `digValue` (`src/ai/runnerAI.ts:506`) | a draw's chance to answer what the grip can't (a breaker for a shown ice type nothing breaks, money …) | **L-48 DEBT** `plan.runnerDebts.dig` (R-C2 Part 3 F6): its deletion lost people's draws |

Deleted in R-C2 Part 3 F6 (the same brief): `digDraw` (+1.2, a draw while no run paid on a rig …) [names `digValue`]

Kept in R-C2 Part 3 F5 (the same brief) as an L-48 debt: `tagRemovalResource` (+1.2) and …

Deleted in R-C2 Part 3 F4 (the same brief): `savingGain` (+0.8), `savingSpend` (-0.4) …

Deleted in R-C2 Part 3 (brief `runner-rework/briefs/rc2-part3-terms.md` rev 1, F1): `bigHandDraw` …

Deleted in R-C2 Part 2a (tracker R-147, V7): `runCard` (+0.3, a run event's flat on top of its run …)

### A card entry's hand-picked number named by R-C1 CP2 O (brief rev 1 S1)
Tāo Salonga's swap (A4) is the walk's reader, class D, not an override; since R-D 2e (red team S4 …) [at `scoreOutcome` (`src/ai/promptOutcome.ts:102`), `NOTHING` (`src/ai/runs.ts:24`)]

| Number | Where | What it decides | Replaced by |
|---|---|---|---|

<!-- valuation:start -->
## Valuation (Stage V-A, branch ai-value-owners)
Source: the valuation audit (`/mnt/project-files/audits/2026-11-16-ai-valuation/report.md`, Q1 and …) [names `corpCardWorth`]

How it is checked:
- Every location below is written as `NAME` (`path:line`);
- The disagreement log (`scripts/value-owners/log.ts`, on `ai-script.yml`) evaluates each copy beside …
- Every owner and every copy in the eight valuation files hands the value it priced, unchanged, to `logValue` (`src/ai/valueModel.ts:669`), which passes it to the diagnostics sink's `onValue` (`src/ai/diagnostics.ts:48`). The sink is null in play.
- `tests/codeHealth.test.ts` "every valuation export has a reader in src": the exports of the eight valuation files with no reader are an allow-list that may only shrink (VAL-DEAD; for V-B and Jeff).

"Comparable" means the log maps the copy's inputs onto the owner's and both answer in the same unit …

### Summary
| # | Quantity | Owner today | Copies (live) | Comparable copies | Readers in src |
|---|---|---|---|---|---|
| V1 | A credit (either side's, as the viewer prices it) | `sideCreditValue` | 0 live + 1 dead (+ run credits at face value, recorded for the Runner cleanup) | 0 | 3 |
| V2 | A click | `clickPrice` | 3 (flat `CLICK` in played worth and keep, `payoutClick`, `clickRate`) + 61 raw `CLICK` reads (29 outside cards/, 32 in cards/; recount) | 3 | 2 |
| V3 | A hand (Corp HQ, Runner grip) | `ownHandValue` (card input `heldWorth`) | HQ 4, grip 5 | 4 | 1 |
| V4 | A card drawn from a deck | `cardRate` (via `drawWorth`) | 2 (1.6, `drawBonus`; Jailbreak's flat gone in R-D 3b B2) + 1 dead (+ a second entry point) | 3 | 13 + 27 in cards |
| V5 | Installed ice | `iceWorth` | 2 | 2 | 3 |
| V6 | An installed agenda | `agendaWorth` | 1 | 1 | 3 |
| V7 | A tag (Corp and Runner views) | `tagsWorth` | 7 | 7 | 7 + 1 in cards |
| V8 | n damage (Corp and Runner views) | `damageWorth` | 0 (`runScore`'s empty-grip term deleted with runScore, untangle U1c commit 2) | 0 | 15 + 11 in cards |
| V9 | A counter | `counterWorth` | 2 | 2 | 3 + 2 in cards |
| V10 | An effect over turns (a card's income or effect paid turn by turn) | `payoutWorth` + `payoutWait` + `turnsLeft` | 1 (`perTurn`, 83 call sites; its risk read `payoutRisk`, shared with `damageEachTurn`, R-408) + the owner's own bare/iced split | 1 | 4 |
| V11 | A Corp card's worth on the board | `corpCardValue` | 2 | 1 | 6 |
| V12 | A Corp card's worth before it is installed | `corpKeepValue` | 4 (+ the owner's own iced split, V10) | 4 | 6 + 1 in cards |
| V13 | A game end | `flatlineWorth`, `sampledEndWorth`, `stealWinWorth` with its test `stealWins` (rows above); the … | 0 (the +-1000 is a sentinel) + 1 dead | 0 | 15 |
| V14 | Hosted credits on a Corp card | `countersWorth` (type credit) | 0 (one unreachable no-state line, recount 2026-11-17) | 0 | 1 |
| V15 | A Runner rig card's worth installed | `runnerCardValue` | 1 | 1 | 2 |
| V16 | A Corp click spent advancing (what it could have built) | `K.agendaClick` | 0 | n/a | 1 |
| V17 | Digging for an answer (a draw's extra worth; the Runner's half an L-48 debt since R-C2 Part 3 F6) | `digValue` | 0 (`needsBiggerHand`'s 1.5 deleted in R-C2 Part 3 F1; `digForBreakers`' 1.2 in F6) | 0 | 2 |
| V18 | The Runner's standing flatline exposure (the board's damage clock) | `flatlineOdds` x `flatlineWorth` + `lifeCards` | 0 | n/a | 1 |
| V19 | A hand slot lost to core damage | `coreSlotWorth`: `handSlotTurn` (its worth a turn) over `turnsLeft` (`coreStep` for more) | 0 | n/a | 3 |
| V20 | The Corp's damage threat (biggest hit, share of damage cards) | `damageThreat` | 0 (`cardDamage` and `ownTurnDamage` are its two readings, by `plan.corpTurnDamageOwn`; win-now's …) | n/a | 2 |
| V21 | A point on the clock | `pointValue`, `pointGain` | 0 (`pointsTerm` reads it) | n/a | ~55 |
| V22 | Icebreaker coverage in the rig (an ice type broken) | `breakerTypeWorth` | 1 | 1 | 1 |
| V23 | An agenda lost to Archives | `archivedAgendaLoss` | 0 | n/a | 5 |
| V24 | A memory unit | `muWorth` | 0 | n/a | runnerEffect (each card's +N MU); 2 program-cost entries |
| V25 | Advancement counters on ice | `counteredCost` (iceValues, inside V5) | 0 | n/a | 1 |
| V26 | A card the Corp loses to sabotage | `sabotageWorth` | 0 | n/a | 4 in cards |

Counts at the branch head (scripts/value-owners/counts.mjs): see "Counts" at the end of this …

### V1. A credit
- **Owner:** `sideCreditValue` (`src/ai/valueModel.ts:576`): a side's credits on the credit slide … [at `creditSlide` (`src/ai/valueModel.ts:60`), `creditNeed` (`src/ai/valueModel.ts:537`), `buildTarget` (`src/ai/valueModel.ts:421`), `boardNeed` (`src/ai/valueModel.ts:486`), `moneyReach` (`src/ai/valueModel.ts:579`), `K.brokeSlope` (`src/ai/valueModel.ts:585`)]
- **Copies:** none since V-B B6 deleted the dead `creditValue` (Jeff's yes). [at `payoutSlide` (`src/ai/valueModel.ts:615`), `creditCost` (`src/ai/subroutineCosts.ts:660`)]
- **Readers:** `sideCreditValue` (`src/ai/evaluate.ts:1131`), `sideCreditValue` (`src/ai/evaluate.ts:1131`).
- **The owner's marginal (F110 part C, brief tag-clock-input rev 2):** `creditsLessCost` … [at `creditsLessCost` (`src/ai/valueModel.ts:597`); names `sideCreditValue`, `buildTarget`, `moneyReach`]
- **Caches, context:** `buildTargets` and `iceMeans` (`src/ai/valueModel.ts:422`), keyed by game id …

### V2. A click
- **Owner:** `clickPrice` (`src/ai/handValues.ts:564`): a side's own click by the best plays in its … [at `clickWorth` (`src/ai/handValues.ts:546`), `K.click` (`src/ai/valueModel.ts:50`)]
- **What playing a card adds, inside `clickWorth`:** `playGain` (`src/ai/handValues.ts:513`): 1 - `K.soonNow` of its worth played; for a card that pays by the turn, its worth played over `heldWorth`, both with its cost on the money slide.
- **Copies (all the flat `CLICK`):**
  - `playedWorth` (`src/ai/handValues.ts:57`) charges `CLICK` once per card it prices (every branch but …) [at `keepValue` (`src/ai/evaluate.ts:1175`); names `clickPrice`]
  - `payoutClick` (`src/ai/valueModel.ts:51`): the click a payout takes, inside `payoutWorth`.
  - `clickRate` (`src/ai/valueModel.ts:50`): read by `runClick` (`src/ai/subroutineCosts.ts:712`) when no state is … [at `rigCardTrashCost` (`src/ai/subroutineCosts.ts:722`), `bouncedCardPrice` (`src/ai/subroutineCosts.ts:729`), `stealTax` (`src/ai/accessPrices.ts:236`); names `payoutClick`]
  - 40 more raw `CLICK` reads in src/ai outside cards/ and 36 in cards/ (the tag clear `CLICK + 2` …) [names `damageWorth`]
- **Not a copy:** `K.agendaClick` is V16 (a different quantity: what an advancing click could have built).
- **Readers:** `clickPrice` (`src/ai/evaluate.ts:1018`), `clickPrice` (`src/ai/subroutineCosts.ts:712`).
- **Seam, tracker R-147 (R-C1 W2 bar 9, the Runner rework ruling 2026-11-30 00:14Z;**) [at `onBoard` (`src/ai/runnerAI.ts:317`), `runRow` (`src/ai/runner/read.ts:110`)]
- **Walk-scale exceptions, tracker R-189 (R-C2 Part 2a), CLOSED by R-D 2c c2 (R-190/R-189):** the … [at `paidBoard` (`src/ai/runnerAI.ts:47`)]
- **Run-begin trash (Knickknack O'Brian), one owner (R-C1 W2, the Runner rework ruling 2026-11-30 …**) [at `holdRunLine` (`src/ai/runner/inRun.ts:144`), `walkPromptStep` (`src/ai/runner/inRun.ts:156`), `beginCard` (`src/ai/runner/walkView.ts:209`), `derezToCome` (`src/ai/runner/runLine.ts:320`)]
- **Shred's first end (R-180, R-D 3a c5), a walk fact, priced 0 (c5a):** "The first time the Corp … [at `firstEndUnless` (`src/ai/cards/elevation.ts:163`), `ended` (`src/ai/walk/traversal.ts:1396`)]
- **Alarm Clock's turn-start run (R-33a, R-D 2d item 1), a walk fact, no price:** "When your turn … [at `turnStartRun` (`src/ai/cards/liberation.ts:635`), `turnStartOf` (`src/ai/corp/hold.ts:712`), `fromTurnStart` (`src/ai/walk/traversal.ts:1121`)]
- **Caches, context:** `clickCache` (`src/ai/handValues.ts:537`): by position (F3, 2026-11-26 …)

### V3. A hand (a card in HQ, a card in the grip)
- **Owner:** `ownHandValue` (`src/ai/handValues.ts:487`), both sides: the best `limit` cards by held … [at `heldWorth` (`src/ai/handValues.ts:184`), `handAndClicks` (`src/ai/evaluate.ts:1064`), `handByCard` (`src/ai/handValues.ts:507`); names `playedWorth`, `handValue`, `scoreOutcome`]
- **A Runner card that pays by the turn** (its profile: Daily Casts, Open Market), payable now: `playedNextTurn` (`src/ai/handValues.ts:171`), the same card installed next turn (`runnerPayouts`, cardProfiles.ts, from one turn later, less `creditsLessCost` and the click), never under the floor, in place of `K.soonNow` of its worth played. Any other card, one not payable and the Corp's: the share. A card drawn (V4, `drawnWorth`) keeps the share for every card.
- **Copies:**
  - `handValue` (`src/ai/evaluate.ts:50`): 2 for each of the first 3 cards, 1.6 to the limit, 0.3 for … [names `ownHandValue`, `moneyReach`]
  - `keepValue` (`src/ai/evaluate.ts:1175`), per card (discards, prompts): played worth plus the click … [names `heldWorth`]
  - `hqTrashCardsLoss` (`src/ai/evaluate.ts:1011`), Corp: the k smallest `keepValue - CLICK` for a resource trash that costs HQ cards. Asks counted. Comparable: against `ownHandValue(hq) - ownHandValue(hq less the k cards it picks)`.
  - `scoreOutcome`'s `K.promptDrawnKeep` (`src/ai/promptOutcome.ts:124`), both sides: 0.5 x the summed … [at `sumKeep` (`src/ai/promptOutcome.ts:233`); names `keepValue`, `heldWorth`, `arrivalTerms`]
  - Grip only, a dead copy: `deadCopy` (`src/ai/handValues.ts:162`), a unique card with a same-name copy active (rule 10.1.1), is held at 0 by `heldWorth` and kept at 0 by the prompt `keep` (`src/ai/promptOutcome.ts:91`), below the floor; the count part still holds it, a spare copy's backup worth is unpriced (R-416).
  - HQ only, a tag punisher with the Runner tagged: its threat stands on the tag clock (V7), so `threatSteps` (`src/ai/evaluate.ts:1093`) gives the smaller of the threat and the card's own price back in the owner. Not in `handValue` (the same for any card kept) nor `hqTrashCardsLoss`. A damage operation is no double: the damage clock (V18) pays the kill alone.
  - Grip only: `lifeCards` (`src/ai/evaluate.ts:1125`) takes the `handCore` extra back out of the …
  - Grip only: `digValue` (`src/ai/evaluate.ts:71`) on a draw is V17 (not comparable: a draw's extra, not a card held); an L-48 debt since R-C2 Part 3 F6 (`plan.runnerDebts.dig`).
- **Counts:** HQ 5 prices (the owner, `handValue`, `keepValue`, `hqTrashCardsLoss`, `scoreOutcome`) … [names `lifeCards`, `digValue`]
- **Readers:** `ownHandValue` (`src/ai/evaluate.ts:1066`); [at `heldWorth` (`src/ai/evaluate.ts:460`), `drawnWorth` (`src/ai/handValues.ts:315`), `heldWorth` (`src/ai/accessPrices.ts:701`), `handValue` (`src/ai/evaluate.ts:1083`), `ownHandValue` (`src/ai/promptOutcome.ts:223`), `handCount` (`src/ai/promptOutcome.ts:225`), `byChance` (`src/ai/promptOutcome.ts:416`); names `scoreOutcome`, `damageWorth`, `installFilter`, `playedWorth`]
- **Caches, context:** none of its own; an unseen card reads V4's caches. [names `playedWorth`, `breakerTypeWorth`]
- **Known debt (Jeff 2026-11-16 14:28Z):** the hand's two prices, the flat count (`handValue`) and …
- DEBT (V-C item 2, counted 2026-11-19, nothing built; ruling …) [names `heldWorth`, `keepValue`]
- DEBT (V-C item 3, counted 2026-11-20, nothing built; ruling …) [at `K.moneyReach` (`src/ai/valueModel.ts:552`), `K.soonNow` (`src/ai/handValues.ts:515`); names `moneyReach`, `heldWorth`, `handValue`]
- DEBT (V-C item 4, counted 2026-11-20, nothing built; ruling …) [at `followChain` (`src/ai/promptChain.ts:183`), `CHAIN_BUDGET` (`src/ai/promptChain.ts:58`)]

### V4. A card drawn from a deck
- **Owner:** `cardRate` (`src/ai/valueModel.ts:256`), through the hook `setDeckCard` … [at `setDeckCard` (`src/ai/handValues.ts:480`), `drawWorth` (`src/ai/handValues.ts:365`), `drawMoney` (`src/ai/handValues.ts:357`), `DrawWhen` (`src/ai/valueModel.ts:261`), `runnerEarnings` (`src/ai/nextTurnMoney.ts:60`), `rootDeckAverage` (`src/ai/handValues.ts:415`), `deckPlayedWorth` (`src/ai/handValues.ts:204`), `placedIce` (`src/ai/handValues.ts:123`), `rulesIceServers` (`src/ai/simpleCorp.ts:1236`), `placedIceWorth` (`src/ai/iceValues.ts:460`); names `playedWorth`]
- **Two entry points that disagree:** `ownHandValue` (`src/ai/handValues.ts:487`) and `clickWorth` … [names `drawWorth`, `cardRate`]
- **The deck it reads (rule 10.2.2a; was the known leak VAL-OPP-DECK-AVERAGE):** the owner takes no …
- **Copies:**
  - The flat 1.6 per card beyond the first three in `handValue`, `K.drawnCard` … [at `K.drawnCard` (`src/ai/evaluate.ts:51`); names `cardRate`]
  - `drawBonus` (`src/ai/cardValues.ts:33`): `RATES.cardDrawn` 0.5 for each card a card's `draws` field says it draws, added to its flat worth. Asks counted. Comparable: 0.5 against `cardRate(state, the card's side)`.
- **Readers:** 14 outside cards/: `cardRate` (`src/ai/damageClock.ts:103`), `cardRate` … [at `cardRate` (`src/ai/effectValues.ts:628`), `cardRate` (`src/ai/cardProfiles.ts:111`), `cardRate` (`src/ai/cardProfiles.ts:102`), `cardRate` (`src/ai/evaluate.ts:514`), `cardRate` (`src/ai/cardPlans.ts:163`), `cardRate` (`src/ai/handValues.ts:70`), `cardRate` (`src/ai/accessPrices.ts:703`), `cardRate` (`src/ai/runner/walkView.ts:316`); names `corpEffect`]
- **Cards an effect draws for the Runner now (one owner):** kept while grip + drawn - clicks left stays within the hand size (rules 5.7.2a, 4.3.6), each at `cardRate` 'now'; the first over at `handFilter`; the rest 0; none from an empty stack. Takes the walk's grip, not the board's. [at `effectDrawWorth` (`src/ai/effectDraw.ts:17`); names `cardRate`, `handFilter`]
- **Caches, context:** `deckAverage` (`src/ai/handValues.ts:286`): by position (F3, 2026-11-26 …) [names `rootDeckAverage`]
- **Once per decision:** in a decision of either side, its playouts and prompt answers included, each deck card is priced on the decision's root, not the asking board [names `rootDeckAverage`, `atDeckRoot`]

### V5. Installed ice
- **Owner:** `iceWorth` (`src/ai/iceValues.ts:359`): rezzed, the base `RATES.ice` plus what the Runner … [names `iceStop`, `protects`]
- **Copies:**
  - `flatIceWorth` (`src/ai/iceValues.ts:701`), the loop fallback (`RATES.ice` + 0.6 x the rez cost): a …
  - `K.ice` (`src/ai/cards/elevation.ts:63`) in Project Ingatan's formula: an ice in Archives worth the flat 1. Asks not counted (cards/; 1 site). Comparable: 1 against `iceWorth(state, ice unrezzed, 'corp')` for the same card.
- **Not copies:** (R-D 3b B3: the Runner's `chainReactionBonus`, with its rezzed ice at cost + 2 and unrezzed 1.5, is deleted; tracker R-203. Chain Reaction's worth is cardPlans.ts's hand payoff.)
- **Readers:** `iceWorth` (`src/ai/evaluate.ts:797`) (`corpBoardValue`), `iceWorth` … [at `iceWorth` (`src/ai/handValues.ts:78`), `iceWorth` (`src/ai/promptOutcome.ts:445`), `rigMove` (`src/ai/promptChain.ts:585`); names `placedIceWorth`]
- **Next-turn board (R-D 2b item 7, tracker R-216):** `iceWorthOf` prices standing ice on … ; a program installed this turn reads there as installed earlier (Euler's free break is off), but not on a Runner board with a run still ahead this turn (`runStillAhead`) [at `laterTurns` (`src/ai/iceValues.ts:109`); names `icePrice`]
- **Footing (R-216, R-D 2b item 7;**) [names `runSuccess`, `stealOdds`, `icePrice`]
- **Depends on V22:** `iceCost` (`src/ai/runs.ts`, read by `iceWorthOf`) reads the rig that V22 prices, so a breaker's loss moves both (found row 86). The board counts the larger of the two, once: `paidOnIce` takes back the part of the cover for ice rezzed already (`rezzedCover`), `breakerRelief` is what a breaker's loss costs past its cover (`rigCardLost`). `rigMove` still prices a program trashed by an answer in a run by the rig alone.
- **Caches, context:** `memo` on the position (fingerprint plus frameKeys().pricing) … [names `runSuccess`]

### V6. An installed agenda
- **Owner:** `agendaWorth` (`src/ai/evaluate.ts:573`): its points on the clock if it stands through …
- **Copies:** none since V-B B6: `placedCounterWorth`'s agenda share … [at `placedCounterWorth` (`src/ai/effectValues.ts:803`); names `agendaWorth`]
- **Not copies (a different quantity, the stake of losing an agenda, both sides' points; the Corp row …**) [at `serverStake` (`src/ai/iceValues.ts:529`), `plannedStake` (`src/ai/iceValues.ts:592`), `openAgendaLoss` (`src/ai/runnerReply.ts:501`)]
- **Readers:** `agendaWorth` (`src/ai/evaluate.ts:807`), `agendaWorth` (`src/ai/evaluate.ts:807`), `agendaWorth` (`src/ai/handValues.ts:50`).
- **Caches, context:** none of its own; reads `stealOdds` and `runSuccess` (`memo`). Context: `plan.openSteal`, `plan.oracle.safestRemote`, `K.corpPoints`.
- **The open-remote rule (Jeff 2026-10-29, `plan.openSteal`): one rule, two readers.** An agenda in a … [names `stealOdds`, `agendaWorth`]
- **Beside the hold count (V-C item 5, counted 2026-11-20, nothing built; ruling …**) [at `stealOdds` (`src/ai/effectValues.ts:438`), `serverHold` (`src/ai/corp/hold.ts:130`)]

### V7. A tag (the Corp's view and the Runner's)
- **Owner:** `tagsWorth` (`src/ai/evaluate.ts:827`): the tag clock (what a tagged Runner loses each …) [at `tagClear` (`src/ai/cards/vantagePoint.ts:116`)]
- **Copies:**
  - The flat `RATES.tagAgainstRunner` 3 a tag, twice inside the owner: while the tag clock prices the … [names `tagsWorth`]
  - Gone in V-B B5 (replayed on beta as ai-value-b5-retime): the flat 3 in six Runner formulas … [at `tagTaken` (`src/ai/evaluate.ts:894`), `tagRemoved` (`src/ai/evaluate.ts:895`), `cardTag` (`src/ai/evaluate.ts:900`), `optionalTerm` (`src/ai/effectValues.ts:165`)]
  - Gone in R-C2 Part 3 F5: `REMOVE_TAG`'s move score 1.2 or 0.3 (not comparable, a move's score in the rule list). The clear is now the board's difference, so the clock prices it.
- **Readers (F108, 2026-11-25: one owner, read once; ruling `netrunner-ai/tag-owner/ruling.md` A and …**) [at `tagsWorth` (`src/ai/evaluate.ts:1146`); names `payoutWait`]
  - **The marginal, correct:** `tagTaken` (`src/ai/subroutineCosts.ts:719`) (`tagCost`, the run's price of one …) [at `tagsWorth` (`src/ai/cardPlans.ts:126`)]
  - **A tag it gives, priced as a first tag from zero whatever the Runner holds (the owner's number …**) [at `tagsWorth` (`src/ai/cards/systemGateway.ts:542`), `tagsWorth` (`src/ai/effectValues.ts:632`)]
  - **Reads "tagged", prices no tag:** B-1001 (`src/ai/cards/liberation.ts:420`): its `tag` term …
  - **The lazy `tag` input is the Corp's clock in both views (red team 2026-11-25 finding 8, not …**) [names `tagsWorth`]
  - **A third path of the deleted tagged rate, gone with it (F108):** the click's price (`clickPrice` …) [at `clickPrice` (`src/ai/handValues.ts:564`), `cardRate` (`src/ai/valueModel.ts:269`); names `clickWorth`, `playedWorth`]
- **Caches, context:** `memo` keys `tagLoss:<viewer>:<skip>` and, for `tagCost`'s copy, `tagLoss:<viewer>:<skip>:c<clicks>` on the original board. Context: `pricingTagLoss`, `plan.tagTrashNow`, `plan.hqTrashCost`, `actingSide` (through the rig's prices).
- **Loop:** tags price the rig, the rig prices ice, ice prices tags (`valueModel.ts` value-loop note): cut by `pricingTagLoss`.
- **Time (ai-tag-loss-time arm 0, exact):** `tagLoss` prices no rig (V15's `runnerRigValue`, and …)
- **A resource inside the clock (ai-tag-loss-bp, a stated approximation;**) [names `tagLoss`, `cardRate`]
- **A tag punisher's worth (plan.tagUseWorth;**) [at `punisherWorth` (`src/ai/tagUse.ts:177`), `tagUseWorth` (`src/ai/tagUse.ts:134`); names `tagLoss`]
- **The trash action's cost (F110 part C; brief tag-clock-input rev 2, rulings 1 to 3):** `tagLoss` … [at `creditsLessCost` (`src/ai/evaluate.ts:1018`); names `clickPrice`]
- **N1 (ruling 3, the ai-hold-reentry precedent):** inside an open hold count (`countingHold`) the … [at `K.click) + 2` (`src/ai/evaluate.ts:1017`)]
- **The Corp's gains and draws a subroutine gives (R-390 S12, R-D ruling 2026-12-19; count …**) [at `corpGainPrice` (`src/ai/subroutineCosts.ts:692`), `corpDrawPrice` (`src/ai/subroutineCosts.ts:697`), `corpDrawRate` (`src/ai/subroutineCosts.ts:702`); names `creditsLessCost`, `cardRate`]
- **A punisher in HQ, by view (F114 part P;**) [at `tagPunisher` (`src/ai/evaluate.ts:1021`)]
- **Tags past the first against a punisher whose use grows with them (R-414, additive):** … [at `tagScaleWorth` (`src/ai/tagUse.ts:59`), `resolvedSubDamage` (`src/ai/tagUse.ts:27`), `tagDamagePossible` (`src/ai/evaluate.ts:882`), `tagRunWorth` (`src/ai/tagUse.ts:89`); names `creditsLessCost`, `cardRate`, `agendaWorth`, `damageWorth`, `rootDeckAverage`]

### V8. n damage (the Corp's view and the Runner's)
- **Owner:** `damageWorth` (`src/ai/damageClock.ts:92`): the cards lost (`cardRate`) and the step …
- **Copies:** none since untangle U1c commit 2 (`runScore`'s empty-grip term was deleted with runScore); asks not counted. No copy in the eight files: the board's clock is V18, core damage V19, the damage a Corp card can deal V20.
- **Readers:** 11 outside cards/ (R-C1 S: the subroutine rows' net damage, "unless suffers" and …) [at `damageWorth` (`src/ai/subroutineCosts.ts:194`), `damageWorth` (`src/ai/cardPlans.ts:134`)]
- **Caches, context:** `damageThreat`'s map (V20): by position (F3, 2026-11-26: valueModel …)

### V9. A counter
- **Owner:** `counterWorth` (`src/ai/counterValues.ts:129`): one counter of a type on a card, by the card's `counterFormulas`, then its `counters` entry, then the step-1 default by type (`defaultWorth` (`src/ai/counterValues.ts:112`)). Several counters are read by the step (`counterSteps` (`src/ai/counterValues.ts:139`)): a card with a `firstCounter` entry (Audrey v2: 10) prices its first one there and the later ones at `counterWorth`. A counter stock (a `breachAccess.stock` fact: The Twinning, WAKE Implant) is stepped by `stockAccesses` (`src/ai/counterValues.ts:178`): S(from + n) - S(from) accesses at `counterWorth`.
- **Copies:** `counterWorthOf` (`src/ai/effectValues.ts:755`), for a card not on the board: reads …
- **Readers:** `countersWorth` (`src/ai/counterValues.ts:196`), `counterWorth` … [at `counterWorth` (`src/ai/handValues.ts:154`), `counterSteps` (`src/ai/accessPrices.ts:827`), `counterWorth` (`src/ai/runner/cardCredits.ts:106`); names `takeRate`]
- **Dividends agendas (brief netrunner-ai/fixes/dividends rev 1, 2026-12-05):** the four …
- **Counters an effect places (one owner, for the keeps' placesCounters facts):** … [at `countersPlacedWorth` (`src/ai/placedCounters.ts:29`), `hqAgendaInstallWorth` (`src/ai/handValues.ts:46`); names `playedWorth`]
- **A turn-start placer (support build 2 loop 2, `plan.rezPlacement.rootReads`):** … [at `turnStartPlacerWorth` (`src/ai/effectValues.ts:792`); names `clickPrice`, `creditsLessCost`, `assetRisk`, `corpCardWorth`]
- **Caches, context:** none.

### V10. An effect over turns (a card's income or effect, turn by turn)
- **Owner, three parts:** `payoutWorth` (`src/ai/cardProfiles.ts:97`) (the payouts and draws, each …) [at `payoutWait` (`src/ai/cardProfiles.ts:42`), `bareAssetRisk` (`src/ai/cardProfiles.ts:72`), `turnsLeft` (`src/ai/valueModel.ts:637`)]
- **The owner disagrees with itself (closed by support build 2 A and R-316):** an unrezzed profiled … [at `unrezzedWorth` (`src/ai/cardProfiles.ts:108`); names `corpKeepValue`, `corpCardWorth`, `payoutWait`]
- **Copy:** `perTurn` (`src/ai/valueModel.ts:648`): x a turn for the turns left, at the risk … [at `perTurn` (`src/ai/valueModel.ts:653`); names `assetRisk`, `corpEffect`, `lock`, `bareAssetRisk`]
- **Readers:** `unrezzedWorth` (`src/ai/cardProfiles.ts:108`) (Corp, unrezzed), `payoutWorth` … [at `payoutWorth` (`src/ai/evaluate.ts:514`), `payoutWorth` (`src/ai/cardProfiles.ts:102`)] A rezzed profiled Corp card with credits left on it reads it too (F356: V-B B6 item 33 had it on `countersWorth`, which left out the trash risk).
- **The later-trash risk, who takes it off:** the Corp's frames at this game's record; the Runner's at the measured average (the record counts facedown assets, RULE-HIDDEN-INFO); the Runner's trash-or-leave price of an installed asset (`left`, carried by `RootPlace`) not at all, since that trash is the choice being priced.
- **Caches, context:** none. Context: `state.bareAssets`, in the Corp's frames (`plan.measuredTurnsLeft` folded and `plan.rdTurnsLeft` deleted 2026-12-03, cleanup lane 1) (`plan.ownTrashRisk` and `actingSide` left `perTurn` with the tagged risk, F108).

### V11. A Corp card's worth on the board
- **Owner:** `corpCardValue` (`src/ai/evaluate.ts:470`) with its body `corpCardWorth` … [at `corpCardWorth` (`src/ai/evaluate.ts:472`); names `corpKeepValue`]
- **Copies:** the loop fallback with no state, `corpKeepValue(card.cardCode)` (`src/ai/evaluate.ts:471`): the card's flat CARD_VALUES worth. Asks counted (site `corpCardValue flat (loop)`). Comparable: against `corpCardValue(card, state, viewer, left)`.
- **Readers:** `averagedCardValue` (`src/ai/evaluate.ts:493`) (the worth, or inside a draw's average …) [at `corpCardValue` (`src/ai/evaluate.ts:812`), `corpCardValue` (`src/ai/accessPrices.ts:665`), `corpCardValue` (`src/ai/cardPlans.ts:145`); names `corpKeepValue`, `serverWorth`]
- **Caches, context:** `guardLoop`'s key (title, instance, `left`). Context: `viewer`, `left`.

### V12. A Corp card's worth before it is installed
- **Owner:** `corpKeepValue` (`src/ai/cardValues.ts:44`): by card code, and for an installed root … [at `corpEffect` (`src/ai/effectValues.ts:623`); names `drawBonus`, `upgradeValue`]
- **Copies:**
  - `econValue` was deleted in V-B B2 (ruling 3): its readers (`rez.ts` server importance and …) [at `isEconAsset` (`src/ai/cardValues.ts:59`)]
  - `upgradeValue` (`src/ai/cardValues.ts:64`): `K.econScale` x the formula's `[remote, central]`, or … [names `corpKeepValue`]
  - `rezzedWorth` (`src/ai/effectValues.ts:773`): the worth once rezzed less the rez cost (an entry's …) [at `rezzedWorth` (`src/ai/rezTiming.ts:134`); names `corpKeepValue`]
  - `unrezzedWorth` with `iced` true is never asked: the owner's bare price is compared against it (V10's self-disagreement).
  - The flat CARD_VALUES `keep` with no state (the owner's last branch, and `serverStake`'s `corpKeepValue` (`src/ai/iceValues.ts:559`), which leaves the state out on purpose to cut a value loop). Comparable: against `corpKeepValue(code, state)`.
- **The two V-B columns** (the log, ruling 10): for each of the 48 formula cards, the worth as today …
- **Readers:** `corpKeepValue` (`src/ai/evaluate.ts:514`), `corpKeepValue` … [at `corpKeepValue` (`src/ai/evaluate.ts:553`), `corpKeepValue` (`src/ai/handValues.ts:81`), `corpKeepValue` (`src/ai/iceValues.ts:559`), `corpKeepValue` (`src/ai/cards/elevation.ts:63`)]
- **Caches, context:** none of its own (the formulas read `memo`'d odds). Context: `rezzed`.

### V13. A game end
- **Owner:** the rows "Price of a game end" (Corp) and "A game end" (Runner) above: `flatlineWorth` … [at `flatlineWorth` (`src/ai/valueModel.ts:294`), `sampledEndWorth` (`src/ai/valueModel.ts:393`), `sampleWinner` (`src/ai/valueModel.ts:380`), `stealWins` (`src/ai/valueModel.ts:302`), `stealWinWorth` (`src/ai/valueModel.ts:360`)]
- **The sure-win rule (R-D 2b item 6):** a breach's win chance comes back through `serverValueWin` … [at `runOutcome` (`src/ai/runner/read.ts:185`)]
- **Copies:** `evaluate`'s +-1000 (`src/ai/evaluate.ts:947`) for a certain end on a line (not comparable: a sentinel that sorts a won line above every other, not a price). The dead flat `FLATLINE` was deleted in V-B B6.
- **Readers:** `flatlineWorth` (`src/ai/damageClock.ts:101`), `stealWorth` (`src/ai/accessPrices.ts:70`), `flatlineWorth` … [at `flatlineWorth` (`src/ai/damageClock.ts:114`), `flatlineWorth` (`src/ai/evaluate.ts:844`), `sampledEndWorth` (`src/ai/runnerReply.ts:583`), `stealWinWorth` (`src/ai/accessPrices.ts:71`), `stealWins` (`src/ai/accessPrices.ts:465`), `stealWinWorth` (`src/ai/corp/pools.ts:178`), `stealSet` (`src/ai/corp/pools.ts:231`), `stealWins` (`src/ai/corp/pools.ts:245`); names `serverWorth`]

### V14. Hosted credits on a Corp card
- **Owner:** `countersWorth` (`src/ai/counterValues.ts:196`) with type credit (V9's owner per counter), read for a rezzed unprofiled card in `corpCardWorth` as `countersWorth(state, card, 'credit')` (`src/ai/evaluate.ts:516`).
- **Copies:** with no state, `hosted * P(K.hostedCreditCounter)` (`src/ai/evaluate.ts:516`) 0.6 a … [names `payoutWorth`]

### V15. A Runner rig card's worth installed (not an icebreaker)
- **Owner:** `runnerCardValue` (`src/ai/cardValues.ts:77`): a profiled card's payouts (L-02 item 35) … [names `drawBonus`]
- **Copies:** the flat (`runnerCardValue flat`, the no-formula and loop path). [names `payoutWorth`, `payoutSlide`]
- **Readers:** `runnerCardValue` (`src/ai/evaluate.ts:445`) (the rig), `runnerCardValue` (`src/ai/handValues.ts:109`) (in the grip).
- **Copies of the loss of a rig card (R-C2 Part 1 review R1, named in Part 2a; doc only):** two sites … [at `addRigCard` (`src/ai/evaluate.ts:416`), `lostCards` (`src/ai/runner/walkWorth.ts:507`), `rigHostsOf` (`src/ai/walk/hosts.ts:11`); names `runnerCardValue`]
- **The walk's take at a coarser grain (F199 option 3c, a declared approximation, always on since its …**) [at `corpTakes` (`src/ai/walk/traversal.ts:2027`), `grainKeep` (`src/ai/walk/traversal.ts:2053`); names `playedWorth`]
- **The rig card's term (ai-tag-loss-bp):** `addRigCard` (`src/ai/evaluate.ts`) is `runnerRigValue`'s … [names `tagLoss`]

### V16 to V20 (rows a red-team ruling split off: a different quantity, each single today)
- **V16, a Corp click spent advancing:** the learnable entry `K.agendaClick` (`src/ai/params.ts` …) [names `agendaWorth`]
- **V17, digging for an answer:** `digValue` (`src/ai/evaluate.ts:71`), the chance the next card … [at `digValue` (`src/ai/rezTiming.ts:101`), `digValue` (`src/ai/runnerAI.ts:506`)]
- **V18, the Runner's standing flatline exposure:** the board's damage clock in `sideStrength` (the Corp's own decision reads its own HQ there and in `tagDamage` only: `ownHandRead`) … What one score sets off is one sum off the grip at the chance the Corp scores next turn (`scoreOdds`, counters its cards place included): the rezzed cards that hit as it scores and the scored agenda's own damage (`scoreKinds`), then what the turn's clicks still allow. A rezzed card's counters keep the rest of its price (`scoreHitAfterClock`), and trashing it takes it off the playout's board (`EndParts.offClock`) … [at `flatlineOdds` (`src/ai/damageClock.ts:433`), `drawnOdds` (`src/ai/damageClock.ts:543`), `openScoreHits` (`src/ai/damageClock.ts:407`), `scoreKinds` (`src/ai/damageClock.ts:512`), `scoreHitAfterClock` (`src/ai/damageClock.ts:75`), `lifeGrip` (`src/ai/damageClock.ts:153`), `board clock` (`src/ai/evaluate.ts:1149`), `damageClock` (`src/ai/evaluate.ts:843`), `handThreatOdds` (`src/ai/damageClock.ts:366`), `handThreatCounts` (`src/ai/damageClock.ts:370`), `payOff` (`src/ai/damageClock.ts:563`), `ranSuccessfully` (`src/ai/damageClock.ts:386`), `openedStep` (`src/ai/runner/walkWorth.ts:170`), `damageAfterClock` (`src/ai/damageClock.ts:49`), `damageCardsAfterClock` (`src/ai/damageClock.ts:68`); names `lifeCards`, `centralShare`, `corpCardWorth`, `damageWorth`]
- **V19, a hand slot lost to core damage:** `coreSlotWorth` (`src/ai/damageClock.ts:834`) … [at `coreStep` (`src/ai/damageClock.ts:878`); names `handValue`, `flatlineOdds`; reader of the turn's worth alone `handSlotTurn`; readers of the slots a card adds `handSlotGain`, `slotsWonBack`]
- **V20, the Corp's damage threat:** `damageThreat` (`src/ai/damageClock.ts:220`): the biggest hit … [at `threatDamage` (`src/ai/damageClock.ts:217`), `cardDamage` (`src/ai/damageClock.ts:170`), `ownTurnDamage` (`src/ai/damageClock.ts:397`), `scoreOdds` (`src/ai/scoreChance.ts:54`), `requirementAt` (`src/ai/serverOdds.ts:240`), `agendaScorable` (`src/ai/damageClock.ts:343`), `scorable` (`src/ai/scoreChance.ts:134`), `counterReach` (`src/ai/serverOdds.ts:197`), `anyAgendaScorable` (`src/ai/damageClock.ts:325`), `threatReach` (`src/ai/damageClock.ts:801`), `ownStealOpen` (`src/ai/damageClock.ts:784`)]

### V21 to V25 (rows the V-A recount found missing, added in V-B B1; ruling 12)
- **V21, a point on the clock:** `pointValue` (`src/ai/valueModel.ts:90`) (the sum of the point steps) [at `pointGain` (`src/ai/valueModel.ts:273`), `pointsTerm` (`src/ai/valueModel.ts:370`)]
- **V22, icebreaker coverage in the rig:** `breakerTypeWorth` (`src/ai/iceValues.ts:754`): 3 x the … [at `breakerTypeWorth` (`src/ai/evaluate.ts:366`); names `coverageWorth`, `coverShares`, `sharesOf`, `rezzedCover`]
- **V23, an agenda lost to Archives:** `archivedAgendaLoss` (`src/ai/evaluate.ts:651`): in the Corp's … [at `archivedAgendaLoss` (`src/ai/evaluate.ts:1178`), `archivedAgendaLoss` (`src/ai/cards/systemGateway.ts:501`), `archivedAgendaLoss` (`src/ai/iceValues.ts:549`)]
- **V24, a memory unit:** `muWorth` (`src/ai/effectValues.ts:153`): `MU`, doubled while the programs …
- **V25, advancement counters on ice (K3, ai-corp-ice-counters; folded 2026-12-15):** owner … [names `placedIceWorth`, `advanceTempo`]
- **V27, an agenda lost to an HQ access (F262, brief netrunner-ai/hq-exposure/brief.md rev 1; folded …**) [the same accesses paid by an access card's entry (CardAI `accessTurn`: `docklandsTurn` in cards/systemGateway.ts and Manuel Lattes de Moura's, a reader of PACE and `runSuccess` as its entry), given back: `hqAccessPaid` (`src/ai/evaluate.ts:777`)] [at `hqAgendasExposure` (`src/ai/evaluate.ts:687`), `hqRunStake` (`src/ai/iceValues.ts:604`), `corpBoardValue` (`src/ai/evaluate.ts:790`), `stolenAgendaCost` (`src/ai/valueModel.ts:285`), `loss` (`src/ai/corp/pools.ts:255`); names `heldWorth`, `runSuccess`, `plannedStake`, `agendaWorth`]
- **V28, an agenda lost from a remote on the Runner's next turn (F265 2b, Corp frames only; the floor …**) [at `remoteAgendasExposure` (`src/ai/evaluate.ts:713`), `breachChance` (`src/ai/accessRisk.ts:114`); names `agendaWorth`]
- **V26, a card the Corp loses to sabotage (rules 10.12):** `sabotageWorth` … [at `sabotageWorth` (`src/ai/effectValues.ts:605`)]
- **A side's progress to its win (F201, brief netrunner-ai/fixes/f201-f202 rev 1):** `progress` … [at `progress` (`src/ai/valueModel.ts:83`); names `pointsTerm`]
- **Points an agenda adds as it is scored now (Uprising):** `scoredPointsOf` (cards/index.ts, CardAI …)
- **Counters one use of a card places on this board (build 1 part 1b, 1b red team S1):** … [at `countersOneUsePlaces` (`src/ai/cards/index.ts:86`), `places` (`src/ai/winNow.ts:61`), `clicksGivenOf` (`src/ai/cards/index.ts:71`)]

### Concept rows: quantities no stage listed (F272; map: `/mnt/project-files/audits/2026-12-14-valuation-inventory/report.md`)
These questions have no single owner yet.
- **C1, is this facedown remote root card an agenda (Runner view):** one owner `rootAgendaChance` … [at `rootAgendaChance` (`src/ai/hiddenPool.ts:301`), `rootAgendaOdds` (`src/ai/hiddenPool.ts:319`), `rootAgendaBelief` (`src/ai/hiddenPool.ts:312`), `remoteAgendaOdds` (`src/ai/serverOdds.ts:80`), `bareLiveThreat` (`src/ai/serverOdds.ts:128`), `counterReach` (`src/ai/serverOdds.ts:197`), `advancedShares` (`src/ai/serverOdds.ts:93`), `rootTrapShare` (`src/ai/serverOdds.ts:118`), `rootCardOdds` (`src/ai/hiddenPool.ts:340`), `hiddenCardOdds` (`src/ai/evaluate.ts:551`), `dealRunnerUnknowns` (`src/ai/runnerReply.ts:316`); names `stealOdds`]
- **C2, a central's agenda mix (the cards the Runner knows are there, the rest at the odds):** HQ … [at `hqAgendaWorth` (`src/ai/breachWorth.ts:142`), `serverWorth` (`src/ai/breachWorth.ts:196`), `rdWorth` (`src/ai/breachWorth.ts:69`), `rdWin` (`src/ai/accessPrices.ts:166`), `rdAgendaOddsKnown` (`src/ai/effectValues.ts:584`), `zoneAgendaOdds` (`src/ai/hiddenPool.ts:164`)]
- **C3, will the Runner run a server and get in:** `stealOdds` (`src/ai/effectValues.ts:438`) … [at `runSuccess` (`src/ai/effectValues.ts:211`), `passOdds` (`src/ai/effectValues.ts:259`), `centralSuccess` (`src/ai/effectValues.ts:456`), `anySuccess` (`src/ai/effectValues.ts:459`), `conduitCounterWorth` (`src/ai/effectValues.ts:136`), `badPublicityWorth` (`src/ai/prompts.ts:83`), `runShare` (`src/ai/effectValues.ts:666`), `meliesSide` (`src/ai/promptCards.ts:85`)]
- **C4, how many turns until:** `turnsLeft` (`src/ai/valueModel.ts:637`) (V10); `agendaRunnerTurns` is a different quantity from `counterReach` (V20): the Runner turns before the Corp scores a card already advanced, by advances alone, with no held card counted; [at `agendaRunnerTurns` (`src/ai/evaluate.ts:624`), `runnerTurnsUntil` (`src/ai/evaluate.ts:634`), `advanceTempo` (`src/ai/evaluate.ts:615`), `iceStop` (`src/ai/iceValues.ts:37`); names `payoutWait`]
- **C5, a side's money next turn:** owner `runnerEarnings` (`src/ai/nextTurnMoney.ts:60`) … [at `knownIncome` (`src/ai/nextTurnMoney.ts:131`), `turnPay` (`src/ai/nextTurnMoney.ts:118`), `nextClicks` (`src/ai/nextTurnMoney.ts:138`)]
- **C6, a Runner rig card lost:** `trashedCardCost` is the loop-safe copy (V15 copy line, R-390). [at `runnerCardValue` (`src/ai/cardValues.ts:77`), `trashedCardCost` (`src/ai/subroutineCosts.ts:746`), `rigCardLost` (`src/ai/evaluate.ts:418`); names `rigCardTrashCost`]
- **C7, what a steal or an access is worth:** Runner: `stealWorth` (`src/ai/accessPrices.ts:70`) (deny …) [at `accessWorth` (`src/ai/effectValues.ts:568`), `agendaWorth` (`src/ai/evaluate.ts:573`), `centralAccess` (`src/ai/accessRisk.ts:74`), `stake` (`src/ai/corp/pools.ts:122`), `stealPrice` (`src/ai/corp/pools.ts:179`)]

### Copy lines (one line per copy; `scripts/value-owners/counts.mjs` counts these lines)
V-B B1 re-baseline (recount VA-COPY-COUNT-BASELINE, ruling 13): the count is the number of lines …

<!-- copies:start -->
| row | copy | where | counted | label (ruling) | step |
|---|---|---|---|---|---|
| V2 | the flat `CLICK` in played worth | `playedWorth` (`src/ai/handValues.ts:57`) | live | loop guard: clickWorth > playedWorth > click (ruling 10) | B5, label only |
| V2 | the click a payout takes | `payoutClick` (`src/ai/valueModel.ts:51`) | live | loop guard: V10 > click > playedWorth > V10 (ruling 10) | B5, label only |
| V2 | the stateless click rate | `clickRate` (`src/ai/valueModel.ts:50`) | live | `runClick`'s no-state path is a loop guard as payoutClick (ruling 10); its three run-model readers … | Runner rework |
| V3 | HQ: the flat count | `handValue` (`src/ai/evaluate.ts:50`) | live | the other side's hidden HQ: not the same quantity (ruling 8); own HQ: the candidate owner of a hand (addendum to ruling 7) | B4 (after B6) |
| V3 | HQ: a card kept against a discard | `keepValue` (`src/ai/evaluate.ts:1175`) | live | labels file | B4 (after B6) |
| V3 | HQ: cards a resource trash costs | `hqTrashCardsLoss` (`src/ai/evaluate.ts:1117`) | live | labels file | B4 (after B6) |
| V3 | HQ: half the summed keep | `sumKeep` (`src/ai/promptOutcome.ts:124`) | live | labels file | B4 (after B6) |
| V3 | grip: the flat count | `handValue` (`src/ai/evaluate.ts:50`) | live | as HQ's | B4 (after B6) |
| V3 | grip: a card kept against a discard | `keepValue` (`src/ai/evaluate.ts:1175`) | live | labels file | B4 (after B6) |
| V3 | grip: half the summed keep | `sumKeep` (`src/ai/promptOutcome.ts:124`) | live | labels file | B4 (after B6) |
| V3 | grip: the handCore extra taken back | `lifeCards` (`src/ai/evaluate.ts:1125`) | live | exact cancel pair with the owner's first-three extra (VAL-CANCEL-TERMS; B6 ruling Q3, pinned by tests/valueB6CancelPair.test.ts) | B4 / V-C (deleted with the owner's extra) |
| V4 | the flat 1.6 beyond three cards | `K.drawnCard` (`src/ai/evaluate.ts:51`) | live | the other side's hidden hand: not the same quantity (ruling 8) | B5, labels file (its hand-price half: B4, after B6) |
| V4 | 0.5 a card a card draws | `drawBonus` (`src/ai/cardValues.ts:33`) | live | loop guard at all three sites (ruling 16) | none |
| V4 | Jailbreak's drawn card | `RATES.drawnCard` | gone | R-D 3b B2: a success rider at the owner `cardRate` (walkWorth.ts successRiders) | done (3b) |
| V5 | the ice loop fallback | `flatIceWorth` (`src/ai/iceValues.ts:701`) | live | loop guard (brief B6) | none |
| V5 | Ingatan's ice in Archives | `K.ice` (`src/ai/cards/elevation.ts:63`) | live | owner is right (recount 2026-11-17, VB-INGATAN-LABEL): the owner already prices an ice in no server … [names `protects`] | V-C or tuning (a Corp card formula; not redirected in V-B) |
| V7 | the flat 3 a tag inside the owner (tag clock and loop) | `tagsWorth flat` (`src/ai/evaluate.ts:833`) | live | loop guard (ruling 10) | B5, label only |
| V7 | Solidarity Badge's tag removed | `cardTag` (`src/ai/cards/liberation.ts:74`) | reader | was the flat 3 (x the card's 0.5); since B5 (arm F, `cardTag`: on the board) reads the owner's … | done (B5) |
| V7 | Eru Ayase-Pessoa's flat tag | `cardTag` (`src/ai/cards/liberation.ts:110`) | reader | was the flat 3; since B5 (arm F, `cardTag`: on the board) reads the owner's difference … | done (B5) |
| V7 | Hannah "Wheels" Pilintra's flat tag | `cardTag` (`src/ai/cards/liberation.ts:122`) | reader | was the flat 3; since B5 (arm F, `cardTag`: on the board) reads the owner's difference … | done (B5) |
| V7 | Arruaceiras Crew's flat tag | `cardTag` (`src/ai/cards/liberation.ts:583`) | reader | was the flat 3; since B5 (arm F, `cardTag`: on the board) reads the owner's difference … | done (B5) |
| V7 | Friend of a Friend's flat tag | `cardTag` (`src/ai/cards/liberation.ts:598`) | reader | was the flat 3; since B5 (arm F, `cardTag`: on the board) reads the owner's difference … | done (B5) |
| V7 | Borrowed Goods' flat tag | `cardTag` (`src/ai/cards/vantagePoint.ts:150`) | reader | was the flat 3; in the hand or deck the flat 3 through `cardTag`; on the board 0, its install tag already taken (B5 arm F, red team minor 4) | done (B5) |
| V9 | a counter on a card not on the board | `counterWorthOf` (`src/ai/effectValues.ts:755`) | live | not the same quantity unless an honest instance is shown (ruling 17); one default for an unlisted counter (B6) | B6 |
| V9 | Cookbook's virus counters at the flat default | `K.virusCounter` (`src/ai/cards/systemGateway.ts:182`) | live | found by the recount of 2026-11-17 (VB-V9-COOKBOOK): every virus program in grip and stack at the … | Runner rework |
| V10 | x a turn at the 0.06 guess | `perTurn` (`src/ai/valueModel.ts:648`) | live | owner has a bug for Corp assets (ruled correction, ruling 5): done in B3, the 18 asset formulas … [names `assetRisk`] | B3 (assets, done); V-C (the rest) |
| V10 | hosted credits paid out (Nico Campaign, Otto Campaign, Anthill Excavation Contract) | `paidOut` | gone | deleted in F356: a rezzed profiled card's credits left read the owner, `payoutWorth` (`src/ai/evaluate.ts:514`) | F356, done |
| V11 | the stateless board-card fallback | `corpCardValue flat (loop)` (`src/ai/evaluate.ts:471`) | live | loop guard | none |
| V12 | the econ install score | `isEconAsset` (`src/ai/cardValues.ts:59`) | gone | deleted in B2: the price was never read, only whether it existed; | B2 (done) |
| V12 | an upgrade by kind of server | `upgradeValue` (`src/ai/cardValues.ts:64`) | live | not the same quantity (ruling 15) | none |
| V12 | the worth once rezzed less the cost | `rezzedWorth` (`src/ai/effectValues.ts:773`) | live | generic branch: owner is right already; the two instance rules: not the same quantity (ruling 4) | none |
| V12 | the stateless CARD_VALUES keep | `corpKeepValue(card.cardCode))` (`src/ai/iceValues.ts:559`) | live | loop guard; its two no-state readers: `serverStake` (cuts the stake > keep > stake loop, on …) | B2 (list), done |
| V14 | hosted credits with no state | `K.hostedCreditCounter` (`src/ai/evaluate.ts:516`) | dead | unreachable (recount 2026-11-17, VB-V14-NOSTATE-DEAD): every caller of `corpCardValue` passes a … | next valuation commit |
| V15 | the flat rig worth | `runnerCardValue flat` (`src/ai/cardValues.ts:84`) | live | loop guard and no-formula path (B6 labels file) | none |
| V15 | a profiled rig card by its payouts | `payoutWorth` (in the owner since L-02 item 35) | gone | dropped from B6 (ruling 22:32Z): Runner-side ground (Jeff 19:51Z); routed through the owner it … | done (L-02 item 35) |
| V15 | a Runner card lost to a Corp trash (subroutine rows, the tag clock's punisher, Chain Reaction's own card, the walk's breaker) | `trashedCardCost` (`src/ai/subroutineCosts.ts:746`), per card the more of `rigCardTrashCost` … | live | loop guard (R-D ruling 2026-12-19 on the R-390 count …) [names `tagLoss`] | Runner rework (S7(b)) |
| V22 | an icebreaker's rule-based worth in the hand | `playedWorth`'s guard path (`src/ai/handValues.ts:80`) | gone | priced by the owner, `coverageWorth` with the breaker less without it (2026-12-22, R-422) | done |
| V1 | the flat credit | `creditValue` | gone | deleted in V-B B6 (Jeff's yes, dead list) | done (B6) |
| V1 | run credits at face value | `payoff` (`src/ai/runner/walkWorth.ts:547`; runScore's copy deleted by untangle U1c) | closed (R-D Part 5, 2026-12-03: one owner, creditCost at the success end's pool; runCreditsSlide deleted) | recorded for the Runner cleanup; not ruled a copy (ruling 12) | Runner cleanup |
| V3 | grip: digging for an answer | `digValue` (`src/ai/evaluate.ts:71`) | not comparable | V17's owner (a draw's extra); the Runner's read an L-48 debt since R-C2 Part 3 F6 | none |
| V4 | a deck card from the top | `topDownWorth` | gone | deleted in V-B B6 (Jeff's yes, dead list) | done (B6) |
| V4 | Vic's clear inside the tag owner | `tagClear` (`src/ai/cards/vantagePoint.ts:116`) | inside owner | part of V7's owner (ruling 12: B5) | B5 |
| V7 | the Runner's move score | REMOVE_TAG's flat | debt | kept in R-C2 Part 3 F5 as the L-48 debt `plan.runnerDebts.tag` (its deletion lost people's clears) | the tag clock's clear price (F134, F166) |
| V1 | the credit click with a money card in the hand | `moneyInstead` (`src/ai/runnerAI.ts:384`) | debt | swaps the pick, prices nothing: part of the L-48 debt `plan.runnerDebts.dominated` (R-467) and goes with it | a held money card's worth (`playedWorth`) |
| V8 | the empty grip in a run's score | `flatlineOdds(state, 0)` (runScore's, deleted by untangle U1c commit 2) | not comparable | Runner row "Damage taken" (ruling 4e) | Runner cleanup |
| V10 | the owner's own bare/iced split | `unrezzedWorth` (`src/ai/cardProfiles.ts:108`) | inside owner | closed by support build 2 A (`rootPlace`, the Corp's view) and R-316 (the Runner's view and `left`) | R-316 |
| V11 | the Runner's 1.5 for an unrezzed card | `chainReactionBonus`'s unrezzed 1.5 | gone | deleted with `chainReactionBonus` in R-D 3b B3 (tracker R-203, 0 fires) | done (3b) |
| V13 | a certain end on a line | `evaluate` (`src/ai/evaluate.ts:1162`) | not comparable | a sort sentinel (ruling 11) | none |
| V13 | the flat flatline | `FLATLINE` | gone | deleted in V-B B6 (Jeff's yes, dead list) | done (B6) |
| V21 | evaluate's points term restated | `pointsTerm` (`src/ai/valueModel.ts:370`) | reader | reads V21's owner | none |
<!-- copies:end -->

### Owners read by owners (V-B's loop check, ruling 7)
"Reads" is a call inside the owner's own pricing, through any helper.

| Owner | Reads these owners | Copies sitting inside it | Redirecting a copy to its owner closes a loop? |
|---|---|---|---|
| V1 `sideCreditValue` | (Corp acting) rez money `keep` through `corpPorts` | none | no |
| V2 `clickPrice` | V3 (`playedWorth` through `clickWorth`), V4 (`drawWorth`) | the flat `CLICK` in `playedWorth` | **yes**: `clickWorth` -> `playedWorth` -> click owner -> `clickWorth` |
| V3 `ownHandValue` | V4 (an unseen card), via `heldWorth` -> `playedWorth`: V6, V5, V12, V10, V15, V9 | the flat `K.click` (V2) in `playedWorth` | **yes** for the click (as V2); `cardRate` <-> `heldWorth` is the existing loop cut by `averaging` |
| V4 `cardRate` | V3's `heldWorth` -> `playedWorth` (all of it, as V3) | `drawBonus` (V4's own copy) inside V12, V15 | **yes**: `cardRate` -> `drawWorth` -> `heldWorth` -> `playedWorth` -> `corpKeepValue` -> … [names `drawBonus`] |
| V5 `iceWorth` | V7 and V8 (subroutine costs in `iceCost`), V12 (`serverStake`, flat on purpose), V6's stake; | `flatIceWorth` | the flat is the loop guard itself |
| V22 `breakerTypeWorth` | V5's facts on the same breaker: the ice `iceCost` prices against the rig (found row 86; the board counts the larger once, `paidOnIce`) | none | no (both read the rig; neither calls the other) |
| V6 `agendaWorth` | V10's `turnsLeft`, `stealOdds` (`STEAL.run` and the pass odds) | `K.agendaClick` (V16) | no (V16 is its own quantity) |
| V7 `tagsWorth` | the rig (V15, V10, V9, V3's `heldWorth`), `hqTrashCardsLoss` (V3's copy) -> `keepValue` | the flat 3 a tag | **yes**, the known loop: tags -> rig -> ice -> tags (cut by `pricingTagLoss`) |
| V8 `damageWorth` | V4, V13, V18 | none | no |
| V9 `counterWorth` | card formulas (V4, V10's `perTurn`, V8, ...) | none | no |
| V10 owner | V2's `payoutClick` (a copy), V4 (callers hand `card`) | `payoutClick` | **yes** if `payoutClick` reads `clickWorth` (-> `playedWorth` -> V10 for a profiled card) |
| V11 `corpCardValue` | V12, V10, V14, V4, V9 | the stateless flat fallback | the flat is the loop guard |
| V12 `corpKeepValue` | V10 (profiled), formulas (V4, V7, V8, V9, V10's copy `perTurn`, V6's odds) | `drawBonus` (V4), `perTurn` (V10) | **yes** for `drawBonus` (as V4) |
| V15 `runnerCardValue` | formulas (V4, V7, V8, V9, `perTurn`) | `drawBonus` (V4) | **yes** for `drawBonus` |

### Hook sites (what the log samples)
Owner sites: `sideCreditValue`, `clickPrice`, `handAndClicks` (the hand term, both prices) … [names `cardRate`, `agendaWorth`, `tagsWorth`, `damageWorth`, `payoutWorth`, `corpKeepValue`, `runnerCardValue`, `sampledEndWorth`, `handValue`, `keepValue`, `hqTrashCardsLoss`, `lifeCards`, `playedWorth`, `payoutClick`, `clickRate`, `drawWorth`, `drawBonus`, `flatIceWorth`, `corpEffect`, `upgradeValue`]

### Dead valuation exports (the codeHealth allow-list; shrink only, for V-B and Jeff)
Listed in `tests/codeHealth.test.ts` ("every valuation export has a reader in src").

- `clearBuildTargets` (valueModel.ts), `clearHandCaches` (handValues.ts), `clearDamageThreats` (effectValues.ts), `clearDeckShares` (iceValues.ts): test and script cache resets
- `setAgendaClick` (evaluate.ts): deleted in learned round 1 part 1 (scripts/human-agreement.ts sweeps `K.agendaClick` through `withParams`)

### Counts
From `node scripts/value-owners/counts.mjs` (re-run it to recount; the copy counts may only go down).

| count | value |
|---|--:|
| hand-set literals in the valuation layer (val-lits.mjs: table + scattered) | 1686 (1568 + 118) |
| quantities with one named owner (V1 to V26) | 26 |
| live copies, all quantities (the live lines of "Copy lines") | 25 |
| other copy lines, by kind (not counted) | gone 9, reader 7, dead 1, closed (R-D Part 5, 2026-12-03: one owner, creditCost at the success end's pool; runCreditsSlide deleted) 1, not comparable 3, inside owner 2, debt 2 |
| valuation exports with no reader (allow-list) | 5 |
| lines of src/ai | 36519 |

Live copies per quantity: V1 0, V2 3, V3 8, V4 2, V5 2, V6 0, V7 1, V8 0, V9 2, V10 1, V11 1, V12 3, V13 0, V14 0, V15 2, V16 0, V17 0, V18 0, V19 0, V20 0, V21 0, V22 0, V23 0, V24 0, V25 0, V26 0.
<!-- valuation:end -->

## Hidden information (rule 10.2.2a)
- The deciding Corp's whole decision reads its own view (ai-honest-corp-decision) …
- The Corp's memory of R&D (ai-corp-rd-memory): the engine keeps the R&D cards the Corp knows the …
- Known debt: the Runner's stack tops the Corp sets (Working Prototype, Bring Them Home) are public …

## How to use
- Writing a spec: list the rows the new code reads. If it needs a quantity that is not here, add the row and the owner in the same branch.
- Reviewing: grep the diff for a new computation of any row (new helper that sums rez costs, counts ice against a rig, or derives agenda odds). One found is "Changes needed".
- Fixing a row: lower the count and name the commit in "Fixed in". At 1, write "single".
