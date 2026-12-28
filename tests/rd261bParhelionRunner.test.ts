import { describe, expect, it } from 'vitest';
import '../src/ai';
import { createAgent } from '../src/ai';
import { activePrompt, executeAction, GameState, getCardScript } from '../src/core';
import { createCardInstance } from '../src/core/engine/gameState';
import { tsakhiaChosenKey, tsakhiaUsedKey } from '../src/core/engine/flags';
import { plannedSubroutines } from '../src/ai/subroutineCosts';
import { asSide } from '../src/ai/pricing';
import { inDecision } from '../src/ai/handValues';
import { runRow } from '../src/ai/runner/read';
import { runLine } from '../src/ai/runner/runLine';
import { walkIce, walkStart } from '../src/ai/corp/hold';
import { installCorpForTest, installIceForTest, installProgramForTest, newGame, passTurn, runIntoFirstIce, startRunnerTurn } from './helpers';

// R-261b (brief runner-rework/briefs/rd-261-parhelion-runner.md rev 1 items 5 and 7, rev 2): the Runner walk's states and
// the Corp's choice nodes for Tsakhia "Bankhar" Gantulga, ZATO City Grid, Anvil and Nanisivik Grid. Each board fails on
// beta unless it says it is a guard.

const PALISADE = '30072', AGENDA = '30044', TSAKHIA = '33074';
const BOTULUS = '30004';
const HUSH = '33071', ZATO = '33127', ANVIL = '33124', CLEAVER = '30006', BUZZSAW = '30005', SPIN_DOCTOR = '30053';

const blankRig = (s: GameState) => { s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] }; s.runner.memoryUnitsUsed = 0; };

/** Plays the side to move until the turn passes; returns the board and the log lines it added. */
function turn(s0: GameState, max = 80): { s: GameState; log: string[] } {
  const corp = createAgent('corp'), runner = createAgent('runner');
  let s = s0;
  const t0 = s0.turnNumber, side0 = s0.activePlayer;
  for (let i = 0; i < max && !s.winner && s.turnNumber === t0 && s.activePlayer === side0; i++) {
    const p = activePrompt(s);
    const side = p ? p.side : (s.priority?.holder ?? s.activePlayer);
    s = executeAction(s, (side === 'corp' ? corp : runner).chooseAction(structuredClone(s)));
  }
  return { s, log: s.log.slice(s0.log.length).map(l => (l as { message?: string }).message ?? '') };
}

/** Tsakhia in the rig, no breakers; `chosen` its server this turn (the engine's turn flag), `used` its encounter come. */
function tsakhia(s: GameState, chosen?: string, used = false): string {
  const c = createCardInstance(s, TSAKHIA);
  c.isRezzed = true;
  s.runner.rig.resources.push(c);
  if (chosen) s.turnFlags[tsakhiaChosenKey(c.instanceId) + chosen] = 1;
  if (used) s.turnFlags[tsakhiaUsedKey(c.instanceId)] = 1;
  return c.instanceId;
}

/** An agenda behind one rezzed Palisade ("End the run.") in remote1; every central behind a Palisade too. */
function palisadeBoard(): GameState {
  const s = newGame(3); blankRig(s); s.runner.credits = 3;
  installIceForTest(s, PALISADE, 'remote1', true); installCorpForTest(s, AGENDA, 'remote1');
  for (const sv of ['hq', 'rd', 'archives']) installIceForTest(s, PALISADE, sv, true);
  return s;
}

