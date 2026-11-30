/**
 * R-C1 CP2 V8 (brief netrunner-ai/runner-rework/briefs/rc1-cp2-v8-known-ice.md rev 0a, bar 1): a known unrezzed ice is
 * walked as the card it is, the Corp's rez at its approach the Corp's choice (worse for the Runner); an unknown one stays a
 * placeholder priced outside the walk (D4).
 *
 * Rules: 6.9.2b-c (the Corp may rez the approached ice; unrezzed ice is passed), 6.4.3 / 1.16.1 (a rez is paid in full,
 * its cost as modified), 1.12.5 (a card the Runner saw stays known while it stays the same object; the engine's
 * `runnerKnows` mark), 10.2.2a (a facedown card the Runner does not know is hidden from it), 1.14.3a (a rez's additional
 * cost: Valentão's "take 1 bad publicity or remove 1 tag", the Corp's choice).
 *
 * Brân 1.0 (30039, rez 6), Palisade (30072, rez 3), Whitespace (30074), Tithe (30073), Valentão (34060: rez with bad
 * publicity or a tag removed), Regolith Mining License (30071).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai'; // the walk's gathering is registered by src/ai/corp/hold.ts
import { GameAction, GameState, cardDef } from '../src/core';
import { hiddenFromRunner } from '../src/core/engine/helpers';
import { runLine } from '../src/ai/runner/runLine';
import { gatherRun } from '../src/ai/runner/walkView';
import { outsidePrice, type EndBoard } from '../src/ai/runner/walkWorth';
import { paidBoard } from '../src/ai/runnerAI';
import { runEventOptions, simulate } from '../src/ai/prompts';
import { runnerDecisionView } from '../src/ai/turnPlanner';
import { serverHold, walkIce, walkStart } from '../src/ai/corp/hold';
import { asSide, plan, withPricing } from '../src/ai/pricing';
import { installCorpForTest, installIceForTest, newGame, startRunnerTurn } from './helpers';
import { inDecision } from './helpers/pricing';
import { poisonHidden } from './helpers/runnerHidden';
import type { RunnerMemory } from '../src/ai/runs';

const BRAN = '30039', PALISADE = '30072', WHITESPACE = '30074', TITHE = '30073', VALENTAO = '34060', REGOLITH = '30071';

/** Deal 1091 (batch pool) T10: the Runner's run event on remote-2, Brân 1.0 innermost, unrezzed and known; the Corp at 10. */
function deal1091(): { view: GameState; board: GameState; options: ReturnType<typeof runEventOptions> & { memory: RunnerMemory }; server: string; known: string } {
  const f = JSON.parse(readFileSync('tests/fixtures/v8/batch-1091-t10.json', 'utf8'));
  const memory: RunnerMemory = new Map(f.memory);
  return inDecision(f.state, 'runner', () => {
    const view = runnerDecisionView(f.state, memory);
    const action = f.action as GameAction;
    const card = 'cardInstanceId' in action ? view.runner.grip.find(c => c.instanceId === action.cardInstanceId) : undefined;
    const after = simulate(view, action)!;
    return { view, board: paidBoard(view, after), options: { ...runEventOptions(card?.cardCode ?? '', f.state), memory }, server: f.server, known: f.known[0] };
  });
}

/** remote-9 with the given ice (innermost first; `known`: unrezzed and seen by the Runner), Regolith in the root; an empty rig. */
function board(ice: { code: string; rezzed?: boolean; known?: boolean }[], corp: number, runner = 6, tags = 0, id = 'v8'): GameState {
  const s = newGame(5);
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  for (const i of ice) {
    const at = installIceForTest(s, i.code, 'remote-9', !!i.rezzed);
    if (i.known) s.corp.servers['remote-9'].ice.find(c => c.instanceId === at)!.runnerKnows = true;
  }
  installCorpForTest(s, REGOLITH, 'remote-9');
  startRunnerTurn(s);
  s.corp.credits = corp;
  s.runner.credits = runner;
  s.runner.tags = tags;
  s.id = `${id}-${ice.map(i => `${i.code}${i.rezzed ? 'r' : i.known ? 'k' : 'u'}`).join('.')}-${corp}-${runner}-${tags}`;
  return s;
}

