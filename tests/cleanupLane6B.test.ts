/**
 * Cleanup lane 6 brief B (netrunner-ai/cleanup/lane6/brief-b-run-and-prompt.md, rev 0 with the rev 1 rulings; red team
 * adversarial/2026-12-03-cleanup-lane6bc/findings.md, R1 in its re-check).
 *
 * Item 1 (F169): the Corp's reads of what a run takes read the server the run breaches (corp/pools.ts stakeServer over R-D's
 * accessPrices.ts breachedServer), not the attacked one. Rules: 6.9.4d-g and 6.9.5b (Maintenance Access 35016, "the attacked
 * server changes to HQ": the run breaches HQ); Eru Ayase-Pessoa 34007 and Beatriz Friere Gonzalez 34028 ("instead of
 * breaching ..., breach R&D"); Burner 34085 and Privileged Access (no breach: nothing at stake); 7.4.1d, 7.3.2, 7.2.3 (every
 * card in Archives is a candidate, facedown ones turned faceup, an accessed agenda is stolen: runLoss reads both piles,
 * F185's pools half). Board: the joint CP hunt's xa660-T4 (adversarial/2026-12-02-joint-cp-hunt/states), Corp 10 credits,
 * Proprionegation (35048) in HQ, the ice on Archives unrezzed Flyswatter (35079) or Kessleroid (35075).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createAgent } from '../src/ai';
import { GameRunner } from '../src/ai/playout';
import { CardInstance, GameAction, GameState, isLegalAction } from '../src/core';
import { matchPointRez } from '../src/ai/rezTiming';
import { reachablePoints, runLoss, stakeServer } from '../src/ai/corp/pools';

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
  return { corp: createAgent('corp'), runner: runner as never };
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

  it('pin 2: the control, the same ice on HQ and a plain HQ run, is unchanged: the Corp rezzes it and the run ends', () => {
    const { s, memory } = board('35079', 'hq');
    const r = play(s, memory, runOn('hq'));
    expect(r.rezzed).toBe(true);
    expect(r.ended).toBe(true);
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

  it('match point: a Maintenance Access run that can win from HQ is a match-point rez (B-S2, rezTiming.ts matchPointRez)', () => {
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
});
