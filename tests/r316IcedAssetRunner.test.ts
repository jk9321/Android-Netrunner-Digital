import { describe, expect, it } from 'vitest';
import { CardInstance, GameState, activePrompt, cardDef, createCardInstance } from '../src/core';
import '../src/ai'; // the AI entry: corpAI.ts fills the Corp ports as it loads
import { asSide, plan, withPricing } from '../src/ai/pricing';
import { inDecision } from '../src/ai/handValues';
import { corpBoardValue, corpCardValue } from '../src/ai/evaluate';
import { installDiagnostics } from '../src/ai/diagnostics';
import { cont, installCorpForTest, installIceForTest, newGame, run, startRunnerTurn } from './helpers';
import { createAgent } from '../src/ai';

/**
 * R-316: the Runner reads ice in front of an installed Corp root card's server as the Corp does (evaluate.ts rootPlace,
 * support build 2): an asset's trash risk. Public (rule 4.6.2: the location of each card in the play area is open; a
 * server's ice count is open); a facedown card's identity is not, and its price still comes from the hidden-card odds
 * (hiddenCardOdds), place-free. An upgrade's central-or-remote slot stays the Corp's view only.
 */
const NICO = '30037';
const REFUGE = '33033';
const MANEGARM = '30042'; // an upgrade: the Corp's view prices it by its server, a central or a remote (effectValues.ts rootCentral)
const ICE = '33043'; // Anemone: any ice; only its presence in front of the server is read
const rootCard = (s: GameState, id: string) => Object.values(s.corp.servers).flatMap(v => v.root).find(c => c.instanceId === id)!;
const inRunner = <T>(s: GameState, f: () => T): T => asSide('runner', () => inDecision(s, 'runner', () => f()));

/** The asset in remote-9, with or without an (unrezzed) ice in front; `known`: the Runner has seen it (runnerKnows). */
function assetBoard(code: string, iced: boolean, known = true): { s: GameState; card: CardInstance } {
  const s = newGame();
  const id = installCorpForTest(s, code, 'remote-9');
  if (iced) installIceForTest(s, ICE, 'remote-9', false);
  const card = rootCard(s, id);
  card.runnerKnows = known;
  return { s, card };
}

/** The `iced` input each formula or profile read of `code` got while `price` ran (corpEffect's and unrezzedWorth's logs). */
function icedReads(code: string, price: () => number): unknown[] {
  const seen: unknown[] = [];
  const diag = installDiagnostics();
  diag.onValue = (_q, site, _s, _v, args) => {
    if (site === 'corpEffect' && args[0] === code) seen.push(args[2]);
    if (site === 'unrezzedWorth' && args[0] === code) seen.push(args[1]);
  };
  try {
    price();
  } finally {
    diag.onValue = undefined;
  }
  return seen;
}

