/**
 * Cleanup lane 6 brief B (netrunner-ai/cleanup/lane6/brief-b-run-and-prompt.md, rev 0 with the rev 1 rulings; red team
 * adversarial/2026-12-03-cleanup-lane6bc/findings.md, R1 in its re-check).
 *
 * Item 1 (F169): the Corp's reads of what a run takes read the server the run breaches (corp/pools.ts stakeServer over R-D's
 * runs.ts breachedServer), not the attacked one. Rules: 6.9.4d-g and 6.9.5b (Maintenance Access 35016, "the attacked
 * server changes to HQ": the run breaches HQ); Eru Ayase-Pessoa 34007 and Beatriz Friere Gonzalez 34028 ("instead of
 * breaching ..., breach R&D"); Burner 34085 and Privileged Access (no breach: nothing at stake); 7.4.1d, 7.3.2, 7.2.3 (every
 * card in Archives is a candidate, facedown ones turned faceup, an accessed agenda is stolen: runLoss reads both piles,
 * F185's pools half). Board: the joint CP hunt's xa660-T4 (adversarial/2026-12-02-joint-cp-hunt/states), Corp 10 credits,
 * Proprionegation (35048) in HQ, the ice on Archives unrezzed Flyswatter (35079) or Kessleroid (35075).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HeuristicCorpAI, createAgent } from '../src/ai';
import { GameRunner } from '../src/ai/playout';
import { CardInstance, GameAction, GameState, cardDef, executeAction, isLegalAction } from '../src/core';
import { inDecision } from '../src/ai/handValues';
import { giveCard, installCorpForTest, installIceForTest, newGame } from './helpers';
import { serverHold } from '../src/ai/corp/hold';
import { scoringShort } from '../src/ai/corp/placement';
import { lineKeep } from '../src/ai/corp/rezMoney';
import { asSide } from '../src/ai/pricing';
import { countedRez, decideRez } from '../src/ai/corp/rez';
import { matchPointRez } from '../src/ai/rezTiming';
import { reachablePoints, runLoss, stakeServer } from '../src/ai/corp/pools';
import { modelRezParts, rezEndBoard } from '../src/ai/rezModel';
import { archivesWantsIce } from '../src/ai/rezTiming';

type Hunt = { state: GameState; memory?: [string, unknown][] };
const hunt = (): Hunt => JSON.parse(readFileSync(new URL('./fixtures/cleanup-lane6b/xa660-T4-archives-ma.json', import.meta.url), 'utf8')) as Hunt;
const MA = '35016';
const card = (proto: CardInstance, instanceId: string, cardCode: string, isRezzed = false): CardInstance => ({ ...structuredClone(proto), instanceId, cardCode, isRezzed, advancementCounters: 0, tokens: {}, hostedCardIds: [] });

/** The board: Corp 10, Proprionegation in HQ (the probe's AG=1), `ice` unrezzed on `on`. */
function board(ice = '35079', on: 'archives' | 'hq' = 'archives', mod?: (s: GameState) => void): { s: GameState; memory?: [string, unknown][] } {
  const f = hunt();
  const s = structuredClone(f.state);
  const proto = s.corp.hq[0];
  s.corp.servers[on].ice = [card(proto, 'inst-9002', ice)];
  s.corp.credits = 10;
  s.corp.hq[0] = { ...s.corp.hq[0], cardCode: '35048' };
  mod?.(s);
  return { s, memory: f.memory };
}

function agents(memory?: [string, unknown][]) {
  const runner = createAgent('runner', 'normal') as unknown as { memory?: Map<string, unknown> };
  for (const [k, v] of memory ?? []) runner.memory?.set(k, v);
  return { corp: new HeuristicCorpAI(), runner: runner as never };
}

const rezLegal = (st: GameState, c: CardInstance) => isLegalAction(st, { type: 'REZ_CARD', player: 'corp', cardInstanceId: c.instanceId } as GameAction);
const approached = (st: GameState): CardInstance | undefined => {
  const run = st.activeRun;
  return run && run.phase === 'approach_ice' && run.icePosition !== null ? st.corp.servers[run.server].ice[run.icePosition] : undefined;
};

