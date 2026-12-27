# Reference detail

Detail for rules summarised in `CLAUDE.md`, plus the hand-off, review, coordinator, batch-queue, Multiplayer, deck and audit rules. Read a section when its subject comes up; cite the id (`CLAUDE.md`, `RULE-CITE-IDS`). History: `docs/archive/rules-history.md`.

## Tooling
### RULE-TOOL-VERSIONS: Tool versions
Vite 8 (Rolldown, oxc), @vitejs/plugin-react 6, vitest 5, eslint 10. `vite-node` 6 is an explicit devDependency: the AI batch scripts (`npx vite-node scripts/*.ts`) need it and vitest no longer bundles it; keep its major matched to vite's (vite-node 6 = vite 8). `esbuild` is an explicit devDependency for `scripts/load-order.mjs` (vite 8 no longer installs it).

Archived scripts: `scripts/archive/` (the scripts nothing live ran, archived 2026-12-03) was deleted 2026-12-05; git history keeps it. To bring one back: `git checkout e0f7f28cb7b0 -- scripts/archive/<path>` and move it to `scripts/` when a brief needs it again.

### RULE-ENGINE-FUZZER: Engine fuzzer
Engine fuzzer (random legal moves on every deck, Comprehensive Rules invariants checked after every action; checks in `scripts/engine-fuzz-check.ts`): tier 1 `tests/engineFuzz.test.ts` (fixed seeds, in `npm test`, gates CI); tier 2 `.github/workflows/engine-fuzz-nightly.yml` (one ~15 min job each night on beta, fresh seeds, failures uploaded as the `engine-fuzz-failures` artifact); tier 3 `.github/workflows/engine-fuzz-deep.yml` (run by hand with parallel jobs before each new set merges and before beta merges to main). Reproduce a failure with `npx vite-node scripts/engine-fuzz-replay.ts -- fail-<seed>.json`. A new invariant must pass tier 1 on day one; when it flags a state the rules allow, fix the check (cite the rule), not the engine.

### RULE-CARD-DATA: Card data
Card data: `npm run sync-cards`. Ban lists: `node scripts/print-banlist.mjs`.

## Quiet output
### RULE-QUIET-OUTPUT: Quiet output
`scripts/quiet.mjs` keeps long output out of the conversation: the full log goes to `.quiet/` (git-ignored), and you see a short summary with an UNUSUAL block. Open the full log only when the summary points at something.
- `node scripts/quiet.mjs test [vitest args]`: vitest run. Shows pass/fail counts, each failure with its first message lines, test count and run time next to the last run in this container, and flags skipped and todo tests, slow tests and files new since the last run, files that failed to load, unhandled errors, tests that wrote to stderr, warnings, and passed tests that made no `expect()` call (listed by `tests/setup.ts` when `QUIET_NO_ASSERT_FILE` is set). Log `.quiet/test.log`.
- `node scripts/quiet.mjs batch <run id> [--base <run id>] [--games N]`: reads an `ai-batch` summary (`results/<id>.txt` on `ai-batch-results`, fetched for you; a local file works too) in about ten lines: games against the expected count (the paired base, `--games`, or the last run of the same size), Corp win rate, the paired diff in SE, how games end, alarms. Flags missing games, crashed games, value loops, games with no winner, a paired diff or alarm outside 2 SE, a way of ending that moved 5 points or more against `--base`, and a Corp win rate outside 40-60%. An `ai-script` run id unpacks `scripts/<id>.tar.gz` into `.quiet/script-<id>/` and flags missing shards, shards that wrote to stderr, empty outputs and error lines; read it with the script's own summing script under `run`.
- `node scripts/quiet.mjs run <name> -- <command ...>`: any long script. Shows exit code, run time and line count next to the last run of that name, the lines that look like trouble (errors, warnings, NaN, timeouts, grouped and counted), and the last 12 lines. Log `.quiet/<name>.log`.
- The gate's `fast-checks.mjs` is already quiet; it is not wrapped.
- `.ignore` keeps `docs/batch-logs/`, `docs/archive/`, fixture JSON and script data out of Grep/Glob/`rg` searches; set Grep's `path` to that folder (or `rg --no-ignore`) to search them on purpose.

## Branches
### RULE-MAIN-BETA-MERGES: Main-only items and main-into-beta merges
"What's new" stays on main, never beta. A main-into-beta merge must NOT change beta's deck picker (keep beta's side). Compare main and beta by content (`git diff origin/main origin/beta --stat`, by folder), never by commit count. After each push of beta to main, run `node scripts/archive-logs.mjs` on main (moves `PROJECT_STATUS.md` changelog rows and `docs/ai-batch-log.md` rows older than two days to `docs/archive/<log>-YYYY-MM.md`), commit, then merge main into beta.

## Product decisions
### RULE-STOPS: Stop settings
ALL stops at every window every time; AUTO passes unless there is a real choice. The player decides. There is no NONE setting; the engine still accepts `'none'` for old saves. The online AUTO-stop tell is kept (anyone worried can turn AUTO off).

### RULE-BUG-REPORTS: Bug reports
Bug reports attach the full game, on main too (settled; do not re-raise). "Submit playtest game" is beta-only. A report that is not a bug: the thread replies on the issue and closes it after Jeff's OK.

### RULE-UI-BASE: UI base
UI work builds on Gemini's light UI.

