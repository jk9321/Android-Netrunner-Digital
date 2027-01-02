import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CardInstance, GameState, actingSide, createCardInstance, createInitialGameState, executeAction, getCardDefinition } from '../src/core';
import { createAgent } from '../src/ai';
import { deckGameSetup } from '../src/data/decks';
import { onePool, poolAgendas } from '../src/ai/hiddenPool';
import { iceWorth } from '../src/ai/iceValues';
import { serverValue } from '../src/ai/breachWorth';
import { stealSet, unseenStealWorth } from '../src/ai/accessPrices';
import { icePrice } from '../src/ai/iceCosts';
import { inRunOptions } from '../src/ai/runner/inRun';
import { runOutcome } from '../src/ai/runner/read';
import { runLine } from '../src/ai/runner/runLine';
import { pointValue, stealWinWorth, stealWins } from '../src/ai/valueModel';
import { inDecision } from './helpers/pricing';
import { newGame } from './helpers';

/**
 * R-D 2b (brief netrunner-ai/runner-rework/briefs/rd-2b-winning-steal.md, R-209 and R-216). Rule 10.3.1c: "If the agendas
 * in either player's score area total 7 or more agenda points, that player wins the game"; 1.17.1: a score is the sum of
 * the whole agenda points in the score area. A steal that reaches 7 is the game, priced by the game-end owner
 * (stealWinWorth: what sampledEndWorth settles a Runner win to), not the point clock's step past 7.
 */
const scores = (runner: number, corp: number): GameState => {
  const s = newGame(1);
  s.runner.score = runner;
  s.corp.score = corp;
  return s;
};
const fixture = (path: string): GameState => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as GameState;
const n633 = (T: 12 | 13) => fixture(`./fixtures/f171/av-n633-T${T}.json`);
const value = (s: GameState, id: string) => inDecision(s, 'runner', () => serverValue(s, id, 0));
/**
 * Learned round 1 part 7 (pin-gate triage V #7-#14): the Runner's worths are read in its own decision, so the game's worth
 * they are compared with is read there too (the Runner's shipped table: the point steps x0.667), not outside a decision.
 */
const runnerWin = (s: GameState) => inDecision(s, 'runner', () => stealWinWorth(s, 'runner'));
const runnerPoint = (s: GameState, n: number) => inDecision(s, 'runner', () => pointValue(n));
/** report-83 (issue #83) at move 182, the Runner's T10 with Pharos on R&D. */
const report = JSON.parse(readFileSync('tests/fixtures/human-games/report-83.json', 'utf8'));
let report83: GameState | undefined;
const board = (): GameState => {
  if (!report83) {
    let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
    if (report.startStops) s = { ...s, stops: report.startStops };
    for (const m of report.moves.slice(0, 182)) s = executeAction(s, m);
    report83 = s;
  }
  return structuredClone(report83);
};

