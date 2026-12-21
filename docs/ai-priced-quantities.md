# AI priced quantities: one owner each

Short form (code-health step 4, 2026-12-21): one line per row, owner first; a long cell keeps its first sentence and, in brackets, its owner locations and the registered names it held. The full text of every row, with its history, is in `docs/archive/ai-priced-quantities-history.md`. A new row stays short: quantity, owner `name` (`path:line`), copies, one line on why a copy differs; history goes in the commit message. Rebasing a branch over this file: take beta's version, then re-add your own rows in the short form and run `node scripts/value-owners/verify-registry.mjs --all --fix` and `node scripts/value-owners/counts.mjs --write`.

Rule (`docs/ai/core.md`, `RULE-ONE-OWNER`): each quantity below has one owning function.

Learned settings (learned round 1 part 1): a hand-set number ruled learnable in part 0 is an entry …

## Corp
| Quantity | Owner (target) | Known duplicates 2026-11-13 | Audit finding | Fixed in |
|---|---|---|---|---|
| Rez money the Corp must keep | `rezMoney` (src/ai/corp/rezMoney.ts: `keep`, `byServer`, `rezIds`, `unholdable`) | **0 after Stage C: single.** The ranking's four (`rezReserve`/`reservePenalty` …) | AI-REZMONEY | Step 4 Stage A (owner), B (B3, B5), C (the ranking's four deleted; C6 one floor) |
| Corp credits on the Runner's next turn | `corpCreditsOnRunnerTurn` (`src/ai/corp/rezMoney.ts:163`): the Corp's credits now plus one a click … | **0** (scoringShort's inline `credits + max(0, clicks - 1)` folded in) | AI-CORP-RUNNER-TURN-CREDITS | Corp gameplan part B |
| Does this server keep the Runner out (hold count) | `serverHold` (src/ai/corp/hold.ts: `holds`, `rez`, `rezCost`, `need`, `budget`, `margin`, `entries`) [names `icePrice`] | **1 after Stage C**: `modelRezParts` `.stops` (rezModel, its own stop test inside the priced rez …) [names `iceStop`, `countRezBudget`, `breakerTypeWorth`] | AI-HOLD-COUNT | Step 4 Stage A (owner), B2, C (the ranking's copies deleted) |
| What a rez takes from the Corp (the ways to pay) | `rezPayments`, `rezSetCost` / `rezSetPricer`, `paidBoard`, `forfeits`, `forfeitTaken` … [names `corpPointScale`, `countRezBudget`] | **0** | AI-REZ-PAYMENT | ai-corp-rez-pay |
| Steal and access risk by server (how often the Runner gets in; what one breach takes) | `runRate`, `breachChance`, `breachPool`, `centralAccess` (src/ai/accessRisk.ts; ai-risk-by-server …) [names `runShare`, `anySuccess`, `stealOdds`, `agendaWorth`, `runSuccess`, `hqAgendasExposure`] | **0** | AI-RISK-BY-SERVER | ai-risk-by-server |
| Agenda odds (what an access is worth) | two pools: the Corp's own knowledge, `corpPools` and `stake` (src/ai/corp/pools.ts, Step 4 Stage A …) | 6 (5, plus 1 found by Stage D item 4: below): the Corp pool is single (its three stake computations …) | AI-AGENDA-ODDS | Step 4 Stage A (Corp pool) |
| Price of a game end | `sampledEndWorth` beside `flatlineWorth` (valueModel) | 3, but the sampled Runner reply no longer reads evaluate's ±1000 (Step 1, 004c789: a sampled end is …) [names `HeuristicRunnerAI`] | AI-TERMINAL-PRICE | Step 1 (sampled reply only) |
| Where a card is installed (placement) | `place` (src/ai/corp/placement.ts), Step 4: the rule bodies (`centralIce`, `iceRedirect` (retired …)) | **0 after untangle U-M** (was 1 after Stage C: the four target blocks in prompts.ts, homed at the …) | AI-PICK-PIPELINE | Step 4 Stage A (owner), B4 (bodies in), C (fallback, generation, prompts' port) |
| The scoring remote (the remote the next agenda goes to, and the one the planned stake sits on) | `scoringRemote` (src/ai/board.ts) [names `protects`, `playedWorth`] | **0 after F139** (was 2: `board.ts mainRemote`, read by `iceValues.ts`, and …) | F139 (red team adversarial/2026-12-02-f139 S2, M3) | F139 |
| A card held in HQ | `ownHandValue` (handValues; valuation row V3), no winner picked in V-A | **5** (recounted by the valuation audit, AI-HAND-TWO-CURRENCIES; corrected in V-A …) [names `ownHandValue`, `handValue`, `scoreOutcome`, `keepValue`, `hqTrashCardsLoss`, `arrivalTerms`] | AI-HAND-TWO-CURRENCIES | Stage C (the flat), Step 5 |
| An advance on an unknown asset (bluff) | `placedCounterWorth` (effectValues) | **0 after Stage C: single.** The flat 1.2 went with `advanceScore` (C7). | AI-FLAT-NUMBERS | Stage C |
| Runner-reply samples a Corp planner line gets (the reply budget) | `decisionBudget` (src/ai/runnerReply.ts, untangle U1d commit 1: a `ReplyBudget` policy built once …) | **0: single.** The reply's default range (`replySampled`, read at call time) serves only callers … | untangle plan rev 2, U1d | ai-untangle-u1d |
| A side's clicks at its next turn start (F204; rules 1.11.2, 5.6.1a, 5.7.1a) | `nextTurnClicks` (src/ai/nextTurnMoney.ts), reading the engine's one formula `turnStartClicks` … | 7 reads of `maxClicks` alone (6 Runner, missing Basilar, Hypoxia and Caveat Emptor; the Corp's `nextClicks` without the allotted part) | red team 2026-12-04-parhelion-ai #6; 2026-12-05-parhelion-corp #5, #8 | **0**: ai-corp-parhelion-gaps (brief netrunner-ai/fixes/parhelion-corp rev 1 item 1) |
| The work cap on one look-ahead decision, per side (a structural work bound, like `SETTLE_DEPTH`, not a priced value) | `PLANNER.workCap.corp` (src/ai/turnPlanner.ts), the reply budget's `over` (`replyBudget` …) | **0: single.** Unit `WORK_UNIT`: 10 x evaluate entries + walk questions + end-board worth computes … | untangle plan rev 2, U1w (F147) | ai-untangle-u1w |
| The size bound on one Runner walk question (R-264, a structural work bound like the work cap, not a priced value) | `WALK_BUDGET` (`src/ai/runner/runLine.ts:140`), memo entries of one Traversal (`Reading.budget` …) | | |  |
| The Corp's value of letting a run in (the let-in) | `letInValue` (`src/ai/corp/rez.ts:107`), learned round 1 part 2 commit 1 (brief …) | 1: the rez model's `gotIn` (rezModel.ts, deleted with the old Corp 2026-12-21) priced the same … | part 2 brief (F171, U8 finding 4) | part 2 commit 1 |
| Can the Corp rez this card on this board, money aside (F240, issue #94) | Its credits side, as the Runner's prices and the Corp's steal odds ask it: `corpRezzes` … | **0 (single since F240).** Before F240 every count read an unrezzed ice as rezzable on credits … [names `countRezBudget`] | F240 | ai-corp-f240 |

## Step 4 owners (src/ai/corp/), after Stage C
| File | Owner | Readers in play |
|---|---|---|
| `corp/hold.ts` | `serverHold` (+ `runnerBudget`, `runnerMoney`, `CHECK`) | `corp/lines.ts` (scoreInTwo, lineHolds), `corp/rezMoney.ts`, `corp/placement.ts` (scoringShort …) |
| `corp/rezMoney.ts` | `rezMoney` (`keep`, `byServer`, `rezIds`, `unholdable`; `lineFloor`, `stakedServers`; the rest-of-turn keep) | `corp/rez.ts` (countedRez's toll branches, `spendsKept`: the rest-of-turn keep), `corp/lines.ts` … |
| `corp/pools.ts` | `corpPools`, `stake` (+ `runLoss`, `reachablePoints`, `centralStake`, `rdAgendaOdds` …) | `corp/rez.ts` (runLoss, agendasUnseen, reachablePoints) |
| `corp/lines.ts` | the counted lines: `scoreInTwo`, `lineHolds`, `heldLaterStep`, `finishTurnStep`, `isCorpMain`; | `corp/core.ts`, `corp/placement.ts` |
| `nextTurnMoney.ts` (R-14h, moved from `corp/hold.ts` and `corp/lines.ts`, bodies unchanged) | a side's money on its next turn: the Runner's `runnerEarnings` (with `TurnFrom`, `nextTurn` …) | `corp/hold.ts` (`runnerBudget`, `runnerMoney`, the walk), `corp/lines.ts`, `corp/placement.ts`, `corp/rezMoney.ts`, `incomeLine.ts` |
| `corp/placement.ts` | `place`, the placement rules and the fallback (spec 1.8 rule 3), `scoreInTwoPick` (Q5), `lineStep` | `corp/candidates.ts` (every install candidate), `corp/core.ts` (scoreInTwoPick, lineStep) |
| `corp/candidates.ts` | Q7: `corpCandidates` (the ten lines of stage-c/order.md and the behind group), `sortCandidates` … | `corpAI.ts` (the Normal Corp, the planner's rollouts and the Runner reply's Corp), `search.ts` (the Hard Corp) |
| `corp/cardRules.ts` | empty since the switch cleanup (2026-12-15: `iceAdvanceValue` went with plan.iceCounters' off path) | none |
| `corp/rez.ts` | the rez during a run: `decideRez`, `countedRez`, `matchPointRez`, `rezStops`, `archivesWantsIce`, the run stoppers | `corpAI.ts` chooseRez |
| `corp/core.ts` | `corpDecide`: Q0 to Q6, then Q7 from the candidates | `corpAI.ts` |

## Corp ports (src/ai/corpPorts.ts, Stage B review R8)
The one seam through which the valuation layer and prompts.ts reach a Corp owner.

## The rez model reads the walk (untangle U7b, brief `untangle/briefs/u7b-rez-reads-walk.md` rev 1)
- **Owner unchanged:** `modelRezGain` / `modelRezParts` (`src/ai/rezModel.ts`).
- **Seam reader of the walk (R7c):** none today. The old Corp's rez model read `runLine` through a `runnerPorts.rezLine` port; both were deleted with the old Corp, so a Runner term change moves Corp rezzes only through the shared playouts.
- **countedRez's bypass rule** reads `rezReading`'s bypass in the same scope: free = 'pass', paid = …
- **The Corp's own stop on the end board (F195, corp-cp-fix item 1, rev 1; learned round 1 part 2 …**)
- **Debts named (R2, M6):** the Corp-side subroutine effects the line carries as labels (Ansel's …)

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
- The run stand at an open subroutine choice reads the resolved board only (ai-hold-audit-fixes …)
- CLOSED (R-C1 W0b commit 1, row 88a, cut row 13): whether a rig bypass is walked was decided by a …
- A credit floor under a locked pool (found-list row 88 f; pinned known-failing at the V-C …)
- A once-per-turn click ability already used this turn is counted again from the rest of the turn …

### Hand-set numbers that survive in corp/ (by name, with the stage that removes them)
The ranking's numbers (about 94) are gone. Line numbers (1 to 10, the behind group's 100 + line) are positions in the order, not values. Numbers set by the rules (2 clicks for an install and an advance, 7 points) are not listed. What is left:
- `corp/candidates.ts`: the Corp's own prompts are followed three steps when a play is valued (as …)
- Per-card rules outside cardRules.ts (audit SC-PERCARD-SCOPE): none since untangle U8 (2026-12-02). [names `stopCost`]
- `corp/cardRules.ts`: none left (`overAdvance`'s excess under 2 and `trapAdvanceCap`'s caps deleted in untangle U-M commit 1).
- `corp/rez.ts`, the rez during a run (moved unchanged in Stage B2; home: untangle U8, the run stoppers, since Stage D closed):
  - `serverImportance`: 10, or 7 + 1.5 x `agendaStakes`, for a root agenda;
  - `agendaStakes`: the points, + 3 at match point, + 0.25 per counter up to 4.
  - The run-stopper thresholds (`STOP_IMPORTANCE` 6, `SELF_TRASH_IMPORTANCE` 7, in `STOPPER_POLICY`'s …)
  - decideRez's legacy scores: 2 + gain, the 2-credit reserve under importance 4, Spin Doctor 3.
  - The three prompt steps of its own simulation.
  - `WIN = 7` is the rule, not a tuned number.
- `corp/hold.ts`: the caps of 10 on the combinations tried (a bound on compute time, not a value).

## Runner
Filled from the Runner audit (`/mnt/project-files/audits/2026-11-14-ai-runner/report.md`, beta …)

| Quantity | Owner (target) | Known duplicates 2026-11-14 | Audit finding | Fixed in |
|---|---|---|---|---|
| Cost to get past one ice | `icePrice` (src/ai/runs.ts, ai-runner-fixes): `{ credits, value }`, credits paid apart from the … [at `breakWays` (`src/ai/runs.ts:1643`), `breakClicksLeft` (`src/ai/runs.ts:1662`), `payOrTank` (`src/ai/runs.ts:1372`); names `passOdds`] | Before ai-runner-fixes: 2 per-ice functions (`iceCost`) [names `icePrice`, `damageWorth`, `bouncedCardPrice`, `clickRate`] | RUNNER-BUDGET-UNITS, AI-RUNNER-NONCREDIT-BREAK-COST, RUNNER-UNREZZED-FLAT | ai-runner-fixes (credits apart from value; break plans) Also counted (2026-11-15 audit): `passOdds` … [names `outsidePrice`] |
| What a run is worth to the Runner | The Runner's reading of the walk (`runLine`, src/ai/runner/runLine.ts, its end-board worth …) [at `serverStoppers` (`src/ai/walk/stoppers.ts:27`), `stops` (`src/ai/walk/traversal.ts:1207`), `choiceLoss` (`src/ai/runner/walkView.ts:296`), `loss` (`src/ai/runner/walkView.ts:301`), `archivesSubOf` (`src/ai/runner/walkView.ts:101`); names `runSpendSurcharge`, `outsidePrice`, `gatherRun`, `cardRate`] | 1 since untangle U1c | R-C1 W1 | R-C1 W2; U1c (fenced path deleted); R-D 2e |
| Which Runner reads the walk (the caller kind) | DELETED. | none | (R-C1 W2 brief C1, Rev 1 S5) | ai-runner-w2; deleted ai-untangle-u1c |
| Credits left at the access of a run | `accessCredits` (src/ai/runs.ts, B4d (d), the exploit hunt's finding 1: the trash lock): the purse … [names `icePrice`] | Known gap of this path: `icePrice` prices a tank at 0 credits while `encounterAction` (deleted by …) | (exploit hunt R-22 finding 1) | ai-runner-rb-fixes (B4d); replaced by R-14l (R-C1, the walk's end board) |
| What an access is worth (steal) | `stealWorth` (src/ai/runs.ts:1795) | 2: `stealWorth`; [names `serverWorth`, `bestOfRdWorth`, `serverDeny`, `rootDeny`, `rdWorth`] | RUNNER-ACCESSWORTH-TWO | R-D 2a (brief rd-2a-trash-steal-tax.md rev 1): **the steal at an access has one owner …** [names `serverWorth`, `rdWorth`, `hqAgendaWorth`] |
| Accesses a run makes (breach) | `serverValue`'s `extraAccesses` (src/ai/runs.ts); breach-time accesses from the rig … | Before: `runRestWorth` ignored `run.extraAccesses`; [names `bestOfRdWorth`] | RUNNER-BREACH-EXTRA-ACCESS | ai-runner-fixes (single) |
| A run card's success riders ("if successful": `RunOptions.successBonus`, `successCredits`, `successDraws`) | `successRiders` (src/ai/runner/walkWorth.ts), read by `endParts` on every successful end … [names `cardRate`] | single (the walk; Jailbreak's `successDraws` joined it at R-D 3b B2, R-203) | Gemini blind audit AI-NOBREACH-DROPS-SUCCESS (tracker R-204) | ai-runner-r204 (single) |
| Agenda odds, Runner view | the one hidden-card pool (hiddenPool.ts `onePool`, U5 V1); by central zone (an unseen HQ card, an …) [names `serverWorth`, `bestOfRdWorth`, `archivesChosenShare`] | 5: `agendaOdds` (effectValues.ts:423, centrals; since U5 V1-5 the pool's own `centralOdds`, so …) [names `rdWorth`] | RUNNER-AGENDA-POOLS | ai-untangle-u5-v1; zone owner ai-rd-r308 |
| Income on the slide | `payoutSlide` (src/ai/valueModel.ts:616); spending priced by `creditCost` (runs.ts:693, the `creditSlide` difference) | single owner. | (AI-INCOME-SLIDE, fixed) | single |
| Runner income per turn | `runnerEarnings` (src/ai/nextTurnMoney.ts): a whole turn `runnerTurnIncome` (read by `iceStop`, at …) [names `stealOdds`] | 1 (since F294: `RUNNER_TURN_INCOME = 4` and stealOdds' income 0 deleted; evaluate.ts `threatStanding` went with ai-threat-delete) | Gemini (merged report) |  |
| A card in the grip | `ownHandValue` (handValues; valuation row V3) | **6** (corrected in V-A; the valuation audit said 7, counting `hqTrashCardsLoss`, which prices HQ …) [names `handValue`, `keepValue`, `scoreOutcome`, `lifeCards`, `digValue`, `arrivalTerms`] | AI-HAND-TWO-CURRENCIES (Runner side), RUNNER-DRAW-STACK |  |
| A tag | `tagsWorth` (src/ai/evaluate.ts:555) | 3: `tagsWorth`, `tagCost` (runs.ts:752, its difference), flat `REMOVE_TAG` 1.2/0.3 (the terms …) | RUNNER-TAG-TWO-PRICES |  |
| Damage taken | `damageWorth` (src/ai/effectValues.ts:619) | 2: `damageWorth` (in a run, no draw-back), the board's damage clock (evaluate.ts:716-592, with …) | RUNNER-DAMAGE-NO-DRAWBACK, AI-RUNNER-LETHAL-DAMAGE-OFF-BY-ONE | ai-runner-fixes (lethal test, draw-back) |
| Whether letting an ice's subroutines resolve flatlines the Runner | `tankDamage` (src/ai/runs.ts): the damage the unbroken subroutines do one at a time in printed … | 2 (2026-11-15 audit counted 3): `tankDamage`, read by `plainIcePrice` (the run's price: a lethal …) [names `passOdds`, `subroutineCost`] | AI Coordinator review 2026-11-15 (R1 flatlines) | ai-runner-fixes |
| What a steal does to the Runner (its own damage and the steal tolls; was "Damage an agenda does when stolen") | `stealHit` (src/ai/runs.ts, R-246; replaced `stealHit`/`knownStealHit`), read by every steal … [names `damageWorth`] | single (new, ai-runner-fixes review R1: Fujii Asset Retrieval at 1 card) | AI Coordinator review 2026-11-14; R-246 brief rd-246-steal-toll.md | ai-runner-fixes; ai-runner-r246-steal-toll |
| What a trash does to the Runner (the trash tolls) | `trashHit` (src/ai/runs.ts, R-247), read by `accessTrash` (the walk's `purseTrashes` and the access …) | single (R-247: Plaza's two copies are one) | R-246 brief rd-246-steal-toll.md | ai-runner-r246-steal-toll |
| The credits that beat a trace (10.8.6; Downfall's Trebuchet, Flip Switch) | `traceMatch` (src/ai/walk/traversal.ts): base + the Corp's credits (it spends all it holds, the …) | 0: one owner since ai-set-downfall (R-D review R1 found the walk's own copy) | R-D review of ai-set-downfall f808491, R1 | ai-set-downfall |
| What accessing a card does to the Runner (a trap's damage, tags and credits on access; R-181) | `trapCost` (src/ai/runs.ts:1727), over `accessHit` (src/ai/effectValues.ts:456), the one reader of … [names `damageWorth`] | single (new, ai-runner-cp2-f1-traps). [names `serverWorth`, `rdWorth`, `scoreOutcome`] | R-C1 CP2 exploit hunt finding 1 (R-181); red team adversarial/2026-12-01-rc1-cp2-f1 | ai-runner-cp2-f1-traps |
| Worth of trashing a Corp card (denial) | the card's worth from the Corp's side (`corpCardValue`, evaluate.ts), read by `serverValue` … [names `payoutWait`] | **The trash itself (R-14f, rulings b5 sections 10 and 13;**) [names `heldWorth`, `cardRate`, `serverWorth`] | RUNNER-ASSET-TRASH, AI-REGISTRY-TRASH-ONE-READER | ai-runner-fixes (`left` input); ai-runner-trash-floor (the floor out, one helper) … [names `serverWorth`] |
| The server a run breaches after a redirect (R-211: Maintenance Access, Baker) | two named owners that agree once the redirect is made (R-D 2c-2, brief rd-2c2-redirect.md rev 1 …) | 0: Maintenance Access's `breachAs: 'hq'` run option deleted (the walk read Archives' tolls and …) | R-211 | ai-runner-rd-2c-2 |
| A game end | `flatlineWorth` / the point clock, and since R-D 2b (R-209, rule 10.3.1c) `stealWinWorth` for a … | 3: ±1000 in `evaluate` (evaluate.ts `evaluate`, the Runner planner's leaf when a line ends the …) [names `damageWorth`, `sampledEndWorth`] | (Corp row's Runner half) |  |
| Where the Runner will run (next turn) | not decided: the next Runner branch picks it | 1: the Runner's own reading of the walk (`rankRunRows` / `runLine`, src/ai/runner/read.ts) [names `stealOdds`] | (ai-runner-fixes, AI Coordinator 2026-11-14; ai-threat-delete 2026-11-16) |  |
| Share of the Runner's runs on a server (what a card there does on runs, Corp view) | `runShare` (src/ai/effectValues.ts:1216, F268): PACE's measured shares, HQ and R&D theirs, Archives … | single owner since F268 (2026-12-14): downfall.ts's `runShareOf` (Cold Site Server's counter) … [names `upgradeValue`] |
| A run toll on a root card's server (what the toll takes on one run there, Corp view) | no owner: `tollWorth` (F270) went with plan.tollStops (switch cleanup 2026-12-15, played off in the …) | | | F270 |
| Where a program or resource goes | the install's own outcome (`evaluate`) | 2: `makeRoomInstalls` (runnerAI.ts:385), the generic prompt answer (prompts.ts:350-364). [names `trojanHostWorth`] | RUNNER-FLAT-NUMBERS |  |
| A trojan's counters on its host (B3b, issue #68) | `trojanHostWorth` (`src/ai/counterValues.ts:69`), the entry's per-counter formula for a host; read … | 0. | | **DEBT for R-D:** encounters per horizon (a lone trojan's counters kept for later encounters are …) |
| The Runner's estimate of the Corp's need (credits to rez what guards the centrals and the agenda remotes) | `boardNeed`'s Runner branch (src/ai/valueModel.ts; ai-honest-runner-view; every Runner view in any …) [names `buildTarget`] | single. | VAL-RUNNER-BOARDNEED | ai-honest-runner-view |
| The Runner's guess of the Corp's hidden cards (which Corp card is where, for a view) | `runnerUnknownSlots` + `dealRunnerUnknowns` (src/ai/runnerReply.ts; ai-honest-runner-view) … | single (determinize's own deal was lifted into the owner). | VAL-OPP-DECK-AVERAGE (Runner half) | ai-honest-runner-view |
| What the Runner has seen of the Corp's cards (which installed or hidden Corp card it knows by identity) | Installed root cards: the engine's marks (`isRezzed`, `faceUp`, `runnerKnows`; set on access, rule …) [names `serverWorth`] | Single since B4a (ai-runner-hidden-zones): the map's entries for cards gone back to HQ, R&D or … [names `rdWorth`] | R0 count 1, D1/D3 … | ai-runner-seen (installed cards), ai-runner-hidden-zones (hidden zones) |
| The Corp's hidden-card pool (the cards a viewer can't place) | `onePool` (src/ai/hiddenPool.ts:48; untangle U5 V1, brief untangle/briefs/u5-v1-one-pool.md rev 1) … [names `centralShare`] | single. [names `trojanHostWorth`, `serverWorth`, `hqAgendaWorth`, `rdWorth`] | VAL-RUNNER-TAG-POOL; tracker R-98, R-178 | ai-honest-runner-view (the punisher share); ai-untangle-u5-v1 |
| A card's facts the Runner's run model reads (R-A A-move, branch `ai-runner-facts`) | the card's entry in src/ai/cards/<set>.ts: `runFacts` (the condition vocabulary in cards/types.ts …) | DEBT kept as it was, ruled in B5 (spec r-a.md, "Known exceptions"): (1) the `run` entry is a … | R-A (count 1, part B3) | ai-runner-facts (the facts moved; play identical) |

### The Runner's ranking terms (R-B B2, `src/ai/runner/terms.ts`)
Move scores and thresholds of the Runner's ranking (`scoreMain`, `rankMainActions` in runnerAI.ts)

| Term | In the table | Read at | What it scores | Status |
|---|---|---|---|---|
| tagRemovalResource | `tagRemovalResource` (`src/ai/runner/terms.ts:15`) | `RUNNER_TERMS.tagRemovalResource` (`src/ai/runnerAI.ts:287`) | REMOVE_TAG's score with a resource installed | hand-picked; L-48 DEBT `plan.runnerDebts.tag` (R-C2 Part 3 F5; F134, F166) |
| tagRemovalNoResource | `tagRemovalNoResource` (`src/ai/runner/terms.ts:17`) | `RUNNER_TERMS.tagRemovalNoResource` (`src/ai/runnerAI.ts:287`) | REMOVE_TAG's score with no resource installed | hand-picked; L-48 DEBT `plan.runnerDebts.tag` (R-C2 Part 3 F5; F134, F166) |
| facedownTrojanHost | `facedownTrojanHost` (`src/ai/runner/terms.ts:9`) | `K.facedownTrojanHost` (`src/ai/runnerAI.ts:371`) | a trojan installed on a facedown host (B3b: the -3 trojanHostValue's caller added, named; equal …) | hand-picked; DEBT for R-D (the registry's trojan host row) |
| the dig draw | valuation row V17, `digValue` (`src/ai/evaluate.ts:64`) | `digValue` (`src/ai/runnerAI.ts:366`) | a draw's chance to answer what the grip can't (a breaker for a shown ice type nothing breaks, money …) | **L-48 DEBT** `plan.runnerDebts.dig` (R-C2 Part 3 F6): its deletion lost people's draws |

Deleted in R-C2 Part 3 F6 (the same brief): `digDraw` (+1.2, a draw while no run paid on a rig …) [names `digValue`]

Kept in R-C2 Part 3 F5 (the same brief) as an L-48 debt: `tagRemovalResource` (+1.2) and …

Deleted in R-C2 Part 3 F4 (the same brief): `savingGain` (+0.8), `savingSpend` (-0.4) …

Deleted in R-C2 Part 3 (brief `runner-rework/briefs/rc2-part3-terms.md` rev 1, F1): `bigHandDraw` …

Deleted in R-C2 Part 2a (tracker R-147, V7): `runCard` (+0.3, a run event's flat on top of its run …)

### A card entry's hand-picked number named by R-C1 CP2 O (brief rev 1 S1)
Tāo Salonga's swap (A4) is the walk's reader, class D, not an override; since R-D 2e (red team S4 …) [at `scoreOutcome` (`src/ai/prompts.ts:116`), `NOTHING` (`src/ai/runs.ts:3021`)]

| Number | Where | What it decides | Replaced by |
|---|---|---|---|

<!-- valuation:start -->
## Valuation (Stage V-A, branch ai-value-owners)
Source: the valuation audit (`/mnt/project-files/audits/2026-11-16-ai-valuation/report.md`, Q1 and …) [names `corpCardWorth`]

How it is checked:
- Every location below is written as `NAME` (`path:line`);
- The disagreement log (`scripts/value-owners/log.ts`, on `ai-script.yml`) evaluates each copy beside …
- Every owner and every copy in the eight valuation files hands the value it priced, unchanged, to `logValue` (`src/ai/valueModel.ts:640`), which passes it to the diagnostics sink's `onValue` (`src/ai/diagnostics.ts:46`). The sink is null in play.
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
| V19 | A hand slot lost to core damage | `coreSlotWorth` (`coreStep` for more) | 0 | n/a | 3 |
| V20 | The Corp's damage threat (biggest hit, share of damage cards) | `damageThreat` | 0 (`cardDamage` and `ownTurnDamage` are its two readings, by `plan.corpTurnDamageOwn`; win-now's …) | n/a | 2 |
| V21 | A point on the clock | `pointValue`, `pointGain` | 0 (`pointsTerm` reads it) | n/a | ~55 |
| V22 | Icebreaker coverage in the rig (an ice type broken) | `breakerTypeWorth` | 1 | 1 | 1 |
| V23 | An agenda lost to Archives | `archivedAgendaLoss` | 0 | n/a | 5 |
| V24 | A memory unit | `muWorth` | 0 | n/a | runnerEffect (each card's +N MU); 2 program-cost entries |
| V25 | Advancement counters on ice | `counteredCost` (iceValues, inside V5) | 0 | n/a | 1 |
| V26 | A card the Corp loses to sabotage | `sabotageWorth` | 0 | n/a | 4 in cards |

Counts at the branch head (scripts/value-owners/counts.mjs): see "Counts" at the end of this …

### V1. A credit
- **Owner:** `sideCreditValue` (`src/ai/valueModel.ts:577`): a side's credits on the credit slide … [at `creditSlide` (`src/ai/valueModel.ts:66`), `creditNeed` (`src/ai/valueModel.ts:538`), `buildTarget` (`src/ai/valueModel.ts:426`), `boardNeed` (`src/ai/valueModel.ts:487`), `moneyReach` (`src/ai/valueModel.ts:580`), `K.brokeSlope` (`src/ai/valueModel.ts:586`)]
- **Copies:** none since V-B B6 deleted the dead `creditValue` (Jeff's yes). [at `payoutSlide` (`src/ai/valueModel.ts:616`), `creditCost` (`src/ai/runs.ts:693`)]
- **Readers:** `sideCreditValue` (`src/ai/evaluate.ts:790`), `sideCreditValue` (`src/ai/evaluate.ts:790`).
- **The owner's marginal (F110 part C, brief tag-clock-input rev 2):** `creditsLessCost` … [at `creditsLessCost` (`src/ai/valueModel.ts:598`); names `sideCreditValue`, `buildTarget`, `moneyReach`]
- **Caches, context:** `buildTargets` and `iceMeans` (`src/ai/valueModel.ts:423`), keyed by game id …

### V2. A click
- **Owner:** `clickPrice` (`src/ai/handValues.ts:522`): a side's own click by the best plays in its … [at `clickWorth` (`src/ai/handValues.ts:506`), `K.click` (`src/ai/valueModel.ts:56`)]
- **Copies (all the flat `CLICK`):**
  - `playedWorth` (`src/ai/handValues.ts:53`) charges `CLICK` once per card it prices (every branch but …) [at `keepValue` (`src/ai/evaluate.ts:832`); names `clickPrice`]
  - `payoutClick` (`src/ai/valueModel.ts:57`): the click a payout takes, inside `payoutWorth`.
  - `clickRate` (`src/ai/valueModel.ts:56`): read by `runClick` (`src/ai/runs.ts:749`) when no state is … [at `rigCardTrashCost` (`src/ai/runs.ts:761`), `bouncedCardPrice` (`src/ai/runs.ts:769`), `stealTax` (`src/ai/runs.ts:2115`); names `payoutClick`]
  - 40 more raw `CLICK` reads in src/ai outside cards/ and 36 in cards/ (the tag clear `CLICK + 2` …) [names `damageWorth`]
- **Not a copy:** `K.agendaClick` is V16 (a different quantity: what an advancing click could have built).
- **Readers:** `clickPrice` (`src/ai/evaluate.ts:705`), `clickPrice` (`src/ai/runs.ts:749`).
- **Seam, tracker R-147 (R-C1 W2 bar 9, the Runner rework ruling 2026-11-30 00:14Z;**) [at `onBoard` (`src/ai/runnerAI.ts:268`), `runRow` (`src/ai/runner/read.ts:64`)]
- **Walk-scale exceptions, tracker R-189 (R-C2 Part 2a), CLOSED by R-D 2c c2 (R-190/R-189):** the … [at `paidBoard` (`src/ai/runnerAI.ts:40`)]
- **Run-begin trash (Knickknack O'Brian), one owner (R-C1 W2, the Runner rework ruling 2026-11-30 …**) [at `holdRunLine` (`src/ai/runner/inRun.ts:109`), `walkPromptStep` (`src/ai/runner/inRun.ts:121`), `beginCard` (`src/ai/runner/walkView.ts:207`), `derezToCome` (`src/ai/runner/runLine.ts:321`)]
- **Shred's first end (R-180, R-D 3a c5), a walk fact, priced 0 (c5a):** "The first time the Corp … [at `firstEndUnless` (`src/ai/cards/elevation.ts:163`), `ended` (`src/ai/walk/traversal.ts:1281`)]
- **Alarm Clock's turn-start run (R-33a, R-D 2d item 1), a walk fact, no price:** "When your turn … [at `turnStartRun` (`src/ai/cards/liberation.ts:614`), `turnStartOf` (`src/ai/corp/hold.ts:544`), `fromTurnStart` (`src/ai/walk/traversal.ts:1019`)]
- **Caches, context:** `clickCache` (`src/ai/handValues.ts:492`): by position (F3, 2026-11-26 …)

### V3. A hand (a card in HQ, a card in the grip)
- **Owner:** `ownHandValue` (`src/ai/handValues.ts:455`), both sides: the best `limit` cards by held … [at `heldWorth` (`src/ai/handValues.ts:156`), `handAndClicks` (`src/ai/evaluate.ts:751`), `handByCard` (`src/ai/handValues.ts:473`); names `playedWorth`, `handValue`, `scoreOutcome`]
- **Copies:**
  - `handValue` (`src/ai/evaluate.ts:43`): 2 for each of the first 3 cards, 1.6 to the limit, 0.3 for … [names `ownHandValue`, `moneyReach`]
  - `keepValue` (`src/ai/evaluate.ts:832`), per card (discards, prompts): played worth plus the click … [names `heldWorth`]
  - `hqTrashCardsLoss` (`src/ai/evaluate.ts:698`), Corp: the k smallest `keepValue - CLICK` for a resource trash that costs HQ cards. Asks counted. Comparable: against `ownHandValue(hq) - ownHandValue(hq less the k cards it picks)`.
  - `scoreOutcome`'s `K.promptDrawnKeep` (`src/ai/prompts.ts:137`), both sides: 0.5 x the summed … [at `sumKeep` (`src/ai/prompts.ts:245`); names `keepValue`, `heldWorth`, `arrivalTerms`]
  - Grip only: `lifeCards` (`src/ai/evaluate.ts:784`) takes the `handCore` extra back out of the …
  - Grip only: `digValue` (`src/ai/evaluate.ts:64`) on a draw is V17 (not comparable: a draw's extra, not a card held); an L-48 debt since R-C2 Part 3 F6 (`plan.runnerDebts.dig`).
- **Counts:** HQ 5 prices (the owner, `handValue`, `keepValue`, `hqTrashCardsLoss`, `scoreOutcome`) … [names `lifeCards`, `digValue`]
- **Readers:** `ownHandValue` (`src/ai/evaluate.ts:753`); [at `heldWorth` (`src/ai/evaluate.ts:216`), `drawnWorth` (`src/ai/handValues.ts:283`), `heldWorth` (`src/ai/runs.ts:2591`), `handValue` (`src/ai/evaluate.ts:768`), `ownHandValue` (`src/ai/prompts.ts:235`), `handCount` (`src/ai/prompts.ts:237`), `byChance` (`src/ai/prompts.ts:690`); names `scoreOutcome`, `damageWorth`, `installFilter`, `playedWorth`]
- **Caches, context:** none of its own; an unseen card reads V4's caches. [names `playedWorth`, `breakerTypeWorth`]
- **Known debt (Jeff 2026-11-16 14:28Z):** the hand's two prices, the flat count (`handValue`) and …
- DEBT (V-C item 2, counted 2026-11-19, nothing built; ruling …) [names `heldWorth`, `keepValue`]
- DEBT (V-C item 3, counted 2026-11-20, nothing built; ruling …) [at `K.moneyReach` (`src/ai/valueModel.ts:553`), `K.soonNow` (`src/ai/handValues.ts:501`); names `moneyReach`, `heldWorth`, `handValue`]
- DEBT (V-C item 4, counted 2026-11-20, nothing built; ruling …) [at `followChain` (`src/ai/prompts.ts:1274`), `CHAIN_BUDGET` (`src/ai/prompts.ts:619`)]

### V4. A card drawn from a deck
- **Owner:** `cardRate` (`src/ai/valueModel.ts:259`), through the hook `setDeckCard` … [at `setDeckCard` (`src/ai/handValues.ts:448`), `drawWorth` (`src/ai/handValues.ts:334`), `drawMoney` (`src/ai/handValues.ts:326`), `DrawWhen` (`src/ai/valueModel.ts:263`), `runnerEarnings` (`src/ai/nextTurnMoney.ts:60`), `rootDeckAverage` (`src/ai/handValues.ts:384`), `deckPlayedWorth` (`src/ai/handValues.ts:168`), `placedIce` (`src/ai/handValues.ts:121`), `rulesIceServers` (`src/ai/simpleCorp.ts:862`), `placedIceWorth` (`src/ai/iceValues.ts:170`); names `playedWorth`]
- **Two entry points that disagree:** `ownHandValue` (`src/ai/handValues.ts:455`) and `clickWorth` … [names `drawWorth`, `cardRate`]
- **The deck it reads (rule 10.2.2a; was the known leak VAL-OPP-DECK-AVERAGE):** the owner takes no …
- **Copies:**
  - The flat 1.6 per card beyond the first three in `handValue`, `K.drawnCard` … [at `K.drawnCard` (`src/ai/evaluate.ts:44`); names `cardRate`]
  - `drawBonus` (`src/ai/cardValues.ts:33`): `RATES.cardDrawn` 0.5 for each card a card's `draws` field says it draws, added to its flat worth. Asks counted. Comparable: 0.5 against `cardRate(state, the card's side)`.
- **Readers:** 14 outside cards/: `cardRate` (`src/ai/effectValues.ts:621`), `cardRate` … [at `cardRate` (`src/ai/effectValues.ts:1178`), `cardRate` (`src/ai/cardProfiles.ts:119`), `cardRate` (`src/ai/cardValues.ts:79`), `cardRate` (`src/ai/evaluate.ts:263`), `cardRate` (`src/ai/cardPlans.ts:160`), `cardRate` (`src/ai/handValues.ts:66`), `cardRate` (`src/ai/runs.ts:2593`), `cardRate` (`src/ai/runner/walkView.ts:312`); names `corpEffect`]
- **Caches, context:** `deckAverage` (`src/ai/handValues.ts:254`): by position (F3, 2026-11-26 …) [names `rootDeckAverage`]

### V5. Installed ice
- **Owner:** `iceWorth` (`src/ai/iceValues.ts:77`): rezzed, the base `RATES.ice` plus what the Runner … [names `iceStop`, `protects`]
- **Copies:**
  - `flatIceWorth` (`src/ai/iceValues.ts:413`), the loop fallback (`RATES.ice` + 0.6 x the rez cost): a …
  - `K.ice` (`src/ai/cards/elevation.ts:62`) in Project Ingatan's formula: an ice in Archives worth the flat 1. Asks not counted (cards/; 1 site). Comparable: 1 against `iceWorth(state, ice unrezzed, 'corp')` for the same card.
- **Not copies:** (R-D 3b B3: the Runner's `chainReactionBonus`, with its rezzed ice at cost + 2 and unrezzed 1.5, is deleted; tracker R-203. Chain Reaction's worth is cardPlans.ts's hand payoff.)
- **Readers:** `iceWorth` (`src/ai/evaluate.ts:528`) (`corpBoardValue`), `iceWorth` … [at `iceWorth` (`src/ai/handValues.ts:74`), `iceWorth` (`src/ai/prompts.ts:1789`), `rigMove` (`src/ai/prompts.ts:1647`); names `placedIceWorth`]
- **Next-turn board (R-D 2b item 7, tracker R-216):** `iceWorthOf` prices standing ice on … [at `laterTurns` (`src/ai/iceValues.ts:68`); names `icePrice`]
- **Footing (R-216, R-D 2b item 7;**) [names `runSuccess`, `stealOdds`, `icePrice`]
- **Depends on V22:** `iceCost` (`src/ai/runs.ts`, read by `iceWorthOf`) reads the rig that V22 prices, so a breaker's loss moves both (found row 86).
- DEBT (V-C item 1, found rows 72b, 73b, 86)
- **Caches, context:** `memo` on the position (fingerprint plus frameKeys().pricing) … [names `runSuccess`]

### V6. An installed agenda
- **Owner:** `agendaWorth` (`src/ai/evaluate.ts:324`): its points on the clock if it stands through …
- **Copies:** none since V-B B6: `placedCounterWorth`'s agenda share … [at `placedCounterWorth` (`src/ai/effectValues.ts:1360`); names `agendaWorth`]
- **Not copies (a different quantity, the stake of losing an agenda, both sides' points; the Corp row …**) [at `serverStake` (`src/ai/iceValues.ts:248`), `plannedStake` (`src/ai/iceValues.ts:278`), `openAgendaLoss` (`src/ai/runnerReply.ts:509`)]
- **Readers:** `agendaWorth` (`src/ai/evaluate.ts:535`), `agendaWorth` (`src/ai/evaluate.ts:535`), `agendaWorth` (`src/ai/handValues.ts:49`).
- **Caches, context:** none of its own; reads `stealOdds` and `runSuccess` (`memo`). Context: `plan.openSteal`, `plan.oracle.safestRemote`, `K.corpPoints`.
- **The open-remote rule (Jeff 2026-10-29, `plan.openSteal`): one rule, two readers.** An agenda in a … [names `stealOdds`, `agendaWorth`]
- **Beside the hold count (V-C item 5, counted 2026-11-20, nothing built; ruling …**) [at `stealOdds` (`src/ai/effectValues.ts:385`), `serverHold` (`src/ai/corp/hold.ts:119`)]

### V7. A tag (the Corp's view and the Runner's)
- **Owner:** `tagsWorth` (`src/ai/evaluate.ts:555`): the tag clock (what a tagged Runner loses each …) [at `tagClear` (`src/ai/cards/vantagePoint.ts:107`)]
- **Copies:**
  - The flat `RATES.tagAgainstRunner` 3 a tag, twice inside the owner: while the tag clock prices the … [names `tagsWorth`]
  - Gone in V-B B5 (replayed on beta as ai-value-b5-retime): the flat 3 in six Runner formulas … [at `tagTaken` (`src/ai/evaluate.ts:620`), `tagRemoved` (`src/ai/evaluate.ts:621`), `cardTag` (`src/ai/evaluate.ts:626`), `optionalTerm` (`src/ai/effectValues.ts:119`)]
  - Gone in R-C2 Part 3 F5: `REMOVE_TAG`'s move score 1.2 or 0.3 (not comparable, a move's score in the rule list). The clear is now the board's difference, so the clock prices it.
- **Readers (F108, 2026-11-25: one owner, read once; ruling `netrunner-ai/tag-owner/ruling.md` A and …**) [at `tagsWorth` (`src/ai/evaluate.ts:805`); names `payoutWait`]
  - **The marginal, correct:** `tagTaken` (`src/ai/runs.ts:757`) (`tagCost`, the run's price of one …) [at `tagsWorth` (`src/ai/cardPlans.ts:125`)]
  - **A tag it gives, priced as a first tag from zero whatever the Runner holds (the owner's number …**) [at `tagsWorth` (`src/ai/cards/systemGateway.ts:567`), `tagsWorth` (`src/ai/effectValues.ts:1182`)]
  - **Reads "tagged", prices no tag:** B-1001 (`src/ai/cards/liberation.ts:415`): its `tag` term …
  - **The lazy `tag` input is the Corp's clock in both views (red team 2026-11-25 finding 8, not …**) [names `tagsWorth`]
  - **A third path of the deleted tagged rate, gone with it (F108):** the click's price (`clickPrice` …) [at `clickPrice` (`src/ai/handValues.ts:522`), `cardRate` (`src/ai/valueModel.ts:271`); names `clickWorth`, `playedWorth`]
- **Caches, context:** `memo` keys `tagLoss:<viewer>:<skip>` and, for `tagCost`'s copy, `tagLoss:<viewer>:<skip>:c<clicks>` on the original board. Context: `pricingTagLoss`, `plan.tagTrashNow`, `plan.hqTrashCost`, `actingSide` (through the rig's prices).
- **Loop:** tags price the rig, the rig prices ice, ice prices tags (`valueModel.ts` value-loop note): cut by `pricingTagLoss`.
- **Time (ai-tag-loss-time arm 0, exact):** `tagLoss` prices no rig (V15's `runnerRigValue`, and …)
- **A resource inside the clock (ai-tag-loss-bp, a stated approximation;**) [names `tagLoss`, `cardRate`]
- **A tag punisher's worth (plan.tagUseWorth;**) [at `punisherWorth` (`src/ai/tagUse.ts:174`), `tagUseWorth` (`src/ai/tagUse.ts:132`); names `tagLoss`]
- **The trash action's cost (F110 part C; brief tag-clock-input rev 2, rulings 1 to 3):** `tagLoss` … [at `creditsLessCost` (`src/ai/evaluate.ts:705`); names `clickPrice`]
- **N1 (ruling 3, the ai-hold-reentry precedent):** inside an open hold count (`countingHold`) the … [at `K.click) + 2` (`src/ai/evaluate.ts:704`)]
- **The Corp's gains and draws a subroutine gives (R-390 S12, R-D ruling 2026-12-19; count …**) [at `corpGainPrice` (`src/ai/runs.ts:726`), `corpDrawPrice` (`src/ai/runs.ts:731`), `corpDrawRate` (`src/ai/runs.ts:736`); names `creditsLessCost`, `cardRate`]
- **A punisher in HQ, by view (F114 part P;**) [at `tagPunisher` (`src/ai/evaluate.ts:708`)]
- **Tags past the first against a punisher whose use grows with them (R-414, additive):** … [at `tagScaleWorth` (`src/ai/tagUse.ts:57`), `resolvedSubDamage` (`src/ai/tagUse.ts:25`), `tagDamagePossible` (`src/ai/evaluate.ts:608`), `tagRunWorth` (`src/ai/tagUse.ts:87`); names `creditsLessCost`, `cardRate`, `agendaWorth`, `damageWorth`, `rootDeckAverage`]

### V8. n damage (the Corp's view and the Runner's)
- **Owner:** `damageWorth` (`src/ai/effectValues.ts:619`): the cards lost (`cardRate`) and the step …
- **Copies:** none since untangle U1c commit 2 (`runScore`'s empty-grip term was deleted with runScore); asks not counted. No copy in the eight files: the board's clock is V18, core damage V19, the damage a Corp card can deal V20.
- **Readers:** 11 outside cards/ (R-C1 S: the subroutine rows' net damage, "unless suffers" and …) [at `damageWorth` (`src/ai/runs.ts:211`), `damageWorth` (`src/ai/cardPlans.ts:131`)]
- **Caches, context:** `damageThreat`'s map (V20): by position (F3, 2026-11-26: valueModel …)

### V9. A counter
- **Owner:** `counterWorth` (`src/ai/counterValues.ts:140`): one counter of a type on a card, by the card's `counterFormulas`, then its `counters` entry, then the step-1 default by type (`defaultWorth` (`src/ai/counterValues.ts:126`)).
- **Copies:** `counterWorthOf` (`src/ai/effectValues.ts:1271`), for a card not on the board: reads …
- **Readers:** `counterWorth` (`src/ai/counterValues.ts:148`) (`countersWorth`), `counterWorth` … [at `counterWorth` (`src/ai/handValues.ts:152`), `counterWorth` (`src/ai/runs.ts:3197`), `counterWorth` (`src/ai/runner/cardCredits.ts:106`); names `takeRate`]
- **Dividends agendas (brief netrunner-ai/fixes/dividends rev 1, 2026-12-05):** the four …
- **Counters an effect places (one owner, for the keeps' placesCounters facts):** … [at `countersPlacedWorth` (`src/ai/placedCounters.ts:29`), `hqAgendaInstallWorth` (`src/ai/handValues.ts:45`); names `playedWorth`]
- **A turn-start placer (support build 2 loop 2, `plan.rezPlacement.rootReads`):** … [at `turnStartPlacerWorth` (`src/ai/effectValues.ts:1308`); names `clickPrice`, `creditsLessCost`, `assetRisk`, `corpCardWorth`]
- **Caches, context:** none.

### V10. An effect over turns (a card's income or effect, turn by turn)
- **Owner, three parts:** `payoutWorth` (`src/ai/cardProfiles.ts:97`) (the payouts and draws, each …) [at `payoutWait` (`src/ai/cardProfiles.ts:42`), `bareAssetRisk` (`src/ai/cardProfiles.ts:71`), `turnsLeft` (`src/ai/cardProfiles.ts:86`)]
- **The owner disagrees with itself (closed by support build 2 A and R-316):** an unrezzed profiled … [at `unrezzedWorth` (`src/ai/cardProfiles.ts:116`); names `corpKeepValue`, `corpCardWorth`, `payoutWait`]
- **Copy:** `perTurn` (`src/ai/effectValues.ts:126`): x a turn for the turns left, at the risk … [at `perTurn` (`src/ai/effectValues.ts:131`); names `assetRisk`, `corpEffect`, `lock`, `bareAssetRisk`]
- **Readers:** `unrezzedWorth` (`src/ai/cardProfiles.ts:116`) (Corp, unrezzed), `payoutWorth` … [at `payoutWorth` (`src/ai/evaluate.ts:263`), `payoutWorth` (`src/ai/cardValues.ts:79`)]
- **Caches, context:** none. Context: `state.bareAssets` (`plan.measuredTurnsLeft` folded and `plan.rdTurnsLeft` deleted 2026-12-03, cleanup lane 1) (`plan.ownTrashRisk` and `actingSide` left `perTurn` with the tagged risk, F108).

### V11. A Corp card's worth on the board
- **Owner:** `corpCardValue` (`src/ai/evaluate.ts:226`) with its body `corpCardWorth` … [at `corpCardWorth` (`src/ai/evaluate.ts:228`); names `corpKeepValue`]
- **Copies:** the loop fallback with no state, `corpKeepValue(card.cardCode)` (`src/ai/evaluate.ts:227`): the card's flat CARD_VALUES worth. Asks counted (site `corpCardValue flat (loop)`). Comparable: against `corpCardValue(card, state, viewer, left)`.
- **Readers:** `averagedCardValue` (`src/ai/evaluate.ts:249`) (the worth, or inside a draw's average …) [at `corpCardValue` (`src/ai/evaluate.ts:540`), `corpCardValue` (`src/ai/runs.ts:2563`), `corpCardValue` (`src/ai/cardPlans.ts:142`); names `corpKeepValue`, `serverWorth`]
- **Caches, context:** `guardLoop`'s key (title, instance, `left`). Context: `viewer`, `left`.

### V12. A Corp card's worth before it is installed
- **Owner:** `corpKeepValue` (`src/ai/cardValues.ts:44`): by card code, and for an installed root … [at `corpEffect` (`src/ai/effectValues.ts:1173`); names `drawBonus`, `upgradeValue`]
- **Copies:**
  - `econValue` was deleted in V-B B2 (ruling 3): its readers (`rez.ts` server importance and …) [at `isEconAsset` (`src/ai/cardValues.ts:57`)]
  - `upgradeValue` (`src/ai/cardValues.ts:62`): `K.econScale` x the formula's `[remote, central]`, or … [names `corpKeepValue`]
  - `rezzedWorth` (`src/ai/effectValues.ts:1289`): the worth once rezzed less the rez cost (an entry's …) [at `rezzedWorth` (`src/ai/rezTiming.ts:139`); names `corpKeepValue`]
  - `unrezzedWorth` with `iced` true is never asked: the owner's bare price is compared against it (V10's self-disagreement).
  - The flat CARD_VALUES `keep` with no state (the owner's last branch, and `serverStake`'s `corpKeepValue` (`src/ai/iceValues.ts:271`), which leaves the state out on purpose to cut a value loop). Comparable: against `corpKeepValue(code, state)`.
- **The two V-B columns** (the log, ruling 10): for each of the 48 formula cards, the worth as today …
- **Readers:** `corpKeepValue` (`src/ai/evaluate.ts:263`), `corpKeepValue` … [at `corpKeepValue` (`src/ai/evaluate.ts:302`), `corpKeepValue` (`src/ai/handValues.ts:77`), `corpKeepValue` (`src/ai/iceValues.ts:271`), `corpKeepValue` (`src/ai/cards/elevation.ts:62`)]
- **Caches, context:** none of its own (the formulas read `memo`'d odds). Context: `rezzed`.

### V13. A game end
- **Owner:** the rows "Price of a game end" (Corp) and "A game end" (Runner) above: `flatlineWorth` … [at `flatlineWorth` (`src/ai/valueModel.ts:296`), `sampledEndWorth` (`src/ai/valueModel.ts:396`), `sampleWinner` (`src/ai/valueModel.ts:381`), `stealWins` (`src/ai/valueModel.ts:305`), `stealWinWorth` (`src/ai/valueModel.ts:362`)]
- **The sure-win rule (R-D 2b item 6):** a breach's win chance comes back through `serverValueWin` … [at `runOutcome` (`src/ai/runner/read.ts:139`)]
- **Copies:** `evaluate`'s +-1000 (`src/ai/evaluate.ts:783`) for a certain end on a line (not comparable: a sentinel that sorts a won line above every other, not a price). The dead flat `FLATLINE` was deleted in V-B B6.
- **Readers:** `flatlineWorth` (`src/ai/effectValues.ts:619`), `flatlineWorth` … [at `flatlineWorth` (`src/ai/effectValues.ts:632`), `flatlineWorth` (`src/ai/evaluate.ts:571`), `sampledEndWorth` (`src/ai/runnerReply.ts:591`), `stealWinWorth` (`src/ai/runs.ts:1796`), `stealWins` (`src/ai/runs.ts:2382`), `stealWinWorth` (`src/ai/corp/pools.ts:159`), `stealSet` (`src/ai/corp/pools.ts:212`), `stealWins` (`src/ai/corp/pools.ts:226`); names `serverWorth`]

### V14. Hosted credits on a Corp card
- **Owner:** `countersWorth` (`src/ai/counterValues.ts:146`) with type credit (V9's owner per counter), read for a rezzed unprofiled card in `corpCardWorth` as `countersWorth(state, card, 'credit')` (`src/ai/evaluate.ts:265`).
- **Copies:** with no state, `hosted * P(K.hostedCreditCounter)` (`src/ai/evaluate.ts:265`) 0.6 a … [names `payoutWorth`]

### V15. A Runner rig card's worth installed (not an icebreaker)
- **Owner:** `runnerCardValue` (`src/ai/cardValues.ts:75`): a profiled card's payouts (L-02 item 35) … [names `drawBonus`]
- **Copies:** the flat (`runnerCardValue flat`, the no-formula and loop path). [names `payoutWorth`, `payoutSlide`]
- **Readers:** `runnerCardValue` (`src/ai/evaluate.ts:206`) (the rig), `runnerCardValue` (`src/ai/handValues.ts:107`) (in the grip).
- **Copies of the loss of a rig card (R-C2 Part 1 review R1, named in Part 2a; doc only):** two sites … [at `addRigCard` (`src/ai/evaluate.ts:202`), `lostCards` (`src/ai/runner/walkWorth.ts:411`), `rigHostsOf` (`src/ai/walk/hosts.ts:11`); names `runnerCardValue`]
- **The walk's take at a coarser grain (F199 option 3c, a declared approximation, always on since its …**) [at `corpTakes` (`src/ai/walk/traversal.ts:1772`), `grainKeep` (`src/ai/walk/traversal.ts:1798`); names `playedWorth`]
- **The rig card's term (ai-tag-loss-bp):** `addRigCard` (`src/ai/evaluate.ts`) is `runnerRigValue`'s … [names `tagLoss`]

### V16 to V20 (rows a red-team ruling split off: a different quantity, each single today)
- **V16, a Corp click spent advancing:** the learnable entry `K.agendaClick` (`src/ai/params.ts` …) [names `agendaWorth`]
- **V17, digging for an answer:** `digValue` (`src/ai/evaluate.ts:64`), the chance the next card … [at `digValue` (`src/ai/rezTiming.ts:106`), `digValue` (`src/ai/runnerAI.ts:366`)]
- **V18, the Runner's standing flatline exposure:** the board's damage clock in `sideStrength` … [at `flatlineOdds` (`src/ai/effectValues.ts:926`), `lifeGrip` (`src/ai/effectValues.ts:643`), `board clock` (`src/ai/evaluate.ts:808`), `damageClock` (`src/ai/evaluate.ts:570`), `handThreatOdds` (`src/ai/effectValues.ts:856`), `handThreatCounts` (`src/ai/effectValues.ts:865`), `payOff` (`src/ai/effectValues.ts:954`), `ranSuccessfully` (`src/ai/effectValues.ts:898`), `openedStep` (`src/ai/runner/walkWorth.ts:172`), `damageAfterClock` (`src/ai/effectValues.ts:577`), `damageCardsAfterClock` (`src/ai/effectValues.ts:596`); names `lifeCards`, `centralShare`, `corpCardWorth`, `damageWorth`]
- **V19, a hand slot lost to core damage:** `coreSlotWorth` (`src/ai/effectValues.ts:1128`) … [at `coreStep` (`src/ai/effectValues.ts:1143`); names `handValue`, `flatlineOdds`]
- **V20, the Corp's damage threat:** `damageThreat` (`src/ai/effectValues.ts:707`): the biggest hit … [at `threatDamage` (`src/ai/effectValues.ts:732`), `cardDamage` (`src/ai/effectValues.ts:660`), `ownTurnDamage` (`src/ai/effectValues.ts:908`), `agendaScorable` (`src/ai/effectValues.ts:823`), `advanceReach` (`src/ai/runs.ts:1965`), `anyAgendaScorable` (`src/ai/effectValues.ts:806`)]

### V21 to V25 (rows the V-A recount found missing, added in V-B B1; ruling 12)
- **V21, a point on the clock:** `pointValue` (`src/ai/valueModel.ts:96`) (the sum of the point steps) [at `pointGain` (`src/ai/valueModel.ts:276`), `pointsTerm` (`src/ai/valueModel.ts:371`)]
- **V22, icebreaker coverage in the rig:** `breakerTypeWorth` (`src/ai/iceValues.ts:466`): 3 x the … [at `breakerTypeWorth` (`src/ai/evaluate.ts:154`); names `coverageWorth`]
- **V23, an agenda lost to Archives:** `archivedAgendaLoss` (`src/ai/evaluate.ts:402`): in the Corp's … [at `archivedAgendaLoss` (`src/ai/evaluate.ts:835`), `archivedAgendaLoss` (`src/ai/cards/systemGateway.ts:525`), `archivedAgendaLoss` (`src/ai/iceValues.ts:261`)]
- **V24, a memory unit:** `muWorth` (`src/ai/effectValues.ts:107`): `MU`, doubled while the programs …
- **V25, advancement counters on ice (K3, ai-corp-ice-counters; folded 2026-12-15):** owner … [names `placedIceWorth`, `advanceTempo`]
- **V27, an agenda lost to an HQ access (F262, brief netrunner-ai/hq-exposure/brief.md rev 1; folded …**) [at `hqAgendasExposure` (`src/ai/evaluate.ts:438`), `hqRunStake` (`src/ai/iceValues.ts:316`), `corpBoardValue` (`src/ai/evaluate.ts:523`), `stolenAgendaCost` (`src/ai/valueModel.ts:288`), `loss` (`src/ai/corp/pools.ts:236`); names `heldWorth`, `runSuccess`, `plannedStake`, `agendaWorth`]
- **V28, an agenda lost from a remote on the Runner's next turn (F265 2b, Corp frames only; the floor …**) [at `remoteAgendasExposure` (`src/ai/evaluate.ts:464`), `breachChance` (`src/ai/accessRisk.ts:107`); names `agendaWorth`]
- **V26, a card the Corp loses to sabotage (rules 10.12):** `sabotageWorth` … [at `sabotageWorth` (`src/ai/effectValues.ts:1156`)]
- **A side's progress to its win (F201, brief netrunner-ai/fixes/f201-f202 rev 1):** `progress` … [at `progress` (`src/ai/valueModel.ts:89`); names `pointsTerm`]
- **Points an agenda adds as it is scored now (Uprising):** `scoredPointsOf` (cards/index.ts, CardAI …)
- **Counters one use of a card places on this board (build 1 part 1b, 1b red team S1):** … [at `countersOneUsePlaces` (`src/ai/cards/index.ts:82`), `places` (`src/ai/winNow.ts:48`), `clicksGivenOf` (`src/ai/cards/index.ts:70`)]

### Concept rows: quantities no stage listed (F272; map: `/mnt/project-files/audits/2026-12-14-valuation-inventory/report.md`)
These questions have no single owner yet.
- **C1, is this facedown remote root card an agenda (Runner view):** one owner `rootAgendaChance` … [at `rootAgendaChance` (`src/ai/hiddenPool.ts:382`), `rootAgendaOdds` (`src/ai/hiddenPool.ts:400`), `rootAgendaBelief` (`src/ai/hiddenPool.ts:393`), `remoteAgendaOdds` (`src/ai/runs.ts:1893`), `bareLiveThreat` (`src/ai/runs.ts:1949`), `liveThreat` (`src/ai/runs.ts:1962`), `advancedShares` (`src/ai/runs.ts:1907`), `rootTrapShare` (`src/ai/runs.ts:1935`), `rootCardOdds` (`src/ai/hiddenPool.ts:421`), `hiddenCardOdds` (`src/ai/evaluate.ts:300`), `dealRunnerUnknowns` (`src/ai/runnerReply.ts:310`); names `stealOdds`]
- **C2, a central's agenda mix (the cards the Runner knows are there, the rest at the odds):** HQ … [at `hqAgendaWorth` (`src/ai/runs.ts:2423`), `serverWorth` (`src/ai/runs.ts:2683`), `rdWorth` (`src/ai/runs.ts:1985`), `rdWin` (`src/ai/runs.ts:2013`), `rdAgendaOddsKnown` (`src/ai/effectValues.ts:534`), `zoneAgendaOdds` (`src/ai/hiddenPool.ts:143`)]
- **C3, will the Runner run a server and get in:** `stealOdds` (`src/ai/effectValues.ts:385`) … [at `runSuccess` (`src/ai/effectValues.ts:163`), `passOdds` (`src/ai/effectValues.ts:211`), `centralSuccess` (`src/ai/effectValues.ts:403`), `anySuccess` (`src/ai/effectValues.ts:406`), `conduitCounterWorth` (`src/ai/effectValues.ts:90`), `badPublicityWorth` (`src/ai/prompts.ts:429`), `runShare` (`src/ai/effectValues.ts:1216`), `meliesSide` (`src/ai/prompts.ts:1191`)]
- **C4, how many turns until:** `turnsLeft` (`src/ai/cardProfiles.ts:86`) (V10); [at `agendaRunnerTurns` (`src/ai/evaluate.ts:375`), `runnerTurnsUntil` (`src/ai/evaluate.ts:385`), `advanceTempo` (`src/ai/evaluate.ts:366`), `iceStop` (`src/ai/iceValues.ts:34`); names `payoutWait`]
- **C5, a side's money next turn:** owner `runnerEarnings` (`src/ai/nextTurnMoney.ts:60`) … [at `knownIncome` (`src/ai/nextTurnMoney.ts:131`), `turnPay` (`src/ai/nextTurnMoney.ts:118`), `nextClicks` (`src/ai/nextTurnMoney.ts:138`)]
- **C6, a Runner rig card lost:** `trashedCardCost` is the loop-safe copy (V15 copy line, R-390). [at `runnerCardValue` (`src/ai/cardValues.ts:75`), `trashedCardCost` (`src/ai/runs.ts:788`), `rigCardLost` (`src/ai/evaluate.ts:183`); names `rigCardTrashCost`]
- **C7, what a steal or an access is worth:** Runner: `stealWorth` (`src/ai/runs.ts:1795`) (deny …) [at `accessWorth` (`src/ai/effectValues.ts:518`), `agendaWorth` (`src/ai/evaluate.ts:324`), `centralAccess` (`src/ai/accessRisk.ts:74`), `stake` (`src/ai/corp/pools.ts:106`), `stealPrice` (`src/ai/corp/pools.ts:160`)]

### Copy lines (one line per copy; `scripts/value-owners/counts.mjs` counts these lines)
V-B B1 re-baseline (recount VA-COPY-COUNT-BASELINE, ruling 13): the count is the number of lines …

<!-- copies:start -->
| row | copy | where | counted | label (ruling) | step |
|---|---|---|---|---|---|
| V2 | the flat `CLICK` in played worth | `playedWorth` (`src/ai/handValues.ts:53`) | live | loop guard: clickWorth > playedWorth > click (ruling 10) | B5, label only |
| V2 | the click a payout takes | `payoutClick` (`src/ai/valueModel.ts:57`) | live | loop guard: V10 > click > playedWorth > V10 (ruling 10) | B5, label only |
| V2 | the stateless click rate | `clickRate` (`src/ai/valueModel.ts:56`) | live | `runClick`'s no-state path is a loop guard as payoutClick (ruling 10); its three run-model readers … | Runner rework |
| V3 | HQ: the flat count | `handValue` (`src/ai/evaluate.ts:43`) | live | the other side's hidden HQ: not the same quantity (ruling 8); own HQ: the candidate owner of a hand (addendum to ruling 7) | B4 (after B6) |
| V3 | HQ: a card kept against a discard | `keepValue` (`src/ai/evaluate.ts:832`) | live | labels file | B4 (after B6) |
| V3 | HQ: cards a resource trash costs | `hqTrashCardsLoss` (`src/ai/evaluate.ts:776`) | live | labels file | B4 (after B6) |
| V3 | HQ: half the summed keep | `sumKeep` (`src/ai/prompts.ts:137`) | live | labels file | B4 (after B6) |
| V3 | grip: the flat count | `handValue` (`src/ai/evaluate.ts:43`) | live | as HQ's | B4 (after B6) |
| V3 | grip: a card kept against a discard | `keepValue` (`src/ai/evaluate.ts:832`) | live | labels file | B4 (after B6) |
| V3 | grip: half the summed keep | `sumKeep` (`src/ai/prompts.ts:137`) | live | labels file | B4 (after B6) |
| V3 | grip: the handCore extra taken back | `lifeCards` (`src/ai/evaluate.ts:784`) | live | exact cancel pair with the owner's first-three extra (VAL-CANCEL-TERMS; B6 ruling Q3, pinned by tests/valueB6CancelPair.test.ts) | B4 / V-C (deleted with the owner's extra) |
| V4 | the flat 1.6 beyond three cards | `K.drawnCard` (`src/ai/evaluate.ts:44`) | live | the other side's hidden hand: not the same quantity (ruling 8) | B5, labels file (its hand-price half: B4, after B6) |
| V4 | 0.5 a card a card draws | `drawBonus` (`src/ai/cardValues.ts:33`) | live | loop guard at all three sites (ruling 16) | none |
| V4 | Jailbreak's drawn card | `RATES.drawnCard` | gone | R-D 3b B2: a success rider at the owner `cardRate` (walkWorth.ts successRiders) | done (3b) |
| V5 | the ice loop fallback | `flatIceWorth` (`src/ai/iceValues.ts:413`) | live | loop guard (brief B6) | none |
| V5 | Ingatan's ice in Archives | `K.ice` (`src/ai/cards/elevation.ts:62`) | live | owner is right (recount 2026-11-17, VB-INGATAN-LABEL): the owner already prices an ice in no server … [names `protects`] | V-C or tuning (a Corp card formula; not redirected in V-B) |
| V7 | the flat 3 a tag inside the owner (tag clock and loop) | `tagsWorth flat` (`src/ai/evaluate.ts:561`) | live | loop guard (ruling 10) | B5, label only |
| V7 | Solidarity Badge's tag removed | `cardTag` (`src/ai/cards/liberation.ts:61`) | reader | was the flat 3 (x the card's 0.5); since B5 (arm F, `cardTag`: on the board) reads the owner's … | done (B5) |
| V7 | Eru Ayase-Pessoa's flat tag | `cardTag` (`src/ai/cards/liberation.ts:91`) | reader | was the flat 3; since B5 (arm F, `cardTag`: on the board) reads the owner's difference … | done (B5) |
| V7 | Hannah "Wheels" Pilintra's flat tag | `cardTag` (`src/ai/cards/liberation.ts:104`) | reader | was the flat 3; since B5 (arm F, `cardTag`: on the board) reads the owner's difference … | done (B5) |
| V7 | Arruaceiras Crew's flat tag | `cardTag` (`src/ai/cards/liberation.ts:563`) | reader | was the flat 3; since B5 (arm F, `cardTag`: on the board) reads the owner's difference … | done (B5) |
| V7 | Friend of a Friend's flat tag | `cardTag` (`src/ai/cards/liberation.ts:578`) | reader | was the flat 3; since B5 (arm F, `cardTag`: on the board) reads the owner's difference … | done (B5) |
| V7 | Borrowed Goods' flat tag | `cardTag` (`src/ai/cards/vantagePoint.ts:141`) | reader | was the flat 3; in the hand or deck the flat 3 through `cardTag`; on the board 0, its install tag already taken (B5 arm F, red team minor 4) | done (B5) |
| V9 | a counter on a card not on the board | `counterWorthOf` (`src/ai/effectValues.ts:1271`) | live | not the same quantity unless an honest instance is shown (ruling 17); one default for an unlisted counter (B6) | B6 |
| V9 | Cookbook's virus counters at the flat default | `K.virusCounter` (`src/ai/cards/systemGateway.ts:205`) | live | found by the recount of 2026-11-17 (VB-V9-COOKBOOK): every virus program in grip and stack at the … | Runner rework |
| V10 | x a turn at the 0.06 guess | `perTurn` (`src/ai/effectValues.ts:126`) | live | owner has a bug for Corp assets (ruled correction, ruling 5): done in B3, the 18 asset formulas … [names `assetRisk`] | B3 (assets, done); V-C (the rest) |
| V10 | hosted credits paid out (Nico Campaign, Otto Campaign, Anthill Excavation Contract) | `paidOut` (`src/ai/counterValues.ts:37`) | reader | was `1 - 2 * corpBare` (red team 5 and 12); since B3 reads `assetRisk` where the card sits, floored at 0 (a domain bound) | B3, done |
| V11 | the stateless board-card fallback | `corpCardValue flat (loop)` (`src/ai/evaluate.ts:227`) | live | loop guard | none |
| V12 | the econ install score | `isEconAsset` (`src/ai/cardValues.ts:57`) | gone | deleted in B2: the price was never read, only whether it existed; | B2 (done) |
| V12 | an upgrade by kind of server | `upgradeValue` (`src/ai/cardValues.ts:62`) | live | not the same quantity (ruling 15) | none |
| V12 | the worth once rezzed less the cost | `rezzedWorth` (`src/ai/effectValues.ts:1289`) | live | generic branch: owner is right already; the two instance rules: not the same quantity (ruling 4) | none |
| V12 | the stateless CARD_VALUES keep | `corpKeepValue(card.cardCode))` (`src/ai/iceValues.ts:271`) | live | loop guard; its two no-state readers: `serverStake` (cuts the stake > keep > stake loop, on …) | B2 (list), done |
| V14 | hosted credits with no state | `K.hostedCreditCounter` (`src/ai/evaluate.ts:265`) | dead | unreachable (recount 2026-11-17, VB-V14-NOSTATE-DEAD): every caller of `corpCardValue` passes a … | next valuation commit |
| V15 | the flat rig worth | `runnerCardValue flat` (`src/ai/cardValues.ts:82`) | live | loop guard and no-formula path (B6 labels file) | none |
| V15 | a profiled rig card by its payouts | `payoutWorth` (in the owner since L-02 item 35) | gone | dropped from B6 (ruling 22:32Z): Runner-side ground (Jeff 19:51Z); routed through the owner it … | done (L-02 item 35) |
| V15 | a Runner card lost to a Corp trash (subroutine rows, the tag clock's punisher, Chain Reaction's own card, the walk's breaker) | `trashedCardCost` (`src/ai/runs.ts:788`), per card the more of `rigCardTrashCost` … | live | loop guard (R-D ruling 2026-12-19 on the R-390 count …) [names `tagLoss`] | Runner rework (S7(b)) |
| V22 | an icebreaker's rule-based worth in the hand | `playedWorth`'s guard path (`src/ai/handValues.ts:77`) | live | found by the recount of 2026-11-17 (VB-V22-BREAKER-FLATS): an AI breaker at `RATES.anyBreaker + 4` … | Runner rework |
| V1 | the flat credit | `creditValue` | gone | deleted in V-B B6 (Jeff's yes, dead list) | done (B6) |
| V1 | run credits at face value | `payoff` (`src/ai/runner/walkWorth.ts:439`; runScore's copy deleted by untangle U1c) | closed (R-D Part 5, 2026-12-03: one owner, creditCost at the success end's pool; runCreditsSlide deleted) | recorded for the Runner cleanup; not ruled a copy (ruling 12) | Runner cleanup |
| V3 | grip: digging for an answer | `digValue` (`src/ai/evaluate.ts:64`) | not comparable | V17's owner (a draw's extra); the Runner's read an L-48 debt since R-C2 Part 3 F6 | none |
| V4 | a deck card from the top | `topDownWorth` | gone | deleted in V-B B6 (Jeff's yes, dead list) | done (B6) |
| V4 | Vic's clear inside the tag owner | `tagClear` (`src/ai/cards/vantagePoint.ts:107`) | inside owner | part of V7's owner (ruling 12: B5) | B5 |
| V7 | the Runner's move score | REMOVE_TAG's flat | debt | kept in R-C2 Part 3 F5 as the L-48 debt `plan.runnerDebts.tag` (its deletion lost people's clears) | the tag clock's clear price (F134, F166) |
| V8 | the empty grip in a run's score | `flatlineOdds(state, 0)` (runScore's, deleted by untangle U1c commit 2) | not comparable | Runner row "Damage taken" (ruling 4e) | Runner cleanup |
| V10 | the owner's own bare/iced split | `unrezzedWorth` (`src/ai/cardProfiles.ts:116`) | inside owner | closed by support build 2 A (`rootPlace`, the Corp's view) and R-316 (the Runner's view and `left`) | R-316 |
| V11 | the Runner's 1.5 for an unrezzed card | `chainReactionBonus`'s unrezzed 1.5 | gone | deleted with `chainReactionBonus` in R-D 3b B3 (tracker R-203, 0 fires) | done (3b) |
| V13 | a certain end on a line | `evaluate` (`src/ai/evaluate.ts:819`) | not comparable | a sort sentinel (ruling 11) | none |
| V13 | the flat flatline | `FLATLINE` | gone | deleted in V-B B6 (Jeff's yes, dead list) | done (B6) |
| V21 | evaluate's points term restated | `pointsTerm` (`src/ai/valueModel.ts:371`) | reader | reads V21's owner | none |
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
| V22 `breakerTypeWorth` | V5's facts on the same breaker: the ice `iceCost` prices against the rig (found row 86; counted twice, DEBT on V5 and V22) | none | no (both read the rig; neither calls the other) |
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
| hand-set literals in the valuation layer (val-lits.mjs: table + scattered) | 1647 (1540 + 107) |
| quantities with one named owner (V1 to V26) | 26 |
| live copies, all quantities (the live lines of "Copy lines") | 26 |
| other copy lines, by kind (not counted) | gone 7, reader 8, dead 1, closed (R-D Part 5, 2026-12-03: one owner, creditCost at the success end's pool; runCreditsSlide deleted) 1, not comparable 3, inside owner 2, debt 1 |
| valuation exports with no reader (allow-list) | 5 |
| lines of src/ai | 29686 |

Live copies per quantity: V1 0, V2 3, V3 8, V4 2, V5 2, V6 0, V7 1, V8 0, V9 2, V10 1, V11 1, V12 3, V13 0, V14 0, V15 2, V16 0, V17 0, V18 0, V19 0, V20 0, V21 0, V22 1, V23 0, V24 0, V25 0, V26 0.
<!-- valuation:end -->

## Hidden information (rule 10.2.2a)
- The deciding Corp's whole decision reads its own view (ai-honest-corp-decision) …
- The Corp's memory of R&D (ai-corp-rd-memory): the engine keeps the R&D cards the Corp knows the …
- Known debt: the Runner's stack tops the Corp sets (Working Prototype, Bring Them Home) are public …

## How to use
- Writing a spec: list the rows the new code reads. If it needs a quantity that is not here, add the row and the owner in the same branch.
- Reviewing: grep the diff for a new computation of any row (new helper that sums rez costs, counts ice against a rig, or derives agenda odds). One found is "Changes needed".
- Fixing a row: lower the count and name the commit in "Fixed in". At 1, write "single".
