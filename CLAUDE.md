# CLAUDE.md

Android: Netrunner digital game (React + TypeScript + Vite, Cloudflare Worker hosting). Free and non-commercial; credit Null Signal Games (NSG) and NetrunnerDB. Public repo: github.com/jk9321/Android-Netrunner-Digital. Use the account name `jk9321` everywhere.

## Working style
- `RULE-COLLEAGUE` Act as a colleague, not a yes-man: push back when something looks wrong.
- `RULE-NO-LOCAL-CLONE` Jeff does not work from a local clone. Never tell him to run git commands or `git pull`; say "refresh the site".
- `RULE-NO-SECRETS` Never write secrets or tokens into the repo.
- `RULE-CITE-IDS` Every rule here and in `docs/ai/*.md`, `docs/reference.md` and `docs/new-card-set.md` has an id; its text lives only in its source file ("(summary)" marks a short line here for a rule kept in a doc). Briefs, plans, skills, hand-offs and memory cite the id, not the text (a brief's own bars and numbers stay in it); find a rule with `grep -rn RULE-<ID> CLAUDE.md docs/`. A correction from Jeff is first an open item on the "corrections to settle" list (one memory note); the coordinator brings it back to him within a day with our view, and only a settled one goes into its rule file with an id, the day it is settled; meanwhile a brief may carry it as an instruction for that job only. Rule history: `docs/archive/rules-history.md`.

## Branches
- `RULE-SMALL-FIXES-MAIN` Small fixes and finished work go straight to `main` (no PR per fix), then merge `main` into `beta`. Main-only items and main-into-beta merges: `docs/reference.md`, `RULE-MAIN-BETA-MERGES`.
- `RULE-BETA-HOLDS-NEW` `beta` holds ALL new AI work and all new card sets. Jeff bug-tests it on the beta Cloudflare preview. Beta merges to `main` only when Jeff says so.
- `RULE-FEATURE-PREVIEW` Larger work Jeff will test first goes on a named feature branch; its preview is deployed by hand (Actions -> Deploy -> Run workflow with the branch name; URL `<branch>-android-netrunner-digital.jk9321.workers.dev`).
- `RULE-NO-CLAUDE-BRANCHES` Never push throwaway `claude/*` branches.
- `RULE-BRANCH-CLEANUP` `.github/workflows/cleanup-branches.yml` runs nightly: it deletes merged branches (by ancestry or content) and archives as tag `archive/<name>` then deletes unmerged branches with no commit for 7 days (keeps main, beta, ai-batch-results, open PRs and `KEEP_UNMERGED`). Never ask Jeff to delete a branch; to park one longer, add it to `KEEP_UNMERGED` and tell him.
- `RULE-RESET-OLD-CLONES` Threads with clones from before 2026-10-23 must reset to current history, never push old history.

## Rules correctness
- `RULE-CITE-RULES-PDF` Check EVERY rules change against the comprehensive rules PDF and cite the rule number in the commit/test: `Netrunner/Resources/Rulebook/Null_Signal_Games_Netrunner_Comprehensive_Rules_v26.03.pdf` (project files, `/mnt/project-files/`).
- `RULE-RULES-BUGS` Rules bugs from playtesting: quote the rule first, then fix, then add a test.

## Commands
- `npm test` (vitest run), `npm run lint` (eslint), `npm run typecheck` (tsc --noEmit), `npm run build` (tsc && vite build), `npm run test:e2e` (Playwright smoke).
- `RULE-CHECKS-BEFORE-PUSH` CI (`.github/workflows/ci.yml`) runs typecheck, lint and test on main and beta. Run all three before pushing, and before adding a helper check `docs/code-map.md` and grep `src/` for one that already does the job (by name and by what it computes) and reuse it; reviewers ask for reuse when one exists. Code comments state current behavior and invariants and may cite `RULE-` ids; finding, review and tracker ids (F199, R-235, S1) and change history go in commit messages.
- `RULE-FIND-USES` Before a peel, a move or a duplicate hunt in `src/ai`, list a symbol's uses with `node scripts/uses.mjs [<path>:]<name>` (the compiler's find-references, not grep) and read the file's entry in `docs/ai-code-map.md` (generated: each file's exports, importers and registry owners). After changing an export, an import or a doc comment under `src/ai`, run `node scripts/ai-code-map.mjs` (`tests/aiCodeMap.test.ts` fails on a stale map; on a merge conflict in it, regenerate).
- `RULE-GATE` `.claude/hooks/gate-main-beta.mjs` blocks `git commit` on and `git push` to main/beta until `node .claude/hooks/fast-checks.mjs` passes (typecheck + lint + unit tests minus slow AI files, 25-40 s; a passed tree is stamped). Push as its own command, not after a checkout/merge in the same line. GitHub MCP file writes to main/beta are blocked: use git. Slow tests and e2e stay in CI. Don't work around the gate; fix what it reports.
- `RULE-CI-AFTER-PUSH` After every push to `main` or `beta`, check that push's CI run yourself (`.claude/hooks/ci-after-push.mjs` reminds you) and fix failures before finishing. Ignore `ai-batch-results` and other branch builds.
- `RULE-ENGINE-FUZZER` (summary) Engine fuzzer tiers, replays and new invariants: `docs/reference.md`.
- `RULE-CARD-DATA` Card data: `npm run sync-cards`. Ban lists: `node scripts/print-banlist.mjs`.
- `RULE-QUIET-OUTPUT` (summary) Default for every thread: `node scripts/quiet.mjs test [vitest args]`, `node scripts/quiet.mjs batch <run id> [--base <run id>]`, `node scripts/quiet.mjs run <name> -- <command>`; open the full log in `.quiet/` only when the UNUSUAL block points at something. Details: `docs/reference.md`.
- `RULE-TOOL-VERSIONS` (summary) Vite 8, vitest 5, eslint 10; why `vite-node` and `esbuild` are explicit devDependencies: `docs/reference.md`.
- `RULE-NO-MUTATE-AFTER-LEGALITY` Never mutate a game state after `isLegalAction`/`getLegalActions` (legality is cached per state in a WeakMap); tests edit a `structuredClone`.
- `RULE-INST-N` Don't change the `inst-N` instance numbering in `src/core/engine/gameState.ts`.

