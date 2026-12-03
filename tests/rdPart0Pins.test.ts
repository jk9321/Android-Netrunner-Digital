import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameAction, GameState, actingSide, cardDef, createInitialGameState, executeAction, findCardAnywhere } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { HeuristicRunnerAI, createAgent } from '../src/ai';
import { GameRunner } from '../src/ai/playout';
import { runLine } from '../src/ai/runner/runLine';
import { inRunOptions } from '../src/ai/runner/inRun';
import { inDecision } from './helpers/pricing';

/**
 * R-D Part 0 pins (plan netrunner-ai/runner-rework/r-d/plan-draft.md section 5, Part 0 item 5; report r-d/part0/report.md).
 * Each is `it.fails` naming its tracker row and the R-D part expected to turn it, with a setup test that checks the board
 * apart from the pin (an `it.fails` also passes on a thrown error). The pins state behaviour, not a score.
 *
 * Human windows (tests/fixtures/human-games): the file replayed to the Corp's approach-ice window (turn, server, ice), the
 * recorded rez played (rule 6.9.2b: the Corp may rez the approached ice in that window), then the recorded moves until the
 * Runner acts. There the Runner's walk is asked as its in-run reader asks it (runner/inRun.ts walkRunAction: the real
 * state, the run's riders, wary). The person got in on each.
 * Rules read: a successful run breaches the attacked server and accesses its cards (6.9.5a-b, 7.4.1); a player with 7 or
 * more agenda points wins at the next checkpoint (10.3.1c).
 */
interface Saved {
  config: { seed: number; corpDeck: never; runnerDeck: never };
  startStops?: GameState['stops'];
  moves: GameAction[];
}
function window(file: string, T: number, server: string, title: string): GameState {
  const r = JSON.parse(readFileSync(new URL(`./fixtures/human-games/${file}.json`, import.meta.url), 'utf8')) as Saved;
  let s = createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
  if (r.startStops) s = { ...s, stops: r.startStops };
  let i = 0;
  for (; i < r.moves.length; i++) {
    const run = s.activeRun;
    const ice = run && run.phase === 'approach_ice' && run.icePosition !== null ? s.corp.servers[run.server]?.ice[run.icePosition] : undefined;
    if (s.turnNumber === T && run?.server === server && ice && !ice.isRezzed && cardDef(ice).title === title && actingSide(s) === 'corp') break;
    s = executeAction(s, r.moves[i]);
  }
  s = executeAction(s, r.moves[i++]);
  while (i < r.moves.length && s.activeRun?.server === server && actingSide(s) !== 'runner') s = executeAction(s, r.moves[i++]);
  return structuredClone(s);
}
const walkReaches = (s: GameState): boolean => inDecision(s, 'runner', () => runLine(s, s.activeRun!.server, inRunOptions(s, undefined, true)).reaches);

// R-199: the walk won't pay an affordable 4-7 credit break for a central access. Part 0's trace (r-d/part0/report.md)
// found no single owner: the recorded HQ odds and a flat credit together turn the three HQ boards, neither alone does
const R199: [file: string, T: number, server: string, ice: string, credits: number][] = [
  ['report-53', 7, 'hq', 'Capacitor', 8],
  ['report-51', 6, 'hq', 'Grubber', 9],
  ['report-38', 3, 'rd', 'Semak-samun', 5],
  ['report-38', 11, 'hq', 'Tatu-Bola', 6],
];
describe('R-199: the Runner pays an affordable break into a central (R-D Part 1)', () => {
  for (const [file, T, server, ice, credits] of R199) {
    it(`setup ${file} T${T}: ${ice} rezzed on ${server}, the Runner on ${credits} credits`, () => {
      const s = window(file, T, server, ice);
      expect(s.activeRun?.server).toBe(server);
      expect(s.corp.servers[server].ice.some(c => c.isRezzed && cardDef(c).title === ice)).toBe(true);
      expect(s.runner.credits).toBe(credits);
    });
    it.fails(`${file} T${T}: the walk breaks ${ice} and breaches ${server}, as the person did`, () => {
      expect(walkReaches(window(file, T, server, ice))).toBe(true);
    });
  }
});

