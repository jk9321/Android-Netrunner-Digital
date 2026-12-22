/**
 * Judge check, part 1 (measurement only): plays normal games and records Corp look-ahead decisions, each with the options
 * compared, the score each got in play, and the score on many more imagined Runner turns (the same judge with its
 * sampling noise mostly gone). One JSON line a decision, one a game.
 *
 * ARGS: base (first seed), rate (share of the decisions taken), clean (samples a line of the clean score)
 */
import { GameAction, GameState, activePrompt, cardDef, createInitialGameState } from '../../src/core';
import { createAgent } from '../../src/ai';
import { SimpleCorpAI } from '../../src/ai/simpleCorp';
import { GameRunner } from '../../src/ai/playout';
import { REPLY } from '../../src/ai/runnerReply';
import { PLANNER } from '../../src/ai/turnPlanner';
import { installDiagnostics } from '../../src/ai/diagnostics';
import { deckGameSetup } from '../../src/data/decks';
import { CORPS, RUNNERS, facts } from './lib';

const arg = (k: string, d: number) => Number((process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${k}=([\\d.]+)`))?.[1] ?? d);
const BASE = arg('base', 12000000), RATE = arg('rate', 0.1), CLEAN = arg('clean', 32);

const sink = installDiagnostics();
let got: { values: number[]; actions: GameAction[] } | null = null;
sink.onCandidates = (side, values, actions) => {
  if (side === 'corp' && !sink.replying) got = { values: [...values], actions: [...actions] };
};
const key = (a: GameAction) => JSON.stringify(a);
/** A uniform number from the seed and the decision's place in the game: which decisions are taken doesn't depend on what they are. */
const roll = (seed: number, i: number) => {
  let x = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(i + 1, 0xc2b2ae35);
  x ^= x >>> 15; x = Math.imul(x, 0x2c1b3c6d); x ^= x >>> 12; x = Math.imul(x, 0x297a2d39); x ^= x >>> 15;
  return (x >>> 0) / 4294967296;
};
type Hits = { hitLog: unknown };
/** The same decision with `n` samples a line and no work cap. */
function clean(state: GameState, hits: unknown, n: number) {
  const old = [REPLY.top, PLANNER.workCap.corp] as const;
  REPLY.top = { k: 99, extra: n - 1 };
  PLANNER.workCap.corp = 1e9;
  const corp = new SimpleCorpAI();
  (corp as unknown as Hits).hitLog = structuredClone(hits);
  got = null;
  try {
    // another game id deals other hidden cards than the ones play used, so the clean score is a separate look
    corp.chooseAction({ ...structuredClone(state), id: state.id + '#clean' });
  } finally {
    [REPLY.top, PLANNER.workCap.corp] = old;
  }
  return got as { values: number[]; actions: GameAction[] } | null;
}
const card = (s: GameState, id?: string) => (id ? [...s.corp.hq, ...Object.values(s.corp.servers).flatMap(v => [...v.ice, ...v.root])].find(c => c.instanceId === id) : undefined);
const label = (s: GameState, a: GameAction) => {
  const x = a as { cardInstanceId?: string; asNewRemote?: boolean; targetServerId?: string };
  const c = card(s, x.cardInstanceId);
  const at = x.asNewRemote ? 'new' : (x.targetServerId ?? '');
  return { t: a.type, card: c && cardDef(c).title, kind: c && cardDef(c).type_code, at: at && (['hq', 'rd', 'archives', 'new'].includes(at) ? at : 'remote'), ice: at && s.corp.servers[at] ? s.corp.servers[at].ice.length : undefined };
};
/** Plays game `q` and returns its decisions, each with the moves up to it; prints them and the game. */
export function recordGame(q: number) {
  const taken: { at: number; row: Record<string, unknown> }[] = [];
  const seed = BASE + q;
  const c = CORPS[q % CORPS.length], r = RUNNERS[(q * 7 + Math.floor(q / CORPS.length)) % RUNNERS.length];
  const t0 = performance.now();
  const corp = new SimpleCorpAI();
  const g = new GameRunner({ ...createInitialGameState(deckGameSetup(seed, c as never, r as never)), stops: { corp: 'ai', runner: 'ai' } }, { corp, runner: createAgent('runner', 'normal') });
  const moves: GameAction[] = [];
  let asked = 0, plain = 0, tied = 0, extraMs = 0;
  for (let step = 0; step < 20000 && !g.state.winner; step++) {
    const s = g.state;
    got = null;
    if (!g.step()) break;
    const played = g.last as GameAction;
    const seen = got as { values: number[]; actions: GameAction[] } | null;
    if (seen && played.player === 'corp' && !activePrompt(s)) {
      asked++;
      // Options that end on the same board get the same score: nothing to judge between them
      if (new Set(seen.values.map(v => v.toFixed(6))).size < 2) tied++;
      else {
        plain++;
        if (roll(seed, asked) < RATE) {
          const t = performance.now();
          const cl = clean(s, (corp as unknown as Hits).hitLog, CLEAN);
          const at = (a: GameAction) => (cl ? cl.actions.findIndex(b => key(a) === key(b)) : -1);
          taken.push({ at: moves.length, row: { kind: 'decision', id: `${seed}@${moves.length}`, seed, corp: c.name, runner: r.name, at: moves.length, no: asked, played: key(played), hits: structuredClone((corp as unknown as Hits).hitLog), options: seen.actions.map((a, i) => ({ a, v: seen.values[i], clean: at(a) >= 0 ? cl!.values[at(a)] : null, ...label(s, a) })), facts: facts(s), cleanMs: Math.round(performance.now() - t) } });
          extraMs += performance.now() - t;
        }
      }
    }
    moves.push(played);
  }
  console.log(JSON.stringify({ kind: 'game', seed, corp: c.name, runner: r.name, winner: g.state.winner, why: g.state.winReason, turns: g.state.turnNumber, cs: g.state.corp.score, rs: g.state.runner.score, asked, plain, tied, ms: Math.round(performance.now() - t0 - extraMs), moves }));
  for (const t of taken) console.log(JSON.stringify(t.row));
  return taken.map(t => ({ ...t.row, moves: moves.slice(0, t.at) }));
}
