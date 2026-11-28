/**
 * New-vs-old AI batches: the deck-aware AI (synergy nudges on) against the
 * AI as it was before them, on the same deals.
 *
 *   npx vite-node scripts/ai-match.ts -- [games per pairing] [normal|hard] [synergyWeight] [counterWeight]
 *
 * Every Corp deck meets every Runner deck. For each deal it plays old vs
 * old, new Corp vs old Runner, and old Corp vs new Runner, and reports
 * each side's win rate against the baseline.
 *
 * SHARD=i/n plays every n-th deal starting at i and prints raw counts as
 * JSON (scripts/ai-match.sh runs four shards side by side and adds them up).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createInitialGameState } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { ALL_DECKS as DECKS } from './nsg-sample-decks';
import { createAgent, playAIGame } from '../src/ai';
import { applyPlanOff, tuning } from '../src/ai/synergy';
import { askedFreeze } from '../src/ai/valueModel';
import { freezeNamed } from './cache-keys/freeze-named';
import { GameRecord, playLogged } from './lossLog';

const [gamesArg, levelArg, synArg, ctrArg] = process.argv.slice(2).filter(a => a !== '--');
const games = Number(gamesArg ?? 1);
const level = (levelArg ?? 'normal') as 'normal' | 'hard';
// Weights given here apply to both sides; leave them out to test the shipped weights
if (synArg !== undefined) tuning.synergy = { corp: Number(synArg), runner: Number(synArg) };
if (ctrArg !== undefined) tuning.counter = { corp: Number(ctrArg), runner: Number(ctrArg) };
// More knobs for ablations: KEEP=0 turns off the keep-in-hand synergy, DIVIDENDS=0 the over-advancing
if (process.env.KEEP) tuning.keep = { corp: Number(process.env.KEEP), runner: Number(process.env.KEEP) };
// One side's weights: CORP_SYN, CORP_CTR, CORP_KEEP, RUNNER_SYN, RUNNER_CTR, RUNNER_KEEP
for (const side of ['corp', 'runner'] as const) {
  const env = (k: string) => process.env[`${side.toUpperCase()}_${k}`];
  if (env('SYN')) tuning.synergy[side] = Number(env('SYN'));
  if (env('CTR')) tuning.counter[side] = Number(env('CTR'));
  if (env('KEEP')) tuning.keep[side] = Number(env('KEEP'));
}
tuning.dividends = process.env.DIVIDENDS !== '0';
tuning.wary = process.env.WARY !== '0';
tuning.bluff = process.env.BLUFF !== '0';
tuning.purge = process.env.PURGE !== '0';
// PLAN_OFF=tempo,openSteal switches off planning terms (see tuning.plan; applyPlanOff for name.key and corp:name).
// A folded name (synergy.ts FOLDED) or a typo throws, so a pre-fold PLAN_OFF string fails instead of running unchanged
applyPlanOff(process.env.PLAN_OFF ?? '');
// R-115: FREEZE=1 freezes every board the AI is asked on, so a write to one throws (a crashed deal, its error named as the
// freeze). Off by default: step 0 measured +17-21% of AI time (run 46151346616), over the brief's 15% bar
askedFreeze.on = process.env.FREEZE === '1';

const corpDecks = DECKS.filter(d => d.side === 'corp');
const runnerDecks = DECKS.filter(d => d.side === 'runner');
const agent = (side: 'corp' | 'runner', synergy: boolean, seed: number) =>
  createAgent(side, level, level === 'hard' ? { synergy, samples: 6, candidates: 3, seed } : { synergy });

type Tally = { corp: number; runner: number; draw: number };
const tally = (): Tally => ({ corp: 0, runner: 0, draw: 0 });
const results = { base: tally(), newCorp: tally(), newRunner: tally() };
const byCorpDeck = new Map<string, { base: number; newCorp: number; n: number }>();
const byRunnerDeck = new Map<string, { base: number; newRunner: number; n: number }>();
const corpLog: GameRecord[] = [];

const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
// The old-vs-old games don't change while the new AI is tuned: BASE_CACHE=dir keeps their results
const cacheFile = process.env.BASE_CACHE ? `${process.env.BASE_CACHE}/base-${level}-${games}-${shard}of${shards}.json` : null;
const baseCache: Record<string, string> = cacheFile && existsSync(cacheFile) ? JSON.parse(readFileSync(cacheFile, 'utf8')) : {};
let seed = 1000;
let deal = 0;
const t0 = Date.now();
// DIAGONAL=1: each Corp deck meets just one Runner deck (quick Hard AI checks)
const diagonal = !!process.env.DIAGONAL;
for (const [ci, c] of corpDecks.entries()) {
  for (const [ri, r] of runnerDecks.entries()) {
    if (diagonal && ri !== ci % runnerDecks.length) continue;
    for (let g = 0; g < games; g++) {
      seed++;
      if (deal++ % shards !== shard) continue;
      const play = (newCorp: boolean, newRunner: boolean) => {
        try {
          const start = createInitialGameState(deckGameSetup(seed, c, r));
          const agents = { corp: agent('corp', newCorp, seed), runner: agent('runner', newRunner, seed) };
          if (newCorp) {
            // The new Corp's games are logged: how it loses (see lossLog.ts)
            const record = playLogged(start, agents, { corp: c.name, runner: r.name });
            corpLog.push(record);
            return record.winner as 'corp' | 'runner' | 'draw';
          }
          const { state } = playAIGame(start, 4000, 80, agents);
          return state.winner ?? 'draw';
        } catch (err) {
          console.error(`deal ${seed} ${c.name} vs ${r.name}: ${freezeNamed(err)}`); // an engine bug: count it as unfinished
          return 'draw';
        }
      };
      const key = `${seed}|${c.id}|${r.id}`;
      const base = (baseCache[key] ??= play(false, false)) as 'corp' | 'runner' | 'draw';
      // SIDE=corp or SIDE=runner tests only that side's new AI (the other line repeats the baseline)
      const nc = process.env.SIDE === 'runner' ? base : play(true, false);
      const nr = process.env.SIDE === 'corp' ? base : play(false, true);
      results.base[base]++;
      results.newCorp[nc]++;
      results.newRunner[nr]++;
      const cd = byCorpDeck.get(c.name) ?? { base: 0, newCorp: 0, n: 0 };
      cd.base += base === 'corp' ? 1 : 0;
      cd.newCorp += nc === 'corp' ? 1 : 0;
      cd.n++;
      byCorpDeck.set(c.name, cd);
      const rd = byRunnerDeck.get(r.name) ?? { base: 0, newRunner: 0, n: 0 };
      rd.base += base === 'runner' ? 1 : 0;
      rd.newRunner += nr === 'runner' ? 1 : 0;
      rd.n++;
      byRunnerDeck.set(r.name, rd);
    }
  }
}
if (cacheFile) writeFileSync(cacheFile, JSON.stringify(baseCache));
if (process.env.SHARD) {
  console.log(JSON.stringify({ results, byCorpDeck: [...byCorpDeck], byRunnerDeck: [...byRunnerDeck], corpLog }));
  process.exit(0);
}
const n = (diagonal ? corpDecks.length : corpDecks.length * runnerDecks.length) * games;
const pct = (x: number) => `${((100 * x) / n).toFixed(1)}%`;
console.log(`${level}, ${n} deals per matchup, weights ${synArg ?? 1}/${ctrArg ?? 1}, ${((Date.now() - t0) / 1000).toFixed(0)}s`);
console.log(`old Corp vs old Runner: Corp wins ${pct(results.base.corp)}, Runner ${pct(results.base.runner)}, unfinished ${pct(results.base.draw)}`);
console.log(`NEW Corp vs old Runner: Corp wins ${pct(results.newCorp.corp)} (${results.newCorp.corp - results.base.corp >= 0 ? '+' : ''}${results.newCorp.corp - results.base.corp} games)`);
console.log(`old Corp vs NEW Runner: Runner wins ${pct(results.newRunner.runner)} (${results.newRunner.runner - results.base.runner >= 0 ? '+' : ''}${results.newRunner.runner - results.base.runner} games)`);
if (process.env.DETAIL) {
  for (const [name, d] of byCorpDeck) console.log(`  corp ${name}: ${d.base}/${d.n} -> ${d.newCorp}/${d.n}`);
  for (const [name, d] of byRunnerDeck) console.log(`  runner ${name}: ${d.base}/${d.n} -> ${d.newRunner}/${d.n}`);
}
