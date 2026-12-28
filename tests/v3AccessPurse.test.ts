/**
 * R-C1 V3 (brief netrunner-ai/runner-rework/briefs/rc1-v3-access-on-end-board.md rev 1, Rev 1 S2, S3, S4; red team
 * adversarial/2026-11-30-rc1-v3/findings.md probes P2 to P4): the access's trash and steal priced on the walk's purse
 * (BreachPurse, the purse branch of trashNet, stealTax and serverWorth's root loop). Each pin is red on ai-runner-w2
 * 930c961. The no-purse path (accessCredits, the fenced runScore and runRestWorth, tracker R-140) is not pinned here: it
 * stays as it is until U1c.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import '../src/ai'; // the walk's gathering is registered by src/ai/corp/hold.ts
import { GameState, createCardInstance, getCardDefinition } from '../src/core';
import { installCorpForTest, newGame, startRunnerTurn } from './helpers';
import { inDecision } from './helpers/pricing';
import { serverValue } from '../src/ai/breachWorth';
import { accessTag, type BreachPurse } from '../src/ai/accessPrices';
import { creditCost, tagCost } from '../src/ai/subroutineCosts';
import { corpCardValue } from '../src/ai/evaluate';
import { damageWorth } from '../src/ai/damageClock';
import { runLine } from '../src/ai/runner/runLine';
import { HeuristicRunnerAI } from '../src/ai';
import { tuning } from '../src/ai/synergy';

// These pins read the flat punisher read (plan.tagUseWorth off); the priced read is pinned in tests/tagUseWorth.test.ts
const tagUseWorthWas = tuning.plan.tagUseWorth;
beforeAll(() => {
  tuning.plan.tagUseWorth = false;
});
afterAll(() => {
  tuning.plan.tagUseWorth = tagUseWorthWas;
});

const PLAZA = '35062'; // Public Access Plaza: trash 2; trashed by the Runner at threat 2 or more: a tag (its runFacts)
const REGOLITH = '30071'; // Regolith Mining License: trash 3
const MANEGARM = '30042'; // Manegarm Skunkworks: trash 3
const MERCIA = '35045'; // Mercia B4LL4RD: trash 2
const MAGISTRATE = '36048'; // Magistrate Revontulet: an additional 3 credits to steal any agenda
const BANGUN = '35068'; // BANGUN: accessing a faceup installed agenda, 2 meat damage and a tag
const AGENDA = '30067'; // Offworld Office, 2 points

/** A Runner turn on a bare board: no rig, the given credits and clicks. */
function bare(credits: number, clicks = 3): GameState {
  const s = newGame(3);
  startRunnerTurn(s);
  s.turnNumber = 7;
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.credits = credits;
  s.runner.clicks = clicks;
  return s;
}
const value = (s: GameState, server: string, purse: BreachPurse) => inDecision(s, 'runner', () => serverValue(s, server, 0, undefined, { purse }));
/** `s` with only the root cards of `server` that `keep` names (the same instances). */
const onlyRoot = (s: GameState, server: string, keep: (code: string) => boolean): GameState => ({
  ...s,
  corp: { ...s.corp, servers: { ...s.corp.servers, [server]: { ...s.corp.servers[server], root: s.corp.servers[server].root.filter(c => keep(c.cardCode)) } } },
});
/** A purse with its kept credits (runOnly less the fund) each worth `rate` (BreachPurse.keptRates, R-146). */
const purse = (pool: number, clicks: number, runOnly = 0, fund = 0, rate = 0.9): BreachPurse => ({ pool, runOnly, fund, clicks, keptRates: Array<number>(Math.max(0, runOnly - fund)).fill(rate) });

