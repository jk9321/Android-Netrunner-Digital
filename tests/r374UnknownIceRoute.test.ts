import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { GameState, cardDef, createCardInstance, findCardAnywhere } from '../src/core';
import { createAgent } from '../src/ai';
import { icePrice } from '../src/ai/iceCosts';
import { unknownRoutePrice, unseenIcePool, unseenRoute } from '../src/ai/unseenIce';
import { gatherRun } from '../src/ai/runner/walkView';
import { runLine } from '../src/ai/runner/runLine';
import { type EndBoard, endParts, outsidePrice } from '../src/ai/runner/walkWorth';
import { damageMark } from '../src/ai/damageClock';
import { flatlineWorth } from '../src/ai/valueModel';
import { runnerDecisionView } from '../src/ai/turnPlanner';
import { asSide, plan, withPricing } from '../src/ai/pricing';
import { installIceForTest, newGame, startRunnerTurn } from './helpers';
import { inDecision } from './helpers/pricing';

/**
 * R-374: the damage risk of the unknown unrezzed ice on a route (unseenIce.ts unseenRoute), read by the walk's end
 * price, runRestWorth and the Corp's steal gate. Rules: 6.9.2c (an unrezzed ice may be rezzed on approach), 9.8.7b and
 * 10.4.4 (net damage more than the grip flatlines), 1.16.11 and 9.3.6f (Attini's threat ability: no credits spent while its
 * subroutines resolve from threat 3).
 */
const PALISADE = '30072', KARUNA = '30047', ATTINI = '34042', ANEMONE = '33043', HEDGE = '30075';
const isIce = (c: { cardCode: string }) => cardDef(c as never).type_code === 'ice';
/** remote-9 with `n` unknown ice of `code`, the Corp's other ice gone from HQ and R&D (so the unseen pool is that code), an empty rig. */
function position(code: string, n: number, grip: number, o: { credits?: number; score?: number; corp?: number; hq?: boolean } = {}): GameState {
  const s = newGame(5);
  startRunnerTurn(s);
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.grip = s.runner.grip.slice(0, grip);
  s.runner.credits = o.credits ?? 5;
  s.runner.score = o.score ?? 0;
  s.corp.credits = o.corp ?? 10;
  s.corp.rd = s.corp.rd.filter(c => !isIce(c));
  s.corp.hq = o.hq === false ? [] : s.corp.hq.filter(c => !isIce(c));
  if (o.hq !== false && s.corp.hq.length === 0) s.corp.hq.push(createCardInstance(s, HEDGE));
  for (let i = 0; i < n; i++) installIceForTest(s, code, 'remote-9', false);
  s.id = `r374-${code}-${n}-${grip}-${JSON.stringify(o)}`;
  return s;
}
const risk = (s: GameState, n = s.corp.servers['remote-9'].ice.length, taken = 0) => asSide('runner', () => unknownRoutePrice(s, s.corp.servers['remote-9'].ice.slice(0, n), s.runner.credits, taken).value);

const fixture = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8')).state;
const pick = (s: GameState): string => {
  const a = createAgent('runner', 'normal').chooseAction(structuredClone(s)) as { type: string; cardInstanceId?: string; targetServerId?: string };
  const c = a.cardInstanceId ? findCardAnywhere(s, a.cardInstanceId) : undefined;
  return [a.type, c ? cardDef(c).title : '', a.targetServerId ?? ''].filter(Boolean).join(' ');
};
const honest = <T>(s: GameState, f: () => T): T => withPricing({ plan: { ...plan(), hiddenDraws: true } }, () => asSide('runner', () => inDecision(s, 'runner', f)));

