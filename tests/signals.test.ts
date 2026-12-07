import { describe, expect, it } from 'vitest';
import { GameState, SignalEntry, createCardInstance, executeAction, newViewIds, viewFor } from '../src/core';
import { stateFromView } from '../src/core/view/reconstruct';
import { emitSignal, newSignals, shuffleRunnerStack, SIGNALS_KEPT } from '../src/core/engine/signals';
import { removeFromGame } from '../src/core/engine/cardEffects';
import { dealNetDamage } from '../src/core/engine/damage';
import { resolveSubroutine } from '../src/core/engine/ice';
import { answer, cont, giveCard, installCorpForTest, installIceForTest, newGame, keepGoing, newGameAtSetup, play, startRunnerTurn, useAbility } from './helpers';

// Typed engine signals for the UI's animations (GameState.signals, engine/signals.ts): what each sends, and what each
// side's view keeps (multiplayer: a card id or code goes only to a viewer who sees the card's face, rules 4.6.3).

const PALISADE = '30072';
const NICO = '30037';
const BURNER = '34085';
const BEATRIZ = '34028';
const SURE_GAMBLE = '30030';

const signalsAfter = (prev: GameState, next: GameState) =>
  newSignals(prev, next).map(sg => {
    const rest: Partial<SignalEntry> = { ...sg };
    delete rest.seq;
    return rest;
  });

describe('engine signals', () => {
  it('purge is signalled even when no virus counter was removed (Flyswatter, an empty purge animate too)', () => {
    const s = newGame();
    const next = executeAction(s, { type: 'PURGE_VIRUS', player: 'corp' });
    expect(signalsAfter(s, next)).toEqual([{ type: 'purge', removed: 0 }]);
  });

  it('a mulligan is signalled with its side; keeping is not', () => {
    const s = newGameAtSetup(3);
    const side = s.pendingPrompts[0].side;
    const took = answer(s, { kind: 'mulligan', mulligan: true });
    expect(signalsAfter(s, took)).toEqual([{ type: 'shuffle', side }, { type: 'mulligan', side }]);
    const kept = answer(took, { kind: 'mulligan', mulligan: false });
    expect(signalsAfter(took, kept)).toEqual([]);
  });

  it('damage names the card whose script dealt it (an ice subroutine), and a bare call names none', () => {
    const s = newGame();
    const ice = installIceForTest(s, PALISADE, 'hq');
    const iceCard = s.corp.servers.hq.ice.find(c => c.instanceId === ice)!;
    const before = structuredClone(s);
    resolveSubroutine(s, iceCard, { label: 'Do 1 net damage.', resolve: ({ state }) => void dealNetDamage(state, 1) });
    expect(signalsAfter(before, s)).toEqual([
      { type: 'sub_fired', iceId: ice, label: 'Do 1 net damage.' },
      { type: 'damage', damageType: 'net', amount: 1, byCorp: true, sourceId: ice, sourceCode: PALISADE },
    ]);
    const mid = structuredClone(s);
    dealNetDamage(s, 1);
    expect(signalsAfter(mid, s)).toEqual([{ type: 'damage', damageType: 'net', amount: 1, byCorp: true }]);
  });

  it('Burner: the replaced breach is signalled once, as the breach happens (rules 6.9.5)', () => {
    let s = newGame();
    startRunnerTurn(s);
    const id = giveCard(s, 'runner', BURNER);
    s.runner.credits += 10;
    const start = structuredClone(s);
    s = play(s, 'runner', id);
    expect(newSignals(start, s).filter(x => x.type === 'breach_replace')).toEqual([]);
    s = cont(s);
    // Burner's own success ability goes first (reveal 3 HQ cards, 2 onto R&D); then the breach that does not happen
    const [a, b] = (s.pendingPrompts[0] as { candidateIds: string[] }).candidateIds;
    s = keepGoing(answer(s, { kind: 'effect_cards', cardInstanceIds: [a, b] }));
    s = keepGoing(answer(s, { kind: 'effect_choice', optionId: 'top' }));
    s = keepGoing(answer(s, { kind: 'effect_choice', optionId: 'bottom' }));
    expect(s.activeRun).toBeNull();
    expect(signalsAfter(start, s).filter(x => x.type === 'breach_replace')).toEqual([{ type: 'breach_replace', from: 'hq', to: 'none' }]);
  });

  it('Beatriz: run HQ, breach R&D instead, signalled hq -> rd', () => {
    let s = newGame();
    startRunnerTurn(s);
    const b = createCardInstance(s, BEATRIZ);
    s.runner.rig.resources.push(b);
    s.runner.clicks = 4;
    const start = structuredClone(s);
    s = cont(useAbility(s, 'runner', b.instanceId));
    expect(signalsAfter(start, s).filter(x => x.type === 'breach_replace')).toEqual([{ type: 'breach_replace', from: 'hq', to: 'rd' }]);
  });

  it('a card removed from the game is signalled with its owner and where it came from', () => {
    const s = newGame();
    const nico = installCorpForTest(s, NICO, 'remote-1', true);
    const before = structuredClone(s);
    removeFromGame(s, s.corp.servers['remote-1'].root[0]);
    expect(signalsAfter(before, s)).toEqual([{ type: 'rfg', side: 'corp', cardId: nico, from: 'installed' }]);
  });

  it('a played card, a jack out and a stack shuffle are signalled', () => {
    let s = newGame();
    startRunnerTurn(s);
    const id = giveCard(s, 'runner', SURE_GAMBLE);
    const t0 = structuredClone(s);
    s = play(s, 'runner', id);
    expect(signalsAfter(t0, s)).toContainEqual({ type: 'play', side: 'runner', cardId: id, cardCode: SURE_GAMBLE, fromHand: true });
    const t1 = structuredClone(s);
    shuffleRunnerStack(s);
    expect(signalsAfter(t1, s)).toEqual([{ type: 'shuffle', side: 'runner' }]);
    s = executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'archives' });
    expect(s.activeRun?.phase).toBe('movement'); // no ice on Archives: the Runner may jack out before approaching
    const t2 = s;
    s = executeAction(s, { type: 'JACK_OUT', player: 'runner' });
    expect(signalsAfter(t2, s)).toEqual([{ type: 'run_end', server: 'archives', kind: 'jack_out' }]);
  });

  it('keeps only the latest signals, seq counting on; newSignals reads past the last seq seen', () => {
    const s = newGame();
    const before = structuredClone(s);
    for (let i = 0; i < SIGNALS_KEPT + 5; i++) emitSignal(s, { type: 'purge', removed: i });
    expect(s.signals).toHaveLength(SIGNALS_KEPT);
    const fresh = newSignals(before, s);
    expect(fresh).toHaveLength(SIGNALS_KEPT);
    expect(fresh[fresh.length - 1].seq).toBe((before.signals?.at(-1)?.seq ?? 0) + SIGNALS_KEPT + 5);
    expect(newSignals(s, s)).toEqual([]);
    expect(newSignals(s, before)).toEqual([]); // back to an earlier state (undo): nothing new
  });
});

