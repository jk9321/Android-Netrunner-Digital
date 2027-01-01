import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { CardInstance, SideCode, activePrompt, isHidden } from './core';
import { SeatContext } from './ui/seat';
import { DeckList, DEFAULT_CORP_DECK, DEFAULT_RUNNER_DECK } from './data/decks';
import { GameConfig, SavedGame, clearSavedGame } from './ui/savedGame';
import { randomSeed, startingGame } from './ui/gameStart';
import { GameController, useGameController } from './ui/useGameController';
import { useOnlineController } from './ui/useOnlineController';
import { OnlineSession, OnlineTable, browserSocket, clearSession, leavingForgetsSeat, loadSession, saveSession } from './net/client';
import { codeFromPath, roomPresence } from './net/lobby';
import { ConnectingScreen, OnlineNotice, WaitingRoom } from './ui/components/OnlineScreens';
import { DeckPicker } from './ui/components/DeckPicker';
import { LogFeed } from './ui/components/LogFeed';
import { WindowBar } from './ui/components/WindowBar';
import { AbilityBar, abilityActionKey } from './ui/components/AbilityBar';
import { CreditHoldBar } from './ui/components/CreditHoldBar';
import { ZoneId, zoneContents } from './ui/components/ZoneViewer';
import { TabletopHoverContext } from './ui/tabletopHover';
import { preloadCardImages } from './ui/components/CardArtImage';
import {
  BoardBootStage,
  BoardEntranceOverlay,
  EntranceOriginRects,
  collectGameStartArtUrls,
  shouldPlayBoardEntrance,
} from './ui/components/BoardEntranceOverlay';
import { runDestinationLabel } from './ui/cardLabels';
import { getCardBackUrl, getCardFaceImageUrl } from './data/cards';
import { GameHeader } from './ui/components/GameHeader';
import { PhaseTracker } from './ui/components/PhaseTracker';
import { ScoreBoard } from './ui/components/ScoreBoard';
import { TurnStatusWire } from './ui/components/TurnStatusWire';
import { CorpActions, RunnerActions, useRunnerInstallFlow } from './ui/components/ActionBars';
import { CorpBoard } from './ui/components/CorpBoard';
import { RunnerBoard } from './ui/components/RunnerBoard';
import { DockedHandBar } from './ui/components/HandRow';
import { canSeeCorpSecrets, canSeeRunnerSecrets } from './ui/viewer';
import { GameOverlays, canAnswerActivePrompt, promptPanelPropsFromController, runOverlayPropsFromController } from './ui/components/GameOverlays';
import { SubroutineToastStack, TabletopFxStage } from './ui/components/TableFxOverlay';
import { PromptPanel, isPromptDockable } from './ui/components/PromptPanel';
import { RunOverlay } from './ui/components/RunOverlay';
import { AccessedPanel } from './ui/components/AccessedPanel';
import { setDialogThemeSide, showAlert, showConfirm } from './ui/components/Dialog';
import { MotionConfig } from 'framer-motion';
import { shouldReduceMotion, useAnimationsEnabled } from './ui/animations';
import { useFlipHotseatBoards } from './ui/boardFlip';
import { GameStateContext } from './ui/liveValues';
import { stopMusic, updateMusic } from './ui/music';
import { MobileGameShell } from './ui/mobile/MobileGameShell';
import { usePaymentPanel } from './ui/components/PaymentPanel';
import { MobileCardSheet } from './ui/mobile/MobileCardSheet';
import { MobileRunSheet } from './ui/mobile/MobileRunSheet';
import { MobilePromptSheet } from './ui/mobile/MobilePromptSheet';
import { isMobileViewport, useIsTouchDevice, useViewportMode } from './ui/mobile/useViewportMode';

/** What the app shows: the start screen (maybe joining from an invite link), a local game, or an online one. */
type Screen =
  | { kind: 'start'; joinCode: string | null }
  | { kind: 'local'; config: GameConfig; entranceOrigins?: EntranceOriginRects }
  | { kind: 'online'; session: OnlineSession; myDeck?: DeckList };

/**
 * Where the app opens: an invite link (/play/K7QM-2X) on Join with the code
 * filled in, unless this browser is already seated at that game; the online
 * game this browser is seated at (a reload or a closed tab resumes it); else
 * a local game in progress or a ?seed= link, else the start screen.
 */
function startingScreen(local: ReturnType<typeof startingGame>): Screen {
  const linkCode = codeFromPath(window.location.pathname);
  const session = loadSession();
  if (linkCode && session?.code !== linkCode) return { kind: 'start', joinCode: linkCode };
  if (session) return { kind: 'online', session };
  return local.config ? { kind: 'local', config: local.config } : { kind: 'start', joinCode: null };
}

/** Puts the address back to / (leaving an invite link or a replay link). */
function homeAddress() {
  if (window.location.pathname !== '/' || window.location.search) window.history.replaceState(null, '', '/');
}

const LAST_DECKS_KEY = 'netrunner.lastDecks';

