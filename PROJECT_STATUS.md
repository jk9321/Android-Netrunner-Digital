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

| **2026-12-30** | Claude | Main release (Jeff's go: "UI and deck picker changes", AI stays on beta): Decks of the week and Starter decks import tabs, turn indicators (once-per-turn rail, condition glow, server run mark, last-turn line), and the first-each-turn rules fix they build on. No `src/ai` change. |
| **2026-12-24** | Claude | Datastream bridge (datastream-bridge, not hooked up): their page as our board, our AI's move as their option. Same move 95.6% (control 89.0%). TO DO: add datastream-bridge to KEEP_UNMERGED with the next main push, before 2026-12-31. |
| **2026-12-24** | Claude | Datastream bridge tested in their real engine, locally (scripts/datastream/local.ts): safe answers 29 to about 1 a game over 120 fresh games; eleven kinds of wrong match fixed. Still not hooked up. |
| **2026-12-25** | Claude | Datastream bot (datastream-bridge, src/datastream/bot/, docs/datastream-bot.md): sign-in, invites, play, restarts, hidden lists; Windows and Ubuntu packages. Six whole games against a local stand-in of their service. Nothing online yet. |
