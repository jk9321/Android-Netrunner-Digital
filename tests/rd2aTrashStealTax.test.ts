/**
 * R-D 2a (brief netrunner-ai/runner-rework/briefs/rd-2a-trash-steal-tax.md rev 1, section 10): the trash and the steal at
 * an access on one owner each (runs.ts accessTrash, accessSteal), read by the walk and by the access decision.
 * Rules (Comprehensive Rules v26.03): 1.16.10a (a forced effect's additional cost may be declined), 1.16.10b (all the
 * costs at once or none), 1.17.3d (an accessed agenda must be stolen unless an additional cost can't or won't be paid),
 * 7.1.6a; the trash 1.19.2, 7.1.5.
 */
import { describe, expect, it } from 'vitest';
import '../src/ai'; // the walk's gathering is registered by src/ai/corp/hold.ts
import { GameState, actingSide, activePrompt, createCardInstance, executeAction, getLegalActions } from '../src/core';
import { accessSteal, serverValue, type BreachPurse } from '../src/ai/runs';
import { installCorpForTest, newGame, startRunnerTurn } from './helpers';
import { inDecision } from './helpers/pricing';

const MAGISTRATE = '36048'; // Magistrate Revontulet: an additional 3 credits to steal any agenda
const MELIES = '36026'; // Méliès City Luxury Line: an additional click to steal this agenda
const OFFWORLD = '30067'; // Offworld Office, 2 points, no steal cost
const FUJII = '34040'; // Fujii Asset Retrieval, 3 points: 2 net damage when stolen
const REGOLITH = '30071'; // Regolith Mining License: trash 3
const BANGUN = '35068'; // BANGUN: accessing a faceup installed agenda, 2 meat damage and a tag

/** A Runner turn on a bare board: no rig, the given credits and clicks. */
function bare(credits: number, clicks = 4): GameState {
  const s = newGame(5);
  s.stops = { corp: 'ai', runner: 'ai' };
  startRunnerTurn(s);
  s.turnNumber = 7;
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.credits = credits;
  s.runner.clicks = clicks;
  return s;
}
const purse = (pool: number, clicks: number): BreachPurse => ({ pool, runOnly: 0, fund: 0, clicks, keptRates: [] });
const value = (s: GameState, server: string, p?: BreachPurse) => inDecision(s, 'runner', () => serverValue(s, server, 0, undefined, false, p ? { purse: p } : undefined));

/** Runs `server` by hand (every window passed, every prompt's first answer) until the run is over. */
function runOnce(s: GameState, server: string): GameState {
  s = executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: server });
  for (let i = 0; i < 60 && s.activeRun; i++) {
    const p = activePrompt(s);
    const legal = getLegalActions(s, actingSide(s)!);
    const a = p ? legal.find(x => x.type === 'RESOLVE_PROMPT')! : legal.find(x => (x.type === 'PASS' && !(x as { restOfRun?: boolean }).restOfRun) || x.type === 'CONTINUE_RUN')!;
    s = executeAction(s, a);
  }
  return s;
}

describe('R-205: a known HQ or R&D agenda is priced with its additional cost to steal (rules 1.16.10a-b)', () => {
  /** Magistrate rezzed; Offworld Office alone in HQ (or on top of R&D); the Runner accessed it once and could not pay. */
  function known(zone: 'hq' | 'rd', credits: number): GameState {
    let s = bare(2);
    installCorpForTest(s, MAGISTRATE, 'remote-1', true);
    const agenda = createCardInstance(s, OFFWORLD);
    if (zone === 'hq') {
      s.corp.rd.push(...s.corp.hq);
      s.corp.hq = [agenda];
    } else s.corp.rd.unshift(agenda);
    s = runOnce(s, zone);
    s.runsThisTurn = [];
    s.runner.credits = credits;
    return s;
  }

  it('setup: the agenda stayed where it was, unstolen', () => {
    for (const zone of ['hq', 'rd'] as const) {
      const s = known(zone, 2);
      expect(s.runner.score).toBe(0);
      expect((zone === 'hq' ? s.corp.hq : s.corp.rd)[0].cardCode).toBe(OFFWORLD);
    }
  });

  it('at 2 credits (Magistrate asks 3) the known agenda is worth nothing', () => {
    expect(value(known('hq', 2), 'hq')).toBeCloseTo(0, 9);
    expect(value(known('rd', 2), 'rd')).toBeCloseTo(0, 9);
  });

  it('twin: at 6 credits it is worth its steal less the 3 credits', () => {
    const rich = value(known('rd', 6), 'rd');
    expect(rich).toBeGreaterThan(0);
    // the same board with no Magistrate is worth more by the tax
    const free = known('rd', 6);
    free.corp.servers['remote-1'].root = [];
    expect(value(free, 'rd')).toBeGreaterThan(rich);
  });
});

