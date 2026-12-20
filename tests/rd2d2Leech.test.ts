/**
 * R-D 2d-2 (tracker R-232; brief runner-rework/briefs/rd-2d2-leech.md rev 1): the Runner spends Leech's counters. Leech
 * (30008): "Hosted virus counter: The ice you are encountering gets -1 strength for the remainder of this encounter."
 * The trigger cost is the counter (1.16.9), used in the encounter's paid ability window (6.9.3b), where subroutines can
 * be broken. The fact is runFacts.lowerPerCounter; breakPlans offers the lowered variants only under PlanView.lowers
 * (hold.ts planFor, walkTranslate planOf), so the live prices (bestBreakPlan) do not move (2d red team S5); the walk
 * carries the counters and the Runner's end board prices a spent one at counterWorth (Corp co-read D3). The brute-force
 * reference is tests/holdWalkReference.test.ts (4,000 servers with Leech).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CardInstance, GameState, executeAction, getLegalActions } from '../src/core';
import { createCardInstance } from '../src/core/engine/gameState';
import { counters } from '../src/core/engine/cardEffects';
import { GameRunner, HeuristicCorpAI, createAgent } from '../src/ai';
import { bestBreakPlan, breakPlans, lowerView } from '../src/ai/runs';
import { serverHold, turnReach } from '../src/ai/corp/hold';
import { runLine } from '../src/ai/runner/runLine';
import { inRunOptions } from '../src/ai/runner/inRun';
import { asSide } from '../src/ai/pricing';
import { inDecision } from '../src/ai/handValues';
import { installCorpForTest, installIceForTest, installProgramForTest, newGame } from './helpers';
import '../src/ai';

const LEECH = '30008';
const CLEAVER = '30006';
const SPIKE = '34092';
const MALANDRAGEM = '34081';
const PALISADE = '30072';
const PHAROS = '30063';
const BALLISTA = '30062';
const CARMEN = '30015';
const MAYFLY = '30032';

/** Deal 1011 T10 (R-232's pin): Karunā (str 3) on R&D encountered, Carmen (str 2, 2 credits: +3), Leech with 1 counter, 4 credits. */
const board1011 = (): GameState => JSON.parse(readFileSync(new URL('./fixtures/rd2d2/leech-1011-t10.json', import.meta.url), 'utf8'));
const leechOf = (s: GameState) => s.runner.rig.programs.find(c => c.cardCode === LEECH)!;
const withCounters = (s: GameState, n: number): GameState => ({
  ...s,
  runner: { ...s.runner, rig: { ...s.runner.rig, programs: s.runner.rig.programs.map(c => (c.cardCode === LEECH ? { ...c, tokens: { ...c.tokens, virus: n } } : c)) } },
});
const runner = <T>(s: GameState, f: () => T): T => asSide('runner', () => inDecision(s, 'runner', f));
const corp = <T>(s: GameState, f: () => T): T => asSide('corp', () => inDecision(s, 'corp', f));
const view = (s: GameState) => ({ lowers: lowerView([...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources], c => counters(c, 'virus')) });
const addLeech = (s: GameState, n: number): CardInstance => {
  const c = Object.assign(createCardInstance(s, LEECH), { isRezzed: true, tokens: { virus: n } });
  s.runner.rig.programs.push(c);
  return c;
};

/** A Corp-turn board: the Runner with `programs`, `credits`, one click (the run's: no click earns), the Corp broke. */
function board(programs: string[], credits: number, leech: number): GameState {
  const s = newGame(5);
  s.activePlayer = 'corp';
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.memoryUnitsUsed = 0;
  for (const p of programs) installProgramForTest(s, p);
  addLeech(s, leech);
  s.runner.credits = credits;
  s.runner.maxClicks = 1;
  s.runner.tags = 0;
  s.corp.credits = 0;
  s.corp.servers.hq = { ...s.corp.servers.hq, ice: [] };
  return s;
}
const reaches = (s: GameState, server = 'remote1') => corp(s, () => turnReach(s, [server], [[]]).reaches);

