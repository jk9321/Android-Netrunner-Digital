/**
 * Untangle U-M step 0, the seam table's pins (brief u-mirror-count.md rev 0: "every pin that would turn red when it is
 * deleted"): the whole unit suite run once with each deletion arm (umirror-arms.ts ITEMS) applied to a scratch copy of the
 * repo, and once with none (`ctl`: what fails on the base already). A test that fails under an arm and not under ctl
 * turns red when that rule is deleted (an `it.fails` pin that starts to pass counts: vitest fails it). Measurement only:
 * the repo's own files are not touched.
 *
 * Shard k runs the arms whose index (ctl first, then ITEMS in order) is k mod the shard count.
 *   SHARD=0/64 npx vite-node scripts/archive/untangle/umirror-pins.ts -- [ARMS=ctl,B0] [FILES=tests/a.test.ts,...]
 * Each arm prints one line: {arm, failed: [file > test name], total, ms}.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { applyPatches, readArgs } from '../../untangle/trees';
import { ITEMS } from '../../untangle/umirror-arms';

readArgs();
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const ALL = ['ctl', ...Object.keys(ITEMS)];
const WANT = (process.env.ARMS ?? ALL.join(',')).split(',').filter(Boolean);
const FILES = (process.env.FILES ?? '').split(',').filter(Boolean);
const mine = ALL.filter((n, i) => WANT.includes(n) && i % shards === shard);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/umirror-pins', String(shard));
const SKIP = new Set(['node_modules', '.git', 'dist', '.quiet', 'test-results', 'playwright-report']);

for (const arm of mine) {
  const t0 = Date.now();
  const dir = join(root, arm);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  for (const e of readdirSync('.')) if (!SKIP.has(e)) cpSync(e, join(dir, e), { recursive: true });
  symlinkSync(resolve('node_modules'), join(dir, 'node_modules'));
  if (arm !== 'ctl') applyPatches(dir, ITEMS[arm].arm, `arm ${arm}`);
  const out = join(dir, 'vitest.json');
  try {
    execFileSync(resolve('node_modules/.bin/vitest'), ['run', '--reporter=json', `--outputFile=${out}`, '--maxWorkers=1', ...FILES], { cwd: dir, stdio: 'ignore', timeout: 100 * 60000 });
  } catch {
    // failures exit non-zero; the json says which
  }
  if (!existsSync(out)) {
    console.log(JSON.stringify({ arm, error: 'no vitest output', ms: Date.now() - t0 }));
    continue;
  }
  const r = JSON.parse(readFileSync(out, 'utf8'));
  const failed: string[] = [];
  for (const f of r.testResults ?? []) {
    const file = String(f.name).replace(dir + '/', '');
    if (f.status === 'failed' && !(f.assertionResults ?? []).some((a: { status: string }) => a.status === 'failed')) failed.push(`${file} > (file failed: ${String(f.message ?? '').slice(0, 200)})`);
    for (const a of f.assertionResults ?? []) if (a.status === 'failed') failed.push(`${file} > ${a.fullName}`);
  }
  console.log(JSON.stringify({ arm, failed, total: r.numTotalTests, ms: Date.now() - t0 }));
  rmSync(dir, { recursive: true, force: true });
}
console.log(JSON.stringify({ kind: 'done', shard, arms: mine }));
