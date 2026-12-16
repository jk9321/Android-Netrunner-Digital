/**
 * R-235 (brief netrunner-ai/runner-rework/briefs/rd-walk-235-240.md rev 1; red team adversarial/2026-12-04-rd-235 S1-S3,
 * M1, E1): the Corp's run stoppers on a redirected run. Maintenance Access ("When you would approach Archives (after
 * passing all ice), instead change the attacked server to HQ and approach HQ") and Baker replace the approach at 6.9.4g
 * (an interrupt, 9.9.1b). So the Movement Phase's paid window (6.9.4e) comes first, the attacked server still Archives:
 * the target's paid stoppers are asked there, before the redirect and before Baker's choice. After the change only the
 * destination's approach triggers can act (Anoetic Void: 9.2.8c); its paid stoppers (Event Horizon protecting HQ, LEO on
 * HQ's bioroids) have no window (6.9.4g goes on to 6.9.5; 9.9.4d) and are not read. At Baker's prompt 6.9.4e is over.
 */
import { describe, expect, it } from 'vitest';
import { ALL_CARDS, type GameState, createCardInstance, executeAction, getLegalActions } from '../src/core';
import { actingSide } from '../src/core/engine/priority';
import { createAgent } from '../src/ai';
import { asSide } from '../src/ai/pricing';
import { runEventOptions } from '../src/ai/prompts';
import { inRunOptions } from '../src/ai/runner/inRun';
import { runOutcome } from '../src/ai/runner/read';
import { runLine } from '../src/ai/runner/runLine';
import { gatherRun, redirectPrompt } from '../src/ai/runner/walkView';
import { runnerDecisionView } from '../src/ai/turnPlanner';
import { answer, giveCard, installCorpForTest, installIceForTest, newGame, startRunnerTurn } from './helpers';
import { inDecision } from './helpers/pricing';

const MA = '35016', BAKER = '36015', METHUSELAH = '36020', B1001 = '34065', VOID = '30050', EH = '36058', MANEGARM = '30042';
const LEO = '35035', ANSEL = '30038';
const AGENDA_3 = ALL_CARDS.find(d => d.type_code === 'agenda' && d.agenda_points === 3 && d.pack_code === 'sg')!.code;

/** The red team's board: Baker with 1 stealth credit, B-1001 rezzed in a remote, the Runner tagged, `agendas` in HQ. */
function board(agendas = 1): GameState {
  let s = newGame();
  startRunnerTurn(s);
  s = structuredClone(s);
  const baker = createCardInstance(s, BAKER);
  baker.isRezzed = true;
  s.runner.rig.programs.push(baker);
  const m = createCardInstance(s, METHUSELAH);
  m.isRezzed = true;
  m.tokens.credit = 1;
  s.runner.rig.hardware.push(m);
  s.corp.hq = Array.from({ length: agendas }, () => createCardInstance(s, AGENDA_3));
  installCorpForTest(s, B1001, 'remote1', true);
  s.runner.tags = 1;
  return s;
}
const ask = (s: GameState, server: string, o = {}) => asSide('runner', () => inDecision(s, 'runner', () => runLine(s, server, o)));
const stopSteps = (line: { kind: string; what?: string }[]) => line.filter(x => x.kind === 'corp' && x.what === 'stop');
/**
 * A plain board for the destination's stoppers: 3 clicks, 8 credits each side, three agendas and three other cards in HQ.
 * Each board gets its own game id, so the AI's per-game caches start from it whatever ran earlier in the file.
 */
let plainBoards = 0;
function plain(set: (s: GameState) => void): GameState {
  const s = newGame();
  s.id = `rdWalk235-plain-${++plainBoards}`;
  startRunnerTurn(s);
  s.runner.clicks = 3;
  s.runner.credits = 8;
  s.corp.credits = 8;
  set(s);
  s.corp.hq = Array.from({ length: 3 }, () => createCardInstance(s, AGENDA_3)).concat(s.corp.hq.slice(0, 3));
  return s;
}
/** Steps the engine on (continue, pass, empty prompt answers) until `until` holds. */
function until(s: GameState, done: (s: GameState) => boolean): GameState {
  for (let i = 0; i < 20 && !done(s); i++) {
    if (s.pendingPrompts.length && !redirectPrompt(s)) {
      s = answer(s, { kind: 'effect_cards', cardInstanceIds: [] });
      continue;
    }
    const side = actingSide(s)!;
    const acts = getLegalActions(s, side);
    const a = acts.find(x => x.type === 'CONTINUE_RUN') ?? acts.find(x => x.type === 'PASS');
    if (!a) break;
    s = executeAction(s, a);
  }
  return s;
}

