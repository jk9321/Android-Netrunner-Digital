import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { cardDef, createCardInstance, createInitialGameState, executeAction, type GameAction, type GameState } from '../src/core';
import { hiddenFromRunner } from '../src/core/engine/helpers';
import { deckGameSetup } from '../src/data/decks';
import { runEventOptions } from '../src/ai/prompts';
import { asSide, P, withParams } from '../src/ai/pricing';
import { K, makeTable, ROUND_0_TABLE } from '../src/ai/params';
import ROUND_1 from '../src/ai/params/round-1.json';
import { icePrice } from '../src/ai/iceCosts';
import { runRestWorth, type RunOptions } from '../src/ai/runs';
import { damageMark } from '../src/ai/damageClock';
import { flatlineWorth } from '../src/ai/valueModel';
import { type RouteOutcome, type RouteStart, unseenIcePool, unseenRoute } from '../src/ai/unseenIce';
import { runLine } from '../src/ai/runner/runLine';
import { runOutcome } from '../src/ai/runner/read';
import { gatherRun } from '../src/ai/runner/walkView';
import { type EndBoard, endParts, endWorth, outsidePrice } from '../src/ai/runner/walkWorth';
import { installCorpForTest, installIceForTest, newGame, startRunnerTurn } from './helpers';
import { inDecision } from './helpers/pricing';

/**
 * R-524: what the ice the Runner can't see does to a run (src/ai/unseenIce.ts), and every price that reads it. Rules:
 * 6.9.2c (the Corp may rez ice as it is approached), 6.9.4c (the Runner may jack out before the next ice), 1.16.1 (a cost
 * is paid in full), 9.8.7b (subroutines resolve in order), 10.4.4 (more damage than the grip flatlines), 10.2.2a (hidden
 * cards).
 */
const PALISADE = '30072', WHITESPACE = '30074', KARUNA = '30047', ANEMONE = '33043', HAMMER = '34126', LIONSMANE = '36041', SEMAK = '35054', ENVELOPMENT = '33060', ECHO = '33035', LOGJAM = '34127', SCATTER = '35042', WINCHESTER = '26125';
const CLEAVER = '30006', UNITY = '30026', BOTULUS = '30004', CREW = '34073', SMC = '26090', SIMULCHIP = '26085', ARISSANA = '34020', AGENDA = '30067', FILLER = '30075';
const OVERCLOCK = '30029', TRANSFER = '35017', AIRCHECK = '36018';
const isIce = (c: { cardCode: string }) => cardDef(c as never).type_code === 'ice';

