/**
 * R-431 B: whole games on fresh deals, the counter stock (CardAI breachAccess.stock: The Twinning, WAKE Implant) in one
 * arm a run, every arm on the same deals, one JSON line a deal. Measurement only.
 *   off:    no stock fact anywhere, beta's flat price (the base)
 *   runner: the stock in the Runner's decisions only; every Corp decision is asked with the facts taken off
 *   both:   the build as it merges
 *   ARGS="arm=runner from=43100000 per=19" SHARD=0/256 bun scripts/r431/pair.ts
 * The Runner lists that hold either card, against the 15 Standard Corps; `per` deals a pairing. Each row carries `moves`, a
 * hash of the game's actions, for the identity check (lists=other).
 */
import { activePrompt, createInitialGameState, type GameAction, type GameState } from '../../src/core';
import { createAgent } from '../../src/ai';
import type { Agent } from '../../src/ai/agent';
import { CARDS } from '../../src/ai/cards';
import { GameRunner } from '../../src/ai/playout';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_HELD_BACK, STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { aiCacheClears } from '../cache-clears';

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const arg = (k: string, d: string): string => (process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const arm = arg('arm', 'off');
if (!['off', 'runner', 'both'].includes(arm)) throw new Error(`no arm ${arm}`);
const STOCK_CODES = ['33010', '33078'];
const facts = STOCK_CODES.map(code => ({ use: CARDS[code].breachAccess as Any, stock: (CARDS[code].breachAccess as Any).stock }));
if (facts.some(f => !f.stock)) throw new Error('the build has no stock fact');
const setStock = (on: boolean) => facts.forEach(f => (f.use.stock = on ? f.stock : undefined));

const pool = STANDARD_POOL_DECKS as Any[];
const holds = (d: Any) => Object.keys(d.cards).some(t => t === 'The Twinning' || t === 'WAKE Implant v2A-JRJ');
// lists=other: the Runner lists holding neither card (the identity check: every arm must play the same game)
const runners = pool.filter(d => d.side === 'runner' && (arg('lists', 'holding') === 'other' ? !holds(d) : holds(d)));
const corps = pool.filter(d => d.side === 'corp');
const per = Number(arg('per', '19')), from = Number(arg('from', '43100000'));
const n = runners.length * corps.length * per;

/** Order of 0..n-1 shuffled by a fixed seed, so no deck falls on a share of the machines only. */
function shuffled(count: number, seed: number): number[] {
  const order = Array.from({ length: count }, (_, i) => i);
  let x = seed >>> 0 || 1;
  const next = () => ((x = (Math.imul(x, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  for (let i = count - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

/**
 * The Corp's agent asked with the stock facts off (arm runner), the facts back on after each answer. Prices are cached per
 * state object (valueModel memo, keyed by the deciding side's frame, and the module maps keyed by state), so the Corp is
 * asked on a copy of the board: nothing it prices with the facts off is on the state the Runner is then asked about, and
 * nothing the Runner priced is on the Corp's copy. check=clear (the smoke check) also empties the module maps
 * (scripts/cache-clears.ts, all but the known hands) before every decision of either side; the games must come out the same.
 */
const variant = arg('check', 'copy');
const clearMaps = () => { for (const [name, clear] of Object.entries(aiCacheClears)) if (name !== 'known') clear(); };
function corpAgent(): Agent {
  const inner = createAgent('corp', 'normal');
  if (arm !== 'runner') return inner;
  const off = <T>(fn: () => T): T => { if (variant === 'clear') clearMaps(); setStock(false); try { return fn(); } finally { setStock(true); } };
  const board = (s: GameState) => (variant === 'plain' ? s : structuredClone(s));
  return {
    side: 'corp',
    chooseAction: (s: GameState) => off(() => inner.chooseAction(board(s))),
    ...(inner.chooseRez && { chooseRez: (s: GameState, cards: Any) => off(() => inner.chooseRez!(board(s), cards)) }),
  } as Agent;
}

setStock(arm !== 'off');
const only = arg('only', '');
for (const i of shuffled(n, from).filter((_, k) => k % shards === shard).filter(i => !only || from + i === Number(only))) {
  const corp = corps[i % corps.length], runner = runners[Math.floor(i / corps.length) % runners.length];
  const seed = from + i;
  const t0 = performance.now();
  const start = { ...createInitialGameState(deckGameSetup(seed, corp, runner)), stops: { corp: 'ai', runner: 'ai' } } as GameState;
  const r = createAgent('runner', 'normal');
  const tally = { runs: 0, prompts: 0, spent: 0, counters: 0 };
  let hash = 0;
  const seen = (a: GameAction) => { for (const ch of JSON.stringify(a)) hash = (Math.imul(hash, 31) + ch.charCodeAt(0)) | 0; };
  const runnerAgent: Agent = {
    side: 'runner',
    chooseAction: (s: GameState) => {
      if (variant === 'clear') clearMaps();
      const a = r.chooseAction(s) as GameAction & Any;
      seen(a);
      if (a.type === 'INITIATE_RUN') tally.runs++;
      const p = activePrompt(s) as Any;
      if (p && a.type === 'RESOLVE_PROMPT' && STOCK_CODES.includes(p.source?.cardCode) && p.options?.every((o: Any) => /^\d+$/.test(o.id))) {
        tally.prompts++;
        const k = Number(a.choice?.optionId ?? 0);
        if (k > 0) tally.spent++;
        tally.counters += k;
      }
      return a;
    },
    ...(r.chooseOffTurn && { chooseOffTurn: (s: GameState) => r.chooseOffTurn!(s) }),
  };
  const g = new GameRunner(start, { corp: corpAgent(), runner: runnerAgent });
  for (let step = 0; step < 20000 && !g.state.winner && g.step(); step++);
  const s = g.state as Any;
  console.log(JSON.stringify({
    seed, corp: corp.name, runner: runner.name, check: variant, held_back: STANDARD_HELD_BACK.includes(runner.id) || STANDARD_HELD_BACK.includes(corp.id), arm,
    won: s.winner === 'runner' ? 1 : 0, flatline: /flatline/i.test(s.winReason ?? '') ? 1 : 0, turns: s.turnNumber,
    rpts: s.runner.score, cpts: s.corp.score, ...tally, moves: hash, log: s.log.length, ms: Math.round(performance.now() - t0),
  }));
}
