/**
 * R-482: what a hand slot is worth. A fresh game is played to a Runner turn start (turn 3 to 10 by seed), then on to the
 * end from that board as it is, with 1 and 2 core damage more (no card lost, only the hand size) and with 3 and 6 credits
 * fewer. Real hidden cards, both AIs as shipped, one JSON line a board. Measurement only.
 *   ARGS="set=core from=48210000 n=1200" SHARD=0/256 bun scripts/r482/worth.ts
 */
import { activePrompt, createInitialGameState } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { arg, deals, finish, runnerOf, type Any } from './lib';

const ARMS: Record<string, (r: Any) => void> = {
  base: () => {},
  core1: r => { r.coreDamage += 1; r.handSizeLimit -= 1; },
  core2: r => { r.coreDamage += 2; r.handSizeLimit -= 2; },
  cr3: r => { r.credits -= 3; },
  cr6: r => { r.credits -= 6; },
};
for (const d of deals(arg('set', 'core'), Number(arg('from', '48210000')), Number(arg('n', '1200')))) {
  const t0 = performance.now();
  const g = runnerOf({ ...createInitialGameState(deckGameSetup(d.seed, d.corp, d.runner)), stops: { corp: 'ai', runner: 'ai' } });
  const from = 3 + (d.seed % 8);
  const here = (s: Any) => s.activePlayer === 'runner' && s.turnNumber >= from && s.runner.clicks >= 4 && !s.activeRun && !activePrompt(s) && !s.priority && s.runner.credits >= 6 && s.runner.handSizeLimit >= 3;
  for (let i = 0; i < 20000 && !g.state.winner && !here(g.state) && g.step(); i++);
  if (g.state.winner || !here(g.state)) {
    console.log(JSON.stringify({ seed: d.seed, none: true }));
    continue;
  }
  const b = g.state as Any;
  const row: Any = { seed: d.seed, corp: d.corp.name, runner: d.runner.name, t: b.turnNumber, cr: b.runner.credits, grip: b.runner.grip.length, lim: b.runner.handSizeLimit, core: b.runner.coreDamage, sc: [b.corp.score, b.runner.score] };
  for (const [name, change] of Object.entries(ARMS)) {
    const s = structuredClone(b);
    change(s.runner);
    row[name] = finish(runnerOf(s));
  }
  row.ms = Math.round(performance.now() - t0);
  console.log(JSON.stringify(row));
}
