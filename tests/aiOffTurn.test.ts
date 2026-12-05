import { describe, expect, it } from 'vitest';
import { GameState, executeAction, findCardAnywhere } from '../src/core';
import { GameRunner, HeuristicCorpAI, HeuristicRunnerAI } from '../src/ai';

import { heldWorth } from '../src/ai/handValues';
import { giveCard, newGame, passTurn, runnerInstall } from './helpers';
import { P } from '../src/ai/pricing';
import { K } from '../src/ai/params';

const MADANI = '35028';
const CLEAVER = '30006';

/** A Corp turn with Madani in the rig hosting a Cleaver the Runner can afford. */
function corpTurnWithHostedCleaver(): { s: GameState; cleaver: string } {
  let [s, madani] = runnerInstall(newGame(), MADANI);
  const cleaver = giveCard(s, 'runner', CLEAVER);
  const card = s.runner.grip.find(c => c.instanceId === cleaver)!;
  s.runner.grip = s.runner.grip.filter(c => c !== card);
  findCardAnywhere(s, madani)!.hostedCards = [card];
  s = passTurn(s);
  s.runner.credits = 5;
  return { s, cleaver };
}

describe('Runner AI on the Corp turn', () => {
  it('opens its window only once the Corp has spent its clicks (rules 5.6.2a-b)', () => {
    const { s } = corpTurnWithHostedCleaver();
    expect(s.activePlayer).toBe('corp');
    // An action with clicks left: the computer Runner doesn't stop before it
    const gained = executeAction(s, { type: 'GAIN_CREDIT', player: 'corp' });
    expect(gained.priority ?? null).toBeNull();
    gained.corp.clicks = 0;
    // Out of clicks, the Corp passes (ends the action phase): the Runner gets priority before it ends
    const ended = executeAction(gained, { type: 'END_TURN', player: 'corp' });
    expect(ended.activePlayer).toBe('corp');
    expect(ended.priority).toMatchObject({ step: 'corp_action', holder: 'runner', intent: { type: 'END_TURN' } });
  });

  it('installs a hosted program with Madani at the end of the Corp action phase', () => {
    const { s, cleaver } = corpTurnWithHostedCleaver();
    s.corp.clicks = 0;
    const gr = new GameRunner(s, { corp: new HeuristicCorpAI(), runner: new HeuristicRunnerAI() });
    gr.step(); // the Corp ends its action phase, which gives the Runner priority
    expect(gr.last).toMatchObject({ type: 'END_TURN', player: 'corp' });
    gr.step();
    expect(gr.last).toMatchObject({ type: 'USE_ABILITY', player: 'runner', abilityIndex: 1 });
    for (let i = 0; i < 5 && gr.state.activePlayer === 'corp'; i++) gr.step();
    expect(gr.state.runner.rig.programs.map(c => c.instanceId)).toContain(cleaver);
  });
});

describe('Madani value', () => {
  it('a program hosted on Madani keeps the click its free install saves (plan.madaniClick)', () => {
    const [s, madani] = runnerInstall(newGame(), MADANI);
    const cleaver = giveCard(s, 'runner', CLEAVER);
    s.runner.credits = 5;
    const card = s.runner.grip.find(c => c.instanceId === cleaver)!;
    s.runner.grip = s.runner.grip.filter(c => c !== card);
    findCardAnywhere(s, madani)!.hostedCards = [card];
    const saved = heldWorth(s, card, 'runner', true) - heldWorth(s, card, 'runner');
    expect(saved).toBeGreaterThan(0);
    expect(saved).toBeLessThanOrEqual(P(K.soonNow) * P(K.click) + 1e-9);
  });

  it('hosting programs on Madani is worth a click (it scored about 0 before plan.madaniClick)', () => {
    const [s, madani] = runnerInstall(newGame(), MADANI);
    for (const code of [CLEAVER, '30007']) giveCard(s, 'runner', code);
    s.runner.credits = 5;
    s.runner.clicks = 1;
    const ranked = new HeuristicRunnerAI({ planner: false }).rankMainActions(s);
    const score = (pick: (a: (typeof ranked)[number]['action']) => boolean) => ranked.find(r => pick(r.action))!.score;
    const host = score(a => a.type === 'USE_ABILITY' && a.cardInstanceId === madani && a.abilityIndex === 0);
    expect(host).toBeGreaterThan(0.5);
    expect(host).toBeGreaterThan(score(a => a.type === 'GAIN_CREDIT'));
  });
});
