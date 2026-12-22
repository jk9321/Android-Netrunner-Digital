import { describe, expect, it } from 'vitest';
import '../src/ai';
import { createAgent } from '../src/ai';
import { activePrompt, executeAction, GameState } from '../src/core';
import { createCardInstance } from '../src/core/engine/gameState';
import { asSide } from '../src/ai/pricing';
import { breachAccesses } from '../src/ai/accessPrices';
import { icePrice } from '../src/ai/iceCosts';
import { breakPlans } from '../src/ai/breakPlans';
import { runRow } from '../src/ai/runner/read';
import { runEventOptions } from '../src/ai/prompts';
import { iceHushed } from '../src/core/engine/lostAbilities';
import { turnReach } from '../src/ai/corp/hold';
import { inDecision } from '../src/ai/handValues';
import { cannotBreakKey, EncounterFlag, RunFlag, setEncounterFlag, setRunFlag } from '../src/core/engine/flags';
import { installCorpForTest, installIceForTest, installProgramForTest, newGame, run, runIntoFirstIce, runnerInstall, startRunnerTurn } from './helpers';

const PALISADE = '30072', AGENDA = '30044', MATRYOSHKA = '33094', CAPACITOR = '34116';
const HUSH = '33071', FUNHOUSE = '30054', NANUQ = '33088', BRAN = '30039', TREMOLO = '33080';
const WAKE = '33078', RAINDROPS = '33068', LOBISOMEM = '34090';
const VIAL = '33077', TSAREVNA = '33117', CARMEN = '30015', BOTULUS = '30004', HAFRUN = '33108', ANVIL = '33124', MAYFLY = '30032';

const blankRig = (s: GameState) => { s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] }; s.runner.memoryUnitsUsed = 0; };
/** The Runner starts a run on remote1 (one click). Learned round 1 part 7: under the shipped Runner table the turn's
 *  own pick skips the Poison Vial remote runs (draws and takes money; a values call, tracker R-271), so those
 *  item tests start the run and let the AI play the walk they are about. */
const remoteRun = (s: GameState) => executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'remote1' });

/** Plays the side to move until the turn passes; returns the board and the log lines it added. */
function turn(s0: GameState, max = 80): { s: GameState; log: string[] } {
  const corp = createAgent('corp'), runner = createAgent('runner');
  let s = s0;
  const t0 = s0.turnNumber, side0 = s0.activePlayer;
  for (let i = 0; i < max && !s.winner && s.turnNumber === t0 && s.activePlayer === side0; i++) {
    const p = activePrompt(s);
    const side = p ? p.side : (s.priority?.holder ?? s.activePlayer);
    s = executeAction(s, (side === 'corp' ? corp : runner).chooseAction(structuredClone(s)));
  }
  return { s, log: s.log.slice(s0.log.length).map(l => (l as { message?: string }).message ?? '') };
}

/** Matryoshka installed with `copies` faceup copies hosted on it. */
function hostCopies(s: GameState, copies: number): string {
  const id = installProgramForTest(s, MATRYOSHKA);
  const m = s.runner.rig.programs.find(c => c.instanceId === id)!;
  m.hostedCards = Array.from({ length: copies }, () => createCardInstance(s, MATRYOSHKA));
  return id;
}

