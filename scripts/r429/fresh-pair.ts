/**
 * R-429 fresh-deal pair (count-only, never merges): today's Normal Corp v today's Normal Runner on 2,700 NEW Standard
 * deals (R-399's pairings, 12 a pairing, seeds 430000-432699). One JSON line a game: winner and how, scores, turns, per-side agent ms, and the behaviour lines
 * R-D's ruling asks for. Runner: runs by target (known bare, unknown bare, empty, iced remotes; HQ, R&D, Archives), the
 * runs started by the click action, the runs that end in an access trash by target, access trashes, end-of-turn
 * discards, Runner turns and those ending on 0-1 cards in the grip. Corp: agendas held in HQ at each Corp turn's start, installs, advances, rezzes and the credits they took.
 * Base and arms run this same script on their own trees (arms differ by PLAN_OFF).
 *   ai-script script=r429/fresh-pair split=256 (SHARD k/n, OUT_DIR)
 */
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cardDef, createInitialGameState, type GameState } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { GameRunner } from '../../src/ai/playout';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { createAgent } from '../../src/ai';
import { valueLoops } from '../../src/ai/valueModel';
import { TurnFlag, turnFlag } from '../../src/core/engine/cardEffects';
import { activePrompt } from '../../src/core';
import { aiCacheClears } from '../cache-clears';
import { applyPlanOff, sideOff } from '../../src/ai/synergy';
import { plan } from '../../src/ai/pricing';

// The arms differ by PLAN_OFF (corp:trashReward, runner:trashReward): applied here, as every batch script does
applyPlanOff(process.env.PLAN_OFF ?? '');
console.log('PLAN_OFF', process.env.PLAN_OFF ?? '', 'sideOff', JSON.stringify(sideOff), 'runnerDeals', String((plan() as { runnerDeals?: boolean }).runnerDeals));

