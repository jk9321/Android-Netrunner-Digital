import type { ImportEntry } from './deckImport';
import { GameSetup } from '../core/engine/gameState';
import { SideCode } from '../core/types/card';
import { ALL_CARDS, getCardDefinition } from './cards';
import { DeckSpec, validateDeck } from '../core/deckValidation';
import { FormatId } from '../core/formats';
import { NSG_SAMPLE_DECKS } from './testDecks/nsgSamples';
import { NRDB_TEST_DECKS } from './testDecks/nrdb';
import { IDENTITY_TEST_DECKS } from './testDecks/identityDecks';
import { STANDARD_HELD_BACK, STANDARD_POOL_DECKS } from './testDecks/standardPool';
import { STARTUP_HELD_BACK, STARTUP_POOL_DECKS } from './testDecks/startupPool';

/**
 * Premade decks that ship with the game: only the two official System Gateway
 * starter decks (Null Signal Games product page). Other people's lists (NSG's
 * sample decklists, NetrunnerDB decks) are in src/data/testDecks and listed only in
 * beta builds (__ALL_DECKS__, set in vite.config.ts): betaDefaultDecks.
 * Main builds list the starters alone.
 */

export interface DeckList {
  id: string;
  name: string;
  side: SideCode;
  /** Identity title. */
  identity: string;
  /** Card title -> copies. */
  cards: Record<string, number>;
  /** Where the list comes from: NSG starter, NSG sample, a published NetrunnerDB decklist, or built by the player. */
  source: 'official starter' | 'official sample' | 'netrunnerdb' | 'custom';
  /** Who designed the list, for official samples that name a designer. */
  credit?: string;
  /** Play format the deck is built for; casual (any card) when left out. */
  format?: FormatId;  /** Cards an imported list had that aren't in this game, so the import left them out. */
  missing?: ImportEntry[];
}

export const STARTER_DECKS: DeckList[] = [
  {
    id: 'syndicate-starter',
    name: 'The Syndicate (starter)',
    side: 'corp',
    identity: 'The Syndicate: Profit over Principle',
    source: 'official starter',
    cards: {
      'Offworld Office': 3, 'Send a Message': 2, 'Superconducting Hub': 2,
      'Nico Campaign': 2, 'Urtica Cipher': 2, 'Regolith Mining License': 2, 'Manegarm Skunkworks': 1,
      'Brân 1.0': 2, 'Diviner': 2, 'Karunā': 2, 'Palisade': 3, 'Tithe': 2, 'Whitespace': 2,
      'Seamless Launch': 2, 'Government Subsidy': 2, 'Hedge Fund': 3,
    },
  },
  {
    id: 'catalyst-starter',
    name: 'The Catalyst (starter)',
    side: 'runner',
    identity: 'The Catalyst: Convention Breaker',
    source: 'official starter',
    cards: {
      'Tread Lightly': 2, 'Creative Commission': 2, 'VRcation': 2, 'Overclock': 2, 'Jailbreak': 3, 'Sure Gamble': 3,
      'Docklands Pass': 1, 'Pennyshaver': 1,
      'Cleaver': 2, 'Carmen': 2, 'Unity': 2, 'Mayfly': 2,
      'Red Team': 1, 'Telework Contract': 2, 'Smartware Distributor': 2, 'Verbal Plasticity': 1,
    },
  },
];

/**
 * Beta's deck picker lists the whole Standard and Startup pools, the decks the AI test games play, then one
 * deck for each identity the Standard pool doesn't cover (none for Méliès U: its deck is the Startup pool's
 * su-reflections-on-the-past), so every identity can be tested. Those are human-built
 * NetrunnerDB lists (tournament results, then the most-liked lists fully playable with our sets);
 * The Syndicate and The Catalyst only have their official starters. betaDefaultDecks sorts them.
 * Other test decks stay importable with Bulk import.
 */
export const BETA_OTHER_DECK_IDS: string[] = [
  // Corp
  'syndicate-starter',
  'nrdb-nightmare-of-the-moon', // Poétrï Luxury Brands
  'nrdb-brasilia-df', // Thunderbolt Armaments
  'nrdb-honest-pt', // PT Untaian
  'nrdb-lizard-enforcement', // A Teia
  'nrdb-dark-fate-but-its', // Synapse Global
  'nrdb-pride-final', // Editorial Division
  'nrdb-big-hands', // Epiphany Analytica (Steal a Stoke's IP Enforcement loop was too hard for the AI)
  'nrdb-improved-handgun', // BANGUN
  'nrdb-standard-corp-mundial-2026', // The Zwicky Group
  'nrdb-absolution-is-denied-for', // Issuaq Adaptics (Parhelion)
  'nrdb-hmrc-cordon', // Pravdivost Consulting (Midnight Sun)
  'nrdb-purple-snake-fa-mirrormorph', // MirrorMorph: Endless Iteration (Downfall)
  'nrdb-only-hyoubu', // Hyoubu Institute (Downfall)
  'nrdb-live-service', // GameNET (Uprising)
  'nrdb-gimme-that-pin', // Ampère (Parhelion)
  // Runner
  'catalyst-starter',
  'nrdb-new-bananas', // Ryō "Phoenix" Ōno
  'nrdb-crash-box', // Topan
  'nrdb-tranq-deck', // Barry "Baz" Wong
  'nrdb-dewi-and-the-drones', // Dewi Subrotoputri
  'nrdb-hiram-made-me-want', // Hiram "0mission" Svensson
  'nrdb-florian-sable', // Nyusha "Sable" Sintashta (Midnight Sun)
  'nrdb-powercharges', // Captain Padma Isbister (Midnight Sun)
  'nrdb-real-reg-crim', // Az McCaffrey (Downfall)
  'nrdb-just-touch-cards', // Lat (Downfall)
  'nrdb-vampire', // Hoshiko Shiro (Uprising)
  'nrdb-learning-to-adapt', // Nova Initiumia (Parhelion)
];

