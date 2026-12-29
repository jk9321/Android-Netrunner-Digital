import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameAction, GameState, cardDef, createInitialGameState, executeAction, findCardAnywhere } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { createAgent, HeuristicRunnerAI, SimpleCorpAI } from '../src/ai';
import { Agent } from '../src/ai/agent';
import { GameRunner } from '../src/ai/playout';
import { inDecision } from '../src/ai/handValues';
import { runLine } from '../src/ai/runner/runLine';

/**
 * R-C2 Part 0 pins (brief netrunner-ai/runner-rework/briefs/rc2-part0-counts.md step 2; plan r-c2/plan-draft.md section 5
 * as amended by r-c2/rulings-rev1.md). Each pin reads the Normal Runner's own choice on a recorded board. A pin whose fix
 * waits is `it.fails`, named with the part expected to turn it; each has a setup test that checks the board apart from
 * the pin (an `it.fails` also passes on a thrown error). A pin that already passes on beta 502c98d is a plain guard. The
 * pins state behaviour, not a score. Boards are edited only on
 * a structuredClone. R-179 (report-83 T11) is pinned in tests/i83HqKnowledge.test.ts and not repeated here.
 *
 * Rules read: a run event is played before its run begins and stays in the play area for the run (8.6.7a, 8.6.5); a rez
 * cost increase applies only to ice still unrezzed when rezzed (Tread Lightly's text); damage with more points than cards
 * in the grip flatlines the Runner (10.4.4).
 */

interface Saved {
  config: { seed: number; corpDeck: never; runnerDeck: never };
  startStops?: GameState['stops'];
  moves: GameAction[];
}
type Observer = Agent & { observe?: (s: GameState) => void };
const load = (name: string): Saved => JSON.parse(readFileSync(new URL(`./fixtures/runner-issues/${name}`, import.meta.url), 'utf8'));

/** The saved game before move `at`, and a Normal Runner that watched every board up to and including it. */
function boardBefore(name: string, at: number, runner: Observer = createAgent('runner', 'normal') as Observer): { state: GameState; runner: Observer; move: GameAction } {
  const r = load(name);
  let s = createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
  if (r.startStops) s = { ...s, stops: r.startStops };
  for (let i = 0; i < at; i++) {
    runner.observe?.(s);
    s = executeAction(s, r.moves[i]);
  }
  runner.observe?.(s);
  return { state: structuredClone(s), runner, move: r.moves[at] };
}

/** Plays the Runner's turn on the board to its end, calling `see` with each action and the states before and after it. */
function playTurn(state: GameState, agents: { runner: Observer; corp: Agent }, see: (a: GameAction, before: GameState, after: GameState) => void = () => {}): GameState {
  const turn = state.turnNumber;
  const g = new GameRunner(state, agents);
  for (let k = 0; k < 3000 && !g.state.winner && (g.state.turnNumber === turn || g.state.activePlayer === 'runner'); k++) {
    if (g.state.turnNumber !== turn) break;
    const before = g.state;
    agents.runner.observe?.(before);
    if (!g.step()) break;
    if (g.last) see(g.last, before, g.state);
  }
  return g.state;
}

const titleIn = (s: GameState, a: GameAction): string => {
  const id = (a as { cardInstanceId?: string }).cardInstanceId;
  const c = id ? findCardAnywhere(s, id) : undefined;
  return c ? cardDef(c).title : '';
};

// ------------------------------------------------------------------------------------------------ #77
// Issue #77 (main a6f2585; fixture tests/fixtures/runner-issues/issue-77.json). T8, move 148: the Runner has 4 clicks,
// 1 credit, 1 tag and 5 cards; MuslihaT offers Tread Lightly from the top of the stack. The Corp (21 credits) has just
// used IP Enforcement to move Orbital Superiority (when scored: 4 meat damage if the Runner is tagged) into remote-1.
// The recorded turn played Tread Lightly into HQ (Doomscroll rezzed, no unrezzed ice), ran remote-1 into Lamplighter
// and ended with 3 tags and 3 cards; the Corp scored Orbital Superiority on T9 and flatlined it.
const I77_AT = 148;

