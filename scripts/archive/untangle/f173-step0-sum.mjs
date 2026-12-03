/**
 * Sums scripts/archive/untangle/f173-step0.ts's deal records: decisions per side and kind, and each flag's decisions (share of
 * that side's decisions), with up to EX examples per flag (pool/seed and the record's board line).
 *
 *   node scripts/archive/untangle/f173-step0-sum.mjs out1.jsonl out2.jsonl ...   (EX=3)
 */
import { readFileSync } from 'node:fs';

const EX = Number(process.env.EX ?? 3);
const tally = {};
const ex = {};
const deals = { n: 0, errors: 0, steps: 0, unfinished: 0 };
for (const f of process.argv.slice(2))
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    const x = JSON.parse(line);
    if (x.kind === 'error') {
      deals.errors++;
      console.log('ERROR', x.pool, x.seed, x.error.split('\n')[0]);
    }
    if (x.kind !== 'deal') continue;
    deals.n++;
    if (!x.winner) deals.unfinished++;
    for (const [k, v] of Object.entries(x.tally)) tally[k] = (tally[k] ?? 0) + v;
    for (const [k, xs] of Object.entries(x.examples)) {
      const e = (ex[k] ??= []);
      for (const s of xs) if (e.length < EX && !e.some(y => y.startsWith(`${x.pool}/${x.seed} `))) e.push(`${x.pool}/${x.seed} ${s}`);
    }
  }
console.log(`deals ${deals.n} (unfinished ${deals.unfinished}, errors ${deals.errors})`);
for (const side of ['corp', 'runner']) {
  const all = tally[`dec.${side}`] ?? 0;
  console.log(`\n${side}: ${all} decisions; ${Object.keys(tally).filter(k => k.startsWith(`dec.${side}.`)).map(k => `${k.slice(side.length + 5)} ${tally[k]}`).join(', ')}`);
  const keys = Object.keys(tally)
    .filter(k => k.startsWith(`${side}:`) && k.split(':').length === 2)
    .sort();
  for (const k of keys) {
    const flag = k.slice(side.length + 1);
    const kinds = Object.keys(tally)
      .filter(j => j.startsWith(`${side}:`) && j.split(':').length === 3 && j.endsWith(`:${flag}`))
      .map(j => `${j.split(':')[1]} ${tally[j]}`)
      .join(', ');
    console.log(`  ${flag.padEnd(28)} ${String(tally[k]).padStart(7)}  ${((100 * tally[k]) / Math.max(1, all)).toFixed(2).padStart(6)}%  [${kinds}]${ex[k]?.length ? `  e.g. ${ex[k].join(' | ')}` : ''}`);
  }
}
