/**
 * Untangle U8 (brief netrunner-ai/untangle/briefs/u8-stopper-entries.md): the Corp's run stoppers are card entries
 * (CardAI.stopper: cost, effect, where) read by one policy keyed by the cost (corp/rez.ts STOPPER_POLICY), play-identical
 * to the five card-coded branches it replaced. Each board is played in the engine to the Corp's window at the approach to
 * the server (6.9.4e: the Corp may use paid abilities before the Runner decides to continue; the Runner pays through
 * every "unless the Runner pays" it meets), then any card that would stop the Runner on the way in (LEO's bioroid) is
 * placed on a structuredClone (RULE-NO-MUTATE-AFTER-LEGALITY) and the Corp's rez decision (decideRez) is asked.
 *
 * Card text (Comprehensive Rules v26.03 1.13 paid abilities, 9.2.8 hosted counters as a cost):
 *  - LEO Construction (35035): "Once per turn -> Trash 1 rezzed bioroid card in the root of or protecting the attacked
 *    server: End the run."
 *  - The Red Room (36045): "Hosted power counter: End the run. Use this ability only during a run against another server."
 *  - Event Horizon (36058): "[trash]: End the run. Use this ability only during a run against this server."
 *  - Perfect Recall (36035): "Hosted power counter: Reveal 1 card in HQ. The Runner cannot steal or trash copies of that
 *    card for the remainder of this run."
 *  - Proprionegation (35048): "Hosted agenda counter: The Runner moves to the outermost position of Archives."
 *  - B-1001 (34065): "Remove 1 tag: End the run. Use this ability only during a run against another server."
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameAction, GameState, activePrompt, createCardInstance, executeAction, findCardAnywhere, getLegalActions } from '../src/core';
import '../src/ai'; // corpPortOwners.ts fills the Corp ports decideRez's simulations read
import { CARDS } from '../src/ai/cards';
import { decideRez, stopReadings } from '../src/ai/corp/rez';
import { asSide } from '../src/ai/pricing';
import { inDecision } from '../src/ai/handValues';
import { installCorpForTest, installIceForTest, newGame, setIdentity, startRunnerTurn } from './helpers';

const C = {
  LEO: '35035', PROPRIONEGATION: '35048', RED_ROOM: '36045', PERFECT_RECALL: '36035', EVENT_HORIZON: '36058',
  B1001: '34065', ANOETIC_VOID: '30050', SPIN_DOCTOR: '30053', BRAN: '30039', OFFWORLD: '30067', SAM: '30069', TRANSPORT_MONOPOLY: '26121',
};
const T = 60_000;

/**
 * The Corp's window at the approach to `target` (6.9.4e), played in the engine on a bare turn-7 board (`before` sets it
 * up before the run), then `after` places the stoppers on a clone.
 */
function atApproach(target: string, before: (s: GameState) => void, after: (s: GameState) => void = () => {}): GameState {
  const s0 = newGame(3);
  s0.corp.hq = [];
  s0.runner.rig = { ...s0.runner.rig, programs: [], hardware: [], resources: [] };
  s0.runner.credits = 0;
  s0.corp.credits = 20;
  s0.turnNumber = 7;
  before(s0);
  startRunnerTurn(s0);
  let s = executeAction(s0, { type: 'INITIATE_RUN', player: 'runner', targetServerId: target });
  for (let i = 0; i < 30 && s.activeRun && !(s.activeRun.phase === 'approach_server' && s.priority?.holder === 'corp'); i++) {
    const p = activePrompt(s);
    const la = getLegalActions(s, p ? p.side : s.priority?.holder ?? 'runner');
    const pay = la.find(x => x.type === 'RESOLVE_PROMPT' && 'optionId' in x.choice && x.choice.optionId === 'pay');
    s = executeAction(s, pay ?? la.find(x => x.type === 'CONTINUE_RUN') ?? la.find(x => x.type === 'PASS') ?? la[0]);
  }
  expect([s.activeRun?.server, s.activeRun?.phase, s.priority?.holder]).toEqual([target, 'approach_server', 'corp']);
  const board = structuredClone(s);
  after(board);
  return board;
}

