/**
 * Card art cache upkeep (worker/cardArt.ts, R2 bucket netrunner-card-art; RULE-SET-ART-CACHE).
 *
 *   npx vite-node scripts/card-art-cache.ts -- warm  [--site URL]
 *     Requests every image code the game can show through the site's art route, so each one
 *     not yet cached is copied from NetrunnerDB into R2. Reports how many were already cached.
 *   npx vite-node scripts/card-art-cache.ts -- check [--site URL] [--fix]
 *     Compares every cached image with NetrunnerDB's current one (bytes). With --fix, rewrites
 *     the ones that differ with `wrangler r2 object put` (needs CLOUDFLARE_API_TOKEN and
 *     CLOUDFLARE_ACCOUNT_ID with R2 edit rights; the Card art workflow has them).
 *
 * The default site is production; main and beta share the one bucket.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { allImageCodes } from '../src/data/cards';
import { NRDB_ART, artKey } from '../worker/cardArt';

const BUCKET = 'netrunner-card-art';
const args = process.argv.slice(2).filter(a => a !== '--');
const mode = args[0];
const site = (args.includes('--site') ? args[args.indexOf('--site') + 1] : 'https://android-netrunner-digital.jk9321.workers.dev').replace(/\/$/, '');
const fix = args.includes('--fix');

async function fetchBytes(url: string, tries = 3): Promise<{ status: number; source: string | null; bytes: Buffer | null }> {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(url);
      const ok = res.ok && (res.headers.get('Content-Type') ?? '').startsWith('image/');
      return { status: res.status, source: res.headers.get('X-Art-Source'), bytes: ok ? Buffer.from(await res.arrayBuffer()) : null };
    } catch (e) {
      if (i >= tries) return { status: 0, source: String(e), bytes: null };
      await new Promise(r => setTimeout(r, 1000 * i));
    }
  }
}

async function eachCode<T>(codes: string[], work: (code: string) => Promise<T>, parallel = 8): Promise<Map<string, T>> {
  const out = new Map<string, T>();
  let next = 0;
  await Promise.all(Array.from({ length: parallel }, async () => {
    while (next < codes.length) {
      const code = codes[next++];
      out.set(code, await work(code));
    }
  }));
  return out;
}

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

async function main() {
  const codes = allImageCodes();
  if (mode === 'warm') {
    const results = await eachCode(codes, code => fetchBytes(`${site}/api/art/${code}.jpg`));
    const failed = [...results].filter(([, r]) => !r.bytes);
    const fromR2 = [...results.values()].filter(r => r.source === 'r2').length;
    const bytes = [...results.values()].reduce((n, r) => n + (r.bytes?.length ?? 0), 0);
    console.log(`${codes.length} images via ${site}: ${fromR2} already cached, ${codes.length - fromR2 - failed.length} newly cached, ${failed.length} failed; ${(bytes / 1e6).toFixed(1)} MB in all`);
    for (const [code, r] of failed) console.log(`FAILED ${code}: status ${r.status} ${r.source ?? ''}`);
    process.exit(failed.length ? 1 : 0);
  }
  if (mode === 'check') {
    const changed: string[] = [];
    const problems: string[] = [];
    const dir = mkdtempSync(path.join(tmpdir(), 'card-art-'));
    await eachCode(codes, async code => {
      const [ours, nrdb] = await Promise.all([fetchBytes(`${site}/api/art/${code}.jpg`), fetchBytes(`${NRDB_ART}/${code}.jpg`)]);
      if (!nrdb.bytes) return problems.push(`${code}: NetrunnerDB status ${nrdb.status}`);
      if (!ours.bytes) return problems.push(`${code}: site status ${ours.status}`);
      if (sha(ours.bytes) === sha(nrdb.bytes)) return;
      changed.push(code);
      writeFileSync(path.join(dir, `${code}.jpg`), nrdb.bytes);
    });
    console.log(`${codes.length} images checked: ${changed.length} differ from NetrunnerDB, ${problems.length} could not be checked`);
    for (const p of problems) console.log(`PROBLEM ${p}`);
    for (const code of changed) {
      console.log(`${fix ? 'REFRESH' : 'DIFFERS'} ${code}`);
      if (fix) {
        execFileSync('npx', ['--yes', 'wrangler@4.155.0', 'r2', 'object', 'put', `${BUCKET}/${artKey(code)}`, '--file', path.join(dir, `${code}.jpg`), '--content-type', 'image/jpeg', '--remote'], { stdio: 'inherit' });
      }
    }
    process.exit(problems.length || (changed.length && !fix) ? 1 : 0);
  }
  console.log('Usage: card-art-cache.ts warm|check [--site URL] [--fix]');
  process.exit(2);
}

void main();