describe('R-235: the Corp run stoppers on a redirected run', () => {
  it('E1: B-1001 at 6.9.4e of a Maintenance Access run is read (beta: a clean HQ breach, 4.93)', () => {
    const s = board(3);
    const a = ask(s, 'archives', runEventOptions(MA, s));
    // The Corp ends it at 6.9.4e (its live policy fires there too, probe 2): the Runner no longer reads the run as getting in
    expect(a.end?.kind).not.toBe('breach');
    expect(a.worth).toBeLessThan(0);
    const hq = ask(s, 'hq');
    expect(stopSteps(hq.line).length).toBeGreaterThan(0);
  });

  it("probe 1 (S1): at Baker's prompt 6.9.4e is over: no stop is asked, the line redirects to HQ and the agent answers HQ", () => {
    let s = board(1);
    const use = getLegalActions(s, 'runner').find(a => a.type === 'USE_ABILITY' && a.cardInstanceId === s.runner.rig.programs.find(c => c.cardCode === BAKER)!.instanceId)!;
    s = executeAction(s, use);
    s = answer(s, { kind: 'effect_cards', cardInstanceIds: [] });
    s = until(s, redirectPrompt);
    expect(redirectPrompt(s)).toBe(true);
    const view = runnerDecisionView(s);
    const a = ask(view, 'archives', inRunOptions(view, undefined));
    expect(a.line).toEqual([{ kind: 'redirect', server: 'hq' }]);
    expect(stopSteps(a.line)).toEqual([]);
    const act = createAgent('runner', 'normal').chooseAction(s);
    expect(act).toMatchObject({ type: 'RESOLVE_PROMPT', choice: { kind: 'effect_choice', optionId: 'hq' } });
  });

  it('probe 3 (M1): a Maintenance Access run at the 6.9.4e window walks the redirect: no Archives toll, the breach is HQ', () => {
    let s = board(3);
    s.runner.tags = 0;
    s.runner.credits = 10;
    installCorpForTest(s, MANEGARM, 'archives', true);
    const id = giveCard(s, 'runner', MA);
    s = executeAction(s, { type: 'PLAY_OPERATION_OR_EVENT', player: 'runner', cardInstanceId: id });
    s = until(s, x => actingSide(x) === 'runner' && x.activeRun?.phase === 'approach_server' && !x.activeRun.serverApproached);
    const view = runnerDecisionView(s);
    const o = inRunOptions(view, undefined);
    const q = asSide('runner', () => inDecision(view, 'runner', () => gatherRun(view, 'archives', o)));
    expect(typeof q !== 'string' && q.entry).toEqual({ kind: 'server', pos: -1 });
    const a = ask(view, 'archives', o);
    // beta: [toll archives^0 clicks], a breach of Archives
    expect(a.line.some(x => x.kind === 'toll' || (x as { ice?: string }).ice === 'archives^0')).toBe(false);
    expect(a.end).toMatchObject({ kind: 'breach', dest: 'hq' });
  });

  it("B: Anoetic Void, HQ's approach trigger, is asked on a line redirected to HQ; the run record names HQ", () => {
    let voidId = '';
    const s = plain(x => (voidId = installCorpForTest(x, VOID, 'hq', true)));
    const a = asSide('runner', () => runLine(structuredClone(s), 'archives', runEventOptions(MA, s)));
    expect(stopSteps(a.line).map(x => (x as { ice?: string }).ice)).toEqual([voidId]);
    // Learned round 1 part 7 (pin-gate triage D #26): Anoetic Void is still asked on the redirected line, but under the
    // Runner's shipped round 1 table the walk predicts no Corp stop (consistent with the Corp's own read), so the line
    // breaches HQ (round 0: out at HQ, the run unsuccessful); the run record still names HQ. Zone odds (hiddenPool.ts
    // zoneAgendas): HQ's 6 cards read 0.34 a card (pooled 0.30), the Corp's stop is worth its cost again, and the line is
    // out at HQ. R-364: the Runner's trash of a rezzed Void reads the runs it denies (stopperDenial.ts) in place of the
    // entry's keep; here a stopped HQ run costs the Corp more than it denies (2 credits, 2 HQ cards: the walk with Void
    // reads 2.05, without 1.08), so the trash is worth 0, the Corp's stop is no longer the Runner's worst case, the line
    // breaches HQ
    expect(a.end).toMatchObject({ kind: 'breach', dest: 'hq' });
    const o = asSide('runner', () => runOutcome(structuredClone(s), 'archives', runEventOptions(MA, s)))!;
    expect(o.after.runsThisTurn.at(-1)).toMatchObject({ server: 'hq' });
  });

  it("C: a destination's paid stoppers have no window after the change: Event Horizon on HQ, LEO on HQ's bioroid", () => {
    const c1 = plain(x => installIceForTest(x, EH, 'hq', true));
    const c2 = plain(x => {
      x.corp.identity = { ...x.corp.identity, cardCode: LEO };
      const id = installIceForTest(x, ANSEL, 'hq', true);
      x.corp.servers.hq.ice.find(c => c.instanceId === id)!.runnerKnows = true;
    });
    for (const s of [c1, c2]) {
      const a = asSide('runner', () => runLine(structuredClone(s), 'archives', runEventOptions(MA, s)));
      expect(stopSteps(a.line)).toEqual([]);
      expect(a.end).toMatchObject({ kind: 'breach', dest: 'hq' });
      const q = asSide('runner', () => gatherRun(structuredClone(s), 'archives', runEventOptions(MA, s)));
      expect(typeof q !== 'string' && (q.target.stoppers ?? []).filter(x => x.at)).toEqual([]);
    }
  });

  it("S3: the Corp's rez model's port (noStoppers) gathers no destination trigger", () => {
    const s = plain(x => installCorpForTest(x, VOID, 'hq', true));
    const q = asSide('runner', () => gatherRun(structuredClone(s), 'archives', { ...runEventOptions(MA, s), noStoppers: true }));
    expect(typeof q !== 'string' && q.target.stoppers).toBeUndefined();
  });

  it("Baker planned from the run's start: the Corp's 6.9.4e stop is asked before the Runner's redirect choice", () => {
    const s = board(3);
    s.runner.tags = 1;
    const a = asSide('runner', () => inDecision(s, 'runner', () => runLine(s, 'archives', runEventOptions(BAKER, s))));
    // Fold min(stop, max(stay, hq, rd)): B-1001's end is taken on every branch, so no redirect step follows it
    const at = (k: string) => a.line.findIndex(x => x.kind === k);
    if (at('redirect') >= 0) expect(a.line.findIndex(x => x.kind === 'corp')).toBeLessThan(at('redirect'));
    expect(a.end?.kind).not.toBe('breach');
  });
});
