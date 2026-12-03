// R-C1 CP2 O, the hosted-card term's commit (brief rev 1b; Corp conditions, corp-answer-step1.md item 4): sums a
// scripts/runner-rework/core-lockstep.ts run with FOLLOW=1 CORP=1 (BASE = the commit before the term, branch = the term).
// Every changed step is listed by side, decision kind, the columns that moved and the board's host class (core-lockstep
// hostAt: `on` a host other than Bling or Madani with Runner cards on it, `bare` Read-Write Share installed empty, `held`
// Read-Write Share in the grip or stack, `none`). The Corp's bar: errors 0, control differences 0, and no Corp difference
// on a `none` board (a deal whose Runner never holds the share cannot see the term).
//   node scripts/archive/runner-rework/cp2-o/host-lockstep-sum.mjs <dir with out/ or the .txt files>
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2];
const dir = statSync(join(root, 'out'), { throwIfNoEntry: false }) ? join(root, 'out') : root;
const rows = [];
for (const f of readdirSync(dir, { recursive: true }).map(String)) {
  if (!/\.(txt|out|log)$/.test(f)) continue;
  for (const l of readFileSync(join(dir, f), 'utf8').split('\n')) {
    const i = l.indexOf('{"kind"');
    if (i < 0) continue;
    try {
      rows.push(JSON.parse(l.slice(i)));
    } catch {}
  }
}
const deals = rows.filter(r => r.kind === 'deal');
const human = rows.filter(r => r.kind === 'human');
const errors = rows.filter(r => r.kind === 'error');
console.log(`deals ${deals.length} (${['batch', 'nrdb', 'hard', 'oracle'].map(p => `${p} ${deals.filter(d => d.pool === p).length}`).join(', ')}), human games ${human.length}, errors ${errors.length}`);
const ctl = deals.filter(d => d.diff);
console.log(`control or stop differences: ${ctl.length}`);
for (const d of ctl.slice(0, 5)) console.log('  ', d.pool, d.seed, JSON.stringify(d.diff).slice(0, 300));
const hostKey = h => (h?.length ? h.join('+') : 'none');
const tab = {};
const add = (k, n = 1) => (tab[k] = (tab[k] ?? 0) + n);
const firstCorp = {};
let steps = 0;
for (const d of deals) {
  steps += d.steps;
  let seenCorp = false;
  for (const c of d.changed ?? []) {
    add(`${d.pool.padEnd(6)} ${c.side}:${c.kind} [${hostKey(c.host)}] ${[...c.cols].sort().join(',')}${c.picks ? ' MOVED' : ''}`);
    if (c.side === 'corp' && !seenCorp) {
      seenCorp = true;
      const k = `${c.kind} [${hostKey(c.host)}]${c.picks ? ' moved' : ''}`;
      firstCorp[k] = (firstCorp[k] ?? 0) + 1;
    }
  }
}
for (const h of human) for (const [k, n] of Object.entries(h.diffsBy ?? {})) add(`human  ${k}`, n);
console.log(`\nsteps ${steps}; changed steps (pool, side:kind [host class] columns, MOVED = the top-level pick differs):`);
for (const [k, n] of Object.entries(tab).sort()) console.log(`  ${String(n).padStart(6)}  ${k}`);
console.log('\nthe Corp\'s first difference per deal, by pick kind and host class:');
for (const [k, n] of Object.entries(firstCorp).sort()) console.log(`  ${String(n).padStart(6)}  ${k}`);
const none = Object.entries(tab).filter(([k]) => / corp:/.test(k) && /\[none\]/.test(k));
console.log(`\nCorp differences on a board with no such host (must be 0): ${none.reduce((a, [, n]) => a + n, 0)}`);
for (const [k, n] of none) console.log(`  ${n}  ${k}`);