describe('R-209: a game-winning steal is priced as the game (10.3.1c)', () => {
  it('stealWins: the Runner score plus the points reaches 7', () => {
    expect(stealWins(scores(6, 0), 1)).toBe(true);
    expect(stealWins(scores(5, 0), 1)).toBe(false);
    expect(stealWins(scores(4, 0), 3)).toBe(true);
    expect(stealWins(scores(5, 0), 2)).toBe(true);
  });

  it("stealWinWorth: 7 less the Runner's points plus the Corp's (50 at 6-4, 15 at 6-0), the same for both viewers at corpPoints 1 (round-0)", () => {
    expect(stealWinWorth(scores(6, 4), 'runner')).toBe(50);
    expect(stealWinWorth(scores(6, 0), 'runner')).toBe(15);
    expect(stealWinWorth(scores(6, 4), 'corp')).toBe(50);
    expect(stealWinWorth(scores(6, 4), 'runner')).toBe(pointValue(7) - pointValue(6) + pointValue(4));
  });

  it('a board where no steal can win prices every server as beta did (n633 T12 as recorded, Runner 0, beta 84e894d2)', () => {
    const s = n633(12);
    expect(s.runner.score).toBe(0);
    // R-D 2e (red team S2): remote-2 ended a run this turn (runsThisTurn: remote-2 and HQ, both failed); beta priced it 0
    // ("it stopped us once already"), 2e deleted that zero (a failed run accessed nothing, so it is no repeat either)
    // Learned round 1 part 7 (triage V #7): re-recorded under the Runner's shipped round 1 table (beta's round-0 values: hq
    // 7.055695275787623, rd 5.2, archives 1.6, remote-1 1.0757522123893812, remote-2 13.177)
    // Learned round 2 (triage V): re-recorded under the Runner's round 2 table (round 1: hq and rd 3.46684, remote-2
    // 8.913426399999999; archives and remote-1 unchanged). Zone odds (hiddenPool.ts zoneAgendas): HQ and R&D read by the
    // count (round 2 at the pooled odds: both 3.403728795770311); the rest unchanged
    // R-325 (no ice bump): remote-2's unseen unadvanced card behind ice reads the pool's measured share (was 8.758172837594964)
    // The played cards weighing in the HQ count (hiddenPool.ts PLAYED_CARDS_WEIGHT): HQ 11.834775399800941 -> 10.1028,
    // R&D 2.842395459049929 -> 3.1311 (the zones conserve the pool)
    // The iced-remote factor (hiddenPool.ts ICED_REMOTE_AGENDA_FACTOR): remote-2's unseen card behind 2 ice reads the
    // measured share (remote-2 6.67671183238656 -> 10.0827), and the zones conserve the pool (HQ 10.102815090026509 ->
    // 9.4334, R&D 3.1310555106790012 -> 3.0895)
    // The measured bare-asset risk in the Runner's frames (cardProfiles.ts bareAssetRisk, not this game's record, which counts
    // facedown assets): HQ 9.43336221320947 -> 10.0091, the rest unchanged. R-476 (the pool's odds for HQ and R&D,
    // hiddenPool.ts zoneAgendaOdds): HQ 10.009060287182876 -> 3.9794, R&D back to the pooled 3.4037 (was
    // 3.0894631943388435). The truth here is all 4 HQ cards agendas (R&D 3 of 24): the old count read this board better, and a
    // higher HQ here is an improvement, not a failure
    // R-472 (every unseen facedown Archives card counts, at K.archivesOpenShare 0.10 with Archives open): archives 1.40002 -> 2.3334
    // R-364 (a rezzed stopper's trash at the runs it denies, stopperDenial.ts): HQ 3.9794268697437163 -> 3.4037, its Anoetic
    // Void no longer worth its trash cost while HQ reads at the pool's odds
    const beta: Record<string, number> = { hq: 3.403728795770311, rd: 3.403728795770311, archives: 2.3334, 'remote-1': 1.0757522123893812, 'remote-2': 10.082738931818497 };
    for (const [id, v] of Object.entries(beta)) expect(value(structuredClone(s), id), id).toBe(v);
  });

  it('a known 2-point agenda in a remote (deny 0.6) is the game once it wins: n633 T13 remote-2 at 6-4 reads 50, at 6-0 15 (round-0; the Runner\'s table\'s game worth)', () => {
    const at = (r: number, c: number) => {
      const s = n633(13);
      s.runner.score = r;
      s.corp.score = c;
      // The pin is about a KNOWN agenda's game worth: an unknown advanced card reads the pool's advanceable share (R-328), not 1
      s.corp.servers['remote-2'].root[0].runnerKnows = true;
      return [value(s, 'remote-2'), runnerWin(s)];
    };
    for (const [r, c] of [[6, 4], [6, 0]]) {
      const [got, win] = at(r, c);
      expect(got).toBeCloseTo(win, 9);
    }
  });

  // R-D cp fix B: setSteals is folded into stealSet (one owner), the same worths on a set with no cost or damage
  it('stealSet: a set short of 7 is each steal at its own worth; the steal that reaches 7 carries the game less the set before it; later ones are not taken', () => {
    const s = n633(12);
    s.runner.score = 4;
    s.corp.score = 2;
    const cards = (codes: string[]) => codes.map(c => createCardInstance(s, c));
    const one = cards(['30070', '30070']); // Superconducting Hub, 1 point
    const set = cards(['30067', '30067', '30070']); // Offworld Office, 2 points
    const short = inDecision(s, 'runner', () => stealSet(s, 'archives', one, undefined, 5));
    expect(short.won).toBe(false);
    expect(short.steps.map(x => x.worth)).toEqual([runnerPoint(s, 5) - runnerPoint(s, 4), runnerPoint(s, 5) - runnerPoint(s, 4)]);
    const won = inDecision(s, 'runner', () => stealSet(s, 'archives', set, undefined, 5));
    expect(won.won).toBe(true);
    expect(won.steps.length).toBe(2);
    expect(won.steps[0].worth + won.steps[1].worth).toBeCloseTo(runnerWin(s), 9);
  });

  it("Archives: two faceup 2-point agendas from Runner 4 are one win, not two steals' sum", () => {
    const s = n633(12);
    s.runner.score = 4;
    s.corp.score = 2;
    const a = createCardInstance(s, '30067');
    const b = createCardInstance(s, '30067');
    for (const c of [a, b]) c.faceUp = true;
    // Archives holds only the two (no facedown card, no upgrade in its root): the breach is the set alone
    s.corp.archives.faceUp = [a, b];
    s.corp.archives.faceDown = [];
    s.corp.servers.archives.root = [];
    expect(value(s, 'archives')).toBeCloseTo(runnerWin(s), 9);
  });

  it("unseen agendas by whole points (1.17.1): from 4, the pool's 3s win and its 2s don't", () => {
    const s = n633(12);
    s.runner.score = 4;
    s.corp.score = 4;
    const got = inDecision(s, 'runner', () => {
      const each = poolAgendas(onePool(s, 'runner')).map(c => getCardDefinition(c).agenda_points ?? 0);
      expect(new Set(each.map(p => p >= 3)).size).toBe(2); // the pool holds both kinds
      const want = each.reduce((n, p) => n + (p >= 3 ? stealWinWorth(s, 'runner') : pointValue(4 + p) - pointValue(4) + 0.3 * (pointValue(4 + p) - pointValue(4))), 0) / each.length;
      return { got: unseenStealWorth(s, 0.3), want };
    });
    expect(got.got).toBeCloseTo(got.want, 9);
  });
});