describe('R-374: the unknown ice of a route priced together', () => {
  it('two unknown Karunā (4 net each when tanked) against a 5-card grip: one is a way in, the two together are none (10.4.4)', () => {
    const s = position(KARUNA, 2, 5);
    expect(unseenIcePool(s).map(c => c.cardCode)).toEqual([KARUNA, KARUNA]);
    const chance = (n: number, taken = 0) => asSide('runner', () => unknownRoutePrice(s, s.corp.servers['remote-9'].ice.slice(0, n), s.runner.credits, taken).chance);
    expect(risk(s, 1)).toBeGreaterThan(0);
    // One by one each of the two is survived; together they are 8 net. The Runner jacks out of the first after its 2 ("may jack out")
    expect([chance(1), chance(2)]).toEqual([1, 0]);
    expect(risk(s, 2)).toBeLessThan(risk(s, 1));
  });

  it('the damage the known ice already does counts first: one unknown Karunā (2 net before the Runner may jack out) after 4 taken from a 5-card grip flatlines, at the price of the game less the 4', () => {
    const s = position(KARUNA, 1, 5);
    expect(risk(s, 1, 4)).toBeGreaterThan(risk(s, 1, 0));
    honest(s, () => expect(unknownRoutePrice(s, s.corp.servers['remote-9'].ice, s.runner.credits, 4).value).toBeCloseTo(flatlineWorth(s) - damageMark(s, 4, s.runner.clicks - 1), 6));
  });

  /** The asked line of a run on remote-9 and the parts of its end with `clicks` left and `damage` taken. */
  const priced = (s: GameState, change: (e: EndBoard) => Partial<EndBoard>) => {
    const view = runnerDecisionView(s);
    const q = gatherRun(view, 'remote-9');
    if (typeof q === 'string') throw new Error(q);
    const end = runLine(view, 'remote-9').end!;
    return { view, parts: endParts(view, q, {}, outsidePrice(view, q, {}), q.pool, { ...end, ...change(end) }) };
  };

  it('known and unknown damage on one line: together they cost what their sum costs, so each click draws one card back once (5.2.7c)', () => {
    const s = position(ANEMONE, 1, 5);
    honest(s, () => {
      const { view, parts } = priced(s, () => ({ damage: 2, grip: 3, clicks: 1 }));
      expect(parts.damage + parts.outside).toBeCloseTo(damageMark(view, 5, 1, 0, 'remote-9'), 6);
      // The one click is taken by the known damage: the unknown 3 (its rez and its subroutines) cost more than alone
      expect(parts.outside).toBeGreaterThan(damageMark(view, 3, 1, 0, 'remote-9'));
    });
  });

  it('with no click left, or no card in the stack to draw, the unknown damage is not drawn back; with clicks it costs less', () => {
    const s = position(ANEMONE, 1, 5);
    const bare = structuredClone(s);
    bare.runner.stack = [];
    bare.id = `${s.id}-bare`;
    const at = (b: GameState, clicks: number) => honest(b, () => priced(b, () => ({ damage: 0, clicks })).parts.outside);
    expect(at(s, 3)).toBeLessThan(at(s, 0));
    expect(at(bare, 3)).toBeCloseTo(at(bare, 0), 6);
  });

  it('known and unknown damage over the grip together is the game lost whatever the clicks (10.4.4)', () => {
    const s = position(KARUNA, 1, 5);
    honest(s, () => {
      const { view, parts } = priced(s, () => ({ damage: 4, grip: 1, clicks: 3 }));
      expect(parts.damage + parts.outside).toBeCloseTo(flatlineWorth(view), 6);
    });
  });

  /** The breach of a line that lands on remote-9 with `grip` cards and nothing lost on the way, and the same with the unknown ice left out of the question's outside price. */
  const breaches = (s: GameState, grip = s.runner.grip.length) => {
    const view = runnerDecisionView(s);
    const q = gatherRun(view, 'remote-9');
    if (typeof q === 'string') throw new Error(q);
    const end = { ...runLine(view, 'remote-9').end!, kind: 'breach' as const, grip };
    const o = outsidePrice(view, q, {});
    return { with: endParts(view, q, {}, o, q.pool, end), bare: (g: number) => endParts(view, q, {}, { ...o, unknown: [] }, q.pool, { ...end, grip: g }) };
  };

  it('the breach is read at the hand the unknown ice leaves: a facedown card that may be a trap behind one unknown Karunā (4 net) is met on 1 card of 5, not on 5 (10.4.4)', () => {
    const s = position(KARUNA, 1, 5);
    const trap = createCardInstance(s, '30045');
    s.corp.servers['remote-9'].root.push(trap);
    s.id = `${s.id}-trap`;
    honest(s, () => {
      const b = breaches(s);
      expect(b.with.breach).toBeCloseTo(b.bare(1).breach, 9);
      expect(b.with.breach).toBeLessThan(b.bare(5).breach);
      expect(b.with.win).toBeCloseTo(b.bare(1).win, 9);
    });
  });

  it('a hand the unknown damage empties past its last card reaches no breach: its worth is 0, the price holds the game', () => {
    const s = position(KARUNA, 1, 3);
    s.corp.servers['remote-9'].root.push(createCardInstance(s, '30045'));
    s.id = `${s.id}-over`;
    honest(s, () => expect(breaches(s).with.breach).toBe(0));
  });

  it('with an unknown ice the Corp cannot pay for (6.9.2c), the breach is the same number to the last digit', () => {
    const s = position(PALISADE, 1, 5, { corp: 2 });
    s.corp.servers['remote-9'].root.push(createCardInstance(s, '30045'));
    s.id = `${s.id}-none`;
    honest(s, () => {
      const b = breaches(s);
      expect(Object.is(b.with.breach, b.bare(5).breach)).toBe(true);
      expect(Object.is(b.with.win, b.bare(5).win)).toBe(true);
    });
  });

  it('Attini (resolvingNoSpend from threat 3; 1.16.11, 9.3.6f): at threat 2 a Runner with credits pays its "unless", at threat 3 it cannot', () => {
    const taken = (score: number) => {
      const s = position(ATTINI, 1, 5, { score, credits: 10 });
      return asSide('runner', () => unseenRoute(s, s.corp.servers['remote-9'].ice, { corp: 10, left: 10, grip: 5 }).map(o => [o.in, o.damage]));
    };
    expect(taken(2)).toEqual([[true, 0]]);
    expect(taken(3)).toEqual([[true, 3]]);
  });

  it('a rezzed Attini read the same way (icePrice, so runPrices and the grip the unknown ice meet): at threat 3 its tank is 3 net, at threat 2 none', () => {
    const at = (score: number) => {
      const s = position(ATTINI, 0, 5, { score, credits: 10 });
      const id = installIceForTest(s, ATTINI, 'remote-9', true);
      return asSide('runner', () => icePrice(s, s.corp.servers['remote-9'].ice.find(c => c.instanceId === id)!));
    };
    expect(at(2).damage ?? 0).toBe(0);
    expect(at(3).damage).toBe(3);
  });

  it("Anemone's rez damage (rezDuringRun.netDamage: a card trashed from HQ) counts only while HQ holds a card", () => {
    expect(risk(position(ANEMONE, 1, 3))).toBeGreaterThan(risk(position(ANEMONE, 1, 3, { hq: false })));
  });

  it('no double count with the walk: a rezzed or known ice is priced as itself, never drawn from the unseen pool', () => {
    const s = position(ATTINI, 1, 5, { score: 3, credits: 10 });
    const rezzed = installIceForTest(s, ATTINI, 'remote-9', true);
    const known = installIceForTest(s, ATTINI, 'remote-9', false);
    s.corp.servers['remote-9'].ice.find(c => c.instanceId === known)!.runnerKnows = true;
    const pool = unseenIcePool(s).map(c => c.instanceId);
    expect(pool).toHaveLength(1);
    expect(pool).not.toContain(rezzed);
    expect(pool).not.toContain(known);
  });
});

