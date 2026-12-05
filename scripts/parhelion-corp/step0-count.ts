/**
 * Step 0 count for the Parhelion Corp gaps (brief netrunner-ai/fixes/parhelion-corp/brief.md, item 1): on the round 1
 * pool decks that hold a next-turn click card (Thule nrdb-hb-sg-ph: Hypoxia x2; vp-totes-undefeated-leo: Caveat Emptor
 * x2) against every pool Runner deck, how many decisions are asked on a board where the Runner's next turn differs from
 * maxClicks (runner.bonusClicksNextTurn != 0, or a Basilar-style allotted modifier). Measurement only.
 *
 *   SHARD=0/4 npx vite-node scripts/parhelion-corp/step0-count.ts -- SEEDS=1
 */
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { createInitialGameState, GameState } from '../../src/core';
import { deckGameSetup, STARTER_DECKS } from '../../src/data/decks';
import { NSG_SAMPLE_DECKS } from '../../src/data/testDecks/nsgSamples';
import { NRDB_TEST_DECKS } from '../../src/data/testDecks/nrdb';
import { IDENTITY_TEST_DECKS } from '../../src/data/testDecks/identityDecks';

const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const args = Object.fromEntries(process.argv.slice(2).filter(a => a.includes('=')).map(a => a.split('=')));
const SEEDS = Number(args.SEEDS ?? 1);
const CORPS = (args.CORPS ?? 'nrdb-hb-sg-ph,vp-totes-undefeated-leo').split(',');
type Deck = { id: string; name: string; side: 'corp' | 'runner' };
const all: Deck[] = [...STARTER_DECKS, ...NSG_SAMPLE_DECKS, ...NRDB_TEST_DECKS, ...IDENTITY_TEST_DECKS] as Deck[];
const corps = CORPS.map(id => all.find(d => d.id === id)!).filter(Boolean);
if (corps.length !== CORPS.length) throw new Error('corp deck missing');
const runners = ([...STARTER_DECKS, ...NSG_SAMPLE_DECKS, ...NRDB_TEST_DECKS] as Deck[]).filter(d => d.side === 'runner');
const offNext = (s: GameState) => (s.runner.bonusClicksNextTurn ?? 0) !== 0;
let deal = 0;
for (const c of corps) for (const [ri, r] of runners.entries()) for (let g = 0; g < SEEDS; g++) {
  if (deal++ % shards !== shard) continue;
  const seed = 60001 + ri * 10 + g;
  const n = { corpAsks: 0, runnerAsks: 0, corpOff: 0, runnerOff: 0 };
  const wrap = (side: 'corp' | 'runner') => {
    const a = createAgent(side, 'normal', {});
    const count = (s: GameState) => { n[side === 'corp' ? 'corpAsks' : 'runnerAsks']++; if (offNext(s)) n[side === 'corp' ? 'corpOff' : 'runnerOff']++; };
    return {
      side,
      chooseAction: (s: GameState) => (count(s), a.chooseAction(s)),
      ...(a.chooseRez ? { chooseRez: (s: GameState, ...x: unknown[]) => (count(s), (a.chooseRez as (...y: unknown[]) => unknown)(s, ...x)) } : {}),
      ...(a.chooseOffTurn ? { chooseOffTurn: (s: GameState, ...x: unknown[]) => (count(s), (a.chooseOffTurn as (...y: unknown[]) => unknown)(s, ...x)) } : {}),
    };
  };
  const t0 = Date.now();
  let rec: Record<string, unknown> = { corp: c.id, runner: r.id, seed };
  try {
    const gr = new GameRunner(createInitialGameState(deckGameSetup(seed, c as never, r as never)), { corp: wrap('corp') as never, runner: wrap('runner') as never });
    for (let k = 0; k < 4000 && gr.state.turnNumber <= 80; k++) if (!gr.step()) break;
    const log = gr.state.log.map(l => (l as { message?: string }).message ?? '');
    rec = { ...rec, winner: gr.state.winner ?? null, turns: gr.state.turnNumber, plays: { hypoxia: log.filter(m => /to play Hypoxia\./.test(m)).length, caveat: log.filter(m => /to play Caveat Emptor\./.test(m)).length } };
  } catch (e) {
    rec = { ...rec, crashed: String((e as Error).message).slice(0, 200) };
  }
  console.log(JSON.stringify({ ...rec, ...n, secs: Math.round((Date.now() - t0) / 1000) }));
}
