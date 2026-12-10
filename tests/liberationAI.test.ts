import { describe, expect, it } from 'vitest';
import '../src/ai';
import { answerPrompt, psiBid } from '../src/ai/prompts';
import { bestBreakPlan, knownSubroutineCost } from '../src/ai/runs';
import { giveCard, installIceForTest, installProgramForTest, newGame, onCopy, scoreForTest, startRunnerTurn } from './helpers';
import { createCardInstance, findCardAnywhere, GameState } from '../src/core';

const L = { airblade: '34022', audrey: '34004', banner: '34005', lobisomem: '34090', spike: '34092', slap: '34026', ablative: '34034', valentao: '34060', piranhas: '34117', capacitor: '34116' };
const GRUBBER = '36050'; // barrier, strength 5, 2 subroutines

function iceOn(s: GameState, code: string, server = 'hq') {
  const id = installIceForTest(s, code, server);
  return s.corp.servers[server].ice.find(c => c.instanceId === id)!;
}
function program(s: GameState, code: string) {
  const id = installProgramForTest(s, code);
  return s.runner.rig.programs.find(c => c.instanceId === id)!;
}

describe('Liberation AI', () => {
  it('Psi Games: bids from a mix, only what it can pay, and never from the other side', () => {
    const bids = new Set<string>();
    for (let seed = 1; seed <= 40; seed++) {
      const s = newGame(seed);
      bids.add(psiBid(s, 'corp', ['0', '1', '2']));
    }
    expect([...bids].sort()).toEqual(['0', '1', '2']);
    expect(psiBid(newGame(), 'runner', ['0'])).toBe('0');
  });

  it('Audrey v2: breaks with virus counters, and trashes grip cards for strength', () => {
    const s = newGame();
    startRunnerTurn(s);
    const audrey = program(s, L.audrey);
    const ice = iceOn(s, L.ablative); // barrier, strength 1, End the run
    expect(onCopy(s, ice, (t, c) => bestBreakPlan(t, c, 1))).toBeNull();
    audrey.tokens.virus = 1;
    giveCard(s, 'runner', '30001');
    const plan = onCopy(s, ice, (t, c) => bestBreakPlan(t, c, 1))!;
    expect(plan.breaker.instanceId).toBe(audrey.instanceId);
    expect(plan.boostsNeeded).toBe(1);
    // A copy: the asked state is read only (its discard is priced by damageWorth since R-253, which freezes it in tests)
    const t = structuredClone(s);
    t.runner.grip = [];
    expect(bestBreakPlan(t, findCardAnywhere(t, ice.instanceId)!, 1)).toBeNull();
  });

  it('Lobisomem: breaks barriers with its X ability while it has a power counter', () => {
    const s = newGame();
    startRunnerTurn(s);
    const lobisomem = program(s, L.lobisomem);
    const ice = iceOn(s, L.ablative);
    expect(onCopy(s, ice, (t, c) => bestBreakPlan(t, c, 1))).toBeNull();
    lobisomem.tokens.power = 1;
    expect(onCopy(s, ice, (t, c) => bestBreakPlan(t, c, 1))).toMatchObject({ breakByAbility: true, boostsNeeded: 0 });
  });

  it('Banner: 2 credits get it through a barrier that only ends the run', () => {
    const s = newGame();
    startRunnerTurn(s);
    program(s, L.banner);
    expect(onCopy(s, iceOn(s, L.ablative), (t, c) => bestBreakPlan(t, c, 1))).toMatchObject({ credits: 2, breakByAbility: true });
    expect(onCopy(s, iceOn(s, GRUBBER, 'rd'), (t, c) => bestBreakPlan(t, c, 2))).toBeNull(); // Grubber's subroutines do more than end the run
  });

  it('Pressure Spike: plans on +9 for 2 credits at threat 4', () => {
    const s = newGame();
    startRunnerTurn(s);
    program(s, L.spike);
    const ice = iceOn(s, GRUBBER);
    const normal = onCopy(s, ice, (t, c) => bestBreakPlan(t, c, 2))!;
    expect(normal.boostByAbility).toBeFalsy();
    s.corp.score = 4;
    const spike = onCopy(s, ice, (t, c) => bestBreakPlan(t, c, 2))!;
    expect(spike).toMatchObject({ boostByAbility: true, boostsNeeded: 1 });
    expect(spike.credits).toBeLessThan(normal.credits);
  });

  it('Slap Vandal: only plans on its host ice', () => {
    const s = newGame();
    startRunnerTurn(s);
    const host = iceOn(s, L.ablative);
    const other = iceOn(s, L.ablative, 'rd');
    const slap = program(s, L.slap);
    slap.hostedOnId = host.instanceId;
    expect(bestBreakPlan(s, host, 1)?.breaker.instanceId).toBe(slap.instanceId);
    expect(bestBreakPlan(s, other, 1)).toBeNull();
  });

  // Lightning Laboratory's counter by the run's server: deleted with its prompt block in untangle U-M commit 1 (D11, quiet
  // in the fire count); scoredAnswer answers, its legal answer pinned in tests/umirrorQuiet.test.ts

  it("takes Salvo Testing's optional core damage", () => {
    const s = scoreForTest(newGame(), '34031');
    const salvo = answerPrompt(s, 'corp');
    expect(salvo.type === 'RESOLVE_PROMPT' && salvo.choice.kind === 'effect_choice' && salvo.choice.optionId).toBe('yes');
  });

  // R-C2 Part 1d (R-143): the per-card answer (A16: keep the last counter for 1 damage into a full grip) is deleted with the
  // double count it stood in for; the prompt chain prices each answer's board. With 1 counter and 5 cards it now prevents
  // (the emptied card, trashed, holds no worth of its own: its counters were its worth), so the third row reads '1'
  it('AirbladeX: prevents all the net damage it can (the prompt chain answers; A16 deleted)', () => {
    const ask = (amount: number, counters: number, grip: number) => {
      const s = newGame();
      startRunnerTurn(s);
      const airblade = createCardInstance(s, L.airblade);
      airblade.tokens.power = counters;
      s.runner.rig.hardware.push(airblade);
      const id = airblade.instanceId;
      s.runner.grip = s.runner.grip.slice(0, grip);
      while (s.runner.grip.length < grip) giveCard(s, 'runner', '30030');
      const max = Math.min(amount, counters);
      s.pendingPrompts.push({
        id: 'p', kind: 'effect_choice', side: 'runner', message: '',
        options: Array.from({ length: max + 1 }, (_, i) => ({ id: String(max - i), label: '' })),
        source: { cardCode: L.airblade, instanceId: id, step: 'prevent_damage', data: { damageType: 'net', amount, byCorp: true, then: '' } },
      });
      const action = answerPrompt(s, 'runner');
      return action.type === 'RESOLVE_PROMPT' && action.choice.kind === 'effect_choice' ? action.choice.optionId : undefined;
    };
    expect(ask(2, 3, 5)).toBe('2');
    expect(ask(1, 2, 5)).toBe('1');
    expect(ask(1, 1, 5)).toBe('1');
    expect(ask(1, 1, 2)).toBe('1');
  });

  it('reads the conditional Liberation subroutines', () => {
    const s = newGame();
    s.corp.credits = 10;
    s.runner.credits = 2;
    expect(knownSubroutineCost(s, 'End the run if you have more credits than the Runner.')).toBe(Infinity);
    s.runner.credits = 20;
    expect(knownSubroutineCost(s, 'End the run if you have more credits than the Runner.')).toBeLessThan(Infinity);
    s.runner.tags = 0;
    expect(knownSubroutineCost(s, 'Gain 1 [credit] for each tag the Runner has.')).toBe(0);
  });
});
