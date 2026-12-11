/* eslint-disable @typescript-eslint/no-explicit-any */
/** Local measurement (needs the temporary __replyHook line in runnerReply.ts): how often a reply call's end board repeats. */
import { createAgent } from '../../../src/ai';
import { GameRunner } from '../../../src/ai/playout';
import { GameState, createInitialGameState } from '../../../src/core';
import { deckGameSetup } from '../../../src/data/decks';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { STANDARD_POOL_DECKS } from '../../../src/data/testDecks/standardPool';
import { pricing } from '../../../src/ai/pricing';

const ids = (l: any[]) => l.map(c => c.instanceId + ':' + (c.cardCode ?? '')).sort().join(',');
const exactKey = (s: GameState) => JSON.stringify({ ...s, log: undefined, signals: undefined });
const canonKey = (s: GameState) => JSON.stringify({ ...s, log: undefined, signals: undefined, rng: undefined, id: undefined,
  corp: { ...s.corp, rd: ids(s.corp.rd), hq: ids(s.corp.hq), rdKnownToRunner: undefined, rdKnownToCorp: undefined },
  runner: { ...s.runner, grip: undefined, stack: ids([...s.runner.grip, ...s.runner.stack]), gripN: s.runner.grip.length } });
const st = { calls: 0, sameDecisionExact: 0, sameDecisionCanon: 0, sameTurnCanon: 0, decisions: 0 };
let seedNow: number | null = null; let turnNow = -1;
let dExact = new Set<string>(), dCanon = new Set<string>(), tCanon = new Set<string>();
(globalThis as any).__replyHook = (end: GameState, call: any) => {
  if (call.range && call.range.from > 0) return; // later rounds of the same line
  st.calls++;
  const seed = pricing().decisionSeed;
  if (seed !== seedNow) { seedNow = seed; st.decisions++; dExact = new Set(); dCanon = new Set(); }
  if (end.turnNumber !== turnNow) { turnNow = end.turnNumber; tCanon = new Set(); }
  const e = exactKey(end) + JSON.stringify([...(call.redeal ?? [])]), c = canonKey(end);
  if (dExact.has(e)) st.sameDecisionExact++; dExact.add(e);
  if (dCanon.has(c)) st.sameDecisionCanon++; else if (tCanon.has(c)) st.sameTurnCanon++;
  dCanon.add(c); tCanon.add(c);
};
const seed = Number(process.env.SEED ?? 1501);
const pool = process.env.POOL === 'std' ? STANDARD_POOL_DECKS : ALL_DECKS;
const corps = pool.filter(x => x.side === 'corp'), runners = pool.filter(x => x.side === 'runner');
const p = Math.floor((seed - 1001) / 10);
const c = corps[Math.floor(p / runners.length)], r = runners[p % runners.length];
const g = new GameRunner(createInitialGameState(deckGameSetup(seed, c, r)), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
let n = 0;
while (n < 6000 && g.step()) n++;
console.log(JSON.stringify({ seed, corp: c.id, runner: r.id, T: g.state.turnNumber, ...st }));
