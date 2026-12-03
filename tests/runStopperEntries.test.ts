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
import '../src/ai'; // corpAI.ts fills the Corp ports decideRez's simulations read
import { CARDS } from '../src/ai/cards';
import { decideRez } from '../src/ai/corp/rez';
import { asSide } from '../src/ai/pricing';
import { inDecision } from '../src/ai/handValues';
import { installCorpForTest, installIceForTest, newGame, setIdentity, startRunnerTurn } from './helpers';

const C = {
  LEO: '35035', PROPRIONEGATION: '35048', RED_ROOM: '36045', PERFECT_RECALL: '36035', EVENT_HORIZON: '36058',
  B1001: '34065', ANOETIC_VOID: '30050', BRAN: '30039', OFFWORLD: '30067', SAM: '30069',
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
/** The Corp's rez decision at the window (no card to rez: the run stoppers answer). */
const stop = (s: GameState) => code(s, asSide('corp', () => inDecision(s, 'corp', () => decideRez(s, [], true))));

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
    expect(facts(C.ANOETIC_VOID)).toEqual({ cost: { kind: 'creditsAndHq', credits: 2, hqCards: 2 }, effect: { kind: 'endRun' }, where: 'thisServer' });
    expect(Object.entries(CARDS).filter(([, e]) => e.stopper).map(([c]) => c).sort()).toEqual(Object.values(C).filter(c => facts(c)).sort());
  });

  it('runStopper and its policy hold no card code (a new stopper is a card entry)', () => {
    const text = readFileSync(new URL('../src/ai/corp/rez.ts', import.meta.url), 'utf8');
    const path = text.slice(text.indexOf('const STOP_IMPORTANCE'), text.indexOf('function leoGain'));
    expect(path).toContain('function runStopper');
    expect(path.match(/['"`]\d{5}['"`]/g) ?? []).toEqual([]);
  });

  it('LEO: with leoGain above 0 (a bioroid protecting a remote whose agenda the run would steal) LEO fires, ahead of The Red Room', { timeout: T }, () => {
    const s = atApproach('remote1', st => {
      setIdentity(st, 'corp', C.LEO);
      agendaIn(st, 'remote1');
      withCounter(st, C.RED_ROOM, 'hq', 'power');
    }, st => {
      installIceForTest(st, C.BRAN, 'remote1', true);
      // corp-cp-fix rev 1 C1 (F195): LEO's end is final only where the Runner can't come back this turn: here no click left
      st.runner.clicks = 0;
    });
    expect(usable(s)).toEqual([C.LEO, C.RED_ROOM].sort());
    expect(stop(s)).toBe(C.LEO);
    // With clicks left the Runner reruns the remote LEO opened (Brân its only ice): LEO is kept (rev 1 C1, leoGain's gate)
    const open = structuredClone(s);
    open.runner.clicks = 3;
    expect(stop(open)).not.toBe(C.LEO);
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

  it('Event Horizon: kept at importance 6 (Archives with a facedown agenda), used at 7 or more (a remote holding an agenda)', { timeout: T }, () => {
    // Rezzed from the start: the Runner ($10) pays 3 and 3 through its two subroutines
    const six = atApproach('archives', st => {
      archivesAgenda(st);
      installIceForTest(st, C.EVENT_HORIZON, 'archives', true);
      st.runner.credits = 10;
    });
    expect(usable(six)).toEqual([C.EVENT_HORIZON]);
    expect(stop(six)).toBe(null);
    const seven = atApproach('remote1', st => {
      agendaIn(st, 'remote1');
      installIceForTest(st, C.EVENT_HORIZON, 'remote1', true);
      st.runner.credits = 10;
    });
    expect(usable(seven)).toEqual([C.EVENT_HORIZON]);
    expect(stop(seven)).toBe(C.EVENT_HORIZON);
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

  it('B-1001 never fires (F111: no policy step for removeTag), even legal on a run that would steal an agenda', { timeout: T }, () => {
    const s = atApproach('remote1', st => {
      agendaIn(st, 'remote1');
      installCorpForTest(st, C.B1001, 'remote2', true);
      st.runner.tags = 1;
    });
    expect(usable(s)).toEqual([C.B1001]);
    expect(stop(s)).toBe(null);
  });
});
