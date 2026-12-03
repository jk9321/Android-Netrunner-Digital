# PROJECT_STATUS.md sections moved out on 2026-12-03

Sections 3 (directory layout) and 4 (phase checklists) of `PROJECT_STATUS.md`, moved here verbatim to cut what every thread reads (Jeff 2026-12-03). The directory layout was already stale when moved.

## 3. Directory Layout

```
Netrunner/
├── PROJECT_STATUS.md                   <-- THIS LIVING DOCUMENT
├── package.json
├── vite.config.ts
├── tailwind.config.js
├── scripts/sync-cards.mjs              <-- `npm run sync-cards`: refreshes src/data/*.json (card data) from NetrunnerDB; no images (card art loads from card-images.netrunnerdb.com at runtime)
├── public/card-backs/                  <-- Our own corp.svg / runner.svg (NSG card art and backs are not licensed for redistribution, so none are in the repo)
├── src/
│   ├── core/                           <-- Pure TypeScript Game Engine
│   │   ├── index.ts                    <-- Public engine API (import from here)
│   │   ├── rng.ts                      <-- Seeded PRNG (mulberry32) + shuffle
│   │   ├── cards.ts                    <-- Card definition registry (cardDef / getCardDefinition)
│   │   ├── deckValidation.ts           <-- validateDeck: size, deck limits, influence, agenda points, out-of-faction agendas
│   │   ├── scripts/                    <-- Card abilities: types, effects helpers, operations.ts, events.ts, ice.ts, breakers.ts, corpCards.ts, runnerCards.ts, index.ts registry
│   │   ├── types/
│   │   │   ├── card.ts                 <-- Card schema, instances, tokens
│   │   │   ├── state.ts                <-- GameState, CorpState, RunnerState, RunState
│   │   │   ├── actions.ts              <-- Legal player actions & types
│   │   │   └── prompts.ts              <-- Prompt / PromptChoice types
│   │   └── engine/
│   │       ├── gameState.ts            <-- createInitialGameState(GameSetup): seeded deal
│   │       ├── gameEngine.ts           <-- executeAction: clones state, dispatches to handler table
│   │       ├── legalActions.ts         <-- getLegalActions(state, side)
│   │       ├── ice.ts                  <-- Encounters: strength, subroutine resolution, passing ice
│   │       ├── damage.ts               <-- Net damage (flatline), tags, trashing installed Runner cards
│   │       ├── runEnd.ts               <-- endRun / endTheRun (fires run_ends)
│   │       ├── triggers.ts             <-- activeCards, fireTrigger
│   │       ├── cardEffects.ts          <-- Turn flags, counters, hosted credits, spending, hand size/MU, trash/derez/remove from game, console & unique limits
│   │       ├── errors.ts               <-- IllegalActionError / NotImplementedError
│   │       ├── prompts.ts              <-- pushPrompt / activePrompt (player-choice queue)
│   │       ├── helpers.ts, log.ts      <-- Shared engine utilities
│   │       └── actions/                <-- One module per action group (basic, install, play, corp, run, turn, prompt)
│   ├── data/
│   │   ├── cards.ts                    <-- Typed card lookup utilities
│   │   ├── decks.ts                    <-- Playable decklists (2 official starters + 7 Gateway faction builds), deckGameSetup
│   │   └── system-gateway-cards.json   <-- Bundled card metadata
│   ├── ui/
│   │   ├── glossary.ts                 <-- Rules keyword definitions + card-text annotation for hover tooltips
│   │   ├── useGameController.ts        <-- One game's state, AI moves, saving, rez windows, who may act
│   │   ├── gameStart.ts                <-- ?seed= links, resuming a saved game, view mode default
│   │   ├── legal.ts                    <-- illegalReason, hostedCardActions (for the action buttons)
│   │   ├── sound.ts                    <-- Sounds picked from what an action changed and log events
│   │   ├── cardSize.ts                 <-- Normal/Large board card size (data-card-size on <html>), saved in localStorage
│   │   └── components/
│   │       ├── GameHeader.tsx          <-- Top bar: phase, AI status, scores, card size, view, sound, forfeit
│   │       ├── SideStrip.tsx           <-- Each side's identity and counters
│   │       ├── ActionBars.tsx          <-- Corp and Runner click actions, plays, installs, End Turn
│   │       ├── CardView.tsx            <-- Card renderer with hover stats & face-down backing
│   │       ├── ServerColumn.tsx        <-- HQ, R&D, Archives, Remotes with Ice stacks
│   │       ├── RigView.tsx             <-- Installed Programs, Hardware, Resources
│   │       ├── RunOverlay.tsx          <-- Real-time run tracker overlay
│   │       └── LogFeed.tsx             <-- Cyberpunk terminal event log
│   ├── App.tsx                         <-- Deck picker or game; lays out the tabletop
│   ├── main.tsx
│   └── index.css                       <-- Tailwind directives & cyberpunk styles
├── e2e/smoke.e2e.ts                    <-- Browser smoke test: game vs the computer, reload resumes
├── eslint.config.js                    <-- Lint rules (React hook rules on UI files only)
├── .github/workflows/ci.yml            <-- Typecheck, lint, unit tests, smoke test on push and PR
└── tests/
    ├── helpers.ts                      <-- newGame(seed), putInHand(), startRunnerTurn()
    ├── gameEngine.test.ts              <-- Core action tests
    ├── determinism.test.ts             <-- Seeded RNG + replay tests
    ├── legalActions.test.ts            <-- getLegalActions tests
    ├── rulesFixes.test.ts              <-- Regression tests for rules fixes
    ├── prompts.test.ts                 <-- Mulligan, discard, trash-on-access prompts
    ├── operationsEvents.test.ts        <-- Playing operations/events + each scripted card
    └── enginePurity.test.ts            <-- Guards: no Math.random/Date.now/React/DOM in src/core
```

