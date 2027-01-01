/**
 * Mobile UI Phase 1 smoke & invariant tests:
 * - Viewport mode detection (`detectViewportMode`, `isMobileViewport`)
 * - Isolated phone shell (`MobileGameShell`), compact HUD (`MobileTopBar`, `MobileSideStatus`),
 *   fixed thumb cockpit (`MobileThumbCockpit`), and portal bottom sheet (`MobileBottomSheet`)
 * - Secret-visibility invariant: opponent hand card titles never leak into mobile status/shell markup
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { cardDef, executeAction } from '../src/core';
import { STARTER_DECKS } from '../src/data/decks';
import { LocalTable } from '../src/ui/table';
import { SeatContext } from '../src/ui/seat';
import { GameStateContext } from '../src/ui/liveValues';
import type { GameController } from '../src/ui/useGameController';
import type { Viewer } from '../src/ui/viewer';
import { detectViewportMode, isMobileViewport } from '../src/ui/mobile/useViewportMode';
import { MobileBottomSheet } from '../src/ui/mobile/MobileBottomSheet';
import { MobileSideStatus, MobileTopBar } from '../src/ui/mobile/MobileHud';
import { MobileThumbCockpit } from '../src/ui/mobile/MobileThumbCockpit';
import { MobileCorpBoard } from '../src/ui/mobile/MobileCorpBoard';
import { MobileRunnerBoard } from '../src/ui/mobile/MobileRunnerBoard';
import { MobileCardSheet } from '../src/ui/mobile/MobileCardSheet';
import { MobileServerSheet } from '../src/ui/mobile/MobileServerSheet';
import { MobileRunSheet } from '../src/ui/mobile/MobileRunSheet';
import { MobilePromptSheet } from '../src/ui/mobile/MobilePromptSheet';
import { MobileAccessedBanner } from '../src/ui/mobile/MobileAccessedBanner';
import { MobileGameShell, mobileBoardFlexWeights } from '../src/ui/mobile/MobileGameShell';
import { installForTest, newGame, newGameAtSetup, startRunnerTurn } from './helpers';

const corpStarter = STARTER_DECKS.find(d => d.side === 'corp')!;
const runnerStarter = STARTER_DECKS.find(d => d.side === 'runner')!;

function stubBrowser(matchesMap: Record<string, boolean> = {}) {
  const store = new Map<string, string>();
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, String(v)),
      removeItem: (k: string) => void store.delete(k),
    },
    location: { origin: 'https://example.test', pathname: '/' },
    matchMedia: (query: string) => ({
      matches: Boolean(matchesMap[query]),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }),
    addEventListener: () => {},
    removeEventListener: () => {},
  });
  vi.stubGlobal('document', {
    documentElement: { dataset: {} },
  });
}

function makeController(viewer: Viewer, opts?: { runnerTurn?: boolean }): { ctl: GameController; realState: ReturnType<typeof newGame> } {
  const realState = newGame(12345);
  if (opts?.runnerTurn) startRunnerTurn(realState);
  const table = new LocalTable(realState, null, {
    confirm: async () => true,
    alert: () => {},
  });
  const seat = table.seatFor(viewer);
  const ctl: GameController = {
    seat,
    gameState: seat.state,
    handleAction: async () => {},
    cancelChoice: undefined,
    selectedCardId: null,
    setSelectedCardId: () => {},
    viewMode: viewer === 'both' ? 'open' : viewer,
    setViewMode: () => {},
    hotseatSide: viewer === 'runner' ? 'runner' : 'corp',
    setHotseatSide: () => {},
    accessed: [],
    clearAccessed: () => {},
    fates: [],
    aiSide: null,
    humanSide: viewer === 'both' ? null : viewer,
    rezWindow: null,
    rezWindowOpen: false,
    passWindow: async () => {},
    stops: 'auto',
    setStops: () => {},
    viewer,
    handoffTo: null,
    corpCanAct: viewer === 'corp' || viewer === 'both',
    runnerCanAct: viewer === 'runner' || viewer === 'both',
    aiThinking: false,
    aiPlayedCard: null,
    online: null,
  };
  return { ctl, realState };
}

beforeEach(() => stubBrowser());
afterEach(() => vi.unstubAllGlobals());

describe('viewport mode detection', () => {
  it('defaults to desktop when matchMedia is unavailable (SSR)', () => {
    vi.stubGlobal('window', undefined);
    expect(detectViewportMode()).toBe('desktop');
    expect(isMobileViewport('desktop')).toBe(false);
    expect(isMobileViewport('tablet')).toBe(false);
    expect(isMobileViewport('mobile-portrait')).toBe(true);
    expect(isMobileViewport('mobile-landscape')).toBe(true);
  });

  it('classifies portrait phone, landscape phone, tablet, and desktop accurately', () => {
    stubBrowser({ '(max-width: 767px)': true });
    expect(detectViewportMode()).toBe('mobile-portrait');

    stubBrowser({ '(max-height: 500px) and (max-width: 1023px) and (orientation: landscape)': true });
    expect(detectViewportMode()).toBe('mobile-landscape');

    stubBrowser({ '(min-width: 768px) and (max-width: 1023px)': true });
    expect(detectViewportMode()).toBe('tablet');

    stubBrowser({});
    expect(detectViewportMode()).toBe('desktop');
  });
});

describe('MobileHud components', () => {
  it('MobileTopBar renders compact controls, scores, turn/clicks, stops, and online badge', () => {
    const state = newGame(77);
    startRunnerTurn(state);
    const html = renderToStaticMarkup(
      <MobileTopBar
        state={state}
        online={{
          code: 'ABCD-12',
          token: 'tok',
          side: 'runner',
          status: 'open',
          opponentConnected: true,
          waitingForOpponent: false,
          over: null,
          takeOver: () => {},
        }}
        aiThinking={false}
        stops="auto"
        onStops={() => {}}
        onOpenMenu={() => {}}
        onOpenZone={() => {}}
      />,
    );
    expect(html).toContain('data-testid="mobile-top-bar"');
    expect(html).toContain('data-testid="mobile-menu-button"');
    expect(html).toContain('data-testid="header-corp-score"');
    expect(html).toContain('data-testid="header-runner-score"');
    expect(html).toContain('data-testid="stops-toggle"');
    expect(html).toContain('data-testid="online-connection"');
    expect(html).toContain('4/4');
  });

  it('MobileSideStatus hides opponent hand contents without leaking card titles', () => {
    const { ctl: runnerCtl, realState } = makeController('runner', { runnerTurn: true });
    const corpStatusHtml = renderToStaticMarkup(
      <MobileSideStatus
        side="corp"
        edge="top"
        state={runnerCtl.gameState}
        viewer="runner"
        onInspect={() => {}}
        onOpenZone={() => {}}
      />,
    );
    expect(corpStatusHtml).toContain('data-testid="mobile-status-corp"');
    expect(corpStatusHtml).toContain('HQ');
    expect(corpStatusHtml).toContain(`${realState.corp.hq.length}/${realState.corp.handSizeLimit}`);
    for (const card of realState.corp.hq) {
      expect(corpStatusHtml).not.toContain(cardDef(card).title);
    }

    const { ctl: corpCtl } = makeController('corp');
    const runnerStatusHtml = renderToStaticMarkup(
      <MobileSideStatus
        side="runner"
        edge="top"
        state={corpCtl.gameState}
        viewer="corp"
        onInspect={() => {}}
        onOpenZone={() => {}}
      />,
    );
    expect(runnerStatusHtml).toContain('data-testid="mobile-status-runner"');
    expect(runnerStatusHtml).toContain('Grip');
    for (const card of realState.runner.grip) {
      expect(runnerStatusHtml).not.toContain(cardDef(card).title);
    }
  });
});

describe('MobileThumbCockpit & MobileBottomSheet', () => {
  const idleRunnerFlow = {
    makingRoom: null,
    setMakingRoom: () => {},
    pendingTrash: null,
    setPendingTrash: () => {},
    pickingHost: null,
    setPickingHost: () => {},
  };

  it('renders tucked vs expanded Peeking Hand Tray, selected card action bar, and ⚡n chip', () => {
    const { ctl } = makeController('runner', { runnerTurn: true });
    const firstCard = ctl.gameState.runner.grip[0];

    const tuckedHtml = renderToStaticMarkup(
      <SeatContext.Provider value={ctl.seat}>
        <MobileThumbCockpit
          state={ctl.gameState}
          side="runner"
          canAct
          handCards={ctl.gameState.runner.grip}
          handSizeLimit={ctl.gameState.runner.handSizeLimit}
          selectedCardId={null}
          onSelectCard={() => {}}
          onInspect={() => {}}
          onAction={() => {}}
          handExpanded={false}
          onHandExpandedChange={() => {}}
          abilityCount={0}
          onOpenAbilities={() => {}}
          onOpenLog={() => {}}
          hasUnreadLog={false}
          onOpenCorpInstall={() => {}}
          runnerFlow={idleRunnerFlow}
          aiThinking={false}
        />
      </SeatContext.Provider>,
    );
    expect(tuckedHtml).toContain('data-testid="mobile-thumb-cockpit"');
    expect(tuckedHtml).toContain('data-testid="mobile-log-ticker"');
    expect(tuckedHtml).toContain('data-testid="mobile-hand-toggle"');
    expect(tuckedHtml).toContain('aria-expanded="false"');
    expect(tuckedHtml).toContain('h-[46px]');
    expect(tuckedHtml).toContain('data-testid="end-turn"');
    expect(tuckedHtml).not.toContain('data-testid="mobile-abilities-chip"');
    expect(tuckedHtml).not.toContain('data-testid="mobile-selected-card-bar"');
    expect(tuckedHtml).not.toContain('data-testid="mobile-hand-art"');

    // Idle state with abilities shows the ⚡n chip right beside turn actions
    const abilitiesHtml = renderToStaticMarkup(
      <SeatContext.Provider value={ctl.seat}>
        <MobileThumbCockpit
          state={ctl.gameState}
          side="runner"
          canAct
          handCards={ctl.gameState.runner.grip}
          handSizeLimit={ctl.gameState.runner.handSizeLimit}
          selectedCardId={null}
          onSelectCard={() => {}}
          onInspect={() => {}}
          onAction={() => {}}
          handExpanded={false}
          onHandExpandedChange={() => {}}
          abilityCount={2}
          onOpenAbilities={() => {}}
          onOpenLog={() => {}}
          hasUnreadLog
          unreadLogCount={3}
          onOpenCorpInstall={() => {}}
          runnerFlow={idleRunnerFlow}
          aiThinking={false}
        />
      </SeatContext.Provider>,
    );
    expect(abilitiesHtml).toContain('data-testid="mobile-abilities-chip"');
    expect(abilitiesHtml).toContain('data-testid="mobile-log-unread"');
    expect(abilitiesHtml).toContain('+3');

    // Selecting a hand card swaps the action bar in place (no stacked End Turn row) and expands art when handExpanded
    const expandedHtml = renderToStaticMarkup(
      <SeatContext.Provider value={ctl.seat}>
        <MobileThumbCockpit
          state={ctl.gameState}
          side="runner"
          canAct
          handCards={ctl.gameState.runner.grip}
          handSizeLimit={ctl.gameState.runner.handSizeLimit}
          selectedCardId={firstCard.instanceId}
          onSelectCard={() => {}}
          onInspect={() => {}}
          onAction={() => {}}
          handExpanded
          onHandExpandedChange={() => {}}
          abilityCount={2}
          onOpenAbilities={() => {}}
          onOpenLog={() => {}}
          hasUnreadLog
          onOpenCorpInstall={() => {}}
          runnerFlow={idleRunnerFlow}
          aiThinking={false}
        />
      </SeatContext.Provider>,
    );
    expect(expandedHtml).toContain('h-[112px]');
    expect(expandedHtml).toContain('data-testid="mobile-hand-art"');
    expect(expandedHtml).toContain('aria-expanded="true"');
    expect(expandedHtml).toContain('data-testid="mobile-selected-card-bar"');
    expect(expandedHtml).toContain('data-testid="mobile-clear-selected"');
    expect(expandedHtml).toContain('data-testid="mobile-play-selected"');
    expect(expandedHtml).not.toContain('data-testid="end-turn"');
    expect(expandedHtml).toContain(cardDef(firstCard).title);

    // Disabled selected-card action surfaces the seat's blocked reason inline
    const blockedSeat = {
      ...ctl.seat,
      legal: [],
      can: () => false,
      reason: () => 'Not enough credits (need 5)',
    };
    const blockedHtml = renderToStaticMarkup(
      <SeatContext.Provider value={blockedSeat}>
        <MobileThumbCockpit
          state={ctl.gameState}
          side="runner"
          canAct
          handCards={ctl.gameState.runner.grip}
          handSizeLimit={ctl.gameState.runner.handSizeLimit}
          selectedCardId={firstCard.instanceId}
          onSelectCard={() => {}}
          onInspect={() => {}}
          onAction={() => {}}
          handExpanded
          onHandExpandedChange={() => {}}
          abilityCount={0}
          onOpenAbilities={() => {}}
          onOpenLog={() => {}}
          hasUnreadLog={false}
          onOpenCorpInstall={() => {}}
          runnerFlow={idleRunnerFlow}
          aiThinking={false}
        />
      </SeatContext.Provider>,
    );
    expect(blockedHtml).toContain('data-testid="mobile-blocked-reason"');
    expect(blockedHtml).toContain('Not enough credits (need 5)');

    // Expanded Corp hand crops ice to its lower art window (avoiding the top text box) while keeping top art for non-ice
    const { ctl: corpCtl } = makeController('corp');
    const iceCard = {
      instanceId: 'test-ice-hand',
      cardCode: '30038', // Ansel 1.0 (ice)
      isRezzed: false,
      faceUp: false,
      advancementCounters: 0,
      tokens: {},
      hostedCardIds: [],
    };
    const assetCard = {
      instanceId: 'test-asset-hand',
      cardCode: '30037', // Nico Campaign (asset)
      isRezzed: false,
      faceUp: false,
      advancementCounters: 0,
      tokens: {},
      hostedCardIds: [],
    };
    const corpExpandedHtml = renderToStaticMarkup(
      <SeatContext.Provider value={corpCtl.seat}>
        <MobileThumbCockpit
          state={corpCtl.gameState}
          side="corp"
          canAct
          handCards={[iceCard, assetCard]}
          handSizeLimit={5}
          selectedCardId={null}
          onSelectCard={() => {}}
          onInspect={() => {}}
          onAction={() => {}}
          handExpanded
          onHandExpandedChange={() => {}}
          abilityCount={0}
          onOpenAbilities={() => {}}
          onOpenLog={() => {}}
          hasUnreadLog={false}
          onOpenCorpInstall={() => {}}
          runnerFlow={idleRunnerFlow}
          aiThinking={false}
        />
      </SeatContext.Provider>,
    );
    const artImgs = [...corpExpandedHtml.matchAll(/<img[^>]*data-testid="mobile-hand-art"[^>]*>/g)].map(m => m[0]);
    expect(artImgs).toHaveLength(2);
    expect(artImgs[0]).toContain('object-[50%_86%]');
    expect(artImgs[0]).toContain('scale-[1.30]');
    expect(artImgs[0]).toContain('origin-[56%_50%]');
    expect(artImgs[1]).toContain('object-[50%_18%]');
    expect(artImgs[1]).toContain('scale-[1.06]');
  });

  it('MobileThumbCockpit live ticker and inline mini-peek redact secret log entries from the opponent viewer', () => {
    const { ctl } = makeController('runner', { runnerTurn: true });
    const stateWithSecret = {
      ...ctl.gameState,
      log: [
        ...ctl.gameState.log,
        {
          id: 'log-secret-1',
          turnNumber: ctl.gameState.turnNumber,
          timestamp: Date.now(),
          player: 'corp' as const,
          message: 'Corp installed Project Atlas in Remote 1.',
          secret: { from: 'runner' as const, publicMessage: 'Corp installed a card in Remote 1.' },
        },
      ],
    };

    const runnerHtml = renderToStaticMarkup(
      <SeatContext.Provider value={ctl.seat}>
        <MobileThumbCockpit
          state={stateWithSecret}
          side="runner"
          viewer="runner"
          themeSide="runner"
          canAct
          handCards={stateWithSecret.runner.grip}
          handSizeLimit={stateWithSecret.runner.handSizeLimit}
          selectedCardId={null}
          onSelectCard={() => {}}
          onInspect={() => {}}
          onAction={() => {}}
          handExpanded={false}
          onHandExpandedChange={() => {}}
          abilityCount={0}
          onOpenAbilities={() => {}}
          onOpenLog={() => {}}
          hasUnreadLog={false}
          logPeekOpen
          onOpenCorpInstall={() => {}}
          runnerFlow={idleRunnerFlow}
          aiThinking={false}
        />
      </SeatContext.Provider>,
    );

    expect(runnerHtml).toContain('data-testid="mobile-log-ticker"');
    expect(runnerHtml).toContain('data-testid="mobile-log-peek"');
    expect(runnerHtml).toContain('data-testid="mobile-log-chip"');
    expect(runnerHtml).toContain('data-theme-side="runner"');
    expect(runnerHtml).toContain('Corp installed a card in Remote 1.');
    expect(runnerHtml).not.toContain('Project Atlas');

    // Corp viewer sees the full unredacted message and Obsidian Glass theme
    const { ctl: corpCtl } = makeController('corp');
    const corpHtml = renderToStaticMarkup(
      <SeatContext.Provider value={corpCtl.seat}>
        <MobileThumbCockpit
          state={stateWithSecret}
          side="corp"
          viewer="corp"
          themeSide="corp"
          canAct
          handCards={stateWithSecret.corp.hq}
          handSizeLimit={stateWithSecret.corp.handSizeLimit}
          selectedCardId={null}
          onSelectCard={() => {}}
          onInspect={() => {}}
          onAction={() => {}}
          handExpanded={false}
          onHandExpandedChange={() => {}}
          abilityCount={0}
          onOpenAbilities={() => {}}
          onOpenLog={() => {}}
          hasUnreadLog={false}
          logPeekOpen
          onOpenCorpInstall={() => {}}
          runnerFlow={idleRunnerFlow}
          aiThinking={false}
        />
      </SeatContext.Provider>,
    );
    expect(corpHtml).toContain('data-theme-side="corp"');
    expect(corpHtml).toContain('Recent Activity');
    expect(corpHtml).toContain('Corp installed Project Atlas in Remote 1.');
  });

  it('MobileBottomSheet handles closed, open, and peek states cleanly in SSR', () => {
    expect(
      renderToStaticMarkup(
        <MobileBottomSheet open={false} title="Hidden" onClose={() => {}}>
          <p>Nope</p>
        </MobileBottomSheet>,
      ),
    ).toBe('');

    const openHtml = renderToStaticMarkup(
      <MobileBottomSheet
        open
        title="Install Ice"
        subtitle="Pick a server"
        onClose={() => {}}
        onTogglePeek={() => {}}
        footer={<button type="button">Confirm</button>}
        testId="test-sheet"
      >
        <p>Server list</p>
      </MobileBottomSheet>,
    );
    expect(openHtml).toContain('data-testid="test-sheet"');
    expect(openHtml).toContain('Install Ice');
    expect(openHtml).toContain('Server list');
    expect(openHtml).toContain('Confirm');
    expect(openHtml).toContain('data-testid="test-sheet-peek-btn"');

    const peekHtml = renderToStaticMarkup(
      <MobileBottomSheet
        open
        peeking
        peekLabel="Servers"
        title="Install Ice"
        onTogglePeek={() => {}}
        testId="test-sheet"
      >
        <p>Server list</p>
      </MobileBottomSheet>,
    );
    expect(peekHtml).toContain('data-testid="test-sheet-peek"');
    expect(peekHtml).toContain('data-testid="test-sheet-restore"');
    expect(peekHtml).toContain('Servers');
    expect(peekHtml).not.toContain('Server list');
    // Fallback peek bar (without MobileGameShell slot) docks to bottom, never over top server headers
    expect(peekHtml).toContain('bottom-[calc(env(safe-area-inset-bottom)+0.5rem)]');
    expect(peekHtml).not.toContain('top-[calc(env(safe-area-inset-top)');
  });
});

describe('MobileGameShell smoke & secret safety', () => {
  const localConfig = {
    seed: 12345,
    corpDeck: corpStarter,
    runnerDeck: runnerStarter,
    ai: null,
    difficulty: 'normal' as const,
  };

  it('renders Runner phone shell without leaking Corp HQ card titles', () => {
    const { ctl, realState } = makeController('runner', { runnerTurn: true });
    const html = renderToStaticMarkup(
      <GameStateContext.Provider value={ctl.gameState}>
        <SeatContext.Provider value={ctl.seat}>
          <MobileGameShell
            ctl={ctl}
            config={localConfig}
            onNewGame={() => {}}
            onConcede={() => {}}
            onLeave={() => {}}
            onViewMode={() => {}}
            shiftSide={null}
          />
        </SeatContext.Provider>
      </GameStateContext.Provider>,
    );
    expect(html).toContain('data-testid="mobile-game-shell"');
    expect(html).toContain('data-testid="mobile-top-bar"');
    expect(html).toContain('data-testid="mobile-peek-slot"');
    expect(html).toContain('data-testid="mobile-thumb-cockpit"');
    expect(html).toContain('data-testid="hand-dock-runner"');
    // Corp board sits on top when viewing as Runner; in-flow peek slot sits below the boards and above thumb cockpit
    expect(html.indexOf('id="corp-board"')).toBeLessThan(html.indexOf('id="runner-board"'));
    expect(html.indexOf('id="runner-board"')).toBeLessThan(html.indexOf('data-testid="mobile-peek-slot"'));
    expect(html.indexOf('data-testid="mobile-peek-slot"')).toBeLessThan(html.indexOf('data-testid="mobile-thumb-cockpit"'));
    for (const card of realState.corp.hq) {
      expect(html).not.toContain(cardDef(card).title);
    }
  });

  it('mirrors boards for Corp view so Corp servers sit directly above the thumb cockpit', () => {
    const { ctl, realState } = makeController('corp');
    const html = renderToStaticMarkup(
      <GameStateContext.Provider value={ctl.gameState}>
        <SeatContext.Provider value={ctl.seat}>
          <MobileGameShell
            ctl={ctl}
            config={localConfig}
            onNewGame={() => {}}
            onConcede={() => {}}
            onLeave={() => {}}
            onViewMode={() => {}}
            shiftSide={null}
          />
        </SeatContext.Provider>
      </GameStateContext.Provider>,
    );
    expect(html).toContain('data-testid="hand-dock-corp"');
    // Runner board sits on top and Corp board sits on bottom when viewing as Corp
    expect(html.indexOf('id="runner-board"')).toBeLessThan(html.indexOf('id="corp-board"'));
    for (const card of realState.runner.grip) {
      expect(html).not.toContain(cardDef(card).title);
    }
  });
});

describe('Phase 2 compact mobile boards & tap-to-act sheets', () => {
  it('MobileCorpBoard renders compact 28px ice strips and hides unrezzed titles from Runner', () => {
    const state = newGame(2026);
    const iceId = installForTest(state, 'ice', 'remote1', 'ice');
    const agendaId = installForTest(state, 'agenda', 'remote1', 'root');
    const realIce = state.corp.servers.remote1.ice.find(c => c.instanceId === iceId)!;
    const realAgenda = state.corp.servers.remote1.root.find(c => c.instanceId === agendaId)!;
    startRunnerTurn(state);

    const table = new LocalTable(state, null, { confirm: async () => true, alert: () => {} });
    const runnerSeat = table.seatFor('runner');
    const runnerHtml = renderToStaticMarkup(
      <MobileCorpBoard
        gameState={runnerSeat.state}
        seat={runnerSeat}
        viewer="runner"
        runnerCanAct
        actionableCardIds={new Set()}
        mirrored={false}
        onTapCard={() => {}}
        onTapServer={() => {}}
        onOpenZone={() => {}}
      />,
    );
    expect(runnerHtml).toContain('data-testid="mobile-corp-board"');
    expect(runnerHtml).toContain('data-testid="mobile-corp-servers"');
    expect(runnerHtml).toContain('min-h-[25px]');
    expect(runnerHtml).toContain('min-w-[82px]');
    expect(runnerHtml).toContain('Unrezzed');
    expect(runnerHtml).toContain('Face-down');
    expect(runnerHtml).not.toContain(cardDef(realIce).title);
    expect(runnerHtml).not.toContain(cardDef(realAgenda).title);

    // Corp sees its own unrezzed cards and gets actionable indicators, with mt-auto (never justify-end) on mirrored scroll body
    const corpSeat = table.seatFor('corp');
    const corpHtml = renderToStaticMarkup(
      <MobileCorpBoard
        gameState={corpSeat.state}
        seat={corpSeat}
        viewer="corp"
        runnerCanAct={false}
        actionableCardIds={new Set([corpSeat.state.corp.servers.remote1.ice[0].instanceId])}
        mirrored
        onTapCard={() => {}}
        onTapServer={() => {}}
        onOpenZone={() => {}}
      />,
    );
    expect(corpHtml).toContain(cardDef(realIce).title);
    expect(corpHtml).toContain(cardDef(realAgenda).title);
    expect(corpHtml).toContain('data-testid="mobile-server-scroll-remote1"');
    expect(corpHtml).toContain('mt-auto');
    expect(corpHtml).not.toContain('justify-end');
    expect(corpHtml).toContain('overscroll-y-contain');
    expect(corpHtml).not.toContain('overscroll-contain');
  });

  it('MobileRunnerBoard renders Programs/Support rows and mirrors Programs toward Corp ice', () => {
    const state = newGame(3030);
    const prog = state.runner.stack.find(c => cardDef(c).type_code === 'program')!;
    const hw = state.runner.stack.find(c => cardDef(c).type_code === 'hardware')!;
    state.runner.rig.programs.push(prog);
    state.runner.rig.hardware.push(hw);

    const normalHtml = renderToStaticMarkup(
      <MobileRunnerBoard
        gameState={state}
        viewer="runner"
        actionableCardIds={new Set([prog.instanceId])}
        mirrored={false}
        onTapCard={() => {}}
        onOpenZone={() => {}}
      />,
    );
    expect(normalHtml).toContain('data-testid="mobile-runner-board"');
    expect(normalHtml).toContain(cardDef(prog).title);
    expect(normalHtml).toContain(cardDef(hw).title);
    expect(normalHtml.indexOf('mobile-rig-programs')).toBeLessThan(normalHtml.indexOf('mobile-rig-support'));

    const mirroredHtml = renderToStaticMarkup(
      <MobileRunnerBoard
        gameState={state}
        viewer="corp"
        actionableCardIds={new Set()}
        mirrored
        onTapCard={() => {}}
        onOpenZone={() => {}}
      />,
    );
    expect(mirroredHtml.indexOf('mobile-rig-support')).toBeLessThan(mirroredHtml.indexOf('mobile-rig-programs'));
  });

  it('MobileCardSheet hides unrezzed Corp secrets from Runner while offering Run shortcut, and shows Advance/Rez to Corp', () => {
    const state = newGame(4040);
    const agendaId = installForTest(state, 'agenda', 'remote1', 'root');
    const realAgenda = state.corp.servers.remote1.root.find(c => c.instanceId === agendaId)!;

    // Corp turn: Corp taps its own unrezzed agenda and sees Advance button + real title
    const corpTable = new LocalTable(state, null, { confirm: async () => true, alert: () => {} });
    const corpSeat = corpTable.seatFor('corp');
    const corpAgendaId = corpSeat.state.corp.servers.remote1.root[0].instanceId;
    const corpSheetHtml = renderToStaticMarkup(
      <SeatContext.Provider value={corpSeat}>
        <MobileCardSheet
          state={corpSeat.state}
          cardId={corpAgendaId}
          viewer="corp"
          corpCanAct
          runnerCanAct={false}
          onAction={() => {}}
          onClose={() => {}}
          onSelectCardId={() => {}}
          onOpenFullZoom={() => {}}
        />
      </SeatContext.Provider>,
    );
    expect(corpSheetHtml).toContain('data-testid="mobile-card-sheet"');
    expect(corpSheetHtml).toContain(cardDef(realAgenda).title);
    expect(corpSheetHtml).toContain('data-testid="mobile-action-advance"');

    // Runner turn: Runner taps that unrezzed root card — title MUST NOT leak, Run shortcut offered
    startRunnerTurn(state);
    const runnerTable = new LocalTable(state, null, { confirm: async () => true, alert: () => {} });
    const runnerSeat = runnerTable.seatFor('runner');
    const runnerAgendaId = runnerSeat.state.corp.servers.remote1.root[0].instanceId;
    const runnerSheetHtml = renderToStaticMarkup(
      <SeatContext.Provider value={runnerSeat}>
        <MobileCardSheet
          state={runnerSeat.state}
          cardId={runnerAgendaId}
          viewer="runner"
          corpCanAct={false}
          runnerCanAct
          onAction={() => {}}
          onClose={() => {}}
          onSelectCardId={() => {}}
          onOpenFullZoom={() => {}}
        />
      </SeatContext.Provider>,
    );
    expect(runnerSheetHtml).toContain('Unrezzed Corp Card');
    expect(runnerSheetHtml).toContain('data-testid="mobile-action-run-server"');
    expect(runnerSheetHtml).not.toContain(cardDef(realAgenda).title);
  });

  it('MobileServerSheet renders Run button and hides unrezzed ice titles from Runner', () => {
    const state = newGame(5050);
    const iceId = installForTest(state, 'ice', 'rd', 'ice');
    const realIce = state.corp.servers.rd.ice.find(c => c.instanceId === iceId)!;
    startRunnerTurn(state);

    const table = new LocalTable(state, null, { confirm: async () => true, alert: () => {} });
    const runnerSeat = table.seatFor('runner');
    const html = renderToStaticMarkup(
      <SeatContext.Provider value={runnerSeat}>
        <MobileServerSheet
          state={runnerSeat.state}
          serverId="rd"
          viewer="runner"
          runnerCanAct
          actionableCardIds={new Set()}
          onAction={() => {}}
          onSelectCard={() => {}}
          onOpenZone={() => {}}
          onClose={() => {}}
        />
      </SeatContext.Provider>,
    );
    expect(html).toContain('data-testid="mobile-server-sheet"');
    expect(html).toContain('data-testid="mobile-run-rd"');
    expect(html).toContain('Unrezzed Ice');
    expect(html).not.toContain(cardDef(realIce).title);
  });
});

describe('Phase 3 peekable run/prompt sheets & accessed banner', () => {
  function ctlFromState(state: ReturnType<typeof newGame>, viewer: Viewer): GameController {
    const table = new LocalTable(state, null, { confirm: async () => true, alert: () => {} });
    const seat = table.seatFor(viewer);
    return {
      seat,
      gameState: seat.state,
      handleAction: async () => {},
      cancelChoice: undefined,
      selectedCardId: null,
      setSelectedCardId: () => {},
      viewMode: viewer === 'both' ? 'open' : viewer,
      setViewMode: () => {},
      hotseatSide: viewer === 'runner' ? 'runner' : 'corp',
      setHotseatSide: () => {},
      accessed: [],
      clearAccessed: () => {},
      fates: [],
      aiSide: null,
      humanSide: viewer === 'both' ? null : viewer,
      rezWindow: null,
      rezWindowOpen: false,
      passWindow: async () => {},
      stops: 'auto',
      setStops: () => {},
      viewer,
      handoffTo: null,
      corpCanAct: viewer === 'corp' || viewer === 'both',
      runnerCanAct: viewer === 'runner' || viewer === 'both',
      aiThinking: false,
      aiPlayedCard: null,
      online: null,
    };
  }

  it('MobileRunSheet renders active run in peekable bottom sheet and hides when paused for a prompt', () => {
    const base = newGame(6060);
    startRunnerTurn(base);
    const running = executeAction(base, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'rd' });
    const ctl = ctlFromState(running, 'runner');

    const html = renderToStaticMarkup(
      <GameStateContext.Provider value={ctl.gameState}>
        <SeatContext.Provider value={ctl.seat}>
          <MobileRunSheet ctl={ctl} onInspectCard={() => {}} />
        </SeatContext.Provider>
      </GameStateContext.Provider>,
    );
    expect(html).toContain('data-testid="mobile-run-sheet"');
    expect(html).toContain('data-testid="mobile-run-sheet-peek-btn"');
    expect(html).toContain('data-testid="run-overlay"');
    expect(html).toContain('RUN // R&amp;D');

    const hiddenHtml = renderToStaticMarkup(
      <GameStateContext.Provider value={ctl.gameState}>
        <SeatContext.Provider value={ctl.seat}>
          <MobileRunSheet ctl={ctl} hidden onInspectCard={() => {}} />
        </SeatContext.Provider>
      </GameStateContext.Provider>,
    );
    expect(hiddenHtml).toBe('');
  });

  it('MobilePromptSheet renders peekable decision sheet for acting side and non-blocking pill for waiting side', () => {
    const setupState = newGameAtSetup(7070);
    // Corp mulligans first at setup
    const corpCtl = ctlFromState(setupState, 'corp');
    const corpHtml = renderToStaticMarkup(
      <GameStateContext.Provider value={corpCtl.gameState}>
        <SeatContext.Provider value={corpCtl.seat}>
          <MobilePromptSheet ctl={corpCtl} ended={false} onInspectCard={() => {}} />
        </SeatContext.Provider>
      </GameStateContext.Provider>,
    );
    expect(corpHtml).toContain('data-testid="mobile-prompt-sheet"');
    expect(corpHtml).toContain('data-testid="mobile-prompt-sheet-peek-btn"');
    expect(corpHtml).toContain('data-testid="prompt-panel"');

    // Runner waits while Corp decides — non-blocking top pill, no bottom sheet
    const runnerCtl = ctlFromState(setupState, 'runner');
    const runnerHtml = renderToStaticMarkup(
      <GameStateContext.Provider value={runnerCtl.gameState}>
        <SeatContext.Provider value={runnerCtl.seat}>
          <MobilePromptSheet ctl={runnerCtl} ended={false} onInspectCard={() => {}} />
        </SeatContext.Provider>
      </GameStateContext.Provider>,
    );
    expect(runnerHtml).toContain('data-testid="mobile-prompt-waiting"');
    expect(runnerHtml).toContain('Waiting on the Corp to decide');
    expect(runnerHtml).not.toContain('data-testid="mobile-prompt-sheet"');
  });

  it('MobileAccessedBanner renders visible cards and hides secret R&D accesses from Corp', () => {
    const state = newGame(8080);
    const sampleCard = state.corp.rd[0];
    const html = renderToStaticMarkup(
      <MobileAccessedBanner
        cards={[
          { code: sampleCard.cardCode },
          {},
        ]}
        onInspect={() => {}}
        onClose={() => {}}
      />,
    );
    expect(html).toContain('data-testid="mobile-accessed-banner"');
    expect(html).toContain('Accessed this run (2)');
    expect(html).toContain(cardDef(sampleCard).title);
    expect(html).toContain('data-testid="mobile-accessed-hidden"');
    expect(html).toContain('R&amp;D Card (hidden)');
  });

  it('MobileGameShell switches to side-by-side compact layout in landscape mode', () => {
    const { ctl } = makeController('runner', { runnerTurn: true });
    const html = renderToStaticMarkup(
      <GameStateContext.Provider value={ctl.gameState}>
        <SeatContext.Provider value={ctl.seat}>
          <MobileGameShell
            ctl={ctl}
            config={{ seed: 12345, corpDeck: corpStarter, runnerDeck: runnerStarter, ai: null, difficulty: 'normal' }}
            onNewGame={() => {}}
            onConcede={() => {}}
            onLeave={() => {}}
            onViewMode={() => {}}
            shiftSide={null}
            landscape
          />
        </SeatContext.Provider>
      </GameStateContext.Provider>,
    );
    expect(html).toContain('data-layout="landscape"');
    expect(html).toContain('flex-row');
    expect(html).toContain('h-[38px]');
  });

  it('MobileCardSheet masks Read-Write Share facedown hosted cards from Corp while showing them to Runner', () => {
    const state = newGame(9090);
    const secretGripCard = state.runner.grip[0];
    const rws = {
      instanceId: 'rws-test-1',
      cardCode: '36022', // Read-Write Share (hostedFaceDown: true)
      isRezzed: true,
      advancementCounters: 0,
      tokens: {},
      hostedCardIds: [],
      hostedCards: [secretGripCard],
    };
    state.runner.rig.programs.push(rws);

    const corpCtl = ctlFromState(state, 'corp');
    const corpRwsId = corpCtl.gameState.runner.rig.programs.find(p => p.cardCode === '36022')!.instanceId;
    const corpHtml = renderToStaticMarkup(
      <SeatContext.Provider value={corpCtl.seat}>
        <MobileCardSheet
          state={corpCtl.gameState}
          cardId={corpRwsId}
          viewer="corp"
          corpCanAct
          runnerCanAct={false}
          onAction={() => {}}
          onClose={() => {}}
          onSelectCardId={() => {}}
          onOpenFullZoom={() => {}}
        />
      </SeatContext.Provider>,
    );
    expect(corpHtml).toContain('data-testid="mobile-hosted-hidden"');
    expect(corpHtml).toContain('Facedown hosted card');
    expect(corpHtml).not.toContain(cardDef(secretGripCard).title);

    const runnerCtl = ctlFromState(state, 'runner');
    const runnerRwsId = runnerCtl.gameState.runner.rig.programs.find(p => p.cardCode === '36022')!.instanceId;
    const runnerHtml = renderToStaticMarkup(
      <SeatContext.Provider value={runnerCtl.seat}>
        <MobileCardSheet
          state={runnerCtl.gameState}
          cardId={runnerRwsId}
          viewer="runner"
          corpCanAct={false}
          runnerCanAct
          onAction={() => {}}
          onClose={() => {}}
          onSelectCardId={() => {}}
          onOpenFullZoom={() => {}}
        />
      </SeatContext.Provider>,
    );
    expect(runnerHtml).toContain(cardDef(secretGripCard).title);
    expect(runnerHtml).not.toContain('data-testid="mobile-hosted-hidden"');
  });

  it('MobileThumbCockpit renders non-active side WindowBar Pass button in Open Table priority windows', () => {
    const state = newGame(9191);
    // Corp is active player, but Runner holds priority in an outside-run window
    state.priority = {
      step: 'corp_action',
      holder: 'runner',
      received: true,
      intent: { type: 'END_TURN', player: 'corp' },
    };
    const openCtl = ctlFromState(state, 'both');
    const idleFlow = {
      makingRoom: null,
      setMakingRoom: () => {},
      pendingTrash: null,
      setPendingTrash: () => {},
      pickingHost: null,
      setPickingHost: () => {},
    };
    const html = renderToStaticMarkup(
      <SeatContext.Provider value={openCtl.seat}>
        <MobileThumbCockpit
          state={openCtl.gameState}
          side="corp"
          canAct
          corpCanAct
          runnerCanAct
          handCards={openCtl.gameState.corp.hq}
          handSizeLimit={openCtl.gameState.corp.handSizeLimit}
          selectedCardId={null}
          onSelectCard={() => {}}
          onInspect={() => {}}
          onAction={() => {}}
          handExpanded={false}
          onHandExpandedChange={() => {}}
          abilityCount={0}
          onOpenAbilities={() => {}}
          onOpenLog={() => {}}
          hasUnreadLog={false}
          onOpenCorpInstall={() => {}}
          runnerFlow={idleFlow}
          aiThinking={false}
        />
      </SeatContext.Provider>,
    );
    expect(html).toContain('data-testid="window-pass-runner"');
  });

  it('MobileThumbCockpit renders ice and breaker subtype icons on tucked hand strips', () => {
    const state = newGame(4242);
    // Put Palisade (Barrier ice, 30072) in HQ and Cleaver (Fracter breaker, 30006) in Grip
    state.corp.hq[0].cardCode = '30072';
    state.runner.grip[0].cardCode = '30006';
    const idleFlow = {
      makingRoom: null,
      setMakingRoom: () => {},
      pendingTrash: null,
      setPendingTrash: () => {},
      pickingHost: null,
      setPickingHost: () => {},
    };

    const corpCtl = ctlFromState(state, 'corp');
    const corpHtml = renderToStaticMarkup(
      <SeatContext.Provider value={corpCtl.seat}>
        <MobileThumbCockpit
          state={corpCtl.gameState}
          side="corp"
          canAct
          handCards={corpCtl.gameState.corp.hq}
          handSizeLimit={corpCtl.gameState.corp.handSizeLimit}
          selectedCardId={null}
          onSelectCard={() => {}}
          onInspect={() => {}}
          onAction={() => {}}
          handExpanded={false}
          onHandExpandedChange={() => {}}
          abilityCount={0}
          onOpenAbilities={() => {}}
          onOpenLog={() => {}}
          hasUnreadLog={false}
          onOpenCorpInstall={() => {}}
          runnerFlow={idleFlow}
          aiThinking={false}
        />
      </SeatContext.Provider>,
    );
    expect(corpHtml).toContain('data-testid="ice-types"');
    expect(corpHtml).toContain('aria-label="Barrier"');

    const runnerCtl = ctlFromState(state, 'runner');
    const runnerHtml = renderToStaticMarkup(
      <SeatContext.Provider value={runnerCtl.seat}>
        <MobileThumbCockpit
          state={runnerCtl.gameState}
          side="runner"
          canAct
          handCards={runnerCtl.gameState.runner.grip}
          handSizeLimit={runnerCtl.gameState.runner.handSizeLimit}
          selectedCardId={null}
          onSelectCard={() => {}}
          onInspect={() => {}}
          onAction={() => {}}
          handExpanded={false}
          onHandExpandedChange={() => {}}
          abilityCount={0}
          onOpenAbilities={() => {}}
          onOpenLog={() => {}}
          hasUnreadLog={false}
          onOpenCorpInstall={() => {}}
          runnerFlow={idleFlow}
          aiThinking={false}
        />
      </SeatContext.Provider>,
    );
    expect(runnerHtml).toContain('data-testid="breaker-types"');
    expect(runnerHtml).toContain('aria-label="Breaks Barrier"');
  });

  it('MobileSideStatus and MobileGameShell split removed-from-game pills by side and hide when 0', () => {
    const emptyState = newGame(5151);
    const emptyCtl = ctlFromState(emptyState, 'runner');
    const emptyShellHtml = renderToStaticMarkup(
      <GameStateContext.Provider value={emptyCtl.gameState}>
        <SeatContext.Provider value={emptyCtl.seat}>
          <MobileGameShell
            ctl={emptyCtl}
            config={{ seed: 5151, corpDeck: corpStarter, runnerDeck: runnerStarter, ai: null, difficulty: 'normal' }}
            onNewGame={() => {}}
            onConcede={() => {}}
            onLeave={() => {}}
            onViewMode={() => {}}
            shiftSide={null}
          />
        </SeatContext.Provider>
      </GameStateContext.Provider>,
    );
    expect(emptyShellHtml).not.toContain('data-testid="zone-corp-removed"');
    expect(emptyShellHtml).not.toContain('data-testid="zone-runner-removed"');

    // Corp-only removed cards (Petty Cash + Spin Doctor): Corp bar shows 2, Runner bar hides pill
    const corpOnlyState = newGame(5152);
    corpOnlyState.removedFromGame.push(
      { instanceId: 'rfg-pc', cardCode: '35081', isRezzed: false, advancementCounters: 0, tokens: {}, hostedCardIds: [] },
      { instanceId: 'rfg-sd', cardCode: '30053', isRezzed: false, advancementCounters: 0, tokens: {}, hostedCardIds: [] },
    );
    const corpOnlyCtl = ctlFromState(corpOnlyState, 'runner');
    const corpOnlyCorpHtml = renderToStaticMarkup(
      <MobileSideStatus
        side="corp"
        edge="top"
        state={corpOnlyCtl.gameState}
        viewer="runner"
        onInspect={() => {}}
        onOpenZone={() => {}}
      />,
    );
    const corpOnlyRunnerHtml = renderToStaticMarkup(
      <MobileSideStatus
        side="runner"
        edge="bottom"
        state={corpOnlyCtl.gameState}
        viewer="runner"
        onInspect={() => {}}
        onOpenZone={() => {}}
      />,
    );
    expect(corpOnlyCorpHtml).toContain('data-testid="zone-corp-removed"');
    expect(corpOnlyCorpHtml).toContain('Removed Corp cards: 2');
    expect(corpOnlyCorpHtml).not.toContain('data-testid="zone-runner-removed"');
    expect(corpOnlyRunnerHtml).not.toContain('data-testid="zone-runner-removed"');
    expect(corpOnlyRunnerHtml).not.toContain('data-testid="zone-corp-removed"');

    // Runner-only removed cards (heap cards exiled by Ansel 2.0): Runner bar shows 2, Corp bar hides pill
    const runnerOnlyState = newGame(5154);
    runnerOnlyState.removedFromGame.push(
      { instanceId: 'rfg-sg', cardCode: '30030', isRezzed: false, advancementCounters: 0, tokens: {}, hostedCardIds: [] },
      { instanceId: 'rfg-oc', cardCode: '30029', isRezzed: false, advancementCounters: 0, tokens: {}, hostedCardIds: [] },
    );
    const runnerOnlyCtl = ctlFromState(runnerOnlyState, 'corp');
    const runnerOnlyCorpHtml = renderToStaticMarkup(
      <MobileSideStatus
        side="corp"
        edge="top"
        state={runnerOnlyCtl.gameState}
        viewer="corp"
        onInspect={() => {}}
        onOpenZone={() => {}}
      />,
    );
    const runnerOnlyRunnerHtml = renderToStaticMarkup(
      <MobileSideStatus
        side="runner"
        edge="bottom"
        state={runnerOnlyCtl.gameState}
        viewer="corp"
        onInspect={() => {}}
        onOpenZone={() => {}}
      />,
    );
    expect(runnerOnlyCorpHtml).not.toContain('data-testid="zone-corp-removed"');
    expect(runnerOnlyRunnerHtml).toContain('data-testid="zone-runner-removed"');
    expect(runnerOnlyRunnerHtml).toContain('Removed Runner cards: 2');

    // Mixed removed cards (e.g. Corp Petty Cash + Spin Doctor, plus Runner Sure Gamble exiled from heap by Ansel 2.0)
    const mixedState = newGame(5153);
    mixedState.removedFromGame.push(
      { instanceId: 'rfg-pc', cardCode: '35081', isRezzed: false, advancementCounters: 0, tokens: {}, hostedCardIds: [] },
      { instanceId: 'rfg-sd', cardCode: '30053', isRezzed: false, advancementCounters: 0, tokens: {}, hostedCardIds: [] },
      { instanceId: 'rfg-sg', cardCode: '30030', isRezzed: false, advancementCounters: 0, tokens: {}, hostedCardIds: [] },
    );
    for (const viewer of ['corp', 'runner', 'both'] as const) {
      const mixedCtl = ctlFromState(mixedState, viewer);
      const mixedShellHtml = renderToStaticMarkup(
        <GameStateContext.Provider value={mixedCtl.gameState}>
          <SeatContext.Provider value={mixedCtl.seat}>
            <MobileGameShell
              ctl={mixedCtl}
              config={{ seed: 5153, corpDeck: corpStarter, runnerDeck: runnerStarter, ai: null, difficulty: 'normal' }}
              onNewGame={() => {}}
              onConcede={() => {}}
              onLeave={() => {}}
              onViewMode={() => {}}
              shiftSide={null}
            />
          </SeatContext.Provider>
        </GameStateContext.Provider>,
      );
      expect(mixedShellHtml, viewer).toContain('data-testid="zone-corp-removed"');
      expect(mixedShellHtml, viewer).toContain('Removed Corp cards: 2');
      expect(mixedShellHtml, viewer).toContain('data-testid="zone-runner-removed"');
      expect(mixedShellHtml, viewer).toContain('Removed Runner cards: 1');
    }
  });

  it('MobileRunSheet and MobilePromptSheet omit duplicate inner headers while keeping spendable pools and prompt text', () => {
    const state = newGame(6262);
    startRunnerTurn(state);
    // Give Runner bonus run credits so run-spendable-pool renders inside embedded RunOverlay
    const running = executeAction(state, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'hq' });
    if (running.activeRun) running.activeRun.bonusCredits = 2;

    const runCtl = ctlFromState(running, 'runner');
    const runHtml = renderToStaticMarkup(
      <GameStateContext.Provider value={runCtl.gameState}>
        <SeatContext.Provider value={runCtl.seat}>
          <MobileRunSheet ctl={runCtl} onInspectCard={() => {}} />
        </SeatContext.Provider>
      </GameStateContext.Provider>,
    );
    // Title RUN // HQ appears once (in the MobileBottomSheet header), not duplicated inside RunOverlay
    expect(runHtml.match(/RUN \/\/ HQ/g)?.length).toBe(1);
    expect(runHtml).not.toContain('PHASE:');
    expect(runHtml).toContain('data-testid="run-spendable-pool"');

    // Prompt sheet during active run omits duplicate inner RUN // and decision header bars
    const setupState = newGameAtSetup(6263);
    setupState.activeRun = running.activeRun;
    const promptCtl = ctlFromState(setupState, 'corp');
    const promptHtml = renderToStaticMarkup(
      <GameStateContext.Provider value={promptCtl.gameState}>
        <SeatContext.Provider value={promptCtl.seat}>
          <MobilePromptSheet ctl={promptCtl} ended={false} onInspectCard={() => {}} />
        </SeatContext.Provider>
      </GameStateContext.Provider>,
    );
    expect(promptHtml).toContain('data-testid="prompt-panel"');
    expect(promptHtml).not.toContain('RUN // HQ');
    expect(promptHtml.match(/Corp Decision/gi)?.length).toBe(1);
  });

  it('MobileGameShell surfaces online disconnect and waiting-on-opponent indicators, and MobileTopBar decouples AI status from stops', () => {
    const state = newGame(7373);
    startRunnerTurn(state);
    const baseCtl = ctlFromState(state, 'runner');
    const onlineCtl: GameController = {
      ...baseCtl,
      online: {
        code: 'K7QM2X',
        token: 'tok-12345678',
        side: 'runner',
        status: 'open',
        opponentConnected: false,
        waitingForOpponent: true,
        over: null,
        takeOver: () => {},
      },
    };
    const shellHtml = renderToStaticMarkup(
      <GameStateContext.Provider value={onlineCtl.gameState}>
        <SeatContext.Provider value={onlineCtl.seat}>
          <MobileGameShell
            ctl={onlineCtl}
            config={null}
            onNewGame={() => {}}
            onConcede={() => {}}
            onLeave={() => {}}
            onViewMode={() => {}}
            shiftSide={null}
          />
        </SeatContext.Provider>
      </GameStateContext.Provider>,
    );
    expect(shellHtml).toContain('data-testid="mobile-online-status"');
    expect(shellHtml).toContain('Opponent disconnected — waiting for reconnect…');
    expect(shellHtml).toContain('data-testid="mobile-waiting-opponent"');
    expect(shellHtml).toContain('Waiting on opponent…');

    // MobileTopBar keeps stops-toggle clickable with AUTO/ALL even while aiThinking is true
    const topHtml = renderToStaticMarkup(
      <MobileTopBar
        state={state}
        online={null}
        aiThinking
        stops="auto"
        onStops={() => {}}
        onOpenMenu={() => {}}
        onOpenZone={() => {}}
      />,
    );
    expect(topHtml).toContain('data-testid="ai-status"');
    expect(topHtml).toMatch(/data-testid="stops-toggle"[^>]*>.*?AUTO<\/span><\/button>/);
  });

  it('MobileCardSheet makes card art tappable, renders keyword glossary definitions, and MobileBottomSheet caps tablet width', () => {
    const state = newGame(8484);
    state.runner.rig.programs.push({
      instanceId: 'test-cleaver',
      cardCode: '30006', // Cleaver (Fracter / Icebreaker — text mentions Interface / Barrier / subroutine)
      isRezzed: true,
      faceUp: true,
      advancementCounters: 0,
      tokens: {},
      hostedCardIds: [],
    });
    const runnerCtl = ctlFromState(state, 'runner');
    const breakerId = runnerCtl.gameState.runner.rig.programs.find(p => p.cardCode === '30006')!.instanceId;
    const sheetHtml = renderToStaticMarkup(
      <SeatContext.Provider value={runnerCtl.seat}>
        <MobileCardSheet
          state={runnerCtl.gameState}
          cardId={breakerId}
          viewer="runner"
          corpCanAct={false}
          runnerCanAct
          onAction={() => {}}
          onClose={() => {}}
          onSelectCardId={() => {}}
          onOpenFullZoom={() => {}}
        />
      </SeatContext.Provider>,
    );
    expect(sheetHtml).toContain('data-testid="mobile-card-art-btn"');
    expect(sheetHtml).toContain('data-testid="mobile-card-keywords"');
    expect(sheetHtml).toContain('sm:max-w-2xl');
  });

  it('mounts MobileFxLayer with flight anchors and renders solid-pink vertical run progress rail on active run', () => {
    const base = newGame(9191);
    const iceId = installForTest(base, 'ice', 'rd', 'ice');
    startRunnerTurn(base);
    const running = executeAction(base, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'rd' });
    const runnerCtl = ctlFromState(running, 'runner');
    const html = renderToStaticMarkup(
      <GameStateContext.Provider value={runnerCtl.gameState}>
        <SeatContext.Provider value={runnerCtl.seat}>
          <MobileGameShell
            ctl={runnerCtl}
            config={{
              seed: 9191,
              corpDeck: corpStarter,
              runnerDeck: runnerStarter,
              ai: null,
              difficulty: 'normal',
            }}
            onNewGame={() => {}}
            onConcede={() => {}}
            onLeave={() => {}}
            onViewMode={() => {}}
            shiftSide={null}
          />
        </SeatContext.Provider>
      </GameStateContext.Provider>,
    );
    expect(html).toContain('data-testid="mobile-fx-layer"');
    expect(html).toContain('data-server-id="rd"');
    expect(html).toContain('data-hand-card-id=');
    expect(html).toContain('data-testid="runner-clicks-pill"');
    expect(html).toContain('data-testid="runner-mu"');
    expect(html).toContain('data-testid="mobile-run-progress-rail"');
    expect(html).toContain('bg-pink-400');
    expect(html).toContain(`data-testid="mobile-ice-${runnerCtl.gameState.corp.servers.rd.ice[0]?.instanceId ?? iceId}"`);
  });

  it('applies Corp Obsidian Glass POV chrome to MobileAccessedBanner, MobileBottomSheet, MobilePromptSheet, and MobileRunSheet', () => {
    const state = newGame(9494);
    const sampleCard = state.corp.rd[0];
    const corpBannerHtml = renderToStaticMarkup(
      <MobileAccessedBanner
        cards={[{ code: sampleCard.cardCode }, {}]}
        onInspect={() => {}}
        onClose={() => {}}
        themeSide="corp"
      />,
    );
    expect(corpBannerHtml).toContain('data-testid="mobile-accessed-banner"');
    expect(corpBannerHtml).toContain('Breach Audit · 2 files accessed');
    expect(corpBannerHtml).toContain('font-corp');
    expect(corpBannerHtml).toContain('border-rose-400/50');
    expect(corpBannerHtml).toContain('R&amp;D Card (hidden)');
    expect(corpBannerHtml).not.toContain('Accessed this run');

    const corpSheetHtml = renderToStaticMarkup(
      <MobileBottomSheet open corpTheme title="Activity Log" onClose={() => {}} testId="corp-log-sheet">
        <p>Log content</p>
      </MobileBottomSheet>,
    );
    expect(corpSheetHtml).toContain('corp-glass-panel');
    expect(corpSheetHtml).toContain('font-corp');
    expect(corpSheetHtml).toContain('rounded-t-[14px]');

    const corpPeekHtml = renderToStaticMarkup(
      <MobileBottomSheet open peeking corpTheme title="Activity Log" onTogglePeek={() => {}} testId="corp-log-sheet">
        <p>Log content</p>
      </MobileBottomSheet>,
    );
    expect(corpPeekHtml).toContain('corp-glass-panel');
    expect(corpPeekHtml).toContain('font-corp');

    const setupState = newGameAtSetup(9595);
    const corpPromptCtl = ctlFromState(setupState, 'corp');
    const corpPromptHtml = renderToStaticMarkup(
      <GameStateContext.Provider value={corpPromptCtl.gameState}>
        <SeatContext.Provider value={corpPromptCtl.seat}>
          <MobilePromptSheet ctl={corpPromptCtl} ended={false} onInspectCard={() => {}} themeSide="corp" />
        </SeatContext.Provider>
      </GameStateContext.Provider>,
    );
    expect(corpPromptHtml).toContain('corp-glass-panel');
    expect(corpPromptHtml).toContain('font-corp');
    expect(corpPromptHtml).toContain('Corp Decision');

    // Waiting pill in Corp POV also uses Obsidian Glass
    const waitingState = newGame(9696);
    startRunnerTurn(waitingState);
    const running = executeAction(waitingState, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'hq' });
    const corpRunCtl = ctlFromState(running, 'corp');
    const corpRunHtml = renderToStaticMarkup(
      <GameStateContext.Provider value={corpRunCtl.gameState}>
        <SeatContext.Provider value={corpRunCtl.seat}>
          <MobileRunSheet ctl={corpRunCtl} onInspectCard={() => {}} />
        </SeatContext.Provider>
      </GameStateContext.Provider>,
    );
    expect(corpRunHtml).toContain('corp-glass-panel');
    expect(corpRunHtml).toContain('font-corp');
  });

  it('mobileBoardFlexWeights, unified horizontal Runner rig seam, and adaptive dense Corp ice work together to prevent vertical scroll', () => {
    const state = newGame(9797);
    startRunnerTurn(state);

    // Install a program + hardware + resource so Runner has 2 lanes AND both HW & RES in the shared lane
    const makeCard = (instanceId: string, cardCode: string) => ({
      instanceId,
      cardCode,
      isRezzed: true,
      faceUp: true,
      advancementCounters: 0,
      tokens: {},
      hostedCardIds: [],
    });
    state.runner.rig.programs.push(makeCard('p1', '30006'));
    state.runner.rig.hardware.push(makeCard('h1', '30005'));
    state.runner.rig.resources.push(makeCard('r1', '30008'));

    // Shallow Corp + 2-lane Runner allocates generous room to Runner
    const shallowWeights = mobileBoardFlexWeights(state);
    expect(shallowWeights.corpFlex + shallowWeights.runnerFlex).toBe(100);
    expect(shallowWeights.corpFlex).toBeGreaterThanOrEqual(48);
    expect(shallowWeights.corpFlex).toBeLessThanOrEqual(68);

    // Tall 5-ice Corp glacier shifts vertical space dynamically toward Corp
    for (let i = 0; i < 5; i++) {
      state.corp.servers.hq.ice.push(makeCard(`hq-ice-${i}`, '30072'));
    }
    const glacierWeights = mobileBoardFlexWeights(state);
    expect(glacierWeights.corpFlex).toBeGreaterThan(shallowWeights.corpFlex);
    expect(glacierWeights.corpFlex).toBeLessThanOrEqual(68);

    // Runner board uses a single unified horizontal scroller and renders the Hardware | Resources seam
    const bothHtml = renderToStaticMarkup(
      <MobileRunnerBoard
        gameState={state}
        viewer="runner"
        actionableCardIds={new Set()}
        mirrored={false}
        onTapCard={() => {}}
        onOpenZone={() => {}}
      />,
    );
    expect(bothHtml).toContain('overflow-x-auto');
    expect(bothHtml).toContain('w-max min-w-full');
    expect(bothHtml).toContain('data-testid="mobile-rig-seam"');
    expect(bothHtml.indexOf('mobile-rig-h1')).toBeLessThan(bothHtml.indexOf('data-testid="mobile-rig-seam"'));
    expect(bothHtml.indexOf('data-testid="mobile-rig-seam"')).toBeLessThan(bothHtml.indexOf('mobile-rig-r1'));

    // Seam disappears when only resources (no hardware) are installed
    state.runner.rig.hardware = [];
    const resOnlyHtml = renderToStaticMarkup(
      <MobileRunnerBoard
        gameState={state}
        viewer="runner"
        actionableCardIds={new Set()}
        mirrored={false}
        onTapCard={() => {}}
        onOpenZone={() => {}}
      />,
    );
    expect(resOnlyHtml).not.toContain('data-testid="mobile-rig-seam"');

    // Corp board switches the 5-ice HQ column to dense ice strips (min-h-[22px]) while shallow R&D stays min-h-[25px]
    state.corp.servers.rd.ice.push(makeCard('rd-ice-0', '30072'));
    const corpCtl = ctlFromState(state, 'corp');
    const corpHtml = renderToStaticMarkup(
      <GameStateContext.Provider value={corpCtl.gameState}>
        <MobileCorpBoard
          gameState={corpCtl.gameState}
          seat={corpCtl.seat}
          viewer="corp"
          runnerCanAct={false}
          actionableCardIds={new Set()}
          mirrored={false}
          onTapCard={() => {}}
          onTapServer={() => {}}
          onOpenZone={() => {}}
        />
      </GameStateContext.Provider>,
    );
    expect(corpHtml).toContain('min-h-[22px]');
    expect(corpHtml).toContain('min-h-[25px]');
  });
});
