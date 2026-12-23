/**
 * Class A: how much would one better habit win? Ceilings, with the Corp's real cards known to the script.
 *   gift: hq (turns 4 to 12, HQ open for nothing: the first click runs HQ) | steal (at a turn's start, an agenda in a remote
 *   that a run with today's play steals: that run is made) | reach (the same, with programs installed during the run)
 *   plan (steal, and up to two set-up plays and credit clicks before the run: the shortest line that steals is played)
 *   | fair (plan without peeking: lines are found and judged on boards the Runner could be in, and one is played when it steals
 *   at least 1 point on average over five of them and dies on none)
 *   | peek (fair's search and bar on the real board: fair less peek is what not knowing the facedown cards costs)
 *   | econ (no hidden cards: a click for 1 credit or 1 card becomes one of the deck's own money or draw cards, if one is playable)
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
import { decisionSeedFor, HIDDEN_DRAW_SAMPLE } from '../../src/ai/turnPlanner';
import { guessRunnerView } from '../../src/ai/runnerReply';
import { withPricing } from '../../src/ai/pricing';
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

const mayRun = (s: GameState, server: string): boolean => getLegalActions(s, 'runner').some(a => a.type === 'INITIATE_RUN' && a.targetServerId === server);
/** The run made from here with both computer players' own play; `use`: at ice the rig can't break, a program installed during the run may open it. */
function forced(s0: GameState, server: string, use: boolean): GameState {
  if (!mayRun(s0, server)) return s0;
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

const MONEY = ['Sure Gamble', 'Environmental Testing', 'Coalescence', 'Daily Casts', 'Creative Commission', 'Fermenter', 'Dr. Nuka Vrolyck', 'Urban Art Vernissage', 'LilyPAD', 'Ritual', 'VRcation', 'Blueberry!™ Diesel', 'Steelskin Scarring', 'Carpe Diem', 'DreamNet', 'Info Bounty', 'The Class Act'];
const ONE = ['Dr. Nuka Vrolyck', 'LilyPAD', 'Environmental Testing', 'Urban Art Vernissage'];
/** The money or draw card in the grip the Runner can play now for no extra trash, in the list's order. */
function money(s: GameState): GameAction | undefined {
  const legal = getLegalActions(s, 'runner').filter(a => a.type === 'INSTALL_CARD' || a.type === 'PLAY_OPERATION_OR_EVENT');
  for (const title of MONEY) {
    const c = s.runner.grip.find(x => cardDef(x).title === title);
    if (!c || (ONE.includes(title) && [...s.runner.rig.resources, ...s.runner.rig.hardware].some(x => cardDef(x).title === title))) continue;
    if ((title === 'Ritual' && s.runner.clicks < 3) || (['VRcation', 'Steelskin Scarring'].includes(title) && s.runner.grip.length > 3)) continue;
    const a = legal.find(x => 'cardInstanceId' in x && x.cardInstanceId === c.instanceId && !Object.entries(x).some(([k, v]) => /trash/i.test(k) && Array.isArray(v) && v.length));
    if (a) return a;
  }
  return undefined;
}

/** The set-up plays worth trying: every install, money event and paid ability, and a credit; the computer answers their prompts. */
function setups(s: GameState): GameAction[] {
  const seen = new Set<string>();
  return getLegalActions(s, 'runner').filter(a => {
    if (a.type !== 'INSTALL_CARD' && a.type !== 'USE_ABILITY' && a.type !== 'PLAY_OPERATION_OR_EVENT') return false;
    const c = [...s.runner.grip, ...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources].find(x => x.instanceId === a.cardInstanceId);
    if (!c || (a.type === 'PLAY_OPERATION_OR_EVENT' && !/^(gain|draw)/i.test(cardDef(c).stripped_text ?? ''))) return false;
    const key = JSON.stringify({ ...a, cardInstanceId: cardDef(c).title });
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
function play(s0: GameState, a: GameAction): GameState | undefined {
  let s = executeAction(s0, a);
  const agents = { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') };
  for (let q = 0; q < 20 && activePrompt(s); q++) { const g = new GameRunner(s, agents); if (!g.step()) return undefined; s = g.state; }
  return s.winner || s.activeRun || s.activePlayer !== 'runner' || activePrompt(s) ? undefined : s;
}
const credit = (s: GameState): GameState | undefined => (s.runner.clicks > 1 ? play(s, { type: 'GAIN_CREDIT', player: 'runner' }) : undefined);

/** The shortest line this turn that steals from a remote holding an agenda: 0 to 2 set-ups, then credits, then the run. */
function plan(s0: GameState): GameState | undefined {
  const target = Object.values(s0.corp.servers).filter(v => v.isRemote && v.root.some(c => cardDef(c).type_code === 'agenda')).map(v => v.id);
  if (!target.length) return undefined;
  let budget = 220, layer: GameState[] = [s0];
  for (let depth = 0; depth <= 2; depth++) {
    const next: GameState[] = [];
    for (const b of layer) {
      for (let x: GameState | undefined = b, k = 0; x && k < 4 - depth; x = credit(x), k++) for (const id of target) {
        if (budget-- <= 0) return undefined;
        if (!x.corp.servers[id] || x.runner.clicks < 1) continue;
        const end = forced(x, id, false);
        if (end.runner.score > s0.runner.score && end.winner !== 'corp') { kept.push(`T${s0.turnNumber} set-ups ${depth} credits ${k} points ${end.runner.score - s0.runner.score}`); return end; }
      }
      if (depth < 2 && b.runner.clicks > 1) for (const a of setups(b)) { const y = play(b, a); if (y) next.push(y); }
    }
    layer = next;
  }
  return undefined;
}

type Line = { acts: GameAction[]; target: string };
/** The shortest line on this board that steals from a remote (as `plan`), as the plays to make. */
function lineOf(s0: GameState, budget: number): Line | undefined {
  const target = Object.values(s0.corp.servers).filter(v => v.isRemote && v.root.some(c => cardDef(c).type_code === 'agenda')).map(v => v.id);
  if (!target.length) return undefined;
  let layer: { s: GameState; acts: GameAction[] }[] = [{ s: s0, acts: [] }];
  for (let depth = 0; depth <= 2; depth++) {
    const next: typeof layer = [];
    for (const b of layer) {
      let x: GameState | undefined = b.s;
      const acts = [...b.acts];
      for (let k = 0; x && k < 4 - depth; k++) {
        for (const id of target) {
          if (budget-- <= 0) return undefined;
          if (!x.corp.servers[id] || x.runner.clicks < 1) continue;
          const end = forced(x, id, false);
          if (end.runner.score > s0.runner.score && end.winner !== 'corp') return { acts: [...acts], target: id };
        }
        x = credit(x);
        acts.push({ type: 'GAIN_CREDIT', player: 'runner' });
      }
      if (depth < 2 && b.s.runner.clicks > 1) for (const a of setups(b.s)) { const y = play(b.s, a); if (y) next.push({ s: y, acts: [...b.acts, a] }); }
    }
    layer = next;
  }
  return undefined;
}
/** The line played on `s0`: the plays in order, then the run; undefined where one of them can't be made. */
function playLine(s0: GameState, line: Line): GameState | undefined {
  let s: GameState | undefined = s0;
  for (const a of line.acts) { try { s = play(s, a); } catch { return undefined; } if (!s) return undefined; }
  return mayRun(s, line.target) ? forced(s, line.target, false) : undefined;
}
const mix = (seed: number, j: number) => (Math.imul(seed ^ (j * 0x9e3779b9), 0x85ebca6b) ^ (j * 0xc2b2ae35)) >>> 0;
function fair(s0: GameState): GameState | undefined {
  if (!Object.values(s0.corp.servers).some(v => v.isRemote && v.root.length)) return undefined;
  const seed = decisionSeedFor(s0, 'runner');
  const worlds = gift === 'peek' ? [s0] : [0, 1, 2, 3, 4].map(w => {
    const g = structuredClone(withPricing({ decisionSeed: mix(seed, 100 + w) }, () => guessRunnerView(s0, HIDDEN_DRAW_SAMPLE)));
    g.rng = { ...g.rng, seed: mix(seed, w), state: mix(seed, w) };
    return g;
  });
  let best: { line: Line; pts: number } | undefined;
  let searched = 0;
  for (const w of worlds) {
    if (searched >= 2 || !Object.values(w.corp.servers).some(v => v.isRemote && v.root.some(c => cardDef(c).type_code === 'agenda'))) continue;
    searched++;
    const line = lineOf(w, 60);
    if (!line) continue;
    const ends = worlds.map(x => playLine(x, line));
    if (ends.some(e => e?.winner === 'corp')) continue;
    const pts = ends.reduce((n, e) => n + (e ? e.runner.score - s0.runner.score : 0), 0) / worlds.length;
    if (pts >= 1 && (!best || pts > best.pts)) best = { line, pts };
  }
  if (!best) return undefined;
  const end = playLine(s0, best.line);
  if (end) kept.push(`T${s0.turnNumber} set-ups ${best.line.acts.filter(a => a.type !== 'GAIN_CREDIT').length} credits ${best.line.acts.filter(a => a.type === 'GAIN_CREDIT').length} points ${end.runner.score - s0.runner.score} expected ${best.pts.toFixed(1)}`);
  return end;
}

function act(s: GameState): { state: GameState; given: boolean } {
  if (gift === 'hq') {
    const free = mayRun(s, 'hq') && s.turnNumber >= 4 && s.turnNumber <= 12 && s.corp.servers.hq.ice.every(c => {
      const up = { ...c, isRezzed: true };
      return (!c.isRezzed && (cardDef(c).cost ?? 0) > s.corp.credits) || !/end the run/i.test(cardDef(c).stripped_text ?? '') || bestBreakPlan(s, up, iceSubroutines(s, up).length)?.credits === 0;
    });
    return free ? { state: executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'hq' } as GameAction), given: true } : { state: s, given: false };
  }
  if (gift === 'fair' || gift === 'peek') { const end = fair(s); return { state: end ?? s, given: !!end }; }
  if (gift === 'plan') { const end = plan(s); return { state: end ?? s, given: !!end }; }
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
    if (gift === 'econ') {
      if (!game.step()) break;
      if (s.activePlayer === 'runner' && !s.activeRun && !activePrompt(s) && (game.last?.type === 'GAIN_CREDIT' || game.last?.type === 'DRAW_CARD') && game.last.player === 'runner') {
        const a = money(s);
        if (a) { game.state = executeAction(s, a); given++; }
      }
      continue;
    }
    if (gift !== 'none' && s.activePlayer === 'runner' && s.turnNumber !== turn && s.runner.clicks > 0 && !s.activeRun && !activePrompt(s)) {
      turn = s.turnNumber;
      const g = ['hq', 'steal', 'reach', 'plan', 'fair', 'peek'].includes(gift) ? act(s) : give(s);
      if (g.given) { game.state = g.state; given++; }
    }
    if (!game.step()) break;
  }
  const s = game.state;
  rows.push(JSON.stringify({ seed, corp, runner, gift, given, winner: s.winner, why: s.winReason, turns: s.turnNumber, corpPts: s.corp.score, runnerPts: s.runner.score, reached: kept }));
  writeFileSync(`${out}/rows-${shard}.jsonl`, rows.join('\n') + '\n');
}
console.log(`${rows.length} games`);
