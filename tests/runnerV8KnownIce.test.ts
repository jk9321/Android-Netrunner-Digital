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
import { GameAction, GameState, cardDef, executeAction, getLegalActions } from '../src/core';
import { runOutcome } from '../src/ai/runner/read';
import { walkRunAction, type LineHolder } from '../src/ai/runner/inRun';
import { hiddenFromRunner } from '../src/core/engine/helpers';
import { runLine } from '../src/ai/runner/runLine';
import { gatherRun } from '../src/ai/runner/walkView';
import { outsidePrice, type EndBoard } from '../src/ai/runner/walkWorth';
import { paidBoard } from '../src/ai/runnerAI';
import { runEventOptions } from '../src/ai/prompts';
import { simulate } from '../src/ai/promptOutcome';
import { runnerDecisionView } from '../src/ai/turnPlanner';
import { serverHold, walkIce, walkStart } from '../src/ai/corp/hold';
import { asSide, P, plan, withPricing } from '../src/ai/pricing';
import { K } from '../src/ai/params';
import { installCorpForTest, installIceForTest, newGame, startRunnerTurn } from './helpers';
import { inDecision } from './helpers/pricing';
import { poisonHidden } from './helpers/runnerHidden';
import type { RunnerMemory } from '../src/ai/runs';

const AGENDA = '30067', BRAN = '30039', PALISADE = '30072', WHITESPACE = '30074', TITHE = '30073', VALENTAO = '34060', REGOLITH = '30071';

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

const honest = <T>(s: GameState, f: () => T): T => withPricing({ plan: { ...plan(), hiddenDraws: true } }, () => asSide('runner', () => inDecision(s, 'runner', f)));
const ask = (s: GameState, server = 'remote-9') => honest(s, () => runLine(runnerDecisionView(s), server));
/** The board with a root agenda the Runner knows (accessed before, 7.1.2) in Regolith's place: a breach worth the Corp's rez, so a
 * pin of the fold's rez choice does not hang on the unseen root card's measured agenda share. */
function agendaBoard(ice: { code: string; rezzed?: boolean; known?: boolean }[], corp: number, runner = 6): GameState {
  const s = board(ice, corp, runner);
  s.corp.servers['remote-9'].root = [];
  const agenda = installCorpForTest(s, AGENDA, 'remote-9');
  s.corp.servers['remote-9'].root.find(c => c.instanceId === agenda)!.runnerKnows = true;
  s.id = `${s.id}-agenda`;
  return s;
}
const rezSteps = (line: { kind: string; what?: string; ice?: string; choice?: unknown }[], ice: string) => line.filter(x => x.kind === 'corp' && x.what === 'rez' && x.ice === ice && x.choice === 'rez');

describe('V8: a known unrezzed ice is walked as its card', () => {
  it('batch 1091 T10: Brân 1.0 known on remote-2, the Corp at 10 can rez it (6): Brân is walked, the line names the Corp\'s choice at it, no outside guess for it', () => {
    const d = deal1091();
    const ice = d.board.corp.servers[d.server].ice.find(c => c.instanceId === d.known)!;
    expect(ice.cardCode).toBe(BRAN);
    expect(ice.isRezzed).toBe(false);
    expect(hiddenFromRunner(ice)).toBe(false);
    const a = inDecision(d.view, 'runner', () => runLine(d.board, d.server, d.options));
    // Rev 1 (S3): the Corp's 6 credits for the rez are priced (creditsLessCost), and against this breach's worth (an
    // unknown root card) the fold's Corp keeps them: Brân is walked and the line names the Corp's choice at it (pass).
    // Rev 0's bar ("the walk does not say the run gets in") assumed the Corp always rezzes; bar 3 (rev 1) measures the
    // fold's rez rate against the playing Corp's. Untangle U5 V1-1 (M1): this deal's options left `wary` off (folded in cleanup lane 1: every walk is wary), and the
    // not-wary flat 1/3 trap share now reads the pool's trap odds (1/7 here: play is wary, step 0 counted no not-wary call),
    // so the breach is worth more to the Runner and the fold's Corp rezzes Brân. V1-4 (Apts): the unseen card's agenda is
    // priced at the pool's own agendas' points, the breach reads less again and the Corp keeps its 6 (pass). Either way the
    // line names the Corp's choice there, which is this pin's bar
    expect(a.line.filter(x => x.kind === 'corp' && x.what === 'rez' && x.ice === d.known)).toEqual([{ kind: 'corp', what: 'rez', ice: d.known, choice: 'pass' }]);
    expect(a.parts!.outside).toBeLessThan(2.2);
  });

  it('a known ice the Corp cannot pay for (6.4.3, 1.16.1): the run gets in, with no outside guess for it', () => {
    const known = board([{ code: BRAN, known: true }], 5);
    const a = ask(known);
    expect(a.reaches).toBe(true);
    expect(rezSteps(a.line, known.corp.servers['remote-9'].ice[0].instanceId)).toHaveLength(0);
    // No outside guess for it either: one price per ice (brief 3)
    expect(a.parts?.outside).toBe(0);
  });

  it('the Corp can pay: the worse of rez and pass for the Runner, the rez named on the line', () => {
    const s = agendaBoard([{ code: PALISADE, known: true }], 5);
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
    });
  });

  it("the known mark is the engine's (runnerKnows), read on the board the Runner is asked on: no RunnerMemory needed", () => {
    // The reply Runner starts with an empty memory (rev 0a): the same answer with the memory empty or holding the ice
    const s = agendaBoard([{ code: PALISADE, known: true }], 5);
    const id = s.corp.servers['remote-9'].ice[0].instanceId;
    const empty = honest(s, () => runLine(runnerDecisionView(s, new Map()), 'remote-9'));
    const full = honest(s, () => runLine(runnerDecisionView(s, new Map([[id, PALISADE]])), 'remote-9'));
    expect(full.worth).toBe(empty.worth);
    expect(rezSteps(empty.line, id)).toHaveLength(1);
  });
});

