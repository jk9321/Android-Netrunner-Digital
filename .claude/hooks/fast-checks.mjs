#!/usr/bin/env node
// Fast checks for the main/beta gate (gate-main-beta.mjs) and the hand-off skill:
// typecheck, lint and the unit tests minus the slow AI/self-play files, run in parallel.
// The slow files and the browser (e2e) tests still run in CI on every push to main and beta.
//
//   node .claude/hooks/fast-checks.mjs          exit 0 = all passed, 1 = something failed
//
// SLOW_TESTS: files that take more than ~5 s each. CI's `checks` and `slow-tests` jobs run every one of them.
// Every vitest file's time is printed in those jobs' logs, so the list can be re-measured from a green CI run.
// A listed file that doesn't exist on a branch is simply not excluded.
// If a new test file takes longer than that, add it here rather than making every commit slow.
import { spawn } from 'node:child_process';

const SLOW_TESTS = [
  'tests/ai.test.ts', // main
  'tests/aiGames.part*.test.ts', // beta: the AI games, split in four
  'tests/brokeCorp.test.ts',
  'tests/lethalHq.test.ts',
  'tests/savedGame.test.ts',
  'tests/hqNoSafer.test.ts', // beta
  'tests/roomFuzz.test.ts', // ~15 s: the game server's room fuzzer (multiplayer chunk 2b)
  'tests/hiddenDraws.test.ts', // beta, about 8 s
  'tests/onlineClient.test.ts', // about 6 s: whole online games through the browser's table (multiplayer chunk 2c)
  'tests/stageDPins.test.ts', // beta: Jeff's game pins for Stage D (review-stage-b.md R3)
  'tests/holdReentry.test.ts', // beta, about 12 s: the deal 2138 decision that used to hang (ai-hold-reentry)
  'tests/tagLossTimeSaved.test.ts', // beta, about 45 s: the seed-104 turn-18 decision's counts inside the tag clock (ai-tag-loss-time)
  'tests/abilityOrderGames.test.ts', // about 30 s: one self-play game twice, with and without the order question (X-05)
  'tests/corpDividends.test.ts', // beta, about 14 s: Corp turns played by the planner on Dividends boards (ai-corp-dividends)
  'tests/f117View.test.ts', // about 40 s: three self-play games checking the prompt face rule (F117); in ci.yml's SLOW_TESTS too
  'tests/cardAttribution.test.ts', // beta, about 20 s: the per-card attribution audit over every card with an AI entry (code-health step 5)
  'tests/deckPositions.test.ts', // the test-position ratchet (F323): one AI ask per accepted position; in ci.yml's SLOW_TESTS too
  'tests/orderFirstOnly.test.ts', // about 13 s: a slow saved turn start, asked three times
  'tests/keptRuns.test.ts', // about 17 s: two long Runner decisions, asked three times each
  'tests/nextTurnWin.test.ts', // about 60 s: kills set up for the next turn, with one slow Corp decision; in ci.yml's SLOW_TESTS too
  // Measured 2027-01-01 from beta's CI run (seconds on a 4-core runner, slowest first)
  'tests/corpHonestOrder.test.ts', // 290 s
  'tests/holdWalkReference.test.ts', // 135 s
  'tests/winNowReach.test.ts', // 77 s
  'tests/valueB1Keys.test.ts', // 61 s
  'tests/nanFix.test.ts', // 61 s
  'tests/f336TradeLines.test.ts', // 61 s
  'tests/rootDefences.test.ts', // 60 s
  'tests/rootDeckAverage.test.ts', // 54 s
  'tests/holdWalk.test.ts', // 53 s
  'tests/rd264WalkSize.test.ts', // 52 s
  'tests/legalPromptAnswers.test.ts', // 49 s
  'tests/runnerDecidedTwice.test.ts', // 46 s
  'tests/deckCopyWorth.test.ts', // 44 s
  'tests/runnerWalkJudge.test.ts', // 42 s
  'tests/scoreNow.test.ts', // 38 s
  'tests/engineFuzz.test.ts', // 36 s
  'tests/leakFuzz.test.ts', // 35 s
  'tests/searchLine.test.ts', // 33 s
  'tests/corpHonestDecision.test.ts', // 31 s
  'tests/runnerIssues69to72.test.ts', // 29 s
  'tests/f273AssetRoot.test.ts', // 26 s
  'tests/workMeter.test.ts', // 26 s
  'tests/r544WinningSteal.test.ts', // 25 s
  'tests/stealLine.test.ts', // 23 s
  'tests/f328DuplicateUnique.test.ts', // 23 s
  'tests/handTrojan.test.ts', // 23 s
  'tests/keptInstall.test.ts', // 22 s
  'tests/terminalPrice.test.ts', // 20 s
  'tests/learnParams.test.ts', // 20 s
  'tests/i99BotulusPurge.test.ts', // 19 s
  'tests/cohortDeckOut.test.ts', // 19 s
  'tests/agendaDiscard.test.ts', // 19 s
  'tests/exploitPins.test.ts', // 18 s
  'tests/runnerIssues64to66.test.ts', // 18 s
  'tests/runAnswers.test.ts', // 18 s
  'tests/selfDeck.test.ts', // 18 s
  'tests/simpleCorpIceFinish.test.ts', // 18 s
  'tests/subroutineFacts.test.ts', // 18 s
  'tests/subroutinePrices.test.ts', // 17 s
  'tests/runnerFunhouse.test.ts', // 17 s
  'tests/i83HqKnowledge.test.ts', // 17 s
  'tests/b4dRbFixes.test.ts', // 16 s
  'tests/runInstall.test.ts', // 16 s
  'tests/f146HoldQuestion.test.ts', // 16 s
  'tests/r399AssetRemoteLoop.test.ts', // 15 s
  'tests/tagLossBp.test.ts', // 15 s
  'tests/knownTrap.test.ts', // 15 s
  'tests/rc2Pins.test.ts', // 15 s
  'tests/runnerPromptView.test.ts', // 14 s
  'tests/simpleCorpRezBeforeScore.test.ts', // 14 s
  'tests/runsGolden.test.ts', // 14 s
  'tests/abilityOrder.test.ts', // 13 s
  'tests/f254UniqueRez.test.ts', // 12 s
  'tests/runnerHonestView.test.ts', // 12 s
  'tests/tagClockInput.test.ts', // 11 s
  'tests/purgeLine.test.ts', // 11 s
  'tests/simpleCorpOfferAgenda.test.ts', // 11 s
  'tests/allStopsEntry.test.ts', // 11 s
  'tests/onIce.test.ts', // 11 s
  'tests/umirrorE1.test.ts', // 11 s
  'tests/searchAudit.test.ts', // 10 s
  'tests/winNow.test.ts', // 9 s
  'tests/tagTrash.test.ts', // 9 s
  'tests/pricingFrames.test.ts', // 9 s
  'tests/r432BoomerangWalk.test.ts', // 8 s
  'tests/psiBid.test.ts', // 8 s
  'tests/corpOwnHandClock.test.ts', // 8 s
  'tests/simpleCorpPurge.test.ts', // 8 s
  'tests/decks.test.ts', // 8 s
  'tests/iceCounters.test.ts', // 8 s
  'tests/slowBoardsEntries.test.ts', // 8 s
  'tests/synergy.test.ts', // 8 s
  'tests/runnerRc1Pins.test.ts', // 7 s
  'tests/handCacheAudit.test.ts', // 7 s
  'tests/downfallAI.test.ts', // 7 s
  'tests/f241HqKey.test.ts', // 7 s
  'tests/r281RunSpend.test.ts', // 6 s
  'tests/f136DeadPurge.test.ts', // 6 s
  'tests/castWhileAble.test.ts', // 6 s
  'tests/f343BesideUpgrade.test.ts', // 5 s
  'tests/runnerCore.test.ts', // 5 s
  'tests/corpRdMemory.test.ts', // 5 s
];

