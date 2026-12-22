/**
 * Position gate, step 0: does a new sample seed on a cloned board change only the samples?
 * A look = the same board with another `id` (threatModel turnSeed hashes the game id and turn; turnPlanner
 * decisionSeedFor adds the clicks), so the decision's deal (corpDecisionView / runnerDecisionView) and the reply samples
 * (runnerReply.ts, from currentDecisionSeed) change. For each board this prints:
 *  - real board: identical apart from `id` (by construction; checked);
 *  - the deciding side's view, look v look: which fields differ. Allowed: the hidden zones the side can't see (R&D order
 *    outside the Corp's known places, the Runner's grip and stack for the Corp; the Corp's HQ, R&D, facedown cards for
 *    the Runner), the rng and the id. Anything else is a leak or a non-sample change;
 *  - what the side knows stays the same: its own hand, the counts of every hidden zone, the Corp's known R&D places;
 *  - the pick in 3 looks.
 *   npx vite-node scripts/deck-positions/step0.ts -- <report.json> <side> <move index> [...more indexes]
 */
import { readFileSync } from 'node:fs';
import { GameAction, GameState, cardDef, createInitialGameState, executeAction, findCardAnywhere } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent, GameRunner } from '../../src/ai';
import { corpDecisionView, runnerDecisionView } from '../../src/ai/turnPlanner';
import { aiCacheClears } from '../cache-clears';

const [file, side, ...ats] = process.argv.slice(2).filter(a => a !== '--');
const report = JSON.parse(readFileSync(file, 'utf8'));
const boardAt = (at: number): GameState => {
  let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
  if (report.startStops) s = { ...s, stops: report.startStops };
  for (let i = 0; i < at; i++) s = executeAction(s, report.moves[i] as GameAction);
  return s;
};
const look = (s: GameState, k: number): GameState => {
  const c = structuredClone(s);
  if (k > 0) c.id = `${s.id}#look${k}`;
  return c;
};
/** Paths where two JSON values differ (arrays by index), at most `cap`. */
function diff(a: unknown, b: unknown, path = '', out: string[] = [], cap = 400): string[] {
  if (out.length >= cap) return out;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
    if (JSON.stringify(a) !== JSON.stringify(b)) out.push(path || '.');
    return out;
  }
  const keys = new Set([...Object.keys(a as object), ...Object.keys(b as object)]);
  for (const k of keys) diff((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`, out, cap);
  return out;
}
/** A diff path's zone: the part before an array index or a card's own field. */
const zone = (p: string) => (/^\.corp\.servers\./.test(p) ? p.replace(/\.(ice|root)\.\d+\./, '.$1.N.') : p.replace(/\.\d+(\..*)?$/, ''));
const ids = (cs: { instanceId: string }[]) => cs.map(c => c.instanceId);
const codes = (cs: { cardCode: string }[]) => cs.map(c => c.cardCode).sort().join(',');
const allowed = (p: string) =>
  side === 'corp'
    ? /^\.(id|rng|runner\.grip|runner\.stack|corp\.rd)(\.|$)/.test(p)
    : /^\.(id|rng|corp\.hq|corp\.rd|runner\.stack|corp\.servers\.[^.]+\.(ice|root)\.N\.cardCode|corp\.archives\.faceDown)(\.|$)/.test(p);

let bad = 0;
for (const at of ats.map(Number)) {
  const s = boardAt(at);
  if (report.moves[at].player !== side) { console.log(`#${at}: move is ${report.moves[at].player}'s, skipped`); continue; }
  const looks = [0, 1, 2].map(k => look(s, k));
  const real = diff(looks[0], { ...looks[1], id: looks[0].id });
  const view = (b: GameState) => (side === 'corp' ? corpDecisionView(b) : runnerDecisionView(b));
  const views = looks.map(view);
  const zones = new Set<string>();
  for (const v of views.slice(1)) for (const p of diff(views[0], v)) zones.add(zone(p));
  const leaks = [...zones].filter(z => !allowed(z));
  // What the side knows, look v look
  const known = (v: GameState) =>
    side === 'corp'
      ? JSON.stringify([ids(v.corp.hq), codes(v.corp.rd), v.corp.rd.length, v.runner.grip.length, v.runner.stack.length, (v.corp.rdKnownToCorp ?? []).map(e => `${e.id}@${e.at}:${v.corp.rd[e.at]?.instanceId}`)])
      : JSON.stringify([ids(v.runner.grip), v.runner.stack.length, v.corp.hq.length, v.corp.rd.length]);
  const sameKnown = views.every(v => known(v) === known(views[0]));
  // Does the view keep the real hidden cards? (Corp: unknown R&D places; Runner: the Corp's HQ)
  const hiddenReal = (v: GameState) => (side === 'corp' ? ids(v.corp.rd).filter((id, i) => id === s.corp.rd[i]?.instanceId).length + '/' + v.corp.rd.length : v.corp.hq.filter((c, i) => c.cardCode === s.corp.hq[i]?.cardCode).length + '/' + v.corp.hq.length);
  // The pick in each look (fresh agents, caches cleared)
  const picks = looks.map(b => {
    for (const clear of Object.values(aiCacheClears)) clear();
    const g = new GameRunner(b, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
    g.step();
    const a = g.last as GameAction & { cardInstanceId?: string };
    const c = a.cardInstanceId ? findCardAnywhere(b, a.cardInstanceId) : undefined;
    return `${a.type}${c ? ' ' + cardDef(c).title : ''}${'targetServerId' in a ? ' ' + String(a.targetServerId) : ''}${'choice' in a ? ' ' + JSON.stringify(a.choice).slice(0, 60) : ''}`;
  });
  if (real.length || leaks.length || !sameKnown) bad++;
  console.log(`#${at} T${s.turnNumber} ${side}: real board differs at [${real.join(', ')}]; view zones that move: [${[...zones].join(', ')}]; outside the hidden zones: [${leaks.join(', ')}]; known same: ${sameKnown}; real cards in place in the view: ${views.map(hiddenReal).join(' ')}`);
  console.log(`  picks: ${picks.join(' | ')}`);
}
console.log(bad ? `${bad} board(s) with a change outside the samples` : 'only the samples change');
