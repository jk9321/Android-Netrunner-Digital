/**
 * Jeff's game #51 (2026-11-13, report-51.json): "Corp let me pass installed ICE it could afford to steal the game
 * winning agendas from R&D." T12, the Runner on 5 points with 6 credits runs R&D past Paywall and two unrezzed N-Pots;
 * the Corp has 4 credits, N-Pot rezzes for 4 and its three ETR subroutines need 9 credits of the Runner's breakers.
 *   1.7.2a: "A player with a score of 7 or more wins the game."
 *   6.9.2b-c: the Corp can rez the approached ice; if it is not rezzed the run proceeds past it.
 * countedRez had no opinion (R4 is off with an agenda in HQ) and modelRez priced the steal at 5.70 against 22.8 for
 * 4 credits. rezModel matchPoint (spec-match-point-rez.md E1): a rez that stops a run which can win the game is made.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { GameAction, GameState, createInitialGameState, executeAction } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { matchPoint } from '../src/ai/rezTiming';
import { agendasUnseen, rdAgendaOdds } from '../src/ai/corp/pools';
import { asSide } from '../src/ai/pricing';
import { inDecision } from '../src/ai/handValues';

/** Jeff's game #51 replayed to before move `n` (#222: approaching the outer N-Pot, #219: Paywall). */
function at(n: number): GameState {
  const report = JSON.parse(readFileSync(new URL('./fixtures/human-games/report-51.json', import.meta.url), 'utf8'));
  let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
  if (report.startStops) s = { ...s, stops: report.startStops };
  for (const m of (report.moves as GameAction[]).slice(0, n)) s = executeAction(s, m);
  return s;
}

const approached = (s: GameState) => s.corp.servers[s.activeRun!.server].ice[s.activeRun!.icePosition!];

describe('rez at match point (game #51)', () => {

  it('no opinion off match point, or when the Runner can pay through', () => {
    const s = at(222);
    const ice = approached(s);
    expect(matchPoint({ ...s, runner: { ...s.runner, score: 2 } }, ice)).toBe(false);
    expect(matchPoint({ ...s, runner: { ...s.runner, credits: 30 } }, ice)).toBe(false);
  });

  it("E2: R&D's odds by the Corp's own list are 5 agendas in 22 cards at #222, whatever R&D's order", () => {
    const s = at(222);
    expect(s.corp.rd.length).toBe(22);
    expect(agendasUnseen(s)).toBe(5);
    expect(rdAgendaOdds(s).odds).toBeCloseTo(5 / 22, 6);
    const flipped = structuredClone(s);
    flipped.corp.rd.reverse();
    expect(rdAgendaOdds(flipped)).toEqual(rdAgendaOdds(s));
  });
});

/**
 * #48 #118's board (holes-48-118.json, turn 9): the Runner on 5 points runs R&D, unrezzed Sleipnir (rez 4, strength 4)
 * inside, the outer ice unrezzed, Corp 4 credits. reachablePoints is 3, so every window is at match point.
 */
const inCorp = <T>(s: GameState, f: () => T): T => asSide('corp', () => inDecision(s, 'corp', () => f()));
function rdBoard(): GameState {
  const s: GameState = JSON.parse(readFileSync(new URL('./fixtures/holes-48-118.json', import.meta.url), 'utf8'));
  // A plain run (not the recorded S-Dobrado one), so the bypass in each case is the one the test sets up
  s.activeRun = { ...s.activeRun!, eventCode: null };
  return s;
}

describe('match point: the stop count (review R1, R2)', () => {

  // R2: Sleipnir outermost (rez 4), Palisade inside (rez 3): Palisade alone stops for less, so the outer window gives
  // no opinion and the 4 credits are kept for Palisade's own window
  it('no match-point opinion outside when a cheaper inner rez stops the run alone', () => {
    const s = rdBoard();
    const [sleipnir, doomscroll] = s.corp.servers.rd.ice;
    s.corp.servers.rd.ice = [{ ...doomscroll, cardCode: '30072' }, sleipnir];
    const outer = s.corp.servers.rd.ice[1];
    expect(inCorp(s, () => matchPoint(s, outer))).toBe(false);
    const inner = structuredClone(s);
    inner.activeRun!.icePosition = 0;
    expect(inCorp(inner, () => matchPoint(inner, inner.corp.servers.rd.ice[0]))).toBe(true);
  });
});
