/**
 * R-284 (brief netrunner-ai/runner-rework/briefs/rd-284-taka-program-credits.md; step 0 r-d/r284/step0-trace.md and its
 * ruling): credits a card lets the Runner spend only to use programs (Trickster Taka during runs, Mantle) pay only a
 * program's costs: a break plan's breaks and boosts, and its stealth part (both cards are Stealth). They never pay an
 * "unless pays" subroutine, a toll, a trace, the ice's own break or a breach's trash cost. Rules 1.10.4b ("for the
 * specified actions or abilities" only), against 1.10.4c (a time period alone: any purpose, Methuselah); 1.10.4d.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HeuristicCorpAI, createAgent } from '../src/ai';
import { CARDS } from '../src/ai/cards';
import { runLine } from '../src/ai/runner/runLine';
import { accessPurse } from '../src/ai/runner/walkWorth';
import { runnerDecisionView } from '../src/ai/turnPlanner';
import { GameAction, GameState, activePrompt, createCardInstance, createInitialGameState, executeAction, getCardScript } from '../src/core';
import { ALL_CARDS } from '../src/data/cards';
import { abilityPurpose, addCounters, availableCredits, isStealth } from '../src/core/engine/cardEffects';
import { runEventOptions } from '../src/ai/prompts';
import { deckGameSetup } from '../src/data/decks';
import { installCorpForTest, installIceForTest, newGame, run, startRunnerTurn } from './helpers';
import { inDecision } from './helpers/pricing';

const TAKA = '26009', MANTLE = '26088', CLEAVER = '30006', PALISADE = '30072', PAYWALL = '36052', ANTHILL = '35072', AGENDA = '30044', WHITESPACE = '30074', PHYSARUM = '34082', BAKER = '36015';

/** A card of `code` in the rig, with `credits` on it. */
function rig(s: GameState, code: string, kind: 'programs' | 'resources', credits: number): string {
  const c = createCardInstance(s, code);
  c.isRezzed = true;
  s.runner.rig[kind].push(c);
  if (credits) addCounters(c, 'credit', credits);
  return c.instanceId;
}
const blank = (s: GameState) => {
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.memoryUnitsUsed = 0;
};
/** The same board with no credits on the program-only payers: what the walk may spend must be the same. */
const emptied = (s: GameState): GameState => {
  const x = structuredClone(s);
  for (const c of [...x.runner.rig.programs, ...x.runner.rig.resources]) if (CARDS[c.cardCode]?.programRunCredits) c.tokens = { ...c.tokens, credit: 0 };
  return x;
};
const ask = (s: GameState, server: string) => inDecision(s, 'runner', () => runLine(s, server, {}));
const kindOf = (s: GameState) => s.runner.rig.programs.concat(s.runner.rig.resources);

describe('R-284: program-only credits, the #90 T10 board (issue #90, seed 2168360490)', () => {
  const report = JSON.parse(readFileSync('tests/fixtures/human-games/report-90.json', 'utf8'));
  const at = (n: number): GameState => {
    let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
    if (report.startStops) s = { ...s, stops: report.startStops };
    for (const m of (report.moves as GameAction[]).slice(0, n)) s = executeAction(s, m);
    return s;
  };
  // Move 171: the Runner's T10, 4 credits, Trickster Taka 2; remote-4 is a rezzed Event Horizon (two "unless the Runner
  // pays 3" subroutines) over an unrezzed card
  const T10 = 171;

  it('the walk no longer plans to pay both Event Horizon subroutines out of 4 credits and Taka\'s 2', () => {
    const s = at(T10);
    expect(s.runner.credits).toBe(4);
    const view = runnerDecisionView(s);
    const a = ask(view, 'remote-4');
    const pays = a.line.filter(st => st.kind === 'unless' && st.answer === 'pay').length;
    expect(pays * 3).toBeLessThanOrEqual(s.runner.credits);
    // Taka's credits buy nothing on this board: the line is worth what it is with them gone
    expect(a.worth).toBeCloseTo(ask(runnerDecisionView(emptied(s)), 'remote-4').worth, 6);
  });

  it('played through the agents, the Runner never pays an Event Horizon subroutine and then sees the run end on the next', () => {
    let x = at(T10);
    const runner = createAgent('runner'), corp = new HeuristicCorpAI();
    const from = x.log.length;
    for (let i = 0; i < 120 && !x.winner && x.turnNumber === 10 && x.activePlayer === 'runner'; i++) {
      const p = activePrompt(x);
      const side = p ? p.side : (x.priority?.holder ?? x.activePlayer);
      x = executeAction(x, (side === 'corp' ? corp : runner).chooseAction(structuredClone(x)));
    }
    const log = x.log.slice(from).map(l => (l as { message?: string }).message ?? '');
    const paid = log.findIndex(m => m.includes('(Event Horizon)') && m.startsWith('Runner paid'));
    if (paid >= 0) expect(log.slice(paid + 1).some(m => m.includes('The run was ended (Event Horizon)'))).toBe(false);
  });
});

