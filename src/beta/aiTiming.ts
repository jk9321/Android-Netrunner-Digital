import { useSyncExternalStore } from 'react';
import type { GameState, SideCode } from '../core';

/**
 * Beta-only AI timing readout (level-up step 1, M0's owed item: ms per decision on a real PC and a phone; red team F6).
 * Each computer decision in a local game is recorded here: which side, what it was asked, the turn, and how long the
 * board waited for the answer. Read only by the AiTimingPanel; nothing the AI decides reads it, and the AI is asked
 * exactly as before. Kept in localStorage (a phone may reload the tab) and copied out as text for Jeff to paste back.
 */

/** What the computer was asked: a main-phase move, a prompt or choice, a rez window, or the Runner's off-turn window. */
export type AiQuestion = 'main' | 'prompt' | 'rez' | 'offturn';

export interface AiTimingRow {
  /** Index into the session's games. */
  game: number;
  side: SideCode;
  q: AiQuestion;
  turn: number;
  /** Clicks the deciding side had left. */
  clicks: number;
  /** ms from the ask to the answer, worker round trip included: the time the board waited. */
  ms: number;
}

export interface AiTimingGame {
  seed: number;
  aiSide: SideCode;
  corp: string;
  runner: string;
  difficulty: string;
  started: string;
}

export interface AiTimingSession {
  games: AiTimingGame[];
  rows: AiTimingRow[];
}

const KEY = 'nr-ai-timing-v1';
/** Rows kept: a long game is about 300 decisions, so this is several games; the oldest go first. */
const MAX_ROWS = 4000;

let session: AiTimingSession = load();
const listeners = new Set<() => void>();
let saveTimer: ReturnType<typeof setTimeout> | undefined;

function load(): AiTimingSession {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null;
    const parsed = raw ? (JSON.parse(raw) as AiTimingSession) : null;
    if (parsed && Array.isArray(parsed.games) && Array.isArray(parsed.rows)) return parsed;
  } catch {
    // A bad or full store starts a fresh session
  }
  return { games: [], rows: [] };
}

function changed(next: AiTimingSession): void {
  session = next;
  for (const l of listeners) l();
  // Written at most every 2 s, so a burst of quick answers costs one write
  saveTimer ??= setTimeout(() => {
    saveTimer = undefined;
    try {
      localStorage.setItem(KEY, JSON.stringify(session));
    } catch {
      // Storage full or blocked: the readout still works for this page
    }
  }, 2000);
}

/** The game a decision belongs to: the last one if it is the same deal, else a new entry. */
function gameIndex(game: Omit<AiTimingGame, 'started'>): { games: AiTimingGame[]; index: number } {
  const last = session.games.length - 1;
  const g = session.games[last];
  if (g && g.seed === game.seed && g.aiSide === game.aiSide && g.corp === game.corp && g.runner === game.runner) return { games: session.games, index: last };
  return { games: [...session.games, { ...game, started: new Date().toISOString() }], index: last + 1 };
}

/** Records one answered decision (useGameController, local games against the computer, beta builds). */
export function recordAiTiming(game: Omit<AiTimingGame, 'started'>, state: GameState, side: SideCode, q: Exclude<AiQuestion, 'prompt'>, ms: number): void {
  const { games, index } = gameIndex(game);
  const question: AiQuestion = q === 'main' && state.pendingPrompts.length > 0 ? 'prompt' : q;
  const row: AiTimingRow = { game: index, side, q: question, turn: state.turnNumber, clicks: state[side].clicks, ms: Math.round(ms) };
  const rows = session.rows.length >= MAX_ROWS ? session.rows.slice(session.rows.length - MAX_ROWS + 1) : session.rows;
  changed({ games, rows: [...rows, row] });
}

export function clearAiTiming(): void {
  changed({ games: [], rows: [] });
}

export function useAiTiming(): AiTimingSession {
  return useSyncExternalStore(
    l => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => session,
  );
}

export interface AiTimingStats {
  n: number;
  total: number;
  mean: number;
  median: number;
  p90: number;
  max: number;
  over5s: number;
}

/** Summary of a list of ms values (empty list: all zero). */
export function timingStats(ms: number[]): AiTimingStats {
  const s = [...ms].sort((a, b) => a - b);
  const n = s.length;
  const total = s.reduce((a, v) => a + v, 0);
  const at = (p: number) => (n ? s[Math.min(n - 1, Math.floor(p * n))] : 0);
  return { n, total, mean: n ? total / n : 0, median: at(0.5), p90: at(0.9), max: n ? s[n - 1] : 0, over5s: s.filter(v => v > 5000).length };
}

/** The device the numbers came from, for the export header. */
function device(): Record<string, unknown> {
  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { deviceMemory?: number }) : undefined;
  return {
    userAgent: nav?.userAgent,
    cores: nav?.hardwareConcurrency,
    memoryGB: nav?.deviceMemory,
    screen: typeof screen !== 'undefined' ? `${screen.width}x${screen.height}@${window.devicePixelRatio}` : undefined,
    touch: typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches,
  };
}

/**
 * The session as text to paste back: a header line of JSON (build, device, games), then one tab-separated line per
 * decision under a column line, so a reader or a script can split it without a JSON parser.
 */
export function exportAiTiming(s: AiTimingSession = session): string {
  const header = { kind: 'ai-timing', version: 1, build: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev', exported: new Date().toISOString(), device: device(), games: s.games };
  const cols = ['game', 'side', 'q', 'turn', 'clicks', 'ms'] as const;
  return [JSON.stringify(header), cols.join('\t'), ...s.rows.map(r => cols.map(c => r[c]).join('\t'))].join('\n');
}