---

## 4. Implementation Roadmap & Status

### Phase 1: Foundational Engine & Gateway Pool (done; phases 1-4 complete)
- [x] Workspace scaffolding (Vite + React 19 + TypeScript + Tailwind + Vitest).
- [x] Download System Gateway card data to `Resources/Cards/System Gateway`.
- [x] Core state types (`GameState`, `CorpState`, `RunnerState`, `ServerState`, `RunState`).
- [x] Turn loop & basic click actions (gain credit, draw card, end turn).
- [x] Card installation (Ice on servers, Cards in remote roots, Runner Rig).
- [x] Basic Run initiation and server access logic.
- [x] Automated test suite passing in Vitest (`tests/gameEngine.test.ts`).
- [x] Interactive Tabletop UI with live server columns, rig layout, and log feed.
- [x] Engine refactor: seeded RNG in state, deterministic ids, cardCode-only instances, per-action handlers, `getLegalActions`.
- [x] Rules fixes: turn enforcement, install restrictions (no events/operations, no agendas/assets in centrals, one agenda/asset per remote), MU limit, agendas can't be rezzed, ice rezzed only on approach (Corp rez window in run overlay), advancing only advanceable cards, scoring as a separate `SCORE_AGENDA` action, breach accesses HQ (random, seeded) / R&D top / all of Archives, no skipped cards on access, Corp mandatory draw on turn 1.
- [x] Player-choice prompt model (`pendingPrompts` + `RESOLVE_PROMPT`): mulligan (Corp then Runner), discard to hand size at end of turn, pay-to-trash on access. Turns can only end once all clicks are spent. UI: `PromptPanel` (draggable, minimizable `FloatingPanel`).
- [x] Roadmap M1 — play operations & events: `PLAY_OPERATION_OR_EVENT`, card script registry, effect prompts, run/install-turn tracking. Scripted: Sure Gamble, Creative Commission, VRcation, Wildcat Strike, Mutual Favor, Hedge Fund, Government Subsidy, Hansei Review, Sprint, Predictive Planogram, Seamless Launch. (Full roadmap: https://claude.ai/artifact/HzYaWkAZGsA2ehdMqTGPZW)
- [x] Roadmap M2 — ice & icebreakers: encounters, strength, subtype matching, break/boost, bioroid click-breaks, subroutine resolution with prompts, jack-out timing. Scripted all 11 Gateway ice (Ansel 1.0, Brân 1.0, Diviner, Karunā, Funhouse, Ping, Ballista, Pharos, Palisade, Tithe, Whitespace) and 7 breakers (Buzzsaw, Cleaver, Carmen, Marjanah, Echelon, Unity, Mayfly). Basic net damage and tags pulled forward from M4.
- [x] Roadmap M3 — card ability framework: triggers, `USE_ABILITY` click/paid abilities, once-per-turn tracking, hosted credits and virus counters, hosting programs on ice, lasting modifiers, console and unique limits, derez, remove from game, extra accesses, mid-access abilities, runs started by cards. Scripted every Gateway identity, agenda, asset, upgrade, hardware, resource and remaining program, plus Tread Lightly, Jailbreak and Overclock.
- [x] Roadmap M4 — tags and damage: `REMOVE_TAG`, `TRASH_RESOURCE` (while tagged), `PURGE_VIRUS`; net, meat and core damage with flatline (including max hand size below 0 at the discard step); Urtica Cipher, Clearinghouse, Orbital Superiority, Neurospike, Public Trail, Retribution. Every System Gateway card now has a script (the two starter identities have no text).
- [x] Roadmap M6 — decks: the official Catalyst and Syndicate starter decks, NSG's official System Gateway-only sample decks for the 7 faction identities (44-card Corp, 40-card Runner; from the NSG Getting Started sample decklists page), `validateDeck`, and a deck picker start screen. `?seed=&corp=&runner=` in the URL replays a deal.
- [x] Deckbuilder: create, copy, edit and delete custom decks on the deck picker, with live legality checks; saved in the browser (localStorage).
- [x] Play formats in the deckbuilder: Casual (default), Startup and Standard card pools and current ban lists (`src/core/formats.ts`). Eternal is out of scope. Starter-only identities (The Catalyst, The Syndicate) are Casual only (rule 1.4.1a); the copy limit counts by name so reprints share it (1.4.7).
- [x] Deck import from NetrunnerDB: paste a text/Markdown/BBCode export, a jinteki.net list or a decklist link, or load a .txt/.o8d file; cards outside the pool are listed and left out. The Import button is in the deckbuilder (New deck or Edit), not on the start screen.
- [x] Deck picker View button: read-only decklist in the deckbuilder's grid (identity, cards with counts, hover popout, legality), with Use this deck.
- [x] Random deck button for each side on the deck picker: picks a legal official sample or custom deck, never a starter deck.
- [x] Favourite decks (star) sort to the top of each deck list; premade decks can be hidden (Show hidden / Restore brings them back) and custom decks deleted. Saved in localStorage (`src/data/deckPrefs.ts`).
- [x] Roadmap M7 — UI: Corp installs into any legal server (ice on centrals, upgrades, replacing a remote's card); browsable Archives, Heap, score areas and removed-from-game; view modes (Open table, Pass and play with a hand-off screen and Corp rez windows during runs, Corp view, Runner view) that hide each side's secrets; card flip animations; synthesized sound effects with mute; prompts no longer cover the header.
- [x] Support Agenda scoring & advancement counters with victory checks.
- [x] Forfeit: a flag button in the header asks to confirm, then sends `CONCEDE` (legal for either side at any time, even mid-run or with a decision pending). Against the computer the person concedes; in pass and play the side holding the device; in Open table the player whose turn it is.

### Phase 2: Card Ability System & Advanced Timing
- [x] Implement card effect triggers (e.g., `when_installed`, `when_rezzed`, `on_access`, `trash_ability`). (Roadmap M3)
- [x] Script core System Gateway icebreakers and ice. (Roadmap M2)
- [x] Net damage, Meat damage, and Brain/Core damage resolution. (Roadmap M4)
- [x] Tagging system. (Roadmap M4; no Gateway card uses Bad Publicity)

### Phase 3: Solo AI Opponent
- [x] Define `Agent` interface (`src/ai/agent.ts`: `chooseAction(state)`, plus `chooseRez(state, cards)` for the Corp's rez windows). (Roadmap M8)
- [x] Build `HeuristicCorpAI`:
  - Evaluate remote scoring opportunities.
  - Prioritize ice installation and rez decisions based on runner threats.
- [x] Build `HeuristicRunnerAI`:
  - Calculate run safety and break costs.
  - Prioritize icebreaker installations and vulnerable server breaches.
- [x] "Opponent" choice on the deck picker: two players, or the computer plays the Corp or the Runner.
- [x] Web Worker execution so AI calculation doesn't block the UI thread (`src/ai/worker.ts`, `src/ai/client.ts`).
- [x] Hard difficulty: Monte Carlo look-ahead over re-dealt hidden information (`src/ai/search.ts`; off in the picker).
- [x] Deck-aware AI layer (`src/ai/synergy.ts`, `synergyTags.ts`): per-card enabler/payoff tags, live deck and opponent profiles, capped move nudges, trap caution, Corp bluffing, Dividends. Weights per side in `tuning`, measured with `scripts/ai-match.sh`. A new set must add its cards to `SYNERGY` (tests/synergy.test.ts fails otherwise).
- [x] AI setup planning (`tuning.plan`): `when` condition tags per card, Runner urgency on scoreable agendas, breakers weighted by shown ice, saving up for runs, Corp score setups and tag-before-Orbital, tag threat, ice placement and agenda stakes.
- [x] Corp economy and defence (round 3, `tuning.plan`): rez money for two key servers, R&D ice first (HQ only while it holds agendas), agenda timing (no half-advanced agendas), ice depth by the Runner's break cost, one scoring remote. `scripts/ai-match.sh` logs how the new Corp loses (`scripts/lossLog.ts`); `scripts/corp-losses.sh` logs self-play.

### Phase 4: UI Polish & Animation Juice
- [x] Hand animations (`HandRow`): drawn cards slide in, played/installed cards lift out, discarded cards drop away, the rest close the gap. Hidden hands animate face down.
- [ ] Cards fly from hand to their exact spot in the Rig / Server.
- [x] Card flip when cards are rezzed, revealed or turned over (M7).
- [x] Sound effects for actions (M7, `src/ui/sound.ts`).
- [x] Stolen / Scored / Trashed: the card shows big in the middle of the table with a stamp, then heads off (`src/ui/cardFates.ts` diffs states; `CardFates.tsx`). Cards trashed face down stay hidden from the Runner.
- [x] Card-selection prompts stop at their maximum (a one-card prompt swaps the pick).
- [x] Run highlights: the targeted server pulses with a RUN TARGET badge; the ice the Runner is at glows with Approaching / Encountering / Passing; the root shows Approaching / Breaching.
- [x] Full card zoom modal on click/inspect and high-res hover popout via Portal.
- [x] Dynamic card scaling system (Normal / Large / Huge) with legible card art and text.
- [x] Decision pop-ups (prompts, run overlay, game over) are draggable and minimizable so the board stays visible.
- [x] When the game ends (even mid-run) the run box, decision prompts and action bars close, so the post-game board is clean (rule 1.7.1).
- [x] Rules keyword glossary: hover underlined terms in card text and UI labels for a short definition (`src/ui/glossary.ts`).
- [x] Card names in the terminal log and in decision pop-ups (prompt text and choice buttons) are underlined; hover or focus one to see that card (`CardNameText.tsx`). Only names the log already prints, so nothing hidden leaks.
- [x] Cyberpunk theme: angular clipped corners, HUD brackets, Night City yellow/red palette, terminal-green log. All colours are CSS variables at the top of `src/index.css`; `tailwind.config.js` routes `slate`/`cyan`/`pink`/`amber` (and `cyber-*`) through them, so a recolour is one edit. Faction colours keep Tailwind defaults.

### Phase 5: Multiplayer with a Friend
- [x] Room server: a separate game Worker with Durable Objects (phase 2 live; see `docs/multiplayer-server.md`).
- [x] Private state scrubbing (per-player views, `src/core/view.ts`) (Corp cannot see Runner Grip cards; Runner cannot see unrezzed Corp cards).
- [x] Room codes for browser link invitations. Phase 3 waits for Jeff.

### Phase 6: Desktop Executable Packaging
- [ ] Add Tauri config (`@tauri-apps/cli`).
- [ ] Single-click build for Windows `.exe` release.
