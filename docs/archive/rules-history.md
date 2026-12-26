# Rules history

Rule text as it stood on main 837112e (2026-12-03), before the instruction trim (cleanup lane 5), kept verbatim for every rule whose text was shortened or moved. Keyed by rule id; the live rule is in the file named. Dates, the incidents behind a rule, trial notes and replaced versions live here, not in the live text. Later history goes under the same id.

## RULE-AI-COORDINATOR (was in `CLAUDE.md`; live in `CLAUDE.md`)

- `RULE-AI-COORDINATOR` Goes through the "AI Coordinator" thread for spec and review. Opus threads implement. Nothing merges to beta without its review. Models: the AI coordinators run on Opus at high effort; which model runs which thread, and the two jobs Fable does, are in `RULE-MODELS` (docs/ai-process.md).

## RULE-AI-STATUS-SOURCE (was in `CLAUDE.md`; live in `CLAUDE.md`)

- `RULE-AI-STATUS-SOURCE` AI state has ONE status source (Jeff 2026-11-16): the plan page "Corp AI rework: current plan" (https://claude.ai/artifact/DXPYCFJKJaPSvep8zfmoRk), kept by the AI Coordinator at every AI merge. `PROJECT_STATUS.md` keeps one dated line per AI merge (what, branch, review file) and points there for the state; project memory keeps rules, thread ids and pointers, not a second copy of the state. If they differ, the plan page wins.

## RULE-AUDIT-CADENCE (was in `CLAUDE.md`; live in `CLAUDE.md`)

- `RULE-AUDIT-CADENCE` One is due after every 2-3 AI merges to beta, before beta merges to main, and before a new set's balance step. Audits only report; fixes go to separate threads. Which skill, where reports go: `docs/reference.md`, Audits.

## RULE-BATCH-QUEUE (was in `CLAUDE.md`; live in `CLAUDE.md`)

- `RULE-BATCH-QUEUE` Batch queue (every thread that launches an `ai-batch` or `ai-script` run; slot gate details in `docs/ai-process.md`): Always start the workflow from `beta` (workflow ref `beta`, the commit to test in the `ref` input), since a run started from an older branch's copy of the workflow has no gate. Queue discipline (2026-11-16, after the queue reached ten waiting runs): a thread keeps at most TWO runs in the queue at a time, waiting or running, and launches its next one when one of its own starts its shards; a script that will take over 30 minutes says so in its label; before launching, look at what is already waiting. A change to the gate's ordering rule raises `GATE_VERSION` in `.github/scripts/batch-slot.cjs` and keeps the old rule for runs on older gates (two waiting runs on different rules can otherwise each put the other first and neither starts).

## RULE-BRANCH-CLEANUP (was in `CLAUDE.md`; live in `CLAUDE.md`)

- `RULE-BRANCH-CLEANUP` Merged branches are deleted automatically by the nightly `.github/workflows/cleanup-branches.yml` (09:17 UTC; keeps main, beta, ai-batch-results, branches with an open PR or unmerged commits). Do NOT ask Jeff to delete a merged branch. Mention a branch only if it is abandoned or parked with unmerged work and needs his decision.

## RULE-CI-AFTER-PUSH (was in `CLAUDE.md`; live in `CLAUDE.md`)

- `RULE-CI-AFTER-PUSH` After every push to `main` or `beta`, check that push's CI run yourself (a PostToolUse hook, `.claude/hooks/ci-after-push.mjs`, reminds you) and fix failures before finishing; don't wait for Jeff to report them. Ignore `ai-batch-results` and other branch builds.

## RULE-CITE-IDS (was in `CLAUDE.md`; live in `CLAUDE.md`)

- `RULE-CITE-IDS` Rule ids (Jeff 2026-11-26): every rule here and in `docs/ai-process.md`, `docs/reference.md` and `docs/new-card-set.md` has an id. A rule's text lives only in its source file; "(summary)" marks a line here that shortens a rule whose full text is in a doc. Briefs, plans, skills, hand-offs and memory cite the id instead of copying the rule (a brief's own pass bars and numbers stay in the brief); find a rule with one search (`grep -rn RULE-<ID> CLAUDE.md docs/`). A new standing rule gets its id in its source file the day it is made, not only a memory line.

## RULE-GATE (was in `CLAUDE.md`; live in `CLAUDE.md`)

