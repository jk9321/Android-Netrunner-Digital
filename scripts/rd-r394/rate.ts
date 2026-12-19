/* R-394 run-rate count (count-only branches ai-rd-r394-rate-base / -arm, never merge): on the g3 deals, at each Runner turn
   start, the remotes holding an unadvanced facedown root card the Runner can't see, by class (bare: no ice; iced), and
   whether the Runner ran one of them that turn; with the truth (an agenda there) and whether a run on one stole.
   One JSON line a game: per Runner turn {turn, bare: [n, agendas], iced: [n, agendas], ran: {bare, iced}, stole: {bare, iced}}.
   Args: SHARD=<k>/<n> OUT_DIR=...; or <dealIndex> <out.jsonl>. */
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { type GameState, activePrompt, createInitialGameState, getCardDefinition } from '../../src/core';
import { hiddenFromRunner } from '../../src/core/engine/helpers';
import { deckGameSetup } from '../../src/data/decks';
import { ALL_DECKS } from '../nsg-sample-decks';
import { createAgent, GameRunner } from '../../src/ai';
import '../../src/ai';
import { aiCacheClears } from '../cache-clears';
type Cls = 'bare' | 'iced';
const classOf = (s: GameState, id: string): Cls | undefined => {
  const sv = s.corp.servers[id];
  if (!sv?.isRemote || !sv.root.some(c => c.advancementCounters <= 0 && hiddenFromRunner(c) && !sv.root.some(x => x.advancementCounters > 0))) return undefined;
  return sv.ice.length === 0 ? 'bare' : 'iced';
};
function game(corp: (typeof ALL_DECKS)[number], runner: (typeof ALL_DECKS)[number], seed: number, OUT: string) {
  const gr = new GameRunner(createInitialGameState(deckGameSetup(seed, corp, runner)), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  const turns: Record<string, unknown>[] = [];
  let cur: { turn: number; bare: number[]; iced: number[]; ran: Record<Cls, number>; stole: Record<Cls, number> } | undefined;
  let runCls: Cls | undefined;
  let n = 0;
  const t0 = Date.now();
  while (n++ < 20000 && !gr.state.winner && gr.state.turnNumber <= 40 && Date.now() - t0 < 40 * 60 * 1000) {
    const b = gr.state;
    if (b.activePlayer === 'runner' && cur?.turn !== b.turnNumber && !b.activeRun && !activePrompt(b) && b.pendingPrompts.length === 0 && b.runner.clicks > 0) {
      if (cur) turns.push(cur);
      cur = { turn: b.turnNumber, bare: [0, 0], iced: [0, 0], ran: { bare: 0, iced: 0 }, stole: { bare: 0, iced: 0 } };
      for (const sv of Object.values(b.corp.servers)) {
        const c = classOf(b, sv.id);
        if (!c) continue;
        cur[c][0]++;
        if (sv.root.some(x => hiddenFromRunner(x) && getCardDefinition(x.cardCode).type_code === 'agenda')) cur[c][1]++;
      }
    }
    const score0 = b.runner.score;
    if (!gr.step()) break;
    const a = gr.state;
    if (cur && a.activePlayer === 'runner' && !b.activeRun && a.activeRun) {
      runCls = classOf(b, a.activeRun.server);
      if (runCls) cur.ran[runCls]++;
    }
    if (cur && runCls && a.runner.score > score0) cur.stole[runCls]++;
    if (!a.activeRun) runCls = undefined;
  }
  if (cur) turns.push(cur);
  appendFileSync(OUT, JSON.stringify({ corp: corp.name, runner: runner.name, seed, winner: gr.state.winner ?? null, turns }) + '\n');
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