## Read for your job
Load only what your job needs; every rule keeps its id wherever it lives.
- `RULE-READ-AI-PROCESS` Before you touch `src/ai`, review or red-team AI or Multiplayer work, coordinate it, or launch an `ai-batch`, `ai-script` or `ai-learn` run, read the `docs/ai/` files for your job (router: `docs/ai-process.md`): builder `core.md`; batch, recount or measurement `batches.md`; reviewer or red team `review.md` (plus `core.md` for AI logic); coordinator all four (`coordinating.md` first).
- `RULE-READ-NEW-SET` Read `docs/new-card-set.md` before you plan, script, test or balance a new card set: when sets go in (set - round cycles after the Runner rework) and steps 0 to 7 (step 4: shared-fact marks, danger boards, AI red team before beta).
- Hand-off, review, AI coordinator, batch queue, decks, Multiplayer, audits: `docs/reference.md` (sections of those names).

## AI work
- `RULE-AI-DIR-GUARD` Guard: `.claude/hooks/guard-ai-dir.mjs` (PreToolUse, `.claude/settings.json`) blocks Edit/Write and obvious shell writes under `src/ai/**` unless the git branch starts with `ai-`. Don't work around it; ask the coordinator for an ai-* branch thread.

## UI
- `RULE-NO-SCANLINES` No scanlines and no dot grid, ever.
- `RULE-TAP-TO-INSPECT` Tap-to-inspect on touch devices only; mouse behaviour must not change with window width.
- `RULE-FONTS` Fonts have been bumped one step for eye strain; don't shrink them.
- `RULE-FX-PERF` Animations move only opacity and transform; a glow is a static box-shadow on an overlay or pseudo-element whose opacity animates; FX nodes inside boards are position absolute. `tests/fxPerf.test.ts` checks the keyframes (its list of exceptions only shrinks).

## Hosting
- `RULE-HOSTING` (summary) Only main and beta deploy by themselves (Cloudflare Workers Builds are off); deploy details, beta's separate storage, card art: `docs/reference.md`.
- `RULE-PROJECT-STATUS` Update `PROJECT_STATUS.md` when finishing notable work: one row at the END of its changelog, under about 300 characters; read only the section you need (old rows: `docs/archive/`, `RULE-MAIN-BETA-MERGES`).
- `RULE-AI-STATUS-SOURCE` AI state has ONE status source: the plan page "Corp AI rework: current plan" (https://claude.ai/artifact/DXPYCFJKJaPSvep8zfmoRk), kept by the AI Coordinator at every AI merge. `PROJECT_STATUS.md` keeps one dated line per AI merge (what, branch, review file); project memory keeps rules, thread ids and pointers, not the state. If they differ, the plan page wins.
