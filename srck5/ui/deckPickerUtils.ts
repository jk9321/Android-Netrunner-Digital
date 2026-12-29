import { FormatId, SideCode, getCardDefinition, getFormat, influenceCost, validateDeck } from '../core';
import { ALL_CARDS } from '../data/cards';
import { newCustomDeckId } from '../data/customDecks';
import { DeckList, deckCodes } from '../data/decks';
import type { Difficulty } from '../ai';
import { ONLINE_FORMATS } from '../net/protocol';
import { readStorage, readStorageJson, writeStorage, writeStorageJson } from './storage';

/** How the person wants to play: the first choice on the start screen. */
export type PlayMode = 'computer' | 'hotseat' | 'online';
export type OnlineRole = 'host' | 'join';
export type Opponent = 'people' | 'ai-corp' | 'ai-runner';

export const MODE_KEY = 'netrunner.playMode';
export const HOST_FORMAT_KEY = 'netrunner.hostFormat';
export const OPPONENT_KEY = 'netrunner.opponent';

/** Normal is the only AI level (Hard was deleted 2026-12-15); an old stored 'hard' choice is ignored. */
export const AI_DIFFICULTY: Difficulty = 'normal';

/** `short`: the tab's label on phones; `blurb`: the line under it on the opening screen. */
export const MODES: { id: PlayMode; label: string; short: string; blurb: string; hint: string }[] = [
  { id: 'computer', label: 'Play the computer', short: 'Computer', blurb: 'You against the AI.', hint: 'You play one side, the computer the other' },
  { id: 'hotseat', label: 'Pass and play', short: 'Pass and play', blurb: 'Two players, one screen.', hint: 'Two people on this device, or one person playing both sides' },
  { id: 'online', label: 'Play online', short: 'Online', blurb: 'Host or join with a code.', hint: 'Play someone on another device: host a game and send the link, or join with a code' },
];

export const FORMAT_HINTS: Record<FormatId, string> = {
  startup: 'Startup: the newest sets only, with its ban list',
  standard: 'Standard: the current card pool, with its ban list',
  casual: 'Casual: any card, no ban list (deck-building rules still apply)',
};

export function savedOpponent(): Opponent {
  const v = readStorage(OPPONENT_KEY);
  if (v === 'people' || v === 'ai-corp' || v === 'ai-runner') return v;
  return 'people';
}

/** The mode last used; before modes existed, the old opponent setting (two players: pass and play). */
export function savedMode(): PlayMode {
  const v = readStorage(MODE_KEY);
  if (v === 'computer' || v === 'hotseat' || v === 'online') return v;
  if (readStorage(OPPONENT_KEY) === 'people') return 'hotseat';
  return 'computer';
}

export function savedHostFormat(): FormatId {
  const f = readStorage(HOST_FORMAT_KEY);
  if (f && (ONLINE_FORMATS as string[]).includes(f)) return f as FormatId;
  return 'casual';
}

export function remember(key: string, value: string) {
  writeStorage(key, value);
}

export const other = (side: SideCode): SideCode => (side === 'corp' ? 'runner' : 'corp');
export const sideName = (side: SideCode) => (side === 'corp' ? 'Corp' : 'Runner');

/** Official NSG Visual Assets v1.5 faction symbol path under public/faction-glyphs/ (CC BY-ND 4.0). */
const FACTION_GLYPH_FILES: Record<string, string> = {
  'haas-bioroid': 'haas-bioroid.png',
  jinteki: 'jinteki.png',
  nbn: 'nbn.svg',
  'weyland-consortium': 'weyland-consortium.svg',
  anarch: 'anarch.svg',
  criminal: 'criminal.svg',
  shaper: 'shaper.svg',
};

export function factionGlyphUrl(faction: string): string | null {
  const file = FACTION_GLYPH_FILES[faction];
  return file ? `/faction-glyphs/${file}` : null;
}

export const choiceClass = (on: boolean) =>
  `min-h-[36px] px-3.5 rounded-[5px] border text-xs md:text-sm transition-colors ${
    on
      ? 'bg-slate-200/15 border-slate-400/55 text-white font-semibold'
      : 'bg-transparent border-transparent text-slate-400 hover:text-slate-200'
  }`;

