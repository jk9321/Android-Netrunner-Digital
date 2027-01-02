import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAgent, GameRunner } from '../src/ai';
import { type GuessMemory, guessedIceBoard, guessIce, iceGuessCounts } from '../src/ai/iceGuess';
import { iceMayFlatline } from '../src/ai/iceCosts';
import { inDecision } from '../src/ai/handValues';
import { agentDecision } from '../src/ai/pricing';
import { runWorth } from '../src/ai/runner/read';
import { HeuristicRunnerAI } from '../src/ai/runnerAI';
import { CardInstance, createCardInstance, GameAction, GameState } from '../src/core';
import { updateKnowledge } from '../src/core/engine/rdKnowledge';
import { revealInHand } from '../src/core/engine/helpers';
import { codesOf, permuteUnseen } from './helpers/runnerHidden';
import { giveCard, installIceForTest, installProgramForTest, newGame, startRunnerTurn } from './helpers';

// R-550: the Runner's guess at facedown ice from the cards it surely saw in HQ (rules 10.2.2a, 10.2.2b, 1.12.3).
const WHITESPACE = '30074'; // code gate, strength 0, rez 2: loses 3 credits, ends the run at 6 or less
const KARUNA = '30047'; // sentry, rez 4: 2 net damage, twice
const PALISADE = '30072'; // barrier, rez 3: ends the run
const ANEMONE = '33043'; // sentry, rez 3: its rez may do 2 net damage
const CARMEN = '30015'; // killer
const TITHE = '30073';
const STAVKA = '33062';
const ANSEL = '30038';
const SERAPH = '34118';
const JOY_RIDE = '34021';
const CLEAVER = '30006'; // fracter
const REVOLVER = '33018'; // killer: a power counter a subroutine
const AUDREY = '34004'; // a virus counter breaks 2, a discard is +3 strength
const UNITY = '30026'; // decoder
const AGENDA = '30070';
const FILLER = '30075'; // an operation

/** A Runner turn with one facedown ice on HQ and one on R&D (`real`), the Runner with a grip of `grip` and 12 credits. */
function board(real: string[], record: Partial<Record<number, { unknown: number; sure: [string, number][] }>>, grip = 5): { s: GameState; ids: string[] } {
  const s = newGame();
  startRunnerTurn(s);
  s.corp.credits = 12;
  s.runner.credits = 12;
  s.corp.hq = [];
  s.corp.rd = [WHITESPACE, KARUNA, ANEMONE, AGENDA, AGENDA, ...Array<string>(12).fill(FILLER)].map(c => createCardInstance(s, c));
  for (let i = 0; i < 5; i++) giveCard(s, 'corp', FILLER);
  s.runner.grip = Array.from({ length: grip }, () => createCardInstance(s, UNITY)); // no run event among them
  const ids = real.map((c, i) => installIceForTest(s, c, i === 0 ? 'hq' : 'rd', false));
  s.corp.iceFromHq = Object.fromEntries(Object.entries(record).map(([i, e]) => [ids[Number(i)], e!]));
  return { s, ids };
}
const asRunner = <T>(s: GameState, fn: () => T): T => agentDecision('runner', () => inDecision(s, 'runner', fn));
const guessed = (s: GameState, memory: GuessMemory = new Map()) => asRunner(s, () => guessedIceBoard(s, {}, memory));
const iceOn = (s: GameState, server: string) => s.corp.servers[server].ice[0];

