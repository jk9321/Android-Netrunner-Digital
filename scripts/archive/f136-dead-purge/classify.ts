/**
 * F136 phase A (ai-script): a1-breakdown.ts --rescore --lines on one played dead purge per shard, so each one's
 * candidates are rescored with 8 reply samples (and over every card a one-card draw could have been) beside the
 * hand-built purge and credit x3 lines. ARGS: the cases, comma-separated, as pool:seed:nth (nth: which dead purge of
 * the game). Shard k runs case k; shards past the list do nothing.
 *   SHARD=0/64 npx vite-node scripts/archive/f136-dead-purge/classify.ts -- g1:1001:1,nrdb:1461:2
 */
import { spawnSync } from 'node:child_process';

const cases = (process.argv.slice(2).find(a => a.includes(':')) ?? '').split(',').filter(Boolean);
const [shard] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const one = cases[shard];
if (one) {
  const [pool, seed, nth] = one.split(':');
  const out = spawnSync('npx', ['vite-node', 'scripts/archive/f136-dead-purge/a1-breakdown.ts', '--rescore', '--lines'], {
    env: { ...process.env, DEAL: `${pool}:${seed}`, NTH: nth ?? '1', LOGLEN: '1500' },
    encoding: 'utf8',
    maxBuffer: 1 << 28,
  });
  process.stdout.write(`CASE ${one}\n${out.stdout}`);
  if (out.status !== 0) process.stderr.write(out.stderr.slice(-2000));
}
