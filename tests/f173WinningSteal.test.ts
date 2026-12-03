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
import { evaluate } from '../src/ai/evaluate';
import { pointGain, stealWinWorth } from '../src/ai/valueModel';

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
  /** The certain-win rez board with `code` as remote-2's one unrezzed ice and the Corp on `credits`, at its approach. */
  const rezBoard = (code: string, credits: number): GameState => {
    const s = priced(0, 6);
    s.runner.clicks = 1;
    s.runner.rig.programs = [];
    const sv = s.corp.servers['remote-2'];
    sv.ice = [{ ...sv.ice[0], cardCode: code, isRezzed: false }];
    s.corp.credits = credits;
    const g = new GameRunner(s, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
    g.apply({ type: 'INITIATE_RUN', player: 'runner', targetServerId: 'remote-2' });
    let at: GameState | undefined;
    for (let i = 0; i < 60 && g.state.activeRun && !at; i++) {
      const w = g.state.priority;
      if (g.state.pendingPrompts.length === 0 && w?.holder === 'corp' && w.step === 'approach_ice' && rezCandidates(g.state, 'approach_ice').length) at = g.state;
      else g.step();
    }
    expect(at).toBeDefined();
    return structuredClone(at!);
  };
  const corpRez = (b: GameState) => createAgent('corp', 'normal').chooseRez!(structuredClone(b), rezCandidates(b, 'approach_ice'))?.type;

  it('certain-win rez board: the Corp rezzes, and the pass is the lost game', { timeout: 60_000 }, () => {
    const b = rezBoard('30063', 7);
    const ice = rezCandidates(b, 'approach_ice')[0];
    expect(ice.cardCode).toBe('30063');
    expect(corpRez(b)).toBe('REZ_CARD');
    expect(modelRezParts(structuredClone(b), ice, true)!.pass).toBeLessThan(-900);
  });

  // Review R1 (2026-12-03): the same board with Cloud Eater (rez 10), which does not stop the run (step 0's rezpin.log:
  // pass and rez both the lost game, stops false; rev 2 picked pass, the dominance read). Passing reads the lost game and
  // the rez reads no better, so the rez is made: the credits buy nothing once the Runner has won (1.7.2a, 10.3.1c). The
  // Corp may rez approached ice in the approach-ice window, paying its rez cost (6.9.2b): on 9 credits it cannot, and passes.
  it('R1: a certain-win board with ice that does not stop the run: the Corp rezzes if it can pay, else passes', { timeout: 60_000 }, () => {
    const b = rezBoard('34110', 10);
    const ice = rezCandidates(b, 'approach_ice')[0];
    expect(ice.cardCode).toBe('34110');
    const parts = modelRezParts(structuredClone(b), ice, true)!;
    expect(parts.stops).toBe(false);
    expect(parts.pass).toBeLessThan(-900);
    expect(parts.rez).toBeLessThanOrEqual(parts.pass);
    expect(corpRez(b)).toBe('REZ_CARD');
    // The same window on 9 credits (a fresh clone: legality is cached per state)
    const broke = structuredClone(b);
    broke.corp.credits = 9;
    expect(createAgent('corp', 'normal').chooseRez!(broke, [ice])?.type).not.toBe('REZ_CARD');
  });

  // certainWin needs every access set to win: HQ 2, 2, x, x at Runner 5 with one access can draw a blank
  it('certainWin: a set that may miss is not certain', () => {
    const s = priced(0, 5, [2, 2, 0, 0]);
    expect(certainWin(s, 'hq', 1)).toBe(false);
    expect(certainWin(s, 'hq', 3)).toBe(true);
  });
});

describe('F173 commit 1: Anoetic Void on a run the Runner wins for certain (the run term reads the lost game)', () => {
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

/**
 * corp-cp-fix item 3 (brief netrunner-ai/checkpoints/2026-12-03-joint-rd/corp-cp-fix.md rev 2; spec r-d/cp-fix/
 * corp-coreview-3f53a9c.md "certainWin's switch"; R-D red team R6): certainWin reads the breach's steals as one set through
 * R-D's owner stealSet. Each steal's additional cost is paid on what the steps before it left (1.16.10, 1.16.10b), "when
 * stolen" damage past the grip flatlines before the next access (10.4.4), and the steal that reaches 7 wins at once
 * (10.3.1c); Archives is accessed whole (7.3.2). Méliès City Luxury Line (36026, 3 points, spend [click] to steal); Fujii
 * Asset Retrieval (34040, 3 points, 2 net damage when stolen). Boards: n633 T13 (an Archives run under way), Runner on 1.
 */
describe('corp-cp-fix item 3: certainWin reads the steal set (stealSet)', () => {
  const MELIES = '36026';
  const FUJII = '34040';
  const archives = (codes: string[], clicks: number, grip: number): GameState => {
    const s = board('n633-T13');
    s.runner.score = 1;
    s.runner.clicks = clicks;
    s.runner.grip = s.runner.grip.concat(s.runner.grip, s.runner.grip, s.runner.grip).slice(0, grip);
    const proto = s.corp.archives.faceDown[0];
    s.corp.archives.faceDown = codes.map((cardCode, i) => ({ ...proto, instanceId: `set-${i}`, cardCode }) as CardInstance);
    s.corp.archives.faceUp = [];
    return s;
  };

  it('two Méliès: 1 click pays for one steal only (not certain); 2 clicks win', () => {
    expect(archives([MELIES, MELIES], 1, 5).runner.grip.length).toBe(5);
    expect(certainWin(archives([MELIES, MELIES], 1, 5), 'archives', 1)).toBe(false);
    expect(certainWin(archives([MELIES, MELIES], 2, 5), 'archives', 1)).toBe(true);
  });

  it('two Fujii: into a grip of 1 the first steal flatlines (not certain); into a grip of 3, certain', () => {
    expect(certainWin(archives([FUJII, FUJII], 1, 1), 'archives', 1)).toBe(false);
    expect(certainWin(archives([FUJII, FUJII], 1, 3), 'archives', 1)).toBe(true);
  });

  // The true cases on the pools (red team R6: the fixed set is empty on HQ and R&D, so the pool's lowest k carries it)
  it('HQ: 2, 2, x, x at Runner 5 is certain on 3 accesses, not on 1', () => {
    const s = priced(0, 5, [2, 2, 0, 0]);
    expect(certainWin(s, 'hq', 3)).toBe(true);
    expect(certainWin(s, 'hq', 1)).toBe(false);
  });

  it('R&D: at Runner 6, accessing all of R&D (every agenda in it) is certain; one access is not', () => {
    const s = priced(0, 6);
    expect(rdAgendaOdds(s).odds).toBeGreaterThan(0);
    expect(rdAgendaOdds(s).odds).toBeLessThan(1);
    expect(certainWin(s, 'rd', s.corp.rd.length)).toBe(true);
    expect(certainWin(s, 'rd', 1)).toBe(false);
  });
});