describe('R-D 2d-2: deal 1011 T10, the Runner spends Leech\'s counter (R-232 pin)', () => {
  it('the live price does not move (S5): breakPlans without a view has no lowering, bestBreakPlan is Carmen for 4', () => {
    const s = board1011();
    const ice = s.corp.servers.rd.ice[0];
    runner(s, () => {
      expect(breakPlans(s, ice, 2).some(p => p.spends.lowers)).toBe(false);
      expect(bestBreakPlan(s, ice, 2)).toMatchObject({ credits: 4, boostsNeeded: 1 });
      // With the walk's view: Carmen at the ice lowered by Leech's 1 counter, 2 credits, no boost
      expect(breakPlans(s, ice, 2, view(s)).map(p => [p.plan.credits, p.plan.boostsNeeded, p.spends.lowers?.n ?? 0])).toEqual([[4, 1, 0], [2, 0, 1]]);
    });
  });

  it('the line\'s break step lowers once, and the Runner AI uses Leech, breaks without a boost and keeps 2 credits', () => {
    const s0 = board1011();
    const a = runner(s0, () => runLine(s0, 'rd', inRunOptions(s0, undefined)));
    expect(a.refused).toBeFalsy();
    expect(a.line[0]).toMatchObject({ kind: 'break', broken: [0, 1], lowers: 1 });
    const agent = createAgent('runner', 'normal');
    let s = s0;
    const played: string[] = [];
    while (s.activeRun?.phase === 'encounter_ice') {
      const act = agent.chooseAction(s);
      played.push(act.type === 'USE_ABILITY' ? `use ${act.cardInstanceId}` : act.type);
      s = executeAction(s, act);
    }
    expect(played).toEqual([`use ${leechOf(s0).instanceId}`, 'BREAK_SUBROUTINE', 'BREAK_SUBROUTINE', 'CONTINUE_RUN']);
    expect([s.runner.credits, counters(leechOf(s), 'virus')]).toEqual([2, 0]);
    // The re-asked line after the use names no lowering left (red team M1: the walk is asked again at every decision)
    const after = executeAction(s0, getLegalActions(s0, 'runner').find(x => x.type === 'USE_ABILITY' && x.cardInstanceId === leechOf(s0).instanceId)!);
    const b = runner(after, () => runLine(after, 'rd', inRunOptions(after, undefined)));
    expect(b.line[0]).toMatchObject({ kind: 'break', broken: [0, 1] });
    expect((b.line[0] as { lowers?: number }).lowers ?? 0).toBe(0);
  });

  it('a GameRunner game from the board: the counter is spent and the run gets past Karunā', () => {
    const g = new GameRunner(board1011(), { corp: new HeuristicCorpAI(), runner: createAgent('runner', 'normal') });
    for (let i = 0; i < 40 && g.state.activeRun?.encounter; i++) g.step();
    expect(counters(leechOf(g.state), 'virus')).toBe(0);
    expect(g.state.log.some(l => l.message.startsWith('Runner used Leech'))).toBe(true);
    expect(g.state.log.some(l => l.message === 'Runner passed Karunā.')).toBe(true);
  });

  it('the Corp\'s thisRun count needs 2 less with Leech\'s counter (Corp co-read D3: a resource, no price)', () => {
    const s = board1011();
    const need = (x: GameState) => corp(x, () => serverHold(x, 'rd', { when: 'thisRun' }).need);
    expect(need(withCounters(s, 0)) - need(s)).toBe(2);
  });
});

