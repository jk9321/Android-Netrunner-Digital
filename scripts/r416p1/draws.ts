/**
 * R-416 part 1 draw-rate check (count-only, never merges): the Standard deals played with the one-step inner rate off
 * (R416P1=0) or on (R416P1=1, read by handValues.ts at load); per game the Runner's DRAW picks by grip size, its turns
 * ending with a hand-size discard, and its turns ending with grip 0-1. Pair base and arm runs by deal.
 *   ai-script script=r416p1/draws split=256 args "R416P1=0|1"
 */
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { activePrompt, createInitialGameState } from '../../src/core';
import { actingSide } from '../../src/core/engine/priority';
import { deckGameSetup } from '../../src/data/decks';
import { GameRunner } from '../../src/ai/playout';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { createAgent } from '../../src/ai';
import { R416P1 } from '../../src/ai/handValues';
import { aiCacheClears } from '../cache-clears';

const deckNamed = (name: string) => {
  const d = STANDARD_POOL_DECKS.find(x => x.name === name);
  if (!d) throw new Error('no deck ' + name);
  return d;
};
const all = JSON.parse(readFileSync(new URL('../r399/std-deals.json', import.meta.url), 'utf8')) as [number, string, string][];
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const out = join(process.env.OUT_DIR ?? '.', 'rows.jsonl');
R416P1.on = process.env.R416P1 === '1' || (process.env.ARGS ?? '').split(' ').includes('R416P1=1');

all.forEach((d, j) => {
  if (j % shards !== shard) return;
  for (const c of Object.values(aiCacheClears)) c();
  const s0 = createInitialGameState(deckGameSetup(d[0], deckNamed(d[1]) as never, deckNamed(d[2]) as never));
  const gr = new GameRunner({ ...s0, stops: { corp: 'ai', runner: 'ai' } }, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  const t0 = Date.now();
  const r = { draws: 0, drawFull: 0, drawLow: 0, mainPicks: 0, turns: 0, discardTurns: 0, endLow: 0 };
  let n = 0, discardThisTurn = false;
  while (n++ < 20000 && !gr.state.winner && Date.now() - t0 < 40 * 60 * 1000) {
    const s = gr.state;
    const p = activePrompt(s) as any;
    const runnerMain = s.activePlayer === 'runner' && actingSide(s) === 'runner' && !p && !s.activeRun && !(s.priority && s.priority.holder !== s.activePlayer);
    if (p && p.side === 'runner' && p.kind === 'discard') discardThisTurn = true;
    const grip = s.runner.grip.length, limit = s.runner.handSizeLimit ?? 5;
    const wasRunnerTurn = s.activePlayer === 'runner';
    if (!gr.step()) break;
    if (runnerMain) {
      r.mainPicks++;
      if ((gr.last as any)?.type === 'DRAW_CARD') {
        r.draws++;
        if (grip >= limit) r.drawFull++;
        if (grip <= 2) r.drawLow++;
      }
    }
    if (wasRunnerTurn && gr.state.activePlayer !== 'runner') {
      r.turns++;
      if (discardThisTurn) r.discardTurns++;
      if (gr.state.runner.grip.length <= 1) r.endLow++;
      discardThisTurn = false;
    }
  }
  const s = gr.state;
  appendFileSync(out, JSON.stringify({ seed: d[0], corp: d[1], runner: d[2], arm: R416P1.on, winner: s.winner ?? null, T: s.turnNumber, ...r, passes: R416P1.passes, ms: Date.now() - t0 }) + '\n');
});
