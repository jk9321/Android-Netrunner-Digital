/**
 * Vertigo (36031): "When the Runner passes this ice, if they have no [click] remaining, they cannot steal or trash Corp
 * cards for the remainder of this run. [subroutine] The Runner loses [click]." Rules 6.9.4a (the ice is passed at its
 * position, the condition read then), 6.5.8a (a bypassed ice is passed too), 9.3.2. The walk reads the ice's pass fact
 * (holdFacts.pass, traversal.ts passed) as it leaves the rezzed ice, so a run that reaches the root with no click left is
 * priced as no steal. Jeff's live game (beta db8cf55b): the Runner ran Vertigo on its last click and stole nothing.
 */
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { createAgent } from '../src/ai';
import { inDecision } from '../src/ai/handValues';
import { asSide } from '../src/ai/pricing';
import { runLine } from '../src/ai/runner/runLine';
import { GameState, executeAction, getLegalActions } from '../src/core';
import { createCardInstance } from '../src/core/engine/gameState';
import { installCorpForTest, installIceForTest, newGame, run, startRunnerTurn } from './helpers';

const ZATO = '33127';
const VERTIGO = '36031', AGENDA = '30067', CAPACITOR = '34116', BUZZSAW = '30005', HQ_AGENDA = '30067', SURE_GAMBLE = '30030';

/**
 * Vertigo (rezzed) alone in front of `server`, a 2-point agenda (Offworld Office, `adv` counters) in remote-1, every other
 * server behind 2 Capacitors; `grip` Sure Gambles in the grip (an empty grip makes a draw the pick on its own), `clicks`
 * clicks, `credits` credits.
 */
function board(clicks: number, { adv = 0, decoder = false, server = 'remote-1', grip = 0, credits = 8 } = {}): GameState {
  const s = newGame(3);
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.memoryUnitsUsed = 0;
  s.runner.grip = Array.from({ length: grip }, () => createCardInstance(s, SURE_GAMBLE));
  installIceForTest(s, VERTIGO, server);
  if (server === 'remote-1') {
    const id = installCorpForTest(s, AGENDA, 'remote-1');
    s.corp.servers['remote-1'].root.find(c => c.instanceId === id)!.advancementCounters = adv;
  }
  for (const sv of ['hq', 'rd', 'archives', 'remote-1']) if (sv !== server) { installIceForTest(s, CAPACITOR, sv); installIceForTest(s, CAPACITOR, sv); }
  if (decoder) {
    const b = createCardInstance(s, BUZZSAW);
    s.runner.rig.programs.push(b);
    s.runner.memoryUnitsUsed = 1;
  }
  startRunnerTurn(s);
  s.runner.clicks = clicks; s.runner.credits = credits; s.corp.credits = 8;
  return s;
}
/** The Runner's turn played out by today's AI: the clicks left at each run it starts, and the log. */
function play(s0: GameState): { runs: { at: number; server: string }[]; log: string; s: GameState } {
  const agents = { corp: createAgent('corp'), runner: createAgent('runner') };
  let s = s0;
  const runs: { at: number; server: string }[] = [];
  for (let i = 0; i < 150 && s.activePlayer === 'runner' && s.turnNumber === s0.turnNumber && !s.winner; i++) {
    const who = getLegalActions(s, 'runner').length ? 'runner' : 'corp';
    const a = agents[who].chooseAction(structuredClone(s));
    if (a.type === 'INITIATE_RUN') runs.push({ at: s.runner.clicks, server: a.targetServerId });
    s = executeAction(s, a);
  }
  return { runs, log: s.log.slice(s0.log.length).map(l => (l as { message?: string }).message ?? '').join('\n'), s };
}
const remoteRuns = (p: ReturnType<typeof play>) => p.runs.filter(r => r.server === 'remote-1');

describe('R-443: Vertigo on pass, with no click left, means no steal', () => {
  it('1 or 2 clicks and no breaker: no run at the agenda behind it (it would reach the root with no click)', () => {
    for (const clicks of [1, 2]) {
      const p = play(board(clicks));
      expect(remoteRuns(p), `${clicks} clicks\n${p.log}`).toEqual([]);
    }
  });

  it('2 clicks and a decoder it can pay for: it runs, breaks the click loss, steals', () => {
    const p = play(board(2, { decoder: true, grip: 3, credits: 3 }));
    expect(remoteRuns(p).map(r => r.at), p.log).toEqual([2]);
    expect(p.log).toMatch(/break 1 subroutine\(s\) on Vertigo/);
    expect(p.log).toMatch(/stole Offworld Office/);
  });

  it('1 click and a decoder: the run click leaves none, so no run', () => {
    const p = play(board(1, { decoder: true }));
    expect(remoteRuns(p), p.log).toEqual([]);
  });

  it('3 clicks, an advanced agenda, no breaker: it runs while it still has 3 (not last, on 1), and steals', () => {
    const p = play(board(3, { adv: 2, grip: 3, credits: 3 }));
    expect(remoteRuns(p).length, p.log).toBeGreaterThan(0);
    expect(remoteRuns(p)[0].at, p.log).toBe(3);
    expect(p.log).toMatch(/stole Offworld Office/);
  });

  it('at the encounter with 1 click left and a decoder: it breaks (the loss would leave no click at the pass)', () => {
    const s = run(board(2, { decoder: true, grip: 3, credits: 1 }), 'remote-1');
    expect(s.runner.clicks).toBe(1);
    const p = play(s);
    expect(p.log).toMatch(/break 1 subroutine\(s\) on Vertigo/);
    expect(p.log).toMatch(/stole Offworld Office/);
  });

  it('HQ behind Vertigo on the last click: no HQ run, the steal is not in its price', () => {
    for (const clicks of [1, 2]) {
      const s = board(clicks, { server: 'hq' });
      // an agenda sure in HQ (the Runner saw it), so the breach is worth a run when it can steal
      const known = createCardInstance(s, HQ_AGENDA);
      s.corp.hq.push(known);
      const p = play(s);
      expect(p.runs.filter(r => r.server === 'hq'), `${clicks} clicks\n${p.log}`).toEqual([]);
    }
  });

  it('an ice trashed in its own encounter is not passed: ZATO City Grid trashing Vertigo leaves the steal', () => {
    // 2 clicks, 1 left in the run: the Runner breaks Vertigo and passes it with a click; ZATO's trash resolves the click
    // loss, but Vertigo is gone, so nothing is passed (the engine's onPass never fires) and the steal stands
    const s = board(2, { decoder: true, credits: 3 });
    installCorpForTest(s, ZATO, 'remote-1', true);
    const line = asSide('runner', () => inDecision(s, 'runner', () => runLine(s, 'remote-1', {})));
    expect(line.end?.kind).toBe('breach');
  });
});
