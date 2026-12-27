/**
 * R-C1 W1 commit 3: the engine as judge (brief rc1-w1-runner-question.md rev 1, commit 3, reading rule 2; M7, M10).
 * Seeded boards with every ice rezzed (M10: the Runner's reading passes every unrezzed ice, so this is the sample where
 * the walk and the engine meet the same ice): the best line is played in the engine through the translator
 * (tests/helpers/walkJudge.ts) and the end board compared field by field with the walk's.
 */
import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameState, cardDef, getCardDefinition } from '../src/core';
import { installCorpForTest, installIceForTest, installProgramForTest, newGame, startRunnerTurn } from './helpers';
import { asSide, plan, withPricing } from '../src/ai/pricing';
import { breakerCodes, iceCodes } from '../scripts/stage-d/golden-prices';
import { FACT_GAPS, judgeRun, named } from './helpers/walkJudge';
import { seeded } from './helpers/runnerHidden';

const honest = <T>(f: () => T): T => withPricing({ plan: { ...plan(), hiddenDraws: true } }, () => asSide('runner', f));
const ICE = iceCodes();
const BREAKERS = breakerCodes();

/**
 * The Runner's turn, a remote with 1 to 3 rezzed ice and one unrezzed card in its root (a server with an empty root ceases
 * to exist when its last ice goes, rules 4.6.8e and 8.5.8: not this sample's question), 0 to 3 breakers within the memory limit (no
 * "trash a program" prompt as the run begins), the Runner's means at random.
 */
function judgeBoard(r: () => number): GameState {
  const pick = <T>(xs: T[]) => xs[Math.floor(r() * xs.length)];
  const s = newGame(3);
  s.turnNumber = 7;
  s.corp.hq = s.corp.hq.slice(0, Math.floor(r() * 4));
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.tags = r() < 0.3 ? Math.floor(r() * 3) : 0;
  s.runner.grip = s.runner.grip.slice(0, Math.floor(r() * 6));
  s.corp.credits = Math.floor(r() * 12);
  s.corp.badPublicity = r() < 0.15 ? 1 : 0;
  for (let k = 1 + Math.floor(r() * 3); k > 0; k--) installIceForTest(s, pick(ICE), 'remote1', true);
  installCorpForTest(s, '30071', 'remote1'); // Regolith Mining License, unrezzed: nothing on access
  let mu = 0;
  for (let k = Math.floor(r() * 4); k > 0; k--) {
    const code = pick(BREAKERS);
    mu += getCardDefinition(code).memory_cost ?? 0;
    if (mu <= 4) installProgramForTest(s, code);
  }
  // A rig bypass card now and then (Malandragem's once-a-turn bypass of small ice, its counters spent), so the line's
  // bypass steps are played too
  if (r() < 0.2 && mu + 1 <= 4) {
    const m = installProgramForTest(s, '34081');
    s.runner.rig.programs.find(c => c.instanceId === m)!.tokens.power = 1 + Math.floor(r() * 2);
  }
  startRunnerTurn(s);
  s.runner.credits = Math.floor(r() * 16);
  s.runner.clicks = 1 + Math.floor(r() * 4);
  return s;
}


