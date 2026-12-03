/**
 * I83 lockstep diagnosis (commit 1 vs beta): replays a batch deal's base game in both trees' engines and prints the first
 * steps where a knowledge reading differs (certainInHand, knownInHand, certainInArchives, the R&D marks).
 *   SEED=2931 STEPS=120 npx vite-node scripts/archive/runner-rework/i83/diag-c1.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ALL_DECKS } from '../../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../../nrdb-test-decks';
import { loadTree } from '../../../runner-rework/facts-trees';

const R = 'node_modules/.cache/i83diag';
const seed = Number(process.env.SEED ?? 2931);
const pool = process.env.POOL ?? 'batch';
const deals = JSON.parse(readFileSync(pool === 'batch' ? 'scripts/runner-rework/facts-deals-45444888753.json' : 'scripts/runner-rework/facts-deals-45458221138.json', 'utf8'));
const d = deals.find((x: any) => x.seed === seed);
const decks = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const c = decks.find(x => x.side === 'corp' && x.name === d.corpDeck)!;
const r = decks.find(x => x.side === 'runner' && x.name === d.runnerDeck)!;
const base = await loadTree('base', join(R, 'base'));
const hb = await import(/* @vite-ignore */ join(process.cwd(), R, 'base/src/core/engine/helpers.ts'));
const c1 = await loadTree('c1', join(R, 'c1'));
const hc = await import(/* @vite-ignore */ join(process.cwd(), R, 'c1/src/core/engine/helpers.ts'));
const g = new base.GameRunner(base.core.createInitialGameState(base.decks.deckGameSetup(seed, c, r)), { corp: base.createAgent('corp', 'normal'), runner: base.createAgent('runner', 'normal') });
let sc = c1.core.createInitialGameState(c1.decks.deckGameSetup(seed, c, r));
sc = { ...sc, stops: { corp: 'ai', runner: 'ai' } };
const read = (h: any, s: any) => JSON.stringify({
  hq: h.certainInHand(s, 'corp'), grip: h.certainInHand(s, 'runner'), khq: h.knownInHand(s, 'corp').map((e: any) => e.code), kgrip: h.knownInHand(s, 'runner').map((e: any) => e.code),
  arch: h.certainInArchives(s), rd: s.corp.rdKnownToRunner ?? null, archList: s.corp.archKnownToRunner ?? null,
});
let shown = 0;
for (let i = 0; i < Number(process.env.STEPS ?? 120) && shown < 4; i++) {
  if (!g.step()) break;
  sc = c1.core.executeAction(sc, g.last);
  const a = read(hb, g.state);
  const b = read(hc, sc);
  if (a !== b) {
    console.log(`step ${i} T${g.state.turnNumber} ${g.state.activePlayer} after ${JSON.stringify(g.last)}\n base ${a}\n c1   ${b}\n full list c1 ${JSON.stringify(sc.corp.knownToRunner)}`);
    shown++;
  }
}
console.log('done');
