/**
 * The batch reply settings (measurement; the ai-batch label sets them, .github/workflows/ai-batch.yml): REPLY_SAMPLES=n,
 * a uniform n samples on every line of the Corp's planner (REPLY.top null), or REPLY_POLICY=top<k>+<extra>, another
 * top(k, extra) budget (runnerReply.ts topBudget, REPLY.top; play's is top 3 + 3). Applied to the tree this script imports, the one
 * that plays the Corp under test: every Corp in corp-losses.ts, the new tree's Corp in head-to-head.ts (H2H=corp).
 * RUNNER_REPLY=top<k>x<samples> (with RUNNER_REPLY_CAP=<work units>, default none) sets REPLY.runner, the Runner's
 * sampled Corp reply (level-up 4b, runnerReply.ts leafTop): head-to-head.ts with H2H=runner only, so only the new tree's
 * Runner changes. Play keeps REPLY's defaults. The workflow refuses these labels on any other script, so a switch is
 * never set and silently not read. The switches die when Jeff picks a policy or drops it.
 */
import { REPLY } from '../src/ai/runnerReply';

/** Sets REPLY from the environment; returns what it set ('' for nothing), also printed to stderr once. */
export function applyReplyEnv(env: NodeJS.ProcessEnv = process.env, script: 'head-to-head' | 'corp-losses' = 'head-to-head'): string {
  const set: string[] = [];
  if (env.RUNNER_REPLY) {
    const m = /^top(\d+)x(\d+)$/.exec(env.RUNNER_REPLY);
    if (!m || Number(m[1]) < 2 || Number(m[2]) < 1) throw new Error(`RUNNER_REPLY=${env.RUNNER_REPLY}: top<k>x<samples>, k 2 or more (top 1 is today's pick), samples 1 or more (e.g. top2x1)`);
    if (script !== 'head-to-head' || env.H2H !== 'runner') throw new Error(`RUNNER_REPLY is read by head-to-head with H2H=runner only (here ${script}, H2H=${env.H2H ?? ''})`);
    const cap = env.RUNNER_REPLY_CAP ? Number(env.RUNNER_REPLY_CAP) : Infinity;
    if (!(cap > 0)) throw new Error(`RUNNER_REPLY_CAP=${env.RUNNER_REPLY_CAP}: work units, more than 0`);
    REPLY.runner = { k: Number(m[1]), samples: Number(m[2]), cap };
    set.push(`runner-reply=${env.RUNNER_REPLY}${Number.isFinite(cap) ? ` runner-cap=${cap}` : ''}`);
  } else if (env.RUNNER_REPLY_CAP) throw new Error('RUNNER_REPLY_CAP without RUNNER_REPLY');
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
  const said = set.join(' ');
  if (said) console.error(`reply switches: ${said}`);
  return said;
}