export const goClass =
  'picker-launch-btn w-full md:w-[248px] min-h-[48px] px-6 rounded-[6px] border border-amber-300/80 border-b-2 border-b-amber-700 text-black font-cyber normal-case text-xl font-bold flex items-center justify-center gap-2 active:translate-y-[1px] transition-all disabled:opacity-40 disabled:cursor-not-allowed';

export interface DeckSummary {
  deck: DeckList;
  identityCode: string;
  faction: string;
  size: number;
  agendaPoints: number;
  influence: number;
  influenceLimit: number | null;
  problems: string[];
  /** Live format badges to show in the deck picker: competitive formats the deck is legal in, or Casual. */
  displayFormats: FormatId[];
  /** Tooltip explaining why a legal deck is Casual-only (e.g. banned card or starter-only identity). */
  casualReason?: string;
}

export function summarize(deck: DeckList): DeckSummary {
  const codes = deckCodes(deck);
  const identity = getCardDefinition(codes.identity);
  const defs = codes.cards.map(getCardDefinition);
  const problems = validateDeck(codes);
  let displayFormats: FormatId[];
  let casualReason: string | undefined;
  if (problems.length > 0) {
    // Keep the deck's target format visible alongside its validation error(s).
    displayFormats = [deck.format ?? 'casual'];
  } else {
    const startupProblems = validateDeck({ ...codes, format: 'startup' });
    const standardProblems = validateDeck({ ...codes, format: 'standard' });
    const legalCompetitive: FormatId[] = [];
    if (startupProblems.length === 0) legalCompetitive.push('startup');
    if (standardProblems.length === 0) legalCompetitive.push('standard');
    if (legalCompetitive.length > 0) {
      displayFormats = legalCompetitive;
    } else {
      displayFormats = ['casual'];
      casualReason = standardProblems[0] ?? startupProblems[0];
    }
  }
  return {
    deck,
    identityCode: codes.identity,
    faction: identity.faction_code,
    size: defs.length,
    agendaPoints: defs.reduce((n, d) => n + (d.agenda_points ?? 0), 0),
    influence: defs.reduce((n, d) => n + influenceCost(identity, d), 0),
    influenceLimit: identity.influence_limit ?? null,
    problems,
    displayFormats,
    casualReason,
  };
}

/** The filters stay off the start screen until one side lists more decks than this (main has one each). */
const FILTERS_MIN = 6;

export const needsFilters = (summaries: DeckSummary[]): boolean =>
  (['corp', 'runner'] as const).some(side => summaries.filter(s => s.deck.side === side).length > FILTERS_MIN);

/**
 * Whether the deck belongs under a format in the picker's filter: the format it was built for while it is
 * still legal there, else every format its badges show. Most Startup decks are legal in Standard too, and
 * listing those under Standard would leave that filter with nearly every deck.
 */
export function inFormat(s: DeckSummary, format: FormatId): boolean {
  const builtFor = s.deck.format;
  return builtFor && s.displayFormats.includes(builtFor) ? builtFor === format : s.displayFormats.includes(format);
}

/** Which of a side's decks to list: all, the last played, the starred, or the player's own. */
export type DeckShow = 'all' | 'recent' | 'starred' | 'mine';
export const DECK_SHOWS: { id: DeckShow; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'recent', label: 'Recent' },
  { id: 'starred', label: 'Starred' },
  { id: 'mine', label: 'My decks' },
];

export const FACTIONS: Record<SideCode, { id: string; label: string; dot: string }[]> = {
  corp: [
    { id: 'haas-bioroid', label: 'HB', dot: 'bg-violet-400' },
    { id: 'jinteki', label: 'Jinteki', dot: 'bg-red-400' },
    { id: 'nbn', label: 'NBN', dot: 'bg-yellow-400' },
    { id: 'weyland-consortium', label: 'Weyland', dot: 'bg-green-400' },
  ],
  runner: [
    { id: 'anarch', label: 'Anarch', dot: 'bg-orange-400' },
    { id: 'criminal', label: 'Criminal', dot: 'bg-blue-400' },
    { id: 'shaper', label: 'Shaper', dot: 'bg-lime-400' },
  ],
};

/** One side's list filters; the format is shared by both sides. */
export interface SideFilter {
  show: DeckShow;
  faction: string | null;
}
export interface DeckFilters {
  format: FormatId | null;
  corp: SideFilter;
  runner: SideFilter;
}

const FILTERS_KEY = 'netrunner.deckFilters.v1';

