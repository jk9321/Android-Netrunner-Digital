/**
 * R-476 hoarder check (r-d/r476/brief.md, R-D 12-25 04:31Z): recorded boards of today's self-play (recording 51717523382),
 * one a game: `hoard` = the first Runner turn start with 2+ agendas in HQ at 3 Runner turn starts in a row, `control` =
 * a board with 0-1 agendas in HQ at a turn drawn from the hoard turns. Each is played to the end twice with the real
 * cards and the same luck, R476=base (today's read) and R476=plain, both agents fresh. One JSON line a board.
 *   SHARD=0/256 bun scripts/r476/hoard.ts
 */
import { gunzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { GameState, cardDef, createInitialGameState, executeAction } from '../../src/core';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

type Board = { kind: string; seed: number; corp: string; runner: string; t: number; hqA: number; startStops: GameState['stops']; moves: never[] };
const boards = JSON.parse(gunzipSync(readFileSync('scripts/r476/hoard-boards.json.gz')).toString()) as Board[];
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const deck = (n: string) => {
  const d = STANDARD_POOL_DECKS.find(x => x.name === n);
  if (!d) throw new Error('no deck ' + n);
  return d as never;
};
boards.forEach((b, i) => {
  if (i % shards !== shard) return;
  let s = { ...createInitialGameState(deckGameSetup(b.seed, deck(b.corp), deck(b.runner))), stops: b.startStops } as GameState;
  for (const m of b.moves) s = executeAction(s, m);
  const row: Record<string, unknown> = { kind: b.kind, seed: b.seed, corp: b.corp, runner: b.runner, t: b.t, hqA: b.hqA };
  for (const arm of ['base', 'plain']) {
    process.env.R476 = arm;
    const game = new GameRunner(structuredClone(s), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
    const o = { hqRuns1: 0, hqBreach1: 0, hqStolenPts1: 0, hqRuns: 0, hqBreach: 0, rdRuns: 0, hqStolenPts: 0, rdStolenPts: 0, stolenPts: 0, winner: null as string | null, why: null as string | null, corpPts: 0, runnerPts: 0, turns: 0 };
    let run: string | null = null, steps = 0, first = true;
    const startTurn = s.turnNumber;
    while (!game.state.winner && steps++ < 20000) {
      const before = game.state;
      if (!game.step()) break;
      const now = game.state;
      if (now.turnNumber !== startTurn || now.activePlayer !== 'runner') first = false;
      if (now.activeRun && !before.activeRun) {
        run = now.activeRun.server;
        if (run === 'hq') { o.hqRuns++; if (first) o.hqRuns1++; }
        if (run === 'rd') o.rdRuns++;
      }
      if (run === 'hq' && now.activeRun?.phase === 'access' && before.activeRun?.phase !== 'access') { o.hqBreach++; if (first) o.hqBreach1++; }
      for (const c of now.runner.scoreArea) {
        if (before.runner.scoreArea.some(x => x.instanceId === c.instanceId)) continue;
        const pts = cardDef(c).agenda_points ?? 0;
        o.stolenPts += pts;
        if (before.corp.hq.some(x => x.instanceId === c.instanceId)) { o.hqStolenPts += pts; if (first) o.hqStolenPts1 += pts; }
        if (before.corp.rd.some(x => x.instanceId === c.instanceId)) o.rdStolenPts += pts;
      }
      if (!now.activeRun) run = null;
    }
    const e = game.state;
    Object.assign(o, { winner: e.winner ?? null, why: e.winReason ?? null, corpPts: e.corp.score, runnerPts: e.runner.score, turns: e.turnNumber });
    row[arm] = o;
  }
  process.env.R476 = 'base';
  console.log(JSON.stringify(row));
});