describe('R-261b item 5: Tsakhia "Bankhar" Gantulga', () => {
  it('the encounter under way: every subroutine reads as "Do 1 net damage" (the engine\'s switch)', () => {
    const s0 = palisadeBoard();
    tsakhia(s0, 'remote1');
    const s = runIntoFirstIce(s0, 'remote1');
    const ice = s.corp.servers.remote1.ice[0];
    expect(s.activeRun?.encounter?.iceId).toBe(ice.instanceId);
    expect(plannedSubroutines(s, ice).map(x => x.label)).toEqual(['Do 1 net damage.']);
  });

  it('a turn under way with remote1 chosen: no breaker, 1 net damage through Palisade, and steals', () => {
    const s = palisadeBoard();
    tsakhia(s, 'remote1');
    startRunnerTurn(s);
    const { s: after, log } = turn(s);
    expect(after.runner.score, log.join('\n')).toBeGreaterThan(0);
  });

  it('guard: its first encounter there already come this turn, no swap, so no run gets in', () => {
    const s = palisadeBoard();
    // (Botulus out of the deck: the Runner draws it, hosts it on the Palisade, and steals)
    s.runner.stack = s.runner.stack.filter(c => c.cardCode !== BOTULUS);
    s.runner.grip = s.runner.grip.filter(c => c.cardCode !== BOTULUS);
    tsakhia(s, 'remote1', true);
    startRunnerTurn(s);
    const { s: after, log } = turn(s);
    expect(after.runner.score, log.join('\n')).toBe(0);
  });

  it('guard: only the first encounter there is swapped: a second Palisade inside still ends the run', () => {
    const s = palisadeBoard();
    // (Botulus out of the deck: the Runner hosts it on the inner Palisade, takes the swap on the outer one, and steals)
    s.runner.stack = s.runner.stack.filter(c => c.cardCode !== BOTULUS);
    s.runner.grip = s.runner.grip.filter(c => c.cardCode !== BOTULUS);
    installIceForTest(s, PALISADE, 'remote1', true);
    tsakhia(s, 'remote1');
    startRunnerTurn(s);
    const { s: after, log } = turn(s);
    expect(after.runner.score, log.join('\n')).toBe(0);
  });

  it('as the turn begins it chooses remote1, the server the swap gets it into, not HQ by board order', () => {
    let s = palisadeBoard();
    tsakhia(s);
    s.activePlayer = 'corp';
    s.phase = 'corp_turn';
    s.turnStep = null;
    s = passTurn(s);
    const p = activePrompt(s);
    expect(p && 'source' in p ? p.source.cardCode : undefined).toBe(TSAKHIA);
    const a = createAgent('runner').chooseAction(structuredClone(s));
    expect(a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_choice' ? a.choice.optionId : a.type).toBe('remote1');
  });
});

/** The Runner's worth of one run on `server` now (the walk's line; one run, no retry). */
const worth = (s: GameState, server: string) => asSide('runner', () => inDecision(s, 'runner', () => runRow(s, server).worth));

/** A breaker in the rig. */
function breaker(s: GameState, code: string): void {
  const c = createCardInstance(s, code);
  c.isRezzed = true;
  s.runner.rig.programs.push(c);
}

describe('R-261b item 7: the Corp\'s choice as the Runner encounters the ice (ZATO City Grid, Anvil)', () => {
  /**
   * An agenda the Runner knows behind a rezzed Palisade in remote1, the Runner on 5 points (a steal the Corp gives up the
   * ice to stop), Cleaver and the credits to break it; ZATO rezzed in `zatoIn`'s root.
   */
  function zatoBoard(zatoIn: string): GameState {
    const s = newGame(3); blankRig(s); s.runner.credits = 6;
    installIceForTest(s, PALISADE, 'remote1', true); installCorpForTest(s, AGENDA, 'remote1');
    s.corp.servers.remote1.root[0].runnerKnows = true;
    s.runner.score = 5;
    installCorpForTest(s, ZATO, zatoIn, true);
    breaker(s, CLEAVER);
    startRunnerTurn(s);
    s.runner.clicks = 1;
    return s;
  }

  it('ZATO on the server: the Corp may trash Palisade to resolve its End the run, so the run is worth less', () => {
    const here = worth(zatoBoard('remote1'), 'remote1');
    const elsewhere = worth(zatoBoard('remote2'), 'remote1');
    expect(here).toBeLessThan(elsewhere);
  });

  it('a hushed ice cannot gain ZATO\'s ability, and a hushed Anvil has lost its own: no choice for the Corp (rev 2)', () => {
    const s = zatoBoard('remote1');
    const pal = s.corp.servers.remote1.ice[0];
    installIceForTest(s, ANVIL, 'remote1', true);
    const anvil = s.corp.servers.remote1.ice[1];
    const choices = (b: GameState) => walkIce(b, walkStart(b, true, false), b.corp.servers.remote1.ice).map(w => w.encounterChoice);
    expect(choices(s)).toEqual([{ resolve: true }, { resolve: true, unbreakable: true }]);
    for (const ice of [pal, anvil]) {
      const h = installProgramForTest(s, HUSH);
      s.runner.rig.programs.find(c => c.instanceId === h)!.hostedOnId = ice.instanceId;
      ice.hostedCardIds = [...(ice.hostedCardIds ?? []), h];
    }
    expect(choices(s)).toEqual([undefined, undefined]);
  });

  /** An agenda behind a rezzed Anvil in remote1 (the agenda is the Corp's other installed card), Buzzsaw and 3 credits. */
  function anvilBoard(): GameState {
    const s = newGame(3); blankRig(s); s.runner.credits = 3;
    for (const sv of ['hq', 'rd', 'archives']) s.corp.servers[sv].ice = [];
    installIceForTest(s, ANVIL, 'remote1', true); installCorpForTest(s, AGENDA, 'remote1');
    installCorpForTest(s, SPIN_DOCTOR, 'remote2', true);
    breaker(s, BUZZSAW);
    startRunnerTurn(s);
    return s;
  }

  it('Anvil: the Corp trashes its cheapest other card, Buzzsaw breaks nothing, and the line prices "the Runner trashes 1 installed card"', () => {
    const s = anvilBoard();
    const a = asSide('runner', () => inDecision(s, 'runner', () => runLine(s, 'remote1', {})));
    expect(a.end?.labels.some(l => l.includes('runnerTrashesInstalled')), JSON.stringify(a.end?.labels)).toBe(true);
  });
});

describe('R-261b item 7b: Nanisivik Grid on the approach, as the Runner can know it (RULE-HIDDEN-INFO)', () => {
  const NANISIVIK = '33111';
  const isIce = (c: { cardCode: string }) => (getCardScript(c.cardCode)?.ice?.subroutines ?? []).some(x => /^End the run\.?$/i.test(x.label));
  /**
   * An agenda and Nanisivik (rezzed or not) in remote1 with no ice; `facedown` R&D cards moved facedown to Archives (each
   * an ice with "End the run" or not), so the unseen pool is the same on every board.
   */
  function board(rezzed: boolean, facedown: boolean[]): GameState {
    const s = newGame(3); blankRig(s); s.runner.credits = 3;
    installCorpForTest(s, AGENDA, 'remote1'); installCorpForTest(s, NANISIVIK, 'remote1', rezzed);
    for (const ice of facedown) {
      const i = s.corp.rd.findIndex(c => isIce(c) === ice);
      if (i < 0) throw new Error('no such card in R&D');
      s.corp.archives.faceDown.push(...s.corp.rd.splice(i, 1));
    }
    startRunnerTurn(s);
    return s;
  }

  it('rezzed with facedown cards in Archives: the approach may end the run, so the run is worth less', () => {
    expect(worth(board(true, [false, false, false]), 'remote1')).toBeLessThan(worth(board(true, []), 'remote1'));
  });

  // Under the re-counted run pace the facedown cards move the run's worth by about 0.05 with no grid at all (the cards
  // taken from R&D, through the line's end board), so the guard compares against that board: the unrezzed grid adds no
  // risk of its own (within 0.02; the rezzed grid's risk above is the real move)
  it('guard: an unrezzed grid the Runner has not seen is no risk it can price', () => {
    const noGrid = (facedown: boolean[]) => {
      const s = board(false, facedown);
      s.corp.servers.remote1.root = s.corp.servers.remote1.root.filter(c => c.cardCode !== NANISIVIK);
      return worth(s, 'remote1');
    };
    const withGrid = worth(board(false, [false, false, false]), 'remote1') - worth(board(false, []), 'remote1');
    expect(Math.abs(withGrid - (noGrid([false, false, false]) - noGrid([])))).toBeLessThan(0.02);
    // and the tolerance is far below the move a rezzed grid makes on the same board, so the guard can fail
    const rezzedMove = worth(board(true, []), 'remote1') - worth(board(true, [false, false, false]), 'remote1');
    expect(rezzedMove - (noGrid([]) - noGrid([false, false, false]))).toBeGreaterThan(10 * 0.02);
  });

  it('guard: the same answer whether the facedown card is an End the run ice or not (the Runner cannot see which)', () => {
    expect(worth(board(true, [true]), 'remote1')).toBe(worth(board(true, [false]), 'remote1'));
  });
});
