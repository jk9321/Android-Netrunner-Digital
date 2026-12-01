/**
 * Untangle U3b step 0a: sums scripts/untangle/u3b-intake.ts's shards. Every share and time ratio is a ratio of per-deal
 * sums, its SE by linearisation with the deal as the unit (n/(n-1) sum (y_i - R x_i)^2 / (sum x)^2).
 *   node scripts/untangle/u3b-intake-sum.mjs dir/s0.jsonl dir/s1.jsonl ...
 */
import { readFileSync } from 'node:fs';

const deals = [];
let errors = 0;
for (const f of process.argv.slice(2))
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    const x = JSON.parse(line);
    if (x.kind === 'deal') deals.push(x);
    if (x.kind === 'error' || x.kind === 'cut') {
      errors++;
      console.log(line.slice(0, 300));
    }
  }

/** Ratio sum(y)/sum(x) over deals, with its SE (deal the unit). */
function ratio(rows, y, x) {
  const ys = rows.map(y);
  const xs = rows.map(x);
  const Y = ys.reduce((a, b) => a + b, 0);
  const X = xs.reduce((a, b) => a + b, 0);
  const n = rows.length;
  if (!X || n < 2) return { r: NaN, se: NaN, Y, X };
  const R = Y / X;
  const v = (n / (n - 1)) * ys.reduce((a, yi, i) => a + (yi - R * xs[i]) ** 2, 0) / X ** 2;
  return { r: R, se: Math.sqrt(v), Y, X };
}
const pct = q => `${(100 * q.r).toFixed(2)}% ± ${(100 * q.se).toFixed(2)} (${Math.round(q.Y)}/${Math.round(q.X)})`;
const num = (q, d = 2) => `${q.r.toFixed(d)} ± ${q.se.toFixed(d)}`;

/** Per call: Bp's look-ahead (`la`), the form's L' (add-always: the pass added when it exists and the form's intake holds 2+), and the time estimates. */
function perCall(c) {
  const la = !c.few;
  const add = la && !!c.pass && c.Lf >= 2;
  const Lp = c.Lf + (add ? 1 : 0);
  const per = la ? c.ms / c.L : 0;
  const play = la ? Math.max(0, c.ms - c.replyMs) / c.L : 0;
  // Lines beyond Bp's (prune refill or a lost line, and the pass); a form intake under 2 has no look-ahead at all
  const other = la ? (c.Lf >= 2 ? (c.Lf - c.L) * per : -c.ms) : 0;
  return {
    la,
    add,
    Lp,
    addAlways: la ? other + (add ? per : 0) : 0,
    dedupe: la ? other + (add ? (c.dup ? play : per) : 0) : 0,
    dedupeStrict: la ? other + (add ? (c.dupStrict ? play : per) : 0) : 0,
    // Add only where no entry starts with the pass's first click (nothing replaced; where one does, today's lines stay)
    addMissing: la ? other + (add && !c.sameInK ? per : 0) : 0,
    // rev 0's rule (replace the basic credit when in K, else add), for reference only (rev 1: replace is not a form unless (e) < 2%)
    replaceRev0: la ? other + (add && !c.creditInK ? per : 0) : 0,
  };
}

