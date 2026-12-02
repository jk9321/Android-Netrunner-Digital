import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameAction, GameState, actingSide, createInitialGameState, currentStep, executeAction, findCardAnywhere, getLegalActions, wantsStop } from '../src/core';
import { LocalTable } from '../src/ui/table';
import { autoPassAfterOption } from '../src/ui/controllerShared';
import { runDestination } from '../src/core/engine/priority';
import { deckGameSetup } from '../src/data/decks';
import { createAgent } from '../src/ai';
import { Agent } from '../src/ai/agent';
import { GameRunner, rezCandidates } from '../src/ai/playout';
import { RunFlag, runFlag, clearRunFlag } from '../src/core/engine/flags';

/**
 * F158 (GitHub issue #82; brief netrunner-ai/untangle/briefs/small-f158-f165.md rev 1, red team
 * adversarial/2026-12-02-small-f158-f165/findings.md S1-S4). Jeff's game: the Runner plays Maintenance Access ("Run
 * Archives. When you would approach Archives (after passing all ice), instead change the attacked server to HQ and
 * approach HQ.") with an agenda in HQ and AMAZE Amusements unrezzed in HQ's root; the Corp AI never rezzed AMAZE.
 *
 * Rules (CR v26.03): 6.9.4e "A paid ability window occurs, in which players may use paid abilities and the Corp may rez
 * non-ice cards. (P) (R)"; 6.9.4g "The Runner approaches the attacked server." Maintenance Access changes the attacked
 * server at 6.9.4g ("when you would approach"), and 6.1.2d: "A few abilities change the attacked server directly,
 * without referring to the Runner's position. These abilities do not change the current timing step of the run." So no
 * window opens at HQ: 6.9.4e, with the attacked server still Archives, is the Corp's last chance to rez AMAZE before the
 * Runner breaches HQ (6.9.5b). The engine's 'approach_server' priority window is that 6.9.4e window.
 *
 * The cause was two reads of the attacked server where the server the run will breach was meant: the computer's stop
 * (core wantsStop, 'ai' level: Archives' root is empty, so the Corp was never asked) and the rez pricing (decideRez:
 * Archives' importance). Both now read runDestination. The pins step the real path (GameRunner: wantsStop, then
 * rezCandidates, then the Normal Corp's chooseRez), not chooseRez alone (red team S4).
 */

interface Saved {
  config: { seed: number; corpDeck: never; runnerDeck: never };
  startStops?: GameState['stops'];
  moves: GameAction[];
}
const saved: Saved = JSON.parse(readFileSync(new URL('./fixtures/bug-report-82-maintenance-access.json', import.meta.url), 'utf8'));
const MAINTENANCE_ACCESS = '35016';
const AMAZE = '30058';
const PLAY_AT = 77;

/** Issue #82's game replayed by the engine up to (not including) move `at`. */
function replayTo(at: number): GameState {
  let s = createInitialGameState(deckGameSetup(saved.config.seed, saved.config.corpDeck, saved.config.runnerDeck));
  if (saved.startStops) s = { ...s, stops: saved.startStops };
  for (let i = 0; i < at; i++) s = executeAction(s, saved.moves[i]);
  return s;
}

/** A Runner that only carries the run on (no ice on Archives: it continues to the server). */
const carryOn: Agent = {
  side: 'runner',
  chooseAction(state) {
    const acts = getLegalActions(state, 'runner');
    return acts.find(a => a.type === 'CONTINUE_RUN') ?? acts.find(a => a.type === 'PASS') ?? acts[0];
  },
};

interface Window {
  /** The board when the Corp held the approach_server window (before its decision). */
  board: GameState;
  asked: boolean;
  choice: GameAction | null;
}

