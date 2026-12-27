/**
 * Psi Game bids by the stakes (src/ai/psiBid.ts) against the fixed odds they replaced, on the same deals: Corp lists with
 * Adrian Seis (the only Psi card in any list of ours) against the Standard pool's Runners. Measurement only.
 *   ARGS="n=90 base=700000 arms=own,oldCorp,oldRunner" SHARD=0/4 bun scripts/psi-bids/play.ts
 * arms: own first, both sides as built; oldCorp / oldRunner, that side's bids at the fixed 45/35/20 (its real prompts; look-aheads
 * keep today's). lists=pool: the Standard pool's Corps (no Psi card), to compare move for move with another tree.
 * A deal whose own game had no Psi Game is the same game in the other arms: it is played once and written again (same: true).
 * One JSON line a game: the winner, points, turns, seconds, a hash of the moves, and each Psi Game.
 */
import { GameAction, GameState, SideCode, activePrompt, cardDef, createInitialGameState } from '../../src/core';
import { isPsiStep } from '../../src/core/scripts/effects';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { IDENTITY_TEST_DECKS } from '../../src/data/testDecks/identityDecks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

const ARGS = process.env.ARGS ?? '';
const arg = (k: string, d: string) => ARGS.match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const lists = arg('lists', 'nrdb-honest-pt,nrdb-lizard-enforcement,lib-a-teia-startup');
const all = [...NRDB_TEST_DECKS, ...IDENTITY_TEST_DECKS, ...STANDARD_POOL_DECKS];
const corps = lists === 'pool' ? STANDARD_POOL_DECKS.filter(d => d.side === 'corp') : lists.split(',').map(id => all.find(d => d.id === id)!);
const runners = STANDARD_POOL_DECKS.filter(d => d.side === 'runner');
const base = Number(arg('base', '700000'));

/** The bid before R-118: 0, 1, 2 at 45, 35, 20, whatever the stakes. */
function fixedBid(state: GameState, side: SideCode, options: string[]): string {
  const weights = ([['0', 0.45], ['1', 0.35], ['2', 0.2]] as [string, number][]).filter(([id]) => options.includes(id));
  let h = 2166136261;
  for (const ch of `${state.id}:${state.turnNumber}:${side}:${state.log.length}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  let roll = (((h >>> 0) % 10000) / 10000) * weights.reduce((n, [, w]) => n + w, 0);
  for (const [id, w] of weights) {
    if (roll < w) return id;
    roll -= w;
  }
  return weights[0][0];
}
const bidPrompt = (s: GameState) => {
  const p = activePrompt(s);
  return p?.kind === 'effect_choice' && isPsiStep(p.source.step) ? p : undefined;
};
function agent(side: SideCode, old: boolean) {
  const a = createAgent(side, 'normal');
  if (!old) return a;
  const choose = a.chooseAction.bind(a);
  a.chooseAction = (s: GameState): GameAction => {
    const p = bidPrompt(s);
    if (!p || p.side !== side) return choose(s);
    return { type: 'RESOLVE_PROMPT', player: side, promptId: p.id, choice: { kind: 'effect_choice', optionId: fixedBid(s, side, p.options.map(o => o.id)) } };
  };
  return a;
}

for (let i = shard; i < Number(arg('n', '12')); i += shards) {
  const corp = corps[i % corps.length];
  const runner = runners[Math.floor(i / corps.length) % runners.length];
  let own: Record<string, unknown> | undefined;
  for (const arm of arg('arms', 'own').split(',')) {
    if (own && !(own.psi as unknown[]).length) {
      console.log(JSON.stringify({ ...own, arm, same: true }));
      continue;
    }
    const t0 = performance.now();
    const s0 = createInitialGameState(deckGameSetup(base + i, corp as never, runner as never));
    const game = new GameRunner({ ...s0, stops: { corp: 'ai', runner: 'ai' } }, { corp: agent('corp', arm === 'oldCorp'), runner: agent('runner', arm === 'oldRunner') });
    let hash = 2166136261;
    let steps = 0;
    const psi: { t: number; at?: string; pts: number; cc: number; rc: number; corp: string; runner?: string }[] = [];
    for (; steps < 20000 && !game.state.winner; steps++) {
      const s = game.state;
      const p = bidPrompt(s);
      if (!game.step()) break;
      const move = game.last as GameAction;
      for (const ch of JSON.stringify(move)) hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619);
      if (p && move.type === 'RESOLVE_PROMPT' && move.choice.kind === 'effect_choice') {
        const at = s.activeRun?.server;
        const held = at === 'hq' ? s.corp.hq : [];
        const root = at ? (s.corp.servers[at]?.root ?? []) : [];
        if (p.side === 'corp') psi.push({ t: s.turnNumber, at, pts: [...held, ...root].reduce((n, c) => n + (cardDef(c).agenda_points ?? 0), 0), cc: s.corp.credits, rc: s.runner.credits, corp: move.choice.optionId });
        else psi[psi.length - 1].runner = move.choice.optionId;
      }
    }
    const s = game.state;
    const row = { i, arm, corp: corp.id, runner: runner.id, w: s.winner, cp: s.corp.score, rp: s.runner.score, t: s.turnNumber, sec: +((performance.now() - t0) / 1000).toFixed(1), steps, hash: hash >>> 0, psi };
    if (arm === 'own') own = row;
    console.log(JSON.stringify(row));
  }
}
