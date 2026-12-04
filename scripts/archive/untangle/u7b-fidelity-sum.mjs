// Untangle U7b's fidelity re-read (brief u7b-rez-reads-walk.md rev 1, bars; red team S1, S2): sums
// scripts/archive/untangle/u7b-fidelity.ts.
//   node scripts/archive/untangle/u7b-fidelity-sum.mjs <dir with the shard .txt files> [--json out.json]
// Self-play windows: right = the pick agrees with the judge's sign (rez worth more than pass). The tip against the parent
// over all judged windows (bar: the tip right at least as often as step 0's w1 arm, 1,466 of 1,847), by scope (no unrezzed
// ice further in, inner) and by class (damage, clickBio, other); on the disagreements, tip right against parent right with
// z. The debts counted (labels, atServer). Named traces: Ansel and Flyswatter windows listed.
// Human windows: the non-circular read, the walk's predicted end on the branch the game took against the human Runner's
// real end, beside today's stops on the rez branch.
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const dir = args[0];
const jsonOut = args.includes('--json') ? args[args.indexOf('--json') + 1] : null;
const files = [];
const walkDir = d => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walkDir(p);
    else if (f.endsWith('.txt') || f.endsWith('.jsonl')) files.push(p);
  }
};
walkDir(dir);
const rows = [];
for (const f of files)
  for (const l of readFileSync(f, 'utf8').split('\n'))
    if (l.startsWith('{"k"'))
      try {
        rows.push(JSON.parse(l));
      } catch {
        /* a cut line */
      }
const W = rows.filter(r => r.k === 'w');
const H = rows.filter(r => r.k === 'h');
const errs = rows.filter(r => r.k === 'err');
const srcs = rows.filter(r => r.k === 'src');
const f2 = x => (Number.isFinite(x) ? x.toFixed(2) : '-');
const num = v => (typeof v === 'number' ? v : v === 'inf' ? Infinity : v === '-inf' ? -Infinity : NaN);
const judged = W.filter(w => Number.isFinite(num(w.judge.rez.v)) && Number.isFinite(num(w.judge.pass.v)) && num(w.judge.rez.v) !== num(w.judge.pass.v));
const rezBetter = w => num(w.judge.rez.v) > num(w.judge.pass.v);

function fid(ws) {
  const tip = ws.filter(w => w.pick.tip === rezBetter(w)).length;
  const parent = ws.filter(w => w.pick.parent === rezBetter(w)).length;
  const dis = ws.filter(w => w.pick.tip !== w.pick.parent);
  const tipD = dis.filter(w => w.pick.tip === rezBetter(w)).length;
  const parD = dis.length - tipD;
  const z = dis.length ? (tipD - parD) / Math.sqrt(dis.length) : NaN;
  return { n: ws.length, tip, parent, dis: dis.length, tipD, parD, z };
}
const lines = [];
const row = (name, f) => lines.push(`| ${name} | ${f.n} | ${f.tip} | ${f.parent} | ${f.dis} | ${f.tipD} | ${f.parD} | ${f2(f.z)} |`);
const all = fid(judged);
lines.push(`# U7b fidelity re-read: ${srcs.length} sources, ${W.length} self-play windows (${judged.length} judged), ${H.length} human windows, ${errs.length} errors`);
lines.push(`Tip right ${all.tip} of ${all.n} (${f2((100 * all.tip) / Math.max(1, all.n))}%); parent ${all.parent}. Bar: at least step 0's w1 arm, 1,466 of 1,847 (${f2((100 * 1466) / 1847)}%).`);
lines.push('\n| windows | judged | tip right | parent right | disagree | tip right there | parent right there | z |');
lines.push('|---|--:|--:|--:|--:|--:|--:|--:|');
row('all', all);
for (const p of [...new Set(judged.map(w => w.src.split(':')[0]))].sort()) row(`pool ${p}`, fid(judged.filter(w => w.src.startsWith(p + ':'))));
row('no unrezzed ice further in', fid(judged.filter(w => !w.inner)));
row('unrezzed ice further in', fid(judged.filter(w => w.inner)));
for (const c of ['damage', 'clickBio', 'other']) {
  row(`${c}`, fid(judged.filter(w => w.ice.cls === c)));
  row(`${c}, no ice further in`, fid(judged.filter(w => w.ice.cls === c && !w.inner)));
}
const debts = { labels: W.filter(w => (w.debts.labels ?? 0) > 0).length, labelsAsked: W.filter(w => w.debts.labels !== undefined).length, atServer: W.filter(w => w.debts.atServer).length };
lines.push(`\nDebts: the tip's rez line ends with subroutine labels on ${debts.labels} of ${debts.labelsAsked} in-scope windows; the judge's rez branch was stopped at the server on ${debts.atServer} of ${W.length}.`);
lines.push('\n## Named traces: Ansel and Flyswatter');
for (const w of judged.filter(w => /Ansel|Flyswatter/.test(w.ice.title)))
  lines.push(`- ${w.src} T${w.T} ${w.server} ${w.ice.title} (pos ${w.ice.pos}${w.inner ? ', inner' : ''}): tip ${w.pick.tip ? 'rez' : 'pass'}, parent ${w.pick.parent ? 'rez' : 'pass'}; judge rez ${w.judge.rez.did}@${w.judge.rez.at} ${w.judge.rez.v} / pass ${w.judge.pass.did}@${w.judge.pass.at} ${w.judge.pass.v}`);

