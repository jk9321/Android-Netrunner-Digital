import { SideCode } from '../core';
import { DECKS, DEFAULT_CORP_DECK, DEFAULT_RUNNER_DECK } from '../data/decks';
import { loadCustomDecks } from '../data/customDecks';
import { GameConfig, SavedGame, loadSavedGame } from './savedGame';
import { readStorage } from './storage';
import { ViewMode } from './viewer';

export const VIEW_MODE_KEY = 'netrunner.viewMode';

/** The view mode last used in a two-player game (pass and play when none was saved). */
function savedViewMode(): ViewMode {
  const v = readStorage(VIEW_MODE_KEY);
  if (v === 'open' || v === 'hotseat' || v === 'corp' || v === 'runner') return v;
  return 'hotseat';
}

/**
 * Whose view a game opens in. Against the computer, the person's own side. A new two-player game
 * opens in pass and play, which hides each side's secret cards from the other (the menu choice is
 * called "Pass and play"; issue #74: it used to open on the last mode used, Open table by default,
 * so the Runner saw the Corp's facedown cards). Open table stays one tap away in the game menu.
 * A resumed two-player game keeps the mode last used.
 */
export function startViewMode(ai: SideCode | null | undefined, resuming: boolean): ViewMode {
  if (ai === 'corp') return 'runner';
  if (ai === 'runner') return 'corp';
  return resuming ? savedViewMode() : 'hotseat';
}

export function randomSeed(): number {
  return crypto.getRandomValues(new Uint32Array(1))[0];
}

/**
 * `?seed=123&corp=<deck id>&runner=<deck id>` starts that exact game (to
 * replay a deal), and `&ai=corp` or `&ai=runner` hands one side to the
 * computer; without a seed the app opens on the deck picker.
 */
function configFromUrl(): GameConfig | null {
  const params = new URLSearchParams(window.location.search);
  const seed = Number(params.get('seed'));
  if (!Number.isInteger(seed) || seed <= 0) return null;
  const decks = [...DECKS, ...loadCustomDecks()];
  const find = (id: string | null, side: SideCode, fallback: string) =>
    decks.find(d => d.id === id && d.side === side) ?? decks.find(d => d.id === fallback)!;
  return {
    seed,
    corpDeck: find(params.get('corp'), 'corp', DEFAULT_CORP_DECK),
    runnerDeck: find(params.get('runner'), 'runner', DEFAULT_RUNNER_DECK),
    ai: params.get('ai') === 'corp' || params.get('ai') === 'runner' ? (params.get('ai') as SideCode) : null,
    // Normal is the only level (Hard was deleted), so `&difficulty=hard` opens as Normal
    difficulty: 'normal',
  };
}

/**
 * The game to open on: a `?seed=` link, or else the game in progress before
 * the page reloaded. A saved game resumes a link only if it is that same deal.
 */
export function startingGame(): { config: GameConfig | null; saved: SavedGame | null } {
  const fromUrl = configFromUrl();
  const saved = loadSavedGame();
  if (fromUrl) {
    const same =
      saved &&
      saved.config.seed === fromUrl.seed &&
      saved.config.corpDeck.id === fromUrl.corpDeck.id &&
      saved.config.runnerDeck.id === fromUrl.runnerDeck.id &&
      saved.config.ai === fromUrl.ai;
    return { config: fromUrl, saved: same ? saved : null };
  }
  return { config: saved?.config ?? null, saved };
}