const code = (s: GameState, a: GameAction | null) => (a?.type === 'USE_ABILITY' ? findCardAnywhere(s, a.cardInstanceId)?.cardCode ?? null : a?.type ?? null);
/** The stoppers the engine lets the Corp use here (the policy's legal uses). */
const usable = (s: GameState) => getLegalActions(s, 'corp').flatMap(a => (a.type === 'USE_ABILITY' ? [findCardAnywhere(s, a.cardInstanceId)?.cardCode] : [])).sort();
/** Each legal stopper's reading on the board (corp/rez.ts stopReadings: fires by its own rule, stopGain), by card code. */
const readings = (s: GameState) =>
  Object.fromEntries(asSide('corp', () => inDecision(s, 'corp', () => stopReadings(s))).map(r => [r.action.type === 'USE_ABILITY' ? findCardAnywhere(s, r.action.cardInstanceId)?.cardCode : '?', r]));
/** The Corp's rez decision at the window (no card to rez: the run stoppers answer). */
const stop = (s: GameState) => code(s, asSide('corp', () => inDecision(s, 'corp', () => decideRez(s, []))));

const withCounter = (s: GameState, code: string, server: string, kind: 'power' | 'agenda') => {
  const id = installCorpForTest(s, code, server, true);
  s.corp.servers[server].root.find(c => c.instanceId === id)!.tokens = { [kind]: 1 };
};
const agendaIn = (s: GameState, server: string, code = C.SAM) => installCorpForTest(s, code, server, false);
const archivesAgenda = (s: GameState) => s.corp.archives.faceDown.push(createCardInstance(s, C.OFFWORLD));
const scored = (s: GameState, code: string, counters: number) => {
  const c = createCardInstance(s, code);
  c.tokens = { agenda: counters };
  s.corp.scoreArea.push(c);
};

