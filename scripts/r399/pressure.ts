/**
 * R-399 bars 1, 2 and 5 (count-only, never merges): at every Runner turn start of the g3 deals, the truth of HQ (agendas
 * held), each remote's ice count and its hidden unadvanced root cards, and the servers the Runner ran that turn
 * (runnerLastTurnRuns at the hand-over). Runs on any tree (no count switch), so base and arm run the same script.
 *   ai-script script=r399/pressure split=256 (SHARD j/n, OUT_DIR)
 */
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { type GameState, activePrompt, createInitialGameState, getCardDefinition } from '../../src/core';
import { hiddenFromRunner } from '../../src/core/engine/helpers';
import { deckGameSetup } from '../../src/data/decks';
import { ALL_DECKS } from '../nsg-sample-decks';
import { createAgent, GameRunner } from '../../src/ai';
import '../../src/ai';
import { aiCacheClears } from '../cache-clears';

const isAgenda = (code: string) => getCardDefinition(code).type_code === 'agenda';
function board(b: GameState): Record<string, unknown> {
  const remotes = Object.values(b.corp.servers).filter(sv => sv.isRemote).map(sv => {
    const hidden = sv.root.filter(c => hiddenFromRunner(c));
    return { id: sv.id, ice: sv.ice.length, unadv: hidden.filter(c => !c.advancementCounters).length, adv: hidden.filter(c => c.advancementCounters > 0).length, agendas: hidden.filter(c => isAgenda(c.cardCode)).length };
  });
  return { hqAgendas: b.corp.hq.filter(c => isAgenda(c.cardCode)).length, hq: b.corp.hq.length, rd: b.corp.rd.length, corpScore: b.corp.score, runnerScore: b.runner.score, runnerCr: b.runner.credits, remotes };
}
function game(corp: (typeof ALL_DECKS)[number], runner: (typeof ALL_DECKS)[number], seed: number, OUT: string) {
  const gr = new GameRunner(createInitialGameState(deckGameSetup(seed, corp, runner)), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  const rows: Record<string, unknown>[] = [];
  const done = new Set<number>();
  let pending: Record<string, unknown> | undefined;
  let n = 0;
  const t0 = Date.now();
  while (n++ < 20000 && !gr.state.winner && gr.state.turnNumber <= Number(process.env.TURNS ?? 40) && Date.now() - t0 < 40 * 60 * 1000) {
    const b = gr.state;
    if (pending && b.activePlayer === 'corp') { pending.runs = b.runnerLastTurnRuns.map(r => ({ server: r.server, ok: r.successful })); pending = undefined; }
    if (b.activePlayer === 'runner' && !done.has(b.turnNumber) && !b.activeRun && !activePrompt(b) && b.pendingPrompts.length === 0 && b.runner.clicks > 0) {
      done.add(b.turnNumber);
      pending = { turn: b.turnNumber, ...board(b) };
      rows.push(pending);
    }
    if (!gr.step()) break;
  }
  appendFileSync(OUT, JSON.stringify({ corp: corp.name, runner: runner.name, seed, winner: gr.state.winner ?? null, turns: gr.state.turnNumber, rows }) + '\n');
}
const corpDecks = ALL_DECKS.filter(d => d.side === 'corp');
const runnerDecks = ALL_DECKS.filter(d => d.side === 'runner');
const deals: [typeof corpDecks[number], typeof runnerDecks[number], number][] = [];
let pairing = 0;
for (const c of corpDecks) for (const r of runnerDecks) { pairing++; for (let g = 0; g < 3; g++) deals.push([c, r, 1000 + (pairing - 1) * 10 + g + 1]); }
const args = process.argv.slice(2).filter(x => x !== '--');
if (process.env.SHARD) {
  const [shard, shards] = process.env.SHARD.split('/').map(Number);
  const outFile = join(process.env.OUT_DIR ?? '.', 'rows.jsonl');
  deals.forEach((d, j) => { if (j % shards === shard) { for (const clear of Object.values(aiCacheClears)) clear(); game(d[0], d[1], d[2], outFile); } });
} else { const d = deals[Number(args[0])]; game(d[0], d[1], d[2], args[1]); }