describe('R-284: program-only credits pay a program\'s break, planning and live', () => {
  for (const [name, code, kind] of [['Trickster Taka', TAKA, 'resources'], ['Mantle', MANTLE, 'programs']] as const) {
    it(`${name}'s 1 credit pays Cleaver's break through Palisade on HQ with an empty pool, and the run gets in`, () => {
      const s = newGame();
      blank(s);
      startRunnerTurn(s);
      s.runner.credits = 0;
      rig(s, CLEAVER, 'programs', 0);
      rig(s, code, kind, 1);
      installIceForTest(s, PALISADE, 'hq', true);
      const planned = ask(s, 'hq');
      expect(planned.reaches).toBe(true);
      expect(planned.line[0]).toMatchObject({ kind: 'break' });
      // Live: the run under way at the ice
      let x = run(s, 'hq');
      for (let i = 0; i < 40 && x.activeRun && !(x.activeRun.phase === 'encounter_ice' && !activePrompt(x)); i++) x = executeAction(x, createAgent('runner').chooseAction(structuredClone(x)));
      expect(x.activeRun?.phase).toBe('encounter_ice');
      expect(ask(x, 'hq').reaches).toBe(true);
      expect(availableCredits(x, 'runner', { kind: 'program', card: kindOf(x).find(c => c.cardCode === CLEAVER)! })).toBe(1);
    });
  }
});

describe('R-284 with the engine of R-287 (beta ba3011ff): a program\'s own ability cost besides its breaks', () => {
  it('Physarum Entangler\'s bypass (1 a subroutine) is paid from Taka\'s 2 with an empty pool: the line bypasses Whitespace', () => {
    const s = newGame();
    blank(s);
    startRunnerTurn(s);
    s.runner.credits = 0;
    rig(s, TAKA, 'resources', 2);
    const ice = installIceForTest(s, WHITESPACE, 'remote1', true);
    rig(s, PHYSARUM, 'programs', 0);
    s.runner.rig.programs.find(c => c.cardCode === PHYSARUM)!.hostedOnId = ice;
    installCorpForTest(s, AGENDA, 'remote1');
    const a = ask(s, 'remote1');
    expect(a.line[0]).toMatchObject({ kind: 'bypass' });
    expect(a.reaches).toBe(true);
    expect(ask(emptied(s), 'remote1').reaches).toBe(false);
  });

  it('Baker\'s redirect (1 stealth credit, its own ability) is paid from Taka\'s 1 on its Archives run', () => {
    const s = newGame();
    blank(s);
    startRunnerTurn(s);
    s.runner.credits = 0;
    rig(s, TAKA, 'resources', 1);
    rig(s, BAKER, 'programs', 0);
    const redirect = (x: GameState) => inDecision(x, 'runner', () => runLine(x, 'archives', runEventOptions(BAKER, x, 'archives'))).line.find(st => st.kind === 'redirect');
    expect(redirect(s)).toMatchObject({ kind: 'redirect', server: expect.any(String) });
    expect(redirect(emptied(s))?.server ?? null).toBe(null);
  });
});

