import { describe, expect, it } from 'vitest';
import { GameState, SignalEntry, createCardInstance, executeAction, newViewIds, viewFor } from '../src/core';
import { stateFromView } from '../src/core/view/reconstruct';
import { newSignals, signalReveal } from '../src/core/engine/signals';
import { derez, swapIce, syncDerivedStats } from '../src/core/engine/cardEffects';
import { grantRunSubroutines } from '../src/core/engine/ice';
import { revealInHand } from '../src/core/engine/helpers';
import { detectTableFx } from '../src/ui/tableFx';
import { answer, installCorpForTest, installIceForTest, newGame, rezForTest, run, runIntoFirstIce, setIdentity, useAbility } from './helpers';

// Hooks for table animations not built yet: the engine's reveal and id_fired signals, and detectTableFx's `hooks`
// (derez, moves, counters, hosting, subroutines, memory, hand size, run credits). Multiplayer: a revealed card's code
// is public (rules 1.21.3) but its id goes only to a viewer who sees its face (4.6.3).

const PALISADE = '30072';
const NICO = '30037';
const OFFWORLD = '30067';
const BUILT_TO_LAST = '30059';
const THUNDERBOLT = '34096';
const PERFECT_RECALL = '36035'; // Thunderbolt Armaments: its granted subroutines

const fresh = (prev: GameState, next: GameState) => newSignals(prev, next);
const hooksOf = (prev: GameState, next: GameState) => detectTableFx(prev, next, null).hooks;

describe('engine signals for the table hooks', () => {
  it('an identity whose ability resolves sends id_fired; one whose condition fails sends nothing (Built to Last)', () => {
    let s = newGame();
    setIdentity(s, 'corp', BUILT_TO_LAST);
    const id = installCorpForTest(s, OFFWORLD, 'remote-1');
    const t0 = s;
    s = executeAction(s, { type: 'ADVANCE_CARD', player: 'corp', cardInstanceId: id, serverId: 'remote-1' });
    expect(fresh(t0, s).filter(x => x.type === 'id_fired')).toEqual([
      expect.objectContaining({ type: 'id_fired', side: 'corp', cardId: s.corp.identity.instanceId, cardCode: BUILT_TO_LAST }),
    ]);
    const t1 = s;
    s = executeAction(s, { type: 'ADVANCE_CARD', player: 'corp', cardInstanceId: id, serverId: 'remote-1' });
    expect(fresh(t1, s).filter(x => x.type === 'id_fired')).toEqual([]);
  });

  it('a reveal is signalled with code and id; noting a known card into a hand (revealInHand) is not a new reveal', () => {
    const s = newGame();
    const card = s.corp.hq[0];
    const t0 = structuredClone(s);
    revealInHand(s, 'corp', [card]);
    expect(fresh(t0, s)).toEqual([]);
    signalReveal(s, 'corp', [card]);
    expect(fresh(t0, s)).toEqual([expect.objectContaining({ type: 'reveal', side: 'corp', cards: [{ id: card.instanceId, code: card.cardCode }] })]);
  });

  it('Perfect Recall: revealing a card in HQ is signalled once', () => {
    let s = newGame();
    const pr = installCorpForTest(s, PERFECT_RECALL, 'remote-1');
    s = rezForTest(s, pr);
    installCorpForTest(s, OFFWORLD, 'remote-1');
    s = run(s, 'remote-1');
    s = useAbility(s, 'corp', pr);
    const target = s.corp.hq[0];
    const t0 = s;
    s = answer(s, { kind: 'effect_cards', cardInstanceIds: [target.instanceId] });
    expect(fresh(t0, s).filter(x => x.type === 'reveal')).toEqual([
      expect.objectContaining({ side: 'corp', cards: [{ id: target.instanceId, code: target.cardCode }] }),
    ]);
  });

  it('in each view: a revealed card in a hidden hand keeps its code but not its id; its owner gets both', () => {
    const s = newGame();
    const card = s.corp.hq[0];
    signalReveal(s, 'corp', [card]);
    const last = (signals: SignalEntry[] | undefined) => signals!.filter(x => x.type === 'reveal').at(-1) as Extract<SignalEntry, { type: 'reveal' }>;

    const runner = viewFor(s, 'runner', newViewIds(), 'g');
    expect(last(runner.view.signals).cards).toEqual([{ code: card.cardCode }]);
    expect(JSON.stringify(runner.view.signals)).not.toMatch(/inst-/);

    const corp = viewFor(s, 'corp', newViewIds(), 'g');
    const seen = last(corp.view.signals).cards[0];
    expect(seen.code).toBe(card.cardCode);
    expect(corp.ids.real[seen.id!]).toBe(card.instanceId);

    // The rebuilt state carries it, and the detector passes it on in the viewer's ids
    const before = stateFromView(viewFor(newGame(), 'runner', newViewIds(), 'g').view);
    const after = stateFromView(runner.view);
    expect(detectTableFx({ ...before, id: after.id, signals: [] }, after).hooks.reveals).toEqual([{ side: 'corp', cards: [{ code: card.cardCode }] }]);
  });

  it('id_fired keeps the identity in both views (identities are faceup)', () => {
    let s = newGame();
    setIdentity(s, 'corp', BUILT_TO_LAST);
    const id = installCorpForTest(s, OFFWORLD, 'remote-1');
    s = executeAction(s, { type: 'ADVANCE_CARD', player: 'corp', cardInstanceId: id, serverId: 'remote-1' });
    for (const side of ['corp', 'runner'] as const) {
      const v = viewFor(s, side, newViewIds(), 'g');
      const sg = v.view.signals!.filter(x => x.type === 'id_fired').at(-1) as Extract<SignalEntry, { type: 'id_fired' }>;
      expect(v.ids.real[sg.cardId!]).toBe(s.corp.identity.instanceId);
      expect(sg.cardCode).toBe(BUILT_TO_LAST);
    }
  });
});

