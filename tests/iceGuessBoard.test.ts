import { beforeEach, describe, expect, it, vi } from 'vitest';
import '../src/ai';
import { type GuessMemory, guessedIceBoard, guessIce } from '../src/ai/iceGuess';
import { inDecision } from '../src/ai/handValues';
import { agentDecision } from '../src/ai/pricing';
import { certainInArchives, certainInHand, hiddenFromRunner } from '../src/core/engine/helpers';
import { certainRdMarks } from '../src/core/engine/rdKnowledge';
import { CardInstance, createCardInstance, GameState } from '../src/core';
import { installIceForTest, newGame, startRunnerTurn } from './helpers';

// R-550: how the guesses are put on the board, with the run's price scripted (what it is worth is tests/iceGuess.test.ts's)
const worth = vi.hoisted(() => ({ plain: 0, guessed: 1, real: null as unknown }));
vi.mock('../src/ai/runner/read', async importOriginal => ({
  ...(await importOriginal<typeof import('../src/ai/runner/read')>()),
  runWorth: (s: unknown) => (s === worth.real ? worth.plain : worth.guessed),
  runWorthInBudget: (s: unknown) => (s === worth.real ? worth.plain : worth.guessed),
}));
beforeEach(() => void Object.assign(worth, { plain: 0, guessed: 1 }));

const WHITESPACE = '30074'; // rez 2
const KARUNA = '30047'; // rez 4, 4 net damage
const ANEMONE = '33043'; // rez 3, acts as it is rezzed
const FILLER = '30075';
type Entry = { unknown: number; sure: [string, number][] };
const ONE: Entry = { unknown: 0, sure: [[WHITESPACE, 1]] };

/** The ice of HQ (innermost first) with their entries; the hidden zones as given. */
function board(ice: [string, Entry?][], zones: { hq?: string[]; rd?: string[]; down?: string[] } = {}): GameState {
  const s = newGame();
  startRunnerTurn(s);
  s.corp.credits = 3; // never a Karunā
  s.runner.grip = s.runner.stack.splice(0, 5);
  const cards = (codes: string[] = []): CardInstance[] => codes.map(c => createCardInstance(s, c));
  s.corp.hq = cards(zones.hq);
  s.corp.rd = cards(zones.rd ?? [FILLER]);
  s.corp.archives.faceDown = cards(zones.down);
  const at = ice.map(([code, entry]) => [installIceForTest(s, code, 'hq', false), entry] as const);
  // installIceForTest may put the newest outermost or innermost: the entries go by id
  s.corp.iceFromHq = Object.fromEntries(at.flatMap(([id, e]) => (e ? [[id, e]] : [])));
  return s;
}
const guessed = (s: GameState, memory: GuessMemory = new Map()): GameState => {
  worth.real = s;
  return agentDecision('runner', () => inDecision(s, 'runner', () => guessedIceBoard(s, {}, memory)));
};
const codes = (cards: CardInstance[]) => cards.map(c => c.cardCode);

describe('R-550: a wrong guess changes places with a card the Runner does not know the place of (10.2.2b)', () => {
  it('not the copy it knows the place of in R&D', () => {
    const s = board([[KARUNA, ONE]], { rd: [WHITESPACE, FILLER, WHITESPACE] });
    s.corp.rdKnownToRunner = [{ id: s.corp.rd[0].instanceId, code: WHITESPACE, lo: 0, hi: 0 }];
    expect(certainRdMarks(s)).toHaveLength(1);
    expect(codes(guessed(s).corp.rd)).toEqual([WHITESPACE, FILLER, KARUNA]);
  });

  it('not the copy it surely knows is in HQ', () => {
    const s = board([[KARUNA, ONE]], { hq: [WHITESPACE, FILLER], down: [WHITESPACE] });
    s.corp.knownToRunner = [{ id: s.corp.hq[0].instanceId, code: WHITESPACE }];
    expect(certainInHand(s, 'corp')).toEqual([[WHITESPACE, 1]]);
    const t = guessed(s);
    expect(codes(t.corp.hq)).toEqual([WHITESPACE, FILLER]);
    expect(codes(t.corp.archives.faceDown)).toEqual([KARUNA]);
  });

  it('not the copy it surely knows is in facedown Archives', () => {
    const s = board([[KARUNA, ONE], [WHITESPACE]], { down: [WHITESPACE] });
    s.corp.archKnownToRunner = [{ id: s.corp.archives.faceDown[0].instanceId, code: WHITESPACE }];
    expect(certainInArchives(s)).toEqual([[WHITESPACE, 1]]);
    const t = guessed(s);
    expect(codes(t.corp.archives.faceDown)).toEqual([WHITESPACE]);
    expect(codes(t.corp.servers.hq.ice).sort()).toEqual([WHITESPACE, KARUNA].sort());
  });
});

