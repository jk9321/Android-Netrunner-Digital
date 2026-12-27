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

| **2026-12-23** | Claude | Beta's deck picker lists all 30 Standard test decks, then one deck for each identity they lack; the 7 older lists for covered identities are out, and the 7 decks held back from AI tuning are marked. Main's picker is unchanged. |
| **2026-12-23** | Claude | Beta's deck picker is sorted by faction, then identity (starters first), and tags the 30 Standard test decks "Test deck". All 50 identities have a deck; nine have two. |
| **2026-12-23** | Claude | R-457 (ai-rd-r457): on its own turn the Runner no longer fears Reaper Function, Bladderwort or Clearinghouse still in the Corp's hand: they hit a turn later. 77 of 1,083 picks change; 40 played forward, wins 190 v 183 of 320: no harm shown; no batch. |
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
