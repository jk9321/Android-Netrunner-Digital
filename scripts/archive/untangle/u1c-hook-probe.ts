/**
 * Untangle U1c, commit 2's per-hook probe (brief u1c-reply-reads-walk.md rev 1 item 2 and rev 1a; red team S1): on this
 * checkout's tree (commit 1), are the five `runPriceAnswer` hooks reached, by the deciding Runner or the reply's?
 * Each entry's `runPriceAnswer` gets a counting getter (prompts.ts reads it only when the walk answers: the hook is then
 * skipped) and its `promptAnswer` a counting wrapper (the hook reached), each by the asking Runner's caller kind
 * (pricing().caller) and the prompt's kind and step, and whether a run was under way before its breach. Games: Normal on
 * both sides, every Runner deck that carries one of the five, against the Corp decks in turn.
 *   SHARD=0/4 npx vite-node scripts/archive/untangle/u1c-hook-probe.ts -- GAMES=3 MAX_STEPS=4000
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { createInitialGameState } from '../../../src/core';
import { deckGameSetup } from '../../../src/data/decks';
import { IDENTITY_TEST_DECKS } from '../../../src/data/testDecks/identityDecks';
import { NRDB_TEST_DECKS } from '../../../src/data/testDecks/nrdb';
import { createAgent } from '../../../src/ai';
import { GameRunner } from '../../../src/ai/playout';
import { CARDS } from '../../../src/ai/cards';
import { pricing } from '../../../src/ai/pricing';
import { ALL_DECKS } from '../../nsg-sample-decks';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const GAMES = Number(process.env.GAMES ?? 3);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 4000);
const HOOKS: Record<string, string> = { '36015': 'Baker', '35033': 'Knickknack', '34077': 'Window', '34090': 'Lobisomem', '30004': 'Botulus' };

const counts: Record<string, number> = {};
const bump = (k: string) => (counts[k] = (counts[k] ?? 0) + 1);
const where = (state: any, prompt: any) => {
  const run = state.activeRun;
  const inRun = !!run && !run.breached && !run.isSuccessful && run.phase !== 'access';
  return `${pricing().caller?.kind ?? 'none'}|${prompt.kind}:${prompt.source?.step ?? '-'}|${inRun ? 'inRun' : run ? 'afterBreach' : 'noRun'}`;
};
for (const [code, name] of Object.entries(HOOKS)) {
  const entry: any = CARDS[code];
  if (!entry?.runPriceAnswer) throw new Error(`${name} has no runPriceAnswer`);
  const orig = entry.promptAnswer;
  entry.promptAnswer = (a: any) => {
    const r = orig(a);
    bump(`${name} hook called|${where(a.state, a.prompt)}|${r ? 'answered' : 'undefined'}`);
    return r;
  };
  Object.defineProperty(entry, 'runPriceAnswer', {
    get() {
      bump(`${name} skipped (walk)`);
      return true;
    },
  });
}

const decks = [...ALL_DECKS, ...NRDB_TEST_DECKS, ...IDENTITY_TEST_DECKS];
const names = Object.values(HOOKS);
const runners = decks.filter(d => d.side === 'runner' && names.some(n => Object.keys(d.cards).some(c => c.includes(n === 'Knickknack' ? 'Knickknack' : n))));
const corps = decks.filter(d => d.side === 'corp');
const jobs: { r: any; c: any; seed: number }[] = [];
runners.forEach((r, i) => {
  for (let g = 0; g < GAMES; g++) jobs.push({ r, c: corps[(i * GAMES + g) % corps.length], seed: 7000 + i * 31 + g });
});
const mine = jobs.filter((_, i) => i % shards === shard);
console.log(JSON.stringify({ kind: 'start', shard, runners: runners.map(r => r.name), games: mine.length }));
for (const j of mine) {
  const t0 = Date.now();
  const g = new GameRunner(createInitialGameState(deckGameSetup(j.seed, j.c, j.r)), { corp: createAgent('corp'), runner: createAgent('runner') });
  let steps = 0;
  try {
    while (steps < MAX_STEPS && g.step()) steps++;
  } catch (e) {
    console.log(JSON.stringify({ kind: 'error', runner: j.r.name, seed: j.seed, error: String((e as Error).stack).slice(0, 300) }));
  }
  console.log(JSON.stringify({ kind: 'game', runner: j.r.name, corp: j.c.name, seed: j.seed, steps, winner: g.state.winner ?? null, s: Math.round((Date.now() - t0) / 1000) }));
}
console.log(JSON.stringify({ kind: 'counts', shard, counts }));
