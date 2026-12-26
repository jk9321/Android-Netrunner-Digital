/**
 * Measurement only (plan: netrunner-ai/two-turn-count-1226/plan.md in the project files): plays games with today's AIs,
 * asks at every Corp turn whether a two-turn search finds a score or win beta's own turn does not set up, tests it
 * against Runner turns, and plays the first of each kind forward against beta's turn.
 *   ARGS="per=8 from=52000000" SHARD=0/256 OUT_DIR=out bun scripts/two-turn/run.ts
 */
import { mkdirSync, readFileSync, appendFileSync, writeFileSync } from 'node:fs';
import { GameAction, GameState, activePrompt, cardDef, createInitialGameState, createRng, executeAction, findCardAnywhere, isLegalAction, shuffleInPlace } from '../../src/core';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { guessHidden, replyAgents } from '../../src/ai/runnerReply';
import { winNowAction } from '../../src/ai/winNow';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { aiCacheClears } from '../cache-clears';
import { End, Next, ends, idleTurn, isAgenda, next, toNextTurn } from './lib';

const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const ARGS = process.env.ARGS ?? '';
const arg = (k: string, d: number) => Number(ARGS.match(new RegExp(`\\b${k}=(\\d+)`))?.[1] ?? d);
const PER = arg('per', 8), FROM = arg('from', 52000000), N = arg('n', Infinity), FWD = arg('fwd', 4);
const TRY = 6, SAMPLES = 4;
const out = process.env.OUT_DIR ?? 'out';
mkdirSync(out, { recursive: true });
const file = `${out}/two-turn-${shard}.jsonl`;
writeFileSync(file, '');
const emit = (o: object) => appendFileSync(file, JSON.stringify(o) + '\n');

const HELD = ['A Perfect Flag', 'nobody has to drown', 'Twink by the Pool', 'KhusYUM', 'Up in Arms', 'BLUE TSUNAMI', 'goodstuff MuslihaT'];
const names = JSON.parse(readFileSync('scripts/simple-corp/std-deals.json', 'utf8')) as [number, string, string][];
const open = (i: 1 | 2) => [...new Set(names.map(d => d[i]))].filter(n => !HELD.some(h => n.startsWith(h))).sort();
const deals = Array.from({ length: PER }, (_, g) => open(1).flatMap(c => open(2).map(r => [c, r, g] as const))).flat().map(([c, r], i) => ({ seed: FROM + i, corp: c, runner: r }));
const deck = (name: string) => STANDARD_POOL_DECKS.find(x => x.name === name) as never;
const clear = () => { for (const f of Object.values(aiCacheClears)) f(); };

const value = (points: number, n: Next) => (n.win ? 100 : 0) + points + n.points;
/** The points a board is up by when the next turn has scored: a won or lost game is 7. */
const swing = (from: GameState, start: GameState | null, scoredNow: number, n: Next): number =>
  start?.winner === 'runner' ? -7 : n.win ? 7 : scoredNow + n.points - (start ? start.runner.score - from.runner.score : 0);
/** Real cards, new dice: R&D and the stack in a new order. */
const fresh = (s: GameState, k: number): GameState => {
  const rng = createRng(777000 + k * 7919 + s.turnNumber);
  const rd = shuffleInPlace(rng, [...s.corp.rd]);
  const stack = shuffleInPlace(rng, [...s.runner.stack]);
  return { ...s, rng, corp: { ...s.corp, rd, rdKnownToCorp: undefined, rdKnownToRunner: undefined } as GameState['corp'], runner: { ...s.runner, stack } };
};
const name = (s: GameState, a: GameAction) => {
  const x = a as { cardInstanceId?: string; targetServerId?: string; asNewRemote?: boolean };
  const c = x.cardInstanceId ? findCardAnywhere(s, x.cardInstanceId) : undefined;
  return `${a.type}${c ? `:${cardDef(c).title}` : ''}${x.targetServerId ? `>${x.targetServerId}` : x.asNewRemote ? '>new' : ''}`;
};
const onTable = (s: GameState) => Object.values(s.corp.servers).flatMap(v => v.root).filter(isAgenda);
const mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / (x.length || 1);

