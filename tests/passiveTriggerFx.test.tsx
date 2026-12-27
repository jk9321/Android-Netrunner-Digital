import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { GameState, SignalEntry, executeAction, newViewIds, viewFor } from '../src/core';
import { emitSignal, newSignals } from '../src/core/engine/signals';
import { CardView } from '../src/ui/components/CardView';
import { GameStateContext, cardTurnLimitStatus } from '../src/ui/liveValues';
import { TabletopHoverContext } from '../src/ui/tabletopHover';
import { clearTableFx, detectTableFx, emitTableFx } from '../src/ui/tableFx';
import {
  answer,
  cont,
  giveCard,
  installCorpForTest,
  newGame,
  passTurn,
  rezForTest,
  run,
  runnerInstall,
  startRunnerTurn,
} from './helpers';

const ZENIT_CHIP = '33079'; // Hardware: firstEachTurn successful central run -> draw 1
const TRANQUILITY = '26105'; // Upgrade: server-bucketed firstEachTurn root install
const NICO = '30037'; // Asset: uncapped start-of-turn drip (no 1/turn cap)
const OFFWORLD = '30067'; // Agenda

/** Completes an uniced run through approach -> successful -> breach end. */
function completeSuccessfulRun(state: GameState, serverId: string): GameState {
  let s = run(state, serverId);
  for (let i = 0; i < 8 && s.activeRun; i++) {
    if (s.pendingPrompts.length > 0) break;
    s = cont(s);
  }
  return s;
}

afterEach(() => {
  clearTableFx();
});

