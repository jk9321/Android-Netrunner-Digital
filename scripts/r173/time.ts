/**
 * R-173 same-board time: recorded Standard games replayed; at every Runner decision three Runners are asked in a rotating
 * order: beta's (A), the averaged arm (B, scripts/r173/lib.ts), and beta's again (C, the control). Prints the time of each.
 *   REC=<dir of games-*.jsonl> SHARD=0/4 MIN=12 bun scripts/r173/time.ts
 */
import { readdirSync, readFileSync } from 'node:fs';
import { activePrompt, actingSide, createInitialGameState, executeAction, type GameAction, type GameState } from '../../src/core';
import { createAgent } from '../../src/ai';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { averaged, inRule } from './lib';

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const D = process.env.REC!, END = Date.now() + Number(process.env.MIN ?? 12) * 60e3;
const [k0, of] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const deck = (n: string) => STANDARD_POOL_DECKS.find(d => d.name === n)!;
let gi = 0;
outer: for (const f of (readdirSync(D, { recursive: true }) as string[]).filter(f => /games-.*jsonl$/.test(f)).sort()) for (const l of readFileSync(`${D}/${f}`, 'utf8').split('\n')) {
  if (!l.startsWith('{"config"')) continue; if (gi++ % of !== k0) continue; if (Date.now() > END) break outer;
  const g = JSON.parse(l);
  let s: GameState = { ...createInitialGameState(deckGameSetup(g.config.seed, deck(g.config.corp) as never, deck(g.config.runner) as never)), stops: g.startStops };
  const A = createAgent('runner'), B = createAgent('runner'), C = createAgent('runner');
  const ask: Record<string, (x: GameState) => void> = {
    A: x => A.chooseAction(x),
    B: x => { const a = B.chooseAction(x); const p = activePrompt(x); if (p?.side === 'runner' && a.type === 'RESOLVE_PROMPT' && inRule(x)) averaged(x, (B as Any).memory, a); },
    C: x => C.chooseAction(x),
  };
  const ms: Record<string, number> = { A: 0, B: 0, C: 0 }; let n = 0;
  for (const m of g.moves as GameAction[]) {
    const p = activePrompt(s);
    if (p ? p.side === 'runner' : actingSide(s) === 'runner') {
      const order = [['A', 'B', 'C'], ['B', 'C', 'A'], ['C', 'A', 'B']][n++ % 3];
      for (const k of order) { const t = performance.now(); try { ask[k](s); } catch { /* an older engine's board */ } ms[k] += performance.now() - t; }
    }
    try { s = executeAction(s, m); } catch { break; }
  }
  console.log(JSON.stringify({ seed: g.config.seed, decisions: n, A: Math.round(ms.A), B: Math.round(ms.B), C: Math.round(ms.C) }));
}
