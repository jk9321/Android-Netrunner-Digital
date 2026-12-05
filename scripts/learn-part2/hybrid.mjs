#!/usr/bin/env node
/**
 * Learned round 1 part 2 step 0b (brief rev 2): the hybrid re-judged from step 0's records (count.ts output), no new run.
 * Fire or not: LEO and Event Horizon by the priced compare (L2, S3 gate, stopCardKept K for Event Horizon); Perfect
 * Recall, Proprionegation, The Red Room and B-1001 by today's gates (STOP_IMPORTANCE 6, SELF_TRASH_IMPORTANCE 7,
 * counterStopFires, Proprionegation's redirect rule: corp/rez.ts at beta 254d8e20). Which one: every use whose own rule
 * says fire, priced by its L2 stopGain, the highest fires, LEO on a tie. Judged as sum.mjs judges (U8's facts).
 *
 *   node scripts/learn-part2/hybrid.mjs <out dir>... [--k 1.3]
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const ki = args.indexOf('--k');
const K = ki >= 0 ? Number(args.splice(ki, 2)[1]) : 1.3;
const files = [];
const walk = p => (statSync(p).isDirectory() ? readdirSync(p).forEach(f => walk(join(p, f))) : p.endsWith('.txt') && files.push(p));
args.forEach(walk);
const W = files.flatMap(f => readFileSync(f, 'utf8').split('\n').filter(l => l.startsWith('{"k":"w"')).map(l => JSON.parse(l)));
const num = x => (typeof x === 'number' ? x : x === 'inf' ? Infinity : x === '-inf' ? -Infinity : Number(x));
const P = (...a) => console.log(...a);
const pct = (a, b) => (b ? `${((100 * a) / b).toFixed(1)}%` : '-');
const PRICED = new Set(['LEO', 'EventHorizon']);

/** Today's own gate for a gated card (corp/rez.ts STOPPER_POLICY, counterStopFires). */
function gateFires(w, u) {
  const imp = num(w.importance);
  if (u.cost === 'counter') {
    if (imp < 6) return false;
    if (u.effect === 'endRun') return true;
    if (u.effect === 'protectedTitles') return !!w.prTarget;
    return !w.archivesAgenda && w.server !== 'archives'; // redirect to Archives
  }
  if (u.cost === 'removeTag') return imp >= 7 && u.effect === 'endRun';
  return false;
}
/** The priced use's gain (L2, S3 gate, K for trashSelf). */
function priced(u) {
  let g = num(u.gain.L2) - (u.cost === 'trashSelf' ? K : 0);
  if (u.clicksLeft && u.hold === false && !u.other) g = 0;
  return g;
}
/** Today's policy replayed from the record (order: LEO, counter, removeTag, trashSelf; gated steps need importance 6). */
function todayReplay(w) {
  const imp = num(w.importance);
  const leo = w.uses.find(u => u.cost === 'trashBioroid');
  if (leo && num(leo.leoGain) > 0) return leo.card;
  if (imp < 6) return null;
  for (const kind of ['counter', 'removeTag']) for (const u of w.uses) if (u.cost === kind && gateFires(w, u)) return u.card;
  if (imp >= 7) for (const u of w.uses) if (u.cost === 'trashSelf' && u.effect === 'endRun') return u.card;
  return null;
}
function hybrid(w) {
  let best = null;
  for (const u of w.uses) {
    const fires = PRICED.has(u.card) ? priced(u) > 1e-9 : gateFires(w, u);
    if (!fires) continue;
    const g = num(u.gain.L2) - (u.cost === 'trashSelf' ? K : 0);
    if (!best || g > best.g + 1e-9 || (Math.abs(g - best.g) <= 1e-9 && u.card === 'LEO')) best = { g, card: u.card };
  }
  return best?.card ?? null;
}
const today = w => (w.uses.some(u => u.card === w.real) ? w.real : null);
function verdict(w, a, b) {
  const arm = x => (w.judge ?? []).find(j => j.arm === (x ? `use:${x}` : 'pass'));
  const A = arm(a), B = arm(b);
  if (!A || !B || A.err || B.err) return { v: null };
  if (A.stolen !== B.stolen) return { v: A.stolen < B.stolen ? 'a' : 'b', kind: 'plain', why: `points ${A.stolen} v ${B.stolen}` };
  if ((A.winner === 'runner') !== (B.winner === 'runner')) return { v: A.winner === 'runner' ? 'b' : 'a', kind: 'plain', why: 'a Runner win in one arm' };
  const lost = j => Math.max(0, j.installedLost) + Math.max(0, -j.hqDelta);
  if (!a && lost(A) === 0) return { v: 'a', kind: 'plain', why: 'the let-in took nothing' };
  if (!b && lost(B) === 0) return { v: 'b', kind: 'plain', why: 'the let-in took nothing' };
  if (lost(A) !== lost(B)) return { v: lost(A) < lost(B) ? 'a' : 'b', kind: 'lean', why: `cards lost ${lost(A)} v ${lost(B)}` };
  return { v: 'mixed', why: 'same points and cards' };
}