describe('detectTableFx hooks', () => {
  it('nothing happened: every hook is empty', () => {
    const s = newGame();
    expect(hooksOf(s, structuredClone(s))).toEqual({
      identityFired: [], reveals: [], derezzed: [], moved: [], counters: [], hosting: [], subroutines: [], memoryDelta: 0, handSize: [], runCredits: [],
    });
  });

  it('derez: a rezzed card turned facedown in place', () => {
    const s = newGame();
    const ice = installIceForTest(s, PALISADE, 'hq', true);
    const prev = structuredClone(s);
    derez(s, s.corp.servers.hq.ice[0]);
    expect(hooksOf(prev, s).derezzed).toEqual([{ cardId: ice, serverId: 'hq' }]);
  });

  it('swapped ice is moved (rules 8.8.3); installing more ice in front moves nothing', () => {
    const s = newGame();
    const a = installIceForTest(s, PALISADE, 'hq', true);
    const b = installIceForTest(s, PALISADE, 'rd', true);
    const prev = structuredClone(s);
    swapIce(s, a, b);
    expect(hooksOf(prev, s).moved).toEqual([
      { cardId: b, location: 'ice', fromServer: 'rd', toServer: 'hq', fromIndex: 0, toIndex: 0 },
      { cardId: a, location: 'ice', fromServer: 'hq', toServer: 'rd', fromIndex: 0, toIndex: 0 },
    ]);
    const prev2 = structuredClone(s);
    installIceForTest(s, PALISADE, 'hq', true);
    expect(hooksOf(prev2, s).moved).toEqual([]);
  });

  it('counters other than advancement counters, by kind', () => {
    const s = newGame();
    const nico = installCorpForTest(s, NICO, 'remote-1', true);
    const prev = structuredClone(s);
    const card = s.corp.servers['remote-1'].root[0];
    card.tokens = { ...card.tokens, credit: (card.tokens?.credit ?? 0) - 2, power: 1 };
    card.advancementCounters += 1;
    expect(hooksOf(prev, s).counters).toEqual([
      { cardId: nico, counter: 'credit', delta: -2 },
      { cardId: nico, counter: 'power', delta: 1 },
    ]);
  });

  it('hosting: a card put on a host and taken off it', () => {
    const s = newGame();
    installCorpForTest(s, NICO, 'remote-1', true);
    const host = s.corp.servers['remote-1'].root[0];
    const guest = createCardInstance(s, PALISADE);
    const prev = structuredClone(s);
    host.hostedCards = [guest];
    expect(hooksOf(prev, s).hosting).toEqual([{ cardId: guest.instanceId, from: null, to: host.instanceId }]);
    const prev2 = structuredClone(s);
    host.hostedCards = [];
    expect(hooksOf(prev2, s).hosting).toEqual([]); // left the table: the card flights show it
  });

  it('subroutines gained for the run; memory, hand size and run credits', () => {
    let s = newGame();
    installIceForTest(s, PALISADE, 'hq', true);
    s = runIntoFirstIce(s, 'hq');
    expect(s.activeRun).toBeTruthy();
    const prev = structuredClone(s);
    const ice = s.corp.servers.hq.ice[0];
    grantRunSubroutines(s, ice, THUNDERBOLT, 0, 2);
    s.activeRun!.bonusCredits += 3;
    s.runner.coreDamage += 1;
    syncDerivedStats(s);
    s.runner.memoryUnitsTotal += 1;
    const hooks = hooksOf(prev, s);
    expect(hooks.subroutines).toEqual([{ iceId: ice.instanceId, delta: 2 }]);
    expect(hooks.runCredits).toEqual([{ pool: 'bonus', delta: 3 }]);
    expect(hooks.handSize).toEqual([{ side: 'runner', delta: -1 }]);
    expect(hooks.memoryDelta).toBe(1);
  });
});
