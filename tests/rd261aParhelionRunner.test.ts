import { describe, expect, it } from 'vitest';
import '../src/ai';
import { createAgent } from '../src/ai';
import { activePrompt, executeAction, GameState } from '../src/core';
import { createCardInstance } from '../src/core/engine/gameState';
import { asSide } from '../src/ai/pricing';
import { breakPlans, icePrice } from '../src/ai/runs';
import { turnReach } from '../src/ai/corp/hold';
import { inDecision } from '../src/ai/handValues';
import { cannotBreakKey, EncounterFlag, RunFlag, setEncounterFlag, setRunFlag } from '../src/core/engine/flags';
import { installCorpForTest, installIceForTest, installProgramForTest, newGame, run, runIntoFirstIce, runnerInstall, startRunnerTurn } from './helpers';

const PALISADE = '30072', AGENDA = '30044', MATRYOSHKA = '33094', CAPACITOR = '34116';
const VIAL = '33077', TSAREVNA = '33117', CARMEN = '30015', BOTULUS = '30004', HAFRUN = '33108', ANVIL = '33124', MAYFLY = '30032';

const blankRig = (s: GameState) => { s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] }; s.runner.memoryUnitsUsed = 0; };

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

  it('breaks only the End the run on Capacitor with 2 credits (the targets step), and steals', () => {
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
    const { s: after, log } = turn(s);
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
    const { s: after, log } = turn(s);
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
