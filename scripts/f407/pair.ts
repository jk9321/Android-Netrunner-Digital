/**
 * Measurement only: the Corp with and without the noEffectInCentral fact (cards/types.ts; Djupstad Grid's central worth 0.3
 * without it) on one build. The fact is taken off the card entries around each ask, so the Runner reads the entries without
 * it in both arms (its imagined turns inside a Corp ask read the Corp's arm, as the build does).
 *   mode=pair   both arms play each deal: result of each, and the first Corp move that differs
 *   mode=lock   the arm without the fact plays; at every decision both arms are asked the same board
 *   lists=cards (Corp lists that hold one of the cards) | none (the others: no pick may differ)
 *   SHARD=0/4 ARGS="mode=pair lists=cards n=1080 seeds=162000000" bun scripts/f407/pair.ts
 */
import { cardDef, createInitialGameState, findCardAnywhere, type CardInstance, type GameAction, type GameState } from '../../src/core';
import { ALL_CARDS } from '../../src/core/cards';
import { createAgent } from '../../src/ai';
import { CARDS } from '../../src/ai/cards';
import type { CardAI } from '../../src/ai/cards/types';
import { GameRunner } from '../../src/ai/playout';
import { deckGameSetup, type DeckList } from '../../src/data/decks';
import { IDENTITY_TEST_DECKS } from '../../src/data/testDecks/identityDecks';
import { STANDARD_HELD_BACK, STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

const ARGS = process.env.ARGS ?? '';
const arg = (k: string, d: string) => ARGS.match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const [K, OF] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const MODE = arg('mode', 'pair'), LISTS = arg('lists', 'cards'), N = +arg('n', '40'), SEEDS = +arg('seeds', '162000000');

const MARKED = Object.keys(CARDS).filter(c => CARDS[c].noEffectInCentral);
const DJUPSTAD = '33102';
const now = CARDS[DJUPSTAD].corp!;
const before: CardAI['corp'] = (...a) => {
  const fx = now(...a);
  return fx?.upgrade ? { ...fx, upgrade: [fx.upgrade[0], 0.3] } : fx;
};
function facts(on: boolean): void {
  for (const c of MARKED) CARDS[c].noEffectInCentral = on ? true : undefined;
  CARDS[DJUPSTAD].corp = on ? now : before;
}

const TITLES = new Set(ALL_CARDS.filter(c => MARKED.includes(c.code)).map(c => c.title));
const holds = (d: DeckList) => Object.keys(d.cards).some(k => TITLES.has(k) || MARKED.includes(k));
const held = (d: DeckList) => STANDARD_HELD_BACK.includes(d.id);
const corps = [...STANDARD_POOL_DECKS, ...IDENTITY_TEST_DECKS].filter(d => d.side === 'corp' && holds(d) === (LISTS === 'cards'));
const runners = STANDARD_POOL_DECKS.filter(d => d.side === 'runner' && !held(d));

const name = (s: GameState, id?: string) => {
  const c = id ? findCardAnywhere(s, id) : undefined;
  return c ? cardDef(c).title : '';
};
function show(s: GameState, a: GameAction | null): string {
  if (!a) return 'no rez';
  const x = a as { cardInstanceId?: string; targetServerId?: string; asNewRemote?: boolean; choice?: unknown };
  const to = x.targetServerId ? ` > ${x.targetServerId}` : x.asNewRemote ? ' > new' : '';
  return `${a.type} ${name(s, x.cardInstanceId)}${to}${x.choice ? ` ${JSON.stringify(x.choice)}` : ''}`;
}
const where = (s: GameState) => [s.turnNumber, s.activePlayer, s.corp.clicks, s.corp.credits, s.corp.hq.map(c => cardDef(c).title).join(',')];

type Ask = (s: GameState, cards?: CardInstance[]) => GameAction | null;
type Methods = Record<string, Ask>;
/** `side`'s agent with every choose* call sent through `ask`. */
function through(side: 'corp' | 'runner', ask: (method: string, own: Ask, s: GameState, cards?: CardInstance[]) => GameAction | null) {
  const agent = createAgent(side, 'normal');
  return new Proxy(agent, {
    get(target, key: string) {
      const f = (target as unknown as Methods)[key];
      if (typeof f !== 'function') return f;
      return /^choose/.test(key) ? (s: GameState, cards?: CardInstance[]) => ask(key, f.bind(target), s, cards) : f.bind(target);
    },
  });
}
function timed(on: boolean, f: () => GameAction | null, ms: number[]): GameAction | null {
  facts(on);
  const t = performance.now();
  try {
    return f();
  } finally {
    ms[+on] += performance.now() - t;
    facts(false);
  }
}
function start(seed: number, corp: DeckList, runner: DeckList): GameState {
  return { ...createInitialGameState(deckGameSetup(seed, corp, runner)), stops: { corp: 'ai', runner: 'ai' } } as GameState;
}
function finish(g: GameRunner): { win: string | null; pts: number[]; t: number } {
  for (let i = 0; i < 20000 && !g.state.winner; i++) if (!g.step()) break;
  return { win: g.state.winner ?? null, pts: [g.state.corp.score, g.state.runner.score], t: g.state.turnNumber };
}

function pair(seed: number, corp: DeckList, runner: DeckList) {
  const ms = [0, 0];
  const moves: { at: unknown[]; play: string }[][] = [[], []];
  const [base, fix] = [false, true].map(on =>
    finish(new GameRunner(start(seed, corp, runner), {
      corp: through('corp', (_m, own, s, cards) => {
        const a = timed(on, () => own(s, cards), ms);
        moves[+on].push({ at: where(s), play: show(s, a) });
        return a;
      }),
      runner: through('runner', (_m, own, s, cards) => (facts(false), own(s, cards))),
    })),
  );
  const i = moves[0].findIndex((m, k) => JSON.stringify(m) !== JSON.stringify(moves[1][k]));
  return { base, fix, ms, first: i < 0 ? null : { at: moves[0][i].at, before: moves[0][i].play, now: moves[1][i]?.play } };
}

function lock(seed: number, corp: DeckList, runner: DeckList) {
  const ms = [0, 0];
  const asked = { corp: 0, runner: 0 };
  const diff: unknown[][] = [];
  const both = (side: 'corp' | 'runner') => {
    const other = createAgent(side, 'normal') as unknown as Methods;
    return through(side, (m, own, s, cards) => {
      // One copy of both: the rez reads compare the asked cards with the board's own objects
      const { s: twin, cards: twinCards } = structuredClone({ s, cards });
      // Which arm is asked first alternates, so neither has the warmer caches
      const order = asked[side]++ % 2 === 0;
      const out: (GameAction | null)[] = [];
      for (const on of order ? [false, true] : [true, false]) out[+on] = timed(on, () => (on ? other[m](twin, twinCards) : own(s, cards)), ms);
      if (JSON.stringify(out[0]) !== JSON.stringify(out[1])) diff.push([side, ...where(s), show(s, out[0]), show(s, out[1])]);
      return out[0];
    });
  };
  const end = finish(new GameRunner(start(seed, corp, runner), { corp: both('corp'), runner: both('runner') }));
  return { base: end, asked, ms, diff };
}

for (let i = K; i < N; i += OF) {
  const corp = corps[i % corps.length], runner = runners[(i + Math.floor(i / corps.length)) % runners.length], seed = SEEDS + i;
  const o = (MODE === 'lock' ? lock : pair)(seed, corp, runner);
  // A held-back list shows its result only: no name, no move
  const row = held(corp) ? { ...o, first: 'first' in o && o.first ? 'moved' : null, diff: 'diff' in o ? o.diff.length : undefined } : o;
  console.log(JSON.stringify({ i, seed, corp: held(corp) ? 'held-back' : corp.id, runner: runner.id, ...row }));
}
if (K === 0) console.error(`${corps.length} Corp lists: ${corps.map(c => (held(c) ? 'held-back' : c.id)).join(' ')}`);
