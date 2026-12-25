/**
 * R-482: whole games on fresh deals with the Runner's price of a lost hand slot (coreSlotUse) in each of
 * `arms`, every arm on the same deal, one JSON line a deal. Measurement only.
 *   ARGS="set=core from=48200000 n=1200 arms=base,r4" SHARD=0/256 bun scripts/r482/pair.ts
 */
import { createInitialGameState } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { arg, deals, finish, priced, runnerOf, type Any } from './lib';

const arms = arg('arms', 'base').split(',');
for (const d of deals(arg('set', 'core'), Number(arg('from', '48200000')), Number(arg('n', '1200')))) {
  const row: Any = { seed: d.seed, corp: d.corp.name, runner: d.runner.name };
  for (const arm of arms) {
    const t0 = performance.now();
    const s = { ...createInitialGameState(deckGameSetup(d.seed, d.corp, d.runner)), stops: { corp: 'ai', runner: 'ai' } };
    row[arm] = priced(arm, () => finish(runnerOf(s)));
    row[`ms${arm}`] = Math.round(performance.now() - t0);
  }
  console.log(JSON.stringify(row));
}
