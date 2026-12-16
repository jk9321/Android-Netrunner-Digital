/**
 * Teacher net (N1) dataset: reads teacher logs (scripts/tree-teacher/log.ts output, gzip jsonl) and writes one row
 * per logged line: the encoded end board (src/ai/teacherNet/encode.ts) and its labels, for scripts/teacher-net/train.py.
 *
 *   npx vite-node scripts/teacher-net/features.ts -- OUT=/tmp/tn/data a.jsonl.gz b.jsonl.gz ...
 *
 * Writes OUT.x.f32 (rows x inputs, float32), OUT.rows.tsv (labels and keys per row), OUT.names.json (input names).
 * A game's lines follow its `game` line; a seed seen twice is kept once (top-ups re-run only missing seeds).
 */
import { createReadStream, createWriteStream, writeFileSync } from 'node:fs';
import { createGunzip } from 'node:zlib';
import { createInterface } from 'node:readline';
import { encodeLine, encodeSnapshot, TEACHER_NET_INPUTS, TEACHER_NET_LINE_INPUTS } from '../../src/ai/teacherNet/encode';
import type { Snapshot } from '../../src/ai/teacherNet/snapshot';
import { getCardDefinition } from '../../src/core';

/* eslint-disable @typescript-eslint/no-explicit-any */
const args = process.argv.slice(2).filter(a => a !== '--');
const OUT = (args.find(a => a.startsWith('OUT=')) ?? 'OUT=/tmp/tn/data').slice(4);
const files = args.filter(a => !a.startsWith('OUT='));

const mean = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : NaN);
const agendasInstalled = (b: Snapshot) => {
  let n = 0;
  for (const [id, sv] of Object.entries(b.corp.servers)) if (id !== 'hq' && id !== 'rd' && id !== 'archives') n += sv.root.filter(c => c[0] && typeOf(c[0]) === 'agenda').length;
  return n;
};
const hqAgendas = (b: Snapshot) => b.corp.hq.filter(c => c[0] && typeOf(c[0]) === 'agenda').length;
const typeOf = (code: string) => getCardDefinition(code).type_code;

const xs = createWriteStream(`${OUT}.x.f32`);
const rows = createWriteStream(`${OUT}.rows.tsv`);
rows.write(['seed', 'dec', 'line', 'turn', 'corp', 'runner', 'runnerPlanner', 'winner', 'pickable', 'negative', 'picked', 'one', 'oneN', 't', 'tN', 'tA', 'tB', 'tSE', 't4', 'tN4', 'tA4', 'tB4', 'tSE4', 'installsAgenda', 'hqAgenda', 'capped'].join('\t') + '\n');
const seen = new Set<number>();
let games = 0, decisions = 0, nrows = 0, dup = 0;

for (const f of files) {
  const rl = createInterface({ input: createReadStream(f).pipe(createGunzip()), crlfDelay: Infinity });
  let game: any = null;
  let skip = false;
  for await (const l of rl) {
    if (!l) continue;
    const o = JSON.parse(l);
    if (o.kind === 'game') {
      skip = seen.has(o.seed);
      if (skip) dup++;
      else {
        seen.add(o.seed);
        games++;
      }
      game = o;
      continue;
    }
    if (o.kind !== 'decision' || skip || !game) continue;
    decisions++;
    const rootAg = agendasInstalled(o.root);
    o.lines.forEach((x: any, i: number) => {
      if (!x.teacher || !x.end) return;
      const v: number[] = x.teacher.values;
      const tA = mean(v.filter((_, j) => j % 2 === 0)), tB = mean(v.filter((_, j) => j % 2 === 1));
      const sd = Math.sqrt(v.reduce((s, y) => s + (y - x.teacher.mean) ** 2, 0) / Math.max(1, v.length - 1));
      // Teacher deals 4 and up only: phase 1 (the 1x estimate `one`) plays deals 0-3 of the same seeds (red team S1)
      const v4 = v.slice(4);
      const m4 = mean(v4);
      const sd4 = Math.sqrt(v4.reduce((s, y) => s + (y - m4) ** 2, 0) / Math.max(1, v4.length - 1));
      const enc = [...encodeSnapshot(x.end), ...encodeLine([x.first, ...(x.line ?? [])])];
      xs.write(Buffer.from(new Float32Array(enc).buffer));
      rows.write([game.seed, `${game.seed}:${o.i}`, i, o.turn, game.corp, game.runner, game.runnerPlanner ? 1 : 0, game.winner, x.pickable ? 1 : 0, x.negative ? 1 : 0, x.picked ? 1 : 0,
        x.one?.mean ?? '', x.one?.n ?? 0, x.teacher.mean, v.length, tA, tB, sd / Math.sqrt(v.length),
        v4.length ? m4 : '', v4.length, mean(v4.filter((_, j) => j % 2 === 0)), mean(v4.filter((_, j) => j % 2 === 1)), v4.length ? sd4 / Math.sqrt(v4.length) : '',
        agendasInstalled(x.end) > rootAg ? 1 : 0, hqAgendas(x.end) > 0 ? 1 : 0, o.capped ? 1 : 0].join('\t') + '\n');
      nrows++;
    });
  }
}
await new Promise(r => xs.end(r));
await new Promise(r => rows.end(r));
writeFileSync(`${OUT}.names.json`, JSON.stringify([...TEACHER_NET_INPUTS, ...TEACHER_NET_LINE_INPUTS]));
console.log(JSON.stringify({ games, dupGames: dup, decisions, rows: nrows, inputs: TEACHER_NET_INPUTS.length + TEACHER_NET_LINE_INPUTS.length }));
