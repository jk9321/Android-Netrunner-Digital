/**
 * Value net (V1) dataset: one row per board with the game's result, from the teacher logs (scripts/tree-teacher/log.ts).
 * Boards: each searched decision's root (kind root, on the game's path), and every logged line's end board (kind line;
 * on the path when it is the picked line and the played first move). Trained on path boards only; line rows are scored
 * for the pick checks (they join scripts/teacher-net/features.ts rows by dec + line).
 *
 *   npx vite-node scripts/teacher-net/value-features.ts -- OUT=/tmp/tv/data a.jsonl.gz b.jsonl.gz ...
 *
 * Writes OUT.x.f32 (rows x inputs, float32), OUT.rows.tsv, OUT.names.json.
 */
import { createReadStream, createWriteStream, writeFileSync } from 'node:fs';
import { createGunzip } from 'node:zlib';
import { createInterface } from 'node:readline';
import { encodeSnapshot, TEACHER_NET_INPUTS } from '../../src/ai/teacherNet/encode';
import type { Snapshot } from '../../src/ai/teacherNet/snapshot';
import { getCardDefinition } from '../../src/core';

/* eslint-disable @typescript-eslint/no-explicit-any */
const args = process.argv.slice(2).filter(a => a !== '--');
const OUT = (args.find(a => a.startsWith('OUT=')) ?? 'OUT=/tmp/tv/data').slice(4);
const files = args.filter(a => !a.startsWith('OUT='));

const isAgenda = (c: unknown) => Array.isArray(c) && typeof c[0] === 'string' && c[0] !== '' && getCardDefinition(c[0]).type_code === 'agenda';
const count = (cs: unknown[] | undefined) => (cs ?? []).filter(isAgenda).length;
/** Agendas the Corp has drawn so far: in HQ, installed, scored, stolen, in Archives (the luck the hold choice sits on) */
const drawn = (b: Snapshot) => {
  const corp = b.corp as any;
  const installed = Object.values(corp.servers as Record<string, { root: unknown[] }>).reduce((s, sv) => s + count(sv.root), 0);
  return { hq: count(corp.hq), drawn: count(corp.hq) + installed + count(corp.scored) + count((b.runner as any).scored) + count(corp.archivesUp) + count(corp.archivesDown) };
};
const EXTRA = ['v_hqAgendas', 'v_agendasDrawn'];

const xs = createWriteStream(`${OUT}.x.f32`);
const rows = createWriteStream(`${OUT}.rows.tsv`);
rows.write(['seed', 'dec', 'line', 'kind', 'path', 'turn', 'corp', 'runner', 'runnerPlanner', 'win', 'hq', 'drawn', 'cScore', 'rScore', 'credits', 'rd'].join('\t') + '\n');
const seen = new Set<number>();
let games = 0, n = 0;
const emit = (game: any, dec: string, line: number, kind: string, path: number, turn: number, b: Snapshot) => {
  const d = drawn(b);
  xs.write(Buffer.from(new Float32Array([...encodeSnapshot(b), d.hq, d.drawn]).buffer));
  rows.write([game.seed, dec, line, kind, path, turn, game.corp, game.runner, game.runnerPlanner ? 1 : 0, game.winner === 'corp' ? 1 : 0, d.hq, d.drawn, b.corp.score, b.runner.score, b.corp.credits, (b.corp as any).rd].join('\t') + '\n');
  n++;
};
for (const f of files) {
  const rl = createInterface({ input: createReadStream(f).pipe(createGunzip()), crlfDelay: Infinity });
  let game: any = null;
  let skip = false;
  for await (const l of rl) {
    if (!l) continue;
    const o = JSON.parse(l);
    if (o.kind === 'game') {
      skip = seen.has(o.seed) || !!o.error;
      if (!skip) { seen.add(o.seed); games++; }
      game = o;
      continue;
    }
    if (o.kind !== 'decision' || skip || !game) continue;
    const dec = `${game.seed}:${o.i}`;
    emit(game, dec, -1, 'root', 1, o.turn, o.root);
    const played = JSON.stringify(o.played);
    o.lines.forEach((x: any, i: number) => {
      if (!x.end) return;
      emit(game, dec, i, 'line', x.picked && JSON.stringify(x.first) === played ? 1 : 0, o.turn, x.end);
    });
  }
}
await new Promise(r => xs.end(r));
await new Promise(r => rows.end(r));
writeFileSync(`${OUT}.names.json`, JSON.stringify([...TEACHER_NET_INPUTS, ...EXTRA]));
console.log(JSON.stringify({ games, rows: n, inputs: TEACHER_NET_INPUTS.length + EXTRA.length }));
