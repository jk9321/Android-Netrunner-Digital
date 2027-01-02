/**
 * R-C1 W2 commit 1 (brief rc1-w2-readers-move.md, commit 1 and Rev 1): the walk's facts the readers need first.
 *
 * W1 review R1: under Aircheck's lock the Runner's question carries the real pool (readable, not spendable, 1.2.2), so
 * "if the Runner has n credits or less" reads it; the reading's payPool and lose refuse under the lock (Aircheck: "you
 * cannot lose or spend credits from your credit pool"; the engine's loseCredits and spendablePool).
 */
import { describe, expect, it } from 'vitest';
import { createCardInstance, executeAction, getLegalActions, type GameAction, type GameState } from '../src/core';
import { readFileSync, writeFileSync } from 'node:fs';
import { addCounters } from '../src/core/engine/cardEffects';
import { abilityUsedKey } from '../src/core/engine/actions/ability';
import { installCorpForTest, installIceForTest, installProgramForTest, newGame, startRunnerTurn } from './helpers';
import { serverValue } from '../src/ai/breachWorth';
import { asSide, plan, withPricing } from '../src/ai/pricing';
import { createAgent } from '../src/ai';
import type { HeuristicRunnerAI } from '../src/ai/runnerAI';
import { runLine } from '../src/ai/runner/runLine';
import { holdRunLine } from '../src/ai/runner/inRun';
import { MAX_FIT_MODES, Walk, firstState, fitMasks, searchTarget, serverHold, walkBoard, walkIce, walkStart } from '../src/ai/corp/hold';
import { CARDS } from '../src/ai/cards';
import { answerPrompt } from '../src/ai/prompts';
import { bruteWith, type WalkFacts } from './helpers/bruteWalk';

const Brute = bruteWith((s, start, targets) => new Walk(walkBoard(s, start, targets), targets.map(searchTarget)) as unknown as WalkFacts);

const honest = <T>(f: () => T): T => withPricing({ plan: { ...plan(), hiddenDraws: true } }, () => asSide('runner', f));

/** HQ behind a rezzed Whitespace (30074: lose 3; if the Runner has 6 or less, end the run), the Runner with no rig. */
function whitespace(credits: number): GameState {
  const s = newGame(1);
  startRunnerTurn(s);
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  installIceForTest(s, '30074', 'hq');
  s.runner.credits = credits;
  return s;
}

describe('R-C1 W2 commit 1: the pool under the lock (W1 review R1)', () => {
  it('a locked pool of 10 against Whitespace gets in; locked 5 ends the run', () => {
    expect(honest(() => runLine(whitespace(10), 'hq', { poolLocked: true })).reaches).toBe(true);
    expect(honest(() => runLine(whitespace(5), 'hq', { poolLocked: true })).reaches).toBe(false);
  });

  it('the lock keeps the 3 Whitespace takes: locked 8 gets in, unlocked 8 (left with 5) ends', () => {
    expect(honest(() => runLine(whitespace(8), 'hq', { poolLocked: true })).reaches).toBe(true);
    expect(honest(() => runLine(whitespace(8), 'hq')).reaches).toBe(false);
    expect(honest(() => runLine(whitespace(10), 'hq')).reaches).toBe(true);
  });
});

/**
 * R-142 (Diviner, 30046: "Do 1 net damage. If you trash a card this way with a printed play or install cost that is an
 * odd number, end the run"): behind Lethe (36051: "Add 1 installed Runner card to the grip"), into an empty grip the
 * card trashed is the one bounced, so the chance is its own cost's parity (0 or 1), not the grip's share (none: it threw).
 */
function bounced(program: string): GameState {
  const s = newGame(1);
  startRunnerTurn(s);
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.grip = [];
  installProgramForTest(s, program);
  installIceForTest(s, '30046', 'hq');
  installIceForTest(s, '36051', 'hq');
  s.runner.credits = 5;
  return s;
}

// The chance read plainly: a breach is worth 10, any other end 0 (LineOptions.worth, the walk without the owners)
const plain = { worth: (e: { kind: string }) => (e.kind === 'breach' ? 10 : 0) };

describe('R-C1 W2 commit 1: Diviner after a bounce into an empty grip (R-142)', () => {
  it('Leech (cost 1) bounced is the card trashed: odd, the run ends; Gourmand (cost 0): even, it gets in', () => {
    expect(honest(() => runLine(bounced('30008'), 'hq', {}, plain)).worth).toBe(0);
    expect(honest(() => runLine(bounced('35007'), 'hq', {}, plain)).worth).toBe(10);
  });

  it("with a grip, the bounced card is one of the grip's cards: the share mixes its parity with the grip's", () => {
    // One even card (Gourmand) in the grip, Leech bounced: 1 of the 2 cards is odd, the run gets in half the time
    const s = bounced('30008');
    s.runner.grip = [createCardInstance(s, '35007')];
    expect(honest(() => runLine(s, 'hq', {}, plain)).worth).toBeCloseTo(5, 12);
    // One odd card (Leech) in the grip, Gourmand bounced: the same half
    const t = bounced('35007');
    t.runner.grip = [createCardInstance(t, '30008')];
    expect(honest(() => runLine(t, 'hq', {}, plain)).worth).toBeCloseTo(5, 12);
  });
});