describe('signals in each side\'s view (multiplayer hidden information)', () => {
  /** A state whose last signals are damage from `sourceId` and a removed card. */
  function withSignals(s: GameState, sourceId: string, sourceCode: string, removedId: string): GameState {
    emitSignal(s, { type: 'damage', damageType: 'net', amount: 1, byCorp: true, sourceId, sourceCode });
    emitSignal(s, { type: 'rfg', side: 'corp', cardId: removedId, from: 'installed' });
    return s;
  }
  const sig = (signals: SignalEntry[] | undefined, type: SignalEntry['type']) => signals!.filter(x => x.type === type).at(-1)!;

  it('a damage source facedown to the viewer is left out (id and code); the side that sees it gets it remapped', () => {
    const s = newGame();
    const hidden = installCorpForTest(s, NICO, 'remote-1', false); // unrezzed: facedown to the Runner (4.6.3)
    const gone = installCorpForTest(s, NICO, 'remote-2', true);
    removeFromGame(s, s.corp.servers['remote-2'].root[0]);
    withSignals(s, hidden, NICO, gone);

    const runner = viewFor(s, 'runner', newViewIds(), 'g');
    const dmgR = sig(runner.view.signals, 'damage');
    expect(dmgR).not.toHaveProperty('sourceId');
    expect(dmgR).not.toHaveProperty('sourceCode');
    expect(dmgR).toMatchObject({ type: 'damage', amount: 1, damageType: 'net' });

    const corp = viewFor(s, 'corp', newViewIds(), 'g');
    const dmgC = sig(corp.view.signals, 'damage') as Extract<SignalEntry, { type: 'damage' }>;
    expect(dmgC.sourceCode).toBe(NICO);
    expect(corp.ids.real[dmgC.sourceId!]).toBe(hidden);

    // A subroutine on ice the Runner can't see: which ice and which subroutine are left out for the Runner only
    emitSignal(s, { type: 'sub_fired', iceId: hidden, label: 'secret' });
    expect(viewFor(s, 'runner', newViewIds(), 'g').view.signals!.at(-1)).toEqual({ type: 'sub_fired', seq: s.signals!.at(-1)!.seq });
    expect(viewFor(s, 'corp', newViewIds(), 'g').view.signals!.at(-1)).toMatchObject({ type: 'sub_fired', label: 'secret' });

    // The removed card is open to both (4.9.6), under each viewer's own id
    for (const v of [runner, corp]) {
      const rfg = sig(v.view.signals, 'rfg') as Extract<SignalEntry, { type: 'rfg' }>;
      expect(v.ids.real[rfg.cardId]).toBe(gone);
      expect(JSON.stringify(v.view.signals)).not.toMatch(/inst-/);
    }
  });

  it('a damage source the viewer sees faceup keeps its id (as the viewer\'s id) and code; seq survives the view and the rebuilt state', () => {
    const s = newGame();
    const ice = installIceForTest(s, PALISADE, 'hq', true);
    const extra = createCardInstance(s, NICO);
    s.removedFromGame.push(extra);
    withSignals(s, ice, PALISADE, extra.instanceId);
    const runner = viewFor(s, 'runner', newViewIds(), 'g');
    const dmg = sig(runner.view.signals, 'damage') as Extract<SignalEntry, { type: 'damage' }>;
    expect(runner.ids.real[dmg.sourceId!]).toBe(ice);
    expect(dmg.sourceCode).toBe(PALISADE);
    expect(runner.view.signals!.map(x => x.seq)).toEqual(s.signals!.map(x => x.seq));
    const rebuilt = stateFromView(runner.view);
    expect(rebuilt.signals).toEqual(runner.view.signals);
  });
});
