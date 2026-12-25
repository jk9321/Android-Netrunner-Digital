/**
 * Today's games on the pair's deals, with the true and fair Runners asked on the same boards. Checks: the moves' digest (equal
 * to the base run's: the base replays, and the Corp, asked with the fair switch on, answers the same). Prints the first pick of
 * each turn where an arm differs.   SHARD=0/450 OUT=file bun scripts/r363/picks.ts
 */
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import { type GameAction, type GameState, cardDef, createInitialGameState } from '../../src/core';
import { hiddenFromRunner } from '../../src/core/engine/helpers';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { runLine } from '../../src/ai/runner/runLine';
import { unseenArm } from '../../src/ai/walk/traversal';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { inDecision } from '../../tests/helpers/pricing';
import { asRunner } from './sees';

const HELD = /KhusYUM|Up in Arms|goodstuff|BLUE TSUNAMI|A Perfect Flag|nobody has to drown|Twink by/i;
const [shard, shards] = (process.env.SHARD ?? '0/450').split('/').map(Number);
const out = process.env.OUT!;
const seen = new Map<string, number>();
const deals = (JSON.parse(readFileSync('scripts/simple-corp/std-deals.json', 'utf8')) as [number, string, string][])
  .filter(([, c, r]) => {
    const k = c + '|' + r;
    seen.set(k, (seen.get(k) ?? 0) + 1);
    return seen.get(k)! <= 10;
  })
  .map(([, c, r], i) => [18000000 + i, c, r] as const);
const deck = (n: string) => STANDARD_POOL_DECKS.find(d => d.name === n) as never;
const withFair = <T>(on: boolean, f: () => T): T => {
  unseenArm.fair = on;
  try {
    return f();
  } finally {
    unseenArm.fair = false;
  }
};
const title = (c: Parameters<typeof cardDef>[0]) => cardDef(c).title;
const say = (s: GameState, a: GameAction): string => {
  const all = [...s.runner.grip, ...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources];
  return JSON.stringify(a).replace(/"(inst-\d+)"/g, (m, id) => { const c = all.find(x => x.instanceId === id); return c ? JSON.stringify(title(c)) : m; });
};
const worths = (s: GameState, arm: string): string => {
  return asRunner(s, arm, b => inDecision(b, 'runner', () => Object.keys(b.corp.servers).map(id => { const a = runLine(b, id); return `${id} ${a.worth.toFixed(1)}${a.parts ? `(br ${a.parts.breach.toFixed(1)} win ${a.parts.win.toFixed(2)} out ${a.parts.outside.toFixed(1)})` : ''}`; }).join('; ')));
};
for (const [seed, corp, runner] of deals.filter((d, i) => i % shards === shard && !HELD.test(d[1] + d[2]))) {
  const start = { ...createInitialGameState(deckGameSetup(seed, deck(corp), deck(runner))), stops: { corp: 'ai', runner: 'ai' } } as GameState;
  const C = createAgent('corp', 'normal'), R = createAgent('runner', 'normal');
  const arms = { true: createAgent('runner', 'normal'), fair: createAgent('runner', 'normal') };
  const last: Record<string, number> = {};
  let decisions = 0;
  const cc = C.chooseAction.bind(C), cr = C.chooseRez?.bind(C), rc = R.chooseAction.bind(R);
  C.chooseAction = s => withFair(true, () => cc(s));
  if (cr) C.chooseRez = (s, cards) => withFair(true, () => cr(s, cards));
  R.chooseAction = s => {
    const base = rc(s);
    if (s.activePlayer !== 'runner') return base;
    decisions++;
    for (const [arm, agent] of Object.entries(arms)) {
      const pick = asRunner(s, arm, b => agent.chooseAction(b));
      if (JSON.stringify(pick) === JSON.stringify(base) || last[arm] === s.turnNumber) continue;
      last[arm] = s.turnNumber;
      const sv = Object.entries(s.corp.servers).map(([id, v]) => `${id}[${v.ice.map(c => title(c) + (c.isRezzed ? '*' : hiddenFromRunner(c) ? '?' : '')).join('/')}]{${v.root.map(c => title(c) + (c.isRezzed ? '*' : '') + '+' + c.advancementCounters).join(',')}}`).join(' ');
      appendFileSync(out, JSON.stringify({ arm, seed, t: s.turnNumber, corp, runner, clicks: s.runner.clicks, midRun: !!s.activeRun, score: `C${s.corp.score}-R${s.runner.score}`, cr: `C${s.corp.credits} R${s.runner.credits}`, sv, grip: s.runner.grip.map(title).join(', '), rig: [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources].map(title).join(', '), base: say(s, base), pick: say(s, pick), ...(s.activeRun ? { run: s.activeRun.server } : { was: worths(s, 'base'), now: worths(s, arm) }) }) + '\n');
    }
    return base;
  };
  const game = new GameRunner(start, { corp: C, runner: R });
  const digest = createHash('sha1');
  let steps = 0;
  while (!game.state.winner && steps++ < 20000 && game.step()) digest.update(JSON.stringify(game.last));
  appendFileSync(out, JSON.stringify({ game: seed, moves: digest.digest('hex').slice(0, 12), decisions }) + '\n');
}
