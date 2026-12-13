/**
 * R-308 lockstep timing: plays a fixture's decks with the BASE AI on both sides (OLD_AI, a checkout of the base) and at
 * every Corp main-phase decision also asks this tree's Corp on a copy, timing both calls (order alternated): paired Corp
 * ms per decision, old vs new, on the same boards.
 *   OLD_AI=/path/to/base npx vite-node scripts/r308/time.ts -- <fixture> [off] [max turn]
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { GameState, createInitialGameState } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent } from '../../src/ai';
import type { Agent } from '../../src/ai/agent';

const old = (await import(resolve(process.env.OLD_AI ?? 'old', 'src/ai/index.ts'))) as { createAgent: typeof createAgent };
const oldPlayout = (await import(resolve(process.env.OLD_AI ?? 'old', 'src/ai/playout.ts'))) as { GameRunner: new (s: GameState, a: Record<string, Agent>) => { state: GameState; step(): boolean } };
const [file, offArg, maxArg] = process.argv.slice(2).filter(a => a !== '--');
const r = JSON.parse(readFileSync(`tests/fixtures/human-games/${file}`, 'utf8'));
const seed = (r.config.seed + Number(offArg ?? 0) * 7919) >>> 0;
const maxTurn = Number(maxArg ?? 60);
const fresh = createAgent('corp');
const t = { n: 0, oldMs: 0, newMs: 0 };
const base = old.createAgent('corp');
const corp: Agent = Object.create(base);
corp.chooseAction = (s: GameState) => {
  if (s.activeRun || s.pendingPrompts.length || s.activePlayer !== 'corp') return base.chooseAction(s);
  const copy = structuredClone(s);
  const timeNew = () => { const t0 = performance.now(); fresh.chooseAction(copy); t.newMs += performance.now() - t0; };
  let a;
  const t0 = performance.now();
  if (t.n % 2) { timeNew(); const t1 = performance.now(); a = base.chooseAction(s); t.oldMs += performance.now() - t1; }
  else { a = base.chooseAction(s); t.oldMs += performance.now() - t0; timeNew(); }
  t.n++;
  return a;
};
const gr = new oldPlayout.GameRunner(createInitialGameState(deckGameSetup(seed, r.config.corpDeck, r.config.runnerDeck)), { corp, runner: old.createAgent('runner') });
for (let i = 0; i < 6000 && !gr.state.winner && gr.state.turnNumber <= maxTurn; i++) if (!gr.step()) break;
console.log('TIME ' + JSON.stringify({ game: `${file}#${offArg ?? 0}`, turn: gr.state.turnNumber, decisions: t.n, oldMs: Math.round(t.oldMs), newMs: Math.round(t.newMs), ratio: +(t.newMs / t.oldMs).toFixed(3) }));
