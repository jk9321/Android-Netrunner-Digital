/**
 * The wide plan's scorecard and rails for one game (netrunner-ai/approach-rethink-1223/wide-plan: the brief's scorecard,
 * round2-ruling.md), recorded by play.ts with ARGS scorecard=1. It only reads the boards before and after each action.
 * Counts at the end of a Corp turn (when the turn passes to the Runner):
 *   full        remotes with a card in the root and ice, at the end of Corp turns 3, 4 and 5 (null if the game ended first)
 *   seen6       Corp cards that were ever in HQ by turn 6 (the starting hand included)
 *   credit5     clicks spent on the basic credit in Corp turns 1-5, and turns5 those turns played
 *   secondIce   most ice beyond one a remote over the ends of Corp turns 1-10 (0 = never a second ice on a remote)
 *   cr0         Corp credits at the start of each Corp turn 1-10 (broke reads)
 *   corpTurns / runnerTurns, pts [Corp score, Runner score]
 *   unpaidAgenda / unpaidOther: Runner approaches to unrezzed ice the Corp could not pay to rez, with an agenda behind it
 *               (in that remote's root, or in HQ for an HQ run) or not
 *   decked      the Corp lost by drawing from an empty R&D
 */
import { GameAction, GameState, availableCredits, cardDef, rezCostOf } from '../../src/core';

const typeOf = (c: { cardCode: string }) => cardDef(c as never).type_code;

export function scorecardRecorder() {
  const seen = new Map<string, number>();
  const full: (number | null)[] = [null, null, null];
  const cr0: number[] = [];
  const approached = new Set<string>();
  let open: { turn: number } | null = null;
  let credit5 = 0,
    turns5 = 0,
    secondIce = 0,
    corpTurns = 0,
    runnerTurns = 0,
    unpaidAgenda = 0,
    unpaidOther = 0;
  return {
    step(a: GameState, act: GameAction, b: GameState) {
      for (const c of b.corp.hq) if (!seen.has(c.instanceId)) seen.set(c.instanceId, b.turnNumber);
      if (a.activePlayer === 'corp' && !open && a.phase === 'corp_turn') {
        open = { turn: a.turnNumber };
        corpTurns++;
        if (a.turnNumber <= 5) turns5++;
        if (a.turnNumber <= 10) cr0.push(a.corp.credits);
      }
      if (open && act.player === 'corp' && act.type === 'GAIN_CREDIT' && open.turn <= 5) {
        const spent = a.activePlayer === b.activePlayer ? Math.max(0, a.corp.clicks - b.corp.clicks) : a.corp.clicks;
        credit5 += spent;
      }
      const run = a.activeRun;
      if (run?.phase === 'approach_ice' && run.icePosition !== null && !run.positionEmpty) {
        const server = a.corp.servers[run.server];
        const ice = server?.ice[run.icePosition];
        const key = `${a.turnNumber}|${a.runsThisTurn.length}|${run.server}|${run.icePosition}`;
        if (ice && !ice.isRezzed && !approached.has(key)) {
          approached.add(key);
          if (rezCostOf(a, ice) > availableCredits(a, 'corp', { kind: 'rez', card: ice })) {
            const behind = server.isRemote ? server.root.some(c => typeOf(c) === 'agenda') : run.server === 'hq' && a.corp.hq.some(c => typeOf(c) === 'agenda');
            if (behind) unpaidAgenda++;
            else unpaidOther++;
          }
        }
      }
      if (a.activePlayer === 'corp' && b.activePlayer === 'runner') {
        runnerTurns++;
        if (open) {
          const remotes = Object.values(b.corp.servers).filter(v => v.isRemote);
          const iced = remotes.filter(v => v.ice.length > 0);
          if (open.turn >= 3 && open.turn <= 5) full[open.turn - 3] = iced.filter(v => v.root.length > 0).length;
          if (open.turn <= 10) secondIce = Math.max(secondIce, iced.reduce((n, v) => n + v.ice.length - 1, 0));
          open = null;
        }
      }
    },
    result(s: GameState) {
      return {
        full,
        seen6: [...seen.values()].filter(t => t <= 6).length,
        credit5,
        turns5,
        secondIce,
        cr0,
        corpTurns,
        runnerTurns,
        pts: [s.corp.score, s.runner.score],
        unpaidAgenda,
        unpaidOther,
        decked: /decked/.test(s.winReason ?? '') ? 1 : 0,
      };
    },
  };
}
