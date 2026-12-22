/**
 * R-D 2e (brief netrunner-ai/runner-rework/briefs/rd-2e-stoppers.md rev 1, R1/C1 rulings; R-38, R-160, R-220's LEO end):
 * the Corp's rezzed run stoppers (U8's `stopper` entries that end the run) as the Corp's choice at the server in the
 * Runner's walk, the worst case for the Runner (the min, as Boto's row 18), each use's cost on the end board, and one
 * rerun after a stopper's end (C1: a new run, 5.2.7f, the stopper spent).
 * Rules (Comprehensive Rules v26.03): 6.9.4e (the paid ability window before the approach), 6.9.4g (approach triggers,
 * Anoetic Void), 9.2.8 (a reaction window has no paid abilities: past 6.9.4e only a pending trigger), 6.1.4 (ending the
 * run), 5.2.7f (a run is a basic action), 10.2.2a (rezzed cards and the identity are public).
 * Boards: the CP1 hunt's LEO states (adversarial/2026-11-30-rc1-cp1-hunt/states, f-leo-125-T5 and f-leo-210-T17), written
 * by scripts/runner-rework/rd2e/make-fixtures.ts with the Runner's saved memory.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createAgent } from '../src/ai';
import { type GameAction, type GameState, cardDef, createCardInstance, getCardScript } from '../src/core';
import { CARDS } from '../src/ai/cards';
import { runLine } from '../src/ai/runner/runLine';
import { runOutcome } from '../src/ai/runner/read';
import { type RunnerMemory } from '../src/ai/runs';
import { serverValue } from '../src/ai/breachWorth';
import { accessFires } from '../src/ai/accessPrices';
import { serverStoppers } from '../src/ai/walk/stoppers';
import { taoSwap } from '../src/ai/cards/systemGateway';
import { asSide } from '../src/ai/pricing';
import { installCorpForTest, installIceForTest, installProgramForTest, newGame, startRunnerTurn } from './helpers';
import { inDecision } from './helpers/pricing';

type Board = { state: GameState; memory?: [string, unknown][] };
const fixture = (name: string): Board => JSON.parse(readFileSync(new URL(`./fixtures/rd2e/${name}.json`, import.meta.url), 'utf8'));
const memoryOf = (b: Board): RunnerMemory | undefined => (b.memory ? (new Map(b.memory) as unknown as RunnerMemory) : undefined);
const asRunner = <T>(s: GameState, f: () => T): T => inDecision(s, 'runner', f);
const LEO_FLAG = 'ability:inst-1:0';

describe('the stopper facts the walk reads', () => {
  it('every card with a stopper entry has at most one ability, and only LEO Construction\'s and Transport Monopoly\'s are once per turn (M5)', () => {
    const rows = Object.entries(CARDS).flatMap(([code, e]) => (e.stopper ? [[code, getCardScript(code)?.abilities ?? []] as const] : []));
    expect(rows.length).toBeGreaterThan(0);
    for (const [code, abilities] of rows) expect(abilities.length, code).toBeLessThanOrEqual(1);
    expect(rows.filter(([, a]) => a.some(x => x.oncePerTurn)).map(([c]) => c).sort()).toEqual(['26121', '35035']);
  });

  it('125-T5: LEO Construction with Bumi 1.0 rezzed on remote-4 is a paid stopper whose use trashes Bumi', () => {
    const { state } = fixture('leo-125-t5');
    const list = asRunner(state, () => serverStoppers(state, 'remote-4', false, c => CARDS[c.cardCode]?.stopper, () => 1, () => 1));
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: state.corp.identity.instanceId, window: 'paid', flag: LEO_FLAG });
    expect(list[0].uses.map(u => cardDef(Object.values(state.corp.servers).flatMap(s => s.ice).find(c => c.instanceId === u.card)!).title)).toEqual(['Bumi 1.0']);
  });

  it('LEO used this turn (its turn flag) is spent: no stopper', () => {
    const { state } = fixture('leo-125-t5');
    const s = { ...state, turnFlags: { ...state.turnFlags, [LEO_FLAG]: 1 } };
    expect(serverStoppers(s, 'remote-4', false, c => CARDS[c.cardCode]?.stopper, () => 1, () => 1)).toEqual([]);
  });

  it('past the approach (6.9.4g; 9.2.8, red team M1) a paid stopper is not read on the run under way', () => {
    const { state } = fixture('leo-125-t5');
    const s = { ...state, activeRun: { server: 'remote-4', serverApproached: true } as GameState['activeRun'], pendingPrompts: [] };
    expect(serverStoppers(s, 'remote-4', true, c => CARDS[c.cardCode]?.stopper, () => 1, () => 1)).toEqual([]);
    // A later run (thisRun false) reads it
    expect(serverStoppers(s, 'remote-4', false, c => CARDS[c.cardCode]?.stopper, () => 1, () => 1)).toHaveLength(1);
  });

  it('Anoetic Void is an approach trigger (6.9.4g): read after the tolls, its cost the Corp\'s 2 credits and 2 HQ cards (red team M2)', () => {
    const { state } = fixture('leo-125-t5');
    const s = structuredClone(state);
    installCorpForTest(s, '30050', 'remote-4', true);
    const list = serverStoppers(s, 'remote-4', false, c => CARDS[c.cardCode]?.stopper, () => 1, () => 1.5);
    const v = list.find(x => x.window === 'trigger')!;
    expect(v).toMatchObject({ credits: 2, hq: 2, tags: 0 });
    expect(v.uses).toEqual([{ ice: false, rezzed: true, loss: 3 }]);
  });
});

/**
 * Learned round 1 part 2 (rev 1 S4 (i)): the walk prices LEO's trashed bioroid at its iceWorth in the Runner's view (Bumi
 * 1.0 3.5, was corpCardValue's flat 1). On the fixtures as recorded (4 clicks) the Runner's rerun makes LEO's end the
 * Corp's loss, so the Runner's worst case is LEO kept (as the Corp's own rerun gate keeps it, F195); the bait-and-rerun
 * pins read the same boards with the clicks where LEO's end is still the worst case (125-T5 at 3, 210-T17 at 2).
 */
