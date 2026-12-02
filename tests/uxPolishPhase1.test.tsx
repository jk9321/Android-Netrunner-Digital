import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createInitialGameState, executeAction, GameState, LogEntry } from '../src/core';
import { deckGameSetup, DEFAULT_CORP_DECK, DEFAULT_RUNNER_DECK } from '../src/data/decks';
import { LocalTable } from '../src/ui/table';
import { SeatContext } from '../src/ui/seat';
import { seatInstallReplacement } from '../src/ui/seatLegality';
import { LogFeed } from '../src/ui/components/LogFeed';
import { CorpInstallOptions } from '../src/ui/components/CorpInstallOptions';
import { RunnerActions } from '../src/ui/components/ActionBars';
import { RunOverlay } from '../src/ui/components/RunOverlay';
import { GameOverModal } from '../src/ui/components/GameOverModal';
import { HandoffScreen } from '../src/ui/components/HandoffScreen';
import { MobileGameShell } from '../src/ui/mobile/MobileGameShell';
import { GameStateContext } from '../src/ui/liveValues';
import { PhaseTracker } from '../src/ui/components/PhaseTracker';
import { ScoreBoard } from '../src/ui/components/ScoreBoard';
import { CorpBoard } from '../src/ui/components/CorpBoard';
import { RunnerBoard } from '../src/ui/components/RunnerBoard';
import { GameHeader } from '../src/ui/components/GameHeader';
import { runDestinationLabel } from '../src/ui/cardLabels';
import type { GameController } from '../src/ui/useGameController';
import { RunFlag, setRunFlag } from '../src/core/engine/flags';

