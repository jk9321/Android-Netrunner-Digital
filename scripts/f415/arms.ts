/**
 * Measurement only: every decision of a whole game asked of two agents, each on its own copy of the board, one with run
 * questions remembered and one with each asked again (the switch is lock.ts's). The first plays the game. A row a game: for each side the
 * decisions, each arm's time, the slowest choice, the hits, every choice over 5 s in either arm, and every decision whose pick or metered work differs.
 *   audit=1   the remembering arm alone with the frame checks on: every hit is asked again and must be the same (it throws)
 *   after=0   remember from a decision's first run question on, for more hits
 *   corp=ID runner=ID   one pairing; else the open lists in turn, each Runner list against a new Corp list each round
 *   SHARD=0/4 ARGS="n=40 seeds=171000000" bun scripts/f415/lock.ts  (never this file alone)
 */
import { createInitialGameState, type CardInstance, type GameAction, type GameState } from '../../src/core';
import { createAgent } from '../../src/ai';
import { RUNS, runCounts } from '../../src/ai/boards';
import { GameRunner } from '../../src/ai/playout';
import { frameChecks } from '../../src/ai/pricing';
import { workNow } from '../../src/ai/workMeter';
import { deckGameSetup, type DeckList } from '../../src/data/decks';
import { IDENTITY_TEST_DECKS } from '../../src/data/testDecks/identityDecks';
import { NRDB_TEST_DECKS } from '../../src/data/testDecks/nrdb';
import { STANDARD_HELD_BACK, STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

const ARGS = process.env.ARGS ?? '';
const arg = (k: string, d: string) => ARGS.match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const [K, OF] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const N = +arg('n', '40'), SEEDS = +arg('seeds', '171000000'), AUDIT = arg('audit', '') === '1';

interface Caps { corp: number; runner: number; steal: number }
const sw = ((globalThis as { __f415?: { on: boolean; caps: Caps } }).__f415 = { on: true, caps: { corp: 0, runner: 0, steal: 0 } });

const open = (side: 'corp' | 'runner') => STANDARD_POOL_DECKS.filter(d => d.side === side && !STANDARD_HELD_BACK.includes(d.id));
const named = (side: 'corp' | 'runner'): DeckList[] => {
  const ids = arg(side, '');
  return ids ? ids.split(',').map(id => [...STANDARD_POOL_DECKS, ...IDENTITY_TEST_DECKS, ...NRDB_TEST_DECKS].find(d => d.id === id && !STANDARD_HELD_BACK.includes(id))!) : open(side);
};
const corps = named('corp'), runners = named('runner');

type Ask = (s: GameState, cards?: CardInstance[]) => GameAction | null;
type Methods = Record<string, Ask>;
const SIDES = ['corp', 'runner'] as const;

function lock(seed: number, corp: DeckList, runner: DeckList) {
  const row = { asked: 0, ms: [0, 0], max: [0, 0], over10: [0, 0], hits: 0, runs: 0 };
  const by = { corp: structuredClone(row), runner: structuredClone(row) };
  const caps: Caps[] = [0, 1].map(() => ({ corp: 0, runner: 0, steal: 0 }));
  const diff: unknown[] = [], slow: unknown[] = [];
  const through = (side: 'corp' | 'runner') => {
    const agents = [true, false].map(() => createAgent(side, 'normal') as unknown as Methods);
    return new Proxy(agents[0], {
      get(target, key: string) {
        const f = target[key];
        if (typeof f !== 'function') return f;
        if (!/^choose/.test(key)) return f.bind(target);
        return (s: GameState, cards?: CardInstance[]) => {
          const r = by[side];
          const out: { a: GameAction | null; work: number }[] = [], ms = [0, 0];
          let hits = 0;
          for (const arm of AUDIT ? [0] : r.asked % 2 ? [1, 0] : [0, 1]) {
            const [board, mine] = structuredClone([s, cards]) as [GameState, CardInstance[] | undefined];
            Object.assign(sw, { on: arm === 0, caps: { corp: 0, runner: 0, steal: 0 } });
            Object.assign(runCounts, { asked: 0, hits: 0 });
            const from = workNow(), t = performance.now();
            const a = agents[arm][key](board, mine);
            const took = performance.now() - t;
            out[arm] = { a, work: workNow() - from };
            ms[arm] = Math.round(took);
            r.ms[arm] += took;
            r.max[arm] = Math.max(r.max[arm], took);
            if (took > 10_000) r.over10[arm]++;
            if (arm === 0) {
              r.hits += hits = runCounts.hits;
              r.runs += runCounts.asked;
            }
            for (const k of ['corp', 'runner', 'steal'] as const) caps[arm][k] += sw.caps[k];
          }
          r.asked++;
          if (Math.max(...ms) > 5_000) slow.push({ side, t: s.turnNumber, ms, hits });
          if (!AUDIT && JSON.stringify(out[0]) !== JSON.stringify(out[1])) diff.push({ side, ask: key, t: s.turnNumber, out, board: s });
          return out[0].a;
        };
      },
    });
  };
  const g = new GameRunner({ ...createInitialGameState(deckGameSetup(seed, corp, runner)), stops: { corp: 'ai', runner: 'ai' } } as GameState, { corp: through('corp') as never, runner: through('runner') as never });
  for (let i = 0; i < 20000 && !g.state.winner; i++) if (!g.step()) break;
  for (const side of SIDES) Object.assign(by[side], { ms: by[side].ms.map(Math.round), max: by[side].max.map(Math.round) });
  return { win: g.state.winner ?? null, t: g.state.turnNumber, ...by, caps, slow, diff };
}

frameChecks.on = AUDIT;
RUNS.after = +arg('after', String(RUNS.after));
for (let i = K; i < N; i += OF) {
  const corp = corps[(i + Math.floor(i / corps.length) + Math.floor(i / runners.length)) % corps.length], runner = runners[i % runners.length], seed = SEEDS + i;
  console.log(JSON.stringify({ i, seed, lists: [corp.id, runner.id], ...lock(seed, corp, runner) }));
}
