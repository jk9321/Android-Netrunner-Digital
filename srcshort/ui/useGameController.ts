import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { GameAction, GameState, SideCode, StopLevel } from '../core';
import { PersonStops, saveStops, savedStops } from './stops';
import { AI_SPEED_MS, savedAiSpeed } from './aiSpeed';
import { AIClient } from '../ai/client';
import { recordAiTiming } from '../beta/aiTiming';
import { deckGameSetup } from '../data/decks';
import { AccessedCard, GameConfig, SavedGame, clearSavedGame, saveFinishedGame, saveGame } from './savedGame';
import { noteMoves, noteState, noteView } from './bugReport';
import {
  type OpponentPlayedToast,
  autoContinueRun,
  autoPassAfterOption,
  autoStartTurn,
  detectOpponentPlayedCard,
  nextAccessed,
  nextSelection,
  useCardFates,
  useOpponentPlayToast,
} from './controllerShared';
import { showAlert, showConfirm } from './components/Dialog';
import { ViewMode, Viewer, canActAs, corpRezWindow } from './viewer';
import { cancelScheduledSounds, playForAction } from './sound';
import { clearTableFx, emitTableFx, getAiSequenceHoldRemainingMs, onGameOverReveal } from './tableFx';
import { VIEW_MODE_KEY, startViewMode } from './gameStart';
import { LocalTable, TableMove, newTableState } from './table';
import type { OnlineInfo } from './useOnlineController';

type AiPlayedToast = OpponentPlayedToast;

/** Extracts the public Operation or Event card the AI just played (viewer-safe: reads only public zones/run state). */
export function detectAiPlayedCard(
  prev: GameState,
  next: GameState,
  aiSide: SideCode,
  action: GameAction,
): Omit<AiPlayedToast, 'id'> | null {
  return detectOpponentPlayedCard(prev, next, aiSide, action);
}

/** The game's stops: the computer's side where it always stops, the person's side(s) as they chose. */
function withStops(state: GameState, aiSide: SideCode | null | undefined, level: PersonStops): GameState {
  const want = (side: SideCode): StopLevel => (side === aiSide ? 'ai' : level);
  if (state.stops?.corp === want('corp') && state.stops?.runner === want('runner')) return state;
  return { ...state, stops: { corp: want('corp'), runner: want('runner') } };
}

type Accessed = Record<Viewer, AccessedCard[]>;
const VIEWERS: Viewer[] = ['corp', 'runner', 'both'];
const noAccesses = (): Accessed => ({ corp: [], runner: [], both: [] });

/**
 * One game and the rules of the table around it: who is looking and who may
 * act, Corp rez windows, the computer's moves, saving after every move, and
 * the brief showings of stolen, scored and trashed cards. The game itself
 * lives in a LocalTable (table.ts); the screen gets the viewer's seat, whose
 * state holds only what that viewer may see.
 */