describe('R-550: the guess', () => {
  it('the surely seen ice, where it is likelier than all the others together', () => {
    const { s, ids } = board([KARUNA], { 0: { unknown: 1, sure: [[WHITESPACE, 1]] } });
    expect([...guessIce(s)]).toEqual([[ids[0], WHITESPACE]]);
    // Two kinds seen once each, and a third it could be: none is likelier than the rest
    const two = board([ANEMONE], { 0: { unknown: 3, sure: [[WHITESPACE, 1], [KARUNA, 1]] } });
    expect(guessIce(two.s).size).toBe(0);
    // At exactly half each the pool's order would pick, and it is hidden: no guess (10.2.2a)
    const tie = board([PALISADE], { 0: { unknown: 0, sure: [[WHITESPACE, 1], [KARUNA, 1]] } });
    expect(guessIce(tie.s).size).toBe(0);
  });

  it('never more copies than are unseen: two ice, one copy left (one known elsewhere)', () => {
    const { s } = board([KARUNA, ANEMONE], { 0: { unknown: 0, sure: [[WHITESPACE, 1]] }, 1: { unknown: 0, sure: [[WHITESPACE, 1]] } });
    expect([...guessIce(s).values()]).toEqual([WHITESPACE]);
  });

  it('the surest first: one copy left goes to the ice that is surer of it', () => {
    const one = [[WHITESPACE, 1]] as [string, number][];
    const { s, ids } = board([KARUNA, ANEMONE], { 0: { unknown: 4, sure: one }, 1: { unknown: 0, sure: one } });
    expect([...guessIce(s)]).toEqual([[ids[1], WHITESPACE]]);
  });

  it('no guess at the ice being approached', () => {
    const { s, ids } = board([WHITESPACE], { 0: { unknown: 0, sure: [[WHITESPACE, 1]] } });
    expect(guessIce(s).has(ids[0])).toBe(true);
    const at = structuredClone(s);
    at.activeRun = { server: 'hq', icePosition: 0, phase: 'approach_ice', isSuccessful: false } as GameState['activeRun'];
    expect(guessIce(at).size).toBe(0);
  });
});