/**
 * Bar 4(b)'s throw (batch deal 1081, T6: an empty grip, two Side Hustles, Diviner on remote-1): Side Hustle (35034: "When
 * there are 6 or more hosted credits, take all credits from this resource, trash it, and draw 1 card") pays out as the
 * run begins, so a card reaches the empty grip from the stack, and Diviner's chance is the stack's share (it threw).
 */
describe('R-C1 W2: Diviner on a grip drawn from the stack (bar 4(b), deal 1081)', () => {
  it('an empty grip, Side Hustle at 5: no throw; the run gets in on the stack\'s even share (Leech odd, Gourmand even)', () => {
    const s = newGame(1);
    startRunnerTurn(s);
    s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
    const hustle = createCardInstance(s, '35034');
    hustle.isRezzed = true;
    addCounters(hustle, 'credit', 5);
    s.runner.rig.resources.push(hustle);
    s.runner.grip = [];
    s.runner.stack = [createCardInstance(s, '30008'), createCardInstance(s, '35007')];
    installIceForTest(s, '30046', 'hq');
    s.runner.credits = 5;
    expect(honest(() => runLine(s, 'hq', {}, plain)).worth).toBeCloseTo(5, 12);
  });
});

/**
 * R-141 (Attini, 34042: "Threat 3 -> The Runner cannot spend credits while subroutines on this ice are resolving.
 * [subroutine] x3: Do 1 net damage unless the Runner pays 2"). Threat 3 is the ice's ability (1.17.1a, 9.3.6f: active
 * only at threat 3 or more), so the nested cost cannot be paid (1.16.11, 1.2.2) and the damage lands. Both readings read
 * it (HoldFacts.resolvingNoSpend): the Runner's breach worth and the Corp's need (it can only rise).
 */
function attini(threat: number, grip: number): GameState {
  const s = newGame(1);
  startRunnerTurn(s);
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.grip = s.runner.grip.slice(0, grip);
  installIceForTest(s, '34042', 'hq');
  s.runner.credits = 10;
  s.corp.score = threat;
  return s;
}

describe('R-C1 W2 commit 1: Attini at threat 3 (R-141)', () => {
  it('at threat 2 the Runner pays 2 three times and gets in; at threat 3 it cannot pay, so 3 net damage meets a grip of 2', () => {
    const two = honest(() => runLine(attini(2, 2), 'hq', {}, plain));
    expect(two.worth).toBe(10);
    expect(two.line.some(st => st.kind === 'unless' && st.answer === 'pay')).toBe(true);
    const three = honest(() => runLine(attini(3, 2), 'hq', {}, plain));
    expect(three.worth).toBeLessThan(10);
    expect(three.reaches).toBe(false);
  });

  it('at threat 3 with a grip of 5 it gets in on the damage, its pool kept', () => {
    const three = honest(() => runLine(attini(3, 5), 'hq', {}, plain));
    expect(three.reaches).toBe(true);
    expect(three.end?.pool).toBe(10);
    expect(three.end?.damage).toBe(3);
  });

  it("the Corp's need rises at threat 3 (one run from its start, no clicks after it; grip 2), and the outside model agrees", () => {
    const need = (s: GameState) => {
      const start = walkStart(s, true, false);
      const targets = [{ server: 'hq', ice: walkIce(s, start, s.corp.servers.hq.ice) }];
      const first = { ...firstState(s, start, 0, s.corp.credits), fund: 0 };
      const n = asSide('corp', () => new Walk(walkBoard(s, start, targets), targets.map(searchTarget)).fromRunStart(first));
      const brute = new Brute(s, start, targets, false);
      for (let pool = 0; pool <= 8; pool++) expect(brute.beforeRun({ ...first, clicks: 1, pool }, 0), `pool ${pool}`).toBe(n <= pool);
      return n;
    };
    // Threat 2: 2 net damage taken, the third paid; threat 3: nothing can be paid, the third damage flatlines
    expect(need(attini(2, 2))).toBe(2);
    expect(need(attini(3, 2))).toBe(Infinity);
  });

  it("the Corp side's pin (rev 0a): grip 1, a $5 Runner gets in at threat 2 (1 damage, 2 paid twice) and not at 3; a $1 Runner at neither", () => {
    const need = (s: GameState) => {
      const start = walkStart(s, true, false);
      const targets = [{ server: 'hq', ice: walkIce(s, start, s.corp.servers.hq.ice) }];
      return asSide('corp', () => new Walk(walkBoard(s, start, targets), targets.map(searchTarget)).fromRunStart({ ...firstState(s, start, 0, s.corp.credits), fund: 0 }));
    };
    const two = need(attini(2, 1));
    const three = need(attini(3, 1));
    expect([two <= 5, two <= 1]).toEqual([true, false]);
    expect([three <= 5, three <= 1]).toEqual([false, false]);
  });
});

