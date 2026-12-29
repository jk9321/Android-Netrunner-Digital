/**
 * R-281 (Jeff 2026-12-08 14:14Z "split it"; R-D rulings r-d/r281/ruling-step0.md, red team S1-S5): the Runner's run
 * spend gets its own learnable weight, K.runSpend, apart from the agenda point curve (POINT_STEPS): a start-of-run
 * surcharge on the Runner's own spend (runner/walkWorth.ts runSpendSurcharge), read by the ranking's row (runRow) and the
 * planner's playout (runOutcome) only; the walk prices at 1. At 1 (round-0.json; round-1.json has no entry) play is today's.
 */
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { createAgent } from '../src/ai';
import { activePrompt, executeAction, GameState } from '../src/core';
import { createCardInstance } from '../src/core/engine/gameState';
import { asSide, P, withParams } from '../src/ai/pricing';
import { tableValues } from '../src/ai/params';
import { ENTRIES, K, makeTable, PLAY_TABLES, ROUND_0_TABLE, vectorOf, type Table } from '../src/ai/params';
import ROUND_1 from '../src/ai/params/round-1.json';
import { inDecision } from '../src/ai/handValues';
import { runLine } from '../src/ai/runner/runLine';
import { runOutcome, runRow } from '../src/ai/runner/read';
import { runSpendSurcharge, type EndParts } from '../src/ai/runner/walkWorth';
import { HeuristicRunnerAI } from '../src/ai/runnerAI';
import { installCorpForTest, installIceForTest, installProgramForTest, newGame, startRunnerTurn } from './helpers';

const AGENDA = '30044', CAPACITOR = '34116', PING = '30055', PHAROS = '30063', PALISADE = '30072', CLEAVER = '30006';
const NEUROSPIKE = '30049', HEDGE_FUND = '30075';
const TSAREVNA = '33117', CARMEN = '30015', VIAL = '33077';

const blankRig = (s: GameState) => { s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] }; s.runner.memoryUnitsUsed = 0; };
const centrals = (s: GameState) => { for (const sv of ['hq', 'rd', 'archives']) { installIceForTest(s, CAPACITOR, sv, true); installIceForTest(s, CAPACITOR, sv, true); } };

/** The R-271 Poison Vial board (tests/rd261aParhelionRunner.test.ts): Carmen breaks 1 of Tsarevna's, a Vial counter the other 2. */
function vialBoard(): GameState {
  const s = newGame(3); blankRig(s); s.runner.credits = 1;
  installIceForTest(s, TSAREVNA, 'remote1', true); installCorpForTest(s, AGENDA, 'remote1'); centrals(s);
  installProgramForTest(s, CARMEN);
  const v = createCardInstance(s, VIAL); v.tokens = { ...v.tokens, power: 3 }; s.runner.rig.hardware.push(v);
  startRunnerTurn(s);
  return s;
}

/** A 1-credit steal (Ping, Cleaver breaks it for 1) beside a remote behind `expensive` (Pharos: a 5-credit break). */
/** `known`: the cheap remote's agenda seen by the Runner (runnerKnows), so a pin of the spend weight does not hang on an
 * unseen card's measured agenda share behind ice; the expensive remote's stays unseen. */
function twoRemotes(credits: number, expensive: string[], known = false): GameState {
  const s = newGame(3); blankRig(s); s.runner.credits = credits;
  installIceForTest(s, PING, 'remote1', true); installCorpForTest(s, AGENDA, 'remote1');
  for (const c of expensive) installIceForTest(s, c, 'remote2', true);
  installCorpForTest(s, AGENDA, 'remote2'); centrals(s);
  if (known) for (const c of s.corp.servers.remote1.root) c.runnerKnows = true;
  installProgramForTest(s, CLEAVER);
  s.runner.stack.push(...s.runner.grip.splice(0));
  startRunnerTurn(s);
  return s;
}

