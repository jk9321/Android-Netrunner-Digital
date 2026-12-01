/**
 * R-C1 W2 bar 9 (brief rc1-w2-readers-move.md bar 9): the Runner's behaviour numbers, base against branch, on the same
 * deals. Measurement only: src is read, never patched. The batch summaries give the rest (the Corp's two alarms, fruitless
 * and known-remote-for-nothing alarms, steals by server, stopped by ice); this script counts what they do not.
 *
 * Trees: `base` (BASE's src, by git archive) and `branch` (this checkout's src). Each deal of the pools (the records the
 * other W2 counts read) is played on each tree by the Normal agents, and per tree:
 *   turns       the Runner's turns
 *   runs        runs by server class (hq, rd, archives, remote)
 *   end         how each run ended: success; jackOut; prompt (the Runner's own answer at a prompt ended it); ice (ended
 *               in an encounter otherwise: a subroutine or an encounter ability); corp (a Corp action outside an
 *               encounter); flatline; other
 *   flat        flatlines on the Runner's own turn, by cause (lossLog.ts flatCause's split): ice, access, otherRun, noRun
 *   bioroid     runs with clicks spent on bioroid breaks (BIOROID_BREAK), the clicks, and those runs that got in
 *   returns     runs on a server already run this turn, those that got in; and of them the returns after a failed run
 *   steals      agendas stolen, by server class; trashes  paid trashes ("Runner paid N [credit] to trash"), by class
 *   nothing     runs with no point and no paid trash, by class, split got in / not
 * Rules: 6.9.5 (bioroid: spend a click to break), 7.2 (access), 10.4.4 (flatline).
 *
 * R-C2 Part 2a: firstRunNoGain reads reader 1's worth (see play); REFORMED=branch names the 2a tree.
 *   SHARD=0/64 npx vite-node scripts/runner-rework/w2-behaviour.ts -- BASE=<sha> POOL=batch,nrdb
 *   ARGS="BASE=e1efe7e POOL=batch DEALS=1001" npx vite-node scripts/runner-rework/w2-behaviour.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { GameState } from '../../src/core';
import { ALL_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { loadTree, type Tree } from './facts-trees';
import { armSource } from '../tag-owner/trees';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/w2-behaviour', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const RECORDS = (process.env.RECORDS ?? '45794820047,45800011213').split(',');
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
type Deal = { seed: number; corpDeck: string; runnerDeck: string };
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const TRASH = /^Runner paid \d+ \[credit\] to trash /;
const cls = (server: string) => (server.startsWith('remote') ? 'remote' : server);

type Counts = Record<string, number>;
const bump = (c: Counts, k: string, n = 1) => void (c[k] = (c[k] ?? 0) + n);

interface Open {
  server: string;
  idx: number;
  score: number;
  trashes: number;
  bio: number;
  ranBefore: boolean;
  failedBefore: boolean;
}

/** The trees whose run rows are on the 2a scale (REFORMED=branch: the branch tree is 2a's); on the others reader 1 is the row. */
const REFORMED = new Set((process.env.REFORMED ?? '').split(',').filter(Boolean));
/** Each tree's modules the reader-1 port reads (its own graph: imported from the tree's dir, as loadTree's are). */
const extra: Record<string, any> = {};
async function loadExtra(name: string, dir: string) {
  const m = (p: string) => import(/* @vite-ignore */ join(dir, 'src', p));
  extra[name] = { read: await m('ai/runner/read.ts'), tp: await m('ai/turnPlanner.ts'), runs: await m('ai/runs.ts'), syn: await m('ai/synergy.ts'), hv: await m('ai/handValues.ts') };
}
/** Reader 1's worth of the ranking's run action (runnerAI.ts rankMainActions' ask, as it builds it): W1 + the nudge, minus infinity where refused or filtered. */
function reader1(t: Tree, agent: any, s: GameState, action: any): number {
  const { read, tp, runs, syn, hv } = extra[t.name];
  const memory = agent.knownCards();
  const view = agent.planner ? tp.runnerDecisionView(s, memory) : s;
  const id = action.targetServerId;
  const ask = { server: id, options: { memory, wary: agent.synergy && syn.tuning.wary, successBonus: runs.chainReactionBonus(view, id) }, extra: agent.synergy ? syn.nudge(view, 'runner', action).bonus : 0 };
  return hv.inDecision(s, 'runner', () => read.rankRuns(view, [ask])[0]);
}

