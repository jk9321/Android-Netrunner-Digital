/**
 * How the Corp AI loses: plays the shipped AI against itself on every deck
 * pairing and logs each game (see lossLog.ts).
 *
 *   npx vite-node scripts/corp-losses.ts -- [games per pairing] [normal|hard|corp-hard|runner-hard]
 *
 * SHARD=i/n plays every n-th deal starting at i. scripts/corp-losses.sh runs
 * four shards and prints the breakdown. scripts/archive/ai-match.sh logged its new-Corp games
 * the same way.
 */
import { createInitialGameState } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { ALL_DECKS as SHIPPED_DECKS } from './nsg-sample-decks';
import { NRDB_TEST_DECKS } from './nrdb-test-decks';
import { IDENTITY_TEST_DECKS } from '../src/data/testDecks/identityDecks';
import { createAgent } from '../src/ai';
import { GameRecord, playLogged } from './lossLog';
import { askedFreeze, valueLoops } from '../src/ai/valueModel';
import { freezeNamed } from './cache-keys/freeze-named';
import { dealFallbacks } from '../src/ai/runnerReply';
import { applyPlanOff } from '../src/ai/synergy';
import { batchTokens, placeOracleIce } from './oracle-ice';
import { withOracleMoney } from './oracle-money';
import { measuring, startMeasure, stage0bMeasure } from './score-ceiling-measure';
import { readFileSync } from 'node:fs';
import { ENTRIES, makeTable } from '../src/ai/params';
import { setTables } from '../src/ai/pricing';
import { aiCacheClears } from './cache-clears';

const [gamesArg, levelArg] = process.argv.slice(2).filter(a => a !== '--');
const games = Number(gamesArg ?? 1);
// normal | hard (both sides) | corp-hard | runner-hard (one side's Hard AI against the other's Normal: is Hard still
// ahead of Normal after the planner work? Jeff 2026-11-09)
const level = (levelArg ?? 'normal') as 'normal' | 'hard' | 'corp-hard' | 'runner-hard';
const levelOf = (side: 'corp' | 'runner'): 'normal' | 'hard' => (level === 'hard' || level === `${side}-hard` ? 'hard' : 'normal');
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);

