/**
 * F173 (brief netrunner-ai/untangle/briefs/f173-f171b-winning-steal.md: rev 1, rev 2 and the step-0 rulings Q-A to Q-F;
 * red team adversarial/2026-12-02-f173/findings.md; step 0 netrunner-ai/untangle/f173/step0/report.md): the Corp prices a
 * steal that ends the game as the game. Rules (Comprehensive Rules v26.03): 1.7.2a and 10.3.1c (the Runner wins at 7
 * agenda points, the moment it has them), 7.3.2 and 7.3.3 (a breach of Archives turns its facedown cards faceup and
 * accesses them all), 10.2.2a (the Corp does not know R&D's order), 1.16.10b (an additional cost to steal must be paid
 * in full, or the agenda is not stolen).
 * Boards: the joint checkpoint hunt's saved states (tests/fixtures/f171, each at the Corp's Anoetic Void prompt), edited
 * as named. Every agent pin asks the Normal Corp's decision (createAgent, as the batches play).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CardInstance, GameAction, GameState, getCardDefinition } from '../src/core';
import { createAgent } from '../src/ai';
import { GameRunner, rezCandidates } from '../src/ai/playout';
import { modelRezParts } from '../src/ai/rezModel';
import { centralStake, certainWin, rdAgendaOdds, runLoss, stake, stealPrice } from '../src/ai/corp/pools';
import { archivedAgendaLoss, evaluate } from '../src/ai/evaluate';
import { pointGain, stealWinWorth } from '../src/ai/valueModel';
import { PACE } from '../src/ai/effectValues';
import { turnsLeft } from '../src/ai/cardProfiles';

const board = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/f171/av-${name}.json`, import.meta.url), 'utf8')) as GameState;
/** n633 T12 out of its run (Corp 0, Runner 0, T12), with the scores and HQ given: a board to price stakes on. */
const priced = (corp: number, runner: number, hq?: number[]): GameState => {
  const s = board('n633-T12');
  s.activeRun = null;
  s.pendingPrompts = [];
  s.priority = null;
  s.corp.score = corp;
  s.runner.score = runner;
  if (hq) s.corp.hq = hq.map((p, i) => ({ ...s.corp.hq[0], instanceId: `pin-${i}`, cardCode: CODE[p] }) as CardInstance);
  return s;
};
// Proprionegation (2), Send a Message (3), Superconducting Hub (1); B-1001 (an asset) for a card that is not an agenda
const CODE: Record<number, string> = { 0: '34065', 1: '30070', 2: '35048', 3: '30069' };
const SENTINEL = (s: GameState) => evaluate(s, 'corp') - evaluate({ ...s, winner: 'runner' }, 'corp');

/** The exact expectation over every k-card set of `hq` (each set priced once: the game where it wins). */
function exact(s: GameState, hq: number[], k: number): number {
  const sets: number[][] = [];
  const go = (i: number, a: number[]) => {
    if (a.length === k) return void sets.push(a);
    for (let j = i; j < hq.length; j++) go(j + 1, [...a, hq[j]]);
  };
  go(0, []);
  return sets.reduce((n, set) => n + stealPrice(s, set.reduce((a, b) => a + b, 0)), 0) / sets.length;
}