describe('R-D 2b rev 1 S2 (red team): a winning steal takes no "when stolen" damage', () => {
  // S2: Fujii Asset Retrieval (34040, 3 points, "When this agenda is stolen, do 2 net damage") known in an open remote at
  // 6-0. The steal wins (10.3.1c) as the Runner steals it, before its damage could flatline (the game is over), so the
  // server is worth the win at every grip size, not the damage's flatline
  it.each([5, 2, 1])('S2: Fujii in an open remote at 6-0 is worth the win with %i cards in grip', grip => {
    const s = board();
    s.runner.score = 6;
    s.corp.score = 0;
    s.runner.grip = s.runner.grip.slice(0, grip);
    const ag = createCardInstance(s, '34040');
    ag.runnerKnows = true;
    s.corp.servers['remote-99'] = { id: 'remote-99', name: 'Server 99', isRemote: true, ice: [], root: [ag] };
    expect(value(s, 'remote-99')).toBeCloseTo(runnerWin(s), 9);
  });
});

describe("R-D 2b item 6: a winning line's spends buy nothing in the share that wins", () => {
  // u7b pin 1's board (g1 3121 T17, HQ, Brân 1.0 rezzed, hosted Botulus): the breach wins at HQ's odds 0.25, so the line's
  // Botulus counters (5) are charged at 1 - 0.25 (3.75). F245 (#99): the line spends 2 of Botulus's 3 counters on Brân's
  // two end-the-runs and lets its install-ice resolve (labels 1.5); a counter is the mean of the subroutines the 3 break,
  // dearest first, (3 + 3 + 1.5) / 3 = 2.5 (was the flat 3 cap), so the spend is 5 (was 6) and the line's worth 2.71 -> 3.46;
  // the end (breach) and every other part are unchanged. The spend is now what the host's price gets back
  // (iceValues.ts heldRelief): 1.505 for the two counters, 2.5 at HQ's share of the Runner's encounters (0.602)
  it('3121 T17: the breach line charges its counters at the non-winning share', () => {
    const p = JSON.parse(readFileSync(new URL('./fixtures/u7b/pin1-bran-3121-t17.json', import.meta.url), 'utf8')) as { state: GameState; ice: string };
    let s = executeAction(structuredClone(p.state), { type: 'REZ_CARD', player: 'corp', cardInstanceId: p.ice });
    const corp = createAgent('corp');
    for (let n = 0; n < 20 && s.activeRun && actingSide(s) !== 'runner'; n++) s = executeAction(s, corp.chooseAction(s));
    const r = inDecision(s, 'runner', () => runLine(s, 'hq', inRunOptions(s, undefined)));
    expect(r.end?.kind).toBe('breach');
    // Learned round 1 part 7 (triage V #14): the breach is the win at the Runner's shipped point steps (x0.667): 12.5 to 8.33375.
    // Zone odds (hiddenPool.ts zoneAgendas): HQ's odds by the count are 0.735 (pooled 0.25), so the breach is 24.49 and the
    // spends are charged at 1 - 0.735. Agenda-chance owner b1 (R-318): an advanced root counts its belief (the agendas over
    // the advanceable cards), not 1, so the count leaves HQ more agendas: 0.666 -> 0.735, the breach 22.22 -> 24.49. The
    // played cards weighing in the HQ count (hiddenPool.ts PLAYED_CARDS_WEIGHT): HQ's odds 0.735 -> 0.703, the breach
    // 24.49 -> 23.42. R-476 (HQ at the pool's odds, hiddenPool.ts zoneAgendaOdds): HQ's odds 0.703 -> 0.25, the breach
    // 23.42 -> 8.33 (the shipped point steps' win at 0.25), the line still worth running. HQ's one card is in truth an
    // agenda (Offworld Office, the win): the old count read this board better, and a higher breach here is an improvement.
    // R-544: the deciding Runner's winning steal is worth K.winningSteal (20) more, at the odds 0.25: 8.33 -> 13.33
    expect(r.parts?.breach).toBeCloseTo(8.33375 + 0.25 * 20, 6);
    // The parts are raw (the playout's leaf prices the board's whole spend); endWorth weights them by 1 - win
    const q = r.parts!;
    expect(q.counters).toBeCloseTo(1.504866, 6);
    expect(q.win).toBeCloseTo(0.25, 6);
    expect(q.sure).toBe(false);
    expect(r.worth).toBeCloseTo(q.breach - (1 - q.win) * (q.money + q.clicks + q.damage + q.tags + q.counters + q.lostCards + q.labels + q.corpMoney) - q.outside, 9);
    expect(r.worth).toBeGreaterThan(0);
  });
});

