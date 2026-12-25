/**
 * R-363's arms on the kill-risk pair's deals and measures: base, true (the Runner's boards show it every unrezzed ice, which the Corp rezzes where it can pay), fair
 * (the walk's breach worth times the chance to pass ice it can't see). Each run it begins on its turn is a row too.
 * As that pair: whole games on the Standard pool: the same script on beta and on the branch. One JSON line a game:
 * result, how it ended, a digest of its moves (equal in both arms: no pick changed), and at each Runner turn end its cards
 * and credits, whether the Corp has a live damage threat at all, and whether the biggest hit it can't pay off beats its grip;
 * its basic draws, the runs it began on its own turn, points stolen by server, and its thinking time. Measurement only.
 *   SHARD=0/256 ARGS="arm=base|true|fair seeds=18000000 per=10" bun scripts/r363/pair.ts
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { GameState, cardDef, createInitialGameState } from '../../src/core';
import { createAgent } from '../../src/ai';
import { certainHit, coreLosesGame, damageThreat, drawBackClicks, lifeGrip, payOff } from '../../src/ai/damageClock';
import { GameRunner } from '../../src/ai/playout';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { hiddenFromRunner } from '../../src/core/engine/helpers';
import { inDecision } from '../../tests/helpers/pricing';
import { asRunner } from './sees';

const ARGS = process.env.ARGS ?? process.argv.slice(2).join(' ');
const arg = (k: string, d: string) => ARGS.match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const arm = arg('arm', 'base');
const seeds = Number(arg('seeds', '18000000')), per = Number(arg('per', '10')), n = Number(arg('n', '100000'));
const measure = arg('measure', '1') === '1';
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
if (!['base', 'true', 'fair'].includes(arm)) throw new Error(`arm=${arm}`);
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
/** The zone of a Corp card: hq, rd, archives or remote (a root), undefined anywhere else. */
const zoneOf = (s: GameState, id: string): string | undefined => {
  const holds = (cards: readonly { instanceId: string }[]) => cards.some(c => c.instanceId === id);
  if (holds(s.corp.hq)) return 'hq';
  if (holds(s.corp.rd)) return 'rd';
  if (holds([...s.corp.archives.faceUp, ...s.corp.archives.faceDown])) return 'archives';
  const server = Object.values(s.corp.servers).find(v => holds(v.root));
  return server && (server.isRemote ? 'remote' : `${server.id} root`);
};
/** The Runner's end of turn: a damage threat live, and the biggest hit it can't pay off beats its grip (certain hits first). */
const danger = (s: GameState): { threat: boolean; kills: boolean } =>
  inDecision(s, 'runner', () => {
    const grip = lifeGrip(s);
    const certain = certainHit(s, s.runner.credits + drawBackClicks(s));
    const { top } = damageThreat(s, true);
    const sure = certain.hit > 0 && (certain.hit > grip || coreLosesGame(s, certain.core));
    return { threat: certain.hit > 0 || top.length > 0, kills: sure || (top.length > 0 && payOff(top.slice(0, 1), certain.left).hit > grip - certain.hit) };
  });
for (const [seed, corp, runner] of deals.slice(0, n).filter((_, i) => i % shards === shard)) {
  const start = { ...createInitialGameState(deckGameSetup(seed, deck(corp), deck(runner))), stops: { corp: 'ai', runner: 'ai' } as const };
  const ai = createAgent('runner', 'normal');
  if (ai.chooseOffTurn) {
    const off = ai.chooseOffTurn.bind(ai);
    ai.chooseOffTurn = (s: GameState) => asRunner(s, arm, off);
  }
  let ms = 0;
  const choose = ai.chooseAction.bind(ai);
  ai.chooseAction = (s: GameState) => {
    const t = performance.now();
    const a = asRunner(s, arm, choose);
    ms += performance.now() - t;
    return a;
  };
  const game = new GameRunner(start as GameState, { corp: createAgent('corp', 'normal'), runner: ai });
  const digest = createHash('sha1');
  /** Points stolen by the zone the agenda was in. */
  const stolen: Record<string, number> = {};
  /** Runs: server, unseen ice at its start, Corp credits then, got in, points stolen on it. */
  const log: [string, number, number, number, number][] = [];
  const ends = { n: 0, cards: 0, credits: 0, threat: 0, kills: 0 };
  const turnsOf = { corp: 0, runner: 0 };
  turnsOf[game.state.activePlayer]++;
  let draws = 0, runs = 0, steps = 0;
  while (!game.state.winner && steps++ < 20000) {
    const before = game.state;
    if (!game.step()) break;
    const did = game.last;
    digest.update(JSON.stringify(did));
    const now = game.state;
    if (now.activePlayer !== before.activePlayer) turnsOf[now.activePlayer]++;
    if (!before.activeRun && now.activeRun && now.activePlayer === 'runner') {
      runs++;
      const id = now.activeRun.server;
      log.push([id.startsWith('remote') ? 'remote' : id, (before.corp.servers[id]?.ice ?? []).filter(hiddenFromRunner).length, before.corp.credits, 0, 0]);
    }
    if (log.length && (before.activeRun || now.activeRun) && now.runsThisTurn.at(-1)?.successful) log.at(-1)![3] = 1;
    if (did?.player === 'runner') {
      if (did.type === 'DRAW_CARD') draws++;
      if (did.type === 'END_TURN') {
        ends.n++;
        ends.cards += before.runner.grip.length;
        ends.credits += before.runner.credits;
        if (measure) {
          const d = danger(before);
          if (d.threat) ends.threat++;
          if (d.kills) ends.kills++;
        }
      }
    }
    for (const c of now.runner.scoreArea) {
      if (before.runner.scoreArea.some(x => x.instanceId === c.instanceId)) continue;
      const zone = zoneOf(before, c.instanceId);
      if (zone) stolen[zone] = (stolen[zone] ?? 0) + (cardDef(c).agenda_points ?? 0);
      if (log.length && before.activeRun) log.at(-1)![4] += cardDef(c).agenda_points ?? 0;
    }
  }
  const s = game.state;
  console.log(JSON.stringify({ seed, corp, runner, arm, winner: s.winner ?? null, why: s.winReason ?? null, corpPts: s.corp.score, runnerPts: s.runner.score, turns: s.turnNumber, steps, moves: digest.digest('hex').slice(0, 12), ends, draws, runs, log, stolen, turnsOf, runnerMs: Math.round(ms) }));
}