// R-201: the walk never takes a tag to get in (report-52 T2, R&D, Funhouse; the person took 2 tags and stole Orbital
// Superiority). Read after R-D Part 4 (the tag clock's punisher threshold); if that does not turn it, the clock's size
describe('R-201: a tag taken to get into R&D (R-D Part 4, then the learned rounds)', () => {
  it('setup report-52 T2: Funhouse rezzed on R&D, the run under way', () => {
    const s = window('report-52', 2, 'rd', 'Funhouse');
    expect(s.activeRun?.server).toBe('rd');
    expect(s.corp.servers.rd.ice.some(c => c.isRezzed && cardDef(c).title === 'Funhouse')).toBe(true);
  });
  it.fails('report-52 T2: the walk takes the tag and breaches R&D', () => {
    expect(walkReaches(window('report-52', 2, 'rd', 'Funhouse'))).toBe(true);
  });
});

// R-193 (second half): a money run event's payoff read on the board the run leaves. The joint checkpoint hunt's board
// ra632-T2 (Hyper Velocity v Tickets, please; adversarial/2026-12-02-joint-cp-hunt/states): 6 credits, 4 clicks, Clean
// Getaway in the grip, Archives with no ice (2 faceup non-agendas, 1 facedown card; the hunt's note said empty): a sure
// successful run for its credits. Held all turn on beta 01c04017. R-D Part 5 (brief rd-part5-payoff.md rev 1): played, the 6
// credits read on the success end board (the planner's runOutcome and the ranking's row): it.fails flipped
describe('R-193: Clean Getaway on an open, empty Archives (R-D Part 5, on its count)', () => {
  const board = () => {
    const f = JSON.parse(readFileSync(new URL('./fixtures/rd-part0/ra632-T2-held.json', import.meta.url), 'utf8')) as { state: GameState; memory: [string, string][] };
    const runner = createAgent('runner', 'normal') as HeuristicRunnerAI;
    for (const [k, v] of f.memory) runner.knownCards().set(k, v);
    return { state: structuredClone(f.state), runner };
  };
  it('setup ra632 T2: Clean Getaway in the grip, Archives with no ice', () => {
    const { state } = board();
    expect(state.activePlayer).toBe('runner');
    expect(state.runner.grip.map(c => cardDef(c).title)).toContain('Clean Getaway');
    expect(state.corp.servers.archives.ice.length).toBe(0);
    expect(state.corp.archives.faceUp.every(c => cardDef(c).type_code !== 'agenda')).toBe(true);
  });
  it('ra632 T2: Clean Getaway is played this turn', { timeout: 120_000 }, () => {
    const { state, runner } = board();
    const turn = state.turnNumber;
    const g = new GameRunner(state, { runner, corp: createAgent('corp', 'normal') });
    let played = false;
    for (let k = 0; k < 400 && !g.state.winner && g.state.turnNumber === turn && g.state.activePlayer === 'runner'; k++) {
      const before = g.state;
      if (!g.step()) break;
      const a = g.last as GameAction | undefined;
      const id = a && (a as { cardInstanceId?: string }).cardInstanceId;
      const c = id ? findCardAnywhere(before, id) : undefined;
      if (a?.type === 'PLAY_OPERATION_OR_EVENT' && c && cardDef(c).title === 'Clean Getaway') played = true;
    }
    expect(played).toBe(true);
  });
});

// R-200 with R-54: report-40 T5, remote-2, Flyswatter (a code gate, End the run). Madani hosts two Chromatophores (not
// installed); the person used Madani's "install 1 hosted program" at the approach, put Chromatophores on Flyswatter (host
// ice gains barrier) and broke it with Principia (a fracter) for 1. The walk has no mid-run install step (Part 0's trace):
// a missing walk move, not a card fact, so pinned on its one board (coordinator's ruling, r-d/part0/rulings.md)
describe('R-200: a hosted program installed mid-run to break (pinned; a walk move, not a card fact)', () => {
  it('setup report-40 T5: Flyswatter rezzed on remote-2, Madani hosting Chromatophores, Principia installed', () => {
    const s = window('report-40', 5, 'remote-2', 'Flyswatter');
    expect(s.activeRun?.server).toBe('remote-2');
    expect(s.corp.servers['remote-2'].ice.some(c => c.isRezzed && cardDef(c).title === 'Flyswatter')).toBe(true);
    const rig = [...s.runner.rig.programs, ...s.runner.rig.hardware];
    expect(rig.map(c => cardDef(c).title)).toEqual(expect.arrayContaining(['Principia', 'Madani']));
  });
  it.fails('report-40 T5: the walk gets in (Madani installs Chromatophores, Principia breaks Flyswatter)', () => {
    expect(walkReaches(window('report-40', 5, 'remote-2', 'Flyswatter'))).toBe(true);
  });
});