interface Setup {
  /** The ice of remote-9, innermost first, all unseen by the Runner. */
  ice: string[];
  /** The rest of the ice the Runner hasn't seen, in R&D. */
  rest?: string[];
  corp?: number;
  credits?: number;
  grip?: number;
  programs?: string[];
  hardware?: string[];
  resources?: string[];
}
/** remote-9 with a known agenda behind unseen ice, the Corp's only ice being `ice` and `rest`. */
function position(o: Setup): GameState {
  const s = newGame(5);
  startRunnerTurn(s);
  const make = (codes: string[] = []) => codes.map(code => ({ ...createCardInstance(s, code), isRezzed: true, faceUp: true }));
  s.runner.rig = { ...s.runner.rig, programs: make(o.programs), hardware: make(o.hardware), resources: make(o.resources) };
  s.runner.credits = o.credits ?? 5;
  while (s.runner.grip.length < (o.grip ?? 5)) s.runner.grip.push(s.runner.stack.pop()!);
  s.runner.grip = s.runner.grip.slice(0, o.grip ?? 5);
  s.corp.credits = o.corp ?? 10;
  s.corp.rd = [...s.corp.rd.filter(c => !isIce(c)), ...(o.rest ?? []).map(code => createCardInstance(s, code))];
  s.corp.hq = [...s.corp.hq.filter(c => !isIce(c)), createCardInstance(s, FILLER)].filter(c => !isIce(c));
  if (!s.corp.hq.length) s.corp.hq.push(s.corp.rd.find(c => !isIce(c))!);
  for (const code of o.ice) installIceForTest(s, code, 'remote-9', false);
  const id = installCorpForTest(s, AGENDA, 'remote-9');
  s.corp.servers['remote-9'].root.find(c => c.instanceId === id)!.runnerKnows = true;
  s.id = `r524-${JSON.stringify(o)}`;
  return s;
}
const runner = <T>(s: GameState, f: () => T): T => asSide('runner', () => inDecision(s, 'runner', f));
const outerFirst = (s: GameState, server = 'remote-9') => [...s.corp.servers[server].ice].reverse().filter(hiddenFromRunner);
const start = (s: GameState): RouteStart => ({ corp: s.corp.credits, left: s.runner.credits, grip: s.runner.grip.length });
const route = (s: GameState, at: Partial<RouteStart> = {}, server?: string) => runner(s, () => unseenRoute(s, outerFirst(s, server), { ...start(s), ...at }));
const chance = (r: readonly RouteOutcome[]) => r.reduce((n, o) => n + (o.in ? o.p : 0), 0);
const shape = (r: readonly RouteOutcome[]) => r.map(o => [+o.p.toFixed(4), o.in, o.credits, o.damage, o.dead]).sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
const fixture = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/r524/${name}.json`, import.meta.url), 'utf8')).state;
/** The parts of one end of a run on remote-9 as asked, with `change` put on it. */
function partsOf(s: GameState, change: Partial<EndBoard>, options: RunOptions = {}) {
  const q = gatherRun(s, 'remote-9', options);
  if (typeof q === 'string') throw new Error(q);
  const f = q.first;
  const end: EndBoard = { kind: 'breach', pool: q.pool, clicks: q.clicks, fund: f.fund, hosted: f.hosted, stealth: f.stealth, programs: f.programs, grip: f.grip, damage: 0, core: 0, discard: 0, tags: f.tags, virus: f.virus, power: f.power, gone: [], bounced: [], noSteal: false, labels: [], corp: f.corp, up: [], ...change };
  const outside = outsidePrice(s, q, options);
  return { q, end, outside, parts: endParts(s, q, options, outside, q.pool, end), worth: endWorth(s, q, options, outside, q.pool, end) };
}

describe('the ways unseen ice can end', () => {
  it('one ice from a list of three: one stops, one is broken, one the Corp cannot pay for (6.9.2c)', () => {
    // Cleaver (3 strength, 1 credit) breaks Palisade: strength 2, and 4 as it protects a remote, is one boost (2) and one break. Whitespace takes the 3 credits it can and ends the run on 6 or less. Lionsmane's rez is 6
    const s = position({ ice: [PALISADE], rest: [WHITESPACE, LIONSMANE], corp: 5, credits: 5, programs: [CLEAVER] });
    const palisade = runner(s, () => icePrice(s, { ...s.corp.servers['remote-9'].ice[0], isRezzed: true })).credits;
    expect(palisade).toBe(3);
    expect(shape(route(s))).toEqual([[0.3333, false, 0, 0, false], [0.3333, true, 0, 0, false], [0.3333, true, palisade, 0, false]]);
  });

  it('two ice, the Corp can pay for one: it lets the breakable one pass to keep its credits for the one that stops', () => {
    // Whitespace (rez 2) stops this Runner, Palisade (rez 3) costs it credits; the Corp holds 3
    const s = position({ ice: [PALISADE, WHITESPACE], corp: 3, credits: 6, programs: [CLEAVER] });
    const one = position({ ice: [PALISADE], rest: [WHITESPACE], corp: 3, credits: 6, programs: [CLEAVER] });
    expect(chance(route(one))).toBeCloseTo(0.5, 9);
    // Outer Whitespace (1/2): stopped. Outer Palisade: the Corp keeps its 3, so the inner one is met at the same odds
    const out = route(s);
    expect(chance(out)).toBeCloseTo(0.25, 9);
    // Rezzing the outer Palisade whenever it can would leave the inner ice free and the chance at 1/2
    expect(out.filter(o => o.in).every(o => o.credits > 0)).toBe(true);
  });

  it('an ice that places counters on itself as it is rezzed is met with them (Envelopment 4, Echo 1, Logjam at least 1)', () => {
    // Without its counters Envelopment has only "Trash this ice.", and Echo no subroutine at all
    for (const code of [ENVELOPMENT, ECHO]) expect(shape(route(position({ ice: [code], corp: 10, credits: 5 }))), code).toEqual([[1, false, 0, 0, false]]);
    // Cleaver breaks all five subroutines, at the price of the ice standing there with its counters
    const s = position({ ice: [ENVELOPMENT], corp: 10, credits: 12, programs: [CLEAVER] });
    const full = runner(s, () => icePrice(s, { ...s.corp.servers['remote-9'].ice[0], instanceId: 'e', isRezzed: true, tokens: { power: 4 } })).credits;
    expect(full).toBeGreaterThan(3);
    expect(shape(route(s))).toEqual([[1, true, full, 0, false]]);
    expect(chance(route(s, { left: full - 1 }))).toBe(0);
    // Logjam's strength is its counters: 0 with none
    const l = position({ ice: [LOGJAM], corp: 10, credits: 10, programs: [CLEAVER] });
    const up = { ...l.corp.servers['remote-9'].ice[0], instanceId: 'l', isRezzed: true };
    expect(route(l)[0].credits).toBe(runner(l, () => icePrice(l, { ...up, advancementCounters: 1 })).credits);
  });

  it('an ice whose own text reads the server it protects is met as it stands there (Palisade, Scatter Field, Winchester)', () => {
    const met = (code: string, credits: number, more: Partial<Setup> = {}, server = 'remote-9') => {
      const s = position({ ice: server === 'hq' ? [] : [code], corp: 20, credits, ...more });
      if (server === 'hq') installIceForTest(s, code, 'hq', false);
      return chance(route(s, {}, server));
    };
    // Unity (strength 1; 1 credit a break, 1 for +1) against Scatter Field: strength 0, and 4 as the only ice there, is three boosts and two breaks
    expect(met(SCATTER, 2, { programs: [UNITY] })).toBe(0);
    expect(met(SCATTER, 5, { programs: [UNITY] })).toBe(1);
    // Winchester's third subroutine, a trace that ends the run, is there only while it protects HQ
    expect(met(WINCHESTER, 0)).toBe(1);
    expect(met(WINCHESTER, 0, {}, 'hq')).toBe(0);
  });

  it('stopped at the outer ice: nothing is paid for the inner one, and what the outer one took is kept', () => {
    const s = position({ ice: [WHITESPACE, WHITESPACE], corp: 10, credits: 5 });
    expect(shape(route(s))).toEqual([[1, false, 0, 0, false]]);
    const t = position({ ice: [KARUNA, KARUNA], corp: 10, credits: 0, grip: 5 });
    // 4 net each: the second is no way past on 1 card, so the Runner jacks out of the first after its 2 (Karunā: "may jack out")
    expect(shape(route(t))).toEqual([[1, false, 0, 2, false]]);
  });

  it("Anemone's rez damage lands before the way past is chosen, and is the damage of the outcome once", () => {
    const s = position({ ice: [ANEMONE], corp: 10, credits: 0, grip: 5 });
    expect(shape(route(s))).toEqual([[1, true, 0, 3, false]]);
    // On 2 cards the 2 of the rez leave none for its subroutine (10.4.4): no way past, and the subroutine is forced
    expect(shape(route(s, { grip: 2 }))).toEqual([[1, false, 0, 3, true]]);
  });

  it('the price of the damage is not in `harm`: tanked (Anemone) and part broken under a break limit (Hammer)', () => {
    const s = position({ ice: [ANEMONE], corp: 10, credits: 0 });
    expect(route(s)[0].harm).toBeCloseTo(0, 9);
    runner(s, () => {
      const { parts } = partsOf(s, {});
      expect(parts.outside).toBeCloseTo(damageMark(s, 3, s.runner.clicks - 1, 0, 'remote-9'), 6);
    });
    // Hammer gives a tag and trashes: no damage, so all of its value is harm
    const h = position({ ice: [HAMMER], corp: 10, credits: 10 });
    const rezzed = { ...h.corp.servers['remote-9'].ice[0], instanceId: 'h', isRezzed: true };
    runner(h, () => expect(route(h)[0].harm).toBeCloseTo(icePrice(h, rezzed).value, 6));
  });

  it('damage the Runner can refuse by ending the run is no death: Lionsmane and Semak-samun over the hand (9.8.7b, 10.4.4)', () => {
    // Semak-samun: "End the run unless the Runner suffers 3 net damage"
    expect(shape(route(position({ ice: [SEMAK], corp: 10, credits: 0, grip: 2 })))).toEqual([[1, false, 0, 0, false]]);
    // Lionsmane: 2 net, 2 net unless it pays 3, 2 net unless it jacks out. Three cards and 8 credits: it takes the 2 and jacks out
    expect(shape(route(position({ ice: [LIONSMANE], corp: 10, credits: 8, grip: 3 })))).toEqual([[1, false, 0, 2, false]]);
    // The recorded board (HQ, one unseen ice, the Corp at 9, three cards): no way of it is a death by Lionsmane
    const s = fixture('17001647-5');
    const only = { ...s, corp: { ...s.corp, rd: s.corp.rd.filter(c => !isIce(c)), hq: s.corp.hq.filter(c => !isIce(c)) } };
    expect(route(only, {}, 'hq').some(o => o.dead)).toBe(false);
  });
});

describe('more credits (test 7)', () => {
  it("more for the Runner never lower the chance, more for the Corp never raise it, at one to three unseen ice", () => {
    const boards = readdirSync(new URL('./fixtures/r524', import.meta.url)).map(f => fixture(f.replace('.json', '')));
    let asked = 0;
    for (const s of boards) {
      const server = Object.values(s.corp.servers).find(v => v.ice.some(hiddenFromRunner));
      const one = server!.ice.find(hiddenFromRunner)!;
      for (let n = 1; n <= 3; n++) {
        const ices = Array.from({ length: n }, () => one);
        const at = (o: Partial<RouteStart>) => runner(s, () => chance(unseenRoute(s, ices, { ...start(s), ...o })));
        for (const corp of [2, 5, 9]) {
          const by = [0, 1, 2, 3, 4, 5, 6, 8, 10, 14, 20].map(left => at({ corp, left }));
          by.forEach((c, i) => expect(c, `${s.id} ${n} ice, the Corp at ${corp}`).toBeGreaterThanOrEqual((by[i - 1] ?? 0) - 1e-9));
          asked += by.length;
        }
        for (const left of [0, 4, 9]) {
          const by = [0, 1, 2, 3, 4, 5, 6, 8, 10, 14, 20].map(corp => at({ corp, left }));
          by.forEach((c, i) => expect(c, `${s.id} ${n} ice, the Runner at ${left}`).toBeLessThanOrEqual((by[i - 1] ?? 1) + 1e-9));
          asked += by.length;
        }
      }
    }
    expect(asked).toBeGreaterThan(900);
  });
});

describe('the Runner\'s own answers', () => {
  const alone = (s: GameState) => chance(route({ ...s, id: `${s.id}-bare`, runner: { ...s.runner, rig: { ...s.runner.rig, programs: [], hardware: [], resources: [] } } }));
  it('a trojan on the unseen ice breaks it (Botulus)', () => {
    const s = position({ ice: [PALISADE], corp: 10, credits: 0, programs: [BOTULUS] });
    expect(alone(s)).toBe(0);
    const botulus = s.runner.rig.programs[0];
    s.runner.rig.programs = [{ ...botulus, hostedOnId: s.corp.servers['remote-9'].ice[0].instanceId, tokens: { virus: 1 } }];
    expect(shape(route({ ...s, id: `${s.id}-hosted` }))).toEqual([[1, true, 0, 0, false]]);
    // Hosted on another ice it opens nothing here
    expect(chance(route({ ...s, id: `${s.id}-away`, runner: { ...s.runner, rig: { ...s.runner.rig, programs: [{ ...s.runner.rig.programs[0], hostedOnId: 'inst-0' }] } } }))).toBe(0);
  });
  it('Arruaceiras Crew opens one unseen ice, not two', () => {
    const one = position({ ice: [WHITESPACE], corp: 10, credits: 4, resources: [CREW] });
    expect(alone(one)).toBe(0);
    expect(chance(route(one))).toBe(1);
    expect(chance(route(one, { spent: [one.runner.rig.resources[0].instanceId] }))).toBe(0);
    expect(chance(route(position({ ice: [WHITESPACE, WHITESPACE], corp: 10, credits: 4, resources: [CREW] })))).toBe(0);
  });
  it("the ice the crew trashes is the Corp's loss at the price the walk gives a known one", () => {
    const s = position({ ice: [WHITESPACE], corp: 10, credits: 4, resources: [CREW] });
    const known = structuredClone(s);
    known.id = `${s.id}-known`;
    Object.assign(known.corp.servers['remote-9'].ice[0], { isRezzed: true, runnerKnows: true });
    const walked = runner(known, () => runLine(known, 'remote-9')).parts!;
    expect(walked.corpLoss).toBeGreaterThan(0);
    runner(s, () => {
      const { parts, q } = partsOf(s, {});
      expect(parts.unseenLoss).toBeCloseTo(walked.corpLoss, 9);
      expect(parts.corpLoss).toBe(0);
      // The crew spent already: no way past and no gain
      expect(partsOf(s, { gone: [q.rig.findIndex(c => c.cardCode === CREW)] }).parts).toMatchObject({ chance: 0, unseenLoss: 0 });
    });
  });
  it('a kept search card opens one unseen ice each: Self-modifying Code from the stack, Simulchip from the heap', () => {
    const smc = (ice: string[], credits: number, n = 1) => {
      const s = position({ ice, corp: 20, credits, programs: Array<string>(n).fill(SMC) });
      s.runner.stack = [createCardInstance(s, CLEAVER), createCardInstance(s, CLEAVER), ...s.runner.stack];
      return s;
    };
    expect(chance(route(smc([PALISADE], 12)))).toBe(1);
    const used = smc([PALISADE], 12);
    expect(chance(route(used, { spent: [used.runner.rig.programs[0].instanceId] }))).toBe(0);
    expect(chance(route(smc([PALISADE, PALISADE], 30)))).toBe(0);
    expect(chance(route(smc([PALISADE, PALISADE], 30, 2)))).toBe(1);
    const chip = position({ ice: [PALISADE], corp: 20, credits: 8, hardware: [SIMULCHIP], programs: [UNITY] });
    chip.runner.heap = [createCardInstance(chip, CLEAVER)];
    expect(chance(route(chip))).toBe(1);
  });
  it('Arissana with a trojan in hand installs it at one unseen ice', () => {
    const s = position({ ice: [PALISADE], corp: 10, credits: 5 });
    s.runner.grip = [createCardInstance(s, BOTULUS), ...s.runner.grip.slice(1)];
    const arissana = { ...createCardInstance(s, ARISSANA), isRezzed: true, faceUp: true };
    expect(chance(route(s))).toBe(0);
    const as = { ...s, id: `${s.id}-arissana`, runner: { ...s.runner, identity: arissana } };
    expect(chance(route(as))).toBe(1);
    expect(chance(route(as, { spent: ['grip'] }))).toBe(0);
  });
  it('on a recorded board (17002152, turn 13, R&D behind one unseen ice) the crew raises the chance', () => {
    const s = fixture('17002152-13');
    const resources = s.runner.rig.resources.filter(c => c.cardCode !== CREW);
    expect(resources.length).toBeLessThan(s.runner.rig.resources.length);
    const without = { ...s, id: `${s.id}-without`, runner: { ...s.runner, rig: { ...s.runner.rig, resources } } };
    expect(chance(route(s, {}, 'rd'))).toBeGreaterThan(chance(route(without, {}, 'rd')) + 0.05);
  });
});

describe('hidden cards (10.2.2a)', () => {
  it('each unseen ice swapped for another unseen ice of the list: every worth, end and rest of a run the same to the last digit', () => {
    let swaps = 0;
    let hosts = 0;
    for (const f of readdirSync(new URL('./fixtures/r524', import.meta.url))) {
      const s = fixture(f.replace('.json', ''));
      const known = new Set((JSON.stringify([s.corp.knownToRunner, s.corp.rdKnownToRunner, s.corp.archKnownToRunner]).match(/inst-\d+/g) ?? []) as string[]);
      const read = (b: GameState) => Object.values(b.corp.servers).filter(v => v.ice.some(hiddenFromRunner)).map(v => {
        const a = runner(b, () => runLine(b, v.id));
        const begun = executeAction(b, { type: 'INITIATE_RUN', player: 'runner', targetServerId: v.id });
        return [v.id, a.worth, a.line, a.parts, begun.activeRun ? runner(begun, () => runRestWorth(begun)) : null];
      });
      const was = read(s);
      const codes = new Set(runner(s, () => unseenIcePool(s)).map(c => c.cardCode));
      for (const code of codes) {
        const b = structuredClone(s);
        let done = 0;
        for (const v of Object.values(b.corp.servers))
          for (const ice of v.ice) {
            const other = [...b.corp.hq, ...b.corp.rd].find(c => c.cardCode === code && !known.has(c.instanceId));
            if (!hiddenFromRunner(ice) || ice.cardCode === code || !other) continue;
            // 17001646 turn 6: a trojan sits on a facedown ice of HQ, so its cards are read on the board turned up
            if (s.runner.rig.programs.some(p => p.hostedOnId === ice.instanceId)) hosts++;
            [ice.cardCode, other.cardCode] = [other.cardCode, ice.cardCode];
            done++;
          }
        if (!done) continue;
        expect(read(b), `${f} ${code}`).toEqual(was);
        swaps += done;
      }
    }
    expect(swaps).toBeGreaterThan(20);
    expect(hosts).toBeGreaterThan(3);
  }, 120_000);
});

describe('what a run is worth behind unseen ice', () => {
  const stopOrPay = (o: Partial<Setup> = {}) => position({ ice: [PALISADE], rest: [WHITESPACE], corp: 10, credits: 6, programs: [CLEAVER], ...o });

  it('the breach is the sum over the ways in, each at the credits and the grip it leaves', () => {
    const s = stopOrPay();
    runner(s, () => {
      const { q, end, outside, parts } = partsOf(s, {});
      const ways = unseenRoute(s, outside.unknown, start(s));
      expect(parts.chance).toBeCloseTo(0.5, 9);
      const want = ways.filter(o => o.in).reduce((n, o) => n + o.p * endParts(s, q, {}, { ...outside, unknown: [] }, q.pool, { ...end, pool: end.pool - o.credits, grip: end.grip - o.damage }).breach, 0);
      expect(parts.breach).toBeCloseTo(want, 9);
    });
  });

  it('a flatline behind unseen ice is the game lost, also once the line installed a card of the grip (10.4.4)', () => {
    // Three cards lost on the way and one left, the fifth installed at an ice or discarded: Karunā's first 2 net damage is over it
    const s = position({ ice: [KARUNA], corp: 10, credits: 0 });
    runner(s, () => {
      const dead = (change: Partial<EndBoard>) => partsOf(s, { damage: 3, ...change }).parts;
      const whole = flatlineWorth(s) - damageMark(s, 3, partsOf(s, {}).end.clicks, 0, 'remote-9');
      expect(dead({ grip: 1 })).toMatchObject({ chance: 0, outside: expect.closeTo(whole, 9) as number });
      expect(dead({ grip: 1, gripAt: 'elsewhere' })).toMatchObject({ chance: 0, outside: expect.closeTo(whole, 9) as number });
    });
  });

  it('no unseen ice met: the parts are the known line\'s, nothing outside it', () => {
    const s = stopOrPay({ ice: [] });
    runner(s, () => expect(partsOf(s, {}).parts).toMatchObject({ outside: 0, chance: 1, unpaid: 0 }));
  });

  it('a jack-out pays for the unseen ice it met and no other (6.9.4c)', () => {
    // Nine cards take both Karunā (4 net each), and the root is empty: past the first there is nothing to go on for
    const s = position({ ice: [KARUNA, KARUNA], corp: 10, credits: 0, grip: 9 });
    s.corp.servers['remote-9'].root = [];
    runner(s, () => {
      const [outer] = outerFirst(s);
      const met = (n: number) => partsOf(s, { kind: 'jack', ...(n < 2 ? { unmet: 2 - n } : {}) }).parts.outside;
      expect(met(0)).toBe(0);
      expect(met(1)).toBeGreaterThan(0);
      expect(met(2)).toBeGreaterThan(met(1));
      // The walk hands the end its place: planned, the run can't jack out before its first ice, so it pays for that one
      const a = runLine(s, 'remote-9');
      expect(a.end).toMatchObject({ kind: 'jack', unmet: 1 });
      expect(a.line.at(-1)).toMatchObject({ kind: 'jack', after: outer.instanceId });
    });
    // The recorded board with three unseen ice on R&D: its jack-out, once past the outer one, pays for nothing ahead
    const b = fixture('17000908-20');
    runner(b, () => {
      const [outer] = outerFirst(b, 'rd');
      const passed: GameState = { ...b, id: `${b.id}-passed`, corp: { ...b.corp, servers: { ...b.corp.servers, rd: { ...b.corp.servers.rd, ice: b.corp.servers.rd.ice.filter(c => c !== outer) } } } };
      const run = executeAction(passed, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'rd' });
      const q = gatherRun(run, 'rd');
      if (typeof q === 'string') throw new Error(q);
      expect(q.unrezzed).toHaveLength(2);
    });
  });

  it('run-only credits pay for unseen ice, planned and under way: the same purse and chance (10.6.2)', () => {
    // Bad publicity 3, no pool: the plan's fund is the run's
    const s = position({ ice: [PALISADE], corp: 10, credits: 0, programs: [CLEAVER] });
    s.corp.badPublicity = 4;
    runner(s, () => expect(partsOf(s, {}).parts.chance).toBe(1));
    const run = executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'remote-9' });
    runner(run, () => expect(partsOf(run, {}).parts.chance).toBe(1));
    runner(run, () => expect(runRestWorth(run)).toBeGreaterThan(0));
    // What the fund pays costs nothing (it goes back as the run ends, 10.6.3a)
    runner(s, () => expect(partsOf(s, {}).parts.outside).toBeCloseTo(0, 9));
    // The recorded board, R&D behind one unseen ice with an empty pool: plan and approach agree
    const b = fixture('17000118-11');
    const begun = executeAction(b, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'rd' });
    const purse = (x: GameState) => runner(x, () => {
      const q = gatherRun(x, 'rd');
      if (typeof q === 'string') throw new Error(q);
      return q.pool + q.first.fund + q.first.hosted + q.first.stealth;
    });
    expect(purse(begun)).toBe(purse(b));
  });

  it("Overclock's credits pay for unseen ice (playtest #144, turn 16, R&D behind two unseen ice)", () => {
    const r = JSON.parse(readFileSync('tests/fixtures/human-games/report-144.json', 'utf8'));
    let s: GameState = { ...createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck)), stops: r.startStops };
    for (const m of r.moves as GameAction[]) {
      if (s.turnNumber === 16 && s.activePlayer === 'runner' && s.runner.clicks > 0 && !s.pendingPrompts.length && !s.turnStep) break;
      s = executeAction(s, m);
    }
    expect(outerFirst(s, 'rd')).toHaveLength(2);
    const parts = (options: RunOptions) => runner(s, () => {
      const q = gatherRun(s, 'rd', options);
      if (typeof q === 'string') throw new Error(q);
      const a = runLine(s, 'rd', options, { worth: e => (e.kind === 'breach' ? 1 : 0) });
      return endParts(s, q, options, outsidePrice(s, q, options), q.pool, a.end!);
    });
    const plain = parts({});
    const with5 = parts(runner(s, () => runEventOptions(OVERCLOCK, s, 'rd')));
    expect(with5.chance).toBeGreaterThanOrEqual(plain.chance);
    expect(with5.outside).toBeLessThan(plain.outside - 0.5);
  });

  it("under Aircheck's lock the pool pays for no unseen ice", () => {
    const s = position({ ice: [PALISADE], corp: 10, credits: 9, programs: [CLEAVER] });
    runner(s, () => {
      expect(partsOf(s, {}).parts.chance).toBe(1);
      expect(partsOf(s, {}, { poolLocked: true }).parts.chance).toBe(0);
      expect(runEventOptions(AIRCHECK, s, 'remote-9').poolLocked).toBe(true);
    });
  });

  it("Transfer of Wealth: the credits come at the chance to get in, and the board after the run holds them once", () => {
    const s = stopOrPay({ credits: 8 });
    runner(s, () => {
      const options = runEventOptions(TRANSFER, s, 'remote-9');
      const got = partsOf(s, {}, options);
      expect(got.parts.payoff).toBeGreaterThan(0);
      expect(got.parts.unpaid).toBeCloseTo(got.parts.payoff, 9);
      const held = got.worth - partsOf(s, {}, { ...options, successTake: undefined }).worth;
      // The breach reads the richer purse too, so the difference is at least the credits' own part
      expect(held).toBeGreaterThanOrEqual(got.parts.chance * got.parts.payoff * (1 - got.parts.win) - 1e-6);
      expect(held).toBeLessThan(got.parts.payoff);
      const a = runLine(s, 'remote-9', options);
      const out = runOutcome(s, 'remote-9', options)!;
      expect(a.end?.kind).toBe('breach');
      expect(out.after.runner.credits).toBe(a.end!.pool + 2 * Math.min(3, a.end!.corp));
      // Given back in full: the board shows them all, so the worth keeps the loss at 1 - chance
      const p = a.parts!;
      expect(out.worth).toBeCloseTo(a.worth + p.money + p.damage + p.tags + p.counters + p.lostCards + p.corpMoney - p.corpLoss - (1 - p.win) * p.payoff, 6);
    });
  });

  it('credits a run card pays on every end stay whole (Raindrops Cut Stone, 6.9.6)', () => {
    const s = stopOrPay();
    runner(s, () => {
      const p = partsOf(s, {}, { endCredits: 3 }).parts;
      expect(p.payoff).toBeGreaterThan(0);
      expect(p.unpaid).toBe(0);
      const both = partsOf(s, {}, { endCredits: 3, successCredits: 2 }).parts;
      expect(both.unpaid).toBeGreaterThan(0);
      expect(both.unpaid).toBeLessThan(both.payoff);
    });
  });

  it('Tread Lightly: 3 more on every rez, no share of anything', () => {
    // The Corp at 5 pays for Palisade (3), not for Palisade at 6
    const s = position({ ice: [PALISADE], corp: 5, credits: 0 });
    expect(chance(route(s))).toBe(0);
    expect(shape(route(s, { tax: 3 }))).toEqual([[1, true, 0, 0, false]]);
    expect(chance(route(s, { tax: 2 }))).toBe(0);
    runner(s, () => expect(partsOf(s, {}, { rezTax: 3 }).parts).toMatchObject({ chance: 1, outside: 0 }));
  });

  it('the winning steal is certain only where getting in is', () => {
    const at = (rest: string[]) => {
      const s = position({ ice: [PALISADE], rest, corp: 10, credits: 8, programs: [CLEAVER] });
      s.runner.score = 6;
      return runner(s, () => partsOf(s, {}).parts);
    };
    expect(at([])).toMatchObject({ chance: 1, win: 1, sure: true });
    const maybe = at([WHITESPACE]);
    expect(maybe.chance).toBeLessThan(1);
    expect(maybe.win).toBeCloseTo(maybe.chance, 9);
    expect(maybe.sure).toBe(false);
  });

  it('what the unseen ice takes stays in the worth: the board after the run shows none of it', () => {
    const s = position({ ice: [PALISADE], corp: 10, credits: 8, programs: [CLEAVER] });
    runner(s, () => {
      const a = runLine(s, 'remote-9');
      const out = runOutcome(s, 'remote-9')!;
      const p = a.parts!;
      expect(p.outside).toBeGreaterThan(0);
      expect(out.after.runner.credits).toBe(s.runner.credits);
      expect(out.worth).toBeCloseTo(p.breach - (1 - p.win) * p.clicks - p.outside, 6);
    });
  });

  it('match point: the one run through unseen ice is worth making at a chance of .1 to .4, and of two the likelier one', () => {
    const at = (rest: string[]) => {
      const s = position({ ice: [PALISADE], rest, corp: 10, credits: 5, programs: [CLEAVER] });
      s.runner.score = 6;
      s.corp.score = 6;
      return runner(s, () => runLine(s, 'remote-9'));
    };
    const one = at(Array<string>(4).fill(WHITESPACE)), better = at(Array<string>(2).fill(WHITESPACE));
    expect(one.parts!.chance).toBeCloseTo(0.2, 9);
    expect(better.parts!.chance).toBeCloseTo(1 / 3, 9);
    expect(one.end!.kind).toBe('breach');
    expect(one.worth).toBeGreaterThan(0);
    expect(better.worth).toBeGreaterThan(one.worth);
  });
});

describe('one number for a run, another for the board', () => {
  it('no run is priced by what an unseen ice is worth standing on the board (unknownIceCreditsRich, unknownIceCreditsBroke)', () => {
    const s = fixture('17000908-20');
    const at = (n: number) => withParams({ corp: ROUND_0_TABLE, runner: makeTable({ ...(ROUND_1.runner as Record<string, number>), unknownIceCreditsRich: n, unknownIceCreditsBroke: n }) }, () => {
      const b = structuredClone(s);
      const run = executeAction(b, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'rd' });
      const ice = b.corp.servers.rd.ice.find(hiddenFromRunner)!;
      return { read: runner(b, () => P(K.unknownIceCreditsRich)), board: runner(b, () => icePrice(b, ice).credits), run: runner(run, () => runRestWorth(run)), ways: runner(b, () => shape(unseenRoute(b, outerFirst(b, 'rd'), start(b)))) };
    });
    const low = at(1), high = at(5);
    expect([low.read, high.read, low.board, high.board]).toEqual([1, 5, 1, 5]);
    expect(high.ways).toEqual(low.ways);
  });
});
