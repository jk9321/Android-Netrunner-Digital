import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameState, createCardInstance, createInitialGameState, executeAction } from '../src/core';
import { createAgent } from '../src/ai';
import { CARDS } from '../src/ai/cards';
import { deckGameSetup } from '../src/data/decks';
import { newGame, startRunnerTurn } from './helpers';
import { inDecision } from './helpers/pricing';

/**
 * Into the Depths (33023): "Run any server. If successful, for each time you passed ice this run, resolve 1 of the following
 * that you have not yet resolved this run", so its bonus is one reward for each ice passed, up to its 3, and none on a server
 * with no ice.
 */
const DEPTHS = '33023';
const ICE = '30074'; // Whitespace
const bonus = (s: GameState, server?: string): number => inDecision(s, 'runner', () => CARDS[DEPTHS].run!(s, server).successBonus!);
/** The rewards R&D's run is priced at: over the price with no server named, one reward. */
const rewards = (s: GameState): number => bonus(s, 'rd') / bonus(s);

/** The Runner's turn with `ice` pieces of ice on R&D. */
function board(ice: number): GameState {
  const s = newGame(5);
  startRunnerTurn(s);
  s.corp.servers.rd.ice = Array.from({ length: ice }, () => createCardInstance(s, ICE));
  return s;
}

describe('Into the Depths is priced by the ice it passes', () => {
  it('one reward an ice on the server, up to 3, none with no ice', () => {
    expect(bonus(board(1))).toBeGreaterThan(0);
    for (const [ice, n] of [[0, 0], [1, 1], [2, 2], [3, 3], [4, 3]]) expect(rewards(board(ice))).toBeCloseTo(n);
  });

  it('in the run: the ice passed, one that has left since too, and the ice still ahead', () => {
    const s = board(2);
    const start = executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'rd' });
    const at = (run: Partial<NonNullable<GameState['activeRun']>>, left = 2): GameState => {
      const g = structuredClone(start);
      Object.assign(g.activeRun!, run);
      g.corp.servers.rd.ice = g.corp.servers.rd.ice.slice(0, left);
      return g;
    };
    expect(rewards(at({ phase: 'approach_ice', icePosition: 1, icePassed: 0 }))).toBeCloseTo(2);
    expect(rewards(at({ phase: 'movement', icePosition: 1, icePassed: 1 }))).toBeCloseTo(2); // outer ice passed, one ahead
    expect(rewards(at({ phase: 'approach_ice', icePosition: 0, icePassed: 1 }))).toBeCloseTo(2);
    expect(rewards(at({ phase: 'approach_ice', icePosition: 0, icePassed: 1 }, 1))).toBeCloseTo(2); // the passed ice trashed since
    expect(rewards(at({ phase: 'movement', icePosition: 1, positionEmpty: true, icePassed: 0 }, 1))).toBeCloseTo(1); // left before it was passed
    expect(rewards(at({ phase: 'approach_server', icePosition: null, icePassed: 2 }))).toBeCloseTo(2);
  });

  it("Jeff's game #139: the last click is not spent on it at a remote with no ice, and its run goes where the ice is", () => {
    const r = JSON.parse(readFileSync(new URL('./fixtures/human-games/report-139.json', import.meta.url), 'utf8'));
    let s: GameState = { ...createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck)), stops: r.startStops };
    const at: Record<number, GameState> = {};
    r.moves.slice(0, 177).forEach((m: Parameters<typeof executeAction>[1], i: number) => {
      at[i] = s;
      s = executeAction(s, m);
    });
    const depths = at[175].runner.grip.find(c => c.cardCode === DEPTHS)!;
    const pick = createAgent('runner', 'normal').chooseAction(at[175]);
    expect(pick).not.toMatchObject({ cardInstanceId: depths.instanceId });
    const server = createAgent('runner', 'normal').chooseAction(at[176]);
    const chosen = server?.type === 'RESOLVE_PROMPT' && server.choice.kind === 'effect_choice' ? server.choice.optionId : undefined;
    expect(chosen && at[176].corp.servers[chosen]?.ice.length).toBeGreaterThan(0);
  }, 60000);
});
