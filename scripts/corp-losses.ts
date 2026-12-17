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
import { STANDARD_POOL_DECKS } from '../src/data/testDecks/standardPool';
import { createAgent } from '../src/ai';
import { GameRecord, playLogged } from './lossLog';
import { askedFreeze, valueLoops } from '../src/ai/valueModel';
import { freezeNamed } from './cache-keys/freeze-named';
import { dealFallbacks } from '../src/ai/runnerReply';
import { applyPlanOff, tuning } from '../src/ai/synergy';
import { batchTokens, placeOracleIce } from './oracle-ice';
import { withOracleMoney } from './oracle-money';
import { measuring, startMeasure, stage0bMeasure } from './score-ceiling-measure';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { ENTRIES, makeTable } from '../src/ai/params';
import { setTables } from '../src/ai/pricing';
import { aiCacheClears } from './cache-clears';
import type { Agent } from '../src/ai/agent';
import type { DeckList } from '../src/data/decks';
import { readStepFile } from './learn/stepfile';
import { learnJobs, type LearnJob } from './learn/jobs';
import { applyReplyEnv } from './reply-env';
import { installDiagnostics } from '../src/ai/diagnostics';

const [gamesArg, levelArg] = process.argv.slice(2).filter(a => a !== '--');
const games = Number(gamesArg ?? 1);
// normal | hard (both sides) | corp-hard | runner-hard (one side's Hard AI against the other's Normal: is Hard still
// ahead of Normal after the planner work? Jeff 2026-11-09)
const level = (levelArg ?? 'normal') as 'normal' | 'hard' | 'corp-hard' | 'runner-hard';
const levelOf = (side: 'corp' | 'runner'): 'normal' | 'hard' => (level === 'hard' || level === `${side}-hard` ? 'hard' : 'normal');
// The batch reply switches (REPLY_SAMPLES): every Corp here (reply-env.ts)
applyReplyEnv();
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
// Teacher net P2 (branch ai-teacher-net): a counting sink for the planner's tallies per game (play-identical: tallies only)
const plannerSink = installDiagnostics();

// PLAN_OFF=a,b switches off planning terms; CORP_DECKS / RUNNER_DECKS=name,name play only those decks
// Round 2 oracle 3 (spec-round2.md): +oracle.ice.hq|archives|remote in PLAN_OFF is a board setup read here, not a
// plan switch (the ai-batch workflow has no other input for it): taken out before applyPlanOff
// +oracle.money (the money ceiling): +1 credit at the start of every Corp turn, read here too (scripts/oracle-money.ts)
const { ice: iceOracle, money: moneyOracle, plan: planSwitches } = batchTokens(process.env.PLAN_OFF ?? '');
applyPlanOff(planSwitches);
// Learned round 1 part 3b: LEARN_STEP=<step file> LEARN_PAIRS=from-to plays pairs [from, to) of a training step
// (scripts/learn/jobs.ts: game g is pair from + g/2, arm plus or minus, process SHARD i/n plays g % n = i), each game with
// its own tables rebuilt from the file (part 1's order test: tables changed between games in one process, caches cleared).
// The step's settings give the time cap and the debts; decks are named by id; the deck and seed flags below are unused.
const learnFile = process.env.LEARN_STEP ? readStepFile(process.env.LEARN_STEP) : null;
// DEBTS_OFF=1 (or a learn step's settings.debtsOff): every L-48 debt off (RULE-NUMBERS-SWITCHES, training runs with each
// debt switched off). The names come from the plan's own debt objects in src/ai/synergy.ts (the one list), through
// applyPlanOff, which throws on a name that is not a switch (RULE-PLAN-SWITCHES)
const debtsOff = learnFile ? !!learnFile.settings.debtsOff : process.env.DEBTS_OFF === '1';
if (debtsOff) applyPlanOff(['runnerDebts', 'corpDebts'].flatMap(o => Object.keys(tuning.plan[o as 'runnerDebts' | 'corpDebts']).map(k => `${o}.${k}`)).join(','));
// GAME_CAP=seconds (or a learn step's settings.gameCapSeconds): a game still going after that many seconds stops at the
// next AI decision and is recorded `capped` (learn: a loss for the arm that capped; both arms capped, the pair is dropped)
const gameCap = Number(process.env.GAME_CAP ?? learnFile?.settings.gameCapSeconds ?? 0);
class GameCapped extends Error {}
// The last game state an agent was asked on (a capped game records that state's scores)
type Seen = { corp: number; runner: number; turns: number } | null;
const looksLikeState = (x: unknown): x is { corp: { score: number }; runner: { score: number }; turnNumber: number } =>
  !!x && typeof x === 'object' && typeof (x as { corp?: { score?: unknown } }).corp?.score === 'number' && typeof (x as { runner?: { score?: unknown } }).runner?.score === 'number';