describe('passive card firing signals & Top Rail turn-limit status', () => {
  it('emits card_fired when a passive board permanent triggers, and skips on repeat same turn (Zenit Chip)', () => {
    let s = newGame();
    startRunnerTurn(s);
    s.runner.credits = 20;
    const [afterInstall, zenitId] = runnerInstall(s, ZENIT_CHIP);
    s = afterInstall;
    const zenit = s.runner.rig.hardware.find(c => c.instanceId === zenitId)!;
    expect(cardTurnLimitStatus(s, zenit)).toBe('armed');

    // First successful central run triggers Zenit Chip -> emits card_fired & marks spent
    const before = s;
    s = completeSuccessfulRun(s, 'archives');
    const fired = newSignals(before, s).filter(x => x.type === 'card_fired' && x.cardId === zenitId);
    expect(fired).toEqual([
      expect.objectContaining({ type: 'card_fired', side: 'runner', cardId: zenitId, cardCode: ZENIT_CHIP }),
    ]);

    const fx = detectTableFx(before, s, null);
    expect(fx.passiveTriggers).toEqual([{ cardId: zenitId, side: 'runner', cardCode: ZENIT_CHIP }]);
    expect(cardTurnLimitStatus(s, s.runner.rig.hardware.find(c => c.instanceId === zenitId)!)).toBe('spent');

    // Second central run same turn: Zenit does not fire again
    const before2 = s;
    s = completeSuccessfulRun(s, 'archives');
    expect(newSignals(before2, s).filter(x => x.type === 'card_fired' && x.cardId === zenitId)).toEqual([]);

    // Passing the turn re-arms the Top Rail
    s = passTurn(s);
    expect(cardTurnLimitStatus(s, s.runner.rig.hardware.find(c => c.instanceId === zenitId)!)).toBe('armed');
  });

  it('tracks server-bucketed firstEachTurn upgrades, fires on prompt resolution, and ignores unrezzed/uncapped cards', () => {
    let s = newGame();
    const trqId = installCorpForTest(s, TRANQUILITY, 'remote-10');
    const nicoId = installCorpForTest(s, NICO, 'remote-11');
    s = rezForTest(s, nicoId);

    // Unrezzed upgrade gets no rail; uncapped rezzed asset gets no rail
    const unrezzedTrq = s.corp.servers['remote-10'].root.find(c => c.instanceId === trqId)!;
    const rezzedNico = s.corp.servers['remote-11'].root.find(c => c.instanceId === nicoId)!;
    expect(cardTurnLimitStatus(s, unrezzedTrq)).toBeNull();
    expect(cardTurnLimitStatus(s, rezzedNico)).toBeNull();

    // Rezzing Tranquility Home Grid arms its Top Rail
    s = rezForTest(s, trqId);
    expect(cardTurnLimitStatus(s, s.corp.servers['remote-10'].root.find(c => c.instanceId === trqId)!)).toBe('armed');

    // Installing in a DIFFERENT server keeps remote-10's Tranquility armed
    const off1 = giveCard(s, 'corp', OFFWORLD);
    s = executeAction(s, { type: 'INSTALL_CARD', player: 'corp', cardInstanceId: off1, asNewRemote: true });
    expect(cardTurnLimitStatus(s, s.corp.servers['remote-10'].root.find(c => c.instanceId === trqId)!)).toBe('armed');

    // Installing in remote-10 spends Tranquility Home Grid's Top Rail and queues its choice prompt
    const off2 = giveCard(s, 'corp', OFFWORLD);
    s = executeAction(s, { type: 'INSTALL_CARD', player: 'corp', cardInstanceId: off2, targetServerId: 'remote-10' });
    expect(cardTurnLimitStatus(s, s.corp.servers['remote-10'].root.find(c => c.instanceId === trqId)!)).toBe('spent');

    // Answering the prompt resolves Tranquility Home Grid and emits card_fired
    const beforeAnswer = s;
    s = answer(s, { kind: 'effect_choice', optionId: 'credits' });
    expect(newSignals(beforeAnswer, s).filter(x => x.type === 'card_fired' && x.cardId === trqId)).toEqual([
      expect.objectContaining({ type: 'card_fired', side: 'corp', cardId: trqId, cardCode: TRANQUILITY }),
    ]);
  });

  it('redacts card_fired in multiplayer views: keeps id/code when faceup, strips both when hidden', () => {
    let s = newGame();
    startRunnerTurn(s);
    s.runner.credits = 20;
    const [afterInstall, zenitId] = runnerInstall(s, ZENIT_CHIP);
    s = completeSuccessfulRun(afterInstall, 'archives');

    // Faceup Runner card is visible to both views with remapped viewer ids
    for (const side of ['corp', 'runner'] as const) {
      const v = viewFor(s, side, newViewIds(), 'g');
      const sg = v.view.signals!.filter(x => x.type === 'card_fired').at(-1) as Extract<SignalEntry, { type: 'card_fired' }>;
      expect(v.ids.real[sg.cardId!]).toBe(zenitId);
      expect(sg.cardCode).toBe(ZENIT_CHIP);
    }

    // A signal referencing a hidden card in HQ has both cardId and cardCode stripped from the Runner's view
    const hiddenCard = s.corp.hq[0];
    emitSignal(s, { type: 'card_fired', side: 'corp', cardId: hiddenCard.instanceId, cardCode: hiddenCard.cardCode });
    const runnerView = viewFor(s, 'runner', newViewIds(), 'g');
    const redacted = runnerView.view.signals!.at(-1) as Extract<SignalEntry, { type: 'card_fired' }>;
    expect(redacted.type).toBe('card_fired');
    expect(redacted.cardId).toBeUndefined();
    expect(redacted.cardCode).toBeUndefined();
    expect(JSON.stringify(runnerView.view.signals)).not.toMatch(/inst-/);
  });

  it('renders Top Rail armed/spent states and Split Rim Trace markup on CardView when triggered', () => {
    let s = newGame();
    startRunnerTurn(s);
    s.runner.credits = 20;
    const [afterInstall, zenitId] = runnerInstall(s, ZENIT_CHIP);
    s = afterInstall;
    const zenit = s.runner.rig.hardware.find(c => c.instanceId === zenitId)!;

    const armedHtml = renderToStaticMarkup(
      <GameStateContext.Provider value={s}>
        <TabletopHoverContext.Provider value={true}>
          <CardView card={zenit} />
        </TabletopHoverContext.Provider>
      </GameStateContext.Provider>,
    );
    expect(armedHtml).toContain(`data-testid="turn-rail-${zenitId}"`);
    expect(armedHtml).toContain('data-turn-rail="armed"');
    expect(armedHtml).toContain('fx-turn-rail-armed-runner');
    expect(armedHtml).not.toContain(`data-testid="card-trigger-fx-${zenitId}"`);

    // Trigger Zenit Chip via a successful run and emit table FX
    const before = s;
    s = completeSuccessfulRun(s, 'archives');
    const updatedZenit = s.runner.rig.hardware.find(c => c.instanceId === zenitId)!;
    emitTableFx(before, s, null);

    const triggeredHtml = renderToStaticMarkup(
      <GameStateContext.Provider value={s}>
        <TabletopHoverContext.Provider value={true}>
          <CardView card={updatedZenit} />
        </TabletopHoverContext.Provider>
      </GameStateContext.Provider>,
    );
    expect(triggeredHtml).toContain(`data-testid="turn-rail-${zenitId}"`);
    expect(triggeredHtml).toContain('data-turn-rail="spent"');
    expect(triggeredHtml).toContain('fx-turn-rail-spent');
    expect(triggeredHtml).toContain(`data-testid="card-trigger-fx-${zenitId}"`);
    expect(triggeredHtml).toContain('data-trigger-side="runner"');
  });
});
