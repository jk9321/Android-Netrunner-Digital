/**
 * Install-chain audit over the full pools (measurement only). Plays this checkout's AI with `installChainAudit` on
 * (src/ai/stepCounts.ts): every run-term answer whose settle pruned an install chain is answered again with every
 * answer branched, and must give the same answer and stand. Bar: 0 diffs.
 *
 * Sources and sharding as scripts/fixes/f241/lockstep.ts: batch and nrdb (the recorded deal sets, self-play Normal v
 * Normal), standard (every Corp deck of the full-Standard pool against every Runner deck, seeds 1..STD_SEEDS) and human
 * (the fixtures: the Corp is asked on every board of the recorded game where it acts, the recorded move is played).
 * A Corp board whose ask added a diff is written to OUT_DIR as JSON.
 *
 *   SHARD=0/256 npx vite-node scripts/fixes/r305/audit.ts -- POOL=batch,nrdb,human,standard
 * Summed by scripts/fixes/r305/audit-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createAgent } from '../../../src/ai';
import { GameRunner } from '../../../src/ai/playout';
import { installChainAudit } from '../../../src/ai/stepCounts';
import { actingSide, createInitialGameState, executeAction, type GameAction, type GameState } from '../../../src/core';
import { deckGameSetup } from '../../../src/data/decks';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { IDENTITY_TEST_DECKS } from '../../../src/data/testDecks/identityDecks';
import { STANDARD_POOL_DECKS } from '../../../src/data/testDecks/standardPool';
import { dealsOf, readArgs } from '../../untangle/trees';

readArgs();
installChainAudit.on = true;
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const POOLS = (process.env.POOL ?? 'batch,nrdb,human,standard').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const STD_SEEDS = Number(process.env.STD_SEEDS ?? 1);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const MAX_MIN = Number(process.env.MAX_MIN ?? 100);
const HUMAN_DIR = process.env.HUMAN_DIR ?? 'tests/fixtures/human-games';
const OUT_DIR = process.env.OUT_DIR ?? '';
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS, ...IDENTITY_TEST_DECKS, ...STANDARD_POOL_DECKS];
const started = Date.now();
const elapsed = () => (Date.now() - started) / 60000;
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));

const sources: { pool: string; seed: number; corpDeck?: string; runnerDeck?: string; file?: string }[] = [];
for (const { pool, d } of dealsOf(POOLS.filter(p => p !== 'human' && p !== 'standard'), DEALS)) sources.push({ pool, seed: d.seed, corpDeck: d.corpDeck, runnerDeck: d.runnerDeck });
if (POOLS.includes('standard'))
  for (const c of STANDARD_POOL_DECKS.filter(x => x.side === 'corp'))
    for (const r of STANDARD_POOL_DECKS.filter(x => x.side === 'runner'))
      for (let seed = 1; seed <= STD_SEEDS; seed++) if (!DEALS.length || DEALS.includes(String(seed))) sources.push({ pool: 'standard', seed, corpDeck: c.name, runnerDeck: r.name });
if (POOLS.includes('human'))
  for (const f of readdirSync(HUMAN_DIR).filter(f => f.endsWith('.json')).sort()) {
    const seed = Number(f.replace(/\D+/g, '')) || 0;
    if (!DEALS.length || DEALS.includes(f) || DEALS.includes(String(seed))) sources.push({ pool: 'human', seed, file: join(HUMAN_DIR, f) });
  }
const mine = sources.filter((_, k) => k % shards === shard);
out({ kind: 'start', shard, shards, sources: mine.length });

/** The Corp's ask on `s`; a board whose ask added a diff is kept. */
function corpAsk(agent: any, s: GameState, tag: string, step: number): GameAction | null {
  const before = installChainAudit.diffs.length;
  const board = OUT_DIR ? structuredClone(s) : undefined;
  const a = agent.chooseAction(s);
  if (board && installChainAudit.diffs.length > before) {
    mkdirSync(OUT_DIR, { recursive: true });
    writeFileSync(join(OUT_DIR, `${tag}-${step}.json`), JSON.stringify(board));
  }
  return a;
}

for (const source of mine) {
  const tag = `${source.pool}-${source.file ? source.file.split('/').pop()!.replace(/\.json$/, '') : `${source.seed}-${source.corpDeck}-${source.runnerDeck}`}`.replace(/[^\w.-]+/g, '_');
  if (elapsed() > MAX_MIN) {
    out({ kind: 'cut', pool: source.pool, seed: source.seed, file: source.file });
    continue;
  }
  const at = { asks: installChainAudit.asks, pruned: installChainAudit.pruned, cut: installChainAudit.cut, diffs: installChainAudit.diffs.length };
  const t0 = performance.now();
  let step = 0;
  let turns: number;
  try {
    if (source.pool !== 'human') {
      const c = DECK_POOL.find(x => x.side === 'corp' && x.name === source.corpDeck);
      const r = DECK_POOL.find(x => x.side === 'runner' && x.name === source.runnerDeck);
      if (!c || !r) throw new Error(`deal ${source.seed}: deck not found`);
      const corp = createAgent('corp', 'normal');
      const ask = corp.chooseAction.bind(corp);
      corp.chooseAction = (s: GameState) => corpAsk({ chooseAction: ask }, s, tag, step);
      const g = new GameRunner(createInitialGameState(deckGameSetup(source.seed, c, r)), { corp, runner: createAgent('runner', 'normal') });
      for (step = 0; step < MAX_STEPS && elapsed() <= MAX_MIN && g.step(); step++);
      turns = g.state.turnNumber;
    } else {
      const report = JSON.parse(readFileSync(source.file!, 'utf8'));
      let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
      if (report.startStops) s = { ...s, stops: report.startStops };
      if (report.startsAt === 'state') s = report.state;
      const corp = createAgent('corp', 'normal');
      for (const move of (report.moves ?? []) as GameAction[]) {
        if (step >= MAX_STEPS || elapsed() > MAX_MIN) break;
        if (!s.winner && actingSide(s) === 'corp' && !s.priority) corpAsk(corp, structuredClone(s), tag, step);
        s = executeAction(s, move);
        step++;
      }
      turns = s.turnNumber;
    }
    out({
      kind: 'deal',
      pool: source.pool,
      seed: source.seed,
      ...(source.file ? { file: source.file } : { corpDeck: source.corpDeck, runnerDeck: source.runnerDeck }),
      steps: step,
      T: turns,
      ms: Math.round(performance.now() - t0),
      asks: installChainAudit.asks - at.asks,
      pruned: installChainAudit.pruned - at.pruned,
      cut: installChainAudit.cut - at.cut,
      diffs: installChainAudit.diffs.slice(at.diffs).map(d => d.slice(0, 400)),
    });
  } catch (e) {
    out({ kind: 'error', pool: source.pool, seed: source.seed, file: source.file, error: String((e as Error)?.stack ?? e).slice(0, 600) });
  }
}
out({ kind: 'end', shard, minutes: Math.round(elapsed() * 10) / 10 });
process.exit(0);