const capped = (agent: Agent, deadline: number, seen: { last: Seen }): Agent =>
  !gameCap
    ? agent
    : new Proxy(agent, {
        get(target, prop) {
          const v = Reflect.get(target, prop, target) as unknown;
          if (typeof v !== 'function') return v;
          return (...args: unknown[]) => {
            if (looksLikeState(args[0])) seen.last = { corp: args[0].corp.score, runner: args[0].runner.score, turns: args[0].turnNumber };
            if (Date.now() > deadline) throw new GameCapped(`capped after ${gameCap} s`);
            return (v as (...a: unknown[]) => unknown).apply(target, args);
          };
        },
      });
// Reactive-Corp count (12-17): each side's summed AI call time per game (every agent method, prompts included)
const timed = (agent: Agent, ms: { corp: number; runner: number }, side: 'corp' | 'runner'): Agent =>
  new Proxy(agent, {
    get(target, prop) {
      const v = Reflect.get(target, prop, target) as unknown;
      if (typeof v !== 'function') return v;
      return (...args: unknown[]) => {
        const t0 = performance.now();
        try { return (v as (...a: unknown[]) => unknown).apply(target, args); } finally { ms[side] += performance.now() - t0; }
      };
    },
  });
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
if (learnFile && (process.env.PARAMS || process.env.PARAMS_PUBLISHED || process.env.PARAMS_OPPONENT)) throw new Error('LEARN_STEP takes its tables from the step file: no PARAMS*');
const training = !!(learnFile || process.env.PARAMS || process.env.PARAMS_PUBLISHED || process.env.PARAMS_OPPONENT);
if (training && !learnFile) {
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

/** One deal, logged (a crash or the time cap is recorded, never thrown). */
function playDeal(seed: number, c: DeckList, r: DeckList, learn?: LearnJob): GameRecord {
  const agent = (side: 'corp' | 'runner') => createAgent(side, levelOf(side), levelOf(side) === 'hard' ? { samples: 6, candidates: 3, seed } : {});
  const started = Date.now();
  if (process.env.TRACE) console.error(`start deal ${seed} ${c.name} vs ${r.name}`);
  valueLoops.clear();
  if (training) for (const clear of Object.values(aiCacheClears)) clear();
  // a learn game's own tables (whole tables by role, laid over round-0: every id checked)
  if (learn)
    setTables({
      active: { corp: makeTable(learn.tables.active.corp), runner: makeTable(learn.tables.active.runner) },
      published: { corp: makeTable(learn.tables.published.corp), runner: makeTable(learn.tables.published.runner) },
    });
  const tag = learn ? { pair: learn.pair, arm: learn.arm } : {};
  const fallbacksBefore = dealFallbacks.count;
  // The Runner's deals redone without its knowledge in this game (R-109's safety net, runnerReply.ts): each one is a
  // knowledge bug that played on, so the game names its own count beside the value loops
  const fallbacks = () => (dealFallbacks.count > fallbacksBefore ? { dealFallbacks: dealFallbacks.count - fallbacksBefore } : {});
  let out: GameRecord;
  const seen: { last: Seen } = { last: null };
  try {
    const start = createInitialGameState(deckGameSetup(seed, c, r));
    const iced = iceOracle ? placeOracleIce(start, iceOracle) : undefined;
    const deadline = started + gameCap * 1000;
    const ms = { corp: 0, runner: 0 };
    const agents = { corp: timed(capped(agent('corp'), deadline, seen), ms, 'corp'), runner: timed(capped(agent('runner'), deadline, seen), ms, 'runner') };
    // Counted scoring (spec-counted-scoring.md): a batch naming plan.scoreNow or plan.scoreInTwo also records the moves
    if (measuring) startMeasure(agents);
    const before = { ...plannerSink.planner };
    const record0 = playLogged(start, agents, { corp: c.name, runner: r.name }, moneyOracle ? s => withOracleMoney(s) : undefined);
    // Teacher net P2: the planner's tallies this game (capped decisions, the net's asks and moved picks)
    const planner = Object.fromEntries(['decisions', 'capped'].map(k => [k, plannerSink.planner[k as keyof typeof before] - before[k as keyof typeof before]]));
    const record = { ...record0, planner: { ...planner, corpMs: Math.round(ms.corp), runnerMs: Math.round(ms.runner) } } as GameRecord;
    // Value loops met in the game (valueModel.ts guardLoop): played on with flat values, listed in the summary to fix
    // ORACLE_ICE: every game names the setup; one whose R&D held no ice played without it (counted in the summary)
    // secs: the deal's wall seconds (learned round 1 part 1: training-mode time against play, per deal)
    const secs = Math.round((Date.now() - started) / 100) / 10;
    const tagged0 = iceOracle ? { ...record, seed, secs, oracleIce: iceOracle, oracleIceSkipped: iced === false } : { ...record, seed, secs };
    const tagged = measuring ? { ...tagged0, stage0b: stage0bMeasure(seed, c, r) } : tagged0;
    out = { ...(valueLoops.size ? { ...tagged, loops: Object.fromEntries(valueLoops) } : tagged), ...fallbacks(), ...tag };
  } catch (err) {
    const secs = Math.round((Date.now() - started) / 100) / 10;
    if (err instanceof GameCapped) {
      // a capped game: no winner (learn: a loss for this arm); listed in the summary like a crash, but apart from crashes
      const end = seen.last ? { corpScore: seen.last.corp, runnerScore: seen.last.runner, turns: seen.last.turns, reason: 'cap' } : {};
      out = { capped: true, secs, seed, corpDeck: c.name, runnerDeck: r.name, ...end, ...fallbacks(), ...tag } as unknown as GameRecord;
      console.error(`capped deal ${seed} ${c.name} vs ${r.name} after ${gameCap} s`);
    } else {
      // A crashed game is listed in the summary, not dropped silently
      out = { crashed: freezeNamed(err).slice(0, 200), seed, corpDeck: c.name, runnerDeck: r.name, ...fallbacks(), ...tag } as unknown as GameRecord;
      console.error(`deal ${seed} ${c.name} vs ${r.name}: ${freezeNamed(err)}`);
      if (process.env.STACK) console.error((err as Error).stack?.split('\n').slice(0, 60).join('\n'));
    }
  }
  // A game far slower than the rest holds up its whole shard: name it
  const secs = (Date.now() - started) / 1000;
  if (secs > 60) console.error(`slow deal ${seed} ${c.name} vs ${r.name}: ${secs.toFixed(0)} s`);
  return out;
}

if (learnFile) {
  // every deck the harness may name (training pool, Parhelion option, held-out decks), by id
  const byId = new Map([...SHIPPED_DECKS, ...NRDB_TEST_DECKS, ...IDENTITY_TEST_DECKS, ...STANDARD_POOL_DECKS].map(d => [d.id, d]));
  const deck = (id: string) => byId.get(id) ?? (() => { throw new Error(`LEARN_STEP: no deck ${id}`); })();
  const [lo, hi] = (process.env.LEARN_PAIRS ?? '').split('-').map(Number);
  if (!Number.isInteger(lo) || !Number.isInteger(hi)) throw new Error('LEARN_STEP needs LEARN_PAIRS=from-to');
  // Under scripts/learn/shard.mjs (the wall-clock cap and memory guard): LEARN_OUT=<file> gets each game's record as one
  // JSON line the moment it ends, and the games already in it are skipped (a process restarted after a kill goes on from
  // the next game); LEARN_PROGRESS=<file> names the game in play and when it started, for the supervisor's clock
  const outFile = process.env.LEARN_OUT;
  const progress = process.env.LEARN_PROGRESS;
  const done = new Set<string>();
  if (outFile && existsSync(outFile))
    for (const line of readFileSync(outFile, 'utf8').split('\n').filter(Boolean)) {
      const r = JSON.parse(line) as { pair: number; arm: string };
      done.add(`${r.pair}/${r.arm}`);
      records.push(r as unknown as GameRecord);
    }
  // the lean learn record: what the step file keeps (scripts/learn/jobs.ts LearnRecord) and enough to find a game again
  for (const job of learnJobs(learnFile, lo, hi, shard, shards)) {
    if (done.has(`${job.pair}/${job.arm}`)) continue;
    if (progress) writeFileSync(progress, JSON.stringify({ pair: job.pair, arm: job.arm, seed: job.seed, corpDeck: job.corp, runnerDeck: job.runner, started: Date.now() }));
    const g = playDeal(job.seed, deck(job.corp), deck(job.runner), job) as GameRecord & { capped?: boolean; crashed?: string; secs?: number; seed: number };
    // corpScore and runnerScore with reason and turns: the end state (scripts/learn/jobs.ts mergeRecords)
    const lean = { pair: job.pair, arm: job.arm, seed: g.seed, corpDeck: g.corpDeck, runnerDeck: g.runnerDeck, winner: g.winner, reason: g.reason, turns: g.turns, corpScore: g.corpScore, runnerScore: g.runnerScore, secs: g.secs };
    // scan: the game's alarms (scripts/alarms.ts, computed in play anyway) as [kind, turn, side, detail], for the misplay
    // scanner (scripts/scan/scan.mjs); LEARN_FULL=1 (the scanner's replay of one game) writes the whole record instead
    const alarms = (g.alarms ?? []).map(a => [a.kind, a.turn, a.side, a.detail ?? null]);
    const rec = process.env.LEARN_FULL === '1'
      ? { ...g, pair: job.pair, arm: job.arm }
      : { ...lean, ...(alarms.length ? { scan: { alarms } } : {}), ...(g.capped ? { capped: true } : {}), ...(g.crashed ? { crashed: g.crashed } : {}) };
    if (outFile) appendFileSync(outFile, JSON.stringify(rec) + '\n');
    records.push(rec as unknown as GameRecord);
  }
  if (progress) writeFileSync(progress, JSON.stringify({ finished: Date.now() }));
} else {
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
        records.push(playDeal(seed, c, r));
      }
    }
  }
}
console.log(JSON.stringify(records));
