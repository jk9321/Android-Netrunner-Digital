import { describe, expect, it } from 'vitest';
import '../src/ai';
import { createAgent } from '../src/ai';
import { stealHit, unseenSteal } from '../src/ai/accessPrices';
import { damageWorth } from '../src/ai/damageClock';
import { CardInstance, GameState, activePrompt, createInitialGameState, executeAction, getCardDefinition } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { STANDARD_POOL_DECKS } from '../src/data/testDecks/standardPool';
import { installCorpForTest, newGame, startRunnerTurn } from './helpers';
import { inDecision } from './helpers/pricing';

/**
 * A steal's damage is priced on the board without the stolen card: the Corp can't score a stolen agenda (1.17.5: it is uninstalled), so the
 * danger of its score (Fujii Asset Retrieval's 2 net damage and what comes with it) is no part of what stealing it costs.
 */
const FUJII = '34040'; // 5/3: "When this agenda is scored or stolen, do 2 net damage."
const GIOAN = '35051'; // a rezzed one also does damage on the turn's first steal
const HEDGE_FUND = '30075';
const URTICA = '30045'; // an asset that can be advanced

/** The Runner's turn 8 of Flower in a Hurricane v `runner`: a known Fujii with `counters` behind the top ice of R&D, rezzed. */
function flower(seed: number, runner: string, at: { counters: number; grip: number; clicks: number; credits: number; corp: number }): GameState {
  const deck = (id: string) => STANDARD_POOL_DECKS.find(d => d.id === id)!;
  const s = { ...createInitialGameState(deckGameSetup(seed, deck('std-flower-in-a-hurricane'), deck(runner))), stops: { corp: 'ai', runner: 'ai' } } as GameState;
  Object.assign(s, { pendingPrompts: [], phase: 'runner_turn', activePlayer: 'runner', turnNumber: 8, turnStep: undefined });
  Object.assign(s.corp, { credits: at.corp, clicks: 0, remoteCounter: 2 });
  Object.assign(s.runner, { credits: at.credits, clicks: at.clicks });
  const take = (is: (c: CardInstance) => boolean): CardInstance => {
    const zone = s.corp.rd.some(is) ? s.corp.rd : s.corp.hq;
    return zone.splice(zone.findIndex(is), 1)[0];
  };
  const open = () => ({ ...take(c => getCardDefinition(c.cardCode).type_code === 'ice'), isRezzed: true, faceUp: true });
  const fujii = { ...take(c => c.cardCode === FUJII), isRezzed: false, faceUp: false, advancementCounters: at.counters, runnerKnows: true };
  s.corp.servers['remote-1'] = { ...structuredClone(s.corp.servers.hq), id: 'remote-1', name: 'remote-1', isRemote: true, ice: [open()], root: [fujii] };
  for (const id of ['hq', 'rd']) s.corp.servers[id].ice = [open()];
  while (s.corp.hq.length < 5) s.corp.hq.push(s.corp.rd.pop()!);
  while (s.runner.grip.length < at.grip) s.runner.grip.push(s.runner.stack.pop()!);
  while (s.runner.grip.length > at.grip) s.runner.stack.push(s.runner.grip.pop()!);
  return structuredClone(s);
}

/** The agendas the Runner has stolen when its turn is over. */
function stolen(s0: GameState): number {
  const agents = { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') };
  let s = s0;
  for (let i = 0; i < 90 && !s.winner && s.turnNumber === s0.turnNumber && s.activePlayer === 'runner'; i++) {
    const side = activePrompt(s)?.side ?? s.priority?.holder ?? s.activePlayer;
    s = executeAction(s, agents[side].chooseAction(structuredClone(s))!);
  }
  return s.runner.scoreArea.length;
}

describe('a steal is not charged for the score it stops', () => {
  it.each([
    ['4 counters', () => flower(5045, 'std-ribbon-factory', { counters: 4, grip: 4, clicks: 2, credits: 7, corp: 7 })],
    ['3 counters', () => flower(5429, 'std-bling-seb-is-new', { counters: 3, grip: 5, clicks: 2, credits: 3, corp: 8 })],
  ])('steals a known Fujii Asset Retrieval with %s behind one rezzed ice', (_, board) => {
    expect(stolen(board())).toBe(1);
  }, 60_000);

  it.each([['alone', false], ['beside a rezzed Phật (a steal toll)', true]])('prices its damage as on the board without it, %s', (_, toll) => {
    const s = newGame(5);
    startRunnerTurn(s);
    s.corp.credits = 9;
    s.corp.hq = s.corp.hq.map(c => ({ ...c, cardCode: HEDGE_FUND }));
    s.corp.rd = s.corp.rd.map(c => ({ ...c, cardCode: HEDGE_FUND }));
    const id = installCorpForTest(s, FUJII, 'remote1');
    if (toll) installCorpForTest(s, GIOAN, 'remote2', true);
    const card = Object.assign(s.corp.servers.remote1.root.find(c => c.instanceId === id)!, { advancementCounters: 4, runnerKnows: true });
    const gone = structuredClone(s);
    gone.corp.servers.remote1.root = [];
    const n = toll ? 3 : 2;
    const at = (b: GameState) => inDecision(b, 'runner', () => damageWorth(b, n, false, 3, true));
    const hit = inDecision(s, 'runner', () => stealHit(s, 'remote1', card, 3));
    expect(hit.damage).toBe(n);
    expect(hit.price).toBeCloseTo(at(gone), 9);
    expect(hit.price).toBeLessThan(at(s));
  });

  it('a facedown card the Runner has not seen prices the same whatever it is (10.2.2a)', () => {
    const price = (root: string, deck: string): number => {
      const s = newGame(5);
      startRunnerTurn(s);
      s.corp.credits = 9;
      s.corp.hq = s.corp.hq.map(c => ({ ...c, cardCode: HEDGE_FUND }));
      s.corp.rd = s.corp.rd.map((c, i) => ({ ...c, cardCode: i === 0 ? deck : i < 4 ? FUJII : HEDGE_FUND }));
      const id = installCorpForTest(s, root, 'remote1');
      const card = Object.assign(s.corp.servers.remote1.root.find(c => c.instanceId === id)!, { advancementCounters: 4 });
      return inDecision(s, 'runner', () => unseenSteal(s, 'remote1', 0, undefined, 3, { card }));
    };
    expect(price(FUJII, URTICA)).toBe(price(URTICA, FUJII));
  });
});