/** The run started by `start` played on by the Normal agents: the board at the first approach-ice rez window, and the end. */
function play(s: GameState, memory: [string, unknown][] | undefined, start: GameAction, after?: (s: GameState) => void) {
  const g = new GameRunner(s, agents(memory));
  g.apply(start);
  if (after) {
    const st = structuredClone(g.state);
    after(st);
    g.state = st;
  }
  let window: GameState | undefined;
  const lf = s.log.length;
  for (let i = 0; i < 80 && g.state.activeRun && !g.state.winner; i++) {
    const c = approached(g.state);
    if (!window && c && rezLegal(g.state, c)) window = structuredClone(g.state);
    g.step();
  }
  const log = g.state.log.slice(lf).map(e => e.message);
  return { window, state: g.state, log, rezzed: log.some(m => /to rez (Flyswatter|Kessleroid)/.test(m)), ended: log.some(m => /The run was ended/.test(m)) };
}

const maRun = (s: GameState): GameAction => ({ type: 'PLAY_OPERATION_OR_EVENT', player: 'runner', cardInstanceId: s.runner.grip.find(c => c.cardCode === MA)!.instanceId } as GameAction);
const runOn = (server: string): GameAction => ({ type: 'INITIATE_RUN', player: 'runner', targetServerId: server } as GameAction);

