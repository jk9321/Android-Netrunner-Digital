# New card set process

Read it before you plan, script, test or balance a new card set. The card-script rules in step 3 also apply to any thread that scripts a card. Ids: `RULE-SET-WHEN`, `RULE-SET-STEP-0` to `RULE-SET-STEP-7` (step 3b is part of `RULE-SET-STEP-3`), `RULE-SET-RUN-STOPPERS`; cite the id (`CLAUDE.md`, `RULE-CITE-IDS`). History: `docs/archive/rules-history.md`.

## New card set process (Standard sets, newest first, on beta)
### RULE-SET-WHEN: When sets go in
After the Runner rework, SET - ROUND - SET - ROUND until all wanted cards are in. The next set is scripted on its own branch during a learned round and merges to beta only at a round boundary; then the baselines are re-run and the next round starts from the earlier learned numbers. Early-round win rates don't compare across card-pool changes; one or two final rounds with every set in give the real read. Then the level-ups (wider search, work budget, hold-count cap; Corp and Runner together), each followed by a short re-learn round.

### RULE-SET-STEP-0
0. Once, before the first new set: generic run/turn flags. Card-specific fields on RunState/CardScript (`meliesServer`, `shredArmed`, `redirectToHq`, ...) move to keyed flags/modifiers (`TurnFlag`, `CardModifiers`); new cards add keys, not fields. FULL review tier (engine). Card facts in one place is the Runner rework's stage R-A.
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
   Shared facts (Jeff 2026-12-04, after the Parhelion AI red team): mark each card against the game facts the AI reads elsewhere: points to win, an agenda's advancement requirement, clicks per turn, damage or costs added to a steal, access or trash, whether ice or a card stops or changes a run, and a cost or rez modifier. Each mark needs its AI reader fixed (grep the readers, `RULE-SEAM-READERS`), not only the card's entry, and one danger-board test per marked card: a set-up position where ignoring the card loses, asserting the AI's right call. Choice cards (Jeff 2026-12-06): one pinned-board test per card that gives the AI a choice (an optional prompt, a paid or triggered ability: Tsakhia, Poison Vial), a position where the use is clearly right, asserting the AI takes it.
   AI red team inside the set process (Jeff 2026-12-04, made a gate 12-06): before the set merges to beta, a fresh thread red-teams its AI entries and readers read-only (`RULE-ADVERSARIAL`), with step 6's usage count in hand; its serious findings are fixed or pinned before the merge, not after (the Parhelion one ran after beta: `/mnt/project-files/adversarial/2026-12-04-parhelion-ai/findings.md`).

### RULE-SET-STEP-5
5. Startup/Standard legality and ban lists.

### RULE-SET-STEP-6
6. Make the AI use the new cards and identities: sample real NetrunnerDB decks (test-only), run `scripts/deck-playability.ts`, add one beta picker deck per new identity. Check optional "you may X now for Y later" prompts.
   Usage count (Jeff 2026-12-06): the set's stress games report, per new card, how often the AI played or used it and how often its trigger came up (`scripts/card-usage.ts` counts plays, installs and rezzes only; add ability uses and the trigger for the new cards). Flag every card at zero with that trigger count: zero with the trigger common is an AI gap for step 4's red team; zero with the trigger rare (Poison Vial: the Runner seldom met rezzed ice) needs a pinned board instead.

### RULE-SET-STEP-7
7. Balance with AI self-play, read in the final rounds with every set in: Corp 50 ± 5%.

### RULE-SET-ART-CACHE: Card art cache
Once a set is live on main, run the Card art workflow (`.github/workflows/card-art.yml`): `warm` to cache the new set's art, then `fix` to refresh any cached image NetrunnerDB has changed (`scripts/card-art-cache.ts`).

### RULE-SET-RUN-STOPPERS: With the next set, the Corp's run stoppers
The Corp's run-stopper one-offs moved into card entries in untangle U8. A new Corp card whose paid ability can stop a run at the approach adds a `stopper` entry (cost, effect, where; `CardAI.stopper` in `src/ai/cards/types.ts`) to its set file; a new cost kind with no step in `STOPPER_POLICY` (`src/ai/corp/rez.ts`) never fires until a brief gives it one.
