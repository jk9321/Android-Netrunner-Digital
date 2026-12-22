/**
 * R-92 count (count-only, never merges): does the Runner know which breaker it needs, and does it dig for it?
 * Brief netrunner-ai/briefs/r92-runner-dig-1222.md. Plays the Standard pool deal list (std-deals.json = the R-399 2,700
 * deals) with today's Normal agents, or (REPLAY=1) replays Jeff's recorded games (tests/fixtures/human-games).
 * At every Runner main-phase decision (GAIN_CREDIT legal) it writes one `dec` row: the needs (a rezzed ice type no
 * installed breaker breaks, where its answers are; a listed ice type not shown yet; digValue's money need), digValue,
 * the legal ways to dig, and the pick. One `game` row a game: the turn each ice type is first covered, draws at a full
 * grip, breakers discarded while their type was uncovered.
 *   ai-script script=rd-r92/dig split=256 (SHARD k/n, OUT_DIR)      REPLAY=1 npx vite-node scripts/rd-r92/dig.ts
 */
import { appendFileSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { CardInstance, GameAction, GameState, activePrompt, cardDef, createInitialGameState, executeAction, getLegalActions } from '../../src/core';
import { iceSubtypes } from '../../src/core/engine/ice';
import { runnerInstallCost } from '../../src/core/engine/actions/install';
import { deckGameSetup } from '../../src/data/decks';
import { GameRunner } from '../../src/ai/playout';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { createAgent } from '../../src/ai';
import { breakerTypesNow, digValue } from '../../src/ai/evaluate';
import { cardSynergy } from '../../src/ai/synergyTags';
import { sideCards } from '../../src/ai/valueModel';
import { aiCacheClears } from '../cache-clears';

const TYPES = ['barrier', 'code gate', 'sentry'] as const;
type T = (typeof TYPES)[number];
const breaks = (s: GameState, c: CardInstance, t: T) => {
  const b = breakerTypesNow(s, c);
  return b === 'any' || !!b?.includes(t);
};
const isAi = (s: GameState, c: CardInstance) => breakerTypesNow(s, c) === 'any';
const isEcon = (c: CardInstance) => (cardSynergy(cardDef(c)).gives?.econ ?? 0) >= 0.5;
const draws = (c: CardInstance) => (cardSynergy(cardDef(c)).gives?.draw ?? 0) > 0;
const text = (c: CardInstance) => (cardDef(c).text ?? '').toLowerCase();
const tutor = (c: CardInstance) => /search (your|the) stack/.test(text(c)) || /look at the top|reveal the top/.test(text(c));
/** Chance at least one of `a` answers is in the next `k` of `n` cards (random order). */
const odds = (n: number, a: number, k: number) => {
  if (a <= 0 || n <= 0) return 0;
  let p = 1;
  for (let i = 0; i < Math.min(k, n); i++) p *= (n - a - i) / (n - i);
  return 1 - Math.max(0, p);
};
const shownTypes = (s: GameState) => new Set(Object.values(s.corp.servers).flatMap(v => v.ice.filter(i => i.isRezzed).flatMap(i => iceSubtypes(i, s))));
/** Ice types an installed breaker breaks (AI breakers apart). */
function covered(s: GameState) {
  const by = new Set<string>();
  let ai = false;
  for (const p of s.runner.rig.programs) {
    const b = breakerTypesNow(s, p);
    if (b === 'any') ai = true;
    else if (b) for (const t of b) by.add(t);
  }
  return { by, ai };
}
function needs(s: GameState) {
  const shown = shownTypes(s);
  const cov = covered(s);
  const listed = new Set(sideCards(s, 'corp').filter(c => cardDef(c).type_code === 'ice').flatMap(c => iceSubtypes(c)));
  const r = s.runner;
  const breaker = TYPES.filter(t => shown.has(t) && !cov.by.has(t)).map(t => {
    const grip = r.grip.filter(c => breaks(s, c, t));
    const affordable = grip.filter(c => runnerInstallCost(s, c) <= r.credits);
    const stack = r.stack.filter(c => breaks(s, c, t)).length;
    const heap = r.heap.filter(c => breaks(s, c, t)).length;
    const where = affordable.length ? 'grip-affordable' : grip.length ? 'grip-dear' : stack ? 'stack' : heap ? 'heap' : 'none';
    return { t, where, aiOnly: cov.ai, stack, heap, n: r.stack.length, p1: odds(r.stack.length, stack, 1), p2: odds(r.stack.length, stack, 2), p3: odds(r.stack.length, stack, 3) };
  });
  const expected = TYPES.filter(t => listed.has(t) && !shown.has(t) && !cov.by.has(t));
  const money = r.credits < 4 && !r.grip.some(isEcon);
  const moneyStack = r.stack.filter(isEcon).length;
  return { breaker, expected, money, moneyP1: odds(r.stack.length, moneyStack, 1), covered: [...cov.by], aiBreaker: cov.ai };
}
/** The legal ways to dig: the basic draw, draw events, draw abilities, tutors (search or look at the stack). */
function digWays(s: GameState, legal: GameAction[]) {
  const card = (id: string) => [...s.runner.grip, ...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources].find(c => c.instanceId === id);
  const out = { draw: false, events: [] as string[], abilities: [] as string[], tutors: [] as string[] };
  for (const a of legal) {
    if (a.type === 'DRAW_CARD') out.draw = true;
    else if (a.type === 'PLAY_OPERATION_OR_EVENT' || a.type === 'USE_ABILITY') {
      const c = card(a.cardInstanceId);
      if (!c) continue;
      const list = tutor(c) ? out.tutors : draws(c) ? (a.type === 'USE_ABILITY' ? out.abilities : out.events) : null;
      if (list && !list.includes(c.cardCode)) list.push(c.cardCode);
    }
  }
  return out;
}
const isMain = (s: GameState, legal: GameAction[]) => s.activePlayer === 'runner' && !activePrompt(s) && !s.activeRun && legal.some(a => a.type === 'GAIN_CREDIT');
function pickOf(s: GameState, a: GameAction) {
  const id = (a as { cardInstanceId?: string }).cardInstanceId;
  const all = [...s.runner.grip, ...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources];
  const c = id ? all.find(x => x.instanceId === id) : undefined;
  const target = (a as { targetServerId?: string; server?: string }).targetServerId ?? (a as { server?: string }).server;
  return { type: a.type, code: c?.cardCode, title: c ? cardDef(c).title : undefined, breaker: c ? !!breakerTypesNow(s, c) : false, target, ability: (a as { abilityIndex?: number }).abilityIndex };
}

/** Records one game, driven by `next` (the action to apply at `s`, null at the end). */
function record(meta: Record<string, unknown>, s0: GameState, next: (s: GameState) => GameAction | null, out: string) {
  let s = s0;
  let turnSeen = -1;
  const firstCovered: Record<string, number> = {};
  let fullGripDraws = 0;
  const discards: { T: number; code: string; uncovered: boolean }[] = [];
  for (let n = 0; n < 20000 && !s.winner; n++) {
    const legal = s.activePlayer === 'runner' ? getLegalActions(s, 'runner') : [];
    const main = isMain(s, legal);
    const a = next(s);
    if (!a) break;
    if (main) {
      const start = s.turnNumber !== turnSeen;
      turnSeen = s.turnNumber;
      const nd = needs(s);
      const row = {
        kind: 'dec', ...meta, T: s.turnNumber, start, clicks: s.runner.clicks, credits: s.runner.credits, grip: s.runner.grip.length,
        handSize: s.runner.handSizeLimit, stack: s.runner.stack.length, corpScore: s.corp.score, runnerScore: s.runner.score,
        ...nd, dig: digValue(s, 'runner'), ways: digWays(s, legal), pick: pickOf(s, a),
      };
      if (start || nd.breaker.length || nd.money) appendFileSync(out, JSON.stringify(row) + '\n');
      if (a.type === 'DRAW_CARD' && s.runner.grip.length >= s.runner.handSizeLimit) fullGripDraws++;
    }
    const before = s;
    s = executeAction(s, a);
    // Breakers that left the grip for the heap (a discard) while a shown type they break was uncovered
    if (s.runner.heap.length > before.runner.heap.length) {
      const was = new Set(before.runner.grip.map(c => c.instanceId));
      const shown = shownTypes(before), cov = covered(before).by;
      for (const c of s.runner.heap.slice(0, s.runner.heap.length)) {
        if (!was.has(c.instanceId) || s.runner.grip.some(g => g.instanceId === c.instanceId) || !breakerTypesNow(before, c)) continue;
        if (before.runner.heap.some(h => h.instanceId === c.instanceId)) continue;
        discards.push({ T: before.turnNumber, code: c.cardCode, uncovered: TYPES.some(t => shown.has(t) && !cov.has(t) && breaks(before, c, t)) });
      }
    }
    for (const t of covered(s).by) if (firstCovered[t] === undefined) firstCovered[t] = s.turnNumber;
  }
  appendFileSync(out, JSON.stringify({ kind: 'game', ...meta, winner: s.winner ?? null, cs: s.corp.score, rs: s.runner.score, turns: s.turnNumber, firstCovered, fullGripDraws, discards }) + '\n');
}

const outFile = join(process.env.OUT_DIR ?? '.', 'rows.jsonl');
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
if (process.env.REPLAY) {
  const dir = new URL('../../tests/fixtures/human-games/', import.meta.url);
  const files = readdirSync(dir).filter(f => /^report-\d+\.json$/.test(f)).sort();
  files.forEach((f, j) => {
    if (j % shards !== shard) return;
    const r = JSON.parse(readFileSync(new URL(f, dir), 'utf8'));
    if (!r.config?.corpDeck || !r.moves) return;
    for (const clear of Object.values(aiCacheClears)) clear();
    let s0: GameState = createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
    if (r.startStops) s0 = { ...s0, stops: r.startStops };
    let i = 0;
    try {
      record({ src: 'jeff-games', file: f, runnerIs: r.config.ai === 'runner' ? 'ai' : 'jeff', corp: r.config.corpDeck.name, runner: r.config.runnerDeck.name }, s0, () => (i < r.moves.length ? r.moves[i++] : null), outFile);
    } catch (e) {
      appendFileSync(outFile, JSON.stringify({ kind: 'error', file: f, at: i, error: String(e).slice(0, 200) }) + '\n');
    }
  });
} else {
  const deals = JSON.parse(readFileSync(new URL('./std-deals.json', import.meta.url), 'utf8')) as [number, string, string][];
  const deck = (name: string) => STANDARD_POOL_DECKS.find(d => d.name === name) as never;
  const from = Number(process.env.FROM ?? 0), n = Number(process.env.N ?? deals.length);
  deals.slice(from, from + n).forEach(([seed, corp, runner], j) => {
    if (j % shards !== shard) return;
    for (const clear of Object.values(aiCacheClears)) clear();
    const s0 = createInitialGameState(deckGameSetup(seed, deck(corp), deck(runner)));
    const gr = new GameRunner({ ...s0, stops: { corp: 'ai', runner: 'ai' } }, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
    const t0 = Date.now();
    // The game is played by GameRunner; record() replays its own steps from the same start
    const moves: GameAction[] = [];
    while (moves.length < 20000 && !gr.state.winner && Date.now() - t0 < 40 * 60 * 1000) {
      if (!gr.step()) break;
      moves.push(gr.last!);
    }
    let i = 0;
    record({ src: 'std', seed, corp, runner }, { ...s0, stops: { corp: 'ai', runner: 'ai' } }, () => (i < moves.length ? moves[i++] : null), outFile);
  });
}