export function useGameController(config: GameConfig, saved: SavedGame | null) {
  // Where the person's game stops for paid ability windows; the computer stops where it always has
  const [stops, setStopsState] = useState<PersonStops>(savedStops);
  const aiSide = config.ai;
  const [table] = useState(
    () =>
      new LocalTable(
        withStops(saved?.state ?? newTableState(deckGameSetup(config.seed, config.corpDeck, config.runnerDeck)), aiSide, stops),
        aiSide,
        {
          confirm: (message, options) => showConfirm(message, options),
          alert: (message, options) => void showAlert(message, options),
        },
        { moves: saved?.table.moves, ids: saved?.table.ids },
      ),
  );
  // Re-render on every change at the table
  const [subscribe] = useState(() => (fn: () => void) => table.subscribe(fn));
  const version = useSyncExternalStore(subscribe, () => table.version);
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);

  // Who is looking. Pass and play shows one side at a time and hands over
  // (behind a cover screen) whenever the other side has to act.
  // Against the computer a game starts in the person's own view (Open table is
  // still in the menu); a new two-player game starts in pass and play, a resumed one in the last mode used.
  const [viewMode, setViewMode] = useState<ViewMode>(() => startViewMode(config.ai, saved !== null));
  const [hotseatSide, setHotseatSide] = useState<SideCode>(saved?.table.hotseatSide ?? 'corp');
  // Cards the Runner accessed in the latest run, as each viewer saw them, shown until dismissed or the next run
  const [accessed, setAccessed] = useState<Accessed>(() => saved?.table.accessed ?? noAccesses());
  // Cards just stolen, scored or trashed, shown briefly in the middle of the table
  const { fates, showFates, clearFates } = useCardFates();
  const { playedCard: aiPlayedCard, showPlayedCard, clearPlayedCard } = useOpponentPlayToast();
  const startStops = useRef(saved ? saved.table.startStops : table.state.stops).current;
  noteMoves(config.seed, table.moves, startStops);
  // Bumped to ask the computer again after it failed to move
  const [aiRetry, setAiRetry] = useState(0);

  useEffect(
    () => () => {
      clearTableFx();
      cancelScheduledSounds();
    },
    [],
  );

  // Against the computer: the AI plays one side and the person sees their own
  // side (or everything, with Open table).
  const humanSide: SideCode | null = aiSide === 'corp' ? 'runner' : aiSide === 'runner' ? 'corp' : null;
  const aiRef = useRef<AIClient | null>(null);

  const acting = table.acting;
  const winner = table.winner;
  const handoffTo = !aiSide && viewMode === 'hotseat' && acting && acting !== hotseatSide ? acting : null;
  // Once the game is over nothing is secret any more, so everyone sees the open table. In pass and play
  // the table under the hand-off cover already holds only the next side's view.
  const viewer: Viewer =
    winner || viewMode === 'open'
      ? 'both'
      : humanSide
        ? humanSide
        : viewMode === 'hotseat'
          ? (handoffTo ?? hotseatSide)
          : viewMode;
  const seat = table.seatFor(viewer);
  const gameState = seat.state;
  const viewerRef = useRef(viewer);
  viewerRef.current = viewer;

  // The Corp's priority in a paid ability window during a run: what it can rez there
  const rezWindow = corpRezWindow(seat);
  const rezWindowOpen = rezWindow !== null;
  // Nobody acts once the game is over (rule 1.7.1: the game ends when a player wins)
  const corpCanAct = !winner && canActAs(viewer, 'corp') && aiSide !== 'corp';
  const runnerCanAct = !winner && canActAs(viewer, 'runner') && aiSide !== 'runner';
  const aiThinking = aiSide !== null && acting === aiSide;
  // The side hearing the game's sounds, for the win or lose sound at the end:
  // the person against the computer, the side in view in two-player games
  // (in pass and play, whoever has the device), nobody in particular on an open table
  const listener: SideCode | null =
    humanSide ?? (viewMode === 'hotseat' ? hotseatSide : viewMode === 'corp' || viewMode === 'runner' ? viewMode : null);
  const listenerRef = useRef(listener);
  listenerRef.current = listener;

  useEffect(() => {
    if (aiSide) return; // the AI game's view choice doesn't replace the two-player default
    try {
      window.localStorage.setItem(VIEW_MODE_KEY, viewMode);
    } catch {
      // Not saved; the choice still applies to this game
    }
  }, [viewMode, aiSide]);

  // A selection is in the viewer's ids, and a card fate was worked out from the last viewer's view:
  // neither belongs on the next viewer's screen. When the game just ended and opened to 'both', keep
  // the final play's FX and Game Over hold beat alive instead of wiping them on frame 1.
  useEffect(() => {
    setSelectedCardId(null);
    clearFates();
    clearPlayedCard();
    if (!winner) {
      clearTableFx();
      cancelScheduledSounds();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewer]);

  // The bug report sends the real state (the screen has only the viewer's view of it); noted after every
  // change at the table, not while rendering
  useEffect(() => {
    noteState(config.seed, table.state);
  }, [config.seed, table, version]);
  useEffect(() => {
    noteView(config.seed, viewMode);
  }, [config.seed, viewMode]);

  // Save after every move so a reload (the browser discarding a background
  // tab, or the dev server reconnecting) resumes this game. A finished game is not resumed; beta builds keep it
  // apart until it is submitted (once, so a later render can't bring back a submitted one)
  const keptFinished = useRef(false);
  useEffect(() => {
    const game = {
      config,
      state: table.state,
      table: { runSerial: 0, passedRezWindows: [], hotseatSide, accessed, moves: table.moves, startStops, ids: table.ids },
    };
    if (!table.state.winner) {
      saveGame(game);
      return;
    }
    clearSavedGame();
    if (__BETA_TOOLS__ && !keptFinished.current) {
      keptFinished.current = true;
      saveFinishedGame(game);
    }
  }, [config, version, hotseatSide, accessed, startStops, table]);

  // Every committed move: sounds, accesses, the brief showings of steals, scores and trashes, table FX and selection.
  // Each comes from the viewer's own before-and-after (their reconstructions), so nothing hidden from them shows.
  useEffect(
    () =>
      table.onMove((move: TableMove) => {
        noteMoves(config.seed, table.moves, startStops);
        const who = viewerRef.current;
        const hearing = listenerRef.current;
        setAccessed(cur => {
          const res = { ...cur };
          for (const v of VIEWERS) res[v] = nextAccessed(cur[v], move.prev[v], move.next[v]) ?? cur[v];
          return res;
        });
        showFates(move.prev[who], move.next[who]);
        const emitted = emitTableFx(move.prev[who], move.next[who], aiSide ?? null);
        playForAction(move.prev[hearing ?? 'both'], move.next[hearing ?? 'both'], hearing, {
          beat2Sound: emitted.beat2Sound,
          beat2SoundDelayMs: emitted.beat2SoundDelayMs,
          gameOverHoldMs: emitted.gameOverHoldMs,
          onGameOverReveal,
        });
        setSelectedCardId(id => nextSelection(id, move.prev[who], move.next[who]));
        if (aiSide) {
          showPlayedCard(move.prev[who], move.next[who], aiSide, move.action);
        }
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [table],
  );

  // Before the Corp's turn begins the person stops only if they can rez, score or use something
  useEffect(() => {
    if (aiSide === 'corp' || table.winner) return;
    const corp = table.seatFor('corp');
    const start = autoStartTurn(corp);
    if (start) void corp.act(start);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version]);

  // During a run the person's Runner stops only where they have a choice (with auto-skip): approaching
  // ice or the server, or the run's other windows, is skipped when Continue is the only move.
  useEffect(() => {
    if (stops === 'full' || !runnerCanAct || handoffTo || table.winner || table.acting !== 'runner') return;
    const runner = table.seatFor('runner');
    const go = autoContinueRun(runner);
    if (go) void runner.act(go);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version]);

  // With auto stops, after the person rezzed or used something in the opponent's window, the Pass is
  // sent for them once nothing they stopped for is left there (controllerShared autoPassAfterOption)
  useEffect(() => {
    const side = table.acting;
    if (stops !== 'auto' || !side || side === aiSide || table.winner) return;
    const own = table.seatFor(side);
    const pass = autoPassAfterOption(own, side);
    if (pass) void own.act(pass);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version]);

  // Pass priority in the window the person holds (the run panel's Don't rez, the window bar's Pass)
  const passWindow = (side: SideCode, restOfRun = false) => seat.act({ type: 'PASS', player: side, ...(restOfRun && { restOfRun }) });

  // The person's choice of stops applies to their side(s) at once, and to later games
  const setStops = (level: PersonStops) => {
    setStopsState(level);
    saveStops(level);
    const sides: SideCode[] = aiSide ? [aiSide === 'corp' ? 'runner' : 'corp'] : ['corp', 'runner'];
    for (const side of sides) void table.apply({ type: 'SET_STOPS', player: side, level });
  };

  // The computer thinks in a background worker, then moves after a short pause so its moves can be followed
  useEffect(() => {
    if (!aiSide) return;
    const client = new AIClient(aiSide, config.difficulty);
    aiRef.current = client;
    return () => {
      client.dispose();
      aiRef.current = null;
    };
  }, [aiSide, config.difficulty]);

  useEffect(() => {
    const ai = aiRef.current;
    if (!ai || !aiSide) return;
    const asked = performance.now();
    const askedState = table.state;
    const ask = table.askComputer(ai);
    if (!ask) return;
    let cancelled = false;
    let timer: number | undefined;
    const started = Date.now();
    // A computer that can't move would leave the game on "AI THINKING" for
    // good, so let the person ask it again or end the game
    const failed = async (problem: string) => {
      console.error('AI failed to move:', problem);
      const retry = await showConfirm(
        `The computer couldn't make its move (${problem}). Ask it to try again, or end the game with the computer conceding?`,
        { title: 'Computer stuck', confirmLabel: 'Try again', cancelLabel: 'Computer concedes' },
      );
      if (cancelled) return;
      if (retry) setAiRetry(n => n + 1);
      else void table.apply({ type: 'CONCEDE', player: aiSide });
    };
    ask.request
      .then(action => {
        // Beta builds: the timing readout records every answer, a cancelled ask's too (the computer still did the work)
        if (__BETA_TOOLS__ && ask.question) {
          const decks = { seed: config.seed, aiSide, corp: config.corpDeck.name, runner: config.runnerDeck.name, difficulty: config.difficulty };
          recordAiTiming(decks, askedState, aiSide, ask.question, performance.now() - asked, ai.timingOf(ask.request));
        }
        if (cancelled) return;
        const targetDelay = AI_SPEED_MS[savedAiSpeed()];
        const waitMs = Math.max(0, targetDelay - (Date.now() - started), getAiSequenceHoldRemainingMs());
        timer = window.setTimeout(() => {
          if (cancelled) return;
          const res = ask.apply(action);
          if (res === 'illegal') void failed(`it chose an illegal ${action?.type} move`);
          else if (res === 'none') void failed('it found no move');
        }, waitMs);
      })
      .catch(err => {
        if (!cancelled) void failed(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, aiRetry]);

  return {
    // What the table shows this viewer: their seat's state (with a held choice, the action applied and its choice open)
    seat,
    gameState,
    handleAction: (action: GameAction) => seat.act(action),
    cancelChoice: seat.cancel,
    selectedCardId,
    setSelectedCardId,
    viewMode,
    setViewMode,
    hotseatSide,
    setHotseatSide,
    accessed: accessed[viewer],
    clearAccessed: () => setAccessed(cur => ({ ...cur, [viewer]: [] })),
    fates,
    aiSide,
    humanSide,
    rezWindow,
    rezWindowOpen,
    passWindow,
    stops,
    setStops,
    viewer,
    handoffTo,
    corpCanAct,
    runnerCanAct,
    aiThinking,
    aiPlayedCard: aiPlayedCard as AiPlayedToast | null | undefined,
    /** Online games only (useOnlineController). */
    online: null as OnlineInfo | null,
  };
}

/** What the game screen gets from either controller (useGameController here, useOnlineController online). */
export type GameController = ReturnType<typeof useGameController>;