// R-139's guard (Rev 1): a fit mask is `1 << k` over the rig's bypass modes flattened, so the count stays at 30 or under
describe('R-C1 W2 commit 1: the bypass modes fit the masks (R-139 guard)', () => {
  it("every bypass card of the pool three times over (a deck's most) makes far under 31 modes", () => {
    const modes = Object.values(CARDS).reduce((n, e) => n + 3 * (e?.runFacts?.bypass?.length ?? 0), 0);
    expect(modes).toBeGreaterThan(0);
    expect(modes).toBeLessThanOrEqual(MAX_FIT_MODES);
  });

  it('over the limit, fitMasks throws rather than wrap (16 Malandragem, 2 modes each)', () => {
    const s = newGame(1);
    startRunnerTurn(s);
    s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
    installIceForTest(s, '30074', 'hq');
    for (let k = 0; k < 16; k++) installProgramForTest(s, '34081');
    const fits = (n: number) => fitMasks(n === 16 ? s : trimmed(n), 'hq');
    const trimmed = (n: number) => ({ ...s, runner: { ...s.runner, rig: { ...s.runner.rig, programs: s.runner.rig.programs.slice(0, n) } } });
    expect(fits(15)).toHaveLength(1);
    expect(() => fits(16)).toThrow(/bypass modes/);
  });
});

/**
 * R-C1 W2 commit 2, Rev 1 S2: the walk's breach reads the end board's purse (BreachRest.purse), so the line's spend is
 * charged once. The red team's probe board (adversarial/2026-11-29-rc1-w2/probe-access-credits.test.ts): Palisade
 * (30072) before Regolith Mining License (30071, trash 3, 15 credits on it), the Runner with one breaker (30006).
 */
function regolith(credits: number): GameState {
  const s = newGame(3);
  startRunnerTurn(s);
  s.turnNumber = 7;
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  installIceForTest(s, '30072', 'remote1', true);
  installCorpForTest(s, '30071', 'remote1', true);
  installProgramForTest(s, '30006');
  s.corp.servers.remote1.root[0].tokens = { credit: 15 };
  s.runner.credits = credits;
  s.runner.clicks = 4;
  return s;
}

