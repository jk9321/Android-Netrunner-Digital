import { describe, expect, it } from 'vitest';
import '../src/ai';
import { CARD_PLANS, boardPlansWorth, handPlanWorth } from '../src/ai/cardPlans';
import { corpCardValue, evaluate } from '../src/ai/evaluate';
import { runnerEffect } from '../src/ai/effectValues';
import { heldWorth } from '../src/ai/handValues';
import { ALL_CARDS, cardDef, createCardInstance, GameState } from '../src/core';
import { giveCard, newGame, runnerInstall, startRunnerTurn } from './helpers';


const AGENDA = ALL_CARDS.find(d => d.type_code === 'agenda' && d.agenda_points === 2 && d.pack_code === 'sg')!.code;

const inHand = (s: GameState, side: 'corp' | 'runner', code: string) => {
  const id = giveCard(s, side, code);
  return (side === 'corp' ? s.corp.hq : s.runner.grip).find(c => c.instanceId === id)!;
};

describe('card plans (Jeff, 2026-10-30; plan.cardPlans)', () => {
  it('every plan names a real card of its side', () => {
    for (const [code, plan] of Object.entries(CARD_PLANS)) {
      const s = newGame();
      expect(cardDef(createCardInstance(s, code)).side_code).toBe(plan.side);
    }
  });

  it('Myōshu is worth more in HQ as the Corp saves toward 10 credits with an older agenda out', () => {
    const s = newGame();
    const myoshu = inHand(s, 'corp', '36061');
    s.corp.credits = 2;
    const poor = handPlanWorth(s, myoshu)!;
    s.corp.credits = 9;
    const saved = handPlanWorth(s, myoshu)!;
    expect(saved).toBeGreaterThan(poor);
    const agenda = createCardInstance(s, AGENDA);
    agenda.installedTurn = 'earlier';
    s.corp.servers['remote-1'] = { id: 'remote-1', name: 'Remote Server 1', isRemote: true, ice: [], root: [agenda] };
    s.corp.credits = 10;
    expect(handPlanWorth(s, myoshu)!).toBeGreaterThan(saved);
  });

  it('Myōshu: the planned turn values keeping the saved 10 credits by more than the old flat -1 (retires myoshuSaving)', async () => {
    // the turn planner's end-of-turn view: a Corp planner leaf prices the hand card by card (pricing.ts leafHandByCard; the
    // flip of plan.handByCard this test made went with the switch, 2026-12-03)
    const { plan, withPricing } = await import('../src/ai/pricing');
    const leaf = <T>(fn: () => T): T => withPricing({ leaves: [{ side: 'corp', plan: plan() }] }, fn);
    const s = newGame();
    const agenda = createCardInstance(s, AGENDA);
    agenda.installedTurn = 'earlier';
    s.corp.servers['remote-1'] = { id: 'remote-1', name: 'Remote Server 1', isRemote: true, ice: [], root: [agenda] };
    // each price on its own copy (asked boards are frozen, F3 askedFreeze)
    const spendCost = (st: GameState) => {
      const at10 = structuredClone(st);
      at10.corp.credits = 10;
      const saved = leaf(() => evaluate(at10, 'corp'));
      const at7 = structuredClone(st);
      at7.corp.credits = 7;
      return saved - leaf(() => evaluate(at7, 'corp'));
    };
    const without = spendCost(s);
    inHand(s, 'corp', '36061');
    expect(spendCost(s) - without).toBeGreaterThan(1);
  });

  it('Retribution is worth more once the Runner is tagged', () => {
    const at = (tags: number) => {
      const s = newGame();
      s.runner.rig.programs.push(createCardInstance(s, '30006')); // something to trash (Cleaver: the rig's barrier breaker)
      s.runner.tags = tags;
      return heldWorth(s, inHand(s, 'corp', '30065'), 'corp');
    };
    expect(at(1)).toBeGreaterThan(at(0));
  });

  it('Sell Out and Scrounge are average cards until their setup is in play', () => {
    let s = newGame();
    startRunnerTurn(s);
    const sellOut = inHand(s, 'runner', '36011');
    const scrounge = inHand(s, 'runner', '35004');
    const bareSell = handPlanWorth(s, sellOut)!;
    const bareScrounge = handPlanWorth(s, scrounge)!;
    s = structuredClone(s); // asked boards are frozen (F3 askedFreeze): edit a copy
    [s] = runnerInstall(s, '30034'); // Verbal Plasticity
    s.runner.heap.push(createCardInstance(s, '35032')); // Principia
    expect(s.runner.rig.resources).toHaveLength(1);
    expect(handPlanWorth(s, s.runner.grip.find(c => c.cardCode === '36011')!)!).toBeGreaterThan(bareSell);
    expect(handPlanWorth(s, s.runner.grip.find(c => c.cardCode === '35004')!)!).toBeGreaterThan(bareScrounge);
  });

  it('Chain Reaction gets readier with each central run this turn', () => {
    const s = newGame();
    startRunnerTurn(s);
    const chain = inHand(s, 'runner', '36001');
    const plan = CARD_PLANS['36001'].hand!;
    expect(plan.ready(s, chain)).toBeCloseTo(0.25);
    s.runsThisTurn.push({ server: 'hq', successful: true }, { server: 'rd', successful: true });
    expect(plan.ready(s, chain)).toBeCloseTo(2 / 3);
  });

  it('Knickknack O’Brian makes an installed Principia fuel', () => {
    let s = newGame();
    startRunnerTurn(s);
    s.runner.credits = 20;
    [s] = runnerInstall(s, '35032'); // Principia
    expect(boardPlansWorth(s, 'runner')).toBe(0);
    [s] = runnerInstall(s, '35033'); // Knickknack
    expect(boardPlansWorth(s, 'runner')).toBeGreaterThan(2);
  });

  // RULE-ONE-OWNER: the next burn is the board plan's (principiaFuel), so the entry's loop starts the turn after
  it('Knickknack O’Brian beside Principia: the next burn is paid once, and putting Principia back is still worth it', () => {
    let s = newGame();
    startRunnerTurn(s);
    s.runner.credits = 20;
    [s] = runnerInstall(s, '35033');
    const [both, id] = runnerInstall(structuredClone(s), '35032');
    const principia = both.runner.rig.programs.find(c => c.instanceId === id)!;
    const knick = (b: typeof s) => b.runner.rig.resources.find(c => c.cardCode === '35033')!;
    // The same Principia off the board, in the heap: no fuel, so the loop is all the entry's
    const burned = structuredClone(both);
    burned.runner.rig.programs = burned.runner.rig.programs.filter(c => c.instanceId !== id);
    burned.runner.heap.push(principia);
    const entry = (b: typeof s) => runnerEffect(b, '35033', knick(b))!;
    const firstTurn = entry(burned) - entry(both);
    expect(boardPlansWorth(burned, 'runner')).toBe(0);
    expect(firstTurn).toBeGreaterThan(0);
    // One turn of the loop comes off, not the loop
    expect(entry(both)).toBeGreaterThan(firstTurn);
    // What the plan pays for the installed Principia is more than the turn it takes off the entry
    expect(boardPlansWorth(both, 'runner')).toBeGreaterThan(firstTurn);
  });

  it('a plan priced from card values does not price itself again (Chain Reaction with Corp cards out)', () => {
    const s = newGame();
    startRunnerTurn(s);
    for (let i = 0; i < 3; i++) s.runner.stack.unshift(createCardInstance(s, '36001'));
    const chain = inHand(s, 'runner', '36001');
    s.corp.servers['remote-1'] = { id: 'remote-1', name: 'Remote Server 1', isRemote: true, ice: [], root: [createCardInstance(s, '30071')] };
    expect(Number.isFinite(heldWorth(s, chain, 'runner'))).toBe(true);
  });

  it('a Corp card priced from the damage clock does not loop through Chain Reaction in the deck average (Phật Gioan Baotixita)', () => {
    const s = newGame();
    for (let i = 0; i < 3; i++) s.runner.stack.unshift(createCardInstance(s, '36001'));
    const gioan = createCardInstance(s, '35051');
    gioan.isRezzed = true;
    gioan.tokens.power = 2; // priced on the damage clock, which needs the Runner's average card
    s.corp.servers['remote-1'] = { id: 'remote-1', name: 'Remote Server 1', isRemote: true, ice: [], root: [gioan] };
    expect(Number.isFinite(corpCardValue(gioan, s, 'corp'))).toBe(true); // the loop guard throws in tests
  });
});

