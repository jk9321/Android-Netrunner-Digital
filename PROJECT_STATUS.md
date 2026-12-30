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

| **2026-12-25** | Claude | Deck picker redesign: the site opens on the three ways to play, then the chosen decks with art, a You play Corp/Runner switch and always-open lists. Random, hide and delete moved to the chosen deck; view, copy and edit show on a row at mouseover; format moved into Filters. UI only. |
| **2026-12-25** | Claude | Main release: beta 9a086215 to main (new start screen and deck picker, wide Corp plan, Runner steal lines and trash prices, faster AIs, rules fixes). Nightly cleanup keeps the datastream-bridge branch. |
| **2026-12-25** | Claude | R-476 (ai-rd-r476): the Runner reads HQ and R&D at the pool's agenda odds (zone count deleted), redeal type-blind; the Corp's model follows. Two pairs, 4,500 deals: Runner +2.1 ± 1.7, deaths -0.6 ± 1.0; HQ runs down, R&D up. Review r-d/r476/review-345fa6be.md |
| **2026-12-25** | Claude | R-472 on beta (ai-rd-r472, de308968): the Runner prices every unseen card in an open Archives (no cap of 3) at a share for a Corp that may choose (K.archivesOpenShare 0.10). Pool +0.4 ± 1.5 Runner wins; a Corp hiding agendas there loses 8.2 ± 2.6. Review r-d/r472/build/review-de308968.md |
| **2026-12-25** | Claude | AU Co. engine plan (ai-corp-auco-merge, Jeff "put the plan on beta"): 3+ Bladderwort/Phật puts engine cards behind ice. On: Ca Phe Trung, Twink, Startup AU Co., Glacier-y Au Co, Glyph of Warding, Hyoubu. Wins +13.6 ± 3.9 (1,080 deals), all kills; Corp time x1.43. |
| **2026-12-26** | Claude | Engine plan peel (ai-corp-engine-file, Jeff's review): own file corp/enginePlan.ts; corp/deckPlan.ts picks one plan per deck (engine, wide, none). Fix: a win line now stands over the engine rez (a kill was lost). Same moves elsewhere; Corp time x1.015. |
| **2026-12-26** | Claude | R-482 (ai-rd-r482): a hand slot lost to core damage is priced over the turns left, both sides. Core lists: Runner wins +7.7 ± 3.2, deaths -8.8; pool +1.2 ± 1.3, deaths -0.9. Core damage and AU Co. results don't compare across this SHA. Review r-d/r482/build/review-aa850ead.md |
| **2026-12-26** | Claude | Engine plan only at 5+ Bladderwort/Phật (ai-corp-engine-five, Jeff "Yes, five or more"): all-in engine decks only. On: Ca Phe Trung, Twink. The four 3-copy lists (Startup AU Co., Glacier-y, Glyph of Warding, Hyoubu) play as before the plan. |
| **2026-12-26** | Claude | Anoetic Void rule (ai-corp-void-build, Jeff "Yes, build it for beta"): on the first click, a run-stopper upgrade goes into the remote with 2+ ice, after a win or score. Flower + fort lists +4.7 ± 2.1 wins (1,080); four other Void decks level (+0.4 ± 2.4, 720). |
| **2026-12-26** | Claude | R-481, R-483, R-484 (ai-rd-r481-2): the Runner reads a rezzed Phật/Djupstad hit at the chance the Corp scores; run event bonus priced after its cost; Into the Depths by ice passed. Pool wins +0.3 ± 1.0, visible kills 0.83 to 0.38 in 100. Review r-d/r481/pool/review-bc61cada.md |
| **2026-12-26** | Claude | R-431 B (ai-rd-r431b): The Twinning and WAKE Implant price a held counter as a stock, S(h) - S(h-1), not a full access. Holding lists +2.0 ± 1.2 wins (2,280), deaths level, spend share 31% to 44%. Review r-d/r431/review-3f8922f8.md |
| **2026-12-26** | Claude | Outside audit's Corp fixes (ai-corp-audit-fixes): AU Co. engine plan no longer plays over a line that scores this turn, nor stays on for a second copy of a unique card. Three AU Co. lists +1.8 ± 1.4 wins (1,080, run 51989580511); other decks play the same. |
| **2026-12-26** | Claude | Saved decks: saving or deleting one deck writes only that deck, so a deck with an unknown card, or one just added in another tab, is no longer erased (`storeCustomDecks`, `removeCustomDeck`). |
| **2026-12-26** | Claude | "Break all" fits every limit (Jeff's report): Propeller's counters, Slap Vandal's one use, stealth-only boosts, ice break limits, Gold Farmer's loss, program-only credits. Not offered when it can't finish, and says why. |
| **2026-12-26** | Claude | R-487, R-489 (ai-rd-r487): the Runner adds up all damage one Corp turn can do; an advanced card reads as an agenda more often. Level, no gain claimed: wins -0.9 ± 2.2 (1,650; runs 51980045462, 51993510538, 52006963059). Review r-d/r487/review-880ea5a7.md |
| **2026-12-26** | Claude | Outside audit's Runner fixes, R-490 (ai-rd-r490): Pinhole Threading's trash needs its money at the run's end; Hippocampic Mechanocytes' counters priced together; one import loop gone. 0 of 390 games changed, counted before R-487 (run 51990821246). Review r-d/r490/review-f98b6816.md |
| **2026-12-26** | Claude | Ice one counter short (ai-corp-ice-third-counter, on Jeff "no sense being one credit below the breakpoint"): a last plain credit becomes the advance that finishes Pharos, Akhet, Syailendra or Colossus. Pool decks with such ice: level, no win gain claimed (-0.3 ± 0.6, 1,080 deals); fires 4 in 100 games. |
| **2026-12-27** | Claude | Live site counts visits with Cloudflare Web Analytics (no cookies; `src/ui/visitCounter.ts`). Beta, previews and script-driven browsers are not counted. |
| **2026-12-27** | Claude | Optional sign-in on beta (Jeff's go): email code, Google or Discord; custom decks sync between devices, 100 per account. Map and settings: `docs/accounts.md`. Red team: three rounds, no blockers. Main waits for Jeff. |
| **2026-12-27** | Claude | Psi bids follow what's at stake, both sides, R-118 (ai-psi-bids, on Jeff "yes please build it now"): the Corp no longer bids 0 against a Runner on 0 credits. Level, no win gain claimed: Corp 0.0 ± 2.1, Runner +0.2 ± 1.9 (600 deals, run 52051106370). |
| **2026-12-27** | Claude | Adrian Seis, Vovô Ozetti and Isaac Liberdade end the turn where the Runner is likeliest to profit, F389 (ai-turn-end-move, the project coordinator's go): beside the agenda, not off it. Honest PT Corp +3.3 ± 3.3 (300 deals, runs 52056356469, 52056358201). |
| **2026-12-27** | Claude | Main release (Jeff's go): beta to main with optional sign-in and deck sync live (D1 `stackheap-accounts`), board entrance and victory animations, sounds, AI rows of 12-25 to 12-27. No beta v main strength number, none claimed; a code audit of the range is owed. |
| **2026-12-27** | Claude | The Runner no longer charges ice it has passed to the rest of a run, R-492 (ai-r492-passed-ice): Runner +0.9 ± 0.8 wins, deaths -0.4 ± 0.5 (1,800 deals, run 52054403802, played before psi bids and F389). Corp results don't compare across this commit. |
| **2026-12-27** | Claude | One answer to "can the Corp score this next turn", R-493 (ai-r493-score-readings): Flood's extra click, Shipment's tags and held cards at their chance. Level: Runner -0.7 ± 0.9 wins, deaths +0.3 ± 0.6 (1,800 deals, run 52079579045). Results don't compare across it. |
| **2026-12-27** | Claude | The Runner plays Umbrella by its trojans, R-495, R-497 A, R-498, R-499 (ai-umbrella-four): installs during a run, counters priced, a lost host takes its cards. Level: +1.1 ± 1.5 wins (1,796 deals, run 52152233838). Results don't compare across it. |
| **2026-12-27** | Claude | "First time each turn" identities and Aggressive Trendsetting count an occurrence they could not see (Direct Access; rules 9.1.9a, 9.6.5b); A Teia also reacts on the Runner's turn; one `onceKey` helper. From Gemini's cleanup report; 6 self-play games move for move the same. |
| **2026-12-27** | Claude | The Corp rezzes Biawak during a run by forfeiting Greenmail, F396 (ai-corp-biawak-forfeit; Jeff's game #146). Corp +4.8 ± 2.5 wins on the four lists with Biawak (600 deals, runs 52177641417, 52177643248); lists without it unchanged. |
| **2026-12-27** | Claude | Loup counts "the first time each turn" like the other identities, and nine cards state their once-per-turn slots (`oncePerTurnSlots`) (ai-loup-first-each-turn, clean-up from Gemini's report). Plays the same: 12 of 12 Loup games move for move. |
| **2026-12-27** | Claude | The Runner may trash a program for a trojan at full memory; Botulus is paid once, by its host ice's price, R-496 + R-500 (ai-r500-botulus-price). Level: Pop Sound +1.5 ± 5.0 wins, trojan lists -0.6 ± 2.9 (runs 52162583216, 52162611573). Results don't compare. |
| **2026-12-27** | Claude | A Self-modifying Code or Simulchip kept on the table answers one ice, in the ice price and in the run, R-501 (ai-r501-kept-cards). Level: Umbrella +0.2 ± 2.1 wins, deaths +1.2 ± 1.3 (960 deals, run 52163768123); other lists level. Results don't compare across it. |
| **2026-12-28** | Claude | Rules fix: Simulchip can be used with no program in the heap; the program trashed as its cost can be the one installed (9.5.2f, 9.5.7b-c). Recorded games with a Simulchip beside an empty heap need a pass added there to replay: reports 114 and 146 have it. |
| **2026-12-28** | Claude | Rules fix from Gemini's turn-flag report: the engine knows who trashes a Runner card (Corp, Runner or the game rules). Fixes Boi-tatá, Simulchip after a trojan went with its host, Storgotic Resonator, Ob and Yakov. Report 106 has a pass added to replay. |
| **2026-12-28** | Claude | Knickknack beside an installed Principia pays for the next burn once, R-511 (ai-r511-knickknack-loop, r-d/r511/review-f178a402.md). Startup lists only: points +0.09 ± 0.07 a changed turn, deaths level (run 52234572068). No Standard list has both. |
| **2026-12-28** | Claude | Docklands Pass and Manuel Lattes de Moura: the next HQ breach is counted once in the Corp's view, F400 row 4 (ai-f400-hq-access). 10 of 11,393 Corp picks change, no Runner picks (run 52237767542). |
| **2026-12-28** | Claude | The Runner prices its cards by its own measured habits (runs, draws, steals a turn), R-505 (ai-r505-runner-pace, r-d/r505/pair/result.md). Plays level on 2,484 deals: wins +0.1 ± 2.0, deaths -0.3 ± 1.2 (run 52239444941 and two more). The Corp keeps its own numbers. |
| **2026-12-28** | Claude | Umbrella: a trojan in hand opens an ice, the run plans Arissana's install and spends the counters it uses, Chromatophores is paid once, R-503, R-504, R-507, R-508 (ai-r503-hand-install). Level on 960 deals: wins +1.8 ± 2.7, deaths -0.1 ± 1.6 (run 52267825219). |
| **2026-12-28** | Claude | Cards that act on ice are paid once (Tungsten Tailor, K2CP Turbine, Monkeywrench, Fransofia Ward; Isaac Liberdade, Vovô Ozetti), R-512 + F400 rows 1 to 3 (ai-r512-ice-relief, r-d/r512/review-eb65dd43.md). Level; picks change 1 in 936 Runner, 1 in 879 Corp (run 52236919493). |
| **2026-12-28** | Claude | "Trash 1 program or end the run" (Ballista, Biawak) is priced as the end it can always be, rule 1.14.5, R-515 (ai-r515-or-end, r-d/r515/review-ed770ec2.md). 14 of 13,254 Corp picks change on their lists, no worse (run 52317782076). |
| **2026-12-28** | Claude | Slap Vandal breaks one subroutine of its host; the host is now priced so, not as a full wall, R-513 part 1 (ai-r513-search, r-d/r513/review-332f3827.md). On 960 Umbrella deals: wins +1.7 ± 1.5, deaths +0.6 ± 0.8; the Corp level (runs 52313282959, 52336205590). |
| **2026-12-28** | Claude | A Runner search on its own turn (Muse, Self-modifying Code, Simulchip) takes the program that opens a run when its first choice opens none, R-513 part 2 (runner/searchLine.ts, r-d/r513/review-5d3d839f.md). 31 changed searches: +0.48 ± 0.46 points each; 960 deals level: wins +0.3 ± 0.5, deaths +0.2 ± 0.3 (runs 52317423591, 52339779975, 52339783457). |
| **2026-12-28** | Claude | The Corp counts an icebreaker once with the ice it opens (the larger of cover and ice price), R-23, Corp half (ai-r23-corp-view, r-d/r23/pair/result.txt). Level on 2,484 deals: Corp wins +0.1 ± 1.3, deaths -0.0 ± 0.7 (runs 52356931091, 52365157031, 52365160400). The Runner's half is being repaired. |
| **2026-12-28** | Claude | The Runner prices damage from facedown ice on top of what its run takes and with the draws left, and reads the access at the hand left, R-517 (ai-r517-unseen-draws, r-d/r517/arm.md). Level on 2,484 deals: wins -0.2 ± 1.3, deaths -0.6 ± 1.0. |
| **2026-12-29** | Claude | The Runner too counts an icebreaker once with the ice it opens, R-23, second half (ai-r23-runner-view, r-d/r23/pair/result-2.txt). Level on 4,968 deals: wins +0.3 ± 1.0, deaths -0.2 ± 0.5. Hush is counted once on its host, R-519. |
| **2026-12-29** | Claude | The Runner sees The Emerald Tablet's free install when it discards, R-521 (ai-r521-discard, r-d/r521/games/result.txt). 960 fresh games: wins +3.1 ± 3.6, deaths -0.4 ± 2.2; no other deck's picks change. |
| **2026-12-29** | Claude | A tag punisher the Corp holds (Retribution, Bigger Picture) is paid once where a card asks what to fetch or give up, F404 (ai-f404-punishers, netrunner-ai/f404). 1 in 1,272 Corp picks on the 5 lists that hold one, points level on 385 games. |
| **2026-12-29** | Claude | The Corp no longer puts Malapert Data Vault, Djupstad Grid, Vladisibirsk City Grid or Hype Machine on HQ, where they do nothing, F407 (bug report #152, ai-corp-remote-upgrades, playtests/malapert-hq-1229). No harm shown on 1,080 deals: Corp wins -0.6 ± 1.5. |
| **2026-12-29** | Claude | When the Runner plays Burner, a revealed agenda goes on top of R&D and the other card to the bottom, R-528 (ai-r528-burner-answer, r-d/r528/review-b4bd2b71.md). 4 of 38,732 Runner picks and 0 of 23,653 Corp picks change; +1.07 ± 0.55 points on 45 Burner turns. |
| **2026-12-30** | Claude | Our Runner counts Euler's free break only on the turn Euler is installed, R-533 (ai-r533-euler-later-turns, r-d/r533/review-6dea8b2c.md). 11 of 38,409 Runner picks change, all with The Emerald Tablet, level on points; no Corp pick changes. |
| **2026-12-30** | Claude | The Corp also weighs a draw when HQ is open with an agenda in it and no ice is in hand, F408 (from Jeff's game #154; ai-corp-draw-first; runs 52694299905, 52707597947, 52707600408). 2,112 open deals: Corp wins 1,015 v 1,006, +0.4 ± 0.9. 1 Corp pick in 257 changes. |
| **2026-12-30** | Claude | Import window: a Decks of the week tab with NetrunnerDB's picks from its last ten pages that use only our cards (85 today), added in one click (decks-of-the-week). The Worker keeps the list and checks for a new deck on Tuesdays. |
| **2026-12-30** | Claude | Import window: a Starter decks tab with Null Signal's 28 sample decks, on every build (starter-decks-tab). The new-player text under the deck lists opens it. |
| **2026-12-30** | Claude | A Daily Casts or Open Market waiting in the Runner's hand is worth the same card installed next turn, R-536 (ai-r536-held-by-turn, r-d/r536/review-4e07644b.md). 3,840 deals: wins +0.7 ± 1.4, deaths +0.3 ± 0.7; clicks for a credit while holding one 1.39 to 1.04 a game. |