const bin = (name) => `node_modules/.bin/${name}`;
const jobs = [
  { label: 'typecheck', cmd: bin('tsc'), args: ['--noEmit'] },
  { label: 'lint', cmd: bin('eslint'), args: ['.'] },
  {
    label: 'fast unit tests',
    cmd: bin('vitest'),
    args: ['run', '--reporter=dot', ...SLOW_TESTS.flatMap((f) => ['--exclude', f])],
  },
];

function run(job) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const p = spawn(job.cmd, job.args, { env: { ...process.env, CI: 'true', FORCE_COLOR: '0' } });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('error', (e) => resolve({ ...job, ok: false, out: String(e), secs: 0 }));
    p.on('close', (code) => resolve({ ...job, ok: code === 0, out, secs: ((Date.now() - t0) / 1000).toFixed(0) }));
  });
}

const results = await Promise.all(jobs.map(run));
let ok = true;
for (const r of results) {
  console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.label} (${r.secs}s)`);
  if (!r.ok) {
    ok = false;
    const lines = r.out.replace(/\x1b\[[0-9;]*m/g, '').split('\n').filter((l) => l.trim());
    console.log(lines.slice(-40).map((l) => `  ${l}`).join('\n'));
  }
}
if (ok) console.log(`Fast checks passed. Not run here (CI runs them): ${SLOW_TESTS.join(', ')}, e2e.`);
process.exit(ok ? 0 : 1);
