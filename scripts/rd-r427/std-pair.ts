/**
 * R-427 Esâ pair (count-only, never merges; a copy of R-399's std-pair.ts reading DEALS, default pair-deals.json: Esâ strike back v
 * each of the 15 Standard Corps, 90 new seeds each (1,350, esa-deals.json), then the 80 other pairings with a counted R-427 fire in
 * lockstep 50967494761 (r-d/r427/fires), 12 new seeds each from 730000 (960); 2,310 deals). R-399 Standard-pool pair: today's Normal Corp v today's Normal Runner on the Standard pool
 * deal list (scripts/r399/std-deals.json = scripts/simple-corp/std-deals.json on ai-corp-simple-std: 2,700 deals, 15 v 15
 * std decks). One JSON line a game: winner, scores, turns, per-side agent ms, value loops. Base and arm run this same
 * script on their own trees.
 *   ai-script script=r399/std-pair split=256 (SHARD k/n, OUT_DIR)
 */
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { GameAction, activePrompt, cardDef, createInitialGameState } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { GameRunner } from '../../src/ai/playout';
import { ALL_DECKS as SHIPPED_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { IDENTITY_TEST_DECKS } from '../../src/data/testDecks/identityDecks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { createAgent } from '../../src/ai';
import { valueLoops } from '../../src/ai/valueModel';
import { aiCacheClears } from '../cache-clears';

const DECKS = [...SHIPPED_DECKS, ...NRDB_TEST_DECKS, ...IDENTITY_TEST_DECKS, ...STANDARD_POOL_DECKS];
const deckNamed = (name: string) => {
  const d = DECKS.find(x => x.name === name);
  if (!d) throw new Error('no deck ' + name);
  return d;
};
const deals = JSON.parse(readFileSync(new URL(`./${process.env.DEALS ?? 'pair-deals.json'}`, import.meta.url), 'utf8')) as [number, string, string][];
type Agent = ReturnType<typeof createAgent>;
/** Every choose* call of `agent` timed (outermost only). */
function timed(agent: Agent): { agent: Agent; clock: { ms: number } } {
  const clock = { ms: 0, depth: 0 };
  for (const key of Object.getOwnPropertyNames(Object.getPrototypeOf(agent))) {
    const f = (agent as unknown as Record<string, unknown>)[key];
    if (key === 'constructor' || typeof f !== 'function' || !/^choose/.test(key)) continue;
    (agent as unknown as Record<string, unknown>)[key] = (...a: unknown[]) => {
      if (clock.depth > 0) return (f as (...x: unknown[]) => unknown).apply(agent, a);
      const t = performance.now();
      clock.depth++;
      try {
        return (f as (...x: unknown[]) => unknown).apply(agent, a);
      } finally {
        clock.depth--;
        clock.ms += performance.now() - t;
      }
    };
  }
  return { agent, clock };
}
function game(seed: number, corpName: string, runnerName: string, out: string) {
  const s0 = createInitialGameState(deckGameSetup(seed, deckNamed(corpName) as never, deckNamed(runnerName) as never));
  const corp = timed(createAgent('corp', 'normal'));
  const runner = timed(createAgent('runner', 'normal'));
  const gr = new GameRunner({ ...s0, stops: { corp: 'ai', runner: 'ai' } }, { corp: corp.agent, runner: runner.agent });
  const loops0 = [...valueLoops.values()].reduce((n, v) => n + v, 0);
  const t0 = Date.now();
  let n = 0;
  // R-427's watch counts: the identity's question answered yes/no, the Runner's discards to hand size (cards), the cards
  // sabotaged into Archives from HQ and from R&D, and Wildcat Strike's choice by the Corp
  const watch = { idYes: 0, idNo: 0, handDiscards: 0, sabHq: 0, sabRd: 0, wildcatCards: 0, wildcatCredits: 0 };
  while (n++ < 20000 && !gr.state.winner && Date.now() - t0 < 40 * 60 * 1000) {
    const before = gr.state;
    const p = activePrompt(before);
    if (!gr.step()) break;
    const a = gr.last as GameAction | null;
    if (!p || !a || a.type !== 'RESOLVE_PROMPT' || !('source' in p)) {
      if (p && a?.type === 'RESOLVE_PROMPT' && p.kind === 'discard' && p.side === 'runner') watch.handDiscards += before.runner.grip.length - gr.state.runner.grip.length;
      continue;
    }
    const title = cardDef({ cardCode: p.source.cardCode } as never).title;
    const choice = (a as { choice?: { optionId?: string } }).choice;
    if (title.startsWith('Esâ Afontov') && p.side === 'runner') choice?.optionId === 'yes' ? watch.idYes++ : watch.idNo++;
    if (title === 'Wildcat Strike' && p.side === 'corp' && choice?.optionId) /card|draw/i.test(choice.optionId) ? watch.wildcatCards++ : watch.wildcatCredits++;
    if (p.side === 'corp' && p.kind === 'effect_cards' && p.source.step === 'sabotage') {
      watch.sabHq += before.corp.hq.length - gr.state.corp.hq.length;
      watch.sabRd += before.corp.rd.length - gr.state.corp.rd.length;
    }
  }
  const s = gr.state;
  const loops = [...valueLoops.values()].reduce((m, v) => m + v, 0) - loops0;
  appendFileSync(out, JSON.stringify({ seed, corp: corpName, runner: runnerName, winner: s.winner ?? null, cs: s.corp.score, rs: s.runner.score, turns: s.turnNumber, corpMs: Math.round(corp.clock.ms), runnerMs: Math.round(runner.clock.ms), loops, ...watch }) + '\n');
}
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const outFile = join(process.env.OUT_DIR ?? '.', 'rows.jsonl');
const from = Number(process.env.FROM ?? 0), n = Number(process.env.N ?? deals.length);
deals.slice(from, from + n).forEach((d, j) => {
  if (j % shards !== shard) return;
  for (const clear of Object.values(aiCacheClears)) clear();
  game(d[0], d[1], d[2], outFile);
});
