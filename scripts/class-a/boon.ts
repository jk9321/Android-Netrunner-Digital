/**
 * Class A: what is a deck short of? Plays the class-a deals with one gift to the Runner at the start of its turns, and
 * writes who won. The base is the plain recording of the same deals on the same commit. Measurement only.
 *   ARGS="deals=scripts/class-a/deals.json gift=credit" SHARD=0/256 OUT_DIR=out bun scripts/class-a/boon.ts
 * gift: none | credit (+1 credit a turn) | card (+1 card a turn) | breaker (at the start of turns 3 and 5, one breaker of an ice
 * type the rig and the grip don't cover goes from the stack to the grip, and the stack is one card shorter)
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { activePrompt, createInitialGameState, type GameState } from '../../src/core';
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

const rows: string[] = [];
for (const [seed, corp, runner] of deals.filter(d => only.test(d[2])).filter((_, i) => i % shards === shard)) {
  const start = { ...createInitialGameState(deckGameSetup(seed, deck(corp), deck(runner))), stops: { corp: 'ai', runner: 'ai' } } as GameState;
  const game = new GameRunner(start, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  let turn = 0, n = 0, given = 0;
  while (!game.state.winner && n++ < 20000) {
    const s = game.state;
    if (gift !== 'none' && s.activePlayer === 'runner' && s.turnNumber !== turn && s.runner.clicks > 0 && !s.activeRun && !activePrompt(s)) {
      turn = s.turnNumber;
      const g = give(s);
      if (g.given) { game.state = g.state; given++; }
    }
    if (!game.step()) break;
  }
  const s = game.state;
  rows.push(JSON.stringify({ seed, corp, runner, gift, given, winner: s.winner, why: s.winReason, turns: s.turnNumber, corpPts: s.corp.score, runnerPts: s.runner.score }));
  writeFileSync(`${out}/rows-${shard}.jsonl`, rows.join('\n') + '\n');
}
console.log(`${rows.length} games`);
