/**
 * The Runner's breaker odds (src/ai/effectValues.ts breakerOdds; RULE-HIDDEN-INFO: the Corp may know the deck list, never the grip),
 * read by the Corp's steal odds (tests/answerComing.test.ts) and kept for the level-up search.
 * Rules (Comprehensive Rules v26.03): 5.2.7c (draw), 5.2.7d (install from the grip), 5.2.7f (run), 8.5 (install cost),
 * 10.2.2a (the grip and the stack's order are hidden), 10.2.2b (a card seen in a
 * hidden zone is known while surely there).
 * Loss-review boards (netrunner-ai/fixes/pre-round2-corp/f227-boards/): the Runner's turn start before a steal from a
 * server the rig-only read called held; the Runner then installed an icebreaker the rig lacked and got in.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameState, getCardDefinition } from '../src/core';
import '../src/ai';
import { isIcebreaker } from '../src/core/engine/ice';
import { revealInHand, turnKey } from '../src/core/engine/helpers';
import { breakerOdds } from '../src/ai/effectValues';
import { serverHold } from '../src/ai/corp/hold';
import { inDecision } from '../src/ai/handValues';
import { installIceForTest, installProgramForTest, newGame } from './helpers';

const CLEAVER = '30006'; // fracter (barrier), install 3
const PALISADE = '30072'; // barrier, rez 3
const LOBISOMEM = '34090'; // decoder (code gate) by its script, barriers with a hosted power counter

const board = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/f227/board-${name}.json`, import.meta.url), 'utf8')) as GameState;
const odds = (s: GameState, server = 'remote-1') => inDecision(s, 'corp', () => breakerOdds(s, s.corp.servers[server].ice));

/** A starter game, Palisade rezzed on remote-1, the Runner's grip empty and its stack 9 cards that are no icebreaker and Cleaver last. */
function oneCleaver(credits = 5): GameState {
  const s = structuredClone(newGame(1));
  installIceForTest(s, PALISADE, 'remote-1', true);
  const fill = [...s.runner.grip, ...s.runner.stack].filter(c => !isIcebreaker(c)).slice(0, 9);
  const cleaver = [...s.runner.grip, ...s.runner.stack].find(c => c.cardCode === CLEAVER)!;
  s.runner.grip = [];
  s.runner.stack = [...fill, cleaver];
  s.runner.credits = credits;
  return s;
}

describe('breakerOdds: the chance the Runner has breakers for an ice line next turn', () => {
  it('an installed breaker that breaks the line gives 1, from the rig', () => {
    const s = oneCleaver();
    installProgramForTest(s, CLEAVER);
    expect(odds(s)).toEqual({ chance: 1, rig: true });
  });

  it('one Cleaver in 10 unseen cards, no grip, 4 clicks (2 draws): 1 - 9/10 x 8/9 = 0.2', () => {
    expect(odds(oneCleaver()).chance).toBeCloseTo(0.2, 10);
  });

  it('a breaker the Runner cannot pay to install covers nothing: 0', () => {
    expect(odds(oneCleaver(0))).toEqual({ chance: 0, rig: false });
  });

  // A breaker's second subtype (evaluate.ts breakerTypesNow): Lobisomem (Decoder - Fracter) breaks code gates by its
  // script and barriers with a hosted power counter ("X credits, hosted power counter: Break X barrier subroutines")
  it('an installed Lobisomem with a power counter covers the barrier line: 1, from the rig', () => {
    const s = oneCleaver();
    const id = installProgramForTest(s, LOBISOMEM);
    const lob = s.runner.rig.programs.find(c => c.instanceId === id)!;
    lob.installedTurn = turnKey(s);
    lob.tokens = { ...lob.tokens, power: 1 };
    expect(odds(s)).toEqual({ chance: 1, rig: true });
  });

  it('an installed Lobisomem with no power counter left does not cover the barrier: the list is asked', () => {
    const s = oneCleaver();
    const id = installProgramForTest(s, LOBISOMEM);
    s.runner.rig.programs.find(c => c.instanceId === id)!.installedTurn = turnKey(s);
    expect(odds(s).rig).toBe(false);
  });

  it('a seen grip card is found: 1', () => {
    const s = oneCleaver();
    const cleaver = s.runner.stack.pop()!;
    s.runner.grip.push(cleaver);
    revealInHand(s, 'runner', [cleaver]);
    expect(odds(s).chance).toBe(1);
  });
});

describe('the loss-review boards: the hold stays the rig walk, the odds name the list', () => {
  for (const [name, more] of [['1190-T3', true], ['3084-T1', true], ['2339-T1', false]] as const)
    it(`${name}: the rig walk holds; the list's breakers are found ${more ? 'more' : 'less'} likely than not`, { timeout: 60_000 }, () => {
      const s = board(name);
      expect(inDecision(s, 'corp', () => serverHold(s, 'remote-1', { when: 'runnerTurn' })).holds).toBe(true);
      const o = odds(s);
      expect(o.rig).toBe(false);
      expect(o.chance > 0.5).toBe(more);
    });

  it('2339 T1 with Curupira in the grip the Corp has seen: 1', () => {
    const s = structuredClone(board('2339-T1'));
    const card = s.runner.grip.find(c => getCardDefinition(c.cardCode)?.title === 'Curupira')!;
    revealInHand(s, 'runner', [card]);
    expect(odds(s).chance).toBe(1);
  });
});