describe('V3 S2: the tag after a trash and BANGUN\'s tag priced with the clicks left at the access (the run\'s click taken once)', () => {
  /** Public Access Plaza rezzed in a bare remote at threat 2, two resources (the tag can cost them), the end board's clicks. */
  function plaza(clicks: number): GameState {
    const s = bare(6, clicks);
    s.corp.score = 3;
    s.runner.score = 3;
    installCorpForTest(s, PLAZA, 'remote1', true);
    for (const code of ['30018', '30034']) {
      const r = createCardInstance(s, code);
      r.isRezzed = true;
      s.runner.rig.resources.push(r);
    }
    return s;
  }
  // Plaza's worth left (2.57) is below the tag's cheapest price (3.25, a click and 2 credits to clear it), so its trash is
  // worth 0 with the tag priced either way: the pin is on the tag the trash's net takes off (accessPrices.ts accessTag)
  it('Plaza, one click left after the run (a planning ask: no run on the board): the tag costs what it costs at the access', () => {
    const b = plaza(1);
    const cost = getCardDefinition(PLAZA).trash_cost!;
    // At the access the Runner has its one click (tagCost takes a click for a run still to start, so the access's board
    // is the end board with that click put back)
    const atAccess = { ...b, runner: { ...b.runner, credits: b.runner.credits - cost, clicks: 2 } };
    const [tag, access, twice] = inDecision(b, 'runner', () => [accessTag(b, purse(6, 1), 6 - cost), tagCost(atAccess), tagCost({ ...b, runner: { ...b.runner, credits: 6 - cost } })]);
    expect(tag).toBeCloseTo(access, 9);
    // P2's figures: 3.25 at the access, 12.20 with the run's click taken twice. Learned round 2 (pin-gate triage V): the
    // tag clock moved with the Runner's round 2 table; taken twice it is 6.76, still well over the access's 3.25. R-388:
    // Orbital Superiority in this deck left the tag clock (the damage clock's), 5.86 taken twice;
    // 6.15 with the deck's breakers priced by what they add to the rig; 6.10 with HQ and R&D at the pool's odds (R-476,
    // hiddenPool.ts zoneAgendaOdds); 4.89 at the Runner's own run averages (effectValues.ts RUNNER_PACE)
    expect(access).toBeCloseTo(3.25, 2);
    expect(twice).toBeCloseTo(4.89, 2);
    expect(twice).toBeGreaterThan(access);
  });
  it('Plaza through the walk (two clicks before the run, one left after it): the line ends with the one click the tag is priced at', () => {
    const s = plaza(2);
    // Both sides on match point: few turns are left for the Plaza to pay, so its worth stays below the tag's price
    s.corp.score = 6;
    s.runner.score = 6;
    const a = inDecision(s, 'runner', () => runLine(s, 'remote1'));
    expect(a.end?.kind).toBe('breach');
    expect(a.end?.clicks).toBe(1);
    // Never trashed: its worth less the slide is below the tag's price
    expect(a.parts?.breach).toBeCloseTo(0, 9);
  });
  it('BANGUN, a faceup agenda, one click left: the access\'s damage and tag are priced at the clicks the access has', () => {
    const b = bare(6, 1);
    b.corp.identity = { ...b.corp.identity, cardCode: BANGUN };
    for (const code of ['30018', '30034']) {
      const r = createCardInstance(b, code);
      r.isRezzed = true;
      b.runner.rig.resources.push(r);
    }
    installCorpForTest(b, AGENDA, 'remote1');
    b.corp.servers.remote1.root[0].faceUp = true;
    const plain = { ...b, corp: { ...b.corp, identity: { ...b.corp.identity, cardCode: '30035' } } };
    const p = purse(6, 1);
    const atAccess = { ...b, runner: { ...b.runner, clicks: 2 } };
    const expected = inDecision(b, 'runner', () => damageWorth(b, 2, false, b.runner.grip.length) + tagCost(atAccess));
    expect(value(plain, 'remote1', p) - value(b, 'remote1', p)).toBeCloseTo(expected, 6);
  });
});

describe('V3 S3: the payer: credits that vanish as the run ends pay first and cost nothing (rules 10.6.3a; spendCredits\' order)', () => {
  /** Regolith rezzed alone in a bare remote (trash 3, its credits loaded), the pool at 4, two clicks after the run. */
  function regolith(pool = 4): GameState {
    const s = bare(pool, 2);
    installCorpForTest(s, REGOLITH, 'remote1', true);
    s.corp.servers.remote1.root[0].tokens = { credit: 15 };
    return s;
  }
  it('P3: the fund (bad publicity, a run event\'s bonus) at 0, 2, 3 and 6 credits: the trash is cheaper as the fund pays more of it, free from 3', () => {
    const s = regolith();
    const v = [0, 2, 3, 6].map(f => value(s, 'remote1', purse(4, 2, f, f)));
    expect(v[1]).toBeGreaterThan(v[0]);
    expect(v[2]).toBeGreaterThan(v[1]);
    expect(v[3]).toBeCloseTo(v[2], 9);
    // Paid all by the fund: the card's worth, none of the pool's slide
    const card = s.corp.servers.remote1.root[0];
    expect(v[2]).toBeCloseTo(inDecision(s, 'runner', () => corpCardValue(card, s, 'runner', true)), 6);
  });
  // R-146 (ruling 2026-11-30 15:10Z, review R2): a kept credit (Methuselah, Touchstone) is priced at its card's rate
  // (keptRates, its counterWorth), never on the pool's slide; the pool pays only what the kept credits do not
  it('P3: hosted credits kept after the run (Methuselah), each at its rate: the trash costs the kept credits\' worth and the pool\'s slide on the rest', () => {
    const s = regolith();
    const card = s.corp.servers.remote1.root[0];
    const worth = inDecision(s, 'runner', () => corpCardValue(card, s, 'runner', true));
    // Regolith's trash cost 3: 2 kept at 0.9 and 1 from the pool; then 3 kept and none from the pool
    expect(value(s, 'remote1', purse(4, 2, 2, 0, 0.9))).toBeCloseTo(worth - 1.8 - inDecision(s, 'runner', () => creditCost(s, 1)), 6);
    for (const kept of [3, 6]) expect(value(s, 'remote1', purse(4, 2, kept, 0, 0.9))).toBeCloseTo(worth - 2.7, 6);
    // A kept credit at a lower rate makes the trash cheaper (the card's own rate, not the slide)
    expect(value(s, 'remote1', purse(4, 2, 3, 0, 0.5))).toBeCloseTo(worth - 1.5, 6);
  });
  it('P3: a pool of 1 with a fund of 2 is priced as the 1 credit the pool pays', () => {
    const s = regolith(1);
    const card = s.corp.servers.remote1.root[0];
    const expected = inDecision(s, 'runner', () => corpCardValue(card, s, 'runner', true) - creditCost(s, 1));
    expect(value(s, 'remote1', purse(1, 2, 2, 2))).toBeCloseTo(Math.max(0, expected), 6);
  });
});