function report(name, rows) {
  const calls = d => d.decs.flatMap(x => x.calls);
  const LA = d => calls(d).filter(c => !c.few);
  const cnt = f => d => LA(d).filter(f).length;
  const nLA = d => LA(d).length;
  const lines = [];
  const p = (...a) => lines.push(a.join(' '));
  p(`## ${name}: ${rows.length} deals`);
  p(`- corp:main decisions ${rows.reduce((a, d) => a + d.mainN, 0)}, corp:main ms ${Math.round(rows.reduce((a, d) => a + d.mainMs, 0) / 1000)} s; playing-Corp planner calls ${rows.reduce((a, d) => a + calls(d).length, 0)}; look-ahead decisions (2+ candidates, a click) ${rows.reduce((a, d) => a + nLA(d), 0)}; decisions with 2+ planner calls ${rows.reduce((a, d) => a + d.decs.filter(x => x.calls.filter(c => !c.few).length > 1).length, 0)}`);
  p(`- swallowed throws ${rows.reduce((a, d) => a + d.swallowed, 0)}`);
  p('');
  p('### (a), (b): the pass\'s first click and the intake (the rev-1 form\'s intake: dead purge pruned, no swap)');
  p(`- (a) basic GAIN_CREDIT in the first K: ${pct(ratio(rows, cnt(c => c.creditInK), nLA))}`);
  p(`- (b) pass's first click already an intake entry (same JSON): ${pct(ratio(rows, cnt(c => c.sameInK), nLA))}`);
  p(`  - pass first click = the basic credit: ${pct(ratio(rows, cnt(c => c.pass === 'credit'), nLA))}; = a dominating money ability: ${pct(ratio(rows, cnt(c => c.pass === 'ability'), nLA))}; no money click (no pass): ${pct(ratio(rows, cnt(c => !c.pass), nLA))}`);
  p(`  - ability boards with the ability already in K: ${pct(ratio(rows, cnt(c => c.pass === 'ability' && c.sameInK), cnt(c => c.pass === 'ability')))}`);
  p(`  - basic credit in the order at all (not dominated): ${pct(ratio(rows, cnt(c => c.creditInOpen), nLA))}`);
  p(`- F136 today: Bp's swap in (dead purge in K, the pass in its place): ${pct(ratio(rows, cnt(c => c.bpSwap), nLA))}; a dead purge in the order: ${pct(ratio(rows, cnt(c => c.deadInOpen), nLA))}`);
  p('');
  p('### (c) lines a decision');
  p(`- L (Bp, as played): ${num(ratio(rows, d => LA(d).reduce((a, c) => a + c.L, 0), nLA))}`);
  p(`- L (form intake, no pass): ${num(ratio(rows, d => LA(d).reduce((a, c) => a + c.Lf, 0), nLA))}`);
  p(`- L' (add-always, pass added): ${num(ratio(rows, d => LA(d).reduce((a, c) => a + perCall(c).Lp, 0), nLA))}`);
  p(`- share where the pass is added (add-always: a money click, form intake 2+): ${pct(ratio(rows, cnt(c => perCall(c).add), nLA))}`);
  p(`- form intake under 2 while Bp had 2+ (look-ahead lost, a dead purge pruned): ${pct(ratio(rows, cnt(c => c.Lf < 2), nLA))}`);
  p(`- capped (U1w) decisions: ${pct(ratio(rows, cnt(c => c.capped), nLA))}`);
  p('');
  p('### (d) one candidate (M3)');
  const withClick = d => calls(d).filter(c => c.clicks > 0);
  p(`- planner calls with a click: ${rows.reduce((a, d) => a + withClick(d).length, 0)}; exactly one candidate: ${pct(ratio(rows, d => withClick(d).filter(c => c.L === 1).length, d => withClick(d).length))}; none: ${pct(ratio(rows, d => withClick(d).filter(c => c.L === 0).length, d => withClick(d).length))}`);
  p(`- of the one-candidate calls, a pass would differ from it (a money click that is not that candidate): ${pct(ratio(rows, d => withClick(d).filter(c => c.L === 1 && c.pass && !c.sameInKBp).length, d => withClick(d).filter(c => c.L === 1).length))}`);
  p('');
  p("### (e) Bp's winning credit lines (S5)");
  const won = d => LA(d).filter(c => c.win === 'credit' || c.win === 'ability');
  p(`- winner class over look-ahead decisions: basic credit ${pct(ratio(rows, cnt(c => c.win === 'credit'), nLA))}; money ability ${pct(ratio(rows, cnt(c => c.win === 'ability'), nLA))}; Bp's pass ${pct(ratio(rows, cnt(c => c.win === 'pass'), nLA))}; other ${pct(ratio(rows, cnt(c => c.win === 'other'), nLA))}`);
  p(`- **(e) of the credit/ability wins, the line holds a non-money click: ${pct(ratio(rows, d => won(d).filter(c => c.winCont?.non).length, d => won(d).length))}**`);
  p(`  - basic credit wins only: ${pct(ratio(rows, d => won(d).filter(c => c.win === 'credit' && c.winCont?.non).length, d => won(d).filter(c => c.win === 'credit').length))}; ability wins only: ${pct(ratio(rows, d => won(d).filter(c => c.win === 'ability' && c.winCont?.non).length, d => won(d).filter(c => c.win === 'ability').length))}`);
  p(`  - wins on a 1-click turn (no continuation possible): ${pct(ratio(rows, d => won(d).filter(c => c.clicks === 1).length, d => won(d).length))}; of the wins with 2+ clicks, non-money: ${pct(ratio(rows, d => won(d).filter(c => c.clicks > 1 && c.winCont?.non).length, d => won(d).filter(c => c.clicks > 1).length))}`);
  p(`  - money-only lines that score: ${pct(ratio(rows, d => won(d).filter(c => !c.winCont?.non && c.winCont?.score).length, d => won(d).length))}`);
  const firsts = {};
  for (const d of rows) for (const c of won(d)) if (c.winCont?.non) firsts[c.winCont.first] = (firsts[c.winCont.first] ?? 0) + 1;
  p(`  - first non-money click in those lines: ${Object.entries(firsts).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  p('');
  p('### S4 dedupe: the pass ends where an entry ends (entry with the same first click, money and scores only after it)');
  p(`- dup (money + scores) over look-ahead decisions: ${pct(ratio(rows, cnt(c => c.dup), nLA))}; strict (money only): ${pct(ratio(rows, cnt(c => c.dupStrict), nLA))}`);
  p(`- over decisions where the pass is added: dup ${pct(ratio(rows, cnt(c => perCall(c).add && c.dup), cnt(c => perCall(c).add)))}`);
  p(`- over decisions with the pass's first click in K: the entry's line is money-only ${pct(ratio(rows, cnt(c => c.sameInK && c.dup), cnt(c => c.sameInK)))}`);
  p('');
  p('### A K-neutral form (not in the brief, for the time question): the pass takes the last first-K place, L unchanged');
  const lastK = c => c.L - c.slotsN - 1;
  p(`- Bp's winner is the last first-K entry (the line that form would drop): ${pct(ratio(rows, cnt(c => c.wIdx >= 0 && c.wIdx === lastK(c) && c.L - c.slotsN >= 2), nLA))}; winner from an always-in slot: ${pct(ratio(rows, cnt(c => c.wIdx >= c.L - c.slotsN), nLA))}`);
  p(`- by winner place in Bp's intake: ${[0, 1, 2, 3, 4, 5].map(i => `${i + 1}: ${(100 * ratio(rows, cnt(c => c.wIdx === i), nLA).r).toFixed(1)}%`).join(', ')}`);
  p('');
  p('### Time (look-ahead ms split equally over Bp\'s L lines; reply ms from searchClock; the pass\'s line priced as one of them)');
  const main = d => d.mainMs;
  const la = d => LA(d).reduce((a, c) => a + c.ms, 0);
  const rep = d => LA(d).reduce((a, c) => a + c.replyMs, 0);
  p(`- look-ahead share of corp:main: ${pct(ratio(rows, la, main))}; reply share of look-ahead: ${pct(ratio(rows, rep, la))}`);
  for (const [k, label] of [
    ['addAlways', 'add-always (rev 1 item 2)'],
    ['dedupe', 'add + S4 dedupe (no reply when an entry is money + scores after the same first click)'],
    ['dedupeStrict', 'add + S4 dedupe, strict (money only)'],
    ['addMissing', 'add only where no entry has the pass\'s first click (nothing replaced; not a brief form)'],
    ['replaceRev0', "rev 0's replace-else-add (reference only)"],
  ]) {
    const cost = d => LA(d).reduce((a, c) => a + perCall(c)[k], 0);
    const q = ratio(rows, cost, main);
    p(`- **${label}: ${(100 * q.r).toFixed(2)}% ± ${(100 * q.se).toFixed(2)} of corp:main (mean + 2 SE ${(100 * (q.r + 2 * q.se)).toFixed(2)}%)**; ${(q.Y / 1000 / rows.length).toFixed(2)} s a game, ${(q.Y / rows.reduce((a, d) => a + nLA(d), 0)).toFixed(0)} ms a look-ahead decision`);
  }
  p(`- corp:main ${(rows.reduce((a, d) => a + d.mainMs, 0) / 1000 / rows.length).toFixed(1)} s a game`);
  return lines.join('\n');
}

const pools = [...new Set(deals.map(d => d.pool))];
console.log(`errors/cuts: ${errors}`);
console.log(report('combined', deals));
for (const p of pools) console.log('\n' + report(p, deals.filter(d => d.pool === p)));
