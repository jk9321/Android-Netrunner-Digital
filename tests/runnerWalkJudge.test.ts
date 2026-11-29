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
import { judgeRun, named } from './helpers/walkJudge';
import { seeded } from './helpers/runnerHidden';

const honest = <T>(f: () => T): T => withPricing({ plan: { ...plan(), hiddenDraws: true, plannerSeed: true } }, () => asSide('runner', f));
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

/**
 * The differences filed (reading rule 2: equal, or each a named fact gap with its card), by what explains them. Each is
 * checked on the board it is filed for: the explaining card is on the server, or the line carries the effect as a label.
 *  - pass tag: Virtual Service Agent's "Whenever the Runner passes this ice after encountering it, if they did not break
 *    its printed subroutine with a decoder during that encounter, give them 1 tag" and Phoneutria's "When the Runner
 *    passes this ice, if there are 4 or more cards in the grip, give them 1 tag": pass triggers the walk's facts do not
 *    have (no holdFacts or SubFacts entry); the walk's end board has one tag less. A fact gap for the Runner's tag price
 *    (the Corp's reach does not read tags taken on a pass).
 *  - Malandragem empty: "When it is empty, remove it from the game": the bypass that spends its last power counter
 *    takes the card too, which the walk's bypass use does not (BypassCard `spent` is set for a mode that trashes or
 *    removes the card itself, not for an emptied counter); the end board keeps the card. A fact gap (the card's loss).
 *  - chance: Diviner (row 17): the walk's value is the mix of the two branches, its line the run going on; the engine's
 *    random card decides (rules 10.4.2: net damage trashes cards at random). Not a gap.
 *  - counter gain: Lobisomem and Curupira place a power counter on themselves whenever they fully break a code gate
 *    (Lobisomem) or a piece of ice (Curupira): a counter gained on the way, which the walk does not carry (it spends
 *    counters, it gains none); the end board has one counter less, nothing else differs. A fact gap (the counter's worth
 *    on a later run).
 *  - label: the line carries "+N strength for the remainder of this run" (ezaM, Tributary), an effect the walk cannot
 *    carry (an end-board label, priced by SUB_RULES), and the engine's breaks after it cost more. Priced, not walked
 *    (cut table row 16).
 */
const rigTitles = (s: GameState) => [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources].map(c => cardDef(c).title);
const FILED: { name: string; on: (s: GameState, labels: string[], diffs: string[]) => boolean }[] = [
  { name: 'pass tag', on: s => s.corp.servers.remote1.ice.some(c => cardDef(c).title === 'Virtual Service Agent' || cardDef(c).title === 'Phoneutria') },
  { name: 'Malandragem empty', on: (s, _l, diffs) => diffs.every(d => d.startsWith('gone:')) && rigTitles(s).includes('Malandragem') },
  { name: 'chance', on: s => s.corp.servers.remote1.ice.some(c => cardDef(c).title === 'Diviner') },
  { name: 'counter gain', on: (s, _l, diffs) => diffs.every(d => d.startsWith('power:')) && rigTitles(s).some(t => t === 'Lobisomem' || t === 'Curupira') },
  { name: 'label', on: (_s, labels) => labels.some(l => l.includes('|iceStrengthThisRun|')) },
];

/** Plays `n` seeded boards in `mode`, each run's difference classed: equal, filed (by FILED's name), or unfiled. */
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
    const filed = differs ? FILED.find(f => f.on(s, j.asked.end?.labels ?? [], [...j.diffs, ...j.gaps])) : undefined;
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
});
