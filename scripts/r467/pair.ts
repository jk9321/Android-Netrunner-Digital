/**
 * R-467's pair, whole games on the Standard pool: the same script on beta and on the branch (runnerAI.ts moneyInstead). One
 * JSON line a game: result, how it ended, the swap's fires by card, the Runner's hand-limit discards (last = no other copy
 * in hand or installed), what it played, and its thinking time. Measurement only.
 *   SHARD=0/256 ARGS="arm=base|swap seeds=14000000 per=10" bun scripts/r467/pair.ts
 */
import { readFileSync } from 'node:fs';
import { CardInstance, GameAction, GameState, activePrompt, cardDef, createInitialGameState, findCardAnywhere } from '../../src/core';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

const ARGS = process.env.ARGS ?? process.argv.slice(2).join(' ');
const arg = (k: string, d: string) => ARGS.match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const arm = arg('arm', 'base');
const seeds = Number(arg('seeds', '14000000')), per = Number(arg('per', '10')), n = Number(arg('n', '100000'));
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
/** The first `per` deals of every pairing of the Standard deal list, on new seeds. */
const seen = new Map<string, number>();
const deals = (JSON.parse(readFileSync('scripts/simple-corp/std-deals.json', 'utf8')) as [number, string, string][])
  .filter(([, corp, runner]) => {
    const k = corp + '|' + runner;
    seen.set(k, (seen.get(k) ?? 0) + 1);
    return seen.get(k)! <= per;
  })
  .map(([, corp, runner], i) => [seeds + i, corp, runner] as const);
const deck = (name: string) => {
  const d = STANDARD_POOL_DECKS.find(x => x.name === name);
  if (!d) throw new Error('no deck ' + name);
  return d as never;
};
const KINDS: Record<string, string> = { PLAY_OPERATION_OR_EVENT: 'play', INSTALL_CARD: 'install', USE_ABILITY: 'use', GAIN_CREDIT: 'credit', DRAW_CARD: 'draw', INITIATE_RUN: 'run' };
const installed = (s: GameState): CardInstance[] => [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources];
const title = (s: GameState, a: GameAction) => {
  const c = 'cardInstanceId' in a && a.cardInstanceId ? findCardAnywhere(s, a.cardInstanceId) : undefined;
  return c ? cardDef(c).title : '';
};
for (const [seed, corp, runner] of deals.slice(0, n).filter((_, i) => i % shards === shard)) {
  const start = { ...createInitialGameState(deckGameSetup(seed, deck(corp), deck(runner))), stops: { corp: 'ai', runner: 'ai' } as const };
  const ai = createAgent('runner', 'normal') as ReturnType<typeof createAgent> & { moneyInstead?: (s: GameState, legal: GameAction[]) => GameAction | undefined };
  const fires: Record<string, number> = {};
  if (!!ai.moneyInstead !== (arm === 'swap')) throw new Error(`arm=${arm} on the wrong commit`);
  if (ai.moneyInstead) {
    const own = ai.moneyInstead.bind(ai);
    ai.moneyInstead = (s, legal) => {
      const a = own(s, legal);
      if (a) fires[title(s, a)] = (fires[title(s, a)] ?? 0) + 1;
      return a;
    };
  }
  let ms = 0;
  const choose = ai.chooseAction.bind(ai);
  ai.chooseAction = (s: GameState) => {
    const t = performance.now();
    const a = choose(s);
    ms += performance.now() - t;
    return a;
  };
  const game = new GameRunner(start as GameState, { corp: createAgent('corp', 'normal'), runner: ai });
  const used: Record<string, number> = {};
  const disc = { all: 0, last: 0 };
  let steps = 0;
  while (!game.state.winner && steps++ < 20000) {
    const before = game.state;
    const prompt = activePrompt(before);
    if (!game.step()) break;
    const did = game.last;
    if (did?.player === 'runner' && KINDS[did.type]) {
      const k = `${KINDS[did.type]}:${title(before, did)}`;
      used[k] = (used[k] ?? 0) + 1;
    }
    if (prompt?.kind !== 'discard' || prompt.side !== 'runner') continue;
    const kept = game.state.runner.grip.map(c => c.instanceId);
    const have = new Set([...game.state.runner.grip, ...installed(before)].map(c => cardDef(c).title));
    const gone = before.runner.grip.filter(c => !kept.includes(c.instanceId)).map(c => cardDef(c).title);
    disc.all += gone.length;
    disc.last += new Set(gone.filter(t => !have.has(t))).size;
  }
  const s = game.state;
  console.log(JSON.stringify({ seed, corp, runner, arm, winner: s.winner ?? null, why: s.winReason ?? null, corpPts: s.corp.score, runnerPts: s.runner.score, turns: s.turnNumber, steps, disc, used, fires, runnerMs: Math.round(ms) }));
}
