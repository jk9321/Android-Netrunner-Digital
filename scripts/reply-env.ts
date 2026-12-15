/**
 * The batch reply settings (measurement; the ai-batch label sets them, .github/workflows/ai-batch.yml): REPLY_SAMPLES=n,
 * a uniform n samples on every line of the Corp's planner (REPLY.top null), or REPLY_POLICY=top<k>+<extra>, another
 * top(k, extra) budget (runnerReply.ts topBudget, REPLY.top; play's is top 3 + 3). Applied to the tree this script imports, the one
 * that plays the Corp under test: every Corp in corp-losses.ts, the new tree's Corp in head-to-head.ts (H2H=corp). The
 * Runner's look-ahead has no reply samples, so only the Corp's play changes. Play keeps REPLY's defaults. The workflow refuses these labels on any other script, so a switch is never set and silently
 * not read.
 */
import { REPLY, STAGE0, type Stage0Arm } from '../src/ai/runnerReply';

/** Tree search stage 0's arms built so far on this branch (runnerReply.ts STAGE0; the rest refuse until their commit). */
const STAGE0_ARMS: readonly Stage0Arm[] = ['S', 'W', 'T', 'D', 'O', 'O0', 'R'];

/** Sets REPLY from the environment; returns what it set ('' for nothing), also printed to stderr once. */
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
  // Tree search stage 0 (branch ai-tree-stage0 only; dies with it): STAGE0_MULT=n, the work target as a multiple of
  // today's look-ahead; STAGE0_ARM=x, what it buys (S by default)
  if (env.STAGE0_MULT || env.STAGE0_ARM) {
    const n = Number(env.STAGE0_MULT || 1);
    if (!Number.isInteger(n) || n < 1) throw new Error(`STAGE0_MULT=${env.STAGE0_MULT}: a whole number, 1 or more`);
    const arm = (env.STAGE0_ARM || 'S') as Stage0Arm;
    if (!STAGE0_ARMS.includes(arm)) throw new Error(`STAGE0_ARM=${env.STAGE0_ARM}: one of ${STAGE0_ARMS.join(', ')} on this tree`);
    if (env.REPLY_SAMPLES || env.REPLY_POLICY) throw new Error('STAGE0_* with REPLY_SAMPLES or REPLY_POLICY: stage 0 keeps today\'s schedule as its phase 1');
    STAGE0.mult = n;
    STAGE0.arm = arm;
    set.push(`mult=${n} arm=${arm}`);
  }
  // Branch ai-tree-teacher: STAGE0_R0=n (arm R's round 0 and the logger's negatives' deep deals), STAGE0_TOP=k (arm R's raced lines)
  for (const [key, field] of [['STAGE0_R0', 'r0'], ['STAGE0_TOP', 'top']] as const) {
    if (!env[key]) continue;
    const n = Number(env[key]);
    if (!Number.isInteger(n) || n < 1) throw new Error(`${key}=${env[key]}: a whole number, 1 or more`);
    STAGE0[field] = n;
    set.push(`${field}=${n}`);
  }
  const said = set.join(' ');
  if (said) console.error(`reply switches: ${said}`);
  return said;
}
