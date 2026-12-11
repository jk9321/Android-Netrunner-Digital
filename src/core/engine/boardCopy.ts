import { GameState } from '../types/state';

/**
 * A deep copy of plain game data (objects, arrays, primitives), about twice as fast as structuredClone, which was a
 * quarter of AI self-play time. Expects plain data only: no Maps, Sets, Dates or cycles, and shared sub-objects come out
 * as separate copies (the log and the signals, whose entries are shared, are copied separately).
 */
function copyPlain(v: unknown): unknown {
  if (typeof v !== 'object' || v === null) return v;
  if (Array.isArray(v)) { const n = v.length; const out = new Array(n); for (let i = 0; i < n; i++) out[i] = copyPlain(v[i]); return out; }
  const out: Record<string, unknown> = {};
  for (const k in v as Record<string, unknown>) out[k] = copyPlain((v as Record<string, unknown>)[k]);
  return out;
}

/**
 * A copy of a board that can be changed without touching `state`: everything is copied except the log entries and the
 * signals, which are frozen when made (addLog, emitSignal) and never changed, so the copy gets new arrays holding the
 * same entries (the log is most of the state late in a game). executeAction's copy, and every trial or edited copy of
 * a board (a declared action's trial, a trigger tried on a copy, the AI's edited boards): one copy, so a trial sees
 * the board exactly as the real run does.
 */
export function copyBoard(state: GameState): GameState {
  const { log, signals, ...rest } = state;
  return { ...(copyPlain(rest) as typeof rest), log: log.slice(), ...(signals && { signals: signals.slice() }) };
}
