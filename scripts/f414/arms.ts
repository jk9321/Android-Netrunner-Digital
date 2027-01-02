/**
 * Measurement only: the order question's two readings (weigh which ability goes first; or also every order of the rest),
 * one build, switched by globalThis.__f414 (the hook is lock.ts's). The shipped reading plays the game. A decision of
 * either side that met a later order question (the only place they part) is asked again of a fresh agent in each arm, on a
 * copy of the board each; the old one stops weighing at its deadline (`cut`). Every other decision is the same by construction.
 * A row a game: asks, decisions met, each order choice's time, and every changed pick with its board.
 *   lists=open  every open Corp list against every open Runner list
 *   lists=many  the library Corp lists with three or more different cards that ask as the Corp's turn begins (MANY)
 *   SHARD=0/4 ARGS="lists=open n=528 seeds=169000000" bun scripts/f414/lock.ts  (never this file alone)
 */
import { cardDef, createInitialGameState, findCardAnywhere, type CardInstance, type GameAction, type GameState } from '../../src/core';
import { createAgent } from '../../src/ai';
import { orderQuestion } from '../../src/ai/prompts';
import { GameRunner } from '../../src/ai/playout';
import { deckGameSetup, type DeckList } from '../../src/data/decks';
import { IDENTITY_TEST_DECKS } from '../../src/data/testDecks/identityDecks';
import { NRDB_TEST_DECKS } from '../../src/data/testDecks/nrdb';
import { STANDARD_HELD_BACK, STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

const ARGS = process.env.ARGS ?? '';
const arg = (k: string, d: string) => ARGS.match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const [K, OF] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const LISTS = arg('lists', 'open'), N = +arg('n', '528'), SEEDS = +arg('seeds', '169000000');
/** The old arm's deadline a decision, and the time a game may spend on it before the deadline falls to LATE_MS. */
const CAP_MS = +arg('cap', '300') * 1000, GAME_MS = 1_200_000, LATE_MS = 20_000;

const sw = ((globalThis as { __f414?: { on: boolean; met: number; until: number; cut: boolean } }).__f414 = { on: true, met: 0, until: 0, cut: false });

const MANY = ['nrdb-big-hands', 'nrdb-wage-working', 'nrdb-ban-tags-in-nbn', 'nrdb-nautical-rush', 'nrdb-only-hyoubu', 'nrdb-gimme-that-pin', 'lib-steal-a-stoke', 'lib-built-to-launch'];
const open = (side: 'corp' | 'runner') => STANDARD_POOL_DECKS.filter(d => d.side === side && !STANDARD_HELD_BACK.includes(d.id));
const library: DeckList[] = [...IDENTITY_TEST_DECKS, ...NRDB_TEST_DECKS];
const corps = LISTS === 'many' ? MANY.map(id => library.find(d => d.id === id)!) : open('corp');
if (corps.some(d => !d)) throw new Error('a library list is gone');
const runners = open('runner');
const pairings = runners.flatMap((_, k) => corps.map((corp, i) => ({ corp, runner: runners[(i + k) % runners.length] })));

function show(s: GameState, a: GameAction | null): string {
  if (!a) return 'none';
  const x = a as { cardInstanceId?: string; targetServerId?: string; choice?: { optionId?: string } };
  const card = findCardAnywhere(s, x.cardInstanceId ?? x.choice?.optionId ?? '');
  return `${a.type} ${card ? cardDef(card).title : ''} ${x.targetServerId ?? ''}${!card && x.choice ? JSON.stringify(x.choice) : ''}`;
}

type Ask = (s: GameState, cards?: CardInstance[]) => GameAction | null;
type Methods = Record<string, Ask>;

function lock(seed: number, corp: DeckList, runner: DeckList) {
  const asked = { corp: 0, runner: 0 }, met = { corp: 0, runner: 0 }, ms = { corp: 0, runner: 0 };
  const orders: { t: number; options: string[]; ms: number }[] = [], again: unknown[] = [], diff: unknown[] = [];
  let spent = 0;
  const through = (side: 'corp' | 'runner') => {
    const agent = createAgent(side, 'normal') as unknown as Methods;
    return new Proxy(agent, {
      get(target, key: string) {
        const f = target[key];
        if (typeof f !== 'function') return f;
        if (!/^choose/.test(key)) return f.bind(target);
        return (s: GameState, cards?: CardInstance[]) => {
          const before = structuredClone([s, cards]) as [GameState, CardInstance[] | undefined];
          Object.assign(sw, { on: true, met: 0 });
          const t = performance.now();
          const out = f.call(target, s, cards);
          const took = performance.now() - t;
          asked[side]++;
          ms[side] += took;
          const names = orderQuestion(s)?.options.map(o => o.label);
          if (names) orders.push({ t: s.turnNumber, options: names, ms: Math.round(took) });
          if (!sw.met) return out;
          met[side]++;
          const one = (on: boolean) => {
            const [board, mine] = structuredClone(before);
            const start = performance.now();
            Object.assign(sw, { on, cut: false, until: start + (spent > GAME_MS ? LATE_MS : CAP_MS) });
            const a = (createAgent(side, 'normal') as unknown as Methods)[key](board, mine);
            return { a, ms: Math.round(performance.now() - start), cut: sw.cut };
          };
          const now = one(true), was = one(false);
          sw.on = true;
          spent += was.ms;
          const row = { side, ask: key, t: s.turnNumber, order: names ?? null, prompt: !!s.pendingPrompts.length, was: was.ms, now: now.ms, cut: was.cut };
          again.push(row);
          if (JSON.stringify(was.a) !== JSON.stringify(now.a)) diff.push({ ...row, pick: [show(s, was.a), show(s, now.a)], acts: [was.a, now.a], pts: [s.corp.score, s.runner.score], board: before[0] });
          return out;
        };
      },
    });
  };
  const g = new GameRunner({ ...createInitialGameState(deckGameSetup(seed, corp, runner)), stops: { corp: 'ai', runner: 'ai' } } as GameState, { corp: through('corp') as never, runner: through('runner') as never });
  for (let i = 0; i < 20000 && !g.state.winner; i++) if (!g.step()) break;
  return { win: g.state.winner ?? null, t: g.state.turnNumber, asked, met, ms, orders, again, diff };
}

for (let i = K; i < N; i += OF) {
  const { corp, runner } = pairings[i % pairings.length], seed = SEEDS + i;
  console.log(JSON.stringify({ i, seed, corp: corp.id, runner: runner.id, ...lock(seed, corp, runner) }));
}
if (K === 0) console.error(`${pairings.length} pairings, ${LISTS}`);
