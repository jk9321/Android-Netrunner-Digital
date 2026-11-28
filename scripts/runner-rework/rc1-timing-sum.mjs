// R-C1 Part 0 item 3 summary (reading rule netrunner-ai/runner-rework/r-c1/timing/reading-rule.md): reads
// scripts/runner-rework/rc1-timing.ts JSONL (out/*.txt, one file per shard, or the files named) and prints
//  - play identity (plays 1, 2 and 3 the same game) and errors;
//  - D1: per Corp kind, tree B against tree C, the mean of the per-shard ratios with its SE, and the verdict (section 3);
//  - the arms by caller kind (section 4): asks, ms, and the per-shard share of the host's time, mean and SE;
//  - the number for Jeff (section 5).
//   node scripts/runner-rework/rc1-timing-sum.mjs <dir with out/*.txt | files...> [--json out.json]
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const jsonOut = args.includes('--json') ? args[args.indexOf('--json') + 1] : null;
const inputs = args.filter((a, i) => a !== '--json' && args[i - 1] !== '--json');
const files = inputs.flatMap(p => {
  if (statSync(p).isDirectory()) {
    const d = existsSync(join(p, 'out')) ? join(p, 'out') : p;
    return readdirSync(d).filter(f => f.endsWith('.txt')).map(f => join(d, f));
  }
  return [p];
});

const D1_KINDS = ['corp:main', 'corp:rez', 'corp:prompt'];
const CALLERS = ['deciding', 'rollout', 'reply'];
const shards = [];
const errors = [];
let deals = 0;
let sameCB = 0;
let same3 = 0;
const differ = [];
let started = 0;
let done = 0;
for (const f of files) {
  const s = { file: f, C: {}, B: {}, holdC: {}, holdB: {}, byOrder: { CBBC: { C: {}, B: {} }, BCCB: { C: {}, B: {} } }, rows: {}, host: { corp: 0, runner: 0 }, armErrors: 0, deals: 0 };
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    const o = JSON.parse(line);
    if (o.kind === 'start') started++;
    if (o.kind === 'done') done++;
    if (o.kind === 'error') errors.push(`${o.pool} ${o.seed}: ${o.error}`);
    if (o.kind !== 'deal') continue;
    deals++;
    s.deals++;
    for (const p of ['C', 'B', 'arms']) {
      const e = p === 'arms' ? o.arms?.play?.error : o[p]?.error;
      if (e) errors.push(`${o.pool} ${o.seed} play ${p}: ${e}`);
    }
    if (o.C && o.B) {
      if (o.sameCB) sameCB++;
      else differ.push(`${o.seed} C/B`);
      for (const [k, v] of Object.entries(o.C.ms)) {
        s.C[k] = (s.C[k] ?? 0) + v.ms;
        s.byOrder[o.order].C[k] = (s.byOrder[o.order].C[k] ?? 0) + v.ms;
      }
      for (const [k, v] of Object.entries(o.C.hold ?? {})) s.holdC[k] = (s.holdC[k] ?? 0) + v;
      for (const [k, v] of Object.entries(o.B.hold ?? {})) s.holdB[k] = (s.holdB[k] ?? 0) + v;
      for (const [k, v] of Object.entries(o.B.ms)) {
        s.B[k] = (s.B[k] ?? 0) + v.ms;
        s.byOrder[o.order].B[k] = (s.byOrder[o.order].B[k] ?? 0) + v.ms;
      }
    }
    if (o.arms) {
      if (o.same3 === true) same3++;
      else if (o.same3 === false) differ.push(`${o.seed} play 3`);
      for (const e of o.arms.errors ?? []) errors.push(`${o.pool} ${o.seed} arm: ${e.split('\n')[0]}`);
      for (const [kind, row] of Object.entries(o.arms.rows)) {
        if (kind === 'host:corp') s.host.corp += row.ms;
        else if (kind === 'host:runner') s.host.runner += row.ms;
        else {
          const r = (s.rows[kind] ??= {});
          for (const [k, x] of Object.entries(row)) r[k] = (r[k] ?? 0) + x;
          s.armErrors += row.armErrors ?? 0;
        }
      }
    }
  }
  if (s.deals) shards.push(s);
}

const mean = xs => xs.reduce((a, b) => a + b, 0) / xs.length;
const se = xs => (xs.length > 1 ? Math.sqrt(xs.reduce((a, b) => a + (b - mean(xs)) ** 2, 0) / (xs.length - 1) / xs.length) : NaN);
const pct = x => `${(x * 100).toFixed(2)}%`;
const f1 = x => (Number.isFinite(x) ? x.toFixed(1) : String(x));
const say = s => console.log(s ?? '');
const json = { deals, shards: shards.length, started, done, errors: errors.length, sameCB, same3, differ, d1: {}, callers: {}, jeff: {} };