## Hosting
### RULE-HOSTING: Hosting
- Cloudflare Worker serves static assets. GitHub Actions deploys it (`.github/workflows/deploy.yml`, wrangler, secrets CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID) after CI passes on a push to `main` (live: stackheap.run / android-netrunner-digital.jk9321.workers.dev) or `beta` (beta preview + game Workers). Cloudflare's own Workers Builds are off (they billed build minutes for every branch); no other branch deploys by itself. `beta` has its own preview (beta-android-netrunner-digital.jk9321.workers.dev) with separate localStorage, so decks don't carry over.
- Card art loads through the site Worker's R2 cache (`/api/art/<code>.jpg`, bucket `netrunner-card-art`, `worker/cardArt.ts`): served from R2, NetrunnerDB fetched only on a miss; never art in git. Card backs are our own. Upkeep: `RULE-SET-ART-CACHE` (`docs/new-card-set.md`).
- Optional accounts and deck sync (D1, Resend, Turnstile, Google and Discord): `docs/accounts.md`. Read it before a secret of the site Worker is saved in the dashboard.

## Audits
### RULE-AUDIT-SKILL: Audit skill and reports
- Code audits use the `code-audit` skill (`.claude/skills/code-audit/SKILL.md`): focused (one area, a new set, an MP chunk, an AI item, a branch before merge) or full (tech-debt sprawl and drift). AI fixes go via the AI Coordinator. Reports, findings.json and metrics go to `/mnt/project-files/audits/`; each audit compares with the previous one.
- When one is due: `RULE-AUDIT-CADENCE` below.
- `RULE-AUDIT-CADENCE` An audit is due after every 2-3 AI merges to beta, before beta merges to main, and before a new set's balance step. Audits only report; fixes go to separate threads. Skill and reports: `RULE-AUDIT-SKILL` above.

## AI coordinator and batch queue
- `RULE-AI-COORDINATOR` AI work goes through the AI Coordinator thread for spec and review; Opus threads implement; nothing merges to beta without its review. Models: `RULE-MODELS`.
- `RULE-BATCH-QUEUE` (summary) Batch queue: start every `ai-batch`/`ai-script` workflow from ref `beta`; at most TWO runs queued per thread; a `GATE_VERSION` bump with any ordering change. Merged into `RULE-SLOT-GATE` (`docs/ai/batches.md`).
- `RULE-BATCH-RESULTS-NOISE` Branch-build failures on `ai-batch-results` are harmless noise.

## Hand-off and review
- `RULE-HANDOFF` Any branch a coordinator (AI or Multiplayer) or reviewer will check: hand off with the `handoff` skill (`.claude/skills/handoff/SKILL.md`): fixed template, evidence generated by `evidence.mjs` (diff stat vs base, files vs the spec's allowed list, diff signals, real check output), deviations listed. A prose summary is not a hand-off.
- `RULE-REVIEW` Coordinators review with the `review` skill (`.claude/skills/review/SKILL.md`): re-run the evidence, read the raw diff against the spec, fact-check, verdict Approved/Changes needed for one full SHA. Merge only an approved SHA.
- `RULE-SPEC-FILES` Specs from coordinators name the allowed and forbidden files, so the evidence script can check them.
- `RULE-ADVERSARIAL` (summary) Red team on a spec before it is built, exploit hunt at each stage checkpoint, by a fresh thread: `docs/ai/review.md`.
- `RULE-REVIEW-CUTOFF` (summary) Review depth follows what a change can affect: full (red team + review) for AI logic and engine resolution, single review for a one-card script, CI plus self-check for tests, scripts, UI, docs and workflows: `docs/ai/review.md`.

## Multiplayer
- `RULE-MULTIPLAYER` Goes through the multiplayer coordinator thread (Opus, high effort) for spec and review. Per-player views live in `src/core/view.ts` and `src/ui`. The game server must be a separate Worker (Durable Objects disable preview URLs).

## Decks
- `RULE-MAIN-DECKS` `main` ships only the two official System Gateway starters (Syndicate, Catalyst) in `src/data/decks.ts`.
- `RULE-TEST-DECKS` Third-party decks (NSG samples, NetrunnerDB lists) are test-only in `src/data/testDecks/` and appear in the picker only on `beta` (`__ALL_DECKS__` in `vite.config.ts`). Never ship them on main without Jeff's permission.
- `RULE-BETA-PICKER` Beta picker shows the whole Standard and Startup test pools (`standardPool.ts`, `startupPool.ts`) and one deck for each identity the Standard pool lacks (`BETA_OTHER_DECK_IDS`), sorted by faction and identity; add one when you add an identity. Lists over 6 decks a side get filters (`needsFilters`); main's two starters get none. The site opens on the ways to play alone (`OpeningChoices`, first load only: not after a game or on an invite link); then the chosen decks (`DeckSlot`) sit above the lists, and on phones they pick which side's list shows, with Start fixed below.
- `RULE-STARTUP-POOL` The Startup test pool (`src/data/testDecks/startupPool.ts`, ids `su-`) plays Startup v Startup only, never mixed with the Standard pool in one run. Beta's deck picker lists it, tagged "Startup test deck". Every result names its pool. Refresh it after a Startup rotation or ban list: steps at the top of that file.
- `RULE-DECK-LEGALITY` Deck legality: `validateDeck` in `src/core/deckValidation.ts`; formats and ban lists in `src/core/formats.ts` (Casual/Startup/Standard; Eternal is out of scope).
