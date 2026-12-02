import { useEffect, useRef, useState } from 'react';
import { GameAction, GameState, LogEntry, SideCode, isHidden } from '../core';
import { runDestination } from '../core/engine/priority';
import type { AccessedCard } from './savedGame';
import type { Seat } from './seatLegality';
import { ShownFate } from './components/CardFates';
import { cardFates } from './cardFates';

/**
 * What the local game controller (useGameController) and the online one
 * (useOnlineController) share: the accessed-cards panel, the brief showings
 * of stolen, scored and trashed cards, the selection across moves, and the
 * automatic answers sent on the person's behalf. Everything here works on
 * one viewer's before-and-after reconstructions, so nothing hidden from
 * that viewer shows.
 */

/** How long a stolen, scored or trashed card stays in the middle of the table. */
export const FATE_SHOW_MS = 1300;

/** Accesses in a viewer's log since the last move (an access they may not see has no code). */
export function newAccesses(prev: GameState, next: GameState): AccessedCard[] {
  const seen = new Set(prev.log.map(e => e.id));
  return next.log
    .filter((e: LogEntry) => !seen.has(e.id) && e.event === 'access')
    .map(e => (e.cardCode ? { code: e.cardCode } : {}));
}

/** The accessed-cards panel after a move: a new run starts it afresh; null when nothing changed. */
export function nextAccessed(cur: AccessedCard[], prev: GameState, next: GameState): AccessedCard[] | null {
  const runStarted = !prev.activeRun && !!next.activeRun;
  const found = newAccesses(prev, next);
  if (!runStarted && found.length === 0) return null;
  return [...(runStarted ? [] : cur), ...found];
}

/**
 * Keep the selected card across actions that leave it in hand (gaining
 * credits, drawing), so the player can afford it and then play it; drop it
 * once it leaves hand or the turn passes.
 */
export function nextSelection(id: string | null, prev: GameState, next: GameState): string | null {
  if (!id || next.turnNumber !== prev.turnNumber || next.activePlayer !== prev.activePlayer) return null;
  return [...next.corp.hq, ...next.runner.grip].some(c => c.instanceId === id) ? id : null;
}

/** Cards just stolen, scored or trashed, each shown briefly on its own timer. */
export function useCardFates() {
  const [fates, setFates] = useState<ShownFate[]>([]);
  // Timers that end each showing, cleared if the game is left
  const timersRef = useRef(new Set<number>());

  const showFates = (prev: GameState, next: GameState) => {
    const found = cardFates(prev, next);
    if (found.length === 0) return;
    const stamp = Date.now();
    const shown = found.map((f, i) => ({ ...f, key: `${f.card.instanceId}-${stamp}-${i}`, canSee: !isHidden(f.card) }));
    setFates(cur => [...cur, ...shown]);
    // Not cleared on the next change: each showing ends on its own timer
    const timer = window.setTimeout(() => {
      timersRef.current.delete(timer);
      const keys = new Set(shown.map(f => f.key));
      setFates(cur => cur.filter(f => !keys.has(f.key)));
    }, FATE_SHOW_MS);
    timersRef.current.add(timer);
  };

  const clearFates = () => {
    setFates([]);
    timersRef.current.forEach(t => window.clearTimeout(t));
    timersRef.current.clear();
  };

  useEffect(() => {
    const timers = timersRef.current;
    return () => timers.forEach(t => window.clearTimeout(t));
  }, []);

  return { fates, showFates, clearFates };
}

/**
 * Before the Corp's turn begins the person stops only if they can rez,
 * score or use something: with START_TURN the only move, it is sent for them.
 */
export function autoStartTurn(corp: Seat): GameAction | null {
  const s = corp.state;
  if (s.pendingPrompts.length > 0 || s.turnStep?.kind !== 'corp_turn_start') return null;
  return corp.legal.length > 0 && corp.legal.every(a => a.type === 'START_TURN') ? { type: 'START_TURN', player: 'corp' } : null;
}

/**
 * During a run the person's Runner stops only where they have a choice (with
 * auto-skip): approaching ice or the server, or the run's other windows, is
 * skipped when Continue is the only move. The caller checks the stops (not
 * at ALL) and that the Runner is the person's to play.
 */
export function autoContinueRun(runner: Seat): GameAction | null {
  const s = runner.state;
  const run = s.activeRun;
  if (!run || s.pendingPrompts.length > 0) return null;
  if (run.phase === 'encounter_ice' || (run.phase === 'movement' && !s.priority)) return null;
  return runner.legal.length === 1 && runner.legal[0].type === 'CONTINUE_RUN' ? runner.legal[0] : null;
}

/**
 * On auto stops, after the person used something in a window that is not
 * their own move (rezzed the approached ice, rezzed a card in the attacked
 * server, used an ability), they keep priority (rules 9.2.4c, 9.2.7f) and
 * would have to click Pass. When nothing that window stopped them for is
 * left, the Pass is sent for them, judged as the engine's auto stop judges
 * the window (priority.ts autoStop): at the approached ice or the attacked
 * server, a paid ability or a card there still to rez; elsewhere, anything
 * left to rez, score or use (Jeff 2026-12-01). The caller checks the stops
 * (auto only, never ALL) and that the side is the person's to play.
 */
export function autoPassAfterOption(seat: Seat, side: SideCode): GameAction | null {
  const s = seat.state;
  const pw = s.priority;
  if (!pw || !pw.acted || pw.holder !== side || side === s.activePlayer || s.pendingPrompts.length > 0 || s.winner) return null;
  const legal = seat.legal.filter(a => a.player === side);
  const pass = legal.find(a => a.type === 'PASS' && !a.restOfRun);
  if (!pass) return null;
  const options = legal.filter(a => a.type === 'REZ_CARD' || a.type === 'SCORE_AGENDA' || a.type === 'USE_ABILITY');
  const run = s.activeRun;
  let left = options;
  if (run && (pw.step === 'approach_ice' || pw.step === 'approach_server')) {
    const server = s.corp.servers[pw.step === 'approach_ice' ? run.server : runDestination(run)];
    const here = new Set(
      pw.step === 'approach_ice'
        ? [run.icePosition !== null && !run.positionEmpty ? server?.ice[run.icePosition]?.instanceId : undefined]
        : (server?.root ?? []).map(c => c.instanceId),
    );
    left = options.filter(a => a.type === 'USE_ABILITY' || (a.type === 'REZ_CARD' && here.has(a.cardInstanceId)));
  }
  return left.length === 0 ? pass : null;
}
