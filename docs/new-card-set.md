# New card set process

Moved verbatim out of `CLAUDE.md` (2026-11-26, to cut what every thread reads each turn). Read it before you plan, script, test or balance a new card set. The card-script rules in step 3 also apply to any thread that scripts a card. Ids: `RULE-SET-WHEN`, `RULE-SET-STEP-0` to `RULE-SET-STEP-7` (step 3b is part of `RULE-SET-STEP-3`), `RULE-SET-RUN-STOPPERS`; cite the id (`CLAUDE.md`, `RULE-CITE-IDS`).

## New card set process (Standard sets, newest first, on beta)
### RULE-SET-WHEN: When sets go in
When (Jeff 2026-11-22, replaces "alongside tuning"): after the Runner rework, SET - ROUND - SET - ROUND until all wanted cards are in. The next set is scripted on its own branch during a learned round and merges to beta only at a round boundary; then the baselines are re-run and the next round starts from the earlier learned numbers. Early-round win rates don't compare across card-pool changes; one or two final rounds with every set in give the real read. Then the level-ups (wider search, work budget, hold-count cap; Corp and Runner together), each followed by a short re-learn round.

### RULE-SET-STEP-0
0. Once, before the first new set (Jeff 2026-11-22): generic run/turn flags. Card-specific fields on RunState/CardScript (`meliesServer`, `shredArmed`, `redirectToHq`, ...) move to keyed flags/modifiers (`TurnFlag`, `CardModifiers`); new cards add keys, not fields. FULL review tier (engine). Card facts in one place is the Runner rework's stage R-A.
   Done 2026-12-02 (branch ai-set-prep-run-turn-flags): a run or encounter switch or counter is a key in `RunFlag` / `EncounterFlag` (`src/core/engine/flags.ts`: `runFlag`, `runFlagOf`, `setRunFlag` (1 for a switch), `clearRunFlag` (deletes)); a secret Corp choice is a key in `CorpSecrets` with a rule in `CORP_SECRETS` (`src/core/view.ts`) and in `scripts/leak-check.ts`; a "shuffle into R&D/stack" question states `ShuffleIntent` on `cardsQuestion`. An old saved state reaches the new shape through `migrateState` (`src/core/migrateState.ts`): a new key that replaces an old field adds a line there. CardScript fields stayed (red team: they don't ripple into state, view or saves).

### RULE-SET-STEP-1
1. Pull card data and image links from NetrunnerDB.

### RULE-SET-STEP-2
2. Add new keywords to the hover tooltips.

### RULE-SET-STEP-3
3. Implement every card with its own unit test (plus liveValue/revealInHand); check errata.
   Start from `npx vite-node scripts/new-set.ts` (stubs, test todos, unknown keywords). Card scripts live in `src/core/scripts/<set>/{corp,runner}/<type>.ts`; a card with prompts declares its steps with `prompts()` (`src/core/scripts/steps.ts`) and asks only through that flow (`tests/steps.test.ts` fails on a hand-written `onPromptAnswer` or a raw step string).
3b. In a separate thread, blind rules tests with the `blind-rules-tests` skill (`.claude/skills/blind-rules-tests/SKILL.md`): 20-30 tricky cards tested from card text and the rules only, without reading the card code; real bugs go to the rules-bugs thread.

### RULE-SET-STEP-4
4. AI data: one entry per card in `src/ai/cards/<set>.ts`; re-tag older cards that interact. Ice that gains subroutines when encountered (Starlit Knight) needs a `gainsOnEncounter` entry, or the Runner AI prices the run against the printed subroutines only.
   A Corp card that uses, needs or spends the Runner's tags gets a `tagUse` entry (`src/ai/cards/types.ts` TagUse, F119); the tag clock reads only that, never the `ifTagged` flag (`tests/tagUse.test.ts` pins today's set).

### RULE-SET-STEP-5
5. Startup/Standard legality and ban lists.

### RULE-SET-STEP-6
6. Make the AI use the new cards and identities: sample real NetrunnerDB decks (test-only), run `scripts/deck-playability.ts`, add one beta picker deck per new identity. Check optional "you may X now for Y later" prompts.

### RULE-SET-STEP-7
7. Balance with AI self-play, read in the final rounds with every set in: Corp 50 ± 5%.

### RULE-SET-RUN-STOPPERS: With the next set, the Corp's run stoppers
From project memory (2026-11-26). Jeff 2026-11-24: with the next set, move the Corp's five run-stopper one-offs in `src/ai/corp/rez.ts` (LEO Construction, Proprionegation, The Red Room, Perfect Recall, 36058) into card entries, like the Runner's A-move; expect more run stoppers in the set. Jeff 2026-11-30: brought forward into the Corp untangle (Part U8, on V4's approach field), not left for the next set.
Done in untangle U8 (2026-12-02): a new Corp card whose paid ability can stop a run at the approach adds a `stopper` entry (cost, effect, where; `CardAI.stopper` in `src/ai/cards/types.ts`) to its set file; a new cost kind with no step in `STOPPER_POLICY` (`src/ai/corp/rez.ts`) never fires until a brief gives it one.
