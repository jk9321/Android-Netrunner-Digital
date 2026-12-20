// The slot gate of the AI batch and AI script workflows (Jeff 2026-11-16: use the whole job limit for batches when
// nothing is building, leave room when something is). The limit is 40 jobs since Jeff upgraded to GitHub Pro (2026-11-30;
// 20 before), so two 16-shard runs fit side by side. A run's first job waits here until its 16 shards fit:
//   - nothing is building: other heavy runs may hold at most CAP - 16 jobs (one more run and a tail), so all CAP are used;
//   - a CI or Deploy run is queued or running: 3 jobs stay free for the build.
// A CAP change alone keeps GATE_VERSION (the order is unchanged; a run waiting on the old cap only waits longer).
// Waiting runs go in order: a long run that has waited AGE_MS first, then short ones (a 1-game identical check, a
// measurement script not labelled "over N minutes"), then oldest first. Without the age step a g3 batch waited behind every
// g1 and script launched after it (2026-11-27: run 46026051159 waited 2 hours while ten newer short runs went ahead).
// A run whose gate is older (no GATE_VERSION 2 in its batch-slot.cjs) is ordered by the old rule on both sides, so a gate
// change never makes two waiting runs each put the other first (CLAUDE.md, RULE-BATCH-QUEUE).
// A waiting run holds one job, never sixteen, so a push's CI never queues behind a batch that has not started.
// Before changing this gate, check that no run is waiting: a waiting run shows as in_progress (its `slot` job is running),
// not queued, so "no run waiting" means no ai-batch/ai-script run with its `slot` job in progress.
// Any API trouble lets the run through (three errors in a row), as does a wait near the 6-hour job limit. The API rate
// limit is not trouble of that kind: every waiting gate hits it at once, and letting them all through overfills the 40
// jobs (finished runs' collect and summary jobs then wait for a runner). A rate-limited gate waits for the reset instead.
// Each poll costs about 2 + (heavy runs) API calls, so the poll interval grows with the number of runs waiting (one more
// POLL_MS per 4 waiting), with jitter so the gates drift apart.
// Wide runs (Jeff 2026-11-30: "if we don't have 2 ready at once could we expand them to use all 40", keeping some
// spare for deploys and tests): a run that may go wide (WIDE_OK=1: every AI batch; an AI script with split 256) and goes
// takes the room left, up to WIDE runners: CAP - SPARE - the jobs other runs hold (36 when alone, 20 beside a 16-runner
// run), shared evenly with the runs waiting behind it (18 each for two launched together), never fewer than 16. SPARE
// is one CI run (ci.yml: 3 jobs side by side) and one Deploy (1 job), so a push never queues behind a shard; a build
// already running holds its own jobs, so it needs no more on top. A deal's seed comes
// from its pairing and game, never from its shard (scripts/corp-losses.ts), so the width does not change any result and
// a wide batch pairs with a 16-runner one. The width goes out as the step outputs `jobs` (the matrix) and `shards`.
// An AI script's pieces stay SHARD=<k>/<split> however many runners share them, so its results do not change either;
// only split 256 goes wide (with split 64 the 16 runners already run all 64 pieces at once).
const CAP = 40;
const NEED = 16;
const WIDE = 36;
const SPARE = 4;
// the most a run that went with another run waiting behind it can take: an even share of the room, (CAP - SPARE) / 2
const SHARE = Math.floor((CAP - SPARE) / 2);
const RESERVE = 3;
const POLL_MS = 120_000;
// the longest a gate sleeps on one rate-limit hit when GitHub gives no reset time
const LIMIT_WAIT_MS = 10 * 60_000;
const MAX_WAIT_MS = 5.5 * 3600_000;
const JUST_PASSED_MS = 180_000;
const AGE_MS = 60 * 60_000;
const GATE_VERSION = 2;
// Matched by workflow file, never by run.name (isShort too: a waiting script's name is its expanded title, not "AI script"): the API's run.name is the run-name title ("AI batch g1 · ...").
// Matching on name made every started batch invisible to this gate, and only a run still queued with no jobs
// (its name not yet expanded, so plain "AI batch") was seen, and counted as 16 held jobs (2026-11-16 lockups).
// ai-learn.yml (learned round training, one step part a run) holds runners like a batch and waits here like one; never short
const HEAVY = ['.github/workflows/ai-batch.yml', '.github/workflows/ai-script.yml', '.github/workflows/ai-learn.yml'];
const BUILD = ['.github/workflows/ci.yml', '.github/workflows/deploy.yml'];