describe('R-550: the guessed board', () => {
  it('counts only where the run is worth more with it, and the same cards stay in the game', () => {
    const { s } = board([KARUNA], { 0: { unknown: 0, sure: [[WHITESPACE, 1]] } }, 5);
    installProgramForTest(s, UNITY);
    const t = guessed(s);
    expect(t).not.toBe(s);
    expect(iceOn(t, 'hq')).toMatchObject({ cardCode: WHITESPACE, isRezzed: true });
    expect(asRunner(t, () => runWorth(t, 'hq'))).toBeGreaterThan(asRunner(s, () => runWorth(s, 'hq')));
    const all = (x: GameState) => codesOf([...x.corp.hq, ...x.corp.rd, ...x.corp.archives.faceDown, ...Object.values(x.corp.servers).flatMap(v => [...v.ice, ...v.root])]);
    expect(all(t)).toEqual(all(s));
    expect(iceOn(s, 'hq')).toMatchObject({ cardCode: KARUNA, isRezzed: false });
  });

  it('bad news changes nothing: the seen ice costs more than an unknown one', () => {
    const { s } = board([WHITESPACE], { 0: { unknown: 0, sure: [[PALISADE, 1]] } }, 5);
    s.corp.rd.push(createCardInstance(s, PALISADE));
    s.corp.hq = s.corp.hq.map(c => ({ ...c, cardCode: AGENDA }));
    revealInHand(s, 'corp', s.corp.hq);
    s.corp.credits = 3; // it can pay for the Palisade
    expect(asRunner(s, () => runWorth(s, 'hq'))).toBeGreaterThan(0);
    expect(guessIce(s).size).toBe(1);
    expect(guessed(s)).toBe(s);
  });

  it('no guess where the ice ahead could flatline the Runner at its worst (10.4.4)', () => {
    const { s } = board([WHITESPACE], { 0: { unknown: 0, sure: [[WHITESPACE, 1]] } }, 3);
    installProgramForTest(s, UNITY);
    expect(asRunner(s, () => iceMayFlatline(s, 'hq'))).toBe(true); // an unseen Karunā: 4 net damage
    expect(guessed(s)).toBe(s);
    const poor = structuredClone(s);
    poor.corp.credits = 3; // can't pay its 4
    expect(asRunner(poor, () => iceMayFlatline(poor, 'hq'))).toBe(false);
  });

  it('the ice ahead is summed, as far as the Corp can pay for all of it', () => {
    const { s } = board([WHITESPACE], {}, 5);
    installIceForTest(s, WHITESPACE, 'hq', false);
    expect(asRunner(s, () => iceMayFlatline(s, 'hq'))).toBe(true); // Karunā 4 and Anemone 3, for 7
    const poor = structuredClone(s);
    poor.corp.credits = 6;
    expect(asRunner(poor, () => iceMayFlatline(poor, 'hq'))).toBe(false);
  });

  it('before a run, a run event that could begin it is out of the grip and paid for (8.6.5, 8.6.7a)', () => {
    const { s } = board([ANEMONE], { 0: { unknown: 0, sure: [[WHITESPACE, 1]] } }, 3);
    s.corp.credits = 3; // Anemone: 2 as it is rezzed, 1 from its subroutine
    const may = (x: GameState) => asRunner(x, () => iceMayFlatline(x, 'hq'));
    expect(may(structuredClone(s))).toBe(false);
    const held = structuredClone(s);
    held.runner.grip[0].cardCode = JOY_RIDE;
    expect(may(held)).toBe(true);
    // Not one it can't play now
    const late = structuredClone(held);
    late.runner.clicks = 0;
    expect(may(late)).toBe(false);
  });

  it('an ice outside takes the credits: one broken for no damage, one that can take the breaker, one broken in part, one that bites as it is met (6.9.3a)', () => {
    for (const [outer, credits, grip] of [[STAVKA, 2, 2], [STAVKA, 12, 2], [ANSEL, 4, 2], [SERAPH, 5, 3]] as const) {
      const { s } = board([TITHE], {}, grip);
      s.corp.credits = 3;
      s.corp.rd = s.corp.rd.filter(c => c.cardCode !== KARUNA);
      s.corp.hq = [];
      s.runner.credits = credits;
      installProgramForTest(s, CARMEN);
      const may = (x: GameState) => asRunner(x, () => iceMayFlatline(x, 'hq'));
      const alone = structuredClone(s);
      giveCard(alone, 'corp', FILLER);
      const behind = structuredClone(alone);
      installIceForTest(behind, outer, 'hq', true);
      expect(may(behind), outer).toBe(true);
    }
    // Broken in full with enough left for the rest
    const { s } = board([TITHE], {}, 2);
    s.corp.credits = 3;
    s.runner.credits = 20;
    for (const p of [UNITY, CARMEN]) installProgramForTest(s, p);
    installIceForTest(s, WHITESPACE, 'hq', true);
    const short = structuredClone(s);
    short.runner.credits = 2; // the Whitespace takes them all
    expect(asRunner(s, () => iceMayFlatline(s, 'hq'))).toBe(false);
    expect(asRunner(short, () => iceMayFlatline(short, 'hq'))).toBe(true);
    // Seraph's 2 net damage comes before any breaking
    const met = board([], {}, 1).s;
    met.runner.credits = 40;
    installProgramForTest(met, CARMEN);
    installIceForTest(met, SERAPH, 'hq', true);
    expect(asRunner(met, () => iceMayFlatline(met, 'hq'))).toBe(true);
    const two = structuredClone(met);
    two.runner.grip.push(createCardInstance(two, UNITY));
    expect(asRunner(two, () => iceMayFlatline(two, 'hq'))).toBe(false);
  });

  it('a breaker that lives on counters, or on discards, has them once for the whole route (Revolver, Audrey v2)', () => {
    const route = (breaker: string, kind: 'power' | 'virus', n: number, grip: number, ice = [KARUNA, KARUNA]) => {
      const { s } = board([], {}, grip);
      s.runner.credits = 40;
      for (const code of ice) installIceForTest(s, code, 'hq', true);
      installProgramForTest(s, breaker);
      s.runner.rig.programs[0].tokens = { ...s.runner.rig.programs[0].tokens, [kind]: n };
      return asRunner(s, () => iceMayFlatline(s, 'hq'));
    };
    expect([4, 3, 2].map(n => route(REVOLVER, 'power', n, 3))).toEqual([false, true, true]);
    expect([2, 1].map(n => route(AUDREY, 'virus', n, 3))).toEqual([false, true]);
    expect([2, 1].map(grip => route(AUDREY, 'virus', 9, grip))).toEqual([false, true]);
    // The Palisade does no damage, but breaking it takes a card, then the Tithe the last one
    expect([2, 1].map(grip => route(AUDREY, 'virus', 1, grip, [TITHE, PALISADE]))).toEqual([false, true]);
  });

  it('an ice passed is not met again: in the movement step, or outside an emptied position (6.9.4, 6.2.4)', () => {
    const { s } = board([], {}, 2);
    installIceForTest(s, TITHE, 'hq', true);
    installIceForTest(s, SERAPH, 'hq', true); // outermost: 2 as it is met, then the Tithe's 1
    const at = (icePosition: number, phase: string, positionEmpty = false) => {
      const x = { ...structuredClone(s), activeRun: { server: 'hq', icePosition, phase, positionEmpty } as unknown as GameState['activeRun'] };
      return asRunner(x, () => iceMayFlatline(x, 'hq'));
    };
    expect(s.corp.servers.hq.ice.map(c => c.cardCode)).toEqual([TITHE, SERAPH]);
    expect([at(1, 'approach_ice'), at(1, 'encounter_ice')]).toEqual([true, true]);
    expect([at(1, 'movement'), at(1, 'encounter_ice', true)]).toEqual([false, false]);
  });

  it('the credits to break run down along the route, and known ice counts (10.4.4)', () => {
    const { s } = board([KARUNA], {}, 3);
    for (let i = 0; i < 2; i++) installIceForTest(s, KARUNA, 'hq', false);
    s.corp.rd = s.corp.rd.filter(c => c.cardCode !== WHITESPACE && c.cardCode !== ANEMONE);
    installProgramForTest(s, CARMEN);
    const may = (x: GameState) => asRunner(x, () => iceMayFlatline(x, 'hq'));
    const four = structuredClone(s);
    four.runner.credits = 4; // breaks one Karunā, not the next
    expect(may(four)).toBe(true);
    const rich = structuredClone(s);
    rich.runner.credits = 12;
    expect(may(rich)).toBe(false);
    const broke = structuredClone(s);
    broke.runner.credits = 4;
    broke.corp.credits = 4; // rezzes only one of them
    expect(may(broke)).toBe(false);
    // The one it can rez, behind a rezzed one
    const shown = structuredClone(broke);
    shown.corp.servers.hq.ice[0].isRezzed = true;
    expect(may(shown)).toBe(true);
  });
});

