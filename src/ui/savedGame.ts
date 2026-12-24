import { GameAction, GameState, SideCode, ViewIds } from '../core';
import type { Difficulty } from '../ai';
import type { DeckList } from '../data/decks';
import { readStorageJson, removeStorage, writeStorageJson } from './storage';

/**
 * The game in progress, saved in this browser's localStorage after every
 * move so that a page reload resumes it. Browsers reload background tabs
 * on their own (Chrome's Memory Saver discards idle tabs, and the Vite dev
 * server reloads the page when it reconnects), which used to drop the
 * player back on the deck picker. Storage can be missing or full, so every
 * access is guarded: the game then simply isn't saved.
 */

const STORAGE_KEY = 'netrunner.savedGame.v1';
const FINISHED_KEY = 'netrunner.finishedGame.v1';

/**
 * Bump this whenever GameState (or SavedTable) changes shape in a way an
 * older save can't be loaded into. Saves with another version are dropped
 * rather than resumed into a game the new code can't draw.
 */
export const SAVE_VERSION = 3;
/** Older versions still read: 2 (before the run/turn flags, 2026-12-02) is brought to today's shape when the table opens it (TableCore runs migrateState). */
const READABLE_VERSIONS = [2, SAVE_VERSION];

export interface GameConfig {
  seed: number;
  corpDeck: DeckList;
  runnerDeck: DeckList;
  /** The side the computer plays, or null for two people. */
  ai: SideCode | null;
  difficulty: Difficulty;
}

/** A card the Runner accessed in the latest run, as one viewer saw it; no code: the viewer may not see it (an R&D access seen by the Corp, rules 7.1.2). */
export interface AccessedCard {
  code?: string;
}

/** Table state outside the engine that a resumed game should keep. */
export interface SavedTable {
  runSerial: number;
  passedRezWindows: string[];
  hotseatSide: SideCode;
  /** The latest run's accesses as each viewer saw them (their own view's log). */
  accessed: Record<SideCode | 'both', AccessedCard[]>;
  /** Each side's viewer ids (core/view.ts), so a resumed game keeps the ids its views were built with. */
  ids: Record<SideCode, ViewIds>;
  /** Every move of the game so far, both sides', in order (missing in games saved before 2026-11-05). */
  moves?: GameAction[];
  /** The stops the game started with (moves replay from them). */
  startStops?: GameState['stops'];
}

export interface SavedGame {
  version: number;
  config: GameConfig;
  state: GameState;
  table: SavedTable;
}

function isSavedGame(value: unknown): value is SavedGame {
  const s = value as SavedGame;
  return (
    !!s &&
    READABLE_VERSIONS.includes(s.version) &&
    !!s.config &&
    Number.isInteger(s.config.seed) &&
    !!s.config.corpDeck &&
    !!s.config.runnerDeck &&
    !!s.state &&
    !!s.state.corp &&
    !!s.state.runner &&
    !!s.state.rng &&
    !!s.table &&
    Array.isArray(s.table.passedRezWindows) &&
    !!s.table.ids &&
    !!s.table.accessed
  );
}

export function loadSavedGame(): SavedGame | null {
  const parsed = readStorageJson<unknown>(STORAGE_KEY);
  if (!isSavedGame(parsed) || parsed.state.winner) return null;
  // Normal is the only level (Hard was deleted): a game saved on Hard resumes as Normal
  return parsed.config.difficulty === 'normal' ? parsed : { ...parsed, config: { ...parsed.config, difficulty: 'normal' } };
}

/** Returns false when the browser would not store the game. */
export function saveGame(game: Omit<SavedGame, 'version'>): boolean {
  return writeStorageJson(STORAGE_KEY, { version: SAVE_VERSION, ...game });
}

export function clearSavedGame(): void {
  removeStorage(STORAGE_KEY);
}

/** How many finished games wait to be submitted; a long game is about 150 KB of the browser's 5 MB. */
const FINISHED_KEPT = 3;

/**
 * The last finished games (beta builds), newest first, kept so a reload or a new game can't lose
 * them before they are submitted as playtest games. Submitting or dismissing one removes it; past
 * FINISHED_KEPT the oldest goes. When the browser won't store them all, the oldest go first;
 * false when it won't store even this one.
 */
export function saveFinishedGame(game: Omit<SavedGame, 'version'>): boolean {
  const others = loadFinishedGames().filter(g => g.config.seed !== game.config.seed);
  const kept = [{ version: SAVE_VERSION, ...game }, ...others].slice(0, FINISHED_KEPT);
  while (kept.length > 0) {
    if (writeStorageJson(FINISHED_KEY, kept)) return true;
    kept.pop();
  }
  return false;
}

export function loadFinishedGames(): SavedGame[] {
  const parsed = readStorageJson<unknown>(FINISHED_KEY);
  // A single game: stored by the first build that kept one
  return (Array.isArray(parsed) ? parsed : [parsed]).filter(isSavedGame).filter(g => g.state.winner);
}

export function clearFinishedGame(seed: number): void {
  const rest = loadFinishedGames().filter(g => g.config.seed !== seed);
  if (rest.length > 0) writeStorageJson(FINISHED_KEY, rest);
  else removeStorage(FINISHED_KEY);
}
