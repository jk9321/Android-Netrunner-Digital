// R-C1 W2 review of 4aa072e, R1: the S-Dobrado fix's lockstep (core-lockstep.ts FOLLOW=1 CORP=1, BASE=4aa072e, the
// branch = the fix), read: every changed step, by pool, by whether the deal's Runner deck holds S-Dobrado (34012,
// `dobDeck`) and whether it was on the board (`dob`: in the grip, or the run under way is its), split by side and kind,
// with the changed picks (the Corp's in bar 11's form: deal, turn, base's pick against the branch's). Pass: every change
// in a deal whose deck holds S-Dobrado; any other is a finding.
//   node scripts/archive/runner-rework/w2-dob-sum.mjs <dir with out/>
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = join(process.argv[2], 'out');
const rows = {};
const corpPicks = [];
const outside = [];
const errors = [];
let deals = 0;
let dobDeals = 0;
const add = (k, n = 1) => (rows[k] = (rows[k] ?? 0) + n);
for (const f of readdirSync(dir).filter(f => f.endsWith('.txt'))) {
  for (const line of readFileSync(join(dir, f), 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (o.kind === 'error') errors.push(`${o.pool} ${o.src ?? o.seed}: ${String(o.error).slice(0, 160)}`);
    if (o.kind === 'deal') {
      deals++;
      if (o.dobDeck) dobDeals++;
      if (o.diff) errors.push(`${o.pool} ${o.seed}: control difference ${JSON.stringify(o.diff).slice(0, 160)}`);
      for (const c of o.changed ?? []) {
        const cls = o.dobDeck ? (c.dob ? 'dobrado on board' : 'dobrado deck') : 'no dobrado';
        add(`${o.pool} ${cls} ${c.side}:${c.kind}${c.picks ? ' pick' : ' same pick'}`);
        if (c.picks && c.side === 'corp') corpPicks.push(`${o.pool} ${o.seed} T${c.T} [${cls}] base ${c.picks.base} | branch ${c.picks.branch}`);
        if (!o.dobDeck) outside.push(`${o.pool} ${o.seed} T${c.T} ${c.side}:${c.kind} cols ${c.cols.join(',')}${c.picks ? ` base ${c.picks.base} | branch ${c.picks.branch}` : ''}`);
      }
    }
    if (o.kind === 'human') {
      deals++;
      if (o.dobDeck) dobDeals++;
      if (o.diffs) {
        const cls = o.dobDeck ? 'dobrado deck' : 'no dobrado';
        add(`human ${cls} diffs`, o.diffs);
        add(`human ${cls} diffs on board`, o.diffsDob ?? 0);
        if (!o.dobDeck) outside.push(`${o.src}: ${o.diffs} differing decisions (corp ${o.diffsSide?.corp}, runner ${o.diffsSide?.runner}); first ${JSON.stringify(o.first?.[0] ?? null).slice(0, 200)}`);
      }
    }
  }
}
console.log(`sources ${deals} (S-Dobrado in the Runner's deck: ${dobDeals}); errors ${errors.length}${errors.length ? `: ${errors.slice(0, 3).join(' | ')}` : ''}`);
for (const [k, v] of Object.entries(rows).sort()) console.log(`  ${k}: ${v}`);
console.log(`\nCorp picks changed (bar 11's form), ${corpPicks.length}:`);
for (const x of corpPicks.slice(0, 40)) console.log(`  ${x}`);
console.log(`\nchanges outside S-Dobrado decks (each a finding), ${outside.length}:`);
for (const x of outside.slice(0, 40)) console.log(`  ${x}`);
