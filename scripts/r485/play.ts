/**
 * R-485: is our Runner weak with Shaper toolbox decks, or only with the pool's two open lists? Six Runner decks play
 * the same Corps and seeds (20 seeds a Corp), today's AIs on both sides, one JSON line a game. Measurement only.
 *   ARGS="from=48250000 per=20" SHARD=0/256 bun scripts/r485/play.ts
 */
import { createInitialGameState } from '../../src/core';
import { createRng, shuffleInPlace } from '../../src/core/rng';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { deckGameSetup, type DeckList } from '../../src/data/decks';
import { IDENTITY_TEST_DECKS } from '../../src/data/testDecks/identityDecks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

const arg = (k: string, d: string) => process.env.ARGS?.match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const FROM = Number(arg('from', '48250000'));
const PER = Number(arg('per', '20'));
const [K, N] = (process.env.SHARD ?? '0/256').split('/').map(Number);

const offTheBeach: DeckList = {
  id: 'r485-lats-off-the-beach',
  name: "Lat's Off the Beach [4th @ Whimsy CTK Aug 2026]",
  side: 'runner',
  identity: 'Lat: Ethical Freelancer',
  source: 'netrunnerdb',
  format: 'standard',
  credit: "By CyberspacePanda on NetrunnerDB: Lat's Off the Beach [4th @ Whimsy CTK Aug 2026] (netrunnerdb.com/en/decklist/98392)",
  cards: { 'Spec Work': 1, Gauss: 1, Pelangi: 1, Aniccam: 3, Simulchip: 3, 'Self-modifying Code': 3, 'Daily Casts': 3, Fermenter: 1, 'Creative Commission': 3, 'DZMZ Optimizer': 1, Echelon: 1, Unity: 1, 'Telework Contract': 1, Overclock: 3, 'Sure Gamble': 3, Revolver: 1, 'Deep Dive': 2, 'Pinhole Threading': 2, Propeller: 1, 'Hannah "Wheels" Pilintra': 1, Cupellation: 1, Burner: 1, Coalescence: 1, 'Clean Getaway': 2, Ritual: 3, Azimat: 1 },
};
const starting = (list: DeckList[], side: string, name: string) => {
  const d = list.find(x => x.side === side && x.name.startsWith(name));
  if (!d) throw new Error(`no deck ${name}`);
  return d;
};
const RUNNERS: [string, DeckList][] = [
  ['lat-touch', starting(IDENTITY_TEST_DECKS, 'runner', 'Just Touch Cards')],
  ['lat-beach', offTheBeach],
  ['umbrella', starting(STANDARD_POOL_DECKS, 'runner', 'Umbrella Supremacy')],
  ['emerald', starting(STANDARD_POOL_DECKS, 'runner', 'The Emerald Tablet')],
  ['ref-popsound', starting(STANDARD_POOL_DECKS, 'runner', 'Pop Sound')],
  ['ref-ribbon', starting(STANDARD_POOL_DECKS, 'runner', 'Ribbon Factory')],
];
const CORPS = STANDARD_POOL_DECKS.filter(d => d.side === 'corp');
if (CORPS.length !== 15) throw new Error(`expected 15 Corps, got ${CORPS.length}`);

const jobs = CORPS.flatMap((corp, c) => Array.from({ length: PER }, (_, i) => FROM + c * PER + i).flatMap(seed => RUNNERS.map(([key, runner]) => ({ seed, corp, key, runner }))));
shuffleInPlace(createRng(485), jobs);

for (const j of jobs.filter((_, i) => i % N === K)) {
  const t0 = performance.now();
  const s0 = createInitialGameState(deckGameSetup(j.seed, j.corp, j.runner));
  const g = new GameRunner({ ...s0, stops: { corp: 'ai', runner: 'ai' } }, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  let steps = 0;
  while (!g.state.winner && steps++ < 20000) if (!g.step()) break;
  const e = g.state;
  console.log(JSON.stringify({ seed: j.seed, corp: j.corp.name, deck: j.key, w: e.winner ?? null, why: e.winReason ?? null, c: e.corp.score, r: e.runner.score, T: e.turnNumber, ms: Math.round(performance.now() - t0) }));
}