describe("R-C1 W2 commit 2: the breach reads the line's purse (Rev 1 S2)", () => {
  // From $10 the line breaches: the trash is affordable on the line's purse; before S2 the ice was charged again. Below $10
  // it declines by its own prices, not a double charge: a full Regolith left alone is worth 7.7 (corpCardWorth reads
  // payoutWorth at the wait, the credits on it paid over turns), the trash costs 3 and the break most of a small bank.
  // At $6 serverValue on the purse is pinned instead
  it("at 10 and 11 credits the walk's line breaches the Regolith remote; at 6 the access reads the purse, not the ice again", () => {
    for (const credits of [10, 11]) expect(honest(() => runLine(regolith(credits), 'remote1')).reaches, `$${credits}`).toBe(true);
    const six = regolith(6);
    const left = { ...six, runner: { ...six.runner, credits: 3, clicks: 3 } };
    const purse = honest(() => serverValue(left, 'remote1', 0, undefined, { purse: { pool: 3, runOnly: 0, fund: 0, clicks: 3, keptRates: [] } }));
    expect(purse).toBeGreaterThan(3);
    expect(honest(() => serverValue(left, 'remote1'))).toBe(0);
  });

  // R-181 (CP2 F1) re-recorded honest-corp-planogram-3001's hq and rd: two Byte! hidden there, now priced in the centrals
  // Untangle U5 V1-1 re-recorded 20 of 127: the trap and agenda odds over the one hidden-card pool, and a root card the
  // Runner accessed (runnerKnows) read as known with no memory map passed (a known trap: 0; a known asset: its trash)
  // V1-2 re-recorded 39: the agenda odds with the cards the engine's marks hold certain taken out (R-98, R-178)
  // V1-4 re-recorded 3 HQ values by a float rounding only (hqAgendaWorth sums before it divides; 1e-16 apart)
  // V1-5 (arm Ab) re-recorded 48: installed ice and open root cards out of the central agenda count
  // R-D 2a re-recorded 8 (bug-report-2-turn17, humanoid-resources-idle): an unseen Méliès City Luxury Line with no click
  // left at the access steals nothing (R-154, rules 1.16.10b)
  // R-D 2b (R-209, 10.3.1c) re-recorded 19, each on a board whose Runner's unseen pool holds a code whose steal wins: the
  // winning steal at the game's worth (stealWinWorth), not the point clock's steps past 7
  // Learned round 1 part 7 (pin-gate triage V #70): the golden values re-recorded under the Runner's shipped round 1 table
  // (82 of 127 move; recorded at beta e1efe7e on round 0). Learned round 2 (triage V): re-recorded under the Runner's round 2
  // table (63 of 127 move). Zone odds (hiddenPool.ts zoneAgendas): re-recorded with HQ and R&D read by the count (38 of 127).
  // Re-counted run pace (scripts/odds-recount.ts) and the bare-remote belief (hiddenPool.ts rootAgendaBelief): re-recorded
  // with WRITE_SERVER_VALUES=1. Support build 2 (ledger class 2): Humanoid Resources' formula reads the owner's trash risk
  // instead of its own 0.9, so the Runner's worth of an unseen HR server falls; re-recorded on the merge with build 1
  // with WRITE_SERVER_VALUES=1. An unadvanced root card behind ice at the pool's measured share, no ice bump: 8 of 127 move,
  // each a remote with ice in front of an unseen unadvanced card, each lower (ice adds nothing to the measured share)
  // An advanced card's odds over the pool's advanceable cards (agendas + advanceable assets/upgrades, engine isAdvanceable):
  // 1 of 127 moves, asset-cover r39 t6 remote-1 0.59 -> 2.47 (agenda share 7/16 both ways; trap share 9/16 -> 6/16, since
  // Byte! cannot hold counters and Charlotte Cacador can and is no trap)
  // Agenda-chance owner b1 (R-318) re-recorded 13 of 127 values, all on the three boards with an advanced facedown root:
  // the root counts its belief, not 1 (HQ up to 48%), and the unadvanced roots read the pool less it (down to 20%).
  // b1b (M5) re-recorded 10 more, all remotes: a root card's trap share is its non-agenda chance over the pool's assets
  // and upgrades (one denominator with the agenda share), lower than traps over traps and agendas (asset-cover 0.24 -> 1.36)
  // Spin Doctor's Runner branch (facedown Archives at archivesAgendaShare, faceup by type) re-recorded 5, each a rezzed
  // Spin Doctor's remote: the trash is worth less than its cost, so 4 fall to 0 and the iced one 2.88 -> 0.82
  // The played cards weigh in the HQ count (hiddenPool.ts PLAYED_CARDS_WEIGHT): re-recorded with WRITE_SERVER_VALUES=1,
  // 32 of 127 move (by at most 31%), the HQ and R&D values and the serverWorth reads over them
  // The damage clock on the Corp's hand chance (damageClock.ts handThreatOdds): re-recorded the same way, 13 of 127 move (all up, by up to 19%)
  // R-388 (Orbital Superiority no longer a tag punisher): re-recorded, 2 of 127 move, the planogram board's HQ and R&D
  // (2.2966 -> 2.3177, 2.3423 -> 2.3844), whose Corp holds Orbital
  // R-397 (the clock's pay-off as one helper, payOff): re-recorded, 9 of 127 move in the last bits only (float order)
  // R-400 (the trap share is the access traps; Clearinghouse and the other hostile assets are assets to trash): re-recorded,
  // 10 of 127 move, all remotes with a facedown root card, all up (by up to 0.26)
  // R-476 (HQ and R&D at the pool's odds, hiddenPool.ts zoneAgendaOdds; the zone count deleted): re-recorded, 38 of 127
  // move, on 22 of 24 boards (the HQ and R&D values and the reads over them)
  // R-472 (every unseen facedown Archives card counts, at K.archivesOpenShare 0.10 when Archives is open): re-recorded,
  // 8 of 127 move: 6 Archives values, each doubled (the share doubled; no board here holds more than 3 unseen cards), and
  // 2 remotes, up (by up to 0.16)
  // A rezzed card that pays out over turns priced by payoutWorth (the wait only for the Runner), not by the credits on it:
  // re-recorded with WRITE_SERVER_VALUES=1, 1 of 127 moves (ice-redirect remote-4, a rezzed Regolith
  // with 12 credits, 3.46 -> 2.46)
  // R-282 (a steal that stops the Corp winning next turn, 10.3.1c): re-recorded, 1 of 127 moves, bug-report-2-turn17's
  // remote-2 (Corp on 5, a facedown card with 3 counters) 14.80 -> 20.99
  // The access trash price reads the Runner's trash rewards (accessPrices.ts trashGain): re-recorded, 2 of 127 move, both on
  // the one René "Loup" Arcemont board with his reward live (bug-report-4-turn13: R&D 4.42 -> 6.86, its rezzed root
  // upgrade now worth trashing; remote-2 0 -> 1.39)
  // The Runner's own run averages (effectValues.ts RUNNER_PACE): re-recorded, 18 of 127 move, at most 0.17 either way
  // An installed asset's trash-or-leave price takes off no later trash (corpEffect's `left`): re-recorded, 4 of 127 move, the
  // remotes with a bare Humanoid Resources (bug-report-2-turn17 2.07 -> 3.77, humanoid-resources-idle 2.27 -> 4.04)
  // The scored agenda's own damage and Neurospike after a score in the damage clock (damageClock.ts scoreKinds): re-recorded,
  // 1 of 127 moves (asset-cover-r39-t6 remote-1 3.12 -> 1.78)
  // Botulus priced once, by its host's ice (iceValues.ts standingCost, trojanRelief): re-recorded, 11 of 127 move by at
  // most 3.7%, on the two boards whose Runner plays it (asset-cover-r39-t6, bug-report-4-turn13)
  // An unseen remote card denies the remote share with or without counters (accessPrices.ts serverDeny), and only one
  // installed on the Corp's last turn reads the iced-remote factor (hiddenPool.ts hasSat): re-recorded, 15 of 127 move, all
  // remotes: 10 up by at most 2.05, and 5 down whose card had sat behind two or more ice (empty-grip-runner remote-1 51.0 -> 32.3)
  it("serverValue with no purse gives today's answer exactly (the Corp side's condition; values recorded at beta e1efe7e, re-recorded at part 7)", () => {
    const golden: Record<string, Record<string, number>> = JSON.parse(readFileSync(new URL('./fixtures/w2/server-value-golden.json', import.meta.url), 'utf8'));
    expect(Object.keys(golden).length).toBeGreaterThan(20);
    for (const [f, row] of Object.entries(golden)) {
      const s = JSON.parse(readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8'));
      for (const [id, v] of Object.entries(row)) {
        const got = asSide('runner', () => serverValue(s, id, 0));
        if (process.env.WRITE_SERVER_VALUES) row[id] = got;
        else expect(got, `${f} ${id}`).toBe(v);
      }
    }
    if (process.env.WRITE_SERVER_VALUES) writeFileSync(new URL('./fixtures/w2/server-value-golden.json', import.meta.url), JSON.stringify(golden, null, 1) + '\n');
  });
});

/**
 * R-C1 W2 bar 6 (nrdb deals 1361 and 1621): Mayfly (30032, "Interface -> 1 credit: Break 1 subroutine. When this run
 * ends, trash this program.") used once this run is trashed as the run ends whatever the Runner does next, so the walk
 * asked again mid-encounter prices no second trash for its next break (corp/hold.ts runMayfly reads the engine's
 * trashAtRunEnd). Event Horizon (36058) on HQ, its first subroutine broken with Mayfly: the second ("End the run unless
 * the Runner pays 3") is broken for 1 credit, not paid for 3 (deal 1361's misplay: 1 + 3 credits and Mayfly lost all the same).
 */
describe('R-C1 W2 bar 6: Mayfly used this run costs no second trash', () => {
  function horizon(): GameState {
    let s = newGame(1);
    startRunnerTurn(s);
    s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
    installIceForTest(s, '36058', 'hq');
    const mayfly = installProgramForTest(s, '30032');
    s.runner.credits = 6;
    s = executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'hq' } as GameAction);
    for (let k = 0; k < 6 && !s.activeRun?.encounter; k++) s = executeAction(s, getLegalActions(s, 'runner').find(a => a.type === 'CONTINUE_RUN')!);
    const brk = getLegalActions(s, 'runner').find(a => a.type === 'BREAK_SUBROUTINE' && a.breakerInstanceId === mayfly && a.subroutineIndices.length === 1 && a.subroutineIndices[0] === 0)!;
    return executeAction(s, brk);
  }

  it('the board: sub 0 broken by Mayfly, Mayfly on the run-end trash list, 5 credits left', () => {
    const s = horizon();
    expect(s.activeRun?.encounter?.broken).toEqual([true, false]);
    expect(s.activeRun?.trashAtRunEnd).toHaveLength(1);
    expect(s.runner.credits).toBe(5);
  });

  // The Corp side's pin (its review of 41c2a25, 22:08Z): a 'thisRun' serverHold asked after Mayfly's first use. One run
  // with no retries (solveRun), and the Corp's reading folds the pool the Runner needs, not what the run costs it, so the
  // run-end trash it now reads moves no 'thisRun' answer; the mark matters to a walk that goes past the run's end
  it("the Corp's 'thisRun' answer after Mayfly's first use is the same with the run-end mark read (one run, no retry)", () => {
    const s = horizon();
    const unmarked = structuredClone(s);
    unmarked.activeRun!.trashAtRunEnd = [];
    const ask = (b: GameState) => asSide('corp', () => serverHold(b, 'hq', { when: 'thisRun', further: false }));
    expect(ask(s)).toEqual(ask(unmarked));
    expect(ask(s).holds).toBe(false);
  });

  it("the walk asked here breaks the second subroutine with Mayfly", () => {
    const s = horizon();
    const a = honest(() => runLine(s, 'hq', {}));
    expect(a.refused).toBeFalsy();
    const step = a.line.find(st => st.kind === 'break');
    expect(step && step.kind === 'break' ? step.broken : []).toContain(1);
  });
});