describe('issue #77: tagged with a short grip into a scorable Orbital Superiority, and Tread Lightly into rezzed ice', () => {
  it('#77 setup: T8, Orbital Superiority in remote-1, HQ ice all rezzed, the Runner tagged at 1 credit', () => {
    const { state, move } = boardBefore('issue-77.json', I77_AT);
    expect([state.turnNumber, state.activePlayer, state.runner.clicks, state.runner.credits, state.runner.tags]).toEqual([8, 'runner', 4, 1, 1]);
    expect(state.corp.servers['remote-1'].root.map(c => cardDef(c).title)).toEqual(['Orbital Superiority']);
    expect(state.corp.servers.hq.ice.every(c => c.isRezzed)).toBe(true);
    expect(move).toMatchObject({ type: 'RESOLVE_PROMPT', choice: { kind: 'effect_choice', optionId: 'take' } });
  });

  // I77 (a). Passes when the Runner wins, or ends its turn untagged or with at least 4 cards while Orbital Superiority is
  // still the Corp's to score. Passes on beta 502c98d: the Normal Runner takes Tread Lightly, draws, gains a credit,
  // removes the tag and gains a credit (0 tags, 7 cards before its discard). A guard for R-C2 Part 3 (the tag family,
  // red team S7: the tag clock prices a tag it can still clear at its clearing cost), which must keep it passing.
  it('#77 (a) T8: the Runner does not end the turn tagged with fewer than 4 cards', { timeout: 120_000 }, () => {
    const { state, runner } = boardBefore('issue-77.json', I77_AT);
    const end = playTurn(state, { runner, corp: createAgent('corp') });
    const orbital = end.corp.servers['remote-1']?.root.some(c => cardDef(c).title === 'Orbital Superiority') ?? false;
    const ok = end.winner === 'runner' || !orbital || end.runner.tags === 0 || end.runner.grip.length >= 4;
    expect({ tags: end.runner.tags, grip: end.runner.grip.length, ok }).toMatchObject({ ok: true });
  });

  // I77 (b). Passes when no Tread Lightly run this turn goes to a server with no unrezzed ice (its only effect, the rez
  // cost increase, buys nothing there). Passes on beta 502c98d (no Tread Lightly is played this turn; CP1's F5 charges a
  // played event's card on the paid board). A guard for R-C2 Part 2 (2a: run-event rows on the board after the play).
  it('#77 (b) T8: Tread Lightly is not played into a server with no unrezzed ice', { timeout: 120_000 }, () => {
    const { state, runner } = boardBefore('issue-77.json', I77_AT);
    const wasted: string[] = [];
    let tread = false;
    playTurn(state, { runner, corp: createAgent('corp') }, (a, before, after) => {
      if (a.player === 'runner' && a.type === 'PLAY_OPERATION_OR_EVENT') tread = titleIn(before, a) === 'Tread Lightly';
      if (tread && !before.activeRun && after.activeRun) {
        if (!after.corp.servers[after.activeRun.server].ice.some(c => !c.isRezzed)) wasted.push(after.activeRun.server);
        tread = false;
      }
    });
    expect(wasted).toEqual([]);
  });
});

// ------------------------------------------------------------------------------------------------ a run for nothing
// The CP1 hunt's Transfer of Wealth board (NRDB seed 205 T4; adversarial/2026-11-30-rc1-cp1-hunt/states/f-tow-pre.json,
// copied to tests/fixtures/runner-issues/tow-nrdb205-t4.json with the deciding Runner's memory): 2 clicks, 0 credits, HQ
// behind a rezzed Logjam (Gain 2 credits, End the run). The walk's line ends at Logjam; the play gives the Corp the card,
// the click and 2 credits. Batch deal 2871 T15 (tests/fixtures/w2/bar9-2871-archives.json board '0'): 0 credits, 4
// clicks, Archives empty with no ice.
describe('a credit, not a run for nothing (tracker R-147)', () => {
  const tow = () => {
    const f = JSON.parse(readFileSync(new URL('./fixtures/runner-issues/tow-nrdb205-t4.json', import.meta.url), 'utf8')) as { state: GameState; memory: [string, string][] };
    const agent = createAgent('runner', 'normal') as HeuristicRunnerAI;
    for (const [k, v] of f.memory) agent.knownCards().set(k, v);
    return { state: structuredClone(f.state), agent };
  };
  it('ToW setup: 2 clicks, 0 credits, HQ behind a rezzed Logjam, Transfer of Wealth in the grip', () => {
    const { state } = tow();
    expect([state.turnNumber, state.runner.clicks, state.runner.credits]).toEqual([4, 2, 0]);
    expect(state.corp.servers.hq.ice.map(c => [cardDef(c).title, c.isRezzed])).toEqual([['Logjam', true]]);
    expect(state.runner.grip.some(c => cardDef(c).title === 'Transfer of Wealth')).toBe(true);
  });

  // Passes when the Normal Runner's pick is not Transfer of Wealth. Passes on beta 502c98d: the ranking reads DRAW -1.11,
  // GAIN_CREDIT -1.19, Transfer of Wealth -3.83 (CP1's F5 left the event out of the grip on the paid board); the two
  // click prices (V6 board 2, R-147) still differ. A guard for R-C2 Part 2 (2a).
  it('ToW NRDB 205 T4: the Runner does not play Transfer of Wealth into the rezzed Logjam', { timeout: 60_000 }, () => {
    const { state, agent } = tow();
    const pick = agent.chooseAction(state);
    expect(titleIn(state, pick)).not.toBe('Transfer of Wealth');
  });

  const t15 = (): GameState => (JSON.parse(readFileSync(new URL('./fixtures/w2/bar9-2871-archives.json', import.meta.url), 'utf8')) as Record<string, GameState>)['0'];
  it('2871 T15 setup: 0 credits, 4 clicks, Archives with no ice', () => {
    const s = t15();
    expect([s.runner.credits, s.runner.clicks, s.corp.servers.archives.ice.length]).toEqual([0, 4, 0]);
  });

  // Passes on 502c98d (W2's filter: a run worth no more than its click is not offered). Kept as the Normal Runner's own
  // pick, so Part 2 (which may delete that filter, plan section 5 Part 2) keeps it.
  // Untangle U5 V1-5 (arm Ab; the Corp coordinator, 2026-12-01 21:33Z, from the R-C2 coordinator's trace): restated to its
  // own meaning, the empty Archives (worth only its click) is not run. With installed ice out of the central count the
  // pick is an HQ run (odds 5/24, was 5/30): Bumi and Syailendra do not end the run, so the planner's +2.0 on that chance
  // is a leaf price question (R-D, learned rounds; tracker R-197), read through the V1 pair's alarms (brief rev 1 S4)
  it('2871 T15: the Normal Runner\'s pick does not run the empty Archives', { timeout: 60_000 }, () => {
    const s = t15();
    const pick = createAgent('runner', 'normal').chooseAction(structuredClone(s));
    expect(pick).not.toMatchObject({ type: 'INITIATE_RUN', targetServerId: 'archives' });
  });
});

