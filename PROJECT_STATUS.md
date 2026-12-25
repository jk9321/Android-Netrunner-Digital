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
| **2026-12-22** | Claude | F337 (ai-corp-own-hand-clock): the Corp's damage clock reads its own hand, so it keeps End of the Line while the Runner is tagged. Standard +0.8 ± 0.8 (2,700 deals), Reapality+ +9.4 ± 8.0; Runner moves identical. Review: Corp coordinator (daeb2da1). |
| **2026-12-22** | Claude | R-450 (ai-rd-r450): the Runner's main decision stands on its own view of the board, so a card it has not seen can't sway its pick. Local lockstep: 2 of 821 picks changed, time 1.01x; no batch. Review: R-D and Corp coordinator (898a51ce). |
| **2026-12-22** | Claude | R-282 (ai-rd-r282): a steal that stops the Corp winning on its next turn is worth the whole game to the Runner. Standard +0.15 ± 0.31 (2,700 deals), games lost to a scored agenda 1,037 -> 1,024; time 1.00x. Review: R-D and Corp coordinator (a10515cf). |
| **2026-12-22** | Claude | F334 (ai-corp-run-stops): the Corp uses LEO Construction to end runs it was missing, counting Méliès's extra click to steal. Standard pair 2,700 deals: +0.0 ± 0.3; LEOgards +0.6 ± 3.7, points stolen 5.69 to 5.58. Review: Corp coordinator, R-D. |
| **2026-12-22** | Claude | F352 (ai-corp-counter-toll): the Corp rezzes an ice the Runner can break only by spending a breaker's hosted counters, since that is a toll too. No new price. Fires rarely, so no Standard pair; fast checks and slow AI tests pass. Review: Corp coordinator. |
| **2026-12-22** | Claude | F365 (ai-corp-stop-bound): the run walk skips the second run after a stop the Corp would not make, since it can't change the answer. Lockstep 1,643 decisions: 0 moved with the work caps off, 1 with them on; LEOgards Runner time 0.89. Review: Corp coordinator, R-D. |
| **2026-12-22** | Claude | R-451 (ai-rd-r451): the Runner no longer fears Measured Response from a steal it can't make any more this turn. 47 of 2,818 picks change; 30 of them played forward, no gain or cost shown; Corp picks 0 of 564; no batch. Review: R-D (1785fdfc). |
| **2026-12-22** | Claude | R-436 (ai-rd-r436): Slap Vandal counts as a breaker for the ice it sits on, not for every ice, so the Runner still looks for real breakers. Umbrella Supremacy pair, 1,350 deals: Runner wins +2.7 ± 1.4 points; other decks play the same. Review: R-D, Corp coordinator. |
| **2026-12-22** | Claude | R-285 (ai-rd-r285): Trickster Taka and Fencer Fueno count income only until 3 hosted credits, when their upkeep bites. Installs drop from 493 to 130 of 540 boards; 30 skipped ones played forward: +0.003 ± 0.019 wins, no harm; no batch. Review: R-D (7c7ecd18). |
| **2026-12-22** | Claude | Large card size with Auto fit on never shrinks the board: the hand strip and Runner rig stay at Normal size, and the Corp servers grow only when there is room. With Auto fit off, Large grows everything as before. Smoke test reads Large with Auto fit off, so it is no longer flaky. |
| **2026-12-22** | Claude | F356 (ai-corp-load-price): a rezzed Regolith, Anthill, Nico or Otto is priced by what it will still pay, not by the credits on it; one card, one price, not a strength gain. Pair, 2,160 deals: Corp wins +0.3 ± 1.3. Review: Corp coordinator (773e7225), R-D. |
| **2026-12-22** | Claude | R-374 (ai-rd-r374): the Runner prices the risk of unknown ice on a route (damage ice especially), and Attini's prompt is judged on the board it resolves on. Damage-Corp pair 51043730754: Runner +0.1 ± 1.7, flatlines 212→193, Corp flat. Review r-d/r374/. |
| **2026-12-22** | Claude | R-445 (ai-rd-r445): the Runner's walk counts the power counter Curupira or Lobisomem gains by fully breaking an ice (Lobisomem: code gates only), so a run that spends it later is priced as a way in. Same-board time Corp 0.98, Runner 0.89; forward +0.08 ± 0.10. Review r-d/r445/ (R-D), Corp co-read. |
| **2026-12-22** | Claude | F345 (ai-corp-hold-stoppers): when it judges a scoring server, the Corp counts its own unrezzed Anoetic Void and Manegarm. Flower pair, 720 deals: wins +1.0 ± 1.9, points +0.34 ± 0.22; Runner moves identical. Review: Corp coordinator, R-D. |
| **2026-12-22** | Claude | F353 (ai-corp-void-rez-money): in a run the Corp no longer pays for a rez that takes the money of the stop it counts on (Anoetic Void, Manegarm, inner ice). 12 boards played forward: +20.0 ± 11.0 win points (1 SE); about 1 Flower game in 30. Review: Corp coordinator. |
| **2026-12-22** | Claude | Win search (ai-corp-runner-answers: F336, F335, F343, F369): the Corp finds wins and scores through Moon Pool, draw lines, its own card questions, installs beside The Holo Man, and questions the Runner answers. Standard +2.9 ± 1.0 (2 SE; F336 arm). Review: Corp coordinator. |
| **2026-12-22** | Claude | R-217 (ai-rd-r217): the Runner prices its trash rewards (Loup, Demolisher, Solidarity Badge, Audrey v2, Cacophony) through one owner, trashGain; drawn cards via effectDrawWorth. Standard +1.7 ± 0.5 (2,700 deals); reward decks +6.3 ± 1.8 (720). Files r-d/r217/. |
| **2026-12-22** | Claude | R-431 (ai-rd-r431): one count of the cards' extra accesses (Docklands, Manuel, Eru, Showdown; Mary's offer as a may), read by the engine, the Runner's prices and the Corp's stake. Correctness fix, no gain: 5 of 305 Runner and 1 of 708 Corp picks move. Files r-d/r431/. |
| **2026-12-22** | Claude | F332 (ai-corp-offer-agenda-fold): the look-ahead always weighs putting a waiting agenda from HQ into a free iced remote; bug report #15's board plays right. Standard: no clear win gain (+0.6 ± 1.4, 2 SE); Flower, Efficiency Ob, I Ship It +0.34 ± 0.32 points. Review: Corp coordinator. |
| **2026-12-22** | Claude | F230 (ai-corp-rez-counters): both AIs read an unrezzed ice with the power counters its rez places (Envelopment 4, Echo 1). A correctness fix: no loss, no clear gain (+1.0 ± 2.3 win points, 2 SE; Efficiency Ob and I Ship It, 1,440 deals). Review: Corp coordinator. |
| **2026-12-22** | Claude | R-455 (ai-rd-r455-companions): Paladin Poemu and Mystic Maemi count income only until 3 hosted credits, as R-285 did for Taka and Fueno. Standard +3.0 ± 3.1 (2 SE, 1,080 deals), Runner flatlines 100 to 71, runs +2%. Review: R-D. Files r-d/r455/. |
| **2026-12-22** | Claude | F361 (ai-corp-sure-money-2): the Corp no longer counts a card it might draw as sure money from a play (Sudden Commandment; rule 10.2.2b). A correctness fix, level on 720 Kingly Gift deals (-0.1 ± 1.3, 1 SE). Review: Corp coordinator. |
| **2026-12-22** | Claude | R-440 (ai-rd-r440): when the Runner picks the basic tag clear (rule 5.2.7g), a cheaper card clear goes in its place (Vic's). 111 of 800 Runner picks move, all to a card clear; forward +0.22 ± 0.19; same-board time Corp 1.00, Runner 1.01. Review: R-D (r-d/r440/), Corp coordinator. |
| **2026-12-22** | Claude | F344 (ai-corp-plan-kill): the Corp can plan a kill for the start of its next turn (waits, installs or keeps the cards for it; rules 5.6.1b, 5.6.1d). Reapality+ +6.0 ± 2.7 win points (2 SE, 720 deals), Flower -0.6 ± 1.4; Corp time a decision x1.21 on Reapality+. Review: Corp coordinator. |
| **2026-12-22** | Claude | F349 + F341 (ai-corp-keep-income-3): the Corp keeps an agenda in HQ unless using it scores or installs a card (Slash and Burn), and counts the turn-start income an ability gives up (Charlotte Caçador). Correctness fixes, level on 2,700 Standard deals (0.0 ± 0.3, 1 SE). Review: Corp coordinator. |
| **2026-12-22** | Claude | R-422 (ai-rd-r422): one price in place of two: a breaker in the Runner's deck is priced by the rig's coverage. No gain shown: Bling and girl, 2,700 deals, wins -1.6 ± 2.2 (2 SE), Runner flatlines 220 to 251. Review: R-D (r-d/r422/), Corp coordinator. |
| **2026-12-22** | Claude | R-432 (ai-rd-r432-b): Boomerang is one card fact the walk and ice prices read; its ice is the board's pick among seen ice (walk breaks ties); an ice's standing worth counts it spent once. A card the AI now understands, not a win gain: forward wins -0.01 ± 0.02. Review: R-D (r-d/r432/), Corp. |
| **2026-12-23** | Claude | Beta's deck picker lists all 30 Standard test decks, then one deck for each identity they lack; the 7 older lists for covered identities are out, and the 7 decks held back from AI tuning are marked. Main's picker is unchanged. |
| **2026-12-22** | Claude | R-446 (ai-rd-r446): the Runner refills an empty Audrey v2 (first counter worth 10 credits, later ones 0; was 1.5 each). Level on 1,350 deals with her two decks (0.0 ± 3.0, 2 SE); she is empty 2.5 turns a game, was 4.5; time x1.1 with those decks. Review: R-D (r-d/r446/), Corp coordinator. |
| **2026-12-23** | Claude | Beta's deck picker is sorted by faction, then identity (starters first), and tags the 30 Standard test decks "Test deck". All 50 identities have a deck; nine have two. |
| **2026-12-23** | Claude | R-457 (ai-rd-r457): on its own turn the Runner no longer fears Reaper Function, Bladderwort or Clearinghouse still in the Corp's hand: they hit a turn later. 77 of 1,083 picks change; 40 played forward, wins 190 v 183 of 320: no harm shown; no batch. |
| **2026-12-22** | Claude | R-462 + R-463 a (ai-rd-r418): in a run plan, a card ZATO or Anvil trashed is off the board afterwards, and LEO's stop counts a bioroid the Runner knows in the root. Correctness fixes, no gain claimed; 0 of 1,175 Corp picks move with the second. Review: R-D (r-d/r462/, r463/). |
| **2026-12-23** | Claude | R-418 (ai-rd-r418): the Runner trashes the ice it meets with Arruaceiras Crew and Devil Charm. Its two Crew decks win 45.3 to 56.5%, +11.3 ± 2.7 (2 SE, 1,350 new deals; an earlier 1,350 gave +8.4); Corp time a turn x1.1 there. Review: R-D (r-d/r418/), Corp coordinator. |
| **2026-12-23** | Claude | F372 (ai-corp-simple-wide-free): wide decks ice a bare asset remote with no money test. HSR + butts 19.7 to 26.0% (+6.3 ± 3.2, 2 SE, 720 new deals); held-back wide deck -3.6 ± 5.6 (no harm shown). Other decks identical. Wide order dropped: hurt 3 wide lists. |
| **2026-12-23** | Claude | F327 (ai-corp-simple-f327): one owner of the scoring remote in board.ts, two named questions (the Corp's rules, the ice's stake) over one sort; the agenda's remote one owner too. Play-identical: 0 of 4,933 Corp picks move over 48 games (18 HSR/butts); no batch. |
| **2026-12-23** | Claude | Main release: beta 04c31d20 to main (stronger Corp and Runner AI, Crew, new run panels, bug fixes). Against main's 12-21 version, 2,700 Standard deals a side: Corp +4.7 ± 2.2, Runner +5.6 ± 2.2 (2 SE). High Speed Rail (F372) waits for the next push. |
| **2026-12-23** | Claude | F373 (ai-corp-run-stake): the Corp rezzes on runs that end on another server, on match-point R&D and at the last stop on known agendas. Correctness fix: Standard +0.0 ± 0.6 wins (2 SE, 2,700 deals), bypass +0.3 ± 0.8, R&D steals there down. Review: Corp coordinator. |
| **2026-12-23** | Claude | F373 (ai-corp-no-archives-ice): removed the unused ice-on-Archives switch, its step and the card fact only it read. Play-identical (8 of 8 games). It gained nothing on two sets of 1,728 new deals v bypass decks: -0.6 ± 1.6 (2 SE) each. Review: Corp coordinator. |
| **2026-12-23** | Claude | Code health: src/ai comment trim done. Tracker ids, dates, branch names and stale file and reader names out of 64 files (history-word lines 382 to 105, id lines 169 to 0); a codeHealth guard keeps ids out. Comments only, build identical. Review: Corp coordinator. |
| **2026-12-24** | Claude | R-466 (ai-rd-r466): with a person's stops on "All", the AI's look-ahead waited for passes nobody gives (Runner picks changed on 65 of 113 recorded boards, Corp 15 of 115). Every question to the AI is now decided on the computer's stops: 0 of 228 changed, all legal. Self-play unchanged. Review: R-D, Corp co-read. |
| **2026-12-24** | Claude | X-10 (gate-x10): the main/beta push gate now follows `cd <dir>` in a command and blocks a push whose commit it can't find, instead of letting it through (R-466 went up unchecked that way). Hooks and a test only; main gets it with the next main push. Review: Corp coordinator. |
| **2026-12-24** | Claude | Startup test pool (Jeff): 17 Corp and 15 Runner NetrunnerDB lists, one or two for each of the 25 legal identities, for Startup v Startup batches only (`su-`, in no picker). Startup ban list updated to 26.09: NBN: Reality Plus is legal again. |
| **2026-12-24** | Claude | Beta deck picker (Jeff): lists the 32 Startup test decks too, tagged "Startup test deck", next to the same identity's other decks. Méliès U's old entry was the same list, so it is replaced. Main unchanged. |
| **2026-12-24** | Claude | AI speed (ai-speed-rules): a deck card is priced once per decision, on its own board: 23% less time a game. Level on 5,400 paired Standard deals a side (Runner +0.8 ± 1.3, Corp -0.2 ± 0.7). Reviews: R-D, Corp coordinator (handoffs/speed-rules-corp-review.md). |
| **2026-12-24** | Claude | Runner steal lines (ai-rd-r464): once a turn it looks for a set-up and a run that steal from a remote its plan leaves alone. +2.6 ± 1.1 wins in 100 on 2,250 new Standard deals, deaths level. Review: R-D, r464/review/. |
| **2026-12-24** | Claude | Beta deck picker (Jeff): format filter (All, Startup, Standard, Casual) over both deck lists; a deck sits under the format it was built for, and Random follows the filter. Off for short lists, so main is unchanged. |
| **2026-12-24** | Claude | Beta deck picker (Jeff): one-line deck rows (details on the selected deck), a Filters button (faction, Recent, Starred, My decks), Random from the listed decks, filters remembered, and side tabs with a fixed Start on phones. Main keeps its simple picker, with the shorter rows. Visual polish is due before the next main push. |
| **2026-12-24** | Claude | Runner money click (ai-rd-r467, Jeff): where it picks the 1-credit click, a hand card that pays 2+ more at once (Sure Gamble, Strike Fund) is played instead. Level: +0.2 ± 0.9 wins in 100 on 2,250 new Standard deals, discards and deaths flat. Review: R-D. |
| **2026-12-24** | Claude | Rules (Datastream bridge): a double played by another card (Humanoid Resources, Pivot, Sudden Commandment, Plutus) now spends its extra click or isn't offered (CR 1.16.10b); Bahia Bands' chosen install must install a card if one can be (CR 1.2.4, 1.16.4b). |
| **2026-12-24** | Claude | Beta keeps the last three finished games (Jeff lost one to a reload): the deck picker offers each until it is submitted or dismissed. Main is unchanged. |
| **2026-12-24** | Claude | Beta keeps the last finished game (Jeff lost one to a reload): the deck picker offers to submit it until it is submitted, dismissed or another game is finished. Main is unchanged. |
| **2026-12-24** | Claude | Runner speed (ai-rd-r473-muse): an install pick whose chained answers must pass the budget (Muse with trojans) is scored at one step from the start. 32 slow boards 32% faster; 15 of 42,650 Runner picks moved in 285 games, no Corp pick. Review: R-D, r473/. |
| **2026-12-24** | Claude | Corp wide plan (ai-corp-wide-plan-merge, Jeff: all five lists): decks whose cards pay off full remotes build wide. High Speed Rail + butts in seats +28.5 ± 4.5 Corp wins in 100 on 720 new deals; three other wide lists +8 ± 5, more steals and decking. Review: Corp coordinator. |
| **2026-12-24** | Claude | Runner speed (ai-rd-r473-bumi): in one decision, a server whose run walk passed its budget (Bumi 1.0) is asked at the coarser grain from then on. 24 slow boards 22% faster; no pick moved in 220 games, where it fires in 6. Review: R-D, r473/. |
| **2026-12-24** | Claude | Runner speed (ai-rd-r473-parts): six repeating parts of an end board's price are kept for the question. Runner 6% and Corp 7% faster over 220 games, 24 slow boards 18%; no pick moved. Review: R-D, r473/. |
| **2026-12-24** | Claude | Corp wide plan, early HQ ice (ai-corp-wide-plan-hq): before any HQ hit, an agenda in HQ gets HQ's first ice if it stops the rig now. Wide lists +2.3 ± 1.8 Corp wins, steals per Runner turn -0.097 ± 0.023 (2,412 deals). Review: Corp coordinator, switches-d/plan.md. |
| **2026-12-24** | Claude | Runner trash price (ai-rd-r468-merge): trashing an installed asset no longer discounted for a later trash; hidden facedown cards no longer counted. Runner +2.2 ± 1.7 wins in 100 on 2,250 new Standard deals, deaths -1.1 ± 1.1. Review: R-D, r468/. |
| **2026-12-24** | Claude | Datastream bridge (datastream-bridge, not hooked up): their page as our board, our AI's move as their option. Same move 95.6% (control 89.0%). TO DO: add datastream-bridge to KEEP_UNMERGED with the next main push, before 2026-12-31. |
| **2026-12-24** | Claude | Datastream bridge tested in their real engine, locally (scripts/datastream/local.ts): safe answers 29 to about 1 a game over 120 fresh games; eleven kinds of wrong match fixed. Still not hooked up. |
| **2026-12-25** | Claude | Datastream bot (datastream-bridge, src/datastream/bot/, docs/datastream-bot.md): sign-in, invites, play, restarts, hidden lists; Windows and Ubuntu packages. Six whole games against a local stand-in of their service. Nothing online yet. |