const withClicks = (b: Board, clicks: number): GameState => ({ ...b.state, runner: { ...b.state.runner, clicks } });

describe('the bait and the rerun (C1, ruled 08:17Z; red team S1)', () => {
  it('125-T5 as recorded (4 clicks): LEO kept is the Runner\'s worst case, the line gets in with no stop (part 2)', () => {
    const b = fixture('leo-125-t5');
    const a = asRunner(b.state, () => runLine(b.state, 'remote-4', { memory: memoryOf(b) }));
    expect(a.reaches).toBe(true);
    expect(a.end?.stop).toBeUndefined();
  }, 300_000);

  it('125-T5 at 3 clicks: the line on remote-4 breaks Bumi, LEO ends the run, the Runner runs again and steals; the turn opens on that run', () => {
    const b = fixture('leo-125-t5');
    const s3 = withClicks(b, 3);
    const a = asRunner(s3, () => runLine(s3, 'remote-4', { memory: memoryOf(b) }));
    expect(a.reaches).toBe(true);
    expect(a.end?.reran).toBe(true);
    expect(a.end?.stop).toEqual(['0.0']);
    expect(a.parts!.corpLoss).toBeGreaterThan(0);
    // The line is this run's (red team C1-c): it ends at the Corp's stop, the rerun's steps cut
    expect(a.line.some(x => x.kind === 'rerun')).toBe(false);
    expect(a.line[a.line.length - 1]).toMatchObject({ kind: 'corp', what: 'stop', ice: b.state.corp.identity.instanceId });
    const agent = createAgent('runner', 'normal') as ReturnType<typeof createAgent> & { memory?: unknown };
    if (b.memory) agent.memory = memoryOf(b);
    const first = agent.chooseAction(structuredClone(s3)) as GameAction;
    expect(first).toMatchObject({ type: 'INITIATE_RUN', targetServerId: 'remote-4' });
  }, 300_000);

  it('210-T17 at 2 clicks: the line on remote-1 reaches through LEO\'s end and a rerun', () => {
    const b = fixture('leo-210-t17');
    const s2 = withClicks(b, 2);
    const a = asRunner(s2, () => runLine(s2, 'remote-1', { memory: memoryOf(b) }));
    expect(a.reaches).toBe(true);
    expect(a.end?.reran).toBe(true);
  }, 300_000);

  it('twin with no click for the rerun: the line does not run again, LEO\'s end stands', () => {
    // One click, the run's own (with 2 the Runner lets Bumi's subroutines fire and still has the rerun's click)
    const b = fixture('leo-125-t5');
    const s = { ...b.state, runner: { ...b.state.runner, clicks: 1 } };
    const a = asRunner(s, () => runLine(s, 'remote-4', { memory: memoryOf(b) }));
    expect(a.end?.reran).toBeUndefined();
    expect(a.reaches).toBe(false);
  }, 300_000);

  it('twin with the stopper spent: the line is the line with no stoppers read', () => {
    const b = fixture('leo-125-t5');
    const s = { ...b.state, turnFlags: { ...b.state.turnFlags, [LEO_FLAG]: 1 } };
    const a = asRunner(s, () => runLine(s, 'remote-4', { memory: memoryOf(b) }));
    const none = asRunner(b.state, () => runLine(b.state, 'remote-4', { memory: memoryOf(b), noStoppers: true }));
    expect(a.end?.stop).toBeUndefined();
    expect(a.worth).toBe(none.worth);
    expect(a.line).toEqual(none.line);
  }, 300_000);

  // R-D cp fix E (the joint hunt's finding 1, its fix (b)): a run card's run reruns too, as a plain new run (5.2.7f): none
  // of the run card's facts on the rerun (C1-a's list), so its end and breach are the plain question's, and its fund is the
  // bad publicity's only (10.6.3b)
  it('a run card\'s run reruns as a plain run: the rerun\'s end and breach are the plain question\'s', () => {
    const b = fixture('leo-125-t5');
    const s3 = withClicks(b, 3);
    const a = asRunner(s3, () => runLine(s3, 'remote-4', { memory: memoryOf(b), bonusCredits: 2 }));
    const plain = asRunner(s3, () => runLine(s3, 'remote-4', { memory: memoryOf(b) }));
    expect(a.end?.reran).toBe(true);
    expect(a.end).toEqual(plain.end);
    expect(a.end?.fund).toBe(0);
    expect(a.parts?.breach).toBe(plain.parts?.breach);
  }, 300_000);

  // The end goes through `ended` with the run going on (M3): with Shred's end prevented, a use only costs the Corp its
  // card and the run goes on, so the worst case for the Runner is the Corp keeping LEO unused
  it("Shred's run with HQ too small to let the end stand (R-180, red team M3): the Corp's worst case is not to spend LEO, the run gets in", () => {
    const b = fixture('leo-125-t5');
    const s = { ...b.state, corp: { ...b.state.corp, hq: [] } };
    const a = asRunner(s, () => runLine(s, 'remote-4', { memory: memoryOf(b), firstEndUnless: 'hqTrashRoot' }));
    expect(a.reaches).toBe(true);
    expect(a.end?.stop).toBeUndefined();
    expect(a.end?.reran).toBeUndefined();
  }, 300_000);

  it("the playout's after-board (red team S3): LEO's flag set, Bumi in Archives, two runs recorded (the first ended)", () => {
    const b = fixture('leo-125-t5');
    const s3 = withClicks(b, 3);
    const o = asRunner(s3, () => runOutcome(s3, 'remote-4', { memory: memoryOf(b) }))!;
    const bumi = b.state.corp.servers['remote-4'].ice.find(c => cardDef(c).title === 'Bumi 1.0')!;
    expect(o.after.turnFlags[LEO_FLAG]).toBe(1);
    expect(o.after.corp.servers['remote-4'].ice.some(c => c.instanceId === bumi.instanceId)).toBe(false);
    expect(o.after.corp.archives.faceUp.some(c => c.instanceId === bumi.instanceId)).toBe(true);
    expect(o.after.runsThisTurn.slice(-2)).toEqual([{ server: 'remote-4', successful: false }, { server: 'remote-4', successful: true }]);
  }, 300_000);
});

