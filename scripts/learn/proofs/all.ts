/**
 * Learned round 1 part 1: proofs 3, 4 and 6 and the time bar in one ai-script run (one run in the queue instead of three): piece k of
 * split 256 runs
 *   k 0-47     audit.ts, deal k of 48 (proof 3: 24 deals with the Runner tuned, 24 with the Corp)
 *   k 48-67    order.ts, process k - 48 of 20 (proof 4)
 *   k 68-117   cold.ts, decision k - 68 of 50 (proof 6)
 *   k 118-245  time.ts, deal k - 118 of 128 (the time bar: play and training mode on the same runner)
 *   k 246-255  nothing
 * Each script's rows carry their own `kind`; sum.mjs audit|order|cold reads the same out directory.
 *
 *   ai-script: script learn/proofs/all, split 256
 */
import { shardOf } from './common';

const [k, n] = shardOf();
if (n !== 256) throw new Error('all.ts: split 256');
const sub = (i: number, of: number, args: string[] = []) => {
  process.env.SHARD = `${i}/${of}`;
  process.argv = [process.argv[0], process.argv[1], ...args];
};
if (k < 48) {
  sub(k, 48, ['48']);
  await import('./audit');
} else if (k < 68) {
  sub(k - 48, 20);
  await import('./order');
} else if (k < 118) {
  sub(k - 68, 50);
  await import('./cold');
} else if (k < 246) {
  sub(k - 118, 128);
  await import('./time');
}
process.exit(0);
