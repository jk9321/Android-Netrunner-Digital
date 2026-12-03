// R-D Part 5 (tracker R-193, second half; brief netrunner-ai/runner-rework/briefs/rd-part5-payoff.md rev 1; red team
// adversarial/2026-12-03-rd-part5/findings.md; Corp co-read r-d/part5/corp-coread-rev0.md). A run card's "if successful"
// credits (rules 6.7.4, 6.9.5a: gained as the run becomes successful, before the breach, 6.9.5b) are one number
// (walkWorth.ts successGain), priced by the walk on the credit owner's slide from the success end's pool (EndParts.payoff)
// and carried on the success end board by the planner's runOutcome (F2) and the ranking's row (F3), each giving back what W1
// holds of them, so the board's owners price the gain once. Clean Getaway: "Run any server. If successful, gain 6[credit]."
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ALL_CARDS, GameState, createCardInstance, createInitialGameState, executeAction } from '../src/core';
import { HeuristicRunnerAI } from '../src/ai/runnerAI';
import { deckGameSetup } from '../src/data/decks';
import { runEventOptions } from '../src/ai/prompts';
import { runOutcome, runRow } from '../src/ai/runner/read';
import { runLine } from '../src/ai/runner/runLine';
import { giveCard, newGame, startRunnerTurn } from './helpers';
import { inDecision } from './helpers/pricing';

const CLEAN_GETAWAY = '35014';
const TRANSFER = '35017';
const RED_TEAM = '30018';
const AGENDA_3 = ALL_CARDS.find(d => d.type_code === 'agenda' && d.agenda_points === 3 && d.pack_code === 'sg')!.code;

/** A person's board: the recorded moves replayed to move `j`, with an observer Runner's memory (count.ts's ask). */
function personBoard(file: string, j: number): { s: GameState; memory: Map<string, string>; move: { type: string; cardInstanceId?: string } } {
  const r = JSON.parse(readFileSync(`tests/fixtures/human-games/${file}.json`, 'utf8'));
  let s: GameState = r.startsAt === 'state' ? structuredClone(r.state) : createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
  if (r.startsAt !== 'state' && r.startStops) s = { ...s, stops: r.startStops };
  const obs = new HeuristicRunnerAI();
  for (let k = 0; k < j; k++) {
    obs.observe(s);
    s = executeAction(s, r.moves[k]);
  }
  obs.observe(s);
  return { s, memory: new Map(obs.knownCards()), move: r.moves[j] };
}

/** The ranking's finite rows on a person's board, best first, labelled by type and card code. */
function ranked(file: string, j: number): { rows: { label: string; score: number; id?: string }[]; move: { type: string; cardInstanceId?: string } } {
  const { s, memory, move } = personBoard(file, j);
  const agent = new HeuristicRunnerAI();
  for (const [k, v] of memory) agent.knownCards().set(k, v);
  const code = (id?: string) => (id ? [...s.runner.grip, ...s.runner.rig.resources, ...s.runner.rig.programs, ...s.runner.rig.hardware].find(c => c.instanceId === id)?.cardCode : undefined);
  const rows = agent
    .rankMainActions(structuredClone(s))
    .filter(r => Number.isFinite(r.score))
    .map(r => ({ label: `${r.action.type}${'cardInstanceId' in r.action ? ':' + code(r.action.cardInstanceId) : ''}`, score: r.score, id: 'cardInstanceId' in r.action ? r.action.cardInstanceId : undefined }));
  return { rows, move };
}

/** An open HQ (no ice) holding `hq`, the Runner's turn on `credits`. */
function openHq(credits: number, hq: string[] = []): GameState {
  const s = newGame();
  startRunnerTurn(s);
  s.runner.credits = credits;
  s.corp.hq = hq.map(c => createCardInstance(s, c));
  s.runner.grip = [];
  return s;
}

