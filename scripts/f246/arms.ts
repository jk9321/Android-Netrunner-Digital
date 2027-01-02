/**
 * Measurement only: a lockstep of the held-money build's two halves, one build, switched by globalThis.__f246 (the hooks are
 * lock.ts's, put in as the files load). The arm without either plays the game; at every decision of either side each arm is
 * asked its own copy of the same board. A row a game: asks, each arm's time, the Corp's list lengths, the slowest decision,
 * and every changed pick with its board.
 *   SHARD=0/4 ARGS="n=528 seeds=168000000" bun scripts/f246/lock.ts  (never this file alone)
 */
import { cardDef, createInitialGameState, findCardAnywhere, type CardInstance, type GameAction, type GameState } from '../../src/core';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { deckGameSetup, type DeckList } from '../../src/data/decks';
import { STANDARD_HELD_BACK, STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

const ARGS = process.env.ARGS ?? '';
const arg = (k: string, d: string) => ARGS.match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const [K, OF] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const N = +arg('n', '528'), SEEDS = +arg('seeds', '168000000');

const sw = ((globalThis as { __f246?: { a: boolean; b: boolean; list: number } }).__f246 = { a: false, b: false, list: 0 });
const ARMS = ['base', 'a', 'b'] as const;

const all = (side: 'corp' | 'runner') => STANDARD_POOL_DECKS.filter(d => d.side === side && !STANDARD_HELD_BACK.includes(d.id));
const [corps, runners] = [all('corp'), all('runner')];
/** Every open Corp list against every open Runner list. */
const pairings = runners.flatMap((_, k) => corps.map((corp, i) => ({ corp, runner: runners[(i + k) % runners.length] })));

function show(s: GameState, a: GameAction | null): string {
  if (!a) return 'no rez';
  const x = a as { cardInstanceId?: string; targetServerId?: string; asNewRemote?: boolean; choice?: unknown };
  const card = x.cardInstanceId ? findCardAnywhere(s, x.cardInstanceId) : undefined;
  const to = x.targetServerId ? ` > ${x.targetServerId}` : x.asNewRemote ? ' > new' : '';
  return `${a.type} ${card ? cardDef(card).title : ''}${to}${x.choice ? ` ${JSON.stringify(x.choice)}` : ''}`;
}

type Ask = (s: GameState, cards?: CardInstance[]) => GameAction | null;
type Methods = Record<string, Ask>;

function lock(seed: number, corp: DeckList, runner: DeckList) {
  const asked = { corp: 0, runner: 0 }, ms = { corp: [0, 0, 0], runner: [0, 0, 0] };
  const lists: Record<number, number> = {};
  let slow = { ms: [0, 0, 0], list: 0 };
  const diff: unknown[] = [];
  const three = (side: 'corp' | 'runner') => {
    const agents = ARMS.map(() => createAgent(side, 'normal') as unknown as Methods);
    return new Proxy(agents[0], {
      get(target, key: string) {
        const f = target[key];
        if (typeof f !== 'function') return f;
        if (!/^choose/.test(key)) return f.bind(target);
        return (s: GameState, cards?: CardInstance[]) => {
          const at = asked[side]++;
          const out: (GameAction | null)[] = [], took = [0, 0, 0];
          let list = 0;
          // The arm asked first takes turns, and each has a copy of its own, so none has the warmer caches
          for (let j = 0; j < 3; j++) {
            const arm = (at + j) % 3;
            const [board, mine] = structuredClone([s, cards]) as [GameState, CardInstance[] | undefined];
            Object.assign(sw, { a: arm === 1, b: arm === 2, list: 0 });
            const t = performance.now();
            out[arm] = agents[arm][key](board, mine);
            took[arm] = performance.now() - t;
            if (side === 'corp') list = Math.max(list, sw.list);
          }
          Object.assign(sw, { a: false, b: false });
          took.forEach((x, arm) => (ms[side][arm] += x));
          if (list) lists[list] = (lists[list] ?? 0) + 1;
          if (side === 'corp' && took[2] > slow.ms[2]) slow = { ms: took, list };
          for (const arm of [1, 2])
            if (JSON.stringify(out[0]) !== JSON.stringify(out[arm]))
              diff.push({ arm: ARMS[arm], side, ask: key, t: s.turnNumber, clicks: [s.corp.clicks, s.runner.clicks], run: s.activeRun?.server, credits: [s.corp.credits, s.runner.credits], pts: [s.corp.score, s.runner.score], list, was: show(s, out[0]), now: show(s, out[arm]), acts: [out[0], out[arm]], cards: cards?.map(c => c.instanceId), board: structuredClone(s) });
          return out[0];
        };
      },
    });
  };
  const g = new GameRunner({ ...createInitialGameState(deckGameSetup(seed, corp, runner)), stops: { corp: 'ai', runner: 'ai' } } as GameState, { corp: three('corp') as never, runner: three('runner') as never });
  for (let i = 0; i < 20000 && !g.state.winner; i++) if (!g.step()) break;
  return { win: g.state.winner ?? null, t: g.state.turnNumber, asked, ms, lists, slow, diff };
}

for (let i = K; i < N; i += OF) {
  const { corp, runner } = pairings[i % pairings.length], seed = SEEDS + i;
  console.log(JSON.stringify({ i, seed, corp: corp.id, runner: runner.id, ...lock(seed, corp, runner) }));
}
if (K === 0) console.error(`${pairings.length} open pairings`);
