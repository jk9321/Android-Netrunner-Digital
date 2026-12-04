# CLAUDE.md

Android: Netrunner digital game (React + TypeScript + Vite, Cloudflare Worker hosting). Free and non-commercial; credit Null Signal Games (NSG) and NetrunnerDB. Public repo: github.com/jk9321/Android-Netrunner-Digital. Use the account name `jk9321` everywhere.

## Working style
- `RULE-COLLEAGUE` Act as a colleague, not a yes-man: push back when something looks wrong.
- `RULE-NO-LOCAL-CLONE` Jeff does not work from a local clone. Never tell him to run git commands or `git pull`; say "refresh the site".
- `RULE-NO-SECRETS` Never write secrets or tokens into the repo.
- `RULE-CITE-IDS` Every rule here and in `docs/ai-process.md`, `docs/reference.md` and `docs/new-card-set.md` has an id; its text lives only in its source file ("(summary)" marks a short line here for a rule kept in a doc). Briefs, plans, skills, hand-offs and memory cite the id, not the text (a brief's own bars and numbers stay in it); find a rule with `grep -rn RULE-<ID> CLAUDE.md docs/`. A new standing rule gets its id in its source file the day it is made, not only a memory line. Rule history: `docs/archive/rules-history.md`.

## Branches
- `RULE-SMALL-FIXES-MAIN` Small fixes and finished work go straight to `main` (no PR per fix), then merge `main` into `beta`. Main-only items and main-into-beta merges: `docs/reference.md`, `RULE-MAIN-BETA-MERGES`.
- `RULE-BETA-HOLDS-NEW` `beta` holds ALL new AI work and all new card sets. Jeff bug-tests it on the beta Cloudflare preview. Beta merges to `main` only when Jeff says so.
- `RULE-FEATURE-PREVIEW` Larger work Jeff will test first goes on a named feature branch; its preview is deployed by hand (Actions -> Deploy -> Run workflow with the branch name; URL `<branch>-android-netrunner-digital.jk9321.workers.dev`).
- `RULE-NO-CLAUDE-BRANCHES` Never push throwaway `claude/*` branches.
- `RULE-BRANCH-CLEANUP` Merged branches are deleted nightly by `.github/workflows/cleanup-branches.yml` (keeps main, beta, ai-batch-results, branches with an open PR or unmerged commits). Never ask Jeff to delete a merged branch; mention a branch only if it is abandoned or parked with unmerged work and needs his decision.
- `RULE-RESET-OLD-CLONES` Threads with clones from before 2026-10-23 must reset to current history, never push old history.

## Rules correctness
- `RULE-CITE-RULES-PDF` Check EVERY rules change against the comprehensive rules PDF and cite the rule number in the commit/test: `Netrunner/Resources/Rulebook/Null_Signal_Games_Netrunner_Comprehensive_Rules_v26.03.pdf` (project files, `/mnt/project-files/`).
- `RULE-RULES-BUGS` Rules bugs from playtesting: quote the rule first, then fix, then add a test.

## Commands
- `npm test` (vitest run), `npm run lint` (eslint), `npm run typecheck` (tsc --noEmit), `npm run build` (tsc && vite build), `npm run test:e2e` (Playwright smoke).
- `RULE-CHECKS-BEFORE-PUSH` CI (`.github/workflows/ci.yml`) runs typecheck, lint and test on main and beta. Run all three before pushing.
- `RULE-GATE` `.claude/hooks/gate-main-beta.mjs` blocks `git commit` on and `git push` to main/beta until `node .claude/hooks/fast-checks.mjs` passes (typecheck + lint + unit tests minus slow AI files, 25-40 s; a passed tree is stamped). Push as its own command, not after a checkout/merge in the same line. GitHub MCP file writes to main/beta are blocked: use git. Slow tests and e2e stay in CI. Don't work around the gate; fix what it reports.
- `RULE-CI-AFTER-PUSH` After every push to `main` or `beta`, check that push's CI run yourself (`.claude/hooks/ci-after-push.mjs` reminds you) and fix failures before finishing. Ignore `ai-batch-results` and other branch builds.
- `RULE-ENGINE-FUZZER` (summary) Engine fuzzer tiers, replays and new invariants: `docs/reference.md`.
- `RULE-CARD-DATA` Card data: `npm run sync-cards`. Ban lists: `node scripts/print-banlist.mjs`.
- `RULE-QUIET-OUTPUT` (summary) Default for every thread: `node scripts/quiet.mjs test [vitest args]`, `node scripts/quiet.mjs batch <run id> [--base <run id>]`, `node scripts/quiet.mjs run <name> -- <command>`; open the full log in `.quiet/` only when the UNUSUAL block points at something. Details: `docs/reference.md`.
- `RULE-TOOL-VERSIONS` (summary) Vite 8, vitest 5, eslint 10; why `vite-node` and `esbuild` are explicit devDependencies: `docs/reference.md`.
- `RULE-NO-MUTATE-AFTER-LEGALITY` Never mutate a game state after `isLegalAction`/`getLegalActions` (legality is cached per state in a WeakMap); tests edit a `structuredClone`.
- `RULE-INST-N` Don't change the `inst-N` instance numbering in `src/core/engine/gameState.ts`.

## AI work
- `RULE-AI-DIR-GUARD` Guard: `.claude/hooks/guard-ai-dir.mjs` (PreToolUse, `.claude/settings.json`) blocks Edit/Write and obvious shell writes under `src/ai/**` unless the git branch starts with `ai-`. Don't work around it; ask the coordinator for an ai-* branch thread.
- `RULE-AI-COORDINATOR` AI work goes through the AI Coordinator thread for spec and review; Opus threads implement; nothing merges to beta without its review. Models: `RULE-MODELS`.
- `RULE-READ-AI-PROCESS` **Read `docs/ai-process.md` first** if you touch `src/ai`, review or red-team AI or Multiplayer work, coordinate it, or launch an `ai-batch` or `ai-script` run (threads, how the AI changes, batches and measurement, review cutoff, adversarial review).
- `RULE-BATCH-QUEUE` (summary) Batch queue: start every `ai-batch`/`ai-script` workflow from ref `beta`; at most TWO runs queued per thread; a `GATE_VERSION` bump with any ordering change. Merged into `RULE-SLOT-GATE` (`docs/ai-process.md`).
- `RULE-BATCH-RESULTS-NOISE` Branch-build failures on `ai-batch-results` are harmless noise.

## Hand-off and review
- `RULE-HANDOFF` Any branch a coordinator (AI or Multiplayer) or reviewer will check: hand off with the `handoff` skill (`.claude/skills/handoff/SKILL.md`): fixed template, evidence generated by `evidence.mjs` (diff stat vs base, files vs the spec's allowed list, diff signals, real check output), deviations listed. A prose summary is not a hand-off.
- `RULE-REVIEW` Coordinators review with the `review` skill (`.claude/skills/review/SKILL.md`): re-run the evidence, read the raw diff against the spec, fact-check, verdict Approved/Changes needed for one full SHA. Merge only an approved SHA.
- `RULE-SPEC-FILES` Specs from coordinators name the allowed and forbidden files, so the evidence script can check them.
- `RULE-ADVERSARIAL` (summary) Red team on a spec before it is built, exploit hunt at each stage checkpoint, by a fresh thread: `docs/ai-process.md`.
- `RULE-REVIEW-CUTOFF` (summary) Review depth follows what a change can affect: full (red team + review) for AI logic and engine resolution, single review for a one-card script, CI plus self-check for tests, scripts, UI, docs and workflows: `docs/ai-process.md`.

## Multiplayer
- `RULE-MULTIPLAYER` Goes through the multiplayer coordinator thread (Opus, high effort) for spec and review. Per-player views live in `src/core/view.ts` and `src/ui`. The game server must be a separate Worker (Durable Objects disable preview URLs).

## Decks
- `RULE-MAIN-DECKS` `main` ships only the two official System Gateway starters (Syndicate, Catalyst) in `src/data/decks.ts`.
- `RULE-TEST-DECKS` Third-party decks (NSG samples, NetrunnerDB lists) are test-only in `src/data/testDecks/` and appear in the picker only on `beta` (`__ALL_DECKS__` in `vite.config.ts`). Never ship them on main without Jeff's permission.
- `RULE-BETA-PICKER` Beta picker shows one deck per identity; add one when you add an identity.
- `RULE-DECK-LEGALITY` Deck legality: `validateDeck` in `src/core/deckValidation.ts`; formats and ban lists in `src/core/formats.ts` (Casual/Startup/Standard; Eternal is out of scope).

## New card set process
- `RULE-READ-NEW-SET` Read `docs/new-card-set.md` before you plan, script, test or balance a new card set: when sets go in (set - round cycles after the Runner rework) and steps 0 to 7 (step 4: shared-fact marks, danger boards, AI red team before beta).

## UI
- `RULE-NO-SCANLINES` No scanlines and no dot grid, ever.
- `RULE-TAP-TO-INSPECT` Tap-to-inspect on touch devices only; mouse behaviour must not change with window width.
- `RULE-FONTS` Fonts have been bumped one step for eye strain; don't shrink them.

## Audits
- `RULE-AUDIT-CADENCE` An audit is due after every 2-3 AI merges to beta, before beta merges to main, and before a new set's balance step. Audits only report; fixes go to separate threads. Skill and reports: `docs/reference.md`, `RULE-AUDIT-SKILL`.

## Hosting
- `RULE-HOSTING` (summary) Only main and beta deploy by themselves (Cloudflare Workers Builds are off); deploy details, beta's separate storage, card art: `docs/reference.md`.
- `RULE-PROJECT-STATUS` Update `PROJECT_STATUS.md` when finishing notable work: one row at the END of its changelog, under about 300 characters; read only the section you need (old rows: `docs/archive/`, `RULE-MAIN-BETA-MERGES`).
- `RULE-AI-STATUS-SOURCE` AI state has ONE status source: the plan page "Corp AI rework: current plan" (https://claude.ai/artifact/DXPYCFJKJaPSvep8zfmoRk), kept by the AI Coordinator at every AI merge. `PROJECT_STATUS.md` keeps one dated line per AI merge (what, branch, review file); project memory keeps rules, thread ids and pointers, not the state. If they differ, the plan page wins.
