/**
 * Class A: how much would one better habit win? Ceilings, with the Corp's real cards known to the script.
 *   gift: hq (turns 4 to 12, HQ open for nothing: the first click runs HQ) | steal (at a turn's start, an agenda in a remote
 *   that a run with today's play steals: that run is made) | reach (the same, with programs installed during the run)
 * From boon.ts:
 * Class A: what is a deck short of? Plays the class-a deals with one gift to the Runner at the start of its turns, and
 * writes who won. The base is the plain recording of the same deals on the same commit. Measurement only.
 *   ARGS="deals=scripts/class-a/deals.json gift=credit" SHARD=0/256 OUT_DIR=out bun scripts/class-a/boon.ts
 * gift: none | credit (+1 credit a turn) | card (+1 card a turn) | breaker (at the start of turns 3 and 5, one breaker of an ice
 * type the rig and the grip don't cover goes from the stack to the grip, and the stack is one card shorter)
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { activePrompt, cardDef, createInitialGameState, executeAction, getLegalActions, type GameAction, type GameState } from '../../src/core';
import { iceSubroutines } from '../../src/core/engine/ice';
import { bestBreakPlan } from '../../src/ai/breakPlans';
import { aiCacheClears } from '../cache-clears';
import { canBreak, enc, reach } from './lib';
import { createAgent } from '../../src/ai';
import { breakerTypesNow } from '../../src/ai/evaluate';
import { GameRunner } from '../../src/ai/playout';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const ARGS = process.env.ARGS ?? '';
const gift = ARGS.match(/gift=(\w+)/)?.[1] ?? 'none';
const only = new RegExp(ARGS.match(/only=(\S+)/)?.[1] ?? '.');
const deals = JSON.parse(readFileSync(ARGS.match(/deals=(\S+)/)?.[1] ?? 'scripts/class-a/deals.json', 'utf8')) as [number, string, string][];
const out = process.env.OUT_DIR ?? 'out';
mkdirSync(out, { recursive: true });
const deck = (name: string) => STANDARD_POOL_DECKS.find(x => x.name === name)! as never;
const TYPES = ['barrier', 'code gate', 'sentry'];

function give(s0: GameState): { state: GameState; given: boolean } {
  const s = structuredClone(s0);
  if (gift === 'credit') { s.runner.credits++; return { state: s, given: true }; }
  if (gift === 'card') { const c = s.runner.stack.shift(); if (c) s.runner.grip.push(c); return { state: s, given: !!c }; }
  if (gift === 'breaker' && (s.turnNumber === 3 || s.turnNumber === 5)) {
    const have = new Set<string>();
    for (const c of [...s.runner.rig.programs, ...s.runner.grip]) { const t = breakerTypesNow(s, c); if (t && t !== 'any') t.forEach(x => have.add(x)); }
    const i = s.runner.stack.findIndex(c => { const t = breakerTypesNow(s, c); return !!t && t !== 'any' && t.some(x => TYPES.includes(x) && !have.has(x)); });
    if (i >= 0) { s.runner.grip.push(...s.runner.stack.splice(i, 1)); return { state: s, given: true }; }
  }
  return { state: s0, given: false };
}

/** Reach lines played into runs that were kept, per game (their text in the row). */
let reached: string[] = [];
let kept: string[] = [];

/** The run made from here with both computer players' own play; `use`: at ice the rig can't break, a program installed during the run may open it. */
function forced(s0: GameState, server: string, use: boolean): GameState {
  for (const c of Object.values(aiCacheClears)) (c as () => void)();
  let s = executeAction(s0, { type: 'INITIATE_RUN', player: 'runner', targetServerId: server } as GameAction);
  const agents = { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') };
  let tried = '';
  for (let q = 0; q < 120 && s.activeRun && !s.winner; q++) {
    const e = s.activeRun.encounter, ice = enc(s);
    if (use && ice && e && !activePrompt(s) && s.activeRun.phase === 'encounter_ice' && !e.broken?.some(Boolean) && e.resolvingIndex === null && tried !== ice.instanceId) {
      tried = ice.instanceId;
      const r = canBreak(s, ice) === null ? reach(s, 2)[0] : undefined;
      if (r) {
        // Every step of the line is a legal Runner action on the board it is played on (the Runner could have made it)
        for (const a of r.acts) {
          if (!getLegalActions(s, 'runner').some(x => JSON.stringify(x) === JSON.stringify(a))) throw new Error(`reach: not legal at turn ${s.turnNumber}: ${JSON.stringify(a)}`);
          s = executeAction(s, a);
        }
        reached.push(`T${s.turnNumber} ${r.line.join(' > ')}`);
        continue;
      }
    }
    const g = new GameRunner(s, agents);
    if (!g.step()) break;
    s = g.state;
  }
  return s;
}

function act(s: GameState): { state: GameState; given: boolean } {
  if (gift === 'hq') {
    const free = s.turnNumber >= 4 && s.turnNumber <= 12 && s.corp.servers.hq.ice.every(c => {
      const up = { ...c, isRezzed: true };
      return (!c.isRezzed && (cardDef(c).cost ?? 0) > s.corp.credits) || !/end the run/i.test(cardDef(c).stripped_text ?? '') || bestBreakPlan(s, up, iceSubroutines(s, up).length)?.credits === 0;
    });
    return free ? { state: executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'hq' } as GameAction), given: true } : { state: s, given: false };
  }
  for (const v of Object.values(s.corp.servers)) {
    if (!v.isRemote || !v.root.some(c => cardDef(c).type_code === 'agenda')) continue;
    for (const use of gift === 'reach' ? [false, true] : [false]) {
      const before = reached.length;
      const end = forced(s, v.id, use);
      if (end.runner.score > s.runner.score && end.winner !== 'corp') { kept.push(...reached.slice(before)); return { state: end, given: true }; }
      reached.length = before;
    }
  }
  return { state: s, given: false };
}

const rows: string[] = [];
for (const [seed, corp, runner] of deals.filter(d => only.test(d[2])).filter((_, i) => i % shards === shard)) {
  const start = { ...createInitialGameState(deckGameSetup(seed, deck(corp), deck(runner))), stops: { corp: 'ai', runner: 'ai' } } as GameState;
  const game = new GameRunner(start, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  let turn = 0, n = 0, given = 0;
  reached = [];
  kept = [];
  while (!game.state.winner && n++ < 20000) {
    const s = game.state;
    if (gift !== 'none' && s.activePlayer === 'runner' && s.turnNumber !== turn && s.runner.clicks > 0 && !s.activeRun && !activePrompt(s)) {
      turn = s.turnNumber;
      const g = ['hq', 'steal', 'reach'].includes(gift) ? act(s) : give(s);
      if (g.given) { game.state = g.state; given++; }
    }
    if (!game.step()) break;
  }
  const s = game.state;
  rows.push(JSON.stringify({ seed, corp, runner, gift, given, winner: s.winner, why: s.winReason, turns: s.turnNumber, corpPts: s.corp.score, runnerPts: s.runner.score, reached: kept }));
  writeFileSync(`${out}/rows-${shard}.jsonl`, rows.join('\n') + '\n');
}
console.log(`${rows.length} games`);