describe('R-284: program-only credits never pay an "unless pays" subroutine (Mantle, Paywall)', () => {
  it('planning: Mantle\'s credit does not pay Paywall\'s "end the run unless the Runner pays 1"', () => {
    const s = newGame();
    blank(s);
    startRunnerTurn(s);
    s.runner.credits = 1; // Paywall's encounter takes it
    rig(s, MANTLE, 'programs', 1);
    installIceForTest(s, PAYWALL, 'remote1', true);
    installCorpForTest(s, AGENDA, 'remote1');
    const a = ask(s, 'remote1');
    expect(a.line.some(st => st.kind === 'unless' && st.answer === 'pay')).toBe(false);
    expect(a.worth).toBeCloseTo(ask(emptied(s), 'remote1').worth, 6);
  });
});

describe('R-284: the breach purse leaves program-only credits out (rules 1.10.4b: a trash cost is no program use)', () => {
  it('Taka\'s 1 left after the line does not pay a loaded Anthill Excavation Contract\'s trash cost 1 on an empty pool', () => {
    const s = newGame();
    blank(s);
    startRunnerTurn(s);
    s.runner.credits = 0;
    rig(s, TAKA, 'resources', 1);
    const id = installCorpForTest(s, ANTHILL, 'remote1', true);
    addCounters(s.corp.servers.remote1.root.find(c => c.instanceId === id)!, 'credit', 8);
    expect(ask(s, 'remote1').worth).toBeCloseTo(ask(emptied(s), 'remote1').worth, 6);
  });

  it('the live access purse: the pool is the pool, and Taka\'s credits are no run-only money', () => {
    let s = newGame();
    blank(s);
    startRunnerTurn(s);
    s.runner.credits = 5;
    rig(s, TAKA, 'resources', 2);
    s = run(s, 'archives');
    const purse = inDecision(s, 'runner', () => accessPurse(s));
    expect(purse.pool).toBe(5);
    expect(purse.runOnly).toBe(0);
  });
});

describe('R-284: which cards are program-only payers (the engine owns it, the CardAI flag follows; red team S1, A1)', () => {
  // A board the engine built with a run under way (not access only): Taka's paysFor reads the run
  const turn = () => {
    const g = newGame();
    startRunnerTurn(g);
    return g;
  };
  const live = run(turn(), 'archives');
  expect(live.activeRun && !live.activeRun.accessOnly).toBe(true);
  // One icebreaker and one program that is not one: a payer for "icebreakers only" can't pass on one card
  const programs = [createCardInstance(live, CLEAVER), createCardInstance(live, '30007')];
  const runnerCodes = ALL_CARDS.filter(c => c.side_code === 'runner').map(c => c.code);
  /** paysFor takes the cost of every program's own ability (the engine's abilityPurpose) and no install, play or trash cost (programRunCredits' doc). */
  const programOnly = (s: GameState, code: string) => {
    const pays = getCardScript(code)?.paysFor;
    if (!pays) return false;
    const self = createCardInstance(s, code);
    return programs.every(card => pays(s, self, abilityPurpose(card)!)) && !(['install', 'play', 'trash'] as const).some(kind => programs.some(card => pays(s, self, { kind, card })));
  };

  it('on a live run: the Runner cards whose engine paysFor takes programs\' costs carry programRunCredits, and only those', () => {
    const engine = runnerCodes.filter(code => programOnly(live, code)).sort();
    const flagged = runnerCodes.filter(code => CARDS[code]?.programRunCredits).sort();
    expect(flagged).toEqual(engine);
    expect(engine).toEqual(expect.arrayContaining([TAKA, MANTLE]));
  });

  it('negative control: with no run under way Taka pays no program (why the sweep needs the run; downfallRunner 26009)', () => {
    expect(programOnly(turn(), TAKA)).toBe(false);
    expect(programOnly(turn(), MANTLE)).toBe(true);
  });

  it('every program-only payer is a Stealth card: a program plan\'s stealth part may spend the walk\'s programs sum', () => {
    for (const code of runnerCodes.filter(code => CARDS[code]?.programRunCredits)) expect([code, isStealth(createCardInstance(live, code))]).toEqual([code, true]);
  });
});