/** Plays `n` seeded boards in `mode`, each run's difference classed: equal, filed (by FACT_GAPS' name, tests/helpers/walkJudge.ts), or unfiled. */
function judgeBoards(seed: number, n: number, mode: 'line' | 'reask') {
  const r = seeded(seed);
  const rows: Record<string, number> = {};
  const shown: string[] = [];
  const unfiled: string[] = [];
  const gaps: string[] = [];
  for (let k = 0; k < n; k++) {
    const s = judgeBoard(r);
    const j = honest(() => judgeRun(structuredClone(s), 'remote1', mode));
    const differs = j.diffs.length > 0 || j.gaps.length > 0;
    const filed = differs ? FACT_GAPS.find(f => f.on(s, 'remote1', j.asked.end?.labels ?? [], [...j.diffs, ...j.gaps])) : undefined;
    const key = !differs ? 'equal' : filed ? `filed:${filed.name}` : 'unfiled';
    rows[key] = (rows[key] ?? 0) + 1;
    rows[`kind:${j.actual.kind}`] = (rows[`kind:${j.actual.kind}`] ?? 0) + 1;
    const what = `board ${k} [${named(s, 'remote1')}] credits ${s.runner.credits} clicks ${s.runner.clicks}: ${[...j.diffs, ...j.gaps].join('; ')}`;
    // JUDGE_BOARD=k JUDGE_OUT=file: that board's actions, steps and engine log, for a difference's reading
    if (process.env.JUDGE_BOARD === String(k)) shown.push(`TRACE ${k}`, ...j.trace, `outside ${j.outside}`, `end ${JSON.stringify(j.asked.end)}`, `actual ${JSON.stringify(j.actual)}`, ...j.log);
    if (differs && shown.length < 80) shown.push(`${key} ${what} line ${JSON.stringify(j.asked.line)}`);
    if (key === 'unfiled') unfiled.push(what);
    if (!filed && j.gaps.length) gaps.push(what);
  }
  if (process.env.JUDGE_OUT) writeFileSync(`${process.env.JUDGE_OUT}.${mode}`, JSON.stringify(rows) + '\n' + shown.join('\n') + '\n');
  return { rows, unfiled, gaps };
}

describe('the engine as judge (reading rule 2, M7)', () => {
  it('plays the first line through the translator: the end boards equal field by field, or each difference filed (1,000 boards, seed 20261201)', () => {
    const { rows, unfiled } = judgeBoards(20261201, Number(process.env.JUDGE_N ?? 1000), (process.env.JUDGE_MODE as 'line' | 'reask') ?? 'line');
    expect(unfiled).toEqual([]);
    // 929 of 1,000 equal at the commit (34 pass tag, 18 Malandragem empty, 7 counter gain, 6 chance, 6 label): the sample stays a judge
    expect(rows.equal).toBeGreaterThan(900);
  }, 600_000);

  it("in reader 2's shape (the walk asked again at every decision), the translator finds every step's action (300 boards)", () => {
    // The end board can differ from the first line's where a later ask breaks a tie the other way (a jack-out and a run
    // ended with a tag the Runner's price has at 0: tagCost with no resource); a step with no action may not
    const { gaps } = judgeBoards(20261202, 300, 'reask');
    expect(gaps).toEqual([]);
  }, 600_000);

  it('an ice resolving another ice\'s subroutine: the walk pays where the engine asks (board 199, Mycoweb resolving Lamplighter\'s)', () => {
    // The walk keys a lent subroutine by the ice it is printed on; the prompt the engine opens names that ice, so the line's
    // pay step on it answers the prompt (walkTranslate.ts resolvingSub) and the run breaches with no tag
    const r = seeded(20261201);
    for (let k = 0; k < 199; k++) judgeBoard(r);
    const s = judgeBoard(r);
    // The run's price, not the clock, is the subject: no Neurospike to hit the 1-card grip after a score
    for (const c of [...s.corp.hq, ...s.corp.rd]) if (cardDef(c).title === 'Neurospike') c.cardCode = '30075';
    // A tag must cost more than Lamplighter's payment: with a counter on the root card, advances alone reach Orbital Superiority's
    // 4, a kill of the 1-card grip if the Runner is tagged (without it the Corp needs a Seamless Launch too, and the walk takes the tag)
    s.corp.servers.remote1.root[0].advancementCounters = 1;
    expect(named(s, 'remote1')).toContain('Mycoweb');
    expect(named(s, 'remote1')).toContain('Lamplighter');
    for (const mode of ['line', 'reask'] as const) {
      const j = honest(() => judgeRun(structuredClone(s), 'remote1', mode));
      expect([mode, ...j.diffs, ...j.gaps]).toEqual([mode]);
      expect(j.actual.kind).toBe('breach');
      expect(j.actual.tags).toBe(0);
    }
  }, 120_000);
});