describe('V3 S3: the O1b red team\'s run-only boards (tracker R-14l), priced by the walk as the access pays them', () => {
  /** Regolith rezzed alone in a bare remote with `hosted` credits on it, the Runner's pool, 4 clicks, the Corp's bad publicity. */
  function board(pool: number, hosted: number, bp: number): GameState {
    const s = bare(pool, 4);
    s.corp.badPublicity = bp;
    installCorpForTest(s, REGOLITH, 'remote1', true);
    s.corp.servers.remote1.root[0].tokens = { credit: hosted };
    return s;
  }
  /** The walk's breach part, and what the access pays: the card's worth less the slide of the pool's part of the trash. */
  function walked(s: GameState, poolPays: number, options = {}) {
    const a = inDecision(s, 'runner', () => runLine(s, 'remote1', options));
    expect(a.end?.kind).toBe('breach');
    const card = s.corp.servers.remote1.root[0];
    const end = { ...s, runner: { ...s.runner, credits: a.end!.pool, clicks: a.end!.clicks } };
    return { breach: a.parts!.breach, expected: inDecision(s, 'runner', () => corpCardValue(card, end, 'runner', true) - creditCost(end, poolPays)) };
  }
  it('the 8-hosted board (pool 3, 1 bad publicity; the access trashes, +1.71): the fund pays 1 at no cost, the pool 2', () => {
    const { breach, expected } = walked(board(3, 8, 1), 2);
    expect(expected).toBeGreaterThan(0);
    expect(breach).toBeCloseTo(expected, 6);
  });
  it('bp (15 hosted, pool 2, 1 bad publicity; the access trashes, +5.65): paid by the fund and the whole pool', () => {
    const { breach, expected } = walked(board(2, 15, 1), 2);
    expect(breach).toBeCloseTo(expected, 6);
  });
  it('overclock (15 hosted, the pool spent on Overclock, its 5 credits for the run; the access trashes, +9.81): free', () => {
    const { breach, expected } = walked(board(0, 15, 0), 0, { bonusCredits: 5 });
    expect(breach).toBeCloseTo(expected, 6);
  });
});