const codeByTitle = new Map(ALL_CARDS.map(c => [c.title, c.code]));

function codeOf(title: string): string {
  const code = codeByTitle.get(title);
  if (!code) throw new Error(`Unknown card title in decklist: ${title}`);
  return code;
}

/** Picker order of the factions: neutral last. */
const FACTION_ORDER = ['haas-bioroid', 'jinteki', 'nbn', 'weyland-consortium', 'anarch', 'criminal', 'shaper'];

/** The format of the test pool a deck belongs to, the decks the AI test games play (Standard ids alone start with `std-`, Startup ids with `su-`), or null. */
export function testPoolOf(deck: DeckList): 'standard' | 'startup' | null {
  return deck.id.startsWith('std-') ? 'standard' : deck.id.startsWith('su-') ? 'startup' : null;
}

const markHeldBack = (pool: DeckList[], heldBack: string[]): DeckList[] => pool.map(d => (heldBack.includes(d.id) ? { ...d, name: `[Held back] ${d.name}` } : d));

/**
 * Beta's picker decks: Corp then Runner, each side's starter first, then by faction and identity title
 * (an identity's decks sit together). A function, so main builds (which never call it) drop the test decks.
 */
export function betaDefaultDecks(): DeckList[] {
  const others = [...STARTER_DECKS, ...NSG_SAMPLE_DECKS, ...NRDB_TEST_DECKS, ...IDENTITY_TEST_DECKS];
  const decks = [
    ...markHeldBack(STANDARD_POOL_DECKS, STANDARD_HELD_BACK),
    ...markHeldBack(STARTUP_POOL_DECKS, STARTUP_HELD_BACK),
    ...BETA_OTHER_DECK_IDS.map(id => {
      const deck = others.find(d => d.id === id);
      if (!deck) throw new Error(`Unknown beta deck ${id}`);
      return deck;
    }),
  ];
  const rank = (deck: DeckList) => {
    if (deck.source === 'official starter') return -1;
    const i = FACTION_ORDER.indexOf(getCardDefinition(codeOf(deck.identity)).faction_code);
    return i < 0 ? FACTION_ORDER.length : i;
  };
  return decks.sort((a, b) => a.side.localeCompare(b.side) || rank(a) - rank(b) || a.identity.localeCompare(b.identity));
}

/** The decks the picker lists: the starters, or betaDefaultDecks in beta builds. */
export const DECKS: DeckList[] = __ALL_DECKS__ ? betaDefaultDecks() : STARTER_DECKS;

/** The side a deck plays: its identity card's side, whatever the list's `side` field says. */
export function identitySide(deck: DeckList): SideCode {
  return getCardDefinition(codeOf(deck.identity)).side_code;
}

/** A built-in deck, or one of `extra` (the player's custom decks). */
export function getDeck(id: string, extra: DeckList[] = []): DeckList {
  const deck = [...DECKS, ...extra].find(d => d.id === id);
  if (!deck) throw new Error(`Unknown deck ${id}`);
  return deck;
}

/** The identity code and the card codes (one entry per copy) of a decklist. */
export function deckCodes(deck: DeckList): DeckSpec {
  return {
    format: deck.format,
    identity: codeOf(deck.identity),
    cards: Object.entries(deck.cards).flatMap(([title, n]) => Array<string>(n).fill(codeOf(title))),
  };
}

/** Decks the Random deck button can pick for a side: legal, and not one of the starter decks. */
export function randomDeckPool(decks: DeckList[], side: SideCode): DeckList[] {
  return decks.filter(d => {
    if (d.side !== side || d.source === 'official starter') return false;
    try {
      return validateDeck(deckCodes(d)).length === 0;
    } catch {
      return false;
    }
  });
}

/** A random deck from the pool, avoiding `currentId` when there is anything else to pick. */
export function pickRandomDeck(
  decks: DeckList[],
  side: SideCode,
  currentId: string,
  random: () => number = Math.random,
): DeckList | null {
  const pool = randomDeckPool(decks, side);
  const others = pool.filter(d => d.id !== currentId);
  const choices = others.length > 0 ? others : pool;
  return choices.length > 0 ? choices[Math.floor(random() * choices.length)] : null;
}

export const DEFAULT_CORP_DECK = 'syndicate-starter';
export const DEFAULT_RUNNER_DECK = 'catalyst-starter';

/** Game setup for two decklists (built-in deck ids, or the decks themselves). */
export function deckGameSetup(seed: number, corpDeck: string | DeckList, runnerDeck: string | DeckList): GameSetup {
  const corp = deckCodes(typeof corpDeck === 'string' ? getDeck(corpDeck) : corpDeck);
  const runner = deckCodes(typeof runnerDeck === 'string' ? getDeck(runnerDeck) : runnerDeck);
  return { seed, corpIdentity: corp.identity, corpDeck: corp.cards, runnerIdentity: runner.identity, runnerDeck: runner.cards };
}
