/**
 * F136 phase A2/A3 (ai-script): on the g1 pool (every shipped pairing, game 0, corp-losses seeds) and the NRDB g1 pool
 * (decks vp-, lib-), every Corp planner decision as played, with:
 *   - the pick, its line and behind mark in the order, its clicks, the clicks left (A2: a behind pick that spends every
 *     remaining click, purge first);
 *   - the virus counters on the board when the pick is a purge (A2: dead purges), and every "(0 removed)" purge in the log;
 *   - each candidate's value and reply sample values, and whether its playout drew from R&D (the A1 cause: a drawn card
 *     held fixed across the reply samples);
 *   - with ARGS a3: the credits-to-end-of-turn line (gain a credit with every click left) scored the planner's way in the
 *     decision's own frame, against the planner's best (A3).
 * Measurement only: the Corp agent's plan() is wrapped (same planTurn call, same reply); its pick is returned unchanged.
 *
 *   SHARD=k/n npx vite-node scripts/archive/f136-dead-purge/count.ts -- [a3] [pool=g1|nrdb|both] [max=N]
 * Prints one JSON line per game. Sum: node scripts/archive/f136-dead-purge/sum.mjs <dir with the shard outputs>
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { createInitialGameState } from '../../../src/core';
import type { GameAction, GameState } from '../../../src/core';
import { deckGameSetup } from '../../../src/data/decks';
import { poolDeals } from '../../f136-dead-purge/deals';
import { createAgent } from '../../../src/ai';
import { GameRunner } from '../../../src/ai/playout';
import { HeuristicCorpAI } from '../../../src/ai/corpAI';
import { planTurn, corpDecisionView, decisionSeedFor } from '../../../src/ai/turnPlanner';
import { runnerReply } from '../../../src/ai/runnerReply';
import { plannerIntake } from '../../../src/ai/corp/candidates';
import { playoutLine } from '../../../src/ai/corp/core';
import { plan, pricing, withPricing } from '../../../src/ai/pricing';
import { installDiagnostics } from '../../../src/ai/diagnostics';
import { builtBoard } from '../../../src/ai/boards';
import { allInstalledCards, counters } from '../../../src/core/engine/cardEffects';
import { evaluate } from '../../../src/ai/evaluate';
import { valueLoops } from '../../../src/ai/valueModel';

const args = process.argv.slice(2).filter(a => a !== '--');
const A3 = args.includes('a3');
const pool = (args.find(a => a.startsWith('pool='))?.slice(5) ?? 'both') as 'g1' | 'nrdb' | 'both';
const max = Number(args.find(a => a.startsWith('max='))?.slice(4) ?? Infinity);
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const r2 = (x: number) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : x === Infinity ? 1e9 : -1e9);
const label = (a: any) => `${a.type}${a.cardInstanceId ? ':' + a.cardInstanceId : ''}${a.targetServerId ? '>' + a.targetServerId : ''}`;

const deals = [...(pool !== 'nrdb' ? poolDeals('g1') : []), ...(pool !== 'g1' ? poolDeals('nrdb') : [])];

// The virus counters a purge would remove (the engine's own count: purgeVirusCounters reads card.tokens on every installed card)
const virusOnBoard = (s: GameState): number => allInstalledCards(s).reduce((n, c) => n + counters(c, 'virus'), 0);
const leafOf = (x: GameState) => withPricing({ leaves: [...pricing().leaves, { side: 'corp', plan: plan() }] }, () => evaluate(x, 'corp'));

// One row per planner decision of the game being played
let rows: any[] = [];
let candOut: { values: number[]; actions: GameAction[] } | null = null;
const d = installDiagnostics();
d.onCandidates = (side, values, actions) => {
  if (side === 'corp') candOut = { values: [...values], actions: [...actions] };
};
(HeuristicCorpAI.prototype as any).plan = function (this: any, state: GameState, ranked: any[]) {
  const rollout = new HeuristicCorpAI({ synergy: this.synergy, planner: false });
  const me = { samples: [] as number[][], drew: [] as boolean[], rootRd: new Set(state.corp.rd.map(c => c.instanceId)) };
  candOut = null;
  const reply = plan().runnerReply
    ? (s: GameState, leaf: (s: GameState) => number) => {
        const vals: number[] = [];
        me.samples.push(vals);
        me.drew.push(s.corp.hq.some(c => me.rootRd.has(c.instanceId)));
        return runnerReply(s, this.synergy, x => {
          const v = leaf(x);
          vals.push(v);
          return v;
        });
      }
    : undefined;
  const pick = planTurn(state, 'corp', ranked, { rank: s => rollout.rankMainActions(s), answer: s => rollout.chooseAction(s), reply, memory: this.planMemory, intake: plannerIntake, line: () => playoutLine(structuredClone(this.memory.heldLine), (s, held) => rollout.rankMainActions(s, undefined, held)) }, this.synergy);
  const got = candOut as { values: number[]; actions: GameAction[] } | null;
  if (!pick || !got) return pick;
  const find = (a: GameAction) => ranked.find(r => JSON.stringify(r.action) === JSON.stringify(a));
  const pr = find(pick);
  const clicks = state.corp.clicks;
  let after: GameState | null;
  try {
    after = builtBoard(state, pick);
  } catch {
    after = null;
  }
  const cost = after ? clicks - after.corp.clicks : null;
  const row: any = {
    turn: state.turnNumber,
    clicks,
    credits: state.corp.credits,
    pick: label(pick),
    line: pr?.line,
    behind: !!pr?.behind,
    cost,
    orderFirst: ranked[0] ? label(ranked[0].action) : null,
    cands: got.actions.map((a, i) => ({ a: label(a), v: r2(got.values[i]), line: find(a)?.line, behind: !!find(a)?.behind, s: me.samples[i]?.map(r2), drew: me.drew[i] })),
  };
  if (pick.type === 'PURGE_VIRUS') row.virus = virusOnBoard(state);
  if (A3) {
    // The credits-to-end-of-turn line, in the planner's frame on the decision's root, scored as the planner scores a line
    try {
      row.credits3 = withPricing({ frozen: true, decisionSeed: decisionSeedFor(state, 'corp') }, () => {
        let s = corpDecisionView(state);
        for (let i = 0; i < 6 && s.corp.clicks > 0; i++) s = builtBoard(s, { type: 'GAIN_CREDIT', player: 'corp' } as GameAction);
        return r2(plan().runnerReply ? runnerReply(s, this.synergy, leafOf) : leafOf(s));
      });
    } catch (e) {
      row.credits3 = `failed ${(e as Error).message}`.slice(0, 80);
    }
  }
  rows.push(row);
  return pick;
};

// What the Corp actually played after each planner decision (the pipeline after the planner: money step, two-turn line, tagFirst)
const choose = HeuristicCorpAI.prototype.chooseAction;
HeuristicCorpAI.prototype.chooseAction = function (this: HeuristicCorpAI, state: GameState) {
  const before = rows.length;
  const played = choose.call(this, state);
  if (rows.length === before + 1 && (this as any).planner) rows[before].played = label(played);
  return played;
};

// SEEDS=g1:1011,nrdb:2041 plays only those deals (local traces)
const only = (process.env.SEEDS ?? '').split(',').filter(Boolean);
let n = 0;
for (let i = 0; i < deals.length; i++) {
  if (only.length ? !only.includes(`${deals[i].pool}:${deals[i].seed}`) : i % shards !== shard) continue;
  if (n++ >= max) break;
  const deal = deals[i];
  rows = [];
  valueLoops.clear();
  const started = Date.now();
  let crashed: string | undefined;
  let g: GameRunner | null = null;
  try {
    g = new GameRunner(createInitialGameState(deckGameSetup(deal.seed, deal.corp, deal.runner)), { corp: createAgent('corp'), runner: createAgent('runner') });
    for (let k = 0; k < 20000 && !g.state.winner; k++) if (!g.step()) break;
  } catch (e) {
    crashed = String((e as Error).message).slice(0, 200);
  }
  const log = (g?.state.log ?? []) as any[];
  const zeroPurges = log.filter(e => /purge virus counters \(0 removed\)/i.test(String(e.message))).map(e => ({ turn: e.turn, msg: String(e.message).slice(0, 120) }));
  const allPurges = log.filter(e => /purge/i.test(String(e.message))).length;
  console.log(JSON.stringify({ pool: deal.pool, seed: deal.seed, corp: deal.corp.name, runner: deal.runner.name, winner: g?.state.winner ?? null, turns: g?.state.turnNumber, secs: Math.round((Date.now() - started) / 1000), crashed, zeroPurges, allPurges, rows }));
}
