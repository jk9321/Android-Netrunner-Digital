// Sums scripts/tree-stage0/lockstep.ts (tree search stage 0: commit 1's gate, the plumbing checks and the fire counts).
//   node scripts/tree-stage0/lockstep-sum.mjs <out dir or files...>
// Per deal the last record is read: its `deal` record, or for a piece stopped by the deadline its last `part` (named).
// Per arm: moved picks a game by side, Corp decision ms against the base (ratio of sums, paired per-deal difference ±
// SE), look-ahead work against the base's, the capped share (all and by Corp deck), reply samples a look-ahead decision,
// stage 0's W0 and phase 2 samples; for the base, the stale numbers: ms per reply sample, the reply's share of Corp time
// and a line playout's cost in reply samples. Then the slowest deals by each arm's Corp seconds.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const files = [];
const walk = p => (statSync(p).isDirectory() ? readdirSync(p).forEach(f => walk(join(p, f))) : /\.(txt|json|jsonl)$/.test(p) && files.push(p));
process.argv.slice(2).forEach(walk);
const last = new Map();
const errors = [];
let start = null;
for (const f of files) {
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    let r;
    try {
      r = JSON.parse(line);
    } catch {
      continue;
    }
    if (r.kind === 'start') start ??= r;
    if (r.kind === 'error') errors.push(r);
    if (r.kind !== 'deal' && r.kind !== 'part') continue;
    const was = last.get(r.seed);
    if (!was || was.kind === 'part') last.set(r.seed, r);
  }
}
const deals = [...last.values()];
if (!deals.length) {
  console.log('no deal records');
  process.exit(0);
}
const partial = deals.filter(d => d.kind === 'part' || d.cut);
const names = Object.keys(deals[0].trees);
const arms = names.filter(n => n !== 'base');
const sum = (k, f) => deals.reduce((a, d) => a + (d.trees[k] ? f(d.trees[k], d) : 0), 0);
const f1 = x => (Number.isFinite(x) ? x.toFixed(1) : '-');
const f2 = x => (Number.isFinite(x) ? x.toFixed(2) : '-');
const pct = x => (Number.isFinite(x) ? `${(100 * x).toFixed(1)}%` : '-');
const meanSe = xs => {
  const m = xs.reduce((a, x) => a + x, 0) / xs.length;
  const se = Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / Math.max(1, xs.length - 1) / xs.length);
  return [m, se];
};

console.log(`tree stage 0 lockstep: ${deals.length} deals (base ${start?.base ?? '?'}; arms ${(start?.arms ?? []).map(a => `${a.name} ${a.mult}x ${a.arm}`).join(', ')}; sides ${start?.sides?.join(',') ?? '?'})`);
if (partial.length) console.log(`PARTIAL DEALS (stopped by the piece's deadline, counted on their first decisions): ${partial.length}: ${partial.slice(0, 12).map(d => `${d.seed} T${d.T}`).join(', ')}`);
if (errors.length) console.log(`ERRORS: ${errors.length}: ${errors.slice(0, 5).map(e => `${e.arm ?? ''} ${e.seed ?? ''} ${String(e.error).slice(0, 120)}`).join(' | ')}`);
const engineErrors = deals.filter(d => d.error);
if (engineErrors.length) console.log(`GAMES THAT THREW: ${engineErrors.length}: ${engineErrors.slice(0, 5).map(d => `${d.seed} ${d.error.slice(0, 80)}`).join(' | ')}`);