describe('R-261a item 1: Matryoshka', () => {
  it('breaks X subroutines for X credits and one faceup hosted copy; no copy, no plan', () => {
    for (const copies of [0, 1]) {
      const s = newGame(3); blankRig(s); s.runner.credits = 10;
      const iceId = installIceForTest(s, CAPACITOR, 'remote1', true);
      hostCopies(s, copies);
      const ice = s.corp.servers.remote1.ice.find(c => c.instanceId === iceId)!;
      asSide('runner', () => {
        const plans = breakPlans(s, ice, 1).map(p => p.plan);
        if (!copies) return expect(plans).toEqual([]);
        // strength 2 against 3: one boost for 1 credit, then 1 credit for the subroutine
        expect(plans).toMatchObject([{ credits: 2, boostsNeeded: 1, breakByAbility: true, abilityIndex: 1 }]);
        expect(breakPlans(s, ice, 2).map(p => p.plan.credits)).toEqual([3]);
        expect(Number.isFinite(icePrice(s, ice).credits)).toBe(true);
      });
    }
  });

  // Learned round 1 part 7 (tracker R-271, R-D ruling 12-06): under the shipped Runner table the walk keeps its 2
  // credits (all it has) against a 55% chance at 2 points, so it lets End the run fire; the hosted copy turned facedown is
  // priced 0 as it should be (runs.ts byCopy). A values call, not this item's: known failing until R-271 says otherwise.
  it.fails('breaks only the End the run on Capacitor with 2 credits (the targets step), and steals', () => {
    const s = newGame(3); blankRig(s); s.runner.credits = 2;
    installIceForTest(s, CAPACITOR, 'remote1', true); installCorpForTest(s, AGENDA, 'remote1');
    for (const sv of ['hq', 'rd', 'archives']) { installIceForTest(s, CAPACITOR, sv, true); installIceForTest(s, CAPACITOR, sv, true); }
    hostCopies(s, 1);
    s.runner.stack.push(...s.runner.grip.splice(0));
    startRunnerTurn(s);
    const { s: after, log } = turn(s);
    expect(log.join('\n')).toMatch(/turned a hosted Matryoshka facedown to break 1 subroutine/);
    expect(after.runner.score).toBeGreaterThan(0);
  });

  // R-D 20:27Z: the translator answers the "targets" step keyed on the step, not the card (Lobisomem's, beta 7da9c72f).
  // In the encounter (the Runner AI does not start this run on beta either: a valuation choice, not this item's). A guard,
  // not a pin: beta's prompt fitting already answers it; it must still after R-261a's step answer (breakCount)
  it('Lobisomem in the encounter: breaks only the End the run on Capacitor with 2 credits (the same targets step)', () => {
    const s = newGame(3); blankRig(s); s.runner.credits = 2;
    installIceForTest(s, CAPACITOR, 'remote1', true); installCorpForTest(s, AGENDA, 'remote1');
    const id = installProgramForTest(s, LOBISOMEM);
    const l = s.runner.rig.programs.find(c => c.instanceId === id)!;
    l.tokens = { ...l.tokens, power: 1 };
    let enc = runIntoFirstIce(s, 'remote1');
    expect(enc.activeRun?.encounter).toBeTruthy();
    const runner = createAgent('runner'), corp = createAgent('corp');
    for (let i = 0; i < 20 && enc.activeRun?.encounter; i++) {
      const p = activePrompt(enc);
      const side = p ? p.side : (enc.priority?.holder ?? enc.activePlayer);
      enc = executeAction(enc, (side === 'corp' ? corp : runner).chooseAction(structuredClone(enc)));
    }
    const log = enc.log.map(x => (x as { message?: string }).message ?? '').join('\n');
    expect(log).toMatch(/to break 1 subroutine\(s\) with Lobisomem/);
    expect(log).not.toMatch(/ended the run|run ends|Run ended/i);
    expect(enc.activeRun, log).toBeTruthy();
  });

  it('gets through as many ice as it has hosted copies: 2 copies pass 2 Capacitors, not 3', () => {
    const reaches = (copies: number, ice: number) => {
      const s = newGame(3); blankRig(s); s.runner.credits = 15;
      for (let i = 0; i < ice; i++) installIceForTest(s, CAPACITOR, 'remote1', true);
      installCorpForTest(s, AGENDA, 'remote1');
      hostCopies(s, copies);
      startRunnerTurn(s);
      return asSide('corp', () => inDecision(s, 'corp', () => turnReach(s, ['remote1'], [[]]).reaches));
    };
    expect(reaches(2, 2)).toBe(true);
    expect(reaches(2, 3)).toBe(false);
    expect(reaches(3, 3)).toBe(true);
  });

  it('hosts a copy from the grip and keeps Matryoshka (red team probe zzRT261c)', () => {
    const s = newGame(3); blankRig(s); s.runner.credits = 10;
    installIceForTest(s, PALISADE, 'remote1', true); installCorpForTest(s, AGENDA, 'remote1');
    for (const sv of ['hq', 'rd', 'archives']) { installIceForTest(s, PALISADE, sv, true); installIceForTest(s, PALISADE, sv, true); }
    const id = installProgramForTest(s, MATRYOSHKA);
    s.runner.stack.push(...s.runner.grip.splice(0));
    s.runner.grip.push(createCardInstance(s, MATRYOSHKA), createCardInstance(s, MATRYOSHKA));
    startRunnerTurn(s);
    const { s: after, log } = turn(s);
    const m = after.runner.rig.programs.find(c => c.instanceId === id);
    expect(m, log.join('\n')).toBeDefined();
    expect(m!.hostedCards?.length ?? 0, log.join('\n')).toBeGreaterThan(0);
  });
});

/** Poison Vial in the rig with `n` power counters. */
function vial(s: GameState, n = 3): string {
  const v = createCardInstance(s, VIAL);
  v.tokens = { ...v.tokens, power: n };
  s.runner.rig.hardware.push(v);
  return v.instanceId;
}

