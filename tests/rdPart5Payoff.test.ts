// R-D Part 5 (tracker R-193, second half; brief netrunner-ai/runner-rework/briefs/rd-part5-payoff.md rev 1; red team
// adversarial/2026-12-03-rd-part5/findings.md; Corp co-read r-d/part5/corp-coread-rev0.md). A run card's "if successful"
// credits (rules 6.7.4, 6.9.5a: gained as the run becomes successful, before the breach, 6.9.5b) are one number
// (walkWorth.ts successGain), priced by the walk on the credit owner's slide from the success end's pool (EndParts.payoff)
// and carried on the success end board by the planner's runOutcome (F2) and the ranking's row (F3), each giving back what W1
// holds of them, so the board's owners price the gain once. Clean Getaway: "Run any server. If successful, gain 6[credit]."
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai'; // the AI entry: corpPortOwners.ts fills the Corp ports and index.ts registers the oracle's play-out
import { ALL_CARDS, GameAction, GameState, activePrompt, createCardInstance, createInitialGameState, executeAction } from '../src/core';
import { HeuristicRunnerAI } from '../src/ai/runnerAI';
import { deckGameSetup } from '../src/data/decks';
import { runEventOptions } from '../src/ai/prompts';
import { simulate } from '../src/ai/promptOutcome';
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

/** The ranking's finite rows on a person's board (the Runner at `points` where given), best first, labelled by type and card code. */
function ranked(file: string, j: number, points?: number): { rows: { label: string; score: number; id?: string }[]; move: { type: string; cardInstanceId?: string } } {
  const { s, memory, move } = personBoard(file, j);
  if (points !== undefined) s.runner.score = points;
  const agent = new HeuristicRunnerAI();
  for (const [k, v] of memory) agent.knownCards().set(k, v);
  const code = (id?: string) => (id ? [...s.runner.grip, ...s.runner.rig.resources, ...s.runner.rig.programs, ...s.runner.rig.hardware].find(c => c.instanceId === id)?.cardCode : undefined);
  // Ranked as real play frames it: the Runner's side and decision frame (runner/core.ts; the agent's chooseAction)
  const board = structuredClone(s);
  const rows = inDecision(board, 'runner', () => agent.rankMainActions(board))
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

  // Framed as the Runner (as real play ranks). Spin Doctor's spent (cards/systemGateway.ts) reads each facedown Archives
  // card (2 here) at archivesAgendaShare (the pool's share times K.archivesOpenShare with Archives open), so
  // trashing the rezzed Spin Doctor is not worth the remote-1 run: Eru first, Clean Getaway below it. Since the damage clock
  // reads the Corp's hand chance two runs rank above the install (remote-2 2.39, R&D 2.19; Eru 2.03), so the pin is the
  // payoff's own: Clean Getaway (1.32) below the person's install. At the game's 5 points a 2-point steal wins, and since R-544
  // that chance alone lifts every HQ run over the install (Clean Getaway 4.38, Eru 2.08): the control stands at 3 points,
  // where no single steal but a 4-pointer wins and the 6 credits are what is judged
  it('P4 (the rich-pool control): report-44 T6 (18 credits): Clean Getaway ranks below the person\'s Eru install', () => {
    const { rows, move } = ranked('report-44', 95, 3);
    const eru = rows.find(r => r.id === move.cardInstanceId)!;
    expect(eru.label).toBe('INSTALL_CARD:34007');
    const cg = rows.find(r => r.label === `PLAY_OPERATION_OR_EVENT:${CLEAN_GETAWAY}`)!;
    expect(cg.score).toBeLessThan(eru.score);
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

  // Red team P3: the card's credits come only on its own run's success (cardSucceeded: `breach && !e.reran`, rules 6.9.5a,
  // 5.2.7f). LEO Construction (the Corp's identity) ends the Clean Getaway run by trashing Brân; the rerun is a new run that
  // is not Clean Getaway's, so its breach pays no 6. Board: the joint hunt's aln815-T14 (rd-cp fixture), Alarm Clock answered
  // no, with clicks to click through Brân's subroutines so LEO's stop is the Corp's answer (rdCpFix E 6b). Learned round 1
  // part 2: the walk reads Brân at its iceWorth (4.75, was 1), so with more clicks than 4 the rerun makes LEO's end the
  // Corp's loss and the walk's worst case is LEO kept; the board keeps 4.
  // Learned round 1 part 7 (pin-gate triage D #25): under the Runner's shipped round 1 table the walk predicts no Corp stop at
  // 4 clicks and 19 credits (consistent with the Corp's own read), so the board is re-picked where the walk still predicts
  // LEO's end and the rerun: 5 clicks, 16 credits (a scan of 2-8 clicks and 16/19/22 credits; 3 clicks at 22 also reruns)
  it('P3: a Clean Getaway run into LEO that reruns pays out no payoff; with LEO spent, the same run pays it', () => {
    const f = JSON.parse(readFileSync('tests/fixtures/rd-cp/aln815-T14-n.json', 'utf8')) as { state: GameState };
    const p = activePrompt(f.state)!;
    const s = structuredClone(simulate(f.state, { type: 'RESOLVE_PROMPT', player: 'runner', promptId: p.id, choice: { kind: 'effect_choice', optionId: 'no' } } as GameAction)!);
    expect(s.runner.credits).toBe(19);
    s.runner.clicks = 5;
    s.runner.credits = 16;
    const o = runEventOptions(CLEAN_GETAWAY, s);
    const l = inDecision(s, 'runner', () => runLine(s, 'hq', o));
    expect(l.reaches).toBe(true);
    expect(l.end?.reran).toBe(true);
    expect(l.parts!.payoff).toBe(0);
    const row = inDecision(s, 'runner', () => runRow(s, 'hq', o));
    expect(row.gain).toBeUndefined();
    const out = inDecision(s, 'runner', () => runOutcome(s, 'hq', o))!;
    const plain = inDecision(s, 'runner', () => runOutcome(s, 'hq'))!;
    expect(out.after.runner.credits).toBe(plain.after.runner.credits);
    // The control: LEO spent this turn, the run is not ended, so it succeeds as Clean Getaway's own and pays the 6
    const spent = { ...s, turnFlags: { ...s.turnFlags, 'ability:inst-1:0': 1 } };
    const c = inDecision(spent, 'runner', () => runLine(spent, 'hq', o));
    expect(c.end?.reran).toBeUndefined();
    expect(c.parts!.payoff).toBeGreaterThan(0);
  }, 300_000);

  it('no money event, no change: a plain run\'s row carries no gain', () => {
    const s = openHq(3);
    giveCard(s, 'runner', CLEAN_GETAWAY);
    const row = inDecision(s, 'runner', () => runRow(s, 'hq'));
    expect(row.gain).toBeUndefined();
    expect(row.payoff).toBeUndefined();
  });
});