P(`windows ${W.length}; stopCardKept ${K}`);
let rOk = 0, rBad = 0;
const bad = [];
for (const w of W.filter(x => !x.pre)) (todayReplay(w) === w.todayStop ? rOk++ : (rBad++, bad.push(w)));
P(`today's policy replayed from the record = the copy's call on ${rOk}, differs on ${rBad} (windows with no rez first)${bad.length ? `: ${bad.slice(0, 5).map(w => `${w.src} T${w.T} s${w.step} replay ${todayReplay(w)} copy ${w.todayStop}`).join('; ')}` : ''}`);

P('\n## Hybrid against today (in play, no rez first), judged');
P('Rows by the card at stake: the hybrid\'s pick, else today\'s. "LEO/EH apart" counts every window where either side picks LEO or Event Horizon.');
P('| card | windows | same | keep->use | use->keep | other stopper | facts favour hybrid (plain/lean) | favour today (plain/lean) | mixed |');
P('|---|---|---|---|---|---|---|---|---|');
const z = () => ({ n: 0, same: 0, ku: 0, uk: 0, ot: 0, cp: 0, cl: 0, tp: 0, tl: 0, mx: 0, nj: 0 });
const t = new Map(), tot = z(), pricedRow = z();
const rows = [];
for (const w of W.filter(x => !x.pre)) {
  const h = hybrid(w), d = today(w);
  const card = h ?? d ?? w.uses.map(u => u.card).join('+');
  const x = t.get(card) ?? z();
  const touches = PRICED.has(h) || PRICED.has(d);
  for (const o of touches ? [x, tot, pricedRow] : [x, tot]) {
    o.n++;
    if (h === d) {
      o.same++;
      continue;
    }
    if (!d) o.ku++;
    else if (!h) o.uk++;
    else o.ot++;
    const v = verdict(w, h, d);
    if (v.v === null) o.nj++;
    else if (v.v === 'mixed') o.mx++;
    else if (v.v === 'a') v.kind === 'plain' ? o.cp++ : o.cl++;
    else v.kind === 'plain' ? o.tp++ : o.tl++;
  }
  if (h !== d) {
    const v = verdict(w, h, d);
    rows.push(`- ${w.src} T${w.T} s${w.step} @${w.dest} imp ${w.importance} clicks ${w.runnerClicks}: today ${d ?? 'keep'}, hybrid ${h ?? 'keep'}; ${v.v === 'a' ? 'favours hybrid' : v.v === 'b' ? 'favours today' : v.v} (${v.kind ?? ''} ${v.why ?? ''}); L2 gains ${JSON.stringify(w.uses.map(u => [u.card, u.gain.L2]))}`);
  }
  t.set(card, x);
}
const row = (k, x) => P(`| ${k} | ${x.n} | ${x.same} | ${x.ku} | ${x.uk} | ${x.ot} | ${x.cp}/${x.cl} | ${x.tp}/${x.tl} | ${x.mx}${x.nj ? ` (+${x.nj} no judge)` : ''} |`);
for (const [k, x] of [...t].sort()) row(k, x);
row('**LEO/EH apart**', pricedRow);
row('**total**', tot);

P('\n## Walk and Corp agreement, fire or not (from the records: the walk was asked with today\'s losses and aligned at all cards; the hybrid walk, aligned for LEO/EH and gated for the rest, was not asked)');
const ks = w => Object.keys(w.walk?.aligned ?? {}).map(Number);
const walkFire = (w, side) => {
  if (!w.walk) return undefined;
  const near = ks(w).length ? ks(w).reduce((a, b) => (Math.abs(b - K) < Math.abs(a - K) ? b : a)) : 0;
  const r = side === 'today' ? w.walk.today : w.walk.aligned?.[String(near)];
  if (!r || r.refused) return undefined;
  const ids = new Map(w.uses.map(u => [u.id, u.card]));
  const s = r.stops.find(([id]) => ids.has(id));
  return !s || s[1] === 'x' ? null : ids.get(s[0]);
};
for (const [label, wf, cf] of [
  ['walk today, Corp today', w => walkFire(w, 'today'), today],
  ['walk aligned (all cards), Corp hybrid', w => walkFire(w, 'aligned'), hybrid],
  ['walk today, Corp hybrid', w => walkFire(w, 'today'), hybrid],
]) {
  let n = 0, ok = 0;
  const by = new Map();
  for (const w of W) {
    const a = wf(w);
    if (a === undefined) continue;
    n++;
    const agree = !!a === !!cf(w);
    if (agree) ok++;
    for (const u of w.uses) {
      const b = by.get(u.card) ?? [0, 0];
      b[0]++;
      if (agree) b[1]++;
      by.set(u.card, b);
    }
  }
  P(`${label}: ${ok}/${n} (${pct(ok, n)}); by card ${[...by].map(([c, [a, b]]) => `${c} ${pct(b, a)}`).join(', ')}`);
}
P(`\n## Windows where the hybrid and today differ (${rows.length})`);
rows.forEach(r => P(r));