function loadLastDecks(): { corp: string; runner: string } {
  try {
    const raw = window.localStorage.getItem(LAST_DECKS_KEY);
    if (!raw) return { corp: DEFAULT_CORP_DECK, runner: DEFAULT_RUNNER_DECK };
    const parsed = JSON.parse(raw) as Partial<{ corp: string; runner: string }>;
    return {
      corp: typeof parsed.corp === 'string' && parsed.corp ? parsed.corp : DEFAULT_CORP_DECK,
      runner: typeof parsed.runner === 'string' && parsed.runner ? parsed.runner : DEFAULT_RUNNER_DECK,
    };
  } catch {
    return { corp: DEFAULT_CORP_DECK, runner: DEFAULT_RUNNER_DECK };
  }
}

function saveLastDecks(decks: { corp: string; runner: string }): void {
  try {
    window.localStorage.setItem(LAST_DECKS_KEY, JSON.stringify(decks));
  } catch {
    // Storage unavailable
  }
}

export default function App() {
  const [start] = useState(startingGame);
  const [screen, setScreen] = useState<Screen>(() => startingScreen(start));
  const [lastDecks, setLastDecks] = useState(loadLastDecks);
  // The site opens on just the ways to play; coming back from a game goes straight to the decks
  const [firstLoad, setFirstLoad] = useState(screen.kind === 'start' && !screen.joinCode);
  const animationsOn = useAnimationsEnabled();
  // An online game on screen lives at /, never at its invite link (which would offer to join it again)
  useEffect(() => {
    if (screen.kind === 'online') homeAddress();
  }, [screen.kind]);

  const toStart = () => {
    homeAddress();
    setFirstLoad(false);
    setScreen({ kind: 'start', joinCode: null });
  };

  if (screen.kind === 'start') {
    return (
      <MotionConfig reducedMotion={animationsOn ? 'user' : 'always'}>
        <DeckPicker
          initialCorpDeckId={lastDecks.corp}
          initialRunnerDeckId={lastDecks.runner}
          joinCode={screen.joinCode}
          opening={firstLoad}
          onLeaveLink={homeAddress}
          onStart={(corpDeck, runnerDeck, ai, difficulty, entranceOrigins) => {
            const next = { corp: corpDeck.id, runner: runnerDeck.id };
            setLastDecks(next);
            saveLastDecks(next);
            setScreen({
              kind: 'local',
              config: { seed: randomSeed(), corpDeck, runnerDeck, ai, difficulty },
              entranceOrigins,
            });
          }}
          onOnline={(session, myDeck) => {
            saveSession(session);
            homeAddress();
            setScreen({ kind: 'online', session, myDeck });
          }}
        />
      </MotionConfig>
    );
  }
  if (screen.kind === 'online') {
    return (
      <MotionConfig reducedMotion={animationsOn ? 'user' : 'always'}>
        <OnlineGame
          key={screen.session.code}
          session={screen.session}
          myDeck={screen.myDeck}
          onLeave={forget => {
            if (forget) clearSession();
            toStart();
          }}
        />
      </MotionConfig>
    );
  }
  const config = screen.config;
  return (
    <MotionConfig reducedMotion={animationsOn ? 'user' : 'always'}>
      <LocalGame
        key={config.seed}
        config={config}
        saved={start.saved?.config.seed === config.seed ? start.saved : null}
        entranceOrigins={screen.entranceOrigins}
        onNewGame={() => {
          clearSavedGame();
          // Drop ?seed=... so a reload doesn't restart the old deal
          toStart();
        }}
        onRematch={() => {
          clearSavedGame();
          homeAddress();
          setScreen({ kind: 'local', config: { ...config, seed: randomSeed() } });
        }}
        onSwapSides={
          config.ai
            ? () => {
                clearSavedGame();
                homeAddress();
                setScreen({
                  kind: 'local',
                  config: { ...config, ai: config.ai === 'corp' ? 'runner' : 'corp', seed: randomSeed() },
                });
              }
            : undefined
        }
      />
    </MotionConfig>
  );
}

function LocalGame({
  config,
  saved,
  entranceOrigins,
  onNewGame,
  onRematch,
  onSwapSides,
}: {
  config: GameConfig;
  saved: SavedGame | null;
  entranceOrigins?: EntranceOriginRects;
  onNewGame: () => void;
  onRematch: () => void;
  onSwapSides?: () => void;
}) {
  const ctl = useGameController(config, saved);
  return (
    <GameScreen
      ctl={ctl}
      config={config}
      resumedFromSave={saved !== null}
      entranceOrigins={entranceOrigins}
      onNewGame={onNewGame}
      onRematch={onRematch}
      onSwapSides={onSwapSides}
    />
  );
}

/**
 * An online game: the table connects to the room; until the first state
 * arrives the host sees the invite (the game starts by itself when the second
 * player joins). A seat taken by another tab, a room that is gone or a new
 * version of the game replace the table with a notice.
 */