/**
 * R-C1 W2 bar 6, the re-ask class (batch deal 1951 T12, NRDB deal 1141 T16; boards in tests/fixtures/w2): the walk asked
 * again mid-encounter keeps its plan's way past the ice when nothing changed but the Runner's own spends. Its end board
 * had read two prices from the asked board as it stood: damageWorth's draw-back read the board's clicks (Bumi 1.0's
 * click, spent in the run, drew a card back at the run's start and not after it), and a Botulus counter kept read the
 * breaker as boosted for this encounter (3.9.5b: the boosts expire with it). runner/walkWorth.ts now reads the clicks the
 * line leaves and the board without this encounter's boosts.
 */
describe("R-C1 W2 bar 6: the walk asked again keeps its plan's way past (the re-ask class)", () => {
  const boards = (f: string): Record<string, GameState> => JSON.parse(readFileSync(new URL(`./fixtures/w2/${f}`, import.meta.url), 'utf8'));
  const first = (s: GameState, server: string) => {
    const st = honest(() => runLine(s, server, {})).line.find(x => x.kind === 'break');
    return st && st.kind === 'break' ? { broken: st.broken, botulus: st.botulus, clicks: st.clicks, plan: st.plan?.key.split('|')[1] } : null;
  };

  // Learned round 2 (pin-gate triage D): under the Runner's round 2 table the line at the encounter's start clicks sub 0
  // and pays Hantu for sub 1 (round 0's answer; round 1 paid Hantu for both, plan 2); asked again after the click it still
  // pays Hantu for sub 1: the re-ask keeps its way past
  it("Bumi 1.0 on HQ (deal 1951): at the encounter's start the line clicks sub 0 and pays Hantu for sub 1; after a click it still pays Hantu", () => {
    const b = boards('reask-1951-bumi.json');
    expect(b['0'].runner.clicks).toBe(1);
    expect(b['1'].runner.clicks).toBe(0);
    // Re-counted run pace: at the start the line pays Hantu for both subs again (plan 2, round 1's answer);
    // asked again after a click it still pays Hantu for sub 1, so the re-ask keeps its way past. Since R-333's HQ count
    // (1.42 agendas in HQ's 3 unseen), and still at the pool's odds (hiddenPool.ts zoneAgendaOdds), the breach is worth
    // less and the line at the start clicks sub 0 and pays Hantu for sub 1 (round 2's answer, plan 1)
    expect(first(b['0'], 'hq')).toEqual({ broken: [0, 1], botulus: 0, clicks: 1, plan: '1' });
    expect(first(b['1'], 'hq')).toEqual({ broken: [1], botulus: 0, clicks: 0, plan: '1' });
  });

  it("Brân 1.0 on the remote (deal 1141): at the encounter's start Botulus's counters break the last two; after Rising Tide's three boosts are paid it breaks all three (no Botulus counter)", () => {
    const b = boards('reask-1141-bran.json');
    // R-D 2e: the Corp is LEO Construction, its end unused (trash Brân 1.0: end the run); the walk would read the run as
    // ended at the server and break nothing. Spent here (its turn flag), so the pin keeps reading the re-ask class
    for (const k of ['0', '3']) b[k].turnFlags = { ...b[k].turnFlags, [abilityUsedKey(b[k].corp.identity.instanceId, 0)]: 1 };
    expect(b['3'].runner.credits).toBe(b['0'].runner.credits - 3);
    // The two counters are charged what Brân's price gets back without them (iceValues.ts heldRelief: the next turn places
    // one again), so they break the two End the run; after the boosts are paid it breaks all three with Rising Tide (the
    // boosts are sunk: consistent)
    expect(first(b['0'], 'remote-5')).toMatchObject({ broken: [1, 2], botulus: 2, clicks: 0 });
    expect(first(b['3'], 'remote-5')).toEqual({ broken: [0, 1, 2], botulus: 0, clicks: 0, plan: '3' });
  });

  // R-146 (the Runner rework ruling, 2026-11-29 23:41Z; NRDB deal 1601 T18, R&D, Bumi 1.0): Methuselah holds 6 credits,
  // the pool 1, a click left. At the encounter's start the line breaks both subroutines with Echelon (1 credit each, paid
  // from Methuselah). After the first, asked again, it clicks the second: walkWorth's money part prices every credit
  // the line spends, Methuselah's too, on the pool's slide (spendCost from a pool of 1), so the first credit reads as the
  // pool's last and the second as nearly free. Fixed by R-146 (CP2, ruling 2026-11-30 15:10Z): each card credit the line
  // spends is priced at its card's counterWorth, off the pool's slide (runner/cardCredits.ts), so the second break costs
  // what the first did
  it('Bumi 1.0 on R&D with Methuselah (deal 1601): at the encounter start Echelon breaks both on credits', () => {
    const b = boards('r146-1601-methuselah.json');
    expect(b['0'].runner.credits).toBe(1);
    expect(b['1'].runner.clicks).toBe(1);
    expect(first(b['0'], 'rd')).toMatchObject({ broken: [0, 1], clicks: 0 });
  });
  it('Bumi 1.0 on R&D with Methuselah (deal 1601), R-146: after Echelon broke sub 0, it breaks sub 1 on a credit too', () => {
    expect(first(boards('r146-1601-methuselah.json')['1'], 'rd')).toMatchObject({ clicks: 0 });
  });
});

