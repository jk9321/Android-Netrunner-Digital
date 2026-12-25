/**
 * The plain run's games with the odds and bare Runners asked on the same boards: the first pick of each turn where an arm differs,
 * and the moves' digest (equal to the run's: nothing outside the arms moved).   SHARD=0/450 OUT=file bun scripts/r363/picks.ts
 */
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import { type GameAction, type GameState, cardDef, createInitialGameState } from '../../src/core';
import { hiddenFromRunner } from '../../src/core/engine/helpers';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { runLine } from '../../src/ai/runner/runLine';
import { scratchArm } from '../../src/ai/scratchArm';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { inDecision } from '../../tests/helpers/pricing';
import { RunnerArm } from './arm';

const HELD = /KhusYUM|Up in Arms|goodstuff|BLUE TSUNAMI|A Perfect Flag|nobody has to drown|Twink by/i;
const [shard, shards] = (process.env.SHARD ?? '0/450').split('/').map(Number);
const seen = new Map<string, number>();
const deals = (JSON.parse(readFileSync('scripts/simple-corp/std-deals.json', 'utf8')) as [number, string, string][])
  .filter(([, c, r]) => {
    const k = c + '|' + r;
    seen.set(k, (seen.get(k) ?? 0) + 1);
    return seen.get(k)! <= 10;
  })
  .map(([, c, r], i) => [19000000 + i, c, r] as const);
const deck = (n: string) => STANDARD_POOL_DECKS.find(d => d.name === n) as never;
const title = (c: Parameters<typeof cardDef>[0]) => cardDef(c).title;
const say = (s: GameState, a: GameAction): string => {
  const all = [...s.runner.grip, ...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources];
  return JSON.stringify(a).replace(/"(inst-\d+)"/g, (m, id) => { const c = all.find(x => x.instanceId === id); return c ? JSON.stringify(title(c)) : m; }).replace(/"player":"runner",?/, '');
};
const worths = (s: GameState, r: RunnerArm) => r.ask(s, b => inDecision(b, 'runner', () => Object.keys(b.corp.servers).map(id => `${id} ${runLine(b, id).worth.toFixed(1)}${scratchArm.odds.has(id) ? `(keeps ${scratchArm.odds.get(id)!.keep.toFixed(2)})` : ''}`).join('; ')));
for (const [seed, corp, runner] of deals.filter((d, i) => i % shards === shard && !HELD.test(d[1] + d[2]))) {
  const R = createAgent('runner', 'normal'), rc = R.chooseAction.bind(R);
  const arms = Object.fromEntries(['plain', 'odds', 'bare'].map(a => [a, { reads: new RunnerArm(a, seed), agent: createAgent('runner', 'normal') }]));
  const last: Record<string, number> = {};
  R.chooseAction = s => {
    const base = rc(s);
    if (s.activePlayer !== 'runner') return base;
    for (const arm of (process.env.ARMS ?? 'odds,bare').split(',')) {
      const { reads, agent } = arms[arm];
      const pick = reads.ask(s, b => agent.chooseAction(b));
      if (JSON.stringify(pick) === JSON.stringify(base) || last[arm] === s.turnNumber) continue;
      last[arm] = s.turnNumber;
      const sv = Object.entries(s.corp.servers).map(([id, v]) => `${id}[${v.ice.map(c => title(c) + (c.isRezzed ? '*' : hiddenFromRunner(c) ? '?' : '')).join('/')}]{${v.root.map(c => title(c) + (c.isRezzed ? '*' : '') + '+' + c.advancementCounters).join(',')}}`).join(' ');
      appendFileSync(process.env.OUT!, JSON.stringify({ arm, seed, t: s.turnNumber, corp, runner, clicks: s.runner.clicks, score: `C${s.corp.score}-R${s.runner.score}`, cr: `C${s.corp.credits} R${s.runner.credits}`, sv, grip: s.runner.grip.map(title).join(', '), rig: [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources].map(title).join(', '), base: say(s, base), pick: say(s, pick), run: s.activeRun?.server, ...(s.activeRun ? {} : { was: worths(s, arms.plain.reads), now: worths(s, reads) }) }) + '\n');
    }
    return base;
  };
  const game = new GameRunner({ ...createInitialGameState(deckGameSetup(seed, deck(corp), deck(runner))), stops: { corp: 'ai', runner: 'ai' } } as GameState, { corp: createAgent('corp', 'normal'), runner: R });
  const digest = createHash('sha1');
  let steps = 0;
  while (!game.state.winner && steps++ < 20000) {
    const before = game.state;
    if (!game.step()) break;
    digest.update(JSON.stringify(game.last));
    for (const x of Object.values(arms)) x.reads.watch(before, game.state);
  }
  appendFileSync(process.env.OUT!, JSON.stringify({ game: seed, moves: digest.digest('hex').slice(0, 12) }) + '\n');
}
