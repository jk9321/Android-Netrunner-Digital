/**
 * Component smoke tests & storage wrapper unit tests (UI cleanup Stage 5).
 * Ensures the refactored UI entry screens (GameHeader, DeckPicker, DeckBuilder,
 * DeckViewer) and the guarded localStorage wrapper render/behave cleanly in SSR.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { STARTER_DECKS, randomDeckPool } from '../src/data/decks';
import { readStorage, readStorageJson, removeStorage, writeStorage, writeStorageJson } from '../src/ui/storage';
import { GameHeader } from '../src/ui/components/GameHeader';
import { DeckPicker } from '../src/ui/components/DeckPicker';
import { DeckSlot } from '../src/ui/components/DeckSlot';
import { DeckBuilder, DeckViewer } from '../src/ui/components/DeckBuilder';
import { RunOverlay } from '../src/ui/components/RunOverlay';
import { PromptPanel, isPromptDockable } from '../src/ui/components/PromptPanel';
import { ServerColumn } from '../src/ui/components/ServerColumn';
import { SideStrip } from '../src/ui/components/SideStrip';
import { removedCardsForSide, zoneContents } from '../src/ui/components/ZoneViewer';
import { DockedHandBar } from '../src/ui/components/HandRow';
import { CorpActions, RunnerActions } from '../src/ui/components/ActionBars';
import { AccessedPanel } from '../src/ui/components/AccessedPanel';
import { LogFeed } from '../src/ui/components/LogFeed';
import { AudioFxControls, AutoPayCheckbox, AiSpeedControl } from '../src/ui/components/GameSettingsControls';
import { paymentMode, setPaymentMode } from '../src/ui/paymentMode';
import { flipHotseatBoardsEnabled, setFlipHotseatBoardsEnabled } from '../src/ui/boardFlip';
import { AI_SPEED_MS, resetAiSpeedForTests, savedAiSpeed, setAiSpeed } from '../src/ui/aiSpeed';
import { dismissTip, resetTipsForTests } from '../src/ui/tips';
import { detectAiPlayedCard, type GameController } from '../src/ui/useGameController';
import { CardView } from '../src/ui/components/CardView';
import { RigView } from '../src/ui/components/RigView';
import { breakerTypes } from '../src/ui/components/IceTypeIcons';
import { TabletopHoverContext } from '../src/ui/tabletopHover';
import { clearBoardTargets, setBoardTargets } from '../src/ui/promptHighlight';
import { SeatContext } from '../src/ui/seat';
import { AbilityBar, abilityActionKey } from '../src/ui/components/AbilityBar';
import { EncounterPanel } from '../src/ui/components/EncounterPanel';
import { HandoffScreen } from '../src/ui/components/HandoffScreen';
import { DeckListColumn } from '../src/ui/components/DeckListColumn';
import { OnlineLobbyPanel, extractJoinCode } from '../src/ui/components/OnlineLobbyPanel';
import { ConnectingScreen, WaitingRoom } from '../src/ui/components/OnlineScreens';
import { ReloadNotice } from '../src/ui/components/ReloadNotice';
import { GameOverModal } from '../src/ui/components/GameOverModal';
import { GameOverlays } from '../src/ui/components/GameOverlays';
import { randomChoices, summarize } from '../src/ui/deckPickerUtils';
import { deckComposition, exportDeckText, sortPoolCards } from '../src/ui/deckBuilderUtils';
import { LocalTable } from '../src/ui/table';
import { ALL_CARDS } from '../src/data/cards';
import { deckCodes } from '../src/data/decks';
import { executeAction, findCardAnywhere, getCardDefinition } from '../src/core';
import { installCorpForTest, installIceForTest, installProgramForTest, newGame, startRunnerTurn } from './helpers';

const corpStarter = STARTER_DECKS.find(d => d.side === 'corp')!;
const runnerStarter = STARTER_DECKS.find(d => d.side === 'runner')!;

function stubBrowser(entries: Record<string, string> = {}) {
  const store = new Map(Object.entries(entries));
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, String(v)),
      removeItem: (k: string) => void store.delete(k),
    },
    location: { origin: 'https://example.test', pathname: '/' },
    addEventListener: () => {},
    removeEventListener: () => {},
  });
  vi.stubGlobal('document', {
    documentElement: { dataset: {} },
  });
  return store;
}

beforeEach(() => stubBrowser());
afterEach(() => vi.unstubAllGlobals());

describe('storage wrapper', () => {
  it('reads, writes, and removes strings and JSON values', () => {
    expect(writeStorage('netrunner.testKey', 'hello')).toBe(true);
    expect(readStorage('netrunner.testKey')).toBe('hello');
    removeStorage('netrunner.testKey');
    expect(readStorage('netrunner.testKey')).toBeNull();

    expect(writeStorageJson('netrunner.testJson', { a: 1, b: ['x'] })).toBe(true);
    expect(readStorageJson<{ a: number; b: string[] }>('netrunner.testJson')).toEqual({ a: 1, b: ['x'] });
  });

  it('degrades safely when storage is missing, malformed, or throws', () => {
    vi.stubGlobal('window', {});
    expect(readStorage('k')).toBeNull();
    expect(writeStorage('k', 'v')).toBe(false);
    expect(writeStorageJson('k', { ok: true })).toBe(false);
    expect(() => removeStorage('k')).not.toThrow();

    stubBrowser({ badJson: '{oops' });
    expect(readStorageJson('badJson')).toBeNull();

    vi.stubGlobal('window', {
      localStorage: {
        getItem: () => {
          throw new Error('blocked');
        },
        setItem: () => {
          throw new Error('quota');
        },
        removeItem: () => {
          throw new Error('blocked');
        },
      },
    });
    expect(readStorage('k')).toBeNull();
    expect(writeStorage('k', 'v')).toBe(false);
    expect(() => removeStorage('k')).not.toThrow();
  });
});

describe('UI component smoke renders', () => {
  it('the settings Auto-pay checkbox shares the saved payment mode with the hosted-credits Pay button', () => {
    const start = paymentMode();
    try {
      setPaymentMode('auto');
      expect(renderToStaticMarkup(<AutoPayCheckbox />)).toMatch(/data-testid="setting-auto-pay"[^>]*checked=""|checked=""[^>]*data-testid="setting-auto-pay"/);
      setPaymentMode('manual');
      const html = renderToStaticMarkup(<AutoPayCheckbox />);
      expect(html).toContain('data-testid="setting-auto-pay"');
      expect(html).not.toContain('checked=""');
      expect(window.localStorage.getItem('netrunner.paymentMode')).toBe('manual');
    } finally {
      setPaymentMode(start);
    }
  });

  it('GameHeader renders local and online bars without duplicating desktop testids', () => {
    const state = newGame();
    const localHtml = renderToStaticMarkup(
      <GameHeader
        state={state}
        config={{ seed: 98765, corpDeck: corpStarter, runnerDeck: runnerStarter, ai: 'corp', difficulty: 'normal' }}
        aiThinking={false}
        stops="auto"
        onStops={() => {}}
        humanSide="runner"
        viewMode="runner"
        onViewMode={() => {}}
        concedingSide="runner"
        onConcede={() => {}}
        onLeave={() => {}}
      />,
    );
    for (const id of ['home-logo', 'stops-toggle', 'header-corp-score', 'header-runner-score', 'card-size', 'auto-fit', 'view-mode', 'settings-button', 'forfeit', 'mobile-menu-button']) {
      expect(localHtml.match(new RegExp(`data-testid="${id}"`, 'g'))?.length, id).toBe(1);
    }
    expect(localHtml).not.toContain('SEED 98765');
    expect(localHtml).toContain('aria-label="Leave game"');
    expect(localHtml).toContain('aria-label="Forfeit (Runner concedes)"');

    const thinkingHtml = renderToStaticMarkup(
      <GameHeader
        state={state}
        config={{ seed: 98765, corpDeck: corpStarter, runnerDeck: runnerStarter, ai: 'corp', difficulty: 'normal' }}
        aiThinking={true}
        stops="auto"
        onStops={() => {}}
        humanSide="runner"
        viewMode="runner"
        onViewMode={() => {}}
        concedingSide="runner"
        onConcede={() => {}}
        onLeave={() => {}}
      />,
    );
    expect(thinkingHtml).toContain('data-testid="ai-status"');
    // Stops toggle keeps its AUTO label while AI THINKING renders in its own status badge
    expect(thinkingHtml).toMatch(/data-testid="stops-toggle"[^>]*>.*?AUTO<\/span><\/button>/);

    const onlineHtml = renderToStaticMarkup(
      <GameHeader
        state={state}
        config={null}
        online={{
          code: 'K7QM2X',
          token: 'tok',
          side: 'corp',
          status: 'open',
          opponentConnected: true,
          waitingForOpponent: false,
          over: null,
          takeOver: () => {},
        }}
        aiThinking={false}
        stops="full"
        onStops={() => {}}
        humanSide="corp"
        viewMode="corp"
        onViewMode={() => {}}
        concedingSide="corp"
        onConcede={() => {}}
        onLeave={() => {}}
      />,
    );
    expect(onlineHtml).toContain('data-testid="online-marks"');
    expect(onlineHtml).toContain('GAME K7QM-2X');
    expect(onlineHtml).not.toContain('data-testid="view-mode"');
  });

  it('DeckPicker renders start screen controls and deck columns cleanly', () => {
    const html = renderToStaticMarkup(
      <DeckPicker initialCorpDeckId={corpStarter.id} initialRunnerDeckId={runnerStarter.id} onStart={() => {}} />,
    );
    for (const id of ['app-title', 'game-settings', 'deck-columns', 'search-corp-decks', 'search-runner-decks', 'random-corp-deck', 'new-corp-deck', 'start-game']) {
      expect(html).toContain(`data-testid="${id}"`);
    }
  });

  it('DeckBuilder and DeckViewer render starter decks cleanly', () => {
    const builderHtml = renderToStaticMarkup(
      <DeckBuilder initial={corpStarter} onSave={() => {}} onCancel={() => {}} onImport={() => {}} />,
    );
    for (const id of ['deck-name', 'import-deck', 'save-deck', 'card-pool', 'identity-select', 'format-select', 'deck-legal']) {
      expect(builderHtml).toContain(`data-testid="${id}"`);
    }

    const viewerHtml = renderToStaticMarkup(
      <DeckViewer deck={runnerStarter} onClose={() => {}} onSelect={() => {}} />,
    );
    for (const id of ['deck-viewer', 'close-deck-view', 'viewed-deck-name', 'viewed-identity', 'deck-view-cards', 'select-viewed-deck']) {
      expect(viewerHtml).toContain(`data-testid="${id}"`);
    }
  });

  it('RunOverlay renders cleanly in both docked sidebar mode and floating pop-out mode', () => {
    const base = newGame();
    startRunnerTurn(base);
    const running = executeAction(base, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'archives' });
    const seat = { can: () => false, legal: [], waitingOn: null } as unknown as React.ContextType<typeof SeatContext>;

    const dockedHtml = renderToStaticMarkup(
      <SeatContext.Provider value={seat}>
        <RunOverlay
          state={running}
          onContinueRun={() => {}}
          onJackOut={() => {}}
          runnerControls
          canPeekCorp={false}
          onAction={() => {}}
          docked
          onToggleDock={() => {}}
        />
      </SeatContext.Provider>,
    );
    expect(dockedHtml).toContain('data-testid="run-overlay"');
    expect(dockedHtml).toContain('data-testid="run-overlay-popout"');
    expect(dockedHtml).not.toContain('data-testid="run-overlay-handle"');

    const floatingHtml = renderToStaticMarkup(
      <SeatContext.Provider value={seat}>
        <RunOverlay
          state={running}
          onContinueRun={() => {}}
          onJackOut={() => {}}
          runnerControls
          canPeekCorp={false}
          onAction={() => {}}
          onToggleDock={() => {}}
        />
      </SeatContext.Provider>,
    );
    expect(floatingHtml).toContain('data-testid="run-overlay"');
    expect(floatingHtml).toContain('data-testid="run-overlay-handle"');
    expect(floatingHtml).toContain('data-testid="run-overlay-dock"');
  });

  it('classifies board/run prompts as dockable and hand/pile prompts as floating, and renders PromptPanel in both modes', () => {
    const state = newGame();
    const installedIce = state.corp.hq.pop()!;
    state.corp.servers.hq.ice.push(installedIce);
    const handCard = state.corp.hq[0];

    expect(isPromptDockable(state, { id: 'p1', side: 'corp', kind: 'mulligan', message: 'Keep?' })).toBe(false);
    expect(isPromptDockable(state, { id: 'p2', side: 'runner', kind: 'discard', count: 1, message: 'Discard 1.' })).toBe(false);
    expect(
      isPromptDockable(state, {
        id: 'p3',
        side: 'corp',
        kind: 'effect_cards',
        candidateIds: [handCard.instanceId],
        min: 1,
        max: 1,
        message: 'Pick from HQ.',
        source: { cardCode: '30001', instanceId: 'x', step: 's' },
      }),
    ).toBe(false);
    expect(
      isPromptDockable(state, {
        id: 'p4',
        side: 'runner',
        kind: 'effect_cards',
        candidateIds: [installedIce.instanceId],
        min: 1,
        max: 1,
        message: 'Pick installed ice.',
        source: { cardCode: '30001', instanceId: 'x', step: 's' },
      }),
    ).toBe(true);
    expect(
      isPromptDockable(state, {
        id: 'p5',
        side: 'runner',
        kind: 'effect_choice',
        options: [{ id: 'archives', label: 'Archives' }],
        message: 'Run which server?',
        source: { cardCode: '30018', instanceId: 'x', step: 's' },
      }),
    ).toBe(true);
    expect(
      isPromptDockable(state, {
        id: 'p6',
        side: 'runner',
        kind: 'access_trash',
        cardInstanceId: installedIce.instanceId,
        trashCost: 2,
        message: 'Access card.',
      }),
    ).toBe(true);

    const seat = { can: () => true, legal: [], waitingOn: 'runner' } as unknown as React.ContextType<typeof SeatContext>;
    const promptState = {
      ...state,
      pendingPrompts: [
        {
          id: 'p-choice',
          side: 'runner' as const,
          kind: 'effect_choice' as const,
          message: 'Red Team: run which central server?',
          options: [{ id: 'archives', label: 'Archives' }],
          source: { cardCode: '30018', instanceId: 'x', step: 'run' },
        },
      ],
    };

    const dockedChoiceHtml = renderToStaticMarkup(
      <SeatContext.Provider value={seat}>
        <PromptPanel
          state={promptState}
          onAnswer={() => {}}
          onCancel={() => {}}
          docked
          onToggleDock={() => {}}
          runContext={{ serverName: 'R&D', phase: 'access' }}
        />
      </SeatContext.Provider>,
    );
    expect(dockedChoiceHtml).toContain('data-testid="prompt-panel"');
    expect(dockedChoiceHtml).toContain('data-testid="prompt-panel-popout"');
    expect(dockedChoiceHtml).toContain('data-testid="prompt-cancel"');
    expect(dockedChoiceHtml).toContain('RUN // R&amp;D');
    expect(dockedChoiceHtml).not.toContain('data-testid="prompt-panel-handle"');

    const floatingChoiceHtml = renderToStaticMarkup(
      <SeatContext.Provider value={seat}>
        <PromptPanel state={promptState} onAnswer={() => {}} onToggleDock={() => {}} />
      </SeatContext.Provider>,
    );
    expect(floatingChoiceHtml).toContain('data-testid="prompt-panel-handle"');
    expect(floatingChoiceHtml).toContain('data-testid="prompt-panel-dock"');

    const mulliganState = {
      ...state,
      pendingPrompts: [
        { id: 'p-mulligan', side: 'corp' as const, kind: 'mulligan' as const, message: 'Corp: keep your opening hand or mulligan?' },
      ],
    };
    const mulliganHtml = renderToStaticMarkup(
      <SeatContext.Provider value={seat}>
        <PromptPanel state={mulliganState} onAnswer={() => {}} />
      </SeatContext.Provider>,
    );
    expect(mulliganHtml).toContain('data-testid="prompt-panel-handle"');
    expect(mulliganHtml).not.toContain('data-testid="prompt-panel-dock"');
    expect(mulliganHtml).toContain('prompt-card-scope');
    expect(mulliganHtml).toContain('card-fit');
    expect(mulliganHtml).toContain('calc(var(--card-w)*5.6+5rem)');

    const dockedMulliganHtml = renderToStaticMarkup(
      <SeatContext.Provider value={seat}>
        <PromptPanel state={mulliganState} onAnswer={() => {}} docked />
      </SeatContext.Provider>,
    );
    expect(dockedMulliganHtml).not.toContain('prompt-card-scope');
    expect(dockedMulliganHtml).toContain('w-28 h-40');
  });

  it('registers two-way board card and server targets safely by owner without marking non-installed cards', () => {
    const state = newGame();
    const installedCard = state.corp.hq.pop()!;
    state.corp.servers.hq.root.push(installedCard);
    const handCard = state.corp.hq[0];

    const ownerA = {};
    const ownerB = {};
    setBoardTargets(ownerA, {
      cards: new Map([[installedCard.instanceId, { onClick: () => {} }], [handCard.instanceId, { onClick: () => {} }]]),
      servers: new Map([['archives', { onClick: () => {}, title: 'Archives target' }]]),
    });
    // Clearing with an old owner must not wipe active targets
    clearBoardTargets(ownerB);

    const targetedHtml = renderToStaticMarkup(
      <TabletopHoverContext.Provider value={true}>
        <ServerColumn server={state.corp.servers.archives} activePlayer="runner" />
        <CardView card={installedCard} />
        <CardView card={handCard} notInstalled />
      </TabletopHoverContext.Provider>,
    );
    expect(targetedHtml).toContain('data-server-target="true"');
    expect(targetedHtml).toContain('data-board-target="true"');
    // Only the installed card receives data-board-target, not the notInstalled hand card
    expect(targetedHtml.match(/data-board-target="true"/g)?.length).toBe(1);
    // A hand card the hand row lets a prompt target (the deciding side's own, faceup hand) takes the click too
    const handHtml = renderToStaticMarkup(
      <TabletopHoverContext.Provider value={true}>
        <CardView card={handCard} notInstalled handTarget />
      </TabletopHoverContext.Provider>,
    );
    expect(handHtml).toContain('data-board-target="true"');

    clearBoardTargets(ownerA);
    const clearedHtml = renderToStaticMarkup(
      <TabletopHoverContext.Provider value={true}>
        <ServerColumn server={state.corp.servers.archives} activePlayer="runner" />
        <CardView card={installedCard} />
      </TabletopHoverContext.Provider>,
    );
    expect(clearedHtml).not.toContain('data-server-target="true"');
    expect(clearedHtml).not.toContain('data-board-target="true"');
  });

  it('shows breaker and ice type icons on cards hosted in RigView while hiding facedown hosted secrets', () => {
    const state = newGame();
    const mk = (instanceId: string, cardCode: string, hostedCards?: typeof state.runner.grip) => ({
      instanceId,
      cardCode,
      isRezzed: true,
      advancementCounters: 0,
      tokens: {},
      hostedCardIds: [],
      ...(hostedCards ? { hostedCards } : {}),
    });

    state.runner.rig.hardware.push(
      mk('madani-1', '35028', [mk('hosted-cleaver', '30006')]),
      mk('bling-1', '35006', [mk('hosted-buzzsaw', '30005')]),
      mk('detente-1', '35018', [mk('hosted-palisade', '30072')]),
    );
    state.runner.rig.programs.push(
      mk('rws-1', '36022', [mk('hosted-secret-breaker', '30006')]),
    );

    const runnerHtml = renderToStaticMarkup(<RigView rig={state.runner.rig} breaks={breakerTypes} canSeeSecrets />);
    expect(runnerHtml).toContain('aria-label="Breaks Barrier"');
    expect(runnerHtml).toContain('aria-label="Breaks Code gate"');
    expect(runnerHtml).toContain('aria-label="Barrier"');
    expect(runnerHtml.match(/data-testid="breaker-types"/g)?.length).toBe(3);
    expect(runnerHtml.match(/data-testid="ice-types"/g)?.length).toBe(1);

    const corpHtml = renderToStaticMarkup(<RigView rig={state.runner.rig} breaks={breakerTypes} canSeeSecrets={false} />);
    expect(corpHtml.match(/data-testid="breaker-types"/g)?.length).toBe(2);
    expect(corpHtml.match(/data-testid="ice-types"/g)?.length).toBe(1);
  });

  it('SideStrip omits duplicate pile pills, keeps score pills, and renders opponent mini card-back fan when hidden', () => {
    const state = newGame();
    // Runner viewing Corp strip: Corp hand is hidden -> mini card-back fan appears, no R&D/Archives pile pills, Scored stays
    const corpAsRunner = renderToStaticMarkup(
      <SideStrip side="corp" state={state} viewer="runner" onInspect={() => {}} onOpenZone={() => {}} />,
    );
    expect(corpAsRunner).toContain('data-testid="hand-corp"');
    expect(corpAsRunner).toContain('data-opponent-hand="true"');
    expect(corpAsRunner).toContain('data-testid="zone-corp-score"');
    expect(corpAsRunner).not.toContain('data-testid="zone-archives"');
    expect(corpAsRunner).not.toContain('View ID');

    // Corp viewing own strip: hand is docked at top, so no opponent badge in strip
    const corpAsCorp = renderToStaticMarkup(
      <SideStrip side="corp" state={state} viewer="corp" onInspect={() => {}} onOpenZone={() => {}} />,
    );
    expect(corpAsCorp).not.toContain('data-opponent-hand="true"');

    // Corp viewing Runner strip: Runner hand is hidden -> mini card-back fan appears, no Heap pill, Stolen stays
    const runnerAsCorp = renderToStaticMarkup(
      <SideStrip side="runner" state={state} viewer="corp" onInspect={() => {}} onOpenZone={() => {}} />,
    );
    expect(runnerAsCorp).toContain('data-testid="hand-runner"');
    expect(runnerAsCorp).toContain('data-opponent-hand="true"');
    expect(runnerAsCorp).toContain('data-testid="zone-runner-score"');
    expect(runnerAsCorp).not.toContain('data-testid="zone-heap"');
  });

  it('DockedHandBar renders top-docked Corp and bottom-docked Runner hands with hand-dock class', () => {
    const state = newGame();
    const corpDock = renderToStaticMarkup(
      <DockedHandBar
        side="corp"
        position="top"
        cards={state.corp.hq}
        handSizeLimit={state.corp.handSizeLimit}
        isSelectable
        selectedCardId={null}
        onSelect={() => {}}
        discardedIds={new Set()}
      />,
    );
    expect(corpDock).toContain('data-testid="hand-dock-corp"');
    expect(corpDock).toContain('hand-dock');
    expect(corpDock).toContain('data-testid="hand-corp"');

    const runnerDock = renderToStaticMarkup(
      <DockedHandBar
        side="runner"
        position="bottom"
        cards={state.runner.grip}
        handSizeLimit={state.runner.handSizeLimit}
        isSelectable
        selectedCardId={null}
        onSelect={() => {}}
        discardedIds={new Set()}
      />,
    );
    expect(runnerDock).toContain('data-testid="hand-dock-runner"');
    expect(runnerDock).toContain('data-testid="hand-runner"');
  });

  it('ServerColumn only reserves sideways-ice minWidth when ice is installed, and RigView exposes auto-fit tracks', () => {
    const state = newGame();
    const unicedHtml = renderToStaticMarkup(<ServerColumn server={state.corp.servers.archives} activePlayer="runner" />);
    expect(unicedHtml).toContain('min-width:calc(var(--card-w) + 0.75rem)');
    expect(unicedHtml).not.toContain('transition-all duration-200');
    expect(unicedHtml).toContain('transition-[background-color,border-color,box-shadow,opacity,transform]');

    const ice = state.corp.hq.pop()!;
    state.corp.servers.hq.ice.push(ice);
    const icedHtml = renderToStaticMarkup(<ServerColumn server={state.corp.servers.hq} activePlayer="runner" />);
    expect(icedHtml).toContain('min-width:calc(var(--card-h) + 0.75rem)');

    // Populated resources with empty hardware: resources exposes data-auto-fit-track while hardware collapses cleanly
    state.runner.rig.resources.push(state.runner.grip.pop()!);
    const rigHtml = renderToStaticMarkup(<RigView rig={state.runner.rig} />);
    expect(rigHtml).toContain('data-auto-fit-track=""');
    expect(rigHtml).toContain('Hardware (0)');
    // Wide screens (1400px+) promote Programs | Hardware | Resources onto a single horizontal row
    expect(rigHtml).toContain('min-[1400px]:flex-row');
    expect(rigHtml).toContain('min-[1400px]:contents');

    // Shortened remote label keeps server number readable while keeping full name in title, and Run target renders in-flow
    const remoteHtml = renderToStaticMarkup(
      <ServerColumn
        server={{ id: 'remote1', name: 'Remote Server 1', isRemote: true, ice: [], root: [] }}
        activePlayer="runner"
        run={{ server: 'remote1', icePosition: null, phase: 'approach_server', encounter: null } as unknown as NonNullable<typeof state.activeRun>}
      />,
    );
    expect(remoteHtml).toContain('>Remote 1<');
    expect(remoteHtml).toContain('title="Remote Server 1"');
    expect(remoteHtml).toContain('Approaching');
    expect(remoteHtml).not.toContain('-top-2');

    // When multiple buckets are populated, wide-row weights account for hosted cards alongside their host
    const prog = state.runner.grip.pop()!;
    const hosted = state.runner.grip.pop()!;
    prog.hostedCards = [hosted];
    state.runner.rig.programs.push(prog);
    const multiRigHtml = renderToStaticMarkup(<RigView rig={state.runner.rig} />);
    expect(multiRigHtml).toContain('--rig-wide-grow:1.65');
    expect(multiRigHtml).toContain('--rig-wide-grow:1');
    expect(multiRigHtml).toContain('card-fit-sm');

    // 2+ hosted cards (e.g. Madani with 4 hosted cards) switch to a 2-row fit-xs grid flush with host height
    const hw = state.runner.stack.pop()!;
    hw.hostedCards = [state.runner.stack.pop()!, state.runner.stack.pop()!, state.runner.stack.pop()!, state.runner.stack.pop()!];
    state.runner.rig.hardware.push(hw);
    const gridRigHtml = renderToStaticMarkup(<RigView rig={state.runner.rig} />);
    expect(gridRigHtml).toContain('grid-rows-2 grid-flow-col');
    expect(gridRigHtml).toContain('card-fit-xs');
    expect(gridRigHtml).toContain('--rig-wide-grow:2.04');
  });

  it('ActionBars splits common click actions + Play/End Turn into dock and contextual pickers into sidebar', () => {
    const state = newGame();
    const seat = { can: () => true, reason: () => null, legal: [], waitingOn: null } as unknown as React.ContextType<typeof SeatContext>;

    const corpDockHtml = renderToStaticMarkup(
      <SeatContext.Provider value={seat}>
        <CorpActions state={state} selectedCard={undefined} onAction={() => {}} section="dock" />
      </SeatContext.Provider>,
    );
    expect(corpDockHtml).toContain('data-testid="corp-dock-actions"');
    expect(corpDockHtml).toContain('+1 Credit');
    expect(corpDockHtml).toContain('Draw Card');
    expect(corpDockHtml).toContain('data-testid="end-turn"');

    const corpSidebarEmpty = renderToStaticMarkup(
      <SeatContext.Provider value={seat}>
        <CorpActions state={state} selectedCard={undefined} onAction={() => {}} section="sidebar" />
      </SeatContext.Provider>,
    );
    expect(corpSidebarEmpty).toBe('');

    const runnerDockHtml = renderToStaticMarkup(
      <SeatContext.Provider value={seat}>
        <RunnerActions state={state} selectedCard={undefined} onAction={() => {}} section="dock" />
      </SeatContext.Provider>,
    );
    expect(runnerDockHtml).toContain('data-testid="runner-dock-actions"');
    expect(runnerDockHtml).toContain('+1 Credit');
    expect(runnerDockHtml).toContain('End Runner Turn');

    const runnerSidebarEmpty = renderToStaticMarkup(
      <SeatContext.Provider value={seat}>
        <RunnerActions state={state} selectedCard={undefined} onAction={() => {}} section="sidebar" />
      </SeatContext.Provider>,
    );
    expect(runnerSidebarEmpty).toBe('');

    // Disabled desktop buttons expose instant data-tip reasons, and blocked Play buttons show an inline reason
    const blockedSeat = { can: () => false, reason: () => 'Not enough credits', legal: [], waitingOn: null } as unknown as React.ContextType<typeof SeatContext>;
    const sureGamble = { ...state.runner.grip[0], cardCode: '30030' };
    const blockedRunnerDock = renderToStaticMarkup(
      <SeatContext.Provider value={blockedSeat}>
        <RunnerActions state={state} selectedCard={sureGamble} onAction={() => {}} section="dock" />
      </SeatContext.Provider>,
    );
    expect(blockedRunnerDock).toContain('data-tip="Not enough credits"');
    expect(blockedRunnerDock).toContain('data-testid="play-blocked-reason"');
    expect(blockedRunnerDock).toContain('Can&#x27;t play: Not enough credits');

    const dockedWithActions = renderToStaticMarkup(
      <SeatContext.Provider value={seat}>
        <DockedHandBar
          side="runner"
          position="bottom"
          cards={state.runner.grip}
          handSizeLimit={state.runner.handSizeLimit}
          isSelectable
          selectedCardId={null}
          onSelect={() => {}}
          discardedIds={new Set()}
          actions={<RunnerActions state={state} selectedCard={undefined} onAction={() => {}} section="dock" />}
        />
      </SeatContext.Provider>,
    );
    expect(dockedWithActions.indexOf('data-testid="hand-runner"')).toBeLessThan(
      dockedWithActions.indexOf('data-testid="runner-dock-actions"'),
    );

    const dockedAccessed = renderToStaticMarkup(
      <AccessedPanel
        cards={[{ code: '30001' }]}
        onInspect={() => {}}
        onClose={() => {}}
        docked
        className="lg:order-2"
      />,
    );
    expect(dockedAccessed).toContain('data-testid="accessed-panel"');
    expect(dockedAccessed).toContain('lg:order-2');
    expect(dockedAccessed).toContain('Accessed this run (1)');
    expect(dockedAccessed).toContain('font-mono');
    expect(dockedAccessed).not.toContain('fixed right-3 bottom-3');

    const corpAccessed = renderToStaticMarkup(
      <AccessedPanel
        cards={[{ code: '30001' }, {}]}
        onInspect={() => {}}
        onClose={() => {}}
        docked
        themeSide="corp"
      />,
    );
    expect(corpAccessed).toContain('corp-glass-panel');
    expect(corpAccessed).toContain('border-rose-400/50');
    expect(corpAccessed).toContain('font-corp');
    expect(corpAccessed).toContain('Breach Audit · 2 files accessed');
    expect(corpAccessed).not.toContain('Accessed this run');
  });

  it('mirrors ServerColumn and RigView for Corp-on-bottom view and persists the hotseat flip toggle', () => {
    const state = newGame();
    const innerIce = { ...state.corp.hq.pop()!, cardCode: '30072', isRezzed: true };
    const outerIce = { ...state.corp.hq.pop()!, cardCode: '30073', isRezzed: true };
    state.corp.servers.hq.ice.push(innerIce, outerIce);

    const mirroredServer = renderToStaticMarkup(
      <ServerColumn server={state.corp.servers.hq} activePlayer="corp" perspective="corp" mirrored />,
    );
    expect(mirroredServer).toContain('mt-auto');
    // Outermost ice (30073) renders above innermost ice (30072), and ice renders above the server header
    expect(mirroredServer.indexOf('30073')).toBeGreaterThan(-1);
    expect(mirroredServer.indexOf('30072')).toBeGreaterThan(-1);
    expect(mirroredServer.indexOf('30073')).toBeLessThan(mirroredServer.indexOf('30072'));
    expect(mirroredServer.indexOf('2 ice')).toBeLessThan(mirroredServer.indexOf('>HQ<'));

    const mirroredRig = renderToStaticMarkup(<RigView rig={state.runner.rig} mirrored />);
    expect(mirroredRig.indexOf('Hardware (0)')).toBeLessThan(mirroredRig.indexOf('Programs (0)'));

    expect(flipHotseatBoardsEnabled()).toBe(true);
    setFlipHotseatBoardsEnabled(false);
    expect(flipHotseatBoardsEnabled()).toBe(false);
    setFlipHotseatBoardsEnabled(true);
    expect(flipHotseatBoardsEnabled()).toBe(true);

    const withFlipHtml = renderToStaticMarkup(
      <AudioFxControls
        variant="desktop"
        sound
        onSoundChange={() => {}}
        soundVol={0.75}
        onSoundVolChange={() => {}}
        music
        onMusicChange={() => {}}
        musicVol={0.5}
        onMusicVolChange={() => {}}
        animations
        onAnimationsChange={() => {}}
        flipHotseatBoards
        onFlipHotseatBoardsChange={() => {}}
      />,
    );
    expect(withFlipHtml).toContain('Flip boards at turn end');
    expect(withFlipHtml).toContain('data-testid="setting-flip-hotseat"');
    expect(withFlipHtml).toContain('SFX volume');
    expect(withFlipHtml).toContain('75%');
    expect(withFlipHtml).toContain('data-testid="setting-sound-volume"');
    expect(withFlipHtml).toContain('data-testid="setting-music-track"');
    expect(withFlipHtml).toContain('data-testid="setting-music-next"');

    const withoutFlipHtml = renderToStaticMarkup(
      <AudioFxControls
        variant="desktop"
        sound
        onSoundChange={() => {}}
        music
        onMusicChange={() => {}}
        musicVol={0.5}
        onMusicVolChange={() => {}}
        animations
        onAnimationsChange={() => {}}
      />,
    );
    expect(withoutFlipHtml).not.toContain('Flip boards at turn end');

    const corpBottomStrip = renderToStaticMarkup(
      <SideStrip side="corp" edge="bottom" state={state} viewer="corp" onInspect={() => {}} onOpenZone={() => {}} />,
    );
    expect(corpBottomStrip).toContain('border-t border-sky-300/15');
    expect(corpBottomStrip).not.toContain('border-b border-sky-300/15');
    expect(corpBottomStrip).toContain('font-corp');

    const runnerTopStrip = renderToStaticMarkup(
      <SideStrip side="runner" edge="top" state={state} viewer="corp" onInspect={() => {}} onOpenZone={() => {}} />,
    );
    expect(runnerTopStrip).toContain('border-b border-pink-950');
    expect(runnerTopStrip).not.toContain('border-t border-pink-950');

    const corpLogHtml = renderToStaticMarkup(<LogFeed logs={state.log} viewer="corp" themeSide="corp" />);
    expect(corpLogHtml).toContain('Activity Log');
    expect(corpLogHtml).toContain('corp-glass-panel');
    const runnerLogHtml = renderToStaticMarkup(<LogFeed logs={state.log} viewer="runner" themeSide="runner" />);
    expect(runnerLogHtml).toContain('SYS.TRACE // STACKHEAP');

    const selectedHandHtml = renderToStaticMarkup(
      <DockedHandBar
        side="runner"
        position="bottom"
        cards={state.runner.grip}
        handSizeLimit={state.runner.handSizeLimit}
        isSelectable
        selectedCardId={state.runner.grip[0].instanceId}
        onSelect={() => {}}
        discardedIds={new Set()}
      />,
    );
    expect(selectedHandHtml).toContain('-translate-y-2');
  });

  it('splits Removed from game counters and zoneContents by side in SideStrip and ZoneViewer', () => {
    const stripText = (html: string) => html.replace(/<[^>]+>/g, '');
    const makeCard = (instanceId: string, cardCode: string) => ({
      instanceId,
      cardCode,
      isRezzed: false,
      advancementCounters: 0,
      tokens: {},
      hostedCardIds: [],
    });

    // Empty: neither side shows a Removed pill and both zones are empty
    const emptyState = newGame();
    expect(removedCardsForSide(emptyState, 'corp')).toEqual([]);
    expect(removedCardsForSide(emptyState, 'runner')).toEqual([]);
    expect(zoneContents('corp-removed', emptyState)).toEqual({
      title: 'CORP REMOVED FROM GAME',
      groups: [{ label: 'Removed Corp cards', cards: [] }],
    });
    expect(zoneContents('runner-removed', emptyState)).toEqual({
      title: 'RUNNER REMOVED FROM GAME',
      groups: [{ label: 'Removed Runner cards', cards: [] }],
    });
    const emptyCorp = renderToStaticMarkup(
      <SideStrip side="corp" state={emptyState} viewer="both" onInspect={() => {}} onOpenZone={() => {}} />,
    );
    const emptyRunner = renderToStaticMarkup(
      <SideStrip side="runner" state={emptyState} viewer="both" onInspect={() => {}} onOpenZone={() => {}} />,
    );
    expect(emptyCorp).not.toContain('data-testid="zone-corp-removed"');
    expect(emptyRunner).not.toContain('data-testid="zone-runner-removed"');

    // Corp-only (Petty Cash + Spin Doctor): Corp strip shows 2, Runner strip hides pill
    const corpOnly = newGame();
    const pettyCash = makeCard('rfg-pc', '35081');
    const spinDoctor = makeCard('rfg-sd', '30053');
    corpOnly.removedFromGame.push(pettyCash, spinDoctor);
    expect(zoneContents('corp-removed', corpOnly).groups[0].cards.map(c => c.instanceId)).toEqual(['rfg-pc', 'rfg-sd']);
    expect(zoneContents('runner-removed', corpOnly).groups[0].cards).toEqual([]);
    const corpOnlyCorpHtml = renderToStaticMarkup(
      <SideStrip side="corp" state={corpOnly} viewer="both" onInspect={() => {}} onOpenZone={() => {}} />,
    );
    const corpOnlyRunnerHtml = renderToStaticMarkup(
      <SideStrip side="runner" state={corpOnly} viewer="both" onInspect={() => {}} onOpenZone={() => {}} />,
    );
    expect(corpOnlyCorpHtml).toContain('data-testid="zone-corp-removed"');
    expect(stripText(corpOnlyCorpHtml)).toContain('Removed: 2');
    expect(corpOnlyRunnerHtml).not.toContain('data-testid="zone-runner-removed"');

    // Runner-only (heap cards exiled by Ansel 2.0): Runner strip shows 2, Corp strip hides pill
    const runnerOnly = newGame();
    const sureGamble = makeCard('rfg-sg', '30030');
    const overclock = makeCard('rfg-oc', '30029');
    runnerOnly.removedFromGame.push(sureGamble, overclock);
    expect(zoneContents('corp-removed', runnerOnly).groups[0].cards).toEqual([]);
    expect(zoneContents('runner-removed', runnerOnly).groups[0].cards.map(c => c.instanceId)).toEqual(['rfg-sg', 'rfg-oc']);
    const runnerOnlyCorpHtml = renderToStaticMarkup(
      <SideStrip side="corp" state={runnerOnly} viewer="both" onInspect={() => {}} onOpenZone={() => {}} />,
    );
    const runnerOnlyRunnerHtml = renderToStaticMarkup(
      <SideStrip side="runner" state={runnerOnly} viewer="both" onInspect={() => {}} onOpenZone={() => {}} />,
    );
    expect(runnerOnlyCorpHtml).not.toContain('data-testid="zone-corp-removed"');
    expect(runnerOnlyRunnerHtml).toContain('data-testid="zone-runner-removed"');
    expect(stripText(runnerOnlyRunnerHtml)).toContain('Removed: 2');

    // Mixed: GameState.removedFromGame holds both sides, each strip and zone viewer filters to its own side
    const mixed = newGame();
    mixed.removedFromGame.push(pettyCash, sureGamble, spinDoctor);
    expect(zoneContents('corp-removed', mixed).groups[0].cards.map(c => c.instanceId)).toEqual(['rfg-pc', 'rfg-sd']);
    expect(zoneContents('runner-removed', mixed).groups[0].cards.map(c => c.instanceId)).toEqual(['rfg-sg']);
    const mixedCorpHtml = renderToStaticMarkup(
      <SideStrip side="corp" state={mixed} viewer="runner" onInspect={() => {}} onOpenZone={() => {}} />,
    );
    const mixedRunnerHtml = renderToStaticMarkup(
      <SideStrip side="runner" state={mixed} viewer="corp" onInspect={() => {}} onOpenZone={() => {}} />,
    );
    expect(mixedCorpHtml).toContain('data-testid="zone-corp-removed"');
    expect(stripText(mixedCorpHtml)).toContain('Removed: 2');
    expect(mixedRunnerHtml).toContain('data-testid="zone-runner-removed"');
    expect(stripText(mixedRunnerHtml)).toContain('Removed: 1');
  });

  it('HandoffScreen stacks above Settings, exposes dialog ARIA, and starts disarmed against stray keypresses', () => {
    const html = renderToStaticMarkup(<HandoffScreen to="corp" reason="turn" onReady={() => {}} />);
    expect(html).toContain('z-[110]');
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toMatch(/disabled=""[^>]*data-testid="handoff-ready"|data-testid="handoff-ready"[^>]*disabled=""/);
  });

  it('Random is disabled online when the only non-starter alternative is format-illegal', () => {
    const customDeck = { ...corpStarter, id: 'custom-corp-illegal', name: 'Illegal Corp Deck', source: 'custom' as const };
    const summaries = [summarize(corpStarter), summarize(customDeck)];
    const slot = (problems?: Map<string, string[]>) => {
      const choices = randomChoices(summaries, [], problems);
      const noop = () => {};
      return renderToStaticMarkup(
        <DeckSlot
          side="corp" title="You play Corp" summary={summaries[0]} active onShow={noop}
          canRandomize={randomDeckPool(choices, 'corp').some(d => d.id !== corpStarter.id)} onRandom={noop}
          isHidden={false} canHide onView={noop} onEdit={noop} onCopy={noop} onDelete={noop} onHide={noop} onRestore={noop}
        />,
      );
    };
    const disabled = /disabled=""[^>]*data-testid="random-corp-deck"|data-testid="random-corp-deck"[^>]*disabled=""/;
    expect(slot()).not.toMatch(disabled);
    expect(slot(new Map([[customDeck.id, ['Contains cards outside Startup']]]))).toMatch(disabled);
  });

  it('RunOverlay formats phase labels, flags Let N Subroutines Fire with warning styling, pins subroutines, and collapses wrong-type breakers', () => {
    const base = newGame();
    startRunnerTurn(base);
    // Palisade (Barrier, str 2, 1 subroutine) on HQ + Unity (Decoder, str 1) installed BEFORE Cleaver (Fracter, str 3)
    const iceId = installIceForTest(base, '30072', 'hq', true);
    const unityId = installProgramForTest(base, '30026');
    const cleaverId = installProgramForTest(base, '30006');
    const s = executeAction(base, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'hq' });
    s.runner.credits = 0;
    const runState = s.activeRun!;
    runState.phase = 'encounter_ice';
    runState.icePosition = 0;
    runState.encounter = { iceId, broken: [false], resolvingIndex: null, boosts: {}, iceStrengthModifier: 0 };
    const seat = { can: () => false, reason: () => 'Not enough credits', legal: [], waitingOn: null } as unknown as React.ContextType<typeof SeatContext>;

    const dockedHtml = renderToStaticMarkup(
      <SeatContext.Provider value={seat}>
        <RunOverlay
          state={s}
          onContinueRun={() => {}}
          onJackOut={() => {}}
          runnerControls
          canPeekCorp={false}
          onInspectCard={() => {}}
          onAction={() => {}}
          docked
        />
      </SeatContext.Provider>,
    );
    expect(dockedHtml).toContain('Encounter Ice');
    expect(dockedHtml).not.toContain('ENCOUNTER_ICE');
    expect(dockedHtml).toContain('Let 1 Subroutine Fire');
    expect(dockedHtml).toContain('data-warning="true"');
    // Merged header: Palisade appears once inside the pinned header (with Details) above the scrollable breaker list
    expect(dockedHtml).toContain('data-testid="encounter-pinned-header"');
    expect(dockedHtml).toContain('data-testid="encounter-ice-details"');
    expect(dockedHtml.indexOf('data-testid="encounter-subroutines"')).toBeLessThan(
      dockedHtml.indexOf('data-testid="run-overlay-scroll"'),
    );
    expect(dockedHtml.match(/>Palisade</g)?.length).toBe(1);
    // Matching Cleaver stays expanded with concise diagnostics; wrong-type Unity collapses into a single compact toggle
    expect(dockedHtml).not.toContain('no legal use');
    expect(dockedHtml).toContain(`data-testid="breaker-status-${cleaverId}"`);
    expect(dockedHtml).toContain('Need 1c to break');
    expect(dockedHtml).toContain('✓');
    expect(dockedHtml).not.toContain(`data-testid="breaker-status-${unityId}"`);
    expect(dockedHtml).toContain('data-testid="wrong-type-breakers-toggle"');
    expect(dockedHtml).toContain('1 other breaker (wrong type)');
    expect(dockedHtml).toContain('Unity');

    // When a matching breaker is below ice strength, it still shows the colorblind-safe (-N) strength gap
    runState.encounter.iceStrengthModifier = 2; // Palisade str 4 vs Cleaver str 3
    const lowStrHtml = renderToStaticMarkup(
      <SeatContext.Provider value={seat}>
        <EncounterPanel state={s} onAction={() => {}} />
      </SeatContext.Provider>,
    );
    expect(lowStrHtml).toContain('(-1)');
    expect(lowStrHtml).toContain('Needs +1 str');
    runState.encounter.iceStrengthModifier = 0;

    // When all subroutines are broken, Pass Ice drops warning styling and breakers report All broken
    runState.encounter.broken = [true];
    const brokenHtml = renderToStaticMarkup(
      <SeatContext.Provider value={seat}>
        <EncounterPanel state={s} onAction={() => {}} />
      </SeatContext.Provider>,
    );
    expect(brokenHtml).toContain('All broken');
  });

  it('EncounterPanel keeps a breaker whose printed second subtype matches (Lobisomem on a barrier) out of "wrong type"', () => {
    const base = newGame();
    startRunnerTurn(base);
    // Palisade (Barrier) raised to str 4 vs Lobisomem (Decoder - Fracter, str 2): its barrier ability is not legal
    // until it boosts, so only its printed Fracter subtype keeps the row (and its boost) in view
    const iceId = installIceForTest(base, '30072', 'hq', true);
    const lobId = installProgramForTest(base, '34090');
    const s = executeAction(base, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'hq' });
    const runState = s.activeRun!;
    runState.phase = 'encounter_ice';
    runState.icePosition = 0;
    runState.encounter = { iceId, broken: [false], resolvingIndex: null, boosts: {}, iceStrengthModifier: 2 };
    const seat = { can: () => false, reason: () => 'Not enough credits', legal: [], waitingOn: null } as unknown as React.ContextType<typeof SeatContext>;
    const html = renderToStaticMarkup(
      <SeatContext.Provider value={seat}>
        <EncounterPanel state={s} onAction={() => {}} />
      </SeatContext.Provider>,
    );
    expect(html).toContain(`data-testid="breaker-status-${lobId}"`);
    expect(html).toContain('Needs +2 str');
    expect(html).not.toContain('data-testid="wrong-type-breakers-toggle"');
  });

  it('AbilityBar omits actions already listed in excludeKeys', () => {
    const s = newGame();
    const fermenterId = installProgramForTest(s, '30007');
    findCardAnywhere(s, fermenterId)!.tokens.virus = 2;
    const action = { type: 'USE_ABILITY' as const, player: 'runner' as const, cardInstanceId: fermenterId, abilityIndex: 0 };
    const seat = { can: () => true, reason: () => null, legal: [action], waitingOn: null } as unknown as React.ContextType<typeof SeatContext>;

    const fullHtml = renderToStaticMarkup(
      <SeatContext.Provider value={seat}>
        <AbilityBar state={s} side="runner" onAction={() => {}} />
      </SeatContext.Provider>,
    );
    expect(fullHtml).toContain('data-testid="ability-bar-runner"');

    const excludedHtml = renderToStaticMarkup(
      <SeatContext.Provider value={seat}>
        <AbilityBar state={s} side="runner" onAction={() => {}} excludeKeys={new Set([abilityActionKey(action)])} />
      </SeatContext.Provider>,
    );
    expect(excludedHtml).toBe('');
  });

  it('SideStrip, DockedHandBar, and CardView show MU/flatline urgency cues and agenda progress without leaking facedown agendas', () => {
    const s = newGame();
    // Corp turn: Runner clicks pill dims; MU full -> amber, MU over limit -> red
    s.runner.memoryUnitsUsed = 4;
    s.runner.memoryUnitsTotal = 4;
    const fullMuHtml = renderToStaticMarkup(
      <SideStrip side="runner" state={s} viewer="runner" onInspect={() => {}} onOpenZone={() => {}} />,
    );
    expect(fullMuHtml).toContain('data-testid="runner-mu-pill"');
    expect(fullMuHtml).toContain('bg-amber-950');
    expect(fullMuHtml).toContain('opacity-75');

    s.runner.memoryUnitsUsed = 5;
    const overMuHtml = renderToStaticMarkup(
      <SideStrip side="runner" state={s} viewer="runner" onInspect={() => {}} onOpenZone={() => {}} />,
    );
    expect(overMuHtml).toContain('bg-red-950');

    // Runner DockedHandBar with 1 card shows FLATLINE RISK + promptHint override
    const lowGripHtml = renderToStaticMarkup(
      <DockedHandBar
        side="runner"
        position="bottom"
        cards={s.runner.grip.slice(0, 1)}
        handSizeLimit={5}
        isSelectable={false}
        selectedCardId={null}
        onSelect={() => {}}
        discardedIds={new Set()}
        promptHint="Click highlighted card to choose"
      />,
    );
    expect(lowGripHtml).toContain('data-low-danger="true"');
    expect(lowGripHtml).toContain('FLATLINE RISK');
    expect(lowGripHtml).toContain('Click highlighted card to choose');

    // CardView shows 2/3 on Corp's own unrezzed agenda, but hides /3 from Runner when facedown
    const agendaId = installCorpForTest(s, '30068', 'remote1', false); // Send a Message (5/3) or Orbital Superiority (3/2)
    const agenda = findCardAnywhere(s, agendaId)!;
    agenda.advancementCounters = 2;
    const corpViewHtml = renderToStaticMarkup(<CardView card={agenda} isFaceDown canPeek />);
    const runnerViewHtml = renderToStaticMarkup(<CardView card={agenda} isFaceDown canPeek={false} />);
    expect(corpViewHtml).toContain('/3');
    expect(runnerViewHtml).not.toContain('/3');
  });

  it('extractJoinCode parses full invite URLs while preserving partial typing, and OnlineLobbyPanel shows touch-visible format hint', () => {
    expect(extractJoinCode('https://stackheap.run/play/K7QM-2X')).toBe('K7QM-2X');
    expect(extractJoinCode('http://localhost:5173/play/k7qm2x?foo=1#bar')).toBe('K7QM-2X');
    expect(extractJoinCode('/play/k7qm-2x/')).toBe('K7QM-2X');
    expect(extractJoinCode('  k7qm2x  ')).toBe('K7QM-2X');
    expect(extractJoinCode('K7Q')).toBe('K7Q');

    const lobbyHtml = renderToStaticMarkup(
      <OnlineLobbyPanel
        mode="online"
        onChooseMode={() => {}}
        opponent="ai-corp"
        onChooseOpponent={() => {}}
        role="host"
        onChooseRole={() => {}}
        hostSide="corp"
        onHostSide={() => {}}
        hostFormat="startup"
        onHostFormat={() => {}}
        codeText=""
        onCodeTextChange={() => {}}
        lobby={null}
        onlineError={null}
        busy={null}
        onFindGame={() => {}}
        selectedProblemsCount={0}
        hostProblemsCount={0}
        joinProblemsCount={0}
        onStartLocal={() => {}}
        onCreateGame={() => {}}
        onJoinGame={() => {}}
      />,
    );
    expect(lobbyHtml).toContain('data-testid="host-format-hint"');
    expect(lobbyHtml).toContain('Startup:');
  });

  it('WaitingRoom, ConnectingScreen, and ReloadNotice render Track 3 enhancements cleanly', () => {
    const waitingHtml = renderToStaticMarkup(
      <WaitingRoom
        code="K7QM2X"
        connected
        side="corp"
        deckName="Precision Design Starter"
        format="startup"
        onCancel={() => {}}
      />,
    );
    expect(waitingHtml).toContain('data-testid="waiting-room-summary"');
    expect(waitingHtml).toContain('Corp');
    expect(waitingHtml).toContain('Precision Design Starter');
    expect(waitingHtml).toContain('Startup');
    expect(waitingHtml).toContain('data-testid="copy-code"');

    const connectingHtml = renderToStaticMarkup(
      <ConnectingScreen
        code="K7QM2X"
        reconnecting
        onLeave={() => {}}
        onForget={() => {}}
      />,
    );
    expect(connectingHtml).toContain('data-testid="connecting-room-code"');
    expect(connectingHtml).toContain('K7QM-2X');
    expect(connectingHtml).toContain('Reconnecting to the game…');
    expect(connectingHtml).toContain('data-testid="connecting-forget"');
    expect(connectingHtml).toContain('Forget this game');

    const reloadHtml = renderToStaticMarkup(<ReloadNotice message="Updated build loaded." />);
    expect(reloadHtml).toContain('top-[calc(env(safe-area-inset-top)+3.25rem)]');
    expect(reloadHtml).toContain('sm:bottom-4');
  });

  it('deckBuilderUtils exports plain text, sorts pool cards, and computes Corp/Runner composition', () => {
    const corpCodes = deckCodes(corpStarter);
    const corpCards = corpCodes.cards.map(getCardDefinition);

    const exported = exportDeckText(corpStarter);
    expect(exported).toContain(corpStarter.name);
    expect(exported).toContain(corpStarter.identity);
    expect(exported).toMatch(/\d+x /);

    const corpComp = deckComposition(corpCards, 'corp');
    expect(corpComp.costCurve.reduce((a, b) => a + b.count, 0)).toBeGreaterThan(0);
    expect(corpComp.corpIce!.total).toBeGreaterThan(0);
    expect(corpComp.corpIce!.barrier + corpComp.corpIce!.codeGate + corpComp.corpIce!.sentry + corpComp.corpIce!.other).toBeGreaterThan(0);

    const runnerCodes = deckCodes(runnerStarter);
    const runnerCards = runnerCodes.cards.map(getCardDefinition);
    const runnerComp = deckComposition(runnerCards, 'runner');
    expect(runnerComp.runnerRig!.fracter + runnerComp.runnerRig!.decoder + runnerComp.runnerRig!.killer + runnerComp.runnerRig!.ai).toBeGreaterThan(0);
    expect(runnerComp.runnerRig!.totalMu).toBeGreaterThan(0);

    const samplePool = ALL_CARDS.filter(c => c.side_code === 'runner' && c.type_code !== 'identity').slice(0, 12);
    const byCost = sortPoolCards(samplePool, 'cost', getCardDefinition(runnerCodes.identity));
    for (let i = 1; i < byCost.length; i++) {
      expect(byCost[i - 1].cost ?? byCost[i - 1].advancement_cost ?? 99).toBeLessThanOrEqual(
        byCost[i].cost ?? byCost[i].advancement_cost ?? 99,
      );
    }
    const byTitleSorted = sortPoolCards(samplePool, 'title', getCardDefinition(runnerCodes.identity));
    for (let i = 1; i < byTitleSorted.length; i++) {
      expect(byTitleSorted[i - 1].title.localeCompare(byTitleSorted[i].title)).toBeLessThanOrEqual(0);
    }
  });

  it('DeckBuilder, DeckViewer, DeckListColumn, and DeckPicker render Track 4 controls and valid buttons', () => {
    const importedWithMissing = {
      ...corpStarter,
      id: 'custom-imported-test',
      source: 'custom' as const,
      missing: [{ title: 'Sure Gamble', count: 3 }],
    };
    const builderHtml = renderToStaticMarkup(
      <DeckBuilder
        initial={importedWithMissing}
        onSave={() => {}}
        onCancel={() => {}}
        onSwitchSide={() => {}}
      />,
    );
    expect(builderHtml).toContain('data-testid="deckbuilder-side-switch"');
    expect(builderHtml).toContain('data-testid="deckbuilder-side-corp"');
    expect(builderHtml).toContain('data-testid="deckbuilder-side-runner"');
    expect(builderHtml).toContain('data-testid="legal-only-filter"');
    expect(builderHtml).toContain('data-testid="sort-filter"');
    expect(builderHtml).toContain('data-testid="pool-count"');
    expect(builderHtml).toContain('data-testid="deck-composition"');
    expect(builderHtml).toContain('data-testid="export-deck"');
    expect(builderHtml).toContain('data-testid="deckbuilder-mobile-bar"');
    expect(builderHtml).toContain('data-testid="dismiss-import-missing"');

    const viewerHtml = renderToStaticMarkup(
      <DeckViewer
        deck={importedWithMissing}
        onClose={() => {}}
        onEdit={() => {}}
        onCopy={() => {}}
      />,
    );
    expect(viewerHtml).toContain('data-testid="edit-viewed-deck"');
    expect(viewerHtml).toContain('data-testid="copy-viewed-deck"');
    expect(viewerHtml).toContain('data-testid="export-viewed-deck"');

    // DeckListColumn uses real sibling <button> elements (never <span role="button">) and shows inline illegal reason
    const customDeck = { ...corpStarter, id: 'custom-corp-bad', name: 'Bad Deck', source: 'custom' as const };
    const summaries = [summarize(corpStarter), summarize(customDeck)];
    const listHtml = renderToStaticMarkup(
      <DeckListColumn
        side="corp"
        selected={corpStarter.id}
        decks={summaries}
        query=""
        onQuery={() => {}}
        hiddenCount={0}
        favorites={[]}
        hidden={[]}
        showHidden={false}
        onToggleShowHidden={() => {}}
        onSelect={() => {}}
        onToggleFavorite={() => {}}
        onCopyDeck={() => {}}
        onEditDeck={() => {}}
        onDeleteDeck={() => {}}
        onViewDeck={() => {}}
        onNewDeck={() => {}}
        onScrollList={() => {}}
        opts={{ online: { format: 'startup', problems: new Map([[customDeck.id, ['Contains cards outside Startup']]]) } }}
      />,
    );
    expect(listHtml).not.toContain('role="button"');
    expect(listHtml).toContain(`data-testid="deck-reason-${customDeck.id}"`);
    expect(listHtml).toContain('Contains cards outside Startup');

    const pickerHtml = renderToStaticMarkup(
      <DeckPicker initialCorpDeckId={corpStarter.id} initialRunnerDeckId={runnerStarter.id} onStart={() => {}} />,
    );
    expect(pickerHtml).toContain('data-testid="picker-import-deck"');
    expect(pickerHtml).toContain('data-testid="picker-mute-toggle"');
  });

  it('aiSpeed defaults to fast (650ms), persists changes, and detectAiPlayedCard + GameOverlays + GameOverModal render cleanly', () => {
    resetAiSpeedForTests();
    resetTipsForTests();
    expect(savedAiSpeed()).toBe('fast');
    expect(AI_SPEED_MS[savedAiSpeed()]).toBe(650);
    setAiSpeed('normal');
    expect(savedAiSpeed()).toBe('normal');
    expect(AI_SPEED_MS[savedAiSpeed()]).toBe(1100);
    setAiSpeed('slow');
    expect(savedAiSpeed()).toBe('slow');
    expect(AI_SPEED_MS[savedAiSpeed()]).toBe(1600);
    setAiSpeed('fast');
    resetAiSpeedForTests();

    const speedControlHtml = renderToStaticMarkup(<AiSpeedControl variant="desktop" />);
    expect(speedControlHtml).toContain('data-testid="setting-ai-speed"');
    expect(speedControlHtml).toContain('Fast');
    expect(speedControlHtml).toContain('Normal');
    expect(speedControlHtml).toContain('Slow');

    // detectAiPlayedCard finds a Corp operation newly added to archives.faceUp
    const prev = newGame(4444);
    const next = newGame(4444);
    next.corp.archives.faceUp.push({
      instanceId: 'ai-op-1',
      cardCode: '30075', // Hedge Fund
      isRezzed: true,
      advancementCounters: 0,
      tokens: {},
      hostedCardIds: [],
    });
    const detected = detectAiPlayedCard(prev, next, 'corp', {
      type: 'PLAY_OPERATION_OR_EVENT',
      player: 'corp',
      cardInstanceId: 'ai-op-1',
    });
    expect(detected).toEqual({ side: 'corp', cardCode: '30075', title: 'Hedge Fund' });

    // GameOverModal renders turn count and Swap sides CTA
    const overHtml = renderToStaticMarkup(
      <GameOverModal
        winner="runner"
        reason="Runner stole 7 agenda points"
        corpScore={4}
        runnerScore={7}
        turnNumber={9}
        humanSide="runner"
        onRematch={() => {}}
        onSwapSides={() => {}}
        onDeckSelect={() => {}}
        minimized={false}
        onMinimizedChange={() => {}}
      />,
    );
    expect(overHtml).toContain('data-testid="game-over-turns"');
    expect(overHtml).toContain('Turn 9');
    expect(overHtml).toContain('data-testid="swap-sides"');
    expect(overHtml).toContain('play Corp');

    // GameOverlays renders non-blocking ai-play-toast when aiPlayedCard is active
    const table = new LocalTable(prev, null, { confirm: async () => true, alert: () => {} });
    const seat = table.seatFor('runner');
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
      viewer: 'runner',
      handoffTo: null,
      corpCanAct: false,
      runnerCanAct: true,
      aiThinking: false,
      aiPlayedCard: { id: 1, side: 'corp', cardCode: '30075', title: 'Hedge Fund' },
      online: null,
    };
    const overlaysHtml = renderToStaticMarkup(
      <SeatContext.Provider value={seat}>
        <GameOverlays
          ctl={ctl}
          ended={false}
          winReason={null}
          inspectedCard={null}
          onInspectCard={() => {}}
          zone={null}
          zoneView={null}
          onCloseZone={() => {}}
          gameOverHidden={false}
          onGameOverHiddenChange={() => {}}
          onNewGame={() => {}}
        />
      </SeatContext.Provider>,
    );
    expect(overlaysHtml).toContain('data-testid="ai-play-toast"');
    expect(overlaysHtml).toContain('role="status"');
    expect(overlaysHtml).toContain('Corp played');
    expect(overlaysHtml).toContain('Hedge Fund');

    // Make sure dismissTip is cleanly exercised
    dismissTip('stops');
    resetTipsForTests();
  });
});

