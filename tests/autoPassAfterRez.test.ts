/**
 * Auto stops: after the person rezzes the approached ice (or the last card they could rez at the
 * attacked server), the Pass is sent for them (Jeff 2026-12-01). The Corp keeps priority after
 * rezzing (rules 9.2.4c, 9.2.7e-f), so the engine is unchanged and the Pass is an ordinary move.
 */
import { describe, expect, it } from 'vitest';
import { GameState, SideCode, StopLevel, actingSide, currentStep, executeAction, getLegalActions } from '../src/core';
import { LocalTable } from '../src/ui/table';
import { autoPassAfterOption } from '../src/ui/controllerShared';
import { installCorpForTest, installIceForTest, newGame, startRunnerTurn } from './helpers';

const PALISADE = '30072'; // Barrier, rez 3
const MANEGARM = '30042'; // Upgrade, rez 2
const hooks = { confirm: async () => true, alert: () => {} };

const stops = (state: GameState, level: StopLevel): GameState =>
  (['corp', 'runner'] as SideCode[]).reduce((s, side) => executeAction(s, { type: 'SET_STOPS', player: side, level }), state);

/** Plays passes / Continue until the Corp holds priority in `step`. */
function toCorpWindow(state: GameState, step: string): GameState {
  for (let i = 0; i < 50; i++) {
    if (currentStep(state) === step && actingSide(state) === 'corp') return state;
    const side = actingSide(state)!;
    const legal = getLegalActions(state, side);
    const move = legal.find(a => a.type === 'PASS') ?? legal.find(a => a.type === 'CONTINUE_RUN') ?? legal.find(a => a.type === 'RESOLVE_PROMPT');
    if (!move) throw new Error(`stuck: ${legal.map(a => a.type).join(', ')}`);
    state = executeAction(state, move);
  }
  throw new Error(`never reached ${step}`);
}

describe('auto Pass after a rez (auto stops)', () => {
  it('passes for the Corp once the approached ice is rezzed; on ALL the stop stays', async () => {
    for (const level of ['auto', 'full'] as const) {
      let state = stops(newGame(), level);
      installIceForTest(state, PALISADE, 'hq', false);
      installCorpForTest(state, MANEGARM, 'remote-1'); // rezzable elsewhere: not what this window stopped for
      state.corp.credits = 20;
      startRunnerTurn(state);
      state = executeAction(state, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'hq' });
      state = toCorpWindow(state, 'approach_ice');
      const table = new LocalTable(state, null, hooks);
      const corp = table.seatFor('corp');
      // Before the rez: nothing used yet, no Pass sent
      expect(autoPassAfterOption(corp, 'corp')).toBeNull();
      const rez = corp.legal.find(a => a.type === 'REZ_CARD' && a.cardInstanceId === corp.state.corp.servers.hq.ice[0].instanceId)!;
      await corp.act(rez);
      const after = table.seatFor('corp');
      expect(after.state.corp.servers.hq.ice[0].isRezzed).toBe(true);
      expect(actingSide(table.state)).toBe('corp');
      const pass = autoPassAfterOption(after, 'corp');
      // The controller sends it only on auto; the helper's answer is the same either way
      expect(pass).toEqual({ type: 'PASS', player: 'corp' });
      if (level === 'auto') {
        await after.act(pass!);
        expect({ step: currentStep(table.state), holder: actingSide(table.state) }).toEqual({ step: 'approach_ice', holder: 'runner' });
      }
    }
  });

  it('keeps the Corp at the server while another card there can still be rezzed', async () => {
    let state = stops(newGame(), 'auto');
    installCorpForTest(state, MANEGARM, 'hq');
    installCorpForTest(state, MANEGARM, 'hq');
    state.corp.credits = 20;
    startRunnerTurn(state);
    state = executeAction(state, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'hq' });
    state = toCorpWindow(state, 'approach_server');
    const table = new LocalTable(state, null, hooks);
    const rezzes = () => table.seatFor('corp').legal.filter(a => a.type === 'REZ_CARD');
    await table.seatFor('corp').act(rezzes()[0]);
    expect(autoPassAfterOption(table.seatFor('corp'), 'corp')).toBeNull();
    await table.seatFor('corp').act(rezzes()[0]);
    expect(autoPassAfterOption(table.seatFor('corp'), 'corp')).toEqual({ type: 'PASS', player: 'corp' });
  });
});