// The non-circular read on the human files
const done = H.filter(h => h.actual && h.actual.did !== 'cut');
const predicted = h => (h.walk.kind === 'breach' ? 'access' : h.walk.kind === 'jack' ? 'jacked' : h.walk.kind === 'out' ? 'stopped' : h.walk.kind);
const inScope = done.filter(h => !h.inner && !String(h.walk.kind).startsWith('refused') && !String(h.walk.kind).startsWith('error'));
const hit = inScope.filter(h => predicted(h) === h.actual.did || (h.walk.kind === 'breachNoSteal' && h.actual.did === 'access'));
lines.push(`\n## Human windows (non-circular read): ${H.length} windows, ${done.length} with the run's end seen, ${inScope.length} in scope with a walk end`);
lines.push(`Walk's predicted end matches the human Runner's real end: ${hit.length} of ${inScope.length} (${f2((100 * hit.length) / Math.max(1, inScope.length))}%).`);
const conf = {};
for (const h of inScope) conf[`${predicted(h)} -> ${h.actual.did}`] = (conf[`${predicted(h)} -> ${h.actual.did}`] ?? 0) + 1;
lines.push('Predicted -> actual: ' + Object.entries(conf).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', '));
const rezTaken = done.filter(h => h.pick.game && !h.inner && h.today);
const todayHit = rezTaken.filter(h => (h.today.stops ? 'stopped' : 'other') === (h.actual.did === 'stopped' ? 'stopped' : 'other')).length;
const walkHitRez = rezTaken.filter(h => (predicted(h) === 'stopped') === (h.actual.did === 'stopped')).length;
lines.push(`Rez branch taken, in scope: ${rezTaken.length}. "Stopped here or not": walk right ${walkHitRez}, today's stops right ${todayHit}.`);
const spent = inScope.filter(h => typeof h.walk.spent === 'number' && typeof h.actual.spent === 'number');
const mad = spent.reduce((a, h) => a + Math.abs(h.walk.spent - h.actual.spent), 0) / Math.max(1, spent.length);
lines.push(`Credits spent, walk against the human's real spend: mean absolute difference ${f2(mad)} over ${spent.length}.`);
lines.push('By class: ' + ['damage', 'clickBio', 'other'].map(c => {
  const xs = inScope.filter(h => h.ice.cls === c);
  return `${c} ${xs.filter(h => hit.includes(h)).length}/${xs.length}`;
}).join(', '));
if (errs.length) {
  lines.push('\n## Errors (first 8)');
  for (const e of errs.slice(0, 8)) lines.push(`- ${e.src ?? ''} T${e.T ?? ''}: ${String(e.e).split('\n')[0].slice(0, 200)}`);
}
console.log(lines.join('\n'));
if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ all, debts, human: { windows: H.length, inScope: inScope.length, hit: hit.length, conf, rezTaken: rezTaken.length, walkHitRez, todayHit, mad } }, null, 1));