describe('V3 S4: one purse spent once over the root (the steal tax first, rule 1.17.3d; then the best trash, then what is left)', () => {
  function two(second: string, pool: number): GameState {
    const s = bare(pool, 2);
    installCorpForTest(s, REGOLITH, 'remote1', true);
    s.corp.servers.remote1.root[0].tokens = { credit: 15 };
    installCorpForTest(s, second, 'remote1', true);
    return s;
  }
  for (const [second, name] of [
    [MANEGARM, 'Manegarm'],
    [MERCIA, 'Mercia B4LL4RD'],
  ] as const)
    it(`P4: Regolith + ${name} at 3 credits: priced as the one trash the purse pays, the better of the two`, () => {
      const s = two(second, 3);
      const p = purse(3, 2);
      const alone = [REGOLITH, second].map(code => value(onlyRoot(s, 'remote1', c => c === code), 'remote1', p));
      expect(value(s, 'remote1', p)).toBeCloseTo(Math.max(...alone), 9);
    });
  it('P4: Regolith + Manegarm at 6 credits: both are paid, the second on what the first leaves', () => {
    const s = two(MANEGARM, 6);
    const alone = (code: string, pool: number) => value(onlyRoot({ ...s, runner: { ...s.runner, credits: pool } }, 'remote1', c => c === code), 'remote1', purse(pool, 2));
    const first = [REGOLITH, MANEGARM].sort((a, b) => alone(b, 6) - alone(a, 6))[0];
    const second = first === REGOLITH ? MANEGARM : REGOLITH;
    expect(value(s, 'remote1', purse(6, 2))).toBeCloseTo(alone(first, 6) + alone(second, 3), 9);
  });
  it('a faceup agenda under Magistrate Revontulet (3 credits to steal) and Regolith, pool 4: the steal tax is spent first, the trash cannot be paid', () => {
    const s = bare(4, 2);
    installCorpForTest(s, MAGISTRATE, 'remote2', true);
    installCorpForTest(s, AGENDA, 'remote1');
    s.corp.servers.remote1.root[0].faceUp = true;
    installCorpForTest(s, REGOLITH, 'remote1', true);
    s.corp.servers.remote1.root[1].tokens = { credit: 15 };
    const steal = value(onlyRoot(s, 'remote1', c => c === AGENDA), 'remote1', purse(4, 2));
    expect(steal).toBeGreaterThan(0);
    expect(value(s, 'remote1', purse(4, 2))).toBeCloseTo(steal, 9);
  });
});

describe('V3, the run-event purse (ruling 2026-11-30 07:28Z): the access holds neither the event\'s own cost nor lacks its success credits', () => {
  const BAHIA = '34030'; // Bahia Bands: play cost 2, run any server
  /** A bare board, Bahia Bands in the grip, a rezzed Regolith Mining License alone in a remote holding `held` credits. */
  function bahia(credits: number, held: number): GameState {
    const s = bare(credits);
    s.runner.grip = [createCardInstance(s, BAHIA)];
    installCorpForTest(s, REGOLITH, 'remote1', true);
    const reg = s.corp.servers.remote1.root[0];
    reg.tokens = { ...reg.tokens, credit: held };
    return s;
  }
  const playScore = (s: GameState) => {
    const id = s.runner.grip[0].instanceId;
    const ranked = inDecision(s, 'runner', () => new HeuristicRunnerAI({ planner: false }).rankMainActions(s));
    return ranked.find(r => 'cardInstanceId' in r.action && r.action.cardInstanceId === id)!.score;
  };
  // On 3 credits the play takes 2 (rule 1.16.7), so the run starts on 1 and its access cannot pay Regolith's 3: a Regolith
  // worth trashing adds nothing. Before the fix the run was asked on the pre-play pool of 3 and trashed it
  it('Bahia Bands on 3 credits: a Regolith holding 15 credits adds nothing to the play (2 of the 3 credits are spent on it)', () => {
    expect(playScore(bahia(3, 15))).toBeCloseTo(playScore(bahia(3, 0)), 9);
  });
  it('the control: on 5 credits (3 left after the play) the same Regolith is worth trashing, and the play scores higher', () => {
    expect(playScore(bahia(5, 15)) - playScore(bahia(5, 0))).toBeGreaterThan(0.25);
  });
  // Untangle U1c (named, M4): the fenced path's pin (runScore asked on the pre-play board, tracker R-140) is deleted with
  // the fenced path: no caller takes it
  // Clean Getaway's 6 credits are gained as the run becomes successful (rules 6.7.4, 6.9.5a), before the breach (6.9.5b):
  // on an empty pool its access can pay Regolith's 3. The breach part is the access plus the gain's worth (walkWorth.ts)
  it('Clean Getaway on an empty pool after its play: the access spends the 6 credits gained on success (Regolith, trash 3)', () => {
    const s = bare(0);
    installCorpForTest(s, REGOLITH, 'remote1', true);
    const reg = s.corp.servers.remote1.root[0];
    reg.tokens = { ...reg.tokens, credit: 15 };
    const a = inDecision(s, 'runner', () => runLine(s, 'remote1', { successCredits: 6 }));
    // R-D Part 5: the gain's worth is its own part (EndParts.payoff, the owner's slide from the end's pool), the breach the access alone
    const gain = inDecision(s, 'runner', () => creditCost({ ...s, runner: { ...s.runner, credits: 6 } }, 6));
    const access = value({ ...s, runner: { ...s.runner, credits: 6 } }, 'remote1', purse(6, a.end!.clicks));
    expect(access).toBeGreaterThan(1);
    expect(a.parts!.breach).toBeCloseTo(access, 9);
    expect(a.parts!.payoff).toBeCloseTo(gain, 9);
  });
});
