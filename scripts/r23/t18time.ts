/* eslint-disable */
// R-23: the wall time of the recorded slow Corp decision (tests/fixtures/tag-loss-time/t18-corp.json, Retribution in HQ), one tree a process. TREE=srcor|src
import { readFileSync } from 'node:fs';
const A = await import(`${process.cwd()}/${process.env.TREE}/ai/index.ts`) as any; const s = readFileSync('tests/fixtures/tag-loss-time/t18-corp.json', 'utf8'); const ms: number[] = [];
for (let i = 0; i < Number(process.env.REPS ?? 3); i++) { const b = JSON.parse(s), t = performance.now(); A.createAgent('corp', 'normal').chooseAction(b); ms.push(Math.round(performance.now() - t)); }
console.log(process.env.TREE, ms.join(' '));
if ((globalThis as any).TC) for (const e of Object.entries((globalThis as any).TC).sort((a: any, b: any) => (b[1][1] ?? 0) - (a[1][1] ?? 0)).slice(0, 14)) console.log(JSON.stringify(e));
