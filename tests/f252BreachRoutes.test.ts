/**
 * F252, GitHub issue #103 (netrunner-ai/bug-reports/issue-103-triage.md; brief netrunner-ai/fixes/f252-redirect-stake/brief.md).
 * Eru Ayase-Pessoa 34007: "Run Archives. If successful, instead of breaching Archives, breach R&D" (1 more card at threat
 * 3); Beatriz Friere Gonzalez 34028: run HQ, breach R&D instead with 1 more access. Rules 6.7.4b (a successful-run effect
 * replaces the breach), 6.9.2-6.9.4 (the attacked server's ice is the ice passed), 6.9.5b (the breach at Success).
 * Off a run the Corp's stake owner (corp/pools.ts stake) now reads these routes (breachRoutes): a server a route attacks
 * stakes the larger of its own breach and the route's. In Jeff's game the Corp never iced Archives against Eru (8 runs
 * through a bare Archives, T6-T14). Move numbers index report-103's moves (the board before that move).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameAction, GameState, cardDef, createInitialGameState, executeAction, findCardAnywhere } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { createAgent } from '../src/ai';
import { CARDS } from '../src/ai/cards';
import { breachRoutes, stake } from '../src/ai/corp/pools';
import { iceCount } from '../src/ai/corp/placement';
import { builtBoard } from '../src/ai/boards';
import { inDecision } from '../src/ai/handValues';
import { asSide } from '../src/ai/pricing';
import { ALL_DECKS } from '../scripts/nsg-sample-decks';
import { newGame, runnerInstall, startRunnerTurn, withPriority } from './helpers';

const ERU = '34007';
const BEATRIZ = '34028';
const TATU_BOLA = 'inst-40'; // in HQ at move 222
const T = 120_000;

const saved = JSON.parse(readFileSync(new URL('./fixtures/human-games/report-103.json', import.meta.url), 'utf8')) as {
  config: { seed: number; corpDeck: never; runnerDeck: never };
  startStops?: GameState['stops'];
  moves: GameAction[];
};
function replayTo(at: number): GameState {
  let s = createInitialGameState(deckGameSetup(saved.config.seed, saved.config.corpDeck, saved.config.runnerDeck));
  if (saved.startStops) s = { ...s, stops: saved.startStops };
  for (let i = 0; i < at; i++) s = executeAction(s, saved.moves[i]);
  return s;
}
const corp = <R>(s: GameState, f: () => R): R => asSide('corp', () => inDecision(s, 'corp', f));
/** Move 222's board with the Runner's Eru replaced by `code` (or removed). */
function swapEru(code: string | null): GameState {
  const s = structuredClone(replayTo(222));
  const r = s.runner.rig.resources;
  const i = r.findIndex(c => c.cardCode === ERU);
  if (code) r[i] = { ...r[i], cardCode: code };
  else r.splice(i, 1);
  return s;
}

describe('F252: the Corp stakes a server by the breach redirects open to the Runner', () => {
  it('every entry that names the server its run ability attacks matches the engine script (the run starts there, breaches its breachAs)', () => {
    const codes = Object.keys(CARDS).filter(c => CARDS[c].runFacts?.attacks);
    expect(codes.sort()).toEqual([ERU, BEATRIZ]);
    for (const code of codes) {
      let [s, id] = runnerInstall(newGame(3), code);
      startRunnerTurn(s);
      s = withPriority(s, 'runner', { type: 'USE_ABILITY', player: 'runner', cardInstanceId: id, abilityIndex: 0 });
      expect([code, s.activeRun?.server, s.activeRun?.breachInstead]).toEqual([code, CARDS[code].runFacts!.attacks, CARDS[code].run!(s).breachAs]);
    }
  });

  it('move 222 (T13, threat 3): Eru is a route from Archives to R&D with 1 more access; Archives stakes R&D at 2 accesses', () => {
    const s = replayTo(222);
    expect(Math.max(s.corp.score, s.runner.score)).toBeGreaterThanOrEqual(3);
    expect(breachRoutes(s)).toEqual([{ attacks: 'archives', breaches: 'rd', extraAccesses: 1 }]);
    const archives = corp(s, () => stake(s, 'archives'));
    expect(archives).toEqual(corp(s, () => stake(s, 'rd', { accesses: 2 })));
    expect(archives.loss).toBeGreaterThan(corp(s, () => stake(s, 'archives', { accesses: 1 })).loss);
  });

  it('the shipped decks (the default batch pool) hold no card with a route, so their play is unchanged by construction', () => {
    const titles = new Set(Object.keys(CARDS).filter(c => CARDS[c].runFacts?.attacks).map(c => cardDef({ cardCode: c } as never).title));
    expect(ALL_DECKS.flatMap(d => Object.keys(d.cards).filter(t => titles.has(t)))).toEqual([]);
  });

  it('with no redirect card installed every server stakes what it did before (its own breach, one access)', () => {
    const s = swapEru(null);
    expect(breachRoutes(s)).toEqual([]);
    for (const id of Object.keys(s.corp.servers)) expect(corp(s, () => stake(s, id))).toEqual(corp(s, () => stake(s, id, { accesses: 1 })));
  });

  it('Beatriz: HQ stakes the larger of its own access and R&D at 2 accesses; R&D and Archives keep their own', () => {
    const s = swapEru(BEATRIZ);
    expect(breachRoutes(s)).toEqual([{ attacks: 'hq', breaches: 'rd', extraAccesses: 1 }]);
    const own = corp(s, () => stake(s, 'hq', { accesses: 1 }));
    const via = corp(s, () => stake(s, 'rd', { accesses: 2 }));
    expect(via.loss).toBeGreaterThan(own.loss);
    expect(corp(s, () => stake(s, 'hq'))).toEqual(via);
    for (const id of ['rd', 'archives']) expect(corp(s, () => stake(s, id))).toEqual(corp(s, () => stake(s, id, { accesses: 1 })));
  });

  it('during a run the routes are not read (the run under way stakes its own breach server, F169)', () => {
    const s = structuredClone(replayTo(222));
    s.activeRun = { ...({} as NonNullable<GameState['activeRun']>), server: 'hq', extraAccesses: 0 } as NonNullable<GameState['activeRun']>;
    expect(corp(s, () => stake(s, 'archives'))).toEqual(corp(s, () => stake(s, 'archives', { accesses: 1 })));
  });

  it('move 222: Tatu-Bola on Archives changes a count on a staked server (iceCount), and is the first move of the order, line 2', { timeout: T }, () => {
    const s = replayTo(222);
    const tatu = findCardAnywhere(s, TATU_BOLA)!;
    expect(cardDef(tatu).title).toBe('Tatu-Bola');
    const a = { type: 'INSTALL_CARD', player: 'corp', cardInstanceId: TATU_BOLA, targetServerId: 'archives' } as const;
    const count = corp(s, () => iceCount(s, a, tatu, builtBoard(s, a)!));
    expect(count).toMatchObject({ server: 'archives', improves: true, staked: true });
    // Before F252 Archives was never offered (the order: Tatu-Bola HQ, credit, draw). The planner's lines tie Archives ice
    // now and Archives ice after a credit (108.9 each: the same end board), so the order is pinned, not the margin.
    const ranked = corp(s, () => (createAgent('corp', 'normal') as unknown as { rankMainActions(s: GameState): { action: GameAction; line: number }[] }).rankMainActions(s));
    expect(ranked[0]).toMatchObject({ action: { type: 'INSTALL_CARD', cardInstanceId: TATU_BOLA, targetServerId: 'archives' }, line: 2 });
  });
});