function OnlineGame({
  session,
  myDeck,
  onLeave,
}: {
  session: OnlineSession;
  myDeck?: DeckList;
  onLeave: (forgetSeat: boolean) => void;
}) {
  const [table] = useState(
    () =>
      new OnlineTable(session, {
        connect: browserSocket,
        alert: message => void showAlert(message, { title: 'Action blocked' }),
        roomPresence: code => roomPresence(code),
      }),
  );
  useEffect(() => {
    table.start();
    return () => table.dispose();
  }, [table]);
  const [subscribe] = useState(() => (fn: () => void) => table.subscribe(fn));
  useSyncExternalStore(subscribe, () => table.version);

  const status = table.status;
  if (status === 'replaced' || status === 'gone' || status === 'unseated' || status === 'refresh') {
    return <OnlineNotice status={status} onTakeOver={() => table.takeOver()} onLeave={() => onLeave(leavingForgetsSeat(status))} />;
  }
  if (!table.started) {
    // Only a host whose game has not started gets the invite; a joiner or a reload mid-game just connects
    if (!session.inviting) {
      return (
        <ConnectingScreen
          code={session.code}
          reconnecting={status === 'reconnecting'}
          onLeave={() => onLeave(false)}
          onForget={() => onLeave(true)}
        />
      );
    }
    return (
      <WaitingRoom
        code={session.code}
        connected={status === 'open'}
        side={session.seat}
        deckName={session.deckName}
        format={session.format}
        onCancel={() => onLeave(true)}
      />
    );
  }
  return <OnlineTableScreen table={table} myDeck={myDeck} onLeave={() => onLeave(true)} />;
}

function OnlineTableScreen({
  table,
  myDeck,
  onLeave,
}: {
  table: OnlineTable;
  myDeck?: DeckList;
  onLeave: () => void;
}) {
  const ctl = useOnlineController(table);
  return <GameScreen ctl={ctl} config={null} myDeck={myDeck} onNewGame={onLeave} />;
}

/** Tracks whether the viewport matches Tailwind's `lg:` desktop breakpoint (1024px+), where the right sidebar is visible. */
function useIsDesktop(): boolean {
  const [desktop, setDesktop] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 1024px)').matches
      : true,
  );
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = () => setDesktop(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return desktop;
}