/** Unsmiling Tsarevna (rezzed before the run: no gift, no limit) on an agenda; every central behind 2 Capacitors. */
function tsarevnaBoard(credits: number): GameState {
  const s = newGame(3); blankRig(s); s.runner.credits = credits;
  installIceForTest(s, TSAREVNA, 'remote1', true); installCorpForTest(s, AGENDA, 'remote1');
  for (const sv of ['hq', 'rd', 'archives']) { installIceForTest(s, CAPACITOR, sv, true); installIceForTest(s, CAPACITOR, sv, true); }
  return s;
}

describe('R-261a item 2: Poison Vial breaks in the walk after a first break', () => {
  it('Carmen breaks 1 for its 1 credit, then a Vial counter breaks the other 2 of Tsarevna', () => {
    const s = tsarevnaBoard(1);
    installProgramForTest(s, CARMEN);
    vial(s);
    startRunnerTurn(s);
    const { s: after, log } = turn(remoteRun(s)); // part 7: the run starts here (remoteRun)
    expect(log.join('\n')).toMatch(/power counter on Poison Vial to break 2 subroutine/);
    expect(after.runner.tags, log.join('\n')).toBe(0);
    expect(after.runner.score).toBeGreaterThan(0);
  });

  it('Botulus breaks the first, and the Vial the other 2, with no breaker and no credits', () => {
    let s = tsarevnaBoard(5);
    startRunnerTurn(s);
    const ice = s.corp.servers.remote1.ice[0].instanceId;
    [s] = runnerInstall(s, BOTULUS, ice);
    vial(s);
    s.runner.credits = 0;
    const { s: after, log } = turn(remoteRun(s)); // part 7: the run starts here, as above
    expect(log.join('\n')).toMatch(/power counter on Poison Vial to break 2 subroutine/);
    expect(after.runner.score, log.join('\n')).toBeGreaterThan(0);
  });
});

describe('R-261a item 3: break limits read ahead of the encounter (breakableTogether)', () => {
  it('Hafrún\'s flag on Mayfly: no Mayfly plan on the ice ahead, so no boost is bought for it', () => {
    const s = newGame(3); blankRig(s); s.runner.credits = 10;
    const iceId = installIceForTest(s, HAFRUN, 'remote1', true); installCorpForTest(s, AGENDA, 'remote1');
    const mayfly = installProgramForTest(s, MAYFLY);
    const ran = run(s, 'remote1');
    const ice = ran.corp.servers.remote1.ice.find(c => c.instanceId === iceId)!;
    asSide('runner', () => expect(breakPlans(ran, ice, 1).length).toBe(1));
    const flagged = structuredClone(ran); // a priced board is not edited (RULE-NO-MUTATE-AFTER-LEGALITY)
    setRunFlag(flagged.activeRun!, cannotBreakKey(mayfly));
    asSide('runner', () => {
      expect(breakPlans(flagged, ice, 1)).toEqual([]);
      // the walk's next turn is a new run: the flag is this run's only
      expect(breakPlans(flagged, ice, 1, { nextRun: true }).length).toBe(1);
    });
  });

  it('Unsmiling Tsarevna\'s gift: no plan breaks all 3; the price is Carmen on 1 and the other 2 let through', () => {
    const s = tsarevnaBoard(10);
    installProgramForTest(s, CARMEN);
    const ran = run(s, 'remote1');
    const ice = ran.corp.servers.remote1.ice[0];
    const free = asSide('runner', () => icePrice(ran, ice));
    expect(free.credits).toBe(3);
    const flagged = structuredClone(ran);
    setRunFlag(flagged.activeRun!, `${RunFlag.breakOnePrintedPrefix}${ice.instanceId}`);
    asSide('runner', () => {
      expect(breakPlans(flagged, ice, 3)).toEqual([]);
      expect(breakPlans(flagged, ice, 1).map(p => p.plan.credits)).toEqual([1]);
      const limited = icePrice(flagged, ice);
      expect(limited.credits).toBe(1);
      expect(limited.value).toBeGreaterThan(free.value);
    });
  });

  it('Anvil\'s flag in the encounter: no plan breaks its printed subroutines', () => {
    const s = newGame(3); blankRig(s); s.runner.credits = 10;
    const iceId = installIceForTest(s, ANVIL, 'remote1', true);
    installProgramForTest(s, MAYFLY);
    const enc = runIntoFirstIce(s, 'remote1');
    expect(enc.activeRun?.encounter?.iceId).toBe(iceId);
    const ice = enc.corp.servers.remote1.ice[0];
    asSide('runner', () => expect(breakPlans(enc, ice, 2).length).toBe(1));
    const flagged = structuredClone(enc);
    setEncounterFlag(flagged.activeRun!.encounter!, EncounterFlag.printedUnbreakable);
    asSide('runner', () => expect(breakPlans(flagged, ice, 2)).toEqual([]));
  });
});