describe('F169: the Corp reads the server the run breaches', () => {
  it.each([
    ['Flyswatter', '35079'],
    ['Kessleroid', '35075'],
  ])('pin 1: a Maintenance Access run on xa660-T4, %s on Archives: the Corp rezzes it and the run ends', (_t, code) => {
    const { s, memory } = board(code);
    const r = play(s, memory, maRun(s));
    expect(r.rezzed).toBe(true);
    expect(r.ended).toBe(true);
    expect(r.state.runner.score).toBe(s.runner.score);
  });

  it('pin 1a: the priced compare alone rezzes (pass carries HQ\'s loss), and pin 4: runLoss and reachablePoints read HQ', () => {
    const { s, memory } = board();
    const { window } = play(s, memory, maRun(s));
    const ice = approached(window!)!;
    expect(window!.activeRun!.server).toBe('archives');
    expect(stakeServer(window!.activeRun!)).toBe('hq');
    // HQ's stake, as on the view with the redirect made (the red team's 17.60, reach 2)
    const hqView: GameState = { ...window!, activeRun: { ...window!.activeRun!, server: 'hq' } };
    expect(runLoss(window!)).toBeGreaterThan(0);
    expect(runLoss(window!)).toBeCloseTo(runLoss(hqView), 6);
    expect(reachablePoints(window!)).toBe(2);
    const parts = modelRezParts(window!, ice)!;
    expect(parts.pass).toBeLessThan(parts.rez);
    // R5 never fires on a Maintenance Access run (the Maintenance Access in the heap is itself an Archives payoff card)
    expect(archivesWantsIce(window!)).toBe(true);
  });

  it('pin 2: the control, the same ice on HQ and a plain HQ run, is unchanged: the Corp rezzes it and the run ends', () => {
    const { s, memory } = board('35079', 'hq');
    const r = play(s, memory, runOn('hq'));
    expect(r.rezzed).toBe(true);
    expect(r.ended).toBe(true);
  });

  it('pin 3 (rev 1): an Eru run (attacked Archives, breach R&D), no payoff card in the deck list, no agenda in HQ: R5 does not fire, R4 reads R&D', () => {
    const { s, memory } = board('35079', 'archives', st => {
      for (const z of ['grip', 'stack', 'heap'] as const) st.runner[z] = st.runner[z].filter(c => c.cardCode !== MA);
      const blank = st.corp.hq.find(c => cardDef(c).type_code !== 'agenda')!;
      st.corp.hq = st.corp.hq.map((c, i) => (cardDef(c).type_code === 'agenda' ? { ...blank, instanceId: `inst-95${i}` } : c));
    });
    const { window } = play(s, memory, runOn('archives'), st => {
      st.activeRun!.breachInstead = 'rd';
    });
    const ice = approached(window!)!;
    expect(archivesWantsIce(window!)).toBe(false);
    expect(stakeServer(window!.activeRun!)).toBe('rd');
    // At the attacked server R5 passed it; at the breached one R4 (R&D, no agenda in HQ, agendas left in R&D) rezzes
    expect(countedRez(window!, ice)).toBe('rez');
  });

  it('pin 5: a Beatriz run (attacked HQ, breach R&D) stakes R&D: runLoss reads R&D\'s odds, not HQ\'s hand', () => {
    const { s, memory } = board('35079', 'hq');
    const { window } = play(s, memory, runOn('hq'), st => {
      st.activeRun!.breachInstead = 'rd';
      st.activeRun!.extraAccesses += 1;
    });
    expect(stakeServer(window!.activeRun!)).toBe('rd');
    const rdView: GameState = { ...window!, activeRun: { ...window!.activeRun!, server: 'rd', breachInstead: undefined } };
    expect(runLoss(window!)).toBeCloseTo(runLoss(rdView), 6);
    expect(reachablePoints(window!)).toBe(reachablePoints(rdView));
  });

  it('match point: a Maintenance Access run that can win from HQ is a match-point rez (B-S2, rez.ts matchPointRez)', () => {
    const { s, memory } = board('35079', 'archives', st => {
      st.runner.score = 5;
    });
    const { window } = play(s, memory, maRun(s));
    expect(matchPointRez(window!, approached(window!)!)).toBe('rez');
  });

  it('C-S1: runLoss reads a faceup agenda in Archives as a facedown one (the red team\'s arch1 board, 22.00 both)', () => {
    const loss = (face: 'faceUp' | 'faceDown') => {
      const f = hunt();
      const s = structuredClone(f.state);
      const proto = s.corp.hq[0];
      s.corp.servers.archives.ice = [card(proto, 'inst-9002', '35079')];
      s.corp.credits = 10;
      s.corp.archives[face].push({ ...structuredClone(proto), instanceId: 'inst-9004', cardCode: '35048' });
      const { window } = play(s, f.memory, runOn('archives'));
      return runLoss(window!);
    };
    expect(loss('faceUp')).toBeCloseTo(22, 2);
    expect(loss('faceUp')).toBeCloseTo(loss('faceDown'), 6);
  });

  it('pin 6 (review R1): past the ice, restOfRun reads the breached HQ\'s root, not the attacked Archives\': an upgrade in Archives\' root stays', () => {
    // Two unrezzed ice on Archives (Biawak inside, 14 to rez, more than the Corp's 10; Flyswatter outside), so the window
    // at the outer one is today's reading (restOfRun: unrezzed ice further in), not the walk's, and its pass reaches the server
    const { s, memory } = board('35079', 'archives', st => {
      st.corp.servers.archives.ice = [card(st.corp.hq[0], 'inst-9003', '35074'), ...st.corp.servers.archives.ice];
    });
    const { window } = play(s, memory, maRun(s));
    const ice = approached(window!)!;
    expect(ice.cardCode).toBe('35079');
    expect(window!.activeRun!.icePosition).toBe(1);
    expect(stakeServer(window!.activeRun!)).toBe('hq');
    expect(window!.corp.servers.hq.root).toHaveLength(0);
    // The Red Room (36045, trash 3) rezzed in Archives' root, and the same board with it already trashed (rules 7.3.2: a
    // trashed Corp card goes faceup to Archives; the Runner paid its 3)
    const room = card(window!.corp.hq[0], 'inst-9101', '36045', true);
    const standing = structuredClone(window!);
    standing.corp.servers.archives.root = [room];
    const trashed = structuredClone(window!);
    trashed.corp.archives.faceUp = [...trashed.corp.archives.faceUp, { ...room, isRezzed: false }];
    trashed.runner.credits -= 3;
    expect(standing.runner.credits).toBeGreaterThanOrEqual(3);
    // The breach is at HQ, so the Red Room survives the run: the pass with it standing beats the pass with it gone (at
    // Archives' root, the tip before this fix, gotIn trashed it and the two read the same)
    const pass = (st: GameState) => modelRezParts(st, st.corp.servers.archives.ice[1])!.pass;
    expect(pass(standing)).toBeGreaterThan(pass(trashed) + 1e-6);
  });
});