/** The filters last used; anything unknown in storage falls back to showing all. */
export function loadDeckFilters(): DeckFilters {
  const saved = readStorageJson<Partial<Record<keyof DeckFilters, unknown>>>(FILTERS_KEY);
  const sideFilter = (side: SideCode): SideFilter => {
    const v = saved?.[side] as Partial<SideFilter> | null | undefined;
    return {
      show: DECK_SHOWS.find(s => s.id === v?.show)?.id ?? 'all',
      faction: FACTIONS[side].find(f => f.id === v?.faction)?.id ?? null,
    };
  };
  const format = saved?.format;
  return {
    format: format === 'startup' || format === 'standard' || format === 'casual' ? format : null,
    corp: sideFilter('corp'),
    runner: sideFilter('runner'),
  };
}

export const saveDeckFilters = (filters: DeckFilters) => writeStorageJson(FILTERS_KEY, filters);

/** The decks a side's filter leaves, in list order (Recent: last played first). */
export function filterDecks(
  decks: DeckSummary[],
  filter: SideFilter,
  lists: { starred: string[]; recent: string[] },
): DeckSummary[] {
  const left = decks.filter(
    s =>
      (!filter.faction || s.faction === filter.faction) &&
      (filter.show === 'all' ||
        (filter.show === 'mine' ? s.deck.source === 'custom' : lists[filter.show].includes(s.deck.id))),
  );
  return filter.show === 'recent' ? left.sort((a, b) => lists.recent.indexOf(a.deck.id) - lists.recent.indexOf(b.deck.id)) : left;
}

/** Random picks from what is listed, but never a hidden deck, one illegal in the chosen online format, or a starter. */
export function randomChoices(listed: DeckSummary[], hidden: string[], onlineProblems?: Map<string, string[]>): DeckList[] {
  return listed.map(s => s.deck).filter(d => !hidden.includes(d.id) && (onlineProblems?.get(d.id) ?? []).length === 0);
}

/** Online: the game's format with each deck's problems in it. */
export type ColumnOpts = { online?: { format: FormatId; problems: Map<string, string[]> } };

/** An identity's title from its code, for the joiner's look at the host (the code if it isn't a card here). */
export function identityTitle(code: string): string {
  try {
    return getCardDefinition(code).title;
  } catch {
    return code;
  }
}

export function emptyDeck(side: SideCode): DeckList {
  const identity = ALL_CARDS.find(c => c.side_code === side && c.type_code === 'identity')!;
  return { id: newCustomDeckId(), name: 'New deck', side, identity: identity.title, cards: {}, source: 'custom' };
}

export const deckListElement = (side: SideCode) => document.querySelector<HTMLElement>(`[data-testid="deck-list-${side}"]`);

/** Scrolls only the deck list column (not the page) so the deck sits in the middle. */
export function scrollDeckIntoView(side: SideCode, deckId: string, behavior: ScrollBehavior = 'smooth') {
  const list = deckListElement(side);
  const item = Array.from(list?.children ?? []).find(
    el => (el as HTMLElement).dataset.testid === `deck-${deckId}`,
  ) as HTMLElement | undefined;
  if (!list || !item) return;
  const offset = item.getBoundingClientRect().top - list.getBoundingClientRect().top;
  const top = list.scrollTop + offset - (list.clientHeight - item.offsetHeight) / 2;
  list.scrollTo?.({ top: Math.max(0, top), behavior });
}

/** Whether the deck's whole entry is inside its list's visible area. */
export function deckFullyVisible(side: SideCode, deckId: string): boolean {
  const list = deckListElement(side);
  const item = list?.querySelector<HTMLElement>(`[data-testid="deck-${deckId}"]`);
  if (!list || !item) return true;
  const l = list.getBoundingClientRect();
  const r = item.getBoundingClientRect();
  return r.top >= l.top && r.bottom <= l.bottom;
}

/** Case-insensitive match against a deck's title, identity name, or format label(s). */
export function matchesDeckQuery(
  deck: Pick<DeckList, 'name' | 'identity'>,
  query: string,
  formats?: readonly FormatId[],
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (deck.name.toLowerCase().includes(q) || deck.identity.toLowerCase().includes(q)) return true;
  return Boolean(formats?.some(f => getFormat(f).name.toLowerCase().includes(q)));
}