// the rule of gates before version 2, kept to order runs that still wait on an old gate
const isShortOld = run => run.path === '.github/workflows/ai-script.yml' || /^AI batch g1\b/.test(run.display_title ?? '');
// a script labelled "over 30 minutes" (RULE-BATCH-QUEUE) is a long run
const isShort = run => isShortOld(run) && !/\bover \d+ (min|minutes|hours?)\b/i.test(run.display_title ?? '');
// 0 goes first: a long run that has waited AGE_MS, then short runs, then the other long runs; ties go to the older run
const rank = (short, waitedMs) => (short ? 1 : waitedMs >= AGE_MS ? 0 : 2);
const sleep = ms => new Promise(done => setTimeout(done, ms));
// a primary (x-ratelimit-remaining 0) or secondary (retry-after) rate limit: how long to wait, else null
const rateLimitWait = error => {
  const status = error?.status;
  const headers = error?.response?.headers ?? {};
  const limited = (status === 403 || status === 429) && (headers['x-ratelimit-remaining'] === '0' || headers['retry-after'] !== undefined || /rate limit/i.test(error?.message ?? ''));
  if (!limited) return null;
  if (headers['retry-after'] !== undefined) return Math.max(1, Number(headers['retry-after']) || 60) * 1000;
  const reset = Number(headers['x-ratelimit-reset']) * 1000;
  return Number.isFinite(reset) && reset > Date.now() ? Math.min(reset - Date.now(), 60 * 60_000) : LIMIT_WAIT_MS;
};
// the run's width: the matrix of runner indexes and the shard count (4 processes a runner)
const go = (core, runners) => {
  core.setOutput('jobs', JSON.stringify([...Array(runners).keys()]));
  core.setOutput('shards', String(runners * 4));
  core.setOutput('runners', String(runners));
};