describe('R-154: an unseen agenda prices each possible agenda\'s own additional cost (Méliès City Luxury Line\'s click)', () => {
  /** R&D holds a Méliès City Luxury Line (or not), unseen. */
  function rd(melies: boolean): GameState {
    const s = bare(5);
    if (melies) s.corp.rd.push(createCardInstance(s, MELIES));
    return s;
  }

  it('with no click left at the access, the Méliès share steals nothing; with one it can', () => {
    const s = rd(true);
    expect(value(s, 'rd', purse(5, 0))).toBeLessThan(value(s, 'rd', purse(5, 1)));
  });

  it('guard: with no Méliès in the pool the clicks left do not move the price', () => {
    const s = rd(false);
    expect(value(s, 'rd', purse(5, 0))).toBeCloseTo(value(s, 'rd', purse(5, 1)), 9);
  });
});

describe('accessSteal: only a steal with an additional cost can be declined (1.16.10a, 1.17.3d; red team S3, R-155)', () => {
  /** Fujii Asset Retrieval known in a remote's root (2 net damage when stolen), a grip of 1: the steal flatlines. */
  function fujii(magistrate: boolean): { s: GameState; card: string } {
    const s = bare(4, 2);
    s.runner.stack.unshift(...s.runner.grip.splice(1));
    if (magistrate) installCorpForTest(s, MAGISTRATE, 'remote-2', true);
    const card = installCorpForTest(s, FUJII, 'remote-1');
    s.corp.servers['remote-1'].root[0].runnerKnows = true;
    return { s, card };
  }

  it('a forced steal (no additional cost) keeps its damage: below 0', () => {
    const { s, card } = fujii(false);
    const agenda = s.corp.servers['remote-1'].root.find(c => c.instanceId === card)!;
    const r = inDecision(s, 'runner', () => accessSteal(s, 'remote-1', agenda, 5, 50, purse(4, 2)));
    expect(r.net).toBe(-45);
  });

  it('a steal with an additional cost not worth its cost and damage is declined, and the purse is not spent', () => {
    const { s, card } = fujii(true);
    const agenda = s.corp.servers['remote-1'].root.find(c => c.instanceId === card)!;
    const p = purse(4, 2);
    const r = inDecision(s, 'runner', () => accessSteal(s, 'remote-1', agenda, 5, 50, p));
    expect(r.net).toBe(0);
    expect(r.after).toBe(p);
  });

  it('R-155: a declined steal leaves the purse for a trash in the same root (Fujii under Magistrate, then Regolith)', () => {
    const { s } = fujii(true);
    installCorpForTest(s, REGOLITH, 'remote-1', true);
    s.corp.servers['remote-1'].root[1].tokens = { credit: 15 };
    const both = value(s, 'remote-1', purse(4, 2));
    const regolithAlone = value({ ...s, corp: { ...s.corp, servers: { ...s.corp.servers, 'remote-1': { ...s.corp.servers['remote-1'], root: [s.corp.servers['remote-1'].root[1]] } } } }, 'remote-1', purse(4, 2));
    expect(regolithAlone).toBeGreaterThan(0);
    expect(both).toBeCloseTo(regolithAlone, 9);
  });

  it('BANGUN hits on the access: a faceup agenda the Runner cannot pay to steal still costs the meat damage and the tag', () => {
    const s = bare(2, 2);
    s.corp.identity = { ...s.corp.identity, cardCode: BANGUN };
    installCorpForTest(s, MAGISTRATE, 'remote-2', true);
    installCorpForTest(s, OFFWORLD, 'remote-1');
    s.corp.servers['remote-1'].root[0].faceUp = true;
    expect(value(s, 'remote-1', purse(2, 2))).toBeLessThan(0);
  });
});