say(`rc1-timing: ${files.length} files, ${shards.length} shards with deals (${started} started, ${done} done), ${deals} deals`);
const d1Run = shards.some(s => Object.keys(s.C).length);
if (!d1Run) say('Plays 1 and 2 (D1) not run (PLAYS=3): play identity against play 1 cannot be read here; compare play 3 with the base run\'s deals.json');
else say(`Play identity: plays 1 and 2 the same game on ${sameCB} of ${deals}; play 3 the same as play 1 on ${same3} of ${deals}${differ.length ? `; DIFFER: ${differ.slice(0, 20).join(', ')}` : ''}`);
say(`Errors: ${errors.length}${errors.length ? `\n  ${errors.slice(0, 15).join('\n  ')}` : ''}`);
const armErrors = shards.reduce((n, s) => n + s.armErrors, 0);
say(`Arm errors (counted in rows): ${armErrors}`);

// ------------------------------------------------------------------------------------------------ D1
say('\nD1 (reading rule section 3): tree B (one traversal, Corp reading) / tree C, per shard, mean and SE over shards');
say('| kind | shards | C s | B s | pooled B/C | mean of shard ratios | SE | mean - 2 SE | over 1.01? | CBBC deals pooled | BCCB deals pooled |');
say('|---|---|---|---|---|---|---|---|---|---|---|');
const allKinds = [...new Set(shards.flatMap(s => Object.keys(s.C)))].sort();
let anyOver = false;
for (const k of allKinds) {
  const with_ = shards.filter(s => s.C[k] > 0 && s.B[k] > 0);
  if (!with_.length) continue;
  const ratios = with_.map(s => s.B[k] / s.C[k]);
  const c = with_.reduce((n, s) => n + s.C[k], 0);
  const b = with_.reduce((n, s) => n + s.B[k], 0);
  const m = mean(ratios);
  const e = se(ratios);
  const read = D1_KINDS.includes(k);
  const over = read && m - 2 * e > 1.01;
  if (over) anyOver = true;
  const ord = o => {
    const cc = shards.reduce((n, s) => n + (s.byOrder[o].C[k] ?? 0), 0);
    const bb = shards.reduce((n, s) => n + (s.byOrder[o].B[k] ?? 0), 0);
    return cc ? (bb / cc).toFixed(4) : '-';
  };
  json.d1[k] = { shards: with_.length, cMs: c, bMs: b, pooled: b / c, mean: m, se: e, read, over };
  say(`| ${k}${read ? '' : ' (not read)'} | ${with_.length} | ${f1(c / 1000)} | ${f1(b / 1000)} | ${(b / c).toFixed(4)} | ${m.toFixed(4)} | ${e.toFixed(4)} | ${(m - 2 * e).toFixed(4)} | ${read ? (over ? 'OVER' : 'no') : '-'} | ${ord('CBBC')} | ${ord('BCCB')} |`);
}
say('\nThe hold count alone (serverHold, outermost, timed in plays 1 and 2; not read by the rule): where the reading object costs');
say('| kind | C s | B s | pooled B/C | mean of shard ratios | SE | share of the kind (C) |');
say('|---|---|---|---|---|---|---|');
json.hold = {};
for (const k of allKinds) {
  const with_ = shards.filter(s => s.holdC[k] > 0 && s.holdB[k] > 0);
  if (!with_.length) continue;
  const ratios = with_.map(s => s.holdB[k] / s.holdC[k]);
  const c = with_.reduce((n, s) => n + s.holdC[k], 0);
  const b = with_.reduce((n, s) => n + s.holdB[k], 0);
  const kindC = shards.reduce((n, s) => n + (s.C[k] ?? 0), 0);
  json.hold[k] = { cMs: c, bMs: b, pooled: b / c, mean: mean(ratios), se: se(ratios), share: c / kindC };
  say(`| ${k} | ${f1(c / 1000)} | ${f1(b / 1000)} | ${(b / c).toFixed(4)} | ${mean(ratios).toFixed(4)} | ${se(ratios).toFixed(4)} | ${pct(c / kindC)} |`);
}
const identity = sameCB === deals && deals > 0;
json.d1.verdict = !d1Run ? 'not run (PLAYS=3)' : !identity ? 'not read (play identity failed)' : anyOver ? '(C)' : '(B)';
say(`D1 verdict: ${json.d1.verdict}`);

