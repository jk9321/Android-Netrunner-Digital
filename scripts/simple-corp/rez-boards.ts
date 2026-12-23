/**
 * Rez or pass, played to the end (F373 part 1; netrunner-ai/short-list/f373-bypass/plan.md). Plays each deal up to the
 * first rez window of its set that today's Corp passes, deals the hidden cards again K times and plays the board out with
 * the normal AIs, the approached ice rezzed and passed on the same deals. One JSON line a board. Measurement only.
 *   set=1  a run on R&D that can win the Runner the game, at ice that taxes or hurts but can't stop it
 *   set=2  a run on Archives that takes from HQ or R&D, at ice on Archives (SIMPLE.archivesIce on, so that there is some)
 *
 *   ARGS='set=1 k=24 deals=scripts/simple-corp/rez-boards-rd-deals.json' SHARD=0/256 bun scripts/simple-corp/rez-boards.ts
 */
import { readFileSync } from 'node:fs';
import { CardInstance, GameState, cardDef, createInitialGameState, isLegalAction } from '../../src/core';
import { rezCost } from '../../src/core/engine/cardEffects';
import { createAgent } from '../../src/ai';
import { serverHold } from '../../src/ai/corp/hold';
import { reachablePoints, stakeServer } from '../../src/ai/corp/pools';
import { bypassesAhead } from '../../src/ai/iceCosts';
import { GameRunner } from '../../src/ai/playout';
import { guessHidden } from '../../src/ai/runnerReply';
import { SIMPLE, SimpleCorpAI } from '../../src/ai/simpleCorp';
import { asRezzed, plannedSubroutines } from '../../src/ai/subroutineCosts';
import { stealWins } from '../../src/ai/valueModel';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { aiCacheClears } from '../cache-clears';

const ARGS = process.env.ARGS ?? '';
const arg = (k: string) => ARGS.match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1];
const SET = Number(arg('set') ?? 1);
const K = Number(arg('k') ?? 24);
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const deals = JSON.parse(readFileSync(arg('deals')!, 'utf8')) as [number, string, string][];
const DECKS = [...STANDARD_POOL_DECKS, JSON.parse(readFileSync('tests/fixtures/human-games/report-123.json', 'utf8')).config.runnerDeck as (typeof STANDARD_POOL_DECKS)[number]];
const deck = (name: string) => {
  const d = DECKS.find(x => x.name === name);
  if (!d) throw new Error('no deck ' + name);
  return d;
};
if (SET === 2) SIMPLE.archivesIce = true;

/** The approached ice, while it is unrezzed and its rez is legal and paid for. */
function approached(s: GameState): CardInstance | null {
  const run = s.activeRun;
  const ice = run && run.icePosition !== null ? s.corp.servers[run.server]?.ice[run.icePosition] : null;
  if (!ice || ice.isRezzed || rezCost(s, ice) > s.corp.credits) return null;
  return isLegalAction(s, { type: 'REZ_CARD', player: 'corp', cardInstanceId: ice.instanceId }) ? ice : null;
}

function fits(s: GameState, ice: CardInstance): boolean {
  const run = s.activeRun!;
  const to = stakeServer(run);
  if (SET === 2) return run.server === 'archives' && (to === 'hq' || to === 'rd');
  if (run.server !== 'rd' || to !== 'rd') return false;
  const points = reachablePoints(s);
  if (!points || !stealWins(s, points)) return false;
  const up = asRezzed(s, ice);
  if (!plannedSubroutines(s, up).length) return false;
  const server = s.corp.servers.rd;
  const ices = server.ice.map(c => (c.instanceId === ice.instanceId ? up : c));
  const view: GameState = { ...s, corp: { ...s.corp, servers: { ...s.corp.servers, rd: { ...server, ice: ices } } } };
  if (bypassesAhead(view, ices.slice(0, run.icePosition! + 1), true).has(ice.instanceId)) return false;
  const holds = (mustRez: string[]) => serverHold(s, 'rd', { when: 'thisRun', mustRez, further: true, rootDefences: true }).holds;
  return !holds([]) && !holds([ice.instanceId]);
}

const points = (s: GameState) => s.corp.score - s.runner.score;

/** The board to its end, the ice at this window rezzed or passed, everything after it today's AIs. */
function playOut(start: GameState, ice: CardInstance, rez: boolean) {
  for (const clear of Object.values(aiCacheClears)) clear();
  const corp = new SimpleCorpAI();
  const own = corp.chooseRez.bind(corp);
  let forced = false;
  corp.chooseRez = (s, cards) => {
    if (forced) return own(s, cards);
    forced = true;
    return rez ? { type: 'REZ_CARD', player: 'corp', cardInstanceId: ice.instanceId } : null;
  };
  const g = new GameRunner(start, { corp, runner: createAgent('runner', 'normal') });
  let onRun = true;
  let lostOnRun = 0;
  for (let i = 0; i < 6000 && !g.state.winner && g.step(); i++) {
    if (onRun && g.state.winner === 'runner') lostOnRun = 1;
    if (!g.state.activeRun) onRun = false;
  }
  if (!forced) throw new Error('the window did not come back');
  return { win: g.state.winner === 'corp' ? 1 : 0, points: points(g.state), lostOnRun, turns: g.state.turnNumber };
}

for (const [seed, corpName, runnerName] of deals.filter((_, i) => i % shards === shard)) {
  const t0 = Date.now();
  const corp = new SimpleCorpAI();
  const own = corp.chooseRez.bind(corp);
  let found: { state: GameState; ice: CardInstance } | null = null;
  corp.chooseRez = (s, cards) => {
    const a = own(s, cards);
    const ice = found ? null : approached(s);
    if (ice && a?.type !== 'REZ_CARD' && fits(s, ice)) found = { state: s, ice };
    return a;
  };
  const s0 = createInitialGameState(deckGameSetup(seed, deck(corpName) as never, deck(runnerName) as never));
  const g = new GameRunner({ ...s0, stops: { corp: 'ai', runner: 'ai' } }, { corp, runner: createAgent('runner', 'normal') });
  for (let i = 0; i < 6000 && !found && !g.state.winner && g.step(); i++);
  const hit = found as { state: GameState; ice: CardInstance } | null;
  if (!hit) {
    console.log(JSON.stringify({ seed, corp: corpName, runner: runnerName, board: false, secs: (Date.now() - t0) / 1000 }));
    continue;
  }
  const { state: s, ice } = hit;
  const rez: ReturnType<typeof playOut>[] = [];
  const pass: ReturnType<typeof playOut>[] = [];
  for (let k = 0; k < K; k++) {
    const start = guessHidden(s, k);
    rez.push(playOut(start, ice, true));
    pass.push(playOut(start, ice, false));
  }
  const cols = (r: typeof rez) => ({ win: r.map(x => x.win), points: r.map(x => x.points), lostOnRun: r.map(x => x.lostOnRun), turns: r.map(x => x.turns) });
  console.log(
    JSON.stringify({
      seed, corp: corpName, runner: runnerName, board: true, set: SET, turn: s.turnNumber, to: stakeServer(s.activeRun!),
      ice: cardDef(ice).title, price: rezCost(s, ice), corpCredits: s.corp.credits, runnerCredits: s.runner.credits,
      score: [s.corp.score, s.runner.score], reach: reachablePoints(s), matchPoint: stealWins(s, reachablePoints(s)),
      rez: cols(rez), pass: cols(pass), secs: (Date.now() - t0) / 1000,
    })
  );
}
