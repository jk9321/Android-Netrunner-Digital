/**
 * R-464 part B: today's Runner (steal=0) against the same Runner that plays steal lines (steal=1), on scripts/r464/deals.json.
 *   ARGS="steal=1" SHARD=0/256 OUT_DIR=out bun scripts/r464/partb.ts
 * boards=1 plays only the seeds of boards.json (part B's games with a line or a search over 2 s) and writes the board of each
 * line, each search over 1.2 s and every 40th search to boards-<shard>.jsonl.
 * steal=find looks for the line and does not play it (the check that looking changes nothing).
 */
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { activePrompt, createInitialGameState, type GameState } from '../../src/core';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { deckGameSetup } from '../../src/data/decks';
import { deck, stepWithSteals, watchedRunner, type Played } from './steal';

const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const ARGS = process.env.ARGS ?? '';
const mode = ARGS.match(/steal=(\w+)/)?.[1] ?? '0';
const log = /moves=1/.test(ARGS);
const deals = JSON.parse(readFileSync(ARGS.match(/deals=(\S+)/)?.[1] ?? 'scripts/r464/deals.json', 'utf8')) as [number, string, string][];
const save = /boards=1/.test(ARGS);
const only = save ? new Set<number>(JSON.parse(readFileSync('scripts/r464/boards.json', 'utf8'))) : null;
const out = process.env.OUT_DIR ?? 'out';
mkdirSync(out, { recursive: true });

const rows: string[] = [];
for (const [seed, corp, runner] of deals.filter(d => !only || only.has(d[0])).filter((_, i) => i % shards === shard)) {
  const start = { ...createInitialGameState(deckGameSetup(seed, deck(corp), deck(runner))), stops: { corp: 'ai', runner: 'ai' } } as GameState;
  const w = watchedRunner();
  const g = new GameRunner(start, { corp: createAgent('corp', 'normal'), runner: mode === '0' ? createAgent('runner', 'normal') : w.agent });
  const found: Played[] = [], moves: string[] = [];
  let turn = 0, ms = 0, searchMs = 0, maxMs = 0, searches = 0, over = 0, slow = 0;
  for (let n = 0; n < 20000 && !g.state.winner; n++) {
    const s = g.state;
    if (mode === '0') {
      const t = performance.now();
      if (!g.step()) break;
      if (g.last?.player === 'runner') ms += performance.now() - t;
    } else {
      const r = stepWithSteals(g, w, turn, mode === '1');
      if (!r.ok) break;
      if (g.last?.player === 'runner') ms += r.ms;
      if (r.row) {
        turn = r.row.turn; searches++; searchMs += r.row.ms; maxMs = Math.max(maxMs, r.row.ms); over += +r.row.over; slow += +(r.row.ms > 2000);
        if (r.row.to) found.push(r.row);
        const why = [r.row.to && 'line', r.row.ms > 1200 && 'slow', searches % 40 === 0 && 'sample'].filter(Boolean);
        if (save && why.length) appendFileSync(`${out}/boards-${shard}.jsonl`, JSON.stringify({ seed, corp, runner, why, row: r.row, state: s }) + '\n');
      }
    }
    // Points by the next Runner turn, for each line
    const l = found.at(-1);
    if (l && l.next === undefined && (g.state.winner || (g.state.activePlayer === 'runner' && g.state.turnNumber !== l.turn && g.state.runner.clicks > 0 && !activePrompt(g.state)))) l.next = g.state.runner.score - l.before;
    if (log && s !== g.state) moves.push(JSON.stringify(g.last));
  }
  const s = g.state;
  rows.push(JSON.stringify({ seed, corp, runner, steal: mode, winner: s.winner, why: s.winReason, turns: s.turnNumber, corpPts: s.corp.score, runnerPts: s.runner.score, ms: Math.round(ms), searchMs: Math.round(searchMs), maxMs: Math.round(maxMs), searches, over, slow, lines: found, ...(log ? { moves } : {}) }));
  writeFileSync(`${out}/rows-${shard}.jsonl`, rows.join('\n') + '\n');
}
console.log(`${rows.length} games`);
