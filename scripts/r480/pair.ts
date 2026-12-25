/**
 * R-480 (r-d/r480/brief.md): one Corp (arg corp=<regex>, default High Speed Rail) v every Standard Runner, `per` new deals
 * a pairing, old read (beta 4d88d201) v new (b883935b). Built on the R-476 final pair's script; its header follows.
 * R-476 final pair (r-d/r476/brief.md, R-D 12-25 04:31Z): whole games on the Standard pool, the same deals in three arms:
 * base = beta (today's read), plain = ai-rd-r476 (the pool's odds for both sides), mixed = ai-rd-r476 + a scratch commit
 * that puts today's read back in the Corp's model of the Runner (rootSide 'corp') only. One JSON line a game: result, how it ended, a digest
 * of its moves, the Runner's runs by server (made, successful), agendas and points stolen by the zone they were in,
 * damage the Runner took in its own runs and outside them, each side's turns, the Runner's thinking time. Measurement only.
 *   SHARD=0/256 ARGS="arm=old|new seeds=20000000 per=40 corp=High.Speed.Rail" bun scripts/r480/pair.ts
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { GameState, cardDef, createInitialGameState } from '../../src/core';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

const ARGS = process.env.ARGS ?? process.argv.slice(2).join(' ');
const arg = (k: string, d: string) => ARGS.match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const arm = arg('arm', 'old');
const has = (file: string, text: string) => readFileSync(file, 'utf8').includes(text);
const built = has('src/ai/hiddenPool.ts', 'drawnAgendas') ? 'old' : 'new';
if (built !== arm) throw new Error(`arm=${arm} on the wrong commit (${built})`);
const seeds = Number(arg('seeds', '20000000')), per = Number(arg('per', '40')), n = Number(arg('n', '100000'));
const corpPick = new RegExp(arg('corp', 'High Speed Rail'));
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
/** Every pairing of the Standard deal list with the picked Corp, `per` new deals each (seeds + i). */
const pairs = [...new Map((JSON.parse(readFileSync('scripts/simple-corp/std-deals.json', 'utf8')) as [number, string, string][])
  .filter(([, corp]) => corpPick.test(corp)).map(([, corp, runner]) => [corp + '|' + runner, [corp, runner] as const])).values()];
const deals = Array.from({ length: per }, (_, k) => pairs.map(p => p)).flat().map(([corp, runner], i) => [seeds + i, corp, runner] as const);
console.error('deals', deals.length, 'pairings', pairs.length);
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
const where = (server: string) => (server === 'hq' || server === 'rd' || server === 'archives' ? server : 'remote');
type Signal = { seq: number; type: string; amount?: number };
const signals = (s: GameState) => ((s as unknown as { signals?: Signal[] }).signals ?? []);
for (const [seed, corp, runner] of deals.slice(0, n).filter((_, i) => i % shards === shard)) {
  const start = { ...createInitialGameState(deckGameSetup(seed, deck(corp), deck(runner))), stops: { corp: 'ai', runner: 'ai' } as const };
  const ai = createAgent('runner', 'normal');
  let ms = 0;
  const choose = ai.chooseAction.bind(ai);
  ai.chooseAction = (s: GameState) => {
    const t = performance.now();
    const a = choose(s);
    ms += performance.now() - t;
    return a;
  };
  const game = new GameRunner(start as GameState, { corp: createAgent('corp', 'normal'), runner: ai });
  const digest = createHash('sha1');
  /** Runs by server: [made, successful]. */
  const runs: Record<string, [number, number]> = {};
  /** Points and agendas stolen by the zone the agenda was in. */
  const stolen: Record<string, number> = {}, stolenAgendas: Record<string, number> = {};
  const damage = { inRun: 0, outRun: 0 };
  const turnsOf = { corp: 0, runner: 0 };
  turnsOf[game.state.activePlayer]++;
  let seq = Math.max(0, ...signals(game.state).map(x => x.seq));
  let steps = 0;
  let run: { server: string; success: boolean } | null = null;
  while (!game.state.winner && steps++ < 20000) {
    const before = game.state;
    if (!game.step()) break;
    digest.update(JSON.stringify(game.last));
    const now = game.state;
    if (now.activePlayer !== before.activePlayer) turnsOf[now.activePlayer]++;
    if (now.activeRun && !before.activeRun) {
      run = { server: where(now.activeRun.server), success: false };
      (runs[run.server] ??= [0, 0])[0]++;
    }
    if (run && now.activeRun && !run.success && now.activeRun.phase === 'access') {
      run.success = true;
      runs[run.server][1]++;
    }
    for (const x of signals(now).filter(x => x.seq > seq)) {
      seq = x.seq;
      if (x.type === 'damage') damage[before.activeRun || now.activeRun ? 'inRun' : 'outRun'] += x.amount ?? 0;
    }
    if (!now.activeRun) run = null;
    for (const c of now.runner.scoreArea) {
      if (before.runner.scoreArea.some(x => x.instanceId === c.instanceId)) continue;
      const zone = zoneOf(before, c.instanceId) ?? 'other';
      stolen[zone] = (stolen[zone] ?? 0) + (cardDef(c).agenda_points ?? 0);
      stolenAgendas[zone] = (stolenAgendas[zone] ?? 0) + 1;
    }
  }
  const s = game.state;
  console.log(JSON.stringify({ seed, corp, runner, arm, winner: s.winner ?? null, why: s.winReason ?? null, corpPts: s.corp.score, runnerPts: s.runner.score, turns: s.turnNumber, steps, moves: digest.digest('hex').slice(0, 12), runs, stolen, stolenAgendas, damage, coreDamage: s.runner.coreDamage, turnsOf, runnerMs: Math.round(ms) }));
}
