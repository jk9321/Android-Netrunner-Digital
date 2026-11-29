/**
 * F136 phase B behaviour report (ruling rev 2 items 4 and 5; ai-script): on the g1 and NRDB g1 deals (deals.ts), every
 * game played by the tree's own agents. Nothing here plans: the deciding Corp's chooseAction is observed (the original
 * is called and its answer returned), and the pass is counted by the agent's own tallies (diagnostics planner.passIn /
 * passPicked, planner.decisions), never by a copy of its plan (M6). Per game:
 *   - every purge the Corp played, by what the board held when it chose it: `dead` (no virus counter on any installed
 *     card and no installed card with a virus_purged trigger: the bar, 0), `trigger` (a virus_purged card and no counter:
 *     Physarum Entangler, Heliamphora), `seeker` (the only counters are on Knowledge Seeker 36040's own ice: M9's row),
 *     `live` (other counters);
 *   - the tallies passIn, passPicked, decisions;
 *   - each pass turn (a Corp turn where a top-level decision picked the pass): every later click of that turn, with the
 *     clicks left and its kind: `follow` (a money click, no new planner decision: the pass's line replayed), `money`
 *     (an operation: the money step), `replan` (a new planner decision; `out` when it picked other than a money click),
 *     or the action's type (a held line's step, a score).
 * Runs on any tree: the liveness test is the engine's own count and the card scripts (the same test as corp/candidates.ts
 * purgeLive, which a base tree does not have; the pins in tests/f136DeadPurge.test.ts hold the two together).
 *
 *   SHARD=k/n npx vite-node scripts/f136-dead-purge/measure.ts -- [pool=g1|nrdb|both] [max=N]
 *   SEEDS=g1:2021,nrdb:1961 npx vite-node scripts/f136-dead-purge/measure.ts
 * Prints one JSON line per game. Sum: node scripts/f136-dead-purge/measure-sum.mjs <dir with the shard outputs>
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { createInitialGameState, getCardScript } from '../../src/core';
import type { GameAction, GameState } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { poolDeals } from './deals';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { HeuristicCorpAI } from '../../src/ai/corpAI';
import { installDiagnostics } from '../../src/ai/diagnostics';
import { allInstalledCards, counters } from '../../src/core/engine/cardEffects';
import { valueLoops } from '../../src/ai/valueModel';

const args = process.argv.slice(2).filter(a => a !== '--');
const pool = (args.find(a => a.startsWith('pool='))?.slice(5) ?? 'both') as 'g1' | 'nrdb' | 'both';
const max = Number(args.find(a => a.startsWith('max='))?.slice(4) ?? Infinity);
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const deals = [...(pool !== 'nrdb' ? poolDeals('g1') : []), ...(pool !== 'g1' ? poolDeals('nrdb') : [])];
const label = (a: any) => `${a.type}${a.cardInstanceId ? ':' + a.cardInstanceId : ''}${a.targetServerId ? '>' + a.targetServerId : ''}`;

const SEEKER = '36040';
function purgeKind(s: GameState): 'dead' | 'trigger' | 'seeker' | 'live' {
  const cards = allInstalledCards(s);
  const held = cards.filter(c => counters(c, 'virus') > 0);
  if (held.length && held.every(c => c.cardCode === SEEKER)) return 'seeker';
  if (held.length) return 'live';
  return cards.some(c => !!getCardScript(c.cardCode)?.triggers?.virus_purged) ? 'trigger' : 'dead';
}
const moneyClick = (a: GameAction) => a.type === 'GAIN_CREDIT' || a.type === 'USE_ABILITY';

const d = installDiagnostics();
let game: { corp: unknown } | null = null;
let depth = 0;
let rows: any = null;
const choose = HeuristicCorpAI.prototype.chooseAction;
HeuristicCorpAI.prototype.chooseAction = function (this: HeuristicCorpAI, state: GameState) {
  if (depth > 0 || !game || this !== game.corp) return choose.call(this, state);
  const t0 = { decisions: d.planner.decisions, passIn: d.planner.passIn, passPicked: d.planner.passPicked };
  const main = state.activePlayer === 'corp' && !state.activeRun && !state.pendingPrompts?.length;
  const kind = main ? purgeKind(state) : null;
  depth++;
  let played: GameAction;
  try {
    played = choose.call(this, state);
  } finally {
    depth--;
  }
  if (!main) return played;
  const replan = d.planner.decisions > t0.decisions;
  const picked = d.planner.passPicked > t0.passPicked;
  if (played.type === 'PURGE_VIRUS') rows.purges.push({ turn: state.turnNumber, clicks: state.corp.clicks, kind });
  const pt = rows.passTurns.at(-1);
  if (pt && pt.turn === state.turnNumber) {
    const how = replan ? (picked ? 'replan-pass' : moneyClick(played) ? 'replan' : 'replan-out') : moneyClick(played) ? 'follow' : played.type === 'PLAY_OPERATION_OR_EVENT' ? 'money' : played.type;
    pt.later.push({ clicks: state.corp.clicks, how, a: label(played) });
  } else if (picked) rows.passTurns.push({ turn: state.turnNumber, clicks: state.corp.clicks, first: label(played), later: [] });
  return played;
};

const only = (process.env.SEEDS ?? '').split(',').filter(Boolean);
let n = 0;
for (let i = 0; i < deals.length; i++) {
  if (only.length ? !only.includes(`${deals[i].pool}:${deals[i].seed}`) : i % shards !== shard) continue;
  if (n++ >= max) break;
  const deal = deals[i];
  valueLoops.clear();
  const before = { ...d.planner };
  rows = { purges: [], passTurns: [] };
  const started = Date.now();
  let crashed: string | undefined;
  let g: GameRunner | null = null;
  try {
    const agents = { corp: createAgent('corp'), runner: createAgent('runner') };
    game = agents;
    g = new GameRunner(createInitialGameState(deckGameSetup(deal.seed, deal.corp, deal.runner)), agents);
    for (let k = 0; k < 20000 && !g.state.winner; k++) if (!g.step()) break;
  } catch (e) {
    crashed = String((e as Error).message).slice(0, 200);
  }
  game = null;
  const log = (g?.state.log ?? []) as any[];
  const zeroLog = log.filter(e => /purge virus counters \(0 removed\)/i.test(String(e.message))).length;
  const tally = { decisions: d.planner.decisions - before.decisions, passIn: d.planner.passIn - before.passIn, passPicked: d.planner.passPicked - before.passPicked };
  console.log(JSON.stringify({ pool: deal.pool, seed: deal.seed, corp: deal.corp.name, runner: deal.runner.name, winner: g?.state.winner ?? null, turns: g?.state.turnNumber, secs: Math.round((Date.now() - started) / 1000), crashed, zeroLog, tally, ...rows }));
}