const deckNamed = (name: string) => {
  const d = STANDARD_POOL_DECKS.find(x => x.name === name);
  if (!d) throw new Error('no deck ' + name);
  return d;
};
const deals = JSON.parse(readFileSync(new URL('./fresh-deals.json', import.meta.url), 'utf8')) as [number, string, string][];
type Agent = ReturnType<typeof createAgent>;
type Tally = Record<string, number>;
const bump = (t: Tally, k: string, by = 1) => { t[k] = (t[k] ?? 0) + by; };
/** Every choose* call of `agent` timed (outermost only); chooseAction's picks tallied by type. */
function timed(agent: Agent, picks: Tally): { agent: Agent; clock: { ms: number } } {
  const clock = { ms: 0, depth: 0 };
  for (const key of Object.getOwnPropertyNames(Object.getPrototypeOf(agent))) {
    const f = (agent as unknown as Record<string, unknown>)[key];
    if (key === 'constructor' || typeof f !== 'function' || !/^choose/.test(key)) continue;
    (agent as unknown as Record<string, unknown>)[key] = (...a: unknown[]) => {
      if (clock.depth > 0) return (f as (...x: unknown[]) => unknown).apply(agent, a);
      const t = performance.now();
      clock.depth++;
      try {
        const out = (f as (...x: unknown[]) => unknown).apply(agent, a);
        const type = (out as { type?: string } | null)?.type;
        if (key === 'chooseAction' && type) bump(picks, type);
        return out;
      } finally {
        clock.depth--;
        clock.ms += performance.now() - t;
      }
    };
  }
  return { agent, clock };
}
/** The run's target as the Runner sees it before the run starts. */
function target(s: GameState, server: string): string {
  if (server === 'hq' || server === 'rd' || server === 'archives') return server;
  const sv = s.corp.servers[server];
  if (!sv) return 'remote:gone';
  if (sv.ice.length) return 'remote:iced';
  if (!sv.root.length) return 'remote:empty';
  const known = sv.root.every(c => c.isRezzed || c.faceUp || (c as { runnerKnows?: boolean }).runnerKnows);
  return known ? 'remote:known-bare' : 'remote:unknown-bare';
}
const rezzed = (s: GameState) => Object.values(s.corp.servers).reduce((n, sv) => n + sv.ice.filter(c => c.isRezzed).length + sv.root.filter(c => c.isRezzed).length, 0);
function game(seed: number, corpName: string, runnerName: string, out: string) {
  const s0 = createInitialGameState(deckGameSetup(seed, deckNamed(corpName) as never, deckNamed(runnerName) as never));
  const corpPicks: Tally = {};
  const runnerPicks: Tally = {};
  const corp = timed(createAgent('corp', 'normal'), corpPicks);
  const runner = timed(createAgent('runner', 'normal'), runnerPicks);
  const gr = new GameRunner({ ...s0, stops: { corp: 'ai', runner: 'ai' } }, { corp: corp.agent, runner: runner.agent });
  const loops0 = [...valueLoops.values()].reduce((n, v) => n + v, 0);
  const t0 = Date.now();
  const runs: Tally = {};
  const trashRuns: Tally = {};
  let open: { cls: string; turn: number; flag: number } | undefined;
  let runnerTurns = 0, lowEnds = 0, trashes = 0, disc = 0, rezzes = 0, rezSpend = 0, corpTurns = 0, heldAgendas = 0, lastCorpTurn = -1;
  let n = 0;
  while (n++ < 20000 && !gr.state.winner && Date.now() - t0 < 40 * 60 * 1000) {
    const s = gr.state;
    if (s.activePlayer === 'corp' && s.turnNumber !== lastCorpTurn) {
      lastCorpTurn = s.turnNumber;
      corpTurns++;
      heldAgendas += s.corp.hq.filter(c => cardDef(c).type_code === 'agenda').length;
    }
    const p = activePrompt(s) as { kind?: string; side?: string; count?: number } | undefined;
    if (p?.kind === 'discard' && p.side === 'runner') disc += p.count ?? 0;
    const credits = s.corp.credits;
    const rz = rezzed(s);
    const tf = turnFlag(s, TurnFlag.accessTrashes);
    if (!gr.step()) break;
    const t = gr.state;
    // A Runner turn ends when the turn passes to the Corp; turns ending on 0-1 cards in the grip
    if (s.activePlayer === 'runner' && t.activePlayer !== 'runner') { runnerTurns++; if (t.runner.grip.length <= 1) lowEnds++; }
    if (t.turnNumber === s.turnNumber && turnFlag(t, TurnFlag.accessTrashes) > tf) trashes += turnFlag(t, TurnFlag.accessTrashes) - tf;
    if (rezzed(t) > rz) { rezzes += rezzed(t) - rz; rezSpend += Math.max(0, credits - t.corp.credits); }
    if (t.activeRun && !open) {
      // Classed on the board before the step that started it
      const cls = target(s, t.activeRun.server);
      bump(runs, cls);
      open = { cls, turn: t.turnNumber, flag: turnFlag(t, TurnFlag.accessTrashes) };
    }
    if (open && !t.activeRun) {
      if (t.turnNumber === open.turn && turnFlag(t, TurnFlag.accessTrashes) > open.flag) bump(trashRuns, open.cls);
      open = undefined;
    }
  }
  const s = gr.state;
  const loops = [...valueLoops.values()].reduce((m, v) => m + v, 0) - loops0;
  appendFileSync(out, JSON.stringify({
    seed, corp: corpName, runner: runnerName, winner: s.winner ?? null, how: s.winReason ?? null, cs: s.corp.score, rs: s.runner.score, turns: s.turnNumber,
    corpMs: Math.round(corp.clock.ms), runnerMs: Math.round(runner.clock.ms), loops,
    runs, trashRuns, clickRuns: runnerPicks.INITIATE_RUN ?? 0, trashes, disc, runnerTurns, lowEnds, runnerPicks,
    corpTurns, heldAgendas, installs: corpPicks.INSTALL_CARD ?? 0, advances: corpPicks.ADVANCE_CARD ?? 0, rezzes, rezSpend,
  }) + '\n');
}
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const outFile = join(process.env.OUT_DIR ?? '.', 'rows.jsonl');
const from = Number(process.env.FROM ?? 0), n = Number(process.env.N ?? deals.length);
deals.slice(from, from + n).forEach((d, j) => {
  if (j % shards !== shard) return;
  for (const clear of Object.values(aiCacheClears)) clear();
  game(d[0], d[1], d[2], outFile);
});
