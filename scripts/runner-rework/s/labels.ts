/**
 * R-C1 S step 0 (brief rc1-s-subroutine-text.md rev 1, "The label set", red team S3): every subroutine label the
 * Runner's price can be asked about, with the cards it comes from. The set the red team's probe/labels.ts builds:
 *  - every ice's printed subroutines (`ice.subroutines`);
 *  - every `grantedSubroutines` entry (Stick and Poke 36008, Thunderbolt Armaments 34096, Starlit Knight's gained sub);
 *  - every entry's `holdFacts.rezDuringRun.anyIce.gains` and `subroutinesAtCounters.labels` (PF3: Colossus at 3);
 *  - Mycoweb's borrowed labels (the printed subroutines of the ice it borrows from: already in the first list);
 *  - the substrings the old price rules 6 and 7 recurse on (`pays[1]`, `jacks[1]`), found here with those rules' own
 *    patterns (this script keeps them so the set is the same on the base and the branch);
 *  - `''` (the Botulus entry's missing index, systemGateway.ts).
 * Reads only APIs present on the base, so the same file runs on both trees.
 */
import { ALL_CARDS, getCardScript } from '../../../src/core';
import { CARDS } from '../../../src/ai/cards';

export interface LabelSource { label: string; from: string[] }

const PAYS = /^(.*?)\s*unless the runner pays (\d+) (?:\[credit\]|credits?)\.?$/i;
const JACKS = /^(.*?)\s*unless the runner jacks out\.?$/i;

export function labelSet(): LabelSource[] {
  const out = new Map<string, string[]>();
  const add = (label: string, from: string) => {
    if (!out.has(label)) out.set(label, []);
    out.get(label)!.push(from);
  };
  for (const c of ALL_CARDS) {
    const s = getCardScript(c.code);
    for (const sub of s?.ice?.subroutines ?? []) add(sub.label, `${c.code} ${c.title}`);
    for (const sub of s?.grantedSubroutines ?? []) add(sub.label, `${c.code} ${c.title} (granted)`);
  }
  for (const [code, e] of Object.entries(CARDS)) {
    const g = e?.holdFacts?.rezDuringRun?.anyIce?.gains;
    if (g) add(g, `${code} anyIce`);
    for (const l of e?.subroutinesAtCounters?.labels ?? []) add(l, `${code} at ${e!.subroutinesAtCounters!.atLeast} counters`);
  }
  for (const label of [...out.keys()]) {
    const m = label.match(PAYS) ?? label.match(JACKS);
    if (m) add(m[1], `recursion of "${label}"`);
  }
  add('', 'Botulus missing index (systemGateway.ts)');
  return [...out].map(([label, from]) => ({ label, from }));
}

if (process.argv.includes('print')) for (const l of labelSet()) console.log(JSON.stringify(l));
