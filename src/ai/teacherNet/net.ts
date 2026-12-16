/**
 * Teacher net N1 in play (plan.teacherNet; teacher-run/net-step0.md): LightGBM trees fit by scripts/teacher-net/train.py
 * on the DP16 teacher's line values, walked here. Inputs are built exactly as train.py builds them, per decision over its
 * replied pickable lines: each line's encoded end board and line (encode.ts) and its one-turn reply mean, centred on the
 * decision; then the decision's mean board (context), the line's reply sample count, its rank by reply mean and the
 * line count. The output is the line's centred teacher value: only the order inside the decision is used.
 */
import weights from './weights.json';

export interface TeacherNetLine {
  /** encodeSnapshot(end) followed by encodeLine(actions). */
  x: number[];
  /** The line's one-turn reply mean (without its bonus) and sample count. */
  one: number;
  oneN: number;
}

type Tree = { f: number[]; t: number[]; l: number[]; r: number[]; v: number[]; leafOnly: boolean };
const TREES = (weights as unknown as { trees: Tree[] }).trees;
const INPUTS = (weights as unknown as { inputs: string[] }).inputs;

function walk(tree: Tree, z: number[]): number {
  if (tree.leafOnly) return tree.v[0];
  let n = 0;
  for (;;) {
    const next = z[tree.f[n]] <= tree.t[n] ? tree.l[n] : tree.r[n];
    if (next < 0) return tree.v[-next - 1];
    n = next;
  }
}

/** The net's value of each line of one decision (2 or more lines), in their order. */
export function teacherNetScores(lines: readonly TeacherNetLine[]): number[] {
  const k = lines.length;
  const d = lines[0].x.length;
  const mean = new Array<number>(d).fill(0);
  let oneMean = 0;
  // Summed in line order, then divided (train.py dmean), so the inputs match the trainer's to the last bit
  for (const l of lines) {
    for (let j = 0; j < d; j++) mean[j] += l.x[j];
    oneMean += l.one;
  }
  for (let j = 0; j < d; j++) mean[j] /= k;
  oneMean /= k;
  // Rank by reply mean, highest 0 (ties: the earlier line first, as train.py's stable sort)
  const order = lines.map((_, i) => i).sort((a, b) => lines[b].one - lines[a].one || a - b);
  const rank = new Array<number>(k);
  order.forEach((i, r) => (rank[i] = r));
  return lines.map((l, i) => {
    const z = [...l.x.map((x, j) => x - mean[j]), l.one - oneMean, ...mean, l.oneN, rank[i], k];
    if (z.length !== INPUTS.length) throw new Error(`teacher net: ${z.length} inputs, weights expect ${INPUTS.length}`);
    let s = 0;
    for (const t of TREES) s += walk(t, z);
    return s;
  });
}
