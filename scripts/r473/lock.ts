/** Old and new Runner prompt scoring in step: the old plays, the new is asked each decision on a copy of the board.
 *  ARGS="deals=<path> [ordinary=1] [same=1]" SHARD=0/64 OUT_DIR=out bun scripts/r473/lock.ts */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { activePrompt, cardDef, createInitialGameState, type GameState } from '../../src/core';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { R473 } from '../../src/ai/runner/walkWorth';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const ARGS = process.env.ARGS ?? '';
const deals = JSON.parse(readFileSync(ARGS.match(/deals=(\S+)/)?.[1] ?? 'scripts/r473/lock3.json', 'utf8')) as [number, string, string][];
const out = process.env.OUT_DIR ?? 'out';
mkdirSync(out, { recursive: true });
const deck = (name: string) => STANDARD_POOL_DECKS.find(x => x.name === name)! as never;
const HELD = /^(A Perfect Flag|nobody has to drown|Twink by the Pool|KhusYUM|Up in Arms|goodstuff MuslihaT|BLUE TSUNAMI)/;
const rows: string[] = [];
for (const [seed, corp, runner] of deals.filter((_, i) => i % shards === shard)) {
  const held = HELD.test(corp) || HELD.test(runner);
  const setup = { ...createInitialGameState(deckGameSetup(seed, deck(corp), deck(runner))), stops: { corp: 'ai', runner: 'ai' } } as GameState;
  const agents = { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') };
  const shadow = { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') };
  const c = { corp: { n: 0, moved: 0, old: 0, new: 0 }, runner: { n: 0, moved: 0, old: 0, new: 0 } };
  const turns = new Map<number, { old: number; new: number }>();
  const moved: object[] = [];
  Object.assign(R473, { yes: 0, wrong: 0, fits: 0, ref: 0, refCorp: 0, predicted: null, audit: !/noaudit/.test(ARGS) });
  let n = 0;
  const ask = (side: 'corp' | 'runner', m: string) => (s: GameState, ...rest: unknown[]) => {
    const [mine, theirs] = [agents[side] as any, shadow[side] as any];
    const [copy, restCopy] = structuredClone([s, rest] as const);
    const old = () => { R473.on = false; const t = performance.now(); const a = mine[m](s, ...rest); return [a, performance.now() - t] as const; };
    const neu = () => { R473.on = !/same=1/.test(ARGS); const t = performance.now(); const a = theirs[m](copy, ...restCopy); const w = performance.now() - t; R473.on = false; return [a, w] as const; };
    let a, b, o, w;
    if (n % 2) { [b, w] = neu(); [a, o] = old(); } else { [a, o] = old(); [b, w] = neu(); }
    const k = c[side];
    k.n++; k.old += o; k.new += w; n++;
    if (side === 'runner' && s.activePlayer === 'runner') { const x = turns.get(s.turnNumber) ?? { old: 0, new: 0 }; x.old += o; x.new += w; turns.set(s.turnNumber, x); }
    if (JSON.stringify(a) !== JSON.stringify(b)) {
      k.moved++;
      if (!held) { const p = activePrompt(s) as any; moved.push({ side, m, n, turn: s.turnNumber, at: p ? `${p.kind} ${p.source ? cardDef(p.source).title : ''}` : s.activeRun?.phase ?? '', a, b }); writeFileSync(`${out}/moved-${seed}-${n}.json`, JSON.stringify(s)); }
    }
    return a;
  };
  const both = (side: 'corp' | 'runner') => Object.fromEntries(['chooseAction', 'chooseRez', 'chooseOffTurn'].filter(m => typeof (agents[side] as any)[m] === 'function').map(m => [m, ask(side, m)]));
  const g = new GameRunner(setup, { corp: both('corp') as never, runner: both('runner') as never });
  for (let i = 0; i < 20000 && !g.state.winner; i++) if (!g.step()) break;
  const { yes, wrong, fits, ref, refCorp } = R473;
  rows.push(JSON.stringify({ ...(held ? { held: true } : { seed, corp, runner, moved }), c, audit: { yes, wrong, fits, ref, refCorp }, turns: [...turns.values()].map(x => [Math.round(x.old), Math.round(x.new)]), winner: held ? undefined : g.state.winner }));
  writeFileSync(`${out}/rows-${shard}.jsonl`, rows.join('\n') + '\n');
}
console.log(`${rows.length} games`);
