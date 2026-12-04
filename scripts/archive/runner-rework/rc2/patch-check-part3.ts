/**
 * R-C2 Part 3's last merge (script retirement): do the scratch trees of the scripts Part 3's deletions touched still patch
 * this checkout's src? Each list's patches are applied in order to in-memory copies of the files they touch (as each
 * script's own makeTree does); every patch that does not match exactly once is listed. Nothing is written.
 *
 *   npx vite-node scripts/archive/runner-rework/rc2/patch-check-part3.ts
 *
 * Exit 1 when any patch misses outside STALE. trash-floor-hooks FLOOR is a base-tree list (its line was deleted by R-B O1a):
 * listed, not counted. STALE: lists whose misses were already there on the pre-Part-3 src (4c8ae83), so not Part 3's (core-hooks
 * CORP_HOOKS's __lkRank line; core-faults jackOutEqual, marginZero, reserveZero, oraclePlanner; trash-floor-hooks CARRY's
 * valueModel memo and turnPlanner lines): printed as `stale`, not counted. b4/reads.ts is not checked: its READ_HOOKS are
 * patched onto the historical commits a CHAIN pair names, not onto this checkout's src.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ARMS, HOOKS as RC2 } from '../../../runner-rework/rc2/trees';
import { FAULTS } from '../../../runner-rework/core-faults';
import { CORP_HOOKS, HOOKS as CORE } from '../../../runner-rework/core-hooks';
import { CARRY, FLOOR, LOOK } from '../trash-floor-hooks';
import { TRACE } from '../../../runner-rework/cp2-speed/patches';

/** core-hooks.ts's form: `at` and `to` may be lists of alternatives, exactly one of which matches once. */
type Tuple = [string, string | string[], string | string[]];
type Obj = { file: string; at: string | string[]; to: string | string[]; optional?: boolean; term?: string };
const norm = (p: Tuple | Obj): Obj => (Array.isArray(p) ? { file: p[0], at: p[1], to: p[2] } : p);

function check(name: string, list: (Tuple | Obj)[]): string[] {
  const files = new Map<string, string>();
  const misses: string[] = [];
  for (const p of list.map(norm)) {
    if (!files.has(p.file)) files.set(p.file, readFileSync(join('src', p.file), 'utf8'));
    const text = files.get(p.file)!;
    const alts = [p.at].flat();
    const hits = alts.flatMap((at, i) => (text.split(at).length === 2 ? [i] : []));
    if (hits.length !== 1) {
      const none = alts.every(at => !text.includes(at));
      if (!(none && p.optional)) misses.push(`${name}: ${hits.length} alternatives match once in ${p.file}: ${JSON.stringify(alts[0].slice(0, 100))}`);
      continue;
    }
    files.set(p.file, text.replace(alts[hits[0]], () => [p.to].flat()[hits[0]]));
  }
  return misses;
}

const lists: [string, (Tuple | Obj)[]][] = [
  ['rc2/trees HOOKS', RC2],
  ...Object.entries(ARMS).map(([k, v]) => [`rc2/trees HOOKS + ARMS.${k}`, [...RC2, ...v]] as [string, Obj[]]),
  ['core-hooks HOOKS', CORE as Tuple[]],
  ['core-hooks CORP_HOOKS', CORP_HOOKS as Tuple[]],
  ...Object.entries(FAULTS).map(([k, v]) => [`core-faults ${k}`, [...(CORE as Tuple[]), ...(v as Tuple[])]] as [string, Tuple[]]),
  ['trash-floor-hooks CARRY + LOOK', [...(CARRY as Tuple[]), ...(LOOK as Tuple[])]],
  ['cp2-speed TRACE', TRACE],
];
const STALE = new Set([
  'core-hooks CORP_HOOKS',
  'core-faults jackOutEqual',
  'core-faults marginZero',
  'core-faults reserveZero',
  'core-faults oraclePlanner',
  'trash-floor-hooks CARRY + LOOK',
]);
let bad = 0;
for (const [name, list] of lists) {
  const misses = check(name, list);
  if (!STALE.has(name)) bad += misses.length;
  const tag = STALE.has(name) ? 'stale' : 'MISS';
  console.log(misses.length === 0 ? `ok   ${name} (${list.length} patches)` : misses.map(m => `${tag} ${m}`).join('\n'));
}
const floor = check('trash-floor-hooks FLOOR (base trees only)', FLOOR as Tuple[]);
console.log(floor.length ? floor.map(m => `info ${m}`).join('\n') : 'ok   trash-floor-hooks FLOOR');
console.log(bad === 0 ? 'every patch matches once' : `${bad} patches miss`);
if (bad > 0) process.exit(1);
