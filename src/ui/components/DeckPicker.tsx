import React, { Suspense, lazy, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { FileDown, Layers, Play, Volume2, VolumeX } from 'lucide-react';
import type { ImportTab } from './ImportDeckModal';
import { FormatId, SideCode } from '../../core';
import { DECKS, DeckList, pickRandomDeck, randomDeckPool } from '../../data/decks';
import { loadCustomDecks, newCustomDeckId, removeCustomDeck, storeCustomDecks, subscribeCustomDecks, withDecks } from '../../data/customDecks';
import { favoritesFirst, loadFavoriteDecks, loadHiddenDecks, loadRecentDecks, rememberPlayedDecks, saveFavoriteDecks, saveHiddenDecks, toggleId } from '../../data/deckPrefs';
import { startAccount } from '../../account/client';
import { copyName, deckHash } from '../../account/merge';
import type { Difficulty } from '../../ai';
import type { OnlineSession } from '../../net/client';
import { playerId } from '../../net/client';
import { LobbyFailure, createGame, joinGame, lookupGame, onlineDeckProblems } from '../../net/lobby';
import { parseRoomCode } from '../../net/protocol';
import type { LobbyInfo } from '../../net/protocol';
import { setSoundEnabled, soundEnabled } from '../sound';
import { musicEnabled, setMusicEnabled } from '../music';
import { shouldReduceMotion } from '../animations';
import { showConfirm } from './Dialog';
import { AccountButton } from './AccountButton';
import { BugReportButton } from './BugReportButton';
import { FinishedGameOffer } from '../../beta/FinishedGameOffer';
import { WhatsNewButton } from './WhatsNewButton';
import { DeckListColumn } from './DeckListColumn';
import { DeckSlot } from './DeckSlot';
import { captureDeckPickerOrigins } from './BoardEntranceOverlay';
import { OnlineLobbyPanel } from './OnlineLobbyPanel';
import { OpeningChoices } from './OpeningChoices';
import {
  AI_DIFFICULTY,
  ColumnOpts,
  MODE_KEY,
  OPPONENT_KEY,
  OnlineRole,
  Opponent,
  PlayMode,
  deckFullyVisible,
  deckListElement,
  emptyDeck,
  filterDecks,
  goClass,
  inFormat,
  loadDeckFilters,
  matchesDeckQuery,
  needsFilters,
  other,
  randomChoices,
  remember,
  saveDeckFilters,
  savedHostFormat,
  savedMode,
  savedOpponent,
  scrollDeckIntoView,
  sideName,
  summarize,
} from '../deckPickerUtils';

export type { OnlineRole, PlayMode };

// Loaded on first use, so the start screen doesn't wait for them
const DeckBuilder = lazy(() => import('./DeckBuilder').then(m => ({ default: m.DeckBuilder })));
const DeckViewer = lazy(() => import('./DeckBuilder').then(m => ({ default: m.DeckViewer })));
const ImportDeckModal = lazy(() => import('./ImportDeckModal').then(m => ({ default: m.ImportDeckModal })));
// Beta builds only: __BETA_TOOLS__ is false elsewhere, so the bundler drops this chunk from main builds
const BulkImportModal = __BETA_TOOLS__ ? lazy(() => import('../../beta/BulkImportModal').then(m => ({ default: m.BulkImportModal }))) : null;

interface DeckPickerProps {
  initialCorpDeckId: string;
  initialRunnerDeckId: string;
  /** The site's first screen: only the ways to play, and the decks once one is picked. */
  opening?: boolean;
  onStart: (
    corpDeck: DeckList,
    runnerDeck: DeckList,
    ai: SideCode | null,
    difficulty: Difficulty,
    originRects?: import('./BoardEntranceOverlay').EntranceOriginRects,
  ) => void;
  /** Hosted or joined an online game: the session to play it with (plus the player's own deck for start-of-game art warming). */
  onOnline?: (session: OnlineSession, myDeck?: DeckList) => void;
  /** Opened from an invite link (/play/K7QM-2X): Join, with this code filled in and looked up. */
  joinCode?: string | null;
  /** The person left the invite link's Join screen: the address goes back to /. */
  onLeaveLink?: () => void;
  /** Tests: the online lobby calls (default: the site's /api/games). */
  lobbyFetch?: (input: string, init?: RequestInit) => Promise<Response>;
  /** Tests: open on this mode and role. */
  initialMode?: PlayMode;
  initialRole?: OnlineRole;
  /** Tests: a looked-up game to show (as Find game would). */
  initialLobby?: LobbyInfo;
  /** Tests: the host's side and format to start on. */
  initialHost?: { side: SideCode; format: FormatId };
}

const headerButton = '!min-h-[38px] !px-2 sm:!px-2.5 !rounded-[5px] !border !border-slate-700/80 !bg-none !bg-[#0c121b]/90 hover:!bg-[#131c29] !text-xs !font-normal !text-slate-200 hover:!border-slate-500 !shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-colors whitespace-nowrap';

/** Start screen: choose a Corp deck and a Runner deck, or build your own. */
export const DeckPicker: React.FC<DeckPickerProps> = ({
  initialCorpDeckId,
  initialRunnerDeckId,
  opening = false,
  onStart,
  onOnline,
  joinCode = null,
  onLeaveLink,
  lobbyFetch,
  initialMode,
  initialRole,
  initialLobby,
  initialHost,
}) => {
  const [customDecks, setCustomDecks] = useState<DeckList[]>(loadCustomDecks);
  const [storageFailed, setStorageFailed] = useState(false);
  const [editing, setEditing] = useState<DeckList | null>(null);
  const [viewing, setViewing] = useState<DeckList | null>(null);
  const [importing, setImporting] = useState<ImportTab | null>(null);
  const [bulkImporting, setBulkImporting] = useState(false);
  const [audioMuted, setAudioMuted] = useState(() => !soundEnabled() && !musicEnabled());
  const [openingStep, setOpeningStep] = useState<'choose' | 'leaving' | 'left' | null>(opening ? 'choose' : null);
  const togglePreGameMute = () => {
    const nextMuted = !audioMuted;
    setAudioMuted(nextMuted);
    setSoundEnabled(!nextMuted);
    setMusicEnabled(!nextMuted);
  };
  const summaries = useMemo(() => [...DECKS, ...customDecks].map(summarize), [customDecks]);
  const [favorites, setFavorites] = useState<string[]>(loadFavoriteDecks);
  // Premade decks the player hid; they stay listed (faded) while that side's "Show hidden" is on
  const [hidden, setHidden] = useState<string[]>(loadHiddenDecks);
  // A hidden starting deck (such as the default starter) gives way to the top of the list
  const startingDeck = (side: SideCode, id: string) =>
    !hidden.includes(id)
      ? id
      : (favoritesFirst(summaries.filter(s => s.deck.side === side && !hidden.includes(s.deck.id)), favorites, s => s.deck.id)[0]?.deck.id ?? id);
  const [corpPick, setCorpId] = useState(() => startingDeck('corp', initialCorpDeckId));
  const [runnerPick, setRunnerId] = useState(() => startingDeck('runner', initialRunnerDeckId));
  // A picked deck can go away (deleted on another device or in another tab): back to the side's starter
  const stillThere = (side: SideCode, id: string) => (summaries.some(s => s.deck.id === id) ? id : DECKS.find(d => d.side === side)!.id);
  const corpId = stillThere('corp', corpPick);
  const runnerId = stillThere('runner', runnerPick);
  const [opponent, setOpponent] = useState<Exclude<Opponent, 'people'>>(() => {
    const o = savedOpponent();
    return o === 'people' ? 'ai-corp' : o;
  });
  const [mode, setMode] = useState<PlayMode>(() => initialMode ?? (joinCode ? 'online' : savedMode()));
  const [role, setRole] = useState<OnlineRole>(() => initialRole ?? (joinCode ? 'join' : 'host'));
  const [hostSide, setHostSide] = useState<SideCode>(initialHost?.side ?? 'corp');
  // Casual first (every deck that follows the deck-building rules), then whatever was last hosted
  const [hostFormat, setHostFormat] = useState<FormatId>(() => initialHost?.format ?? savedHostFormat());
  const [codeText, setCodeText] = useState(joinCode ? `${joinCode.slice(0, 4)}-${joinCode.slice(4)}` : '');
  const [lobby, setLobby] = useState<LobbyInfo | null>(initialLobby ?? null);
  const [onlineError, setOnlineError] = useState<LobbyFailure | null>(null);
  const [busy, setBusy] = useState<'create' | 'find' | 'join' | null>(null);
  const [filters, setFilters] = useState(loadDeckFilters);
  const changeFilters = (next: typeof filters) => {
    setFilters(next);
    saveDeckFilters(next);
  };
  const [recent] = useState(loadRecentDecks);
  const [queries, setQueries] = useState({ corp: '', runner: '' });
  // Phones show one side's list at a time, starting with the player's own
  const [phoneSide, setPhoneSide] = useState<SideCode | null>(null);
  const [showHidden, setShowHidden] = useState({ corp: false, runner: false });
  // Where the page and each deck list were scrolled, so coming back from the deckbuilder or a decklist lands in the same place
  const scrollMemory = useRef({ page: 0, corp: 0, runner: 0 });
  const showOpening = openingStep === 'choose' || openingStep === 'leaving';
  const showingList = !editing && !viewing && !showOpening;
  useEffect(() => {
    if (!showingList) return;
    const onScroll = () => (scrollMemory.current.page = window.scrollY);
    window.addEventListener('scroll', onScroll);
    return () => window.removeEventListener('scroll', onScroll);
  }, [showingList]);
  const rememberScroll = () => {
    scrollMemory.current.page = window.scrollY;
    for (const side of ['corp', 'runner'] as const) scrollMemory.current[side] = deckListElement(side)?.scrollTop ?? 0;
  };
  useLayoutEffect(() => {
    if (!showingList) return;
    const memory = scrollMemory.current;
    for (const side of ['corp', 'runner'] as const) {
      const list = deckListElement(side);
      if (list) list.scrollTop = memory[side];
      // A deck picked or saved on the other screen may be off the remembered view
      const selected = side === 'corp' ? corpId : runnerId;
      if (!deckFullyVisible(side, selected)) scrollDeckIntoView(side, selected, 'auto');
    }
    window.scrollTo?.(0, memory.page);
    // Only on returning to the list; later selections scroll themselves
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showingList]);
  const chooseOpponent = (id: Exclude<Opponent, 'people'>) => {
    setOpponent(id);
    remember(OPPONENT_KEY, id);
  };
  // Leaving the invite link's Join screen puts the address back to /
  const leaveLink = () => {
    if (joinCode) onLeaveLink?.();
  };
  const chooseMode = (id: PlayMode) => {
    setMode(id);
    remember(MODE_KEY, id);
    setOnlineError(null);
    if (id !== 'online') leaveLink();
  };
  // The opening screen's cards slide away first, then the decks come up
  const openWith = (id: PlayMode) => {
    chooseMode(id);
    if (shouldReduceMotion()) {
      setOpeningStep(null);
      return;
    }
    setOpeningStep('leaving');
    window.setTimeout(() => setOpeningStep('left'), 200);
  };
  const chooseRole = (id: OnlineRole) => {
    setRole(id);
    setOnlineError(null);
    if (id !== 'join') leaveLink();
  };

  // --- Online: host, find, join ---
  const findGame = async (text = codeText) => {
    const code = parseRoomCode(text);
    setLobby(null);
    if (!code) {
      setOnlineError({ ok: false, message: 'That is not a game code (six letters and digits, like K7QM-2X)' });
      return;
    }
    setBusy('find');
    setOnlineError(null);
    const res = await lookupGame(code, lobbyFetch);
    setBusy(null);
    if (res.ok) setLobby(res.lobby);
    else setOnlineError(res);
  };
  // An invite link looks its game up at once
  const lookedUp = useRef(false);
  useEffect(() => {
    if (!joinCode || lookedUp.current || initialLobby) return;
    lookedUp.current = true;
    void findGame(joinCode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [joinCode]);

  // Decks the browser refused to store: they last for the session, and each later save tries them again
  const unstored = useRef<DeckList[]>([]);
  const refreshDecks = () => setCustomDecks(withDecks(loadCustomDecks(), unstored.current));
  // Another tab, or syncing with an account, changed the saved decks
  useEffect(
    () =>
      subscribeCustomDecks(() => {
        refreshDecks();
        setFavorites(loadFavoriteDecks());
      }),
    [],
  );
  useEffect(startAccount, []);
  const storeDecks = (changed: DeckList[]) => {
    unstored.current = withDecks(unstored.current, changed);
    const stored = storeCustomDecks(unstored.current);
    if (stored) unstored.current = [];
    setStorageFailed(!stored);
    refreshDecks();
  };
  const selectFor = (side: SideCode) => (side === 'corp' ? setCorpId : setRunnerId);
  const storeFavorites = (ids: string[]) => {
    setFavorites(ids);
    if (!saveFavoriteDecks(ids)) setStorageFailed(true);
  };
  const storeHidden = (ids: string[]) => {
    setHidden(ids);
    if (!saveHiddenDecks(ids)) setStorageFailed(true);
  };
  /** The side's decks in list order: favourites first, hidden ones left out unless shown. */
  const listedDecks = (side: SideCode, selected: string, includeHidden: boolean) =>
    favoritesFirst(
      summaries.filter(s => s.deck.side === side && (includeHidden || s.deck.id === selected || !hidden.includes(s.deck.id))),
      favorites,
      s => s.deck.id,
    );
  const hideDeck = (deck: DeckList) => {
    storeHidden([...hidden, deck.id]);
    const selected = deck.side === 'corp' ? corpId : runnerId;
    if (selected !== deck.id) return;
    // Move the selection to the first deck still on the list
    const next = listedDecks(deck.side, '', false).find(s => s.deck.id !== deck.id);
    if (next) selectFor(deck.side)(next.deck.id);
  };

  /** Saves a deck and chooses it for its side, leaving whatever is open as it is. */
  const addDeck = (deck: DeckList) => {
    storeDecks([deck]);
    selectFor(deck.side)(deck.id);
    // A deck built or imported from the opening screen: on to the decks, with it chosen
    if (showOpening) setOpeningStep(null);
  };
  const saveDeck = (edited: DeckList) => {
    // Another tab or device changed this deck while it was open in the deckbuilder: keep both
    const now = customDecks.find(d => d.id === edited.id);
    const changed = now && editing?.id === edited.id && deckHash(now) !== deckHash(editing) && deckHash(now) !== deckHash(edited);
    const deck = changed ? { ...edited, id: newCustomDeckId(), name: copyName(edited.name) } : edited;
    addDeck(deck);
    setEditing(null);
  };
  const deleteDeck = async (deck: DeckList) => {
    if (!(await showConfirm(`Delete "${deck.name}"? This cannot be undone.`, { title: 'Delete deck', confirmLabel: 'Delete', danger: true }))) return;
    unstored.current = unstored.current.filter(d => d.id !== deck.id);
    setCustomDecks(decks => decks.filter(d => d.id !== deck.id));
    setStorageFailed(!removeCustomDeck(deck.id));
    if (unstored.current.length > 0) storeDecks([]);
    if (favorites.includes(deck.id)) storeFavorites(favorites.filter(id => id !== deck.id));
    const fallback = DECKS.find(d => d.side === deck.side)!.id;
    if ((deck.side === 'corp' ? corpId : runnerId) === deck.id) selectFor(deck.side)(fallback);
  };
  const copyDeck = (deck: DeckList) =>
    setEditing({ ...deck, id: newCustomDeckId(), name: `${deck.name} (copy)`, cards: { ...deck.cards }, source: 'custom', credit: undefined });

  if (editing) {
    return (
      <Suspense fallback={<div className="p-6 font-mono text-xs text-slate-400">Loading deckbuilder…</div>}>
        <DeckBuilder
          key={editing.id}
          initial={editing}
          onSave={saveDeck}
          onCancel={() => setEditing(null)}
          onImport={() => setImporting('paste')}
          onSwitchSide={(nextSide, nextFormat) => setEditing({ ...emptyDeck(nextSide), format: nextFormat })}
        />
        {importing && (
          <ImportDeckModal
            initialTab={importing}
            saved={customDecks}
            onAdd={addDeck}
            onClose={() => setImporting(null)}
            onSave={deck => {
              setImporting(null);
              saveDeck(deck);
            }}
            onEdit={deck => {
              setImporting(null);
              setEditing(deck);
            }}
          />
        )}
      </Suspense>
    );
  }

  if (viewing) {
    const selectedId = viewing.side === 'corp' ? corpId : runnerId;
    return (
      <Suspense fallback={<div className="p-6 font-mono text-xs text-slate-400">Loading decklist…</div>}>
        <DeckViewer
          key={viewing.id}
          deck={viewing}
          onClose={() => setViewing(null)}
          onEdit={
            viewing.source === 'custom'
              ? () => {
                  const target = viewing;
                  setViewing(null);
                  setEditing(target);
                }
              : undefined
          }
          onCopy={() => {
            const target = viewing;
            setViewing(null);
            copyDeck(target);
          }}
          onSelect={selectedId === viewing.id ? undefined : () => {
            selectFor(viewing.side)(viewing.id);
            setViewing(null);
          }}
        />
      </Suspense>
    );
  }

  const selectedProblems = [corpId, runnerId].flatMap(id => summaries.find(s => s.deck.id === id)?.problems ?? ['missing']);
  const selectedFor = (side: SideCode) => (side === 'corp' ? corpId : runnerId);
  const deckById = (id: string) => summaries.find(s => s.deck.id === id)?.deck;
  // Online: each deck's problems for the game's format and side (the server's own test, checkDeck)
  const onlineFormat: FormatId | null = mode !== 'online' ? null : role === 'host' ? hostFormat : (lobby?.format ?? null);
  const onlineSide: SideCode | null = mode !== 'online' ? null : role === 'host' ? hostSide : lobby ? other(lobby.hostSide) : null;
  const onlineProblemMap = (() => {
    const map = new Map<string, string[]>();
    if (!onlineFormat || !onlineSide) return map;
    for (const s of summaries) if (s.deck.side === onlineSide) map.set(s.deck.id, onlineDeckProblems(s.deck, onlineFormat, onlineSide));
    return map;
  })();
  const hostProblems = mode === 'online' && role === 'host' ? (onlineProblemMap.get(selectedFor(hostSide)) ?? ['missing']) : [];
  const joinProblems = mode === 'online' && role === 'join' && lobby ? (onlineProblemMap.get(selectedFor(other(lobby.hostSide))) ?? ['missing']) : [];
  const longLists = needsFilters(summaries);
  // Online the game's own format decides, so the format filter is for local games
  const showFormatFilter = mode !== 'online' && longLists;
  const listedFormat = showFormatFilter ? filters.format : null;
  const mySide: SideCode = opponent === 'ai-corp' ? 'runner' : 'corp';
  const deckColumns: { side: SideCode; title: string; opts?: ColumnOpts }[] =
    mode === 'computer'
      ? // Corp on the left, Runner on the right, whichever side is yours
        (['corp', 'runner'] as const).map(side => ({ side, title: `${side === mySide ? 'You play' : 'Computer plays'} ${sideName(side)}` }))
      : mode === 'hotseat'
        ? (['corp', 'runner'] as const).map(side => ({ side, title: sideName(side) }))
        : onlineFormat && onlineSide
          ? [{ side: onlineSide, title: `You play ${sideName(onlineSide)}`, opts: { online: { format: onlineFormat, problems: onlineProblemMap } } }]
          : [];
  const shownSide = deckColumns.length === 1 ? deckColumns[0].side : (phoneSide ?? mySide);
  /** The side's decks after the search and the filters. */
  const listed = (side: SideCode) => {
    const found = listedDecks(side, selectedFor(side), showHidden[side]).filter(
      s => (!listedFormat || inFormat(s, listedFormat)) && matchesDeckQuery(s.deck, queries[side], s.displayFormats),
    );
    return longLists ? filterDecks(found, filters[side], { starred: favorites, recent }) : found;
  };
  const pickRandom = (side: SideCode, choices: DeckList[]) => {
    const deck = pickRandomDeck(choices, side, selectedFor(side));
    if (!deck) return;
    selectFor(side)(deck.id);
    // Wait for the re-render, then bring the picked deck into view
    requestAnimationFrame(() => scrollDeckIntoView(side, deck.id));
  };
  const leaveList = (go: () => void) => {
    rememberScroll();
    go();
  };
  const startLocal = () => {
    const origins = captureDeckPickerOrigins();
    rememberPlayedDecks([corpId, runnerId]);
    onStart(
      deckById(corpId)!,
      deckById(runnerId)!,
      mode === 'computer' ? (opponent === 'ai-corp' ? 'corp' : 'runner') : null,
      AI_DIFFICULTY,
      origins,
    );
  };

  return (
    <div className="min-h-[100dvh] relative picker-split-ambient text-slate-100 font-mono flex flex-col items-center px-4 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]">
      {/* What's new renders nothing on beta builds (main only, Jeff 2026-11-17) */}
      <header className="w-full max-w-7xl mb-3 grid grid-cols-[1fr_auto] lg:grid-cols-[1fr_auto_1fr] items-start gap-x-2 gap-y-3">
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          <BugReportButton screen="deck picker" className={headerButton} />
          <button
            type="button"
            onClick={() => setImporting('paste')}
            data-testid="picker-import-deck"
            title="Import a deck from a NetrunnerDB export, file or link"
            className={`${headerButton} inline-flex items-center gap-1.5`}
          >
            <FileDown className="w-3.5 h-3.5" /> Import deck
          </button>
          {BulkImportModal && (
            <button
              type="button"
              onClick={() => setBulkImporting(true)}
              data-testid="bulk-import"
              title="Beta only: fetch many NetrunnerDB decks at once"
              className={`${headerButton} inline-flex items-center gap-1.5`}
            >
              <Layers className="w-3.5 h-3.5" aria-hidden="true" />
              <span>
                Bulk<span className="max-sm:hidden lg:max-xl:hidden"> import</span>
              </span>
            </button>
          )}
        </div>
        <div className="max-lg:row-start-2 max-lg:col-span-2 text-center">
          <h1 className="font-cyber font-black tracking-wider text-3xl sm:text-5xl select-none" data-testid="app-title">
            <span className="text-cyan-400">STACK</span>
            <span className="text-amber-400 mx-1.5 font-mono font-normal">//</span>
            <span className="text-pink-500">HEAP</span>
          </h1>
          <p className="text-[13px] text-slate-400 mt-1">an unofficial netrunner client</p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 max-sm:max-w-[10.5rem]">
          <button
            type="button"
            onClick={togglePreGameMute}
            aria-pressed={audioMuted}
            aria-label={audioMuted ? 'Unmute sound and music' : 'Mute sound and music'}
            title={audioMuted ? 'Audio muted — click to unmute sound and music' : 'Mute sound and music before starting'}
            data-testid="picker-mute-toggle"
            className={`w-10 h-10 flex items-center justify-center rounded-[5px] border bg-[#0c121b]/90 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-colors ${
              audioMuted ? 'border-amber-500/80 text-amber-300' : 'border-slate-700/80 text-slate-300 hover:text-white hover:border-slate-500'
            }`}
          >
            {audioMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
          <WhatsNewButton />
          <AccountButton className={headerButton} />
        </div>
      </header>
      {__BETA_TOOLS__ && <FinishedGameOffer />}
      {importing && (
        <Suspense fallback={null}>
          <ImportDeckModal
            initialTab={importing}
            saved={customDecks}
            onAdd={addDeck}
            onClose={() => setImporting(null)}
            onSave={deck => {
              setImporting(null);
              saveDeck(deck);
            }}
            onEdit={deck => {
              setImporting(null);
              setEditing(deck);
            }}
          />
        </Suspense>
      )}
      {BulkImportModal && bulkImporting && (
        <Suspense fallback={null}>
          <BulkImportModal
            saved={customDecks}
            picker={[...DECKS, ...customDecks]}
            onClose={() => setBulkImporting(false)}
            onSave={decks => {
              setBulkImporting(false);
              storeDecks(decks);
            }}
          />
        </Suspense>
      )}
      {storageFailed && (
        <p className="text-xs text-amber-400 mb-4">This browser would not save your decks, so they will be lost when the page closes.</p>
      )}
      {showOpening ? (
        <OpeningChoices onPick={openWith} leaving={openingStep === 'leaving'} />
      ) : (
        <div className={`w-full flex flex-col items-center ${openingStep === 'left' ? 'animate-picker-enter' : ''}`}>
          <OnlineLobbyPanel
            mode={mode}
            onChooseMode={chooseMode}
            opponent={opponent}
            onChooseOpponent={chooseOpponent}
            role={role}
            onChooseRole={chooseRole}
            hostSide={hostSide}
            onHostSide={setHostSide}
            hostFormat={hostFormat}
            onHostFormat={setHostFormat}
            codeText={codeText}
            onCodeTextChange={text => {
              setCodeText(text);
              setLobby(null);
            }}
            lobby={lobby}
            onlineError={onlineError}
            busy={busy}
            onFindGame={() => void findGame()}
            selectedProblemsCount={selectedProblems.length}
            hostProblemsCount={hostProblems.length}
            joinProblemsCount={joinProblems.length}
            onStartLocal={startLocal}
            onCreateGame={async () => {
              const deck = deckById(selectedFor(hostSide));
              if (!deck || !onOnline) return;
              setBusy('create');
              setOnlineError(null);
              const res = await createGame({ side: hostSide, deck, format: hostFormat, playerId: playerId() }, lobbyFetch);
              setBusy(null);
              if (res.ok) rememberPlayedDecks([deck.id]);
              if (res.ok) onOnline({ ...res.session, inviting: true, deckName: deck.name, format: hostFormat }, deck);
              else setOnlineError(res);
            }}
            onJoinGame={async () => {
              if (!lobby) return;
              const deck = deckById(selectedFor(other(lobby.hostSide)));
              if (!deck || !onOnline) return;
              setBusy('join');
              setOnlineError(null);
              const res = await joinGame(lobby.code, { deck, playerId: playerId() }, lobbyFetch);
              setBusy(null);
              if (res.ok) rememberPlayedDecks([deck.id]);
              if (res.ok) onOnline(res.session, deck);
              else setOnlineError(res);
            }}
          >
            {deckColumns.length > 0 && (
              <div className={`w-full grid grid-rows-[auto_auto] gap-x-2.5 md:gap-x-6 gap-y-2 ${deckColumns.length > 1 ? 'grid-cols-2' : 'max-w-2xl'}`} data-testid="deck-slots">
                {deckColumns.map(({ side, title, opts }) => {
                  const summary = summaries.find(s => s.deck.id === selectedFor(side));
                  if (!summary) return null;
                  const choices = randomChoices(listed(side), hidden, opts?.online?.problems);
                  return (
                    <DeckSlot
                      key={side}
                      side={side}
                      title={title}
                      summary={summary}
                      active={shownSide === side}
                      highlighted={mode !== 'computer' || side === mySide}
                      onShow={() => {
                        setPhoneSide(side);
                        scrollDeckIntoView(side, summary.deck.id);
                      }}
                      online={opts?.online && { format: opts.online.format, problems: opts.online.problems.get(summary.deck.id) ?? [] }}
                      canRandomize={randomDeckPool(choices, side).some(d => d.id !== summary.deck.id)}
                      onRandom={() => pickRandom(side, choices)}
                      isHidden={hidden.includes(summary.deck.id)}
                      canHide={listedDecks(side, '', false).length > 1}
                      onView={deck => leaveList(() => setViewing(deck))}
                      onEdit={deck => leaveList(() => setEditing(deck))}
                      onCopy={deck => leaveList(() => copyDeck(deck))}
                      onDelete={deleteDeck}
                      onHide={hideDeck}
                      onRestore={id => storeHidden(hidden.filter(h => h !== id))}
                    />
                  );
                })}
              </div>
            )}
          </OnlineLobbyPanel>
          {deckColumns.length > 0 ? (
            <div className={`w-full flex gap-6 ${deckColumns.length > 1 ? 'max-w-6xl' : 'max-w-2xl'}`} data-testid="deck-columns">
              {deckColumns.map(({ side, opts }) => (
                <DeckListColumn
                  key={side}
                  side={side}
                  className={shownSide === side ? '' : 'max-md:hidden'}
                  selected={selectedFor(side)}
                  onSelect={selectFor(side)}
                  opts={opts}
                  decks={listed(side)}
                  query={queries[side]}
                  onQuery={q => setQueries(v => ({ ...v, [side]: q }))}
                  filter={longLists ? filters[side] : undefined}
                  onFilter={f => changeFilters({ ...filters, [side]: f })}
                  format={filters.format}
                  onFormat={showFormatFilter ? f => changeFilters({ ...filters, format: f }) : undefined}
                  favorites={favorites}
                  hidden={hidden}
                  hiddenCount={summaries.filter(s => s.deck.side === side && hidden.includes(s.deck.id)).length}
                  showHidden={showHidden[side]}
                  onToggleShowHidden={() => setShowHidden(v => ({ ...v, [side]: !v[side] }))}
                  onToggleFavorite={id => storeFavorites(toggleId(favorites, id))}
                  onViewDeck={deck => leaveList(() => setViewing(deck))}
                  onCopyDeck={deck => leaveList(() => copyDeck(deck))}
              onEditDeck={deck => leaveList(() => setEditing(deck))}
              onDeleteDeck={deleteDeck}
              onNewDeck={side => leaveList(() => setEditing(emptyDeck(side)))}
                  onScrollList={(side, scrollTop) => (scrollMemory.current[side] = scrollTop)}
                />
              ))}
            </div>
          ) : (
            <div className="w-full max-w-lg rounded-[3px] border border-dashed border-slate-700 bg-[#080d14] p-6 text-center space-y-1.5" data-testid="deck-columns">
              <p className="text-xs font-bold text-slate-200">Enter a game code above and click Find game</p>
              <p className="text-xs text-slate-400">Once found, you&apos;ll see the host&apos;s identity and format, and your legal decks for the other side will appear here.</p>
          </div>
      )}
      {deckColumns.length > 0 && (
        <p className="mt-8 max-w-3xl text-center text-xs text-slate-400">
          New to the game? Start with The Syndicate and The Catalyst. Use <strong className="text-slate-200">New</strong> to build a deck, or <strong className="text-slate-200">More</strong> to copy one and tweak it.{' '}
          Don&apos;t want to build a deck?{' '}
          <button type="button" onClick={() => setImporting('starter')} data-testid="open-starter-decks" className="text-indigo-300 underline hover:text-indigo-200">
            Pick a ready-made one
          </button>
          .
        </p>
      )}
      </div>
      )}
      <p className="mt-3 max-w-3xl text-center text-[11px] text-slate-500">
        Game and faction symbols by Null Signal Games,{' '}
        <a
          href="https://creativecommons.org/licenses/by-nd/4.0/"
          target="_blank"
          rel="noreferrer"
          className="underline hover:text-slate-300"
        >
          CC BY-ND 4.0
        </a>
        . Card data and art from{' '}
        <a href="https://netrunnerdb.com/" target="_blank" rel="noreferrer" className="underline hover:text-slate-300">
          NetrunnerDB
        </a>
        . Netrunner card text and art © Null Signal Games and/or Fantasy Flight Games. An unofficial, free fan
        project, not produced or endorsed by Null Signal Games or Fantasy Flight Games. We count visits with Cloudflare
        Web Analytics, without cookies.
      </p>
      {!showOpening && mode !== 'online' && (
        <div className="md:hidden w-full sticky bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-10 mt-4">
          <button type="button" onClick={startLocal} disabled={selectedProblems.length > 0} data-testid="start-game-phone" className={goClass}>
            <Play className="w-4 h-4 fill-current shrink-0" aria-hidden="true" />
            <span>Start game</span>
          </button>
        </div>
      )}
    </div>
  );
};