const honest = <T>(s: GameState, f: () => T): T => withPricing({ plan: { ...plan(), hiddenDraws: true, plannerSeed: true } }, () => asSide('runner', () => inDecision(s, 'runner', f)));
const ask = (s: GameState, server = 'remote-9') => honest(s, () => runLine(runnerDecisionView(s), server));
const rezSteps = (line: { kind: string; what?: string; ice?: string }[], ice: string) => line.filter(x => x.kind === 'corp' && x.what === 'rez' && x.ice === ice);

describe('V8: a known unrezzed ice is walked as its card', () => {
  it('batch 1091 T10: Brân 1.0 known on remote-2, the Corp at 10 can rez it (6): the walk does not say the run gets in', () => {
    const d = deal1091();
    const ice = d.board.corp.servers[d.server].ice.find(c => c.instanceId === d.known)!;
    expect(ice.cardCode).toBe(BRAN);
    expect(ice.isRezzed).toBe(false);
    expect(hiddenFromRunner(ice)).toBe(false);
    const a = inDecision(d.view, 'runner', () => runLine(d.board, d.server, d.options));
    expect(a.reaches).toBe(false);
    // The line names the Corp's choice: Brân rezzed at its approach (6.9.2b)
    expect(rezSteps(a.line, d.known)).toHaveLength(1);
  });

  it('a known ice the Corp cannot pay for (6.4.3, 1.16.1): the run gets in, at the worth of the server with no ice', () => {
    const known = board([{ code: BRAN, known: true }], 5);
    const none = board([], 5);
    const a = ask(known);
    expect(a.reaches).toBe(true);
    expect(rezSteps(a.line, known.corp.servers['remote-9'].ice[0].instanceId)).toHaveLength(0);
    // No outside guess for it either: one price per ice (brief 3)
    expect(a.worth).toBeCloseTo(ask(none).worth, 6);
  });

  it('the Corp can pay: the worse of rez and pass for the Runner, the rez named on the line', () => {
    const s = board([{ code: PALISADE, known: true }], 5);
    const id = s.corp.servers['remote-9'].ice[0].instanceId;
    const a = ask(s);
    // An empty rig meets Palisade's "End the run": the Corp rezzes, the run does not get in
    expect(a.reaches).toBe(false);
    expect(rezSteps(a.line, id)).toHaveLength(1);
  });

  it("a known ice with a liability rez (Valentão, 1.14.3a): the walk walks the rez and the Corp's choice of its cost", () => {
    const s = board([{ code: VALENTAO, known: true }], 8, 6, 1);
    const id = s.corp.servers['remote-9'].ice[0].instanceId;
    const a = ask(s);
    expect(rezSteps(a.line, id)).toHaveLength(1);
    expect(a.line.some(x => x.kind === 'corp' && x.what === 'liability' && x.ice === id)).toBe(true);
  });

  it("an unknown unrezzed ice stays a placeholder priced outside (D4), next to a known one", () => {
    const s = board([{ code: PALISADE, known: true }, { code: TITHE }], 5);
    const [inner, outer] = s.corp.servers['remote-9'].ice;
    honest(s, () => {
      const view = runnerDecisionView(s);
      const q = gatherRun(view, 'remote-9');
      if (typeof q === 'string') throw new Error(q);
      // The known one gathered as its card; the unknown one a placeholder; only the unknown one in the outside guess
      expect(q.target.ice[0].subs.length).toBeGreaterThan(0);
      expect(q.target.ice[1].subs).toEqual([]);
      expect(q.unrezzed.map(c => c.instanceId)).toEqual([outer.instanceId]);
      const o = outsidePrice(view, q, {});
      expect(o.credits + o.lost).toBeGreaterThan(0);
      expect(inner.instanceId).toBe(q.target.ice[0].id);
    });
  });
});