function startedGame(seed = 42): GameState {
  let state = createInitialGameState(deckGameSetup(seed, DEFAULT_CORP_DECK, DEFAULT_RUNNER_DECK));
  while (state.pendingPrompts.length > 0) {
    const p = state.pendingPrompts[0];
    state = executeAction(state, { type: 'RESOLVE_PROMPT', player: p.side, promptId: p.id, choice: { kind: 'mulligan', mulligan: false } });
  }
  if (state.turnStep?.kind === 'corp_turn_start') {
    state = executeAction(state, { type: 'START_TURN', player: 'corp' });
  }
  return state;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Phase 1 tabletop UX polish', () => {
  it('renders Turn # dividers in LogFeed whenever turnNumber changes', () => {
    const logs: LogEntry[] = [
      { id: 'l1', turnNumber: 0, player: 'system', message: 'Game started.' },
      { id: 'l2', turnNumber: 1, player: 'corp', message: 'Corp gained 1 credit.' },
      { id: 'l3', turnNumber: 1, player: 'corp', message: 'Corp drew a card.' },
      { id: 'l4', turnNumber: 2, player: 'runner', message: 'Runner gained 1 credit.' },
    ];

    const runnerHtml = renderToStaticMarkup(<LogFeed logs={logs} viewer="runner" themeSide="runner" />);
    expect(runnerHtml.match(/data-testid="log-turn-divider"/g)?.length).toBe(3);
    expect(runnerHtml).toContain('// Setup');
    expect(runnerHtml).toContain('// Turn 1');
    expect(runnerHtml).toContain('// Turn 2');

    const corpHtml = renderToStaticMarkup(<LogFeed logs={logs} viewer="corp" themeSide="corp" />);
    expect(corpHtml.match(/data-testid="log-turn-divider"/g)?.length).toBe(3);
    expect(corpHtml).toContain('>Setup<');
    expect(corpHtml).toContain('>Turn 1<');
    expect(corpHtml).toContain('>Turn 2<');
  });

  it('shows a Cancel button in CorpInstallOptions to disarm board install targeting', () => {
    const state = startedGame(7);
    const table = new LocalTable(state, null, { confirm: async () => true, alert: () => {} });
    const seat = table.seatFor('corp');
    const installable = seat.state.corp.hq.find(c => c.cardCode !== '30075') ?? seat.state.corp.hq[0];

    const html = renderToStaticMarkup(
      <SeatContext.Provider value={seat}>
        <CorpInstallOptions state={seat.state} card={installable} onAction={() => {}} onCancel={() => {}} />
      </SeatContext.Provider>,
    );
    expect(html).toContain('data-testid="cancel-install-selection"');
    expect(html).toContain('Cancel');
  });

  it('labels Runner install button with the selected card title instead of generic Install Card', () => {
    let state = startedGame(12);
    // Pass Corp turn to reach Runner turn
    for (let i = 0; i < 3; i++) state = executeAction(state, { type: 'GAIN_CREDIT', player: 'corp' });
    state = executeAction(state, { type: 'END_TURN', player: 'corp' });
    while (state.pendingPrompts.length > 0) {
      const p = state.pendingPrompts[0];
      if (p.kind === 'discard') {
        state = executeAction(state, {
          type: 'RESOLVE_PROMPT',
          player: 'corp',
          promptId: p.id,
          choice: { kind: 'discard', cardInstanceIds: state.corp.hq.slice(0, p.count).map(c => c.instanceId) },
        });
      } else break;
    }
    state.runner.credits = 20;
    const nonEvent = state.runner.grip.find(c => c.cardCode === '30006' || c.cardCode === '30007' || c.cardCode === '30008' || c.cardCode === '30009' || c.cardCode === '30025' || c.cardCode === '30026') ??
      state.runner.grip.find(c => !['30030', '30031', '30032', '30033', '30034', '30035'].includes(c.cardCode));
    expect(nonEvent).toBeTruthy();

    const table = new LocalTable(state, null, { confirm: async () => true, alert: () => {} });
    const seat = table.seatFor('runner');
    const selected = seat.state.runner.grip.find(c => c.cardCode === nonEvent!.cardCode)!;
    const html = renderToStaticMarkup(
      <SeatContext.Provider value={seat}>
        <RunnerActions state={seat.state} selectedCard={selected} onAction={() => {}} section="dock" />
      </SeatContext.Provider>,
    );
    expect(html).not.toContain('Install Card');
    expect(html).toContain('Install ');
  });

  it('seatInstallReplacement flags online installs that replace installed cards without touching real state', () => {
    let state = startedGame(21);
    // Give Corp two assets/agendas in HQ and install one into Remote 1
    const first = state.corp.hq.find(c => c.cardCode === '30067' || c.cardCode === '30068' || c.cardCode === '30069' || c.cardCode === '30070' || c.cardCode === '30071' || c.cardCode === '30072');
    const second = state.corp.hq.find(c => c.instanceId !== first?.instanceId && (c.cardCode === '30067' || c.cardCode === '30068' || c.cardCode === '30069' || c.cardCode === '30070' || c.cardCode === '30071' || c.cardCode === '30072'));
    if (!first || !second) {
      // Synthesize a guaranteed two-asset hand in a fresh clone
      state = structuredClone(state);
      state.corp.hq[0].cardCode = '30070'; // Nico Campaign (asset)
      state.corp.hq[1].cardCode = '30071'; // Regolith Mining License (asset)
    }
    const cardA = first ?? state.corp.hq[0];
    const cardB = second ?? state.corp.hq[1];
    state = executeAction(state, { type: 'INSTALL_CARD', player: 'corp', cardInstanceId: cardA.instanceId });

    // Reconstruct the Corp's viewer state (exact same stateFromView(viewFor(...)) shape OnlineTable holds)
    const table = new LocalTable(state, null, { confirm: async () => true, alert: () => {} });
    const corpSeat = table.seatFor('corp');
    const recon = corpSeat.state;
    const remoteId = Object.keys(recon.corp.servers).find(id => id.startsWith('remote'))!;
    const reconCardB = recon.corp.hq.find(c => c.cardCode === cardB.cardCode)!;

    // Installing into a new remote does not replace anything
    const intoNew = seatInstallReplacement(
      corpSeat,
      { type: 'INSTALL_CARD', player: 'corp', cardInstanceId: reconCardB.instanceId },
    );
    expect(intoNew).toBeNull();

    // Installing into the occupied remote flags replacement confirmation
    const intoOccupied = seatInstallReplacement(
      corpSeat,
      { type: 'INSTALL_CARD', player: 'corp', cardInstanceId: reconCardB.instanceId, targetServerId: remoteId },
    );
    expect(intoOccupied).not.toBeNull();
    expect(intoOccupied!.title).toBe('Replace installed card?');
    expect(intoOccupied!.message).toContain('will trash');
  });

  it('applies Corp Obsidian Glass styling across RunOverlay, GameOverModal, and HandoffScreen', () => {
    let state = startedGame(9);
    for (let i = 0; i < 3; i++) state = executeAction(state, { type: 'GAIN_CREDIT', player: 'corp' });
    state = executeAction(state, { type: 'END_TURN', player: 'corp' });
    while (state.pendingPrompts.length > 0) {
      const p = state.pendingPrompts[0];
      if (p.kind === 'discard') {
        state = executeAction(state, {
          type: 'RESOLVE_PROMPT',
          player: 'corp',
          promptId: p.id,
          choice: { kind: 'discard', cardInstanceIds: state.corp.hq.slice(0, p.count).map(c => c.instanceId) },
        });
      } else break;
    }
    state = executeAction(state, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'hq' });
    const table = new LocalTable(state, null, { confirm: async () => true, alert: () => {} });
    const seat = table.seatFor('corp');

    const runHtml = renderToStaticMarkup(
      <SeatContext.Provider value={seat}>
        <RunOverlay
          state={seat.state}
          onContinueRun={() => {}}
          onJackOut={() => {}}
          runnerControls={false}
          canPeekCorp
          onAction={() => {}}
          docked
          themeSide="corp"
        />
      </SeatContext.Provider>,
    );
    expect(runHtml).toContain('corp-glass-panel');
    expect(runHtml).toContain('font-corp');

    const overHtml = renderToStaticMarkup(
      <GameOverModal
        winner="corp"
        reason="Corp scored 7 agenda points"
        corpScore={7}
        runnerScore={2}
        turnNumber={8}
        humanSide="corp"
        onDeckSelect={() => {}}
        minimized={false}
        onMinimizedChange={() => {}}
        themeSide="corp"
      />,
    );
    expect(overHtml).toContain('corp-glass-panel');

    const handoffHtml = renderToStaticMarkup(<HandoffScreen to="corp" reason="turn" onReady={() => {}} />);
    expect(handoffHtml).toContain('corp-glass-panel');
    expect(handoffHtml).toContain('Pass to the Corp');
  });

  it('wires MobileGameShell victory banner Again button with data-testid and prefers onRematch locally', () => {
    vi.stubGlobal('document', { documentElement: { dataset: {} } });
    const state = startedGame(5);
    state.winner = 'runner';
    state.winReason = 'Runner stole 7 agenda points';
    const table = new LocalTable(state, null, { confirm: async () => true, alert: () => {} });
    const seat = table.seatFor('both');
    const onNewGame = vi.fn();
    const onRematch = vi.fn();
    const ctl: GameController = {
      seat,
      gameState: seat.state,
      handleAction: async () => {},
      cancelChoice: undefined,
      selectedCardId: null,
      setSelectedCardId: () => {},
      viewMode: 'runner',
      setViewMode: () => {},
      hotseatSide: 'runner',
      setHotseatSide: () => {},
      accessed: [],
      clearAccessed: () => {},
      fates: [],
      aiSide: 'corp',
      humanSide: 'runner',
      rezWindow: null,
      rezWindowOpen: false,
      passWindow: async () => {},
      stops: 'auto',
      setStops: () => {},
      viewer: 'both',
      handoffTo: null,
      corpCanAct: false,
      runnerCanAct: false,
      aiThinking: false,
      aiPlayedCard: null,
      online: null,
    };
    const html = renderToStaticMarkup(
      <GameStateContext.Provider value={ctl.gameState}>
        <SeatContext.Provider value={ctl.seat}>
          <MobileGameShell
            ctl={ctl}
            config={null}
            onNewGame={onNewGame}
            onRematch={onRematch}
            onConcede={() => {}}
            onLeave={() => {}}
            onViewMode={() => {}}
            shiftSide={null}
          />
        </SeatContext.Provider>
      </GameStateContext.Provider>,
    );
    expect(html).toContain('data-testid="mobile-victory-again"');
    expect(html).toContain('>Again<');
  });

  it('shows redirected run destinations (Archives → HQ and Baker redirect) in PhaseTracker and RunOverlay', () => {
    let state = startedGame(31);
    for (let i = 0; i < 3; i++) state = executeAction(state, { type: 'GAIN_CREDIT', player: 'corp' });
    state = executeAction(state, { type: 'END_TURN', player: 'corp' });
    while (state.pendingPrompts.length > 0) {
      const p = state.pendingPrompts[0];
      if (p.kind === 'discard') {
        state = executeAction(state, {
          type: 'RESOLVE_PROMPT',
          player: 'corp',
          promptId: p.id,
          choice: { kind: 'discard', cardInstanceIds: state.corp.hq.slice(0, p.count).map(c => c.instanceId) },
        });
      } else break;
    }
    state = executeAction(state, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'archives' });

    const maintenanceState = structuredClone(state);
    setRunFlag(maintenanceState.activeRun!, RunFlag.redirectToHq);
    expect(runDestinationLabel(maintenanceState)).toBe('Archives → HQ');
    const phaseHtml = renderToStaticMarkup(<PhaseTracker state={maintenanceState} themeSide="runner" />);
    expect(phaseHtml).toContain('Run · Archives → HQ');

    const table = new LocalTable(maintenanceState, null, { confirm: async () => true, alert: () => {} });
    const seat = table.seatFor('runner');
    const runHtml = renderToStaticMarkup(
      <SeatContext.Provider value={seat}>
        <RunOverlay
          state={seat.state}
          onContinueRun={() => {}}
          onJackOut={() => {}}
          runnerControls
          canPeekCorp={false}
          onAction={() => {}}
          docked
          themeSide="runner"
        />
      </SeatContext.Provider>,
    );
    expect(runHtml).toContain('RUN // ARCHIVES → HQ');

    const bakerState = structuredClone(state);
    setRunFlag(bakerState.activeRun!, RunFlag.bakerRedirect);
    expect(runDestinationLabel(bakerState)).toBe('Archives → HQ / R&D?');
    expect(runDestinationLabel(bakerState, { compact: true })).toBe('Archives → HQ/R&D?');
  });

  it('places ScoreBoard and PhaseTracker in the lower board centerline strip without duplicating in GameHeader', () => {
    vi.stubGlobal('document', { documentElement: { dataset: {} } });
    const state = startedGame(44);
    const table = new LocalTable(state, null, { confirm: async () => true, alert: () => {} });
    const seat = table.seatFor('runner');
    const centerHud = (
      <>
        <ScoreBoard corpScore={state.corp.score} runnerScore={state.runner.score} themeSide="runner" centerline />
        <PhaseTracker state={state} themeSide="runner" expanded />
      </>
    );

    const runnerHtml = renderToStaticMarkup(
      <SeatContext.Provider value={seat}>
        <RunnerBoard
          gameState={seat.state}
          viewer="runner"
          onInspectCard={() => {}}
          onOpenZone={() => {}}
          isShiftActive={false}
          centerHud={centerHud}
        />
      </SeatContext.Provider>,
    );
    expect(runnerHtml).toContain('data-testid="centerline-hud"');
    expect(runnerHtml).toContain('data-testid="header-corp-score"');
    expect(runnerHtml).toContain('data-testid="header-runner-score"');
    expect(runnerHtml).toContain('data-testid="phase-tracker"');

    const corpSeat = table.seatFor('corp');
    const corpHtml = renderToStaticMarkup(
      <SeatContext.Provider value={corpSeat}>
        <CorpBoard
          gameState={corpSeat.state}
          seat={corpSeat}
          viewer="corp"
          corpCanAct
          runnerCanAct={false}
          onInspectCard={() => {}}
          onOpenZone={() => {}}
          onAction={() => {}}
          isShiftActive={false}
          mirrored
          centerHud={centerHud}
        />
      </SeatContext.Provider>,
    );
    expect(corpHtml).toContain('data-testid="centerline-hud"');
    expect(corpHtml).toContain('data-testid="header-corp-score"');

    const headerHiddenHtml = renderToStaticMarkup(
      <GameHeader
        state={seat.state}
        config={null}
        aiThinking={false}
        stops="auto"
        onStops={() => {}}
        humanSide="runner"
        viewMode="runner"
        onViewMode={() => {}}
        concedingSide="runner"
        onConcede={() => {}}
        onLeave={() => {}}
        hideCenterHud
      />,
    );
    expect(headerHiddenHtml).not.toContain('data-testid="header-corp-score"');
    expect(headerHiddenHtml).not.toContain('data-testid="phase-tracker"');
  });
});
