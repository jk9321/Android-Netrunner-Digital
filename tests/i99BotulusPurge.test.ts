import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameAction, GameState, createInitialGameState, executeAction, getLegalActions } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { createAgent } from '../src/ai';
import { withDiagnostics } from '../src/ai/diagnostics';
import { corpCandidates, purgeLive, purgeTriggered } from '../src/ai/corp/candidates';
import { inDecision } from '../src/ai/handValues';
import { botulusBreaks } from '../src/ai/runs';
import { corpDecisionView } from '../src/ai/turnPlanner';

/**
 * GitHub issue #99 (netrunner-ai/bug-reports/issue-99-triage.md, ruling issue-99-ruling.md; F243, F244). Jeff's game:
 * Botulus on an unrezzed Sleipnir in an empty remote, and the Corp spent T9, T10 and T12 on whole-turn purges.
 *
 * Rules (Comprehensive Rules v26.03): 5.2.6h the Corp's basic action "click, click, click: Purge virus counters";
 * 10.1.2 a purge removes every virus counter hosted on cards; 5.7.1d the Runner's turn formally begins (Botulus: "when
 * your turn begins, place 1 virus counter on this program") before it takes any action (5.7.1f). So on the Corp's turn
 * the Runner always meets Sleipnir with one more counter than Botulus holds now, and after a purge with 1.
 *
 * F243: runs.ts botulusBreaks counts that counter on a Corp-turn board (the hold walk's own read). F244: a purge of
 * counters alone goes back to the order's credit test (a purge a card reacts to keeps F225's exemption). F245: a
 * Botulus counter is worth the subroutine it breaks, not a flat 3.
 * Move numbers index the fixture's moves (the board before that move): 122 T9 (5 counters), 135 T10 (1), 159 T12 (2).
 */

interface Saved {
  config: { seed: number; corpDeck: never; runnerDeck: never };
  startStops?: GameState['stops'];
  moves: GameAction[];
  state: GameState;
}
const saved: Saved = JSON.parse(readFileSync(new URL('./fixtures/human-games/report-99.json', import.meta.url), 'utf8'));
const f136 = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/f136/${name}.json`, import.meta.url), 'utf8'));
const botulus1041 = (): GameState => JSON.parse(readFileSync(new URL('./fixtures/purge-botulus-1041-t21.json', import.meta.url), 'utf8'));
const SLEIPNIR = 'inst-47';

function replayTo(at: number): GameState {
  let s = createInitialGameState(deckGameSetup(saved.config.seed, saved.config.corpDeck, saved.config.runnerDeck));
  if (saved.startStops) s = { ...s, stops: saved.startStops };
  for (let i = 0; i < at; i++) s = executeAction(s, saved.moves[i]);
  return s;
}

const sleipnir = (s: GameState) => s.corp.servers['remote-1'].ice.find(c => c.instanceId === SLEIPNIR)!;
const virus = (s: GameState) => s.runner.rig.programs.find(c => c.cardCode === '30004')!.tokens?.virus ?? 0;

/** The order's purge candidate on `s`, in the Corp's decision frame: behind (fails the credit test) or not. */
function orderedPurge(s: GameState) {
  const view = corpDecisionView(s);
  return inDecision(view, 'corp', () => corpCandidates(view, getLegalActions(s, 'corp'), { held: null, freeExhausted: false }).find(c => c.action.type === 'PURGE_VIRUS'));
}

/** The Normal Corp's pick on `s` and its look-ahead's candidates. */
function decide(s: GameState) {
  return withDiagnostics(d => {
    let cands: GameAction[] = [];
    d.onCandidates = (side, _v, actions) => {
      if (side === 'corp' && !cands.length) cands = [...actions];
    };
    return { pick: createAgent('corp', 'normal').chooseAction(structuredClone(s)), cands };
  });
}

describe('#99: the Corp purges Botulus on an empty remote', () => {
  it('the fixture replays to the three purges', () => {
    for (const at of [122, 135, 159]) expect(saved.moves[at].type).toBe('PURGE_VIRUS');
    expect([122, 135, 159].map(at => virus(replayTo(at)))).toEqual([5, 1, 2]);
  });

  it('F243: on the Corp\'s turn Botulus breaks one more subroutine than it holds counters (5.7.1d); on the Runner\'s, what it holds', () => {
    const t12 = replayTo(159);
    expect(t12.activePlayer).toBe('corp');
    expect(botulusBreaks(t12, sleipnir(t12))).toBe(3);
    // The report's own snapshot: the Runner's turn under way, its counter placed
    const now = saved.state;
    expect(now.activePlayer).toBe('runner');
    expect(virus(now)).toBe(1);
    expect(botulusBreaks(now, sleipnir(now))).toBe(1);
  });

  it('F244: a counters-only purge takes the credit test; a purge a card reacts to does not', () => {
    expect(purgeLive(botulus1041())).toBe(true);
    expect(purgeTriggered(botulus1041())).toBe(false);
    expect(purgeTriggered(f136('nrdb-1961-t8'))).toBe(true); // Physarum Entangler's virus_purged
    // T10: one counter, which comes straight back as the Runner's turn begins: the purge is worth less than three credits
    expect(orderedPurge(replayTo(135))?.behind).toBe(true);
  }, 60000);

  it('T10 (1 counter): the Normal Corp does not purge, and the purge is not in its look-ahead', () => {
    const { pick, cands } = decide(replayTo(135));
    expect(cands.some(a => a.type === 'PURGE_VIRUS')).toBe(false);
    expect(pick.type).not.toBe('PURGE_VIRUS');
  }, 120000);

  // F245: each Botulus counter is worth the subroutine it breaks, dearest first, after the one the Runner's next turn
  // places; on an empty remote's ice only the first counter counts (systemGateway.ts botulusCounters). Before, every
  // counter read the 3 cap (T9: 5 counters, 15 credits, on the ice of a remote with nothing in it)
  for (const [at, turn] of [[122, 'T9 (5 counters)'], [159, 'T12 (2 counters)']] as const)
    it(`${turn}: the Normal Corp does not purge (F245)`, () => {
      const { pick, cands } = decide(replayTo(at));
      expect(cands.some(a => a.type === 'PURGE_VIRUS')).toBe(false);
      expect(pick.type).not.toBe('PURGE_VIRUS');
    }, 120000);
});
