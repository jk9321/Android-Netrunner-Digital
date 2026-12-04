/**
 * F127 phase A, one board read (local): the Runner's evaluate split into its parts on a dumped board (trace.ts DUMP=1),
 * before and after a draw and a tag removal, in the asking tree built by trace.ts (TREE=<its A dir>).
 *   npx vite-node scripts/archive/f127-tag-carry/parts.ts -- TREE=node_modules/.cache/f127-m3/0/A BOARD=kept-1251-T14.json
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

for (const kv of process.argv.slice(2).filter(x => x.includes('='))) {
  const i = kv.indexOf('=');
  process.env[kv.slice(0, i)] = kv.slice(i + 1);
}
const r2 = (x: number) => Math.round(x * 100) / 100;
async function main() {
  const A: any = await import(/* @vite-ignore */ join(resolve(process.env.TREE!), '__f127.ts'));
  const { runner: board } = JSON.parse(readFileSync(process.env.BOARD!, 'utf8'));
  const parts = (s: any) =>
    A.pricing.asSide('runner', () =>
      A.hv.inDecision(s, 'runner', () => {
        const o: any = { evaluate: r2(A.ev.evaluate(s, 'runner')), tags: r2(A.ev.tagsWorth(s, 'runner')), tagTaken: r2(A.ev.tagTaken?.(s) ?? NaN), tagRemoved: s.runner.tags > 0 ? r2(A.ev.tagRemoved?.(s) ?? NaN) : null, rig: r2(A.ev.runnerRigValue(s)), handClicks: r2(A.ev.handAndClicks(s, 'runner', 'runner')), credits: s.runner.credits, clicks: s.runner.clicks };
        const all = A.ev.runnerRigValue(s);
        for (const k of ['programs', 'hardware', 'resources'])
          for (const c of s.runner.rig[k]) {
            const less = { ...s, runner: { ...s.runner, rig: { ...s.runner.rig, [k]: s.runner.rig[k].filter((x: any) => x !== c) } } };
            o[`card ${A.core.cardDef(c).title}${c.counters && Object.keys(c.counters).length ? ' ' + JSON.stringify(c.counters) : ''}`] = r2(all - A.ev.runnerRigValue(less));
          }
        return o;
      }),
    );
  const before = structuredClone(board);
  const legal = A.core.getLegalActions(before, 'runner');
  const rows: Record<string, any> = { before: parts(structuredClone(board)) };
  for (const type of (process.env.ACTIONS ?? 'DRAW_CARD,REMOVE_TAG').split(',')) {
    const a = legal.find((x: any) => x.type === type);
    if (!a) continue;
    const after = A.prompts.simulate(structuredClone(board), a);
    rows[type] = after ? parts(after) : null;
  }
  const keys = [...new Set(Object.values(rows).flatMap((r: any) => Object.keys(r ?? {})))];
  for (const k of keys) console.log(`${k.padEnd(48)} ${Object.values(rows).map((r: any) => String(r?.[k] ?? '-').padStart(9)).join(' ')}`);
}
main().catch(e => {
  console.error(e);
  process.exit(1);
});
