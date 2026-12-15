import type { SideCode } from '../core';
import { withDiagnostics } from './diagnostics';

/**
 * What one ask of the computer cost, for the beta timing readout (src/beta/aiTiming.ts). Measurement only: the ask runs
 * inside a fresh diagnostics sink, which no decision reads (diagnostics.ts), so the move is the same as without it.
 */
export interface AskTiming {
  /** ms of the agent call itself (the board's round trip minus this is the copy to the worker and the queue). */
  thinkMs: number;
  /** ms inside the look-ahead decisions rooted at this ask (turnPlanner.ts onWork), summed. */
  lookMs: number;
  /** Their work, in turnPlanner.ts decisionWork's unit, summed. */
  work: number;
  /** Lines the deciding side compared at its root look-ahead decision (the last of its onCandidates; 0: no look-ahead). */
  lines: number;
  /** Reply samples played (onReplySamples lengths, summed). */
  samples: number;
  /** A look-ahead decision of this ask was stopped by the work cap. */
  capped: boolean;
}

/**
 * Runs one ask of `side`'s agent inside its own sink and returns the answer with what it cost. The app's boundary
 * (worker.ts, client.ts's in-place fallback), beta builds only; tests/codeHealth.test.ts allows this file the sink setup by name.
 */
export function timedAsk<T>(side: SideCode, ask: () => T): { result: T; timing: AskTiming } {
  return withDiagnostics(d => {
    const timing: AskTiming = { thinkMs: 0, lookMs: 0, work: 0, lines: 0, samples: 0, capped: false };
    // The asking side's own meters only (a planner of the other side nested in its samples, stage 0 arm O, reports its own)
    d.onWork = (work, capped, s, ms) => {
      if (s !== side) return;
      timing.work += work;
      timing.lookMs += ms;
      timing.capped ||= capped;
    };
    // A planner nested in the root decision reports first, so the root's is the deciding side's last
    d.onCandidates = (s, values) => {
      if (s === side) timing.lines = values.length;
    };
    d.onReplySamples = (values, s) => {
      if (s !== side) return;
      timing.samples += values.length;
    };
    const started = performance.now();
    const result = ask();
    timing.thinkMs = performance.now() - started;
    return { result, timing };
  });
}