/** Plays the side to move until the turn passes; returns the board and the log lines it added. */
function turn(s0: GameState): { s: GameState; log: string } {
  const corp = createAgent('corp'), runner = createAgent('runner');
  let s = s0;
  for (let i = 0; i < 80 && !s.winner && s.turnNumber === s0.turnNumber && s.activePlayer === s0.activePlayer; i++) {
    const p = activePrompt(s);
    const side = p ? p.side : (s.priority?.holder ?? s.activePlayer);
    s = executeAction(s, (side === 'corp' ? corp : runner).chooseAction(structuredClone(s)));
  }
  return { s, log: s.log.slice(s0.log.length).map(l => (l as { message?: string }).message ?? '').join('\n') };
}

const runnerAt = (w: number): Table => makeTable({ ...(ROUND_1.runner as Record<string, number>), runSpend: w });
const inRunner = <T>(t: Table, s: GameState, fn: () => T): T => withParams({ corp: ROUND_0_TABLE, runner: t }, () => asSide('runner', () => inDecision(s, 'runner', fn)));

describe('R-281: runSpend, the weight of a run line\'s spend', () => {
  it('is a Runner-only entry at 1 in round-0, which both shipped tables read', () => {
    const e = ENTRIES.find(x => x.id === 'runSpend')!;
    expect(e.sides).toEqual(['runner']);
    expect(vectorOf('runner')).toContain('runSpend');
    expect(vectorOf('corp')).not.toContain('runSpend');
    expect(ROUND_0_TABLE.values[K.runSpend]).toBe(1);
    expect(PLAY_TABLES.runner.values[K.runSpend]).toBe(1);
    expect(asSide('runner', () => P(K.runSpend))).toBe(1);
  });

  it('the Corp\'s frames read it from the published Runner table, as every Runner-only entry (no new path)', () => {
    withParams({ corp: ROUND_0_TABLE, runner: runnerAt(2) }, () => {
      expect(asSide('corp', () => P(K.runSpend))).toBe(2);
      expect(asSide('corp', () => asSide('runner', () => P(K.runSpend)))).toBe(2);
    });
  });

  /** The Runner's own spend on a line as the surcharge weighs it (credits paid, clicks, cards, counters, tags, labels; outside once). */
  const ownSpend = (p: EndParts) => (1 - p.win) * (Math.max(0, p.money) + p.clicks + p.damage + p.tags + p.counters + p.lostCards + p.labels) + p.outside;

  it('the walk itself prices at 1: the same line and the same walk worth at runSpend 1.5 (red team S1, S4)', () => {
    const s = vialBoard();
    const ask = (w: number) => inRunner(runnerAt(w), s, () => runLine(s, 'remote1', {}));
    const a = ask(1), b = ask(1.5);
    expect(b.line).toEqual(a.line);
    expect(b.parts).toEqual(a.parts);
    expect(b.worth).toBe(a.worth);
  });

  it('the run row, the playout and the ranking each take the surcharge once: (w - 1) x the own spend', () => {
    const s = vialBoard();
    const at = (w: number) => inRunner(runnerAt(w), s, () => {
      const p = runLine(s, 'remote1', {}).parts!;
      const ai = new HeuristicRunnerAI({ planner: false });
      const ranked = ai.rankMainActions(s).find(r => r.action.type === 'INITIATE_RUN' && r.action.targetServerId === 'remote1')!.score;
      return { spend: ownSpend(p), row: runRow(s, 'remote1', {}), outcome: runOutcome(s, 'remote1', {})!.worth, ranked };
    });
    const one = at(1), more = at(1.5);
    expect(one.spend).toBeGreaterThan(4); // a click, a credit while broke, a Vial counter
    expect(one.row.surcharge).toBeUndefined();
    expect(more.row.surcharge).toBeCloseTo(0.5 * one.spend, 9);
    expect(more.row.worth).toBeCloseTo(one.row.worth - 0.5 * one.spend, 9);
    expect(more.outcome).toBeCloseTo(one.outcome - 0.5 * one.spend, 9);
    expect(more.ranked).toBeCloseTo(one.ranked - 0.5 * one.spend, 9);
  });

  it('weighs only the Runner\'s own spend: not the Corp\'s credits, not a net credit gain, not the gains (red team S2)', () => {
    const p: EndParts = { breach: 9, money: -3, clicks: 2, damage: 1, tags: 0.5, counters: 1.5, lostCards: 0.25, labels: 0.75, outside: 2, chance: 1, corpMoney: -4, corpLoss: 3, unseenLoss: 0, payoff: 2, unpaid: 0, win: 0.5, sure: false, trashes: 0 };
    const at = (w: number) => withParams({ corp: ROUND_0_TABLE, runner: runnerAt(w) }, () => asSide('runner', () => runSpendSurcharge(p)));
    expect(at(1)).toBe(0);
    // (2 - 1) x (0.5 x (0 + 2 + 1 + 0.5 + 1.5 + 0.25 + 0.75) + 2)
    expect(at(2)).toBeCloseTo(5, 12);
    expect(at(0.5)).toBeCloseTo(-2.5, 12);
  });

  it('at runSpend 0.4444 a run that buys nothing is still cut: an empty, open Archives is not offered over a draw (red team S3)', () => {
    const s = newGame(3); blankRig(s); s.runner.credits = 0;
    startRunnerTurn(s);
    expect(s.corp.servers.archives.ice.length + s.corp.archives.faceDown.length + s.corp.archives.faceUp.length).toBe(0);
    for (const w of [1, 0.4444]) {
      const ranked = inRunner(runnerAt(w), s, () => new HeuristicRunnerAI({ planner: false }).rankMainActions(s));
      const archives = ranked.find(r => r.action.type === 'INITIATE_RUN' && r.action.targetServerId === 'archives')!;
      const draw = ranked.find(r => r.action.type === 'DRAW_CARD')!;
      expect(archives.score, `runSpend ${w}`).toBe(-Infinity);
      expect(draw.score).toBeGreaterThan(-Infinity);
    }
  });

  it('a training table planned before R-281 (no runSpend) rebuilds with runSpend 1 and every other value as it was (M5)', () => {
    const before = tableValues(PLAY_TABLES.runner) as Record<string, number>;
    const old = Object.fromEntries(Object.entries(before).filter(([id]) => id !== 'runSpend'));
    const rebuilt = makeTable(old); // as scripts/corp-losses.ts builds a step's arm tables
    expect(rebuilt.values).toEqual(PLAY_TABLES.runner.values);
  });

  // The brief's pin (next-round-params-brief.md bars; red team S5 (i)): the Runner takes a 1-credit steal and leaves the
  // remote whose break costs its whole pool (Pharos: Cleaver's 2 boosts and the break), at the shipped table (runSpend 1)
  // and at a moved one (runSpend 1.5 on the round-1 table)
  for (const w of [1, 1.5]) {
    it(`round-1 table at runSpend ${w}: takes the cheap steal (Ping, 1 credit) and declines the expensive run (Pharos)`, () => {
      const { s, log } = withParams({ corp: ROUND_0_TABLE, runner: runnerAt(w) }, () => turn(twoRemotes(6, [PHAROS], true)));
      expect(log, log).toMatch(/stole Longevity Serum/);
      expect(log, log).not.toMatch(/initiated a run on remote2/);
      expect(s.runner.score).toBe(2);
    });
  }

  // Tracker R-271 (values): with a second, deeper remote beside it (Palisade + Pharos) and 9 credits, the kept Runner
  // table skipped the same 1-credit steal for Botulus and draws while the damage clock counted a Clearinghouse in HQ for the
  // Corp's next turn (cards/answers.ts turnStartDamage)
  it('R-271: shipped tables, 9 credits, the deeper remote beside it: still takes the 1-credit steal', () => {
    // No Neurospike in the Corp's deck: its hit after a score is a reason to draw first, not this pin's subject
    const start = twoRemotes(9, [PALISADE, PHAROS]);
    for (const c of [...start.corp.hq, ...start.corp.rd]) if (c.cardCode === NEUROSPIKE) c.cardCode = HEDGE_FUND;
    const { s, log } = turn(start);
    expect(s.runner.score, log).toBe(2);
  });
});