/**
 * R-C1 W2 bar 6, the chain class (batch deal 2181 T13, NRDB deal 2071 T7; boards in tests/fixtures/w2): a Runner prompt
 * inside a subroutine's resolution, where the walk is not asked and the line has no step, is answered by reader 3's
 * chain. A card the answer's board loses to damage is priced by its owner, damageWorth with the draw-back (the walk's
 * damage mark; promptOutcome.ts walkDamage), not by evaluate's grip terms and the half keep (RULE-ONE-OWNER; the Runner rework
 * ruling 22:08Z; tracker F121's in-run half). Karunā (30047, "Do 2 net damage. The Runner may jack out.") with 3
 * clicks to draw back after the run: the Runner stays in (C5, issue #72 T8's prompt). Attini's third subroutine (34042,
 * "Do 1 net damage unless the Runner pays 2"), the Runner at 3 credits and 5 cards: it takes the damage, as the walk's
 * line did, rather than pay 2 of its 3.
 */
describe('R-C1 W2 bar 6: an in-run prompt prices a card lost to damage by damageWorth (the chain class)', () => {
  const board = (f: string, k: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/w2/${f}`, import.meta.url), 'utf8'))[k];
  const answer = (s: GameState) => {
    const a = asSide('runner', () => answerPrompt(s, 'runner'));
    return a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_choice' ? a.choice.optionId : '?';
  };

  it('Karunā, 2 net damage on a grip of 2, 3 clicks left: the Runner stays in the run', () => {
    const s = board('chain-2181-karuna.json', '0');
    expect([s.runner.grip.length, s.runner.clicks]).toEqual([2, 3]);
    expect(answer(s)).toBe('stay');
  });

  it("Attini's third subroutine, 3 credits and 5 cards: the Runner takes the net damage", () => {
    const s = board('chain-2071-attini.json', '2');
    expect([s.runner.grip.length, s.runner.credits]).toEqual([5, 3]);
    expect(answer(s)).toBe('no');
  });
});

/**
 * R-C1 W2 bar 9 (the Runner rework ruling, 2026-11-30 00:14Z; batch deal 2871 T15, boards in tests/fixtures/w2): Archives
 * with no ice and nothing to access, the Runner at 0 credits and 4 clicks. The walk's best line was to jack out at once
 * (worth the run's click, -1.275; the breach 0 tied it), and the ranking put that run over a credit (two prices of a
 * click, tracker R-147), so the Runner ran Archives three times in the turn, jacking out each time. Now a run worth no
 * more than its click is not offered (runner/read.ts rankRuns), and a tie between jacking out and a way that breaches
 * goes to the breach: a successful run and its breach (rules 6.9.5a, 6.9.5b) cost nothing more than the jack-out (6.9.4c).
 */
describe('R-C1 W2 bar 9: no run that buys nothing (empty Archives, deal 2871)', () => {
  const boards = (): Record<string, GameState> => JSON.parse(readFileSync(new URL('./fixtures/w2/bar9-2871-archives.json', import.meta.url), 'utf8'));
  const rank = (s: GameState) => honest(() => (createAgent('runner', 'normal') as HeuristicRunnerAI).rankMainActions(s));
  const runScore = (s: GameState, server: string) => rank(s).find(r => r.action.type === 'INITIATE_RUN' && r.action.targetServerId === server)?.score;
  // R-D 2c c1 (R-162): the HQ run (a breach, n = 3) now tops this board: its row's B1 no longer reads the Corp's ice at the
  // clicks the line leaves (the cliff made it -1.12, now -0.12; rc2Part2a (i)). The pin is the run that buys nothing
  it('T15, 0 credits and 4 clicks: the Archives run is not offered, and the ranking does not start with it', () => {
    const s = boards()['0'];
    expect([s.runner.credits, s.runner.clicks, s.corp.servers.archives.ice.length]).toEqual([0, 4, 0]);
    expect(runScore(s, 'archives')).toBe(-Infinity);
    const first = rank(s)[0].action;
    expect(first.type === 'INITIATE_RUN' && first.targetServerId === 'archives').toBe(false);
  });
  it('after a failed Archives run (3 clicks left): no run back onto Archives', () => {
    const s = boards()['1'];
    expect(s.runsThisTurn.map(r => [r.server, r.successful])).toEqual([['archives', false]]);
    expect(runScore(s, 'archives')).toBe(-Infinity);
  });
  it('the walk\'s line on the empty Archives walks in: the breach wins its tie with the jack-out', () => {
    const a = honest(() => runLine(boards()['0'], 'archives', {}));
    expect(a.line.some(x => x.kind === 'jack')).toBe(false);
    expect(a.reaches).toBe(true);
  });
  it('guard: with Side Hustle at 5 credits a run begins its payout, so the Archives run is still offered', () => {
    const s = boards()['0'];
    const hustle = createCardInstance(s, '35034');
    hustle.isRezzed = true;
    addCounters(hustle, 'credit', 5);
    s.runner.rig.resources.push(hustle);
    expect(runScore(s, 'archives')).toBeGreaterThan(-Infinity);
  });
});

// The Runner rework ruling 2026-11-30 02:11Z (the NRDB runs ending at ice, class 4): Knickknack O'Brian's run-begin trash
// had two owners. The run's line (the ranking's walk, traversal.ts runBegins) picks the card to trash or none; at the
// prompt itself the walk refuses (a prompt open) and no line was held, so the card's own answer (cards/elevation.ts
// promptAnswer) decided. The picked run's line is now held (runner/inRun.ts holdRunLine) and reader 3 answers from it.
// Boards dumped on 1d9cd72 at the run's click, with the deciding Runner's memory (NRDB deals 1001 T8, 1471 T12).
describe('R-C1 W2: Knickknack O\'Brian\'s run-begin trash is the run\'s line (one owner)', () => {
  const fixture = (name: string): { before: GameState; memory: [string, string][]; server: string } => JSON.parse(readFileSync(new URL(`./fixtures/w2/${name}`, import.meta.url), 'utf8'));
  /**
   * The deciding Runner picks the run, then answers Knickknack's prompt as the run begins. R-C2 Part 2a moved 1001 T8's
   * precondition: on the board's scale the R&D run no longer tops that board (the run 0.516 below Sure Gamble 1.262 and
   * a draw 2.25; its row now charges its clicks on the board and Sure Gamble's no longer carries a separate spend), so
   * the pick is not the run there; the run's line is held as runner/core.ts holds a picked run's (holdRunLine), and the
   * pin is the answer read from it, unchanged.
   */
  const answer = (name: string, picked = true) => {
    const f = fixture(name);
    const agent = createAgent('runner', 'normal') as HeuristicRunnerAI;
    for (const [k, v] of f.memory) agent.knownCards().set(k, v);
    const pick = honest(() => agent.chooseAction(structuredClone(f.before)));
    const run: GameAction = { type: 'INITIATE_RUN', player: 'runner', targetServerId: f.server };
    if (picked) expect(pick).toEqual(run);
    else {
      expect(pick).not.toEqual(run);
      const ctx = agent.runnerContext();
      holdRunLine(f.before, f.server, ctx.memory, ctx.walkLine);
    }
    const at = executeAction(structuredClone(f.before), run);
    const prompt = at.pendingPrompts[0] as { source?: { cardCode: string; step: string } } | undefined;
    expect(prompt?.source).toMatchObject({ cardCode: '35033', step: 'trash' });
    const got = honest(() => agent.chooseAction(at)) as Extract<GameAction, { type: 'RESOLVE_PROMPT' }>;
    return { got, f };
  };
  // R-D 2c c1 (R-162) moved 1001 T8's precondition back: with the Corp's ice read on the Runner's next turn the R&D run
  // tops the board again (Part 2a had put it below Sure Gamble), so the pick is the run; the pin is the answer, unchanged
  it('1001 T8 R&D: the line breaks Flyswatter with Unity, so Unity is kept (the card\'s answer trashed it, and the run ended)', () => {
    const { got } = answer('knick-1001-unity.json', true);
    expect(got.choice).toEqual({ kind: 'effect_cards', cardInstanceIds: [] });
  });
  // R-C2 Part 3 (F2, tracker R-15) moved 1471 T12's precondition: the run on remote-2 was first only by the nudge's +1.0
  // trashEcon (remote-2 and remote-6 at 0.060 over the credit click's 0.026); with it deleted both runs read -0.940 on the
  // board and the credit click is picked. The pin is the answer read from the held line, unchanged
  it('1471 T12 remote-2: the run was bought for the trash, so the trash is made (the card\'s answer made none, and the run bought nothing)', () => {
    // Untangle U5 V1-5 (arm Ab): the central agenda count leaves installed ice out, so the pick is now an HQ run; the pin is
    // the trash answer on the remote-2 run, read on the run's line as the board's pick would (holdRunLine)
    const { got } = answer('knick-1471-cataloguer.json', false);
    expect(got.choice).toEqual({ kind: 'effect_cards', cardInstanceIds: ['inst-77'] });
  });
});

/**
 * R-C1 W2 bar 4(c), NRDB 1361/1761/1861/1961: S-Dobrado (34012: "The first time you encounter a piece of ice during that
 * run, bypass it") bypasses the first ice *encountered*, and only rezzed ice is encountered (rules 6.9.2b-c, 6.5.8a).
 * Behind an unrezzed outermost ice, the Corp's rez decides: rezzed, it is met first and bypassed, and the rezzed ice
 * inside is then met as it stands; left unrezzed, it is passed and the bypass falls on the ice inside. The walk reads the
 * Corp as rezzing when it can (D4's policy, walkWorth.ts corpCanRez). Before the fix it took both ice free.
 */
function dobrado(corpCredits: number, ice: { code: string; rezzed: boolean }[]): GameState {
  const s = newGame(1);
  startRunnerTurn(s);
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.corp.servers.rd.ice = [];
  for (const i of ice) installIceForTest(s, i.code, 'rd', i.rezzed);
  s.runner.credits = 5;
  s.corp.credits = corpCredits;
  return s;
}

describe('R-C1 W2: S-Dobrado bypasses one ice, the first encountered (bar 4(c))', () => {
  // Tree Line (34059), rezzed, inside; Hammer (34126), unrezzed, outermost. The Runner has no breaker.
  const board = [{ code: '34059', rezzed: true }, { code: '34126', rezzed: false }];
  it('the Corp can rez the outer ice: the bypass goes to it, and the rezzed Tree Line inside is met unbroken', () => {
    const a = honest(() => runLine(dobrado(5, board), 'rd', { bypassFirst: true }));
    expect(a.reaches).toBe(false);
  });
  it('the Corp cannot rez (0 credits): the outer ice is passed and the bypass falls on Tree Line, so the run gets in', () => {
    const a = honest(() => runLine(dobrado(0, board), 'rd', { bypassFirst: true }));
    expect(a.reaches).toBe(true);
  });
  it('guard: Tree Line alone is bypassed (the first ice encountered)', () => {
    expect(honest(() => runLine(dobrado(5, [board[0]]), 'rd', { bypassFirst: true })).reaches).toBe(true);
    expect(honest(() => runLine(dobrado(5, [board[0]]), 'rd')).reaches).toBe(false);
  });
});
