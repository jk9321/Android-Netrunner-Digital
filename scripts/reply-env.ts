/**
 * The batch reply settings (measurement; the ai-batch label sets them, .github/workflows/ai-batch.yml): REPLY_SAMPLES=n,
 * a uniform n samples on every line of the Corp's planner (REPLY.top null), or REPLY_POLICY=top<k>+<extra>, another
 * top(k, extra) budget (runnerReply.ts topBudget, REPLY.top; play's is top 3 + 3). Applied to the tree this script imports, the one
 * that plays the Corp under test: every Corp in corp-losses.ts, the new tree's Corp in head-to-head.ts (H2H=corp). The
 * Runner's look-ahead has no reply samples, so only the Corp's play changes. PLANNER_K=n sets the Corp planner's
 * candidate count (turnPlanner.ts PLANNER.candidates.corp, its intake's K; level-up 4a root widening), the Runner's kept. Play keeps REPLY's defaults. The workflow refuses these labels on any other script, so a switch is never set and silently
 * not read.
 */
import { REPLY } from '../src/ai/runnerReply';
import { PLANNER } from '../src/ai/turnPlanner';

/** Sets REPLY and the Corp's PLANNER.candidates from the environment; returns what it set ('' for nothing), also printed to stderr once. */
export function applyReplyEnv(env: NodeJS.ProcessEnv = process.env): string {
  const set: string[] = [];
  if (env.REPLY_SAMPLES) {
    const n = Number(env.REPLY_SAMPLES);
    if (!Number.isInteger(n) || n < 1) throw new Error(`REPLY_SAMPLES=${env.REPLY_SAMPLES}: a whole number of samples, 1 or more`);
    REPLY.samples = n;
    REPLY.top = null;
    set.push(`samples=${n}`);
  }
  if (env.REPLY_POLICY) {
    const m = /^top(\d+)\+(\d+)$/.exec(env.REPLY_POLICY);
    if (!m || Number(m[1]) < 1 || Number(m[2]) < 1) throw new Error(`REPLY_POLICY=${env.REPLY_POLICY}: top<k>+<extra>, both 1 or more (e.g. top3+1)`);
    if (env.REPLY_SAMPLES) throw new Error('REPLY_POLICY and REPLY_SAMPLES together: the policy sets its own samples');
    REPLY.top = { k: Number(m[1]), extra: Number(m[2]) };
    set.push(`policy=${env.REPLY_POLICY}`);
  }
  if (env.PLANNER_K) {
    const k = Number(env.PLANNER_K);
    if (!Number.isInteger(k) || k < 1) throw new Error(`PLANNER_K=${env.PLANNER_K}: a whole number of Corp candidates, 1 or more`);
    PLANNER.candidates.corp = k;
    set.push(`k=${k}`);
  }
  const said = set.join(' ');
  if (said) console.error(`reply switches: ${said}`);
  return said;
}