- `RULE-GATE` Gate: `.claude/hooks/gate-main-beta.mjs` (PreToolUse) blocks `git commit` on main/beta and `git push` to main/beta until `node .claude/hooks/fast-checks.mjs` passes (typecheck + lint + unit tests minus the slow AI files, 25-40 s; a passed tree is stamped so the push after a commit doesn't re-run). Push as its own command, not after a checkout/merge in the same line. GitHub MCP file writes to main/beta are blocked: use git. The slow tests and e2e stay in CI. Don't work around the gate; fix what it reports.

## RULE-MULTIPLAYER (was in `CLAUDE.md`; live in `CLAUDE.md`)

- `RULE-MULTIPLAYER` Goes through the multiplayer coordinator thread for spec and review; it runs on Opus at high effort, like the AI coordinators (Jeff 2026-11-26). Per-player views live in `src/core/view.ts` and `src/ui`. The game server must be a separate Worker (Durable Objects disable preview URLs).

## RULE-READ-AI-PROCESS (was in `CLAUDE.md`; live in `CLAUDE.md`)

- `RULE-READ-AI-PROCESS` **Read `docs/ai-process.md` first** if you touch `src/ai`, review or red-team AI or Multiplayer work, coordinate it, or launch an `ai-batch` or `ai-script` run. It holds the AI rules verbatim: thread economy, goal and win rate, counted decisions, one owner per quantity, seam readers, replace don't stack and Stage D, the tuning ladder, switches, per-card data, batches, measurement scripts, batch sizes and the slot gate, bar before the batch, override check, pins, human-game fixtures, review cutoff, and adversarial review.

## RULE-ADVERSARIAL (was in `docs/ai-process.md`; live in `docs/ai/review.md`)

### RULE-ADVERSARIAL: Adversarial review
Adversarial review (Jeff 2026-11-15; starts with the Stage C checkpoint). Two passes by a fresh thread that did not write or build the work, started by the project coordinator at the AI or Multiplayer Coordinator's request. (1) Red team on a spec or brief before it is built: "why will this fail, what does it break, what does it assume that is not true"; it reads the spec and the code, not the author's reasoning. (2) Exploit hunt at each stage checkpoint: an agent plays against the AI on purpose (or, for multiplayer, against the server) looking for repeatable exploits a person could use, and is given the list of known-failing pins so it reports new holes, not known ones. One round only: the adversary writes numbered findings to `/mnt/project-files/adversarial/<date>-<name>/findings.md`; the author or builder answers each in writing in the same file (fixed, with the commit; or disagreed, with the reason); open disputes go to the coordinator, who rules or takes them to Jeff. Jeff's checkpoint shows the findings, the fixes, and only the unresolved disputes. An exploit that is real becomes a scenario pin (known-failing if its fix waits for a later stage). The adversary changes no code, and its findings are leads until reproduced (a state, a test or a replay). Keep it light (Jeff): "nothing serious" is a valid result; each finding is marked serious (a repeatable exploit, or a flaw that would change what is built) or minor, and only serious ones need the builder's reply; the exploit hunter reads code and sets up positions and local games, and launches no batch of its own; a real exploit goes through the tuning ladder's trace and is fixed in its Stage D item, pinned meanwhile. From R-C2, R-D and the Corp untangle on, a red team also asks (Jeff 2026-11-28): "Does this step survive TD plus search, as a feature, a move-ordering prior, a fast rollout policy or an exact tactical check? If not, give it a light touch or a pin rather than a full build." Before a brief goes to red team (Jeff 2026-12-02, after four briefs died there on a cause their boards did not show), its author replays one or two of the boards it names on current beta and confirms the named cause drives them; the red team still runs on every brief that passes.
- 2026-12-14 (Jeff, support-card builds): "don't build what a level-up replaces" narrowed: park only what the level-up fixes by itself; a card the search or net can't even see gets its fix now or a named follow-up build.

## RULE-AI-TIME (was in `docs/ai-process.md`; live in `docs/ai/core.md`)

### RULE-AI-TIME: Decision time
From project memory (2026-11-26). Small decision-time increases are OK for better play; egregious ones are not (Jeff 2026-11-08: "I don't want to make the corp too much slower if we can help it, but I also want it to be strong"). Time is a price, not a hard cap (Jeff 2026-11-28: "I don't know that anything is a hard cap right now, but we have to be getting something worthwhile for speed. For example our larger samples will likely slow us down but also bring large gains"): a time bar in a brief says what the time buys (strength, an owner, a fix) and a cost is read against that; a cost that buys nothing (a play-identical structure step that is slower) still goes to the coordinator with its seconds.

## RULE-BAR-BEFORE-BATCH (was in `docs/ai-process.md`; live in `docs/ai/batches.md`)

### RULE-BAR-BEFORE-BATCH: Bar before the batch
Bar before the batch (Jeff 2026-11-12): before an experiment batch is launched, the spec (or a file in `/mnt/project-files/netrunner-ai/redesign/bars/`) states the expected behaviour change and what counts as pass, fail, borderline and stop, including the behaviour numbers (not only win rate). Every arm reports its local fire count (decisions changed per game) before it gets a batch; an arm that barely fires gets a note, not a batch. Keep tests (Jeff 2026-12-02, both sides): a cleanup or one-owner fix not claiming strength is kept if its paired mean is at least -0.5 point with no named read past 2 SE the wrong way; a new lever or anything claiming strength keeps mean - 2 SE >= -1 (at g6 that bar fails a neutral change about 3 times in 4). Each stage checkpoint's g10 base-to-tip pair must not be worse than -1 point at 2 SE for either side; a failure there is traced to the merged step that carries it.
- 2026-12-14 (Jeff: "not maintaining status quo. which is a pathetic 35% win rate"): strength and card-use builds finish at a measured gain, not at no loss; within noise merges only as groundwork and the loop continues. Same day 14:11Z: no per-build win-rate batch; behaviour tests per build, one combined batch for the gain.

## RULE-BASELINES (was in `docs/ai-process.md`; live in `docs/ai/batches.md`)

### RULE-BASELINES: Baselines
From project memory (2026-11-26). A base is keyed by the CONTENT of `src/ai`, `src/core` and `src/data`. Re-run the g1 base after every play-changing change on beta. A g3 pair needs a g3 base on its own tree, and a g10 pair needs a fresh g10 base. An "expect identical" g1 compares the `deals.json` turn records (`cr`, `sc`), not only the winners. Self-play shares value caches between the two AIs, so a head-to-head cell is read against a null cell of the same commit, never against a plain g1. The current bases are listed in project memory (MEMORY.md, AI, BASELINES). Shared base (Jeff 2026-11-30, untangle plan rev 2 R2.6): two play-changing parts in disjoint layers may be measured against one base, if disjointness is shown from both briefs' seam-reader and file lists, each passes its own bars against that base, and one combined pair after both merges is read with both parts' bars; a combined result outside the noise of the sum reverts the later part, which is then measured alone.

## RULE-BATCH-LOG-MARKERS (was in `docs/ai-process.md`; live in `docs/ai/batches.md`)

### RULE-BATCH-LOG-MARKERS: Batch log after a merge
From project memory (2026-11-26). After merging beta, check `docs/ai-batch-log.md` for conflict markers.

## RULE-BATCH-SIZES (was in `docs/ai-process.md`; live in `docs/ai/batches.md`)

### RULE-BATCH-SIZES: Batch sizes
Batch sizes (Jeff 2026-11-07: the repo runs at most 20 Actions jobs at once, a full batch is ~600 runner-minutes): "expect identical" checks use `games=1` (any difference shows); win-rate tests start at `games=3` and top up to 10 (`game_from=3`, `add_run`) only when the result is within about 2 SE of the gate. Launch at most 2-3 batches at a time.

## RULE-BATCH-WAITS (was in `docs/ai-process.md`; live in `docs/ai/batches.md`)

### RULE-BATCH-WAITS: Thread economy (2), batch waits
(2) Batch waits: the first check is scheduled at the run's expected finish, counted from when its shards start (a 16-runner batch: g1 +15 min, g3 +30, g10 +55; a wide 36-runner batch, as its slot log says (Jeff 2026-11-30, faster runs, check sooner): g1 +8, g3 +15, g10 +30; an ai-script run +10), and not before; after that, every 5 minutes until it is done. While a run is still queued (Jeff 2026-11-25: a check of a waiting run learns nothing and re-reads the whole thread): each scheduled check first looks whether the run's shards have started; if they have not, the next check is scheduled for when the runs ahead of it should finish, not at the fixed interval; once it is running, the times above apply. Never oversleep: a check is always scheduled when a run is launched, and a finished run is read and acted on in the turn that sees it, so no result sits for hours.

## RULE-CLAUDE-PLAYTESTS (was in `docs/ai-process.md`; live in `docs/ai/coordinating.md`)

### RULE-CLAUDE-PLAYTESTS: Claude playtests
From project memory (2026-11-26). Jeff 2026-11-12: Claude playtests against the AI after merge groups (occasional rounds after merges, with Jeff's standing OK). Notes and harness: `/mnt/project-files/netrunner-ai/playtests/`.

## RULE-COUNTED-DECISIONS (was in `docs/ai-process.md`; live in `docs/ai/core.md`)

### RULE-COUNTED-DECISIONS: Counted decisions
Counted decisions (Jeff 2026-11-10; reworded by Jeff 2026-11-24): a decision made by counting (`plan.scoreNow`, `plan.scoreInTwo`, and the ones that follow) is fixed FIRST by changing an INPUT to its count (what holds a server, the Runner's capability, the reserve). A bonus or penalty term is never the first attempt. Where no input can carry the fix, a bonus may be the answer, on three conditions: the spec says which inputs were tried, or why none can carry it; the bonus lives inside the quantity's ONE owning function (the single place that quantity is computed, `docs/ai-priced-quantities.md`), never in a caller or a second file; and the registry row of that owner lists it as a term. A bonus goes through the same steps as any other change: it is counted on recorded games first, with the reading rule written before the numbers, and it passes adversarial review. After each counted decision ships, delete the value terms it made redundant, so the levers stay few and visible.

## RULE-CYCLE-COORDINATORS (was in `docs/ai-process.md`; live in `docs/ai/coordinating.md`)

### RULE-CYCLE-COORDINATORS: Cycle AI coordinators
From project memory (2026-11-26). Jeff 2026-11-24, Runner and Corp side: cycle the AI coordinators where it makes sense. A fresh coordinator starts at a stage boundary, or when the thread runs long, from one short current hand-off file; no long threads doing secretary work. A hand-off file is current, not a diary: replace lines rather than adding to them.

## RULE-ENGINE-CHANGE-NOTICE (was in `docs/ai-process.md`; live in `docs/ai/core.md`)

### RULE-ENGINE-CHANGE-NOTICE: Engine changes that move self-play
From project memory (2026-11-26; standing request 2026-11-17). Before pushing an engine change to beta that could change self-play, message the AI Coordinator thread, so it can start a new batch base sooner.

## RULE-GEMINI-OFFERS (was in `docs/ai-process.md`; live in `docs/ai/coordinating.md`)

### RULE-GEMINI-OFFERS: Offer Gemini tasks
From project memory (2026-11-26). Jeff 2026-11-23: Jeff's Gemini is often idle. Offer, in one line and without being asked, small, no-merge, own-branch tasks (count scripts, repros, failing tests, draft specs) that are long and easy to check. Write the `HANDOFF.md` (like `docs/gemini-prep/HANDOFF.md`) only after Jeff says he will give the task to Gemini.

## RULE-GOAL-WIN-RATE (was in `docs/ai-process.md`; live in `docs/ai/core.md`)

### RULE-GOAL-WIN-RATE: Goal and win rate
Goal is playing strength, not matching Jeff's moves. Corp win rate should sit around 50 ± 5%.

## RULE-HIDDEN-INFO (was in `docs/ai-process.md`; live in `docs/ai/core.md`)

### RULE-HIDDEN-INFO: Difficulty and hidden information
From project memory (2026-11-26). Hard difficulty is OFF. Normal AIs never see their own draws or hidden cards (the Corp's unseen cards, the stack's order, the Runner's future draws); they may know both full deck lists.

## RULE-HUMAN-FIXTURES (was in `docs/ai-process.md`; live in `docs/ai/core.md`)

### RULE-HUMAN-FIXTURES: Human-game fixtures
Human-games fixtures: `tests/fixtures/human-games/report-N.json` (decode bug reports with `scripts/bug-report-state.mjs`); score with `npx vite-node scripts/human-agreement.ts`.

## RULE-JEFF-TEST-GAMES (was in `docs/ai-process.md`; live in `docs/ai/coordinating.md`)

### RULE-JEFF-TEST-GAMES: Jeff's test games
From project memory (2026-11-26). Jeff 2026-11-24: he plays again only after a substantial change. Don't ask him after every merge; say clearly when a merge is worth a test game and what to look for.

## RULE-LAUNCH-CHECK (was in `docs/ai-process.md`; live in `docs/ai/batches.md`)

### RULE-LAUNCH-CHECK: Before a launch, and long legs
From project memory (2026-11-26). Before any `ai-script` or `ai-batch` launch, run the exact script with the exact ARGS for one shard locally for about a minute, on the commit the run will use (every tree built, the first records written); this is a start-up check, not the count, and local runs are not used to get ahead of the queue (Jeff 2026-11-19). The cloud container can restart mid-thread and kill local runs: any leg over about 10 minutes goes on CI (`ai-script`); CI outputs land on branch `ai-batch-results` (`scripts/<run>.tar.gz`, `results/<run>.*`).

## RULE-MEASUREMENT-SCRIPTS (was in `docs/ai-process.md`; live in `docs/ai/batches.md`)

### RULE-MEASUREMENT-SCRIPTS: Measurement scripts on Actions
Measurement scripts on Actions (Jeff 2026-11-15): slow local runs (side-by-side on recorded states, leave-one-out, fire counts) go on `.github/workflows/ai-script.yml` instead of a container (Jeff 2026-11-30, with the 40-job room: anything that would run more than a few minutes locally, such as a multi-deal check, a no-move-change lockstep or a local count, goes to Actions as a wide run, split 256; the container keeps unit tests and single-board traces): it runs `scripts/<script>.ts` on 16 runners x 4 processes, each with `SHARD=<k>/64`, `ARGS` and `OUT_DIR`; the `out` artifact holds every shard's stdout and files. The script splits its own work by SHARD and has a summing step. It shares the 40-job limit (GitHub Pro, 2026-11-30; 20 before) with batches: two runs fit side by side, and schedule the check when you launch it. Check times: a run usually finishes in 7 to 30 minutes (much faster than the same script in a container), so first check at +10 minutes, then every 5 minutes until it is done; do not use the batch check times for it.

## RULE-MODELS (was in `docs/ai-process.md`; live in `docs/ai/coordinating.md`)

### RULE-MODELS: Thread economy (4), models
(4) Models: Sonnet, sparingly, for mechanical threads that need little judgment (CI checks, batch polling and logging, a recount against a written list, a small contained fix); AI logic and rules work stay on Opus. No Haiku. The AI coordinators run on Opus at high effort (Jeff 2026-11-25). **Fable (Jeff 2026-11-27 04:45Z, narrowed because it used too much quota):** Fable does only two jobs, so that it stays in the process at the advisory and planning level: (a) the audit at each stage checkpoint, and (b) the first draft of each big stage plan (Runner side: R-C1, R-C2, R-D; Corp side: the Corp strength plan when it comes). For (b) the coordinator asks the project coordinator for a short, one-job "draft the plan" Fable thread, which reads the hand-off and the counts named, writes the draft, and finishes; the coordinator reviews it, a red team checks it (`RULE-ADVERSARIAL`), and the coordinator rules. Everything else is Opus: red teams and exploit hunts, plan and brief revisions (rev 1, rev 2 and on), briefs for fixes, and the short review a coordinator starts before a hard ruling. A request for a thread names its model. Fable quota fallback (Jeff 2026-11-26 05:26Z): if Fable usage runs out, start or roll every Fable thread on Opus instead and keep going until Opus quota is out too; then Jeff upgrades his subscription. History: Jeff 2026-11-25 gave Fable red teams, stage design briefs and hard-ruling reviews; Jeff 2026-11-26 23:58Z added drafting every plan and brief; both are replaced by the 2026-11-27 rule above.

## RULE-NUMBERS-SWITCHES (was in `docs/ai-process.md`; live in `docs/ai/core.md`)

### RULE-NUMBERS-SWITCHES: Numbers and switches
Numbers and switches (Jeff 2026-11-24, replaces "no flat tuned numbers, no permanent switches"): no hand-picked numbers. Every number the AI uses is either worked out from the game state (a count, a card's printed value, a rate measured on recorded games with its source named) or declared as a learnable setting: named, kept in one place, given a placeholder value, and owned by the learned rounds, which set it. A placeholder is set once, from a written reason (where the value comes from), and is never adjusted for win rate before the learned rounds: there is no hand tuning pass (Jeff 2026-11-19). A new learnable setting says in its spec why the game state cannot give the number. A switch is temporary: it is fine while a change is being built or measured, and where it is declared it says when it is removed (the merge or the stage). No switch is permanent. An override kept because deleting it cost strength is a learned-round debt (Jeff 2026-11-30): its tracker row names the value it covers for, and it keeps its off switch. Normal play keeps it on, but a learned round's training batches run with every debt switched off, so the numbers are learned on pure play (Jeff 2026-11-30 23:29Z). After each learned round it is re-tested on over the new numbers, and it is deleted once it no longer adds strength at 2 SE (Corp and Runner alike).

## RULE-ONE-JOB-PER-THREAD (was in `docs/ai-process.md`; live in `docs/ai/coordinating.md`)

### RULE-ONE-JOB-PER-THREAD: Thread economy (1), one job per thread
Thread economy (Jeff 2026-11-17, on trial, to save tokens). (1) One job per thread: each branch or brief gets its own build thread, which ends at its merge; the next branch starts in a fresh thread from a short hand-off file (what merged and its SHA, what is next, where the brief is), which the AI Coordinator asks the project coordinator for at the merge. Fewer threads (Jeff 2026-11-25, a trial to cut credit use; the coordinators note what it slows or makes worse, since Jeff asked whether it helps or hurts): red-team reviews stay separate threads, but a small count is folded into the build or count thread it feeds (one thread, the count first, the build only after the coordinator's ruling and the red team), and a build does its own measurement step instead of a new thread being started for it. Aim for about a third fewer threads (from project memory, 2026-11-26).

## RULE-ONE-OWNER (was in `docs/ai-process.md`; live in `docs/ai/core.md`)

### RULE-ONE-OWNER: One owner per quantity
One owner per quantity (Jeff 2026-11-13, after the audit found rez money priced about seven ways): every quantity the AI prices or counts (rez money, what holds a server, agenda odds, a game end, a card in hand, ...) has ONE owning function, listed in `docs/ai-priced-quantities.md` with its known duplicates. A branch may not add a second computation of a listed quantity: read the owner, or change the owner. A new rule names in its spec which listed quantities it reads; a new quantity gets a row in the same branch. The duplicate counts in that file may only go down; the review checks the file against the diff, and every audit recounts it.

Added 2026-12-14 (Jeff 23:46Z, tracker F272, after the valuation inventory found risk and odds priced 2 to 6 ways in concepts no stage had listed): every brief and step 0 carries an "Existing owner" line (the registry row or "none", plus the grep run and its hits) before it names any new function, and review rejects one without it; `tests/pricerRegistry.test.ts` fails on a src/ai function that reads a learned or measured number and is not named in the registry or the code map.

## RULE-ONE-TRACKER (was in `docs/ai-process.md`; live in `docs/ai/core.md`)

### RULE-ONE-TRACKER: One AI tracker
From project memory (2026-11-26). Jeff 2026-11-24 (sources of truth down to as few as possible): open AI work lives in ONE tracker, `/mnt/project-files/netrunner-ai/tracker.md`. Add a new item there once; name its id everywhere else. The Corp side's items are in its section "Corp side" (`F<n>` = found row n, `L-<n>` leads); a new Corp finding is a found row plus one tracker line.

## RULE-OVERRIDE-CHECK (was in `docs/ai-process.md`; live in `docs/ai/review.md`)

### RULE-OVERRIDE-CHECK: Override check
Override check (Jeff 2026-11-12): a merge that goes ahead on a borderline or failed bar first gets a yes/no from a fresh thread that reads only the batch numbers, the bar and the diff. The AI Coordinator asks the project coordinator to start it and writes the reason for the override in the review file.

## RULE-PAIRED-BATCHES (was in `docs/ai-process.md`; live in `docs/ai/batches.md`)

### RULE-PAIRED-BATCHES: Batches on Actions
Batches run on GitHub Actions: `.github/workflows/ai-batch.yml` (ref = branch name or full 40-char SHA). Use paired batches: run the base first, then pass its run id as `base_run`; compare with `scripts/corp-losses-sum.mjs`. Log every batch with `scripts/batch-log.mjs`.

2026-12-26: a code audit found the batch log stopped on 12-21. Runs had moved to `ai-script.yml` and were recorded in `ci-queue/ran.md` outside the repo. The rule now says where each run is recorded, and a merge's `PROJECT_STATUS.md` row names its run id. No backfill (project coordinator).

## RULE-PIN-HOLES (was in `docs/ai-process.md`; live in `docs/ai/core.md`)

### RULE-PIN-HOLES: Pin human-usable holes
Self-play hides holes. Pin human-usable holes with scenario tests.

## RULE-PLAN-SWITCHES (was in `docs/ai-process.md`; live in `docs/ai/core.md`)

### RULE-PLAN-SWITCHES: Plan switches
Behaviour is controlled by switches in `tuning.plan`. Folded switch names THROW when passed in `PLAN_OFF` (see `src/ai/synergy.ts`).

## RULE-POINT-AT-FILES (was in `docs/ai-process.md`; live in `docs/ai/core.md`)

### RULE-POINT-AT-FILES: Thread economy (3), briefs and reports point at files
(3) Briefs and reports point at files instead of repeating them: a brief names the file and section, and a report is a few lines (outcome, SHA, run ids, what is needed) with the detail in a file.

## RULE-REPLACE-DONT-STACK (was in `docs/ai-process.md`; live in `docs/ai/core.md`)

### RULE-REPLACE-DONT-STACK: Replace, don't stack
Replace, don't stack (same date): a branch that adds a counted rule names the value term or rule it replaces and deletes it in the same branch, or the hand-off says why it cannot yet and the review file records the debt. The Step 4 cleanup has landed (Stage C 2026-11-16, V-B 2026-11-17). Stage D (Jeff's go 2026-11-17) fixes known wrong behaviour, in the order on the plan page; it is not tuning. Win rate is reported only, with no gate or stop line on it (Jeff 2026-11-14, 11-16); crashes and rules errors are fixed at any time; his games stay pinned, as known-failing where the fix waits. No new Runner rules until a Runner audit has filled the Runner rows of the registry.

## RULE-REVIEW-CUTOFF (was in `docs/ai-process.md`; live in `docs/ai/review.md`)

### RULE-REVIEW-CUTOFF: Review cutoff
- How much review a change gets depends on what it can affect, not on its size. The files in the diff decide the tier; when a diff spans tiers, the highest tier applies, and when in doubt, go up a tier.
  - **Full (red team on the spec + coordinator review with the `review` skill):** anything that can change an AI decision or a game rule: `src/ai/**` logic, AI card data in `src/ai/cards/**`, and engine resolution in `src/core/**` (turn and run flow, timing, triggers, shared card helpers). A two-line change here can still flip games.
  - **Single review, no red team:** an engine change that only touches one card's script or text (one card in `src/core/scripts/**` and its test). The rules PDF citation and the card's own test are still required.
  - **Light (CI plus the author's quick self-check; no red team, no `review` skill):** tests only, count and measurement scripts, UI, docs and workflow files. The coordinator that merges it checks only that the diff stays inside these paths and that CI passes on the merged SHA.
  - **None:** a step that was counted and parked with no change (nothing merges, or only its count note and results files are written). Its ruling and Jeff's decision are recorded as before.
- 2026-12-05 (Jeff, decision card): added the one-card "Contained AI fix" tier. Jeff asked to stop running the full brief, red team, build, review and count path on every small edge-case fix (the Dividends fix went through all of it and changed 1 game in 330). Evidence: 16 sampled red teams in `/mnt/project-files/adversarial/`; every serious finding was on a change touching shared prices, the run walk, the engine or several cards, which stay Full. Proposal: `/mnt/project-files/netrunner-ai/process/contained-ai-fix-tier-proposal.md`.
- This cutoff decides per-change review only. It does not remove the stage checkpoint exploit hunt, the override check on a borderline bar, Jeff's yes for a new lever or counted question, the hand-off evidence, or the rule that nothing AI merges to beta without the AI Coordinator's sign-off (for the light tier, that sign-off is the path and CI check above).

## RULE-SCRIPT-RULES (was in `docs/ai-process.md`; live in `docs/ai/batches.md`)

### RULE-SCRIPT-RULES: How a measurement script plays
From project memory (2026-11-26). Time is read against a control arm (a tree identical to beta, in the same run); continuations are played by `GameRunner` (`src/ai/playout.ts`), since a driver that only calls `chooseAction` skips the Corp's rez window; a script never asks or clears the tree that plays the source game.

## RULE-SEAM-READERS (was in `docs/ai-process.md`; live in `docs/ai/core.md`)

### RULE-SEAM-READERS: List every reader of a changed fact
Seam readers (Jeff 2026-11-28, after a Gemini review of the R-B checkpoint found most of its bugs were seam drift: a branch added a new invariant or fact, but older readers of the old form outside its allowed file list were never updated, e.g. B4's knowledge change against `honestPromptView`, `remoteAgendaOdds` and the `runnerDecisionView` cache key, and view against raw state in `runnerAI.ts`). Every brief or spec (AI or Multiplayer) that adds or changes an invariant, a fact, a field's meaning or a cache key lists ALL existing readers of the old form across `src/` (and tests that pin it), found by search (`grep -rn`), including readers outside the branch's allowed files. For each reader the brief says one of: update (the file joins the allowed list), leave (with the reason it stays right), or a tracker row (`RULE-ONE-TRACKER`) that owns it later. The red team on the brief (`RULE-ADVERSARIAL`) checks the list by its own search and reports a missed reader as serious; the builder's hand-off names any reader it found that the list missed; the coordinator's review (`review` skill) re-checks the list against the diff.

## RULE-SHARED-DOC-EDITOR (was in `docs/ai-process.md`; live in `docs/ai/coordinating.md`)

### RULE-SHARED-DOC-EDITOR: One editor for a shared file
From project memory (2026-11-26). Jeff 2026-11-25: when a rule goes to both AI coordinators with a doc edit, name ONE of them to edit the shared file.

## RULE-SLOT-GATE (was in `docs/ai-process.md`; live in `docs/ai/batches.md`)

### RULE-SLOT-GATE: Slot gate
Slot gate (Jeff 2026-11-16; `.github/scripts/batch-slot.cjs`, the `slot` job of both workflows): a batch or script run waits, holding one job, until its 16 runners fit (wide batches, Jeff 2026-11-30: an AI batch that goes with no other run waiting and room for 36 runners plus 4 spare (one CI run's 3 jobs and a Deploy) takes 36 runners, 144 shards; a deal's seed is its pairing and game, never its shard, so a wide batch plays the same games and pairs with a 16-runner one; an ai-script run with split 256 goes wide the same way, its pieces spread over the runners with the same SHARD values, while split 64 stays at 16; beside a running 16-runner run a wide-capable run takes the room left, e.g. 20): beside one other run and its tail when nothing is building (all 40 jobs used; GitHub Pro since 2026-11-30, 20 before), with 3 jobs kept free while a CI or Deploy run is queued or running; waiting runs go in order: a long run that has waited an hour in `slot` first, then short runs (a 1-game check, a script not labelled "over N minutes"), then oldest first (the hour step from 2026-11-27, after a g3 waited 2 hours behind ten newer short runs). A run waiting on an older copy of the gate is ordered by the old rule on both sides, so changing the order no longer locks two waiting runs (each gate reads the other run's `GATE_VERSION`; raise it with any new ordering rule). So a run may sit in `slot` before it starts: read the slot job's log for why, and count the check times from when the shards start. Where to start the workflow and the queue discipline: `CLAUDE.md`, AI work, "Batch queue" (`RULE-BATCH-QUEUE`). A waiting run is not free: it holds one of the 40 jobs until it starts, so waiting runs take runners from the running batches.

## RULE-SPLIT-STRUCTURE (was in `docs/ai-process.md`; live in `docs/ai/core.md`)

### RULE-SPLIT-STRUCTURE: Structure and prices in separate parts
Structure and prices in separate parts (Jeff 2026-11-27 16:42-16:46Z, after F119): a change that both moves structure (a new field, a new owner, readers moved onto one statement) and sets new prices or new behaviour through it is built as two parts. The structure part goes in first and play identical: today's numbers translated into the new shape, shown by a g1 with deals.json identical (`RULE-BASELINES`) or a lockstep with 0 first differences. The pricing part is judged on its own count, with its own bar written before it (`RULE-BAR-BEFORE-BATCH`). This applies only to such mixed changes: a decision fix (a wrong move corrected, a count's input fixed) ships with real play changes and its own count, as before. The intent is judgment, not strictness: when a bar fails, park only the part that failed and keep the rest moving, and a coordinator who sees a rule leading to a silly result (parking whole work for the rule's sake) says so and asks, rather than following it. Example: F119's tag-use field (2026-11-27): its pricing half failed its bar, and the field went ahead as a play-identical translation.

## RULE-TUNING-LADDER (was in `docs/ai-process.md`; live in `docs/ai/core.md`)

### RULE-TUNING-LADDER: Tuning ladder
Tuning ladder (Jeff 2026-11-15; applies to every Corp behaviour fix, balance change and tuning step once Stage C lands, and to the Runner once it has the same shape). The levers, broadest first: (1) the counted questions, which bypass everything below them (win now, score now, the scoring line and its money, rezzes, placement) and the shared counts they read (what holds a server, the money kept for rezzing, the Runner's capability, the pools); (2) the list of ordinary moves (`/mnt/project-files/netrunner-ai/audit-fixes/stage-c/order.md`, then `src/ai/corp/candidates.ts`): its order and each line's condition; (3) the planner's settings (how many moves it compares, how far it plays forward); (4) the valuation model's numbers; (5) per-card rules in `corp/cardRules.ts`. **Trace top down, fix bottom up.** Trace: start at the top and find the layer that produced the wrong move (did a counted question take the click; did the list offer or hide the move; did the planner see it; did the valuation pick it), and write the trace in the spec. Fix: in the layer the trace found, with the narrowest change that removes the cause for the whole class of position, not only the reported game: first correct an existing thing (a wrong count input, a line's condition, a number, the order), and only then add one. A fix stays on the layer the trace found. Moving it up to a broader lever (a counted question added, or a count bent, to override a mistake made lower down) or down to a narrower one (a per-card rule or a one-position exception for a general mistake, which is whack-a-mole) needs a written reason and the approval of both the AI Coordinator and Jeff before it is built. The spec or hand-off says, for each narrower fix passed over, why it does not remove the cause. Adding a counted question, a line, a condition clause, a per-card rule, or any NEW lever (a value term, weight, threshold, switch or override that fits none of the five) needs that written reason and the AI Coordinator's approval; a new counted question and a new lever also need Jeff's yes before they are built. The review rejects a branch without them. A per-card fix has its own order (Jeff 2026-11-15): first the card's facts in its `src/ai/cards/<set>.ts` entry (what it pays, gives or gains, which the counts read), then its worth there (formula, value, counters), and only last a per-card rule or prompt answer; a fix a second card would also need is not per-card: it is a family answer or a valuation fix. Growth is counted: every stage checkpoint and audit reports the number of counted questions, lines in the list, condition clauses per line, per-card rules, planner settings and hand-set valuation numbers, and the counts go up only with a recorded reason.

## RULE-URGENT-FIX (was in `docs/ai-process.md`; live in `docs/ai/review.md`)

### RULE-URGENT-FIX: Urgent fix before its red team
- A fix for a bug that stops a live game (a person's game cannot go on, such as "Computer stuck") may merge on the AI Coordinator's single review, without the red team first (Jeff 2026-11-27, decision card). Its red team (Opus) runs right after the merge, on the change as merged, and each serious finding is fixed next at the change's full tier. The review file names this rule. All other full-tier work keeps the red team before the build.

## RULE-SET-RUN-STOPPERS (was in `docs/new-card-set.md`; live in `docs/new-card-set.md`)

### RULE-SET-RUN-STOPPERS: With the next set, the Corp's run stoppers
From project memory (2026-11-26). Jeff 2026-11-24: with the next set, move the Corp's five run-stopper one-offs in `src/ai/corp/rez.ts` (LEO Construction, Proprionegation, The Red Room, Perfect Recall, 36058) into card entries, like the Runner's A-move; expect more run stoppers in the set. Jeff 2026-11-30: brought forward into the Corp untangle (Part U8, on V4's approach field), not left for the next set.
Done in untangle U8 (2026-12-02): a new Corp card whose paid ability can stop a run at the approach adds a `stopper` entry (cost, effect, where; `CardAI.stopper` in `src/ai/cards/types.ts`) to its set file; a new cost kind with no step in `STOPPER_POLICY` (`src/ai/corp/rez.ts`) never fires until a brief gives it one.

## RULE-SET-STEP-0 (was in `docs/new-card-set.md`; live in `docs/new-card-set.md`)

### RULE-SET-STEP-0
0. Once, before the first new set (Jeff 2026-11-22): generic run/turn flags. Card-specific fields on RunState/CardScript (`meliesServer`, `shredArmed`, `redirectToHq`, ...) move to keyed flags/modifiers (`TurnFlag`, `CardModifiers`); new cards add keys, not fields. FULL review tier (engine). Card facts in one place is the Runner rework's stage R-A.
   Done 2026-12-02 (branch ai-set-prep-run-turn-flags): a run or encounter switch or counter is a key in `RunFlag` / `EncounterFlag` (`src/core/engine/flags.ts`: `runFlag`, `runFlagOf`, `setRunFlag` (1 for a switch), `clearRunFlag` (deletes)); a secret Corp choice is a key in `CorpSecrets` with a rule in `CORP_SECRETS` (`src/core/view.ts`) and in `scripts/leak-check.ts`; a "shuffle into R&D/stack" question states `ShuffleIntent` on `cardsQuestion`. An old saved state reaches the new shape through `migrateState` (`src/core/migrateState.ts`): a new key that replaces an old field adds a line there. CardScript fields stayed (red team: they don't ripple into state, view or saves).

## RULE-SET-WHEN (was in `docs/new-card-set.md`; live in `docs/new-card-set.md`)

### RULE-SET-WHEN: When sets go in
When (Jeff 2026-11-22, replaces "alongside tuning"): after the Runner rework, SET - ROUND - SET - ROUND until all wanted cards are in. The next set is scripted on its own branch during a learned round and merges to beta only at a round boundary; then the baselines are re-run and the next round starts from the earlier learned numbers. Early-round win rates don't compare across card-pool changes; one or two final rounds with every set in give the real read. Then the level-ups (wider search, work budget, hold-count cap; Corp and Runner together), each followed by a short re-learn round.

## RULE-AUDIT-SKILL (was in `docs/reference.md`; live in `docs/reference.md`)

### RULE-AUDIT-SKILL: Audit skill and reports
- Code audits use the `code-audit` skill (`.claude/skills/code-audit/SKILL.md`): focused (one area, a new set, an MP chunk, an AI item, a branch before merge) or full (tech-debt sprawl and drift). Audits only report; fixes go to separate threads (AI fixes via the AI Coordinator). Reports, findings.json and metrics go to `/mnt/project-files/audits/`; each audit compares with the previous one.
- Run one after every 2-3 AI merges to beta, before beta merges to main, and before a new set's balance step (`CLAUDE.md`, `RULE-AUDIT-CADENCE`).

## RULE-BUG-REPORTS (was in `docs/reference.md`; live in `docs/reference.md`)

### RULE-BUG-REPORTS: Bug reports
From project memory (2026-11-26). Bug reports attach the full game, on main too (Jeff re-confirmed 2026-11-14; do not re-raise). "Submit playtest game" is beta-only. A report that is not a bug: the thread replies on the issue and closes it after Jeff's OK.

## RULE-MAIN-BETA-MERGES (was in `docs/reference.md`; live in `docs/reference.md`)

### RULE-MAIN-BETA-MERGES: Main-only items and main-into-beta merges
From project memory (2026-11-26). "What's new" stays on main, never beta. A main-into-beta merge must NOT change beta's deck picker (keep beta's side). Compare main and beta by content (`git diff origin/main origin/beta --stat`, by folder), never by commit count. After each push of beta to main, run `node scripts/archive-logs.mjs` on main (moves `PROJECT_STATUS.md` changelog rows and `docs/ai-batch-log.md` rows older than two days to `docs/archive/<log>-YYYY-MM.md`; 2026-12-03, token cost), commit, then merge main into beta.

## RULE-QUIET-OUTPUT (was in `docs/reference.md`; live in `docs/reference.md`)

### RULE-QUIET-OUTPUT: Quiet output
`scripts/quiet.mjs` (2026-11-26) keeps long output out of the conversation: the full log goes to `.quiet/` (git-ignored), and you see a short summary with an UNUSUAL block. Open the full log only when the summary points at something.
- `node scripts/quiet.mjs test [vitest args]`: vitest run. Shows pass/fail counts, each failure with its first message lines, test count and run time next to the last run in this container, and flags skipped and todo tests, slow tests and files new since the last run, files that failed to load, unhandled errors, tests that wrote to stderr, warnings, and passed tests that made no `expect()` call (listed by `tests/setup.ts` when `QUIET_NO_ASSERT_FILE` is set). Log `.quiet/test.log`.
- `node scripts/quiet.mjs batch <run id> [--base <run id>] [--games N]`: reads an `ai-batch` summary (`results/<id>.txt` on `ai-batch-results`, fetched for you; a local file works too) in about ten lines: games against the expected count (the paired base, `--games`, or the last run of the same size), Corp win rate, the paired diff in SE, how games end, alarms. Flags missing games, crashed games, value loops, games with no winner, a paired diff or alarm outside 2 SE, a way of ending that moved 5 points or more against `--base`, and a Corp win rate outside 40-60%. An `ai-script` run id unpacks `scripts/<id>.tar.gz` into `.quiet/script-<id>/` and flags missing shards, shards that wrote to stderr, empty outputs and error lines; read it with the script's own summing script under `run`.
- `node scripts/quiet.mjs run <name> -- <command ...>`: any long script. Shows exit code, run time and line count next to the last run of that name, the lines that look like trouble (errors, warnings, NaN, timeouts, grouped and counted), and the last 12 lines. Log `.quiet/<name>.log`.
- The gate's `fast-checks.mjs` is already quiet; it is not wrapped.
- `.ignore` (2026-12-03) keeps `docs/batch-logs/`, `docs/archive/`, fixture JSON and script data out of Grep/Glob/`rg` searches; set Grep's `path` to that folder (or `rg --no-ignore`) to search them on purpose.

## RULE-STOPS (was in `docs/reference.md`; live in `docs/reference.md`)

### RULE-STOPS: Stop settings
From project memory (2026-11-26). STOPS: ALL stops at every window every time; AUTO passes unless there is a real choice. The player decides. NONE was removed 2026-11-23 (main 8efbf4f); the engine still accepts `'none'` for old saves. The online AUTO-stop tell is kept (Jeff 2026-11-14: anyone worried can turn AUTO off).

## RULE-TOOL-VERSIONS (was in `docs/reference.md`; live in `docs/reference.md`)

### RULE-TOOL-VERSIONS: Tool versions
Vite 8 (Rolldown, oxc), @vitejs/plugin-react 6, vitest 5, eslint 10 (2026-11-20). `vite-node` 6 is an explicit devDependency: the AI batch scripts (`npx vite-node scripts/*.ts`) need it and vitest no longer bundles it; keep its major matched to vite's (vite-node 6 = vite 8). `esbuild` is an explicit devDependency for `scripts/load-order.mjs` (vite 8 no longer installs it).

## RULE-UI-BASE (was in `docs/reference.md`; live in `docs/reference.md`)

### RULE-UI-BASE: UI base
From project memory (2026-11-26). UI work builds on Gemini's light UI.

## Jeff's answers at the trim (2026-12-03 20:02Z)

- RULE-ONE-JOB-PER-THREAD: trial ended; the rule is retired (id kept as a one-line note).
- RULE-BATCH-SIZES: "Launch at most 2-3 batches at a time" dropped (RULE-SLOT-GATE's two runs per thread governs).
- RULE-REPLACE-DONT-STACK: "No new Runner rules until a Runner audit has filled the Runner rows of the registry" dropped as done.
- RULE-ADVERSARIAL: "fixed in its Stage D item" became "fixed through its tracker row" (Stage D closed).
- RULE-TUNING-LADDER: applies to the Runner now; names the Runner's files.
- RULE-ONE-OWNER: the line-cap sentence (main 13fedd6) came in as "No line cap on `src/ai` (Jeff 2026-12-03): ..."; the date moved here at the merge.
- RULE-SET-STEP-4 (2026-12-06, Jeff go): added a pinned-board test per choice card; the AI red team before beta became a gate whose serious findings are fixed or pinned before the merge. RULE-SET-STEP-6: added the per-card usage count with trigger counts.

## RULE-CHANGE-COURSE (live in `docs/ai/coordinating.md`)

Jeff 2026-12-12, after a week that tuned the one-turn look-ahead and then trained a net with no teacher instead of building the search: on Dec 10 the tree was moved behind a net in chat, on a cost worry with no test attached, and nobody wrote down what the net would learn from. He asked for level-up plans that think through downstream effects, and accepted the rules on the tree search plan page (question 8, 2026-12-12 14:56Z). The red team of that page added the brief fields (passes a decision, the number the next stage needs) and the fifth question (the CI queue, and which side or budget a later step trains on).

## RULE-PER-CARD-DATA (live in `docs/ai/core.md`)

Jeff 2026-12-14 17:49-17:57Z, after support builds 1 and 2 found classes of cards by matching card text ("gain [click]", "may move this upgrade") instead of marking the existing CardAI facts, and the review passed it: facts are named in the rule and card-text matches join the review skill's layer check. The older stripped_text reads in src/ai outside cards/ wait for the post-level-up code-health sweep (tracker F261).

## RULE-POINT-AT-FILES (live in `docs/ai/core.md`)

Jeff 2026-12-14 18:18Z, after an hour of overstated claims (a ranking by copy counts, a leaf said to ignore HQ risk where the in-run stop prices it): claims about AI behaviour cite code and say checked vs inferred; rankings name their measure.

## RULE-ADVERSARIAL, level-up deferral (live in `docs/ai/review.md`)

Jeff 2026-12-14 21:04-21:05Z: we are at the level-ups, so "park for a later level-up" is gone; the only deferral is to a named later net stage that fixes the card by itself, with a check planned when it lands. After the net stages everything is a fix. Replaces the same day's 13:5xZ wording ("parked for a later level-up only if that level-up fixes it by itself").

## RULE-BAR-BEFORE-BATCH, ladder confirmation (live in `docs/ai/batches.md`)

Jeff 2026-12-14 21:43Z, from Gemini's review of the stage 0 stock-take: a 10-arm ladder read at mean - 2 SE > 0 picks a lucky arm about 1 time in 5 (1 - 0.977^10, independent arms), so the stage 0 practice (DP16 screened on games 0-9, confirmed on games 10-19) becomes standing: the best arm of a ladder is confirmed on fresh deals before it counts.

## Process review 2026-12-19 (live in `CLAUDE.md`, `docs/ai/*.md`)

Jeff 2026-12-19 14:41Z go, after the two-week process review (`/mnt/project-files/netrunner-ai/process-review-1219.md`: wrong layer tuned for two days, suspects relayed unchecked, split valuations, flat one-owner fixes parked, overnight loops stopping at a finding, dropped ideas never re-tested, a teacher trained on flagged hoarding).
- RULE-TUNING-LADDER: the trace is 5-8 real boards end to end and names the deciding layer (look-ahead leaf and reply before the order); suspects stay leads until a board shows them; a fix inside an existing owner needs no plan to Jeff and loops stop only at a tested fix. Lever (2) pointer moved off stage-c/order.md.
- RULE-POINT-AT-FILES: nothing unchecked goes to Jeff as a finding.
- RULE-ONE-OWNER: the other side's quantities are read from that side's owner; known duplicates on a changed path are folded in that branch; a flat fold merges (Jeff 14:24Z).
- RULE-BAR-BEFORE-BATCH: the brief names its class; a logic or one-owner fix merges unless it loses (replaces the -0.5 cleanup bar). RULE-REPLACE-DONT-STACK: "win rate is reported only, with no gate or stop line" cut (conflicted).
- RULE-CHANGE-COURSE: re-test conditions name the root fix; a flagged flaw in a teacher gates its run.
- RULE-ADVERSARIAL: board replay sentence now points at the ladder trace. RULE-REVIEW-CUTOFF: "existing per-card duplicates wait for the code-health cleanup" cut; contained-fix tier kept after its trial (Jeff 14:41Z).
- RULE-CITE-IDS: Jeff 14:40Z, corrections go to a "corrections to settle" list and become rules only once settled with him (replaces "the day it is made").
- Stale lines cleared (Jeff 2026-12-19 15:10Z "clear those out too"): RULE-ADVERSARIAL "survive TD plus search" question and the named-net-stage deferral (net work parked since 12-17); RULE-CHANGE-COURSE fixed level-up order line (now points at the plan page); RULE-ONE-JOB-PER-THREAD stub (retired 12-03); RULE-SLOT-GATE GATE_VERSION bullet (documented in `.github/scripts/batch-slot.cjs`); RULE-COUNTED-DECISIONS last sentence points at RULE-REPLACE-DONT-STACK instead of restating it.

## RULE-OWNER-FILES (live in `docs/ai/core.md`)

Jeff 2026-12-21 04:47Z ("Yes please do"), from Gemini's line-count review before the archetype pass: in one week `runs.ts` grew 2,939 to 3,289 lines and `effectValues.ts` 689 to 1,351, the setting in which duplicate valuations come back and every session loads huge files. Gemini: archetype fixes are either a missing mechanic (card facts plus a small single-owner file) or gameplan priority (plan layer), never archetype weights in the generic evaluator; soft freeze on both files, peel sections out as they are touched, damage clock first. The coordinator agreed and timed the damage clock peel after the main push. Same commit: `RULE-TUNING-LADDER` levers 2 and 5 repointed from the deleted old-Corp files (`corp/candidates.ts`, `corp/placement.ts`, `corp/cardRules.ts`) to `simpleCorp.ts` SIMPLE.steps and the card entries.

## RULE-CHECKS-BEFORE-PUSH: AI code map and find-references clause

Jeff 2026-12-22 00:38Z ("Yes please do"), on the coordinator's proposal borrowed from a code-graph tool: before a peel, a move or a duplicate hunt in `src/ai`, print the compiler-read AI code map (`scripts/ai-code-map.mjs`, on demand, not checked in: it changed at 40 of 52 AI commits) and list uses with `scripts/uses.mjs` (find-references), not grep. Folded into RULE-CHECKS-BEFORE-PUSH as a clause (Corp coordinator review, no new id).
