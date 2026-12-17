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

| **2026-12-09** | Claude | Corp sabotage pick (Esâ Afontov) keeps agendas while another card can go, Jeff's Archives rule (`ai-corp-sabotage-agendas`; misplay scan found 25 unforced agenda trashes in 200 suspects). Pin in tests/midnightSunAI.test.ts. |
| **2026-12-09** | Claude | F237 part A (`ai-corp-f237` 91db184; review netrunner-ai/fixes/f237/review-2456093.md, red team fixes/f237/redteam.md): Cohort Guidance's turn-start choice is priced by the chain past its HQ pick; the cohortTrash debt is deleted; flip keeps agendas facedown. g10 Cohort decks Corp +1.7 ± 0.6, decked share down; lockstep 0 moved off Cohort/AU Co. decks. |
| **2026-12-09** | Claude | F237 follow-up (`ai-corp-f237` ab26aed; review netrunner-ai/fixes/f237/review-ab26aed.md): Cohort Guidance never trashes or flips an agenda while another card can go (Jeff's Archives rule). Lockstep: 1 moved pick, on the rule's own board. |
| **2026-12-09** | Claude | Misplay scanner (`misplay-scan` 445bda8; review learned-round-2/review-misplay-scan-learn-side-445bda8.md): 14 engine-only misplay alarms + deck-out ledger, kept in learn records and batch deals; scripts/scan reads and replays them. Play unchanged. |
| **2026-12-09** | Claude | F240 (`ai-corp-f240` cedcb85; review netrunner-ai/fixes/f240-review-a6ff9fa8.md): Corp AI no longer counts ice it cannot rez (Bloop alone) as cover (#94). g3: Corp win -6.7 ± 3.9 (noise), HQ walk-ins 60 -> 44. |
| **2026-12-09** | Claude | Archives rule guard (`ai-corp-archives-agenda-guard` e1b389f): Corp never trashes an agenda from HQ (Hansei Review, Plutus, score-now picks) while a non-agenda can go. g3: thrown agendas 5 -> 0 games, win +0.2. |
| **2026-12-09** | Claude | F241 (`ai-rd-f241` 60d125d; review runner-rework/f241/review-60d125d.md): Corp hold walk stops at a Runner choice worth 0 and keys HQ size only as read. Play-identical (g1 221/221, lockstep 0 moved); slow-board Corp pick 312 -> 104 s. |
| **2026-12-09** | Claude | R-294 (`ai-rd-r294` d0c3955; review runner-rework/r-d/r294/review-d0c3955.md): Runner AI boosts Propeller with its counters and breaks barriers (#97: it let Ping end runs). Lockstep: no-Propeller games identical; Propeller-deck Runner wins 69 -> 95 of 180. |
| **2026-12-09** | Claude | R-297 (`ai-rd-r297` 3993d20; review runner-rework/r-d/r297/review-3993d20.md): Pinhole Threading accesses the root card its run was priced on (#98: it picked a seen La Costa and left it). Pinhole trash picks 43/88 -> 74/81; no time cost. |
| **2026-12-09** | Claude | R-290 (`ai-rd-r290` e672376; review runner-rework/r290/review-f9ad780.md, Corp co-read): the AI run walk carries the Corp's HQ draws and trashes (Piranhas, Anemone, Boto, Anoetic Void, Shred; #96). Corp time about +2% overall, +16% ± 9 on Kingly Gift/Flower decks. |
| **2026-12-10** | Claude | Misplay scan: Runner plan-vs-engine check (`misplay-scan`; scripts/scan/judgeHook.ts via replay --judge: every Runner run judged by walkJudge on a copy) + replay --sample per arm. First pass: 9,461 runs, 8.4% unfiled, to R-D. Play unchanged. |
| **2026-12-10** | Claude | R-303 (`ai-rd-r303` c678941; review runner-rework/r303/review-c678941.md, Corp co-read): the Runner counts Taka/Mantle program-only stealth credits mid-run, so Afterimage, Penrose and Corsair keep their break plans (a declined bypass no longer tanks a lethal Karunā). Closes R-286. |
| **2026-12-10** | Claude | Boomerang and Trieste Model Bioroids forget their chosen ice once it leaves play, so the same card installed again is a new object (rules 1.12.1-2, NISEI Uprising ruling); a reinstalled Boomerang never keeps an old choice. Jeff bug report. |
| **2026-12-10** | Claude | Archives rule on the discard (`ai-corp-discard-guard` 93d980b): the Corp never discards an agenda to hand size while a non-agenda can go. Lockstep 431 games: 380 -> 0 discards, wins -0.7 ± 2.1. |
| **2026-12-10** | Claude | #99 (`ai-corp-i99-purge` 76d4ad2; review netrunner-ai/bug-reports/issue-99-review-3002a97.md): Corp no longer purges turn after turn against Botulus on an empty remote (F243-F245). g3 pool +0.3, vs Botulus +3.1; time Corp +1.4%, Runner +4.1%. |
| **2026-12-10** | Claude | Code map: `docs/code-map.md` (where shared helpers live) and a generated helper index (`node scripts/code-map.mjs`, kept current by `tests/codeMap.test.ts`). ~25 copied card-script helpers merged into `src/core/scripts/cardHelpers.ts` (-220 lines). Audit: /mnt/project-files/audits/2026-12-10-code-map/. |
| **2026-12-10** | Claude | Beta-only AI timing readout: settings menu "AI timing (beta)" shows ms per computer decision by side and question (mean/median/p90/max), copy or download for pasting back. Measures only; work units and lines need an ai-* branch (netrunner-ai/levelup-step1/timing-readout-ai-part.md). |
| **2026-12-10** | Claude | AI timing readout, AI half (`ai-timing-readout` beaf47d; review handoffs/ai-timing-readout-beaf47d-corp-review.md): beta rows add look-ahead work, lines, reply samples, ms inside vs outside the look-ahead. Measurement only (lockstep 294 asks identical). |
| **2026-12-10** | Claude | Environmental Testing now pays out (trash, gain 9) when a charge (Padma Isbister, Rigging Up, Stoneship Chart Room, Daeg) brings it to 4 power counters, not only on its own install counter. New `onCharged` script hook in `charge()` (rules 9.6.7, 10.10). |
| **2026-12-10** | Claude | Fix lockup installing a program at full MU from an effect prompt (Into the Depths search etc.): the seat now offers "free MU" trash-first (rules 8.5.6c) on its own view, Confirm is disabled with the reason instead of failing, choosing none stays open; rule citations dropped from player warnings. |
| **2026-12-11** | Claude | Learned round 2 (full Standard) tables ship in play (`ai-learn-ship-r2` b3f82ed; review netrunner-ai/learned-round-2/ship-r2/review-step-a-a185ebd.md): Runner +13 changes (keep +1.66 ± 0.73), Corp +8 (credit slide, tag ready; keep within noise, Jeff OK); X boards it.fails on the watch list |
| **2026-12-11** | Claude | Main release: beta to main (Midnight Sun, Downfall, Uprising, new animations, learned round 2 tables for both sides, bug fixes); What's new: the new sets and animations; Coming soon: further AI improvements |
| **2026-12-11** | Claude | R-305/R-306 (`ai-rd-r305` b880cf8; review runner-rework/r305/review-6ca7930.md, Corp review corp-review-6ca7930.md): the Corp run term stops branching install chains that cannot meet the run (Drafter, Ansel 2.0) and the walk reuses its breach memo; play identical, -2.3% game time. |
| **2026-12-11** | Claude | Level-up M1 reply cost item 1 (`ai-speed-reply` 9d44ce0; review handoffs/ai-speed-reply-9d44ce0-corp-review.md, R-D co-read OK): rootDeckAverage keeps its sum per board and money; play identical (CI lockstep 0 moved, 596 deals), Corp decision time -1.6%. |
| **2026-12-11** | Claude | Slow boards part 1 (`ai-slow-boards` 3908ed1; review handoffs/ai-slow-boards-3908ed1f-corp-review.md): placement's ice count walks the new board's runs only as far as the old board's count, and a hand breaker's rig delta is priced once per board; play identical (CI lockstep 0 moved, 597 deals), time -2.8%. |
| **2026-12-11** | Claude | Level-up M1 item 1, L-37 + L-52 (`ai-speed-legality` 00e8bc5; review handoffs/ai-speed-legality-75421fe-corp-review.md, R-D co-read OK): the legality check's board is handed to the move instead of built again; board copies use the engine's copy. Play identical (CI lockstep 446/446 deals), decision time -6.6% total. |
| **2026-12-11** | Claude | F247 (`ai-corp-f247` 79922c1; bar netrunner-ai/fixes/f247/bar.md, R-D co-read OK): a sampled Runner reply that decks the Corp is priced as a sampled game end, not -1000. Lockstep 5 moved Corp picks in 555 deals (thin R&D), g3 Corp 31.5% both arms. |
| **2026-12-11** | Claude | Slow boards part 3 (`ai-slow-boards-stack` 3ebe950; review handoffs/ai-slow-boards-stack-3ebe950f-corp-review.md, R-D co-read OK): in a Corp decision's look-ahead the Runner's stack is priced once at the root, like the Corp's deck. Corp decisions -15.3%, 1% of Corp picks move; g3 -0.9 ± 1.1 (pass). |
| **2026-12-11** | Claude | Level-up 4a reply-sample allocation (`ai-reply-alloc` 11df7bf; review handoffs/ai-reply-alloc-11df7bf-corp-review.md, R-D co-read OK): Corp lines get 1 imagined Runner turn, the top 3 up to 4, pick among those 3 (Jeff 12-11). Corp +2.8 ± 1.2 at 128.5% Corp time. Carries the head-to-head fix. |
| **2026-12-11** | Claude | Audit of Gemini's UI/animation work 11-30..12-11 (audits/2026-12-11-gemini-work): UI only, no leaks; 4 flash animations made opacity-only (perf rule). Beta-only from Gemini: 3-beat FX choreography and Game Over hold/banner (11e25a3, 2fe248e). |
| **2026-12-12** | Claude | R-272b Muse install pick in look-ahead (`ai-rd-r272b` 444858c; review runner-rework/r272b/review-444858c.md): identical stack/heap copies scored once in look-ahead; inside Corp decisions a two-stage pick (playedWorth filter, full scorer on the rest). Muse decks: Corp +0.4 ± 1.1 at 84% Corp time. |
| **2026-12-12** | Claude | New damage and tag FX (Jeff picks from the mockup page): meat = source thrusts + grip recoils + cards torn in half; net = ghost strike + shredded strips; core = violet ghost strike, card burns to ash, max-hand shutter, violet core counter stamp; self-damage = no strike; tags = lock-on brackets into the lock ring. Beta. |
| **2026-12-12** | Claude | Top-Down speed (`ai-corp-tds-speed`; Corp coordinator light-tier review): candidate ordering no longer scores an install-only pick at its last followed step. Top-Down/HR decks Corp time -3.1% (Butts -8.4%), 0.04 moved picks a game. Evaluate same-board lead closed (frame by design). |
| **2026-12-12** | Claude | Psi Game and trace FX (Jeff picks): psi = violet edge ripple, bid chips in the prompt, both chips flip together (match locks / differ splits); trace = amber corner brackets, route preview with link relays, signal burns a charge per relay, brackets lock on the Runner or fall away. New `psi` signal (bids only on resolve) and trace `boost` stage. |
| **2026-12-12** | Claude | Bad publicity + tags FX (Jeff picks): bad pub "gather" (minis fuse into one big token per point, each plunks in and ticks the counter); one tag lock-on per tag (250 ms apart, max 3, counter ticks per ring); run panel SPENDABLE tally counts up from the pool with a chip per source. |
| **2026-12-12** | Claude | F251 / #101 Spin Doctor (`ai-corp-f251-spin-doctor` ed9d25a; review handoffs/ai-corp-f251-spin-doctor-ed9d25a-corp-review.md): the Corp fires Spin Doctor before an Archives breach to shuffle an agenda back into R&D (priced stopper entry). Keep -0.6 ± 1.0, merged within noise. |
| **2026-12-13** | Claude | Known-hand badge (Jeff, Hermes): no leak; a returned card let an older seen card fit the hand size. Badge now counts cards surely still there, "+n?" for ones that may have left (viewer captions); multiplayer view carries the losses. |
| **2026-12-13** | Claude | F252 / #103 Eru vs bare Archives (`ai-corp-f252` 308efeaf; review handoffs/ai-corp-f252-308efeaf-corp-review.md): Corp stake reads Eru/Beatriz breach redirects (RunFacts.attacks, pools.ts breachRoutes), so Archives ice counts vs Eru. Keep +0.0 ± 0.0 (45, std-); fire 1/45. |
| **2026-12-13** | Claude | R-308 the Runner reads a stacked HQ (`ai-rd-r308` efbd32b; review runner-rework/r-d/r308/review-099ac89.md): HQ and R&D agenda odds from a count of public facts; playouts deal HQ to match. Runner +1.9 ± 1.2 (g10); HQ points in Corp losses 1.96 -> 3.28. Corp decision time +5.9%. |
| **2026-12-13** | Claude | Issue #104: on short windows (1280x720) the Corp board scrolled from the top and hid the server roots (no way to advance Sacrifice Zone Expansion). The Corp's own board now stays scrolled to the bottom with every server on its floor; e2e/corpRootsInView pins it. |
| **2026-12-13** | Claude | R-311 Euler/Odore free break (`ai-rd-r311` 1ea8372; review runner-rework/r-d/r311/review-1ea8372.md): the Runner's break pick uses the engine's per-use cost, so it plays the 0-credit 1-sub use it priced instead of the printed 2-sub one. Moves only Euler/Odore boards. |
| **2026-12-13** | Claude | Sabotage FX (Jeff pick, demolition): new `sabotage` signal (HQ / R&D counts, source code); one orange charge per card (max 4) flies from the source to HQ / R&D, blinks, goes off, then the cards are blown to Archives; callout "SABOTAGE N · HQ x · R&D y". |
| **2026-12-13** | Claude | Full art view (card inspect) has a flip button on double-faced identities (Hoshiko, Earth Station, Dewi, Nebula, Méliès U cycles its 3 backs); shows that side's art, title and text. New `faceCardDef`/`faceImageCode` in data/flipSides.ts. |
| **2026-12-13** | Claude | Card art cache (Jeff, NRDB outage): `/api/art/<code>.jpg` in the site Worker serves art from R2 bucket `netrunner-card-art`, NRDB only on a miss; redirect/text fallbacks. Warmed 620 images (49.6 MB, free tier). Upkeep per set: Card art workflow (`RULE-SET-ART-CACHE`). Main + beta. |
| **2026-12-13** | Claude | F254 (#105) merged beta (ai-corp-f254): the Corp never rezzes a second copy of an active unique card (CR 10.1.1; engine `sameNameUniques`). Keep h2h corp g3 +3.3 ± 1.3; 37 such rezzes per 100 games to 0. Review handoffs/ai-corp-f254-fc01d51-corp-review.md. |
| **2026-12-14** | Claude | F257 merged beta (ai-corp-f257): one no-self-deck guard on the Corp's legal list and prompt answers replaces the AU Co./Cohort floors; counts the turn's draw still due. Decked 3.3 -> 2.7 per 100, 0 winners changed, Corp time +2.0%. Review handoffs/ai-corp-f257-fe64d24-corp-review.md. |
| **2026-12-14** | Claude | Odds re-count merged beta (ai-odds-fix): measured ice pass odds, run pace, Archives chosen-discard share; AGENDA_RUN and conduitRdShare deleted; R1 bare-remote share as belief, run price keeps the pool share while the Corp could score next turn. Turns-left table kept (R-315). Final g3: Corp +2.4 ± 2.0, Runner +1.2 ± 1.9. Reviews r-d/odds-fix/review-83a8606.md, handoffs/ai-odds-fix-83a8606-corp-review.md. |
| **2026-12-14** | Claude | PF1 / R-288 merged beta (ai-rd-pf1): Fencer Fueno's after-success credits pay the access and the trash, never the ice (walk purse, run budget, access credits). 4 failing-first pins; 7 of 2,860 decisions move locally, no batch (Jeff 14:11Z). Review netrunner-ai/runner-rework/r-d/pf1/review-fcb91e1.md. |
| **2026-12-14** | Claude | PF3 / R-277 merged beta (ai-rd-pf3): advanced ice read right before a run (Afshar on HQ, Akhet at 3, Hammer break limits), one owner for "ice once rezzed" (asRezzed, Logjam rez counters), Colossus at 3 counters, 2-tag subs priced as 2. 9 failing-first pins, no batch. Review netrunner-ai/runner-rework/r-d/pf3/review-52b162f.md. |
| **2026-12-14** | Claude | PF2 / R-145 + R-278 merged beta (ai-rd-pf2): the Runner's damage clock takes certain next-turn hits first (known MR in HQ, Clearinghouse, Reaper, Bladderwort, Prāna, Storgotic) less what it can pay off; the walk prices spending below a pay-off. 17 pins, no batch. Review netrunner-ai/runner-rework/r-d/pf2/review-ccefd12.md. |
| **2026-12-14** | Claude | Corp support build 1 merged beta (ai-corp-support-gate): best support play gets a planner slot (supportSlot, supportPickable, RD1), card-entry clicksGiven/placesCounters facts, two-turn line counts placers (linePlacers), money step on with support yield. Spin Doctor 26->57, Flood 1->8. Review handoffs/ai-corp-support-gate-f24409d-corp-review.md |
| **2026-12-14** | Claude | F262 merged beta (ai-corp-hq-exposure): the Corp leaf prices agendas held in HQ as at risk (hqAgendasExposure, plan.hqExposure; 0 at 0 Runner clicks). HQ steals 197 -> ~175 on 128 agenda-ice deals. Bug #13 pins at 0 Runner clicks (F264). Review handoffs/ai-corp-hq-exposure-c1443c3-corp-review.md |
| **2026-12-15** | Claude | F272 merged beta (ci-f272-pricer-gate): tests/pricerRegistry.test.ts fails on a src/ai function reading a learned or measured number that the registry does not name; registry concept rows C1-C7; RULE-ONE-OWNER needs an "Existing owner" line in briefs. Review handoffs/ci-f272-pricer-gate-126bfac-corp-review.md. |
| **2026-12-15** | Claude | R-322 merged beta (ai-rd-r322): Measured Response and Complete Image read one "successful run last turn" gate (ranSuccessfully); the walk prices a line that opens it. 100-game count: Runner wins 37 -> 47, MR flatlines 11 -> 7, no batch. Review runner-rework/r-d/r322/review-764cdae.md |
| **2026-12-15** | Claude | Support build 2 merged beta (ai-corp-upgrade-server, with F268): Corp assets and upgrades priced and used on board (plan.rezPlacement.assetRisk, upgradeWorth, upgradeJoins, rezThenUse, rootReads, coverWorth); an upgrade reads its own server's runs (rootSlot, runShare). Anoetic Void uses 25 -> 51. Review handoffs/ai-corp-upgrade-server-9bf138c-corp-review.md. |
| **2026-12-15** | Claude | F262 follow-up merged beta (ai-corp-rd-exposure): on the Runner's turn the HQ-exposure charge is min(1, clicks / PACE.runs); agenda waits read the Corp's allotted clicks. #96 pin: the run stops either answer. Count within noise. Review handoffs/ai-corp-rd-exposure-1a6807f-corp-review.md |
| **2026-12-15** | Claude | R-316 merged beta (ai-rd-r316): the Runner reads ice in front of a Corp asset as the Corp does (rootPlace, one owner; switch plan.rezPlacement.runnerPlace until the combined batch). Iced asset trash offers paid 61% -> 82%, bare flat; no batch. Review runner-rework/r-d/r316/review-6074868.md |
| **2026-12-15** | Claude | K3 merged beta (ai-corp-ice-counters): one owner for counters on ice (iceValues counteredCost; plan.iceCounters). Ice advances 46 -> 17, Corp time flat, Runner time 1.028 at 0 Runner decisions changed. Review handoffs/ai-corp-ice-counters-eb29095-corp-review.md |
| **2026-12-15** | Claude | R-330 merged beta (ai-rd-r330): the Runner's lethal check counts Corp turn-begin money the Corp may take (Svyatogor, Charlotte, Cohort Guidance, Idiosyncresis, Luana, Wall to Wall; turnIncome may/function, knownIncome sure|most); Vig counted, Bladderwort ordered first. 14 pins, play identical on 100 seeds. Review runner-rework/r-d/r330/review-021f192.md |
| **2026-12-15** | Claude | R-325a merged beta (ai-rd-r325a): unadvanced remote cards behind ice read the pool share (iceBump deleted); an advanced card = A/(A + advanceable assets/upgrades) (R-328, engine isAdvanceableCode); over-hand-size cards soak damage that lands this turn (R-329). Iced runs -17%. Review r-d/ensemble/r325a-review-8b3ebaf.md |
| **2026-12-15** | Claude | Agenda-chance owner group a merged beta (ai-rd-agenda-chance): one hqKnown owner of HQ known/unseen (hiddenPool.ts), one eachRdPlace loop for rdWorth/rdWin, data-only placesOn fact on 33 placers (rules 1.18.2-3). Play-identical (g1 221/221). Review r-d/agenda-chance-owner/review-6650a7a.md |
| **2026-12-15** | Claude | Agenda-chance owner b0+b1+b1b merged beta (ai-rd-agenda-chance-merge): one owner of a facedown root card's agenda chance (hiddenPool rootCounts, belief and check views, rules 1.18.2-3), one trap denominator (rootTrapShare), placedBeforeAccess counts Syailendra/Akhet (R-327). Review r-d/agenda-chance-owner/review-b0-b1b-d1f07a14.md |
| **2026-12-15** | Claude | R-331 merged beta (ai-rd-r331): the Runner's access trash prices the damage-clock step of trashing an HQ damage operation it is accessing (Measured Response, Complete Image; trashClockStep). Flatlines 17 -> 13 on 100 seeds, 2 flips Corp -> Runner. Review r-d/r331/review-769c1a0.md |
| **2026-12-15** | Claude | F273 merged beta (ai-corp-f273-overwrite, plan.assetRootOpen): an iced remote holding an asset stays open to the next agenda at the asset's keep; bug #4 fix-forward ranks an overwrite by the asset's keep in the agenda order. Review handoffs/ai-corp-f273-overwrite-0bcf4d4-corp-review.md |
| **2026-12-15** | Claude | F270 merged beta (ai-corp-f270-toll, plan.tollStops): one owner tollWorth prices Manegarm, Cayambe Grid and Cold Site Server as the cheaper of the toll the Runner can pay and the access it gives up. Review handoffs/ai-corp-f270-toll-6c84199-corp-review.md |
| **2026-12-15** | Claude | F279 merged beta (ai-corp-f279-ice-redirect, plan.iceOffers): the ice redirect is retired; ice is offered at HQ, R&D and the scoring remote and the look-ahead picks (scoring-remote ice 29 -> 18 on 32 deals). Review handoffs/ai-corp-f279-ice-redirect-8729cd0-corp-review.md |
| **2026-12-15** | Claude | Agenda-chance b2 + Spin Doctor + b3 merged beta (ai-rd-agenda-chance): one R&D place loop for accessWorth (rdAgendaOddsKnown), Spin Doctor's Runner read of Archives through its breach owner, uniform advanced-root deal in the dealt view. Review r-d/agenda-chance-owner/review-b2-sd-b3-17d1a69a.md |
| **2026-12-15** | Claude | R-333 merged beta (ai-rd-agenda-chance): the Runner's HQ agenda count weighs the Corp's played cards at a measured PLAYED_CARDS_WEIGHT 0.4 (hiddenPool.ts drawnAgendas); HQ over-read +0.109 -> +0.049. Review r-d/r333/review-f9e96d3a.md
| **2026-12-15** | Claude | R-336 merged beta (ai-rd-r336): the damage clock reads the chance the Corp holds a threat on its next turn (effectValues handThreatOdds: unseen HQ + the draw, without replacement) in place of the learned flatlinePresence; 100 MR seeds: Runner wins 42 -> 55, MR kills 11 -> 6. Review r-d/r336/review-5ff48ae.md
| **2026-12-15** | Claude | F160 merged beta (ai-corp-f160-archives, plan.archivesFound): an agenda in Archives is priced as found (stolenAgendaCost) and Archives carries no server stake, so the Corp keeps agendas out instead of icing Archives (Archives ice 6 -> 3). Review handoffs/ai-corp-f160-archives-5685a01-corp-review.md |
| **2026-12-15** | Claude | R-335 merged beta (ai-rd-r335): Cataloguer's click-breach and arrange-then-breach line are priced (CardAI abilityBreach/arrangeInstead; runs.ts abilityBreachWorth, arrangeLineWorth over bestOfRdWorth), the walk and the arrange answer alike. Review r-d/r335/review-f03c5ff.md
| **2026-12-15** | Claude | F280 merged beta (ai-corp-trigger-order, plan.orderPriced): Corp trigger-order questions priced by the answered board; the Runner's frames read it off (Runner frozen). Review handoffs/ai-corp-trigger-order-c291182-corp-review.md. |
| **2026-12-15** | Claude | F275 + F278 part 1 merged beta: look-ahead lines that reach one end board count as one reply-budget line (turnPlanner.ts endBoardKey); hold walk memos no longer outlive their search (heap 3.3 -> 0.65 GB). Reviews handoffs/ai-corp-reply-dupes-f2ab933-corp-review.md, ai-corp-f278-slow-decision-4ca0d05-corp-review.md. |
| **2026-12-15** | Claude | Lane A (F281/F285) merged beta (ai-corp-turn-misplays, plan.rootTrades + hqSlotDensity): root-trashing asset/upgrade installs take the credit test; HQ upgrade slots read R&D's density. Paired g3 flat, kept on. Review handoffs/ai-corp-turn-misplays-675580b-corp-review.md. |
| **2026-12-15** | Claude | F278 part 2 + lane E merged beta: walk inner-loop costs (play-identical, slow board -11%); no-op advancement-counter plays not offered and no bluff floor on a seen non-advanceable card (Seamless off-agenda plays 22 -> 9). Reviews handoffs/ai-corp-f278-walk-speed-54bd621-corp-review.md, ai-corp-holo-seamless-e9150d5-corp-review.md. |
| **2026-12-15** | Claude | Bun is the default runtime for ai-batch/ai-script (~0.6x CI time); a base and its arms share one runtime, a cross-runtime pair fails (RULE-PAIRED-BATCHES). Review handoffs/bun-runtime-689870e-corp-review.md. |
| **2026-12-16** | Claude | Switch cleanup merged beta (ai-cleanup-switches): 11 Corp switches folded, tollStops + 5 rezPlacement parts + Hard deleted; rezPlacement.upgradeWorth/rootReads kept until a g3; frozen Runner via pricing.ts runnerFrame. Lockstep 0 moved picks. Review handoffs/ai-cleanup-switches-df80f34-corp-review.md. |
| **2026-12-17** | Claude | "Choose cards with different names" (rules 2.1.5) is one prompt flag (differentNamesQuestion): the engine refuses a repeat, the legal list (so the AI) skips it, and the prompt panel dims other copies once a name is picked. Harmony AR Therapy, Asmund Pudlat. |
