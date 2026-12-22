/**
 * R-D 2a (brief netrunner-ai/runner-rework/briefs/rd-2a-trash-steal-tax.md rev 1, section 10): the trash and the steal at
 * an access on one owner each (accessPrices.ts accessTrash, accessSteal), read by the walk and by the access decision.
 * Rules (Comprehensive Rules v26.03): 1.16.10a (a forced effect's additional cost may be declined), 1.16.10b (all the
 * costs at once or none), 1.17.3d (an accessed agenda must be stolen unless an additional cost can't or won't be paid),
 * 7.1.6a; the trash 1.19.2, 7.1.5.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createAgent } from '../src/ai'; // the walk's gathering is registered by src/ai/corp/hold.ts
import { GameAction, GameState, actingSide, activePrompt, createCardInstance, executeAction, findCardAnywhere, getLegalActions } from '../src/core';
import { availableCredits } from '../src/core/engine/cardEffects';
import { serverValue } from '../src/ai/breachWorth';
import { accessSteal, accessTrash, type BreachPurse } from '../src/ai/accessPrices';
import { accessPurse, endParts, outsidePrice, type EndBoard } from '../src/ai/runner/walkWorth';
import { gatherRun } from '../src/ai/runner/walkView';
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
const value = (s: GameState, server: string, p?: BreachPurse) => inDecision(s, 'runner', () => serverValue(s, server, 0, undefined, p ? { purse: p } : undefined));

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
    const r = inDecision(s, 'runner', () => accessSteal(s, 'remote-1', agenda, 5, { price: 50, damage: 0 }, purse(4, 2)));
    expect(r.net).toBe(-45);
  });

  it('a steal with an additional cost not worth its cost and damage is declined, and the purse is not spent', () => {
    const { s, card } = fujii(true);
    const agenda = s.corp.servers['remote-1'].root.find(c => c.instanceId === card)!;
    const p = purse(4, 2);
    const r = inDecision(s, 'runner', () => accessSteal(s, 'remote-1', agenda, 5, { price: 50, damage: 0 }, p));
    expect(r.net).toBe(0);
    expect(r.after).toBe(p);
  });

  // R-D 2b folded in: a steal that wins ends the game at the checkpoint (rule 10.3.1c) before its 'when stolen' damage
  // resolves (10.3.1a), and its additional cost buys the game, so it is priced 0 where it can be paid (1.16.10b)
  it('a winning steal: no damage, its payable cost at no price; an unpayable one is still declined', () => {
    const { s, card } = fujii(true);
    const agenda = s.corp.servers['remote-1'].root.find(c => c.instanceId === card)!;
    expect(inDecision(s, 'runner', () => accessSteal(s, 'remote-1', agenda, 5, { price: 50, damage: 0 }, purse(4, 2), true)).net).toBe(5);
    expect(inDecision(s, 'runner', () => accessSteal(s, 'remote-1', agenda, 5, { price: 50, damage: 0 }, purse(2, 2), true)).net).toBe(0);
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

// ------------------------------------------------------------------------------------------------ commit 2
/** The Runner's answer at the board's open prompt (the agent's, as play asks it). */
const answer = (s: GameState) => createAgent('runner', 'normal').chooseAction(structuredClone(s)) as Extract<GameAction, { type: 'RESOLVE_PROMPT' }>;
const fixture = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/rd2a/${name}.json`, import.meta.url), 'utf8'));

/**
 * Runs `server` by hand to the first prompt `stop` accepts: every window passed, the access order picks `first` when it
 * is offered, any other prompt its first answer.
 */
function runTo(s: GameState, server: string, stop: (s: GameState) => boolean, first?: string): GameState {
  return goOn(executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: server }), stop, first);
}
/** runTo's steps on a run under way. */
function goOn(s: GameState, stop: (s: GameState) => boolean, first?: string): GameState {
  for (let i = 0; i < 60 && s.activeRun && !stop(s); i++) {
    const p = activePrompt(s);
    const legal = getLegalActions(s, actingSide(s)!);
    const pick = p?.kind === 'access_order' && first ? legal.find(x => x.type === 'RESOLVE_PROMPT' && (x.choice as { optionId?: string }).optionId === `root:${first}`) : undefined;
    s = executeAction(s, pick ?? (p ? legal.find(x => x.type === 'RESOLVE_PROMPT')! : legal.find(x => (x.type === 'PASS' && !(x as { restOfRun?: boolean }).restOfRun) || x.type === 'CONTINUE_RUN')!));
  }
  return s;
}
const trashPromptOn = (id: string) => (s: GameState) => { const p = activePrompt(s); return p?.kind === 'access_trash' && p.cardInstanceId === id; };
const stealPrompt = (s: GameState) => { const p = activePrompt(s); return p?.kind === 'effect_choice' && p.source.step === 'steal-cost'; };

describe('R-188, R-153: the access answer reads the walk\'s trash owner (accessTrash), not the margin', () => {
  it('2413 T13 (the arm tree\'s board): Phật Gioan Baotixita at 3 credits is trashed, and the walk\'s trash net agrees in sign', () => {
    const s = fixture('access-2413-t13-phat');
    const p = activePrompt(s)!;
    expect(p.kind === 'access_trash' && findCardAnywhere(s, p.cardInstanceId)?.cardCode).toBe('35051');
    const net = inDecision(s, 'runner', () => accessTrash(s, findCardAnywhere(s, (p as { cardInstanceId: string }).cardInstanceId)!, accessPurse(s))!.net);
    expect(net).toBeGreaterThan(0);
    expect(answer(s).choice).toEqual({ kind: 'access_trash', trash: true });
  });

  it('twin, 1393 T9: AMAZE Amusements (worth less than its 3 credits) is kept', () => {
    const s = fixture('access-1393-t9-amaze');
    expect(answer(s).choice).toEqual({ kind: 'access_trash', trash: false });
  });

  it('S1: of two trashes the purse pays only one, the smaller one accessed first is skipped for the bigger one', () => {
    let s = bare(3, 2);
    const small = installCorpForTest(s, REGOLITH, 'remote-1', true);
    const big = installCorpForTest(s, REGOLITH, 'remote-1', true);
    s.corp.servers['remote-1'].root[0].tokens = { credit: 9 };
    s.corp.servers['remote-1'].root[1].tokens = { credit: 15 };
    s = runTo(s, 'remote-1', trashPromptOn(small), small);
    expect(trashPromptOn(small)(s)).toBe(true);
    // both worth their 3 credits alone (Regolith Mining License with 9 and with 15 credits on it)
    const net = (id: string) => inDecision(s, 'runner', () => accessTrash(s, findCardAnywhere(s, id)!, accessPurse(s))!.net);
    expect(net(small)).toBeGreaterThan(0);
    expect(net(big)).toBeGreaterThan(net(small));
    expect(answer(s).choice).toEqual({ kind: 'access_trash', trash: false });
    // twin: with the credits for both, the small one is trashed
    let rich = bare(6, 2);
    const small2 = installCorpForTest(rich, REGOLITH, 'remote-1', true);
    installCorpForTest(rich, REGOLITH, 'remote-1', true);
    rich.corp.servers['remote-1'].root[0].tokens = { credit: 9 };
    rich.corp.servers['remote-1'].root[1].tokens = { credit: 15 };
    rich = runTo(rich, 'remote-1', trashPromptOn(small2), small2);
    expect(trashPromptOn(small2)(rich)).toBe(true);
    expect(answer(rich).choice).toEqual({ kind: 'access_trash', trash: true });
  });

  it('S1: a trash that would leave a known agenda\'s Magistrate tax unpaid is skipped; the steal is paid', () => {
    let s = bare(3, 2);
    installCorpForTest(s, MAGISTRATE, 'remote-2', true);
    const asset = installCorpForTest(s, REGOLITH, 'remote-1', true);
    installCorpForTest(s, OFFWORLD, 'remote-1');
    s.corp.servers['remote-1'].root[0].tokens = { credit: 6 };
    s.corp.servers['remote-1'].root[1].runnerKnows = true;
    s = runTo(s, 'remote-1', trashPromptOn(asset), asset);
    expect(trashPromptOn(asset)(s)).toBe(true);
    expect(answer(s).choice).toEqual({ kind: 'access_trash', trash: false });
    s = goOn(executeAction(s, answer(s)), stealPrompt);
    expect(stealPrompt(s)).toBe(true);
    expect(answer(s).choice).toEqual({ kind: 'effect_choice', optionId: 'steal' });
  });
});

describe('the steal-cost prompt reads accessSteal (1.16.10a-b)', () => {
  /** Offworld Office in remote-1 under Magistrate, run to the steal-cost prompt with `credits`. */
  function atSteal(credits: number, fujii = false): GameState {
    const s = bare(credits, 2);
    installCorpForTest(s, MAGISTRATE, 'remote-2', true);
    installCorpForTest(s, fujii ? FUJII : OFFWORLD, 'remote-1');
    if (fujii) s.runner.stack.unshift(...s.runner.grip.splice(1));
    return runTo(s, 'remote-1', stealPrompt);
  }
  it('pays Magistrate\'s 3 credits for a 2-point agenda', () => {
    const s = atSteal(5);
    expect(stealPrompt(s)).toBe(true);
    expect(answer(s).choice).toEqual({ kind: 'effect_choice', optionId: 'steal' });
  });
  it('declines it where the steal flatlines (Fujii Asset Retrieval\'s 2 net damage on a grip of 1)', () => {
    const s = atSteal(5, true);
    expect(stealPrompt(s)).toBe(true);
    expect(answer(s).choice).toEqual({ kind: 'effect_choice', optionId: 'no' });
  });
  it('twin at 4 points: the steal reaches 7 and wins before the damage (10.3.1a, c), so it pays', () => {
    const s0 = bare(5, 2);
    s0.runner.score = 4;
    installCorpForTest(s0, MAGISTRATE, 'remote-2', true);
    installCorpForTest(s0, FUJII, 'remote-1');
    s0.runner.stack.unshift(...s0.runner.grip.splice(1));
    const s = runTo(s0, 'remote-1', stealPrompt);
    expect(stealPrompt(s)).toBe(true);
    expect(answer(s).choice).toEqual({ kind: 'effect_choice', optionId: 'steal' });
  });
});

describe('M1: accessPurse is the engine\'s credits at the access', () => {
  it('on a run: the pool and the run-only credits are availableCredits, the bonus credits in the fund', () => {
    const s = structuredClone(fixture('access-2413-t13-phat'));
    s.activeRun!.bonusCredits = 2;
    const p = accessPurse(s);
    expect(p.pool + p.runOnly).toBe(availableCredits(s, 'runner'));
    expect(p.pool).toBe(s.runner.credits);
    expect(p.fund).toBeGreaterThanOrEqual(2);
    expect(p.clicks).toBe(s.runner.clicks);
    expect(p.runOnly - p.fund).toBe(p.keptRates.length);
  });
  it('an access with no run (accessOnly): the pool alone, as the engine pays there', () => {
    const s = structuredClone(fixture('access-2413-t13-phat'));
    s.activeRun!.bonusCredits = 2;
    s.activeRun!.accessOnly = true;
    const p = accessPurse(s);
    expect(p).toEqual({ pool: availableCredits(s, 'runner'), runOnly: 0, fund: 0, clicks: s.runner.clicks, keptRates: [] });
    expect(p.pool).toBe(s.runner.credits);
  });
});

// ------------------------------------------------------------------------------------------------ commit 3
describe('R-204 F4, red team S4: a walk end that cannot steal or trash (BreachRest.noSteal) prices what the access does', () => {
  const URTICA = '30045'; // Urtica Cipher: 2 net damage plus 1 per advancement when accessed
  const noSteal = (s: GameState, server: string, p: BreachPurse) => inDecision(s, 'runner', () => serverValue(s, server, 0, undefined, { purse: p, noSteal: true }));

  it('a known trap in the root: below 0 (the normal end does not run into it: 0)', () => {
    const s = bare(5, 2);
    installCorpForTest(s, URTICA, 'remote-1');
    s.corp.servers['remote-1'].root[0].runnerKnows = true;
    s.corp.servers['remote-1'].root[0].advancementCounters = 1;
    expect(noSteal(s, 'remote-1', purse(5, 2))).toBeLessThan(0);
    expect(value(s, 'remote-1', purse(5, 2))).toBe(0);
  });

  it('an unseen root card: no asset term and no steal, so no gain (the normal end prices both)', () => {
    const s = bare(5, 2);
    installCorpForTest(s, OFFWORLD, 'remote-1');
    expect(noSteal(s, 'remote-1', purse(5, 2))).toBeLessThanOrEqual(0);
    expect(value(s, 'remote-1', purse(5, 2))).toBeGreaterThan(0);
  });

  it('a known agenda, a trashable asset and the centrals: worth nothing', () => {
    const s = bare(5, 2);
    installCorpForTest(s, OFFWORLD, 'remote-1');
    installCorpForTest(s, REGOLITH, 'remote-1', true);
    s.corp.servers['remote-1'].root[0].runnerKnows = true;
    s.corp.servers['remote-1'].root[1].tokens = { credit: 15 };
    expect(noSteal(s, 'remote-1', purse(5, 2))).toBe(0);
    for (const server of ['hq', 'rd', 'archives']) expect(noSteal(s, server, purse(5, 2)), server).toBeLessThanOrEqual(0);
  });

  it('the walk\'s noSteal end (endParts) into the known trap: its breach part is below 0; the plain end\'s is 0', () => {
    const s = bare(5, 4);
    installCorpForTest(s, URTICA, 'remote-1');
    s.corp.servers['remote-1'].root[0].runnerKnows = true;
    const breachOf = (noSteal: boolean) =>
      inDecision(s, 'runner', () => {
        const q = gatherRun(s, 'remote-1', {});
        if (typeof q === 'string') throw new Error(q);
        const e: EndBoard = { kind: 'breach', pool: 5, clicks: 3, fund: 0, hosted: 0, stealth: 0, programs: 0, grip: s.runner.grip.length, damage: 0, core: 0, discard: 0, tags: 0, virus: [], power: [], gone: [], bounced: [], noSteal, labels: [], corp: s.corp.credits, up: [] };
        return endParts(s, q, {}, outsidePrice(s, q, {}), 5, e).breach;
      });
    expect(breachOf(true)).toBeLessThan(0);
    expect(breachOf(false)).toBe(0);
  });

  it('BANGUN still hits on a faceup agenda the Runner cannot steal', () => {
    const s = bare(5, 2);
    s.corp.identity = { ...s.corp.identity, cardCode: BANGUN };
    installCorpForTest(s, OFFWORLD, 'remote-1');
    s.corp.servers['remote-1'].root[0].faceUp = true;
    expect(noSteal(s, 'remote-1', purse(5, 2))).toBeLessThan(0);
  });
});