describe('R-550: how a guessed ice stands', () => {
  const stands = (t: GameState) => t.corp.servers.hq.ice.map(c => ({ rezzed: c.isRezzed, known: !hiddenFromRunner(c) }));
  it('rezzed, the outermost first, while the Corp can pay for them together; the rest known and facedown', () => {
    const t = guessed(board([[KARUNA, ONE], [KARUNA, ONE]], { rd: [WHITESPACE, WHITESPACE, FILLER] }));
    expect(codes(t.corp.servers.hq.ice)).toEqual([WHITESPACE, WHITESPACE]);
    expect(stands(t)).toEqual([{ rezzed: false, known: true }, { rezzed: true, known: true }]);
  });

  it('known and facedown where its rez does something of its own', () => {
    const t = guessed(board([[KARUNA, { unknown: 0, sure: [[ANEMONE, 1]] }]], { rd: [ANEMONE, FILLER] }));
    expect(codes(t.corp.servers.hq.ice)).toEqual([ANEMONE]);
    expect(stands(t)).toEqual([{ rezzed: false, known: true }]);
  });
});

describe('R-550: settled as the run begins, kept until it ends', () => {
  const inRun = (s: GameState): GameState => ({ ...structuredClone(s), activeRun: { server: 'hq', icePosition: null, phase: 'movement' } as unknown as GameState['activeRun'] });
  const TWO = [[KARUNA, ONE]] as [string, Entry?][];
  const rd = { rd: [WHITESPACE, FILLER] };
  it('a yes stays whatever the run is worth, for the same guesses only', () => {
    const memory: GuessMemory = new Map();
    const s = board(TWO, rd);
    expect(guessed(s, memory)).not.toBe(s);
    Object.assign(worth, { plain: 1, guessed: 0 });
    const later = inRun(s);
    expect(guessed(later, memory)).not.toBe(later);
    const other = inRun(board([[WHITESPACE], [KARUNA, ONE]], rd));
    expect(guessIce(other).size).toBe(1);
    expect(guessed(other, memory)).toBe(other);
    const worse = structuredClone(s);
    expect(guessed(worse, memory)).toBe(worse); // the run over, it is asked again
  });

  it('a no stays too, and a run found under way gets no guess until it ends', () => {
    const memory: GuessMemory = new Map();
    Object.assign(worth, { plain: 1, guessed: 0 });
    const s = board(TWO, rd);
    expect(guessed(s, memory)).toBe(s);
    Object.assign(worth, { plain: 0, guessed: 1 });
    const later = inRun(s);
    expect(guessed(later, memory)).toBe(later);
    const fresh: GuessMemory = new Map();
    const found = inRun(s);
    expect(guessed(found, fresh)).toBe(found);
    const over = structuredClone(s);
    expect(guessed(over, fresh)).not.toBe(over);
  });

  it('the guard still drops it inside the run (10.4.4)', () => {
    const memory: GuessMemory = new Map();
    const s = board(TWO, { rd: [WHITESPACE, KARUNA, FILLER] });
    expect(guessed(s, memory)).not.toBe(s);
    const later = inRun(s);
    later.corp.credits = 9; // pays for a Karunā
    later.runner.grip = later.runner.grip.slice(0, 2);
    expect(guessed(later, memory)).toBe(later);
  });
});