describe('V8: hidden information (RULE-HIDDEN-INFO, 10.2.2a), both Runners', () => {
  it("two boards that differ only in the facedown unknown ice's card, the known ice the same: the same worth and line", () => {
    const a = board([{ code: PALISADE, known: true }, { code: TITHE }], 5);
    // A swap within the unseen pool (the swap test, M8): the facedown ice's card with another ice in R&D, so the pool the
    // Runner's view is dealt from is the same
    const b = structuredClone(a);
    const facedown = b.corp.servers['remote-9'].ice[1];
    const other = b.corp.rd.find(c => cardDef(c).type_code === 'ice' && c.cardCode !== facedown.cardCode)!;
    [facedown.cardCode, other.cardCode] = [other.cardCode, facedown.cardCode];
    expect(facedown.cardCode).not.toBe(TITHE);
    const x = ask(a);
    const y = ask(b);
    expect(y.worth).toBe(x.worth);
    expect(y.line).toEqual(x.line);
  });

  it('the poison (M9) on a board with a known and an unknown ice: the gathering and the walk read no hidden card', () => {
    const s = board([{ code: PALISADE, known: true }, { code: TITHE }], 5);
    honest(s, () => {
      const view = runnerDecisionView(s);
      const { state, poisoned } = poisonHidden(view);
      expect(poisoned).toContain(s.corp.servers['remote-9'].ice[1].instanceId);
      expect(poisoned).not.toContain(s.corp.servers['remote-9'].ice[0].instanceId);
      // The walk without the prices (the outside guess reads the unseen pool by design: runnerWalkHidden.test.ts's stub)
      const stub = (e: EndBoard) => (e.kind === 'breach' ? 10 : 0) + e.pool + e.clicks - 2 * e.tags - e.damage - 3 * e.gone.length - e.labels.length;
      const a = runLine(state, 'remote-9', {}, { worth: stub });
      const b = runLine(view, 'remote-9', {}, { worth: stub });
      expect(JSON.stringify([a.worth, a.line])).toBe(JSON.stringify([b.worth, b.line]));
      // and the known ice is walked: its rez on the line
      expect(rezSteps(a.line, s.corp.servers['remote-9'].ice[0].instanceId)).toHaveLength(1);
    });
  });

  it("the known mark is the engine's (runnerKnows), read on the board the Runner is asked on: no RunnerMemory needed", () => {
    // The reply Runner starts with an empty memory (rev 0a): the same answer with the memory empty or holding the ice
    const s = board([{ code: PALISADE, known: true }], 5);
    const id = s.corp.servers['remote-9'].ice[0].instanceId;
    const empty = honest(s, () => runLine(runnerDecisionView(s, new Map()), 'remote-9'));
    const full = honest(s, () => runLine(runnerDecisionView(s, new Map([[id, PALISADE]])), 'remote-9'));
    expect(full.worth).toBe(empty.worth);
    expect(rezSteps(empty.line, id)).toHaveLength(1);
  });
});

describe("V8: the Corp's reading meets the same known ice unchanged (rev 0a)", () => {
  it("the Corp's gathering marks no ice for the Runner's rez choice, and its Hold does not read the Runner's mark", () => {
    const known = board([{ code: PALISADE, known: true }, { code: WHITESPACE, rezzed: true }], 5);
    const unknown = structuredClone(known);
    delete unknown.corp.servers['remote-9'].ice[0].runnerKnows;
    unknown.id = `${known.id}-u`;
    const hold = (s: GameState) => asSide('corp', () => inDecision(s, 'corp', () => serverHold(s, 'remote-9', { when: 'runnerTurn', corpCredits: s.corp.credits })));
    const start = asSide('corp', () => walkStart(known, true));
    for (const w of asSide('corp', () => walkIce(known, start, known.corp.servers['remote-9'].ice))) expect('corpMay' in w).toBe(false);
    expect(hold(known)).toEqual(hold(unknown));
    // and the Runner's reading of the same board walks the known ice (its rez on the line)
    expect(rezSteps(ask(known).line, known.corp.servers['remote-9'].ice[0].instanceId)).toHaveLength(1);
  });
});