describe('R-D 2d-2: the walk spends the counters where they pay', () => {
  it('two ice, one counter (2d red team S4): Palisade and Pharos on a remote, Cleaver, credits for one lowering only', () => {
    // Cleaver (str 3, 2 credits: +1, 1: up to 2 barrier subroutines): Palisade at 4 on a remote is 2 + 1, Pharos (5) 4 + 1
    // (its two "End the run."; its tag let through): 8 in all; each counter saves 2, on either ice
    for (const order of [[PALISADE, PHAROS], [PHAROS, PALISADE]]) {
      const at = (credits: number, leech: number) => {
        const s = board([CLEAVER], credits, leech);
        for (const code of order) installIceForTest(s, code, 'remote1', true);
        return s;
      };
      expect([reaches(at(6, 1)), reaches(at(7, 0)), reaches(at(8, 0)), reaches(at(4, 2)), reaches(at(5, 1))], order.join()).toEqual([true, false, true, true, false]);
    }
  });

  it('Pressure Spike (S1): the plain variant at one counter is kept beside the +9, so the +9 is saved for the inner ice', () => {
    // Threat 4. Spike (str 1, 2: +3, threat 4: 2: +9 once a run, 1 a subroutine). Breaking all 3 subroutines of the outer
    // Pharos (5): plain 2 boosts 4 + 3 = 7, +9 2 + 3 = 5, one counter then one boost 2 + 3 = 5. The walk breaks the two
    // "End the run." only (the tag let through): outer plain 6, +9 4, a counter and a boost 4; inner Pharos advanced 3
    // (10): +9 4, plain 3 boosts 8. So 8 with the counter (outer lowered, +9 inner), 10 without (outer plain, +9 inner)
    const at = (credits: number, leech: number) => {
      const s = board([SPIKE], credits, leech);
      s.corp.score = 4;
      const inner = installIceForTest(s, PHAROS, 'remote1', true);
      s.corp.servers.remote1.ice.find(c => c.instanceId === inner)!.advancementCounters = 3;
      installIceForTest(s, PHAROS, 'remote1', true);
      return s;
    };
    const s = at(8, 1);
    const outer = s.corp.servers.remote1.ice[1];
    const kinds = corp(s, () => breakPlans(s, outer, 3, view(s)).map(p => `${p.spends.oncePerRun ? '+9' : 'plain'}:${p.plan.credits}:${p.spends.lowers?.n ?? 0}`));
    expect(kinds).toEqual(['+9:5:0', 'plain:7:0', 'plain:5:1']);
    expect([reaches(at(8, 1)), reaches(at(8, 0)), reaches(at(10, 0))]).toEqual([true, false, true]);
  });

  it('lower then boost (red team M4, Q5): one counter and one boost; the executor uses Leech, then the walk boosts', () => {
    // The 1011 board with Mayfly (str 1, 1 credit: +1, 1: break 1) for Carmen: Karunā (3) is 2 boosts and 2 breaks, 4
    // credits; with the counter 1 boost, 3. Both last the encounter (3.9.5b, Leech's text), Leech's use is the window's
    const s0 = board1011();
    const carmen = s0.runner.rig.programs.find(c => c.cardCode === CARMEN)!;
    s0.runner.rig.programs = s0.runner.rig.programs.map(c => (c === carmen ? { ...c, cardCode: MAYFLY } : c));
    // One card in the grip, so Karunā's 2 net damage flatlines (rule 10.4.4) and the line must break. With the recorded grip
    // of 3, taking the 2 damage and jacking out now prices above the 3-credit break into a 1-card R&D access
    s0.runner.grip = s0.runner.grip.slice(0, 1);
    const g = new GameRunner(s0, { corp: new HeuristicCorpAI(), runner: createAgent('runner', 'normal') });
    for (let i = 0; i < 40 && g.state.activeRun?.encounter; i++) g.step();
    const log = g.state.log.slice(s0.log.length).map(l => l.message);
    const used = log.findIndex(m => m.startsWith('Runner used Leech'));
    const boosts = log.flatMap((m, k) => (/Mayfly \+1 strength/.test(m) ? [k] : []));
    expect(used).toBeGreaterThan(-1);
    expect(boosts.length).toBe(1);
    expect(boosts[0]).toBeGreaterThan(used);
    expect(counters(leechOf(g.state), 'virus')).toBe(0);
    expect(log).toContain('Runner passed Karunā.');
  });

  it('a bypass fit reads the ice unlowered (red team M4, Q1): Malandragem does not bypass Ballista (4); the walk breaks with the lowering', () => {
    // Malandragem: "if its strength is 3 or less, you may remove 1 hosted power counter to bypass it" (the encounter's
    // trigger, before the paid ability window where Leech acts, 6.9.3a-b). Carmen (2, 2 credits: +3) at Ballista (4)
    const at = (credits: number, leech: number) => {
      const s = board([CARMEN], credits, leech);
      const m = Object.assign(createCardInstance(s, MALANDRAGEM), { isRezzed: true, tokens: { power: 2 } });
      s.runner.rig.programs.push(m);
      installIceForTest(s, BALLISTA, 'remote1', true);
      return s;
    };
    // Carmen: 1 a subroutine (one); two counters take Ballista to 2, no boost: 1 credit; one counter: still 1 boost, 3
    expect([reaches(at(1, 2)), reaches(at(1, 1)), reaches(at(1, 0)), reaches(at(3, 0))]).toEqual([true, false, false, true]);
  });

  it('the Corp\'s hold reads the counter (Corp co-read K3): an iced remote with an agenda holds with 0 counters, not with 1', () => {
    // Cleaver (3) at Palisade (4 on a remote): 2 + 1 plain, 1 with a counter; the Runner has 1 credit
    const at = (leech: number) => {
      const s = board([CLEAVER], 1, leech);
      installIceForTest(s, PALISADE, 'remote1', true);
      installCorpForTest(s, '30044', 'remote1'); // an agenda in the root
      return s;
    };
    const holds = (s: GameState) => corp(s, () => serverHold(s, 'remote1', { when: 'runnerTurn' }).holds);
    expect([holds(at(0)), holds(at(1))]).toEqual([true, false]);
  });

  it('dominance (S1): a variant no cheaper than a smaller one of its kind is dropped (Carmen at Ballista: 0 and 2 counters, not 1)', () => {
    // Carmen (2, 2 credits: +3) at Ballista (4): no counter, one boost (2) and a break (1); one counter, still one boost:
    // dominated by the one with none; two counters, no boost: 1
    const s = board([CARMEN], 9, 3);
    installIceForTest(s, BALLISTA, 'remote1', true);
    const ice = s.corp.servers.remote1.ice[0];
    const list = runner(s, () => breakPlans(s, ice, 1, view(s)).map(p => `${p.plan.credits}:${p.spends.lowers?.n ?? 0}`));
    expect(list).toEqual(['3:0', '1:2']);
  });
});