module.exports = async ({ github, context, core }) => {
  const { owner, repo } = context.repo;
  const me = context.runId;
  const mineShortOld = process.env.SHORT === '1';
  const started = Date.now();
  const gateVersions = new Map();
  // whether the run at this commit waits on a gate of version 2 or later (it orders runs the same way as this one)
  const newGate = async sha => {
    if (!gateVersions.has(sha)) {
      const file = await github.rest.repos.getContent({ owner, repo, path: '.github/scripts/batch-slot.cjs', ref: sha });
      const text = Buffer.from(file.data.content ?? '', 'base64').toString('utf8');
      const version = Number(/const GATE_VERSION = (\d+);/.exec(text)?.[1] ?? 1);
      gateVersions.set(sha, version >= GATE_VERSION);
    }
    return gateVersions.get(sha);
  };
  let mine = null;
  let errors = 0;
  let waitingSeen = 0;
  for (;;) {
    try {
      if (!mine) {
        // this run's own wait is counted from its slot job's start, the same clock the other runs read for it
        const run = (await github.rest.actions.getWorkflowRun({ owner, repo, run_id: me })).data;
        const jobs = await github.paginate(github.rest.actions.listJobsForWorkflowRun, { owner, repo, run_id: me, filter: 'latest', per_page: 100 });
        const slot = jobs.find(job => job.name === 'slot');
        mine = { short: isShort(run), since: new Date(slot?.started_at ?? started).getTime() };
      }
      const mineRank = rank(mine.short, Date.now() - mine.since);
      const runs = new Map();
      for (const status of ['queued', 'in_progress']) {
        const page = await github.paginate(github.rest.actions.listWorkflowRunsForRepo, { owner, repo, status, per_page: 100 });
        for (const run of page) if (run.id !== me) runs.set(run.id, run);
      }
      const building = [...runs.values()].some(run => BUILD.includes(run.path));
      let held = 0;
      let ahead = '';
      let waiting = 0;
      for (const run of runs.values()) {
        if (!HEAVY.includes(run.path)) continue;
        const jobs = await github.paginate(github.rest.actions.listJobsForWorkflowRun, { owner, repo, run_id: run.id, filter: 'latest', per_page: 100 });
        // A run GitHub has not given any jobs yet holds no runner and has no place in the line: skip it, or every
        // waiting slot would wait on it while it waits for a runner those slots hold
        if (jobs.length === 0) continue;
        const slot = jobs.find(job => job.name === 'slot');
        const active = jobs.filter(job => job.name !== 'slot' && job.status !== 'completed').length;
        if (!slot) {
          // a run from a branch whose workflow has no gate: it takes its jobs as GitHub hands them out
          held += active;
        } else if (slot.status !== 'completed') {
          waiting++;
          let first;
          if (await newGate(run.head_sha)) {
            const theirs = rank(isShort(run), Date.now() - new Date(slot.started_at ?? run.created_at).getTime());
            first = theirs !== mineRank ? theirs < mineRank : run.id < me;
          } else {
            first = isShortOld(run) !== mineShortOld ? isShortOld(run) : run.id < me;
          }
          if (first) ahead = `${run.id} (${run.display_title})`;
        } else {
          // a run that just passed may not list all its shards yet: count the most it can have taken. If this run was
          // already waiting then, it took at most an even share (SHARE), else up to WIDE
          const passedAt = new Date(slot.completed_at).getTime();
          const justPassed = Date.now() - passedAt < JUST_PASSED_MS;
          held += justPassed ? Math.max(active, mine.since < passedAt ? SHARE : WIDE) : active;
        }
      }
      const room = CAP - NEED - (building ? RESERVE : 0);
      const waited = Math.round((Date.now() - started) / 60_000);
      if (!ahead && held <= room) {
        // the room left, shared evenly with the runs waiting behind this one (18 + 18 for two launched together)
        const width = process.env.WIDE_OK === '1' ? Math.max(NEED, Math.min(WIDE, Math.floor((CAP - SPARE - held) / (waiting + 1)))) : NEED;
        go(core, width);
        core.info(`Go after ${waited} min on ${width} runners: other batch jobs ${held}, room for ${room}${building ? ' (a build is running: 3 jobs kept free)' : ''}${waiting ? `, ${waiting} other runs waiting` : ''}.`);
        return;
      }
      waitingSeen = waiting;
      core.info(`Waiting (${waited} min): other batch jobs ${held}, room for ${room}${building ? ' (a build is running)' : ''}${ahead ? `; run ${ahead} goes first` : ''}.`);
      errors = 0;
    } catch (error) {
      const limitMs = rateLimitWait(error);
      if (limitMs !== null) {
        // spread the gates over the minute after the reset, so they do not all spend the new limit at once
        const pause = limitMs + Math.random() * 60_000;
        core.warning(`Slot check hit the API rate limit: waiting ${Math.round(pause / 60_000)} min for it to reset (not counted as an error).`);
        if (Date.now() + pause - started > MAX_WAIT_MS) {
          core.warning('The rate-limit wait would pass 5.5 hours: starting anyway.');
          go(core, NEED);
          return;
        }
        await sleep(pause);
        continue;
      }
      errors++;
      core.warning(`Slot check failed (${errors}): ${error.message}`);
      if (errors >= 3) {
        core.warning('Three failures in a row: starting without the check.');
        go(core, NEED);
        return;
      }
    }
    if (Date.now() - started > MAX_WAIT_MS) {
      core.warning('Waited 5.5 hours: starting anyway.');
      go(core, NEED);
      return;
    }
    // one more interval per 4 runs waiting, +-20% jitter, so many waiting gates stay under the API rate limit
    await sleep(POLL_MS * (1 + Math.floor(waitingSeen / 4)) * (0.8 + Math.random() * 0.4));
  }
};
