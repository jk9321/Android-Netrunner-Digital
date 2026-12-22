# Netrunner Digital // Project Status

> **For AI agents and developers (Antigravity, Claude, etc.):** read the section you need, not the whole file. Sections 1-2 hold the architecture and its invariants; section 4 the roadmap state. **When you finish notable work, add one row at the END of the changelog table** (section 7): one line, under about 300 characters (what, branch, review file); small fixes need no row (CLAUDE.md, `RULE-PROJECT-STATUS`). Older rows, the old directory layout and the phase checklists are in `docs/archive/` (moved, not deleted).

> **AI state (Corp AI rework, valuation cleanup, Stage D, tuning):** the one status source is the plan page [Corp AI rework: current plan](https://claude.ai/artifact/DXPYCFJKJaPSvep8zfmoRk), kept by the AI Coordinator at every AI merge. This file keeps one dated line per AI merge and does not restate the state; if they differ, the plan page wins (Jeff 2026-11-16).

---

## 1. Project Overview & Rules Reference
This project is an open-source digital implementation of **Android: Netrunner**, adhering strictly to the **Null Signal Games (NSG)** rules and card formats.
* **Rules Reference:** [Null Signal Games Comprehensive Rules](https://rules.nullsignal.games/) (v26.03 or later; consult it for official timing structures, trigger rules, and definitions)
* **Card Database:** Null Signal Games releases via [NetrunnerDB API v2.0](https://netrunnerdb.com/api/2.0/public/cards)
* **Active Card Pools:**
  * ✅ **System Gateway** (`sg`) — Primary foundation (77 cards)
  * ✅ **Borealis Cycle** (`msbp`, `ms`, `ph`)
  * ✅ **Liberation Cycle** (`tai`, `rwr`)
  * ✅ **Current NSG Sets** (`elev`, `vp`)
  * ❌ **Rotated / Excluded Sets:** System Update 2021 (`su21`), Magnum Opus (`mo`), and older Fantasy Flight Games (FFG) sets are strictly excluded.

---

## 2. Tech Stack & Architecture

### Stack Components
* **Language:** TypeScript 5.7+ (strict mode enabled).
* **Game Core Engine (`src/core/`):** Pure TypeScript, completely decoupled from React and DOM.
  * Deterministic and headless.
  * Can run on the browser client (for zero-latency solo play vs AI) and on Node.js/Bun servers (for authoritative multiplayer).
* **Frontend UI (`src/ui/`, `src/App.tsx`):**
  * **React 19** + **Vite 8**
  * **Tailwind CSS** with custom cyberpunk palette (`cyber-dark`, `cyber-neonCyan`, `cyber-neonPink`, etc.)
  * **Framer Motion** for card transitions (FLIP animations)
  * **Lucide React** for icons
* **Testing:** **Vitest** (fast headless unit testing for game rules and timing interactions), a **Playwright** browser smoke test (`e2e/`, `npm run test:e2e`), **ESLint** (`npm run lint`) and `npm run typecheck`. GitHub Actions (`.github/workflows/ci.yml`) runs all four on pushes to main and on PRs.
* **Desktop Executable Target:** Architecture is prepared for **Tauri** packaging to output lightweight Windows `.exe` binaries without modifying web code.

### Architectural Invariants
1. **Never leak hidden information to the client:** In multiplayer, unrezzed cards in Corp servers and cards in R&D/HQ must be stripped before sending state to the Runner.
2. **Headless engine purity:** `src/core/` must never import React, DOM, or browser-specific globals. All state transitions must be pure functions or easily cloneable state operations.
3. **Automated test coverage for rules:** Whenever a new rule or complex card ability is written, add a corresponding test in `tests/`.
4. **Determinism:** All randomness goes through the seeded RNG stored in `GameState.rng` (`src/core/rng.ts`); card instance ids come from `GameState.nextInstanceId`. `src/core/` must never call `Math.random`, `Date.now` or `new Date()`. Same seed + same action list = identical state. `tests/enginePurity.test.ts` enforces this and invariant 2.
5. **Plain-data state:** `GameState` is plain JSON. Card instances store only `cardCode`; look up definitions with `cardDef(card)` / `getCardDefinition(code)` from `src/core/cards.ts`.
6. **One way in:** Every state change goes through `executeAction(state, action)`, which never mutates its input and throws `IllegalActionError` for illegal moves. Use `getLegalActions(state, side)` to drive UI buttons and AI rather than re-implementing rules checks. Import engine APIs from `src/core` (the `index.ts` barrel).
7. **Player decisions are prompts:** When the rules need a player to choose (mulligan, discard to hand size, trash on access, and future "you may" effects), the engine pushes a `Prompt` onto `GameState.pendingPrompts` (`src/core/types/prompts.ts`, `engine/prompts.ts`). While any prompt is pending, the only legal action is `RESOLVE_PROMPT` for the first one, from its side. Multi-step flows (e.g. breach via `activeRun.accessQueue`, end of turn via `finishEndTurn`) must be resumable after the answer. Add new decision types as a new `Prompt` kind + `PromptChoice` + a case in `engine/actions/prompt.ts` + answers in `legalActions.ts`. Card effects use the generic `effect_choice` / `effect_cards` prompts via `askChoice` / `askCards` in `src/core/scripts/effects.ts`.
8. **Card scripts:** Card abilities live in `src/core/scripts/` as a `CardScript` per card code (`canPlay`, `onPlay`, `onPromptAnswer`), registered in `scripts/index.ts`. A card with no script is treated as not implemented (`NotImplementedError`), so it is never offered as a legal play. Each scripted card gets a test in `tests/`.
9. **Ice encounters:** An encounter is `activeRun.encounter` (`iceId`, `broken[]`, per-breaker `boosts`, `resolvingIndex`). While `resolvingIndex` is null the Runner may `BREAK_SUBROUTINE` / `BOOST_BREAKER` / `BIOROID_BREAK`; `CONTINUE_RUN` starts resolving unbroken subroutines in order. A subroutine may queue a prompt; `resolvePrompt` then calls `resumeEncounter` to carry on. Ice and breaker behaviour is data on the card script (`ice: IceScript`, `breaker: BreakerScript` in `scripts/types.ts`); generic logic lives in `engine/ice.ts` and `engine/actions/breaking.ts`. Damage and tags go through `engine/damage.ts`; every way a run ends goes through `endRun` in `engine/runEnd.ts`.
10. **Card abilities (`engine/triggers.ts`, `engine/cardEffects.ts`):** A `CardScript` reacts to game events through `triggers` (`turn_begins`, `installed`, `rezzed`, `advanced`, `agenda_scored`, `agenda_stolen`, `successful_run`, `approach_server`, `run_ends`, `tags_taken`, `trashed_on_access`, `discard_phase_ends`), fired by the engine with `fireTrigger` to every active card (identities, rezzed Corp cards, Corp score area, installed Runner cards). Click and paid abilities are `abilities` used with `USE_ABILITY`; costs (clicks, credits, hosted counters, trash or remove self) are declared and paid by the engine. Constant effects are `modifiers` (memory, hand size, install cost, extra breach accesses, first basic draw); hand size and MU are derived from them, never stored by scripts. Per-turn counters and "once per turn" flags live in `state.turnFlags` (keys in `TurnFlag`), cleared when the turn passes. Hosted credits and virus counters are `card.tokens`. Run-scoped effects (Red Team, Jailbreak, Conduit, Tread Lightly, Overclock) are options on `startRun`. Pay Runner costs with `spendCredits`/`availableCredits` so run-only credits (Overclock) are used.

---

## 3. Directory Layout

Moved to `docs/archive/project-status-sections-2026-12-03.md` (it had gone stale). Look at the tree itself; `src/core/` is the engine, `src/ai/` the computer player, `src/ui/` the React app, `worker/` and `server/` the hosting and multiplayer Workers.

---

## 4. Implementation Roadmap & Status

Phases 1-4 (engine and System Gateway pool, card abilities and timing, solo AI opponent, UI polish) are done; the full checklists are in `docs/archive/project-status-sections-2026-12-03.md`. Phase 5, multiplayer with a friend: room server live (`docs/multiplayer-server.md`), phase 3 waits for Jeff. Phase 6, desktop `.exe` (Tauri): not started. The current roadmap and the AI state live on claude.ai pages kept by the coordinators (see the note at the top).


---

## 5. Branches

* **`main`** is the live site (GitHub Actions deploys it after CI passes; see CLAUDE.md, Hosting). Only bugfixes for what is already on main go straight to main. After each one, merge main into `beta` so beta does not drift.
* **`beta`** is for new cards (Vantage Point onwards) and ALL AI work, including tuning and balance. Branch work from beta and merge back into beta. Actions deploys beta as a preview Worker version after CI (Cloudflare's own builds are off); its preview URL is https://beta-android-netrunner-digital.jk9321.workers.dev, so test there.
* **beta merges into main only when Jeff says it is ready.**
* Feature-branch previews, nightly branch cleanup and the rest of the branch rules: CLAUDE.md, Branches.
* AI batches: run the "AI batch" workflow with `ref` set to `beta` (or a branch off beta). Compare batches only against batches from the same branch.

---

## 6. Development Commands

* **Start dev server:** `npm run dev` (Runs locally on `http://localhost:3000`)
* **Run unit tests:** `npm test`
* **Run tests in watch mode:** `npm run test:watch`
* **Build production bundle:** `npm run build`
* **Sync/update card data:** `npm run sync-cards`
* **Replay a specific deal:** open the app with `?seed=<number>` (the current seed is shown in the header).

---

## 7. Changelog & Agent Work Log

Newest rows at the end. Rows older than about two days move to `docs/archive/project-status-YYYY-MM.md` (`node scripts/archive-logs.mjs`, run when beta is pushed to main).

| Date | Agent / Dev | Changes Made |
| :--- | :--- | :--- |

| **2026-12-19** | Claude | R-389 merged beta (ai-rd-split-r389): "a tag unless the Runner pays 3/4" (Lamplighter, Funhouse) priced by the paysOr row through paysOrPrice (split-valuation S6; closes I71, R-131). g3 Corp +0.6 ± 0.6. Review r-d/r389/review-322badb.md. |
| **2026-12-19** | Claude | R-390 merged beta (ai-rd-split-r390): the Corp gain and draw subroutine rows read their owners (creditsLessCost, cardRate once per decision), trashType prices the card it can hit (trashHits). g3 Corp -0.6 ± 1.1, same-board time 1.02/1.02. Report r-d/r390/report.md. |
| **2026-12-19** | Claude | R-393 merged beta (ai-rd-split-r393): the run's way in is priced on money the Runner has (runs.ts creditsAhead pays the toll from runBudget; runRestWorth: no way in past the bank, an unaffordable break falls back to tanking; split-valuation). g3 3/663 games differ, 0 flips. Review r-d/r393/review-46e9645.md. |
| **2026-12-19** | Claude | R-388 (a) merged beta (ai-rd-split-r388a): a tag use whose whole effect is damage (Orbital Superiority, End of the Line, Hypoxia) is priced by the damage clock only, not also as a tag punisher (evaluate.ts tagPunisher, damageClockUse; split-valuation S4). g3 Corp -0.8 ± 0.9, same-board time 1.00. Review r-d/r388/review-5a0f8a3.md. |
| **2026-12-19** | Claude | R-396 merged beta (ai-rd-split-r396): an agenda's damage as it is scored (Orbital Superiority, Sting!, Fujii, Salvo Testing) is a damage-clock threat only when the Corp can score it (effectValues agendaScorable on corpNextTurn/advancesFrom; runs.ts advanceReach). g3 Corp +1.7 ± 0.9. Review r-d/r396/review-1bd0e5a.md. |
| **2026-12-19** | Claude | R-395 merged beta (ai-rd-r395): the memory a Runner card gives is read once, by effectValues runnerEffect (modifiers.memory × muWorth); 17 entries drop their own, Marrow/Virtuoso/Endurance/Swift/Aniccam gain theirs, LilyPAD reads 2 MU in full. g3 663/663 identical. Review r-d/r395/report.md. |
| **2026-12-19** | Claude | R-396b merged beta (ai-rd-split-r396b): Djupstad Grid / Phật Gioan (CardAI onScore) count on the damage clock only when some live agenda is scorable (effectValues anyAgendaScorable). Pair Corp -0.8 ± 0.5; review r-d/r396/review-r396b-f997db1.md. |
| **2026-12-19** | Claude | R-397 merged beta (ai-rd-r397): the damage clock (effectValues flatlineOdds, Corp's-turn frame) adds a second drawn threat's hit (handThreatCounts, hiddenPool foundAtMost); drawn hits are paid off through one helper, payOff (certainHit reads it). g3 Runner +1.2 ± 1.0, flatlines 7.8% -> 6.8%. Hand-off handoffs/ai-rd-r397-beb3ef0.md. |
| **2026-12-19** | Claude | Rez payments helper merged beta (ai-corp-rez-pay): src/ai/rezPayment.ts owns every way to pay a rez (Biawak forfeit, Greenmail payback, Mahkota credits); hold counts and Biawak's prompt share one forfeit price (Jeff: forfeit Greenmail unless its point wins soon). g3 -0.3 ± 0.4. Review handoffs/ai-corp-rez-pay-980982df-review.md. |
| **2026-12-19** | Claude | Corp step A merged beta (ai-corp-gate-owner-3): stealOdds' run gate reads the Runner's own breach worth (effectValues runnerBreachWorth); runnerSeenSteal deleted (one owner). Same-board time Corp geo 1.061 / total 1.092; Runner geo 1.054 (the Corp reply in the Runner's look-ahead calls the dearer gate; within the 1.25x flag). Review handoffs/ai-corp-gate-owner-3-cde153b5-review.md. |
| **2026-12-19** | Claude | R-388 (b) merged beta (ai-rd-split-r388b): a tag priced as if given carries the damage clock's step (evaluate tagDamage; effectValues ClockAt.tags on R-397's two-hit clock). Pair Runner +1.1 ± 0.7; review r-d/r388/review-b-cabb134.md. |
| **2026-12-19** | Claude | agendaWorth floor merged beta (ai-corp-agenda-floor-2, 1d2cd902): an unfinished agenda never reads below 0 to its owner (R-391: a steal read as a gain to the Corp). g3 Corp -0.5 ± 1.7 (no loss); agenda stuck in HQ 26.5 -> 22/100 (-2.4 SE). Uncovered: no remote steal penalty in the Corp leaf; 7 pins it.fails for F265 2b. |
| **2026-12-19** | Claude | R-400 merged beta (ai-rd-split-r400): a facedown root card's trap share counts only traps that spring on access (runs.ts accessTrap in trapSplit and unseenTraps; Clearinghouse reads as an asset to trash). Pair Corp +0.2 ± 0.3 (flat); R-D approved b26e733. |
| **2026-12-19** | Claude | R-388 (b) speed merged beta (ai-rd-split-r388b-time): the tagged clock read re-reads only tag-use cards and is skipped when tags move nothing (effectValues taggedThreat, tagsMoveClock); price grid 16.9 -> 13.6 s; lockstep 13/13 play-identical; R-D approved. |
| **2026-12-20** | Claude | R-355 merged beta (ai-rd-r355): runnerAI.ts names no card codes; Window of Opportunity (CardAI runAfterOwnPrompts) and Read-Write Share (shuffleWhenFull) read card-entry facts. Lockstep 168/168 play-identical; R-D review r-d/r355/review-2718b603.md. |
| **2026-12-20** | Claude | F302 merged beta (ai-corp-f302): a live purge is always in the Corp look-ahead's intake (candidates.ts plannerIntake slot 'purge', pinned into the reply budget like the support slot); its worth stays the look-ahead's. Pin purgeLine.test.ts deal 1041 T21. Hand-off handoffs/ai-corp-f302-239ea6d-handoff.md. |
| **2026-12-20** | Claude | F265 1+2a merged beta (ai-risk-by-server): one owner for the Corp's steal and access risk by server, src/ai/accessRisk.ts (runRate, breachChance, breachPool/fixedAgendas, centralAccess from threatModel); evaluate, iceValues, effectValues and corp/pools read it. g1 221/221 identical. Review handoffs/ai-risk-by-server-b7176ea4-review.md. |
| **2026-12-20** | Claude | F261 a+b merged beta (ai-access-hit-facts): card-text matches in shared AI files became CardAI facts (accessHit on 8 cards, stealDamage for Sting!), printed gains in src/ai/printedGains.ts, inferSynergy deleted; pinned by tests/cardTextFacts.test.ts. g1 221/221 identical. Review handoffs/ai-access-hit-facts-f8f1e00b-review.md. |
| **2026-12-20** | Claude | F297 merged beta (ai-need-viewer): boardNeed and creditNeed take the viewer, so the Corp prices its own rez money from its own view and the Runner from its honest view in every frame. g3 pair -0.3 ± 0.2 (7 of 663 games differ). Approved by the Corp coordinator; hand-off handoffs/ai-need-viewer-c02cb6cd-handoff.md. |
| **2026-12-20** | Claude | F300 merged beta (ai-rez-budget-pay): the ice rez budget (iceValues countRezBudget) reads the rez payments owner through corpPorts.rezPaid (Biawak forfeit, Greenmail payback, Mahkota credits). g3 pair +0.3 ± 0.7 (74 of 663 games differ, all Biawak or Mahkota decks); X-05 seed re-picked. Approved by the Corp coordinator; hand-off handoffs/ai-rez-budget-pay-a27f307d-handoff.md. |
| **2026-12-20** | Claude | R-357 commit 1 merged beta (ai-rd-r357): agent import cycle broken (tracker R-28): runnerReply.ts builds no agent (corpAI.ts REPLY_AGENTS), oracle play-out registered from index.ts. Lockstep 446/446 identical (batch+std). Review r-d/r357/review-69c7ffa8.md; Corp co-read. |
| **2026-12-20** | Claude | F265 2b merged beta (ai-remote-exposure): the Corp board prices an agenda in a remote at its next-turn steal (evaluate.ts remoteAgendasExposure: breachChance x the Runner points; none on a turn-start board), replacing the negative worth the agendaWorth floor dropped. g3 pair -1.2 ± 1.4 (663); remote steals -10%. Review handoffs/ai-remote-exposure-55a3546b-review.md. |
| **2026-12-20** | Claude | SimpleCorpAI becomes beta's Corp (ai-corp-simple-beta, plan.simpleCorp; PLAN_OFF=simpleCorp = old Corp): clean-sheet rules propose 3, look-ahead picks. Standard pair (2,700) 44.1% v old 41.9% (+2.2 ± 1.2), Corp time 53 v 86 s. Review handoffs/ai-corp-simple-beta-ddd5cb52-review.md. |
| **2026-12-20** | Claude | F305 merged beta (ai-hq-exposure-price): the HQ exposure prices each stolen agenda at the Runner points plus its worth in hand (accessRisk.ts centralAccess price held; heldWorth has no HQ-steal discount), replacing swing. g3 pair +1.7 ± 1.5 (663). Review: Corp coordinator, in thread; hand-off handoffs/ai-hq-exposure-price-ab5ac1e5-handoff.md. |
| **2026-12-20** | Claude | R-402 commit A merged beta (ai-rd-r402): turn click order (bestClick.ts clickOrder, Runner rankMainActions): a play worth more on a later click steps back. Planner-off Creative Commission lost-click 0.145 -> 0.036 (nsg); Standard pair (2,700) Runner -0.7 ± 0.8. Review r-d/r402/review-4df699ae.md; Corp co-read. |
| **2026-12-20** | Claude | Mercia loop cut merged beta (ai-rd-loop-cut): inside a draw's average a root card reads its listed keep (evaluate.ts averagedCardValue, read by rootAssetKeep and trashNetNoPurse); ends beta value loops in 234/2,700 Standard games. g3 pair +0.2 ± 0.2 (no loss). Corp review. |
| **2026-12-20** | Claude | R-399 merged beta (ai-rd-r399): a facedown unadvanced card behind 2+ ice reads the measured iced-remote factor 1.6 (hiddenPool.ts rootAgendaChance); 1 ice keeps the pool share. Standard pair Runner +0.4 ± 0.7, g3 +3.2 ± 1.6. Review r-d/r399/review-51e2339d.md; Corp sign-off. |
| **2026-12-20** | Claude | Old-Corp removal step 3 merged beta (ai-corp-ports-shared, play-identical): corpPorts registration moves to corpPortOwners.ts, countHonest to turnPlanner.ts, HeuristicOptions to agent.ts; only index.ts and REPLY_AGENTS import corpAI.ts. g1 221/221 identical. Review handoffs/ai-corp-ports-shared-085d7007-review.md |
| **2026-12-20** | Claude | R-404 merged beta (ai-rd-r404): the walk translator keys a subroutine one ice resolves on another (Mycoweb borrowing) by the lender, as the walk does (walkTranslate.ts resolvingSub); FACT_GAPS borrowed subroutine gone, judge board 199 pinned. Lockstep 446 deals, 0 moved. Review r-d/r404/review-866d4ab.md |
| **2026-12-20** | Claude | Rules fix on beta (Jeff report): a discard to hand size is not a trash (CR 1.19.3, NSG rulings): Strike Fund, Steelskin Scarring, Aniccam, Buffer Drive and Hiram no longer trigger on the discard step. Recorded games #92/#118 cut at the old draw; AI pins re-based. |
| **2026-12-20** | Claude | Old-Corp removal step 2 merged beta (ai-deck-ice-owner): the price of an ice still in R&D (corpPorts.iceServers) reads the clean-sheet ice rules (simpleCorp.ts rulesIceServers), not the old order. Pairs: shipped -0.8 ± 0.7, Standard +0.0 ± 0.8; Corp time 0.875x. Review handoffs/ai-deck-ice-owner-a8662d53-review.md |
| **2026-12-20** | Claude | R-403/F306 merged beta (ai-rd-r403): a Corp look-ahead's reply samples (and the oracle play-out) play the Corp createAgent gives, in its rules mode (index.ts registers them; corpAI REPLY_AGENTS gone). Standard pair (2,700) Corp +0.6 ± 0.9, g3 +2.4 ± 1.9; Corp time 1.01x. Review handoffs/ai-rd-r403-b526351e-review.md. |
| **2026-12-20** | Claude | R-410 merged beta (ai-rd-r410, playtest #120): evaluate reads Runner max hand size < 0 as the Corp's win, both views (valueModel.ts runnerFlatlinesAtDiscard, CR 1.7.2b). Lockstep 446 deals, 0 moved. Co-read handoffs/ai-rd-r410-00356e11-corp-coread.md |
| **2026-12-20** | Claude | F310 merged beta (ai-walk-break-sets): the run walk tries only the break sets its cut keeps (walk/traversal.ts breakSets), play-identical; Starlit Knight at 23 tags 272 s -> 1 s, ends Standard TMWSP stalls. Review handoffs/ai-walk-break-sets-3dee805a-review.md |
| **2026-12-20** | Claude | Old-Corp untangle step 4 merged beta (ai-corp-simple-cards): SimpleCorp root rezzes by the card's window (rezTiming.ts rezAllowed, moved from corp/rez.ts), match point at runs, no rez of ice the run bypasses, upgrades wait for a run unless they place at turn start. Std pairs +0.6, 0.0, +1.0 ± 0.7. Review: Corp coordinator. |
| **2026-12-20** | Claude | F303 step 1 merged beta (ai-corp-simple-f303): SimpleCorp's lock and rig-fit reads are the hold walk's (iceFit.ts remoteLocked/iceFitsRig); lockWalk, fitWalk, fitClicks switches deleted. Standard arm +0.6 ± 0.4 v step 4. Review: Corp coordinator. |
| **2026-12-20** | Claude | F304 merged beta (ai-corp-simple-f304): SimpleCorp cleanup, play-identical: 16 switch arms that were off and in no planned measurement deleted, 4 shipped ones (rootRez, bypassRez, reactAfterRemote, advancePays) folded; its caught errors counted (swallowed) and thrown under vitest. Review: Corp coordinator. |
| **2026-12-20** | Claude | R-411 merged beta (ai-rd-r411, playtest #120): a run leaf carries its core damage on the board (runner/read.ts runOutcome raises coreDamage; hand size follows), so the planner sees it. Standard pair +0.1 ± 0.2, Runner time 0.94x. Note r-d/r411/pair-289f0985.md |
| **2026-12-20** | Claude | F303 step 2 merged beta (ai-corp-simple-f303b): SimpleCorp's remote money reads the hold walk's rez cost (iceFit.ts lockRezCost); breakIn, lockCost, safeRunnerMoney, lockMargin, projectedHold deleted. Standard arm -0.6 ± 0.6 v step 1, Corp time -9%. Review: Corp coordinator. |
| **2026-12-20** | Claude | R-408 merged beta (ai-rd-r408, 7be7d5cd): a card's damage each turn ends the game once (effectValues.ts damageEachTurn beside damageWorth). Review r-d/r408/; Corp co-read signed.
| **2026-12-21** | Claude | R-409 merged beta (ai-rd-r409, a1b1e087): an open board-damage card's damage priced once, keep beside the damage clock (damageAfterClock; counters follow clockReads, so the trash price keeps the whole). Standard pair -0.19 ± 0.21. Review r-d/r409/.
| **2026-12-21** | Claude | R-412 merged beta (ai-rd-r412, 29142ca9): core damage has one price, coreStep (slots, grip and clock at the lower hand size), read by the walk, the core sub price, hurtPrice and card core hits; the field is the one hand-size read. Standard pair +0.07 ± 0.32. Review r-d/r412/. |
| **2026-12-21** | Claude | R-406 merged beta (ai-rd-r406): Moon Pool, Vladisibirsk, Hype Machine and The Holo Man keep the counters they place at their best place (placedCounters.ts, PF2 owner). Standard pair Runner +0.1 ± 0.6; lockstep Runner 0.99x. Review r-d/r406/review-8e180eeb.md |
| **2026-12-21** | Claude | Old-Corp deletion merged beta (ai-corp-delete-old, Jeff: "Delete as listed"): HeuristicCorpAI and its decision code deleted, tests and scripts ported or deleted test by test, turnPlanner Corp hooks gone. Play-identical. Review: Corp coordinator. |
| **2026-12-21** | Claude | R-414 merged beta (ai-rd-r414, 2f7e7c24): the tag clock prices tags past the first against punishers whose use GROWS with them (IP Enforcement X, Vicsek X; Unleash on the damage clock), in tagUse.ts, read on the root board. Standard identity (lockstep 0 differ). Handoff ai-rd-r414-09a16e8e.md |
| **2026-12-21** | Claude | Tag fixes merged beta (ai-corp-simple-tags): SimpleCorp plays a terminal op (Oppo Research) on its last click (Std +0.5 ± 0.3); Moon Pool line by card fact, used in 29% of its games (Std +0.6 ± 0.3, F309); Behold! priced tag clock behind plan.tagUseWorth, off (lost -0.5). Review: Corp coordinator. |
| **2026-12-21** | Claude | R-380 merged beta (ai-rd-r380, 9e9a26f8): Finality's and Light the Fire!'s up-front core damage is charged once, on the paid board, not again on success (no mid-run jack-out over the sunk cost). Standard pair -0.1 ± 0.6 (Finality decks -0.3 ± 2.4); lockstep Runner 0.95x. Review r-d/r380/review-9e9a26f8.md |
| **2026-12-21** | Claude | Corp speed fix merged beta (ai-corp-simple-speed): SimpleCorp test-plays each money play once per board and prices a deck card once per identical copy (work meter still charged); play-identical on Standard (2,698/2,698 games), Corp time -20%, game time -18%. Review: Corp coordinator. |
| **2026-12-21** | Claude | R-413 merged beta (ai-rd-r413, d6ec2049): an installed on-score core hit (Djupstad Grid) that takes the hand size below 0 is a certain flatline when its own server can score (coreLosesGame, shared with coreStep); other on-score hits stay on the hand odds. Standard identity. Handoff ai-rd-r413-04445db9.md |
| **2026-12-21** | Claude | Upgrade timing merged beta (ai-corp-simple-upgrades): SimpleCorp rezzes an off-run upgrade just before it pays, by its script trigger (score, install, end of action phase; Holo Man on the scoring line), run-time ones wait for the run (Jeff 12-20); a rez keeps the agenda's ice money. Std +0.3 ± 0.4. Review: Corp coordinator. |
| **2026-12-21** | Claude | Main release 2026-12-21 (beta 1df39c60 fast-forwarded to main, CI green): What's new (rebuilt Corp AI, ~20% faster Corp turns, damage/tag/psi/trace/sabotage animations, Lockdown slot, hand-size discard fix), archive log rows. |
| **2026-12-21** | Claude | Code-health steps 0+5 merged beta (ai-card-attribution-audit): codeHealth's 24-file cycle cap became a shrink-only import-edge list (a file split inherits its parent's edges); scripts/card-attribution/audit.ts flags a card priced twice for one mechanic (caught R-409's pair; 0 today). Tests/scripts only. Review: Corp coordinator. |
| **2026-12-21** | Claude | R-381 merged beta (ai-rd-r381): tutors read shown cards (real-prompt arrivals seen; Blueberry/Class Act/Q-Loop cards kept in place; swap count), bottomed stack cards out of reach. Std Runner +0.0 ± 1.1, Corp +0.1 ± 0.7. r-d/r381/ |
| **2026-12-21** | Claude | Steal-stopping rezzes merged beta (ai-corp-simple-f311, F311): SimpleCorp's run rez reads a rez net of what it pays the Runner (Saci), passes a tax rez that starves a stop further in, counts a bioroid's click break as a toll, and rezzes Mitra Aman on its own turn. Std +1.7 ± 0.5. Review: Corp coordinator. |
| **2026-12-21** | Claude | Code-health steps 4, 7a, 5b merged beta: registry doc 276 to 73 KB; id/date comment trim in 36 src/ai files (comment-stripped build identical); tests/cardAttribution.test.ts prices every card entry against the generic owners (0 doubles over 6 mechanics). |
| **2026-12-21** | Claude | Behold! tag clock on by default (ai-corp-simple-tuwon, F314): plan.tagUseWorth prices a punisher by its tag use; the first pair's loss was the Runner's view dodging tags. a punisher is priced at its floor and the growth with tags is tagScaleWorth's (R-D co-read). Standard pair +0.6 ± 0.5 (A Kingly Gift +10, Reapality+ +6 of 180). Review: Corp coordinator, R-D. |
| **2026-12-21** | Claude | Code-health step 1 merged beta (ai-rd-f313-damageclock, F313): the damage clock (threats, certain hits, flatlineOdds, damageWorth, coreStep) moves from effectValues.ts to src/ai/damageClock.ts, code unchanged; g1 identical on shipped and Standard pools. Review: Corp coordinator, R-D. |
| **2026-12-21** | Claude | prompts.ts split (ai-code-health-prompts, F274, code-health step 3): src/ai/prompts.ts 1,831 to 709 lines; outcome scoring in promptOutcome.ts, chain search and run term in promptChain.ts, card answers in promptCards.ts. Play-identical (g1 both pools). Review: Corp coordinator. |
| **2026-12-21** | Claude | Behold! speed-up step 1 (ai-corp-simple-tuwmemo-s1, F314b): the tag clock reads the punishers' part only when it can change the answer. Play-identical (lockstep 446/446 same games); Runner time -3.5%. Step 2 (root read) dropped. Review: Corp coordinator, R-D. |
| **2026-12-22** | Claude | R-416 part 2 (ai-rd-r416): a Runner dead unique copy (same-name copy active, rule 10.1.1) is held and kept at 0, below the hand floor, so discards and The Class Act bottom it first; fixes the Methuselah misplay pin. Std pair Runner +0.2 ± 1.1; review r-d/r416/ruling.md. |
| **2026-12-22** | Claude | Code-health step 2: runs.ts split (ai-rd-r356, R-356): src/ai/runs.ts 3,288 to 157 lines; code moved unchanged into subroutineCosts, breakPlans, iceCosts, serverOdds, accessPrices and breachWorth (one-way chain). Play-identical (g1 both pools, move proof). Review: Corp coordinator, R-D. |
| **2026-12-22** | Claude | Corp speed (ai-lazy-ice-legality): the ice rules check legality only for the installs they look up (findLegalAction), not every Corp move. Play-identical (lockstep 446/446 same games); decision time -9.2% (Corp -12.4% a deal). Review: Corp coordinator. |
| **2026-12-22** | Claude | AU Co. look (ai-rd-auco-look, R-428 red team S1): AU Co.'s turn-start look at the top 3 of R&D is now in the Corp's R&D memory (corpSeesRd, rule 10.2.2b), as Poétrï, Nuvem SA, Cultivate and Méliès U. New test walks every R&D-to-Archives trasher (looked v blind) and the engine's sites. |
| **2026-12-22** | Claude | R-420 (ai-rd-r420): Mercury takes its free extra access when one more access of the breached central is worth something (extraAccessWorth, traps in), one helper shared with "Pretty" Mary (rules 7.3.5b). Was declined on 29 of 302 prompts in a deck-pass sample. Review r-d/r420/review-8e058fe0.md. |
| **2026-12-22** | Claude | F331 (ai-corp-synchro-line): the Corp's win and score search also looks for lines that rez a click discount first (Synchrocyclotron), when the usual search finds none; read from the card's script. One missed win in 1,875 recorded wide-deck decisions, no other pick changed. Review: Corp coordinator. |
| **2026-12-22** | Claude | R-443 (ai-rd-r443, Jeff's live game): the run walk reads what passing an ice does; Vertigo with no click left means no steal or trash (rules 6.9.4a, 6.5.8a), so the Runner no longer runs it on its last click. 7 pins. Review r-d/r443/review-8eb394a7.md. |
| **2026-12-22** | Claude | R-417 (ai-rd-r417): Bladderwort's keep reads its fire test only for a rezzed copy. Standard pair arm R +0.0 ± 0.7 (2,700 deals), arm C passed; lockstep 405/446 same games, time 0.99. Files r-d/r417/. |
| **2026-12-22** | Claude | F328 (ai-corp-dup-upgrade): the Corp no longer rezzes a second copy of a unique upgrade beside its active copy, or installs one into a root that holds one (rules 10.1.1, 10.3.1d). Standard pair 2,700 deals: +0.1 ± 0.3, no loss. Review: Corp coordinator. |
| **2026-12-22** | Claude | F333 (ai-corp-counter-target): SimpleCorpAI counts a placed advancement counter as a result only where it is worth something, so Seamless Launch is no longer spent on a card that gains nothing. Standard pair 2,700 deals: +1.1 ± 0.4 (1 SE). Review: Corp coordinator. |
| **2026-12-22** | Claude | F367 (ai-corp-rez-before-score): before its turn begins the Corp skips a rez that would cost a score this turn (the credits or the tag the score needs; rule 5.6.1b). 22 of 2,069 such rezzes change in 1,584 recorded games, one a missed win. Review: Corp coordinator. |
| **2026-12-22** | Claude | F363 (ai-nuvem-rd-trash): Nuvem SA gains its 2 credits for the first card trashed from R&D each Corp turn whichever card does it; Cultivate and sabotage did not pay (rules 4.8.3, 8.3.3b, 10.12.2). One helper, corpTrashFromRD. Review: Corp coordinator. |
| **2026-12-22** | Claude | F323 (ai-position-gate): test-position gate, scripts/deck-positions/gate.ts: 188 judged Corp boards from 10 decks; a fix is read on them before a batch (fixed/broken by kind, report-only). CI asks one board per deck. Review: Corp coordinator; R-D read. |
| **2026-12-22** | Claude | Free counters + F366 (ai-corp-free-counters): the Corp's win and score search counts counters that take no click (Hype Machine), in its second search, and keeps an agenda behind ice apart while Flood the Market asks for its target. Three missed 3-point scores found in recorded games. Review: Corp coordinator. |
| **2026-12-22** | Claude | Same region (ai-corp-same-region): the Corp no longer installs a second copy of a region into a root that holds one, rezzed or not (rule 3.6.5d). Contained fix, no batch. Review: Corp coordinator. |
