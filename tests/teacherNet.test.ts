/**
 * Teacher net N1 parity (NETCHECK): the play-side walker (src/ai/teacherNet/net.ts) gives the trainer's prediction
 * (scripts/teacher-net/train.py --export) on stored rows of 20 decisions (fixtures/teacherNet-check.json, written with
 * the weights).
 */
import { describe, expect, it } from 'vitest';
import { teacherNetScores } from '../src/ai/teacherNet/net';
import check from './fixtures/teacherNet-check.json';

describe('teacher net', () => {
  it('reproduces the trainer on stored decisions', () => {
    let n = 0;
    for (const dec of (check as { decisions: { rows: { x: number[]; one: number; oneN: number; pred: number }[] }[] }).decisions) {
      const got = teacherNetScores(dec.rows.map(r => ({ x: r.x, one: r.one, oneN: r.oneN })));
      dec.rows.forEach((r, i) => expect(got[i]).toBeCloseTo(r.pred, 6));
      n += dec.rows.length;
    }
    expect(n).toBeGreaterThan(20);
  });
});