function play(t: Tree, d: Deal): Counts {
  t.clear();
  const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
  const r = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
  if (!c || !r) throw new Error(`deal ${d.seed}: deck not found`);
  const n: Counts = {};
  // Tracker R-147's count (the Runner rework ruling 2026-11-30 00:14Z): the deciding Runner's rankings whose first action
  // is a run worth at most 0 while a non-run action is offered (its own rankings only, not its planner's rollouts).
  // R-C2 Part 2a (brief rc2-part2a-one-scale.md rev 1, M8 / S6): "worth" is reader 1's, the run's own worth as the ranking's
  // rankRuns gives it (W1 + the nudge), not the row: on the 2a tree a run's row carries the board's charge for its clicks.
  // Read on both trees alike; on a tree before 2a it is the row itself (`r1Off` counts where it is not: 0 expected)
  const runner = t.createAgent('runner', 'normal');
  const rank = runner.rankMainActions.bind(runner);
  runner.rankMainActions = (s: GameState, legal?: unknown) => {
    const rows = rank(s, legal);
    const top = rows[0];
    if (top?.action.type === 'INITIATE_RUN' && Number.isFinite(top.score) && rows.some((x: any) => x.action.type !== 'INITIATE_RUN' && x.action.type !== 'END_TURN' && Number.isFinite(x.score))) {
      const w = reader1(t, runner, s, top.action);
      if (w <= 0) bump(n, 'firstRunNoGain');
      if (!REFORMED.has(t.name) && w !== top.score) bump(n, 'r1Off');
    }
    if (top) bump(n, 'rankings');
    return rows;
  };
  const g = new t.GameRunner(t.core.createInitialGameState(t.decks.deckGameSetup(d.seed, c, r)), { corp: t.createAgent('corp', 'normal'), runner });
  let run: Open | null = null;
  for (let i = 0; i < MAX_STEPS && !g.state.winner; i++) {
    const before: GameState = g.state;
    if (!g.step()) break;
    const after: GameState = g.state;
    const a: any = g.last;
    const actor = a?.player;
    if (before.activePlayer === 'runner' && after.activePlayer === 'corp') bump(n, 'turns');
    if (!before.activeRun && after.activeRun) {
      const prior = after.runsThisTurn.slice(0, -1).filter(x => x.server === after.activeRun!.server);
      run = { server: after.activeRun.server, idx: after.runsThisTurn.length - 1, score: after.runner.score, trashes: 0, bio: 0, ranBefore: prior.length > 0, failedBefore: prior.some(x => !x.successful) };
      bump(n, `runs:${cls(run.server)}`);
    }
    if (run) {
      for (let k = before.log.length; k < after.log.length; k++) if (TRASH.test(after.log[k].message)) run.trashes++;
      if (a?.type === 'BIOROID_BREAK') run.bio += Math.max(0, before.runner.clicks - after.runner.clicks);
    }
    const flat = after.winner === 'corp' && /flatline/i.test(after.winReason ?? '');
    if (flat && before.activePlayer === 'runner') {
      const br = before.activeRun;
      bump(n, `flat:${br?.encounter ? 'ice' : br && (br.phase === 'access' || br.breached) ? 'access' : br ? 'otherRun' : 'noRun'}`);
    }
    if (run && before.activeRun && (!after.activeRun || after.winner)) {
      const k = cls(run.server);
      const got = !!after.runsThisTurn[run.idx]?.successful || !!before.activeRun.isSuccessful;
      const br = before.activeRun;
      const end = got ? 'success' : flat ? 'flatline' : a?.type === 'JACK_OUT' ? 'jackOut' : a?.type === 'RESOLVE_PROMPT' && actor === 'runner' ? 'prompt' : br.encounter ? 'ice' : actor === 'corp' ? 'corp' : 'other';
      bump(n, `end:${end}`);
      const stole = after.runner.score > run.score;
      if (stole) bump(n, `steals:${k}`);
      if (run.trashes) bump(n, `trashes:${k}`, run.trashes);
      if (!stole && !run.trashes) bump(n, `nothing:${k}:${got ? 'in' : 'out'}`);
      if (run.bio) {
        bump(n, 'bioroid:runs');
        bump(n, 'bioroid:clicks', run.bio);
        if (got) bump(n, 'bioroid:in');
      }
      if (run.ranBefore) {
        bump(n, 'returns:n');
        if (got) bump(n, 'returns:in');
        if (run.failedBefore) {
          bump(n, 'returns:afterFail');
          if (got) bump(n, 'returns:afterFailIn');
        }
      }
      run = null;
    }
  }
  if (g.state.winner) bump(n, `winner:${g.state.winner}`);
  return n;
}

async function main() {
  const base = process.env.BASE;
  if (!base) throw new Error('BASE=<sha> is needed');
  process.env.ARM_BASE = base;
  const dirs = { base: dirname(armSource(root, shard)), branch: resolve('.') };
  const trees: Record<string, Tree> = {
    base: await loadTree('base', dirs.base),
    branch: await loadTree('branch', dirs.branch),
  };
  await loadExtra('base', dirs.base);
  await loadExtra('branch', dirs.branch);
  const sources: { pool: string; d: Deal }[] = [];
  for (const pool of POOLS) {
    const recs: Deal[] = JSON.parse(readFileSync(`scripts/runner-rework/b4/deals-${RECORDS[pool === 'batch' ? 0 : 1]}.json`, 'utf8'));
    for (const d of recs) if (!DEALS.length || DEALS.includes(String(d.seed))) sources.push({ pool, d });
  }
  const mine = sources.filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, sources: mine.length, base });
  for (const { pool, d } of mine) {
    for (const [name, t] of Object.entries(trees)) {
      try {
        out({ kind: 'deal', pool, seed: d.seed, tree: name, n: play(t, d) });
      } catch (e) {
        out({ kind: 'error', pool, seed: d.seed, tree: name, error: (e as Error).stack?.slice(0, 400) });
      }
    }
  }
  out({ kind: 'done', shard });
}
main().catch(e => {
  console.error(e);
  process.exit(1);
});