// PLAN_OFF=a,b switches off planning terms; CORP_DECKS / RUNNER_DECKS=name,name play only those decks
// Round 2 oracle 3 (spec-round2.md): +oracle.ice.hq|archives|remote in PLAN_OFF is a board setup read here, not a
// plan switch (the ai-batch workflow has no other input for it): taken out before applyPlanOff
// +oracle.money (the money ceiling): +1 credit at the start of every Corp turn, read here too (scripts/oracle-money.ts)
const { ice: iceOracle, money: moneyOracle, plan: planSwitches } = batchTokens(process.env.PLAN_OFF ?? '');
applyPlanOff(planSwitches);
// R-115: FREEZE=1 freezes every board the AI is asked on, so a write to one throws (a crashed deal, its error named as the
// freeze). Off by default: step 0 measured +17-21% of AI time (run 46151346616), over the brief's 15% bar
askedFreeze.on = process.env.FREEZE === '1';
// Learned round 1 training (part1-brief.md 2.4; scripts only, play untouched when none is set). Each is inline JSON or a
// path to a JSON file, entry id -> value, laid over round-0's values (an unknown id throws, params.ts checkIds):
//   PARAMS_PUBLISHED {"corp": {...}, "runner": {...}}: each side's published table (the other side's model of it)
//   PARAMS + PARAMS_SIDE=corp|runner: the tuned side's arm, the table it plays with (over its published one)
//   PARAMS_OPPONENT: the other side's played table (over its published one; default its published)
// Any of them on: training mode (a side-null read throws, the lean record) and every AI module cache cleared between games.
// SEED_BASE=n: the first deal's seed base (default 1000).
const json = (v: string): Record<string, unknown> => JSON.parse(v.trim().startsWith('{') ? v : readFileSync(v, 'utf8')) as Record<string, unknown>;
const training = !!(process.env.PARAMS || process.env.PARAMS_PUBLISHED || process.env.PARAMS_OPPONENT);
if (training) {
  const published = process.env.PARAMS_PUBLISHED ? json(process.env.PARAMS_PUBLISHED) : {};
  for (const key of Object.keys(published)) if (key !== 'corp' && key !== 'runner') throw new Error(`PARAMS_PUBLISHED: no side "${key}"`);
  const pub = { corp: makeTable((published.corp ?? {}) as Record<string, number>), runner: makeTable((published.runner ?? {}) as Record<string, number>) };
  const tuned = process.env.PARAMS_SIDE;
  const tunedSet = tuned === 'corp' || tuned === 'runner';
  if ((process.env.PARAMS || process.env.PARAMS_OPPONENT) && !tunedSet) throw new Error('PARAMS and PARAMS_OPPONENT need PARAMS_SIDE=corp|runner');
  const over = (side: 'corp' | 'runner', v: string | undefined) => (v ? makeTable(json(v) as Record<string, number>, Object.fromEntries(ENTRIES.map((e, i) => [e.id, pub[side].values[i]]))) : pub[side]);
  const played = (side: 'corp' | 'runner') => over(side, !tunedSet ? undefined : side === tuned ? process.env.PARAMS : process.env.PARAMS_OPPONENT);
  const active = { corp: played('corp'), runner: played('runner') };
  setTables({ active, published: pub });
}
const seedBase = Number(process.env.SEED_BASE ?? 1000);
const only = (process.env.CORP_DECKS ?? '').split(',').filter(Boolean);
// DECKS=vp-,core- plays only decks whose id starts with one of the prefixes; corp=x / runner=x narrow one side only
// (DECKS=runner=vp-sourdough: one Runner deck against every Corp deck)
// NRDB=1 adds the test-only NetrunnerDB decks of scripts/nrdb-test-decks.ts (ids vp-...)
// F201/F202 bar 2: the beta picker's identity decks (ids nrdb-...) join with the NRDB ones, after them, so a batch that
// names no nrdb- prefix plays the same pairings and seeds as before (DECKS=corp=nrdb-initialize-deck,runner=vp-,runner=lib-)
const DECKS = [...SHIPPED_DECKS, ...(process.env.NRDB ? [...NRDB_TEST_DECKS, ...IDENTITY_TEST_DECKS] : [])];
const entries = (process.env.DECKS ?? '').split(',').filter(Boolean);
const sidePrefixes = (side: 'corp' | 'runner') => {
  const own = entries.filter(e => e.startsWith(side + '=')).map(e => e.slice(side.length + 1));
  return own.length ? own : entries.filter(e => !e.includes('='));
};
const inSidePool = (side: 'corp' | 'runner', id: string) => {
  const prefixes = sidePrefixes(side);
  return prefixes.length === 0 || prefixes.some(p => id.startsWith(p));
};
const corpDecks = DECKS.filter(d => d.side === 'corp' && inSidePool('corp', d.id) && (only.length === 0 || only.includes(d.name)));
const onlyRunner = (process.env.RUNNER_DECKS ?? '').split(',').filter(Boolean);
const runnerDecks = DECKS.filter(d => d.side === 'runner' && inSidePool('runner', d.id) && (onlyRunner.length === 0 || onlyRunner.includes(d.name)));
const records: GameRecord[] = [];
// GAME_FROM=k plays only games k.. of each pairing, so a short batch can be topped up later with fresh deals.
// Each pairing's deals are seeded 10 apart (as a 10-a-pairing batch always was), so a topped-up batch plays the same games.
const from = Number(process.env.GAME_FROM ?? 0);
const stride = Math.max(10, games);
// SEED=n plays only that deal (to look into one game)
const onlySeed = Number(process.env.SEED ?? 0);
let pairing = 0;
let deal = 0;
for (const c of corpDecks) {
  for (const r of runnerDecks) {
    pairing++;
    for (let g = from; g < games; g++) {
      const seed = seedBase + (pairing - 1) * stride + g + 1;
      if (onlySeed && seed !== onlySeed) {
        deal++;
        continue;
      }
      if (deal++ % shards !== shard) continue;
      const agent = (side: 'corp' | 'runner') =>
        createAgent(side, levelOf(side), levelOf(side) === 'hard' ? { samples: 6, candidates: 3, seed } : {});
      const started = Date.now();
      if (process.env.TRACE) console.error(`start deal ${seed} ${c.name} vs ${r.name}`);
      valueLoops.clear();
      if (training) for (const clear of Object.values(aiCacheClears)) clear();
      const fallbacksBefore = dealFallbacks.count;
      // The Runner's deals redone without its knowledge in this game (R-109's safety net, runnerReply.ts): each one is a
      // knowledge bug that played on, so the game names its own count beside the value loops
      const fallbacks = () => (dealFallbacks.count > fallbacksBefore ? { dealFallbacks: dealFallbacks.count - fallbacksBefore } : {});
      try {
        const start = createInitialGameState(deckGameSetup(seed, c, r));
        const iced = iceOracle ? placeOracleIce(start, iceOracle) : undefined;
        const agents = { corp: agent('corp'), runner: agent('runner') };
        // Counted scoring (spec-counted-scoring.md): a batch naming plan.scoreNow or plan.scoreInTwo also records the moves
        if (measuring) startMeasure(agents);
        const record = playLogged(start, agents, { corp: c.name, runner: r.name }, moneyOracle ? s => withOracleMoney(s) : undefined);
        // Value loops met in the game (valueModel.ts guardLoop): played on with flat values, listed in the summary to fix
        // ORACLE_ICE: every game names the setup; one whose R&D held no ice played without it (counted in the summary)
        // secs: the deal's wall seconds (learned round 1 part 1: training-mode time against play, per deal)
        const secs = Math.round((Date.now() - started) / 100) / 10;
        const tagged0 = iceOracle ? { ...record, seed, secs, oracleIce: iceOracle, oracleIceSkipped: iced === false } : { ...record, seed, secs };
        const tagged = measuring ? { ...tagged0, stage0b: stage0bMeasure(seed, c, r) } : tagged0;
        records.push({ ...(valueLoops.size ? { ...tagged, loops: Object.fromEntries(valueLoops) } : tagged), ...fallbacks() });
      } catch (err) {
        // A crashed game is listed in the summary, not dropped silently
        records.push({ crashed: freezeNamed(err).slice(0, 200), seed, corpDeck: c.name, runnerDeck: r.name, ...fallbacks() } as unknown as GameRecord);
        console.error(`deal ${seed} ${c.name} vs ${r.name}: ${freezeNamed(err)}`);
        if (process.env.STACK) console.error((err as Error).stack?.split('\n').slice(0, 60).join('\n'));
      }
      // A game far slower than the rest holds up its whole shard: name it
      const secs = (Date.now() - started) / 1000;
      if (secs > 60) console.error(`slow deal ${seed} ${c.name} vs ${r.name}: ${secs.toFixed(0)} s`);
    }
  }
}
console.log(JSON.stringify(records));