/** Hush hosted on the ice the engine's way: it stays in rig.programs with hostedOnId set (red team finding 1). */
function hush(s: GameState, iceId: string): void {
  const h = installProgramForTest(s, HUSH);
  s.runner.rig.programs.find(c => c.instanceId === h)!.hostedOnId = iceId;
  const ice = Object.values(s.corp.servers).flatMap(sv => sv.ice).find(c => c.instanceId === iceId)!;
  ice.hostedCardIds = [...(ice.hostedCardIds ?? []), h];
}

const corpReaches = (s: GameState, server = 'remote1') => asSide('corp', () => inDecision(s, 'corp', () => turnReach(s, [server], [[]]).reaches));

describe('R-261a item 4: the Hush gate on the AI\'s ice entry facts', () => {
  it('a hushed Funhouse has no toll: its price drops by the tag (red team probe zzRT261b)', () => {
    const price = (hushed: boolean) => {
      const s = newGame(3); blankRig(s); s.runner.credits = 6;
      const ice = installIceForTest(s, FUNHOUSE, 'remote1', true); installCorpForTest(s, AGENDA, 'remote1');
      installProgramForTest(s, NANUQ);
      if (hushed) hush(s, ice);
      startRunnerTurn(s);
      const card = s.corp.servers.remote1.ice[0];
      expect(iceHushed(s, card)).toBe(hushed);
      return asSide('runner', () => icePrice(s, card));
    };
    const [open, hushed] = [price(false), price(true)];
    expect(hushed.credits).toBe(open.credits);
    expect(hushed.value).toBeLessThan(open.value);
  });

  it('a hushed Bran has no click break: with no breaker and 0 credits the turn does not reach', () => {
    const reaches = (hushed: boolean) => {
      const s = newGame(3); blankRig(s); s.runner.credits = 0;
      const ice = installIceForTest(s, BRAN, 'remote1', true); installCorpForTest(s, AGENDA, 'remote1');
      if (hushed) hush(s, ice);
      startRunnerTurn(s);
      s.runner.credits = 0;
      return corpReaches(s);
    };
    expect(reaches(false)).toBe(true);
    expect(reaches(true)).toBe(false);
  });

  // Known gap (brief rev 2, Corp red team #2; tracker row): the walk never moves Hush ("[click]: Host this program on
  // another installed piece of ice"). Hush on HQ's ice, Tremolo and 1 credit: remote1's Palisade at strength 4 costs 5
  // (1 credit and 4 clicks for credits, with the run's click 5 clicks: no); moved onto it (a click), Palisade is strength 2
  // and costs 3 (1 credit, 2 clicks for credits, the move and the run: 4 clicks). Fails until the walk offers the move.
  it.fails('known gap: the walk moves Hush to the ice it must pass', () => {
    const s = newGame(3); blankRig(s);
    installIceForTest(s, PALISADE, 'remote1', true); installCorpForTest(s, AGENDA, 'remote1');
    const hq = installIceForTest(s, PALISADE, 'hq', true);
    installProgramForTest(s, TREMOLO);
    hush(s, hq);
    startRunnerTurn(s);
    s.runner.credits = 1;
    expect(corpReaches(s)).toBe(true);
  });
});

describe('R-261a item 8: card nits', () => {
  it('WAKE Implant adds up to 3 R&D accesses a breach, one per counter spent', () => {
    for (const [n, want] of [[1, 1], [2, 2], [3, 3], [5, 3]]) {
      const s = newGame(3); blankRig(s);
      const w = createCardInstance(s, WAKE);
      w.tokens = { ...w.tokens, power: n };
      s.runner.rig.hardware.push(w);
      startRunnerTurn(s);
      const got = asSide('runner', () => breachAccesses(s, 'rd'));
      expect(got.accesses, `${n} counters`).toBe(want);
      expect(asSide('runner', () => breachAccesses(s, 'hq')).accesses).toBe(0);
    }
  });

  it('Raindrops Cut Stone\'s 3 credits come when the run ends, success or not: a run the ice ends still pays them', () => {
    const s = newGame(3); blankRig(s); s.runner.credits = 5;
    installIceForTest(s, PALISADE, 'remote1', true); installCorpForTest(s, AGENDA, 'remote1');
    startRunnerTurn(s);
    const options = asSide('runner', () => inDecision(s, 'runner', () => runEventOptions(RAINDROPS, s)));
    expect(options.endCredits).toBe(3);
    expect(options.successBonus).toBeUndefined();
    // no breaker: the run ends at Palisade; the end's credits are on its line
    const [plain, paid] = [{}, { endCredits: 3 }].map(o => asSide('runner', () => inDecision(s, 'runner', () => runRow(s, 'remote1', o))));
    expect(paid.worth).toBeGreaterThan(plain.worth);
  });
});