describe('a bioroid in a central root with LEO unused (red team S5): no lock-out', () => {
  it('125-T5 with Mercia B4LL4RD rezzed in HQ\'s root: the Corp\'s end would cost it Mercia, so the line still gets in', () => {
    const b = fixture('leo-125-t5');
    const s = structuredClone(b.state);
    installCorpForTest(s, '35045', 'hq', true);
    const list = serverStoppers(s, 'hq', false, c => CARDS[c.cardCode]?.stopper, () => 1, () => 1);
    expect(list.map(x => x.uses.length)).toEqual([1]);
    const a = asRunner(s, () => runLine(s, 'hq', { memory: memoryOf(b) }));
    const none = asRunner(s, () => runLine(s, 'hq', { memory: memoryOf(b), noStoppers: true }));
    expect(a.reaches).toBe(true);
    expect(a.end?.stop).toBeUndefined();
    expect(a.worth).toBe(none.worth);
  }, 300_000);
});

describe('a failed run no longer zeroes the server (red team S2, RULE-REPLACE-DONT-STACK)', () => {
  it('a server that ended a run this turn is priced, and the failed run is no repeat', () => {
    const b = fixture('leo-125-t5');
    const failed = { ...b.state, runsThisTurn: [{ server: 'remote-4', successful: false }] };
    const fresh = asRunner(b.state, () => serverValue(b.state, 'remote-4', 0, memoryOf(b)));
    Object.assign(accessFires, { on: true, failed: 0 });
    let after: number;
    try {
      after = asRunner(failed, () => serverValue(failed, 'remote-4', 0, memoryOf(b)));
    } finally {
      accessFires.on = false;
    }
    expect(fresh).toBeGreaterThan(0);
    expect(after).toBe(fresh);
    expect(accessFires.failed).toBeGreaterThan(0);
  });
});