describe('R-D Part 5: a money run event\'s payoff on the success end board', () => {
  it('P1: report-35 T7 (3 clicks, 4 credits, 2 tags): the person\'s Clean Getaway ranks first', () => {
    const { rows, move } = ranked('report-35', 95);
    expect(rows[0].label).toBe(`PLAY_OPERATION_OR_EVENT:${CLEAN_GETAWAY}`);
    expect(rows[0].id).toBe(move.cardInstanceId);
  }, 60_000);

  it('P2: report-43 T1 (2 clicks, 3 credits): the person\'s Clean Getaway ranks first', () => {
    const { rows, move } = ranked('report-43', 15);
    expect(rows[0].label).toBe(`PLAY_OPERATION_OR_EVENT:${CLEAN_GETAWAY}`);
    expect(rows[0].id).toBe(move.cardInstanceId);
  }, 60_000);

  it('P3: report-52 T7: Clean Getaway ranks second, behind Conduit\'s R&D run', () => {
    const { rows } = ranked('report-52', 110);
    expect(rows[0].label).toBe('USE_ABILITY:30024');
    expect(rows[1].label).toBe(`PLAY_OPERATION_OR_EVENT:${CLEAN_GETAWAY}`);
  }, 60_000);

  it('P4 (the rich-pool control): report-44 T6 (18 credits): the person\'s Eru install stays first, Clean Getaway below it', () => {
    const { rows, move } = ranked('report-44', 95);
    expect(rows[0].id).toBe(move.cardInstanceId);
    expect(rows[0].label).toBe('INSTALL_CARD:34007');
    const cg = rows.find(r => r.label === `PLAY_OPERATION_OR_EVENT:${CLEAN_GETAWAY}`)!;
    expect(cg.score).toBeLessThan(rows[0].score);
  }, 60_000);

  it('P5: the walk prices the 6 on the owner\'s slide: above 6 to a broke Runner, below 6 to a rich one', () => {
    const payoff = (credits: number) => {
      const s = openHq(credits);
      return inDecision(s, 'runner', () => runLine(s, 'hq', runEventOptions(CLEAN_GETAWAY, s)).parts!.payoff);
    };
    expect(payoff(1)).toBeGreaterThan(6);
    expect(payoff(25)).toBeLessThan(6);
  });

  it('P6: runOutcome\'s success end board carries the 6, and its worth no longer holds them', () => {
    const s = openHq(3);
    const cg = inDecision(s, 'runner', () => runOutcome(s, 'hq', runEventOptions(CLEAN_GETAWAY, s)))!;
    const plain = inDecision(s, 'runner', () => runOutcome(s, 'hq'))!;
    expect(cg.after.runner.credits).toBe(plain.after.runner.credits + 6);
    // An empty HQ: the breach is nothing either way, so the worths differ by nothing once the payoff is given back
    expect(cg.worth).toBeCloseTo(plain.worth, 9);
  });

  it('P7: Red Team\'s after board moves the take from the card to the pool: no credit is made', () => {
    const s = openHq(2);
    const team = createCardInstance(s, RED_TEAM);
    team.tokens.credit = 12;
    s.runner.rig.resources.push(team);
    const o = runEventOptions(RED_TEAM, s);
    expect(o.successFrom).toBe(team.instanceId);
    const out = inDecision(s, 'runner', () => runOutcome(s, 'hq', o))!;
    const card = out.after.runner.rig.resources.find(c => c.instanceId === team.instanceId)!;
    expect(card.tokens.credit).toBe(9);
    expect(out.after.runner.credits + (card.tokens.credit ?? 0)).toBe(2 + 12);
  });

  it('P5 (win weight): on match point the gain buys nothing in the share that wins: W1 holds (1 - win) of it, and the row gives that back', () => {
    const s = openHq(3, [AGENDA_3, AGENDA_3]);
    s.runner.score = 4;
    const o = runEventOptions(CLEAN_GETAWAY, s);
    const a = inDecision(s, 'runner', () => runLine(s, 'hq', o));
    expect(a.parts!.win).toBeGreaterThan(0);
    expect(a.parts!.payoff).toBeGreaterThan(0);
    const row = inDecision(s, 'runner', () => runRow(s, 'hq', o));
    expect(row.gain).toBe(6);
    expect(row.payoff).toBeCloseTo((1 - a.parts!.win) * a.parts!.payoff, 9);
  });

  it('Transfer of Wealth: the gain is sized at the success end\'s Corp credits; the Corp\'s loss is counted once, in successBonus (K2)', () => {
    const s = openHq(3);
    s.corp.credits = 1;
    const o = runEventOptions(TRANSFER, s);
    expect(o.successTake).toEqual({ upTo: 3, per: 2 });
    expect(o.successCredits).toBeUndefined();
    const out = inDecision(s, 'runner', () => runOutcome(s, 'hq', o))!;
    const plain = inDecision(s, 'runner', () => runOutcome(s, 'hq'))!;
    expect(out.after.runner.credits).toBe(plain.after.runner.credits + 2);
    // The Corp's credits on the after board are not moved by the card (its loss stays in successBonus, K2)
    expect(out.after.corp.credits).toBe(s.corp.credits);
  });

  it('no money event, no change: a plain run\'s row carries no gain', () => {
    const s = openHq(3);
    giveCard(s, 'runner', CLEAN_GETAWAY);
    const row = inDecision(s, 'runner', () => runRow(s, 'hq'));
    expect(row.gain).toBeUndefined();
    expect(row.payoff).toBeUndefined();
  });
});