describe('R-316: the Runner reads an iced asset as the Corp does', () => {
  for (const code of [NICO, REFUGE]) {
    const title = cardDef({ cardCode: code } as CardInstance).title;

    it(`${title}: the Runner's view and its trash-or-leave (left) read the iced place, as the Corp's view does`, () => {
      const { s, card } = assetBoard(code, true);
      const corp = icedReads(code, () => corpCardValue(card, structuredClone(s), 'corp'));
      expect(corp).toContain(true);
      // The Runner's two readers ask the card's formula with the inputs the Corp's view does
      for (const left of [false, true]) expect({ left, reads: icedReads(code, () => corpCardValue(card, structuredClone(s), 'runner', left)) }).toEqual({ left, reads: corp });
    });

    it(`${title}: the Runner prices it higher behind ice, in its view and as left, and a bare one as before`, () => {
      const bare = assetBoard(code, false);
      const iced = assetBoard(code, true);
      for (const left of [false, true]) {
        const b = inRunner(bare.s, () => corpCardValue(bare.card, bare.s, 'runner', left));
        const i = inRunner(iced.s, () => corpCardValue(iced.card, iced.s, 'runner', left));
        expect(i - b).toBeGreaterThan(0.5);
        // a bare asset still reads the bare input
        expect(icedReads(code, () => corpCardValue(bare.card, structuredClone(bare.s), 'runner', left)).every(x => x === false)).toBe(true);
      }
    });
  }

  it("the leaf (corpBoardValue, the Runner's view) moves with the place for a known asset", () => {
    const bare = assetBoard(REFUGE, false);
    const iced = assetBoard(REFUGE, true);
    const leaf = (s: GameState) => inRunner(s, () => corpBoardValue(s, 'runner'));
    // The ice itself is in both boards' difference: take it out by pricing the same boards with the asset unknown
    const unknown = (b: { s: GameState; card: CardInstance }) => {
      const t = structuredClone(b.s);
      rootCard(t, b.card.instanceId).runnerKnows = false;
      return leaf(t);
    };
    const icedGain = leaf(iced.s) - unknown(iced);
    const bareGain = leaf(bare.s) - unknown(bare);
    expect(icedGain - bareGain).toBeGreaterThan(0.5);
  });

  it('a facedown card behind ice: the the place moves no identity read (the place adds the same for any card; its own formula is never asked at the place)', () => {
    /** `face` facedown in remote-9, iced or bare, and `other` in R&D: the same hidden cards, only which is where differs. */
    const board = (face: string, other: string, iced: boolean) => {
      const b = assetBoard(face, iced, false);
      b.s.corp.rd.unshift(createCardInstance(b.s, other));
      return b.s;
    };
    const leaf = (s: GameState) => inRunner(s, () => corpBoardValue(s, 'runner'));
    const placeGain = (face: string, other: string) => leaf(board(face, other, true)) - leaf(board(face, other, false));
    // Refuge or Nico facedown: the ice in front adds exactly the same to the Runner's leaf
    expect(placeGain(REFUGE, NICO)).toBeCloseTo(placeGain(NICO, REFUGE), 9);
    // and the place never reaches the card's own formula: its code is asked only as one of the pool's codes, place-free
    // (hiddenCardOdds' average of what a facedown card could be)
    expect(icedReads(REFUGE, () => leaf(board(REFUGE, NICO, true)))).not.toContain(true);
  });
  it("an upgrade's server (central or remote) stays the Corp's view only: the Runner's reads of it are place-blind", () => {
    const s = newGame();
    const onHq = rootCard(s, installCorpForTest(s, MANEGARM, 'hq'));
    const onRemote = rootCard(s, installCorpForTest(s, MANEGARM, 'remote-9'));
    onHq.runnerKnows = onRemote.runnerKnows = true;
    // Asked in the same (the Runner's) decision, so only the viewer differs
    const diff = (viewer: 'corp' | 'runner', left = false) => inRunner(s, () => corpCardValue(onHq, s, viewer, left) - corpCardValue(onRemote, s, viewer, left));
    expect(Math.abs(diff('corp'))).toBeGreaterThan(0.1);
    for (const left of [false, true]) expect(diff('runner', left)).toBeCloseTo(0, 9);
  });

  it("left alone (trash-or-leave): an iced asset is discounted once, at the Corp's iced risk; a profiled one left alone not at all", () => {
    // An unrezzed Refuge Campaign behind ice: its formula reads the trash risk once; left, the Runner reads the Corp
    // viewer's price exactly (same decision), not a bare-risk price and not the iced one discounted again
    const { s, card } = assetBoard(REFUGE, true);
    const corpView = inRunner(s, () => corpCardValue(card, s, 'corp'));
    expect(inRunner(s, () => corpCardValue(card, s, 'runner', true))).toBeCloseTo(corpView, 9);
    // A rezzed Nico Campaign (a payout profile): left drops the risk (payoutWait), iced or bare, so the place moves it
    // only through other board inputs, and left stays above the Runner's risk-discounted view
    const iced = assetBoard(NICO, true);
    const bare = assetBoard(NICO, false);
    iced.card.isRezzed = bare.card.isRezzed = true;
    const left = (b: { s: GameState; card: CardInstance }) => inRunner(b.s, () => corpCardValue(b.card, b.s, 'runner', true));
    expect(Math.abs(left(iced) - left(bare))).toBeLessThan(0.1);
    expect(left(iced)).toBeGreaterThan(inRunner(iced.s, () => corpCardValue(iced.card, iced.s, 'runner')));
  });

  it('the trash decision (chooseAction at the access): a rezzed Refuge Campaign behind ice is trashed for 4 of 5 credits; off, left', () => {
    /** A rezzed Refuge Campaign in remote-9, iced (an unrezzed ice, passed) or bare; the Runner at its access with 5 credits. */
    const atAccess = (iced: boolean) => {
      const s0 = newGame(1);
      startRunnerTurn(s0);
      installCorpForTest(s0, REFUGE, 'remote-9', true);
      if (iced) installIceForTest(s0, ICE, 'remote-9', false);
      s0.runner.credits = 5;
      s0.corp.credits = 0;
      let s = cont(run(s0, 'remote-9'));
      for (let k = 0; k < 6 && !activePrompt(s); k++) s = cont(s);
      expect(activePrompt(s)?.message).toMatch(/trash Refuge Campaign/);
      return s;
    };
    const trashes = (s: GameState, on: boolean) => {
      const a = withPricing({ plan: { ...plan(), rezPlacement: { ...plan().rezPlacement, runnerPlace: on } } }, () => createAgent('runner', 'normal').chooseAction(structuredClone(s)));
      return (a as { choice?: { trash?: boolean } }).choice?.trash;
    };
    const iced = atAccess(true);
    expect(trashes(iced, true)).toBe(true);
    expect(trashes(iced, false)).toBe(false);
    // the bare one is decided as before
    const bare = atAccess(false);
    expect(trashes(bare, true)).toBe(trashes(bare, false));
  });
});