describe("Tāo Salonga's swap reads each server's worth from the walk (red team S4, the Corp coordinator's ruling 2026-12-03)", () => {
  const BUZZSAW = '30005', CLEAVER = '30006', ANSEL = '30038', OFFWORLD = '30067', PALISADE = '30072', TITHE = '30073';

  it('moves Ansel 1.0 off the agenda remote to HQ (the board of the deleted taoFloor pin: its off answer)', () => {
    // Three iced servers (CP2 audit TEST-DEBT-PIN-TAOFLOOR's board): an agenda remote behind Ansel 1.0, Archives (empty)
    // behind Palisade, HQ behind Tithe; the Runner with Buzzsaw and Cleaver, 9 credits. The 0.3 floor (deleted with the
    // weight) moved Ansel to Archives; by the walk the swap opens the remote and keeps HQ open, so Tithe goes to the remote
    const s = newGame();
    s.id = 'tao-walk-pin'; // its own game id: the per-game value caches start from this board in any test order
    startRunnerTurn(s);
    s.runner.credits = 9;
    installProgramForTest(s, BUZZSAW);
    installProgramForTest(s, CLEAVER);
    installCorpForTest(s, OFFWORLD, 'remote-1');
    const remote = installIceForTest(s, ANSEL, 'remote-1', true);
    installIceForTest(s, PALISADE, 'archives', true);
    const hq = installIceForTest(s, TITHE, 'hq', true);
    expect(taoSwap(structuredClone(s))).toEqual([hq, remote]);
  });

  it('R-206: a trap server is worth 0, not its negative worth, so making it harder is no gain', () => {
    // centralTraps.test.ts R-181 S2's board: Angelique rezzed in HQ's root at grip 1, the Corp able to pay her 2: HQ is
    // worth less than nothing to run. Archives behind Tithe, HQ behind Palisade: the swap that puts Tithe on HQ would
    // read as a gain at HQ's negative worth; at 0 it gains nothing, and Archives (empty) nothing either
    const s = newGame();
    s.id = 'r206-tao-trap-walk';
    startRunnerTurn(s);
    s.runner.grip = [createCardInstance(s, '30063')];
    s.corp.credits = 6;
    const a = createCardInstance(s, '34063');
    a.isRezzed = true;
    a.faceUp = true;
    s.corp.servers.hq.root.push(a);
    installIceForTest(s, PALISADE, 'hq', true);
    installIceForTest(s, TITHE, 'archives', true);
    expect(asSide('runner', () => serverValue(structuredClone(s), 'hq', 0))).toBeLessThan(0);
    expect(asSide('runner', () => taoSwap(structuredClone(s)))).toEqual([]);
  });
});