describe('U8: the run stoppers as card entries', () => {
  it('every stopper has its entry: cost and effect by the card text', () => {
    const facts = (c: string) => CARDS[c]?.stopper;
    expect(facts(C.LEO)).toEqual({ cost: { kind: 'trashBioroid', n: 1 }, effect: { kind: 'endRun' }, where: 'any' });
    expect(facts(C.PROPRIONEGATION)).toEqual({ cost: { kind: 'counter', counter: 'agenda', n: 1 }, effect: { kind: 'redirect', to: 'archives' }, where: 'any' });
    expect(facts(C.RED_ROOM)).toEqual({ cost: { kind: 'counter', counter: 'power', n: 1 }, effect: { kind: 'endRun' }, where: 'anotherServer' });
    expect(facts(C.PERFECT_RECALL)).toEqual({ cost: { kind: 'counter', counter: 'power', n: 1 }, effect: { kind: 'protectedTitles' }, where: 'any' });
    expect(facts(C.EVENT_HORIZON)).toEqual({ cost: { kind: 'trashSelf' }, effect: { kind: 'endRun' }, where: 'thisServer' });
    expect(facts(C.B1001)).toEqual({ cost: { kind: 'removeTag', n: 1 }, effect: { kind: 'endRun' }, where: 'anotherServer' });
    expect(facts(C.SPIN_DOCTOR)).toEqual({ cost: { kind: 'removeSelf' }, effect: { kind: 'shuffleArchives', n: 2 }, where: 'any' });
    expect(facts(C.ANOETIC_VOID)).toEqual({ cost: { kind: 'creditsAndHq', credits: 2, hqCards: 2 }, effect: { kind: 'endRun' }, where: 'thisServer' });
    // "This run cannot be declared successful": no breach, read as the run's end
    expect(facts(C.TRANSPORT_MONOPOLY)).toEqual({ cost: { kind: 'counter', counter: 'agenda', n: 1 }, effect: { kind: 'endRun' }, where: 'any' });
    expect(Object.entries(CARDS).filter(([, e]) => e.stopper).map(([c]) => c).sort()).toEqual(Object.values(C).filter(c => facts(c)).sort());
  });

  it('runStopper and its policy hold no card code (a new stopper is a card entry)', () => {
    const text = readFileSync(new URL('../src/ai/corp/rez.ts', import.meta.url), 'utf8');
    // Part 2: the policy, the choice and stopGain, up to the let-in owner's placeholder card (a non-agenda, not a stopper)
    const path = text.slice(text.indexOf('const STOP_IMPORTANCE'), text.indexOf('const NOT_AN_AGENDA'));
    expect(path).toContain('function runStopper');
    expect(path).toContain('function stopGain');
    expect(path.match(/['"`]\d{5}['"`]/g) ?? []).toEqual([]);
  });

  // Learned round 1 part 2 (brief rev 2, the hybrid; Jeff's ruling "price them, LEO wins ties"): LEO is priced (its
  // stopGain above 0), The Red Room keeps its gate, and of the uses that fire the higher stopGain fires; LEO only wins a tie
  it('LEO with The Red Room on a remote holding an agenda: both fire, the higher stopGain fires', { timeout: T }, () => {
    const s = atApproach('remote1', st => {
      setIdentity(st, 'corp', C.LEO);
      agendaIn(st, 'remote1');
      withCounter(st, C.RED_ROOM, 'hq', 'power');
    }, st => {
      installIceForTest(st, C.BRAN, 'remote1', true);
      st.runner.clicks = 0;
    });
    expect(usable(s)).toEqual([C.LEO, C.RED_ROOM].sort());
    const r = readings(s);
    expect(r[C.LEO].fires && r[C.RED_ROOM].fires).toBe(true);
    expect(stop(s)).toBe(r[C.LEO].gain >= r[C.RED_ROOM].gain ? C.LEO : C.RED_ROOM);
    // S3 (rev 1, option 2): with clicks left the rerun gate does not zero LEO while The Red Room is still a use for the remote
    const open = structuredClone(s);
    open.runner.clicks = 3;
    expect(readings(open)[C.LEO].gain).not.toBe(0);
  });

  it('LEO alone with clicks left on the remote it opens: kept by the rerun gate (F195; S3: no other stopper use left)', { timeout: T }, () => {
    const s = atApproach('remote1', st => {
      setIdentity(st, 'corp', C.LEO);
      agendaIn(st, 'remote1');
    }, st => {
      installIceForTest(st, C.BRAN, 'remote1', true);
      st.runner.clicks = 3;
    });
    expect(usable(s)).toEqual([C.LEO]);
    expect(readings(s)[C.LEO]).toMatchObject({ fires: false, gain: 0 });
    expect(stop(s)).toBe(null);
    const last = structuredClone(s);
    last.runner.clicks = 0;
    expect(stop(last)).toBe(C.LEO);
  });

  it('The Red Room: fires at importance 6 (Archives with a facedown agenda), not below (Archives with none, 0.5)', { timeout: T }, () => {
    const six = atApproach('archives', st => {
      archivesAgenda(st);
      withCounter(st, C.RED_ROOM, 'hq', 'power');
    });
    expect(usable(six)).toEqual([C.RED_ROOM]);
    expect(stop(six)).toBe(C.RED_ROOM);
    const low = atApproach('archives', st => withCounter(st, C.RED_ROOM, 'hq', 'power'));
    expect(usable(low)).toEqual([C.RED_ROOM]);
    expect(stop(low)).toBe(null);
  });

  // Part 2: Event Horizon is priced (stopGain less stopCardKept, the rerun gate inside), no longer SELF_TRASH_IMPORTANCE's
  it('Event Horizon (priced): kept with Runner clicks left and the server open; fires on a remote holding an agenda with none', { timeout: T }, () => {
    // Rezzed from the start: the Runner ($10) pays 3 and 3 through its two subroutines
    const remote = atApproach('remote1', st => {
      agendaIn(st, 'remote1');
      installIceForTest(st, C.EVENT_HORIZON, 'remote1', true);
      st.runner.credits = 10;
    });
    expect(usable(remote)).toEqual([C.EVENT_HORIZON]);
    expect(remote.runner.clicks).toBeGreaterThan(0);
    expect(readings(remote)[C.EVENT_HORIZON]).toMatchObject({ fires: false, gain: 0 });
    expect(stop(remote)).toBe(null);
    const last = structuredClone(remote);
    last.runner.clicks = 0;
    expect(readings(last)[C.EVENT_HORIZON].gain).toBeGreaterThan(0);
    expect(stop(last)).toBe(C.EVENT_HORIZON);
  });

  it('Perfect Recall: fires with a target (a copy in HQ of the agenda in the root), not without one', { timeout: T }, () => {
    const board = (copyInHq: boolean) =>
      atApproach('remote1', st => {
        agendaIn(st, 'remote1', C.SAM);
        st.corp.hq = [createCardInstance(st, copyInHq ? C.SAM : C.OFFWORLD)];
        withCounter(st, C.PERFECT_RECALL, 'rd', 'power');
      });
    const target = board(true);
    expect(usable(target)).toEqual([C.PERFECT_RECALL]);
    expect(stop(target)).toBe(C.PERFECT_RECALL);
    const none = board(false);
    expect(usable(none)).toEqual([C.PERFECT_RECALL]);
    expect(stop(none)).toBe(null);
  });

  it('Proprionegation: redirects a run on a remote holding an agenda, kept while Archives holds an agenda', { timeout: T }, () => {
    const board = (archives: boolean) =>
      atApproach('remote1', st => {
        agendaIn(st, 'remote1');
        if (archives) archivesAgenda(st);
        scored(st, C.PROPRIONEGATION, 1);
      });
    const open = board(false);
    expect(usable(open)).toEqual([C.PROPRIONEGATION]);
    expect(stop(open)).toBe(C.PROPRIONEGATION);
    const kept = board(true);
    expect(usable(kept)).toEqual([C.PROPRIONEGATION]);
    expect(stop(kept)).toBe(null);
  });

  // Cleanup lane 6 brief C item 2 (F111, rev 1 C-S2, C-S3; brief netrunner-ai/cleanup/lane6/brief-c-stoppers.md): B-1001's
  // removeTag step, gated like Event Horizon's (an agenda at stake: importance 7 or more), before trashSelf. These replace
  // U8's "B-1001 never fires" (C-M4). Legality ("only during a run against another server", a tag to remove) is the
  // engine's: the policy reads the legal uses.
  const b1001 = (target: string, st: GameState, on = 'remote2') => {
    installCorpForTest(st, C.B1001, on, true);
    st.runner.tags = 1;
    return target;
  };

  it('B-1001 (F111) pin 1: tagged Runner, a run on another remote holding an agenda: the Corp fires it and the run ends', { timeout: T }, () => {
    const s = atApproach('remote1', st => {
      agendaIn(st, 'remote1');
      b1001('remote1', st);
    });
    expect(usable(s)).toEqual([C.B1001]);
    const use = asSide('corp', () => inDecision(s, 'corp', () => decideRez(s, [])));
    expect(code(s, use)).toBe(C.B1001);
    const after = executeAction(structuredClone(s), use!);
    expect(after.activeRun).toBeNull();
    expect(after.runner.tags).toBe(0);
    expect(after.runner.scoreArea).toHaveLength(0);
  });

  it('B-1001 pin 2: the same run on a remote with no agenda (importance under 7): no fire', { timeout: T }, () => {
    const s = atApproach('remote1', st => {
      installCorpForTest(st, '30042', 'remote1', false); // Manegarm Skunkworks, an upgrade: no agenda (2)
      b1001('remote1', st);
    });
    expect(usable(s)).toEqual([C.B1001]);
    expect(stop(s)).toBe(null);
  });

  it('B-1001 pin 3: the Runner untagged: no legal use, no fire', { timeout: T }, () => {
    const s = atApproach('remote1', st => {
      agendaIn(st, 'remote1');
      b1001('remote1', st);
      st.runner.tags = 0;
    });
    expect(usable(s)).toEqual([]);
    expect(stop(s)).toBe(null);
  });

  it('B-1001 pin 4: B-1001\'s own server attacked (it says "another server"): no legal use, no fire', { timeout: T }, () => {
    const s = atApproach('remote1', st => {
      agendaIn(st, 'remote1');
      b1001('remote1', st, 'remote1');
    });
    expect(usable(s)).toEqual([]);
    expect(stop(s)).toBe(null);
  });

  it('B-1001 pin 5 (C-S2): with Event Horizon and B-1001 both legal and an agenda at stake, B-1001 fires and Event Horizon is kept', { timeout: T }, () => {
    const s = atApproach('remote1', st => {
      agendaIn(st, 'remote1');
      installIceForTest(st, C.EVENT_HORIZON, 'remote1', true);
      st.runner.credits = 10;
      b1001('remote1', st);
    });
    expect(usable(s)).toEqual([C.B1001, C.EVENT_HORIZON].sort());
    expect(stop(s)).toBe(C.B1001);
  });

  it('B-1001 pin 6 (C-S3, a known residual, not wanted play: tracker F198): an R&D run, R&D agendas unseen, B-1001 legal: no fire (R&D reads 4)', { timeout: T }, () => {
    const s = atApproach('rd', st => {
      st.corp.rd = [createCardInstance(st, C.SAM), ...st.corp.rd];
      b1001('rd', st);
    });
    expect(usable(s)).toEqual([C.B1001]);
    expect(stop(s)).toBe(null);
  });

  it('B-1001 pin 7 (C-M2, the same residual): an HQ run on one 3-point agenda in HQ (HQ under 7): no fire', { timeout: T }, () => {
    const s = atApproach('hq', st => {
      st.corp.hq = [createCardInstance(st, C.SAM)];
      b1001('hq', st);
    });
    expect(usable(s)).toEqual([C.B1001]);
    expect(stop(s)).toBe(null);
  });

  // Cleanup lane 6 brief C item 1 (F185's Archives half): a faceup agenda in Archives is a candidate when Archives is
  // breached (rules 7.4.1d; the facedown ones are turned faceup first, 7.3.2) and is stolen when accessed (7.2.3), so
  // Archives reads 6 with one, as with a facedown one, and a redirect to Archives is kept
  const faceupAgenda = (s: GameState) => s.corp.archives.faceUp.push(createCardInstance(s, C.OFFWORLD));

  it('Archives item 1 pin 1 (C-M3): an Archives run, a faceup agenda in Archives: 6, so the counter step (The Red Room) fires; Event Horizon still needs 7 and is kept', { timeout: T }, () => {
    const s = atApproach('archives', st => {
      faceupAgenda(st);
      withCounter(st, C.RED_ROOM, 'hq', 'power');
      installIceForTest(st, C.EVENT_HORIZON, 'archives', true);
      st.runner.credits = 10;
    });
    expect(usable(s)).toEqual([C.EVENT_HORIZON, C.RED_ROOM].sort());
    expect(stop(s)).toBe(C.RED_ROOM);
    const eh = atApproach('archives', st => {
      faceupAgenda(st);
      installIceForTest(st, C.EVENT_HORIZON, 'archives', true);
      st.runner.credits = 10;
    });
    expect(usable(eh)).toEqual([C.EVENT_HORIZON]);
    expect(stop(eh)).toBe(null);
  });

  it('Archives item 1 pin 2: a Proprionegation redirect to Archives on a remote agenda run is kept while a faceup agenda sits in Archives', { timeout: T }, () => {
    const s = atApproach('remote1', st => {
      agendaIn(st, 'remote1');
      faceupAgenda(st);
      scored(st, C.PROPRIONEGATION, 1);
    });
    expect(usable(s)).toEqual([C.PROPRIONEGATION]);
    expect(stop(s)).toBe(null);
  });
});