describe('R-550: two ice seen in HQ', () => {
  /** HQ of Whitespace, Palisade, an agenda and an operation, all seen, the ice in `order`; then `put` goes down. */
  const after = (order: [number, number], put: number): GameState => {
    const { s } = board([], {});
    s.corp.clicks = 3;
    s.activePlayer = 'corp';
    s.corp.hq = [];
    const ids = [WHITESPACE, PALISADE, AGENDA, FILLER].map(c => giveCard(s, 'corp', c));
    let at = s;
    for (const i of [...order, 2, 3]) {
      const next = structuredClone(at);
      revealInHand(next, 'corp', next.corp.hq.filter(c => c.instanceId === ids[i]));
      updateKnowledge(at, next);
      at = next;
    }
    const down = structuredClone(at);
    const [ice] = down.corp.hq.splice(down.corp.hq.findIndex(c => c.instanceId === ids[put]), 1);
    down.corp.servers.hq.ice.push(ice);
    updateKnowledge(at, down);
    expect(down.corp.iceFromHq![ids[put]].sure).toHaveLength(2);
    return down;
  };
  it('no guess, whichever was seen last and whichever goes down (10.2.2a)', () => {
    for (const order of [[0, 1], [1, 0]] as [number, number][]) for (const put of [0, 1]) expect(guessIce(after(order, put)).size).toBe(0);
  });

  it('never an ice the record does not name', () => {
    const { s } = board([KARUNA], { 0: { unknown: 5, sure: [[PALISADE, 1]] } }); // no Palisade is unseen any more
    s.corp.rd = s.corp.rd.filter(c => c.cardCode !== ANEMONE && c.cardCode !== WHITESPACE);
    expect(guessIce(s).size).toBe(0);
  });
});