// ------------------------------------------------------------------------------------------------ arms
const field = (s, kind, k) => s.rows[kind]?.[k] ?? 0;
const replaced = (s, kind) => field(s, kind, 'replaced:runScore') + field(s, kind, 'replaced:runAction') + field(s, kind, 'replaced:runRestWorth');
const hostOf = (s, kind) => (kind === 'reply' ? s.host.corp : s.host.runner);
const ARMS = [
  ['replaced (runScore + runAction + runRestWorth)', replaced],
  ['A: the Corp walk thisRun (R-31)', (s, kind) => field(s, kind, 'A:ms')],
  ['A: making the run copy (not added)', (s, kind) => field(s, kind, 'A:copyMs')],
  ['B: run decisions, every server', (s, kind) => field(s, kind, 'B:ms')],
  ['Bb: run decisions, server-order bound', (s, kind) => field(s, kind, 'Bb:ms')],
  ['Brun: in-run decisions', (s, kind) => field(s, kind, 'Brun:ms')],
  ['W2 added (Bb + Brun)', (s, kind) => field(s, kind, 'Bb:ms') + field(s, kind, 'Brun:ms')],
  ['W2 net (Bb + Brun - replaced)', (s, kind) => field(s, kind, 'Bb:ms') + field(s, kind, 'Brun:ms') - replaced(s, kind)],
];
say('\nArms by caller kind (reading rule section 4): total s, and the per-shard share of the host (deciding and rollout: the Runner\'s top-level decisions; reply: the Corp\'s), mean ± SE');
for (const kind of CALLERS) {
  const sh = shards.filter(s => hostOf(s, kind) > 0);
  const tot = k => shards.reduce((n, s) => n + field(s, kind, k), 0);
  say(`\n${kind}: runScore asks ${tot('asks:runScore')}, runAction asks ${tot('asks:runAction')}, runRestWorth asks ${tot('asks:runRestWorth')}; arm A asks ${tot('A:asks')} (holds ${tot('A:holds')}); arm B asks ${tot('B:asks')} (capped ${tot('B:capped')}, steps ${tot('B:steps')}), bound groups ${tot('Bb:groups')} (servers ${tot('Bb:servers')}, walked ${tot('Bb:walked')}, capped ${tot('Bb:capped')}); in-run asks ${tot('Brun:asks')} (trivial ${tot('Brun:trivial')}, capped ${tot('Brun:capped')})`);
  say('| arm | s | share of host, mean | SE |');
  say('|---|---|---|---|');
  json.callers[kind] = {};
  for (const [name, fn] of ARMS) {
    const totalMs = shards.reduce((n, s) => n + fn(s, kind), 0);
    const shares = sh.map(s => fn(s, kind) / hostOf(s, kind));
    json.callers[kind][name] = { ms: totalMs, share: mean(shares), se: se(shares) };
    say(`| ${name} | ${f1(totalMs / 1000)} | ${pct(mean(shares))} | ${pct(se(shares))} |`);
  }
}

// ------------------------------------------------------------------------------------------------ the number for Jeff
const all = s => s.host.corp + s.host.runner;
const added = s => CALLERS.reduce((n, k) => n + field(s, k, 'Bb:ms') + field(s, k, 'Brun:ms'), 0);
const net = s => added(s) - CALLERS.reduce((n, k) => n + replaced(s, k), 0);
const addedShares = shards.map(s => added(s) / all(s));
const netShares = shards.map(s => net(s) / all(s));
const runnerAdded = shards.map(s => (field(s, 'deciding', 'Bb:ms') + field(s, 'deciding', 'Brun:ms') + field(s, 'rollout', 'Bb:ms') + field(s, 'rollout', 'Brun:ms')) / s.host.runner);
const corpAdded = shards.map(s => (field(s, 'reply', 'Bb:ms') + field(s, 'reply', 'Brun:ms')) / s.host.corp);
json.jeff = { added: mean(addedShares), addedSe: se(addedShares), net: mean(netShares), netSe: se(netShares), runnerAdded: mean(runnerAdded), runnerSe: se(runnerAdded), corpAdded: mean(corpAdded), corpSe: se(corpAdded), hostS: shards.reduce((n, s) => n + all(s), 0) / 1000 };
say(`\nThe number for Jeff (section 5): W2's prototype adds ${pct(json.jeff.added)} ± ${pct(json.jeff.addedSe)} to the AI's whole think time per game (upper bound, nothing deleted credited); net of the replaced time ${pct(json.jeff.net)} ± ${pct(json.jeff.netSe)}.`);
say(`  On the Runner's own decisions (deciding + rollout): +${pct(json.jeff.runnerAdded)} ± ${pct(json.jeff.runnerSe)}; on the Corp's (the reply Runner): +${pct(json.jeff.corpAdded)} ± ${pct(json.jeff.corpSe)}. Host time in play 3: ${f1(json.jeff.hostS)} s.`);
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(json, null, 1));
