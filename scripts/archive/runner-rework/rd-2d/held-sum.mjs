#!/usr/bin/env node
/**
 * Sums scripts/untangle/u9-held.ts (untangle U9 ruling read (a)): the "walk held, the Runner got in" windows, classed.
 *   node scripts/untangle/u9-held-sum.mjs <dir with the shards' .txt files>
 * Groups: self-play (batch, nrdb), human files with the person as the Runner, human files with the AI as the Runner.
 * Each group by board-server window and by distinct run; classes multi-label, alone (the only flag), and first in order:
 * later, noRez (chose: the Corp had the credits; spent: it had not), newRig, money, tag (R-201), botulus (R-198),
 * paid47 (R-199), rest.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
const files = [];
const walk = d => { for (const f of readdirSync(d, { withFileTypes: true })) f.isDirectory() ? walk(join(d, f.name)) : f.name.endsWith('.txt') && files.push(join(d, f.name)); };
walk(process.argv[2]);
const ws = [], srcs = [], errs = [];
for (const f of files) for (const line of readFileSync(f, 'utf8').split('\n')) {
  if (!line.startsWith('{')) continue;
  let o; try { o = JSON.parse(line); } catch { continue; }
  if (o.k === 'w') ws.push(o); else if (o.k === 'src') srcs.push(o); else if (o.k === 'err') errs.push(o);
}
const group = o => (!o.src.startsWith('human:') ? 'self-play' : o.human === 'runner' ? 'human, person Runner' : 'human, AI Runner');
const ORDER = ['later', 'noRezChose', 'noRezSpent', 'newRig', 'money', 'tag (R-201)', 'botulus (R-198)', 'paid47 (R-199)'];
const flags = w => ({
  later: !!w.later,
  noRezChose: w.noRez > 0 && w.corpC0 >= w.rezCost,
  noRezSpent: w.noRez > 0 && w.corpC0 < w.rezCost,
  newRig: (w.newRig ?? []).length > 0,
  money: w.money > 0,
  'tag (R-201)': w.tag > 0,
  'botulus (R-198)': w.botulus > 0,
  'paid47 (R-199)': w.paid >= 4 && w.paid <= 7,
});
console.log(`U9 read (a): ${files.length} files, ${srcs.length} sources, ${ws.length} windows, ${errs.length} errors`);
for (const e of errs.slice(0, 3)) console.log(`  err ${e.src} ${String(e.e).slice(0, 160)}`);
for (const g of ['self-play', 'human, person Runner', 'human, AI Runner']) {
  const S = srcs.filter(s => group(s) === g);
  const W = ws.filter(w => group(w) === g);
  const heldRun = S.reduce((n, s) => n + s.heldRun, 0);
  const runs = new Map();
  for (const w of W) { const k = `${w.src}:${w.runStep}`; if (!runs.has(k) || w.last) runs.set(k, w); }
  console.log(`\n## ${g}: ${S.length} sources; held board-servers run ${heldRun}, got in ${W.length} (${(100 * W.length / Math.max(1, heldRun)).toFixed(1)}%); distinct runs ${runs.size} (classed on the turn's latest held board)`);
  for (const [label, items] of [['windows', W], ['distinct runs', [...runs.values()]]]) {
    const multi = Object.fromEntries(ORDER.map(f => [f, 0])), alone = Object.fromEntries(ORDER.map(f => [f, 0])), first = Object.fromEntries([...ORDER, 'rest'].map(f => [f, 0]));
    for (const w of items) {
      const fl = flags(w); const on = ORDER.filter(f => fl[f]);
      for (const f of on) multi[f]++;
      if (on.length === 1) alone[on[0]]++;
      first[on[0] ?? 'rest']++;
    }
    const pct = n => `${n} (${(100 * n / Math.max(1, items.length)).toFixed(1)}%)`;
    console.log(`  ${label} ${items.length}:`);
    console.log(`    multi-label: ${ORDER.map(f => `${f} ${pct(multi[f])}`).join(', ')}`);
    console.log(`    alone:       ${ORDER.map(f => `${f} ${alone[f]}`).join(', ')}`);
    console.log(`    first:       ${[...ORDER, 'rest'].map(f => `${f} ${pct(first[f])}`).join(', ')}`);
  }
  const rest = [...runs.values()].filter(w => !ORDER.some(f => flags(w)[f]));
  for (const w of rest.slice(0, g === 'self-play' ? 4 : 8)) console.log(`  rest e.g. ${w.src} T${w.T} ${w.id} need ${w.need} budget ${w.budget}: ${(w.log ?? []).slice(1, 9).join(' | ').slice(0, 400)}`);
  if (g !== 'self-play') for (const w of [...runs.values()].slice(0, 12)) console.log(`  run ${w.src} T${w.T} ${w.id} need ${w.need} budget ${w.budget} flags ${ORDER.filter(f => flags(w)[f]).join(',') || 'rest'} newRig ${JSON.stringify(w.newRig)} paid ${w.paid}`);
}