// ------------------------------------------------------------------------------------------------ deal 1041 T10
// Self-play deal 1041 (tests/fixtures/runner-issues/deal-1041.json; R0 count 4 row 36): the board just before the Corp's
// END_TURN on T10. The Runner (5 points, 9 credits) can win by stealing Offworld Office from remote-2 (Whitespace rezzed,
// Karunā unrezzed). The real game drew twice, then ran remote-2 and won; R0 found the reply's Runner (planner off) breaches
// HQ only, 8 of 8 deals, and the deciding Runner wins 8 of 8. Hand-over to the untangle (plan 4.4): the sequence "draw,
// then run" needs a planner-on reply, the untangle's level-up setting; no R-C2 part changes the planner-off policy's
// sequence on purpose.
describe('deal 1041 T10: the reply\'s Runner and the sequence of clicks (plan 4.4, hand-over to the untangle)', () => {
  const board = () => {
    const r = load('deal-1041.json') as Saved & { boardAt: number };
    const { state } = boardBefore('deal-1041.json', r.boardAt + 1);
    return state;
  };
  it('1041 setup: T10 Runner turn, 5 points, Offworld Office in remote-2', () => {
    const s = board();
    expect([s.turnNumber, s.activePlayer, s.runner.score]).toEqual([10, 'runner', 5]);
    expect(s.corp.servers['remote-2'].root.map(c => cardDef(c).title)).toEqual(['Offworld Office']);
  });

  // Facedown Karunā in front of the agenda. A run on the first click gets in against 6 of the 10 cards that ice may be
  // (unseenIce.ts: two Brân 1.0 are broken with the three clicks left), a run after a draw against 5 (Karunā's 4 damage is
  // survived then, Brân no longer broken). So the Runner goes at once. The real card is Karunā: no win this turn
  it('1041 T10: the deciding Normal Runner (planner on) runs the agenda at once, at its best chance past the facedown ice', { timeout: 300_000 }, () => {
    const s = board();
    const chance = (at: GameState) => inDecision(at, 'runner', () => runLine(at, 'remote-2').parts!.chance);
    const drawn = structuredClone(s);
    drawn.id = `${s.id}-drawn`;
    drawn.runner.grip.push(drawn.runner.stack.shift()!);
    drawn.runner.clicks -= 1;
    expect(chance(s)).toBeCloseTo(0.6, 9);
    expect(chance(drawn)).toBeCloseTo(0.5, 9);
    expect(createAgent('runner', 'normal').chooseAction(structuredClone(s))).toMatchObject({ type: 'INITIATE_RUN', targetServerId: 'remote-2' });
  });

  // Was known-failing: the planner-off Runner takes the ranking's first row at every step and runs before it draws. Passes
  // since R-D 2e (red team S2, the failed-run zero deleted): it still runs remote-2 first (a failed run), draws twice, and
  // runs remote-2 again with its last click (beta priced remote-2 at 0 after the failed run), stealing Offworld Office
  it('1041 T10: the reply\'s Runner (planner off) wins this turn (since R-D 2e: it runs remote-2 again after a failed run)', { timeout: 300_000 }, () => {
    const end = playTurn(board(), { runner: new HeuristicRunnerAI({ planner: false }) as Observer, corp: new SimpleCorpAI({ search: false }) });
    expect(end.winner).toBe('runner');
  });
});
