/* eslint-disable @typescript-eslint/no-explicit-any */
// quick check: does Muse host Principia in nrdb 1671 T11 (replayed with Normal agents)?
import { readFileSync } from 'node:fs';
import { createAgent } from '../../../src/ai/index';
import { GameRunner } from '../../../src/ai/playout';
import * as core from '../../../src/core/index';
import * as decks from '../../../src/data/decks';
import { ALL_DECKS } from '../../../scripts/nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../../scripts/nrdb-test-decks';
const recs = JSON.parse(readFileSync('scripts/runner-rework/cp2-speed/deals-46377390531.json', 'utf8'));
const d = recs.find((x: any) => x.seed === 1671);
const P = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const cd = P.find(x => x.side === 'corp' && x.name === d.corpDeck)!, rd = P.find(x => x.side === 'runner' && x.name === d.runnerDeck)!;
const g = new GameRunner(core.createInitialGameState(decks.deckGameSetup(d.seed, cd as any, rd as any)), { runner: createAgent('runner', 'normal'), corp: createAgent('corp', 'normal') } as any);
for (let i = 0; i < 6000 && !g.state.winner; i++) {
  const s = g.state;
  const p = core.activePrompt(s);
  if (p && 'source' in p && p.source.cardCode === '35033' && s.turnNumber === 11) {
    for (const c of s.runner.rig.programs) console.log(core.cardDef(c).title, c.instanceId, 'hostedOn', (c as any).hostedOnId ?? '-', 'hosts', (c as any).hostedCards?.map((h: any) => core.cardDef(h).title));
    break;
  }
  if (!g.step()) break;
}
