/**
 * R-471: whole games, with the steps of a steal search that add much work (globalThis.__BIG, this scratch branch only).
 *   ARGS="steal=0|look|1 deals=<path> [take=<first n deals>] [moves=1]" SHARD=0/256 OUT_DIR=out bun scripts/r471/partc.ts
 * steal=look searches and drops the line, so its games equal steal=0's move for move (`hash`).
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { activePrompt, createInitialGameState, type GameAction, type GameState } from '../../src/core';
import { createAgent } from '../../src/ai';
import { installDiagnostics } from '../../src/ai/diagnostics';
import { GameRunner } from '../../src/ai/playout';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const ARGS = process.env.ARGS ?? '';
const mode = ARGS.match(/steal=(\w+)/)?.[1] ?? '0';
const log = /moves=1/.test(ARGS);
const deals = JSON.parse(readFileSync(ARGS.match(/deals=(\S+)/)?.[1] ?? 'scripts/r471/deals.json', 'utf8')) as [number, string, string][];
const out = process.env.OUT_DIR ?? 'out';
mkdirSync(out, { recursive: true });
const deck = (name: string) => STANDARD_POOL_DECKS.find(x => x.name === name)! as never;

type Line = { turn: number; to: string; text: string[]; before: number; ran?: boolean; got?: number; died?: boolean; next?: number };
const rows: string[] = [];
const take = Number(ARGS.match(/take=(\d+)/)?.[1] ?? deals.length);
for (const [seed, corp, runner] of deals.slice(0, take).filter((_, i) => i % shards === shard)) {
  const start = { ...createInitialGameState(deckGameSetup(seed, deck(corp), deck(runner))), stops: { corp: 'ai', runner: 'ai' } } as GameState;
  const agent = createAgent('runner', 'normal');
  if (mode === 'look') {
    let kept: { turn: string } | undefined;
    Object.defineProperty((agent as unknown as { planMemory: object }).planMemory, 'steal', { get: () => kept, set: (v: { turn: string }) => (kept = { ...v, line: undefined } as never) });
  }
  const g = new GameRunner(start, { corp: createAgent('corp', 'normal'), runner: agent });
  const lines: Line[] = [], moves: string[] = [], turnMs: number[] = [];
  let ms = 0, corpMs = 0, runnerTurns = 0, searches = 0, searchMs = 0, maxMs = 0, maxWork = 0, capped = 0, slow = 0;
  let found: { plays: GameAction[]; target: string } | null = null;
  installDiagnostics().onSteal = (line, work, over, took) => {
    searches++; searchMs += took; maxMs = Math.max(maxMs, took); maxWork = Math.max(maxWork, work); capped += +over; slow += +(took > 2000);
    found = line;
  };
  let turn = 0;
  const big: { n: string }[] = ((globalThis as { __BIG?: { n: string }[] }).__BIG = []);
  const HELD = /^(A Perfect Flag|nobody has to drown|Twink by the Pool|KhusYUM|Up in Arms|goodstuff MuslihaT|BLUE TSUNAMI)/;
  for (let n = 0; n < 20000 && !g.state.winner; n++) {
    const s = g.state;
    if (s.activePlayer === 'runner' && s.turnNumber !== turn) { turn = s.turnNumber; runnerTurns++; turnMs.push(0); }
    const t = performance.now();
    if (!g.step()) break;
    const took = performance.now() - t;
    if (g.last?.player === 'runner') { ms += took; if (turnMs.length) turnMs[turnMs.length - 1] += took; } else corpMs += took;
    const f = found as { plays: GameAction[]; target: string } | null;
    found = null;
    let l = lines.at(-1);
    if (f && l?.turn !== s.turnNumber) lines.push({ turn: s.turnNumber, to: f.target, text: f.plays.map(a => a.type), before: s.runner.score });
    l = lines.at(-1);
    if (l && l.turn === s.turnNumber && !l.ran && g.last?.type === 'INITIATE_RUN') l.ran = g.last.targetServerId === l.to;
    if (l?.ran && l.got === undefined && !g.state.activeRun) { l.got = g.state.runner.score - l.before; l.died = g.state.winner === 'corp'; }
    if (l && l.next === undefined && (g.state.winner || (g.state.activePlayer === 'runner' && g.state.turnNumber !== l.turn && g.state.runner.clicks > 0 && !activePrompt(g.state)))) l.next = g.state.runner.score - l.before;
    moves.push(JSON.stringify(g.last));
  }
  const s = g.state;
  rows.push(JSON.stringify({
    seed, corp, runner, steal: mode, winner: s.winner, why: s.winReason, turns: s.turnNumber, corpPts: s.corp.score, runnerPts: s.runner.score,
    ms: Math.round(ms), corpMs: Math.round(corpMs), runnerTurns, maxTurnMs: Math.round(Math.max(0, ...turnMs)), searches, searchMs: Math.round(searchMs), maxMs: Math.round(maxMs), maxWork: Math.round(maxWork), over: capped, slow, lines, big: HELD.test(corp) || HELD.test(runner) ? big.map(b => ({ ...b, n: 'held-back' })) : big,
    hash: createHash('sha1').update(moves.join('\n')).digest('hex').slice(0, 16), ...(log ? { moves } : {}),
  }));
  writeFileSync(`${out}/rows-${shard}.jsonl`, rows.join('\n') + '\n');
}
console.log(`${rows.length} games`);
