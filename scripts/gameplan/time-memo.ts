/**
 * Corp time and memo hit rate (F191 cost check; memo counters exist only in scratch-patched trees, else NaN). From R-308's
 * lockstep timing: plays a fixture's decks with the BASE AI on both sides (OLD_AI, a checkout of the base) and at
 * every Corp main-phase decision also asks this tree's Corp on a copy, timing both calls (order alternated): paired Corp
 * ms per decision, old vs new, on the same boards.
 *   OLD_AI=/path/to/base npx vite-node scripts/gameplan/time-memo.ts -- <fixture> [off] [max turn]
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { GameState, createInitialGameState } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent } from '../../src/ai';
import type { Agent } from '../../src/ai/agent';

const old = (await import(resolve(process.env.OLD_AI ?? 'old', 'src/ai/index.ts'))) as { createAgent: typeof createAgent };
type Stats = { hits: number; misses: number };
const oldStats = ((await import(resolve(process.env.OLD_AI ?? 'old', 'src/ai/valueModel.ts'))) as { memoStats?: Stats }).memoStats;
const newStats = ((await import('../../src/ai/valueModel')) as { memoStats?: Stats }).memoStats;
const m = { oldHits: 0, oldMiss: 0, newHits: 0, newMiss: 0 };
const counted = (st: Stats | undefined, fn: () => void): [number, number] => { const h = st?.hits ?? 0, x = st?.misses ?? 0; fn(); return [(st?.hits ?? 0) - h, (st?.misses ?? 0) - x]; };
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
  const timeNew = () => { const t0 = performance.now(); const [h, x] = counted(newStats, () => fresh.chooseAction(copy)); t.newMs += performance.now() - t0; m.newHits += h; m.newMiss += x; };
  let a = undefined as unknown as ReturnType<Agent["chooseAction"]>;
  const t0 = performance.now();
  if (t.n % 2) { timeNew(); const t1 = performance.now(); const [h, x] = counted(oldStats, () => (a = base.chooseAction(s))); t.oldMs += performance.now() - t1; m.oldHits += h; m.oldMiss += x; }
  else { const [h, x] = counted(oldStats, () => (a = base.chooseAction(s))); t.oldMs += performance.now() - t0; m.oldHits += h; m.oldMiss += x; timeNew(); }
  t.n++;
  return a;
};
const gr = new oldPlayout.GameRunner(createInitialGameState(deckGameSetup(seed, r.config.corpDeck, r.config.runnerDeck)), { corp, runner: old.createAgent('runner') });
for (let i = 0; i < 6000 && !gr.state.winner && gr.state.turnNumber <= maxTurn; i++) if (!gr.step()) break;
console.log('TIME ' + JSON.stringify({ game: `${file}#${offArg ?? 0}`, turn: gr.state.turnNumber, decisions: t.n, oldMs: Math.round(t.oldMs), newMs: Math.round(t.newMs), ratio: +(t.newMs / t.oldMs).toFixed(3), oldHitRate: +(m.oldHits / (m.oldHits + m.oldMiss)).toFixed(4), newHitRate: +(m.newHits / (m.newHits + m.newMiss)).toFixed(4), oldMemo: m.oldHits + m.oldMiss, newMemo: m.newHits + m.newMiss }));