/** Steps the run from `state` (the run event just played) through the real step path until the Runner approaches the server. */
function stepRun(state: GameState): { end: GameState; window: Window | null } {
  const g = new GameRunner(state, { corp: createAgent('corp', 'normal'), runner: carryOn });
  let window: Window | null = null;
  for (let k = 0; k < 40 && g.state.activeRun && !g.state.activeRun.serverApproached; k++) {
    const before = g.state;
    const w = before.priority;
    const corpWindow = !!w && w.holder === 'corp' && w.step === 'approach_server' && before.pendingPrompts.length === 0;
    if (!g.step()) break;
    // The first time the Corp holds the window (after a rez it holds it again, 'acted', and passes)
    if (corpWindow && !window) window = { board: before, asked: wantsStop(before, 'corp', w!), choice: g.last?.type === 'PASS' ? null : (g.last ?? null) };
  }
  return { end: g.state, window };
}

const amazeIn = (s: GameState) => s.corp.servers.hq.root.find(c => c.cardCode === AMAZE);

describe('F158: a redirected run (Maintenance Access) offers and prices the destination root (issue #82)', () => {
  it('setup: the replayed board is issue #82\'s (Maintenance Access next, AMAZE unrezzed in HQ, an agenda in HQ, Archives bare)', () => {
    const s = replayTo(PLAY_AT);
    const move = saved.moves[PLAY_AT] as { cardInstanceId?: string };
    expect(findCardAnywhere(s, move.cardInstanceId!)?.cardCode).toBe(MAINTENANCE_ACCESS);
    expect(amazeIn(s)?.isRezzed).toBe(false);
    expect(s.corp.hq.some(c => c.cardCode === '30067')).toBe(true); // Offworld Office, the agenda the Runner stole
    expect(s.corp.servers.archives.ice.length).toBe(0);
    expect(s.corp.servers.archives.root.length).toBe(0);
    expect(s.stops?.corp).toBe('ai');
  });

  it('the Corp is asked at 6.9.4e (still attacking Archives) and rezzes AMAZE before the redirect', () => {
    const s = executeAction(replayTo(PLAY_AT), saved.moves[PLAY_AT]);
    expect(runFlag(s, RunFlag.redirectToHq)).toBe(1);
    const { end, window } = stepRun(s);
    expect(window).not.toBeNull();
    // The window is before 6.9.4g: the attacked server is still Archives, the redirect still pending
    expect(window!.board.activeRun?.server).toBe('archives');
    expect(runFlag(window!.board, RunFlag.redirectToHq)).toBe(1);
    expect(runDestination(window!.board.activeRun!)).toBe('hq');
    expect(window!.asked).toBe(true);
    expect(rezCandidates(window!.board, 'approach_server').map(c => c.cardCode)).toEqual([AMAZE]);
    expect(window!.choice).toMatchObject({ type: 'REZ_CARD', cardInstanceId: amazeIn(s)!.instanceId });
    // ... and the run then goes on to HQ with AMAZE rezzed (its "whenever a run on this server ends" now applies)
    expect(end.activeRun?.server).toBe('hq');
    expect(amazeIn(end)?.isRezzed).toBe(true);
  });

  it('equivalence twin: the decision equals the one on the same board attacking HQ directly', () => {
    // AMAZE is also rezzed on HQ with no agenda there (red team S4), so "rezzed" alone doesn't show the redirect was read;
    // the redirected window's decision must be the HQ window's, candidate for candidate
    const s = executeAction(replayTo(PLAY_AT), saved.moves[PLAY_AT]);
    const { window } = stepRun(s);
    const direct = structuredClone(window!.board);
    direct.activeRun!.server = 'hq';
    clearRunFlag(direct.activeRun!, RunFlag.redirectToHq);
    const redirected = structuredClone(window!.board);
    expect(wantsStop(direct, 'corp', direct.priority!)).toBe(true);
    expect(rezCandidates(direct, 'approach_server').map(c => c.instanceId)).toEqual(rezCandidates(redirected, 'approach_server').map(c => c.instanceId));
    const viaHq = createAgent('corp', 'normal').chooseRez!(direct, rezCandidates(direct, 'approach_server'));
    const viaRedirect = createAgent('corp', 'normal').chooseRez!(redirected, rezCandidates(redirected, 'approach_server'));
    expect(viaRedirect).toEqual(viaHq);
    expect(viaRedirect).toMatchObject({ type: 'REZ_CARD' });
  });

  it('no-redirect twin: the same window on a plain Archives run is unchanged (not asked, no candidate)', () => {
    const s = executeAction(replayTo(PLAY_AT), saved.moves[PLAY_AT]);
    const { window } = stepRun(s);
    const plain = structuredClone(window!.board);
    clearRunFlag(plain.activeRun!, RunFlag.redirectToHq);
    expect(runDestination(plain.activeRun!)).toBe('archives');
    expect(rezCandidates(plain, 'approach_server')).toEqual([]);
    // The Corp's only reason to stop would be a paid ability; this board has none
    expect(wantsStop(plain, 'corp', plain.priority!)).toBe(false);
  });

  it('runDestination reads only a pending Maintenance Access redirect at Archives (Baker is not read: F167)', () => {
    const base = executeAction(replayTo(PLAY_AT), saved.moves[PLAY_AT]).activeRun!;
    const run = (server: string, flags: Record<string, number>) => ({ ...base, server, runFlags: { ...base.runFlags, ...flags } });
    const clean = { ...base.runFlags };
    delete clean[RunFlag.redirectToHq];
    expect(runDestination(run('archives', { [RunFlag.redirectToHq]: 1 }))).toBe('hq');
    expect(runDestination({ ...base, server: 'archives', runFlags: clean })).toBe('archives');
    expect(runDestination(run('rd', { [RunFlag.redirectToHq]: 1 }))).toBe('rd');
    expect(runDestination({ ...base, server: 'archives', runFlags: { ...clean, [RunFlag.bakerRedirect]: 1 } })).toBe('archives');
  });

  it('a person on auto stops (sides swapped: the person is the Corp) is stopped at 6.9.4e for AMAZE and auto-passed after the rez', async () => {
    // Commit 2 (the person's stop): autoStop's approach_server set and autoPassAfterOption read runDestination, as the
    // computer's stop does (6.9.4e, 6.1.2d). An auto stop showing the Corp can afford a rez is the existing accepted tell.
    let s = replayTo(PLAY_AT);
    s = { ...s, stops: { corp: 'auto', runner: 'ai' } };
    s = executeAction(s, saved.moves[PLAY_AT]);
    for (let i = 0; i < 20 && !(currentStep(s) === 'approach_server' && actingSide(s) === 'corp'); i++) {
      expect(s.activeRun, 'the run reached the server without stopping the Corp').not.toBeNull();
      expect(s.activeRun!.serverApproached ?? false).toBe(false);
      const legal = getLegalActions(s, actingSide(s)!);
      s = executeAction(s, legal.find(a => a.type === 'CONTINUE_RUN') ?? legal.find(a => a.type === 'PASS')!);
    }
    expect(currentStep(s)).toBe('approach_server');
    expect(actingSide(s)).toBe('corp');
    expect(s.activeRun?.server).toBe('archives');
    expect(runFlag(s, RunFlag.redirectToHq)).toBe(1);
    const table = new LocalTable(s, null, { confirm: async () => true, alert: () => {} });
    const corp = table.seatFor('corp');
    expect(autoPassAfterOption(corp, 'corp')).toBeNull();
    // The seat's own view (its instance ids are the view's)
    const rez = corp.legal.find(a => a.type === 'REZ_CARD' && a.cardInstanceId === amazeIn(corp.state)!.instanceId)!;
    expect(rez).toBeDefined();
    await corp.act(rez);
    const after = table.seatFor('corp');
    expect(amazeIn(after.state)?.isRezzed).toBe(true);
    // Nothing left in HQ's root to rez: the Pass is sent for the person
    expect(autoPassAfterOption(after, 'corp')).toEqual({ type: 'PASS', player: 'corp' });
  });
});
