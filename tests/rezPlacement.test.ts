import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CardInstance, GameState, cardDef, getLegalActions } from '../src/core';
import '../src/ai'; // the AI entry: corpAI.ts fills the Corp ports as it loads
import { asSide } from '../src/ai/pricing';
import { inDecision } from '../src/ai/handValues';
import { corpCardValue, evaluate } from '../src/ai/evaluate';
import { corpEffect } from '../src/ai/effectValues';
import { corpCandidates } from '../src/ai/corp/candidates';
import { rezAllowed } from '../src/ai/corp/rez';
import { installDiagnostics } from '../src/ai/diagnostics';
import { installCorpForTest, installIceForTest, newGame } from './helpers';

/**
 * Support build 2 (rez and placement wiring; brief netrunner-ai/support-builds/build2/brief.md): what stays after the
 * Corp's build 2 parts were deleted (cleanup 2026-12-15; the frozen Runner keeps its reads, R-316). Board
 * b2-hsr-303-t15-hr: std-high-speed-rail-3 v std-girl-wants-her-third seed 303, turn 15, 3 clicks, 2 credits: Humanoid
 * Resources (inst-29) unrezzed in remote-6.
 */
const read = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const inCorp = <T>(s: GameState, f: () => T): T => asSide('corp', () => inDecision(s, 'corp', () => f()));
const rootCard = (s: GameState, id: string) => Object.values(s.corp.servers).flatMap(v => v.root).find(c => c.instanceId === id)!;
const NICO = '30037';
const REFUGE = '33033';
const CHARLOTTE = '34107';
const MANEGARM = '30042';
const ICE = '33043'; // Anemone: any ice; only its presence in front of the server is read

/** The same asset in remote-9, with or without an ice in front. */
function assetBoard(code: string, iced: boolean): { s: GameState; card: CardInstance } {
  const s = newGame();
  const id = installCorpForTest(s, code, 'remote-9');
  if (iced) installIceForTest(s, ICE, 'remote-9', false);
  return { s, card: rootCard(s, id) };
}

/** The Runner's frame (the frozen Runner's reads, R-316); Corp frames price an installed asset at the bare input. */
const inRunner = <T>(f: () => T): T => asSide('runner', f);

describe('A: the Runner prices an installed asset by whether ice protects its server (assetRisk, rule 4.6.2: its server is public)', () => {
  for (const code of [NICO, REFUGE]) {
    it(`${cardDef({ cardCode: code } as CardInstance).title}: worth more behind ice than bare`, () => {
      const bare = assetBoard(code, false);
      const iced = assetBoard(code, true);
      expect(inRunner(() => corpCardValue(iced.card, iced.s))).toBeGreaterThan(inRunner(() => corpCardValue(bare.card, bare.s)));
    });
  }

  it('a formula that does not read the risk is unchanged (Charlotte Caçador: a board-blind formula, left for the value net)', () => {
    const bare = assetBoard(CHARLOTTE, false);
    const iced = assetBoard(CHARLOTTE, true);
    // Only other board inputs the ice moves (the Corp's card rate) change it, by a few hundredths
    expect(Math.abs(inRunner(() => corpCardValue(iced.card, iced.s)) - inRunner(() => corpCardValue(bare.card, bare.s)))).toBeLessThan(0.1);
  });

  it('a Corp frame asks the formula at the bare input on an iced server; the Runner\'s frame at the iced one', () => {
    /** The `iced` input each formula or profile read of `code` got while `price` ran (corpEffect's and unrezzedWorth's logs). */
    const icedReads = (code: string, price: () => number): unknown[] => {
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
    };
    for (const code of [NICO, REFUGE]) {
      const { s, card } = assetBoard(code, true);
      const corp = icedReads(code, () => asSide('corp', () => corpCardValue(card, structuredClone(s))));
      expect(corp.length).toBeGreaterThan(0);
      expect(corp.every(x => x !== true)).toBe(true);
      expect(icedReads(code, () => inRunner(() => corpCardValue(card, structuredClone(s), 'runner', true)))).toContain(true);
    }
  });

  it('a card not installed keeps the bare price (corpEffect without iced)', () => {
    const s = newGame();
    expect(corpEffect(s, REFUGE)!.keep).toBeCloseTo(corpEffect(s, REFUGE, false, false)!.keep);
    expect(corpEffect(s, REFUGE, false, true)!.keep).toBeGreaterThan(corpEffect(s, REFUGE)!.keep);
  });
});

describe('the Runner\'s board view of an upgrade', () => {
  it('the Runner\'s board view never prices a facedown upgrade by its code: corpCardValue is not asked for it (R-D)', () => {
    const s = newGame();
    const id = installCorpForTest(s, MANEGARM, 'remote-9');
    const asked: unknown[] = [];
    const diag = installDiagnostics();
    diag.onValue = (_q, site, _s, _v, args) => { if (site.startsWith('corpCardValue')) asked.push((args[0] as CardInstance | undefined)?.instanceId); };
    try {
      evaluate(s, 'runner');
    } finally {
      diag.onValue = undefined;
    }
    expect(asked).not.toContain(id);
  });
});

describe('R: a click-only asset is rezzed when its use is legal after the rez', () => {
  const HR = 'inst-29';
  it('HSR T15: Humanoid Resources\' rez is offered first, open, with 3 clicks', () => {
    const s = read('b2-hsr-303-t15-hr.json');
    const order = inCorp(s, () => corpCandidates(s, getLegalActions(s, 'corp'), { held: null, freeExhausted: false }));
    expect(order[0]).toMatchObject({ line: 4, behind: false, card: HR });
    expect(order[0].action.type).toBe('REZ_CARD');
  });

  it('rezAllowed: with the 3 clicks its use takes, not with 2 (rule 5.6.2a: rezzed in the window before the action that uses it)', () => {
    const s = read('b2-hsr-303-t15-hr.json');
    const hr = rootCard(s, HR);
    expect(inCorp(s, () => rezAllowed(s, hr, 0))).toBe(true);
    const two: GameState = { ...structuredClone(s), corp: { ...structuredClone(s.corp), clicks: 2 } };
    expect(inCorp(two, () => rezAllowed(two, rootCard(two, HR), 0))).toBe(false);
  });
});