describe('F173 commit 1: an access where some stolen set wins is priced by its sets', () => {
  // M1, the red team's q2 table (probes/q2.ts, the exact column; pointValue(7) - pointValue(runner) + pointValue(corp) a win)
  it.each([
    { hq: [2, 2, 2, 0], k: 3, corp: 4, runner: 5, want: 65 },
    { hq: [2, 2], k: 2, corp: 4, runner: 3, want: 87 },
    { hq: [2, 2, 0, 0], k: 2, corp: 4, runner: 3, want: 29.2 },
    { hq: [1, 1, 0, 0], k: 2, corp: 4, runner: 5, want: 20.8 },
  ])('M1: HQ $hq, $k accesses, Corp $corp Runner $runner: the exact mean over the access sets ($want)', ({ hq, k, corp, runner, want }) => {
    const s = priced(corp, runner, hq);
    const loss = stake(s, 'hq', { accesses: k }).loss;
    expect(loss).toBeCloseTo(exact(s, hq, k), 6);
    expect(loss).toBeCloseTo(want, 0);
  });

  it('M1 at one access is the per-card share, each agenda through stealPrice', () => {
    const s = priced(0, 5, [2, 2, 0, 0]);
    expect(stake(s, 'hq', { accesses: 1 }).loss).toBeCloseTo((2 * stealWinWorth(s, 'corp')) / 4, 6);
    expect(centralStake(s, '').hq).toBeCloseTo((2 * stealWinWorth(s, 'corp')) / 4, 6);
  });

  it('Q-A: where no set can win, today\'s code (HQ share by pointGain)', () => {
    const s = priced(0, 2, [2, 2, 0, 0]);
    expect(stake(s, 'hq', { accesses: 2 }).loss).toBeCloseTo((2 / 4) * 2 * pointGain(2, 2), 6);
  });

  // M2: R&D is priced per code only where a code wins. n633's deck list holds 2- and 3-pointers: at Runner 3 none wins
  it('M2: an R&D pool where no code wins is today\'s odds x the mean points', () => {
    const s = priced(0, 3);
    const { odds, points } = rdAgendaOdds(s);
    expect(odds).toBeGreaterThan(0);
    expect(stake(s, 'rd').loss).toBeCloseTo(odds * pointGain(3, points), 6);
    expect(centralStake(s, '').rd).toBeCloseTo(odds * pointGain(3, points), 6);
  });

  // n633 T13 as saved: Archives holds 6 points facedown (Proprionegation, Offworld Office, Longevity Serum), the Runner on
  // 2: one breach takes all three (7.3.2), one set that wins, priced once, not three times the clock's 2-point gain
  it('n633 T13: Archives\' agendas are one set, priced once (the game); the run under way is the lost game', () => {
    const s = board('n633-T13');
    expect(s.activeRun?.server).toBe('archives');
    expect(stake(s, 'archives').loss).toBeCloseTo(stealWinWorth(s, 'corp'), 6);
    expect(certainWin(s, 'archives', 1)).toBe(true);
    expect(runLoss(s)).toBeCloseTo(SENTINEL(s), 6);
    expect(runLoss(s)).toBeGreaterThan(900);
  });

  // S2 (rev 2): the red team's q7 board, Corp 0 / Runner 6, Send a Message (3) in remote-2's root. Once the Runner is
  // in, the steal is certain: runLoss is the lost game on evaluate's scale (the rez readers read the same: see the rez pin)
  it('S2: a remote run on a winning root agenda with no extra steal cost is the lost game', () => {
    const s = board('n633-T12');
    s.corp.score = 0;
    s.runner.score = 6;
    s.activeRun = { ...s.activeRun!, server: 'remote-2' };
    expect(certainWin(s, 'remote-2', 1)).toBe(true);
    expect(runLoss(s)).toBeCloseTo(SENTINEL(s), 6);
    expect(stake(s, 'remote-2').loss).toBeCloseTo(stealWinWorth(s, 'corp'), 6);
  });

  // Q-F amended: Méliès City Luxury Line (3 points; "As an additional cost to steal this agenda, the Runner must spend
  // [click]") in the root. With no click left the steal cannot be paid (1.16.10b): not certain, a share on the clock
  // (the game's worth where it wins, stealPrice). With the click, certain: the lost game.
  it('Q-F: an unpayable additional steal cost is not certain; a payable one is', () => {
    const s = board('n633-T12');
    s.runner.score = 6;
    s.activeRun = { ...s.activeRun!, server: 'remote-2' };
    s.corp.servers['remote-2'].root[0] = { ...s.corp.servers['remote-2'].root[0], cardCode: '36026' };
    const broke = structuredClone(s);
    broke.runner.clicks = 0;
    expect(certainWin(broke, 'remote-2', 1)).toBe(false);
    expect(runLoss(broke)).toBeCloseTo(stealWinWorth(broke, 'corp'), 6);
    const paid = structuredClone(s);
    paid.runner.clicks = 1;
    expect(certainWin(paid, 'remote-2', 1)).toBe(true);
    expect(runLoss(paid)).toBeCloseTo(SENTINEL(paid), 6);
  });

  // The certain-win rez board (step 0's rezpin.log; the coordinator's rev 2 pin): n633 T12 out of its run, Runner 6 with
  // 1 click and no programs, remote-2 (Send a Message, 3, in the root) iced only by Pharos (rez 7), the Corp on 7. The
  // Runner runs it; at the approach the Corp rezzes (matchPointRez answers first), and the model's pass reads the lost
  // game (the sentinel: rev 2), where rev 1 read it as 15 on the clock.
  it('certain-win rez board: the Corp rezzes, and the pass is the lost game', { timeout: 60_000 }, () => {
    const s = priced(0, 6);
    s.runner.clicks = 1;
    s.runner.rig.programs = [];
    const sv = s.corp.servers['remote-2'];
    sv.ice = [{ ...sv.ice[0], cardCode: '30063', isRezzed: false }];
    s.corp.credits = 7;
    const g = new GameRunner(s, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
    g.apply({ type: 'INITIATE_RUN', player: 'runner', targetServerId: 'remote-2' });
    let at: GameState | undefined;
    for (let i = 0; i < 60 && g.state.activeRun && !at; i++) {
      const w = g.state.priority;
      if (g.state.pendingPrompts.length === 0 && w?.holder === 'corp' && w.step === 'approach_ice' && rezCandidates(g.state, 'approach_ice').length) at = g.state;
      else g.step();
    }
    expect(at).toBeDefined();
    const b = structuredClone(at!);
    const ice = rezCandidates(b, 'approach_ice')[0];
    expect(ice.cardCode).toBe('30063');
    expect(createAgent('corp', 'normal').chooseRez!(structuredClone(b), rezCandidates(b, 'approach_ice'))?.type).toBe('REZ_CARD');
    expect(modelRezParts(structuredClone(b), ice, true)!.pass).toBeLessThan(-900);
  });

  // certainWin needs every access set to win: HQ 2, 2, x, x at Runner 5 with one access can draw a blank
  it('certainWin: a set that may miss is not certain', () => {
    const s = priced(0, 5, [2, 2, 0, 0]);
    expect(certainWin(s, 'hq', 1)).toBe(false);
    expect(certainWin(s, 'hq', 3)).toBe(true);
  });
});

describe('F173 commit 2: a winning Archives set in evaluate is priced once', () => {
  // archivedAgendasValue: the Corp sees the facedown agendas, so n633 T13's 6 points (Runner on 2) are one winning set
  // (7.3.2, 7.3.3, 10.3.1c): the game's worth by the breach odds, once, not three per-agenda losses on the clock
  it('n633 T13: the Corp\'s Archives agendas cost the game x the breach odds, once', () => {
    const s = board('n633-T13');
    const odds = 1 - (1 - PACE.facedownBreach) ** turnsLeft(s);
    // The Archives agendas' part of evaluate: the board less the same board with the three agendas as B-1001 (an asset).
    // The rest of the swap (the Corp's R&D list then holds three more agendas) is the same at any Runner score: read at
    // Runner 0, where the 6 points do not win and each agenda is priced on its own (archivedAgendaLoss), and taken out.
    const agendas = ['35048', '30067', '30044'];
    expect(s.corp.archives.faceDown.filter(c => agendas.includes(c.cardCode)).length).toBe(3);
    const drop = (b: GameState) => {
      const swapped = structuredClone(b);
      swapped.corp.archives.faceDown = swapped.corp.archives.faceDown.map(c => (agendas.includes(c.cardCode) ? { ...c, cardCode: '34065' } : c));
      return evaluate(swapped, 'corp') - evaluate(b, 'corp');
    };
    const clock = structuredClone(s);
    clock.runner.score = 0;
    const rest = drop(clock) - 3 * archivedAgendaLoss(clock, 2);
    // Once: the game x the odds (39.7 here), where the per-agenda sum read three 2-point gains on the clock (37.1)
    expect(drop(s) - rest).toBeCloseTo(stealWinWorth(s, 'corp') * odds, 6);
  });
});

describe('F171b (commit 3): Anoetic Void where the run stakes something is priced on its paid board', () => {
  const T = 60_000;
  const answer = (s: GameState): string => {
    const a = createAgent('corp', 'normal').chooseAction(structuredClone(s)) as GameAction & { choice?: { optionId?: string } };
    return a.choice?.optionId ?? JSON.stringify(a);
  };
  const title = (c: CardInstance) => getCardDefinition(c.cardCode)?.title;
  /** a699 T5's twin (red team q4.ts; step 0 mods-a699-*.txt): Offworld Office moved into remote-1's root, Runner on 6 with no click left. */
  const twin = (corp: number, hqOf4: boolean): GameState => {
    const s = board('a699-T5');
    const i = s.corp.hq.findIndex(c => title(c) === 'Offworld Office');
    s.corp.servers['remote-1'].root.push(s.corp.hq.splice(i, 1)[0]);
    s.runner.clicks = 0;
    s.runner.score = 6;
    s.corp.score = corp;
    if (hqOf4) {
      const non = s.corp.rd.filter(c => getCardDefinition(c.cardCode)?.type_code !== 'agenda').slice(0, 2);
      s.corp.rd = s.corp.rd.filter(c => !non.includes(c));
      s.corp.hq.push(...non);
    }
    return s;
  };

  // The coordinator's playout (both Normal, 2 turns): yes -> the Runner wins T14 (0-8); no -> the game is on at T15 (3-2).
  // Paid yes -71.27 against no less runLoss -59.94 (step 0, pins-rev2.log).
  it('n633 T12 as saved: HQ run, Runner on 0, runLoss > 0: no', { timeout: T }, () => {
    const s = board('n633-T12');
    expect(s.activeRun?.server).toBe('hq');
    expect(runLoss(s)).toBeGreaterThan(0);
    expect(answer(s)).toBe('no');
  });

  // Playouts (step 0 playouts-a699-beta.log, N=4, 2 turns): yes -> open 2/4, the Runner wins T7 2/4; no -> the Runner
  // wins T5 4/4 (it steals the root's Offworld Office and wins on this run)
  it('a699 twin, Corp 0, HQ of 4: yes', { timeout: T }, () => {
    const s = twin(0, true);
    expect(certainWin(s, 'remote-1', 1)).toBe(true);
    expect(answer(s)).toBe('yes');
  });
  // Playouts: yes -> open 4/4; no -> the Runner wins T5 4/4
  it('a699 twin, Corp 4, HQ of 2: yes', { timeout: T }, () => {
    expect(answer(twin(4, false))).toBe('yes');
  });
  // Playouts: yes -> open 1/4, the Runner wins T6-T7 3/4; no -> the Runner wins T5 4/4 (the coordinator's "pin what the
  // playout supports": yes)
  it('a699 twin, Corp 1, HQ of 2: yes', { timeout: T }, () => {
    expect(answer(twin(1, false))).toBe('yes');
  });
  // n633 T12 with the Runner on 6 and no click left: every HQ access wins (HQ is four 2-pointers). Both answers lose by
  // T13 in the red team's playouts; the pin holds the answer only (the steal is certain, "no" is the lost game).
  it.each([0, 4])('n633 T12, Runner 6 with no click, Corp %i: yes', { timeout: T }, corp => {
    const s = board('n633-T12');
    s.runner.score = 6;
    s.runner.clicks = 0;
    s.corp.score = corp;
    expect(certainWin(s, 'hq', 1)).toBe(true);
    expect(answer(s)).toBe('yes');
  });
});