/** The turn's line played on the real board, or null where a step is not legal there. */
function onReal(s: GameState, line: GameAction[]): GameState | null {
  for (const a of line) {
    if (!isLegalAction(s, a)) return null;
    s = executeAction(s, a);
    if (s.winner) return s;
  }
  return s;
}

function test(from: GameState, board: GameState, plan: number, agent: 'guess' | 'real') {
  const r = { swing: [] as number[], alive: [] as number[], stolen: [] as number[], win: [] as number[], lost: [] as number[] };
  const points = board.corp.score - from.corp.score;
  for (let k = 0; k < SAMPLES; k++) {
    const start = agent === 'guess' ? guessHidden(board, k) : fresh(board, k);
    if (agent === 'real') clear();
    const at = toNextTurn(start, agent === 'guess' ? replyAgents()!.runner() : createAgent('runner', 'normal'), agent === 'guess' ? replyAgents()!.corp() : restOfTurn());
    const n = next(at, board);
    r.swing.push(swing(from, at, points, n));
    r.alive.push(value(points, n) >= plan ? 1 : 0);
    r.stolen.push(at ? at.runner.score - from.runner.score : 0);
    r.win.push(n.win ? 1 : 0);
    r.lost.push(at?.winner === 'runner' ? 1 : 0);
  }
  return r;
}
const restOfTurn = () => createAgent('corp', 'normal');