describe('LEO Construction trashing a root bioroid the Runner knows but the Corp has not rezzed (6.9.4e: rezzed in the same window)', () => {
  const MERCIA = '35045'; // Mercia B4LL4RD, rez cost 2
  /** remote-4 with no ice, Mercia unrezzed in its root, one click: LEO's end can't be run again. */
  const board = (known: boolean, credits: number): { s: GameState; memory?: RunnerMemory; mercia: string } => {
    const b = fixture('leo-125-t5');
    const s = structuredClone(withClicks(b, 1));
    s.corp.credits = credits;
    s.corp.servers['remote-4'].ice = [];
    const c = createCardInstance(s, MERCIA);
    c.runnerKnows = known;
    s.corp.servers['remote-4'].root.push(c);
    return { s, memory: memoryOf(b), mercia: c.instanceId };
  };

  it('is a use that costs the Corp its rez cost, and ends the run', () => {
    const { s, memory, mercia } = board(true, 2);
    const list = asRunner(s, () => serverStoppers(s, 'remote-4', false, c => CARDS[c.cardCode]?.stopper, () => 1, () => 1));
    expect(list[0].uses).toEqual([{ card: mercia, ice: false, rezzed: false, loss: 1, rez: 2 }]);
    const a = asRunner(s, () => runLine(s, 'remote-4', { memory }));
    expect(a.reaches).toBe(false);
    expect(a.end?.stop).toEqual(['0.0']);
    expect(a.end?.corp).toBe(0);
    const o = asRunner(s, () => runOutcome(s, 'remote-4', { memory }))!;
    expect(o.after.corp.credits).toBe(0);
    expect(o.after.corp.archives.faceUp.map(c => c.instanceId)).toContain(mercia);
  }, 300_000);

  it.each([['the Corp can\'t pay the rez', true, 1], ['the Runner does not know the card', false, 2]] as const)('is none when %s', (_, known, credits) => {
    const { s, memory } = board(known, credits);
    const a = asRunner(s, () => runLine(s, 'remote-4', { memory }));
    expect(a.reaches).toBe(true);
    expect(a.end?.stop).toBeUndefined();
  }, 300_000);
});

describe('no rerun after a stopper\'s end where a subroutine may have installed a card at the server', () => {
  const DRAFTER = '26101', CARMEN = '30015';
  /** 125-T5 at 3 clicks with Drafter rezzed outside Bumi 1.0 instead of the unrezzed ice. */
  const board = (): { s: GameState; memory?: RunnerMemory } => {
    const b = fixture('leo-125-t5');
    const s = structuredClone(withClicks(b, 3));
    const c = createCardInstance(s, DRAFTER);
    c.isRezzed = true;
    c.runnerKnows = true;
    s.corp.servers['remote-4'].ice[1] = c;
    return { s, memory: memoryOf(b) };
  };

  it('Drafter\'s install resolved: LEO\'s end stands', () => {
    const { s, memory } = board();
    const a = asRunner(s, () => runLine(s, 'remote-4', { memory }));
    expect(a.end?.stop).toEqual(['0.0']);
    expect(a.end?.reran).toBeUndefined();
    expect(a.reaches).toBe(false);
  }, 300_000);

  it('Carmen breaks that subroutine: the Runner runs again', () => {
    const { s, memory } = board();
    installProgramForTest(s, CARMEN);
    const a = asRunner(s, () => runLine(s, 'remote-4', { memory }));
    expect(a.end?.reran).toBe(true);
    expect(a.reaches).toBe(true);
  }, 300_000);
});
