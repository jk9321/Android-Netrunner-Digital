/**
 * R-464 step C: the built search (src/ai/runner/stealLine.ts) on part B's saved boards (partb.ts boards=1), against the
 * line the test script found there.
 *   CAP=6000 bun scripts/r464/replay.ts <boards.jsonl> <k/n> <out.jsonl>
 */
import { appendFileSync, readFileSync } from 'node:fs';
import type { GameState } from '../../src/core';
import { createAgent } from '../../src/ai';
import { withDiagnostics } from '../../src/ai/diagnostics';
import { STEAL } from '../../src/ai/runner/stealLine';
import { tuning } from '../../src/ai/synergy';
import { show } from './steal';

const [file, shard, out] = process.argv.slice(2);
const [k, of] = shard.split('/').map(Number);
if (process.env.CAP) STEAL.workCap = Number(process.env.CAP);
tuning.plan.stealLine = true;
readFileSync(file, 'utf8').trim().split('\n').forEach((l, i) => {
  if (i % of !== k) return;
  const b = JSON.parse(l) as { seed: number; corp: string; runner: string; why: string[]; row: { turn: number; to?: string; text?: string[]; ms: number }; state: GameState };
  let got: object = { asked: false };
  withDiagnostics(d => {
    d.onSteal = (line, work, capped, ms) => (got = { asked: true, to: line?.target, text: line?.plays.map(a => show(b.state, a)), work: Math.round(work), capped, ms: Math.round(ms) });
    createAgent('runner', 'normal').chooseAction(b.state);
  });
  appendFileSync(out, JSON.stringify({ seed: b.seed, turn: b.row.turn, corp: b.corp, runner: b.runner, why: b.why, was: { to: b.row.to, text: b.row.text, ms: Math.round(b.row.ms) }, ...got }) + '\n');
});