describe("V8: the Corp's reading meets the same known ice unchanged (rev 0a)", () => {
  it("the Corp's gathering marks no ice for the Runner's rez choice, and its Hold does not read the Runner's mark", () => {
    const known = board([{ code: WHITESPACE, rezzed: true }, { code: PALISADE, known: true }], 5);
    const unknown = structuredClone(known);
    delete unknown.corp.servers['remote-9'].ice[0].runnerKnows;
    unknown.id = `${known.id}-u`;
    const hold = (s: GameState) => asSide('corp', () => inDecision(s, 'corp', () => serverHold(s, 'remote-9', { when: 'runnerTurn', corpCredits: s.corp.credits })));
    const start = asSide('corp', () => walkStart(known, true));
    for (const w of asSide('corp', () => walkIce(known, start, known.corp.servers['remote-9'].ice))) expect('corpMay' in w).toBe(false);
    expect(hold(known)).toEqual(hold(unknown));
    // and the Runner's reading of the same board walks the known ice (its rez on the line)
    const id = known.corp.servers['remote-9'].ice[1].instanceId;
    expect(ask(known).line.filter(x => x.kind === 'corp' && x.what === 'rez' && x.ice === id)).toHaveLength(1);
  });
});

describe('V8 rev 1 (red team S2-S5, m1, m4)', () => {
  it('S2: the playout board keeps the rez: a known Brân, the Corp at 12, the line rezzes it; the board after has it rezzed and the Corp at 6, so a second run meets it rezzed', () => {
    const s = board([{ code: BRAN, known: true }], 12, 6);
    // One click left after the run's own: Brân's subroutines cannot all be clicked through (its rez stops the run)
    s.runner.clicks = 2;
    // A root card the Runner knows is an agenda (accessed before, 7.1.2): worth the Corp's 6 to keep out
    s.corp.servers['remote-9'].root = [];
    const agenda = installCorpForTest(s, AGENDA, 'remote-9');
    s.corp.servers['remote-9'].root.find(c => c.instanceId === agenda)!.runnerKnows = true;
    s.id = `${s.id}-agenda`;
    const id = s.corp.servers['remote-9'].ice[0].instanceId;
    honest(s, () => {
      const view = runnerDecisionView(s);
      const out = runOutcome(view, 'remote-9');
      if (!out) throw new Error('no outcome');
      const a = runLine(view, 'remote-9');
      expect(a.end?.up).toEqual([id]);
      const ice = out.after.corp.servers['remote-9'].ice[0];
      expect(ice.isRezzed).toBe(true);
      expect(out.after.corp.credits).toBe(6);
      // the second run: Brân rezzed, an empty rig, 2 clicks (bioroid breaks need 3 for its 3 subroutines' blockers): no free way in
      const second = runLine({ ...out.after, runner: { ...out.after.runner, clicks: 2 } }, 'remote-9');
      expect(second.line.some(x => x.kind === 'corp' && x.what === 'rez')).toBe(false);
      expect(second.reaches).toBe(false);
    });
  });

  it("S3: the Corp's credits the line moves are priced on every end (a rez the fold makes costs the Corp; one owner, creditsLessCost)", () => {
    const s = agendaBoard([{ code: PALISADE, known: true }], 5);
    const a = ask(s);
    expect(a.end?.kind).not.toBe('breach');
    expect(a.end?.corp).toBe(2);
    expect(a.parts!.corpMoney).toBeLessThan(0);
    // a Corp gain on the way is a cost (Tithe rezzed: "Gain 1 credit")
    const t = board([{ code: TITHE, rezzed: true }], 5, 6);
    const b = ask(t);
    if (b.end && b.end.corp > 5) expect(b.parts!.corpMoney).toBeGreaterThan(0);
  });

  it("S4 (rule (i)): a known ice is no waste trigger and not in paidOutside; the unknown ice's guess reads the Corp's credits before the walk (named D4 approximation)", () => {
    const outside = (s: GameState, corp?: number) =>
      honest(s, () => {
        const view = runnerDecisionView(s);
        const q = gatherRun(view, 'remote-9');
        if (typeof q === 'string') throw new Error(q);
        return outsidePrice(corp === undefined ? view : { ...view, corp: { ...view.corp, credits: corp } }, q, {});
      });
    // A rezzed Whitespace outward of a known Palisade the Corp can rez: the known one is no waste trigger (the walk walks it)
    expect(outside(board([{ code: PALISADE, known: true }, { code: WHITESPACE, rezzed: true }], 5)).waste).toBe(0);
    // Outer known Palisade (rez 3, the Corp at 5), inner unknown Tithe: the guess for the unknown ice reads the Corp's 5
    // before the walk (icePrice's rich guess at 3 or more), not the 2 left after the walk's rez of the known one (the broke
    // guess): the Corp's money is counted by both, the named D4 approximation. The guesses are the Runner's learned
    // unknownIceCreditsRich and unknownIceCreditsBroke
    const mixed = board([{ code: TITHE }, { code: PALISADE, known: true }], 5);
    expect(outside(mixed).credits).toBe(asSide('runner', () => P(K.unknownIceCreditsRich)));
    expect(outside(mixed, 2).credits).toBe(asSide('runner', () => P(K.unknownIceCreditsBroke)));
  });

  it('S5: Tread Lightly (rez costs +3, 6.9.1): a known Palisade (3) the Corp at 5 cannot rez on this run, so the run gets in; without it, not', () => {
    const s = agendaBoard([{ code: PALISADE, known: true }], 5);
    const id = s.corp.servers['remote-9'].ice[0].instanceId;
    const tread = honest(s, () => runLine(runnerDecisionView(s), 'remote-9', { rezTax: 3 }));
    expect(tread.reaches).toBe(true);
    expect(rezSteps(tread.line, id)).toHaveLength(0);
    expect(ask(s).reaches).toBe(false);
  });

  it("m1: S-Dobrado's first-ice shift only for an unknown outer ice (a known one is walked, its encounter counted by the walk)", () => {
    const uses = (outerKnown: boolean) => {
      const s = board([{ code: WHITESPACE, rezzed: true }, { code: PALISADE, known: outerKnown }], 5);
      return honest(s, () => {
        const q = gatherRun(runnerDecisionView(s), 'remote-9', { bypassFirst: true });
        if (typeof q === 'string') throw new Error(q);
        return q.board.firstIce?.uses.map(u => u.at) ?? [];
      });
    };
    // Unknown outer: D4's policy rezzes it, it takes the bypass, so the walk's first encounter (Whitespace) is the run's second
    expect(uses(false)).toEqual([]);
    // Known outer: the walk folds its rez and counts the encounter, so the use stays on the run's first encounter
    expect(uses(true)).toEqual([1]);
  });

  it('m4: after the Corp passes a known ice in play, the line held for the next prompt is asked again (no step of the rez branch)', () => {
    // Outer known Palisade (Corp can pay), inner rezzed Tithe; the Runner at the Movement Phase after Palisade was passed
    const s = board([{ code: TITHE, rezzed: true }, { code: PALISADE, known: true }], 5);
    const outer = s.corp.servers['remote-9'].ice[1].instanceId;
    let at = executeAction(structuredClone(s), { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'remote-9' });
    for (let k = 0; k < 20 && !(at.activeRun?.phase === 'movement' && at.activeRun.icePosition === 1); k++) {
      const go = getLegalActions(at, 'runner').find(x => x.type === 'CONTINUE_RUN') ?? getLegalActions(at, 'corp').find(x => x.type === 'PASS' || x.type === 'CONTINUE_RUN');
      if (!go) break;
      at = executeAction(at, go);
    }
    expect(at.activeRun?.phase).toBe('movement');
    const holder: LineHolder = { last: { key: 'stale', at: { line: [{ kind: 'corp', what: 'rez', ice: outer, choice: 'rez' }], rig: [], plans: {} } } };
    honest(at, () => walkRunAction(at, getLegalActions(at, 'runner'), undefined, holder));
    expect(holder.last?.at.line.some(x => 'ice' in x && x.ice === outer)).toBe(false);
  });
});
