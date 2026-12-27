/**
 * R-491 script test: the Umbrella plan (pilot.ts) against today's Runner on the same deals, one JSON line a pair.
 *   ARGS="from=48350000 n=96" SHARD=0/64 bun scripts/r491/pair.ts
 */
import { createInitialGameState, type GameState } from '../../src/core';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { isUmbrellaList, Pilot } from './pilot';
import { T } from './search';

/* eslint-disable @typescript-eslint/no-explicit-any */
const HELD = ['std-a-perfect-flag', 'std-nobody-has-to-drown', 'std-twink-by-the-pool'];
const a = Object.fromEntries((process.env.ARGS ?? '').split(' ').filter(Boolean).map(x => x.split('=')));
const [k, of] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const corps = STANDARD_POOL_DECKS.filter(d => d.side === 'corp' && !HELD.includes(d.id));
const deck = STANDARD_POOL_DECKS.find(d => d.id === 'std-umbrella-supremacy')!;
function play(seed: number, corp: any, plan: boolean): any {
  const s0 = { ...createInitialGameState(deckGameSetup(seed, corp, deck)), stops: { corp: 'ai', runner: 'ai' } } as GameState;
  if (!isUmbrellaList(s0)) throw new Error('not the list');
  const agent: any = plan ? new Pilot() : createAgent('runner', 'normal');
  const ms: Record<number, number> = {};
  const timed = { side: 'runner', chooseAction: (s: GameState) => { const t = performance.now(); const r = agent.chooseAction(s); ms[s.turnNumber] = (ms[s.turnNumber] ?? 0) + performance.now() - t; return r; }, chooseOffTurn: (s: GameState) => agent.chooseOffTurn?.(s) ?? null };
  const g = new GameRunner(s0, { corp: createAgent('corp', 'normal'), runner: timed as any });
  const o: any = { umbrella: [], steals: { remote: 0, hq: 0, rd: 0, other: 0 }, runs: 0, byTurn: [], down: 0 };
  for (let n = 0; n < 6000 && !g.state.winner; n++) {
    const b = g.state;
    if (!g.step()) break;
    const m: any = g.last;
    if (!o.down && g.state.runner.rig.programs.some(c => T(g.state, c.instanceId) === 'Umbrella')) o.down = g.state.turnNumber;
    if (m.type === 'INITIATE_RUN') o.runs++;
    if (m.type === 'BREAK_SUBROUTINE' && T(b, m.breakerInstanceId) === 'Umbrella' && o.umbrella[o.umbrella.length - 1] !== b.turnNumber) o.umbrella.push(b.turnNumber);
    const got = g.state.runner.score - b.runner.score;
    if (got) { const id = b.activeRun?.server; const key = id === 'hq' || id === 'rd' ? id : id && b.corp.servers[id]?.isRemote ? 'remote' : 'other'; o.steals[key] += got; o.byTurn.push([b.turnNumber, key, got]); }
  }
  return { win: g.state.winner === 'runner', why: g.state.winReason, rp: g.state.runner.score, cp: g.state.corp.score, turns: g.state.turnNumber, ...o, ms: Object.values(ms).map(Math.round), stats: agent.stats };
}
for (let x = k; x < Number(a.n); x += of) {
  const seed = Number(a.from) + x, corp = corps[x % corps.length];
  console.log(JSON.stringify({ seed, corp: corp.id, own: play(seed, corp, false), made: play(seed, corp, true) }));
}
