// R-C1 V3 bar 1: v3-access.ts's lines summed by the brief's Rev 1 rules (per pool and unit, each class against its own
// denominator, set before the count; the stop line 0.3% and 3 deals for approximations only; the summed misprice; the
// unexplained and costly hits listed for reading).
//   node scripts/runner-rework/v3-access-sum.mjs <dir of shard .txt files> [--samples <class>]
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
const want = process.argv.indexOf('--samples') > 0 ? process.argv[process.argv.indexOf('--samples') + 1] : null;
const deals = [];
const errors = [];
const forcedErrors = [];
const samples = [];
let done = 0;
let seconds = 0;
for (const f of readdirSync(dir).filter(f => f.endsWith('.txt'))) {
  for (const line of readFileSync(join(dir, f), 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    const x = JSON.parse(line);
    if (x.kind === 'deal') deals.push(x);
    if (x.kind === 'error') errors.push(x);
    if (x.kind === 'forcedError') forcedErrors.push(x);
    if (x.kind === 'done') {
      done++;
      seconds = Math.max(seconds, x.seconds ?? 0);
      samples.push(...(x.samples ?? []));
    }
  }
}
const rows = {};
for (const d of deals) for (const [k, v] of Object.entries(d.rows)) rows[k] = (rows[k] ?? 0) + v;
const dealsWith = {};
for (const d of deals) for (const h of d.hits ?? []) (dealsWith[h] ??= new Set()).add(`${d.pool}:${d.seed}`);
console.log(`shards done ${done}, deals ${deals.length} (${['batch', 'nrdb', 'human'].map(p => `${p} ${deals.filter(d => d.pool === p).length}`).join(', ')}), errors ${errors.length}, forced errors ${forcedErrors.length}, slowest shard ${seconds}s`);
for (const e of [...errors, ...forcedErrors].slice(0, 5)) console.log(`  error ${e.pool} ${e.src ?? e.seed}: ${(e.error ?? '').split('\n')[0]}`);
const r = k => rows[k] ?? 0;
const pct = (n, d) => (d ? `${((100 * n) / d).toFixed(2)}%` : '-');

// The class's denominator (Rev 1 S5 (i))
const DENOM = cls => (cls.startsWith('a1') || cls === 'a2' ? 'exposed:a' : cls === 'g' ? 'exposed:g' : cls.startsWith('c') ? 'exposed:c' : cls === 'payer' ? 'exposed:payer' : cls === 'd' ? 'exposed:d' : cls === 'b' ? 'exposed:b' : 'priced');
const UNEXPLAINED = cls => cls === 'a2' || cls === 'b' || cls === 'offer' || cls === 'other';
// Code faults with a known cause (Rev 1 S2-S4) and a script fault (S1): no line, fixed whatever the count says
const FAULT = cls => cls === 'g' || cls === 'payer' || cls === 'c:click' || cls === 'b';

const whos = [...new Set(Object.keys(rows).map(k => k.split(':').slice(0, k.split(':')[1] === 'forced' ? 2 : 1).join(':')))].filter(w => !w.endsWith(':askError')).sort();
for (const who of whos) {
  console.log(`\n== ${who}: runs plain ${r(`${who}:runs:plain`)}, event/card ${r(`${who}:runs:event`)}, forced ${r(`${who}:runs:forced`)}, other ${r(`${who}:runs:other`)}, no breach ${r(`${who}:runs:noBreach`)}; accesses unpriced ${r(`${who}:accessesUnpriced`)}, no run ${r(`${who}:accessesNoRun`)}; planCheck mismatch ${r(`${who}:planCheck:mismatch`)}, replay mismatch ${r(`${who}:replay:mismatch`)}`);
  if (who.endsWith(':forced')) console.log(`   forced (M2 (ii)): decisions sampled ${r(`${who}:decisions`)}, runs forced ${r(`${who}:runs`)}, unfinished ${r(`${who}:unfinished`)}, errors ${r(`${who}:error`)}`);
  console.log(`   byDesign (M2 (i), not read): accessed ${r(`${who}:byDesign:accessed`)}, trashed ${r(`${who}:byDesign:trashed`)} (unseen root ${r(`${who}:byDesign:unseenRoot`)}, new root ${r(`${who}:byDesign:newRoot`)}, hq ${r(`${who}:byDesign:hq`)}, rd ${r(`${who}:byDesign:rd`)})`);
  console.log(`   R-75: trashable assets accessed ${r(`${who}:r75:accessed`)}, trashed ${r(`${who}:r75:trashed`)} (${pct(r(`${who}:r75:trashed`), r(`${who}:r75:accessed`))}); breaches with 2+ priced cards ${r(`${who}:breach:g`)}`);
  for (const unit of ['trash', 'steal']) {
    const u = `${who}:${unit}`;
    const priced = r(`${u}:priced`);
    if (!priced) continue;
    console.log(`   ${unit}: priced ${priced}${unit === 'steal' ? ` (unseen tax ${r(`${u}:pricedUnseen`)})` : ` (alt ${r(`${u}:alt`)})`}, agree ${r(`${u}:agree`)}, hits (i) ${r(`${u}:hit:i`)}, (ii) ${r(`${u}:hit:ii`)}`);
    const re = new RegExp(`^${u.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:hit:(i|ii):(.+)$`);
    const classes = [...new Set(Object.keys(rows).map(k => k.match(re)?.[2]).filter(Boolean))].sort();
    for (const cls of classes) {
      const hits = r(`${u}:hit:i:${cls}`) + r(`${u}:hit:ii:${cls}`);
      const den = r(`${u}:${DENOM(cls)}`) || priced;
      const nDeals = dealsWith[`${u}:${cls}`]?.size ?? 0;
      const over = (hits / den >= 0.003 && nDeals >= 3);
      const tag = UNEXPLAINED(cls) ? 'UNEXPLAINED: read each' : FAULT(cls) ? 'code fault: fixed whatever the line' : over ? 'OVER the line' : 'under the line';
      console.log(`     ${cls.padEnd(16)} hits ${String(hits).padStart(4)} (i ${r(`${u}:hit:i:${cls}`)}, ii ${r(`${u}:hit:ii:${cls}`)}) / ${DENOM(cls)} ${den} = ${pct(hits, den)}, deals ${nDeals}, misprice ${r(`${u}:misprice:${cls}`).toFixed(2)} cr, costly ${r(`${u}:costly:${cls}`)}  ${tag}`);
    }
    const ex = Object.keys(rows).filter(k => k.startsWith(`${u}:exposed:`)).map(k => `${k.slice(u.length + 9)} ${rows[k]}`);
    console.log(`     (denominators: ${ex.join(', ')})`);
  }
}

const read = samples.filter(s => (want ? s.cls === want || s.cls.endsWith(`:${want}`) : UNEXPLAINED(s.cls.split(':').slice(1 + (s.cls.startsWith('forced:') ? 1 : 0)).join(':')) || s.costly));
console.log(`\n${want ? `samples of ${want}` : 'unexplained and costly hits (each read)'}: ${read.length}`);
for (const s of read) console.log(`  ${s.cls} ${s.who} ${s.seed} T${s.T} ${s.server} ${s.title} (${s.card}) dir ${s.dir}: plan ${JSON.stringify(s.planPrice)} act ${JSON.stringify(s.actPrice)} misprice ${s.misprice?.toFixed?.(2)} run ${s.runWorth?.toFixed?.(2)} purse ${JSON.stringify(s.planPurse)}->${JSON.stringify(s.actPurse)} kept ${s.keptBack} answer ${JSON.stringify(s.answer)}${s.scores ? ` scores ${JSON.stringify(s.scores)}` : ''}${s.runLog && process.argv.includes('--log') ? `\n      log: ${s.runLog.join(' | ')}` : ''}`);