describe('R-374 boards', () => {
  it('Bling Seb v Flower in a Hurricane 700007 #72 (T5, grip 2, threat 3, remote-1 behind 2 unknown ice: Attini and Anemone in the list): the Runner draws instead of running remote-1', () => {
    const s = fixture('r374-seb-flower-700007-72');
    expect(s.runner.grip).toHaveLength(2);
    expect(pick(s)).not.toMatch(/^INITIATE_RUN remote-1/);
  }, 60_000);

  it("Jeff's board 700232 #125 (Bling Seb v Flower, T9, threat 3, 22 credits, grip 5): remote-1 behind a rezzed Attini, one unknown ice and a rezzed Tatu-Bola; at threat 3 no credit pays Attini's three \"unless\" (resolvingBoard), so its 3 net come off the grip first and the Runner does not run remote-1", () => {
    const s = fixture('r374-seb-flower-700232-125');
    expect(Math.max(s.corp.score, s.runner.score)).toBe(3);
    expect(pick(s)).not.toMatch(/^INITIATE_RUN remote-1/);
  }, 60_000);

  it('match point holds: Esâ at 6 points v A Kingly Gift 700797 #107 (grip 4, no credits, 1 unknown ice on R&D) still runs R&D', () => {
    const s = fixture('r374-esa-kingly-700797-107');
    expect(s.runner.score).toBe(6);
    // Two clicks: the open Archives (seven facedown cards) is the surer first run, R&D the run where Archives holds nothing
    expect(pick(s)).toBe('INITIATE_RUN archives');
    s.corp.archives = { ...s.corp.archives, faceDown: [], faceUp: [] };
    expect(pick(s)).toBe('INITIATE_RUN rd');
  }, 60_000);
});
