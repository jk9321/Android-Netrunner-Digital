/**
 * The misplay scanner's plan-vs-engine check, Runner half (step0-design.md 3E; R-D's answer rd-answer-step0.md). Loaded
 * only by the replay pass (scripts/scan/replay.ts --judge lays this file over the game's SHA and imports it first in
 * corp-losses.ts): it sets `globalThis.__scanJudge`, which AlarmTracker.step (scripts/alarms.ts) calls after each step.
 * At each Runner run started from the main phase it judges the run on a copy of the board before it
 * (tests/helpers/walkJudge.ts judgeRun: the walk's line played in the engine, its end board compared field by field with
 * the walk's), so the replayed game itself is untouched; the replay's `same` check says if it ended as recorded.
 * Each judged run comes back as one hit: 'equal', or filed by the judge test's classes (FACT_GAPS) where one fits, else 'unfiled'.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type GameState, activePrompt, cardDef } from '../../src/core';
import { asSide } from '../../src/ai/pricing';
import { FACT_GAPS, judgeRun } from '../../tests/helpers/walkJudge';

export interface JudgeHit {
  turn: number;
  server: string;
  /** The engine's end of the run (breach, jack, out, flatline, stuck) */
  kind: string;
  /** Fields that differ, `field: walk -> engine`, and steps the translator could not play */
  diffs: string[];
  gaps: string[];
  /** 'equal' (the boards match), 'noise: <NOISE name>', the FACT_GAPS class that files a difference, else 'unfiled'; 'error' when the judge threw */
  filed: string;
  ice: string[];
}

const rig = (s: GameState) => [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources].map(c => cardDef(c).title);
const nums = (d: string) => d.split(': ').slice(1).join(': ').split(' -> ').map(x => JSON.parse(x) as unknown);
/** The engine ended at least as well off as the walk counted on every listed field (numbers or arrays of numbers) */
const noWorse = (d: string) => {
  const [w, e] = nums(d);
  const flat = (x: unknown) => (Array.isArray(x) ? (x as number[]) : [x as number]);
  return flat(e).every((n, i) => typeof n === 'number' && n >= (flat(w)[i] ?? 0));
};
/**
 * Differences R-D calls known noise (rd-answer-step0.md 3E, from r-d/r284/measure.md), checked before FACT_GAPS: the
 * walk's expected price of unrezzed ice (the replay's judge Corp never rezzes, so the engine keeps the money), hosted
 * reloads after success (Trickster Taka, Fencer Fueno), counters gained on access, and the translator's known gaps.
 */
const NOISE: { name: string; on: (s: GameState, server: string, diffs: string[], gaps: string[], trace: string[]) => boolean }[] = [
  // the judge's own translation (walkTranslate breakAction asks planOf again after each break, and a per-counter breaker
  // such as Revolver or Audrey v2 has no plan of the same spends left mid-encounter): a break already played on the ice,
  // then no action for the next one. Play breaks on (R-D 2026-12-10: 5 of 5 boards); a line that never broke stays unfiled
  { name: 'repeat break', on: (_s, _sv, _d, gaps, trace) => gaps.length > 0 && gaps.every(g => g.startsWith('no action for break on')) && trace.some(t => t.startsWith('{"type":"BREAK_SUBROUTINE"')) },
  { name: 'unrezzed ice price', on: (s, server, diffs, gaps) => !gaps.length && (s.corp.servers[server]?.ice ?? []).some(c => !c.isRezzed) && diffs.every(d => /^(pool|hosted|stealth): /.test(d) && noWorse(d)) },
  { name: 'hosted reload', on: (s, _sv, diffs, gaps) => !gaps.length && rig(s).some(t => t === 'Trickster Taka' || t === 'Fencer Fueno') && diffs.every(d => /^(pool|hosted): /.test(d) && noWorse(d)) },
  { name: 'access counters', on: (_s, _sv, diffs, gaps) => !gaps.length && diffs.every(d => /^(virus|power): /.test(d) && noWorse(d)) },
  { name: 'translator gap', on: (s, server, _diffs, gaps) => gaps.length > 0 && (s.corp.servers[server]?.ice ?? []).some(c => ['Ansel 2.0', 'Winchester', 'Logjam'].includes(cardDef(c).title)) },
];

/**
 * Boards for triage: SCAN_JUDGE_SAVE=<dir> SCAN_JUDGE_AT=<turn>:<server>[,...] writes, for each named run, the board
 * before it with the judge's result (T<turn>-<server>.json), and then what the game itself did with that run (how it
 * ended and the engine's log lines of it).
 */
const saveDir = process.env.SCAN_JUDGE_SAVE;
const saveAt = new Set((process.env.SCAN_JUDGE_AT ?? '').split(',').filter(Boolean));
let watching: { file: string; logFrom: number } | null = null;
const writeJson = (file: string, data: object) => writeFileSync(file, JSON.stringify(data));

const judge = (before: GameState, after: GameState): JudgeHit[] => {
  if (watching && before.activeRun && !after.activeRun) {
    const saved = JSON.parse(readFileSync(watching.file, 'utf8')) as object;
    const last = after.runsThisTurn[after.runsThisTurn.length - 1];
    writeJson(watching.file, { ...saved, game: { successful: last?.successful ?? null, log: after.log.slice(watching.logFrom).map(l => l.message) } });
    watching = null;
  }
  // a plain run action from the Runner's main phase (a run event's own prompt is not one the judge replays)
  const started = after.activeRun && !before.activeRun && after.activePlayer === 'runner' && after.runsThisTurn.length > before.runsThisTurn.length;
  if (!started || activePrompt(before)) return [];
  const server = after.activeRun!.server;
  const ice = (before.corp.servers[server]?.ice ?? []).map(c => `${cardDef(c).title}${c.isRezzed ? '' : '?'}`);
  try {
    const j = asSide('runner', () => judgeRun(structuredClone(before), server));
    if (!j.diffs.length && !j.gaps.length) return [{ turn: before.turnNumber, server, kind: j.actual.kind, diffs: [], gaps: [], filed: 'equal', ice }];
    if (saveDir && saveAt.has(`${before.turnNumber}:${server}`)) {
      const file = join(saveDir, `T${before.turnNumber}-${server}.json`);
      writeJson(file, { board: before, judged: { kind: j.actual.kind, diffs: j.diffs, gaps: j.gaps, line: j.asked.line, end: j.asked.end, trace: j.trace, log: j.log } });
      watching = { file, logFrom: before.log.length };
    }
    const noise = NOISE.find(n => n.on(before, server, j.diffs, j.gaps, j.trace))?.name;
    const filed = noise ? `noise: ${noise}` : (FACT_GAPS.find(f => f.on(before, server, j.asked.end?.labels ?? [], [...j.diffs, ...j.gaps]))?.name ?? 'unfiled');
    return [{ turn: before.turnNumber, server, kind: j.actual.kind, diffs: j.diffs, gaps: j.gaps, filed, ice }];
  } catch (e) {
    return [{ turn: before.turnNumber, server, kind: 'error', diffs: [String(e).slice(0, 160)], gaps: [], filed: 'error', ice }];
  }
};

(globalThis as { __scanJudge?: typeof judge }).__scanJudge = judge;