interface Turn { at: GameState; end: GameState; drawn: Set<string> }
const mine = deals.slice(0, N === Infinity ? undefined : N).filter((_, i) => i % shards === shard);
for (const d of mine) {
  clear();
  const t0 = Date.now();
  const stops = { corp: 'ai', runner: 'ai' } as const;
  const g = new GameRunner({ ...createInitialGameState(deckGameSetup(d.seed, deck(d.corp), deck(d.runner))), stops }, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  const turns: Turn[] = [];
  let held = new Set<string>();
  let cur: Turn | undefined;
  for (let i = 0; i < 20000 && !g.state.winner; i++) {
    const s = g.state;
    if (s.activePlayer === 'corp' && !s.turnStep && !activePrompt(s) && !s.activeRun) {
      if (s.corp.clicks > 0 && cur?.at.turnNumber !== s.turnNumber) {
        cur = { at: s, end: s, drawn: new Set(s.corp.hq.filter(c => !held.has(c.instanceId)).map(c => c.instanceId)) };
        turns.push(cur);
      }
      if (cur && s.corp.clicks <= 0 && cur.at.turnNumber === s.turnNumber) {
        cur.end = s;
        held = new Set(s.corp.hq.map(c => c.instanceId));
      }
    }
    if (!g.step()) break;
  }
  const played = Date.now() - t0;
  const tally = { turns: 0, capped: 0, promise: 0, found: 0 };
  const picked: Record<string, true> = {};
  for (const [i, t] of turns.entries()) {
    if (t.end === t.at) continue; // the game ended inside the turn
    const s = guessHidden(t.at, 0);
    if (winNowAction(s)) continue;
    tally.turns++;
    const e = ends(s);
    if (e.capped) tally.capped++;
    const base = value(t.end.corp.score - t.at.corp.score, next(idleTurn(guessHidden(t.end, 0)), t.end));
    const promising = e.ends.map(x => ({ x, v: value(x.points, next(idleTurn(x.board), x.board)) })).filter(q => q.v > base);
    if (!promising.length) continue;
    tally.promise++;
    // Up to TRY boards: of those alike in promise and in what stands in the remotes, the richest; most promise first
    const kinds = new Map<string, { x: End; v: number; open: number }>();
    for (const q of promising) {
      const table = Object.values(q.x.board.corp.servers).filter(v => v.isRemote && v.root.length).map(v => `${v.ice.length}:${v.root.map(c => `${c.cardCode}${c.advancementCounters}`).sort()}`).sort().join('/');
      const k = `${q.v}|${table}`;
      const old = kinds.get(k);
      if (!old || q.x.board.corp.credits > old.x.board.corp.credits) kinds.set(k, { ...q, open: onTable(q.x.board).length });
    }
    const list = [...kinds.values()];
    // Half by promise, half by the fewest agendas on the table, so lines from hand are always tried
    const a = [...list].sort((p, q) => q.v - p.v || p.open - q.open || q.x.board.corp.credits - p.x.board.corp.credits);
    const b = [...list].sort((p, q) => p.open - q.open || q.v - p.v || q.x.board.corp.credits - p.x.board.corp.credits);
    const tries = [...new Set([...a.slice(0, TRY / 2), ...b])].slice(0, TRY);
    const own = test(t.at, t.end, base, 'guess');
    const best = tries.map(q => ({ ...q, r: test(t.at, q.x.board, q.v, 'guess') })).sort((p, q) => mean(q.r.swing) - mean(p.r.swing))[0];
    const margin = mean(best.r.swing) - mean(own.swing);
    const row = { kind: 'turn', seed: d.seed, corp: d.corp, runner: d.runner, turn: t.at.turnNumber, score: [t.at.corp.score, t.at.runner.score], base, plan: best.v, margin, guess: { line: best.r, own } };
    if (margin < 1) { emit(row); continue; }
    tally.found++;
    const real = onReal(t.at, best.x.line);
    const before = new Set(onTable(t.at).map(c => c.instanceId));
    const used = new Set(best.x.line.map(a => (a as { cardInstanceId?: string }).cardInstanceId).filter(Boolean));
    const steps: string[] = [];
    let walk: GameState = s;
    for (const a of best.x.line) { steps.push(name(walk, a)); walk = executeAction(walk, a); }
    // The card just drawn is needed when it is used now, or the promise is gone without it next turn
    const without: GameState = { ...best.x.board, corp: { ...best.x.board.corp, hq: best.x.board.corp.hq.filter(c => !t.drawn.has(c.instanceId)) } };
    const needsDraw = [...t.drawn].some(id => used.has(id)) || value(best.x.points, next(idleTurn(without), without)) < best.v;
    const extra = {
      found: true, win: best.v >= 100, needsDraw, broke: !real, steps,
      newOnTable: onTable(best.x.board).filter(c => !before.has(c.instanceId)).length, table: [onTable(best.x.board).length, onTable(t.end).length],
      credits: [best.x.board.corp.credits, t.end.corp.credits],
      // What beta did score, this turn and the next
      later: (turns[i + 1]?.end ?? g.state).corp.score - t.at.corp.score, betaWon: g.state.winner === 'corp',
    };
    if (!real) { emit({ ...row, ...extra }); continue; }
    const lineReal = test(t.at, real, best.v, 'real');
    const ownReal = test(t.at, t.end, base, 'real');
    const cls = `${extra.win ? 'win' : 'score'}${needsDraw ? '-drawn' : ''}`;
    let forward: { line: number[]; own: number[]; lineDiff: number[]; ownDiff: number[] } | undefined;
    if (!picked[cls] && FWD) {
      picked[cls] = true;
      const play = (b: GameState) => {
        const w: number[] = [], diff: number[] = [];
        for (let k = 0; k < FWD; k++) {
          clear();
          const f = new GameRunner(fresh(b, 100 + k), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') }, true);
          for (let j = 0; j < 8000 && !f.state.winner && f.step(); j++);
          w.push(f.state.winner === 'corp' ? 1 : 0);
          diff.push(f.state.corp.score - f.state.runner.score);
        }
        return { w, diff };
      };
      const l = play(real), o = play(t.end);
      forward = { line: l.w, own: o.w, lineDiff: l.diff, ownDiff: o.diff };
    }
    emit({ ...row, ...extra, real: { line: lineReal, own: ownReal }, forward });
  }
  emit({ kind: 'game', ...d, winner: g.state.winner, turns: g.state.turnNumber, ...tally, ms: [played, Date.now() - t0] });
}
console.log(`${mine.length} games`);