describe('R-D 2b rev 1 S1 (red team; ruling: a certain winning steal ends the game in the planner)', () => {
  // The ruling's terminal board: the planner's playout of a run whose winning steal is certain once it gets in ends the
  // game (the leaf reads evaluate's win); a steal short of 7 does not
  const s1Board = (runnerScore: number, clicks: number, credits: number): GameState => {
    const s = board();
    s.runner.grip = s.runner.grip.filter(c => getCardDefinition(c.cardCode)?.title !== 'Overclock');
    s.runner.score = runnerScore;
    s.corp.score = 0;
    s.runner.credits = credits;
    s.runner.clicks = clicks;
    const ag = createCardInstance(s, '30067');
    ag.runnerKnows = true;
    const ice = { ...structuredClone(s.corp.servers.rd.ice[0]), instanceId: 'probe-ice', isRezzed: true } as CardInstance;
    s.corp.servers['remote-99'] = { id: 'remote-99', name: 'Server 99', isRemote: true, ice: [ice], root: [ag] };
    return s;
  };
  it('runOutcome: a certain winning steal hands the planner a won board; a steal short of 7 does not', () => {
    const won = s1Board(6, 2, 8);
    const o = inDecision(won, 'runner', () => runOutcome(won, 'remote-99'));
    expect(o?.after.winner).toBe('runner');
    const short = s1Board(4, 2, 8);
    const p = inDecision(short, 'runner', () => runOutcome(short, 'remote-99'));
    expect(p).not.toBeNull();
    expect(p?.after.winner).toBeNull();
  });

  // S1: report-83's board edited to 6-0 with Overclock out of the grip and a known Offworld Office (30067) behind a rezzed
  // copy of Pharos in a new remote: the Runner's turn takes the steal that wins, whatever its clicks and credits
  it.each([
    [1, 8],
    [1, 12],
    [2, 8],
    [2, 12],
  ])('S1: with %i clicks and %i credits the Runner takes the winning steal', (clicks, credits) => {
    let s = s1Board(6, clicks, credits);
    const turn = s.turnNumber;
    const agents = { runner: createAgent('runner', 'normal'), corp: createAgent('corp') };
    for (let i = 0; i < 80 && !s.winner && s.turnNumber === turn && s.activePlayer === 'runner'; i++) {
      const side = actingSide(s);
      if (!side) break;
      s = executeAction(s, agents[side].chooseAction(s));
    }
    expect(s.winner).toBe('runner');
  });
});

