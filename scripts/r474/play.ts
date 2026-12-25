/** Plays each board of boards.jsonl to the end of the game twice on the same redeals of the hidden cards: `run`, the recorded
 *  run and then today's AI; `bar`, that server barred for the rest of the turn (engine/actions/run.ts BAR: the basic action,
 *  cards that start runs and every board the look-ahead builds).
 *  real=1: the Corp's real cards, only the luck changed (else the hidden cards redealt by the Runner's belief).
 *  ARGS="worlds=16" SHARD=0/256 OUT_DIR=out bun scripts/r474/play.ts ; World 0 is the real board, for the checks only. */
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { activePrompt, cardDef, executeAction, type GameState } from '../../src/core';
import { BAR } from '../../src/core/engine/actions/run';
import { createRng, shuffleInPlace } from '../../src/core/rng';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { withPricing } from '../../src/ai/pricing';
import { guessRunnerView } from '../../src/ai/runnerReply';
import { HIDDEN_DRAW_SAMPLE } from '../../src/ai/turnPlanner';
import { couldKillNextTurn, winFromStartAction } from '../../src/ai/winNow';
import { start } from './scan';
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const ARGS = process.env.ARGS ?? '';
const W = Number(ARGS.match(/worlds=(\d+)/)?.[1] ?? 16), ZERO = /zero=1/.test(ARGS), LIMIT = Number(ARGS.match(/limit=(\d+)/)?.[1] ?? 1e9);
/** The real board with only the luck changed: new dice, and R&D and the stack in a new order where neither player knows a card's place. */
const REAL = /real=1/.test(ARGS);
function shuffled(from: any, seed: number): any {
  const s = structuredClone(from);
  s.rng = createRng(seed);
  if (!s.corp.rdKnownToRunner?.length && !s.corp.rdKnownToCorp?.length) shuffleInPlace(s.rng, s.corp.rd);
  if (!s.runner.stack.some((c: any) => c.runnerKnows || c.faceUp)) shuffleInPlace(s.rng, s.runner.stack);
  return s;
}
const out = process.env.OUT_DIR ?? 'out';
mkdirSync(out, { recursive: true });
const HELD = /^(A Perfect Flag|nobody has to drown|Twink by the Pool|KhusYUM|Up in Arms|goodstuff MuslihaT|BLUE TSUNAMI)/;
const boards = readFileSync('scripts/r474/boards.jsonl', 'utf8').trim().split('\n').map(l => JSON.parse(l));
const games = JSON.parse(readFileSync('scripts/r474/games.json', 'utf8'));
const agents = () => ({ corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
const show = (s: GameState, a: any): string => {
  const id = a.cardInstanceId ?? a.sourceId;
  const card = id ? [...s.runner.grip, ...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources].find(c => c.instanceId === id) : null;
  return [a.type, card ? cardDef(card).title : '', a.targetServerId ?? ''].filter(Boolean).join(' ');
};

function arm(from: GameState, run: any, bar: boolean, moves?: any[]) {
  let s: GameState = structuredClone(from);
  const T = s.turnNumber;
  Object.assign(BAR, bar ? { turn: T, server: run.targetServerId } : { turn: -1, server: '' });
  const acts: string[] = [], inRun: any[] = [];
  let ranThere = 0, ranOther = 0, end: any = null, corp: any = null, afterRun: any = null, done = false;
  if (!bar) s = executeAction(s, run);
  const g = new GameRunner(s, agents());
  try {
    for (let i = 0; i < 20000 && !g.state.winner; i++) {
      const b = g.state;
      const mine = b.turnNumber === T && b.activePlayer === 'runner';
      if (!mine && !end) end = { grip: b.runner.grip.length, tags: b.runner.tags, cr: b.runner.credits, r: b.runner.score, c: b.corp.score };
      if (!mine && !corp && b.activePlayer === 'corp') {
        // The Corp's cards open: the exact search for a win this turn, and whether its damage could reach the grip at all
        const win = withPricing({ side: 'corp', ownHand: true } as never, () => winFromStartAction(structuredClone(b), false, { left: 40000 } as never));
        corp = { turn: b.turnNumber, could: withPricing({ side: 'corp', ownHand: true } as never, () => couldKillNextTurn(b, b.runner.grip.length)), win: !!win };
      }
      const main = mine && !b.activeRun && !activePrompt(b) && !b.priority;
      if (!g.step()) break;
      if (main) acts.push(show(b, g.last));
      else if (moves && !done) inRun.push(g.last);
      if (!b.activeRun && g.state.activeRun && mine) g.state.activeRun.server === run.targetServerId ? ranThere++ : ranOther++;
      if (!bar && !afterRun && !g.state.activeRun) { afterRun = { grip: g.state.runner.grip.length, r: g.state.runner.score }; done = true; }
      if (corp && !('died' in corp) && (g.state.winner || g.state.activePlayer === 'runner')) corp.died = g.state.winner === 'corp' ? g.state.winReason : null;
    }
  } finally { Object.assign(BAR, { turn: -1, server: '' }); }
  const e = g.state;
  // How many of the run's own decisions play as recorded (world 0)
  const same = moves ? inRun.findIndex((m, i) => JSON.stringify(m) !== JSON.stringify(moves[i])) : undefined;
  return { winner: e.winner ?? null, why: e.winReason ?? null, r: e.runner.score, c: e.corp.score, turn: e.turnNumber, end, corp, afterRun, acts, ranThere, ranOther, ...(moves ? { same: same === -1 ? 'all' : `${same} of ${inRun.length}` } : {}) };
}

const tasks = boards.flatMap((b, i) => Array.from({ length: W + (ZERO ? 1 : 0) }, (_, x) => ({ b, i, w: ZERO ? x : x + 1 })));
tasks.filter((_, x) => x % shards === shard).slice(0, LIMIT).forEach(({ b, i, w }) => {
  const g = games[b.seed];
  const held = HELD.test(b.corp) || HELD.test(b.runner);
  let s: any = start(g);
  for (const m of g.moves.slice(0, b.at)) s = executeAction(s, m);
  const run = g.moves[b.at];
  const t0 = performance.now();
  const row: any = { i, w, held };
  if (!held) Object.assign(row, b, { ice: b.ice.map((x: any) => x.ice) });
  else Object.assign(row, { game: i - boards.slice(0, i + 1).filter(x => x.seed === b.seed).length + 1, grip: b.grip, damage: b.damage, prize: b.prize });
  try {
    if (w === 0) row.free = show(s, agents().runner.chooseAction(structuredClone(s))) === show(s, run);
    else if (REAL) s = shuffled(s, 474_000_000 + w * 131 + b.seed);
    else s = { ...structuredClone(withPricing({ decisionSeed: 474_000_000 + w * 131 + b.seed } as never, () => guessRunnerView(s, HIDDEN_DRAW_SAMPLE))), stops: s.stops };
    const [A, B] = [arm(s, run, false, w === 0 ? g.moves.slice(b.at + 1) : undefined), arm(s, run, true)];
    if (held) for (const a of [A, B] as any[]) { delete a.acts; }
    Object.assign(row, { run: A, bar: B });
  } catch (e) { row.err = String(e).slice(0, 200); Object.assign(BAR, { turn: -1, server: '' }); }
  row.ms = Math.round(performance.now() - t0);
  appendFileSync(`${out}/rows-${shard}.jsonl`, JSON.stringify(row) + '\n');
});
console.log(`${tasks.length} tasks in all`);
