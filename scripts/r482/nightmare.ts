/**
 * R-482 build attack, the choice at Nightmare Archive (-1 agenda point, or 1 core damage): fresh games of the core damage lists
 * at the build's price; at one access of it a game (the first, second or third by the seed, or the last there was) both answers
 * are played on to the end by the same two AIs. One JSON line a game that had one. Measurement only, never merges.
 *   SHARD=0/256 ARGS="from=48250000 n=900" bun scripts/r482/nightmare.ts
 */
import { GameState, activePrompt, createInitialGameState, executeAction } from '../../src/core';
import { createAgent } from '../../src/ai';
import { deckGameSetup } from '../../src/data/decks';
import { arg, deals, finish, priced, runnerOf, type Any } from './lib';

const BUILD = 'b-0.46862730534365576';
const isIt = (s: GameState): boolean => {
  const p = activePrompt(s) as Any;
  return p?.kind === 'effect_choice' && p.side === 'runner' && p.source?.cardCode === '33097';
};
const picks = (s: GameState, arm: string): string => priced(arm, () => (createAgent('runner', 'normal').chooseAction(s) as Any).choice?.optionId ?? '');
for (const d of deals('core', Number(arg('from', '48250000')), Number(arg('n', '900')))) {
  const t0 = performance.now();
  const at: GameState[] = [];
  priced(BUILD, () => {
    const g = runnerOf({ ...createInitialGameState(deckGameSetup(d.seed, d.corp, d.runner)), stops: { corp: 'ai', runner: 'ai' } });
    for (let i = 0; i < 20000 && !g.state.winner && at.length <= d.seed % 3; i++) {
      if (isIt(g.state) && !(at.length && at[at.length - 1] === g.state)) at.push(g.state);
      if (!g.step()) break;
    }
  });
  const s = at[at.length - 1] as Any;
  if (!s) { console.log(JSON.stringify({ seed: d.seed, none: 1 })); continue; }
  const p = activePrompt(s) as Any;
  const on = (optionId: string) => priced(BUILD, () => finish(runnerOf(executeAction(structuredClone(s), { type: 'RESOLVE_PROMPT', player: 'runner', promptId: p.id, choice: { kind: 'effect_choice', optionId } } as never))));
  console.log(JSON.stringify({ seed: d.seed, corp: d.corp.name, runner: d.runner.name, k: at.length, t: s.turnNumber, cp: s.corp.score, rp: s.runner.score, core: s.runner.coreDamage, limit: s.runner.handSizeLimit, grip: s.runner.grip.length, build: picks(s, BUILD), today: picks(s, 'base'), score: on('score'), damage: on('damage'), sec: Math.round((performance.now() - t0) / 1000) }));
}