describe("R-D 2b review R1: a known winning agenda in HQ is a sure win only where its steal's additional cost is payable (1.16.10b)", () => {
  // The reviewer's boards (review-548f3c5.md, probe-r1-r2): report-83 move 182 with HQ holding one card the Runner knows,
  // HQ's ice as recorded. Méliès City Luxury Line (36026: "As an additional cost to steal this agenda, the Runner must spend
  // [click]") at Runner 4: with 1 click the run spends it, so the steal can't be paid and the game is not won; with 2 it is.
  // Offworld Office at Runner 6 with a rezzed Magistrate Revontulet (36048, 3 credits to steal) in HQ and 2 credits: no win
  const hqOne = (code: string, runnerScore: number, clicks: number, credits: number, magistrate: boolean): GameState => {
    const s = board();
    s.runner.grip = s.runner.grip.filter(c => getCardDefinition(c.cardCode)?.title !== 'Overclock');
    s.runner.score = runnerScore;
    s.corp.score = 0;
    s.runner.credits = credits;
    s.runner.clicks = clicks;
    const ag = createCardInstance(s, code);
    s.corp.hq = [ag];
    s.corp.knownToRunner = [{ id: ag.instanceId, code } as never];
    if (magistrate) {
      const m = createCardInstance(s, '36048');
      m.isRezzed = true;
      m.faceUp = true;
      s.corp.servers.hq.root.push(m);
    }
    return s;
  };
  const outcome = (s: GameState) => inDecision(s, 'runner', () => runOutcome(s, 'hq'));
  it('Méliès at Runner 4 with 1 click: the steal is unpaid, no won board', () => {
    const s = hqOne('36026', 4, 1, 12, false);
    expect(outcome(s)?.after.winner ?? null).toBeNull();
  });
  it('Offworld Office at Runner 6 behind a rezzed Magistrate with 2 credits: no won board', () => {
    const s = hqOne('30067', 6, 1, 2, true);
    expect(outcome(s)?.after.winner ?? null).toBeNull();
  });
  it('Méliès at Runner 4 with 2 clicks: the steal is paid, the game is won', () => {
    const s = hqOne('36026', 4, 2, 12, false);
    expect(outcome(s)?.after.winner).toBe('runner');
  });
});

describe("R-216 (R-D 2b item 7): the Corp's standing ice is priced as the next turn sees it", () => {
  // report-83 T10 (issue #83): Marjanah, "If you made a successful run this turn, this ability costs 1 credit less to use";
  // the discount ends with the turn, so the ice's standing worth (the turns it protects) does not read it, while a run this
  // turn still pays the discounted price
  it('iceWorth reads no this-turn discount; icePrice this turn keeps it', () => {
    const s = board();
    const ran: GameState = { ...s, runsThisTurn: [{ server: 'hq', successful: true }] };
    const pharos = s.corp.servers.rd.ice[0] as CardInstance;
    expect(s.corp.servers.rd.ice.length).toBe(1);
    const worth = (b: GameState) => inDecision(b, 'runner', () => iceWorth(b, pharos, 'runner'));
    expect(worth(ran)).toBe(worth(s));
    expect(inDecision(ran, 'runner', () => icePrice(ran, pharos).credits)).toBeLessThan(inDecision(s, 'runner', () => icePrice(s, pharos).credits));
  });
});
