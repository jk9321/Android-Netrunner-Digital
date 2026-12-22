import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { GameState, cardDef, createCardInstance, findCardAnywhere } from '../src/core';
import { createAgent } from '../src/ai';
import { icePrice, unrezzedRouteRisk, unseenIcePool } from '../src/ai/iceCosts';
import { gatherRun } from '../src/ai/runner/walkView';
import { outsidePrice } from '../src/ai/runner/walkWorth';
import { runnerDecisionView } from '../src/ai/turnPlanner';
import { asSide, plan, withPricing } from '../src/ai/pricing';
import { installIceForTest, newGame, startRunnerTurn } from './helpers';
import { inDecision } from './helpers/pricing';

/**
 * R-374: the damage risk of the unknown unrezzed ice on a route (iceCosts.ts unrezzedRouteRisk), read by the walk's outside
 * price, runRestWorth and the Corp's steal gate. Rules: 6.9.2c (an unrezzed ice may be rezzed on approach), 9.8.7b and
 * 10.4.4 (net damage more than the grip flatlines), 1.16.11 and 9.3.6f (Attini's threat ability: no credits spent while its
 * subroutines resolve from threat 3).
 */
const KARUNA = '30047', ATTINI = '34042', ANEMONE = '33043', HEDGE = '30075';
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
const risk = (s: GameState, n = s.corp.servers['remote-9'].ice.length, taken = 0) => asSide('runner', () => unrezzedRouteRisk(s, s.corp.servers['remote-9'].ice.slice(0, n), taken));

const fixture = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8')).state;
const pick = (s: GameState): string => {
  const a = createAgent('runner', 'normal').chooseAction(structuredClone(s)) as { type: string; cardInstanceId?: string; targetServerId?: string };
  const c = a.cardInstanceId ? findCardAnywhere(s, a.cardInstanceId) : undefined;
  return [a.type, c ? cardDef(c).title : '', a.targetServerId ?? ''].filter(Boolean).join(' ');
};
const honest = <T>(s: GameState, f: () => T): T => withPricing({ plan: { ...plan(), hiddenDraws: true } }, () => asSide('runner', () => inDecision(s, 'runner', f)));

describe('R-374: the unknown ice of a route priced together', () => {
  it('two unknown Karunā (4 net each when tanked) against a 5-card grip: one alone is no flatline, the two together are', () => {
    const s = position(KARUNA, 2, 5);
    expect(unseenIcePool(s).map(c => c.cardCode)).toEqual([KARUNA, KARUNA]);
    const one = risk(s, 1);
    const two = risk(s, 2);
    expect(one).toBeGreaterThan(0);
    // Priced one by one (the old read) the two were 2 x one; together they flatline (10.4.4)
    expect(two).toBeGreaterThan(2 * one);
  });

  it('the damage the known ice already does comes off the grip first: one unknown Karunā after 2 taken from a 5-card grip flatlines', () => {
    const s = position(KARUNA, 1, 5);
    expect(risk(s, 1, 2)).toBeGreaterThan(risk(s, 1, 0));
    expect(risk(s, 1, 2)).toBeCloseTo(risk(position(KARUNA, 1, 3), 1, 0), 6);
  });

  it("the walk's outside price reads the grip a rezzed damage ice ahead leaves (runPrices' tank of Karunā outward)", () => {
    const s = position(KARUNA, 1, 5);
    const inner = s.corp.servers['remote-9'].ice[0];
    installIceForTest(s, KARUNA, 'remote-9', true);
    s.id = `${s.id}-rezzed-outer`;
    honest(s, () => {
      const view = runnerDecisionView(s);
      const q = gatherRun(view, 'remote-9');
      if (typeof q === 'string') throw new Error(q);
      expect(q.unrezzed.map(c => c.instanceId)).toEqual([inner.instanceId]);
      const o = outsidePrice(view, q, {});
      const fresh = unrezzedRouteRisk(view, q.unrezzed, 0);
      expect(o.lost).toBeGreaterThan(fresh);
      expect(o.lost).toBeCloseTo(unrezzedRouteRisk(view, q.unrezzed, 4), 6);
    });
  });

  it('Attini (resolvingNoSpend from threat 3; 1.16.11, 9.3.6f): at threat 2 a Runner with credits pays its "unless", at threat 3 it cannot', () => {
    expect(risk(position(ATTINI, 1, 5, { score: 2, credits: 10 }))).toBe(0);
    expect(risk(position(ATTINI, 1, 5, { score: 3, credits: 10 }))).toBeGreaterThan(0);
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
    expect(pick(s)).toBe('INITIATE_RUN rd');
  }, 60_000);
});