describe('R-550: the deciding Runner', () => {
  const was = { ...iceGuessCounts };
  afterEach(() => void Object.assign(iceGuessCounts, was));
  const seen = () => {
    const { s } = board([KARUNA], { 0: { unknown: 0, sure: [[WHITESPACE, 1]] } }, 5);
    installProgramForTest(s, UNITY);
    return s;
  };

  it('its pick is the same whatever the ice really is (10.2.2a)', () => {
    const s = seen();
    const pick = createAgent('runner').chooseAction(s);
    expect(iceGuessCounts.asked).toBeGreaterThan(was.asked);
    let moved = 0;
    for (const seed of [1, 2, 3, 4]) {
      const swap = permuteUnseen(s, seed);
      moved += swap.moved;
      expect(createAgent('runner').chooseAction(swap.state)).toEqual(pick);
    }
    expect(moved).toBeGreaterThan(0);
  });

  it('only the Runner deciding for itself guesses: not the rollouts, nor the Runner a Corp decision plays', () => {
    const s = seen();
    new HeuristicRunnerAI({ planner: false }).chooseAction(s);
    agentDecision('corp', () => new HeuristicRunnerAI({}).chooseAction(s));
    expect(iceGuessCounts).toEqual(was);
  });

  it('a run begun without the guess is not given up for it: the outer ice turns up, the inner one is guessed right', () => {
    const play = (record: boolean) => {
      const s = newGame(7);
      startRunnerTurn(s);
      s.runner.clicks = 2;
      s.corp.credits = 12;
      s.runner.credits = 6;
      s.corp.hq = [];
      s.corp.knownToRunner = [];
      s.corp.rd = [KARUNA, KARUNA, ...Array<string>(9).fill(AGENDA), ...Array<string>(6).fill(FILLER)].map(c => createCardInstance(s, c));
      for (let i = 0; i < 5; i++) giveCard(s, 'corp', i < 3 ? AGENDA : FILLER);
      // More cards than Karunā's 4 damage: the next ice can't kill, so the Runner has no reason to jack out before it
      s.runner.grip = [UNITY, UNITY, UNITY, UNITY, UNITY].map(c => createCardInstance(s, c));
      const inner = installIceForTest(s, TITHE, 'remote-1', false);
      s.corp.servers['remote-1'].root.push(createCardInstance(s, AGENDA));
      installIceForTest(s, PALISADE, 'remote-1', false);
      for (const sv of ['hq', 'rd']) installIceForTest(s, PALISADE, sv, true);
      for (const p of [CLEAVER, CARMEN]) installProgramForTest(s, p);
      if (record) s.corp.iceFromHq = { [inner]: { unknown: 0, sure: [[TITHE, 1]] } };
      const corp = createAgent('corp');
      const rezAll = { side: 'corp' as const, chooseAction: (x: GameState) => corp.chooseAction(x), chooseRez: (_: GameState, c: CardInstance[]): GameAction | null => (c.length ? { type: 'REZ_CARD', player: 'corp', cardInstanceId: c[0].instanceId } : null) };
      const game = new GameRunner({ ...s, stops: { corp: 'ai', runner: 'ai' } } as GameState, { corp: rezAll, runner: createAgent('runner') });
      for (let n = 0; n < 80 && game.state.activePlayer === 'runner' && !game.state.winner && game.step(); n++);
      return game.state.runner.score;
    };
    expect(play(false)).toBeGreaterThan(0);
    expect(play(true)).toBe(play(false));
  });

  it('on the Corp\'s turn too, and an answer the real board refuses is asked again there', () => {
    const s = seen();
    createAgent('runner').chooseOffTurn!(s);
    expect(iceGuessCounts.asked).toBe(was.asked + 1);
    const ai = new HeuristicRunnerAI();
    const asked: GameState[] = [];
    const first: GameAction = { type: 'USE_ABILITY', player: 'runner', cardInstanceId: 'nothing' } as GameAction;
    const last: GameAction = { type: 'GAIN_CREDIT', player: 'runner' };
    vi.spyOn(ai as unknown as { decide(s: GameState): GameAction }, 'decide').mockImplementation(x => (asked.push(x), x === s ? last : first));
    expect(ai.chooseAction(s)).toBe(last);
    expect(asked).toHaveLength(2);
    expect(iceGuessCounts.refused).toBe(was.refused + 1);
  });
});
