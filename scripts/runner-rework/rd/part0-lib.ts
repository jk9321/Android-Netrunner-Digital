/**
 * R-D Part 0 (plan r-d/plan-draft.md section 5, Part 0): the scratch tree its traces read. Measurement only: no file under
 * src/ changes. A copy of this checkout's src with text patches that change nothing while `globalThis.__RD0` is unset
 * (each patch must match exactly once):
 *   runs.ts       serverWorth's unseen-card agenda odds: __RD0.odds = { hq, rd } replaces agendaOdds' odds on that server
 *                 (R-199 re-ask (a): the recorded self-play rate, R-41)
 *   walkWorth.ts  endParts' money part: __RD0.flat prices each credit the line spends at a flat 1 (re-ask (b))
 *                 outsidePrice: __RD0.noKeep keeps nothing back for unknown ice ahead (re-ask (c): its credits 0)
 * Imported from the copy only, so the trace never mixes the repo's modules with the copy's.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

type Patch = [file: string, from: string, to: string];
const G = '(globalThis as any).__RD0';

export const PATCHES: Patch[] = [
  ['ai/runs.ts', '  const { odds } = agendaOdds(state);\n', `  const { odds: odds0 } = agendaOdds(state);\n  const odds = ${G}?.odds && (serverId === 'hq' || serverId === 'rd') ? ${G}.odds[serverId] : odds0;\n`],
  [
    'ai/runner/walkWorth.ts',
    '  const money = spent >= 0 ? spendCost(state, spent)',
    `  const money = ${G}?.flat ? spent : spent >= 0 ? spendCost(state, spent)`,
  ],
  ['ai/runner/walkWorth.ts', '      out.waste += paidOutside * (spare < 2 ? 0.5 : spare < 4 ? 0.25 : 0.1);\n    }\n  }\n  return out;', `      out.waste += paidOutside * (spare < 2 ? 0.5 : spare < 4 ? 0.25 : 0.1);\n    }\n  }\n  if (${G}?.noKeep) out.credits = 0;\n  return out;`],
];

export function makeTree(dir: string, from = 'src'): string {
  const root = resolve(dir);
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  cpSync(from, join(root, 'src'), { recursive: true });
  for (const [f, was, to] of PATCHES) {
    const path = join(root, 'src', f);
    const text = readFileSync(path, 'utf8');
    if (text.split(was).length !== 2) throw new Error(`a patch does not match once in ${f}: ${was.slice(0, 70)}`);
    writeFileSync(path, text.replace(was, to));
  }
  return root;
}

export async function loadTree(dir: string): Promise<Record<string, any>> {
  const m = (p: string) => import(/* @vite-ignore */ join(dir, 'src', p));
  const out: Record<string, any> = {};
  // One at a time: vite-node never settles concurrent imports of one circular graph
  for (const [k, p] of [
    ['ai', 'ai/index.ts'],
    ['core', 'core/index.ts'],
    ['pricing', 'ai/pricing.ts'],
    ['handValues', 'ai/handValues.ts'],
    ['runs', 'ai/runs.ts'],
    ['runLine', 'ai/runner/runLine.ts'],
    ['walkView', 'ai/runner/walkView.ts'],
    ['walkWorth', 'ai/runner/walkWorth.ts'],
    ['inRun', 'ai/runner/inRun.ts'],
    ['traversal', 'ai/walk/traversal.ts'],
    ['planner', 'ai/turnPlanner.ts'],
    ['effectValues', 'ai/effectValues.ts'],
    ['evaluate', 'ai/evaluate.ts'],
    ['decks', 'data/decks.ts'],
  ] as const)
    out[k] = await m(p);
  return out;
}

export const r2 = (x: number) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : String(x));