describe('F169 R1: a run that breaches nothing stakes nothing, and no reader throws', () => {
  /** A Burner-style HQ run (breachInstead 'none') at the approach to HQ, LEO Construction the Corp's identity, a rezzed Bumi
   * 1.0 (35041, a bioroid) on HQ and Manegarm Skunkworks (30042, run-timed) unrezzed in HQ's root; Proprionegation in HQ. */
  function burner(none = true) {
    const { s } = board('35079', 'hq');
    const proto = s.corp.hq[0];
    s.corp.identity = { ...s.corp.identity, cardCode: '35035' };
    s.corp.servers.hq.ice = [card(proto, 'inst-9010', '35041', true)];
    s.corp.servers.hq.root = [card(proto, 'inst-9011', '30042')];
    const started = executeAction(s, runOn('hq'));
    const st = structuredClone(started);
    if (none) st.activeRun!.breachInstead = 'none';
    return rezEndBoard(st);
  }

  it('runLoss 0, reachablePoints 0, and R3 does not fire on an HQ run with an agenda in HQ', () => {
    const b = burner();
    expect(stakeServer(b.activeRun!)).toBeNull();
    expect(runLoss(b)).toBe(0);
    expect(reachablePoints(b)).toBe(0);
    // The control: the same board with a breach stakes HQ's agenda
    expect(runLoss(burner(false))).toBeGreaterThan(0);
  });

  it('R3 does not fire at an approached HQ ice on a Burner run', () => {
    const { s, memory } = board('35079', 'hq');
    const { window } = play(s, memory, runOn('hq'), st => {
      st.activeRun!.breachInstead = 'none';
    });
    const ice = approached(window!)!;
    expect(countedRez(window!, ice)).not.toBe('rez');
  });

  it('decideRez at the approach to HQ: nothing throws, no upgrade rez, LEO does not fire', () => {
    const b = burner();
    const manegarm = b.corp.servers.hq.root[0];
    expect(rezLegal(b, manegarm)).toBe(true);
    expect(decideRez(b, [manegarm])).toBeNull();
    expect(decideRez(b, [])).toBeNull();
  });
});

describe('item 2 (F178): serverHold reads a corpCredits below 0 as 0', () => {
  const inCorp = <T>(s: GameState, f: () => T): T => asSide('corp', () => inDecision(s, 'corp', () => f()));
  const PALISADE = '30072';
  const OFFWORLD = '30067';
  /** remote-1: two Palisades (rezzed or not) and Offworld Office in its root; R&D: an unrezzed Palisade (the line's keep);
   * an agenda in HQ; the Runner with no program and no credits; the Corp on `credits` and 1 click. */
  function shortBoard(rezzed: boolean, credits: number): GameState {
    const s = newGame(3);
    s.corp.hq = [];
    s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
    s.runner.credits = 0;
    s.turnNumber = 7;
    installIceForTest(s, PALISADE, 'remote-1', rezzed);
    installIceForTest(s, PALISADE, 'remote-1', rezzed);
    installCorpForTest(s, OFFWORLD, 'remote-1');
    installIceForTest(s, PALISADE, 'rd', false);
    giveCard(s, 'corp', OFFWORLD);
    s.corp.credits = credits;
    s.corp.clicks = 1;
    return s;
  }

  it('pin 1: two rezzed ice that hold by the count, the Corp below its floor: scoringShort is null', () => {
    const s = shortBoard(true, 0);
    const floor = inCorp(s, () => lineKeep(s, s.corp.hq.filter(c => cardDef(c).type_code === 'agenda'), 'remote-1'));
    expect(floor).toBeGreaterThan(0);
    // The money scoringShort asks with is below 0, and the rezzed remote holds with nothing to rez
    expect(inCorp(s, () => serverHold(s, 'remote-1', { when: 'runnerTurn', corpCredits: -floor }))).toMatchObject({ holds: true, rezCost: 0 });
    expect(inCorp(s, () => serverHold(s, 'remote-1', { when: 'runnerTurn', corpCredits: 0 })).holds).toBe(true);
    expect(inCorp(s, () => scoringShort(s))).toBe(null);
  });
  it('pin 2: the same with the ice unrezzed and no money: scoringShort returns the remote, as before', () => {
    const s = shortBoard(false, 0);
    expect(inCorp(s, () => serverHold(s, 'remote-1', { when: 'runnerTurn', corpCredits: -3 })).holds).toBe(false);
    expect(inCorp(s, () => scoringShort(s)?.id)).toBe('remote-1');
  });
});