const b = n => sum('base', t => t[n]);
const bCorp = sum('base', t => t.corp.ms);
const bSamples = b('samples');
const bReply = b('replyMs');
const msSample = bReply / bSamples;
console.log('');
console.log(`base: Corp decisions ${sum('base', t => t.corp.n)} (${f1(sum('base', t => t.corp.ms) / 1000 / deals.length)} s a game), look-ahead ${b('look')} (capped ${pct(b('capped') / b('look'))}), work a look-ahead ${f1(b('work') / b('look'))}, reply samples a look-ahead ${f2(bSamples / b('look'))}, lines a look-ahead ${f2(b('lines') / b('look'))}`);
console.log(`  stale numbers: ms per reply sample ${f2(msSample)}; the reply's share of Corp time ${pct(bReply / bCorp)}; the look-ahead's share ${pct(b('planMs') / bCorp)}; a line playout ${f2((b('planMs') - bReply) / b('lines') / msSample)} reply samples`);
console.log('');
for (const a of arms) {
  const moved = side => deals.reduce((n, d) => n + (d.moved?.[a]?.[side] ?? 0), 0);
  const asked = side => sum(a, t => t[side].n);
  const t = n => sum(a, x => x[n]);
  const corpMs = sum(a, x => x.corp.ms);
  const [m, se] = meanSe(deals.filter(d => d.trees[a]).map(d => (d.trees[a].corp.ms - d.trees.base.corp.ms) / 1000));
  console.log(`${a}:`);
  console.log(`  moved picks: Corp ${moved('corp')} of ${asked('corp')} asks (${f2(moved('corp') / deals.length)} a game); Runner ${moved('runner')} of ${asked('runner')} (${f2(moved('runner') / deals.length)} a game)`);
  console.log(`  Corp ms: ${f1(corpMs / 1000 / deals.length)} s a game, ${pct(corpMs / bCorp)} of the base's (sums); per decision ${f1(corpMs / Math.max(1, asked('corp')))} vs ${f1(bCorp / Math.max(1, sum('base', x => x.corp.n)))} ms; paired per game ${m >= 0 ? '+' : ''}${f1(m)} ± ${f1(se)} s`);
  console.log(`  look-ahead: ${t('look')} decisions, work ${pct(t('work') / b('work'))} of the base's, ${f1(t('work') / t('look'))} a decision; capped ${t('capped')} (${pct(t('capped') / t('look'))}); reply samples a decision ${f2(t('samples') / t('look'))} (base ${f2(bSamples / b('look'))}); ms per sample ${f2(t('replyMs') / t('samples'))}`);
  const s0 = k => sum(a, x => x.s0?.[k] ?? 0);
  const pc = (k, of) => `${s0(k)} (${f2((100 * s0(k)) / Math.max(1, s0(of)))}%)`;
  if (s0('deepSamples'))
    console.log(`  arm D: ${s0('deepSamples')} deep samples; turn-1 open-agenda move ${pc('deepMoved', 'deepSamples')}, ended the game ${pc('deepMoveEnded', 'deepSamples')}; naked agenda at Runner turn 2 ${pc('deepNaked2', 'deepSamples')} (run in turn 2 ${s0('deepNaked2Run')}, penalised at the leaf ${s0('deepNaked2Penalised')}); turn-2 Corp scored ${pc('deepCorpScored', 'deepSamples')}; lines holding a two-turn line ${pc('deepHeld', 'deepSamples')}, completed ${pc('deepHeldDone', 'deepHeld')}; at the step limit ${s0('deepMaxSteps')}; decisions fallen back to phase 1 ${s0('armFallback')}`);
  const ref = deals.find(d => d.ref)?.ref;
  if (ref && a !== ref) {
    const mr = side => deals.reduce((n, d) => n + (d.movedRef?.[a]?.[side] ?? 0), 0);
    console.log(`  against ${ref}'s picks (REF): Corp ${mr('corp')} moved, Runner ${mr('runner')} moved`);
  }
  if (t('raceAsks')) {
    const ref = deals.find(d => d.ref)?.ref;
    console.log(`  raced lines (fifth field 'race'): ${t('raceAsks')} Corp asks with a deep look-ahead, ${f2(t('raceLines') / t('raceAsks'))} pickable lines each, ${f1(t('raceLineSamples') / Math.max(1, t('raceLines')))} teacher samples a pickable line; own pick among them ${pct(t('raceSelf') / t('raceAsks'))} (should be 100%)${ref ? `; ${ref}'s pick among them ${pct(t('raceHolds') / t('raceAsks'))}` : ''}`);
    const steps = k => {
      const m = {};
      for (const d of deals) for (const [st, n] of Object.entries(d.trees[a]?.[k] ?? {})) m[st] = (m[st] ?? 0) + n;
      return Object.entries(m).sort((p, q) => q[1] - p[1]).map(([st, n]) => `${st} ${n} (${pct(n / t('raceAsks'))})`).join(', ');
    };
    if (t('raceAsks') && deals.some(d => d.trees[a]?.raceBy)) console.log(`    step that took the click (onDecided): ${steps('raceBy')}; played move not the planner's pick, by step: ${steps('raceOverBy') || 'none'}`);
    console.log(`    by the planners' own picks (a pipeline step after the look-ahead can overrule a pick): own planner pick among them ${pct(t('racePlannerSelf') / t('raceAsks'))} (should be 100%)${t('raceRefAsks') ? `; ${ref}'s planner pick among them ${pct(t('raceHoldsPlanner') / t('raceRefAsks'))} of ${t('raceRefAsks')} asks where both looked ahead` : ''}`);
  }
  if (t('logged')) console.log(`  teacher logger: ${t('logged')} decisions logged, ${f2(t('logLines') / t('logged'))} lines each (negatives included); negatives' own ms ${f1(t('negMs') / 1000 / deals.length)} s a game`);
  if (s0('raceDecisions')) console.log(`  arm R: ${s0('raceDecisions')} decisions, round 0 finished on ${pc('raceRound0', 'raceDecisions')}; samples on the raced lines after round 0 ${s0('raceTopSamples')} (${f2(s0('raceTopSamples') / Math.max(1, s0('raceRound0')))} a decision that raced)`);
  if (s0('econSlot')) console.log(`  intakeEcon: ${s0('econSlot')} draw/credit candidates added past K on the arm's look-aheads, picked ${s0('econSlotWins')}`);
  if (s0('oRunnerDecisions')) console.log(`  arm O/O0: ${s0('oRunnerDecisions')} imagined Runner decisions in their own frame (${f2(s0('oRunnerDecisions') / Math.max(1, s0('phase2')))} a phase 2 sample); decisions fallen back to phase 1 ${s0('armFallback')}`);
  if (s0('decisions')) console.log(`  stage 0: ${s0('decisions')} decisions, W0 measured on ${s0('measured')} (mean ${f1(s0('w0') / s0('measured'))}), phase 2 samples ${s0('phase2')} (${f2(s0('phase2') / s0('decisions'))} a decision), reached the target ${s0('reached')}, phase 1 capped ${s0('phase1Capped')}${s0('openedDecisions') ? `; opened ${s0('opened')} lines on ${s0('openedDecisions')} decisions (${f2(s0('opened') / s0('openedDecisions'))} each), ${s0('openedPickable')} of them reached the pick level` : ''}${s0('variantTried') ? `; arm T varied ${s0('opened')} of ${s0('variantTried')} first moves (${f2((100 * s0('opened')) / s0('variantTried'))}%; varied step: install ${s0('variantInstall')}, credit ${s0('variantCredit')}, draw ${s0('variantDraw')}, advance ${s0('variantAdvance')}, operation ${s0('variantOperation')}, other ${s0('variantOther')})` : ''}`);
  // Capped share by Corp deck
  const by = new Map();
  for (const d of deals) {
    const x = d.trees[a];
    if (!x) continue;
    const e = by.get(d.corp) ?? { look: 0, capped: 0 };
    e.look += x.look;
    e.capped += x.capped;
    by.set(d.corp, e);
  }
  const worst = [...by].filter(([, e]) => e.capped).sort((p, q) => q[1].capped / q[1].look - p[1].capped / p[1].look).slice(0, 5);
  if (worst.length) console.log(`  capped by Corp deck (worst): ${worst.map(([k, e]) => `${k} ${pct(e.capped / e.look)}`).join(', ')}`);
  const slow = deals.filter(d => d.trees[a]).sort((p, q) => q.trees[a].corp.ms - p.trees[a].corp.ms).slice(0, 5);
  console.log(`  slowest deals (Corp s, this arm / base): ${slow.map(d => `${d.seed} ${d.corp} v ${d.runner} ${f1(d.trees[a].corp.ms / 1000)}/${f1(d.trees.base.corp.ms / 1000)}`).join('; ')}`);
  const list = deals.flatMap(d => (d.movedList ?? []).filter(x => x.arm === a).map(x => ({ seed: d.seed, ...x }))).slice(0, 6);
  for (const x of list) console.log(`    moved: deal ${x.seed} T${x.T} ${x.side} ${x.m}: ${x.base} -> ${x.arm_}`);
}