/** The game screen, the same for local and online games: everything it shows comes from the controller. */
function GameScreen({
  ctl: rawCtl,
  config,
  myDeck,
  resumedFromSave = false,
  entranceOrigins,
  onNewGame,
  onRematch,
  onSwapSides,
}: {
  ctl: GameController;
  /** The local game's settings; null online. */
  config: GameConfig | null;
  /** Online game: the local player's own deck (never the opponent's) for start-of-game art warming. */
  myDeck?: DeckList;
  /** True when resuming a saved local game on page reload (skips start-of-game entrance). */
  resumedFromSave?: boolean;
  /** Viewport rects of the Deck Picker's two chosen deck cards for the seamless picker -> aperture glide. */
  entranceOrigins?: EntranceOriginRects;
  onNewGame: () => void;
  /** Local games only. */
  onRematch?: () => void;
  /** Local vs-AI only: rematch swapping Corp and Runner. */
  onSwapSides?: () => void;
}) {
  // Manual payment: the person's actions wait for the payment panel when a cost could come from more than one place
  const payment = usePaymentPanel(rawCtl.seat, rawCtl.handleAction);
  const ctl: GameController = { ...rawCtl, handleAction: payment.handleAction };
  const {
    seat,
    gameState,
    handleAction,
    selectedCardId,
    setSelectedCardId,
    viewMode,
    setViewMode,
    hotseatSide,
    humanSide,
    stops,
    setStops,
    viewer,
    corpCanAct,
    runnerCanAct,
    aiThinking,
    online,
  } = ctl;

  const viewportMode = useViewportMode();
  const isMobile = isMobileViewport(viewportMode);
  const isTouchDevice = useIsTouchDevice();
  const isDesktop = useIsDesktop();
  const isTabletTouch = !isMobile && isTouchDevice;
  const isPortraitTabletTouch = viewportMode === 'tablet' && isTouchDevice;
  const [gameOverHidden, setGameOverHidden] = useState(false);
  const [runPoppedOut, setRunPoppedOut] = useState(false);
  const [promptPoppedOutId, setPromptPoppedOutId] = useState<string | null>(null);
  const [inspectedCard, setInspectedCard] = useState<CardInstance | null>(null);
  const [tabletCardId, setTabletCardId] = useState<string | null>(null);
  const [zone, setZone] = useState<ZoneId | null>(null);
  const zoneView = zone ? zoneContents(zone, gameState, viewer) : null;
  const [startPreloadUrls] = useState<string[]>(() =>
    collectGameStartArtUrls(
      gameState.corp.identity,
      gameState.runner.identity,
      config ? [config.corpDeck, config.runnerDeck] : [myDeck],
    ),
  );
  const [showEntrance, setShowEntrance] = useState<boolean>(() =>
    shouldPlayBoardEntrance(gameState, resumedFromSave, shouldReduceMotion()),
  );
  const [bootStage, setBootStage] = useState<BoardBootStage | null>(() => (showEntrance ? 'standby' : null));

  // When the entrance overlay isn't running (resumed game or reduced motion), still warm the match decks once on mount
  useEffect(() => {
    if (!showEntrance) preloadCardImages(startPreloadUrls);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // A new viewer at the screen (pass and play hands over): nothing the last one was looking at stays up
  useEffect(() => {
    setInspectedCard(null);
    setTabletCardId(null);
    setZone(null);
  }, [viewer]);

  // Clicking the already-selected card in hand deselects it (disarming Corp click-to-install server targets)
  const toggleSelectedCard = (id: string) => setSelectedCardId(cur => (cur === id ? null : id));

  // Pressing Escape clears the selected hand card when no modal/overlay or text input is capturing it
  useEffect(() => {
    if (!selectedCardId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (inspectedCard || zone || tabletCardId) return;
      const el = document.activeElement;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT')) return;
      setSelectedCardId(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedCardId, inspectedCard, zone, tabletCardId, setSelectedCardId]);

  // Warm the image cache for card backs and cards visible to this viewer (never hidden cards)
  useEffect(() => {
    const urls = new Set<string>([getCardBackUrl('corp'), getCardBackUrl('runner')]);
    const collect = (cards: CardInstance[]) => {
      for (const c of cards) {
        if (!isHidden(c)) urls.add(getCardFaceImageUrl(c, gameState));
      }
    };
    collect([gameState.corp.identity, gameState.runner.identity]);
    collect(gameState.corp.hq);
    collect(gameState.runner.grip);
    for (const s of Object.values(gameState.corp.servers)) {
      collect(s.ice);
      collect(s.root);
    }
    collect(gameState.runner.rig.programs);
    collect(gameState.runner.rig.hardware);
    collect(gameState.runner.rig.resources);
    collect(gameState.corp.archives.faceUp);
    collect(gameState.runner.heap);
    preloadCardImages(urls);
  }, [gameState]);

  // Adaptive background music driven by the active side and match tension
  useEffect(() => {
    const musicSide = humanSide ?? (viewMode === 'hotseat' ? hotseatSide : gameState.activePlayer);
    updateMusic(gameState, musicSide);
  }, [gameState, humanSide, viewMode, hotseatSide]);

  // Stop background music when leaving the game
  useEffect(() => {
    return () => {
      stopMusic();
    };
  }, []);

  // Back to the deck picker; a game still in progress is lost, so ask first
  const leaveGame = async () => {
    if (online && !ended) {
      const ok = await showConfirm(
        "Leave this online game? You won't be able to come back to it, and your opponent is left waiting. To end the game, concede instead.",
        { title: 'Leave game', confirmLabel: 'Leave', danger: true },
      );
      if (ok) onNewGame();
      return;
    }
    if (
      !ended &&
      !(await showConfirm('Leave this game and go back to deck selection? The game in progress will be lost.', {
        title: 'Leave game',
        confirmLabel: 'Leave',
        danger: true,
      }))
    )
      return;
    onNewGame();
  };
  // Concede: against the computer the person concedes; in two-player games the
  // side holding the device (pass and play) or the player whose turn it is
  const concedingSide: SideCode = humanSide ?? (viewMode === 'hotseat' ? hotseatSide : gameState.activePlayer);
  const concede = async () => {
    const name = concedingSide === 'corp' ? 'Corp' : 'Runner';
    const ok = await showConfirm(`Forfeit this game? The ${name} concedes and the ${concedingSide === 'corp' ? 'Runner' : 'Corp'} wins.`, {
      title: 'Forfeit',
      confirmLabel: 'Forfeit',
      danger: true,
    });
    if (!ok) return;
    handleAction({ type: 'CONCEDE', player: concedingSide });
  };

  // Open table reveals both sides' hidden cards, so switching to it is confirmed
  // (switching away from it is not)
  const changeViewMode = async (mode: typeof viewMode) => {
    if (
      mode === 'open' &&
      viewMode !== 'open' &&
      !(await showConfirm(
        "Open table shows both sides' hidden cards: each player's hand, unrezzed and face-down cards, and every access. Switch to open table?",
        { title: 'Open table', confirmLabel: 'Show everything', danger: true },
      ))
    )
      return;
    setViewMode(mode);
  };

  const { corp, runner, activePlayer, winner } = gameState;
  // Online the room can also end a game with no winner (a server update), and says why
  const ended = !!winner || !!online?.over;
  const winReason = online?.over?.reason ?? gameState.winReason;
  const hasActiveRun = !ended && !!gameState.activeRun;
  const runDocked = isDesktop && hasActiveRun && !runPoppedOut;
  const pendingPrompt = !ended ? activePrompt(gameState) : undefined;
  const promptDockable = isDesktop && !!pendingPrompt && canAnswerActivePrompt(ctl) && isPromptDockable(gameState, pendingPrompt);
  const promptDocked = promptDockable && promptPoppedOutId !== pendingPrompt.id;
  const sidebarDocked = promptDocked || runDocked;

  // Reset dock state when a run or prompt ends so the next one opens cleanly docked.
  useEffect(() => {
    if (!hasActiveRun) setRunPoppedOut(false);
  }, [hasActiveRun]);
  useEffect(() => {
    if (!pendingPrompt) setPromptPoppedOutId(null);
  }, [pendingPrompt]);

  const [shiftSide, setShiftSide] = useState<SideCode | null>(null);
  const prevActivePlayer = useRef(activePlayer);
  const tabletopRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (prevActivePlayer.current !== activePlayer && !winner) {
      prevActivePlayer.current = activePlayer;
      setShiftSide(activePlayer);
      const timer = setTimeout(() => setShiftSide(null), 540);
      return () => clearTimeout(timer);
    }
  }, [activePlayer, winner]);

  const selectedCard = [...corp.hq, ...runner.grip].find(c => c.instanceId === selectedCardId);
  const runnerFlow = useRunnerInstallFlow(activePlayer === 'runner' && runnerCanAct);
  const flipHotseatBoards = useFlipHotseatBoards();
  const tableAnimationsOn = useAnimationsEnabled();
  const corpHandDocked = canSeeCorpSecrets(viewer);
  const runnerHandDocked = canSeeRunnerSecrets(viewer);
  // Open Table shows both hands at once (Corp top, Runner bottom); single-seat & hotseat keep your hand at the bottom.
  const bothHandsVisible = corpHandDocked && runnerHandDocked;
  // Put your own board on the bottom above your hand; hotseat follows the "Flip boards at turn end" setting.
  const corpOnBottom = viewer === 'corp' && (viewMode !== 'hotseat' || flipHotseatBoards);
  // Chrome (header, log, decision dock) follows the side you are playing — even in Open Table —
  // and follows the active player in Pass & Play (hotseat).
  const chromeSide: SideCode =
    humanSide ?? (viewMode === 'corp' || viewMode === 'runner' ? viewMode : activePlayer);
  useEffect(() => {
    setDialogThemeSide(chromeSide);
  }, [chromeSide]);
  const corpDockActions = !sidebarDocked && corpHandDocked && activePlayer === 'corp' && corpCanAct;
  const runnerDockActions = !sidebarDocked && runnerHandDocked && activePlayer === 'runner' && runnerCanAct;
  const accessedDocked = isDesktop && ctl.accessed.length > 0 && !ctl.handoffTo;

  // New only when a move changes the piles, so the hands below can skip redrawing
  const discardedIds = useMemo(
    () => new Set([...runner.heap, ...corp.archives.faceUp, ...corp.archives.faceDown].map(c => c.instanceId)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [gameState],
  );

  const corpPromptTargetsHand =
    !!pendingPrompt &&
    canAnswerActivePrompt(ctl) &&
    pendingPrompt.side === 'corp' &&
    (pendingPrompt.kind === 'discard' ||
      (pendingPrompt.kind === 'effect_cards' &&
        pendingPrompt.candidateIds.some(id => corp.hq.some(c => c.instanceId === id))) ||
      (pendingPrompt.kind === 'effect_choice' &&
        pendingPrompt.options.some(o => corp.hq.some(c => c.instanceId === o.id))));
  const runnerPromptTargetsHand =
    !!pendingPrompt &&
    canAnswerActivePrompt(ctl) &&
    pendingPrompt.side === 'runner' &&
    (pendingPrompt.kind === 'discard' ||
      (pendingPrompt.kind === 'effect_cards' &&
        pendingPrompt.candidateIds.some(id => runner.grip.some(c => c.instanceId === id))) ||
      (pendingPrompt.kind === 'effect_choice' &&
        pendingPrompt.options.some(o => runner.grip.some(c => c.instanceId === o.id))));
  const corpRezAbilityKeys =
    ctl.rezWindowOpen && ctl.rezWindow && ctl.rezWindow.abilities.length > 0
      ? new Set(ctl.rezWindow.abilities.map(abilityActionKey))
      : undefined;
  const runnerAbilitiesInEncounter =
    runnerCanAct && !!gameState.activeRun?.encounter && gameState.priority?.holder !== 'corp';

  const corpHandBar = (position: 'top' | 'bottom') => (
    <DockedHandBar
      side="corp"
      position={position}
      cards={corp.hq}
      handSizeLimit={corp.handSizeLimit}
      isSelectable={activePlayer === 'corp' && corpCanAct}
      selectedCardId={selectedCardId}
      onSelect={toggleSelectedCard}
      onInspect={setInspectedCard}
      discardedIds={discardedIds}
      promptHint={corpPromptTargetsHand ? 'Click highlighted card to choose' : undefined}
      actions={
        corpDockActions ? (
          <CorpActions
            state={gameState}
            selectedCard={selectedCard}
            onAction={handleAction}
            onInspect={setInspectedCard}
            onClearSelection={() => setSelectedCardId(null)}
            section="dock"
          />
        ) : undefined
      }
    />
  );

  const handleBoardInspect = (card: CardInstance) => {
    if (isTabletTouch) setTabletCardId(card.instanceId);
    else setInspectedCard(card);
  };

  const toggleZone = (z: ZoneId) => setZone(curr => (curr === z ? null : z));

  const centerHud = (
    <>
      <div className="flex-1 flex items-center justify-center gap-3 min-w-0">
        <ScoreBoard
          corpScore={corp.score}
          runnerScore={runner.score}
          onOpenZone={toggleZone}
          themeSide={chromeSide}
          centerline
        />
        <TurnStatusWire state={gameState} viewer={viewer} themeSide={chromeSide} />
      </div>
      <div className="shrink-0 min-w-0 overflow-hidden">
        <PhaseTracker state={gameState} themeSide={chromeSide} expanded />
      </div>
    </>
  );

  const corpBoardEl = (
    <CorpBoard
      gameState={gameState}
      seat={seat}
      viewer={viewer}
      corpCanAct={corpCanAct}
      runnerCanAct={runnerCanAct}
      onInspectCard={handleBoardInspect}
      onOpenZone={setZone}
      onAction={handleAction}
      isShiftActive={shiftSide === 'corp'}
      mirrored={corpOnBottom}
      centerHud={corpOnBottom ? centerHud : undefined}
    />
  );

  const runnerBoardEl = (
    <RunnerBoard
      gameState={gameState}
      viewer={viewer}
      onInspectCard={handleBoardInspect}
      onOpenZone={setZone}
      isShiftActive={shiftSide === 'runner'}
      mirrored={corpOnBottom}
      centerHud={!corpOnBottom ? centerHud : undefined}
    />
  );

  return (
    <GameStateContext.Provider value={gameState}>
      <SeatContext.Provider value={seat}>
        {payment.panel}
        {isMobile ? (
          <MobileGameShell
            ctl={ctl}
            config={config}
            onNewGame={onNewGame}
            onRematch={onRematch}
            onSwapSides={onSwapSides}
            onConcede={concede}
            onLeave={leaveGame}
            onViewMode={changeViewMode}
            shiftSide={shiftSide}
            landscape={viewportMode === 'mobile-landscape'}
          />
        ) : (
        <div
          data-board-boot={showEntrance && tableAnimationsOn && bootStage ? bootStage : undefined}
          className="min-h-screen lg:h-screen lg:overflow-hidden text-slate-100 flex flex-col font-mono selection:bg-cyber-neonYellow selection:text-black"
        >
          <GameHeader
            state={gameState}
            config={config}
            online={online}
            aiThinking={aiThinking}
            stops={stops}
            onStops={setStops}
            humanSide={humanSide}
            viewMode={viewMode}
            onViewMode={changeViewMode}
            concedingSide={concedingSide}
            onConcede={concede}
            onLeave={leaveGame}
            onOpenZone={toggleZone}
            themeSide={chromeSide}
            hideCenterHud
          />

          {/* Main Tabletop */}
          <div className="flex-1 min-h-0 w-full flex flex-col lg:flex-row gap-2 p-2">
            {/* TabletopHoverContext marks cards inside <main> as tabletop cards (board-click targeting + hover dwell) */}
            <TabletopHoverContext.Provider value={true}>
              <main
                ref={tabletopRef}
                onClick={e => {
                  if (!selectedCardId) return;
                  if ((e.target as HTMLElement).closest('button, [data-hand-card], [data-board-target], [data-server-target]')) return;
                  setSelectedCardId(null);
                }}
                className="relative flex-1 min-w-0 min-h-0 flex flex-col gap-2"
              >
                {/* Victory Banner */}
                {ended && (
                  <div className="shrink-0 p-3 bg-gradient-to-r from-amber-950/80 to-pink-950/80 border-2 border-amber-500 rounded-[4px] flex flex-wrap items-center justify-between gap-2 shadow-2xl">
                    <div>
                      <h2 className="text-lg sm:text-xl font-cyber font-black text-amber-400">
                        GAME OVER // {winner ? `${winner.toUpperCase()} VICTORIOUS` : 'NO WINNER'}
                      </h2>
                      <p className="text-xs text-slate-300 mt-1">{winReason}</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        onClick={() => setGameOverHidden(false)}
                        className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-100 font-bold rounded-[2px] border border-slate-700 border-b-2 border-b-slate-600 text-xs shadow-lg active:translate-y-[1px] active:border-b-[1px] transition-all"
                      >
                        Show result
                      </button>
                      {onRematch ? (
                        <>
                          <button
                            onClick={onNewGame}
                            data-testid="victory-deck-select"
                            className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-100 font-bold rounded-[2px] border border-slate-700 border-b-2 border-b-slate-600 text-xs shadow-lg active:translate-y-[1px] active:border-b-[1px] transition-all"
                          >
                            Deck Select
                          </button>
                          <button
                            onClick={onRematch}
                            data-testid="victory-play-again"
                            className="px-5 py-2 bg-gradient-to-b from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 text-black font-bold rounded-[2px] border-b-2 border-amber-700 text-xs shadow-lg active:translate-y-[1px] active:border-b-[1px] transition-all"
                          >
                            Play Again
                          </button>
                        </>
                      ) : (
                        <button
                          onClick={onNewGame}
                          data-testid="victory-back-start"
                          className="px-5 py-2 bg-gradient-to-b from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 text-black font-bold rounded-[2px] border-b-2 border-amber-700 text-xs shadow-lg active:translate-y-[1px] active:border-b-[1px] transition-all"
                        >
                          Back to start
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {bothHandsVisible && corpHandBar('top')}

                {corpOnBottom ? (
                  <>
                    {runnerBoardEl}
                    {corpBoardEl}
                  </>
                ) : (
                  <>
                    {corpBoardEl}
                    {runnerBoardEl}
                  </>
                )}

                {corpHandDocked && !bothHandsVisible && corpHandBar('bottom')}

                {runnerHandDocked && (
                  <DockedHandBar
                    side="runner"
                    position="bottom"
                    cards={runner.grip}
                    handSizeLimit={runner.handSizeLimit}
                    isSelectable={activePlayer === 'runner' && runnerCanAct}
                    selectedCardId={selectedCardId}
                    onSelect={toggleSelectedCard}
                    onInspect={setInspectedCard}
                    discardedIds={discardedIds}
                    promptHint={runnerPromptTargetsHand ? 'Click highlighted card to choose' : undefined}
                    actions={
                      runnerDockActions ? (
                        <RunnerActions
                          state={gameState}
                          selectedCard={selectedCard}
                          onAction={handleAction}
                          onInspect={setInspectedCard}
                          section="dock"
                          runnerFlow={runnerFlow}
                        />
                      ) : undefined
                    }
                  />
                )}
                <TabletopFxStage
                  containerRef={tabletopRef}
                  activeRun={ended ? null : gameState.activeRun}
                  onInspectCard={handleBoardInspect}
                />
                {!ended && !ctl.handoffTo && <SubroutineToastStack positioned="tabletop" />}
              </main>
            </TabletopHoverContext.Provider>

            {/* Steady-width desktop sidebar: fixed 40/60 split (Jeff 2026-11-28: the dock overflowed at 40%) — LogFeed stays steady on top (40%) while decisions, runs, accessed cards, and contextual controls live in the lower dock (60%). */}
            <aside className="contents lg:flex lg:w-72 xl:w-80 shrink-0 flex-col gap-2 min-h-0">
              <LogFeed
                logs={gameState.log}
                viewer={viewer}
                themeSide={chromeSide}
                className="lg:order-1 h-56 lg:h-auto lg:flex-[2] lg:basis-0 lg:min-h-0"
              />

              <div
                data-testid="decision-dock"
                className="contents lg:flex lg:order-2 lg:flex-[3] lg:basis-0 lg:min-h-0 flex-col gap-2"
              >
                {promptDocked ? (
                  <PromptPanel
                    {...promptPanelPropsFromController(ctl, setInspectedCard)}
                    docked
                    className="flex-1 min-h-0"
                    onToggleDock={() => setPromptPoppedOutId(pendingPrompt!.id)}
                    runContext={
                      gameState.activeRun
                        ? {
                            serverName: runDestinationLabel(gameState),
                            phase: gameState.activeRun.phase,
                          }
                        : undefined
                    }
                  />
                ) : runDocked ? (
                  <>
                    <RunOverlay
                      {...runOverlayPropsFromController(ctl, setInspectedCard)}
                      docked
                      themeSide={chromeSide}
                      className="flex-1 min-h-0"
                      onToggleDock={() => setRunPoppedOut(true)}
                    />
                    <div
                      className={`shrink-0 max-h-[34%] overflow-y-auto border p-2 flex flex-col gap-1.5 empty:hidden ${
                        chromeSide === 'corp'
                          ? 'corp-glass-panel rounded-[12px] font-corp'
                          : 'bg-[#080d15] border-slate-800 rounded-[2px] shadow-inner'
                      }`}
                    >
                      {corpCanAct && <AbilityBar state={gameState} side="corp" onAction={handleAction} excludeKeys={corpRezAbilityKeys} />}
                      {corpCanAct && <CreditHoldBar state={gameState} side="corp" onAction={handleAction} />}
                      {runnerCanAct && !runnerAbilitiesInEncounter && <AbilityBar state={gameState} side="runner" onAction={handleAction} />}
                      {runnerCanAct && <CreditHoldBar state={gameState} side="runner" onAction={handleAction} />}
                    </div>
                  </>
                ) : (
                  <>
                    {accessedDocked && (
                      <AccessedPanel
                        cards={ctl.accessed}
                        onInspect={setInspectedCard}
                        onClose={ctl.clearAccessed}
                        docked
                        themeSide={chromeSide}
                      />
                    )}
                    <div
                      className={`sticky bottom-0 z-20 lg:static bg-[#06090d]/95 lg:border lg:p-2 backdrop-blur-md lg:backdrop-blur-none py-1 shrink-0 lg:shrink lg:flex-1 lg:min-h-0 overflow-y-auto flex flex-col gap-2 empty:hidden ${
                        chromeSide === 'corp'
                          ? 'lg:corp-glass-panel lg:rounded-[12px] font-corp'
                          : 'lg:bg-[#080d15] lg:border-slate-800 lg:rounded-[2px] lg:shadow-inner'
                      }`}
                    >
                      {activePlayer === 'corp' && corpCanAct && (
                        <CorpActions
                          state={gameState}
                          selectedCard={selectedCard}
                          onAction={handleAction}
                          onInspect={setInspectedCard}
                          onClearSelection={() => setSelectedCardId(null)}
                          section={corpDockActions ? 'sidebar' : 'all'}
                        />
                      )}
                      {corpCanAct && <WindowBar state={gameState} side="corp" onAction={handleAction} />}
                      {corpCanAct && <AbilityBar state={gameState} side="corp" onAction={handleAction} />}
                      {corpCanAct && <CreditHoldBar state={gameState} side="corp" onAction={handleAction} />}
                      {activePlayer === 'runner' && runnerCanAct && (
                        <RunnerActions
                          state={gameState}
                          selectedCard={selectedCard}
                          onAction={handleAction}
                          onInspect={setInspectedCard}
                          section={runnerDockActions ? 'sidebar' : 'all'}
                          runnerFlow={runnerFlow}
                        />
                      )}
                      {runnerCanAct && <WindowBar state={gameState} side="runner" onAction={handleAction} />}
                      {runnerCanAct && <AbilityBar state={gameState} side="runner" onAction={handleAction} />}
                      {runnerCanAct && <CreditHoldBar state={gameState} side="runner" onAction={handleAction} />}
                      {isDesktop && !accessedDocked && (
                        <div
                          data-testid="decision-dock-idle"
                          className={`hidden only:flex flex-1 flex-col justify-between p-1.5 text-xs text-slate-400 ${
                            chromeSide === 'corp' ? 'font-corp' : 'font-mono'
                          }`}
                        >
                          <div
                            className={`flex items-center gap-2 text-[11px] text-slate-300 ${
                              chromeSide === 'corp' ? 'font-semibold' : 'font-bold uppercase tracking-wider'
                            }`}
                          >
                            <span
                              className={`w-2 h-2 rounded-full shrink-0 ${
                                ended
                                  ? 'bg-amber-400'
                                  : activePlayer === 'corp'
                                    ? 'bg-cyan-400'
                                    : 'bg-pink-400'
                              }`}
                            />
                            <span className="truncate">
                              {ended
                                ? 'Game Over'
                                : activePlayer === 'corp'
                                  ? 'Corp Turn'
                                  : 'Runner Turn'}
                            </span>
                          </div>
                          <p className="text-[11px] leading-relaxed text-slate-400 my-auto py-2">
                            {ended
                              ? 'Match complete. Review the board or start a new game from the banner.'
                              : aiThinking
                                ? 'AI is thinking…'
                                : online?.waitingForOpponent
                                  ? 'Waiting on opponent…'
                                  : pendingPrompt && !promptDocked
                                    ? 'Answer the open prompt to continue.'
                                    : activePlayer === 'corp' && corpCanAct
                                      ? 'Select a card in HQ to play or install, or click an installed card to rez or advance.'
                                      : activePlayer === 'runner' && runnerCanAct
                                        ? 'Select a card in Grip to play or install, or click Run on a server.'
                                        : 'Runs, prompts, and card abilities appear here.'}
                          </p>
                          <div className="text-[10px] text-slate-500 uppercase tracking-wider">
                            Runs &amp; decisions dock here
                          </div>
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>
            </aside>
          </div>

          {isTabletTouch && !ctl.handoffTo && (
            <MobileCardSheet
              state={gameState}
              cardId={tabletCardId}
              viewer={viewer}
              corpCanAct={corpCanAct}
              runnerCanAct={runnerCanAct}
              onAction={handleAction}
              onClose={() => setTabletCardId(null)}
              onSelectCardId={setTabletCardId}
              onOpenFullZoom={setInspectedCard}
              onMakeRoomForHosted={hostedCardId => {
                runnerFlow.setPendingTrash(null);
                runnerFlow.setMakingRoom(hostedCardId);
              }}
              corpTheme={chromeSide === 'corp'}
            />
          )}

          {isPortraitTabletTouch && !ctl.handoffTo && (
            <>
              <MobileRunSheet
                ctl={ctl}
                hidden={ended || (!!pendingPrompt && canAnswerActivePrompt(ctl))}
                onInspectCard={setInspectedCard}
              />
              <MobilePromptSheet ctl={ctl} ended={ended} onInspectCard={setInspectedCard} themeSide={chromeSide} />
            </>
          )}

          <GameOverlays
            ctl={ctl}
            ended={ended}
            winReason={winReason}
            inspectedCard={inspectedCard}
            onInspectCard={setInspectedCard}
            zone={zone}
            zoneView={zoneView}
            onCloseZone={() => setZone(null)}
            gameOverHidden={gameOverHidden}
            onGameOverHiddenChange={setGameOverHidden}
            onNewGame={onNewGame}
            onRematch={onRematch}
            onSwapSides={onSwapSides}
            hideRunOverlay={runDocked || promptDocked || isPortraitTabletTouch}
            onToggleRunDock={isDesktop ? () => setRunPoppedOut(false) : undefined}
            hidePromptPanel={promptDocked || isPortraitTabletTouch}
            onTogglePromptDock={promptDockable ? () => setPromptPoppedOutId(null) : undefined}
            hideAccessedPanel={accessedDocked}
            hideSubroutineToasts
            hidePlayedToast
            hideAllFates={tableAnimationsOn}
            corpOnBottom={corpOnBottom}
            themeSide={chromeSide}
          />
        </div>
        )}
        {showEntrance && tableAnimationsOn && (
          <BoardEntranceOverlay
            corpIdentity={corp.identity}
            runnerIdentity={runner.identity}
            corpDeckName={config?.corpDeck.name ?? (myDeck?.side === 'corp' ? myDeck.name : undefined)}
            runnerDeckName={config?.runnerDeck.name ?? (myDeck?.side === 'runner' ? myDeck.name : undefined)}
            playerSide={chromeSide}
            corpOnBottom={corpOnBottom}
            preloadUrls={startPreloadUrls}
            originRects={entranceOrigins}
            onBootStageChange={setBootStage}
            onDone={() => {
              setBootStage(null);
              setShowEntrance(false);
            }}
          />
        )}
      </SeatContext.Provider>
    </GameStateContext.Provider>
  );
}
